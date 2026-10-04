import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { deviceMotionCtrl } from "@/ipc/device";
import { useDeviceStore } from "@/stores/deviceStore";

function isFormControl(target: Element | null): boolean {
  if (!target) {
    return false;
  }
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
    return true;
  }
  if ((target as HTMLElement).isContentEditable) {
    return true;
  }
  return target.getAttribute("role") === "textbox";
}

/**
 * 전역 Space 단축키 — Play/Pauses whichever dashboard card contains focus
 * (`[data-device-card]`, set on `DeviceCard`'s root). Only active on `/dashboard`; ignored while
 * focus is in a form control or a dialog (`[role="dialog"]`) is open. Mounted once from
 * `AppShell`, not per card.
 */
export function useSpacePlayPause() {
  const { pathname } = useLocation();
  const isDashboard = pathname === "/dashboard";

  useEffect(() => {
    if (!isDashboard) {
      return;
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== " ") {
        return;
      }
      if (isFormControl(document.activeElement)) {
        return;
      }
      if (document.querySelector('[role="dialog"]')) {
        return;
      }
      const card = (document.activeElement as Element | null)?.closest("[data-device-card]");
      if (!card) {
        return;
      }
      const deviceId = Number(card.getAttribute("data-device-card"));
      if (!Number.isFinite(deviceId)) {
        return;
      }
      event.preventDefault();

      const device = useDeviceStore.getState().devices[deviceId];
      if (device?.motionState === "Playing") {
        deviceMotionCtrl(deviceId, "Pause")
          .then((dto) => {
            if (dto) useDeviceStore.getState().applyDeviceStatus(dto);
          })
          .catch(() => {
            // `ipc/invoke.ts` already toasted this — the next status poll reconciles reality.
          });
      } else {
        void useDeviceStore.getState().playMotion(deviceId);
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [isDashboard]);
}
