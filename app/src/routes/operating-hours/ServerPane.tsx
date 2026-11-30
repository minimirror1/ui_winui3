import { useCallback, useId, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { LOAD_DISCARD_COPY, useLeaveGuard } from "@/components/useLeaveGuard";
import {
  selectDirtyDayKeys,
  selectServerEditLocked,
  useOperatingHoursStore,
  type OpsServerDay,
} from "@/stores/operatingHoursStore";
import type { ApplyToDaysPrefill } from "./ApplyToDaysForm";
import { minutesToTimeInputValue } from "./time";
import { BulkEditSection } from "./serverPane/BulkEditSection";
import { serverRowChecks, serverRowIds } from "./serverPane/model";
import { ServerDayTable } from "./serverPane/ServerDayTable";
import { ServerPaneHeader } from "./serverPane/ServerPaneHeader";
import { ServerWriteBar } from "./serverPane/ServerWriteBar";
import { useServerUndoHotkey } from "./serverPane/useServerUndoHotkey";

/** `localStorage` key: whether the "여러 요일 한 번에" panel is open ("1", the default) or folded ("0"). */
export const OPS_BULK_OPEN_KEY = "acc:opsBulkOpen";

/**
 * Port of the server pane (`OperatingHoursSyncPage.xaml:117-346`,
 * `OperatingHoursSyncViewModel.cs:305-341`) — `TimePicker` becomes a 24-hour [`TimeInput24`]
 * per day (text that is not a time stays as typed, gets its own message right under the field, is counted beside the edits, and holds every write
 * through `serverBadTimeFields`), the "휴무" toggle button becomes [`Switch`]. The store's name, ID, time zone, last change
 * and load outcome share one meta line under the title; cache-fallback keeps a filled chip there so
 * it survives a glance. [`ApplyToDaysForm`] sits above the table, under the toolbar's "여러 요일 한 번에"
 * toggle (open unless folded; the choice is kept in `OPS_BULK_OPEN_KEY`, and folding only hides it, so a
 * half-entered time survives): it takes one time and writes it to the days the operator picks, and a
 * row's menu can start it from that row's time. The rows stay editable one by one.
 *
 * A row that is not closed but opens and closes at the same minute (`isEqualTimeDay`) is marked
 * invalid and named in a message under the table (not inside the row, so every row keeps the height
 * of the device row beside it), and while one exists "서버로 전송" stays off — and, through the
 * store, so do the device sends. The row keeps what was typed: the "휴무" switch is the only way to close a day.
 * Any other invalid row (`isInvalidDay`: closes before it opens, or past 23:59 — hours never run past midnight) is
 * marked the same way and named in one error note under the table, and blocks the same sends.
 *
 * When this column is at least 40rem wide each row also draws its day as a [`DayTimeline`] (the on-screen hours
 * against the device's last read), so the week's shape and any mismatch show without reading the numbers.
 *
 * While a load or a save is in flight (`selectServerEditLocked`) the rows and the form's apply
 * button are off, and one line in the toolbar says why: whatever lands replaces every row, so
 * an edit made meanwhile would vanish without a word.
 *
 * Edits are kept safe until they are pushed: the toolbar counts the edited days (each marked by a bar
 * at its row's start) and holds "되돌리기" (also Ctrl+Z while focus is in this column) and "모두
 * 되돌리기"; each row's menu reverts that one day. "서버에서 불러오기" over edits asks first
 * (`LOAD_DISCARD_COPY`), and after a push the status chip says when the server saved the rows.
 *
 * Five direct children, one per row of the grid the section shares with `DevicePane`
 * (`grid-rows-subgrid`): header, toolbar (and the form under it), day table, the write bar (sticky
 * to the bottom of the view, holding "서버로 전송"), and the row under the bar. Anything conditional
 * lives inside one of them, so the two columns' rows stay at the same heights.
 */
export function ServerPane() {
  const equalTimesId = useId();
  const editLockId = useId();
  const bulkPanelId = useId();
  const serverDays = useOperatingHoursStore((state) => state.serverDays);
  const editLock = useOperatingHoursStore(selectServerEditLocked);
  const loadFromServer = useOperatingHoursStore((state) => state.loadFromServer);
  const dirtyDayKeys = useOperatingHoursStore(useShallow(selectDirtyDayKeys));
  // Time fields holding text that is not a time: the row keeps its last good value meanwhile, and every write waits.
  const serverBadTimeFields = useOperatingHoursStore((state) => state.serverBadTimeFields);
  const { guardLeave: guardLoad, leaveDialog: loadDialog } = useLeaveGuard(LOAD_DISCARD_COPY);
  const [bulkOpen, setBulkOpenState] = useState(() => localStorage.getItem(OPS_BULK_OPEN_KEY) !== "0");
  const [prefill, setPrefill] = useState<ApplyToDaysPrefill>();
  const onKeyDown = useServerUndoHotkey();

  const setBulkOpen = useCallback((next: boolean) => {
    setBulkOpenState(next);
    localStorage.setItem(OPS_BULK_OPEN_KEY, next ? "1" : "0");
  }, []);

  // A row's "use for days": fills the form only, opening it if folded. Stable, so the memoised rows stay put.
  const fillBulkFromDay = useCallback(
    (day: OpsServerDay) => {
      setBulkOpen(true);
      setPrefill((current) => ({
        open: minutesToTimeInputValue(day.openMinutes),
        close: minutesToTimeInputValue(day.closeMinutes),
        closed: day.isClosed,
        nonce: (current?.nonce ?? 0) + 1,
      }));
    },
    [setBulkOpen],
  );

  const ids = serverRowIds(equalTimesId);
  const { equalTimeDays, invalidHoursDays, badFieldKeys } = serverRowChecks(serverDays, serverBadTimeFields);
  const firstEqualTimeDay = equalTimeDays[0];
  // What "서버로 전송" points at while it is off for a row's values: the first field holding text that is not a time
  // (its row may still read as equal times underneath), else the first equal-time message, else the hours note.
  const pushBlockedBy = badFieldKeys.length > 0
    ? ids.badFieldErrorId(badFieldKeys[0].split("-")[0])
    : firstEqualTimeDay
      ? ids.equalTimeDayMessageId(firstEqualTimeDay.dayKey)
      : invalidHoursDays.length > 0
      ? ids.invalidHoursId
      : undefined;

  return (
    <section
      onKeyDown={onKeyDown}
      className="row-span-5 grid grid-cols-1 grid-rows-subgrid gap-y-2 px-4 pb-4 pt-3"
    >
      <ServerPaneHeader onLoad={() => guardLoad(() => void loadFromServer())} />
      <BulkEditSection
        dirtyCount={dirtyDayKeys.length}
        badFieldCount={badFieldKeys.length}
        editLock={editLock}
        editLockId={editLockId}
        bulkOpen={bulkOpen}
        onBulkOpenChange={setBulkOpen}
        bulkPanelId={bulkPanelId}
        prefill={prefill}
      />
      <ServerDayTable
        ids={ids}
        equalTimeDays={equalTimeDays}
        invalidHoursDays={invalidHoursDays}
        badFieldKeys={badFieldKeys}
        editLock={editLock}
        editLockedBy={editLock ? editLockId : undefined}
        onUseForDays={fillBulkFromDay}
      />
      <ServerWriteBar isDirty={dirtyDayKeys.length > 0} pushBlockedBy={pushBlockedBy} />
      {/* Under the bar: nothing on this side yet; the row is the device column's notes. */}
      <div />
      {loadDialog}
    </section>
  );
}
