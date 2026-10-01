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

function enqueue(queue: SerialTrafficEntryDto[], incoming: SerialTrafficEntryDto[]) {
  queue.push(...incoming);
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

/** `TrimIfNeeded` — the ring buffer, as a slice rather than per-item removal. */
function appendCapped(
  existing: SerialTrafficEntryDto[],
  incoming: SerialTrafficEntryDto[],
): SerialTrafficEntryDto[] {
  if (incoming.length === 0) {
    return existing;
  }
  const next = existing.concat(incoming);
  return next.length > MAX_ENTRIES ? next.slice(next.length - MAX_ENTRIES) : next;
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
    enqueue(pendingSerial, batch.entries);
    // Counters come straight from the tap and are cheap, so they stay live even while paused —
    // the status bar should keep showing that frames are arriving.
    set({ counts: batch.counts });
    scheduleFlush();
  },

  queueComRaw: (batch) => {
    enqueue(pendingComRaw, batch.entries);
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
    const [serial, comRaw] = await Promise.all([
      trafficSerialSnapshot(),
      trafficComRawSnapshot(),
    ]);
    set({
      entries: serial.entries.slice(-MAX_ENTRIES),
      comRawEntries: comRaw.entries.slice(-MAX_ENTRIES),
      counts: serial.counts,
    });
  },

  clear: async () => {
    pendingSerial = [];
    pendingComRaw = [];
    await Promise.all([trafficSerialClear(), trafficComRawClear()]);
    set({
      entries: [],
      comRawEntries: [],
      packetFilters: DEFAULT_PACKET_FILTERS,
      selectedSeq: null,
      selectedPacketSeq: null,
    });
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
