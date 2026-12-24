//! What the app gives the server (spec §7.3): live state, a stream of changes and the commands a
//! phone may send. The app implements [`Host`] against its own Rust state, so the server never
//! needs the desktop window.

use std::future::Future;
use std::pin::Pin;

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tokio::sync::broadcast;

use crate::Role;

/// Photo bytes as the server holds them (re-exported for implementors).
pub use bytes::Bytes;

pub type BoxFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

/// One dashboard card, as the phone draws it.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceView {
    pub id: i32,
    /// The live name (the server objet name when the device is linked to one).
    pub name: String,
    /// The PC's saved-devices name; wins over `name` (same rule as the PC).
    pub saved_name: Option<String>,
    pub is_connected: bool,
    /// `Idle`, `Playing`, `Paused` or `Stopped`.
    pub motion_state: String,
    /// `Idle`, `Ready`, `Playing` or `Fault`.
    pub card_status: String,
    pub has_error: bool,
    /// `ON` or `OFF`.
    pub power_status: String,
    pub motion_current_time_ms: i64,
    pub motion_total_time_ms: i64,
    /// 0 to 1.
    pub motion_progress: f64,
    /// `null` until the PC has listed the device's files.
    pub motion_data_count: Option<i32>,
    pub status_message: String,
    /// Stamped by the server's hub whenever a connected status arrives.
    pub last_response_at: Option<DateTime<Utc>>,
    /// Status-poll PINGs sent and answered since the last reset.
    pub ping_total: u64,
    pub ping_ok: u64,
    /// Unanswered status PINGs in a row; the phone badges it from `ping_miss_threshold` up.
    pub consecutive_ping_misses: u32,
    pub ping_miss_threshold: i32,
}

impl DeviceView {
    /// Whether this status comes from an answer, not from one held over missed PINGs.
    pub(crate) fn answered(&self) -> bool {
        self.is_connected && self.consecutive_ping_misses == 0
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ConnectionView {
    /// The USB receiver is connected (or virtual mode is on).
    pub connected: bool,
    pub virtual_mode: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct StateSnapshot {
    pub connection: ConnectionView,
    /// Roster order.
    pub devices: Vec<DeviceView>,
}

/// A motion file on a device's card (read-only on the phone: ACC2 has no "play this file").
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MotionFileView {
    pub name: String,
    pub size: i64,
    pub path: String,
}

/// `MOTION_CTRL` actions, as `device_motion_ctrl` supports them.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", tag = "action")]
pub enum MotionAction {
    Play,
    Pause,
    Stop,
    /// `RepeatPlay`.
    Repeat,
    Seek {
        seconds: f64,
    },
}

impl MotionAction {
    pub fn name(&self) -> &'static str {
        match self {
            Self::Play => "play",
            Self::Pause => "pause",
            Self::Stop => "stop",
            Self::Repeat => "repeat",
            Self::Seek { .. } => "seek",
        }
    }

    pub fn parse(name: &str, seconds: Option<f64>) -> Option<Self> {
        Some(match name {
            "play" => Self::Play,
            "pause" => Self::Pause,
            "stop" => Self::Stop,
            "repeat" => Self::Repeat,
            "seek" => Self::Seek {
                seconds: seconds.filter(|s| s.is_finite() && *s >= 0.0)?,
            },
            _ => return None,
        })
    }
}

/// Who sent a command. Travels into every event, so every screen can say who did what.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum Actor {
    /// The ACC2 window on the PC itself.
    Pc,
    Web {
        role: Role,
        /// `···17`: the last two digits of the phone's address.
        label: String,
        #[serde(rename = "sessionId")]
        session_id: String,
    },
}

impl Actor {
    /// What a `superseded` event names as the loser.
    pub fn session_key(&self) -> &str {
        match self {
            Self::Pc => "pc",
            Self::Web { session_id, .. } => session_id,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum CommandError {
    /// No USB receiver (and no virtual mode).
    #[error("not connected")]
    NotConnected,
    #[error("no such device")]
    NotFound,
    /// The device or the link refused or timed out; the text is for logs and the detail field.
    #[error("device error: {0}")]
    Device(String),
}

/// 전체 정지: one Stop per device in roster order, continuing past failures.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct StopAllOutcome {
    pub succeeded: Vec<i32>,
    pub failed: Vec<i32>,
}

/// A command the PC window ran, so phones can show `PC에서 01번 장치를 재생했습니다.`
#[derive(Debug, Clone, PartialEq)]
pub enum PcCommand {
    Motion {
        device_id: i32,
        action: MotionAction,
        ok: bool,
    },
    StopAll(StopAllOutcome),
    /// An admin action on the PC (power, scan, schedule send, …), for the phones' actor toasts.
    Admin {
        action: String,
        device_id: Option<i32>,
        ok: bool,
    },
}

/// What changed in the app, pushed by the app at the places that already tell the PC window.
#[derive(Debug, Clone, PartialEq)]
pub enum HostEvent {
    /// One device's status (a poll, a command's re-ping).
    Device(DeviceView),
    /// The roster was replaced (a scan) or a device was adopted.
    Devices(Vec<DeviceView>),
    Connection(ConnectionView),
    Pc(PcCommand),
    /// Phase 1 invalidation notices for status owned by later admin phases. No privileged data.
    Activity(String),
    Superseded {
        actor: Actor,
        device_id: i32,
        action: MotionAction,
        loser: String,
    },
    /// A long admin job moved on (`scan`, `send`): every admin phone draws the same bar.
    Progress {
        kind: &'static str,
        done: i32,
        total: i32,
    },
    /// A motion file transfer moved on (`motion://transfer-progress`, PC or phone started):
    /// bytes the wire really moved. `total` is `None` while a pull does not know it yet.
    Transfer {
        device_id: i32,
        path: String,
        done: u32,
        total: Option<u32>,
    },
}

// ── Admin (spec §3: Admin column) ───────────────────────────────────────

/// One weekday as the PC's Operating Hours page holds it (`OperatingHoursDayDto`): `MON`..`SUN`,
/// minutes from midnight, closed = `0`/`0`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WeekDay {
    pub day_of_week: String,
    pub open_minutes: u16,
    pub close_minutes: u16,
}

pub const DAYS: [&str; 7] = ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"];

/// The relay's unlock window (`RelayLockDto`): power commands pass only while it is open.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct RelayView {
    pub is_unlocked: bool,
    pub seconds_remaining: i32,
}

/// `PowerCtrlDto`: `success: false` means nothing was sent (relay locked).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PowerOutcome {
    pub success: bool,
    pub error_detail: String,
    pub device: Option<DeviceView>,
    pub relay: RelayView,
}

/// A finished (or cancelled) device scan.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanOutcome {
    pub devices: Vec<DeviceView>,
    pub cancelled: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ConnectionAction {
    Reconnect,
    Disconnect,
}

/// The operator's answer when a weekly send meets date overrides (PC: `ConflictChoice`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ConflictChoice {
    KeepOverrides,
    OverwriteExclude,
}

/// What a weekly send to devices answered.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum SendOutcome {
    /// Nothing was sent: these devices hold date overrides, so the operator must choose first.
    /// `devices`: `[{deviceId, lines: [{day, date, overrideId, title, value}]}]`.
    Conflict { devices: Value },
    /// `results`: `OperatingHoursWriteResultDto[]`.
    Sent { results: Value },
}

/// A date-override edit, as the PC's dialog makes it. `input` is `DateOverrideInput`'s JSON.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", tag = "op")]
pub enum OverrideEdit {
    Upsert { input: Value },
    Delete { id: String },
    SetEnabled { id: String, enabled: bool },
    /// 「지금 다시 확인」.
    Reconcile,
}

// ── Admin files and wallpaper (spec §3: 장치 파일 · 모션 파일 · 파일 관리 · 바탕화면) ─────────

/// One entry of a device's flat `GET_FILES` listing (`FileEntryDto`); `parent_index` points into
/// the same list (negative: root), so the phone rebuilds the tree like the PC's `FileTree`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileEntryView {
    pub is_directory: bool,
    pub parent_index: i32,
    pub size: i32,
    pub name: String,
    pub path: String,
}

/// A text file as `device_get_file` read it, judged by the same truncation check as on the PC.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FileText {
    pub content: String,
    /// The size the listing reports (looked up by the host, never taken from the phone).
    pub device_file_size: i32,
    pub received_bytes: i32,
    pub is_truncated: bool,
    /// Truncated or unreadable: the PC refuses to save such a file, and so does the phone.
    pub save_blocked: bool,
    /// `loaded | truncated | failed` (`fileOutcomeText.ts`).
    pub outcome: String,
    pub detail: String,
}

/// What a hash-guarded save came to.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum FileSaveOutcome {
    /// `SAVE_FILE` went out; `outcome` is `saved | failed | refusedTruncated`.
    Done {
        success: bool,
        outcome: String,
        detail: String,
    },
    /// The device's copy is no longer the one the phone read (a PC edit, another phone): nothing
    /// was sent. `current_hash` is [`crate::device_files::content_hash`] of the device's copy.
    Conflict { current_hash: String },
    /// The fresh read before the save was truncated or failed, so nothing was sent.
    Blocked { outcome: String },
}

/// `MotionPushDto`, as far as a phone needs it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MotionUploadOutcome {
    pub success: bool,
    pub cancelled: bool,
    /// The device's CRC32 matched what was sent.
    pub matched: bool,
    /// `pushOk`, `pushCrcMismatch`, `pushCancelled`, `pushGaveUp`, … (`motionResultText.ts`).
    pub outcome: String,
    pub detail: String,
    pub path: String,
    /// With outcome `pushNeedsChoice`: the PC's `MotionPushChoiceDto`, passed on as it is. Nothing was
    /// sent; the phone asks and uploads again with a [`MotionUploadStart`].
    pub choice: Option<serde_json::Value>,
}

/// `MotionPushStart`: what the person holding the phone decided about data the device already has. An
/// upload without one never resumes and never deletes anything.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MotionUploadStart {
    Resume,
    /// Names the partial it replaces, from `choice`.
    StartOver {
        held_total_bytes: u32,
        held_crc32: u32,
    },
}

/// Implemented by the app (and by [`crate::dev::SimHost`] for tests and the dev harness).
pub trait Host: Send + Sync + 'static {
    /// The Windows computer name, for the landing page.
    fn pc_name(&self) -> String;
    fn app_version(&self) -> String;
    fn state(&self) -> StateSnapshot;
    fn subscribe(&self) -> broadcast::Receiver<HostEvent>;
    /// The same queue is used by PC invokes and web requests.
    fn command_bus(&self) -> std::sync::Arc<crate::server::CommandBus>;
    /// One `MOTION_CTRL`, then a re-ping; the new status (`None`: no answer to the ping).
    /// The host must not echo this back as [`HostEvent::Pc`]; status changes it does publish.
    fn motion(
        &self,
        device_id: i32,
        action: MotionAction,
        actor: Actor,
    ) -> BoxFuture<'_, Result<Option<DeviceView>, CommandError>>;
    /// 전체 정지, same semantics as the PC's button.
    fn stop_all(&self, actor: Actor) -> BoxFuture<'_, Result<StopAllOutcome, CommandError>>;
    fn motion_files(
        &self,
        device_id: i32,
    ) -> BoxFuture<'_, Result<Vec<MotionFileView>, CommandError>>;

    // ── Admin. Every one runs the same Rust code path as the PC's command of that name. ──

    /// 점검: re-ping, versions and motors (`device_ping`, `device_get_version`,
    /// `device_get_motors`): `{device, pingMs, version: {firmwareVersion, protocolVersion,
    /// deviceKind, error}, motors: MotorDto[], motorsError}`.
    fn inspect(&self, device_id: i32) -> BoxFuture<'_, Result<Value, CommandError>>;
    /// `device_relay_unlock` (`Some(true)`) / `device_relay_lock` (`Some(false)`); `None` reads.
    fn relay(&self, device_id: i32, unlock: Option<bool>, actor: Actor) -> RelayView;
    /// `device_power_ctrl`: refused (nothing sent) unless the relay window is open.
    fn power(
        &self,
        device_id: i32,
        on: bool,
        actor: Actor,
    ) -> BoxFuture<'_, Result<PowerOutcome, CommandError>>;
    /// `device_scan`; progress goes out as [`HostEvent::Progress`] `scan`.
    fn scan(
        &self,
        start_id: i32,
        end_id: i32,
        actor: Actor,
    ) -> BoxFuture<'_, Result<ScanOutcome, CommandError>>;
    /// `device_scan_cancel`: whether a scan was running.
    fn scan_cancel(&self, actor: Actor) -> bool;
    /// 재연결 (same port, baud and mode as the last connect) / 연결 끊기.
    fn connection(
        &self,
        action: ConnectionAction,
        actor: Actor,
    ) -> BoxFuture<'_, Result<ConnectionView, CommandError>>;
    /// `ops_load_from_server`: `OperatingHoursLoadResultDto`.
    fn schedule_load(&self) -> BoxFuture<'_, Value>;
    /// `ops_push_to_server`: `OperatingHoursLoadResultDto`.
    fn schedule_save(&self, days: Vec<WeekDay>, actor: Actor) -> BoxFuture<'_, Value>;
    /// `ops_compare_device_range`: `OperatingHoursCompareResultDto[]`.
    fn schedule_compare(
        &self,
        days: Vec<WeekDay>,
        start_id: i32,
        end_id: i32,
    ) -> BoxFuture<'_, Result<Value, CommandError>>;
    /// The Operating Hours page's 「장치로 보내기」 with its date-override conflict question:
    /// `choice: None` answers [`SendOutcome::Conflict`] when overrides are in the way.
    fn schedule_send(
        &self,
        days: Vec<WeekDay>,
        start_id: i32,
        end_id: i32,
        choice: Option<ConflictChoice>,
        actor: Actor,
    ) -> BoxFuture<'_, Result<SendOutcome, CommandError>>;
    /// `date_override_list`: `DateOverrideSnapshot`.
    fn overrides(&self) -> Value;
    /// `date_override_upsert` / `_delete` / `_set_enabled` / `_reconcile_now`:
    /// `{id, error: MutationError | null}`.
    fn override_edit(&self, edit: OverrideEdit, actor: Actor) -> Value;
    /// Store/server settings without secrets: `{storeId, storeName, pcId, pcName, baseUrl,
    /// apiKeyPresent, syncEnabled, servicesRunning}`.
    fn store_status(&self) -> Value;
    /// `backend_connection_test`: `BackendConnectionTestReportDto`.
    fn store_test(&self, actor: Actor) -> BoxFuture<'_, Result<Value, CommandError>>;

    // ── Files (the PC's 파일 관리 / 모션 파일 tabs, same commands and safety checks) ──

    /// `device_get_files`.
    fn files(&self, device_id: i32) -> BoxFuture<'_, Result<Vec<FileEntryView>, CommandError>>;
    /// `device_get_files` (for the size) then `device_get_file`. A path that is not in the
    /// device's listing is [`CommandError::NotFound`].
    fn file_read(&self, device_id: i32, path: String)
        -> BoxFuture<'_, Result<FileText, CommandError>>;
    /// Reads the file again exactly like [`Self::file_read`]; only when that read is whole and its
    /// [`crate::device_files::content_hash`] is `expected_hash` does `device_save_file` run (with
    /// the save token that read earned).
    fn file_save(
        &self,
        device_id: i32,
        path: String,
        content: String,
        expected_hash: String,
        actor: Actor,
    ) -> BoxFuture<'_, Result<FileSaveOutcome, CommandError>>;
    /// A motion file transfer (pull or push, PC or phone) is running right now.
    fn transfer_active(&self) -> bool;
    /// `device_push_motion_file` to `path` (`Motion/<name>`); progress goes out as
    /// [`HostEvent::Transfer`].
    fn motion_upload(
        &self,
        device_id: i32,
        path: String,
        bytes: Vec<u8>,
        start: Option<MotionUploadStart>,
        actor: Actor,
    ) -> BoxFuture<'_, Result<MotionUploadOutcome, CommandError>>;
    /// `device_cancel_motion_transfer`: whether a transfer was running.
    fn motion_cancel(&self, actor: Actor) -> bool;

    // ── 바탕화면 (`WallpaperService`; errors are the `WALLPAPER_…: detail` text) ──

    /// [`crate::device_files::wallpaper_json`] of the current status.
    fn wallpaper(&self) -> BoxFuture<'_, Result<Value, String>>;
    /// `collage::compose` of the photos (cell order) at the monitor's size, then the same apply
    /// as the 10-minute QR upload (`set_collage`, the PC's toast with Undo). Answers the status.
    fn wallpaper_apply(
        &self,
        photos: Vec<(Bytes, acc_wallpaper::collage::Crop)>,
        actor: Actor,
    ) -> BoxFuture<'_, Result<Value, String>>;
    /// `wallpaper_set_fit_mode`.
    fn wallpaper_fit(
        &self,
        fit: acc_wallpaper::FitMode,
        actor: Actor,
    ) -> BoxFuture<'_, Result<Value, String>>;
    /// `wallpaper_restore_previous`.
    fn wallpaper_restore(&self, actor: Actor) -> BoxFuture<'_, Result<Value, String>>;
}
