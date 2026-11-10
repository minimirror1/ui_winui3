import { useEffect, useRef } from "react";
import { appFrontendReady } from "@/ipc/updater";

/**
 * Tells Rust the React app has mounted (`app_frontend_ready`) — the moment a launch counts as
 * having started properly, which the updater's crash-loop detection relies on. Once per mount:
 * the ref survives React StrictMode's dev-only unmount/remount, so it is not sent twice. Never
 * blocks rendering; outside a Tauri webview (tests, web preview) the rejected call is swallowed.
 */
export function useFrontendReady() {
  const sent = useRef(false);

  useEffect(() => {
    if (sent.current) {
      return;
    }
    sent.current = true;
    appFrontendReady().catch(() => {
      // No Tauri backend (tests / web preview) — nobody is waiting for the signal.
    });
  }, []);
}
