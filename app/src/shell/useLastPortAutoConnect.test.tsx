import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { getAppSettings } from "@/ipc/settings";
import { listSerialPorts, serialConnect, serialPortPathExists } from "@/ipc/serial";
import { deviceScan } from "@/ipc/device";
import { connectionInitialState, useConnectionStore } from "@/stores/connectionStore";
import { useDeviceStore } from "@/stores/deviceStore";
import { useToastStore } from "@/stores/toastStore";
import type { AppSettingsDto } from "@/ipc/AppSettingsDto";
import { stopAutoReconnect } from "./useAutoReconnect";
import { useLastPortAutoConnect } from "./useLastPortAutoConnect";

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
const serialPortPathExistsMock = vi.mocked(serialPortPathExists);
const deviceScanMock = vi.mocked(deviceScan);

/**
 * The hook chains several sequential awaits (settings -> ports -> connect -> scan); a fixed
 * number of `await Promise.resolve()` ticks is fragile against that depth. A macrotask flush
 * drains the whole microtask queue first, however deep the chain, since real timers are in
 * effect here (no `vi.useFakeTimers()` in this file).
 */
function flushMicrotasks() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function settings(overrides: Partial<AppSettingsDto>): AppSettingsDto {
  return {
    lastComPort: "COM3",
    lastBaudRate: 115_200,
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

describe("useLastPortAutoConnect", () => {
  afterEach(() => {
    stopAutoReconnect();
    vi.useRealTimers();
  });

  beforeEach(() => {
    useConnectionStore.setState(connectionInitialState);
    useDeviceStore.setState({ devices: {}, order: [], isScanning: false, scanProgress: null });
    getAppSettingsMock.mockReset();
    listSerialPortsMock.mockReset();
    serialConnectMock.mockReset();
    serialPortPathExistsMock.mockReset();
    serialPortPathExistsMock.mockResolvedValue(false);
    deviceScanMock.mockReset();
  });

  it("connects to the last port and scans the configured range on success", async () => {
    getAppSettingsMock.mockResolvedValue(settings({}));
    listSerialPortsMock.mockResolvedValue(["COM3", "COM4"]);
    serialConnectMock.mockResolvedValue({
      connected: true,
      port: "COM3",
      baudRate: 115_200,
      virtualMode: false,
    });
    deviceScanMock.mockResolvedValue({ devices: [], cancelled: false });

    renderHook(() => useLastPortAutoConnect());
    await act(async () => {
      await flushMicrotasks();
    });

    expect(serialConnectMock).toHaveBeenCalledTimes(1);
    expect(serialConnectMock).toHaveBeenCalledWith({
      port: "COM3",
      baudRate: 115_200,
      virtualMode: false,
      linkKind: "xbee",
    });
    expect(deviceScanMock).toHaveBeenCalledTimes(1);
    expect(deviceScanMock).toHaveBeenCalledWith(1, 10);
  });

  it("reopens a saved direct cable as a direct cable", async () => {
    getAppSettingsMock.mockResolvedValue(settings({ lastLinkKind: "direct" }));
    listSerialPortsMock.mockResolvedValue(["COM3"]);
    serialConnectMock.mockResolvedValue({ connected: true, port: "COM3", baudRate: 115_200, virtualMode: false });
    deviceScanMock.mockResolvedValue({ devices: [], cancelled: false });

    renderHook(() => useLastPortAutoConnect());
    await act(async () => {
      await flushMicrotasks();
    });

    expect(serialConnectMock).toHaveBeenCalledWith({
      port: "COM3",
      baudRate: 115_200,
      virtualMode: false,
      linkKind: "direct",
    });
  });

  it("connects silently — the startup auto-connect shows no 연결됐습니다 toast", async () => {
    useToastStore.setState({ toasts: [] });
    getAppSettingsMock.mockResolvedValue(settings({}));
    listSerialPortsMock.mockResolvedValue(["COM3"]);
    serialConnectMock.mockResolvedValue({ connected: true, port: "COM3", baudRate: 115_200, virtualMode: false });
    deviceScanMock.mockResolvedValue({ devices: [], cancelled: false });

    renderHook(() => useLastPortAutoConnect());
    await act(async () => {
      await flushMicrotasks();
    });

    expect(serialConnectMock).toHaveBeenCalledTimes(1);
    expect(useToastStore.getState().toasts.map((toast) => toast.message)).not.toContain("COM3에 연결됐습니다");
    expect(useToastStore.getState().toasts.filter((toast) => toast.variant === "success")).toEqual([]);
  });

  it("does not connect when the auto-connect toggle is disabled", async () => {
    getAppSettingsMock.mockResolvedValue(settings({ isLastPortAutoConnectEnabled: false }));
    listSerialPortsMock.mockResolvedValue(["COM3"]);

    renderHook(() => useLastPortAutoConnect());
    await act(async () => {
      await flushMicrotasks();
    });

    expect(serialConnectMock).not.toHaveBeenCalled();
    expect(deviceScanMock).not.toHaveBeenCalled();
  });

  it("does not connect in virtual mode", async () => {
    getAppSettingsMock.mockResolvedValue(settings({ isVirtualModeEnabled: true }));
    listSerialPortsMock.mockResolvedValue(["COM3"]);

    renderHook(() => useLastPortAutoConnect());
    await act(async () => {
      await flushMicrotasks();
    });

    expect(serialConnectMock).not.toHaveBeenCalled();
    expect(deviceScanMock).not.toHaveBeenCalled();
  });

  it("does not connect when the last port is absent from the available list", async () => {
    getAppSettingsMock.mockResolvedValue(settings({ lastComPort: "COM9" }));
    listSerialPortsMock.mockResolvedValue(["COM3", "COM4"]);

    renderHook(() => useLastPortAutoConnect());
    await act(async () => {
      await flushMicrotasks();
    });

    expect(serialConnectMock).not.toHaveBeenCalled();
    expect(deviceScanMock).not.toHaveBeenCalled();
  });

  it("does not scan when the connect call fails", async () => {
    getAppSettingsMock.mockResolvedValue(settings({}));
    listSerialPortsMock.mockResolvedValue(["COM3"]);
    serialConnectMock.mockRejectedValue(new Error("port busy"));

    renderHook(() => useLastPortAutoConnect());
    await act(async () => {
      await flushMicrotasks();
    });

    expect(serialConnectMock).toHaveBeenCalledTimes(1);
    expect(deviceScanMock).not.toHaveBeenCalled();
  });

  it("connects to a custom device path that exists on disk but is never enumerated", async () => {
    getAppSettingsMock.mockResolvedValue(settings({ lastComPort: "/tmp/ttyVD-gui" }));
    listSerialPortsMock.mockResolvedValue(["COM3", "COM4"]);
    serialPortPathExistsMock.mockResolvedValue(true);
    serialConnectMock.mockResolvedValue({
      connected: true,
      port: "/tmp/ttyVD-gui",
      baudRate: 115_200,
      virtualMode: false,
    });
    deviceScanMock.mockResolvedValue({ devices: [], cancelled: false });

    renderHook(() => useLastPortAutoConnect());
    await act(async () => {
      await flushMicrotasks();
    });

    expect(serialPortPathExistsMock).toHaveBeenCalledWith("/tmp/ttyVD-gui");
    expect(serialConnectMock).toHaveBeenCalledWith({
      port: "/tmp/ttyVD-gui",
      baudRate: 115_200,
      virtualMode: false,
      linkKind: "xbee",
    });
    expect(deviceScanMock).toHaveBeenCalledTimes(1);
  });

  it("does not connect to a custom device path that does not exist on disk", async () => {
    getAppSettingsMock.mockResolvedValue(settings({ lastComPort: "/tmp/ttyVD-gui" }));
    listSerialPortsMock.mockResolvedValue(["COM3", "COM4"]);
    serialPortPathExistsMock.mockResolvedValue(false);

    renderHook(() => useLastPortAutoConnect());
    await act(async () => {
      await flushMicrotasks();
    });

    expect(serialConnectMock).not.toHaveBeenCalled();
    expect(deviceScanMock).not.toHaveBeenCalled();
  });

  it("hands over to the retry when the port is missing at boot", async () => {
    vi.useFakeTimers();
    getAppSettingsMock.mockResolvedValue(settings({}));
    listSerialPortsMock.mockResolvedValue([]);
    serialConnectMock.mockResolvedValue({ connected: true, port: "COM3", baudRate: 115_200, virtualMode: false });
    deviceScanMock.mockResolvedValue({ devices: [], cancelled: false });

    renderHook(() => useLastPortAutoConnect());
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(serialConnectMock).not.toHaveBeenCalled();

    listSerialPortsMock.mockResolvedValue(["COM3"]);
    await act(() => vi.advanceTimersByTimeAsync(5_000));

    expect(serialConnectMock).toHaveBeenCalledTimes(1);
    expect(deviceScanMock).toHaveBeenCalledTimes(1);
    expect(deviceScanMock).toHaveBeenCalledWith(1, 10);
  });

  it("hands over to the retry when the boot connect fails", async () => {
    vi.useFakeTimers();
    getAppSettingsMock.mockResolvedValue(settings({}));
    listSerialPortsMock.mockResolvedValue(["COM3"]);
    serialConnectMock
      .mockRejectedValueOnce(new Error("port busy"))
      .mockResolvedValue({ connected: true, port: "COM3", baudRate: 115_200, virtualMode: false });
    deviceScanMock.mockResolvedValue({ devices: [], cancelled: false });

    renderHook(() => useLastPortAutoConnect());
    await act(() => vi.advanceTimersByTimeAsync(5_000));

    expect(serialConnectMock).toHaveBeenCalledTimes(2);
    expect(deviceScanMock).toHaveBeenCalledTimes(1);
  });

  it("stays silent when there is no Tauri backend to answer the settings load", async () => {
    getAppSettingsMock.mockRejectedValue(new Error("no tauri backend"));

    renderHook(() => useLastPortAutoConnect());
    await act(async () => {
      await flushMicrotasks();
    });

    expect(listSerialPortsMock).not.toHaveBeenCalled();
    expect(serialConnectMock).not.toHaveBeenCalled();
    expect(deviceScanMock).not.toHaveBeenCalled();
  });

  it("does not double-connect under StrictMode's mount/cleanup/remount of the same effect", async () => {
    getAppSettingsMock.mockResolvedValue(settings({}));
    listSerialPortsMock.mockResolvedValue(["COM3"]);
    serialConnectMock.mockResolvedValue({
      connected: true,
      port: "COM3",
      baudRate: 115_200,
      virtualMode: false,
    });
    deviceScanMock.mockResolvedValue({ devices: [], cancelled: false });

    renderHook(() => useLastPortAutoConnect(), { wrapper: StrictMode });
    await act(async () => {
      await flushMicrotasks();
    });

    expect(serialConnectMock).toHaveBeenCalledTimes(1);
    expect(deviceScanMock).toHaveBeenCalledTimes(1);
  });
});
