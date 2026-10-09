import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createMissingDevicesRetry,
  RETRY_INTERVAL_MS,
  type RetryDeps,
  type RetryState,
} from "./missingDevicesRetry";
import type { DeviceDto } from "@/ipc/DeviceDto";

function device(id: number): DeviceDto {
  return {
    id,
    name: `Device ${id}`,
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
  };
}

function buildDeps() {
  const states: RetryState[] = [];
  const pingMock = vi.fn<(id: number) => Promise<DeviceDto | null>>();
  const onFound = vi.fn();
  const onLog = vi.fn();
  const isScanningRef = { current: false };

  const deps: RetryDeps = {
    ping: pingMock,
    isScanning: () => isScanningRef.current,
    onFound,
    onLog,
    onChange: (state) => states.push(state),
    now: () => Date.now(),
    setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
    clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>),
  };

  return { deps, states, pingMock, onFound, onLog, isScanningRef };
}

describe("missingDevicesRetry", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("start() moves to waiting with nextAttemptAt = now + 10s", () => {
    const { deps, states } = buildDeps();
    const retry = createMissingDevicesRetry(deps);
    const now = Date.now();

    retry.start([2, 1]);

    expect(states).toHaveLength(1);
    expect(states[0]).toMatchObject({
      phase: "waiting",
      missingIds: [1, 2],
      attempt: 1,
      nextAttemptAt: now + RETRY_INTERVAL_MS,
    });
  });

  it("does not ping before the 10s timer fires", async () => {
    const { deps, pingMock } = buildDeps();
    const retry = createMissingDevicesRetry(deps);

    retry.start([1]);
    await vi.advanceTimersByTimeAsync(RETRY_INTERVAL_MS - 1);

    expect(pingMock).not.toHaveBeenCalled();
  });

  it("pings the missing ids sequentially in ascending order", async () => {
    const { deps, pingMock } = buildDeps();
    pingMock.mockResolvedValue(null);
    const retry = createMissingDevicesRetry(deps);

    retry.start([3, 1, 2]);
    await vi.advanceTimersByTimeAsync(RETRY_INTERVAL_MS);

    expect(pingMock.mock.calls.map((call) => call[0])).toEqual([1, 2, 3]);
  });

  it("removes a found id and calls onFound", async () => {
    const { deps, pingMock, onFound } = buildDeps();
    pingMock.mockImplementation(async (id: number) => (id === 1 ? device(1) : null));
    const retry = createMissingDevicesRetry(deps);

    retry.start([1, 2]);
    await vi.advanceTimersByTimeAsync(RETRY_INTERVAL_MS);

    expect(onFound).toHaveBeenCalledWith(device(1));
    expect(retry.getState().missingIds).toEqual([2]);
  });

  it("reaches all-found with no further timer once every id is found", async () => {
    const { deps, pingMock } = buildDeps();
    pingMock.mockResolvedValue(device(1));
    const retry = createMissingDevicesRetry(deps);

    retry.start([1]);
    await vi.advanceTimersByTimeAsync(RETRY_INTERVAL_MS);

    expect(retry.getState()).toMatchObject({
      phase: "done",
      outcome: "all-found",
      missingIds: [],
    });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("reaches exhausted after exactly 3 rounds when every ping misses", async () => {
    const { deps, pingMock } = buildDeps();
    pingMock.mockResolvedValue(null);
    const retry = createMissingDevicesRetry(deps);

    retry.start([1, 2]);
    await vi.advanceTimersByTimeAsync(RETRY_INTERVAL_MS);
    await vi.advanceTimersByTimeAsync(RETRY_INTERVAL_MS);
    await vi.advanceTimersByTimeAsync(RETRY_INTERVAL_MS);

    expect(retry.getState()).toMatchObject({ phase: "done", outcome: "exhausted", attempt: 3 });
    expect(pingMock).toHaveBeenCalledTimes(6);
  });

  it("cancel() clears the pending timer", () => {
    const { deps } = buildDeps();
    const retry = createMissingDevicesRetry(deps);

    retry.start([1]);
    retry.cancel();

    expect(vi.getTimerCount()).toBe(0);
    expect(retry.getState()).toMatchObject({ phase: "done", outcome: "cancelled" });
  });

  it("treats a scan starting before the timer fires as cancelled", async () => {
    const { deps, isScanningRef, pingMock } = buildDeps();
    const retry = createMissingDevicesRetry(deps);

    retry.start([1]);
    isScanningRef.current = true;
    await vi.advanceTimersByTimeAsync(RETRY_INTERVAL_MS);

    expect(retry.getState()).toMatchObject({ phase: "done", outcome: "cancelled" });
    expect(pingMock).not.toHaveBeenCalled();
  });

  it("ignores a ping that resolves after cancel()", async () => {
    const { deps, pingMock, onFound } = buildDeps();
    let resolvePing: (device: DeviceDto | null) => void = () => {};
    pingMock.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolvePing = resolve;
        }),
    );
    const retry = createMissingDevicesRetry(deps);

    retry.start([1]);
    await vi.advanceTimersByTimeAsync(RETRY_INTERVAL_MS);
    retry.cancel();
    resolvePing(device(1));
    await Promise.resolve();
    await Promise.resolve();

    expect(onFound).not.toHaveBeenCalled();
  });

  it("counts a rejection as a miss", async () => {
    const { deps, pingMock, onLog } = buildDeps();
    pingMock.mockRejectedValue(new Error("timeout"));
    const retry = createMissingDevicesRetry(deps);

    retry.start([1]);
    await vi.advanceTimersByTimeAsync(RETRY_INTERVAL_MS);

    expect(onLog).toHaveBeenCalledWith({ id: 1, found: false, attempt: 1 });
    expect(retry.getState().missingIds).toEqual([1]);
  });

  it("start([]) is a no-op", () => {
    const { deps, states } = buildDeps();
    const retry = createMissingDevicesRetry(deps);

    retry.start([]);

    expect(states).toHaveLength(0);
    expect(retry.getState().phase).toBe("idle");
  });

  it("retryNow() fires the pending round immediately instead of waiting for the 10s timer", () => {
    const { deps, pingMock } = buildDeps();
    pingMock.mockResolvedValue(null);
    const retry = createMissingDevicesRetry(deps);

    retry.start([1]);
    retry.retryNow();

    expect(pingMock).toHaveBeenCalledWith(1);
    expect(retry.getState()).toMatchObject({ phase: "pinging", attempt: 1 });
  });

  it("retryNow() does nothing while idle or already pinging", async () => {
    const { deps, pingMock } = buildDeps();
    const retry = createMissingDevicesRetry(deps);

    retry.retryNow();
    expect(retry.getState().phase).toBe("idle");
    expect(pingMock).not.toHaveBeenCalled();

    let resolvePing: (device: DeviceDto | null) => void = () => {};
    pingMock.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolvePing = resolve;
        }),
    );
    retry.start([1]);
    await vi.advanceTimersByTimeAsync(RETRY_INTERVAL_MS);
    expect(retry.getState().phase).toBe("pinging");

    retry.retryNow();
    expect(pingMock).toHaveBeenCalledTimes(1);

    resolvePing(null);
  });

  it("start() while already running restarts at attempt 1 with the new ids", async () => {
    const { deps, pingMock } = buildDeps();
    pingMock.mockResolvedValue(null);
    const retry = createMissingDevicesRetry(deps);

    retry.start([1]);
    retry.start([2, 3]);

    expect(retry.getState()).toMatchObject({ phase: "waiting", attempt: 1, missingIds: [2, 3] });

    await vi.advanceTimersByTimeAsync(RETRY_INTERVAL_MS);
    expect(pingMock.mock.calls.map((call) => call[0])).toEqual([2, 3]);
  });
});
