import { useEffect, useRef } from "react";
import { deviceRosterAdopt } from "@/ipc/device";
import { mergeDashboardDevices, summarizeMerge } from "@/lib/deviceMerge";
import { createMissingDevicesRetry, type MissingDevicesRetry } from "@/lib/missingDevicesRetry";
import { reportMissingDevices } from "@/lib/missingDevicesReport";
import { useConnectionStore } from "@/stores/connectionStore";
import { useDeviceStore } from "@/stores/deviceStore";
import { useMissingDevicesStore } from "@/stores/missingDevicesStore";
import { useSavedDevicesStore } from "@/stores/savedDevicesStore";

/**
 * Startup compare + retry (`docs/scan-saved-devices-plan.md` §5.4). Mounted once by
 * `DashboardPage` — the dashboard is the index route, so it is mounted when the boot scan
 * completes; the mount-time check below covers the case where it is not (e.g. the operator went
 * to Settings within seconds of launch).
 */
export function useMissingDevicesRetry(): void {
  const retryRef = useRef<MissingDevicesRetry | null>(null);

  useEffect(() => {
    const retry = createMissingDevicesRetry({
      // §10 F5 — adopts a recovered device into the Rust roster and restarts status polling,
      // instead of the plain `devicePingSilent`; the pure retry module's semantics are unchanged.
      ping: deviceRosterAdopt,
      isScanning: () => useDeviceStore.getState().isScanning,
      onFound: (device) => useDeviceStore.getState().addFoundDevice(device),
      onLog: (entry) =>
        useDeviceStore.getState().appendScanLog({
          id: entry.id,
          phase: entry.found ? "retryFound" : "retryMissed",
          message: String(entry.attempt),
          elapsedMs: 0,
        }),
      onChange: (state) => useMissingDevicesStore.getState().setState(state),
      now: () => Date.now(),
      setTimeout: (fn, ms) => window.setTimeout(fn, ms),
      clearTimeout: (handle) => window.clearTimeout(handle as number),
    });
    retryRef.current = retry;
    // §10 F1 — lets `MissingDevicesBanner`'s "지금 재검색" button reach this controller without
    // the hook having to hand a return value up through `DashboardPage`. Zustand's own
    // `setState` (not the `RetryState`-typed `setState` action above) so only `retryNow` merges.
    useMissingDevicesStore.setState({ retryNow: () => retry.retryNow() });

    function runCompare() {
      const { lastScan, devices, order } = useDeviceStore.getState();
      if (!lastScan || lastScan.failed) {
        return;
      }
      if (lastScan.seq <= useMissingDevicesStore.getState().handledScanSeq) {
        return;
      }

      const saved = useSavedDevicesStore.getState().list?.devices ?? null;
      if (!saved) {
        return;
      }

      useMissingDevicesStore.getState().setHandledScanSeq(lastScan.seq);

      const range = { startId: lastScan.startId, endId: lastScan.endId };
      const summary = summarizeMerge(mergeDashboardDevices(saved, devices, order), range);

      if (summary.missingIds.length === 0) {
        retry.cancel();
        useMissingDevicesStore.getState().reset();
        return;
      }

      void reportMissingDevices({
        reportedAt: new Date().toISOString(),
        scanTrigger: lastScan.trigger,
        scanRange: range,
        savedIds: saved.map((device) => device.id),
        foundIds: order,
        missingIds: summary.missingIds,
        outOfRangeIds: summary.outOfRangeIds,
      });

      retry.start(summary.missingIds);
    }

    const unsubscribeDevice = useDeviceStore.subscribe((state, prev) => {
      if (!prev.isScanning && state.isScanning) {
        retry.cancel();
        return;
      }
      if (state.lastScan && state.lastScan.seq !== prev.lastScan?.seq) {
        runCompare();
      }
    });

    const unsubscribeConnection = useConnectionStore.subscribe((state, prev) => {
      if (prev.status.connected && !state.status.connected) {
        retry.cancel();
      }
    });

    const unsubscribeSavedDevices = useSavedDevicesStore.subscribe((state, prev) => {
      if (!prev.loaded && state.loaded) {
        runCompare();
      }
    });

    // The dashboard was remounted after a scan finished while it was unmounted.
    runCompare();

    return () => {
      retry.cancel();
      useMissingDevicesStore.setState({ retryNow: () => {} });
      unsubscribeDevice();
      unsubscribeConnection();
      unsubscribeSavedDevices();
    };
  }, []);
}
