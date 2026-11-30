import { invoke, isTauri } from "@tauri-apps/api/core";

/** All `invoke()` calls live under `src/ipc/*` — never call `invoke` directly from UI code. */
export function getAppVersion(): Promise<string> {
  return invoke<string>("app_version");
}

/** This PC's name (`COMPUTERNAME`, then `HOSTNAME`), or `""` when unknown. */
export function systemHostname(): Promise<string> {
  return invoke<string>("system_hostname");
}

/** Whether a Tauri backend is there to answer `invoke()` (false in the web preview and in tests). */
export function hasTauriBackend(): boolean {
  return isTauri();
}
