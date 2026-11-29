import { useEffect } from "react";
import { BACKEND_TRAFFIC_CHANGED_EVENT } from "@/ipc/events";
import { useTauriEvent } from "@/lib/useTauriEvent";
import type { BackendTrafficBatchDto } from "@/ipc/BackendTrafficBatchDto";
import { useServerMonitorStore } from "@/stores/serverMonitorStore";

/**
 * Loads the current snapshot and subscribes to `backend://traffic-changed`, replacing the view
 * model's `GetSnapshot()` + `IBackendTrafficTap.TrafficChanged` wiring
 * (`ServerMonitorPage.xaml.cs:16-33`).
 *
 * Outside a Tauri webview (tests, web preview) both calls reject and are swallowed: a monitor with
 * no backend shows an empty log, which is the truth.
 */
export function useServerTrafficEvents() {
  // Declared before the subscription so `hydrate()` still starts before `listen()`.
  useEffect(() => {
    void useServerMonitorStore
      .getState()
      .hydrate()
      .catch(() => undefined);
    return () => useServerMonitorStore.getState().reset();
  }, []);

  useTauriEvent<BackendTrafficBatchDto>(BACKEND_TRAFFIC_CHANGED_EVENT, (payload) =>
    useServerMonitorStore.getState().applyBatch(payload),
  );
}
