// Hand-written mirror of `commands::ops::OperatingHoursCompareDayDto` (Rust) — see
// `OperatingHoursDayDto.ts` for why this is hand-written instead of ts-rs generated.
export type OperatingHoursCompareDayDto = {
  dayOfWeek: string;
  hasDeviceData: boolean;
  serverOpenMinutes: number;
  serverCloseMinutes: number;
  serverIsClosed: boolean;
  deviceOpenMinutes: number;
  deviceCloseMinutes: number;
  deviceIsClosed: boolean;
  isDiff: boolean;
  /** Stable tokens: `"closed" | "open" | "close"` — map to i18n labels in the UI layer. */
  diffFields: string[];
};
