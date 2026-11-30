import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  FLUSH_BATCH_LIMIT,
  FLUSH_INTERVAL_MS,
  MAX_ENTRIES,
  PENDING_LIMIT,
  useSerialMonitorStore,
} from "./serialMonitorStore";
import { buildExportText } from "@/routes/serial-monitor/export";
import type { SerialTrafficBatch } from "@/ipc/SerialTrafficBatch";
import type { SerialTrafficEntryDto } from "@/ipc/SerialTrafficEntryDto";

vi.mock("@/ipc/diagnostics", () => ({}));

/** t19-c12a — ingestion under bursts far above what one 75ms Rust batch carries. */

function entry(seq: number): SerialTrafficEntryDto {
  return {
    seq,
    timestampMs: 1_700_000_000_000 + seq,
    direction: seq % 2 === 0 ? "rx" : "tx",
    line: `line ${seq}`,
    packet: null,
  };
}

function range(count: number, from = 1): SerialTrafficEntryDto[] {
  return Array.from({ length: count }, (_, index) => entry(from + index));
}

function batch(entries: SerialTrafficEntryDto[], total: number): SerialTrafficBatch {
  return { entries, counts: { tx: 0, rx: 0, total } };
}

const store = () => useSerialMonitorStore.getState();

let lastQueued = 0;

/** Advances flush ticks until the last queued `seq` is shown (bounded, so a bug fails, not hangs). */
function drain() {
  for (let tick = 0; tick < 200 && store().entries.at(-1)?.seq !== lastQueued; tick += 1) {
    vi.advanceTimersByTime(FLUSH_INTERVAL_MS);
  }
}

describe("serialMonitorStore bursts", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    store().reset();
  });

  afterEach(() => {
    store().reset();
    vi.useRealTimers();
  });

  it("ingests 25 × 1,000 lines with bounded, ordered output and live counts", () => {
    const started = performance.now();
    const all: SerialTrafficEntryDto[] = [];
    for (let event = 0; event < 25; event += 1) {
      const entries = range(1_000, event * 1_000 + 1);
      all.push(...entries);
      store().queueSerial(batch(entries, (event + 1) * 1_000));
      // Counts are live per event, before any flush.
      expect(store().counts.total).toBe((event + 1) * 1_000);
      vi.advanceTimersByTime(FLUSH_INTERVAL_MS);
    }
    lastQueued = 25_000;
    drain();

    const entries = store().entries;
    expect(entries.length).toBeLessThanOrEqual(MAX_ENTRIES);
    expect(entries.at(-1)?.seq).toBe(25_000);
    for (let index = 1; index < entries.length; index += 1) {
      expect(entries[index].seq).toBeGreaterThan(entries[index - 1].seq);
    }
    // Export text for the shown tail matches the formatter over the same source rows.
    const shownSeqs = new Set(entries.map((item) => item.seq));
    const source = all.filter((item) => shownSeqs.has(item.seq));
    expect(buildExportText("serial", entries)).toBe(buildExportText("serial", source));
    expect(buildExportText("serial", entries.slice(-2)).split("\n")).toEqual([
      expect.stringMatching(/^.*\[\d\d:\d\d:\d\d\.\d{3}\]line 24999$/),
      expect.stringMatching(/^.*\[\d\d:\d\d:\d\d\.\d{3}\]line 25000$/),
    ]);

    expect(performance.now() - started).toBeLessThan(1_000);
  });

  it("drains at most FLUSH_BATCH_LIMIT per tick during a burst", () => {
    store().queueSerial(batch(range(1_000), 1_000));
    vi.advanceTimersByTime(FLUSH_INTERVAL_MS);
    expect(store().entries).toHaveLength(FLUSH_BATCH_LIMIT);
  });

  it("keeps only the newest PENDING_LIMIT while paused across many events", () => {
    store().setPaused(true);
    for (let event = 0; event < 25; event += 1) {
      store().queueSerial(batch(range(1_000, event * 1_000 + 1), (event + 1) * 1_000));
    }
    vi.advanceTimersByTime(FLUSH_INTERVAL_MS * 5);
    expect(store().entries).toHaveLength(0);
    expect(store().counts.total).toBe(25_000);

    store().setPaused(false);
    lastQueued = 25_000;
    drain();
    const entries = store().entries;
    expect(entries).toHaveLength(PENDING_LIMIT);
    expect(entries[0].seq).toBe(25_000 - PENDING_LIMIT + 1);
    expect(entries.at(-1)?.seq).toBe(25_000);
  });

  it("accepts a single 200,000-entry batch without a call-stack RangeError", () => {
    expect(() => store().queueSerial(batch(range(200_000), 200_000))).not.toThrow();
    store().setPaused(false);
    lastQueued = 200_000;
    drain();
    const entries = store().entries;
    expect(entries).toHaveLength(PENDING_LIMIT);
    expect(entries[0].seq).toBe(200_000 - PENDING_LIMIT + 1);
    expect(entries.at(-1)?.seq).toBe(200_000);
  });

  it("does the same for the COM-raw queue", () => {
    expect(() => store().queueComRaw(batch(range(200_000), 0))).not.toThrow();
    vi.advanceTimersByTime(FLUSH_INTERVAL_MS);
    expect(store().comRawEntries[0].seq).toBe(200_000 - PENDING_LIMIT + 1);
  });
});
