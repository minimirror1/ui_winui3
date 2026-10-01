import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { checkForUpdate, installUpdate, type Update } from "@/ipc/updater";

type State =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "upToDate" }
  | { kind: "available"; update: Update }
  | { kind: "installing" }
  | { kind: "failed" };

const LABEL_KEY: Record<Exclude<State["kind"], "available">, string> = {
  idle: "Update_Check",
  checking: "Update_Checking",
  upToDate: "Update_UpToDate",
  installing: "Update_Installing",
  failed: "Update_Failed",
};

/**
 * Manual update check. WinUI had no updater, so there is no screen to port — this sits in the
 * release-notes header because that is already the version-facing surface (titlebar badge →
 * release notes). Automatic/periodic checks are not wired: the endpoint and minisign key in
 * `tauri.conf.json` are still placeholders (`docs/release-process.md`).
 */
export function UpdateCheckButton() {
  const { t } = useTranslation();
  const [state, setState] = useState<State>({ kind: "idle" });

  function onCheck() {
    setState({ kind: "checking" });
    checkForUpdate()
      .then((update) => setState(update ? { kind: "available", update } : { kind: "upToDate" }))
      .catch(() => setState({ kind: "failed" }));
  }

  function onInstall(update: Update) {
    setState({ kind: "installing" });
    // No success branch: `installUpdate` either hands off to the installer (which exits the app)
    // or relaunches, so only the failure path can still render.
    installUpdate(update).catch(() => setState({ kind: "failed" }));
  }

  if (state.kind === "available") {
    return (
      <Button className="h-7 text-xs" onClick={() => onInstall(state.update)}>
        {t("Update_Install", { version: state.update.version })}
      </Button>
    );
  }

  return (
    <Button
      variant="outline"
      className="h-7 text-xs"
      disabled={state.kind === "checking" || state.kind === "installing"}
      onClick={onCheck}
    >
      {t(LABEL_KEY[state.kind])}
    </Button>
  );
}
