import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { deviceMotionCtrl } from "@/ipc/device";
import { useDeviceStore } from "@/stores/deviceStore";
import { isFormControl } from "./isFormControl";

/**
 * Focused elements that already own Space (native activation/toggle/selection). Space on these must
 * do only their own thing — e.g. Space on a card's 「정지」 button must click Stop, never send Play.
 */
const INTERACTIVE_SELECTOR = [
  "button",
  "a[href]",
  "summary",
  ...[
    "button",
    "link",
    "checkbox",
    "radio",
    "switch",
    "option",
    "combobox",
    "listbox",
    "menuitem",
    "menuitemcheckbox",
    "menuitemradio",
    "tab",
    "treeitem",
    "slider",
    "spinbutton",
    "searchbox",
  ].map((role) => `[role="${role}"]`),
].join(", ");

/**
 * 전역 Space 단축키 — Play/Pauses whichever dashboard card contains focus
 * (`[data-device-card]`, set on `DeviceCard`'s focusable root — Tab to the card, then Space).
 * Only active on `/dashboard`; ignored while focus is in a form control or an interactive control
 * (button, link, ARIA widget — those keep their native Space behaviour), or a modal dialog
 * (`[role="dialog"][aria-modal="true"]`) is open — a non-modal popup such as the connection
 * popover does not block it, same as `StopAllButton`'s Escape. Key auto-repeat is swallowed so a
 * held Space does not flood MOTION_CTRL. Mounted once from `AppShell`, not per card.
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
      if (isFormControl(document.activeElement) || document.activeElement?.closest(INTERACTIVE_SELECTOR)) {
        return;
      }
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) {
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
      if (event.repeat) {
        return;
      }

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
