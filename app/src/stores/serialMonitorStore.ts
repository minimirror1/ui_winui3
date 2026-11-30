import { create } from "zustand";
import {
  trafficComRawClear,
  trafficComRawSetCapture,
  trafficComRawSnapshot,
  trafficDemoSetEnabled,
  trafficSerialClear,
  trafficSerialClearCounts,
  trafficSerialSnapshot,
} from "@/ipc/diagnostics";
import type { SerialTrafficBatch } from "@/ipc/SerialTrafficBatch";
import type { SerialTrafficCountsDto } from "@/ipc/SerialTrafficCountsDto";
import type { SerialTrafficEntryDto } from "@/ipc/SerialTrafficEntryDto";
import { displayLine } from "@/lib/serialTraffic";

/**
 * Port of `UI/ViewModels/SerialMonitorViewModel.cs`.
 *
 * Two things from the C# original are deliberately gone:
 *
 * 1. **The visible collections.** The view model kept `Entries` / `Packets` / `ComRawEntries` as
 *    pre-filtered `ObservableCollection`s and hand-maintained them on every append and trim —
 *    which is where its "do not rebuild or the list flickers" comments came from
 *    (`SerialMonitorViewModel.cs:435-492`). Here the store holds one array per tap and the filters
 *    are the `select*` functions below, memoised in the components. A virtualised list re-renders
 *    only what is on screen, so there is nothing to flicker.
 * 2. **`DispatcherQueue` marshalling.** Tauri events already arrive on the JS thread.
 *
 * What is kept verbatim is the **batching**, because it is a performance contract, not a WinUI
 * detail: incoming entries land in a module-level queue (cap 2,000, oldest dropped) and are moved
 * into the store at most every 75ms, 500 at a time. Rust batches again before emitting
 * (`commands/diagnostics.rs`), so a 1,000 frame/s burst costs ~13 renders per second, not 1,000.
 *
 * **Snapshot vs live events (q10-c7-3).** Every entry carries a per-tap `seq` that the backend
 * never reuses — `TrafficTap::clear` empties the buffers but does not rewind `next_seq`
 * (`acc-core/src/traffic.rs`). That makes `seq` the merge key:
 *
 * - `hydrate()` merges its snapshot into what is already shown ({@link mergeBySeq}) instead of
 *   replacing it, so live batches flushed while the snapshot was in flight survive, and a line
 *   that is both in the snapshot and still queued is shown once (`flush` only appends entries
 *   newer than the last shown one; queued entries the snapshot already covers are dropped).
 * - `clear()` records a per-tap watermark — the highest `seq` shown or queued when it was
 *   called. Nothing at or below it is accepted again (events, snapshots), so pre-clear lines can
 *   never come back, while lines recorded after the clear (always above it) are kept. A `seq`
 *   below everything known is therefore treated as a pre-clear line, not as a backend restart:
 *   the backend lives as long as the webview, so its counter cannot rewind under us.
 * - `reset()` and `clear()` bump an epoch; a `hydrate()` that resolves in a later epoch is
 *   dropped, so a slow snapshot cannot repopulate a page that was left or cleared meanwhile.
 * - Paused or not, `hydrate()` merges the snapshot into `entries` (as before: a snapshot is
 *   history, not live traffic). Pause only holds back the live queue.
 */

/** `SerialMonitorViewModel.DefaultMaxLines`. */
export const MAX_ENTRIES = 10_000;
/** `_flushTimer.Interval`. */
export const FLUSH_INTERVAL_MS = 75;
/** `FlushPendingToUi`'s per-tick cap. */
export const FLUSH_BATCH_LIMIT = 500;
/** `TapOnEntryRecorded`'s queue cap — a paused monitor drops the oldest, not the newest. */
export const PENDING_LIMIT = 2_000;

/** `SerialTrafficFilter`. */
export type TrafficFilter = "all" | "tx" | "rx";

/** `PacketStatusFilters`. The wire names the values map to are `ResponseStatus`'s. */
export type PacketStatusFilter = "all" | "ok" | "error";

const STATUS_FILTER_WIRE_NAME: Record<Exclude<PacketStatusFilter, "all">, string> = {
  ok: "Ok",
  error: "Error",
};

/**
 * The Packets tab's six filters. `srcId` / `tarId` / `command` are `"all"` or the literal value.
 *
 * R8: the C# original compared against the Korean UI labels themselves (`"전체"`, `"↑ 송신"`), so
 * switching language would have silently changed filtering. The values here are language-free and
 * the labels are looked up for display only.
 */
export interface PacketFilters {
  direction: TrafficFilter;
  srcId: string;
  tarId: string;
  command: string;
  status: PacketStatusFilter;
  /** `IsParseErrorOnly`. */
  errorOnly: boolean;
}

export const ALL = "all";

const DEFAULT_PACKET_FILTERS: PacketFilters = {
  direction: ALL,
  srcId: ALL,
  tarId: ALL,
  command: ALL,
  status: ALL,
  errorOnly: false,
};

const EMPTY_COUNTS: SerialTrafficCountsDto = { tx: 0, rx: 0, total: 0 };

export interface SerialMonitorState {
  entries: SerialTrafficEntryDto[];
  comRawEntries: SerialTrafficEntryDto[];
  counts: SerialTrafficCountsDto;
  isPaused: boolean;
  isAutoScroll: boolean;
  filter: TrafficFilter;
  searchText: string;
  /** `SelectedEntry`, by `seq` — what Find next/previous moves. */
  selectedSeq: number | null;
  /** `SelectedPacket`, by `seq`. */
  selectedPacketSeq: number | null;
  packetFilters: PacketFilters;
  isComRawCaptureEnabled: boolean;
  isDemoEnabled: boolean;

  /** Queues a `serial://traffic` batch. Nothing reaches `entries` until the next flush. */
  queueSerial: (batch: SerialTrafficBatch) => void;
  /** Queues a `serial://comraw` batch. */
  queueComRaw: (batch: SerialTrafficBatch) => void;
  /** `FlushPendingToUi` — a no-op while paused unless forced. */
  flush: (force?: boolean) => void;

  setPaused: (paused: boolean) => void;
  togglePause: () => void;
  setAutoScroll: (enabled: boolean) => void;
  setFilter: (filter: TrafficFilter) => void;
  setSearchText: (text: string) => void;
  setPacketFilters: (patch: Partial<PacketFilters>) => void;
  select: (seq: number | null) => void;
  selectPacket: (seq: number | null) => void;

  /** Loads both ring buffers, so a freshly opened (or detached) monitor shows the history. */
  hydrate: () => Promise<void>;
  /** `ClearCommand` — clears both taps and every filter. */
  clear: () => Promise<void>;
  /** `ClearCountsCommand`. */
  clearCounts: () => Promise<void>;
  setComRawCapture: (enabled: boolean) => Promise<void>;
  setDemoEnabled: (enabled: boolean) => Promise<void>;

  /** `FindNextCommand` — wraps around the visible entries, case-insensitive. */
  findNext: () => void;
  /** `FindPreviousCommand`. */
  findPrevious: () => void;

  /** Drops every entry and timer. Used when the page unmounts and by tests. */
  reset: () => void;
}

let pendingSerial: SerialTrafficEntryDto[] = [];
let pendingComRaw: SerialTrafficEntryDto[] = [];
let flushTimer: ReturnType<typeof setTimeout> | undefined;
/** Bumped by `reset()` / `clear()`; a `hydrate()` from an older epoch is discarded. */
let epoch = 0;
/** Highest `seq` per tap that a `clear()` has disowned; `seq` starts at 1, so 0 means none. */
let serialWatermark = 0;
let comRawWatermark = 0;

function newerThan(entries: SerialTrafficEntryDto[], seq: number): SerialTrafficEntryDto[] {
  return entries.filter((entry) => entry.seq > seq);
}

function maxSeq(...lists: SerialTrafficEntryDto[][]): number {
  let max = 0;
  for (const list of lists) {
    for (const entry of list) {
      max = Math.max(max, entry.seq);
    }
  }
  return max;
}

function enqueue(
  queue: SerialTrafficEntryDto[],
  incoming: SerialTrafficEntryDto[],
  watermark: number,
) {
  // No `push(...spread)`: a spread passes every element as an argument and overflows the call
  // stack on very large batches. Only the newest PENDING_LIMIT can survive the trim anyway.
  const fresh = newerThan(incoming, watermark);
  const kept = fresh.length > PENDING_LIMIT ? fresh.slice(fresh.length - PENDING_LIMIT) : fresh;
  for (const entry of kept) {
    queue.push(entry);
  }
  if (queue.length > PENDING_LIMIT) {
    queue.splice(0, queue.length - PENDING_LIMIT);
  }
}

function scheduleFlush() {
  if (flushTimer !== undefined) {
    return;
  }
  flushTimer = setTimeout(() => {
    flushTimer = undefined;
    useSerialMonitorStore.getState().flush();
    // Paused, or more than one batch' worth queued: keep ticking so a resume is immediate and a
    // burst drains 500 at a time instead of in one blocking render.
    if (pendingSerial.length > 0 || pendingComRaw.length > 0) {
      scheduleFlush();
    }
  }, FLUSH_INTERVAL_MS);
}

/**
 * `TrimIfNeeded` — the ring buffer, as a slice rather than per-item removal. Only entries newer
 * than the last shown one are appended: a hydrate may already have shown them from its snapshot.
 */
function appendCapped(
  existing: SerialTrafficEntryDto[],
  incoming: SerialTrafficEntryDto[],
): SerialTrafficEntryDto[] {
  const fresh = newerThan(incoming, existing.at(-1)?.seq ?? 0);
  if (fresh.length === 0) {
    return existing;
  }
  const next = existing.concat(fresh);
  return next.length > MAX_ENTRIES ? next.slice(next.length - MAX_ENTRIES) : next;
}

/**
 * Union of two entry lists keyed by `seq` (the first list wins on a duplicate), sorted by `seq`
 * and capped to the newest `cap` entries.
 */
export function mergeBySeq(
  a: SerialTrafficEntryDto[],
  b: SerialTrafficEntryDto[],
  cap: number,
): SerialTrafficEntryDto[] {
  const bySeq = new Map<number, SerialTrafficEntryDto>();
  for (const entry of a) {
    bySeq.set(entry.seq, entry);
  }
  for (const entry of b) {
    if (!bySeq.has(entry.seq)) {
      bySeq.set(entry.seq, entry);
    }
  }
  const merged = [...bySeq.values()].sort((left, right) => left.seq - right.seq);
  return merged.length > cap ? merged.slice(merged.length - cap) : merged;
}

export const useSerialMonitorStore = create<SerialMonitorState>((set, get) => ({
  entries: [],
  comRawEntries: [],
  counts: EMPTY_COUNTS,
  isPaused: false,
  isAutoScroll: true,
  filter: ALL,
  searchText: "",
  selectedSeq: null,
  selectedPacketSeq: null,
  packetFilters: DEFAULT_PACKET_FILTERS,
  isComRawCaptureEnabled: false,
  isDemoEnabled: false,

  queueSerial: (batch) => {
    enqueue(pendingSerial, batch.entries, serialWatermark);
    // Counters come straight from the tap and are cheap, so they stay live even while paused —
    // the status bar should keep showing that frames are arriving.
    set({ counts: batch.counts });
    scheduleFlush();
  },

  queueComRaw: (batch) => {
    enqueue(pendingComRaw, batch.entries, comRawWatermark);
    scheduleFlush();
  },

  flush: (force = false) => {
    if (get().isPaused && !force) {
      return;
    }

    const serial = pendingSerial.splice(0, FLUSH_BATCH_LIMIT);
    const comRaw = pendingComRaw.splice(0, FLUSH_BATCH_LIMIT);
    if (serial.length === 0 && comRaw.length === 0) {
      return;
    }

    set((state) => ({
      entries: appendCapped(state.entries, serial),
      comRawEntries: appendCapped(state.comRawEntries, comRaw),
    }));
  },

  setPaused: (paused) => {
    set({ isPaused: paused });
    if (!paused) {
      // `OnIsPausedChanged` — resuming shows what arrived while paused immediately.
      get().flush(true);
    }
  },

  togglePause: () => get().setPaused(!get().isPaused),
  setAutoScroll: (enabled) => set({ isAutoScroll: enabled }),
  setFilter: (filter) => set({ filter }),
  setSearchText: (searchText) => set({ searchText }),
  setPacketFilters: (patch) =>
    set((state) => ({ packetFilters: { ...state.packetFilters, ...patch } })),
  select: (selectedSeq) => set({ selectedSeq }),
  selectPacket: (selectedPacketSeq) => set({ selectedPacketSeq }),

  hydrate: async () => {
    const startedIn = epoch;
    const [serial, comRaw] = await Promise.all([
      trafficSerialSnapshot(),
      trafficComRawSnapshot(),
    ]);
    if (startedIn !== epoch) {
      return;
    }
    const serialSnapshot = newerThan(serial.entries, serialWatermark);
    const comRawSnapshot = newerThan(comRaw.entries, comRawWatermark);
    // Queued entries the snapshot already holds would only be skipped by `flush` later; drop
    // them now so the queue reflects what is still to come.
    pendingSerial = newerThan(pendingSerial, maxSeq(serialSnapshot));
    pendingComRaw = newerThan(pendingComRaw, maxSeq(comRawSnapshot));
    set((state) => ({
      entries: mergeBySeq(state.entries, serialSnapshot, MAX_ENTRIES),
      comRawEntries: mergeBySeq(state.comRawEntries, comRawSnapshot, MAX_ENTRIES),
      counts: serial.counts,
    }));
  },

  clear: async () => {
    epoch += 1;
    const clearedIn = epoch;
    const state = get();
    serialWatermark = Math.max(serialWatermark, maxSeq(state.entries, pendingSerial));
    comRawWatermark = Math.max(comRawWatermark, maxSeq(state.comRawEntries, pendingComRaw));
    pendingSerial = [];
    pendingComRaw = [];
    await Promise.all([trafficSerialClear(), trafficComRawClear()]);
    if (clearedIn !== epoch) {
      return;
    }
    // Anything flushed during the await is above the watermark, i.e. recorded after the clear.
    set((current) => ({
      entries: newerThan(current.entries, serialWatermark),
      comRawEntries: newerThan(current.comRawEntries, comRawWatermark),
      packetFilters: DEFAULT_PACKET_FILTERS,
      selectedSeq: null,
      selectedPacketSeq: null,
    }));
  },

  clearCounts: async () => {
    const counts = await trafficSerialClearCounts();
    set({ counts });
  },

  setComRawCapture: async (enabled) => {
    set({ isComRawCaptureEnabled: enabled });
    await trafficComRawSetCapture(enabled);
  },

  setDemoEnabled: async (enabled) => {
    set({ isDemoEnabled: enabled });
    await trafficDemoSetEnabled(enabled);
  },

  findNext: () => set(findFrom(get(), 1)),
  findPrevious: () => set(findFrom(get(), -1)),

  reset: () => {
    epoch += 1;
    serialWatermark = 0;
    comRawWatermark = 0;
    pendingSerial = [];
    pendingComRaw = [];
    clearTimeout(flushTimer);
    flushTimer = undefined;
    set({
      entries: [],
      comRawEntries: [],
      counts: EMPTY_COUNTS,
      isPaused: false,
      isAutoScroll: true,
      filter: ALL,
      searchText: "",
      selectedSeq: null,
      selectedPacketSeq: null,
      packetFilters: DEFAULT_PACKET_FILTERS,
      isComRawCaptureEnabled: false,
      isDemoEnabled: false,
    });
  },
}));

/** `FindNext` / `FindPrevious` — one implementation, `step` picks the direction. */
function findFrom(state: SerialMonitorState, step: 1 | -1): Partial<SerialMonitorState> {
  const needle = state.searchText.trim().toLowerCase();
  const visible = selectVisibleEntries(state);
  if (needle === "" || visible.length === 0) {
    return {};
  }

  const current = visible.findIndex((entry) => entry.seq === state.selectedSeq);
  // Forward from "nothing selected" starts before the first row; backward starts at it, matching
  // the C# `startIndex` of -1 / 0.
  const start = current >= 0 ? current : step === 1 ? -1 : 0;

  for (let offset = 1; offset <= visible.length; offset += 1) {
    const index = (((start + step * offset) % visible.length) + visible.length) % visible.length;
    if (displayLine(visible[index]).toLowerCase().includes(needle)) {
      return { selectedSeq: visible[index].seq };
    }
  }
  return {};
}

function matchesDirection(filter: TrafficFilter, entry: SerialTrafficEntryDto): boolean {
  return filter === ALL || filter === entry.direction;
}

/**
 * `MatchesFilter` over the serial tap. A plain function, not a hook: it builds a new array, so a
 * `useStore(selector)` would re-render forever — components wrap it in `useMemo`.
 */
export function selectVisibleEntries(
  state: Pick<SerialMonitorState, "entries" | "filter">,
): SerialTrafficEntryDto[] {
  return state.entries.filter((entry) => matchesDirection(state.filter, entry));
}

/** `MatchesFilter` over the COM-raw tap — the same direction filter drives both. */
export function selectVisibleComRawEntries(
  state: Pick<SerialMonitorState, "comRawEntries" | "filter">,
): SerialTrafficEntryDto[] {
  return state.comRawEntries.filter((entry) => matchesDirection(state.filter, entry));
}

/** `MatchesPacketFilter`. */
export function selectVisiblePackets(
  state: Pick<SerialMonitorState, "entries" | "packetFilters">,
): SerialTrafficEntryDto[] {
  const { direction, srcId, tarId, command, status, errorOnly } = state.packetFilters;

  return state.entries.filter((entry) => {
    const packet = entry.packet;
    if (!packet) {
      return false;
    }
    if (errorOnly && packet.parseError === null) {
      return false;
    }
    if (!matchesDirection(direction, entry)) {
      return false;
    }
    if (srcId !== ALL && String(packet.srcId) !== srcId) {
      return false;
    }
    if (tarId !== ALL && String(packet.tarId) !== tarId) {
      return false;
    }
    if (command !== ALL && packet.command !== command) {
      return false;
    }
    if (status !== ALL && packet.status !== STATUS_FILTER_WIRE_NAME[status]) {
      return false;
    }
    return true;
  });
}

/** `ParseErrorCount` — derived rather than incremented, so trimming cannot drift it. */
export function selectParseErrorCount(state: Pick<SerialMonitorState, "entries">): number {
  return state.entries.reduce(
    (total, entry) => (entry.packet?.parseError ? total + 1 : total),
    0,
  );
}

/**
 * `AddPacketCommandFilter` / `AddPacketSrcIdFilter` / `AddPacketTarIdFilter` — the filter dropdowns
 * list what has actually been seen. Derived from the buffer, so a value disappears once the frames
 * carrying it are trimmed away (the C# lists only ever grew).
 */
export function selectPacketFilterOptions(state: Pick<SerialMonitorState, "entries">): {
  commands: string[];
  srcIds: string[];
  tarIds: string[];
} {
  const commands = new Set<string>();
  const srcIds = new Set<number>();
  const tarIds = new Set<number>();

  for (const entry of state.entries) {
    const packet = entry.packet;
    if (!packet) {
      continue;
    }
    if (packet.command.trim() !== "") {
      commands.add(packet.command);
    }
    srcIds.add(packet.srcId);
    tarIds.add(packet.tarId);
  }

  const byNumber = (left: number, right: number) => left - right;
  return {
    commands: [...commands].sort(),
    srcIds: [...srcIds].sort(byNumber).map(String),
    tarIds: [...tarIds].sort(byNumber).map(String),
  };
}
