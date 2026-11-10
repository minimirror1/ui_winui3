import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import type { UpdateState } from "@/ipc/updater";
import { formatUpdateError, NOT_CONFIGURED_LABEL_KEY } from "@/lib/updateText";
import { selectUpdateActions, selectUpdateView, useUpdaterStore } from "@/stores/updaterStore";

/** The label while the button can only check; "idle" (and an offer, which installs instead) reads "check". */
const LABEL_KEY: Partial<Record<UpdateState, string>> = {
  checking: "Update_Checking",
  upToDate: "Update_UpToDate",
  downloading: "Update_Downloading",
  installing: "Update_Installing",
  error: "Update_Failed",
  notConfigured: "Update_NotConfigured",
};

/**
 * Manual update check in the release-notes header — the version-facing surface (titlebar badge →
 * release notes). A view of `updaterStore`, which the app keeps current from the Rust updater
 * (`App.tsx` → `useUpdaterEvents`); the Settings › App card shows the same state in full.
 */
export function UpdateCheckButton() {
  const { t } = useTranslation();
  const status = useUpdaterStore((state) => state.status);
  const commandError = useUpdaterStore((state) => state.commandError);
  const checkBusy = useUpdaterStore((state) => state.checkBusy);
  const installBusy = useUpdaterStore((state) => state.installBusy);
  const checkNow = useUpdaterStore((state) => state.checkNow);
  const installNow = useUpdaterStore((state) => state.installNow);

  const view = selectUpdateView(status, commandError);
  const { canCheck, canInstall } = selectUpdateActions(status);
  const busy = checkBusy || installBusy;
  // Why it is off, or what went wrong, for a hover.
  const tooltip =
    status?.state === "notConfigured"
      ? t(status.notConfiguredReason ? NOT_CONFIGURED_LABEL_KEY[status.notConfiguredReason] : "Update_NotConfigured")
      : (commandError ?? (status?.error ? formatUpdateError(t, status.error) : undefined));

  if (canInstall) {
    const label = status?.available
      ? t("Update_Install", { version: status.available.version })
      : t("Update_InstallNow");
    return (
      <Button className="h-7 text-xs" disabled={busy} title={tooltip} onClick={() => void installNow()}>
        {installBusy ? t("Update_Installing") : label}
      </Button>
    );
  }

  // A kill switch changes the offer, not what a running check or a switched-off updater is doing.
  const shown = view === "required" ? (status?.state ?? "idle") : view;
  return (
    <Button
      variant="outline"
      className="h-7 text-xs"
      disabled={busy || !canCheck}
      title={tooltip}
      onClick={() => void checkNow()}
    >
      {t(checkBusy ? "Update_Checking" : (LABEL_KEY[shown] ?? "Update_Check"))}
    </Button>
  );
}
