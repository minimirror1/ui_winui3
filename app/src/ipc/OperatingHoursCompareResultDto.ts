// Hand-written mirror of `commands::ops::OperatingHoursCompareResultDto` (Rust) — see
// `OperatingHoursDayDto.ts` for why this is hand-written instead of ts-rs generated.
import type { OperatingHoursCompareDayDto } from "./OperatingHoursCompareDayDto";

export type OperatingHoursCompareResultDto = {
  deviceId: number;
  /** `"match" | "diff" | "error"` — `DeviceCompareStatus`. */
  status: string;
  days: OperatingHoursCompareDayDto[];
  message: string;
  /** What GET_OPERATE_TIME reported; `null` when the read failed. */
  deviceTimezoneOffsetMinutes: number | null;
  /** The offset a send would write now; `null` when the read failed. */
  expectedTimezoneOffsetMinutes: number | null;
  /** The two offsets differ (e.g. DST changed since the last send) — `status` is then `"diff"`. */
  timezoneOffsetMismatch: boolean;
};
