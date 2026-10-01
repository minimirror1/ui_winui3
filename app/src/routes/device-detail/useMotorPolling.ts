import { useEffect } from "react";
import { listen } from "@tauri-apps/api/event";
import { deviceMotorPollingEnsure, deviceMotorPollingStop } from "@/ipc/device";
import { DEVICE_MOTOR_STATE_EVENT } from "@/ipc/events";
import { useDeviceDetailStore } from "@/stores/deviceDetailStore";
import type { MotorStatePayload } from "@/ipc/MotorStatePayload";

/**
 * `LoadMotorsForDeviceAsync` once per device, then the Rust-side motor-status polling loop
 * (`EnsureMotorsPollingState`/`RunMotorsPollingLoopAsync`, `acc_xbee::motor_poll`) while
 * `isMotorPollingEnabled` is on and this hook is mounted with a device id.
 *
 * There is no separate `isMotorsPollingAllowed` gate here: the caller only mounts this hook
 * while the Overview tab is the active one, so the effect's own cleanup — tab switch, device
 * change, or leaving the page — is `SetMotorsPollingAllowed(false)` / `StopMotorsPolling`. The
 * loop's results come back on `device://motor-state`, not as a return value, so a second effect
 * listens for them and merges them into the store.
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
    if (deviceId == null) {
      return;
    }

    const unlisten = listen<MotorStatePayload>(DEVICE_MOTOR_STATE_EVENT, (event) => {
      if (event.payload.deviceId !== deviceId) {
        return;
      }
      useDeviceDetailStore.getState().applyMotorState(event.payload.motors);
    }).catch(() => undefined);

    return () => {
      void unlisten.then((fn) => fn?.());
    };
  }, [deviceId]);

  // Every dependency change stops the previous loop (the effect cleanup) before starting the
  // next one, which is also how an interval change gets `OnMotorPollingIntervalMsChanged`'s
  // `restartIfRunning: true` behaviour — restart, not a live-reread — without a third code path.
  useEffect(() => {
    if (deviceId == null) {
      return;
    }

    void deviceMotorPollingEnsure(
      deviceId,
      useDeviceDetailStore.getState().motors,
      true,
      isEnabled,
      intervalMs,
      true,
    ).catch(() => undefined);

    return () => {
      void deviceMotorPollingStop().catch(() => undefined);
    };
  }, [deviceId, isEnabled, intervalMs]);
}
