/** Port of `OperatingHoursSyncViewModel`'s private `OpsDayMeta` — Monday-first iteration order. */
export const OPS_DAY_ORDER = ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"] as const;

export type OpsDayKey = (typeof OPS_DAY_ORDER)[number];

export interface OpsDayMeta {
  key: OpsDayKey;
  isWeekend: boolean;
  isSunday: boolean;
}

export const OPS_DAY_META: OpsDayMeta[] = OPS_DAY_ORDER.map((key) => ({
  key,
  isWeekend: key === "SAT" || key === "SUN",
  isSunday: key === "SUN",
}));

/** `i18next` key for a day's short label — `OperatingHours_Day_MON` etc. Accepts a plain `string`
 * too since DTOs from the backend carry `dayOfWeek` untyped. */
export function dayLabelKey(day: string): string {
  return `OperatingHours_Day_${day}`;
}

/** The edit column's day table: day, open, close, 휴무, row menu — one template for its header and every row (rows add
 * `h-8`, the height of the device column's rows beside them). Inside an `@container` at least 40rem wide a timeline
 * column joins before the menu; its cells are `hidden @min-[40rem]:block`, so a narrower table keeps five columns. */
export const OPS_DAY_GRID =
  "grid grid-cols-[2.25rem_minmax(7rem,10rem)_minmax(7rem,10rem)_2.75rem_2.5rem] @min-[40rem]:grid-cols-[2.25rem_minmax(7rem,10rem)_minmax(7rem,10rem)_2.75rem_minmax(10rem,1.4fr)_2.5rem] items-center gap-2 px-1";

/** The device column's day table: day, open, close, status. Below `lg` the panes stack, so the day is a column of its
 * own; from `lg` each row sits beside its day in the edit column and the day cell is `lg:sr-only` (out of the grid). */
export const OPS_DEVICE_GRID =
  "grid grid-cols-[2.25rem_minmax(5.25rem,1fr)_minmax(5.25rem,1fr)_minmax(5rem,1.5fr)] lg:grid-cols-[minmax(5.25rem,1fr)_minmax(5.25rem,1fr)_minmax(5rem,1.5fr)] items-center gap-2 px-1";

/** Both columns' write bar: the grid's fourth row, held to the bottom of the shell's scrolling `<main>` (whose `p-4` the
 * `-bottom-4` cancels) and reaching across its column's padding so the two bars read as one strip. Kept tight
 * (`py-1`) so the bar and all seven rows fit a 1024x640 window together. */
export const OPS_ACTION_BAR =
  "sticky -bottom-4 z-10 -mx-4 border-t border-border bg-background px-4 py-1";
