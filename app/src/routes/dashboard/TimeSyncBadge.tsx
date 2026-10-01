import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { formatBadgeTime } from "@/lib/time";
import { useTimeSyncStore } from "@/stores/timeSyncStore";

/**
 * Port of `DashboardViewModel.TimeSyncBadgeText` + its `DispatcherQueueTimer` ticker. No
 * `INetworkTimeService` is wired up yet (see `useTimeSyncStore`), so this always shows the
 * 🟡 "PC clock" state rather than the 🟢 "internet time" one the legacy badge can also report.
 */
export function TimeSyncBadge() {
  const { t } = useTranslation();
  const timeZoneId = useTimeSyncStore((state) => state.timeZoneId);
  const now = useTimeSyncStore((state) => state.now);

  useEffect(() => {
    void useTimeSyncStore.getState().hydrate();
  }, []);

  useEffect(() => {
    const id = setInterval(() => useTimeSyncStore.getState().tick(), 1000);
    return () => clearInterval(id);
  }, []);

  const text = formatBadgeTime(timeZoneId, now, t("TimeSync_DstActive"));

  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-full border border-[hsl(var(--border))] px-2.5 py-1 text-xs"
      title={t("TimeSync_Badge_PcClock")}
    >
      🟡 {text}
    </span>
  );
}
