//! Event name constants for `app.emit()`. Naming convention: `<domain>://<event-name>`.
//! Payload types and emitters land in Phase 5+ alongside the feature they belong to
//! (see docs/architecture.md §3.3).

pub const DEVICE_STATUS_CHANGED: &str = "device://status-changed";
pub const DEVICE_MOTOR_STATE: &str = "device://motor-state";
/// Emitted by `device_reboot_mcu` when the device ACKs CMD_REBOOT, before the wait for its return;
/// payload is the device id.
pub const DEVICE_REBOOT_ACCEPTED: &str = "device://reboot-accepted";
pub const DEVICE_SCAN_PROGRESS: &str = "device://scan-progress";
/// Emitted twice per id by `device_scan` (before and after `ping_device`) — see
/// `routes/dashboard/ScanDialog.tsx`'s log. Carries the probe result, never a timer.
pub const DEVICE_SCAN_LOG: &str = "device://scan-log";
pub const SERIAL_TRAFFIC: &str = "serial://traffic";
pub const SERIAL_COMRAW: &str = "serial://comraw";
pub const SERIAL_CONNECTION_CHANGED: &str = "serial://connection-changed";
/// Emitted only when a status-poll tick finds the serial peer gone, after
/// [`SERIAL_CONNECTION_CHANGED`] (which the LAN web's 연결 끊기 sends too); no payload. The
/// frontend's auto-reconnect starts on it — see `useAutoReconnect`.
pub const SERIAL_LINK_LOST: &str = "serial://link-lost";
/// Emitted after each board check on a direct cable (`polling::check_board`); payload
/// `SerialConnectionStatus`. Not [`SERIAL_CONNECTION_CHANGED`], which ends a pending auto-reconnect.
pub const SERIAL_BOARD_STATE: &str = "serial://board-state";
pub const BACKEND_TRAFFIC_CHANGED: &str = "backend://traffic-changed";
pub const BACKEND_POWER_COMMAND: &str = "backend://power-command";
pub const TIME_SYNC_STATUS: &str = "time://sync-status";
pub const OPS_BATCH_PROGRESS: &str = "ops://batch-progress";
/// Emitted whenever a date override, a device's job or its stored schedule changes; payload
/// `acc_core::date_override::DateOverrideSnapshot`.
pub const DATE_OVERRIDE_STATE: &str = "date-override://state";
/// What the date-override worker did without being asked (a late restore or apply at startup, …);
/// payload `acc_core::date_override::DateOverrideToast`.
pub const DATE_OVERRIDE_TOAST: &str = "date-override://toast";
/// Emitted per acknowledged chunk by `device_pull_motion_file`/`device_push_motion_file` —
/// see the Motion tab's transfer panel. Carries real transferred bytes, never a timer.
pub const MOTION_TRANSFER_PROGRESS: &str = "motion://transfer-progress";
/// Emitted once when such a transfer ends, however it ends and whoever started it (this PC or a
/// phone); payload `MotionTransferFinishedPayload`.
pub const MOTION_TRANSFER_FINISHED: &str = "motion://transfer-finished";
/// Emitted (throttled) while any other request or response of several packets crosses the serial
/// link; payload `SerialTransferProgressPayload`.
pub const SERIAL_TRANSFER_PROGRESS: &str = "serial://transfer-progress";
/// Emitted as `device_compliance_run` takes up each command; payload `ComplianceProgressDto`.
pub const DEVICE_COMPLIANCE_PROGRESS: &str = "device://compliance-progress";
/// Emitted once per finished step by `backend_connection_test`; payload
/// `BackendConnectionTestStepDto`.
pub const BACKEND_CONNECTION_TEST_STEP: &str = "backend://connection-test-step";
/// Emitted on every change of the updater's state; payload `acc_update::status::UpdaterStatus`.
pub const UPDATER_STATUS: &str = "updater://status";
/// Emitted (throttled) while an installer downloads; payload `acc_update::status::DownloadProgress`.
pub const UPDATER_PROGRESS: &str = "updater://progress";
/// Emitted at each step of an update check (endpoint attempt, failure, fallback, verifying, done);
/// payload `acc_update::status::CheckProgress`.
pub const UPDATER_CHECK_PROGRESS: &str = "updater://check-progress";
/// Emitted when the phone upload session moves on; no payload, the panel reads
/// `wallpaper_phone_session`.
pub const WALLPAPER_PHONE_SESSION: &str = "wallpaper://phone-session";
/// Emitted when a collage from the phone became the wallpaper; payload
/// `commands::wallpaper_phone::WallpaperAppliedDto`.
pub const WALLPAPER_APPLIED: &str = "wallpaper://applied";
