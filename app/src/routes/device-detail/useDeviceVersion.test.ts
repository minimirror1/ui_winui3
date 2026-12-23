import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { useDeviceVersion } from "./useDeviceVersion";

vi.mock("@/ipc/device", () => ({
  deviceGetVersion: vi.fn(),
}));

import { deviceGetVersion } from "@/ipc/device";

const ANSWERED = {
  firmwareVersion: "1.0.0.0",
  protocolVersion: "1.0.0.0",
  deviceKind: 2,
  error: null,
};

const REFUSED = {
  firmwareVersion: null,
  protocolVersion: null,
  deviceKind: null,
  error: "Unsupported CMD 0x07 (GetVersion).",
};

describe("useDeviceVersion", () => {
  beforeEach(() => {
    vi.mocked(deviceGetVersion).mockReset();
    vi.mocked(deviceGetVersion).mockResolvedValue(ANSWERED);
  });

  it("asks once for a device id and keeps both version strings and the device kind", async () => {
    const { result } = renderHook(() => useDeviceVersion(3));

    await waitFor(() => expect(result.current.firmwareVersion).toBe("1.0.0.0"));

    expect(deviceGetVersion).toHaveBeenCalledTimes(1);
    expect(deviceGetVersion).toHaveBeenCalledWith(3);
    expect(result.current.protocolVersion).toBe("1.0.0.0");
    expect(result.current.deviceKind).toBe(2);
    expect(result.current.error).toBeNull();
    expect(result.current.isLoading).toBe(false);
  });

  it("does not ask at all while the device id is null", () => {
    const { result } = renderHook(() => useDeviceVersion(null));

    expect(deviceGetVersion).not.toHaveBeenCalled();
    expect(result.current.firmwareVersion).toBeNull();
    expect(result.current.protocolVersion).toBeNull();
    expect(result.current.deviceKind).toBeNull();
    expect(result.current.isLoading).toBe(false);
  });

  it("keeps both versions null and carries the device's refusal as the error", async () => {
    vi.mocked(deviceGetVersion).mockResolvedValue(REFUSED);

    const { result } = renderHook(() => useDeviceVersion(3));

    await waitFor(() => expect(result.current.error).toBe(REFUSED.error));
    // **No invented version.** An old board must read as unknown, not as 0.0.0.0.
    expect(result.current.firmwareVersion).toBeNull();
    expect(result.current.protocolVersion).toBeNull();
    expect(result.current.deviceKind).toBeNull();
  });

  it("reports a rejected invoke as the error rather than throwing", async () => {
    vi.mocked(deviceGetVersion).mockRejectedValue(new Error("Not connected to a serial port"));

    const { result } = renderHook(() => useDeviceVersion(3));

    await waitFor(() => expect(result.current.error).toBe("Not connected to a serial port"));
    expect(result.current.firmwareVersion).toBeNull();
    expect(result.current.isLoading).toBe(false);
  });

  it("re-queries the same device when refresh is called", async () => {
    const { result } = renderHook(() => useDeviceVersion(3));
    await waitFor(() => expect(deviceGetVersion).toHaveBeenCalledTimes(1));

    act(() => result.current.refresh());

    await waitFor(() => expect(deviceGetVersion).toHaveBeenCalledTimes(2));
    expect(deviceGetVersion).toHaveBeenLastCalledWith(3);
  });

  it("queries again when the device id changes", async () => {
    const { result, rerender } = renderHook(({ deviceId }) => useDeviceVersion(deviceId), {
      initialProps: { deviceId: 3 },
    });
    await waitFor(() => expect(deviceGetVersion).toHaveBeenCalledWith(3));

    vi.mocked(deviceGetVersion).mockResolvedValue({
      firmwareVersion: "2.0.1.5",
      protocolVersion: "1.0.0.0",
      deviceKind: 2,
      error: null,
    });
    rerender({ deviceId: 7 });

    await waitFor(() => expect(result.current.firmwareVersion).toBe("2.0.1.5"));
    expect(deviceGetVersion).toHaveBeenCalledTimes(2);
    expect(deviceGetVersion).toHaveBeenLastCalledWith(7);
  });

  it("drops an answer that arrives after the device id moved on", async () => {
    // Device 3's answer is still in flight when the page switches to device 7; writing it into
    // the header would show device 3's firmware under device 7's name.
    let resolveThree: ((value: typeof ANSWERED) => void) | undefined;
    vi.mocked(deviceGetVersion).mockImplementationOnce(
      () => new Promise((resolve) => (resolveThree = resolve)),
    );
    vi.mocked(deviceGetVersion).mockResolvedValueOnce({
      firmwareVersion: "2.0.1.5",
      protocolVersion: "1.0.0.0",
      deviceKind: 2,
      error: null,
    });

    const { result, rerender } = renderHook(({ deviceId }) => useDeviceVersion(deviceId), {
      initialProps: { deviceId: 3 },
    });
    rerender({ deviceId: 7 });
    await waitFor(() => expect(result.current.firmwareVersion).toBe("2.0.1.5"));

    await act(async () => {
      resolveThree?.({
        firmwareVersion: "9.9.9.9",
        protocolVersion: "9.9.9.9",
        deviceKind: 1,
        error: null,
      });
    });

    expect(result.current.firmwareVersion).toBe("2.0.1.5");
  });
});
