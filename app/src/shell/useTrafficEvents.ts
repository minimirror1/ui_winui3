import { useEffect } from "react";
import { listen } from "@tauri-apps/api/event";
import { BACKEND_TRAFFIC_CHANGED_EVENT, SERIAL_TRAFFIC_EVENT } from "@/ipc/events";
import { useTrafficStore } from "@/stores/trafficStore";

/**
 * Subscribes `RailIndicators` to the Rust-side traffic events. No emitter calls `app.emit()` for
 * these yet (`acc-xbee`/`acc-backend` aren't wired into Tauri commands), so this is a no-op until
 * then; outside a Tauri webview (tests, web preview) `listen()` rejects and is swallowed, since a
 * missing live-traffic subscription isn't an actionable error for the user.
 */
export function useTrafficEvents() {
  useEffect(() => {
    const pulseSerial = () => useTrafficStore.getState().pulseSerial();
    const pulseServer = () => useTrafficStore.getState().pulseServer();

    const unlistenSerial = listen(SERIAL_TRAFFIC_EVENT, pulseSerial).catch(() => undefined);
    const unlistenServer = listen(BACKEND_TRAFFIC_CHANGED_EVENT, pulseServer).catch(
      () => undefined,
    );

    return () => {
      void unlistenSerial.then((unlisten) => unlisten?.());
      void unlistenServer.then((unlisten) => unlisten?.());
    };
  }, []);
}
