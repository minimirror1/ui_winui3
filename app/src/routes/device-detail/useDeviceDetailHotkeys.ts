import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { hotkeyBlocked } from "@/shell/hotkeyGuard";
import { useDeviceStore } from "@/stores/deviceStore";

/**
 * The device before / after `deviceId` in the dashboard order — what `DeviceHeader`'s ‹ › buttons
 * go to (and are disabled without). `undefined` at either end, and both while the device is unknown.
 */
export function useAdjacentDeviceIds(deviceId: number | undefined): { prevId?: number; nextId?: number } {
  const order = useDeviceStore((state) => state.order);
  const index = deviceId === undefined ? -1 : order.indexOf(deviceId);
  return {
    prevId: index > 0 ? order[index - 1] : undefined,
    nextId: index >= 0 && index < order.length - 1 ? order[index + 1] : undefined,
  };
}

/**
 * Device detail shortcuts: 1–4 open the tabs in tab order, `[` / `]` go to the previous / next
 * device exactly like the header's ‹ › (nothing at the ends). Matched on `event.code`, so they
 * work with a Korean/Chinese input mode active, and only without modifiers; skipped while typing,
 * on auto-repeat and while a dialog is open (`hotkeyBlocked`).
 */
export function useDeviceDetailHotkeys<T extends string>({
  deviceId,
  tab,
  tabs,
  onTab,
}: {
  /** The loaded device's id (`undefined` while loading — no device navigation then). */
  deviceId: number | undefined;
  tab: T;
  tabs: readonly T[];
  onTab: (tab: T) => void;
}) {
  const navigate = useNavigate();
  const { prevId, nextId } = useAdjacentDeviceIds(deviceId);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey || hotkeyBlocked(event)) {
        return;
      }
      const digit = /^Digit([1-9])$/.exec(event.code);
      if (digit) {
        const next = tabs[Number(digit[1]) - 1];
        if (next === undefined) return;
        event.preventDefault();
        if (next !== tab) onTab(next);
        return;
      }
      const target = event.code === "BracketLeft" ? prevId : event.code === "BracketRight" ? nextId : null;
      if (target === null) return;
      event.preventDefault();
      if (target !== undefined) navigate(`/devices/${target}?tab=${tab}`);
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [tab, tabs, onTab, prevId, nextId, navigate]);
}
