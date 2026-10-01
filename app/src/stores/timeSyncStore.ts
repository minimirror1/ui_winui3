import { create } from "zustand";
import { DEFAULT_TIME_ZONE_ID } from "@/lib/time";
import { getAppSettings } from "@/ipc/settings";

interface TimeSyncState {
  /** `ISettingsService.PingTimeZoneId`. */
  timeZoneId: string;
  /** Ticks every second; see `TimeSyncBadge`'s `setInterval`. */
  now: Date;
  hydrate: () => Promise<void>;
  tick: () => void;
}

/**
 * Backs the dashboard's time-sync badge (`DashboardViewModel.TimeSyncBadgeText`). No
 * `INetworkTimeService`/SNTP port exists yet (see `acc-core::time_sync` and
 * `docs/migration-status.md` §4), so this always reads the PC clock — the badge shows the
 * 🟡 "PC clock" state honestly rather than faking an internet sync it cannot perform.
 */
export const useTimeSyncStore = create<TimeSyncState>((set) => ({
  timeZoneId: DEFAULT_TIME_ZONE_ID,
  now: new Date(),

  hydrate: async () => {
    try {
      const settings = await getAppSettings();
      set({ timeZoneId: settings.pingTimeZoneId || DEFAULT_TIME_ZONE_ID });
    } catch {
      // No Tauri backend (tests / web preview) — keeps the default zone.
    }
  },

  tick: () => set({ now: new Date() }),
}));
