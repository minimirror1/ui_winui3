import { useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { TroubleshootLink } from "@/components/TroubleshootLink";
import { opsCompareStatusBrush, opsDiffDayTextBrush, opsDiffHighlight } from "@/lib/color";
import { intToPaddedId } from "@/lib/format";
import { OPS_LINKS } from "@/manual/troubleshootingLinks";
import type { OperatingHoursCompareDayDto } from "@/ipc/OperatingHoursCompareDayDto";
import type { OperatingHoursCompareResultDto } from "@/ipc/OperatingHoursCompareResultDto";
import { useOperatingHoursStore } from "@/stores/operatingHoursStore";
import { dayLabelKey } from "./dayMeta";
import { formatOffset } from "@/lib/time";
import { minutesToTimeInputValue } from "./time";

const STATUS_LABEL_KEY: Record<string, string> = {
  match: "OperatingHours_Compare_Status_Match",
  diff: "OperatingHours_Compare_Status_Diff",
  error: "OperatingHours_Compare_Status_Error",
};

const DIFF_FIELD_LABEL_KEY: Record<string, string> = {
  closed: "OperatingHours_Compare_DiffField_Closed",
  open: "OperatingHours_Compare_DiffField_Open",
  close: "OperatingHours_Compare_DiffField_Close",
  missing: "OperatingHours_Compare_DiffField_Missing",
};

function dayValueText(
  t: (key: string, options?: Record<string, unknown>) => string,
  hasData: boolean,
  isClosed: boolean,
  openMinutes: number,
  closeMinutes: number,
): string {
  if (!hasData) {
    return "—";
  }
  if (isClosed) {
    return t("OperatingHours_ClosedValue");
  }
  return `${minutesToTimeInputValue(openMinutes)} – ${minutesToTimeInputValue(closeMinutes)}`;
}

function DeviceRow({ result }: { result: OperatingHoursCompareResultDto }) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(result.status === "diff");

  const diffDays = result.days.filter((day) => day.isDiff);
  const summary =
    result.status === "match"
      ? t("OperatingHours_Compare_Summary_Match")
      : result.status === "diff" && diffDays.length === 0
        ? t("OperatingHours_Compare_Summary_OffsetOnly")
        : result.status === "diff"
          ? t("OperatingHours_Compare_Summary_Diff", {
            count: diffDays.length,
              days: diffDays.map((day) => t(dayLabelKey(day.dayOfWeek))).join(", "),
            })
          : t("OperatingHours_Compare_Summary_Error");

  return (
    <div className="rounded-md border border-border">
      <button
        type="button"
        className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left"
        onClick={() => setExpanded((value) => !value)}
      >
        <span className="font-mono text-sm">#{intToPaddedId(result.deviceId)}</span>
        <span
          className="rounded-full px-2 py-0.5 text-xs font-medium"
          style={{ backgroundColor: opsCompareStatusBrush(result.status), color: "var(--ops-status-badge-fg)" }}
        >
          {t(STATUS_LABEL_KEY[result.status])}
        </span>
        <span className="flex-1 text-xs text-muted-foreground">{summary}</span>
        {result.days.length > 0 &&
          (expanded ? (
            <ChevronDown size={16} aria-hidden="true" />
          ) : (
            <ChevronRight size={16} aria-hidden="true" />
          ))}
      </button>

      {result.timezoneOffsetMismatch && (
        <p className="border-t border-border px-3 py-2 text-xs" style={{ color: opsDiffDayTextBrush(true) }}>
          {t("OperatingHours_Compare_OffsetMismatch", {
            device: formatOffset(result.deviceTimezoneOffsetMinutes ?? 0),
            expected: formatOffset(result.expectedTimezoneOffsetMinutes ?? 0),
          })}
        </p>
      )}

      {expanded && result.days.length > 0 && (
        <div className="space-y-1 border-t border-border px-3 py-2">
          <div className="grid grid-cols-[56px_1fr_1fr_1fr] gap-2 text-xs font-medium text-muted-foreground">
            <span>{t("OperatingHours_Column_Day")}</span>
            <span>{t("OperatingHours_Compare_Column_Server")}</span>
            <span>{t("OperatingHours_Compare_Column_Device")}</span>
            <span>{t("OperatingHours_Compare_Column_DiffFields")}</span>
          </div>
          {result.days.map((day: OperatingHoursCompareDayDto) => (
            <div
              key={day.dayOfWeek}
              className="grid grid-cols-[56px_1fr_1fr_1fr] items-center gap-2 rounded px-1 py-0.5 text-sm"
              style={{ backgroundColor: opsDiffHighlight(day.isDiff) }}
            >
              <span>{t(dayLabelKey(day.dayOfWeek))}</span>
              <span style={{ color: opsDiffDayTextBrush(day.isDiff) }}>
                {dayValueText(t, true, day.serverIsClosed, day.serverOpenMinutes, day.serverCloseMinutes)}
              </span>
              <span style={{ color: opsDiffDayTextBrush(day.isDiff) }}>
                {dayValueText(t, day.hasDeviceData, day.deviceIsClosed, day.deviceOpenMinutes, day.deviceCloseMinutes)}
              </span>
              <span className="text-xs text-muted-foreground">
                {day.diffFields.map((field) => t(DIFF_FIELD_LABEL_KEY[field] ?? field)).join(", ")}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Port of `OperatingHoursCompareDialog.xaml` — read-only report dialog (`CloseButtonText` only, no
 * primary action). Chevron glyphs from `OpsCompareDeviceResultVm.ChevronGlyph` become `lucide-react`
 * icons (R7).
 */
export function CompareDialog() {
  const { t } = useTranslation();
  const compareOpen = useOperatingHoursStore((state) => state.compareOpen);
  const compareIsBatch = useOperatingHoursStore((state) => state.compareIsBatch);
  const compareResults = useOperatingHoursStore((state) => state.compareResults);
  const closeCompare = useOperatingHoursStore((state) => state.closeCompare);

  const matchCount = compareResults.filter((result) => result.status === "match").length;
  const diffCount = compareResults.filter((result) => result.status === "diff").length;
  const errorCount = compareResults.filter((result) => result.status === "error").length;

  const title =
    compareIsBatch || compareResults.length !== 1
      ? t("OperatingHours_Compare_TitleBatch")
      : t("OperatingHours_Compare_TitleSingle", { deviceId: intToPaddedId(compareResults[0]?.deviceId ?? 0) });

  const footer =
    compareResults.length === 0
      ? ""
      : compareIsBatch
        ? t("OperatingHours_Compare_Footer_Batch", {
            match: matchCount,
            total: compareResults.length,
            diff: diffCount,
            error: errorCount,
          })
        : compareResults[0].status === "diff" && !compareResults[0].days.some((day) => day.isDiff)
          ? t("OperatingHours_Compare_Summary_OffsetOnly")
          : compareResults[0].status === "diff"
            ? t("OperatingHours_Compare_Footer_Diff", {
                count: compareResults[0].days.filter((day) => day.isDiff).length,
              })
            : compareResults[0].status === "match"
              ? t("OperatingHours_Compare_Footer_MatchSingle")
              : t("OperatingHours_Compare_Footer_ErrorSingle");

  return (
    <Dialog open={compareOpen} onOpenChange={closeCompare} size="lg">
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
      </DialogHeader>

      <DialogBody className="space-y-3">
        <div className="grid grid-cols-4 gap-2">
          <div className="rounded-md border border-border p-2 text-center">
            <div className="text-lg font-semibold">{compareResults.length}</div>
            <div className="text-xs text-muted-foreground">{t("OperatingHours_Compare_Stat_Checked")}</div>
          </div>
          <div className="rounded-md border border-border p-2 text-center">
            <div className="text-lg font-semibold" style={{ color: opsCompareStatusBrush("match") }}>
              {matchCount}
            </div>
            <div className="text-xs text-muted-foreground">{t("OperatingHours_Compare_Status_Match")}</div>
          </div>
          <div className="rounded-md border border-border p-2 text-center">
            <div className="text-lg font-semibold" style={{ color: opsCompareStatusBrush("diff") }}>
              {diffCount}
            </div>
            <div className="text-xs text-muted-foreground">{t("OperatingHours_Compare_Status_Diff")}</div>
          </div>
          <div className="rounded-md border border-border p-2 text-center">
            <div className="text-lg font-semibold" style={{ color: opsCompareStatusBrush("error") }}>
              {errorCount}
            </div>
            <div className="text-xs text-muted-foreground">{t("OperatingHours_Compare_Status_Error")}</div>
          </div>
        </div>

        <div className="space-y-2">
          {compareResults.map((result) => (
            <DeviceRow key={result.deviceId} result={result} />
          ))}
        </div>

        {footer && (
          <p className="text-sm text-muted-foreground">
            {footer}
            {(diffCount > 0 || errorCount > 0) && (
              <>
                {" "}
                <TroubleshootLink link={errorCount > 0 ? OPS_LINKS.batchFailed : OPS_LINKS.mismatch} />
              </>
            )}
          </p>
        )}
      </DialogBody>

      <DialogFooter>
        <Button onClick={closeCompare}>{t("OperatingHours_Compare_CloseButton")}</Button>
      </DialogFooter>
    </Dialog>
  );
}
