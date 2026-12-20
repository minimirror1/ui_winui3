import { Fragment, memo } from "react";
import { useTranslation } from "react-i18next";
import { Menu } from "@/components/ui/menu";
import { Switch } from "@/components/ui/switch";
import { TimeInput24 } from "@/components/ui/time-input";
import { cn } from "@/lib/cn";
import {
  useOperatingHoursStore,
  type OpsDeviceDay,
  type OpsServerDay,
  type OpsServerEditLock,
  type OpsServerTimeField,
} from "@/stores/operatingHoursStore";
import { dayLabelKey, OPS_DAY_GRID } from "../dayMeta";
import { DayTimeline } from "../DayTimeline";
import { minutesToTimeInputValue, timeInputValueToMinutes } from "../time";
import { TIME_FIELDS } from "./model";

interface ServerDayRowProps {
  day: OpsServerDay;
  deviceDay: OpsDeviceDay | undefined;
  /** A date override owns this day on the device shown beside. */
  override: boolean;
  edited: boolean;
  /** `isInvalidDay` or a field holding text that is not a time. */
  invalid: boolean;
  /** Whether this row's open / close field holds text that is not a time (booleans, so the memo holds). */
  openBad: boolean;
  closeBad: boolean;
  /** The row's note (equal times, or the hours note) — about the row's values, not text that is not a time. */
  rowDescribedBy: string | undefined;
  badFieldErrorId: string;
  editLock: OpsServerEditLock | null;
  /** The edit-lock line's id while the rows are held still. */
  editLockedBy: string | undefined;
  /** The row menu's "use for days": opens the bulk form filled with this row's time. */
  onUseForDays: (day: OpsServerDay) => void;
}

/**
 * One day of the server table: open/close inputs, the "휴무" switch, its timeline, its menu, and its bad-field line.
 * Memoised: a time committed in one row re-renders only that row (every prop is a primitive, an unchanged store
 * object, or a stable callback).
 */
export const ServerDayRow = memo(function ServerDayRow({
  day,
  deviceDay,
  override,
  edited,
  invalid,
  openBad,
  closeBad,
  rowDescribedBy,
  badFieldErrorId,
  editLock,
  editLockedBy,
  onUseForDays,
}: ServerDayRowProps) {
  const { t } = useTranslation();
  const setServerDay = useOperatingHoursStore((state) => state.setServerDay);
  const setServerTimeFieldBad = useOperatingHoursStore((state) => state.setServerTimeFieldBad);
  const revertServerDay = useOperatingHoursStore((state) => state.revertServerDay);
  const dayKey = day.dayKey;
  const dayLabel = t(dayLabelKey(dayKey));
  const isBad = { open: openBad, close: closeBad };
  const badFields = TIME_FIELDS.filter(({ field }) => isBad[field]);

  return (
    <Fragment>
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
            const fieldKey: OpsServerTimeField = `${dayKey}-${field}`;
            const fieldBad = isBad[field];
            // The field's own message first, then the row's; while the rows are held still, only that reason.
            const fieldDescribedBy =
              editLockedBy ??
              ([fieldBad && badFieldErrorId, rowDescribedBy].filter(Boolean).join(" ") || undefined);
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
                  onChange={(value) => setServerDay(dayKey, { [minutesKey]: timeInputValueToMinutes(value) })}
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
          onCheckedChange={(checked) => setServerDay(dayKey, { isClosed: checked })}
          aria-label={t("OperatingHours_Column_Closed")}
          aria-describedby={editLockedBy}
        />
        <div className="hidden @min-[40rem]:block">
          <DayTimeline server={day} device={deviceDay?.hasData ? deviceDay : null} override={override} />
        </div>
        <Menu
          label={t("OperatingHours_Row_Menu", { day: dayLabel })}
          triggerVariant="ghost"
          items={[
            {
              // Fills the form only; nothing changes until its apply, so it stays open while the rows are held still.
              label: t("OperatingHours_Row_UseForDays"),
              onSelect: () => onUseForDays(day),
            },
            {
              label: t("OperatingHours_Row_Revert"),
              disabled: !edited || editLock !== null,
              onSelect: () => revertServerDay(dayKey),
            },
          ]}
        />
      </div>
      {/* Text that is not a time: one line right under its row, in the flow — never over the next row's inputs.
          `DevicePane` puts a spacer of the same height under its row for the day, so the panes stay aligned. */}
      {badFields.length > 0 && (
        <p
          id={badFieldErrorId}
          role="alert"
          className="h-5 truncate pl-12 text-xs leading-5 text-[var(--conn-critical)]"
        >
          <span className="sr-only">{`${dayLabel} `}</span>
          {`${badFields.map(({ columnKey }) => t(columnKey)).join("·")}: ${t("TimeInput_Invalid")}`}
        </p>
      )}
    </Fragment>
  );
});
