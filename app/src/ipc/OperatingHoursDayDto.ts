// Hand-written mirror of `commands::ops::OperatingHoursDayDto` (Rust) — ts-rs export could not
// run in this sandbox (glib/pkg-config gap, same as every DTO since Phase 9a). Keep in sync with
// `app/src-tauri/src/commands/ops.rs` by hand until the export pipeline can run.
export type OperatingHoursDayDto = {
  dayOfWeek: string;
  openMinutes: number;
  closeMinutes: number;
};
