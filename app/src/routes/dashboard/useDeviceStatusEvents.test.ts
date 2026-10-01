import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useDeviceStatusEvents } from "./useDeviceStatusEvents";
import { useDeviceStore } from "@/stores/deviceStore";
import type { DeviceDto } from "@/ipc/DeviceDto";

let listenCallback: ((event: { payload: unknown }) => void) | undefined;
const unlisten = vi.fn();

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn((_event: string, callback: (event: { payload: unknown }) => void) => {
    listenCallback = callback;
    return Promise.resolve(unlisten);
  }),
}));

function device(overrides: Partial<DeviceDto>): DeviceDto {
  return {
    id: 2,
    name: "Device 2",
    isConnected: false,
    statusMessage: "Unknown",
    motionTotalTimeMs: 0,
    motionCurrentTimeMs: 0,
    motionState: "Idle",
    cardStatus: "Fault",
    motionProgress: 0,
    powerStatus: "OFF",
    hasError: false,
    motorCount: 0,
    addressHex: "—",
    motionDataCount: 0,
    motionCreatedAt: null,
    ...overrides,
  };
}

describe("useDeviceStatusEvents", () => {
  beforeEach(() => {
    listenCallback = undefined;
    unlisten.mockClear();
    useDeviceStore.setState({ devices: { 2: device({}) }, order: [2] });
  });

  it("applies a device://status-changed event onto the matching card", () => {
    renderHook(() => useDeviceStatusEvents());

    expect(listenCallback).toBeDefined();
    act(() => {
      listenCallback?.({ payload: device({ isConnected: true, statusMessage: "Running" }) });
    });

    expect(useDeviceStore.getState().devices[2].isConnected).toBe(true);
    expect(useDeviceStore.getState().devices[2].statusMessage).toBe("Running");
  });

  it("calls the Tauri unlisten handle once unmounted", async () => {
    const { unmount } = renderHook(() => useDeviceStatusEvents());
    await act(async () => {
      await Promise.resolve();
    });

    unmount();
    await act(async () => {
      await Promise.resolve();
    });

    expect(unlisten).toHaveBeenCalledTimes(1);
  });
});
