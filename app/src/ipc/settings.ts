import { invoke } from "@tauri-apps/api/core";
import type { AppSettingsDto } from "./AppSettingsDto";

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
