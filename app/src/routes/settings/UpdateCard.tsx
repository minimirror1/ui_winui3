import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { TroubleshootLink } from "@/components/TroubleshootLink";
import { Progress } from "@/components/ui/progress";
import { Select } from "@/components/ui/select";
import type { UpdateChannel, UpdateChannelSource, UpdateCheckProgress } from "@/ipc/updater";
import { formatDateTime } from "@/lib/format";
import { troubleshootingForUpdate, UPDATE_NOT_CONFIGURED_LINKS } from "@/manual/troubleshootingLinks";
import {
  BUSY_LABEL_KEY,
  formatUpdateError,
  NOT_CONFIGURED_LABEL_KEY,
  SAFE_MODE_LABEL_KEY,
  STAGE_LABEL_KEY,
} from "@/lib/updateText";
import { selectUpdateActions, selectUpdateView, useUpdaterStore } from "@/stores/updaterStore";
import { SETTINGS_CARD, SETTINGS_ROWS } from "./card";

const megabytes = (bytes: number) => (bytes / 1_048_576).toFixed(1);

/** After this long on one endpoint, the card says the server is slow and when it gives up. */
const SLOW_HINT_AFTER_S = 5;

/** The line under the spinner: what the running check is doing right now. */
function checkStageText(
  t: (key: string, options?: Record<string, unknown>) => string,
  progress: UpdateCheckProgress | null,
) {
  if (progress === null) {
    return t("Update_CheckProgress_Starting");
  }
  const { index, total } = progress;
  switch (progress.phase) {
    case "contacting":
      return t("Update_CheckProgress_Contacting", { index, total });
    case "fallback":
      return t("Update_CheckProgress_Fallback", { index, total });
    case "verifying":
      return t("Update_CheckProgress_Verifying");
    case "attemptFailed":
      return t("Update_CheckProgress_AttemptFailed", {
        index,
        total,
        stage: t(STAGE_LABEL_KEY[progress.failedStage ?? "http"]),
      });
    case "done":
      return t("Update_CheckProgress_Done");
  }
}

const CHANNEL_SOURCE_KEY: Record<UpdateChannelSource, string> = {
  env: "Update_Channel_Source_Env",
  endpointsFile: "Update_Channel_Source_EndpointsFile",
  default: "Update_Channel_Source_Default",
};

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <dt className="text-sm">{label}</dt>
      <dd className="text-right text-sm tabular-nums text-muted-foreground">{value}</dd>
    </div>
  );
}

/**
 * The self-updater's status and its two buttons (Settings › App). A view of `updaterStore`, which
 * `App.tsx` keeps current from the Rust updater (`useUpdaterEvents`): what is installed, when it
 * last checked, what it is doing now, why it failed or is off, and what it waits for before a
 * restart. Check/install themselves are Rust commands — nothing here decides anything.
 *
 * The channel selector writes `update-endpoints.json` through Rust (`updater_set_channel`), which
 * the launcher reads too. It is off until the channel has been read, while anything runs, and
 * whenever `ACC_UPDATE_CHANNEL` decides (the setting would have no effect).
 */
export function UpdateCard() {
  const { t, i18n } = useTranslation();
  const status = useUpdaterStore((state) => state.status);
  const progress = useUpdaterStore((state) => state.progress);
  const commandError = useUpdaterStore((state) => state.commandError);
  const busy = useUpdaterStore((state) => state.checkBusy || state.installBusy);
  const checkNow = useUpdaterStore((state) => state.checkNow);
  const installNow = useUpdaterStore((state) => state.installNow);
  const channel = useUpdaterStore((state) => state.channel);
  const channelBusy = useUpdaterStore((state) => state.channelBusy);
  const loadChannel = useUpdaterStore((state) => state.loadChannel);
  const setChannel = useUpdaterStore((state) => state.setChannel);
  const checkProgress = useUpdaterStore((state) => state.checkProgress);
  const checkWaitSince = useUpdaterStore((state) => state.checkWaitSince);
  const cancelCheck = useUpdaterStore((state) => state.cancelCheck);
  const followCheckProgress = useUpdaterStore((state) => state.followCheckProgress);
  const checking = status?.state === "checking";
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    void loadChannel();
  }, [loadChannel]);

  useEffect(() => followCheckProgress(), [followCheckProgress]);

  // Ticks the elapsed-seconds counter while a check waits on a server.
  useEffect(() => {
    if (!checking) {
      return;
    }
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [checking]);
  const waitedSeconds = Math.max(0, Math.floor((now - (checkWaitSince ?? now)) / 1000));

  const view = selectUpdateView(status, commandError);
  const { canCheck, canInstall } = selectUpdateActions(status);
  const running = status?.state === "checking" || status?.state === "downloading" || status?.state === "installing";
  const channelValue: UpdateChannel = channel?.channel ?? (status?.channel === "canary" ? "canary" : "stable");
  const channelLocked = channel === null || channel.envLocked || busy || channelBusy || running;

  // The kill switch is a banner of its own; the line below keeps saying what the updater is doing.
  const shown = view === "required" ? (status?.state ?? "idle") : view;
  const available = status?.available;
  const headline = {
    notConfigured: t("Update_NotConfigured"),
    idle: t("Update_Idle"),
    checking: t("Update_Checking"),
    upToDate: t("Update_UpToDate"),
    available: available
      ? t(available.kind === "rollback" ? "Update_Available_Rollback" : "Update_Available", {
          version: available.version,
        })
      : t("Update_Idle"),
    downloading: t("Update_Downloading"),
    installing: t("Update_Installing"),
    error: t("Update_Failed"),
  }[shown];

  const percent = progress?.total
    ? Math.min(100, Math.round((progress.downloaded / progress.total) * 100))
    : null;
  const error = status?.error;
  const errorMeta = error
    ? [error.endpoint, error.elapsedMs > 0 ? `${error.elapsedMs} ms` : null].filter(Boolean).join(" · ")
    : "";

  return (
    <section className={SETTINGS_CARD}>
      <h2 className="text-sm font-semibold">{t("Update_Card_Title")}</h2>
      <p className="text-xs text-muted-foreground">{t("Update_Card_Desc")}</p>

      <dl className={SETTINGS_ROWS}>
        <InfoRow label={t("Update_Field_CurrentVersion")} value={status?.currentVersion ?? "—"} />
        <InfoRow
          label={t("Update_Field_LastCheck")}
          value={
            status?.lastCheckAt
              ? formatDateTime(new Date(status.lastCheckAt), i18n.language)
              : t("Update_Never")
          }
        />
      </dl>

      <div className="space-y-1">
        <div className="flex items-center justify-between gap-4">
          <label htmlFor="update-channel" className="text-sm">
            {t("Update_Field_Channel")}
          </label>
          <Select
            id="update-channel"
            className="w-40"
            value={channelValue}
            disabled={channelLocked}
            onChange={(event) => void setChannel(event.target.value as UpdateChannel)}
          >
            <option value="stable">{t("Update_Channel_Stable")}</option>
            <option value="canary">{t("Update_Channel_Canary")}</option>
          </Select>
        </div>
        {channel && (
          <p className="text-xs text-muted-foreground">
            {t("Update_Channel_Source", { source: t(CHANNEL_SOURCE_KEY[channel.source]) })}
          </p>
        )}
        <p className="text-xs text-muted-foreground">
          {channel?.envLocked
            ? t("Update_Channel_EnvLocked", { channel: channel.channel })
            : t("Update_Channel_Hint")}
        </p>
        {channelValue === "canary" && (
          <p className="rounded border border-[var(--conn-caution-fg)] bg-[var(--conn-caution-bg)] px-3 py-2 text-sm text-[var(--conn-caution-fg)]">
            {t("Update_Channel_CanaryWarning")}
          </p>
        )}
      </div>

      {view === "required" && (
        <p
          role="alert"
          className="rounded border border-[var(--conn-caution-fg)] bg-[var(--conn-caution-bg)] px-3 py-2 text-sm text-[var(--conn-caution-fg)]"
        >
          {t("Update_Required_Banner")}
        </p>
      )}
      {status?.safeMode && (
        <p className="rounded border border-[var(--conn-caution-fg)] bg-[var(--conn-caution-bg)] px-3 py-2 text-sm text-[var(--conn-caution-fg)]">
          {t("Update_SafeMode_Notice", { reason: t(SAFE_MODE_LABEL_KEY[status.safeMode]) })}
        </p>
      )}

      <p role="status" className="text-sm">
        {headline}
      </p>
      {checking && (
        <div className="space-y-0.5" data-testid="update-check-progress">
          <p className="flex items-center gap-1.5 text-sm">
            <Loader2 size={14} className="shrink-0 animate-spin" aria-hidden="true" />
            {checkStageText(t, checkProgress)}
          </p>
          {checkProgress?.host && (
            <p className="break-all text-xs text-muted-foreground">
              {t("Update_CheckProgress_Host", { host: checkProgress.host })}
            </p>
          )}
          <p className="text-xs text-muted-foreground">
            {t("Update_CheckProgress_Waited", { seconds: waitedSeconds })}
          </p>
          {checkProgress && waitedSeconds >= SLOW_HINT_AFTER_S && (
            <p className="text-sm text-[var(--conn-caution-fg)]">
              {t("Update_CheckProgress_Slow", { seconds: Math.round(checkProgress.timeoutMs / 1000) })}
            </p>
          )}
        </div>
      )}
      {status?.notConfiguredReason && (
        <p className="text-xs text-muted-foreground">
          {t(NOT_CONFIGURED_LABEL_KEY[status.notConfiguredReason])}{" "}
          <TroubleshootLink link={UPDATE_NOT_CONFIGURED_LINKS[status.notConfiguredReason]} />
        </p>
      )}
      {view === "downloading" && (
        <div className="space-y-1">
          <Progress value={percent ?? 0} indeterminate={percent === null} />
          {progress && (
            <p className="text-xs text-muted-foreground">
              {progress.total
                ? t("Update_Progress", {
                    downloaded: megabytes(progress.downloaded),
                    total: megabytes(progress.total),
                    percent,
                  })
                : t("Update_Progress_Unknown", { downloaded: megabytes(progress.downloaded) })}
            </p>
          )}
        </div>
      )}
      {view === "installing" && status && status.waitingFor.length > 0 && (
        <p className="text-xs text-muted-foreground">
          {t("Update_Waiting", {
            reasons: status.waitingFor.map((reason) => t(BUSY_LABEL_KEY[reason])).join(", "),
          })}
        </p>
      )}
      {error && (
        <div className="space-y-0.5">
          <p role="alert" className="text-sm text-[var(--conn-critical)]">
            {formatUpdateError(t, error)}
          </p>
          <TroubleshootLink link={troubleshootingForUpdate(error.stage)} />
          {errorMeta && <p className="break-all text-xs text-muted-foreground">{errorMeta}</p>}
        </div>
      )}
      {commandError !== null && (
        <div className="space-y-0.5">
          <p role="alert" className="text-sm text-[var(--conn-critical)]">
            {commandError}
          </p>
          <TroubleshootLink link={troubleshootingForUpdate(null)} />
        </div>
      )}

      <div className="flex gap-2">
        <Button
          variant="outline"
          disabled={busy || !canCheck}
          pending={checking}
          icon={<RefreshCw size={14} aria-hidden="true" />}
          onClick={() => void checkNow()}
        >
          {t("Update_CheckNow")}
        </Button>
        {checking && (
          <Button variant="outline" onClick={() => void cancelCheck()}>
            {t("Update_CancelCheck")}
          </Button>
        )}
        <Button disabled={busy || !canInstall} onClick={() => void installNow()}>
          {t("Update_InstallNow")}
        </Button>
      </div>
    </section>
  );
}
