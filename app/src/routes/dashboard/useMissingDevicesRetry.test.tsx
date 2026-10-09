import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { deviceRosterAdopt, devicePingSilent } from "@/ipc/device";
import { reportMissingDevices } from "@/lib/missingDevicesReport";
import { RETRY_INTERVAL_MS } from "@/lib/missingDevicesRetry";
import { connectionInitialState, useConnectionStore } from "@/stores/connectionStore";
import { useDeviceStore } from "@/stores/deviceStore";
import { missingDevicesInitialState, useMissingDevicesStore } from "@/stores/missingDevicesStore";
import { savedDevicesInitialState, useSavedDevicesStore } from "@/stores/savedDevicesStore";
import { useMissingDevicesRetry } from "./useMissingDevicesRetry";
import type { DeviceDto } from "@/ipc/DeviceDto";
import type { SavedDeviceListDto } from "@/ipc/SavedDeviceListDto";

vi.mock("@/ipc/device", () => ({
  devicePingSilent: vi.fn(),
  deviceRosterAdopt: vi.fn(),
}));
vi.mock("@/lib/missingDevicesReport", () => ({
  reportMissingDevices: vi.fn().mockResolvedValue(undefined),
}));

// §10 F5 — the hook pings through `deviceRosterAdopt`; `devicePingSilent` stays mocked only so
// the dedicated test below can assert it is *not* called.
const mockPing = vi.mocked(devicePingSilent);
const mockAdopt = vi.mocked(deviceRosterAdopt);
const mockReport = vi.mocked(reportMissingDevices);

function device(overrides: Partial<DeviceDto>): DeviceDto {
  return {
    id: 1,
    name: "Device 1",
    isConnected: true,
    statusMessage: "Unknown",
    motionTotalTimeMs: 0,
    motionCurrentTimeMs: 0,
    motionState: "Idle",
    cardStatus: "Idle",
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

function savedList(overrides: Partial<SavedDeviceListDto> = {}): SavedDeviceListDto {
  return {
    version: 1,
    savedAt: "2026-10-09T03:12:45Z",
    devices: [{ id: 1, name: "Device 1", note: null }],
    ...overrides,
  };
}

function resetStores() {
  useDeviceStore.setState({
    devices: {},
    order: [],
    lastSeenAt: {},
    isScanning: false,
    scanProgress: null,
    scanLog: [],
    lastScan: null,
  });
  useSavedDevicesStore.setState(savedDevicesInitialState);
  useMissingDevicesStore.setState(missingDevicesInitialState);
  useConnectionStore.setState(connectionInitialState);
}

describe("useMissingDevicesRetry", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mockPing.mockReset();
    mockAdopt.mockReset();
    mockReport.mockClear();
    resetStores();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("reports once and starts the retry when a scan completes with a saved list and a missing id", () => {
    useSavedDevicesStore.setState({ list: savedList(), loaded: true });
    useDeviceStore.setState({
      devices: {},
      order: [],
      lastScan: { seq: 1, startId: 1, endId: 10, trigger: "boot", completedAt: Date.now(), failed: false },
    });

    renderHook(() => useMissingDevicesRetry());

    expect(mockReport).toHaveBeenCalledTimes(1);
    expect(mockReport).toHaveBeenCalledWith(
      expect.objectContaining({ missingIds: [1], scanTrigger: "boot" }),
    );
    expect(useMissingDevicesStore.getState().phase).toBe("waiting");
  });

  it("does nothing when no saved list is loaded", () => {
    useDeviceStore.setState({
      lastScan: { seq: 1, startId: 1, endId: 10, trigger: "boot", completedAt: Date.now(), failed: false },
    });

    renderHook(() => useMissingDevicesRetry());

    expect(mockReport).not.toHaveBeenCalled();
    expect(useMissingDevicesStore.getState().phase).toBe("idle");
  });

  it("cancels the retry when a manual scan starts", () => {
    useSavedDevicesStore.setState({ list: savedList(), loaded: true });
    useDeviceStore.setState({
      lastScan: { seq: 1, startId: 1, endId: 10, trigger: "boot", completedAt: Date.now(), failed: false },
    });

    renderHook(() => useMissingDevicesRetry());
    expect(useMissingDevicesStore.getState().phase).toBe("waiting");

    act(() => {
      useDeviceStore.setState({ isScanning: true });
    });

    expect(useMissingDevicesStore.getState()).toMatchObject({ phase: "done", outcome: "cancelled" });
  });

  it("cancels the retry on disconnect", () => {
    useConnectionStore.setState({
      status: { ...connectionInitialState.status, connected: true },
    });
    useSavedDevicesStore.setState({ list: savedList(), loaded: true });
    useDeviceStore.setState({
      lastScan: { seq: 1, startId: 1, endId: 10, trigger: "boot", completedAt: Date.now(), failed: false },
    });

    renderHook(() => useMissingDevicesRetry());
    expect(useMissingDevicesStore.getState().phase).toBe("waiting");

    act(() => {
      useConnectionStore.setState({
        status: { ...connectionInitialState.status, connected: false },
      });
    });

    expect(useMissingDevicesStore.getState()).toMatchObject({ phase: "done", outcome: "cancelled" });
  });

  it("cancels the retry on unmount", () => {
    useSavedDevicesStore.setState({ list: savedList(), loaded: true });
    useDeviceStore.setState({
      lastScan: { seq: 1, startId: 1, endId: 10, trigger: "boot", completedAt: Date.now(), failed: false },
    });

    const { unmount } = renderHook(() => useMissingDevicesRetry());
    expect(useMissingDevicesStore.getState().phase).toBe("waiting");

    unmount();

    expect(useMissingDevicesStore.getState()).toMatchObject({ phase: "done", outcome: "cancelled" });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("runs the compare once the saved list finishes loading after the scan completed", () => {
    useDeviceStore.setState({
      lastScan: { seq: 1, startId: 1, endId: 10, trigger: "boot", completedAt: Date.now(), failed: false },
    });

    renderHook(() => useMissingDevicesRetry());
    expect(mockReport).not.toHaveBeenCalled();

    act(() => {
      useSavedDevicesStore.setState({ list: savedList(), loaded: true });
    });

    expect(mockReport).toHaveBeenCalledTimes(1);
    expect(useMissingDevicesStore.getState().phase).toBe("waiting");
  });

  it("handles the same lastScan.seq only once across a remount", () => {
    useSavedDevicesStore.setState({ list: savedList(), loaded: true });
    useDeviceStore.setState({
      lastScan: { seq: 1, startId: 1, endId: 10, trigger: "boot", completedAt: Date.now(), failed: false },
    });

    const { unmount } = renderHook(() => useMissingDevicesRetry());
    expect(mockReport).toHaveBeenCalledTimes(1);
    unmount();

    renderHook(() => useMissingDevicesRetry());

    expect(mockReport).toHaveBeenCalledTimes(1);
  });

  it("recovers a device via retry and appends it to the grid", async () => {
    mockAdopt.mockResolvedValue(device({ id: 1 }));
    useSavedDevicesStore.setState({ list: savedList(), loaded: true });
    useDeviceStore.setState({
      lastScan: { seq: 1, startId: 1, endId: 10, trigger: "boot", completedAt: Date.now(), failed: false },
    });

    renderHook(() => useMissingDevicesRetry());

    await act(async () => {
      await vi.advanceTimersByTimeAsync(RETRY_INTERVAL_MS);
    });

    expect(useDeviceStore.getState().devices[1]).toMatchObject({ id: 1 });
    expect(useMissingDevicesStore.getState()).toMatchObject({ phase: "done", outcome: "all-found" });
  });

  it("pings through deviceRosterAdopt rather than devicePingSilent (§10 F5)", async () => {
    mockAdopt.mockResolvedValue(device({ id: 1 }));
    useSavedDevicesStore.setState({ list: savedList(), loaded: true });
    useDeviceStore.setState({
      lastScan: { seq: 1, startId: 1, endId: 10, trigger: "boot", completedAt: Date.now(), failed: false },
    });

    renderHook(() => useMissingDevicesRetry());

    await act(async () => {
      await vi.advanceTimersByTimeAsync(RETRY_INTERVAL_MS);
    });

    expect(mockAdopt).toHaveBeenCalledWith(1);
    expect(mockPing).not.toHaveBeenCalled();
  });
});
