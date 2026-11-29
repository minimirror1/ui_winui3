import { useCallback, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { selectDirtyDayKeys, useOperatingHoursStore } from "@/stores/operatingHoursStore";

/** The question's words, as i18n keys; the body gets `count`, the number of edited days. */
export interface LeaveGuardCopy {
  titleKey: string;
  bodyKey: string;
  confirmKey: string;
}

const LEAVE_COPY: LeaveGuardCopy = {
  titleKey: "OperatingHours_Unsaved_Title",
  bodyKey: "OperatingHours_Unsaved_Body",
  confirmKey: "OperatingHours_Unsaved_Leave",
};

/** "서버에서 불러오기" over edits: the load replaces every row with the saved schedule. */
export const LOAD_DISCARD_COPY: LeaveGuardCopy = {
  titleKey: "OperatingHours_LoadDiscard_Title",
  bodyKey: "OperatingHours_LoadDiscard_Body",
  confirmKey: "OperatingHours_LoadDiscard_Confirm",
};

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
 * Nothing here saves or sends anything: "이동" only runs the caller's own action. `copy` swaps the
 * words for another action that throws the edits away (`LOAD_DISCARD_COPY`).
 */
export function useLeaveGuard(copy: LeaveGuardCopy = LEAVE_COPY) {
  const { t } = useTranslation();
  const [asking, setAsking] = useState(false);
  const [dirtyCount, setDirtyCount] = useState(0);
  const leaveRef = useRef<(() => void) | null>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);

  const guardLeave = useCallback((leave: () => void) => {
    const count = selectDirtyDayKeys(useOperatingHoursStore.getState()).length;
    if (count === 0) {
      leave();
      return;
    }
    setDirtyCount(count);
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
        <DialogTitle>{t(copy.titleKey)}</DialogTitle>
      </DialogHeader>
      <DialogBody>
        <p className="text-sm text-[hsl(var(--muted-foreground))]">{t(copy.bodyKey, { count: dirtyCount })}</p>
      </DialogBody>
      <DialogFooter>
        <Button ref={cancelRef} variant="outline" onClick={cancel}>
          {t("OperatingHours_Unsaved_Cancel")}
        </Button>
        <Button variant="danger" onClick={confirm}>
          {t(copy.confirmKey)}
        </Button>
      </DialogFooter>
    </Dialog>
  );

  return { guardLeave, leaveDialog };
}
