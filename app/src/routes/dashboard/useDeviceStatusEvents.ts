import { useTauriEvent } from "@/lib/useTauriEvent";
import { DEVICE_STATUS_CHANGED_EVENT } from "@/ipc/events";
import { useDeviceStore } from "@/stores/deviceStore";
import type { DeviceDto } from "@/ipc/DeviceDto";

/**
 * Subscribes the dashboard grid to `device://status-changed` — the Rust-side device-status
 * polling loop's result for one device (`acc_xbee::status_poll`). The loop itself starts and
 * stops on its own (`device_scan` → `ensure_status_polling`, the `IsPeriodicPingEnabled`
 * setting); this hook only keeps the grid in step with it.
 */
export function useDeviceStatusEvents() {
  useTauriEvent<DeviceDto>(DEVICE_STATUS_CHANGED_EVENT, (payload) => {
    useDeviceStore.getState().applyDeviceStatus(payload);
  });
}
