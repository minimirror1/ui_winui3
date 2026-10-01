// Hand-written mirror of `commands::ops::OperatingHoursCompareResultDto` (Rust) — see
// `OperatingHoursDayDto.ts` for why this is hand-written instead of ts-rs generated.
import type { OperatingHoursCompareDayDto } from "./OperatingHoursCompareDayDto";

export type OperatingHoursCompareResultDto = {
  deviceId: number;
  /** `"match" | "diff" | "error"` — `DeviceCompareStatus`. */
  status: string;
  days: OperatingHoursCompareDayDto[];
  message: string;
};
