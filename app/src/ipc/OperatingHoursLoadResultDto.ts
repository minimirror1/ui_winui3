// Hand-written mirror of `commands::ops::OperatingHoursLoadResultDto` (Rust) — see
// `OperatingHoursDayDto.ts` for why this is hand-written instead of ts-rs generated.
import type { OperatingHoursScheduleDto } from "./OperatingHoursScheduleDto";

export type OperatingHoursLoadResultDto = {
  success: boolean;
  fromCache: boolean;
  message: string;
  code: string | null;
  schedule: OperatingHoursScheduleDto | null;
};
