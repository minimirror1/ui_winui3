import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { useLocation } from "react-router";
import { deviceMotionCtrl } from "@/ipc/device";
import { isDashboardLocked, useDashboardLockStore } from "@/stores/dashboardLockStore";
import { useDeviceStore } from "@/stores/deviceStore";
import { announce } from "./announcer";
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
 * popover does not block it, same as `StopAllButton`'s Escape. Ctrl/Alt/Meta/Shift+Space and a
 * keydown someone already `preventDefault`ed are left alone. Key auto-repeat is swallowed so a
 * held Space does not flood MOTION_CTRL, a press while the card's Play/Pause/Stop is still in
 * flight is dropped (`deviceStore.withMotionPending`, the guard the card's buttons use), and a
 * device that stopped answering (`isConnected === false`) gets nothing. While the cards are locked
 * (`dashboardLockStore`) Space sends nothing and points at the header's unlock toggle, like the
 * card's own buttons. Mounted once from `AppShell`, not per card.
 */
export function useSpacePlayPause() {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const isDashboard = pathname === "/dashboard";

  useEffect(() => {
    if (!isDashboard) {
      return;
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== " " || event.defaultPrevented) {
        return;
      }
      if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) {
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
      if (isDashboardLocked()) {
        useDashboardLockStore.getState().requestAttention();
        announce(t("DeviceCard_LockedHint"));
        return;
      }

      const store = useDeviceStore.getState();
      const device = store.devices[deviceId];
      if (device?.isConnected === false) {
        return;
      }
      void store
        .withMotionPending(deviceId, async () => {
          if (device?.motionState === "Playing") {
            const dto = await deviceMotionCtrl(deviceId, "Pause");
            if (dto) useDeviceStore.getState().applyDeviceStatus(dto);
          } else {
            await store.playMotion(deviceId);
          }
        })
        .catch(() => {
          // `ipc/invoke.ts` already toasted this — the next status poll reconciles reality.
        });
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [isDashboard, t]);
}
