//! `operation-history.jsonl` — who did what to the app or a device, and how it ended.
//!
//! One JSON object per line, appended in order. Unlike the date-override audit (why a job was
//! sent) and the LAN-web audit (logins and sessions), this is the one time-ordered list of every
//! operator-level operation across all actors: the desktop UI, a LAN-web phone, the server's
//! remote power command, the scheduler and the app itself.
//!
//! # Line shape
//!
//! ```text
//! {"ts":"2026-12-22T01:31:04.112Z","local":"2026-12-22T10:31:04","op_id":"tkb2f1-0042",
//!  "actor":{"kind":"lan_web","role":"admin","label":"…","session":"…","ip":"192.168.0.17"},
//!  "action":"power.on","targets":[12],"params":{},
//!  "outcome":"error","error_code":"relay_locked","error":"Relay is locked.","ms":15,"app":"1.1.0"}
//! ```
//!
//! `actor` is `{"kind":"desktop"}` (also `server_sse`, `scheduler`, `system`); only `lan_web` carries
//! role, label, public session id and client IP. `error_code`/`error` appear only for
//! `outcome: "error"`; `ms` and `app` only when known.
//!
//! # No secrets, by construction
//!
//! [`OpEntry`] has no public way to attach a free-form map or a DTO. Parameters come from
//! per-action builders ([`OpEntry::power`], [`OpEntry::backend_save`] ...) whose arguments are typed:
//! a secret field is a [`SecretChange`] and is written as `<set>`, `<cleared>` or
//! `<unchanged>` — never as a value. There is no builder that takes a Wi-Fi SSID or password.
//! File operations log path, size and CRC, never content. Callers must still not put a secret in the
//! error message of an [`OpOutcome::Error`]; it is clipped to [`MAX_ERROR_BYTES`] but not scanned.
//!
//! # Retention (decision 2-C)
//!
//! * **Size**: the active file rotates to `<name>.1` (replacing the previous one) before an append
//!   would take it past [`MAX_FILE_BYTES`] (25 MiB). Active + rotated therefore never exceed
//!   [`MAX_TOTAL_BYTES`] (50 MiB). The size cap wins over age: when the file fills up, the oldest
//!   25 MiB goes first even if it is younger than a year.
//! * **Age**: [`OpLog::prune`] drops entries whose `ts` is older than [`RETENTION_DAYS`] (365) from
//!   both files; an entry exactly 365 days old stays. The app runs it once per launch. A line whose
//!   `ts` cannot be read is kept (never silently destroy what is not understood).
//!
//! On unix both files and the prune scratch file are created `0600` (client IPs and labels are
//! in there); Windows relies on the per-user data directory.
//!
//! # Never fails the operation
//!
//! [`OpLog::record`] returns nothing. A write error becomes one `acc::op` warning in `acc.log` and
//! the operation it describes carries on.
//!
//! # `acc.log` summary
//!
//! [`OpLog::record`] also emits one `info` event on target `acc::op` ([`OpEntry::summary`], English,
//! no labels / IPs / error text). It is emitted inside whatever `tracing` span the caller is in, so
//! when the app layer wraps the operation in `info_span!("op", op_id, actor)` the summary and the
//! `acc::comm` lines of the same operation share that prefix. The summary repeats `op_id` and
//! `actor` so it still stands alone when there is no span.

use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};

use chrono::{DateTime, Duration, FixedOffset, Local, SecondsFormat, Utc};
use serde_json::{json, Map, Value};

use crate::link_kind::LinkKind;

/// File name inside the log directory.
pub const FILE_NAME: &str = "operation-history.jsonl";
/// `tracing` target of the one-line `acc.log` summary.
pub const TARGET: &str = "acc::op";
/// Rotate before the active file would exceed this.
pub const MAX_FILE_BYTES: u64 = 25 * 1024 * 1024;
/// Active file + rotated file.
pub const MAX_TOTAL_BYTES: u64 = 2 * MAX_FILE_BYTES;
/// Entries older than this are dropped by [`OpLog::prune`].
pub const RETENTION_DAYS: i64 = 365;
/// The viewer never asks for more than this many entries.
pub const RECENT_LIMIT: usize = 500;
/// Longest error message kept, in bytes.
pub const MAX_ERROR_BYTES: usize = 512;
/// Longest free-form text field (path, label, session, ip, id), in characters.
const MAX_TEXT_CHARS: usize = 200;

/// How a secret field changed. The only way a secret appears in an entry.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SecretChange {
    Set,
    Cleared,
    Unchanged,
}

impl SecretChange {
    /// `<set>`, `<cleared>` or `<unchanged>`.
    #[must_use]
    pub const fn marker(self) -> &'static str {
        match self {
            Self::Set => "<set>",
            Self::Cleared => "<cleared>",
            Self::Unchanged => "<unchanged>",
        }
    }
}

macro_rules! actions {
    ($($variant:ident => $name:literal),+ $(,)?) => {
        /// What was done. The closed set of strings that may appear in `action`.
        #[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
        pub enum OpAction { $($variant),+ }

        impl OpAction {
            /// Every action, for exhaustive tests and the viewer's filter list.
            pub const ALL: &'static [OpAction] = &[$(OpAction::$variant),+];

            /// The dotted name written to the log.
            #[must_use]
            pub const fn as_str(self) -> &'static str {
                match self { $(OpAction::$variant => $name),+ }
            }
        }
    };
}

actions! {
    MotionPlay => "motion.play",
    MotionStop => "motion.stop",
    MotionPause => "motion.pause",
    MotionRepeat => "motion.repeat",
    MotionSeek => "motion.seek",
    StopAll => "stop_all",
    PowerOn => "power.on",
    PowerOff => "power.off",
    PowerReboot => "power.reboot",
    DeviceReboot => "device.reboot",
    DeviceComplianceTest => "device.compliance_test",
    RelayUnlock => "relay.unlock",
    RelayLock => "relay.lock",
    ErrorClear => "error.clear",
    MotorMove => "motor.move",
    ScanStart => "scan.start",
    ScanCancel => "scan.cancel",
    RosterAdopt => "roster.adopt",
    SavedDevicesSave => "saved_devices.save",
    SavedDevicesClear => "saved_devices.clear",
    SavedDevicesUndo => "saved_devices.undo",
    FileSave => "file.save",
    FileVerify => "file.verify",
    MotionFileUpload => "motion_file.upload",
    MotionFileDownload => "motion_file.download",
    MotionFileCancel => "motion_file.cancel",
    OpsServerSave => "ops.server_save",
    OpsServerLoad => "ops.server_load",
    OpsSend => "ops.send",
    OpsSendRange => "ops.send_range",
    ScheduleAutoSend => "schedule.auto_send",
    DateOverrideUpsert => "date_override.upsert",
    DateOverrideDelete => "date_override.delete",
    DateOverrideEnable => "date_override.enable",
    DateOverrideReinclude => "date_override.reinclude",
    DateOverrideRetry => "date_override.retry",
    DateOverrideReconcileNow => "date_override.reconcile_now",
    DateOverrideResolveConflict => "date_override.resolve_conflict",
    SerialConnect => "serial.connect",
    SerialDisconnect => "serial.disconnect",
    SerialReconnect => "serial.reconnect",
    SerialVirtualMode => "serial.virtual_mode",
    SerialAutoConnect => "serial.auto_connect",
    SettingsPatch => "settings.patch",
    ThemeSet => "theme.set",
    TimeSyncNow => "time_sync.now",
    StartupSet => "startup.set",
    BackendSave => "backend.save",
    BackendCreateStore => "backend.create_store",
    BackendCreatePc => "backend.create_pc",
    BackendCreateObject => "backend.create_object",
    BackendUpdateStore => "backend.update_store",
    BackendUpdatePc => "backend.update_pc",
    BackendUpdateObject => "backend.update_object",
    BackendConnectionTest => "backend.connection_test",
    BackendTasksSetAllowed => "backend.tasks_set_allowed",
    ApiKeySet => "api_key.set",
    ApiKeyClear => "api_key.clear",
    LanWebEnable => "lan_web.enable",
    LanWebConfigure => "lan_web.configure",
    LanWebPasswordSet => "lan_web.password.set",
    LanWebSessionEnd => "lan_web.session.end",
    LanWebFirewallAllow => "lan_web.firewall.allow",
    LanWebLockoutClear => "lan_web.lockout.clear",
    UpdaterCheck => "updater.check",
    UpdaterCancel => "updater.cancel",
    UpdaterInstall => "updater.install",
    UpdaterChannel => "updater.channel",
    WallpaperSetFromFile => "wallpaper.set_from_file",
    WallpaperSetFitMode => "wallpaper.set_fit_mode",
    WallpaperRestorePrevious => "wallpaper.restore_previous",
    WallpaperApply => "wallpaper.apply",
    WallpaperPhoneStart => "wallpaper.phone_start",
    WallpaperPhoneStop => "wallpaper.phone_stop",
    WallpaperPhoneAllowFirewall => "wallpaper.phone_allow_firewall",
    WallpaperPhoneEnterWifi => "wallpaper.phone_enter_wifi",
    WallpaperPhoneForgetWifi => "wallpaper.phone_forget_wifi",
    WallpaperPhoneRevealWifi => "wallpaper.phone_reveal_wifi",
    WallpaperPhoneChangeSettings => "wallpaper.phone_change_settings",
    LegacyImportApply => "legacy_import.apply",
    LegacyImportDecline => "legacy_import.decline",
    LegacyRemovalRun => "legacy_removal.run",
    LegacyRemovalDecline => "legacy_removal.decline",
    UiDashboardUnlock => "ui.dashboard.unlock",
    UiDashboardLock => "ui.dashboard.lock",
    UiLanguage => "ui.language",
}

/// Motion commands, as the desktop and the phone send them.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MotionKind {
    Play,
    Stop,
    Pause,
    Repeat,
    Seek,
}

/// File operations that share the path / size / CRC parameters.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FileOp {
    Save,
    Verify,
    Upload,
    Download,
    Cancel,
}

/// Role of a LAN-web session.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OpRole {
    Admin,
    Staff,
}

impl OpRole {
    const fn as_str(self) -> &'static str {
        match self {
            Self::Admin => "admin",
            Self::Staff => "staff",
        }
    }
}

/// A LAN-web client as the audit already knows it. `label` is the already-shortened display
/// label, `session` the *public* session id (never the cookie or token).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LanWebClient {
    pub role: OpRole,
    pub label: String,
    pub session: String,
    pub ip: String,
}

/// Who did it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum OpActor {
    /// The operator at the PC.
    Desktop,
    /// A phone or tablet on the LAN web page.
    LanWeb(LanWebClient),
    /// The backend server's SSE channel (remote power).
    ServerSse,
    /// The date-override / schedule worker.
    Scheduler,
    /// The app itself (startup, an expiring lock ...).
    System,
}

impl OpActor {
    /// `desktop`, `lan_web`, `server_sse`, `scheduler` or `system`.
    #[must_use]
    pub const fn kind(&self) -> &'static str {
        match self {
            Self::Desktop => "desktop",
            Self::LanWeb(_) => "lan_web",
            Self::ServerSse => "server_sse",
            Self::Scheduler => "scheduler",
            Self::System => "system",
        }
    }

    /// The span / summary form: the kind, plus `(admin)` or `(staff)` for a LAN-web phone.
    #[must_use]
    pub fn tag(&self) -> String {
        match self {
            Self::LanWeb(client) => format!("{}({})", self.kind(), client.role.as_str()),
            _ => self.kind().to_owned(),
        }
    }

    fn to_value(&self) -> Value {
        match self {
            Self::LanWeb(client) => json!({
                "kind": self.kind(),
                "role": client.role.as_str(),
                "label": clip(&client.label, MAX_TEXT_CHARS),
                "session": clip(&client.session, MAX_TEXT_CHARS),
                "ip": clip(&client.ip, MAX_TEXT_CHARS),
            }),
            _ => json!({ "kind": self.kind() }),
        }
    }
}

/// How it ended.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum OpOutcome {
    Ok,
    /// The operation failed. `code` is the stable message / outcome code, `message` the English text.
    Error {
        code: String,
        message: String,
    },
    /// Stopped on request before it finished.
    Cancelled,
}

impl OpOutcome {
    #[must_use]
    pub fn error(code: impl Into<String>, message: impl Into<String>) -> Self {
        Self::Error {
            code: code.into(),
            message: message.into(),
        }
    }

    const fn label(&self) -> &'static str {
        match self {
            Self::Ok => "ok",
            Self::Error { .. } => "error",
            Self::Cancelled => "cancelled",
        }
    }
}

/// A new value of a non-secret setting. Strings must be literals so a runtime string (a secret) cannot
/// be passed by mistake.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum SettingValue {
    Bool(bool),
    Int(i64),
    /// A decimal setting such as a timeout in seconds.
    Float(f64),
    Choice(&'static str),
    /// The field changed; its value is not written (free text such as a time-zone id).
    Unlisted,
}

/// One changed setting for [`OpEntry::settings_patch`]. The field name is a literal; a name that looks
/// like a secret (a `password`, `token`, `key`, `pin`, `ssid` ... word) has its value replaced by `<set>`.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct SettingChange {
    pub field: &'static str,
    pub value: SettingValue,
}

/// A file touched by [`OpEntry::file`]: where, how big, which CRC. Never the content.
#[derive(Debug, Clone, Copy)]
pub struct FileRef<'a> {
    pub path: &'a str,
    pub bytes: Option<u64>,
    pub crc32: Option<u32>,
}

/// One operation, before the time is put on it. Build it with a typed constructor, chain
/// [`OpEntry::actor`] / [`OpEntry::outcome`] / [`OpEntry::ms`] / [`OpEntry::op_id`], hand it to [`OpLog::record`].
#[derive(Debug, Clone, PartialEq)]
pub struct OpEntry {
    action: OpAction,
    actor: OpActor,
    targets: Vec<u8>,
    params: Map<String, Value>,
    outcome: OpOutcome,
    ms: Option<u64>,
    op_id: Option<String>,
}

impl OpEntry {
    fn new(action: OpAction, targets: &[u8]) -> Self {
        Self {
            action,
            actor: OpActor::Desktop,
            targets: targets.to_vec(),
            params: Map::new(),
            outcome: OpOutcome::Ok,
            ms: None,
            op_id: None,
        }
    }

    fn param(mut self, key: &str, value: impl Into<Value>) -> Self {
        self.params.insert(key.to_owned(), value.into());
        self
    }

    // ---- modifiers ------------------------------------------------------------------------

    #[must_use]
    pub fn actor(mut self, actor: OpActor) -> Self {
        self.actor = actor;
        self
    }

    #[must_use]
    pub fn outcome(mut self, outcome: OpOutcome) -> Self {
        self.outcome = outcome;
        self
    }

    #[must_use]
    pub fn ms(mut self, ms: u64) -> Self {
        self.ms = Some(ms);
        self
    }

    /// The id from [`OpLog::next_op_id`], the one the caller's tracing span carries.
    #[must_use]
    pub fn op_id(mut self, id: impl Into<String>) -> Self {
        self.op_id = Some(clip(&id.into(), MAX_TEXT_CHARS));
        self
    }

    // ---- builders: no parameters ----------------------------------------------------------

    /// An action with nothing to say beyond what it was and which devices it hit. This is also the
    /// builder for the Wi-Fi wallpaper actions: there is no field to put an SSID or password in.
    #[must_use]
    pub fn bare(action: OpAction, devices: &[u8]) -> Self {
        Self::new(action, devices)
    }

    #[must_use]
    pub fn motion(kind: MotionKind, devices: &[u8]) -> Self {
        let action = match kind {
            MotionKind::Play => OpAction::MotionPlay,
            MotionKind::Stop => OpAction::MotionStop,
            MotionKind::Pause => OpAction::MotionPause,
            MotionKind::Repeat => OpAction::MotionRepeat,
            MotionKind::Seek => OpAction::MotionSeek,
        };
        Self::new(action, devices)
    }

    #[must_use]
    pub fn stop_all(devices: &[u8]) -> Self {
        Self::new(OpAction::StopAll, devices)
    }

    #[must_use]
    pub fn power(device: u8, on: bool) -> Self {
        let action = if on {
            OpAction::PowerOn
        } else {
            OpAction::PowerOff
        };
        Self::new(action, &[device])
    }

    #[must_use]
    pub fn power_reboot(device: u8) -> Self {
        Self::new(OpAction::PowerReboot, &[device])
    }

    /// CMD_REBOOT: the device's MCU restarts. [`OpEntry::power_reboot`] is the power relay.
    #[must_use]
    pub fn device_reboot(device: u8) -> Self {
        Self::new(OpAction::DeviceReboot, &[device])
    }

    #[must_use]
    pub fn relay(device: u8, unlock: bool) -> Self {
        let action = if unlock {
            OpAction::RelayUnlock
        } else {
            OpAction::RelayLock
        };
        Self::new(action, &[device])
    }

    #[must_use]
    pub fn compliance_test(device: u8, write_restore: bool) -> Self {
        Self::new(OpAction::DeviceComplianceTest, &[device]).param("write_restore", write_restore)
    }

    #[must_use]
    pub fn error_clear(device: u8) -> Self {
        Self::new(OpAction::ErrorClear, &[device])
    }

    // ---- builders: typed parameters -------------------------------------------------------

    #[must_use]
    pub fn motor_move(device: u8, motor: u8, position: f64) -> Self {
        Self::new(OpAction::MotorMove, &[device])
            .param("motor", motor)
            .param("position", position)
    }

    /// `found` is the number of devices the scan answered, when it finished.
    #[must_use]
    pub fn scan(start: u8, end: u8, found: Option<u32>) -> Self {
        let entry = Self::new(OpAction::ScanStart, &[])
            .param("start", start)
            .param("end", end);
        match found {
            Some(found) => entry.param("found", found),
            None => entry,
        }
    }

    /// File save / verify / transfer. `file` is `None` for a cancel that names no file.
    #[must_use]
    pub fn file(op: FileOp, device: u8, file: Option<FileRef<'_>>) -> Self {
        let action = match op {
            FileOp::Save => OpAction::FileSave,
            FileOp::Verify => OpAction::FileVerify,
            FileOp::Upload => OpAction::MotionFileUpload,
            FileOp::Download => OpAction::MotionFileDownload,
            FileOp::Cancel => OpAction::MotionFileCancel,
        };
        let mut entry = Self::new(action, &[device]);
        if let Some(file) = file {
            entry = entry.param("path", clip(file.path, MAX_TEXT_CHARS));
            if let Some(bytes) = file.bytes {
                entry = entry.param("bytes", bytes);
            }
            if let Some(crc32) = file.crc32 {
                entry = entry.param("crc32", format!("{crc32:08x}"));
            }
        }
        entry
    }

    /// `OpsSend` / `OpsSendRange` / `ScheduleAutoSend`: which devices got operating hours.
    #[must_use]
    pub fn operating_hours(action: OpAction, devices: &[u8]) -> Self {
        Self::new(action, devices)
    }

    /// A date-override operation on one override (its id is a token, not free text).
    #[must_use]
    pub fn date_override(action: OpAction, override_id: &str) -> Self {
        Self::new(action, &[]).param("override_id", token(override_id))
    }

    #[must_use]
    pub fn serial_connect(port: &str, baud: u32, virtual_mode: bool, link: LinkKind) -> Self {
        Self::new(OpAction::SerialConnect, &[])
            .param("port", clip(port, MAX_TEXT_CHARS))
            .param("baud", baud)
            .param("virtual", virtual_mode)
            .param("link", link.as_str())
    }

    /// `settings_patch`: which fields changed and, for non-secret ones, to what.
    #[must_use]
    pub fn settings_patch(changes: &[SettingChange]) -> Self {
        let mut values = Map::new();
        for change in changes {
            let value = if looks_secret(change.field) {
                Value::from(SecretChange::Set.marker())
            } else {
                match change.value {
                    SettingValue::Bool(value) => Value::from(value),
                    SettingValue::Int(value) => Value::from(value),
                    SettingValue::Float(value) => Value::from(value),
                    SettingValue::Choice(value) => Value::from(value),
                    SettingValue::Unlisted => Value::from("<changed>"),
                }
            };
            values.insert(change.field.to_owned(), value);
        }
        let changed: Vec<&str> = changes.iter().map(|change| change.field).collect();
        Self::new(OpAction::SettingsPatch, &[])
            .param("changed", changed)
            .param("values", Value::Object(values))
    }

    /// `backend_save_settings`: field names that changed, and what happened to the bearer token.
    #[must_use]
    pub fn backend_save(changed: &[&'static str], bearer_token: SecretChange) -> Self {
        Self::new(OpAction::BackendSave, &[])
            .param("changed", changed.to_vec())
            .param("bearer_token", bearer_token.marker())
    }

    /// `api_key_set` (`set: true`) or clear. The key itself is never an argument.
    #[must_use]
    pub fn api_key(set: bool) -> Self {
        let (action, change) = if set {
            (OpAction::ApiKeySet, SecretChange::Set)
        } else {
            (OpAction::ApiKeyClear, SecretChange::Cleared)
        };
        Self::new(action, &[]).param("api_key", change.marker())
    }

    /// `lan_web_set_password`. The password itself is never an argument.
    #[must_use]
    pub fn lan_web_password_set() -> Self {
        Self::new(OpAction::LanWebPasswordSet, &[]).param("password", SecretChange::Set.marker())
    }

    #[must_use]
    pub fn theme(value: &str) -> Self {
        Self::new(OpAction::ThemeSet, &[])
            .param("theme", one_of(value, &["light", "dark", "system"]))
    }

    #[must_use]
    pub fn language(code: &str) -> Self {
        Self::new(OpAction::UiLanguage, &[]).param("language", one_of(code, &["ko", "en", "zh"]))
    }

    #[must_use]
    pub fn updater_channel(channel: &str) -> Self {
        Self::new(OpAction::UpdaterChannel, &[])
            .param("channel", one_of(channel, &["stable", "canary"]))
    }

    #[must_use]
    pub fn startup(enabled: bool) -> Self {
        Self::new(OpAction::StartupSet, &[]).param("enabled", enabled)
    }

    /// An on/off switch: virtual mode, auto-connect, the LAN-web server, the backend tasks gate.
    #[must_use]
    pub fn toggle(action: OpAction, enabled: bool) -> Self {
        Self::new(action, &[]).param("enabled", enabled)
    }

    // ---- output ---------------------------------------------------------------------------

    /// The `acc.log` line: `power.on op_id=tkb2f1-0042 actor=desktop dev=12 outcome=ok ms=812`.
    /// English, no label, IP, parameters or error text — those live in the JSONL.
    #[must_use]
    pub fn summary(&self) -> String {
        let mut line = String::from(self.action.as_str());
        if let Some(id) = &self.op_id {
            line.push_str(&format!(" op_id={id}"));
        }
        line.push_str(&format!(" actor={}", self.actor.tag()));
        match self.targets.as_slice() {
            [] => {}
            [one] => line.push_str(&format!(" dev={one}")),
            few if few.len() <= 8 => {
                let ids: Vec<String> = few.iter().map(u8::to_string).collect();
                line.push_str(&format!(" dev={}", ids.join(",")));
            }
            many => line.push_str(&format!(" devs={}", many.len())),
        }
        line.push_str(&format!(" outcome={}", self.outcome.label()));
        if let OpOutcome::Error { code, .. } = &self.outcome {
            line.push_str(&format!(" code={}", token(code)));
        }
        if let Some(ms) = self.ms {
            line.push_str(&format!(" ms={ms}"));
        }
        line
    }

    fn line(&self, at: DateTime<FixedOffset>, app: Option<&str>) -> String {
        let mut entry = Map::new();
        let mut put = |key: &str, value: Value| entry.insert(key.to_owned(), value);
        put(
            "ts",
            at.with_timezone(&Utc)
                .to_rfc3339_opts(SecondsFormat::Millis, true)
                .into(),
        );
        put("local", at.format("%Y-%m-%dT%H:%M:%S").to_string().into());
        put("op_id", self.op_id.as_deref().unwrap_or_default().into());
        put("actor", self.actor.to_value());
        put("action", self.action.as_str().into());
        put("targets", self.targets.clone().into());
        put("params", Value::Object(self.params.clone()));
        put("outcome", self.outcome.label().into());
        if let OpOutcome::Error { code, message } = &self.outcome {
            put("error_code", token(code).into());
            put("error", clip_bytes(message, MAX_ERROR_BYTES).into());
        }
        if let Some(ms) = self.ms {
            put("ms", ms.into());
        }
        if let Some(app) = app {
            put("app", clip(app, MAX_TEXT_CHARS).into());
        }
        format!("{}\n", Value::Object(entry))
    }
}

/// True for a field name with a secret-ish word in it (split on `_`, `.` and `-`). Whole words
/// only: `ping_interval_seconds` is not a `pin`.
fn looks_secret(field: &str) -> bool {
    const WORDS: [&str; 11] = [
        "password",
        "passwd",
        "secret",
        "token",
        "pin",
        "ssid",
        "cookie",
        "key",
        "apikey",
        "credential",
        "credentials",
    ];
    field
        .to_ascii_lowercase()
        .split(['_', '.', '-'])
        .any(|word| WORDS.contains(&word))
}

/// Free text, flattened to one line and cut to `max` characters.
fn clip(text: &str, max: usize) -> String {
    text.chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .take(max)
        .collect()
}

/// `text` cut to at most `max` bytes on a character boundary.
fn clip_bytes(text: &str, max: usize) -> String {
    if text.len() <= max {
        return text.to_owned();
    }
    let mut end = max;
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    text[..end].to_owned()
}

/// An identifier-like value: ASCII letters, digits and `_ . - :`, at most 64 characters. Anything else
/// is replaced by `<invalid>` instead of being logged.
fn token(text: &str) -> String {
    let ok = !text.is_empty()
        && text.chars().count() <= 64
        && text
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '.' | '-' | ':'));
    if ok {
        text.to_owned()
    } else {
        "<invalid>".to_owned()
    }
}

/// `value` if it is one of the known choices (case-insensitive, logged in its canonical spelling),
/// otherwise `<other>`. Used where the argument is a runtime string but the field is a closed set, so
/// whatever else ends up there is never written.
fn one_of(value: &str, allowed: &[&'static str]) -> &'static str {
    allowed
        .iter()
        .find(|choice| choice.eq_ignore_ascii_case(value))
        .copied()
        .unwrap_or("<other>")
}

/// Short, process-unique operation ids: `<start>-<counter>`, e.g. `tkb2f1-0042`. `<start>` is the
/// process start time in base 36, so ids from different launches do not collide in a year of history.
#[derive(Debug)]
pub struct OpIdGenerator {
    prefix: String,
    next: AtomicU64,
}

impl OpIdGenerator {
    /// Prefix from the current time.
    #[must_use]
    pub fn new() -> Self {
        let seconds = u64::try_from(Utc::now().timestamp()).unwrap_or(0);
        Self::with_prefix(base36(seconds))
    }

    #[must_use]
    pub fn with_prefix(prefix: impl Into<String>) -> Self {
        Self {
            prefix: prefix.into(),
            next: AtomicU64::new(1),
        }
    }

    /// The next id.
    pub fn next(&self) -> String {
        let n = self.next.fetch_add(1, Ordering::Relaxed);
        format!("{}-{n:04}", self.prefix)
    }
}

impl Default for OpIdGenerator {
    fn default() -> Self {
        Self::new()
    }
}

fn base36(mut value: u64) -> String {
    const DIGITS: &[u8; 36] = b"0123456789abcdefghijklmnopqrstuvwxyz";
    if value == 0 {
        return "0".to_owned();
    }
    let mut out = Vec::new();
    while value > 0 {
        out.push(DIGITS[(value % 36) as usize]);
        value /= 36;
    }
    out.reverse();
    String::from_utf8(out).unwrap_or_default()
}

/// What the viewer may narrow the list by. All set fields must match.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct OpFilter {
    /// `desktop`, `lan_web`, `server_sse`, `scheduler` or `system`.
    pub actor_kind: Option<String>,
    /// The entry's `targets` contain this device.
    pub device: Option<u8>,
    /// Only `outcome: "error"`.
    pub errors_only: bool,
}

impl OpFilter {
    fn matches(&self, entry: &Value) -> bool {
        if let Some(kind) = &self.actor_kind {
            if entry["actor"]["kind"].as_str() != Some(kind) {
                return false;
            }
        }
        if let Some(device) = self.device {
            let hit = entry["targets"].as_array().is_some_and(|targets| {
                targets
                    .iter()
                    .any(|t| t.as_u64() == Some(u64::from(device)))
            });
            if !hit {
                return false;
            }
        }
        !self.errors_only || entry["outcome"].as_str() == Some("error")
    }
}

/// Handle on the history file. Clones share one lock and one id counter, so a rotation never races
/// an append and ids stay unique.
#[derive(Debug, Clone)]
pub struct OpLog {
    path: PathBuf,
    max_bytes: u64,
    app_version: Option<String>,
    lock: Arc<Mutex<()>>,
    ids: Arc<OpIdGenerator>,
}

impl OpLog {
    pub fn new(path: impl Into<PathBuf>) -> Self {
        Self::with_max_bytes(path, MAX_FILE_BYTES)
    }

    /// [`OpLog::new`] with another rotation size, for tests.
    pub fn with_max_bytes(path: impl Into<PathBuf>, max_bytes: u64) -> Self {
        Self {
            path: path.into(),
            max_bytes,
            app_version: None,
            lock: Arc::default(),
            ids: Arc::new(OpIdGenerator::new()),
        }
    }

    /// Stamps every entry with the app version (`app`).
    #[must_use]
    pub fn app_version(mut self, version: impl Into<String>) -> Self {
        self.app_version = Some(version.into());
        self
    }

    /// Replaces the id generator (tests).
    #[must_use]
    pub fn id_generator(mut self, ids: OpIdGenerator) -> Self {
        self.ids = Arc::new(ids);
        self
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    /// `<name>.1`, the rotated-out file.
    pub fn rotated_path(&self) -> PathBuf {
        let mut name = self.path.clone().into_os_string();
        name.push(".1");
        name.into()
    }

    /// A fresh operation id for the caller's span and entry.
    pub fn next_op_id(&self) -> String {
        self.ids.next()
    }

    /// Writes `entry` stamped with the current time, and the `acc::op` summary line.
    /// Never fails the caller: a write error is one warning in `acc.log`.
    pub fn record(&self, entry: OpEntry) {
        self.record_at(entry, Local::now().fixed_offset());
    }

    /// [`OpLog::record`] at a given time (the offset gives the `local` field).
    pub fn record_at(&self, entry: OpEntry, at: DateTime<FixedOffset>) {
        let entry = if entry.op_id.is_some() {
            entry
        } else {
            let id = self.next_op_id();
            entry.op_id(id)
        };
        tracing::info!(target: "acc::op", "{}", entry.summary());
        let line = entry.line(at, self.app_version.as_deref());
        if let Err(error) = self.append(&line) {
            tracing::warn!(
                target: "acc::op",
                action = entry.action.as_str(),
                %error,
                "operation history write failed"
            );
        }
    }

    /// The newest entries that match, newest first, at most `limit` (and never more than
    /// [`RECENT_LIMIT`]). Lines that do not parse are skipped.
    pub fn recent(&self, limit: usize, filter: &OpFilter) -> Vec<Value> {
        let limit = limit.min(RECENT_LIMIT);
        let _guard = self.guard();
        [self.path.clone(), self.rotated_path()]
            .iter()
            .flat_map(|path| read_lines(path).into_iter().rev())
            .filter_map(|line| serde_json::from_str::<Value>(&line).ok())
            .filter(|entry| filter.matches(entry))
            .take(limit)
            .collect()
    }

    /// Drops entries older than [`RETENTION_DAYS`] from both files. Run once per launch.
    pub fn prune(&self, now: DateTime<Utc>) {
        let _guard = self.guard();
        let oldest = now - Duration::days(RETENTION_DAYS);
        for path in [self.rotated_path(), self.path.clone()] {
            if let Err(error) = prune_file(&path, oldest) {
                tracing::warn!(
                    target: "acc::op",
                    path = %path.display(),
                    %error,
                    "operation history prune failed"
                );
            }
        }
    }

    fn append(&self, line: &str) -> io::Result<()> {
        let _guard = self.guard();
        if let Some(directory) = self.path.parent() {
            fs::create_dir_all(directory)?;
        }
        let size = fs::metadata(&self.path).map_or(0, |meta| meta.len());
        if size > 0 && size + line.len() as u64 > self.max_bytes {
            fs::rename(&self.path, self.rotated_path())?;
        }
        let mut options = fs::OpenOptions::new();
        options.create(true).append(true);
        private_mode(&mut options);
        options.open(&self.path)?.write_all(line.as_bytes())
    }

    fn guard(&self) -> MutexGuard<'_, ()> {
        self.lock.lock().unwrap_or_else(|err| err.into_inner())
    }
}

#[cfg(unix)]
fn private_mode(options: &mut fs::OpenOptions) {
    use std::os::unix::fs::OpenOptionsExt;
    options.mode(0o600);
}

#[cfg(not(unix))]
fn private_mode(_options: &mut fs::OpenOptions) {}

fn read_lines(path: &Path) -> Vec<String> {
    let bytes = fs::read(path).unwrap_or_default();
    String::from_utf8_lossy(&bytes)
        .lines()
        .map(str::to_owned)
        .collect()
}

fn prune_file(path: &Path, oldest: DateTime<Utc>) -> io::Result<()> {
    if !path.exists() {
        return Ok(());
    }
    let lines = read_lines(path);
    let is_old = |line: &String| {
        serde_json::from_str::<Value>(line)
            .ok()
            .and_then(|entry| entry["ts"].as_str()?.parse::<DateTime<Utc>>().ok())
            .is_some_and(|ts| ts < oldest)
    };
    let kept: Vec<&String> = lines.iter().filter(|line| !is_old(line)).collect();
    if kept.len() == lines.len() {
        return Ok(());
    }
    if kept.is_empty() {
        return fs::remove_file(path);
    }
    let mut text = String::new();
    for line in kept {
        text.push_str(line);
        text.push('\n');
    }
    let mut tmp = path.to_path_buf().into_os_string();
    tmp.push(".tmp");
    let mut options = fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    private_mode(&mut options);
    options.open(&tmp)?.write_all(text.as_bytes())?;
    fs::rename(&tmp, path)
}

#[cfg(test)]
mod tests {
    use std::collections::HashSet;
    use std::sync::Arc;

    use chrono::TimeZone;

    use super::*;

    const MARKER: &str = "SECRET_MARKER_9f3a";

    fn log_in(dir: &tempfile::TempDir) -> OpLog {
        OpLog::new(dir.path().join("logs").join(FILE_NAME))
            .app_version("1.2.3")
            .id_generator(OpIdGenerator::with_prefix("t"))
    }

    fn seoul(y: i32, m: u32, d: u32, h: u32, min: u32, s: u32) -> DateTime<FixedOffset> {
        FixedOffset::east_opt(9 * 3600)
            .unwrap()
            .with_ymd_and_hms(y, m, d, h, min, s)
            .unwrap()
    }

    fn lines(path: &Path) -> Vec<Value> {
        fs::read_to_string(path)
            .unwrap_or_default()
            .lines()
            .map(|line| serde_json::from_str(line).expect("every line is JSON"))
            .collect()
    }

    fn phone() -> OpActor {
        OpActor::LanWeb(LanWebClient {
            role: OpRole::Admin,
            label: "phone ···17".into(),
            session: "s_3f9a".into(),
            ip: "192.168.0.17".into(),
        })
    }

    #[test]
    fn a_desktop_entry_has_the_documented_shape() {
        let dir = tempfile::tempdir().unwrap();
        let log = log_in(&dir);
        let entry = OpEntry::power(12, true).ms(812);
        log.record_at(entry, seoul(2026, 12, 22, 10, 31, 4));

        let raw = fs::read_to_string(log.path()).unwrap();
        assert!(
            raw.ends_with('\n') && raw.matches('\n').count() == 1,
            "one line"
        );
        let entry = &lines(log.path())[0];
        assert_eq!(entry["ts"], "2026-12-22T01:31:04.000Z");
        assert_eq!(entry["local"], "2026-12-22T10:31:04");
        assert_eq!(entry["op_id"], "t-0001");
        assert_eq!(entry["actor"], json!({ "kind": "desktop" }));
        assert_eq!(entry["action"], "power.on");
        assert_eq!(entry["targets"], json!([12]));
        assert_eq!(entry["params"], json!({}));
        assert_eq!(entry["outcome"], "ok");
        assert_eq!(entry["ms"], 812);
        assert_eq!(entry["app"], "1.2.3");
        assert!(entry.get("error_code").is_none() && entry.get("error").is_none());
    }

    #[test]
    fn a_lan_web_entry_carries_role_label_session_and_ip() {
        let dir = tempfile::tempdir().unwrap();
        let log = log_in(&dir);
        let entry = OpEntry::relay(3, true)
            .actor(phone())
            .outcome(OpOutcome::error("relay_locked", "Relay is locked."));
        log.record_at(entry, seoul(2026, 12, 22, 10, 31, 4));

        let entry = &lines(log.path())[0];
        assert_eq!(
            entry["actor"],
            json!({
                "kind": "lan_web", "role": "admin", "label": "phone ···17",
                "session": "s_3f9a", "ip": "192.168.0.17"
            })
        );
        assert_eq!(entry["action"], "relay.unlock");
        assert_eq!(entry["outcome"], "error");
        assert_eq!(entry["error_code"], "relay_locked");
        assert_eq!(entry["error"], "Relay is locked.");
    }

    #[test]
    fn non_human_actors_have_only_a_kind() {
        let dir = tempfile::tempdir().unwrap();
        let log = log_in(&dir);
        for (actor, kind) in [
            (OpActor::ServerSse, "server_sse"),
            (OpActor::Scheduler, "scheduler"),
            (OpActor::System, "system"),
            (OpActor::Desktop, "desktop"),
        ] {
            log.record_at(
                OpEntry::power(1, false).actor(actor),
                seoul(2026, 1, 1, 0, 0, 0),
            );
            assert_eq!(
                lines(log.path()).last().unwrap()["actor"],
                json!({ "kind": kind })
            );
        }
    }

    #[test]
    fn long_error_text_is_clipped_on_a_character_boundary() {
        let dir = tempfile::tempdir().unwrap();
        let log = log_in(&dir);
        // 3-byte characters: 512 is not a multiple of 3 cut point, so the cut must back off.
        let message = "한".repeat(400);
        log.record_at(
            OpEntry::power(1, true).outcome(OpOutcome::error("x", message)),
            seoul(2026, 1, 1, 0, 0, 0),
        );
        let error = lines(log.path())[0]["error"].as_str().unwrap().to_owned();
        assert!(error.len() <= MAX_ERROR_BYTES);
        assert_eq!(error.chars().count(), 170);
    }

    #[test]
    fn action_names_are_unique_and_well_formed() {
        let mut seen = HashSet::new();
        for action in OpAction::ALL {
            let name = action.as_str();
            assert!(seen.insert(name), "duplicate {name}");
            assert!(
                name.split('.').all(|part| !part.is_empty()
                    && part.chars().all(|c| c.is_ascii_lowercase() || c == '_')),
                "{name}"
            );
        }
        assert_eq!(OpAction::StopAll.as_str(), "stop_all");
        assert_eq!(OpAction::LanWebPasswordSet.as_str(), "lan_web.password.set");
    }

    #[test]
    fn op_ids_are_short_unique_and_shared_by_clones() {
        let ids = OpIdGenerator::with_prefix("abc");
        assert_eq!(ids.next(), "abc-0001");
        assert_eq!(ids.next(), "abc-0002");

        let dir = tempfile::tempdir().unwrap();
        let log = log_in(&dir);
        let clone = log.clone();
        let mut seen = HashSet::new();
        for _ in 0..1000 {
            assert!(seen.insert(log.next_op_id()));
            assert!(seen.insert(clone.next_op_id()));
        }
        let default = OpIdGenerator::new().next();
        assert!(default.len() <= 12, "short: {default}");
        assert_eq!(base36(0), "0");
        assert_eq!(base36(35), "z");
        assert_eq!(base36(36), "10");
    }

    #[test]
    fn an_entry_without_an_id_gets_one_and_a_given_id_is_kept() {
        let dir = tempfile::tempdir().unwrap();
        let log = log_in(&dir);
        let at = seoul(2026, 1, 1, 0, 0, 0);
        log.record_at(OpEntry::error_clear(1), at);
        log.record_at(OpEntry::error_clear(1).op_id("mine-7"), at);
        let ids: Vec<_> = lines(log.path())
            .iter()
            .map(|e| e["op_id"].as_str().unwrap().to_owned())
            .collect();
        assert_eq!(ids, ["t-0001", "mine-7"]);
    }

    #[test]
    fn summary_line_is_english_and_leaves_out_labels_ips_and_error_text() {
        let entry = OpEntry::power(12, true)
            .op_id("t-0042")
            .ms(812)
            .actor(phone())
            .outcome(OpOutcome::error(
                "relay_locked",
                "Relay is locked for 192.168.0.17",
            ));
        let summary = entry.summary();
        assert_eq!(
            summary,
            "power.on op_id=t-0042 actor=lan_web(admin) dev=12 outcome=error code=relay_locked ms=812"
        );
        assert!(!summary.contains("192.168") && !summary.contains("···"));

        assert_eq!(
            OpEntry::stop_all(&[1, 2, 3]).summary(),
            "stop_all actor=desktop dev=1,2,3 outcome=ok"
        );
        let many: Vec<u8> = (1..=20).collect();
        assert_eq!(
            OpEntry::stop_all(&many).summary(),
            "stop_all actor=desktop devs=20 outcome=ok"
        );
        assert_eq!(
            OpEntry::scan(1, 20, None)
                .outcome(OpOutcome::Cancelled)
                .summary(),
            "scan.start actor=desktop outcome=cancelled"
        );
    }

    #[test]
    fn power_reboot_has_its_own_action() {
        assert_eq!(
            OpEntry::power_reboot(12).summary(),
            "power.reboot actor=desktop dev=12 outcome=ok"
        );
        assert_eq!(
            OpEntry::device_reboot(12).summary(),
            "device.reboot actor=desktop dev=12 outcome=ok"
        );
    }

    /// One of every builder. Used by the leak tests.
    fn every_builder() -> Vec<OpEntry> {
        let file = FileRef {
            path: "C:/motion/MT_SC.TXT",
            bytes: Some(2048),
            crc32: Some(0xDEAD_BEEF),
        };
        let mut entries = vec![
            OpEntry::bare(OpAction::WallpaperPhoneEnterWifi, &[]),
            OpEntry::bare(OpAction::WallpaperPhoneRevealWifi, &[]),
            OpEntry::bare(OpAction::BackendCreateStore, &[]),
            OpEntry::stop_all(&[1, 2]),
            OpEntry::power(1, true),
            OpEntry::power_reboot(1),
            OpEntry::device_reboot(1),
            OpEntry::relay(1, false),
            OpEntry::error_clear(1),
            OpEntry::motor_move(1, 4, 90.5),
            OpEntry::scan(1, 20, Some(3)),
            OpEntry::operating_hours(OpAction::OpsSend, &[4]),
            OpEntry::date_override(OpAction::DateOverrideUpsert, "ov-1"),
            OpEntry::serial_connect("COM3", 115_200, false, LinkKind::Direct),
            OpEntry::settings_patch(&[
                SettingChange {
                    field: "ping_interval_seconds",
                    value: SettingValue::Int(5),
                },
                SettingChange {
                    field: "bearer_token",
                    value: SettingValue::Choice(MARKER),
                },
                SettingChange {
                    field: "wifi_password",
                    value: SettingValue::Choice(MARKER),
                },
                SettingChange {
                    field: "api-key",
                    value: SettingValue::Int(7),
                },
            ]),
            OpEntry::backend_save(&["base_url", "bearer_token"], SecretChange::Set),
            OpEntry::backend_save(&[], SecretChange::Cleared),
            OpEntry::backend_save(&[], SecretChange::Unchanged),
            OpEntry::api_key(true),
            OpEntry::api_key(false),
            OpEntry::lan_web_password_set(),
            OpEntry::theme(MARKER),
            OpEntry::theme("dark"),
            OpEntry::language("ko"),
            OpEntry::language(MARKER),
            OpEntry::updater_channel(MARKER),
            OpEntry::updater_channel("stable"),
            OpEntry::startup(true),
            OpEntry::toggle(OpAction::SerialVirtualMode, true),
            OpEntry::bare(OpAction::WallpaperApply, &[]),
            OpEntry::settings_patch(&[
                SettingChange {
                    field: "response_timeout_seconds",
                    value: SettingValue::Float(1.5),
                },
                SettingChange {
                    field: "ping_time_zone_id",
                    value: SettingValue::Unlisted,
                },
                SettingChange {
                    field: "bearer_token",
                    value: SettingValue::Unlisted,
                },
            ]),
        ];
        for kind in [
            MotionKind::Play,
            MotionKind::Stop,
            MotionKind::Pause,
            MotionKind::Repeat,
            MotionKind::Seek,
        ] {
            entries.push(OpEntry::motion(kind, &[9]));
        }
        for op in [
            FileOp::Save,
            FileOp::Verify,
            FileOp::Upload,
            FileOp::Download,
        ] {
            entries.push(OpEntry::file(op, 2, Some(file)));
        }
        entries.push(OpEntry::file(FileOp::Cancel, 2, None));
        entries
    }

    #[test]
    fn secrets_never_reach_the_file_the_summary_or_a_param() {
        let dir = tempfile::tempdir().unwrap();
        let log = log_in(&dir);
        let mut summaries = String::new();
        for entry in every_builder() {
            summaries.push_str(&entry.summary());
            log.record_at(entry, seoul(2026, 6, 1, 12, 0, 0));
        }
        let text = fs::read_to_string(log.path()).unwrap();
        let lower = text.to_lowercase();
        assert!(!text.contains(MARKER), "marker leaked:\n{text}");
        assert!(!summaries.contains(MARKER));
        assert!(!lower.contains("ssid"), "no SSID field anywhere");
        assert!(!lower.contains("wifi_password") || lower.contains("\"wifi_password\":\"<set>\""));
    }

    #[test]
    fn secret_fields_hold_only_markers() {
        let params = |entry: OpEntry| entry.params;
        assert_eq!(params(OpEntry::api_key(true))["api_key"], "<set>");
        assert_eq!(params(OpEntry::api_key(false))["api_key"], "<cleared>");
        assert_eq!(OpEntry::api_key(true).action, OpAction::ApiKeySet);
        assert_eq!(OpEntry::api_key(false).action, OpAction::ApiKeyClear);
        assert_eq!(params(OpEntry::lan_web_password_set())["password"], "<set>");
        for (change, marker) in [
            (SecretChange::Set, "<set>"),
            (SecretChange::Cleared, "<cleared>"),
            (SecretChange::Unchanged, "<unchanged>"),
        ] {
            let backend = params(OpEntry::backend_save(&["base_url"], change));
            assert_eq!(backend["bearer_token"], marker);
            assert_eq!(backend["changed"], json!(["base_url"]));
        }
        let patch = params(OpEntry::settings_patch(&[
            SettingChange {
                field: "ping_interval_seconds",
                value: SettingValue::Int(5),
            },
            SettingChange {
                field: "bearer_token",
                value: SettingValue::Choice(MARKER),
            },
            SettingChange {
                field: "launch_pin",
                value: SettingValue::Bool(true),
            },
            SettingChange {
                field: "language",
                value: SettingValue::Choice("ko"),
            },
        ]));
        assert_eq!(
            patch["values"],
            json!({
                "ping_interval_seconds": 5, "bearer_token": "<set>",
                "launch_pin": "<set>", "language": "ko"
            })
        );
        assert_eq!(
            patch["changed"],
            json!([
                "ping_interval_seconds",
                "bearer_token",
                "launch_pin",
                "language"
            ])
        );
    }

    #[test]
    fn secret_looking_field_names_match_whole_words_only() {
        for secret in [
            "password",
            "wifi_password",
            "bearer_token",
            "api_key",
            "api-key",
            "PIN",
            "ssid",
            "session.cookie",
            "client_secret",
        ] {
            assert!(looks_secret(secret), "{secret}");
        }
        for plain in [
            "ping_interval_seconds",
            "language",
            "scan_end_id",
            "keyboard",
            "tokenizer_off",
            "spinner",
            "theme",
        ] {
            // "tokenizer_off" has the word "tokenizer", not "token".
            assert!(!looks_secret(plain), "{plain}");
        }
    }

    #[test]
    fn free_text_params_are_flattened_clipped_or_rejected() {
        assert_eq!(token("ov_1.a-b:2"), "ov_1.a-b:2");
        assert_eq!(token("has space"), "<invalid>");
        assert_eq!(token(""), "<invalid>");
        assert_eq!(token(&"a".repeat(65)), "<invalid>");
        assert_eq!(OpEntry::theme("x y").params["theme"], "<other>");
        assert_eq!(OpEntry::theme("DARK").params["theme"], "dark");
        assert_eq!(OpEntry::language(MARKER).params["language"], "<other>");
        assert_eq!(
            OpEntry::updater_channel(MARKER).params["channel"],
            "<other>"
        );
        assert_eq!(
            OpEntry::updater_channel("Canary").params["channel"],
            "canary"
        );
        assert_eq!(clip("a\nb\tc", 10), "a b c");
        assert_eq!(
            clip(&"가".repeat(300), MAX_TEXT_CHARS).chars().count(),
            MAX_TEXT_CHARS
        );
        let entry = OpEntry::file(
            FileOp::Upload,
            1,
            Some(FileRef {
                path: "a\nb",
                bytes: None,
                crc32: Some(0xAB),
            }),
        );
        assert_eq!(entry.params["path"], "a b");
        assert_eq!(entry.params["crc32"], "000000ab");
        assert!(entry.params.get("bytes").is_none());
    }

    /// A line is ~200 bytes with this builder; the cap is tiny so a handful of entries rotates.
    fn small_log(dir: &tempfile::TempDir, cap: u64) -> OpLog {
        OpLog::with_max_bytes(dir.path().join(FILE_NAME), cap)
            .id_generator(OpIdGenerator::with_prefix("r"))
    }

    fn at_minute(n: u32) -> DateTime<FixedOffset> {
        seoul(2026, 6, 1, 12, 0, 0) + Duration::minutes(i64::from(n))
    }

    #[test]
    fn the_file_rotates_at_the_size_cap_and_total_stays_bounded() {
        let dir = tempfile::tempdir().unwrap();
        let cap = 1_000;
        let log = small_log(&dir, cap);
        for n in 0..40 {
            log.record_at(OpEntry::power(1, n % 2 == 0), at_minute(n));
            let active = fs::metadata(log.path()).unwrap().len();
            assert!(
                active <= cap,
                "active file {active} over cap after entry {n}"
            );
        }
        assert!(log.rotated_path().exists(), "rotated file exists");
        let rotated = fs::metadata(log.rotated_path()).unwrap().len();
        assert!(rotated <= cap);
        // Rotation keeps only one generation: older entries are gone, the newest 40th is present.
        let all: Vec<_> = log.recent(500, &OpFilter::default());
        assert_eq!(all[0]["op_id"], "r-0040");
        assert!(all.len() < 40, "oldest entries were dropped by rotation");
        // Whatever remains is a gap-free, newest-first run.
        let ids: Vec<u32> = all
            .iter()
            .map(|e| e["op_id"].as_str().unwrap()[2..].parse().unwrap())
            .collect();
        assert!(ids.windows(2).all(|pair| pair[0] == pair[1] + 1), "{ids:?}");
        assert!(!dir.path().join(format!("{FILE_NAME}.1.1")).exists());
    }

    #[test]
    fn default_caps_are_25_mib_each_and_50_mib_total() {
        assert_eq!(MAX_FILE_BYTES, 25 * 1024 * 1024);
        assert_eq!(MAX_TOTAL_BYTES, 50 * 1024 * 1024);
        assert_eq!(RETENTION_DAYS, 365);
        assert_eq!(RECENT_LIMIT, 500);
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(
            OpLog::new(dir.path().join(FILE_NAME)).max_bytes,
            MAX_FILE_BYTES
        );
    }

    #[test]
    fn prune_drops_entries_older_than_365_days_in_both_files() {
        let dir = tempfile::tempdir().unwrap();
        let log = small_log(&dir, MAX_FILE_BYTES);
        let now = Utc.with_ymd_and_hms(2026, 12, 22, 0, 0, 0).unwrap();
        let ago = |days: i64, extra_secs: i64| {
            (now - Duration::days(days) + Duration::seconds(extra_secs)).fixed_offset()
        };

        // Rotated file: one very old, one just inside.
        log.record_at(OpEntry::power(1, true).op_id("old-400"), ago(400, 0));
        log.record_at(OpEntry::power(1, true).op_id("in-364"), ago(364, 0));
        fs::rename(log.path(), log.rotated_path()).unwrap();
        // Active file: just outside, exactly on the cutoff, newest.
        log.record_at(OpEntry::power(1, true).op_id("old-365-1s"), ago(365, -1));
        log.record_at(OpEntry::power(1, true).op_id("edge-365"), ago(365, 0));
        log.record_at(OpEntry::power(1, true).op_id("new"), ago(0, 0));
        // A line whose ts cannot be read is not ours to destroy.
        fs::OpenOptions::new()
            .append(true)
            .open(log.path())
            .unwrap()
            .write_all(b"{\"op_id\":\"no-ts\"}\n")
            .unwrap();

        log.prune(now);

        let ids = |path: &Path| -> Vec<String> {
            lines(path)
                .iter()
                .map(|e| e["op_id"].as_str().unwrap().to_owned())
                .collect()
        };
        assert_eq!(ids(&log.rotated_path()), ["in-364"]);
        assert_eq!(ids(log.path()), ["edge-365", "new", "no-ts"]);
        assert!(!dir.path().join(format!("{FILE_NAME}.tmp")).exists());
    }

    #[test]
    fn prune_removes_a_file_that_is_all_old_and_ignores_missing_files() {
        let dir = tempfile::tempdir().unwrap();
        let log = small_log(&dir, MAX_FILE_BYTES);
        log.prune(Utc::now()); // nothing on disk: no panic, no files created
        assert!(!log.path().exists() && !log.rotated_path().exists());

        let now = Utc.with_ymd_and_hms(2026, 12, 22, 0, 0, 0).unwrap();
        log.record_at(
            OpEntry::power(1, true),
            (now - Duration::days(900)).fixed_offset(),
        );
        log.prune(now);
        assert!(!log.path().exists());
        // And it still accepts new entries afterwards.
        log.record_at(OpEntry::power(1, true), now.fixed_offset());
        assert_eq!(lines(log.path()).len(), 1);
    }

    #[test]
    fn recent_is_newest_first_across_both_files_and_respects_the_limit() {
        let dir = tempfile::tempdir().unwrap();
        let log = small_log(&dir, 800);
        for n in 0..12 {
            log.record_at(OpEntry::power(1, true), at_minute(n));
        }
        assert!(log.rotated_path().exists());
        let all = log.recent(RECENT_LIMIT, &OpFilter::default());
        let ts: Vec<&str> = all.iter().map(|e| e["ts"].as_str().unwrap()).collect();
        assert!(
            ts.windows(2).all(|pair| pair[0] > pair[1]),
            "newest first: {ts:?}"
        );
        assert_eq!(all[0]["op_id"], "r-0012");
        assert!(all.len() > 4, "spans the rotation boundary");
        let ids_in_rotated = lines(&log.rotated_path()).len();
        assert!(all.len() > ids_in_rotated);

        let three = log.recent(3, &OpFilter::default());
        assert_eq!(three.len(), 3);
        assert_eq!(three[0]["op_id"], "r-0012");
        assert_eq!(three[2]["op_id"], "r-0010");
        assert!(log.recent(0, &OpFilter::default()).is_empty());
    }

    #[test]
    fn recent_never_returns_more_than_500() {
        let dir = tempfile::tempdir().unwrap();
        let log = small_log(&dir, MAX_FILE_BYTES);
        for n in 0..520 {
            log.record_at(OpEntry::error_clear(1), at_minute(n));
        }
        assert_eq!(log.recent(10_000, &OpFilter::default()).len(), 500);
        assert_eq!(log.recent(500, &OpFilter::default())[0]["op_id"], "r-0520");
    }

    #[test]
    fn recent_filters_by_actor_device_and_errors_and_limits_after_filtering() {
        let dir = tempfile::tempdir().unwrap();
        let log = small_log(&dir, MAX_FILE_BYTES);
        let at = seoul(2026, 6, 1, 12, 0, 0);
        log.record_at(OpEntry::power(1, true), at); // r-0001 desktop dev1 ok
        log.record_at(OpEntry::power(2, true).actor(phone()), at); // r-0002 lan_web dev2 ok
        log.record_at(
            OpEntry::power(2, false)
                .actor(phone())
                .outcome(OpOutcome::error("e", "boom")),
            at,
        ); // r-0003 lan_web dev2 error
        log.record_at(OpEntry::stop_all(&[1, 2, 3]).actor(OpActor::ServerSse), at); // r-0004
        log.record_at(OpEntry::scan(1, 20, Some(2)).actor(OpActor::Scheduler), at); // r-0005 no targets
        log.record_at(
            OpEntry::power(1, false).outcome(OpOutcome::error("e", "boom")),
            at,
        ); // r-0006
        let ids = |filter: OpFilter, limit: usize| -> Vec<String> {
            log.recent(limit, &filter)
                .iter()
                .map(|e| e["op_id"].as_str().unwrap().to_owned())
                .collect()
        };

        assert_eq!(ids(OpFilter::default(), 100).len(), 6);
        assert_eq!(
            ids(
                OpFilter {
                    actor_kind: Some("lan_web".into()),
                    ..OpFilter::default()
                },
                100
            ),
            ["r-0003", "r-0002"]
        );
        assert_eq!(
            ids(
                OpFilter {
                    device: Some(2),
                    ..OpFilter::default()
                },
                100
            ),
            ["r-0004", "r-0003", "r-0002"]
        );
        assert_eq!(
            ids(
                OpFilter {
                    errors_only: true,
                    ..OpFilter::default()
                },
                100
            ),
            ["r-0006", "r-0003"]
        );
        assert_eq!(
            ids(
                OpFilter {
                    actor_kind: Some("lan_web".into()),
                    device: Some(2),
                    errors_only: true
                },
                100
            ),
            ["r-0003"]
        );
        assert_eq!(
            ids(
                OpFilter {
                    device: Some(1),
                    ..OpFilter::default()
                },
                2
            ),
            ["r-0006", "r-0004"],
            "limit counts matches, not lines read"
        );
        assert!(ids(
            OpFilter {
                actor_kind: Some("system".into()),
                ..OpFilter::default()
            },
            100
        )
        .is_empty());
    }

    #[test]
    fn recent_skips_garbage_lines_and_a_missing_file_is_empty() {
        let dir = tempfile::tempdir().unwrap();
        let log = small_log(&dir, MAX_FILE_BYTES);
        assert!(log.recent(10, &OpFilter::default()).is_empty());
        log.record_at(OpEntry::power(1, true), seoul(2026, 1, 1, 0, 0, 0));
        fs::OpenOptions::new()
            .append(true)
            .open(log.path())
            .unwrap()
            .write_all(b"not json\n\n")
            .unwrap();
        log.record_at(OpEntry::power(1, false), seoul(2026, 1, 1, 0, 1, 0));
        assert_eq!(log.recent(10, &OpFilter::default()).len(), 2);
    }

    #[cfg(unix)]
    #[test]
    fn files_are_owner_only_on_unix() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let log = small_log(&dir, 500);
        let mode = |path: &Path| fs::metadata(path).unwrap().permissions().mode() & 0o777;
        for n in 0..10 {
            log.record_at(OpEntry::power(1, true), at_minute(n));
        }
        assert_eq!(mode(log.path()), 0o600);
        assert_eq!(mode(&log.rotated_path()), 0o600);
        let now = Utc.with_ymd_and_hms(2026, 6, 1, 13, 0, 0).unwrap();
        log.record_at(
            OpEntry::power(1, true).op_id("older"),
            (now - Duration::days(500)).fixed_offset(),
        );
        log.record_at(OpEntry::power(1, true).op_id("recent"), now.fixed_offset());
        log.prune(now);
        assert_eq!(mode(log.path()), 0o600, "the pruned copy is private too");
    }

    #[test]
    fn a_write_failure_neither_panics_nor_reports_to_the_caller() {
        let dir = tempfile::tempdir().unwrap();
        // The "directory" is a regular file, so create_dir_all / open must fail.
        let blocker = dir.path().join("blocker");
        fs::write(&blocker, b"x").unwrap();
        let log = OpLog::new(blocker.join("logs").join(FILE_NAME));
        log.record(OpEntry::power(1, true));
        log.record_at(
            OpEntry::stop_all(&[1]).outcome(OpOutcome::Cancelled),
            seoul(2026, 1, 1, 0, 0, 0),
        );
        log.prune(Utc::now());
        assert!(log.recent(10, &OpFilter::default()).is_empty());

        // Log path is itself a directory: opening for append fails.
        let as_dir = dir.path().join("as_dir");
        fs::create_dir(&as_dir).unwrap();
        OpLog::new(&as_dir).record(OpEntry::power(1, true));
    }

    #[test]
    fn a_poisoned_lock_does_not_stop_logging() {
        let dir = tempfile::tempdir().unwrap();
        let log = small_log(&dir, MAX_FILE_BYTES);
        let poisoner = log.clone();
        let _ = std::thread::spawn(move || {
            let _guard = poisoner.lock.lock().unwrap();
            panic!("poison");
        })
        .join();
        log.record_at(OpEntry::power(1, true), seoul(2026, 1, 1, 0, 0, 0));
        assert_eq!(lines(log.path()).len(), 1);
    }

    #[test]
    fn concurrent_writers_never_interleave_lines() {
        let dir = tempfile::tempdir().unwrap();
        let log = Arc::new(small_log(&dir, 20_000));
        let handles: Vec<_> = (0..8)
            .map(|t| {
                let log = Arc::clone(&log);
                std::thread::spawn(move || {
                    for n in 0..50 {
                        log.record_at(OpEntry::power(t, true), at_minute(n));
                    }
                })
            })
            .collect();
        for handle in handles {
            handle.join().unwrap();
        }
        // lines() panics on any line that is not valid JSON.
        let total = lines(log.path()).len() + lines(&log.rotated_path()).len();
        assert!(total > 0 && total <= 400);
        let unique: HashSet<String> = lines(log.path())
            .iter()
            .chain(lines(&log.rotated_path()).iter())
            .map(|e| e["op_id"].as_str().unwrap().to_owned())
            .collect();
        assert_eq!(unique.len(), total, "op ids are unique");
    }

    #[test]
    fn decimal_and_unlisted_settings_and_toggles_are_written_as_documented() {
        let dir = tempfile::tempdir().unwrap();
        let log = log_in(&dir);
        log.record_at(
            OpEntry::settings_patch(&[
                SettingChange {
                    field: "response_timeout_seconds",
                    value: SettingValue::Float(1.5),
                },
                SettingChange {
                    field: "ping_time_zone_id",
                    value: SettingValue::Unlisted,
                },
                SettingChange {
                    field: "bearer_token",
                    value: SettingValue::Unlisted,
                },
            ]),
            seoul(2026, 12, 22, 10, 0, 0),
        );
        log.record_at(
            OpEntry::toggle(OpAction::SerialVirtualMode, true).actor(phone()),
            seoul(2026, 12, 22, 10, 0, 1),
        );
        let written = lines(log.path());
        assert_eq!(
            written[0]["params"]["values"],
            json!({
                "response_timeout_seconds": 1.5,
                "ping_time_zone_id": "<changed>",
                "bearer_token": "<set>",
            })
        );
        assert_eq!(written[1]["action"], "serial.virtual_mode");
        assert_eq!(written[1]["params"], json!({ "enabled": true }));
        assert_eq!(phone().tag(), "lan_web(admin)");
        assert_eq!(OpActor::Scheduler.tag(), "scheduler");
    }
}
