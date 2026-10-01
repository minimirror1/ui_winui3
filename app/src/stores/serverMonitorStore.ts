import { create } from "zustand";
import {
  trafficBackendClearCounts,
  trafficBackendSnapshot,
} from "@/ipc/serverMonitor";
import type { BackendTrafficBatchDto } from "@/ipc/BackendTrafficBatchDto";
import type { BackendTrafficCountsDto } from "@/ipc/BackendTrafficCountsDto";
import type { BackendTrafficEntryDto } from "@/ipc/BackendTrafficEntryDto";
import type { BackendTrafficStatusDto } from "@/ipc/BackendTrafficStatusDto";

/**
 * Port of `UI/ViewModels/ServerMonitorViewModel.cs`.
 *
 * **Sync strategy deviates from the C# original on purpose.** `SyncTrafficEntries` diffed the ring
 * buffer against the view model's `ObservableCollection` so it could append only what was new and
 * avoid a full list rebuild (the "do not reset or the list flickers" contract `SerialMonitorViewModel`
 * also has). That diffing exists to keep a 10,000-row virtualized list from re-rendering everything
 * on every tick. The backend tap's ring holds at most `acc_backend::traffic::MAX_ENTRIES` (100)
 * entries and REST calls are comparatively infrequent, so a full replace on every snapshot/event is
 * cheap and far simpler — there is no flicker to guard against at this size, and
 * `ServerMonitorPage.test.tsx` pins that a replace with an unchanged prefix does not reset scroll
 * or selection in any way a user would notice.
 */

const EMPTY_STATUS: BackendTrafficStatusDto = {
  serverUrl: "",
  isServerOnline: false,
  isUplinkActive: false,
  isDownlinkActive: false,
  lastSuccessAt: null,
  lastFailureAt: null,
  lastErrorMessage: null,
};

const EMPTY_COUNTS: BackendTrafficCountsDto = {
  requestCount: 0,
  responseCount: 0,
  errorCount: 0,
  totalCount: 0,
};

export interface ServerMonitorState {
  status: BackendTrafficStatusDto;
  counts: BackendTrafficCountsDto;
  entries: BackendTrafficEntryDto[];
  /** Row indices into `entries` — `TrafficList.SelectedItems`, `SelectionMode="Multiple"`. */
  selected: Set<number>;

  /** `Refresh` — loads the current snapshot. Called on mount and whenever the tap changes. */
  hydrate: () => Promise<void>;
  /** Applies a `backend://traffic-changed` payload without a round trip. */
  applyBatch: (batch: BackendTrafficBatchDto) => void;
  /** `ClearCountsCommand`. */
  clearCounts: () => Promise<void>;

  toggleSelected: (index: number) => void;
  clearSelection: () => void;

  /** Drops every field back to its default. Used when the page unmounts and by tests. */
  reset: () => void;
}

export const useServerMonitorStore = create<ServerMonitorState>((set) => ({
  status: EMPTY_STATUS,
  counts: EMPTY_COUNTS,
  entries: [],
  selected: new Set(),

  hydrate: async () => {
    const batch = await trafficBackendSnapshot();
    set({ status: batch.status, counts: batch.counts, entries: batch.entries });
  },

  applyBatch: (batch) => {
    set({ status: batch.status, counts: batch.counts, entries: batch.entries });
  },

  clearCounts: async () => {
    const counts = await trafficBackendClearCounts();
    set({ counts });
  },

  toggleSelected: (index) =>
    set((state) => {
      const next = new Set(state.selected);
      if (next.has(index)) {
        next.delete(index);
      } else {
        next.add(index);
      }
      return { selected: next };
    }),

  clearSelection: () => set({ selected: new Set() }),

  reset: () =>
    set({
      status: EMPTY_STATUS,
      counts: EMPTY_COUNTS,
      entries: [],
      selected: new Set(),
    }),
}));
