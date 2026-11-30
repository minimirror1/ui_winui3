import { isEqualTimeDay, type OpsServerDay, type OpsServerEditLock, type OpsServerTimeField } from "@/stores/operatingHoursStore";
import { OPS_DAY_META } from "../dayMeta";
import { isInvalidDay } from "../diff";

/** What the one line in the toolbar says while the rows are held still, by what holds them. */
export const EDIT_LOCK_KEY: Record<OpsServerEditLock, string> = {
  loading: "OperatingHours_Server_EditLocked_Loading",
  pushing: "OperatingHours_Server_EditLocked_Pushing",
};

/** A row's two time fields: which half of the day each is, its column name, and the row value it edits. */
export const TIME_FIELDS = [
  { field: "open", columnKey: "OperatingHours_Column_Open", minutesKey: "openMinutes" },
  { field: "close", columnKey: "OperatingHours_Column_Close", minutesKey: "closeMinutes" },
] as const;

/** The ids the rows' messages hang on, all derived from one `useId()` so the table and the write bar agree. */
export function serverRowIds(baseId: string) {
  return {
    equalTimeDayMessageId: (dayKey: string) => `${baseId}-${dayKey}`,
    invalidHoursId: `${baseId}-hours`,
    badFieldErrorId: (dayKey: string) => `${baseId}-${dayKey}-bad`,
  };
}

export type ServerRowIds = ReturnType<typeof serverRowIds>;

/** What is wrong with the rows right now: equal-time days, other invalid days, and fields holding text that is not a time. */
export function serverRowChecks(serverDays: OpsServerDay[], serverBadTimeFields: readonly OpsServerTimeField[]) {
  const equalTimeDays = serverDays.filter(isEqualTimeDay);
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
  return { equalTimeDays, invalidHoursDays, badFieldKeys };
}
