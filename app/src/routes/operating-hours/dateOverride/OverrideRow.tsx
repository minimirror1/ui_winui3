import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown, ChevronUp, RotateCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Menu } from "@/components/ui/menu";
import type { DateOverrideSnapshot } from "@/ipc/dateOverride";
import { cn } from "@/lib/cn";
import { useDateOverrideStore } from "@/stores/dateOverride";
import { deviceIdText } from "../devicePane/model";
import { addDays, weekdaysIn, zoned } from "./dates";
import {
  commonBaseline,
  kindIsChange,
  MAX_ATTEMPTS,
  phaseTone,
  RECHECK_INTERVAL_MIN,
  WINDOW_DAYS,
  type OverrideView,
} from "./model";
import { OverrideDeviceTable } from "./OverrideDeviceTable";
import { StatusChip } from "./StatusChip";
import { DAY_TURN, dateText, daysText, dayText, hoursText, lineText, shortDate, whenText } from "./text";

type Translate = (key: string, options?: Record<string, unknown>) => string;

function phaseText({ phase, counts, devices, targets, confirmed }: OverrideView, t: Translate): string {
  const count = { ok: counts.verified, total: devices.length };
  switch (phase) {
    case "disabled":
      return t("DateOverride_Status_Disabled");
    case "planned":
      return t("DateOverride_Status_Planned");
    case "noTargets":
      return t("DateOverride_Status_NoTargets");
    case "held":
      return t("DateOverride_Status_BaselineUnknown");
    case "verifying":
      return t("DateOverride_Status_Verifying");
    case "retrying":
      return t("DateOverride_Status_Retrying", {
        attempt: Math.max(...devices.filter((device) => device.phase === "retrying").map((device) => device.job?.attempt ?? 1)),
        max: MAX_ATTEMPTS,
      });
    case "verified":
      return t("DateOverride_Status_Verified_Count", count);
    case "partial":
      return t("DateOverride_Status_Partial", { failed: counts.failed });
    case "failed":
    case "restoreFailed":
      return t("DateOverride_Status_Failed");
    case "restoring":
      return t("DateOverride_Status_RestoreVerifying", count);
    case "restored":
      // The count only when every device has been read back; an override that ended long ago may have newer weeks on top.
      return targets.length > 0 && confirmed === targets.length
        ? t("DateOverride_Status_Restored_Count", { ok: confirmed, total: targets.length })
        : t("DateOverride_Status_Restored");
  }
}

/** The facts under the title, each a short phrase. */
function metaTexts(view: OverrideView, snapshot: DateOverrideSnapshot, t: Translate): string[] {
  const { override, targets, excluded, past, active, devices } = view;
  const { dateFrom, dateTo } = override;
  const multiDay = dateFrom !== dateTo;
  const texts = [
    excluded.length > 0
      ? t("DateOverride_Scope_Partial", { count: targets.length, excluded: excluded.map(deviceIdText).join(", ") })
      : t("DateOverride_Scope_All", { count: targets.length }),
  ];
  if (past) return texts;

  const writeFrom = addDays(dateFrom, -WINDOW_DAYS);
  if (view.phase === "planned") {
    texts.push(
      multiDay
        ? t("DateOverride_Meta_WriteSequential", {
            from: dateText(writeFrom, t),
            to: dateText(addDays(dateTo, -WINDOW_DAYS), t),
          })
        : t("DateOverride_Meta_WritePlanned", {
            day: dayText(dateFrom, t),
            when: `${dateText(writeFrom, t)} ${DAY_TURN}`,
          }),
    );
  }
  if (active) {
    const created = zoned(override.createdAt, snapshot.timeZoneId);
    const when = (iso: string, seconds = false) =>
      whenText(iso, { today: snapshot.today, timeZoneId: snapshot.timeZoneId, seconds }, t);
    if (created && created.date >= writeFrom) {
      texts.push(t("DateOverride_Meta_ImmediateApplied", { time: when(override.createdAt) }));
    } else {
      const sent = devices.flatMap(({ job }) => (job?.lastSet?.ok ? [job.lastSet.at] : []));
      if (sent.length > 0) {
        texts.push(
          t("DateOverride_Meta_WriteAt", {
            day: daysText(weekdaysIn(dateFrom, dateTo), t),
            when: when(sent.reduce((a, b) => (a > b ? a : b))),
          }),
        );
      }
    }
    const verified = devices.flatMap((device) => (device.phase === "verified" && device.verifiedAt ? [device.verifiedAt] : []));
    if (verified.length > 0) {
      const latest = verified.reduce((a, b) => (a > b ? a : b));
      texts.push(t("DateOverride_Meta_MtScVerifiedAt", { time: when(latest, true) }));
    }
  }
  if (active && view.totalDates > WINDOW_DAYS) {
    texts.push(t("DateOverride_Meta_DaysWritten", { total: view.totalDates, written: view.writtenDates }));
  }
  if (override.enabled) {
    texts.push(t("DateOverride_Meta_RestoreAt", { when: `${dateText(addDays(dateTo, 1), t)} ${DAY_TURN}` }));
  }
  return texts;
}

export interface OverrideRowActions {
  onEdit: (id: string) => void;
  onDelete: (id: string) => void;
  onHistory: (id: string) => void;
  /** Runs an edit and says so when it is refused. */
  onSetEnabled: (id: string, enabled: boolean) => void;
  onReinclude: (id: string, deviceId: number) => void;
}

/** One date override: its date, what it does, where it stands, and — while devices are being written — each device. */
export function OverrideRow({
  snapshot,
  view,
  focused,
  actions,
}: {
  snapshot: DateOverrideSnapshot;
  view: OverrideView;
  /** A toast's "details" led here: show the devices and bring the row into view. */
  focused: boolean;
  actions: OverrideRowActions;
}) {
  const { t } = useTranslation();
  const titleId = useId();
  const tableId = useId();
  const rowRef = useRef<HTMLLIElement>(null);
  const retryFailedOverrides = useDateOverrideStore((state) => state.retryFailedOverrides);
  const { override, past, counts, devices } = view;
  const { id, kind, dateFrom, dateTo } = override;
  const title = override.title || t("DateOverride_Untitled");
  const unsettled = counts.failed + counts.retrying > 0;
  // Until the operator decides, the devices show whenever one of them needs a look.
  const [expandedChoice, setExpandedChoice] = useState<boolean | null>(null);
  const expanded = devices.length > 0 && (expandedChoice ?? (focused || unsettled));
  const showProgress = devices.length > 0 && (expanded || view.phase !== "verified" || counts.held > 0);

  useEffect(() => {
    if (focused) {
      rowRef.current?.scrollIntoView?.({ block: "nearest" });
    }
  }, [focused]);

  const days = weekdaysIn(dateFrom, dateTo);
  const baseline = days.length === 1 ? commonBaseline(snapshot, view.targets, days[0]) : null;
  const isToday = !past && dateFrom <= snapshot.today;
  const kindText =
    kind.type === "closed"
      ? t("DateOverride_Kind_Closed")
      : baseline && !past && kindIsChange(kind, baseline)
        ? t("DateOverride_Kind_Hours_WithBaseline", {
            open: hoursText(kind).split("–")[0],
            close: hoursText(kind).split("–")[1],
            baseline: lineText(baseline, t),
          })
        : t("DateOverride_Kind_Hours", {
            open: hoursText(kind).split("–")[0],
            close: hoursText(kind).split("–")[1],
          });

  return (
    <li
      ref={rowRef}
      aria-labelledby={titleId}
      className={cn(
        "rounded-lg border border-border px-3 py-2",
        unsettled && "border-[var(--callout-caution-border)]",
        focused && "border-primary",
      )}
    >
      <div className="flex items-start gap-3">
        <div
          className={cn(
            "w-16 shrink-0 rounded-md px-1 py-1 text-center text-xs leading-tight tabular-nums",
            isToday ? "bg-primary-subtle text-primary" : "bg-muted text-muted-foreground",
          )}
        >
          <span className={cn("block text-sm font-semibold", !isToday && "text-foreground")}>{shortDate(dateFrom)}</span>
          <span className="block">
            {dayText(dateFrom, t)}
            {isToday && dateFrom === snapshot.today && ` · ${t("DateOverride_Dialog_Quick_Today")}`}
          </span>
          {dateFrom !== dateTo && (
            <span className="block">
              ~ {shortDate(dateTo)} {dayText(dateTo, t)}
            </span>
          )}
        </div>
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <h4 id={titleId} className="min-w-0 text-sm font-semibold wrap-anywhere">
              {title}
            </h4>
            <span className="mr-auto text-xs text-muted-foreground">{kindText}</span>
            <StatusChip tone={phaseTone(view.phase)}>{phaseText(view, t)}</StatusChip>
          </div>
          <p className="text-xs text-muted-foreground">{metaTexts(view, snapshot, t).join(" · ")}</p>
          {override.conflictExclusions.length > 0 && (
            <ul className="flex flex-wrap gap-1.5">
              {override.conflictExclusions.map((exclusion) => (
                <li
                  key={exclusion.deviceId}
                  className="inline-flex items-center gap-1 rounded-md border border-border-strong pl-2 text-xs text-muted-foreground"
                >
                  {deviceIdText(exclusion.deviceId)}{" "}
                  {t("DateOverride_Status_ExcludedByManualSend", {
                    time: whenText(exclusion.at, snapshot, t),
                  })}
                  {!past && (
                    <Button
                      variant="ghost"
                      size="xs"
                      className="text-foreground"
                      aria-label={t("DateOverride_Action_Reinclude_Device", {
                        device: deviceIdText(exclusion.deviceId),
                        title,
                      })}
                      onClick={() => actions.onReinclude(id, exclusion.deviceId)}
                    >
                      {t("DateOverride_Action_Reinclude")}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
        <Menu
          label={t("DateOverride_Row_Menu", { title })}
          triggerVariant="ghost"
          items={[
            ...(past
              ? []
              : [
                  { label: t("DateOverride_Action_Edit"), onSelect: () => actions.onEdit(id) },
                  {
                    label: t(override.enabled ? "DateOverride_Action_Disable" : "DateOverride_Action_Enable"),
                    onSelect: () => actions.onSetEnabled(id, !override.enabled),
                  },
                ]),
            ...(devices.length > 0
              ? [
                  {
                    label: t(
                      expanded
                        ? "DateOverride_Action_ToggleDevices_Collapse"
                        : "DateOverride_Action_ToggleDevices_Expand",
                    ),
                    onSelect: () => setExpandedChoice(!expanded),
                  },
                ]
              : []),
            { label: t("DateOverride_Action_History"), onSelect: () => actions.onHistory(id) },
            { label: t("DateOverride_Action_Delete"), onSelect: () => actions.onDelete(id) },
          ]}
        />
      </div>

      {showProgress && (
        <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs sm:pl-[4.75rem]">
          <p className="mr-auto">
            {t(view.past || !override.enabled ? "DateOverride_Progress_Restore" : "DateOverride_Progress", {
              ok: counts.verified,
              total: devices.length,
              retrying: counts.retrying,
              failed: counts.failed,
            })}
            {counts.waiting > 0 && ` · ${t("DateOverride_Progress_Waiting", { count: counts.waiting })}`}
            {counts.held > 0 && ` · ${t("DateOverride_Progress_Held", { count: counts.held })}`}
            {snapshot.nextRecheckAt && (
              <span className="text-muted-foreground">
                {" · "}
                {t("DateOverride_NextRecheck", {
                  time: whenText(snapshot.nextRecheckAt, snapshot, t),
                  interval: RECHECK_INTERVAL_MIN,
                })}
              </span>
            )}
          </p>
          {counts.failed > 0 && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => void retryFailedOverrides()}
              icon={<RotateCw size={13} aria-hidden="true" />}
            >
              {t("DateOverride_Action_RetryFailed")}
            </Button>
          )}
          <Button
            variant="ghost"
            size="sm"
            aria-expanded={expanded}
            aria-controls={expanded ? tableId : undefined}
            onClick={() => setExpandedChoice(!expanded)}
            icon={expanded ? <ChevronUp size={13} aria-hidden="true" /> : <ChevronDown size={13} aria-hidden="true" />}
          >
            {t(expanded ? "DateOverride_Action_ToggleDevices_Collapse" : "DateOverride_Action_ToggleDevices_Expand")}
          </Button>
        </div>
      )}
      {counts.held > 0 && (
        <p className="mt-1 border-l-2 border-[var(--callout-caution-border)] pl-2 text-xs">
          {t("DateOverride_Error_BaselineUnknown", {
            devices: devices
              .filter((device) => device.phase === "held")
              .map((device) => deviceIdText(device.deviceId))
              .join(", "),
          })}
        </p>
      )}
      {expanded && (
        <div id={tableId} className="mt-1.5">
          <OverrideDeviceTable
            snapshot={snapshot}
            devices={devices}
            label={t("DateOverride_Table_Label", { title, days: daysText(days, t) })}
          />
        </div>
      )}
    </li>
  );
}
