/** Mirrors `app/src-tauri/src/events.rs` — event names emitted via `app.emit()`. */
export const SERIAL_TRAFFIC_EVENT = "serial://traffic";
export const SERIAL_COMRAW_EVENT = "serial://comraw";
/** Emitted when a status-poll tick finds the serial peer gone — see `useConnectionEvents`. */
export const SERIAL_CONNECTION_CHANGED_EVENT = "serial://connection-changed";
/** Only the unexpected drop, sent after the one above; no payload — see `useAutoReconnect`. */
export const SERIAL_LINK_LOST_EVENT = "serial://link-lost";
/** After each board check on a direct cable; payload `SerialConnectionStatus`. */
export const SERIAL_BOARD_STATE_EVENT = "serial://board-state";
export const BACKEND_TRAFFIC_CHANGED_EVENT = "backend://traffic-changed";
export const DEVICE_SCAN_PROGRESS_EVENT = "device://scan-progress";
/** Emitted twice per id by `device_scan` — see `ScanDialog`'s log. */
export const DEVICE_SCAN_LOG_EVENT = "device://scan-log";
/** Emitted by the device-status polling loop (Phase 15) — see `useDeviceStatusEvents`. */
export const DEVICE_STATUS_CHANGED_EVENT = "device://status-changed";
/** The device ACKed CMD_REBOOT; the payload is its id — see `McuRebootPanel`. */
export const DEVICE_REBOOT_ACCEPTED_EVENT = "device://reboot-accepted";
/** Emitted by the motor-status polling loop (Phase 15) — see `useMotorPolling`. */
export const DEVICE_MOTOR_STATE_EVENT = "device://motor-state";
/** Emitted per device by `ops_send_to_device_range` — see `DevicePane`'s batch progress bar. */
export const OPS_BATCH_PROGRESS_EVENT = "ops://batch-progress";
/** A `DateOverrideSnapshot` after every change of an override, a job or a device's schedule. */
export const DATE_OVERRIDE_STATE_EVENT = "date-override://state";
/** A `DateOverrideToast`: what the date-override worker did without being asked. */
export const DATE_OVERRIDE_TOAST_EVENT = "date-override://toast";
/** Emitted by `time_sync_now` and the hourly SNTP background loop — see `useTimeSyncEvents`. */
export const TIME_SYNC_STATUS_EVENT = "time://sync-status";
/**
 * Emitted per acknowledged chunk by `device_pull_motion_file`/`device_push_motion_file` —
 * see `MotionTab`'s transfer panel.
 */
export const MOTION_TRANSFER_PROGRESS_EVENT = "motion://transfer-progress";
/** The end of such a transfer, whoever started it — see `useSerialProgressEvents`. */
export const MOTION_TRANSFER_FINISHED_EVENT = "motion://transfer-finished";
/** Packets of any other long serial exchange, throttled — see `useSerialProgressEvents`. */
export const SERIAL_TRANSFER_PROGRESS_EVENT = "serial://transfer-progress";
/** Emitted once per finished step by `backend_connection_test` — see `useConnectionTestEvents`. */
export const BACKEND_CONNECTION_TEST_STEP_EVENT = "backend://connection-test-step";
/** Full `UpdaterStatus`, emitted by the self-updater on every change — see `updaterStore`. */
export const UPDATER_STATUS_EVENT = "updater://status";
/** `{ downloaded, total }` while an update downloads — see `updaterStore`. */
export const UPDATER_PROGRESS_EVENT = "updater://progress";
/** `UpdateCheckProgress` at each step of an update check — see `updaterStore`. */
export const UPDATER_CHECK_PROGRESS_EVENT = "updater://check-progress";
/** The phone upload session moved on (no payload) — see `useWallpaperEvents`. */
export const WALLPAPER_PHONE_SESSION_EVENT = "wallpaper://phone-session";
/** A `WallpaperApplied`: a collage from the phone is now the wallpaper — see `useWallpaperEvents`. */
export const WALLPAPER_APPLIED_EVENT = "wallpaper://applied";
