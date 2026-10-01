// Hand-written mirror of `commands::ops::OperatingHoursDeviceScheduleDto` (Rust) — see
// `OperatingHoursDayDto.ts` for why this is hand-written instead of ts-rs generated.
import type { OperatingHoursDayDto } from "./OperatingHoursDayDto";

export type OperatingHoursDeviceScheduleDto = {
  timezoneOffsetMinutes: number;
  checksum: number;
  days: OperatingHoursDayDto[];
};
