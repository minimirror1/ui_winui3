import { useEffect } from "react";
import { listen } from "@tauri-apps/api/event";
import { BACKEND_TRAFFIC_CHANGED_EVENT, SERIAL_TRAFFIC_EVENT } from "@/ipc/events";
import { useTrafficStore } from "@/stores/trafficStore";
import type { BackendTrafficBatchDto } from "@/ipc/BackendTrafficBatchDto";
import type { SerialTrafficBatch } from "@/ipc/SerialTrafficBatch";

/**
 * Subscribes `ServerChip` (§A4; previously `RailIndicators`) to the Rust-side traffic events:
 * `serial://traffic` (the protocol tap only — WinUI's indicator never reads `serial://comraw`,
 * `MainWindow.xaml.cs:78`) feeds `pulseSerial` per entry, and `backend://traffic-changed` feeds
 * `applyServerStatus`. Outside a Tauri webview (tests, web preview) `listen()` rejects and is
 * swallowed, since a missing live-traffic subscription isn't an actionable error for the user.
 */
export function useTrafficEvents() {
  useEffect(() => {
    const unlistenSerial = listen<SerialTrafficBatch>(SERIAL_TRAFFIC_EVENT, (event) => {
      const entries = event.payload?.entries ?? [];
      for (const entry of entries) {
        useTrafficStore.getState().pulseSerial(entry.direction);
      }
    }).catch(() => undefined);

    const unlistenServer = listen<BackendTrafficBatchDto>(BACKEND_TRAFFIC_CHANGED_EVENT, (event) => {
      if (!event.payload?.status) return;
      useTrafficStore.getState().applyServerStatus(event.payload.status);
    }).catch(() => undefined);

    return () => {
      void unlistenSerial.then((unlisten) => unlisten?.());
      void unlistenServer.then((unlisten) => unlisten?.());
    };
  }, []);
}
