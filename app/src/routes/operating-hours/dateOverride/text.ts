import type { LineValue, OverrideKind } from "@/ipc/dateOverride";
import type { DateOverrideEditFailure } from "@/stores/dateOverride";
import { dayLabelKey } from "../dayMeta";
import { minutesToTimeInputValue } from "../time";
import { weekdayOf, zoned } from "./dates";

type Translate = (key: string, options?: Record<string, unknown>) => string;

/** When the store's day turns for the scheduler — `DATE_BOUNDARY_MINUTES` in `acc-core`. */
export const DAY_TURN = "00:05";

/** `12/20` */
export function shortDate(date: string): string {
  return `${date.slice(5, 7)}/${date.slice(8, 10)}`;
}

export function dayText(date: string, t: Translate): string {
  return t(dayLabelKey(weekdayOf(date)));
}

/** `12/20(일)` */
export function dateText(date: string, t: Translate): string {
  return t("DateOverride_DateWithDay", { date: shortDate(date), day: dayText(date, t) });
}

/** The same, with the end of a range. */
export function dateRangeText(from: string, to: string, t: Translate): string {
  return from === to ? dateText(from, t) : `${dateText(from, t)} ~ ${dateText(to, t)}`;
}

/** `금·토·일` */
export function daysText(days: readonly string[], t: Translate): string {
  return days.map((day) => t(dayLabelKey(day))).join("·");
}

/** `휴무` or `12:00–18:00` */
export function lineText(value: LineValue, t: Translate): string {
  return value.closed ? t("DateOverride_Kind_Closed") : hoursText(value);
}

export function hoursText({ openMinutes, closeMinutes }: { openMinutes: number; closeMinutes: number }): string {
  return `${minutesToTimeInputValue(openMinutes)}–${minutesToTimeInputValue(closeMinutes)}`;
}

export function kindLine(kind: OverrideKind): LineValue {
  return kind.type === "closed"
    ? { closed: true, openMinutes: 0, closeMinutes: 0 }
    : { closed: false, openMinutes: kind.openMinutes, closeMinutes: kind.closeMinutes };
}

/** A clock time of the store's today, or with its date when it is another day. `—` for none. */
export function whenText(
  iso: string | null,
  { today, timeZoneId, seconds = false }: { today: string; timeZoneId: string; seconds?: boolean },
  t: Translate,
): string {
  const at = iso && zoned(iso, timeZoneId);
  if (!at) return "—";
  const time = seconds ? at.time : at.time.slice(0, 5);
  return at.date === today ? time : `${dateText(at.date, t)} ${time}`;
}

/** Why an edit was refused; `null` when the failed call has already shown its own error. */
export function editFailureText(failure: DateOverrideEditFailure, t: Translate): string | null {
  switch (failure.code) {
    case "rejected":
      return null;
    case "overlap":
      return t("DateOverride_Error_Overlap", { title: failure.title });
    case "invalidHours":
      return t("DateOverride_Error_InvalidHours");
    case "invalidDates":
      return t("DateOverride_Error_InvalidDates");
    case "noDevices":
      return t("DateOverride_Error_NoDevices");
    case "notFound":
      return t("DateOverride_Error_NotFound");
    case "storage":
      return t("DateOverride_Error_Storage", { error: failure.message });
  }
}
