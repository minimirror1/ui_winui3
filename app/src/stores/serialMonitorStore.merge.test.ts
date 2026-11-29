import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FLUSH_INTERVAL_MS, MAX_ENTRIES, mergeBySeq, useSerialMonitorStore } from "./serialMonitorStore";
import {
  trafficComRawClear,
  trafficComRawSnapshot,
  trafficSerialClear,
  trafficSerialSnapshot,
} from "@/ipc/diagnostics";
import type { SerialTrafficBatch } from "@/ipc/SerialTrafficBatch";
import type { SerialTrafficEntryDto } from "@/ipc/SerialTrafficEntryDto";

vi.mock("@/ipc/diagnostics", () => ({
  trafficSerialSnapshot: vi.fn(),
  trafficComRawSnapshot: vi.fn(),
  trafficSerialClear: vi.fn(),
  trafficSerialClearCounts: vi.fn().mockResolvedValue({ tx: 0, rx: 0, total: 0 }),
  trafficComRawClear: vi.fn(),
  trafficComRawSetCapture: vi.fn().mockResolvedValue(undefined),
  trafficDemoSetEnabled: vi.fn().mockResolvedValue(undefined),
}));

function entry(seq: number): SerialTrafficEntryDto {
  return { seq, timestampMs: seq, direction: "tx", line: `line ${seq}`, packet: null };
}

function range(from: number, to: number): SerialTrafficEntryDto[] {
  return Array.from({ length: to - from + 1 }, (_, index) => entry(from + index));
}

function batch(entries: SerialTrafficEntryDto[]): SerialTrafficBatch {
  return { entries, counts: { tx: entries.length, rx: 0, total: entries.length } };
}

/** A promise the test resolves by hand, for an IPC call that is "in flight". */
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

const seqs = (list: SerialTrafficEntryDto[]) => list.map((item) => item.seq);
const store = () => useSerialMonitorStore.getState();

function tick() {
  vi.advanceTimersByTime(FLUSH_INTERVAL_MS);
}

describe("mergeBySeq", () => {
  it("unions, de-duplicates and sorts by seq", () => {
    expect(seqs(mergeBySeq(range(4, 6), [entry(1), entry(5), entry(7)], 100))).toEqual([
      1, 4, 5, 6, 7,
    ]);
  });

  it("keeps the first list's object on a duplicate seq", () => {
    const shown = entry(5);
    expect(mergeBySeq([shown], [entry(5)], 10)[0]).toBe(shown);
  });

  it("caps to the newest entries", () => {
    expect(seqs(mergeBySeq(range(1, 5), range(4, 8), 3))).toEqual([6, 7, 8]);
  });
});

describe("serialMonitorStore hydrate/clear vs live traffic", () => {
  let serialSnapshot: ReturnType<typeof deferred<SerialTrafficBatch>>;
  let comRawSnapshot: ReturnType<typeof deferred<SerialTrafficBatch>>;

  beforeEach(() => {
    vi.useFakeTimers();
    store().reset();
    serialSnapshot = deferred();
    comRawSnapshot = deferred();
    vi.mocked(trafficSerialSnapshot).mockReset().mockReturnValue(serialSnapshot.promise);
    vi.mocked(trafficComRawSnapshot).mockReset().mockReturnValue(comRawSnapshot.promise);
    vi.mocked(trafficSerialClear).mockReset().mockResolvedValue(undefined);
    vi.mocked(trafficComRawClear).mockReset().mockResolvedValue(undefined);
  });

  afterEach(() => {
    store().reset();
    vi.useRealTimers();
  });

  it("keeps a live batch flushed while the snapshot is in flight", async () => {
    const hydrating = store().hydrate();
    store().queueSerial(batch(range(11, 12)));
    tick();
    expect(seqs(store().entries)).toEqual([11, 12]);

    serialSnapshot.resolve(batch(range(1, 10)));
    comRawSnapshot.resolve(batch([]));
    await hydrating;

    expect(seqs(store().entries)).toEqual(range(1, 12).map((item) => item.seq));
  });

  it("does not duplicate lines that are both in the snapshot and shown or queued", async () => {
    const hydrating = store().hydrate();
    store().queueSerial(batch(range(8, 9)));
    tick();
    // Queued, not yet flushed when the snapshot lands: 10 is in the snapshot, 11 is not.
    store().queueSerial(batch(range(10, 11)));

    serialSnapshot.resolve(batch(range(1, 10)));
    comRawSnapshot.resolve(batch([]));
    await hydrating;
    tick();

    expect(seqs(store().entries)).toEqual(range(1, 11).map((item) => item.seq));
  });

  it("does not append a line the snapshot already showed when its event arrives later", async () => {
    const hydrating = store().hydrate();
    serialSnapshot.resolve(batch(range(1, 5)));
    comRawSnapshot.resolve(batch([]));
    await hydrating;

    // The backend's snapshot includes frames it has not emitted yet; their event comes after.
    store().queueSerial(batch(range(4, 6)));
    tick();

    expect(seqs(store().entries)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it("keeps events that arrive before the snapshot resolves, also while paused", async () => {
    store().setPaused(true);
    const hydrating = store().hydrate();
    store().queueSerial(batch(range(3, 4)));
    tick();

    serialSnapshot.resolve(batch(range(1, 3)));
    comRawSnapshot.resolve(batch([]));
    await hydrating;

    // Paused: the snapshot (history) is shown, the live queue is held — minus what it duplicated.
    expect(seqs(store().entries)).toEqual([1, 2, 3]);
    store().setPaused(false);
    expect(seqs(store().entries)).toEqual([1, 2, 3, 4]);
  });

  it("ignores a hydrate that resolves after reset()", async () => {
    const hydrating = store().hydrate();
    store().reset();

    serialSnapshot.resolve(batch(range(1, 3)));
    comRawSnapshot.resolve(batch(range(1, 3)));
    await hydrating;

    expect(store().entries).toEqual([]);
    expect(store().comRawEntries).toEqual([]);
    expect(store().counts.total).toBe(0);
  });

  it("ignores a hydrate that resolves after clear()", async () => {
    const hydrating = store().hydrate();
    await store().clear();

    serialSnapshot.resolve(batch(range(1, 3)));
    comRawSnapshot.resolve(batch(range(1, 3)));
    await hydrating;

    expect(store().entries).toEqual([]);
    expect(store().comRawEntries).toEqual([]);
  });

  it("clear() during an in-flight flush never resurrects pre-clear lines and keeps post-clear ones", async () => {
    store().queueSerial(batch(range(1, 3)));
    tick();
    store().queueSerial(batch(range(4, 5))); // queued before the clear: must not appear
    store().queueComRaw(batch(range(1, 2)));

    const backendClear = deferred<void>();
    vi.mocked(trafficSerialClear).mockReturnValue(backendClear.promise);
    const clearing = store().clear();

    // While the backend clear is in flight: a late pre-clear event and a new line both arrive.
    store().queueSerial(batch([entry(5), entry(6)]));
    store().queueComRaw(batch([entry(2), entry(3)]));
    tick();

    backendClear.resolve();
    await clearing;
    expect(seqs(store().entries)).toEqual([6]);
    expect(seqs(store().comRawEntries)).toEqual([3]);

    store().queueSerial(batch([entry(7)]));
    tick();
    expect(seqs(store().entries)).toEqual([6, 7]);
  });

  it("treats a seq at or below the clear watermark as a pre-clear line, even from a snapshot", async () => {
    store().queueSerial(batch(range(1, 10)));
    tick();
    await store().clear();

    // The backend never rewinds `seq` on clear, so anything ≤ 10 can only be a pre-clear line.
    store().queueSerial(batch([entry(3), entry(11)]));
    tick();
    const hydrating = store().hydrate();
    serialSnapshot.resolve(batch(range(9, 12)));
    comRawSnapshot.resolve(batch([]));
    await hydrating;

    expect(seqs(store().entries)).toEqual([11, 12]);
  });

  it("honours the cap on hydrate, keeping the newest", async () => {
    const hydrating = store().hydrate();
    store().queueSerial(batch([entry(MAX_ENTRIES + 5)]));
    tick();
    serialSnapshot.resolve(batch(range(1, MAX_ENTRIES + 4)));
    comRawSnapshot.resolve(batch(range(1, MAX_ENTRIES + 1)));
    await hydrating;

    const entries = store().entries;
    expect(entries).toHaveLength(MAX_ENTRIES);
    expect(entries[0].seq).toBe(6);
    expect(entries.at(-1)?.seq).toBe(MAX_ENTRIES + 5);
    expect(store().comRawEntries).toHaveLength(MAX_ENTRIES);
    expect(store().comRawEntries[0].seq).toBe(2);
  });

  it("merges the COM-raw snapshot with live COM-raw lines the same way", async () => {
    const hydrating = store().hydrate();
    store().queueComRaw(batch(range(5, 6)));
    tick();
    store().queueComRaw(batch(range(6, 7)));

    serialSnapshot.resolve(batch([]));
    comRawSnapshot.resolve(batch(range(1, 6)));
    await hydrating;
    tick();

    expect(seqs(store().comRawEntries)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });
});
