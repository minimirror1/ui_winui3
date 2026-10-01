import { create } from "zustand";
import { DEFAULT_TIME_ZONE_ID } from "@/lib/time";
import { getAppSettings, getTimeSyncStatus } from "@/ipc/settings";
import type { TimeSyncStatusDto } from "@/ipc/TimeSyncStatusDto";

const UNSYNCED_STATUS: TimeSyncStatusDto = {
  isSynchronized: false,
  syncedServer: null,
  lastSyncUtc: null,
  correctionSeconds: 0,
  lastError: null,
};

interface TimeSyncState {
  /** `ISettingsService.PingTimeZoneId`. */
  timeZoneId: string;
  /** `NetworkTimeService.Status`, mirrored from `get_time_sync_status` / `time://sync-status`. */
  status: TimeSyncStatusDto;
  /** Ticks every second; see `TimeSyncBadge`'s `setInterval`. */
  now: Date;
  hydrate: () => Promise<void>;
  tick: () => void;
  setStatus: (status: TimeSyncStatusDto) => void;
}

/**
 * Backs the dashboard's time-sync badge (`DashboardViewModel.TimeSyncBadgeText`). `status` starts
 * as the honest "PC clock, never synced" default and is filled in from `get_time_sync_status` on
 * `hydrate()` (boot/route-mount) and kept current afterwards by `setStatus`, which
 * `useTimeSyncEvents` feeds from the `time://sync-status` event that both `time_sync_now` (the
 * Settings page's manual sync button) and the hourly SNTP background loop emit — one status
 * flowing into the store from either path, rather than the badge polling on its own.
 */
export const useTimeSyncStore = create<TimeSyncState>((set) => ({
  timeZoneId: DEFAULT_TIME_ZONE_ID,
  status: UNSYNCED_STATUS,
  now: new Date(),

  hydrate: async () => {
    try {
      const settings = await getAppSettings();
      set({ timeZoneId: settings.pingTimeZoneId || DEFAULT_TIME_ZONE_ID });
    } catch {
      // No Tauri backend (tests / web preview) — keeps the default zone.
    }
    try {
      set({ status: await getTimeSyncStatus() });
    } catch {
      // No Tauri backend / command error — keeps the PC-clock fallback status.
    }
  },

  tick: () => set({ now: new Date() }),

  setStatus: (status) => set({ status }),
}));
