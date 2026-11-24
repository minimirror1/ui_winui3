import { useId } from "react";
import { useTranslation } from "react-i18next";
import { Download, GitCompare, RefreshCw, Send, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Select } from "@/components/ui/select";
import { cn } from "@/lib/cn";
import { opsDeviceStatusBadgeBrush, opsDeviceStatusBadgeTextBrush, opsDiffHighlight } from "@/lib/color";
import {
  selectBatchProgressValue,
  selectSendBlockedReason,
  useOperatingHoursStore,
  type OpsSendBlockedReason,
} from "@/stores/operatingHoursStore";
import { dayLabelKey, OPS_DAY_GRID, OPS_DAY_META } from "./dayMeta";
import {
  opsDeviceReadErrorDetail,
  opsDeviceReadErrorKey,
  type OpsDeviceReadError,
} from "./opsErrorKey";
import { clockTimeText, deviceTimeText } from "./time";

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
};

/** A device time cell: the server row's `Input` border and padding, so both panes' values start at the same x. */
const DEVICE_VALUE_CELL = "border border-transparent px-2 text-sm";

/** The IDs a device can have: the range inputs' own `min`/`max`, and what the backend clamps to (a `u8`). */
const DEVICE_ID_MIN = 0;
const DEVICE_ID_MAX = 255;

/**
 * What the ID select lists: every ID in `from..=to`, held to the 0–255 a device can have so a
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
 * Four direct children, one per row of the grid the section shares with `ServerPane`
 * (`grid-rows-subgrid`): header (with the ID range), toolbar (‹ ID › and the read status, held to the
 * bottom of its row right above the table), day table, action box. Anything conditional lives inside
 * one of them, so the two panes' rows stay at the same heights.
 */
export function DevicePane() {
  const { t, i18n } = useTranslation();
  const notReadHintId = useId();
  const deviceRangeFrom = useOperatingHoursStore((state) => state.deviceRangeFrom);
  const deviceRangeTo = useOperatingHoursStore((state) => state.deviceRangeTo);
  const currentDeviceId = useOperatingHoursStore((state) => state.currentDeviceId);
  const deviceDays = useOperatingHoursStore((state) => state.deviceDays);
  const deviceReading = useOperatingHoursStore((state) => state.deviceReading);
  const deviceStatusBadge = useOperatingHoursStore((state) => state.deviceStatusBadge);
  const deviceStatusMessage = useOperatingHoursStore((state) => state.deviceStatusMessage);
  const deviceReadError = useOperatingHoursStore((state) => state.deviceReadError);
  const deviceReadAt = useOperatingHoursStore((state) => state.deviceReadAt);
  const deviceSending = useOperatingHoursStore((state) => state.deviceSending);
  const deviceSendMessage = useOperatingHoursStore((state) => state.deviceSendMessage);
  const isBatchInProgress = useOperatingHoursStore((state) => state.isBatchInProgress);
  const batchLabel = useOperatingHoursStore((state) => state.batchLabel);
  const batchResultMessage = useOperatingHoursStore((state) => state.batchResultMessage);
  const batchError = useOperatingHoursStore((state) => state.batchError);
  const batchDone = useOperatingHoursStore((state) => state.batchDone);
  const batchTotal = useOperatingHoursStore((state) => state.batchTotal);
  const compareBusy = useOperatingHoursStore((state) => state.compareBusy);
  const loadStatus = useOperatingHoursStore((state) => state.loadStatus);
  const sendBlockedReason = useOperatingHoursStore(selectSendBlockedReason);
  const loadFromServer = useOperatingHoursStore((state) => state.loadFromServer);
  const setDeviceRange = useOperatingHoursStore((state) => state.setDeviceRange);
  const setCurrentDeviceId = useOperatingHoursStore((state) => state.setCurrentDeviceId);
  const navigatePrevDevice = useOperatingHoursStore((state) => state.navigatePrevDevice);
  const navigateNextDevice = useOperatingHoursStore((state) => state.navigateNextDevice);
  const loadCurrentDevice = useOperatingHoursStore((state) => state.loadCurrentDevice);
  const sendToCurrentDevice = useOperatingHoursStore((state) => state.sendToCurrentDevice);
  const sendToAllDevices = useOperatingHoursStore((state) => state.sendToAllDevices);
  const compareCurrentDevice = useOperatingHoursStore((state) => state.compareCurrentDevice);
  const compareAllDevices = useOperatingHoursStore((state) => state.compareAllDevices);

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

  return (
    <section className="row-span-4 grid grid-cols-1 grid-rows-subgrid gap-y-4 rounded-lg border border-[hsl(var(--border))] border-t-2 border-t-[var(--ops-device-panel-border)] p-4">
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="whitespace-nowrap rounded bg-[var(--ops-device-chip-bg)] px-[7px] py-[3px] text-[11px] font-semibold text-[var(--ops-device-accent)]">
              {t("OperatingHours_Device_Badge")}
            </span>
            <h2 className="whitespace-nowrap text-sm font-semibold">{t("OperatingHours_Device_Title")}</h2>
          </div>
          <p className="text-xs text-[hsl(var(--muted-foreground))]">{t("OperatingHours_Device_Caption")}</p>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <span className="whitespace-nowrap text-xs text-[hsl(var(--muted-foreground))]">{t("OperatingHours_Device_RangeLabel")}</span>
          <Input
            type="number"
            className="h-8 w-14 text-center tabular-nums"
            value={deviceRangeFrom}
            min={0}
            max={255}
            onChange={(event) => setDeviceRange(Number(event.target.value), deviceRangeTo)}
          />
          <span>–</span>
          <Input
            type="number"
            className="h-8 w-14 text-center tabular-nums"
            value={deviceRangeTo}
            min={0}
            max={255}
            onChange={(event) => setDeviceRange(deviceRangeFrom, Number(event.target.value))}
          />
        </label>
      </div>

      <div className="flex items-center gap-1 self-end">
        <Button
          variant="ghost"
          disabled={busy || currentDeviceId <= deviceRangeFrom}
          onClick={navigatePrevDevice}
          aria-label={t("OperatingHours_Device_Prev")}
        >
          ‹
        </Button>
        <Select
          aria-label={t("OperatingHours_Device_SelectLabel")}
          className="w-24 font-mono"
          value={currentDeviceId}
          disabled={busy}
          onChange={(event) => setCurrentDeviceId(Number(event.target.value))}
        >
          {deviceIds.map((id) => (
            <option key={id} value={id}>
              {`#${String(id).padStart(3, "0")}`}
            </option>
          ))}
        </Select>
        <Button
          variant="ghost"
          disabled={busy || currentDeviceId >= deviceRangeTo}
          onClick={navigateNextDevice}
          aria-label={t("OperatingHours_Device_Next")}
        >
          ›
        </Button>
        <span
          className="ml-2 rounded-full px-2 py-0.5 text-xs font-medium"
          style={{
            backgroundColor: opsDeviceStatusBadgeBrush(deviceStatusBadge),
            color: opsDeviceStatusBadgeTextBrush(deviceStatusBadge),
          }}
        >
          {t(badgeLabelKey)}
        </span>
      </div>

      <div className="space-y-2">
        <div className={cn(OPS_DAY_GRID, "text-xs font-medium text-[hsl(var(--muted-foreground))]")}>
          <span>{t("OperatingHours_Column_Day")}</span>
          <span>{t("OperatingHours_Column_Open")}</span>
          <span>{t("OperatingHours_Column_Close")}</span>
          <span>{t("OperatingHours_Column_Closed")}</span>
        </div>
        {/* The placeholder rows stay (dimmed) so both tables keep the same row heights; the hint sits over them. */}
        <div className="relative">
          <div className={cn("space-y-1", notRead && "opacity-40")}>
            {OPS_DAY_META.map((meta) => {
              const day = deviceDays.find((d) => d.dayKey === meta.key);
              if (!day) {
                return null;
              }
              return (
                <div
                  key={meta.key}
                  className={cn(OPS_DAY_GRID, "min-h-9 rounded")}
                  style={{ backgroundColor: opsDiffHighlight(day.isDiff) }}
                >
                  <span className="text-sm">{t(dayLabelKey(meta.key))}</span>
                  <span className={DEVICE_VALUE_CELL}>{day.hasData && !day.isClosed ? deviceTimeText(day.openMinutes, i18n.language) : "--:--"}</span>
                  <span className={DEVICE_VALUE_CELL}>{day.hasData && !day.isClosed ? deviceTimeText(day.closeMinutes, i18n.language) : "--:--"}</span>
                  <span className="text-sm">{day.hasData && day.isClosed ? t("OperatingHours_ClosedValue") : ""}</span>
                </div>
              );
            })}
          </div>
          {notRead && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-2">
              <p
                id={notReadHintId}
                className="break-keep rounded-md border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-3 py-2 text-center text-xs text-[hsl(var(--muted-foreground))] shadow-sm"
              >
                {t("OperatingHours_Device_NotReadHint", { button: t("OperatingHours_Device_Reread") })}
              </p>
            </div>
          )}
        </div>
      </div>

      <div className="space-y-2 rounded-md border border-[hsl(var(--border))] p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            aria-busy={busy}
            aria-describedby={notRead ? notReadHintId : undefined}
            onClick={() => void loadCurrentDevice()}
          >
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
              <RefreshCw size={13} className={busy ? "animate-spin" : undefined} aria-hidden="true" />
              {t("OperatingHours_Device_Reread")}
            </span>
          </Button>
          {deviceReadAt !== null && (
            <span className="text-xs text-[hsl(var(--muted-foreground))]">
              {t("OperatingHours_Device_LastRead", { time: clockTimeText(deviceReadAt) })}
            </span>
          )}
        </div>
        {deviceReadError && (
          <p
            role={deviceReadError === "notStored" ? "status" : "alert"}
            title={readErrorTitle}
            className={cn(
              "break-keep text-xs",
              deviceReadError === "notStored"
                ? "text-[hsl(var(--muted-foreground))]"
                : "text-[var(--conn-critical)]",
            )}
          >
            {readErrorSummary}
          </p>
        )}

        <div className="grid grid-cols-2 gap-3 border-t border-[hsl(var(--border))] pt-2">
          <div className="space-y-1">
            <p className="text-xs text-[hsl(var(--muted-foreground))]">{t("OperatingHours_Device_SendGroup")}</p>
            <div className="flex flex-wrap gap-2">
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
                variant="outline"
                size="sm"
                disabled={busy || !canSend}
                aria-describedby={sendBlockedReasonId}
                onClick={() => void sendToAllDevices()}
                className="grow"
              >
                <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                  <Send size={13} aria-hidden="true" />
                  {t("OperatingHours_Device_SendAll")}
                </span>
              </Button>
            </div>
          </div>
          <div className="space-y-1">
            <p className="text-xs text-[hsl(var(--muted-foreground))]">{t("OperatingHours_Device_CompareGroup")}</p>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" disabled={busy} onClick={() => void compareCurrentDevice()} className="grow">
                <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                  <GitCompare size={13} aria-hidden="true" />
                  {t("OperatingHours_Device_CompareOne")}
                </span>
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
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

        {isBatchInProgress && (
          <div className="space-y-1">
            <p className="text-xs text-[hsl(var(--muted-foreground))]">
              {t(batchLabel === "compare" ? "OperatingHours_Device_BatchCompare" : "OperatingHours_Device_BatchSend")}
            </p>
            <Progress value={selectBatchProgressValue({ batchDone, batchTotal })} />
          </div>
        )}

        {deviceSendMessage && <p className="text-xs text-[hsl(var(--muted-foreground))]">{deviceSendMessage}</p>}
        {batchError ? (
          <p className="text-xs text-[var(--conn-critical)]">
            {t(
              batchLabel === "compare"
                ? "OperatingHours_Device_BatchCompareFailed"
                : "OperatingHours_Device_BatchSendFailed",
              { error: batchError },
            )}
          </p>
        ) : (
          batchResultMessage && (
            <p className="text-xs text-[hsl(var(--muted-foreground))]">
              {t("OperatingHours_Device_BatchResult", { result: batchResultMessage })}
            </p>
          )
        )}

        {sendBlockedReason !== null && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-[hsl(var(--muted))] px-3 py-2 text-xs">
            <p id={SEND_BLOCKED_REASON_ID} className="break-keep">
              {t(SEND_BLOCKED_NOTE_KEY[sendBlockedReason])}
            </p>
            {sendBlockedReason !== "equalTimes" && (
              <Button
                variant="outline"
                size="sm"
                disabled={loadStatus === "loading"}
                onClick={() => void loadFromServer()}
                className="bg-[hsl(var(--background))]"
              >
                <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                  <Download size={13} aria-hidden="true" />
                  {t("OperatingHours_Server_LoadButton")}
                </span>
              </Button>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
