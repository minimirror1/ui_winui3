import { useEffect } from "react";
import { useLocation, useNavigate } from "react-router";
import { useCurrentScreenKey } from "@/manual";
import { useHelpStore } from "@/stores/helpStore";
import { deviceTabHelpTarget } from "@/routes/device-detail/deviceTabHelp";

/**
 * Global F1 — opens `HelpSheet` for the current screen (`useCurrentScreenKey`), or `/manual` on a
 * screen with no topic of its own (including `/manual*` itself). Same `[role="dialog"]` presence
 * check as `StopAllButton`/`useSpacePlayPause`, so F1 is a no-op while any dialog — including the
 * help sheet itself — is already open, instead of swapping its topic out from under the user.
 * On device detail it opens the same target as the tab's `?` (`deviceTabHelpTarget`).
 */
export function useHelpHotkey() {
  const navigate = useNavigate();
  const screenKey = useCurrentScreenKey();
  const { pathname, search } = useLocation();
  const deviceTarget = deviceTabHelpTarget(pathname, search);
  const open = useHelpStore((state) => state.open);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== "F1" || event.ctrlKey || event.altKey || event.shiftKey || event.metaKey) {
        return;
      }
      event.preventDefault();
      if (document.querySelector('[role="dialog"]')) {
        return;
      }
      if (deviceTarget) {
        open(deviceTarget);
      } else if (screenKey) {
        open({ screenKey });
      } else {
        navigate("/manual");
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [screenKey, deviceTarget, open, navigate]);
}
