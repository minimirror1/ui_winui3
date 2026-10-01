import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useTimeSyncEvents } from "./useTimeSyncEvents";
import { useTimeSyncStore } from "@/stores/timeSyncStore";
import type { TimeSyncStatusDto } from "@/ipc/TimeSyncStatusDto";

let listenCallback: ((event: { payload: unknown }) => void) | undefined;
const unlisten = vi.fn();

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn((_event: string, callback: (event: { payload: unknown }) => void) => {
    listenCallback = callback;
    return Promise.resolve(unlisten);
  }),
}));

const SYNCED: TimeSyncStatusDto = {
  isSynchronized: true,
  syncedServer: "time.windows.com",
  lastSyncUtc: "2026-01-01T00:00:00.000Z",
  correctionSeconds: 1.5,
  lastError: null,
};

describe("useTimeSyncEvents", () => {
  beforeEach(() => {
    listenCallback = undefined;
    unlisten.mockClear();
    useTimeSyncStore.setState({
      status: {
        isSynchronized: false,
        syncedServer: null,
        lastSyncUtc: null,
        correctionSeconds: 0,
        lastError: null,
      },
    });
  });

  it("applies a time://sync-status event onto the shared timeSyncStore", () => {
    renderHook(() => useTimeSyncEvents());

    expect(listenCallback).toBeDefined();
    act(() => {
      listenCallback?.({ payload: SYNCED });
    });

    expect(useTimeSyncStore.getState().status).toEqual(SYNCED);
  });

  it("calls the Tauri unlisten handle once unmounted", async () => {
    const { unmount } = renderHook(() => useTimeSyncEvents());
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
