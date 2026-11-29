import { useEffect } from "react";
import { AlertTriangle } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { formatBadgeClock, formatBadgeTime } from "@/lib/time";
import { useTimeSyncStore } from "@/stores/timeSyncStore";

/**
 * Port of `DashboardViewModel.TimeSyncBadgeText` + its `DispatcherQueueTimer` ticker. Reflects
 * `useTimeSyncStore`'s `status` (`get_time_sync_status` on mount, `time://sync-status` afterwards
 * via `useTimeSyncEvents`): a neutral grey dot once SNTP has synced (q10-c4-4 calm colours),
 * displaying the corrected instant (`now + correctionSeconds`); an amber alert icon for "PC clock" otherwise — including the
 * no-backend/web-preview case, where `correctionSeconds` stays `0` and the corrected instant
 * collapses back to `now`. Clicking navigates to 진단 › 연결 상태 (§A4), where 시간 동기화 shows
 * the same status as visible text.
 */
export function TimeSyncBadge() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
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
  const clock = formatBadgeClock(timeZoneId, correctedNow);
  const statusLabel = t(status.isSynchronized ? "TimeSync_Badge_Synced" : "TimeSync_Badge_PcClock");
  const title = `${statusLabel} · ${formatBadgeTime(timeZoneId, correctedNow, t("TimeSync_DstActive"), i18n.language)}`;

  return (
    <button
      type="button"
      onClick={() => navigate("/diagnostics/status")}
      aria-label={title}
      title={title}
      className="inline-flex items-center gap-1.5 rounded-full border border-[hsl(var(--border))] px-2.5 py-1 text-xs"
    >
      {status.isSynchronized ? (
        <span aria-hidden="true" className="inline-block size-2 rounded-full bg-[var(--tone-neutral)]" />
      ) : (
        <AlertTriangle size={12} aria-hidden="true" className="text-[var(--tone-caution)]" />
      )}
      <span className="sr-only">{statusLabel}</span>
      {clock}
    </button>
  );
}
