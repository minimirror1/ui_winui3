import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ALL,
  FLUSH_BATCH_LIMIT,
  FLUSH_INTERVAL_MS,
  MAX_ENTRIES,
  PENDING_LIMIT,
  selectPacketFilterOptions,
  selectParseErrorCount,
  selectVisibleEntries,
  selectVisiblePackets,
  useSerialMonitorStore,
} from "./serialMonitorStore";
import type { PacketSummaryDto } from "@/ipc/PacketSummaryDto";
import type { SerialTrafficBatch } from "@/ipc/SerialTrafficBatch";
import type { SerialTrafficEntryDto } from "@/ipc/SerialTrafficEntryDto";
import type { TrafficDirectionDto } from "@/ipc/TrafficDirectionDto";

vi.mock("@/ipc/diagnostics", () => ({
  trafficSerialSnapshot: vi.fn(),
  trafficComRawSnapshot: vi.fn(),
  trafficSerialClear: vi.fn().mockResolvedValue(undefined),
  trafficSerialClearCounts: vi.fn().mockResolvedValue({ tx: 0, rx: 0, total: 0 }),
  trafficComRawClear: vi.fn().mockResolvedValue(undefined),
  trafficComRawSetCapture: vi.fn().mockResolvedValue(undefined),
  trafficDemoSetEnabled: vi.fn().mockResolvedValue(undefined),
}));

function packet(overrides: Partial<PacketSummaryDto> = {}): PacketSummaryDto {
  return {
    isValid: true,
    isResponse: false,
    command: "PING",
    status: null,
    srcId: 0,
    tarId: 1,
    payloadLength: 0,
    summary: "PING REQUEST (PING REQUEST)",
    parseError: null,
    ...overrides,
  };
}

function entry(
  seq: number,
  direction: TrafficDirectionDto = "tx",
  overrides: Partial<SerialTrafficEntryDto> = {},
): SerialTrafficEntryDto {
  return {
    seq,
    timestampMs: 1_700_000_000_000 + seq,
    direction,
    line: `line ${seq}`,
    packet: null,
    ...overrides,
  };
}

function batch(entries: SerialTrafficEntryDto[]): SerialTrafficBatch {
  const tx = entries.filter((item) => item.direction === "tx").length;
  return { entries, counts: { tx, rx: entries.length - tx, total: entries.length } };
}

function range(count: number, from = 1): SerialTrafficEntryDto[] {
  return Array.from({ length: count }, (_, index) => entry(from + index));
}

describe("serialMonitorStore batching", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useSerialMonitorStore.getState().reset();
  });

  afterEach(() => {
    useSerialMonitorStore.getState().reset();
    vi.useRealTimers();
  });

  it("keeps queued entries out of the store until the 75ms flush fires", () => {
    useSerialMonitorStore.getState().queueSerial(batch(range(3)));

    expect(useSerialMonitorStore.getState().entries).toHaveLength(0);
    // Counters are live even before the flush, so the status bar shows arrivals immediately.
    expect(useSerialMonitorStore.getState().counts.total).toBe(3);

    vi.advanceTimersByTime(FLUSH_INTERVAL_MS);

    expect(useSerialMonitorStore.getState().entries).toHaveLength(3);
  });

  it("coalesces many small batches into one flush", () => {
    const store = useSerialMonitorStore.getState();
    for (let index = 0; index < 50; index += 1) {
      store.queueSerial(batch([entry(index + 1)]));
    }

    expect(useSerialMonitorStore.getState().entries).toHaveLength(0);

    vi.advanceTimersByTime(FLUSH_INTERVAL_MS);

    expect(useSerialMonitorStore.getState().entries).toHaveLength(50);
  });

  it("moves at most 500 entries per tick and drains the rest on the next ones", () => {
    useSerialMonitorStore.getState().queueSerial(batch(range(FLUSH_BATCH_LIMIT + 200)));

    vi.advanceTimersByTime(FLUSH_INTERVAL_MS);
    expect(useSerialMonitorStore.getState().entries).toHaveLength(FLUSH_BATCH_LIMIT);

    vi.advanceTimersByTime(FLUSH_INTERVAL_MS);
    expect(useSerialMonitorStore.getState().entries).toHaveLength(FLUSH_BATCH_LIMIT + 200);
  });

  it("holds everything while paused and releases it on resume without waiting for a tick", () => {
    useSerialMonitorStore.getState().setPaused(true);
    useSerialMonitorStore.getState().queueSerial(batch(range(4)));

    vi.advanceTimersByTime(FLUSH_INTERVAL_MS * 5);
    expect(useSerialMonitorStore.getState().entries).toHaveLength(0);

    useSerialMonitorStore.getState().setPaused(false);

    expect(useSerialMonitorStore.getState().entries).toHaveLength(4);
  });

  it("drops the oldest queued entries once 2,000 pile up unflushed", () => {
    useSerialMonitorStore.getState().setPaused(true);
    useSerialMonitorStore.getState().queueSerial(batch(range(PENDING_LIMIT + 10)));

    useSerialMonitorStore.getState().setPaused(false);
    vi.advanceTimersByTime(FLUSH_INTERVAL_MS * 10);

    const entries = useSerialMonitorStore.getState().entries;
    expect(entries).toHaveLength(PENDING_LIMIT);
    expect(entries[0].seq).toBe(11);
  });

  it("caps the buffer at 10,000 rows, dropping the oldest", () => {
    useSerialMonitorStore.setState({ entries: range(MAX_ENTRIES) });

    useSerialMonitorStore.getState().queueSerial(batch(range(5, MAX_ENTRIES + 1)));
    vi.advanceTimersByTime(FLUSH_INTERVAL_MS);

    const entries = useSerialMonitorStore.getState().entries;
    expect(entries).toHaveLength(MAX_ENTRIES);
    expect(entries[0].seq).toBe(6);
    expect(entries[entries.length - 1].seq).toBe(MAX_ENTRIES + 5);
  });

  /**
   * `architecture.md` §10-13 ("패킷 목록 트리밍 시 화면 깜빡임 금지"). The C# view model trimmed its
   * `ObservableCollection`s item by item precisely because a rebuild made the list flicker
   * (`SerialMonitorViewModel.cs:435-492`). Here the array is plain and the list is virtualised, so
   * the invariant that replaces that comment is the one a rebuild would break: a trim must hand the
   * survivors back **as the same objects**, in order, so every row that stays on screen keeps its
   * identity.
   */
  it("hands the surviving rows back as the same objects when it trims", () => {
    const seeded = range(MAX_ENTRIES);
    useSerialMonitorStore.setState({ entries: seeded });

    useSerialMonitorStore.getState().queueSerial(batch(range(5, MAX_ENTRIES + 1)));
    vi.advanceTimersByTime(FLUSH_INTERVAL_MS);

    const entries = useSerialMonitorStore.getState().entries;
    const survivors = seeded.slice(5);
    survivors.forEach((row, index) => {
      expect(entries[index]).toBe(row);
    });
  });

  it("keeps the COM-raw queue separate from the serial one", () => {
    useSerialMonitorStore.getState().queueSerial(batch(range(2)));
    useSerialMonitorStore.getState().queueComRaw(batch(range(3, 100)));

    vi.advanceTimersByTime(FLUSH_INTERVAL_MS);

    expect(useSerialMonitorStore.getState().entries).toHaveLength(2);
    expect(useSerialMonitorStore.getState().comRawEntries).toHaveLength(3);
  });
});

describe("serialMonitorStore filters", () => {
  beforeEach(() => {
    useSerialMonitorStore.getState().reset();
  });

  it("filters the serial list by direction", () => {
    const entries = [entry(1, "tx"), entry(2, "rx"), entry(3, "tx")];

    expect(selectVisibleEntries({ entries, filter: ALL })).toHaveLength(3);
    expect(selectVisibleEntries({ entries, filter: "tx" }).map((item) => item.seq)).toEqual([1, 3]);
    expect(selectVisibleEntries({ entries, filter: "rx" }).map((item) => item.seq)).toEqual([2]);
  });

  it("drops non-packet rows and applies every packet filter", () => {
    const entries = [
      entry(1, "tx", { packet: packet({ command: "PING", srcId: 0, tarId: 1 }) }),
      entry(2, "rx", {
        packet: packet({ command: "PONG", status: "Ok", srcId: 1, tarId: 0, isResponse: true }),
      }),
      entry(3, "rx", {
        packet: packet({ command: "PONG", status: "Error", srcId: 2, tarId: 0 }),
      }),
      // What `decode_hex` returns for a frame it cannot read at all: no command, ids zeroed.
      entry(4, "tx", {
        packet: packet({
          isValid: false,
          command: "",
          srcId: 0,
          tarId: 0,
          parseError: "Cannot parse binary header",
        }),
      }),
      entry(5, "rx"),
    ];
    const base = { direction: ALL, srcId: ALL, tarId: ALL, command: ALL, status: ALL } as const;

    const all = selectVisiblePackets({ entries, packetFilters: { ...base, errorOnly: false } });
    expect(all.map((item) => item.seq)).toEqual([1, 2, 3, 4]);

    expect(
      selectVisiblePackets({
        entries,
        packetFilters: { ...base, errorOnly: true },
      }).map((item) => item.seq),
    ).toEqual([4]);

    expect(
      selectVisiblePackets({
        entries,
        packetFilters: { ...base, direction: "rx", errorOnly: false },
      }).map((item) => item.seq),
    ).toEqual([2, 3]);

    expect(
      selectVisiblePackets({
        entries,
        packetFilters: { ...base, command: "PONG", errorOnly: false },
      }).map((item) => item.seq),
    ).toEqual([2, 3]);

    expect(
      selectVisiblePackets({
        entries,
        packetFilters: { ...base, status: "ok", errorOnly: false },
      }).map((item) => item.seq),
    ).toEqual([2]);

    expect(
      selectVisiblePackets({
        entries,
        packetFilters: { ...base, srcId: "2", errorOnly: false },
      }).map((item) => item.seq),
    ).toEqual([3]);

    expect(
      selectVisiblePackets({
        entries,
        packetFilters: { ...base, tarId: "1", errorOnly: false },
      }).map((item) => item.seq),
    ).toEqual([1]);
  });

  it("offers only the commands and ids actually seen", () => {
    const entries = [
      entry(1, "tx", { packet: packet({ command: "PING", srcId: 0, tarId: 2 }) }),
      entry(2, "rx", { packet: packet({ command: "PONG", srcId: 2, tarId: 0 }) }),
      entry(3, "tx", { packet: packet({ command: "", srcId: 0, tarId: 10 }) }),
    ];

    expect(selectPacketFilterOptions({ entries })).toEqual({
      commands: ["PING", "PONG"],
      srcIds: ["0", "2"],
      tarIds: ["0", "2", "10"],
    });
  });

  it("counts parse errors across the whole buffer", () => {
    const entries = [
      entry(1, "tx", { packet: packet() }),
      entry(2, "rx", { packet: packet({ parseError: "payload length mismatch" }) }),
      entry(3, "rx", { packet: packet({ parseError: "empty packet" }) }),
    ];

    expect(selectParseErrorCount({ entries })).toBe(2);
  });
});

describe("serialMonitorStore search", () => {
  beforeEach(() => {
    useSerialMonitorStore.getState().reset();
    useSerialMonitorStore.setState({
      entries: [
        entry(1, "tx", { line: "AA BB" }),
        entry(2, "rx", { line: "CC DD" }),
        entry(3, "tx", { line: "aa cc" }),
      ],
    });
  });

  it("finds the next match case-insensitively and wraps around", () => {
    const store = useSerialMonitorStore.getState();
    store.setSearchText("aa");

    store.findNext();
    expect(useSerialMonitorStore.getState().selectedSeq).toBe(1);

    store.findNext();
    expect(useSerialMonitorStore.getState().selectedSeq).toBe(3);

    store.findNext();
    expect(useSerialMonitorStore.getState().selectedSeq).toBe(1);
  });

  it("walks backwards and wraps the other way", () => {
    const store = useSerialMonitorStore.getState();
    store.setSearchText("cc");

    store.findPrevious();
    expect(useSerialMonitorStore.getState().selectedSeq).toBe(3);

    store.findPrevious();
    expect(useSerialMonitorStore.getState().selectedSeq).toBe(2);
  });

  it("only searches rows the direction filter leaves visible", () => {
    const store = useSerialMonitorStore.getState();
    store.setFilter("rx");
    store.setSearchText("aa");

    store.findNext();

    expect(useSerialMonitorStore.getState().selectedSeq).toBeNull();
  });

  it("does nothing when the search box is empty", () => {
    const store = useSerialMonitorStore.getState();
    store.setSearchText("   ");

    store.findNext();

    expect(useSerialMonitorStore.getState().selectedSeq).toBeNull();
  });
});
