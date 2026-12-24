import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { getAppSettings } from "@/ipc/settings";
import {
  listSerialPorts,
  serialConnect,
  serialDisconnect,
  serialPortPathExists,
} from "@/ipc/serial";
import { deviceScan } from "@/ipc/device";
import { connectionInitialState, useConnectionStore } from "@/stores/connectionStore";
import { useDeviceStore } from "@/stores/deviceStore";
import type { AppSettingsDto } from "@/ipc/AppSettingsDto";
import type { SerialConnectionStatus } from "@/ipc/SerialConnectionStatus";
import { useAutoReconnect } from "./useAutoReconnect";

const listeners = new Map<string, (event: { payload: unknown }) => void>();

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn((event: string, callback: (event: { payload: unknown }) => void) => {
    listeners.set(event, callback);
    return Promise.resolve(() => listeners.delete(event));
  }),
}));
vi.mock("@/ipc/settings", () => ({
  getAppSettings: vi.fn(),
}));
vi.mock("@/ipc/serial", () => ({
  listSerialPorts: vi.fn(),
  serialConnect: vi.fn(),
  serialDisconnect: vi.fn(),
  serialStatus: vi.fn(),
  serialPortPathExists: vi.fn(),
}));
vi.mock("@/ipc/device", () => ({
  deviceScan: vi.fn(),
}));

const getAppSettingsMock = vi.mocked(getAppSettings);
const listSerialPortsMock = vi.mocked(listSerialPorts);
const serialConnectMock = vi.mocked(serialConnect);
const serialDisconnectMock = vi.mocked(serialDisconnect);
const deviceScanMock = vi.mocked(deviceScan);

const CONNECTED: SerialConnectionStatus = {
  connected: true,
  port: "COM3",
  baudRate: 57_600,
  virtualMode: false,
};
const DISCONNECTED: SerialConnectionStatus = { ...CONNECTED, connected: false };

function settings(overrides: Partial<AppSettingsDto> = {}): AppSettingsDto {
  return {
    lastComPort: "COM3",
    lastBaudRate: 57_600,
    theme: "Light",
    isVirtualModeEnabled: false,
    isLastPortAutoConnectEnabled: true,
    language: "ko-KR",
    responseTimeoutSeconds: 5,
    isPeriodicPingEnabled: false,
    pingIntervalSeconds: 60,
    pingMissThreshold: 3,
    pingCountryCode: "KR",
    pingTimeZoneId: "Asia/Seoul",
    scanStartId: 1,
    scanEndId: 10,
    ...overrides,
  };
}

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function emit(event: string, payload: unknown = null) {
  act(() => listeners.get(event)?.({ payload }));
}

/** What `handle_link_lost` sends, in its order (`useConnectionEvents` applies the first one). */
function loseLink() {
  act(() => useConnectionStore.getState().applyConnectionChanged(DISCONNECTED));
  emit("serial://connection-changed", DISCONNECTED);
  emit("serial://link-lost");
}

describe("useAutoReconnect", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    listeners.clear();
    useConnectionStore.setState({ ...connectionInitialState, status: CONNECTED });
    useDeviceStore.setState({ devices: {}, order: [], isScanning: false, scanProgress: null });
    getAppSettingsMock.mockReset().mockResolvedValue(settings());
    listSerialPortsMock.mockReset().mockResolvedValue(["COM3"]);
    serialConnectMock.mockReset().mockResolvedValue(CONNECTED);
    serialDisconnectMock.mockReset().mockResolvedValue(DISCONNECTED);
    vi.mocked(serialPortPathExists).mockReset().mockResolvedValue(false);
    deviceScanMock.mockReset().mockResolvedValue({ devices: [], cancelled: false });
  });

  let unmount: () => void;
  function mount() {
    ({ unmount } = renderHook(() => useAutoReconnect()));
  }
  afterEach(() => {
    unmount();
    vi.useRealTimers();
  });

  it("retries with backoff until the port returns", async () => {
    listSerialPortsMock.mockResolvedValue([]);
    mount();
    loseLink();

    let attempts = 0;
    for (const delay of [5_000, 10_000, 30_000, 60_000, 60_000]) {
      await advance(delay - 1);
      expect(listSerialPortsMock).toHaveBeenCalledTimes(attempts);
      await advance(1);
      expect(listSerialPortsMock).toHaveBeenCalledTimes(++attempts);
    }
    // A missing port is never handed to connect(), so the operation history gets no failures.
    expect(serialConnectMock).not.toHaveBeenCalled();

    listSerialPortsMock.mockResolvedValue(["COM3"]);
    serialConnectMock.mockRejectedValueOnce(new Error("port busy"));
    await advance(60_000);
    expect(serialConnectMock).toHaveBeenCalledTimes(1);
    await advance(60_000);
    expect(serialConnectMock).toHaveBeenCalledTimes(2);
    expect(serialConnectMock).toHaveBeenLastCalledWith({
      port: "COM3",
      baudRate: 57_600,
      virtualMode: false,
      linkKind: "xbee",
    });
    expect(useConnectionStore.getState().status.connected).toBe(true);

    await advance(600_000);
    expect(serialConnectMock).toHaveBeenCalledTimes(2);
  });

  it("reopens a lost direct cable as a direct cable", async () => {
    getAppSettingsMock.mockResolvedValue(settings({ lastLinkKind: "direct" }));
    mount();
    loseLink();
    await advance(5_000);

    expect(serialConnectMock).toHaveBeenCalledWith({
      port: "COM3",
      baudRate: 57_600,
      virtualMode: false,
      linkKind: "direct",
    });
  });

  it("stops after a user disconnect", async () => {
    listSerialPortsMock.mockResolvedValue([]);
    mount();
    loseLink();
    await advance(5_000);

    await act(async () => {
      await useConnectionStore.getState().disconnect();
    });
    listSerialPortsMock.mockResolvedValue(["COM3"]);
    await advance(600_000);

    expect(serialConnectMock).not.toHaveBeenCalled();
  });

  it("stops after a user connect, even one that fails", async () => {
    listSerialPortsMock.mockResolvedValue([]);
    mount();
    loseLink();
    serialConnectMock.mockRejectedValue(new Error("port busy"));

    await act(async () => {
      await useConnectionStore.getState().connect("COM4", 115_200, false, "xbee");
    });
    listSerialPortsMock.mockResolvedValue(["COM3"]);
    await advance(600_000);

    expect(serialConnectMock).toHaveBeenCalledTimes(1);
  });

  it("does not scan when the user takes over during an attempt", async () => {
    let finish: (status: SerialConnectionStatus) => void = () => {};
    serialConnectMock.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    mount();
    loseLink();
    await advance(5_000);

    await act(async () => {
      await useConnectionStore.getState().connect("COM4", 115_200, false, "xbee");
      finish(CONNECTED);
    });
    await advance(600_000);

    expect(serialConnectMock).toHaveBeenCalledTimes(2);
    expect(deviceScanMock).not.toHaveBeenCalled();
  });

  it("ignores a LAN disconnect", async () => {
    mount();
    act(() => useConnectionStore.getState().applyConnectionChanged(DISCONNECTED));
    emit("serial://connection-changed", DISCONNECTED);
    await advance(600_000);
    expect(serialConnectMock).not.toHaveBeenCalled();

    // And one arriving while a retry is pending ends it.
    emit("serial://link-lost");
    emit("serial://connection-changed", DISCONNECTED);
    await advance(600_000);
    expect(serialConnectMock).not.toHaveBeenCalled();
  });

  it("keeps the roster and does not rescan", async () => {
    useDeviceStore.setState({ order: [1, 2] });
    mount();
    loseLink();
    await advance(5_000);

    expect(serialConnectMock).toHaveBeenCalledTimes(1);
    expect(deviceScanMock).not.toHaveBeenCalled();
    expect(useDeviceStore.getState().order).toEqual([1, 2]);
  });

  it("scans when the roster is empty", async () => {
    mount();
    loseLink();
    await advance(5_000);

    expect(deviceScanMock).toHaveBeenCalledTimes(1);
    expect(deviceScanMock).toHaveBeenCalledWith(1, 10);
  });

  it("does nothing when auto-connect is off or virtual", async () => {
    mount();
    for (const off of [{ isLastPortAutoConnectEnabled: false }, { isVirtualModeEnabled: true }]) {
      getAppSettingsMock.mockResolvedValue(settings(off));
      loseLink();
      await advance(5_000);
      // Turning it back on later does not revive the stopped retry.
      getAppSettingsMock.mockResolvedValue(settings());
      await advance(600_000);
    }

    expect(listSerialPortsMock).not.toHaveBeenCalled();
    expect(serialConnectMock).not.toHaveBeenCalled();
  });

  it("stops when safe mode refuses the port", async () => {
    serialConnectMock.mockRejectedValue("[serial.safeMode] Safe mode does not open serial ports.");
    mount();
    loseLink();
    await advance(600_000);

    expect(serialConnectMock).toHaveBeenCalledTimes(1);
  });
});
