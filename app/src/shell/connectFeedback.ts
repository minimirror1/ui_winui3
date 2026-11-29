import i18n from "@/i18n";
import type { SerialConnectionStatus } from "@/ipc/SerialConnectionStatus";
import { useDeviceStore } from "@/stores/deviceStore";
import { useSavedDevicesStore } from "@/stores/savedDevicesStore";
import { useToastStore } from "@/stores/toastStore";
import { requestNavigation } from "./navigationRequest";

/**
 * The success toast after a connect the user asked for (the panel's 연결 button, 다시 연결) — the
 * silent startup auto-connect never calls this. When the dashboard has nothing to show (no scanned
 * and no saved devices), the next step is offered right on the toast: 장치 찾기 opens the
 * dashboard's scan dialog.
 */
export function announceConnected(status: SerialConnectionStatus, requestedPort: string): void {
  if (!status.connected) {
    return;
  }
  const port = status.port || requestedPort;
  const dashboardEmpty =
    useDeviceStore.getState().order.length === 0 &&
    (useSavedDevicesStore.getState().list?.devices.length ?? 0) === 0;
  useToastStore.getState().show(i18n.t("Connection_Connected_Toast", { port }), {
    variant: "success",
    action: dashboardEmpty
      ? {
          label: i18n.t("Connection_Connected_FindDevices"),
          onClick: () => requestNavigation("/dashboard", { openScan: true }),
        }
      : undefined,
  });
}
