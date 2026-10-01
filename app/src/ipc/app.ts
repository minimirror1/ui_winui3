import { invoke } from "@tauri-apps/api/core";

/** All `invoke()` calls live under `src/ipc/*` — never call `invoke` directly from UI code. */
export function getAppVersion(): Promise<string> {
  return invoke<string>("app_version");
}
