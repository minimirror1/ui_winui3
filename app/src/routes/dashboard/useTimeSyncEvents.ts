import { useEffect } from "react";
import { listen } from "@tauri-apps/api/event";
import { TIME_SYNC_STATUS_EVENT } from "@/ipc/events";
import { useTimeSyncStore } from "@/stores/timeSyncStore";
import type { TimeSyncStatusDto } from "@/ipc/TimeSyncStatusDto";

/**
 * Subscribes the dashboard badge to `time://sync-status`, emitted by both the Settings page's
 * manual `time_sync_now` button and the hourly SNTP background loop (`background.rs`) — so a sync
 * triggered from either place updates the same `timeSyncStore` the badge reads, instead of the
 * badge polling `get_time_sync_status` on its own.
 */
export function useTimeSyncEvents() {
  useEffect(() => {
    const unlisten = listen<TimeSyncStatusDto>(TIME_SYNC_STATUS_EVENT, (event) => {
      useTimeSyncStore.getState().setStatus(event.payload);
    }).catch(() => undefined);

    return () => {
      void unlisten.then((fn) => fn?.());
    };
  }, []);
}
