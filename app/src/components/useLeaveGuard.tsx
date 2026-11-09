import { useCallback, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Dialog, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { selectHasUnsavedEdits, useOperatingHoursStore } from "@/stores/operatingHoursStore";

/**
 * Asks before an action that leaves the current page, when the page holds edits that leaving would
 * throw away. Leaving the operating-hours page unmounts it and `reset()`s its store, so a link in
 * the help sheet that navigated away used to take the schedule rows that were never pushed to the
 * server with it, without a word.
 *
 * `guardLeave(leave)` runs `leave` at once when nothing is unsaved. Otherwise it opens the question
 * and runs `leave` only on "이동"; "취소", Escape and a click outside keep the user where they were
 * and put focus back on what they had pressed. Render `leaveDialog` once beside the caller. It is
 * a dialog of its own, opened over whichever dialog the click came from — `Dialog` hands the
 * keyboard to the topmost one.
 *
 * Nothing here saves or sends anything: "이동" only runs the caller's own action.
 */
export function useLeaveGuard() {
  const { t } = useTranslation();
  const [asking, setAsking] = useState(false);
  const leaveRef = useRef<(() => void) | null>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);

  const guardLeave = useCallback((leave: () => void) => {
    if (!selectHasUnsavedEdits(useOperatingHoursStore.getState())) {
      leave();
      return;
    }
    leaveRef.current = leave;
    returnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setAsking(true);
  }, []);

  const cancel = () => {
    setAsking(false);
    returnFocusRef.current?.focus();
  };

  const confirm = () => {
    setAsking(false);
    leaveRef.current?.();
  };

  const leaveDialog = (
    <Dialog open={asking} onOpenChange={(open) => !open && cancel()} initialFocusRef={cancelRef}>
      <DialogHeader>
        <DialogTitle>{t("OperatingHours_Unsaved_Title")}</DialogTitle>
      </DialogHeader>
      <p className="text-sm text-[hsl(var(--muted-foreground))]">{t("OperatingHours_Unsaved_Body")}</p>
      <DialogFooter>
        <Button ref={cancelRef} variant="outline" onClick={cancel}>
          {t("OperatingHours_Unsaved_Cancel")}
        </Button>
        <Button variant="danger" onClick={confirm}>
          {t("OperatingHours_Unsaved_Leave")}
        </Button>
      </DialogFooter>
    </Dialog>
  );

  return { guardLeave, leaveDialog };
}
