import { useEffect } from "react";
import { trafficComRawSetCapture, trafficDemoSetEnabled } from "@/ipc/diagnostics";
import { SERIAL_COMRAW_EVENT, SERIAL_TRAFFIC_EVENT } from "@/ipc/events";
import { useTauriEvent } from "@/lib/useTauriEvent";
import type { SerialTrafficBatch } from "@/ipc/SerialTrafficBatch";
import { useSerialMonitorStore } from "@/stores/serialMonitorStore";

/**
 * Loads both ring buffers and subscribes to the batched traffic events, replacing the view model's
 * `GetSnapshot()` + `EntryRecorded` wiring (`SerialMonitorViewModel.cs:138-172`).
 *
 * Teardown is `SerialMonitorPage_Unloaded`: COM-raw capture must not survive the page, since it is
 * the expensive one. Demo traffic goes with it for the same reason — nothing should keep generating
 * frames once nobody is looking. Outside a Tauri webview (tests, web preview) every call rejects and
 * is swallowed: a monitor with no backend shows an empty log, which is the truth.
 */
export function useSerialTrafficEvents() {
  const store = () => useSerialMonitorStore.getState();

  // Declared before the subscriptions so `hydrate()` still starts before either `listen()`.
  useEffect(() => {
    void store()
      .hydrate()
      .catch(() => undefined);

    return () => {
      // Straight to the commands rather than through the store actions: `reset()` already clears
      // both flags, and a store write landing after the page is gone would be a stray render.
      void trafficComRawSetCapture(false).catch(() => undefined);
      void trafficDemoSetEnabled(false).catch(() => undefined);
      store().reset();
    };
  }, []);

  useTauriEvent<SerialTrafficBatch>(SERIAL_TRAFFIC_EVENT, (payload) => store().queueSerial(payload));
  useTauriEvent<SerialTrafficBatch>(SERIAL_COMRAW_EVENT, (payload) => store().queueComRaw(payload));
}
