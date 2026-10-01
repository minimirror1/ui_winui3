/** Mirrors `app/src-tauri/src/events.rs` — event names emitted via `app.emit()`. */
export const SERIAL_TRAFFIC_EVENT = "serial://traffic";
export const SERIAL_COMRAW_EVENT = "serial://comraw";
export const BACKEND_TRAFFIC_CHANGED_EVENT = "backend://traffic-changed";
export const DEVICE_SCAN_PROGRESS_EVENT = "device://scan-progress";
/** Declared in `events.rs` but nothing calls `app.emit()` with it yet — Phase 10 left the
 * operating-hours autosync countdown's emitter unwired. See `AutosyncCountdownBadge`. */
export const OPS_AUTOSYNC_COUNTDOWN_EVENT = "ops://autosync-countdown";
