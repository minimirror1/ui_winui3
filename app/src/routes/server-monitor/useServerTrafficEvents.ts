import { useEffect } from "react";
import { listen } from "@tauri-apps/api/event";
import { BACKEND_TRAFFIC_CHANGED_EVENT } from "@/ipc/events";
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
  useEffect(() => {
    const store = () => useServerMonitorStore.getState();

    void store()
      .hydrate()
      .catch(() => undefined);

    const unlisten = listen<BackendTrafficBatchDto>(BACKEND_TRAFFIC_CHANGED_EVENT, (event) =>
      store().applyBatch(event.payload),
    ).catch(() => undefined);

    return () => {
      void unlisten.then((fn) => fn?.());
      store().reset();
    };
  }, []);
}
