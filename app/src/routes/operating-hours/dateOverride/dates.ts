import { OPS_DAY_ORDER, type OpsDayKey } from "../dayMeta";

/**
 * Store-local calendar dates as the date-override engine writes them (`"YYYY-MM-DD"`): plain day counting, with no
 * time zone in it. Instants (UTC ISO strings) become a date and a clock time in the store's zone by `zoned`.
 */

const DAY_MS = 86_400_000;
const toMs = (date: string) => Date.parse(`${date}T00:00:00Z`);

export function addDays(date: string, days: number): string {
  return new Date(toMs(date) + days * DAY_MS).toISOString().slice(0, 10);
}

/** How many days `to` is after `from`. */
export function daysBetween(from: string, to: string): number {
  return Math.round((toMs(to) - toMs(from)) / DAY_MS);
}

export function weekdayOf(date: string): OpsDayKey {
  return OPS_DAY_ORDER[(new Date(toMs(date)).getUTCDay() + 6) % 7];
}

/** Every date of an inclusive range. */
export function datesIn(from: string, to: string): string[] {
  return Array.from({ length: Math.max(0, daysBetween(from, to) + 1) }, (_, index) => addDays(from, index));
}

/** Each weekday in a range once, in the order its dates come. */
export function weekdaysIn(from: string, to: string): OpsDayKey[] {
  return datesIn(from, to).slice(0, 7).map(weekdayOf);
}

/** An instant as the store's clock shows it; `null` when it does not parse. */
export function zoned(iso: string, timeZone: string): { date: string; time: string } | null {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return null;
  const format = (zone: string | undefined) =>
    new Intl.DateTimeFormat("en-CA", {
      timeZone: zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    }).formatToParts(at);
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = format(timeZone);
  } catch {
    parts = format(undefined);
  }
  const part = (type: string) => parts.find((candidate) => candidate.type === type)?.value ?? "";
  return {
    date: `${part("year")}-${part("month")}-${part("day")}`,
    time: `${part("hour")}:${part("minute")}:${part("second")}`,
  };
}
