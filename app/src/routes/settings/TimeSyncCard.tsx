import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { TroubleshootLink } from "@/components/TroubleshootLink";
import { getTimeSyncStatus, timeSyncNow } from "@/ipc/settings";
import type { TimeSyncStatusDto } from "@/ipc/TimeSyncStatusDto";
import { formatCurrentTime, formatLocalDateTime } from "@/lib/time";
import { TIME_SYNC_FAILURE_LINK } from "@/manual/troubleshootingLinks";

const INITIAL_STATUS: TimeSyncStatusDto = {
  isSynchronized: false,
  syncedServer: null,
  lastSyncUtc: null,
  correctionSeconds: 0,
  lastError: null,
};

/**
 * Port of the time-sync status card (`SettingsPage.xaml:228-249`,
 * `SettingsViewModel.cs:159-238`) — source/detail text, a 1s-ticking "current time" line, and
 * the `time_sync_now` button. `timeZoneId` is the zone the Communication section's picker has
 * selected, mirroring `SettingsViewModel.PingTimeZoneId`.
 *
 * The 1s ticker (`StartTimeSyncTicker`/`StopTimeSyncTicker`) only redraws the current-time line;
 * it does not re-sync. It is cleaned up on unmount so leaving the settings screen stops it, same
 * as the WinUI page's `Unloaded` handler.
 */
export function TimeSyncCard({ timeZoneId }: { timeZoneId: string }) {
  const { t, i18n } = useTranslation();
  const [status, setStatus] = useState<TimeSyncStatusDto>(INITIAL_STATUS);
  const [now, setNow] = useState(() => new Date());
  const [syncing, setSyncing] = useState(false);

  useEffect(() => {
    getTimeSyncStatus()
      .then(setStatus)
      .catch(() => {
        // No Tauri backend (tests / web preview) — keeps the "never synced" default.
      });
  }, []);

  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  const handleSyncNow = async () => {
    setSyncing(true);
    try {
      setStatus(await timeSyncNow());
    } catch {
      // `ipc/invoke.ts` already toasted this (Phase 18) — the card keeps showing its last known
      // status.
    } finally {
      setSyncing(false);
    }
  };

  const sourceText = status.isSynchronized
    ? `${t("TimeSync_SourceInternet")} (${status.syncedServer})`
    : t("TimeSync_SourcePcClock");

  // `status.lastError` is the raw OS/transport error (e.g. "Resource temporarily unavailable
  // (os error 11)") — show a friendly summary instead, with the raw text in a title tooltip.
  const detailText = !status.isSynchronized
    ? status.lastError
      ? t("TimeSync_ConnectFailed")
      : t("TimeSync_NeverSynced")
    : formatSyncedDetail(t, status, timeZoneId, i18n.language);
  const detailTitle = !status.isSynchronized && status.lastError ? status.lastError : undefined;

  const correctedNow = new Date(now.getTime() + status.correctionSeconds * 1000);
  const currentTimeText = formatCurrentTime(
    timeZoneId,
    correctedNow,
    t("TimeSync_DstActive"),
    i18n.language,
  );

  return (
    <div className="space-y-2 rounded-lg border border-border bg-card p-4 shadow-surface">
      <div className="flex items-center justify-between gap-4">
        <h3 className="text-sm font-medium">{t("TimeSync_Header.Header")}</h3>
      </div>
      <p className="text-xs text-muted-foreground">{t("TimeSync_Desc.Text")}</p>

      <p className="text-sm">{sourceText}</p>
      <p className="text-xs text-muted-foreground" title={detailTitle}>
        {detailText}
        {detailTitle && (
          <>
            {" "}
            <TroubleshootLink link={TIME_SYNC_FAILURE_LINK} />
          </>
        )}
      </p>
      <p className="font-mono text-xs text-muted-foreground">{currentTimeText}</p>

      {/* Disabled while pending: an offline round trip can take 9 s+, and a second click would
          only queue another one behind it. */}
      <Button type="button" onClick={() => void handleSyncNow()} disabled={syncing} aria-busy={syncing}>
        {t(syncing ? "TimeSync_Syncing" : "TimeSync_SyncNow.Content")}
      </Button>
    </div>
  );
}

function formatSyncedDetail(
  t: (key: string) => string,
  status: TimeSyncStatusDto,
  timeZoneId: string,
  language: string,
): string {
  const lastSyncLocal = status.lastSyncUtc
    ? formatLocalDateTime(timeZoneId, new Date(status.lastSyncUtc), language)
    : "-";
  const sign = status.correctionSeconds >= 0 ? "+" : "-";
  const correction = `${sign}${Math.abs(status.correctionSeconds).toFixed(2)}s`;
  return `${t("TimeSync_LastSync")}: ${lastSyncLocal} · ${t("TimeSync_Correction")}: ${correction}`;
}
