import { useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { GitCompare, Info, RefreshCw, Send, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { useTransientSuccess } from "@/lib/useTransientSuccess";
import { DEVICE_ID_MAX, DEVICE_ID_MIN, isUnicastDeviceId } from "@/lib/deviceId";
import { requestNavigation } from "@/shell/navigationRequest";
import { opsDeviceStatusBadgeBrush, opsDeviceStatusBadgeTextBrush } from "@/lib/color";
import {
  selectHasUnsavedEdits,
  selectSendBlockedReason,
  useOperatingHoursStore,
} from "@/stores/operatingHoursStore";
import { dayLabelKey, OPS_ACTION_BAR, OPS_DAY_META } from "./dayMeta";
import { daysText } from "./dateOverride/text";
import { DeviceDaysTable } from "./devicePane/DeviceDaysTable";
import { DeviceSendStatus } from "./devicePane/DeviceSendStatus";
import {
  BADGE_LABEL_KEY,
  deviceIdOptions,
  deviceIdText,
  ERR_BADGE_LABEL_KEY,
  SEND_BLOCKED_REASON_ID,
  useCurrentOverrideLines,
  useDevicePaneBusy,
} from "./devicePane/model";
import { OverrideConflictDialog } from "./devicePane/OverrideConflictDialog";
import { opsDayKind } from "./diff";
import { minutesToTimeInputValue } from "./time";

/**
 * Port of the device pane (`OperatingHoursSyncPage.xaml:348-645`,
 * `OperatingHoursSyncViewModel.cs:343-436`) — read-only rows, diff highlight comes straight from
 * [`useOperatingHoursStore`]'s minute-based `isDiff` rather than a display-text comparison.
 *
 * The device to read is picked from a select of the ID range shown in this pane — the range
 * "Send to all" and "Compare all" walk — and ‹ › step through the same list. Picking an ID reads
 * that device's `MT_SC.TXT`; nothing is written.
 *
 * The two send buttons stay off until the server schedule has loaded and no row of it opens and
 * closes at the same minute (`selectSendBlockedReason`), and the note under them says which, and
 * offers the load again when the load is what is missing. The compare buttons only read from
 * devices and are not gated.
 *
 * "장치 값 다시 읽기" reads the selected device's `MT_SC.TXT` again on demand, nothing is
 * written. Under the rows it shows when that last happened, and if the read left them empty, why:
 * no response, an error from the device, or nothing stored yet.
 *
 * Each row shows its day, open, close and a 휴무 cell, and is a group named by its day. The day is
 * seen only while the panes stack (below `lg`); beside the edit column it is `sr-only`. A field that differs from the edit column's value — what a send would write — is
 * marked `≠` in the diff color, and the 휴무 cell names the fields (a closed day keeps its 휴무 chip there, marked `≠`).
 *
 * A day a date override owns is blue and counted apart from the mismatches. While the target of a send has such a
 * day, the send asks first which schedule should win (`OverrideConflictDialog`).
 *
 * Five direct children, one per row of the grid the section shares with `ServerPane`
 * (`grid-rows-subgrid`): header (‹ ID › and the read status), toolbar (ID range and the re-read),
 * day table, the write bar (sticky to the bottom of the view: both sends, both compares), and the
 * notes under it. Anything conditional lives inside one of them, so the two columns' rows stay at
 * the same heights.
 */
export function DevicePane() {
  const { t } = useTranslation();
  const notReadHintId = useId();
  const rangeErrorId = useId();
  const deviceRangeFrom = useOperatingHoursStore((state) => state.deviceRangeFrom);
  const deviceRangeTo = useOperatingHoursStore((state) => state.deviceRangeTo);
  const currentDeviceId = useOperatingHoursStore((state) => state.currentDeviceId);
  const serverDays = useOperatingHoursStore((state) => state.serverDays);
  const deviceDays = useOperatingHoursStore((state) => state.deviceDays);
  const deviceReading = useOperatingHoursStore((state) => state.deviceReading);
  const deviceStatusBadge = useOperatingHoursStore((state) => state.deviceStatusBadge);
  const deviceReadError = useOperatingHoursStore((state) => state.deviceReadError);
  const hasUnsavedEdits = useOperatingHoursStore(selectHasUnsavedEdits);
  const sendBlockedReason = useOperatingHoursStore(selectSendBlockedReason);
  const setDeviceRange = useOperatingHoursStore((state) => state.setDeviceRange);
  const setCurrentDeviceId = useOperatingHoursStore((state) => state.setCurrentDeviceId);
  const navigatePrevDevice = useOperatingHoursStore((state) => state.navigatePrevDevice);
  const navigateNextDevice = useOperatingHoursStore((state) => state.navigateNextDevice);
  const loadCurrentDevice = useOperatingHoursStore((state) => state.loadCurrentDevice);
  const sendToCurrentDevice = useOperatingHoursStore((state) => state.sendToCurrentDevice);
  const sendToAllDevices = useOperatingHoursStore((state) => state.sendToAllDevices);
  const overrideConflict = useOperatingHoursStore((state) => state.overrideConflict);
  const askSendAllConflict = useOperatingHoursStore((state) => state.askSendAllConflict);
  const cancelOverrideConflict = useOperatingHoursStore((state) => state.cancelOverrideConflict);
  const sendWithConflictChoice = useOperatingHoursStore((state) => state.sendWithConflictChoice);
  const compareCurrentDevice = useOperatingHoursStore((state) => state.compareCurrentDevice);
  const compareAllDevices = useOperatingHoursStore((state) => state.compareAllDevices);
  const busy = useDevicePaneBusy();
  // Which of the pane's async actions is the running one, for its button's spinner (t19-c15b).
  const deviceSending = useOperatingHoursStore((state) => state.deviceSending);
  const compareBusy = useOperatingHoursStore((state) => state.compareBusy);
  const isBatchInProgress = useOperatingHoursStore((state) => state.isBatchInProgress);
  const batchLabel = useOperatingHoursStore((state) => state.batchLabel);
  const deviceSendResult = useOperatingHoursStore((state) => state.deviceSendResult);
  const sendOneSucceeded = useTransientSuccess(deviceSendResult?.success ? deviceSendResult.at : null);
  // "전체 전송" only asks; the dialog's confirm button is what sends.
  const [confirmingSendAll, setConfirmingSendAll] = useState(false);
  const sendOneButtonRef = useRef<HTMLButtonElement>(null);
  const sendAllButtonRef = useRef<HTMLButtonElement>(null);
  const sendAllCancelRef = useRef<HTMLButtonElement>(null);
  const closeSendAllConfirm = () => {
    setConfirmingSendAll(false);
    sendAllButtonRef.current?.focus();
  };

  // Nothing read from this device yet (and no read on its way): the rows are only placeholders, so say what to do.
  const notRead = deviceStatusBadge === "idle" && !deviceReading;
  const canSend = sendBlockedReason === null;
  const deviceIds = deviceIdOptions(deviceRangeFrom, deviceRangeTo, currentDeviceId);
  const sendBlockedReasonId = canSend ? undefined : SEND_BLOCKED_REASON_ID;
  const overrideDays = new Set(useCurrentOverrideLines().map((line) => line.day));
  const diffCount = deviceDays.filter((day) => opsDayKind(day, overrideDays) === "diff").length;
  // A device that differs only where an override means it to is not a mismatch.
  const badge =
    deviceStatusBadge === "diff" && overrideDays.size > 0 && diffCount === 0 ? "ok" : deviceStatusBadge;
  const badgeLabelKey =
    badge === "err" && deviceReadError ? ERR_BADGE_LABEL_KEY[deviceReadError] : BADGE_LABEL_KEY[badge];
  // The range a send-all walks, low to high however it was typed — and how many devices that is (as the store counts).
  const sendAllFrom = Math.min(deviceRangeFrom, deviceRangeTo);
  const sendAllTo = Math.max(deviceRangeFrom, deviceRangeTo);
  const sendAllCount = sendAllTo - sendAllFrom + 1;
  // A range end of 0 (the host) or 255 (every device) is not a device: the backend refuses it, so
  // the range-wide buttons stay off and the note under the inputs says why.
  const rangeInvalid = !isUnicastDeviceId(deviceRangeFrom) || !isUnicastDeviceId(deviceRangeTo);

  return (
    <section className="row-span-5 grid grid-cols-1 grid-rows-subgrid gap-y-2 border-t border-border px-4 pb-4 pt-3 lg:border-t-0 lg:border-l">
      <div className="space-y-1">
        <div className="flex min-h-9 min-w-0 items-center gap-2" title={t("OperatingHours_Device_Caption")}>
          <span className="whitespace-nowrap rounded bg-[var(--ops-device-chip-bg)] px-[7px] py-[3px] text-2xs font-semibold text-[var(--ops-device-chip-fg)]">
            {t("OperatingHours_Device_Badge")}
          </span>
          <h2 className="whitespace-nowrap text-sm font-semibold">{t("OperatingHours_Device_Title")}</h2>
        </div>
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon"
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
            size="icon"
            disabled={busy || currentDeviceId >= deviceRangeTo}
            onClick={navigateNextDevice}
            aria-label={t("OperatingHours_Device_Next")}
          >
            ›
          </Button>
          <span className="ml-auto flex flex-wrap justify-end gap-1">
            {overrideDays.size > 0 && (
              <span className="whitespace-nowrap rounded-full border border-[var(--ops-override)] px-2 py-0.5 text-xs font-medium text-[var(--ops-override)]">
                {t("OperatingHours_Device_OverrideActive", { count: overrideDays.size })}
              </span>
            )}
            <span
              className="whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium"
              style={{
                backgroundColor: opsDeviceStatusBadgeBrush(badge),
                color: opsDeviceStatusBadgeTextBrush(badge),
              }}
            >
              {t(badgeLabelKey)}
              {badge === "diff" && diffCount > 0 && <span className="ml-1 tabular-nums">{diffCount}</span>}
            </span>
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
            className="h-8! w-12 px-1! text-center tabular-nums"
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
            className="h-8! w-12 px-1! text-center tabular-nums"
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
          pending={deviceReading}
          icon={<RefreshCw size={13} aria-hidden="true" />}
        >
          {t("OperatingHours_Device_RereadShort")}
        </Button>
        {rangeInvalid && (
          <p id={rangeErrorId} role="alert" className="basis-full text-sm text-[var(--danger)]">
            {t("DeviceId_Invalid_Range")}
          </p>
        )}
        {overrideDays.size > 0 && (
          <p className="flex basis-full items-start gap-1.5 rounded-md bg-[var(--ops-override-highlight)] px-2.5 py-1.5 text-xs">
            <Info size={13} aria-hidden="true" className="mt-px shrink-0 text-[var(--ops-override)]" />
            <span>
              {t("OperatingHours_Device_OverrideNote", { days: daysText([...overrideDays], t) })}{" "}
              <Button
                variant="link"
                size="inline"
                className="text-xs font-medium text-[var(--ops-override)]"
                onClick={() => requestNavigation("/setup/hours?view=overrides")}
              >
                {t("OperatingHours_Device_OverrideNote_Link")}
              </Button>
            </span>
          </p>
        )}
      </div>

      <DeviceDaysTable notReadHintId={notReadHintId} />

      {/* The write bar: the two sends and the two compares, held to the bottom of the view beside "서버로 전송". */}
      <div className={OPS_ACTION_BAR}>
        <div className="flex flex-col gap-1.5">
          <div role="group" aria-label={t("OperatingHours_Device_SendGroup")} className="flex gap-2">
            <Button
              ref={sendOneButtonRef}
              size="sm"
              disabled={busy || !canSend}
              aria-describedby={sendBlockedReasonId}
              onClick={() => void sendToCurrentDevice()}
              className="grow"
              pending={deviceSending}
              succeeded={sendOneSucceeded}
              icon={<Upload size={13} aria-hidden="true" />}
            >
              {t("OperatingHours_Device_SendOne")}
            </Button>
            <Button
              ref={sendAllButtonRef}
              variant="outline"
              size="sm"
              disabled={busy || !canSend || rangeInvalid}
              aria-describedby={sendBlockedReasonId}
              aria-haspopup="dialog"
              onClick={() => {
                // Devices under a date override are asked about instead: that dialog says who gets what, too.
                if (!askSendAllConflict()) setConfirmingSendAll(true);
              }}
              className="grow"
              pending={isBatchInProgress && batchLabel === "send"}
              icon={<Send size={13} aria-hidden="true" />}
            >
              {t("OperatingHours_Device_SendAll")}
            </Button>
          </div>
          <div role="group" aria-label={t("OperatingHours_Device_CompareGroup")} className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => void compareCurrentDevice()}
              className="grow"
              pending={compareBusy}
              icon={<GitCompare size={13} aria-hidden="true" />}
            >
              {t("OperatingHours_Device_CompareOne")}
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={busy || rangeInvalid}
              onClick={() => void compareAllDevices()}
              className="grow"
              pending={isBatchInProgress && batchLabel === "compare"}
              icon={<GitCompare size={13} aria-hidden="true" />}
            >
              {t("OperatingHours_Device_CompareAll")}
            </Button>
          </div>
        </div>
      </div>

      <DeviceSendStatus />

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

      {overrideConflict && (
        <OverrideConflictDialog
          conflict={overrideConflict}
          onChoose={(choice) => void sendWithConflictChoice(choice)}
          onCancel={() => {
            cancelOverrideConflict();
            (overrideConflict.target === "one" ? sendOneButtonRef : sendAllButtonRef).current?.focus();
          }}
        />
      )}
    </section>
  );
}
