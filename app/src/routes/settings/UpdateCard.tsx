import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import {
  BUSY_LABEL_KEY,
  formatUpdateError,
  NOT_CONFIGURED_LABEL_KEY,
  SAFE_MODE_LABEL_KEY,
} from "@/lib/updateText";
import { selectUpdateActions, selectUpdateView, useUpdaterStore } from "@/stores/updaterStore";

const megabytes = (bytes: number) => (bytes / 1_048_576).toFixed(1);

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
 */
export function UpdateCard() {
  const { t, i18n } = useTranslation();
  const status = useUpdaterStore((state) => state.status);
  const progress = useUpdaterStore((state) => state.progress);
  const commandError = useUpdaterStore((state) => state.commandError);
  const busy = useUpdaterStore((state) => state.checkBusy || state.installBusy);
  const checkNow = useUpdaterStore((state) => state.checkNow);
  const installNow = useUpdaterStore((state) => state.installNow);

  const view = selectUpdateView(status, commandError);
  const { canCheck, canInstall } = selectUpdateActions(status);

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
        <InfoRow label={t("Update_Field_Channel")} value={status?.channel ?? "—"} />
        <InfoRow
          label={t("Update_Field_LastCheck")}
          value={
            status?.lastCheckAt
              ? new Date(status.lastCheckAt).toLocaleString(i18n.language)
              : t("Update_Never")
          }
        />
      </dl>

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
