import { useEffect } from "react";
import { useDeviceDetailStore } from "@/stores/deviceDetailStore";

/**
 * `LoadMotorsForDeviceAsync` once per device, then `RefreshMotorStateForDeviceAsync` on a
 * `motorPollingIntervalMs` timer while `isMotorPollingEnabled` is on
 * (`RunMotorsPollingLoopAsync`).
 *
 * There is no separate `isMotorsPollingAllowed` gate here: the caller only mounts this hook
 * while the Overview tab is the active one, so the effect's own cleanup — tab switch, device
 * change, or leaving the page — is `SetMotorsPollingAllowed(false)` / `StopMotorsPolling`.
 */
export function useMotorPolling(deviceId: number | null) {
  const isEnabled = useDeviceDetailStore((state) => state.isMotorPollingEnabled);
  const intervalMs = useDeviceDetailStore((state) => state.motorPollingIntervalMs);

  useEffect(() => {
    if (deviceId == null) {
      return;
    }
    void useDeviceDetailStore.getState().fetchMotors(deviceId);
  }, [deviceId]);

  useEffect(() => {
    if (deviceId == null || !isEnabled) {
      return;
    }

    const id = setInterval(() => {
      void useDeviceDetailStore.getState().pollMotorState(deviceId);
    }, intervalMs);

    return () => clearInterval(id);
  }, [deviceId, isEnabled, intervalMs]);
}
