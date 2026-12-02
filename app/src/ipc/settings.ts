import { invoke } from "@tauri-apps/api/core";
import { invoke as invokeWithToast } from "./invoke";
import type { AppSettingsDto } from "./AppSettingsDto";
import type { PingPreviewDto } from "./PingPreviewDto";
import type { SettingsRecoveryDto } from "./SettingsRecoveryDto";
import type { SettingsPatch } from "./SettingsPatch";
import type { StartupStatusDto } from "./StartupStatusDto";
import type { TimeSyncStatusDto } from "./TimeSyncStatusDto";

/** All `invoke()` calls live under `src/ipc/*` — never call `invoke` directly from UI code. */
export function getAppSettings(): Promise<AppSettingsDto> {
  return invoke<AppSettingsDto>("get_app_settings");
}

export function setTheme(theme: string): Promise<AppSettingsDto> {
  return invoke<AppSettingsDto>("set_theme", { theme });
}

export function setVirtualMode(enabled: boolean): Promise<AppSettingsDto> {
  return invokeWithToast<AppSettingsDto>("set_virtual_mode", { enabled });
}

export function setLastPortAutoConnect(enabled: boolean): Promise<AppSettingsDto> {
  return invokeWithToast<AppSettingsDto>("set_last_port_auto_connect", { enabled });
}

/**
 * Partial update — only the fields present in `patch` are written. Routed through
 * `ipc/invoke.ts` rather than the bare `invoke` above: a failed settings save is the concrete
 * "저장 실패 알림" consumer (`docs/migration-status.md` §5/§6) — the user now sees a toast
 * instead of the save failing silently.
 */
export function settingsPatch(patch: SettingsPatch): Promise<AppSettingsDto> {
  return invokeWithToast<AppSettingsDto>("settings_patch", { patch });
}

export function pingPayloadPreview(
  countryCode: string,
  timeZoneId: string,
): Promise<PingPreviewDto> {
  return invoke<PingPreviewDto>("ping_payload_preview", { countryCode, timeZoneId });
}

export function getTimeSyncStatus(): Promise<TimeSyncStatusDto> {
  return invoke<TimeSyncStatusDto>("get_time_sync_status");
}

export function timeSyncNow(): Promise<TimeSyncStatusDto> {
  return invokeWithToast<TimeSyncStatusDto>("time_sync_now");
}

export function settingsOpenFile(): Promise<void> {
  return invokeWithToast<void>("settings_open_file");
}

export function settingsOpenFolder(): Promise<void> {
  return invokeWithToast<void>("settings_open_folder");
}

/**
 * The settings files that could not be used at launch and were reset to defaults (each moved to
 * `<file>.corrupt`). Take-once: Rust empties the list, so a second call returns `[]`.
 */
export function settingsTakeStartupNotices(): Promise<SettingsRecoveryDto[]> {
  return invoke<SettingsRecoveryDto[]>("settings_take_startup_notices");
}

/** "Launch at Windows startup": the Run value as it is now (`supported` is false off Windows). */
export function getStartupStatus(): Promise<StartupStatusDto> {
  return invoke<StartupStatusDto>("get_startup_status");
}

/**
 * Writes (or removes) the Run value, then stores the choice. Bare `invoke`: the startup card shows
 * a failure inline next to its switch instead of a toast.
 */
export function setStartupEnabled(enabled: boolean): Promise<StartupStatusDto> {
  return invoke<StartupStatusDto>("set_startup_enabled", { enabled });
}
