import { useEffect, type RefObject } from "react";
import { dialogOpen, hotkeyBlocked } from "@/shell/hotkeyGuard";
import { useSerialMonitorStore } from "@/stores/serialMonitorStore";

/**
 * Serial monitor shortcuts, mounted by `Toolbar` (so they also work in the detached window):
 *
 * - `P` pause / resume, `Alt+L` clear — the toolbar buttons' actions. Skipped while typing, on
 *   auto-repeat and while a dialog is open (`hotkeyBlocked`). Clear is `Alt+L`, not `Ctrl+L`: the
 *   webview treats Ctrl+L as "focus the address bar", and Ctrl+Shift+L is a webview accelerator
 *   too, while Alt+letter is unbound (no menu bar). It clears without asking, like the button.
 * - `Ctrl+F` focuses (and selects) the search box, `F3` / `Shift+F3` find next / previous. Both
 *   `preventDefault` so the webview's own find bar never opens, and both work from a form control
 *   too (they type nothing) — only an IME composition or an open dialog stops them.
 *
 * Letters match on `event.code`, so they work with a Korean/Chinese input mode active.
 */
export function useSerialMonitorHotkeys(searchRef: RefObject<HTMLInputElement | null>) {
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.metaKey) {
        return;
      }
      const store = useSerialMonitorStore.getState();
      const composing = event.isComposing || event.keyCode === 229;

      const isFind = event.key === "F3" && !event.ctrlKey && !event.altKey;
      const isFocusSearch = event.code === "KeyF" && event.ctrlKey && !event.altKey && !event.shiftKey;
      if (isFind || isFocusSearch) {
        if (composing || dialogOpen()) return;
        event.preventDefault();
        if (isFocusSearch) {
          searchRef.current?.focus();
          searchRef.current?.select();
        } else if (event.shiftKey) {
          store.findPrevious();
        } else {
          store.findNext();
        }
        return;
      }

      if (event.ctrlKey || event.shiftKey || hotkeyBlocked(event)) {
        return;
      }
      if (event.code === "KeyP" && !event.altKey) {
        event.preventDefault();
        store.togglePause();
      } else if (event.code === "KeyL" && event.altKey) {
        event.preventDefault();
        void store.clear().catch(() => undefined);
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [searchRef]);
}
