// Hand-written mirror of `commands::ops::OperatingHoursDeviceReadDto` (Rust) — see
// `OperatingHoursDayDto.ts` for why this is hand-written instead of ts-rs generated.
import type { OperatingHoursDeviceScheduleDto } from "./OperatingHoursDeviceScheduleDto";

export type OperatingHoursDeviceReadDto = {
  success: boolean;
  schedule: OperatingHoursDeviceScheduleDto | null;
  message: string;
};
