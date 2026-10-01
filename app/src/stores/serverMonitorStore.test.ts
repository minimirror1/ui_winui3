import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useServerMonitorStore } from "./serverMonitorStore";
import type { BackendTrafficBatchDto } from "@/ipc/BackendTrafficBatchDto";
import type { BackendTrafficCountsDto } from "@/ipc/BackendTrafficCountsDto";

const trafficBackendSnapshot = vi.fn();
const trafficBackendClearCounts = vi.fn();

vi.mock("@/ipc/serverMonitor", () => ({
  trafficBackendSnapshot: (...args: unknown[]) => trafficBackendSnapshot(...args),
  trafficBackendClearCounts: (...args: unknown[]) => trafficBackendClearCounts(...args),
}));

function batch(overrides: Partial<BackendTrafficBatchDto> = {}): BackendTrafficBatchDto {
  return {
    status: {
      serverUrl: "https://example.invalid",
      isServerOnline: true,
      isUplinkActive: false,
      isDownlinkActive: false,
      lastSuccessAt: 1_700_000_000_000,
      lastFailureAt: null,
      lastErrorMessage: null,
    },
    counts: { requestCount: 1, responseCount: 1, errorCount: 0, totalCount: 2 },
    entries: [
      {
        timestampMs: 1_700_000_000_000,
        phase: "Response",
        method: "GET",
        path: "/v1/service/stores",
        statusCode: 200,
        durationMs: 25,
        message: "OK",
      },
    ],
    ...overrides,
  };
}

describe("useServerMonitorStore", () => {
  beforeEach(() => {
    trafficBackendSnapshot.mockReset();
    trafficBackendClearCounts.mockReset();
    useServerMonitorStore.getState().reset();
  });

  afterEach(() => {
    useServerMonitorStore.getState().reset();
  });

  it("hydrate projects the snapshot's status, counts and entries", async () => {
    trafficBackendSnapshot.mockResolvedValue(batch());

    await useServerMonitorStore.getState().hydrate();

    const state = useServerMonitorStore.getState();
    expect(state.status.serverUrl).toBe("https://example.invalid");
    expect(state.status.isServerOnline).toBe(true);
    expect(state.counts.totalCount).toBe(2);
    expect(state.entries).toHaveLength(1);
    expect(state.entries[0].method).toBe("GET");
    expect(state.entries[0].path).toBe("/v1/service/stores");
  });

  it("applyBatch replaces status/counts/entries without an IPC round trip", () => {
    useServerMonitorStore.getState().applyBatch(batch({ counts: { requestCount: 2, responseCount: 2, errorCount: 1, totalCount: 5 } }));

    expect(useServerMonitorStore.getState().counts.totalCount).toBe(5);
    expect(trafficBackendSnapshot).not.toHaveBeenCalled();
  });

  it("clearCounts resets counts but leaves entries alone", async () => {
    useServerMonitorStore.getState().applyBatch(batch());
    const zeroed: BackendTrafficCountsDto = {
      requestCount: 0,
      responseCount: 0,
      errorCount: 0,
      totalCount: 0,
    };
    trafficBackendClearCounts.mockResolvedValue(zeroed);

    await useServerMonitorStore.getState().clearCounts();

    const state = useServerMonitorStore.getState();
    expect(state.counts).toEqual(zeroed);
    expect(state.entries).toHaveLength(1);
  });

  it("toggleSelected adds and removes a row index", () => {
    useServerMonitorStore.getState().toggleSelected(0);
    expect(useServerMonitorStore.getState().selected.has(0)).toBe(true);

    useServerMonitorStore.getState().toggleSelected(0);
    expect(useServerMonitorStore.getState().selected.has(0)).toBe(false);
  });

  it("clearSelection empties the selection", () => {
    useServerMonitorStore.getState().toggleSelected(0);
    useServerMonitorStore.getState().toggleSelected(1);

    useServerMonitorStore.getState().clearSelection();

    expect(useServerMonitorStore.getState().selected.size).toBe(0);
  });

  it("reset drops status/counts/entries/selection back to defaults", () => {
    useServerMonitorStore.getState().applyBatch(batch());
    useServerMonitorStore.getState().toggleSelected(0);

    useServerMonitorStore.getState().reset();

    const state = useServerMonitorStore.getState();
    expect(state.entries).toHaveLength(0);
    expect(state.counts.totalCount).toBe(0);
    expect(state.status.isServerOnline).toBe(false);
    expect(state.selected.size).toBe(0);
  });
});
