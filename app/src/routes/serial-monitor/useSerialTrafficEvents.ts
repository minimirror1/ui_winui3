import { useEffect } from "react";
import { listen } from "@tauri-apps/api/event";
import { trafficComRawSetCapture, trafficDemoSetEnabled } from "@/ipc/diagnostics";
import { SERIAL_COMRAW_EVENT, SERIAL_TRAFFIC_EVENT } from "@/ipc/events";
import type { SerialTrafficBatch } from "@/ipc/SerialTrafficBatch";
import { useSerialMonitorStore } from "@/stores/serialMonitorStore";

/**
 * Subscribes to the batched traffic events and loads both ring buffers, replacing the view model's
 * `GetSnapshot()` + `EntryRecorded` wiring (`SerialMonitorViewModel.cs:138-172`).
 *
 * Order matters: Tauri does not buffer events for late listeners, so a batch emitted between the
 * snapshot being taken and `listen()` registering would be in neither. Both listeners are therefore
 * registered first and `hydrate()` runs only once they are (or have failed to be); the store merges
 * the snapshot with whatever arrived meanwhile by `seq`. That ordering is why this hook calls
 * `listen()` itself instead of `useTauriEvent`, which does not report when it is subscribed.
 *
 * Teardown is `SerialMonitorPage_Unloaded`: COM-raw capture must not survive the page, since it is
 * the expensive one. Demo traffic goes with it for the same reason — nothing should keep generating
 * frames once nobody is looking. Outside a Tauri webview (tests, web preview) every call rejects and
 * is swallowed: a monitor with no backend shows an empty log, which is the truth.
 */
export function useSerialTrafficEvents() {
  useEffect(() => {
    const store = () => useSerialMonitorStore.getState();
    let disposed = false;

    const subscriptions = [
      listen<SerialTrafficBatch>(SERIAL_TRAFFIC_EVENT, (event) => store().queueSerial(event.payload)),
      listen<SerialTrafficBatch>(SERIAL_COMRAW_EVENT, (event) => store().queueComRaw(event.payload)),
    ].map((subscription) => subscription.catch(() => undefined));

    void Promise.all(subscriptions).then(() => {
      if (!disposed) {
        void store()
          .hydrate()
          .catch(() => undefined);
      }
    });

    return () => {
      disposed = true;
      for (const subscription of subscriptions) {
        void subscription.then((unlisten) => unlisten?.());
      }
      // Straight to the commands rather than through the store actions: `reset()` already clears
      // both flags, and a store write landing after the page is gone would be a stray render.
      void trafficComRawSetCapture(false).catch(() => undefined);
      void trafficDemoSetEnabled(false).catch(() => undefined);
      store().reset();
    };
  }, []);
}
