import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Select } from "@/components/ui/select";
import type { UpdateChannel, UpdateChannelSource } from "@/ipc/updater";
import {
  BUSY_LABEL_KEY,
  formatUpdateError,
  NOT_CONFIGURED_LABEL_KEY,
  SAFE_MODE_LABEL_KEY,
} from "@/lib/updateText";
import { selectUpdateActions, selectUpdateView, useUpdaterStore } from "@/stores/updaterStore";

const megabytes = (bytes: number) => (bytes / 1_048_576).toFixed(1);

const CHANNEL_SOURCE_KEY: Record<UpdateChannelSource, string> = {
  env: "Update_Channel_Source_Env",
  endpointsFile: "Update_Channel_Source_EndpointsFile",
  default: "Update_Channel_Source_Default",
};

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <dt className="text-sm">{label}</dt>
      <dd className="text-sm text-[hsl(var(--muted-foreground))]">{value}</dd>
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

  useEffect(() => {
    void loadChannel();
  }, [loadChannel]);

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
    <section className="space-y-3 rounded-lg border border-[hsl(var(--border))] p-4">
      <h2 className="text-sm font-semibold">{t("Update_Card_Title")}</h2>
      <p className="text-xs text-[hsl(var(--muted-foreground))]">{t("Update_Card_Desc")}</p>

      <dl className="space-y-1">
        <InfoRow label={t("Update_Field_CurrentVersion")} value={status?.currentVersion ?? "—"} />
        <InfoRow
          label={t("Update_Field_LastCheck")}
          value={
            status?.lastCheckAt
              ? new Date(status.lastCheckAt).toLocaleString(i18n.language)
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
            value={channelValue}
            disabled={channelLocked}
            onChange={(event) => void setChannel(event.target.value as UpdateChannel)}
          >
            <option value="stable">{t("Update_Channel_Stable")}</option>
            <option value="canary">{t("Update_Channel_Canary")}</option>
          </Select>
        </div>
        {channel && (
          <p className="text-xs text-[hsl(var(--muted-foreground))]">
            {t("Update_Channel_Source", { source: t(CHANNEL_SOURCE_KEY[channel.source]) })}
          </p>
        )}
        <p className="text-xs text-[hsl(var(--muted-foreground))]">
          {channel?.envLocked
            ? t("Update_Channel_EnvLocked", { channel: channel.channel })
            : t("Update_Channel_Hint")}
        </p>
        {channelValue === "canary" && (
          <p className="rounded border border-[var(--conn-caution-fg)] bg-[var(--conn-caution-bg)] px-3 py-2 text-xs text-[var(--conn-caution-fg)]">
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
      {status?.notConfiguredReason && (
        <p className="text-xs text-[hsl(var(--muted-foreground))]">
          {t(NOT_CONFIGURED_LABEL_KEY[status.notConfiguredReason])}
        </p>
      )}
      {view === "downloading" && (
        <div className="space-y-1">
          <Progress value={percent ?? 0} indeterminate={percent === null} />
          {progress && (
            <p className="text-xs text-[hsl(var(--muted-foreground))]">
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
        <p className="text-xs text-[hsl(var(--muted-foreground))]">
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
          {errorMeta && <p className="break-all text-xs text-[hsl(var(--muted-foreground))]">{errorMeta}</p>}
        </div>
      )}
      {commandError !== null && (
        <p role="alert" className="text-sm text-[var(--conn-critical)]">
          {commandError}
        </p>
      )}

      <div className="flex gap-2">
        <Button variant="outline" disabled={busy || !canCheck} onClick={() => void checkNow()}>
          {t("Update_CheckNow")}
        </Button>
        <Button disabled={busy || !canInstall} onClick={() => void installNow()}>
          {t("Update_InstallNow")}
        </Button>
      </div>
    </section>
  );
}
