import { useEffect, useRef } from "react";
import i18n from "@/i18n";
import { settingsTakeStartupNotices } from "@/ipc/settings";
import type { SettingsRecoveryDto } from "@/ipc/SettingsRecoveryDto";
import { useToastStore } from "@/stores/toastStore";

/** The settings-reset warning for one file; names the backup when there is one. */
export function startupNoticeMessage(notice: SettingsRecoveryDto): string {
  const name = notice.file.split(/[\\/]/).pop() ?? notice.file;
  return notice.backupPath === null
    ? i18n.t("StartupNotice_SettingsResetNoBackup", { name, file: notice.file })
    : i18n.t("StartupNotice_SettingsReset", { name, backupPath: notice.backupPath });
}

/**
 * Shows the settings files Rust reset at launch (corrupt or unreadable, moved to
 * `<file>.corrupt`) as persistent toasts. They were recorded before the webview existed, so they
 * are pulled once on mount instead of listened for; the pull also clears them in Rust. The ref
 * survives StrictMode's dev-only remount, and outside a Tauri webview the rejection is swallowed.
 */
export function useStartupNotices() {
  const pulled = useRef(false);

  useEffect(() => {
    if (pulled.current) {
      return;
    }
    pulled.current = true;
    settingsTakeStartupNotices()
      .then((notices) => {
        for (const notice of notices) {
          useToastStore.getState().show(startupNoticeMessage(notice), { variant: "warning", persistent: true });
        }
      })
      .catch(() => {
        // No Tauri backend (tests / web preview) — nothing was reset.
      });
  }, []);
}
