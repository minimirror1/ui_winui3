import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { listen, type EventCallback, type UnlistenFn } from "@tauri-apps/api/event";
import { useSerialTrafficEvents } from "./useSerialTrafficEvents";
import {
  trafficComRawSetCapture,
  trafficComRawSnapshot,
  trafficDemoSetEnabled,
  trafficSerialSnapshot,
} from "@/ipc/diagnostics";
import { SERIAL_COMRAW_EVENT, SERIAL_TRAFFIC_EVENT } from "@/ipc/events";
import type { SerialTrafficBatch } from "@/ipc/SerialTrafficBatch";
import type { SerialTrafficEntryDto } from "@/ipc/SerialTrafficEntryDto";
import { FLUSH_INTERVAL_MS, useSerialMonitorStore } from "@/stores/serialMonitorStore";

vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@/ipc/diagnostics", () => ({
  trafficSerialSnapshot: vi.fn(),
  trafficComRawSnapshot: vi.fn(),
  trafficComRawSetCapture: vi.fn().mockResolvedValue(undefined),
  trafficDemoSetEnabled: vi.fn().mockResolvedValue(undefined),
}));

function entry(seq: number): SerialTrafficEntryDto {
  return { seq, timestampMs: seq, direction: "rx", line: `line ${seq}`, packet: null };
}

function batch(seqList: number[]): SerialTrafficBatch {
  return { entries: seqList.map(entry), counts: { tx: 0, rx: seqList.length, total: seqList.length } };
}

const callbacks = new Map<string, EventCallback<SerialTrafficBatch>>();
const resolvers: Array<() => void> = [];
const unlisten = vi.fn<UnlistenFn>();

function emit(name: string, payload: SerialTrafficBatch) {
  callbacks.get(name)?.({ event: name, id: 0, payload });
}

async function settle() {
  await act(async () => {
    for (let index = 0; index < 5; index += 1) {
      await Promise.resolve();
    }
  });
}

describe("useSerialTrafficEvents", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useSerialMonitorStore.getState().reset();
    vi.clearAllMocks();
    callbacks.clear();
    resolvers.length = 0;
    vi.mocked(listen).mockImplementation((name, callback) => {
      callbacks.set(name, callback as EventCallback<SerialTrafficBatch>);
      return new Promise<UnlistenFn>((resolve) => resolvers.push(() => resolve(unlisten)));
    });
    vi.mocked(trafficSerialSnapshot).mockResolvedValue(batch([1, 2, 3]));
    vi.mocked(trafficComRawSnapshot).mockResolvedValue(batch([1]));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("takes the snapshot only after both listeners are registered", async () => {
    renderHook(() => useSerialTrafficEvents());
    await settle();
    expect(trafficSerialSnapshot).not.toHaveBeenCalled();

    resolvers[0]();
    await settle();
    expect(trafficSerialSnapshot).not.toHaveBeenCalled();

    resolvers[1]();
    await settle();
    expect(trafficSerialSnapshot).toHaveBeenCalledTimes(1);
    expect(trafficComRawSnapshot).toHaveBeenCalledTimes(1);
  });

  it("keeps lines emitted before the snapshot resolves, without duplicating overlap", async () => {
    let resolveSnapshot!: (value: SerialTrafficBatch) => void;
    vi.mocked(trafficSerialSnapshot).mockReturnValue(
      new Promise((resolve) => {
        resolveSnapshot = resolve;
      }),
    );
    renderHook(() => useSerialTrafficEvents());
    resolvers.forEach((resolve) => resolve());
    await settle();

    act(() => {
      emit(SERIAL_TRAFFIC_EVENT, batch([3, 4]));
      emit(SERIAL_COMRAW_EVENT, batch([2]));
      vi.advanceTimersByTime(FLUSH_INTERVAL_MS);
    });
    resolveSnapshot(batch([1, 2, 3]));
    await settle();

    const state = useSerialMonitorStore.getState();
    expect(state.entries.map((item) => item.seq)).toEqual([1, 2, 3, 4]);
    expect(state.comRawEntries.map((item) => item.seq)).toEqual([1, 2]);
  });

  it("does not hydrate when unmounted before the listeners resolve, and tears everything down", async () => {
    const { unmount } = renderHook(() => useSerialTrafficEvents());
    unmount();
    resolvers.forEach((resolve) => resolve());
    await settle();

    expect(trafficSerialSnapshot).not.toHaveBeenCalled();
    expect(unlisten).toHaveBeenCalledTimes(2);
    expect(trafficComRawSetCapture).toHaveBeenCalledWith(false);
    expect(trafficDemoSetEnabled).toHaveBeenCalledWith(false);
  });

  it("still hydrates when listen() fails (no Tauri backend)", async () => {
    vi.mocked(listen).mockRejectedValue(new Error("no tauri"));
    renderHook(() => useSerialTrafficEvents());
    await settle();

    expect(useSerialMonitorStore.getState().entries.map((item) => item.seq)).toEqual([1, 2, 3]);
  });
});
