import { useEffect, useRef } from "react";
import { isNewerVersion } from "@/data/release-notes";
import i18n from "@/i18n";
import { getAppVersion } from "@/ipc/app";
import { settingsTakeStartupNotices } from "@/ipc/settings";
import type { SettingsRecoveryDto } from "@/ipc/SettingsRecoveryDto";
import { useToastStore } from "@/stores/toastStore";
import { requestNavigation } from "./navigationRequest";

/** localStorage key holding the app version the last launch ran — what "just updated" compares against. */
export const LAST_SEEN_VERSION_KEY = "acc.lastSeenAppVersion";

/**
 * After an update, one "v1.2.0로 업데이트했습니다" toast whose 새 기능 보기 opens the release notes.
 * The running version is then remembered, so the toast shows once per version; a first install
 * (nothing remembered yet) and a downgrade only remember it.
 */
export function noticeUpdateCompleted(version: string): void {
  let previous: string | null = null;
  try {
    previous = localStorage.getItem(LAST_SEEN_VERSION_KEY);
    localStorage.setItem(LAST_SEEN_VERSION_KEY, version);
  } catch {
    return; // No storage — no way to tell an update from a first run, so say nothing.
  }
  if (previous !== null && isNewerVersion(version, previous)) {
    useToastStore.getState().show(i18n.t("StartupNotice_Updated", { version }), {
      variant: "success",
      action: { label: i18n.t("StartupNotice_Updated_WhatsNew"), onClick: () => requestNavigation("/release-notes") },
    });
  }
}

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
    getAppVersion()
      .then(noticeUpdateCompleted)
      .catch(() => {
        // No Tauri backend — no version to compare.
      });
  }, []);
}
