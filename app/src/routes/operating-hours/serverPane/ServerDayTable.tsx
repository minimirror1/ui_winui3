import { useTranslation } from "react-i18next";
import { useShallow } from "zustand/react/shallow";
import { TroubleshootLink } from "@/components/TroubleshootLink";
import { cn } from "@/lib/cn";
import { OPS_LINKS } from "@/manual/troubleshootingLinks";
import {
  hasBadTimeField,
  isEqualTimeDay,
  selectDirtyDayKeys,
  useOperatingHoursStore,
  type OpsServerDay,
  type OpsServerEditLock,
  type OpsServerTimeField,
} from "@/stores/operatingHoursStore";
import { dayLabelKey, OPS_DAY_GRID, OPS_DAY_META } from "../dayMeta";
import { OPS_TIMELINE_TICKS } from "../DayTimeline";
import { isInvalidDay } from "../diff";
import { useCurrentOverrideLines } from "../devicePane/model";
import type { ServerRowIds } from "./model";
import { ServerDayRow } from "./ServerDayRow";

interface ServerDayTableProps {
  ids: ServerRowIds;
  equalTimeDays: OpsServerDay[];
  invalidHoursDays: OpsServerDay[];
  badFieldKeys: readonly OpsServerTimeField[];
  editLock: OpsServerEditLock | null;
  editLockedBy: string | undefined;
  onUseForDays: (day: OpsServerDay) => void;
}

/**
 * The day table: column heads (and the timeline's hour marks), one [`ServerDayRow`] per day Monday first, and the
 * equal-time / invalid-hours notes under it. A container, so the timeline column comes and goes with this column's
 * width rather than the window's.
 */
export function ServerDayTable({
  ids,
  equalTimeDays,
  invalidHoursDays,
  badFieldKeys,
  editLock,
  editLockedBy,
  onUseForDays,
}: ServerDayTableProps) {
  const { t } = useTranslation();
  const serverDays = useOperatingHoursStore((state) => state.serverDays);
  const deviceDays = useOperatingHoursStore((state) => state.deviceDays);
  const serverBadTimeFields = useOperatingHoursStore((state) => state.serverBadTimeFields);
  const dirtyDayKeys = useOperatingHoursStore(useShallow(selectDirtyDayKeys));
  const overrideLines = useCurrentOverrideLines();
  const { equalTimeDayMessageId, invalidHoursId, badFieldErrorId } = ids;

  return (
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
          return (
            <ServerDayRow
              key={meta.key}
              day={day}
              deviceDay={deviceDays.find((d) => d.dayKey === meta.key)}
              override={overrideLines.some((line) => line.day === meta.key)}
              edited={dirtyDayKeys.includes(meta.key)}
              invalid={isInvalidDay(day) || hasBadTimeField({ serverBadTimeFields }, day)}
              openBad={badFieldKeys.includes(`${meta.key}-open`)}
              closeBad={badFieldKeys.includes(`${meta.key}-close`)}
              rowDescribedBy={
                isEqualTimeDay(day) ? equalTimeDayMessageId(meta.key) : isInvalidDay(day) ? invalidHoursId : undefined
              }
              badFieldErrorId={badFieldErrorId(meta.key)}
              editLock={editLock}
              editLockedBy={editLockedBy}
              onUseForDays={onUseForDays}
            />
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
  );
}
