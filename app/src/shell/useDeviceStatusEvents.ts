import { useTauriEvent } from "@/lib/useTauriEvent";
import { DEVICE_STATUS_CHANGED_EVENT } from "@/ipc/events";
import { useDeviceDetailStore } from "@/stores/deviceDetailStore";
import { useDeviceStore } from "@/stores/deviceStore";
import { useSavedDevicesStore } from "@/stores/savedDevicesStore";
import type { DeviceDto } from "@/ipc/DeviceDto";

/**
 * Applies `device://status-changed` — the Rust-side device-status polling loop's result for one
 * device (`acc_xbee::status_poll`) — to `deviceStore`, and to the device-detail page's snapshot
 * (`deviceDetailStore.device`) when that is the same device. The loop itself starts and stops on its own
 * (`device_scan` → `ensure_status_polling`, the `IsPeriodicPingEnabled` setting); this hook only
 * keeps the store in step with it. Called once from `AppShell`, so the store stays current on every
 * shell route — the dashboard grid and the device-detail transport bar (`MotionControlCard`) alike.
 *
 * A scan also leaves the saved devices it did not find in the polled roster; the first connected
 * status for one puts its card on the grid.
 */
export function useDeviceStatusEvents() {
  useTauriEvent<DeviceDto>(DEVICE_STATUS_CHANGED_EVENT, (payload) => {
    const { devices, addFoundDevice, applyDeviceStatus } = useDeviceStore.getState();
    const saved = useSavedDevicesStore.getState().list?.devices;
    if (payload.isConnected && !devices[payload.id] && saved?.some((d) => d.id === payload.id)) {
      addFoundDevice(payload);
    } else {
      applyDeviceStatus(payload);
    }
    useDeviceDetailStore.getState().applyLiveStatus(payload);
  });
}
