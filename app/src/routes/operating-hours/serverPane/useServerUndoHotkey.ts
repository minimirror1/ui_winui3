import type { KeyboardEvent } from "react";
import { useOperatingHoursStore } from "@/stores/operatingHoursStore";

/**
 * Ctrl+Z steps back one edit while focus is in this column (not in a dialog portalled out of it). The browser's own
 * undo is always suppressed here: it would rewind an input's text behind the store's back.
 */
export function useServerUndoHotkey() {
  const undoServerEdit = useOperatingHoursStore((state) => state.undoServerEdit);
  return (event: KeyboardEvent<HTMLElement>) => {
    if (
      (event.ctrlKey || event.metaKey) &&
      !event.shiftKey &&
      !event.altKey &&
      event.key.toLowerCase() === "z" &&
      event.currentTarget.contains(event.target as Node)
    ) {
      event.preventDefault();
      undoServerEdit();
    }
  };
}
