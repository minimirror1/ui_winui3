// Hand-written mirror of `commands::ops::OperatingHoursScheduleDto` (Rust) — see
// `OperatingHoursDayDto.ts` for why this is hand-written instead of ts-rs generated.
import type { OperatingHoursDayDto } from "./OperatingHoursDayDto";

export type OperatingHoursScheduleDto = {
  storeId: string;
  storeName: string | null;
  timezone: string | null;
  modifiedAt: string | null;
  days: OperatingHoursDayDto[];
  checksum: number;
};
