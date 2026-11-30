import { Fragment, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, CircleCheck, Download, GitCompare, RefreshCw, Send, TriangleAlert, Upload } from "lucide-react";
import { LOAD_DISCARD_COPY, useLeaveGuard } from "@/components/useLeaveGuard";
import { Button } from "@/components/ui/button";
import { TroubleshootLink } from "@/components/TroubleshootLink";
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Select } from "@/components/ui/select";
import { cn } from "@/lib/cn";
import { DEVICE_ID_MAX, DEVICE_ID_MIN, isUnicastDeviceId } from "@/lib/deviceId";
import { completedAtText, intToPaddedId } from "@/lib/format";
import {
  OPS_DEVICE_READ_LINKS,
  OPS_LINKS,
  OPS_SEND_BLOCKED_LINKS,
} from "@/manual/troubleshootingLinks";
import {
  opsCompareStatusBrush,
  opsDeviceStatusBadgeBrush,
  opsDeviceStatusBadgeTextBrush,
  opsDiffHighlight,
} from "@/lib/color";
import {
  hasBadTimeField,
  selectBatchProgressValue,
  selectHasUnsavedEdits,
  selectSendBlockedReason,
  useOperatingHoursStore,
  type OpsSendBlockedReason,
} from "@/stores/operatingHoursStore";
import { dayLabelKey, OPS_ACTION_BAR, OPS_DAY_META, OPS_DEVICE_GRID } from "./dayMeta";
import { deviceDiffFields, type OpsDiffField } from "./diff";
import {
  opsDeviceReadErrorDetail,
  opsDeviceReadErrorKey,
  type OpsDeviceReadError,
} from "./opsErrorKey";
import { clockTimeText, minutesToTimeInputValue } from "./time";

const BADGE_LABEL_KEY: Record<string, string> = {
  idle: "OperatingHours_Device_Status_NotRead",
  ok: "OperatingHours_Device_Status_Match",
  diff: "OperatingHours_Device_Status_Mismatch",
  err: "OperatingHours_Device_Status_NoResponse",
};

/** The `"err"` badge says which way the read failed; without a recorded kind it keeps its old label. */
const ERR_BADGE_LABEL_KEY: Record<OpsDeviceReadError, string> = {
  noResponse: "OperatingHours_Device_Status_NoResponse",
  deviceError: "OperatingHours_Device_Status_DeviceError",
  notStored: "OperatingHours_Device_Status_NotStored",
};

/** Ties the note under the send buttons to the buttons it explains. */
const SEND_BLOCKED_REASON_ID = "ops-send-blocked-reason";

/** What the note under the send buttons says, by what holds them off. */
const SEND_BLOCKED_NOTE_KEY: Record<OpsSendBlockedReason, string> = {
  notLoaded: "OperatingHours_Device_SendBlocked_NotLoaded",
  loadFailed: "OperatingHours_Device_SendBlocked_LoadFailed",
  equalTimes: "OperatingHours_Device_SendBlocked_EqualTimes",
  invalidTimes: "OperatingHours_Device_SendBlocked_InvalidTimes",
};

/** The compare dialog's names for the fields a device day can differ in. */
const DIFF_FIELD_KEY: Record<OpsDiffField, string> = {
  closed: "OperatingHours_Compare_DiffField_Closed",
  open: "OperatingHours_Compare_DiffField_Open",
  close: "OperatingHours_Compare_DiffField_Close",
};

/** A device value; one that differs from the edit column is marked with a `≠` in the diff color (as a chip with the
 * badge text color, so it reads in both themes). The value keeps a node of its
 * own so it reads (and is found) as the bare time. */
function DeviceValue({ diff, className, children }: { diff: boolean; className?: string; children: string }) {
  return (
    <span className={cn(className, diff && "font-semibold")}>
      {diff && (
        <span aria-hidden="true" className="mr-1 rounded-sm bg-[var(--ops-diff)] px-0.5 text-[var(--ops-status-badge-fg)]">
          ≠
        </span>
      )}
      <span>{children}</span>
    </span>
  );
}

/** `#03` — how the pane writes a device ID everywhere (select, chips, results); same digits as the dashboard. */
function deviceIdText(id: number): string {
  return `#${intToPaddedId(id)}`;
}

/** The compare dialog's status names, for the chips under the bar after a compare-all. */
const COMPARE_STATUS_KEY: Record<string, string> = {
  match: "OperatingHours_Compare_Status_Match",
  diff: "OperatingHours_Compare_Status_Diff",
  error: "OperatingHours_Compare_Status_Error",
};

const COMPARE_STATUS_MARK: Record<string, string> = { match: "✓", diff: "≠", error: "✕" };

/**
 * A device ID chip under the bar — pressing it selects that device, which reads it (GET only). `mark` is
 * decoration; `statusLabel` is the hover text, and what a screen reader hears after the ID unless `hideStatus`
 * (when the line around the chips already says it).
 */
function DeviceChip({
  deviceId,
  mark,
  color,
  statusLabel,
  hideStatus = false,
  disabled,
  onSelect,
}: {
  deviceId: number;
  mark: string;
  color: string;
  statusLabel: string;
  hideStatus?: boolean;
  disabled: boolean;
  onSelect: (deviceId: number) => void;
}) {
  return (
    <Button
      variant="outline"
      size="xs"
      title={statusLabel}
      disabled={disabled}
      onClick={() => onSelect(deviceId)}
      className="gap-1 bg-background font-mono"
    >
      {deviceIdText(deviceId)}
      <span aria-hidden="true" className="font-semibold" style={{ color }}>
        {mark}
      </span>
      {!hideStatus && <span className="sr-only">{statusLabel}</span>}
    </Button>
  );
}

/**
 * What the ID select lists: every ID in `from..=to`, held to the 1–254 a device can have so a
 * half-typed range ("1–99999999") stays a short list. The selected ID is always one of them — an
 * inverted range (mid-edit) holds none, and a `<select>` whose value matches no option shows its
 * first one instead: the wrong device, beside buttons that read and write the selected one.
 */
function deviceIdOptions(from: number, to: number, selected: number): number[] {
  const ids: number[] = [];
  for (let id = Math.max(from, DEVICE_ID_MIN); id <= Math.min(to, DEVICE_ID_MAX); id += 1) {
    ids.push(id);
  }
  return ids.includes(selected) ? ids : [...ids, selected].sort((a, b) => a - b);
}

/**
 * Port of the device pane (`OperatingHoursSyncPage.xaml:348-645`,
 * `OperatingHoursSyncViewModel.cs:343-436`) — read-only rows, diff highlight comes straight from
 * [`useOperatingHoursStore`]'s minute-based `isDiff` rather than a display-text comparison.
 *
 * The device to read is picked from a select of the ID range shown in this pane — the range
 * "Send to all" and "Compare all" walk — and ‹ › step through the same list. Picking an ID reads
 * that device (GET_OPERATE_TIME only); nothing is written.
 *
 * The two send buttons stay off until the server schedule has loaded and no row of it opens and
 * closes at the same minute (`selectSendBlockedReason`), and the note under them says which, and
 * offers the load again when the load is what is missing. The compare buttons only read from
 * devices and are not gated.
 *
 * "장치 값 다시 읽기" reads the selected device again on demand — GET_OPERATE_TIME only, nothing is
 * written. Under the rows it shows when that last happened, and if the read left them empty, why:
 * no response, an error from the device, or nothing stored yet.
 *
 * Each row shows its day, open, close and a status cell, and is a group named by its day. The day is
 * seen only while the panes stack (below `lg`); beside the edit column it is `sr-only`. A field that differs from the edit column's value — what a send would write — is
 * marked `≠` in the diff color, and the status cell names the fields.
 *
 * Five direct children, one per row of the grid the section shares with `ServerPane`
 * (`grid-rows-subgrid`): header (‹ ID › and the read status), toolbar (ID range and the re-read),
 * day table, the write bar (sticky to the bottom of the view: both sends, both compares), and the
 * notes under it. Anything conditional lives inside one of them, so the two columns' rows stay at
 * the same heights.
 */
export function DevicePane() {
  const { t, i18n } = useTranslation();
  const notReadHintId = useId();
  const dayLabelIdPrefix = useId();
  const rangeErrorId = useId();
  const deviceRangeFrom = useOperatingHoursStore((state) => state.deviceRangeFrom);
  const deviceRangeTo = useOperatingHoursStore((state) => state.deviceRangeTo);
  const currentDeviceId = useOperatingHoursStore((state) => state.currentDeviceId);
  const deviceDays = useOperatingHoursStore((state) => state.deviceDays);
  const serverDays = useOperatingHoursStore((state) => state.serverDays);
  const serverBadTimeFields = useOperatingHoursStore((state) => state.serverBadTimeFields);
  const deviceReading = useOperatingHoursStore((state) => state.deviceReading);
  const deviceStatusBadge = useOperatingHoursStore((state) => state.deviceStatusBadge);
  const deviceStatusMessage = useOperatingHoursStore((state) => state.deviceStatusMessage);
  const deviceReadError = useOperatingHoursStore((state) => state.deviceReadError);
  const deviceReadAt = useOperatingHoursStore((state) => state.deviceReadAt);
  const deviceSending = useOperatingHoursStore((state) => state.deviceSending);
  const deviceSendResult = useOperatingHoursStore((state) => state.deviceSendResult);
  const batchSendResults = useOperatingHoursStore((state) => state.batchSendResults);
  const compareResults = useOperatingHoursStore((state) => state.compareResults);
  const compareFinishedAt = useOperatingHoursStore((state) => state.compareFinishedAt);
  const reopenCompare = useOperatingHoursStore((state) => state.reopenCompare);
  const hasUnsavedEdits = useOperatingHoursStore(selectHasUnsavedEdits);
  const isBatchInProgress = useOperatingHoursStore((state) => state.isBatchInProgress);
  const batchLabel = useOperatingHoursStore((state) => state.batchLabel);
  const batchResultMessage = useOperatingHoursStore((state) => state.batchResultMessage);
  const batchSendFinishedAt = useOperatingHoursStore((state) => state.batchSendFinishedAt);
  const batchError = useOperatingHoursStore((state) => state.batchError);
  const batchDone = useOperatingHoursStore((state) => state.batchDone);
  const batchTotal = useOperatingHoursStore((state) => state.batchTotal);
  const compareBusy = useOperatingHoursStore((state) => state.compareBusy);
  const loadStatus = useOperatingHoursStore((state) => state.loadStatus);
  const sendBlockedReason = useOperatingHoursStore(selectSendBlockedReason);
  const loadFromServer = useOperatingHoursStore((state) => state.loadFromServer);
  // The retry under the bar replaces the rows like the header's load does, so it asks the same question over edits.
  const { guardLeave: guardLoad, leaveDialog: loadDialog } = useLeaveGuard(LOAD_DISCARD_COPY);
  const setDeviceRange = useOperatingHoursStore((state) => state.setDeviceRange);
  const setCurrentDeviceId = useOperatingHoursStore((state) => state.setCurrentDeviceId);
  const navigatePrevDevice = useOperatingHoursStore((state) => state.navigatePrevDevice);
  const navigateNextDevice = useOperatingHoursStore((state) => state.navigateNextDevice);
  const loadCurrentDevice = useOperatingHoursStore((state) => state.loadCurrentDevice);
  const sendToCurrentDevice = useOperatingHoursStore((state) => state.sendToCurrentDevice);
  const sendToAllDevices = useOperatingHoursStore((state) => state.sendToAllDevices);
  const compareCurrentDevice = useOperatingHoursStore((state) => state.compareCurrentDevice);
  const compareAllDevices = useOperatingHoursStore((state) => state.compareAllDevices);
  // "전체 전송" only asks; the dialog's confirm button is what sends.
  const [confirmingSendAll, setConfirmingSendAll] = useState(false);
  const sendAllButtonRef = useRef<HTMLButtonElement>(null);
  const sendAllCancelRef = useRef<HTMLButtonElement>(null);
  const closeSendAllConfirm = () => {
    setConfirmingSendAll(false);
    sendAllButtonRef.current?.focus();
  };

  // Nothing read from this device yet (and no read on its way): the rows are only placeholders, so say what to do.
  const notRead = deviceStatusBadge === "idle" && !deviceReading;
  const busy = deviceReading || deviceSending || isBatchInProgress || compareBusy;
  const canSend = sendBlockedReason === null;
  const deviceIds = deviceIdOptions(deviceRangeFrom, deviceRangeTo, currentDeviceId);
  const sendBlockedReasonId = canSend ? undefined : SEND_BLOCKED_REASON_ID;
  const badgeLabelKey =
    deviceStatusBadge === "err" && deviceReadError
      ? ERR_BADGE_LABEL_KEY[deviceReadError]
      : BADGE_LABEL_KEY[deviceStatusBadge];
  const readErrorSummary = deviceReadError ? t(opsDeviceReadErrorKey(deviceReadError)) : "";
  const readErrorDetail = deviceReadError
    ? opsDeviceReadErrorDetail(deviceReadError, deviceStatusMessage)
    : null;
  // The sentence stays in the UI language; the backend's own (English) words are only in the hover text.
  const readErrorTitle = readErrorDetail
    ? t("OperatingHours_Device_ReadError_Detail", {
        summary: readErrorSummary,
        detail: readErrorDetail,
      })
    : undefined;
  // The range a send-all walks, low to high however it was typed — and how many devices that is (as the store counts).
  const sendAllFrom = Math.min(deviceRangeFrom, deviceRangeTo);
  const sendAllTo = Math.max(deviceRangeFrom, deviceRangeTo);
  const sendAllCount = sendAllTo - sendAllFrom + 1;
  // A range end of 0 (the host) or 255 (every device) is not a device: the backend refuses it, so
  // the range-wide buttons stay off and the note under the inputs says why.
  const rangeInvalid = !isUnicastDeviceId(deviceRangeFrom) || !isUnicastDeviceId(deviceRangeTo);
  const failedSendIds = batchSendResults.filter((result) => !result.success).map((result) => result.deviceId);
  const batchPartial = failedSendIds.length > 0;
  // The failed-IDs sentence with the chips where `{{ids}}` goes, so word order stays the translation's.
  const [failedIdsBefore, failedIdsAfter = ""] = t("OperatingHours_Device_BatchFailedIds", { ids: "\u0000" }).split(
    "\u0000",
  );

  return (
    <section className="row-span-5 grid grid-cols-1 grid-rows-subgrid gap-y-2 border-t-2 border-border border-t-[var(--ops-device-panel-border)] px-4 pb-4 pt-2 lg:rounded-tr-lg lg:border-l">
      <div className="space-y-1">
        <div className="flex min-w-0 items-center gap-2" title={t("OperatingHours_Device_Caption")}>
          <span className="whitespace-nowrap rounded bg-[var(--ops-device-chip-bg)] px-[7px] py-[3px] text-2xs font-semibold text-[var(--ops-device-chip-fg)]">
            {t("OperatingHours_Device_Badge")}
          </span>
          <h2 className="whitespace-nowrap text-sm font-semibold">{t("OperatingHours_Device_Title")}</h2>
        </div>
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="sm"
            disabled={busy || currentDeviceId <= deviceRangeFrom}
            onClick={navigatePrevDevice}
            aria-label={t("OperatingHours_Device_Prev")}
          >
            ‹
          </Button>
          <Select
            aria-label={t("OperatingHours_Device_SelectLabel")}
            className="h-8! w-24 font-mono"
            value={currentDeviceId}
            disabled={busy}
            onChange={(event) => setCurrentDeviceId(Number(event.target.value))}
          >
            {deviceIds.map((id) => (
              <option key={id} value={id}>
                {deviceIdText(id)}
              </option>
            ))}
          </Select>
          <Button
            variant="ghost"
            size="sm"
            disabled={busy || currentDeviceId >= deviceRangeTo}
            onClick={navigateNextDevice}
            aria-label={t("OperatingHours_Device_Next")}
          >
            ›
          </Button>
          <span
            className="ml-2 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium"
            style={{
              backgroundColor: opsDeviceStatusBadgeBrush(deviceStatusBadge),
              color: opsDeviceStatusBadgeTextBrush(deviceStatusBadge),
            }}
          >
            {t(badgeLabelKey)}
          </span>
        </div>
      </div>

      {/* self-start: beside the edit column's toolbar line, not centred against the bulk panel under it. */}
      <div className="flex min-h-8 flex-wrap items-center justify-between gap-2 self-start">
        <label className="flex items-center gap-1.5 text-sm">
          {/* "범위" on screen; the inputs' name keeps the whole "장치 ID 범위". */}
          <span aria-hidden="true" className="whitespace-nowrap text-xs text-muted-foreground">
            {t("OperatingHours_Device_RangeLabelShort")}
          </span>
          <span className="sr-only">{t("OperatingHours_Device_RangeLabel")}</span>
          <Input
            type="number"
            className="h-8! w-12 px-1 text-center tabular-nums"
            value={deviceRangeFrom}
            min={DEVICE_ID_MIN}
            max={DEVICE_ID_MAX}
            aria-invalid={!isUnicastDeviceId(deviceRangeFrom) || undefined}
            aria-describedby={rangeInvalid ? rangeErrorId : undefined}
            onChange={(event) => setDeviceRange(Number(event.target.value), deviceRangeTo)}
          />
          <span aria-hidden="true">–</span>
          <Input
            type="number"
            className="h-8! w-12 px-1 text-center tabular-nums"
            value={deviceRangeTo}
            min={DEVICE_ID_MIN}
            max={DEVICE_ID_MAX}
            aria-invalid={!isUnicastDeviceId(deviceRangeTo) || undefined}
            aria-describedby={rangeInvalid ? rangeErrorId : undefined}
            onChange={(event) => setDeviceRange(deviceRangeFrom, Number(event.target.value))}
          />
        </label>
        <Button
          variant="outline"
          size="sm"
          disabled={busy}
          aria-busy={busy}
          aria-label={t("OperatingHours_Device_Reread")}
          aria-describedby={notRead ? notReadHintId : undefined}
          onClick={() => void loadCurrentDevice()}
        >
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <RefreshCw size={13} className={busy ? "animate-spin" : undefined} aria-hidden="true" />
            {t("OperatingHours_Device_RereadShort")}
          </span>
        </Button>
        {rangeInvalid && (
          <p id={rangeErrorId} role="alert" className="basis-full text-sm text-[var(--danger)]">
            {t("DeviceId_Invalid_Range")}
          </p>
        )}
      </div>

      <div className="space-y-1">
        <div className={cn(OPS_DEVICE_GRID, "text-xs font-medium text-muted-foreground")}>
          <span className="lg:hidden">{t("OperatingHours_Column_Day")}</span>
          <span>{t("OperatingHours_Column_Open")}</span>
          <span>{t("OperatingHours_Column_Close")}</span>
          <span>{t("OperatingHours_Device_Column_Status")}</span>
        </div>
        {/* The placeholder rows stay (dimmed) so both tables keep the same row heights; the hint sits over them. */}
        <div className="relative">
          <div className={cn("space-y-1", notRead && "opacity-40")}>
            {OPS_DAY_META.map((meta) => {
              const day = deviceDays.find((d) => d.dayKey === meta.key);
              if (!day) {
                return null;
              }
              const serverDay = serverDays.find((d) => d.dayKey === meta.key);
              // Which fields differ from what is on screen (what a send would write), for the rows the store flags.
              const fields = day.hasData && day.isDiff && serverDay ? deviceDiffFields(serverDay, day) : [];
              const closedDiff = fields.includes("closed");
              const diffText = fields.length > 0
                ? t("OperatingHours_Device_DiffFields", {
                    fields: fields.map((field) => t(DIFF_FIELD_KEY[field])).join("·"),
                  })
                : "";
              const dayLabelId = `${dayLabelIdPrefix}-${meta.key}`;
              return (
                <Fragment key={meta.key}>
                  <div
                    role="group"
                    aria-labelledby={dayLabelId}
                    className={cn(OPS_DEVICE_GRID, "h-8 rounded")}
                    style={{ backgroundColor: opsDiffHighlight(day.isDiff) }}
                  >
                    {/* Seen while the panes stack (below `lg`); beside the edit column only a screen reader needs it. */}
                    <span id={dayLabelId} className="text-sm lg:sr-only">
                      {t(dayLabelKey(meta.key))}
                    </span>
                    {day.hasData && day.isClosed ? (
                      <span className="col-span-2">
                        <DeviceValue diff={closedDiff} className="rounded bg-muted px-1.5 py-0.5 text-xs">
                          {t("OperatingHours_ClosedValue")}
                        </DeviceValue>
                      </span>
                    ) : (
                      <>
                        <span className="truncate text-sm">
                          <DeviceValue diff={closedDiff || fields.includes("open")}>
                            {day.hasData ? minutesToTimeInputValue(day.openMinutes) : "--:--"}
                          </DeviceValue>
                        </span>
                        <span className="truncate text-sm">
                          <DeviceValue diff={closedDiff || fields.includes("close")}>
                            {day.hasData ? minutesToTimeInputValue(day.closeMinutes) : "--:--"}
                          </DeviceValue>
                        </span>
                      </>
                    )}
                    {diffText ? (
                      <span
                        title={diffText}
                        className="max-w-full justify-self-start truncate rounded px-1.5 py-0.5 text-2xs font-medium bg-[var(--ops-diff)] text-[var(--ops-status-badge-fg)]"
                      >
                        {diffText}
                      </span>
                    ) : day.hasData && !day.isDiff ? (
                      <Check size={14} aria-hidden="true" className="text-[var(--ops-match)]" />
                    ) : (
                      <span />
                    )}
                  </div>
                  {/* Beside the edit column's line for a field that is not a time (`ServerPane`): same height, so the
                      rows stay level. Stacked below `lg` there is nothing to stay level with. */}
                  {serverDay && hasBadTimeField({ serverBadTimeFields }, serverDay) && (
                    <div aria-hidden="true" data-testid="ops-device-bad-field-spacer" className="hidden h-5 lg:block" />
                  )}
                </Fragment>
              );
            })}
          </div>
          {notRead && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-2">
              <p
                id={notReadHintId}
                className="rounded-md border border-border bg-background px-3 py-2 text-center text-xs text-muted-foreground shadow-sm"
              >
                {t("OperatingHours_Device_NotReadHint", { button: t("OperatingHours_Device_RereadShort") })}
              </p>
            </div>
          )}
        </div>
        {deviceReadAt !== null && (
          <p className="px-1 text-xs text-muted-foreground">
            {t("OperatingHours_Device_LastRead", { time: clockTimeText(deviceReadAt) })}
          </p>
        )}
        {deviceReadError && (
          <div className="flex flex-wrap items-baseline gap-x-1.5 px-1">
            <p
              role={deviceReadError === "notStored" ? "status" : "alert"}
              title={readErrorTitle}
              className={cn(
                "text-xs",
                deviceReadError === "notStored"
                  ? "text-muted-foreground"
                  : "text-[var(--conn-critical)]",
              )}
            >
              {readErrorSummary}
            </p>
            <TroubleshootLink link={OPS_DEVICE_READ_LINKS[deviceReadError]} />
          </div>
        )}
      </div>

      {/* The write bar: the two sends and the two compares, held to the bottom of the view beside "서버로 전송". */}
      <div className={OPS_ACTION_BAR}>
        <div className="flex flex-col gap-1.5">
          <div role="group" aria-label={t("OperatingHours_Device_SendGroup")} className="flex gap-2">
            <Button
              size="sm"
              disabled={busy || !canSend}
              aria-describedby={sendBlockedReasonId}
              onClick={() => void sendToCurrentDevice()}
              className="grow"
            >
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <Upload size={13} aria-hidden="true" />
                {t("OperatingHours_Device_SendOne")}
              </span>
            </Button>
            <Button
              ref={sendAllButtonRef}
              variant="outline"
              size="sm"
              disabled={busy || !canSend || rangeInvalid}
              aria-describedby={sendBlockedReasonId}
              aria-haspopup="dialog"
              onClick={() => setConfirmingSendAll(true)}
              className="grow"
            >
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <Send size={13} aria-hidden="true" />
                {t("OperatingHours_Device_SendAll")}
              </span>
            </Button>
          </div>
          <div role="group" aria-label={t("OperatingHours_Device_CompareGroup")} className="flex gap-2">
            <Button variant="outline" size="sm" disabled={busy} onClick={() => void compareCurrentDevice()} className="grow">
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <GitCompare size={13} aria-hidden="true" />
                {t("OperatingHours_Device_CompareOne")}
              </span>
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={busy || rangeInvalid}
              onClick={() => void compareAllDevices()}
              className="grow"
            >
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <GitCompare size={13} aria-hidden="true" />
                {t("OperatingHours_Device_CompareAll")}
              </span>
            </Button>
          </div>
        </div>
      </div>

      {/* Under the bar: why the sends are off, the batch progress, and what the last send or batch did. */}
      <div className="space-y-2">
        {sendBlockedReason !== null && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted px-3 py-2 text-xs">
            <p id={SEND_BLOCKED_REASON_ID}>
              {t(SEND_BLOCKED_NOTE_KEY[sendBlockedReason])}{" "}
              <TroubleshootLink link={OPS_SEND_BLOCKED_LINKS[sendBlockedReason]} />
            </p>
            {/* A reload only helps a load that has not succeeded; invalid rows are fixed in the edit column. */}
            {sendBlockedReason !== "equalTimes" && sendBlockedReason !== "invalidTimes" && (
              <Button
                variant="outline"
                size="sm"
                disabled={loadStatus === "loading"}
                onClick={() => guardLoad(() => void loadFromServer())}
                className="bg-background"
              >
                <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                  <Download size={13} aria-hidden="true" />
                  {t("OperatingHours_Server_LoadButton")}
                </span>
              </Button>
            )}
          </div>
        )}

        {canSend && hasUnsavedEdits && (
          <p className="text-xs text-muted-foreground">
            {t("OperatingHours_Device_SendIncludesUnsaved")}
          </p>
        )}

        {isBatchInProgress && (
          <div className="space-y-1">
            <p className="text-xs text-muted-foreground">
              {t(batchLabel === "compare" ? "OperatingHours_Device_BatchCompare" : "OperatingHours_Device_BatchSend")}
            </p>
            {/* A compare-all reports no progress on the way, so its bar only says that something is running. */}
            <Progress
              value={selectBatchProgressValue({ batchDone, batchTotal })}
              indeterminate={batchLabel === "compare"}
            />
          </div>
        )}

        {/* The device's answer in the UI language; its own words are the hover text. */}
        {deviceSendResult && (
          <p
            title={deviceSendResult.message}
            className={cn(
              "flex items-center gap-1.5 text-xs",
              deviceSendResult.success ? "text-[var(--conn-success-fg)]" : "text-[var(--conn-critical)]",
            )}
          >
            {deviceSendResult.success && <CircleCheck size={14} aria-hidden="true" className="shrink-0" />}
            {t(deviceSendResult.success ? "OperatingHours_Device_SendOk" : "OperatingHours_Device_SendFailed", {
              deviceId: intToPaddedId(deviceSendResult.deviceId),
              time: completedAtText(deviceSendResult.at, i18n.language),
            })}
            {!deviceSendResult.success && <TroubleshootLink link={OPS_LINKS.sendFailed} />}
          </p>
        )}
        {batchError ? (
          <p className="text-sm text-[var(--conn-critical)]">
            {t(
              batchLabel === "compare"
                ? "OperatingHours_Device_BatchCompareFailed"
                : "OperatingHours_Device_BatchSendFailed",
              { error: batchError },
            )}{" "}
            <TroubleshootLink link={OPS_LINKS.batchFailed} />
          </p>
        ) : (
          batchResultMessage && (
            // All applied → success; some failed → warning, with the failed devices listed below.
            <p
              data-tone={batchPartial ? "warning" : "success"}
              className={cn(
                "flex items-center gap-1.5 text-xs",
                batchPartial ? "text-[var(--conn-caution-fg)]" : "text-[var(--conn-success-fg)]",
              )}
            >
              {batchPartial ? (
                <TriangleAlert size={14} aria-hidden="true" className="shrink-0" />
              ) : (
                <CircleCheck size={14} aria-hidden="true" className="shrink-0" />
              )}
              {t("OperatingHours_Device_BatchResult", {
                ok: batchSendResults.length - failedSendIds.length,
                total: batchSendResults.length,
                time: batchSendFinishedAt === null ? "" : completedAtText(batchSendFinishedAt, i18n.language),
              })}
              {batchPartial && <TroubleshootLink link={OPS_LINKS.batchFailed} />}
            </p>
          )
        )}
        {failedSendIds.length > 0 && (
          <div className="flex flex-wrap items-center gap-1 text-xs text-[var(--conn-critical)]">
            {failedIdsBefore.trim() && <span>{failedIdsBefore.trim()}</span>}
            {failedSendIds.map((id) => (
              <DeviceChip
                key={id}
                deviceId={id}
                mark="✕"
                color="var(--conn-critical)"
                statusLabel={t("OperatingHours_Device_SendFailed", { deviceId: intToPaddedId(id) })}
                hideStatus
                disabled={busy}
                onSelect={setCurrentDeviceId}
              />
            ))}
            {failedIdsAfter.trim() && <span>{failedIdsAfter.trim()}</span>}
          </div>
        )}

        {/* The last compare-all stays reachable after its dialog is closed: each device's verdict, and the dialog again. */}
        {compareFinishedAt !== null && (
          <div className="space-y-1 rounded-md border border-border px-2 py-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-muted-foreground">
                {t("OperatingHours_RangeStatus_Title", { time: clockTimeText(compareFinishedAt) })}
              </p>
              <Button variant="ghost" size="sm" onClick={reopenCompare}>
                {t("OperatingHours_RangeStatus_Reopen")}
              </Button>
            </div>
            <div className="flex max-h-20 flex-wrap gap-1 overflow-y-auto">
              {compareResults.map((result) => (
                <DeviceChip
                  key={result.deviceId}
                  deviceId={result.deviceId}
                  mark={COMPARE_STATUS_MARK[result.status] ?? "✕"}
                  color={opsCompareStatusBrush(result.status)}
                  statusLabel={t(COMPARE_STATUS_KEY[result.status] ?? COMPARE_STATUS_KEY.error)}
                  disabled={busy}
                  onSelect={setCurrentDeviceId}
                />
              ))}
            </div>
          </div>
        )}
      </div>
      {loadDialog}

      {/* Asked before a send-all overwrites every device in the range: which devices, how many, and what goes out. */}
      <Dialog
        open={confirmingSendAll}
        onOpenChange={(open) => !open && closeSendAllConfirm()}
        initialFocusRef={sendAllCancelRef}
      >
        <DialogHeader>
          <DialogTitle>{t("OperatingHours_SendAll_Title", { from: sendAllFrom, to: sendAllTo })}</DialogTitle>
        </DialogHeader>
        <DialogBody className="space-y-3 text-sm">
          <p className="text-muted-foreground">
            {t("OperatingHours_SendAll_Body", { count: sendAllCount })}
          </p>
          <dl className="grid grid-cols-[2rem_1fr] gap-x-3 gap-y-0.5 rounded-md bg-muted px-3 py-2">
            {OPS_DAY_META.map((meta) => {
              const day = serverDays.find((d) => d.dayKey === meta.key);
              return (
                <div key={meta.key} className="contents">
                  <dt className="font-medium">{t(dayLabelKey(meta.key))}</dt>
                  <dd className="tabular-nums">
                    {!day || day.isClosed
                      ? t("OperatingHours_ClosedValue")
                      : `${minutesToTimeInputValue(day.openMinutes)} – ${minutesToTimeInputValue(day.closeMinutes)}`}
                  </dd>
                </div>
              );
            })}
          </dl>
          {hasUnsavedEdits && (
            <p role="status" className="border-l-2 border-[var(--ops-diff)] pl-2 text-xs font-medium">
              {t("OperatingHours_Device_SendIncludesUnsaved")}
            </p>
          )}
        </DialogBody>
        <DialogFooter>
          <Button ref={sendAllCancelRef} variant="outline" onClick={closeSendAllConfirm}>
            {t("OperatingHours_Unsaved_Cancel")}
          </Button>
          {/* The one place a send-all starts. The wrapper closes the dialog once the click has started it. */}
          <span className="contents" onClick={() => setConfirmingSendAll(false)}>
            <Button variant="danger" disabled={busy || !canSend || rangeInvalid} onClick={() => void sendToAllDevices()}>
              {t("OperatingHours_SendAll_Confirm", { count: sendAllCount })}
            </Button>
          </span>
        </DialogFooter>
      </Dialog>
    </section>
  );
}
