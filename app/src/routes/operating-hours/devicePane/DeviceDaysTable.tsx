import { Fragment, useId } from "react";
import { useTranslation } from "react-i18next";
import { CircleDashed } from "lucide-react";
import { TroubleshootLink } from "@/components/TroubleshootLink";
import { cn } from "@/lib/cn";
import { opsDiffHighlight } from "@/lib/color";
import { OPS_DEVICE_READ_LINKS } from "@/manual/troubleshootingLinks";
import { hasBadTimeField, useOperatingHoursStore } from "@/stores/operatingHoursStore";
import { dayLabelKey, OPS_DAY_META, OPS_DEVICE_GRID } from "../dayMeta";
import { shortDate } from "../dateOverride/text";
import { deviceDiffFields, opsDayKind } from "../diff";
import { opsDeviceReadErrorDetail, opsDeviceReadErrorKey } from "../opsErrorKey";
import { clockTimeText, minutesToTimeInputValue } from "../time";
import { DIFF_FIELD_KEY, useCurrentOverrideLines } from "./model";
import { DeviceValue } from "./parts";

/**
 * The device pane's day table: the column header, one read-only row per day (a group named by its day), the
 * "not read yet" hint over the placeholder rows, when the device was last read, and why a read left them empty.
 * A day a date override owns is blue with the override's date: it is meant to differ from the edit column.
 * `notReadHintId` is the hint's id, which the pane's re-read button points at.
 */
export function DeviceDaysTable({ notReadHintId }: { notReadHintId: string }) {
  const { t } = useTranslation();
  const dayLabelIdPrefix = useId();
  const deviceDays = useOperatingHoursStore((state) => state.deviceDays);
  const serverDays = useOperatingHoursStore((state) => state.serverDays);
  const serverBadTimeFields = useOperatingHoursStore((state) => state.serverBadTimeFields);
  const deviceReading = useOperatingHoursStore((state) => state.deviceReading);
  const deviceStatusBadge = useOperatingHoursStore((state) => state.deviceStatusBadge);
  const deviceStatusMessage = useOperatingHoursStore((state) => state.deviceStatusMessage);
  const deviceReadError = useOperatingHoursStore((state) => state.deviceReadError);
  const deviceReadAt = useOperatingHoursStore((state) => state.deviceReadAt);
  const overrideLines = useCurrentOverrideLines();
  const overrideDays = new Set(overrideLines.map((line) => line.day));

  // Nothing read from this device yet (and no read on its way): the rows are only placeholders, so say what to do.
  const notRead = deviceStatusBadge === "idle" && !deviceReading;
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
    <div className="space-y-1">
      <div className={cn(OPS_DEVICE_GRID, "text-xs font-medium text-muted-foreground")}>
        <span className="lg:hidden">{t("OperatingHours_Column_Day")}</span>
        <span>{t("OperatingHours_Column_Open")}</span>
        <span>{t("OperatingHours_Column_Close")}</span>
        <span>{t("OperatingHours_Column_Closed")}</span>
      </div>
      {/* The placeholder rows stay so both tables keep the same row heights; until a read, an empty state covers them
          (inside the table's own box, so it never floats over the rows' edges). */}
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
            const kind = opsDayKind(day, overrideDays);
            const override = kind === "override";
            const overrideDate = overrideLines.find((line) => line.day === meta.key)?.date;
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
                  data-day-kind={kind}
                  style={{
                    backgroundColor: override ? "var(--ops-override-highlight)" : opsDiffHighlight(day.isDiff),
                  }}
                >
                  {/* Seen while the panes stack (below `lg`); beside the edit column only a screen reader needs it. */}
                  <span id={dayLabelId} className="text-sm lg:sr-only">
                    {t(dayLabelKey(meta.key))}
                  </span>
                  {day.hasData && day.isClosed ? (
                    <>
                      <span className="text-sm text-muted-foreground">—</span>
                      <span className="text-sm text-muted-foreground">—</span>
                    </>
                  ) : (
                    <>
                      <span className="truncate text-sm">
                        <DeviceValue override={override} diff={closedDiff || fields.includes("open")}>
                          {day.hasData ? minutesToTimeInputValue(day.openMinutes) : "--:--"}
                        </DeviceValue>
                      </span>
                      <span className="truncate text-sm">
                        <DeviceValue override={override} diff={closedDiff || fields.includes("close")}>
                          {day.hasData ? minutesToTimeInputValue(day.closeMinutes) : "--:--"}
                        </DeviceValue>
                      </span>
                    </>
                  )}
                  {/* The 휴무 column. A closed device day always reads 휴무 here — `≠` when the edit column is open, the
                      field names in the hover and for a screen reader — so the row never leaves the closed state to
                      be guessed from its dashes. Otherwise the diff chip names the differing fields; an open, matching
                      day is a muted dash; a day not read is left empty. */}
                  {day.hasData && overrideDate ? (
                    <span
                      title={diffText || undefined}
                      className="max-w-full justify-self-start truncate rounded bg-[var(--ops-override-subtle)] px-1.5 py-0.5 text-2xs font-medium text-[var(--ops-override)]"
                    >
                      {t(
                        day.isClosed ? "OperatingHours_Device_OverrideChip_Closed" : "OperatingHours_Device_OverrideChip",
                        { date: shortDate(overrideDate) },
                      )}
                      {diffText && <span className="sr-only">{` ${diffText}`}</span>}
                    </span>
                  ) : day.hasData && day.isClosed ? (
                    <span title={diffText || undefined} className="justify-self-start">
                      <DeviceValue diff={closedDiff} className="rounded bg-muted px-1.5 py-0.5 text-xs">
                        {t("OperatingHours_ClosedValue")}
                      </DeviceValue>
                      {diffText && <span className="sr-only">{diffText}</span>}
                    </span>
                  ) : diffText ? (
                    <span
                      title={diffText}
                      className="max-w-full justify-self-start truncate rounded px-1.5 py-0.5 text-2xs font-medium bg-[var(--ops-diff)] text-[var(--ops-status-badge-fg)]"
                    >
                      {diffText}
                    </span>
                  ) : day.hasData ? (
                    <span className="text-sm text-muted-foreground">—</span>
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
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 rounded-md border border-dashed border-border-strong bg-card p-4">
            <CircleDashed size={20} aria-hidden="true" className="text-muted-foreground" />
            <p id={notReadHintId} className="max-w-56 text-center text-sm text-muted-foreground">
              {t("OperatingHours_Device_NotReadHint", { button: t("OperatingHours_Device_RereadShort") })}
            </p>
          </div>
        )}
      </div>
      {deviceReadAt !== null && (
        <p className="px-1 text-xs text-muted-foreground">
          {t("OperatingHours_Device_LastRead_Source", { time: clockTimeText(deviceReadAt) })}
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
  );
}
