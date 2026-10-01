// Hand-written mirror of `commands::ops::OperatingHoursWriteResultDto` (Rust) — see
// `OperatingHoursDayDto.ts` for why this is hand-written instead of ts-rs generated.
export type OperatingHoursWriteResultDto = {
  deviceId: number;
  success: boolean;
  checksum: number;
  message: string;
};
