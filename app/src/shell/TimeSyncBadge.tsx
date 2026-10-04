import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { formatBadgeTime } from "@/lib/time";
import { useTimeSyncStore } from "@/stores/timeSyncStore";

/**
 * Port of `DashboardViewModel.TimeSyncBadgeText` + its `DispatcherQueueTimer` ticker. Reflects
 * `useTimeSyncStore`'s `status` (`get_time_sync_status` on mount, `time://sync-status` afterwards
 * via `useTimeSyncEvents`): a green dot once SNTP has synced, displaying the corrected instant
 * (`now + correctionSeconds`); a yellow dot for "PC clock" otherwise — including the
 * no-backend/web-preview case, where `correctionSeconds` stays `0` and the corrected instant
 * collapses back to `now`.
 */
export function TimeSyncBadge() {
  const { t } = useTranslation();
  const timeZoneId = useTimeSyncStore((state) => state.timeZoneId);
  const now = useTimeSyncStore((state) => state.now);
  const status = useTimeSyncStore((state) => state.status);

  useEffect(() => {
    void useTimeSyncStore.getState().hydrate();
  }, []);

  useEffect(() => {
    const id = setInterval(() => useTimeSyncStore.getState().tick(), 1000);
    return () => clearInterval(id);
  }, []);

  const correctedNow = new Date(now.getTime() + status.correctionSeconds * 1000);
  const text = formatBadgeTime(timeZoneId, correctedNow, t("TimeSync_DstActive"));
  const title = t(status.isSynchronized ? "TimeSync_Badge_Synced" : "TimeSync_Badge_PcClock");

  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-full border border-[hsl(var(--border))] px-2.5 py-1 text-xs"
      title={title}
    >
      <span
        aria-hidden="true"
        className={`inline-block size-2 rounded-full ${
          status.isSynchronized ? "bg-[var(--status-ready)]" : "bg-[var(--status-pending)]"
        }`}
      />
      <span className="text-[hsl(var(--muted-foreground))]">{title}</span>
      {text}
    </span>
  );
}
