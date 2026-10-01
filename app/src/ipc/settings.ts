import { invoke } from "@tauri-apps/api/core";
import type { AppSettingsDto } from "./AppSettingsDto";
import type { PingPreviewDto } from "./PingPreviewDto";
import type { SettingsPatch } from "./SettingsPatch";
import type { TimeSyncStatusDto } from "./TimeSyncStatusDto";

/** All `invoke()` calls live under `src/ipc/*` — never call `invoke` directly from UI code. */
export function getAppSettings(): Promise<AppSettingsDto> {
  return invoke<AppSettingsDto>("get_app_settings");
}

export function setTheme(theme: string): Promise<AppSettingsDto> {
  return invoke<AppSettingsDto>("set_theme", { theme });
}

export function setVirtualMode(enabled: boolean): Promise<AppSettingsDto> {
  return invoke<AppSettingsDto>("set_virtual_mode", { enabled });
}

export function setLastPortAutoConnect(enabled: boolean): Promise<AppSettingsDto> {
  return invoke<AppSettingsDto>("set_last_port_auto_connect", { enabled });
}

/** Partial update — only the fields present in `patch` are written. */
export function settingsPatch(patch: SettingsPatch): Promise<AppSettingsDto> {
  return invoke<AppSettingsDto>("settings_patch", { patch });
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
  return invoke<TimeSyncStatusDto>("time_sync_now");
}

export function settingsOpenFile(): Promise<void> {
  return invoke<void>("settings_open_file");
}

export function settingsOpenFolder(): Promise<void> {
  return invoke<void>("settings_open_folder");
}
