import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useDeviceStatusEvents } from "./useDeviceStatusEvents";
import { useDeviceStore } from "@/stores/deviceStore";
import { savedDevicesInitialState, useSavedDevicesStore } from "@/stores/savedDevicesStore";
import type { DeviceDto } from "@/ipc/DeviceDto";
import { makeDevice } from "@/test/fixtures";

let listenCallback: ((event: { payload: unknown }) => void) | undefined;
const unlisten = vi.fn();

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn((_event: string, callback: (event: { payload: unknown }) => void) => {
    listenCallback = callback;
    return Promise.resolve(unlisten);
  }),
}));

function device(overrides: Partial<DeviceDto>): DeviceDto {
  return makeDevice({
    id: 2,
    name: "Device 2",
    isConnected: false,
    cardStatus: "Fault",
    ...overrides,
  });
}

describe("useDeviceStatusEvents", () => {
  beforeEach(() => {
    listenCallback = undefined;
    unlisten.mockClear();
    useDeviceStore.setState({ devices: { 2: device({}) }, order: [2] });
    useSavedDevicesStore.setState(savedDevicesInitialState);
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

  it("adds a recovered saved device that is not on the grid", () => {
    useSavedDevicesStore.setState({
      list: { version: 1, savedAt: "", devices: [{ id: 1, name: "Left Arm", note: null }] },
    });
    renderHook(() => useDeviceStatusEvents());

    act(() => {
      listenCallback?.({ payload: device({ id: 1, isConnected: false }) });
    });
    expect(useDeviceStore.getState().order).toEqual([2]);

    act(() => {
      listenCallback?.({ payload: device({ id: 1, isConnected: true }) });
    });
    expect(useDeviceStore.getState().order).toEqual([1, 2]);
    expect(useDeviceStore.getState().devices[1].isConnected).toBe(true);
  });

  it("ignores an unknown unsaved id", () => {
    useSavedDevicesStore.setState({
      list: { version: 1, savedAt: "", devices: [{ id: 1, name: "Left Arm", note: null }] },
    });
    renderHook(() => useDeviceStatusEvents());

    act(() => {
      listenCallback?.({ payload: device({ id: 9, isConnected: true }) });
    });

    expect(useDeviceStore.getState().order).toEqual([2]);
    expect(useDeviceStore.getState().devices[9]).toBeUndefined();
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
