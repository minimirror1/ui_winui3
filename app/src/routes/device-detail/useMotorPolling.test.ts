import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useMotorPolling } from "./useMotorPolling";
import { useDeviceDetailStore } from "@/stores/deviceDetailStore";

describe("useMotorPolling", () => {
  const fetchMotors = vi.fn().mockResolvedValue(undefined);
  const pollMotorState = vi.fn().mockResolvedValue(undefined);

  beforeEach(() => {
    fetchMotors.mockClear();
    pollMotorState.mockClear();
    useDeviceDetailStore.setState({
      fetchMotors,
      pollMotorState,
      isMotorPollingEnabled: false,
      motorPollingIntervalMs: 1000,
    });
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("loads the motor snapshot once for a device id, even with polling off", () => {
    renderHook(() => useMotorPolling(3));

    expect(fetchMotors).toHaveBeenCalledTimes(1);
    expect(fetchMotors).toHaveBeenCalledWith(3);

    act(() => vi.advanceTimersByTime(5_000));
    expect(pollMotorState).not.toHaveBeenCalled();
  });

  it("does nothing while the device id is null (tab inactive or page left)", () => {
    renderHook(() => useMotorPolling(null));

    expect(fetchMotors).not.toHaveBeenCalled();
  });

  it("polls motor state on the configured interval while enabled", () => {
    useDeviceDetailStore.setState({ isMotorPollingEnabled: true, motorPollingIntervalMs: 500 });

    renderHook(() => useMotorPolling(3));
    act(() => vi.advanceTimersByTime(1_500));

    expect(pollMotorState).toHaveBeenCalledTimes(3);
    expect(pollMotorState).toHaveBeenCalledWith(3);
  });

  it("stops polling once the hook unmounts (tab switch or leaving the page)", () => {
    useDeviceDetailStore.setState({ isMotorPollingEnabled: true, motorPollingIntervalMs: 500 });

    const { unmount } = renderHook(() => useMotorPolling(3));
    act(() => vi.advanceTimersByTime(500));
    expect(pollMotorState).toHaveBeenCalledTimes(1);

    unmount();
    act(() => vi.advanceTimersByTime(2_000));

    expect(pollMotorState).toHaveBeenCalledTimes(1);
  });

  it("restarts the interval when the polling toggle turns on after mount", () => {
    const { rerender } = renderHook(({ deviceId }) => useMotorPolling(deviceId), {
      initialProps: { deviceId: 3 },
    });

    act(() => vi.advanceTimersByTime(2_000));
    expect(pollMotorState).not.toHaveBeenCalled();

    act(() => {
      useDeviceDetailStore.setState({ isMotorPollingEnabled: true, motorPollingIntervalMs: 500 });
    });
    rerender({ deviceId: 3 });
    act(() => vi.advanceTimersByTime(500));

    expect(pollMotorState).toHaveBeenCalledTimes(1);
  });
});
