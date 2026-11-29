import { useTauriEvent } from "@/lib/useTauriEvent";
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
  useTauriEvent<SerialTrafficBatch>(SERIAL_TRAFFIC_EVENT, (payload) => {
    const entries = payload?.entries ?? [];
    for (const entry of entries) {
      useTrafficStore.getState().pulseSerial(entry.direction);
    }
  });

  useTauriEvent<BackendTrafficBatchDto>(BACKEND_TRAFFIC_CHANGED_EVENT, (payload) => {
    if (!payload?.status) return;
    useTrafficStore.getState().applyServerStatus(payload.status);
  });
}
