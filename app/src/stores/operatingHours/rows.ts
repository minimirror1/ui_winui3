import type { OperatingHoursDayDto } from "@/ipc/OperatingHoursDayDto";
import type { OperatingHoursScheduleDto } from "@/ipc/OperatingHoursScheduleDto";
import { OPS_DAY_META } from "@/routes/operating-hours/dayMeta";
import { deviceDiffFields } from "@/routes/operating-hours/diff";
import type { OpsDeviceDay, OpsServerDay } from "./types";

/** The server pane's default display when a day is missing or closed (`09:00`–`22:00`). */
const DEFAULT_OPEN_MINUTES = 540;
const DEFAULT_CLOSE_MINUTES = 1320;

export function defaultServerDays(): OpsServerDay[] {
  return OPS_DAY_META.map((meta) => ({
    dayKey: meta.key,
    openMinutes: DEFAULT_OPEN_MINUTES,
    closeMinutes: DEFAULT_CLOSE_MINUTES,
    isClosed: false,
  }));
}

export function emptyDeviceDays(): OpsDeviceDay[] {
  return OPS_DAY_META.map((meta) => ({
    dayKey: meta.key,
    openMinutes: 0,
    closeMinutes: 0,
    isClosed: false,
    hasData: false,
    isDiff: false,
  }));
}

/** `ApplyScheduleToServerDays` — missing/closed days keep the 09:00–22:00 display default. */
export function applyScheduleToServerDays(days: OperatingHoursDayDto[]): OpsServerDay[] {
  const byKey = new Map(days.map((day) => [day.dayOfWeek, day]));
  return OPS_DAY_META.map((meta) => {
    const day = byKey.get(meta.key);
    const isClosed = day ? day.openMinutes === 0 && day.closeMinutes === 0 : false;
    return {
      dayKey: meta.key,
      openMinutes: day && !isClosed ? day.openMinutes : DEFAULT_OPEN_MINUTES,
      closeMinutes: day && !isClosed ? day.closeMinutes : DEFAULT_CLOSE_MINUTES,
      isClosed,
    };
  });
}

export function toDayDtos(days: OpsServerDay[]): OperatingHoursDayDto[] {
  return days.map((day) => ({
    dayOfWeek: day.dayKey,
    openMinutes: day.isClosed ? 0 : day.openMinutes,
    closeMinutes: day.isClosed ? 0 : day.closeMinutes,
  }));
}

/**
 * A day that is not marked closed but opens and closes at the same minute.
 *
 * The wire has no closed flag — open 0 and close 0 *is* "closed" — so a row of 00:00–00:00 would be
 * written, to a device and to the server, as a closed day while the screen shows an open one, and
 * an equal non-zero pair (09:00–09:00) has no meaning the protocol defines. The "휴무" switch is the
 * only way to close a day, so such a row is invalid until a time changes or that switch goes on; it
 * is never turned into a closed day behind the operator's back. It is one kind of [`isInvalidDay`],
 * named apart because its fix (the "휴무" switch) is its own message.
 */
export function isEqualTimeDay(
  day: Pick<OpsServerDay, "isClosed" | "openMinutes" | "closeMinutes">,
): boolean {
  return !day.isClosed && day.openMinutes === day.closeMinutes;
}

/** `ComputeIsDiff` — minute-based, closed-flag mismatch always counts (see `deviceDiffFields`). */
export function computeIsDiff(
  server: OpsServerDay,
  device: { openMinutes: number; closeMinutes: number; isClosed: boolean },
): boolean {
  return deviceDiffFields(server, device).length > 0;
}

/** The schedule last loaded or saved, as rows — the initial 09:00–22:00 rows before any succeeded. */
export function savedServerDays(state: { schedule: OperatingHoursScheduleDto | null }): OpsServerDay[] {
  return state.schedule ? applyScheduleToServerDays(state.schedule.days) : defaultServerDays();
}

export function sameServerDays(a: OpsServerDay[], b: OpsServerDay[]): boolean {
  return a.every(
    (day, i) =>
      day.dayKey === b[i].dayKey &&
      day.openMinutes === b[i].openMinutes &&
      day.closeMinutes === b[i].closeMinutes &&
      day.isClosed === b[i].isClosed,
  );
}

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
