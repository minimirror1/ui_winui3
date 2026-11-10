import { useEffect } from "react";
import { useUpdaterStore } from "@/stores/updaterStore";

/**
 * Keeps `updaterStore` current from the Rust self-updater (`updater_status` once, then
 * `updater://status` / `updater://progress`), so the release-notes button and the Settings › App
 * card read live state without each starting a subscription of their own. Installed once from
 * `App.tsx`, same as `useConnectionEvents`; outside a Tauri webview (tests, web preview) the
 * store swallows the rejected calls.
 */
export function useUpdaterEvents() {
  useEffect(() => useUpdaterStore.getState().init(), []);
}
