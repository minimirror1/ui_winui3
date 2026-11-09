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

/** The day table's columns: one template for the header and every row of both panes, so they line up. */
export const OPS_DAY_GRID = "grid grid-cols-[44px_minmax(0,1fr)_minmax(0,1fr)_48px] items-center gap-2 px-1";
