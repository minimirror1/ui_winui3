import { Fragment, useId, useState, type KeyboardEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useShallow } from "zustand/react/shallow";
import { ChevronDown, CircleX, Download, RefreshCw, RotateCcw, Undo2, Upload } from "lucide-react";
import { LOAD_DISCARD_COPY, useLeaveGuard } from "@/components/useLeaveGuard";
import { Button } from "@/components/ui/button";
import { TroubleshootLink } from "@/components/TroubleshootLink";
import { Menu } from "@/components/ui/menu";
import { Switch } from "@/components/ui/switch";
import { TimeInput24 } from "@/components/ui/time-input";
import { TONE } from "@/lib/statusTone";
import { cn } from "@/lib/cn";
import { OPS_LINKS } from "@/manual/troubleshootingLinks";
import {
  hasBadTimeField as storeHasBadTimeField,
  isEqualTimeDay,
  selectDirtyDayKeys,
  selectServerEditLocked,
  useOperatingHoursStore,
  type OpsServerDay,
  type OpsServerEditLock,
  type OpsServerTimeField,
} from "@/stores/operatingHoursStore";
import { ApplyToDaysForm, type ApplyToDaysPrefill } from "./ApplyToDaysForm";
import { dayLabelKey, OPS_ACTION_BAR, OPS_DAY_GRID, OPS_DAY_META } from "./dayMeta";
import { DayTimeline, OPS_TIMELINE_TICKS } from "./DayTimeline";
import { isInvalidDay } from "./diff";
import { opsErrorKey } from "./opsErrorKey";
import { clockTimeText, minutesToTimeInputValue, modifiedAtText, timeInputValueToMinutes } from "./time";

/** What the one line in the toolbar says while the rows are held still, by what holds them. */
const EDIT_LOCK_KEY: Record<OpsServerEditLock, string> = {
  loading: "OperatingHours_Server_EditLocked_Loading",
  pushing: "OperatingHours_Server_EditLocked_Pushing",
};

/** A row's two time fields: which half of the day each is, its column name, and the row value it edits. */
const TIME_FIELDS = [
  { field: "open", columnKey: "OperatingHours_Column_Open", minutesKey: "openMinutes" },
  { field: "close", columnKey: "OperatingHours_Column_Close", minutesKey: "closeMinutes" },
] as const;

/** `localStorage` key: whether the "여러 요일 한 번에" panel is open ("1", the default) or folded ("0"). */
export const OPS_BULK_OPEN_KEY = "acc:opsBulkOpen";

/** A status line's hover text: the line, then the backend's own (English) words when there are any. */
function withBackendDetail(text: string, detail: string): string {
  return detail.trim() ? `${text} · ${detail.trim()}` : text;
}

/** The meta line's parts, a dot between each two that are there (never before the first). */
function MetaLine({ children }: { children: ReactNode[] }) {
  // Anything falsy (`""` from `storeName && …` included) is no part, and gets no dot.
  return children
    .filter(Boolean)
    .map((part, index) => (
      <Fragment key={index}>
        {index > 0 && <span aria-hidden="true">·</span>}
        {part}
      </Fragment>
    ));
}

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
  const { t, i18n } = useTranslation();
  const equalTimesId = useId();
  const editLockId = useId();
  const storeId = useOperatingHoursStore((state) => state.storeId);
  const serverDays = useOperatingHoursStore((state) => state.serverDays);
  const deviceDays = useOperatingHoursStore((state) => state.deviceDays);
  const schedule = useOperatingHoursStore((state) => state.schedule);
  const loadStatus = useOperatingHoursStore((state) => state.loadStatus);
  const isFromCache = useOperatingHoursStore((state) => state.isFromCache);
  const serverStatusMessage = useOperatingHoursStore((state) => state.serverStatusMessage);
  const serverStatusCode = useOperatingHoursStore((state) => state.serverStatusCode);
  const pushing = useOperatingHoursStore((state) => state.pushing);
  const editLock = useOperatingHoursStore(selectServerEditLocked);
  const loadFromServer = useOperatingHoursStore((state) => state.loadFromServer);
  const pushToServer = useOperatingHoursStore((state) => state.pushToServer);
  const setServerDay = useOperatingHoursStore((state) => state.setServerDay);
  const serverSavedAt = useOperatingHoursStore((state) => state.serverSavedAt);
  const canUndo = useOperatingHoursStore((state) => state.serverEditHistory.length > 0);
  const undoServerEdit = useOperatingHoursStore((state) => state.undoServerEdit);
  const discardServerEdits = useOperatingHoursStore((state) => state.discardServerEdits);
  const revertServerDay = useOperatingHoursStore((state) => state.revertServerDay);
  const dirtyDayKeys = useOperatingHoursStore(useShallow(selectDirtyDayKeys));
  const { guardLeave: guardLoad, leaveDialog: loadDialog } = useLeaveGuard(LOAD_DISCARD_COPY);
  const bulkPanelId = useId();
  const [bulkOpen, setBulkOpenState] = useState(() => localStorage.getItem(OPS_BULK_OPEN_KEY) !== "0");
  const [prefill, setPrefill] = useState<ApplyToDaysPrefill>();
  // Time fields holding text that is not a time: the row keeps its last good value meanwhile, and every write waits.
  const serverBadTimeFields = useOperatingHoursStore((state) => state.serverBadTimeFields);
  const setServerTimeFieldBad = useOperatingHoursStore((state) => state.setServerTimeFieldBad);
  const hasBadField = (day: OpsServerDay) => storeHasBadTimeField({ serverBadTimeFields }, day);

  const setBulkOpen = (next: boolean) => {
    setBulkOpenState(next);
    localStorage.setItem(OPS_BULK_OPEN_KEY, next ? "1" : "0");
  };

  const isLoading = loadStatus === "loading";
  const isLoaded = loadStatus === "loaded";
  const editLockedBy = editLock ? editLockId : undefined;
  const equalTimeDayMessageId = (dayKey: string) => `${equalTimesId}-${dayKey}`;
  const equalTimeDays = serverDays.filter(isEqualTimeDay);
  const firstEqualTimeDay = equalTimeDays[0];
  const invalidHoursId = `${equalTimesId}-hours`;
  const invalidHoursDays = serverDays.filter((day) => isInvalidDay(day) && !isEqualTimeDay(day));
  // Fields of open rows holding text that is not a time, Monday first — their day's message line sits under the row.
  const badFieldKeys = OPS_DAY_META.flatMap((meta) => {
    const day = serverDays.find((d) => d.dayKey === meta.key);
    return day && !day.isClosed
      ? TIME_FIELDS.map(({ field }): OpsServerTimeField => `${meta.key}-${field}`).filter((key) =>
          serverBadTimeFields.includes(key),
        )
      : [];
  });
  const badFieldErrorId = (dayKey: string) => `${equalTimesId}-${dayKey}-bad`;
  // What "서버로 전송" points at while it is off for a row's values: the first field holding text that is not a time
  // (its row may still read as equal times underneath), else the first equal-time message, else the hours note.
  const pushBlockedBy = badFieldKeys.length > 0
    ? badFieldErrorId(badFieldKeys[0].split("-")[0])
    : firstEqualTimeDay
      ? equalTimeDayMessageId(firstEqualTimeDay.dayKey)
      : invalidHoursDays.length > 0
      ? invalidHoursId
      : undefined;

  // The lines themselves stay in the UI language; the backend's raw message is only in the hover text.
  const cacheText = t("OperatingHours_Server_LoadedFromCache");
  const loadedText = t("OperatingHours_Server_LoadedFromServer");
  const errorKey = opsErrorKey(serverStatusCode);
  const errorText = errorKey ? t(errorKey) : t("OperatingHours_Error_LoadFailed");
  const errorTitle = errorKey ? errorText : withBackendDetail(errorText, serverStatusMessage);

  const modifiedAt = schedule?.modifiedAt ?? null;
  const savedText =
    serverSavedAt !== null ? t("OperatingHours_Server_SavedAt", { time: clockTimeText(serverSavedAt).slice(0, 5) }) : null;
  const isDirty = dirtyDayKeys.length > 0;
  // The edit count holds only valid values, so text that is not a time is counted beside it, never as "수정 없음".
  const statusParts = [
    isDirty && t("OperatingHours_Dirty_Count", { count: dirtyDayKeys.length }),
    badFieldKeys.length > 0 && t("OperatingHours_Dirty_Invalid", { count: badFieldKeys.length }),
  ].filter(Boolean);

  // Ctrl+Z steps back one edit while focus is in this column (not in a dialog portalled out of it). The browser's own
  // undo is always suppressed here: it would rewind an input's text behind the store's back.
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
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

  return (
    <section
      onKeyDown={onKeyDown}
      className="row-span-5 grid grid-cols-1 grid-rows-subgrid gap-y-2 rounded-t-lg border-t-2 border-t-[var(--ops-server-panel-border)] px-4 pb-4 pt-2 lg:rounded-tr-none"
    >
      <div className="space-y-0.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span className="whitespace-nowrap rounded bg-[var(--ops-server-chip-bg)] px-[7px] py-[3px] text-2xs font-semibold text-[var(--ops-server-chip-fg)]">
              {t("OperatingHours_Server_Badge")}
            </span>
            <h2 className="whitespace-nowrap text-sm font-semibold">{t("OperatingHours_Server_Title")}</h2>
          </div>
          <Button
            variant="outline"
            size="sm"
            disabled={isLoading} onClick={() => guardLoad(() => void loadFromServer())}
            className="shrink-0"
          >
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
              {/* The arrow gives way to a turning one while the load runs. */}
              {isLoading ? (
                <RefreshCw size={13} className="animate-spin" aria-hidden="true" />
              ) : (
                <Download size={13} aria-hidden="true" />
              )}
              {t("OperatingHours_Server_LoadButton")}
            </span>
          </Button>
        </div>
        {/* One meta line: store name, ID, time zone, last change, and how the rows got here. The ID is plain text, not a
            read-only input: nothing here is editable (the store is picked in 매장·서버), so it stays out of the Tab order. */}
        <p className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
          <MetaLine>
            {[
              schedule?.storeName && <span key="name">{schedule.storeName}</span>,
              storeId ? (
                <span key="id">
                  <span className="sr-only">{t("OperatingHours_Server_StoreId")}</span>
                  <span title={t("OperatingHours_Server_StoreId")} className="font-mono">
                    {storeId}
                  </span>
                </span>
              ) : (
                // The load failing for want of a store already says so.
                !(loadStatus === "error" && errorKey === "OperatingHours_Error_StoreNotSelected") && (
                  <span key="id">{t("OperatingHours_Server_NoStore")}</span>
                )
              ),
              schedule?.timezone && <span key="tz">{schedule.timezone}</span>,
              modifiedAt && (
                <time key="modified" dateTime={modifiedAt} title={modifiedAt} className="whitespace-nowrap">
                  {t("OperatingHours_Server_ModifiedAt", {
                    date: modifiedAtText(modifiedAt, i18n.language, schedule?.timezone ?? null),
                  })}
                </time>
              ),
              isLoaded && savedText === null && isFromCache && (
                <span
                  key="status"
                  title={withBackendDetail(cacheText, serverStatusMessage)}
                  className="whitespace-nowrap rounded bg-muted px-1.5 font-medium text-foreground"
                >
                  {cacheText}
                </span>
              ),
              isLoaded && savedText !== null && (
                <span key="status" title={savedText} className="whitespace-nowrap rounded px-1.5 font-medium text-[var(--ops-match)] ring-1 ring-inset ring-[var(--ops-match)]">
                  {savedText}
                </span>
              ),
              isLoaded && savedText === null && !isFromCache && (
                <span key="status" title={loadedText} className="whitespace-nowrap rounded px-1.5 ring-1 ring-inset ring-border">
                  {loadedText}
                </span>
              ),
              loadStatus === "error" && (
                <span
                  key="status"
                  title={errorTitle}
                  className="inline-flex items-center gap-1 font-medium"
                  style={{ color: TONE.fault.text }}
                >
                  <CircleX size={13} aria-hidden="true" className="shrink-0" style={{ color: TONE.fault.fill }} />
                  {errorText}
                </span>
              ),
            ]}
          </MetaLine>
        </p>
        {loadStatus === "error" && (
          <TroubleshootLink
            link={
              errorKey === "OperatingHours_Error_StoreNotSelected"
                ? OPS_LINKS.storeNotSelected
                : OPS_LINKS.serverLoadFailed
            }
          />
        )}
      </div>

      {/* The edit toolbar: how many days are edited, the two ways back, why the rows are held still (when they are), and
          the "여러 요일 한 번에" panel under it, above the table it writes to. */}
      <div className="space-y-2">
        <div className="flex min-h-8 flex-wrap items-center gap-x-2 gap-y-1">
          <span
            role="status"
            className={cn(
              "inline-flex items-center gap-1.5 whitespace-nowrap text-xs",
              statusParts.length > 0 ? "font-medium text-foreground" : "text-muted-foreground",
            )}
          >
            {isDirty && <span aria-hidden="true" className="size-2 rounded-full bg-primary" />}
            {statusParts.length > 0 ? statusParts.join(" · ") : t("OperatingHours_Dirty_None")}
          </span>
          <Button
            variant="ghost"
            size="sm"
            disabled={!canUndo || editLock !== null}
            aria-describedby={editLockedBy}
            aria-keyshortcuts="Control+Z"
            onClick={undoServerEdit}
          >
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
              <Undo2 size={13} aria-hidden="true" />
              {t("OperatingHours_Undo")}
            </span>
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={!isDirty || editLock !== null}
            aria-describedby={editLockedBy}
            onClick={discardServerEdits}
          >
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
              <RotateCcw size={13} aria-hidden="true" />
              {t("OperatingHours_DiscardAll")}
            </span>
          </Button>
          {editLock && (
            <p id={editLockId} className="text-xs text-muted-foreground">
              {t(EDIT_LOCK_KEY[editLock])}
            </p>
          )}
          <Button
            variant="ghost"
            size="sm"
            aria-expanded={bulkOpen}
            aria-controls={bulkPanelId}
            onClick={() => setBulkOpen(!bulkOpen)}
            className="ml-auto"
          >
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
              {t("OperatingHours_Bulk_Toggle")}
              <ChevronDown size={13} aria-hidden="true" className={cn("transition-transform", bulkOpen && "rotate-180")} />
            </span>
          </Button>
        </div>
        {/* Folded is hidden, not unmounted: a half-entered time is still there when the panel opens again. */}
        <div id={bulkPanelId} hidden={!bulkOpen}>
          <ApplyToDaysForm
            lockReason={editLock ? { id: editLockId, text: t(EDIT_LOCK_KEY[editLock]) } : undefined}
            prefill={prefill}
          />
        </div>
      </div>

      {/* A container, so the timeline column comes and goes with this column's width rather than the window's. */}
      <div className="@container space-y-1">
        <div className={cn(OPS_DAY_GRID, "text-xs font-medium text-muted-foreground")}>
          <span>{t("OperatingHours_Column_Day")}</span>
          <span>{t("OperatingHours_Column_Open")}</span>
          <span>{t("OperatingHours_Column_Close")}</span>
          <span>{t("OperatingHours_Column_Closed")}</span>
          {/* The timeline's hour marks — numbers only, like the rows' bars they label. */}
          <span aria-hidden="true" className="relative hidden h-4 tabular-nums @min-[40rem]:block">
            {OPS_TIMELINE_TICKS.map((hour, index) => (
              <span
                key={hour}
                className={cn(
                  "absolute top-0 whitespace-nowrap",
                  index === 0 ? "" : index === OPS_TIMELINE_TICKS.length - 1 ? "-translate-x-full" : "-translate-x-1/2",
                )}
                style={{ left: `${(hour / 24) * 100}%` }}
              >
                {hour}
              </span>
            ))}
          </span>
        </div>
        <div className="space-y-1">
          {OPS_DAY_META.map((meta) => {
            const day = serverDays.find((d) => d.dayKey === meta.key);
            if (!day) {
              return null;
            }
            const invalid = isInvalidDay(day) || hasBadField(day);
            // The row's note (equal times, or the hours note) — about the row's values, not text that is not a time.
            const rowDescribedBy = isEqualTimeDay(day)
              ? equalTimeDayMessageId(meta.key)
              : isInvalidDay(day)
                ? invalidHoursId
                : undefined;
            const dayLabel = t(dayLabelKey(meta.key));
            const edited = dirtyDayKeys.includes(meta.key);
            const deviceDay = deviceDays.find((d) => d.dayKey === meta.key);
            const badFields = TIME_FIELDS.filter(({ field }) => badFieldKeys.includes(`${meta.key}-${field}`));
            return (
              <Fragment key={meta.key}>
                <div className={cn(OPS_DAY_GRID, "relative h-8")}>
                  <span className="text-sm">{dayLabel}</span>
                  {/* An edited day: a bar at the row's start, read out as "수정됨" after the day's name. */}
                  {edited && (
                    <span className="absolute inset-y-0 left-0 w-0.5 rounded-full bg-primary">
                      <span className="sr-only">{t("OperatingHours_Row_Edited")}</span>
                    </span>
                  )}
                  {/* A closed day shows "휴무" where its times would be; the inputs stay (hidden) so their values and wiring do not change. */}
                  <div className="relative col-span-2 grid grid-cols-subgrid">
                    {TIME_FIELDS.map(({ field, columnKey, minutesKey }) => {
                      const fieldKey: OpsServerTimeField = `${meta.key}-${field}`;
                      const fieldBad = badFieldKeys.includes(fieldKey);
                      // The field's own message first, then the row's; while the rows are held still, only that reason.
                      const fieldDescribedBy =
                        editLockedBy ??
                        ([fieldBad && badFieldErrorId(meta.key), rowDescribedBy].filter(Boolean).join(" ") || undefined);
                      return (
                        <div key={field} className="min-w-0">
                          <TimeInput24
                            required
                            aria-label={`${dayLabel} ${t(columnKey)}`}
                            className={cn("h-8! w-full min-w-0 tabular-nums", day.isClosed && "invisible")}
                            disabled={day.isClosed || editLock !== null}
                            value={minutesToTimeInputValue(day[minutesKey])}
                            aria-invalid={invalid || undefined}
                            aria-describedby={fieldDescribedBy}
                            onChange={(value) => setServerDay(meta.key, { [minutesKey]: timeInputValueToMinutes(value) })}
                            onInvalidChange={(bad) => setServerTimeFieldBad(fieldKey, bad)}
                          />
                        </div>
                      );
                    })}
                    {day.isClosed && (
                      <span className="absolute inset-0 flex items-center border border-transparent px-2 text-sm text-muted-foreground">
                        {t("OperatingHours_ClosedValue")}
                      </span>
                    )}
                  </div>
                  <Switch
                    checked={day.isClosed}
                    disabled={editLock !== null}
                    onCheckedChange={(checked) => setServerDay(meta.key, { isClosed: checked })}
                    aria-label={t("OperatingHours_Column_Closed")}
                    aria-describedby={editLockedBy}
                  />
                  <div className="hidden @min-[40rem]:block">
                    <DayTimeline server={day} device={deviceDay?.hasData ? deviceDay : null} />
                  </div>
                  <Menu
                    label={t("OperatingHours_Row_Menu", { day: dayLabel })}
                    triggerVariant="ghost"
                    items={[
                      {
                        // Fills the form only; nothing changes until its apply, so it stays open while the rows are held still.
                        label: t("OperatingHours_Row_UseForDays"),
                        onSelect: () => {
                          setBulkOpen(true);
                          setPrefill((current) => ({
                            open: minutesToTimeInputValue(day.openMinutes),
                            close: minutesToTimeInputValue(day.closeMinutes),
                            closed: day.isClosed,
                            nonce: (current?.nonce ?? 0) + 1,
                          }));
                        },
                      },
                      {
                        label: t("OperatingHours_Row_Revert"),
                        disabled: !edited || editLock !== null,
                        onSelect: () => revertServerDay(meta.key),
                      },
                    ]}
                  />
                </div>
                {/* Text that is not a time: one line right under its row, in the flow — never over the next row's inputs.
                    `DevicePane` puts a spacer of the same height under its row for the day, so the panes stay aligned. */}
                {badFields.length > 0 && (
                  <p
                    id={badFieldErrorId(meta.key)}
                    role="alert"
                    className="h-5 truncate pl-12 text-xs leading-5 text-[var(--conn-critical)]"
                  >
                    <span className="sr-only">{`${dayLabel} `}</span>
                    {`${badFields.map(({ columnKey }) => t(columnKey)).join("·")}: ${t("TimeInput_Invalid")}`}
                  </p>
                )}
              </Fragment>
            );
          })}
        </div>
        {(equalTimeDays.length > 0 || invalidHoursDays.length > 0) && (
          <div className="space-y-1 px-1">
            {equalTimeDays.map((day) => (
              <p
                key={day.dayKey}
                id={equalTimeDayMessageId(day.dayKey)}
                role="alert"
                className="text-sm text-[var(--conn-critical)]"
              >
                {`${t(dayLabelKey(day.dayKey))}: ${t("OperatingHours_Error_EqualTimes", { closed: t("OperatingHours_Column_Closed") })}`}
              </p>
            ))}
            {/* Overnight or past 23:59: one note naming every such day; it blocks the sends like the lines above. */}
            {invalidHoursDays.length > 0 && (
              <p id={invalidHoursId} role="alert" className="text-sm text-[var(--conn-critical)]">
                {`${invalidHoursDays.map((day) => t(dayLabelKey(day.dayKey))).join(", ")}: ${t("OperatingHours_Error_InvalidHours")}`}
              </p>
            )}
            <TroubleshootLink link={OPS_LINKS.invalidTime} />
          </div>
        )}
      </div>

      {/* The write bar: held to the bottom of the view while the rows scroll under it, so the save is always in reach. */}
      <div className={OPS_ACTION_BAR}>
        <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
          <p
            className={cn(
              "text-xs",
              isDirty ? "font-medium text-foreground" : "text-muted-foreground",
            )}
          >
            {t("OperatingHours_Server_SaveHint")}
          </p>
          <Button
            size="sm"
            disabled={pushing || pushBlockedBy !== undefined}
            aria-describedby={pushBlockedBy}
            onClick={() => void pushToServer()}
            className="shrink-0"
          >
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
              <Upload size={13} aria-hidden="true" />
              {t("OperatingHours_Server_PushButton")}
            </span>
          </Button>
        </div>
      </div>

      {/* Under the bar: nothing on this side yet; the row is the device column's notes. */}
      <div />
      {loadDialog}
    </section>
  );
}
