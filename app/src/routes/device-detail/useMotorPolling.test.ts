import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useMotorPolling } from "./useMotorPolling";
import { useDeviceDetailStore } from "@/stores/deviceDetailStore";

vi.mock("@/ipc/device", () => ({
  deviceMotorPollingEnsure: vi.fn().mockResolvedValue(undefined),
  deviceMotorPollingStop: vi.fn().mockResolvedValue(undefined),
}));

let listenCallback: ((event: { payload: unknown }) => void) | undefined;

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn((_event: string, callback: (event: { payload: unknown }) => void) => {
    listenCallback = callback;
    return Promise.resolve(() => undefined);
  }),
}));

import { deviceMotorPollingEnsure, deviceMotorPollingStop } from "@/ipc/device";

describe("useMotorPolling", () => {
  const fetchMotors = vi.fn().mockResolvedValue(undefined);

  beforeEach(() => {
    vi.mocked(deviceMotorPollingEnsure).mockClear();
    vi.mocked(deviceMotorPollingStop).mockClear();
    fetchMotors.mockClear();
    listenCallback = undefined;
    useDeviceDetailStore.setState({
      fetchMotors,
      isMotorPollingEnabled: false,
      motorPollingIntervalMs: 1000,
      motors: [],
    });
  });

  it("loads the motor snapshot once for a device id, even with polling off", () => {
    renderHook(() => useMotorPolling(3));

    expect(fetchMotors).toHaveBeenCalledTimes(1);
    expect(fetchMotors).toHaveBeenCalledWith(3);
  });

  it("does nothing while the device id is null (tab inactive or page left)", () => {
    renderHook(() => useMotorPolling(null));

    expect(fetchMotors).not.toHaveBeenCalled();
    expect(deviceMotorPollingEnsure).not.toHaveBeenCalled();
  });

  it("asks the backend to ensure the loop, seeded with the current motors grid", () => {
    useDeviceDetailStore.setState({ isMotorPollingEnabled: true, motorPollingIntervalMs: 500 });

    renderHook(() => useMotorPolling(3));

    expect(deviceMotorPollingEnsure).toHaveBeenCalledWith(3, [], true, true, 500, true);
  });

  it("stops the backend loop once the hook unmounts (tab switch or leaving the page)", () => {
    const { unmount } = renderHook(() => useMotorPolling(3));

    unmount();

    expect(deviceMotorPollingStop).toHaveBeenCalledTimes(1);
  });

  it("stops the previous loop and re-ensures when the polling toggle turns on after mount", () => {
    const { rerender } = renderHook(({ deviceId }) => useMotorPolling(deviceId), {
      initialProps: { deviceId: 3 },
    });
    expect(deviceMotorPollingEnsure).toHaveBeenLastCalledWith(3, [], true, false, 1000, true);

    act(() => {
      useDeviceDetailStore.setState({ isMotorPollingEnabled: true });
    });
    rerender({ deviceId: 3 });

    expect(deviceMotorPollingStop).toHaveBeenCalledTimes(1);
    expect(deviceMotorPollingEnsure).toHaveBeenLastCalledWith(3, [], true, true, 1000, true);
  });

  it("stops and re-ensures when the interval changes while polling", () => {
    useDeviceDetailStore.setState({ isMotorPollingEnabled: true });
    const { rerender } = renderHook(({ deviceId }) => useMotorPolling(deviceId), {
      initialProps: { deviceId: 3 },
    });

    act(() => {
      useDeviceDetailStore.setState({ motorPollingIntervalMs: 250 });
    });
    rerender({ deviceId: 3 });

    expect(deviceMotorPollingStop).toHaveBeenCalledTimes(1);
    expect(deviceMotorPollingEnsure).toHaveBeenLastCalledWith(3, [], true, true, 250, true);
  });

  it("applies a device://motor-state event for the active device onto the store", () => {
    renderHook(() => useMotorPolling(3));

    expect(listenCallback).toBeDefined();
    act(() => {
      listenCallback?.({
        payload: { deviceId: 3, motors: [{ id: 1, status: "Normal" }] },
      });
    });

    expect(useDeviceDetailStore.getState().motors).toEqual([{ id: 1, status: "Normal" }]);
  });

  it("ignores a device://motor-state event for a different device", () => {
    renderHook(() => useMotorPolling(3));

    act(() => {
      listenCallback?.({
        payload: { deviceId: 99, motors: [{ id: 1, status: "Normal" }] },
      });
    });

    expect(useDeviceDetailStore.getState().motors).toEqual([]);
  });
});
