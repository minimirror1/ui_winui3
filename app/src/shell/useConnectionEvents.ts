import { useEffect } from "react";
import { listen } from "@tauri-apps/api/event";
import { SERIAL_CONNECTION_CHANGED_EVENT } from "@/ipc/events";
import { useConnectionStore } from "@/stores/connectionStore";
import type { SerialConnectionStatus } from "@/ipc/SerialConnectionStatus";

/**
 * Subscribes the app shell to `serial://connection-changed` — emitted by the Rust-side
 * status-poll sweep when it finds the serial peer gone (Issue #7: ACC kept showing "connected"
 * after the pty peer died because nothing told the frontend). Installed once from `App.tsx`,
 * same as `useTrafficEvents`/`useGlobalErrorHooks`.
 */
export function useConnectionEvents() {
  useEffect(() => {
    const unlisten = listen<SerialConnectionStatus>(SERIAL_CONNECTION_CHANGED_EVENT, (event) => {
      useConnectionStore.getState().applyConnectionChanged(event.payload);
    }).catch(() => undefined);

    return () => {
      void unlisten.then((fn) => fn?.());
    };
  }, []);
}
