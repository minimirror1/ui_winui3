//! Simulated devices for the standalone development harness and integration tests.
//!
//! The admin half mirrors the PC's rules where a phone can see them: the relay needs a 15 s
//! unlock window before a power command, a weekly send that meets a date override asks first, and
//! date-override edits are refused with the engine's codes (`invalidHours`, `invalidDates`,
//! `overlap`, `notFound`).
use crate::host::*;
use chrono::{Datelike, Duration as Days, NaiveDate, Utc};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tokio::sync::broadcast;

use acc_wallpaper::{Desktop, DesktopState, Monitor, WallpaperService};

use crate::device_files::{content_hash, wallpaper_json};

/// The relay window `device_relay_unlock` opens (`acc_protocol::relay`).
const RELAY_WINDOW: Duration = Duration::from_secs(15);

struct Admin {
    /// The server's week (what `ops_load_from_server` would answer).
    server: Vec<WeekDay>,
    /// What each device last stored (`MT_SC.TXT`).
    stored: HashMap<i32, Vec<WeekDay>>,
    overrides: Vec<Value>,
    relay: HashMap<i32, Instant>,
    next_id: u32,
}

/// What a simulated `GET_FILE` carries at most: longer files read back truncated, like the
/// firmware's fixed content buffer, so the phone's save-blocked path can be seen.
pub const SIM_CONTENT_MAX: usize = 4000;
/// Bytes per simulated `CMD_WRITE_FILE_CHUNK`.
const SIM_CHUNK: usize = 4000;

/// The device's files: path → bytes (a directory is implied by its files).
type DeviceFiles = BTreeMap<String, Vec<u8>>;

/// An upload a cancel cut off: what the device still holds, and of what.
struct SimPartial {
    path: String,
    file: Vec<u8>,
    held: usize,
}

/// Which file a partial is part of. The real one is the CRC32 of the file; the phone only passes it
/// back.
fn sim_crc32(file: &[u8]) -> u32 {
    file.iter()
        .fold(0x811C_9DC5, |hash, byte| (hash ^ u32::from(*byte)).wrapping_mul(0x0100_0193))
}

fn seed_files() -> DeviceFiles {
    let mt_sc: String = (0..7)
        .map(|day| if day == 6 { "10:00,22:00,0\r\n" } else { "10:00,22:00,1\r\n" })
        .collect();
    BTreeMap::from([
        ("Setting/MT_SC.TXT".to_owned(), mt_sc.into_bytes()),
        (
            "Setting/MT_ST.TXT".to_owned(),
            b"AC2,2.5,CCW,1200\r\nDXL2,4.7,CW,9000,715,3,2283,2053,1928,1\r\n".to_vec(),
        ),
        ("Setting/NAME.TXT".to_owned(), b"Device\r\n".to_vec()),
        (
            "Media/LOG.TXT".to_owned(),
            "line of log text\r\n".repeat(300).into_bytes(),
        ),
        ("Motion/demo.bin".to_owned(), vec![7; 1024]),
    ])
}

/// The flat `GET_FILES` listing of `files`: every folder before its contents, `parent_index` into
/// the same list.
fn listing(files: &DeviceFiles) -> Vec<FileEntryView> {
    let mut entries: Vec<FileEntryView> = Vec::new();
    let mut index: HashMap<String, i32> = HashMap::new();
    for (path, bytes) in files {
        let parts: Vec<&str> = path.split('/').collect();
        let mut parent = -1;
        for depth in 1..parts.len() {
            let folder = parts[..depth].join("/");
            parent = *index.entry(folder.clone()).or_insert_with(|| {
                entries.push(FileEntryView {
                    is_directory: true,
                    parent_index: parent,
                    size: 0,
                    name: parts[depth - 1].to_owned(),
                    path: folder,
                });
                entries.len() as i32 - 1
            });
        }
        entries.push(FileEntryView {
            is_directory: false,
            parent_index: parent,
            size: bytes.len() as i32,
            name: parts[parts.len() - 1].to_owned(),
            path: path.clone(),
        });
    }
    entries
}

/// LF or CRLF → CRLF (`firmware::normalize_line_endings_for_device`).
fn crlf(text: &str) -> String {
    text.replace("\r\n", "\n").replace('\n', "\r\n")
}

/// Stands in for the Windows desktop: "applying" records the path and style in a JSON file. Works
/// on every OS (unlike `acc_wallpaper`'s own simulation, which is not built into Windows releases).
#[derive(Debug, Clone)]
pub struct RecordingDesktop {
    record: PathBuf,
    monitor: Monitor,
}

impl RecordingDesktop {
    pub fn new(dir: &Path, monitor: Monitor) -> Self {
        Self {
            record: dir.join("simulated-desktop.json"),
            monitor,
        }
    }
}

impl Desktop for RecordingDesktop {
    fn supported(&self) -> bool {
        true
    }
    fn policy_locked(&self) -> bool {
        false
    }
    fn primary_monitor(&self) -> Monitor {
        self.monitor
    }
    fn read(&self) -> std::io::Result<DesktopState> {
        match std::fs::read(&self.record) {
            Ok(bytes) => serde_json::from_slice(&bytes).map_err(std::io::Error::other),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(DesktopState::default()),
            Err(error) => Err(error),
        }
    }
    fn apply(&self, state: &DesktopState) -> std::io::Result<()> {
        if let Some(dir) = self.record.parent() {
            std::fs::create_dir_all(dir)?;
        }
        std::fs::write(&self.record, serde_json::to_vec(state).map_err(std::io::Error::other)?)
    }
    fn cached_picture(&self) -> Option<PathBuf> {
        None
    }
}

/// The simulated PC's wallpaper folder and monitor.
struct SimWallpaper {
    dir: PathBuf,
    monitor: Monitor,
    /// One call at a time, like the app's `with_service`.
    one_at_a_time: Mutex<()>,
}

impl SimWallpaper {
    fn run<T>(&self, action: impl FnOnce(&WallpaperService<RecordingDesktop>) -> T) -> T {
        let _guard = self.one_at_a_time.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        action(&WallpaperService::new(
            self.dir.clone(),
            RecordingDesktop::new(&self.dir, self.monitor),
        ))
    }
}

pub struct SimHost {
    state: Mutex<StateSnapshot>,
    events: broadcast::Sender<HostEvent>,
    bus: std::sync::Arc<crate::server::CommandBus>,
    stop: tokio::sync::Mutex<()>,
    admin: Mutex<Admin>,
    scan_cancel: AtomicBool,
    /// Wall-clock delay per scanned id, so a test or the harness can watch progress.
    pub scan_step: Duration,
    files: Mutex<HashMap<i32, DeviceFiles>>,
    partials: Mutex<HashMap<i32, SimPartial>>,
    transfer_active: AtomicBool,
    transfer_cancel: AtomicBool,
    /// Wall-clock delay per motion file chunk.
    pub transfer_step: Duration,
    wallpaper: std::sync::Arc<SimWallpaper>,
}

fn week(open: u16, close: u16) -> Vec<WeekDay> {
    DAYS.iter()
        .map(|day| WeekDay {
            day_of_week: (*day).into(),
            open_minutes: if *day == "SUN" { 0 } else { open },
            close_minutes: if *day == "SUN" { 0 } else { close },
        })
        .collect()
}

fn valid_days(days: &[WeekDay]) -> bool {
    days.len() == 7
        && DAYS.iter().all(|day| days.iter().any(|d| d.day_of_week == *day))
        && days.iter().all(|d| {
            (d.open_minutes == 0 && d.close_minutes == 0)
                || (d.open_minutes < d.close_minutes && d.close_minutes <= 23 * 60 + 59)
        })
}

fn date_of(value: &Value) -> Option<NaiveDate> {
    value.as_str()?.parse().ok()
}

fn in_scope(scope: &Value, id: i32) -> bool {
    let listed = scope["deviceIds"]
        .as_array()
        .is_some_and(|ids| ids.iter().any(|v| v.as_i64() == Some(i64::from(id))));
    match scope["type"].as_str() {
        Some("include") => listed,
        Some("exclude") => !listed,
        _ => true,
    }
}
impl Default for SimHost {
    fn default() -> Self {
        Self {
            state: Mutex::new(StateSnapshot {
                connection: ConnectionView {
                    connected: true,
                    virtual_mode: true,
                },
                devices: (1..=3)
                    .map(|id| DeviceView {
                        id,
                        name: format!("Device {id}"),
                        saved_name: None,
                        is_connected: id != 3,
                        motion_state: if id == 1 { "Playing" } else { "Paused" }.into(),
                        card_status: "Ready".into(),
                        has_error: false,
                        power_status: "ON".into(),
                        motion_current_time_ms: 42000,
                        motion_total_time_ms: 190000,
                        motion_progress: 42.0 / 190.0,
                        motion_data_count: Some(1),
                        status_message: String::new(),
                        last_response_at: None,
                        ping_total: 200,
                        ping_ok: 197,
                        consecutive_ping_misses: if id == 3 { 3 } else { 0 },
                        ping_miss_threshold: 3,
                    })
                    .collect(),
            }),
            events: broadcast::channel(256).0,
            bus: Default::default(),
            stop: Default::default(),
            admin: Mutex::new(Admin {
                server: week(600, 1320),
                stored: (1..=3).map(|id| (id, week(600, 1320))).collect(),
                overrides: Vec::new(),
                relay: HashMap::new(),
                next_id: 1,
            }),
            scan_cancel: AtomicBool::new(false),
            scan_step: Duration::from_millis(5),
            files: Mutex::new((1..=3).map(|id| (id, seed_files())).collect()),
            partials: Mutex::default(),
            transfer_active: AtomicBool::new(false),
            transfer_cancel: AtomicBool::new(false),
            transfer_step: Duration::from_millis(5),
            wallpaper: std::sync::Arc::new(SimWallpaper {
                dir: Self::scratch_dir(),
                monitor: acc_wallpaper::platform::FALLBACK_MONITOR,
                one_at_a_time: Mutex::new(()),
            }),
        }
    }
}

impl SimHost {
    /// A simulated PC whose wallpaper lives in `dir` on a `monitor`-sized desktop.
    pub fn with_wallpaper(dir: PathBuf, monitor: Monitor) -> Self {
        Self {
            wallpaper: std::sync::Arc::new(SimWallpaper {
                dir,
                monitor,
                one_at_a_time: Mutex::new(()),
            }),
            ..Self::default()
        }
    }

    /// A fresh folder name under the temp dir; nothing is created until a wallpaper is applied.
    fn scratch_dir() -> PathBuf {
        static NEXT: AtomicU64 = AtomicU64::new(0);
        std::env::temp_dir().join(format!(
            "acc-lan-web-sim-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ))
    }

    /// Where the simulated desktop records what was applied.
    pub fn wallpaper_dir(&self) -> &Path {
        &self.wallpaper.dir
    }

    /// The device's copy of `path` changed behind the phone's back (an edit on the PC).
    pub fn pc_edit_file(&self, id: i32, path: &str, content: &str) {
        if let Some(files) = self.files.lock().unwrap().get_mut(&id) {
            files.insert(path.to_owned(), content.as_bytes().to_vec());
        }
    }

    /// The device's bytes of `path`, if any.
    pub fn device_file(&self, id: i32, path: &str) -> Option<Vec<u8>> {
        self.files.lock().unwrap().get(&id)?.get(path).cloned()
    }

    /// A transfer started on the PC (or ended), as `MotionTransferControl` would report it.
    pub fn set_pc_transfer(&self, active: bool) {
        self.transfer_active.store(active, Ordering::SeqCst);
    }

    /// The PC's `motion_resume::plan`: the offset to send from, or the question to ask first.
    fn motion_upload_start(
        &self,
        id: i32,
        path: &str,
        bytes: &[u8],
        start: Option<MotionUploadStart>,
    ) -> Result<usize, Value> {
        let mut partials = self.partials.lock().unwrap();
        let held = partials.get(&id);
        let (held_bytes, held_total, held_crc32) =
            held.map_or((0, 0, 0), |p| (p.held, p.file.len() as u32, sim_crc32(&p.file)));
        let state = if self.device_file(id, path).is_some_and(|stored| stored == bytes) {
            "alreadyStored"
        } else {
            match held {
                None if start == Some(MotionUploadStart::Resume) => "nothingHeld",
                None => return Ok(0),
                Some(p) if p.path == path && p.file == bytes => "resumable",
                Some(_) => "otherPartial",
            }
        };
        let agreed = MotionUploadStart::StartOver { held_total_bytes: held_total, held_crc32 };
        if start == Some(MotionUploadStart::Resume) && state == "resumable" {
            return Ok(held_bytes);
        }
        if start == Some(agreed) {
            partials.remove(&id);
            return Ok(0);
        }
        Err(json!({"state": state, "heldBytes": held_bytes, "totalBytes": bytes.len(),
            "heldTotalBytes": held_total, "heldCrc32": held_crc32}))
    }

    /// `device_get_files` + `device_get_file` on the simulated card.
    fn read_text(&self, id: i32, path: &str) -> Result<FileText, CommandError> {
        self.connected(id)?;
        let files = self.files.lock().unwrap();
        let bytes = files.get(&id).and_then(|f| f.get(path)).ok_or(CommandError::NotFound)?;
        let received = bytes.len().min(SIM_CONTENT_MAX);
        let truncated = received < bytes.len();
        Ok(FileText {
            content: String::from_utf8_lossy(&bytes[..received]).into_owned(),
            device_file_size: bytes.len() as i32,
            received_bytes: received as i32,
            is_truncated: truncated,
            save_blocked: truncated,
            outcome: if truncated { "truncated" } else { "loaded" }.into(),
            detail: String::new(),
        })
    }

    /// The device lines date overrides own this week: `[{deviceId, lines: [...]}]` for `ids`.
    fn override_lines(admin: &Admin, ids: &[i32]) -> Vec<Value> {
        let today = Utc::now().date_naive();
        ids.iter()
            .filter_map(|&id| {
                let lines: Vec<Value> = (0..7)
                    .map(|offset| today + Days::days(offset))
                    .filter_map(|date| {
                        let o = admin.overrides.iter().find(|o| {
                            o["enabled"] == true
                                && in_scope(&o["scope"], id)
                                && !o["conflictExclusions"].as_array().is_some_and(|list| {
                                    list.iter().any(|e| e["deviceId"] == id)
                                })
                                && date_of(&o["dateFrom"]).is_some_and(|from| from <= date)
                                && date_of(&o["dateTo"]).is_some_and(|to| date <= to)
                        })?;
                        let closed = o["kind"]["type"] == "closed";
                        Some(json!({
                            "day": DAYS[date.weekday().num_days_from_monday() as usize],
                            "date": date.to_string(), "overrideId": o["id"], "title": o["title"],
                            "value": {"closed": closed,
                                "openMinutes": if closed { json!(0) } else { o["kind"]["openMinutes"].clone() },
                                "closeMinutes": if closed { json!(0) } else { o["kind"]["closeMinutes"].clone() }},
                        }))
                    })
                    .collect();
                (!lines.is_empty()).then(|| json!({"deviceId": id, "lines": lines}))
            })
            .collect()
    }

    fn ids(&self, start: i32, end: i32) -> Vec<i32> {
        let (start, end) = (start.min(end), start.max(end));
        self.state()
            .devices
            .iter()
            .map(|d| d.id)
            .filter(|id| (start..=end).contains(id))
            .collect()
    }

    fn connected(&self, id: i32) -> Result<DeviceView, CommandError> {
        let device = self
            .state()
            .devices
            .into_iter()
            .find(|d| d.id == id)
            .ok_or(CommandError::NotFound)?;
        if !device.is_connected {
            return Err(CommandError::Device("timeout".into()));
        }
        Ok(device)
    }

    fn relay_view(admin: &Admin, id: i32) -> RelayView {
        let left = admin
            .relay
            .get(&id)
            .map(|until| until.saturating_duration_since(Instant::now()))
            .unwrap_or_default();
        RelayView {
            is_unlocked: !left.is_zero(),
            seconds_remaining: left.as_secs_f64().ceil() as i32,
        }
    }
}
impl Host for SimHost {
    fn pc_name(&self) -> String {
        "ACC2 development".into()
    }
    fn app_version(&self) -> String {
        env!("CARGO_PKG_VERSION").into()
    }
    fn state(&self) -> StateSnapshot {
        self.state.lock().unwrap().clone()
    }
    fn command_bus(&self) -> std::sync::Arc<crate::server::CommandBus> {
        self.bus.clone()
    }
    fn subscribe(&self) -> broadcast::Receiver<HostEvent> {
        self.events.subscribe()
    }
    fn motion(
        &self,
        id: i32,
        action: MotionAction,
        _actor: Actor,
    ) -> BoxFuture<'_, Result<Option<DeviceView>, CommandError>> {
        Box::pin(async move {
            let mut state = self.state.lock().unwrap();
            let d = state
                .devices
                .iter_mut()
                .find(|d| d.id == id)
                .ok_or(CommandError::NotFound)?;
            if !d.is_connected {
                return Err(CommandError::Device("offline".into()));
            }
            match action {
                MotionAction::Play | MotionAction::Repeat => d.motion_state = "Playing".into(),
                MotionAction::Pause => d.motion_state = "Paused".into(),
                MotionAction::Stop => {
                    d.motion_state = "Stopped".into();
                    d.motion_current_time_ms = 0;
                }
                MotionAction::Seek { seconds } => {
                    d.motion_current_time_ms = (seconds * 1000.0) as i64
                }
            }
            d.motion_progress =
                (d.motion_current_time_ms as f64 / d.motion_total_time_ms as f64).clamp(0.0, 1.0);
            let d = d.clone();
            let _ = self.events.send(HostEvent::Device(d.clone()));
            Ok(Some(d))
        })
    }
    fn stop_all(&self, actor: Actor) -> BoxFuture<'_, Result<StopAllOutcome, CommandError>> {
        Box::pin(async move {
            let hold = self
                .bus
                .hold_for_stop_all(self.state().devices.iter().map(|d| d.id), &actor);
            let _stop = self.stop.lock().await;
            let mut outcome = StopAllOutcome::default();
            for &(id, ref queue) in &hold.devices {
                let _turn = queue.lock().await;
                if self
                    .motion(id, MotionAction::Stop, actor.clone())
                    .await
                    .is_ok()
                {
                    outcome.succeeded.push(id);
                } else {
                    outcome.failed.push(id);
                }
            }
            Ok(outcome)
        })
    }
    fn motion_files(&self, id: i32) -> BoxFuture<'_, Result<Vec<MotionFileView>, CommandError>> {
        Box::pin(async move {
            if !self.state().devices.iter().any(|d| d.id == id) {
                return Err(CommandError::NotFound);
            }
            let files = self.files.lock().unwrap();
            Ok(files
                .get(&id)
                .into_iter()
                .flatten()
                .filter_map(|(path, bytes)| {
                    let name = path.strip_prefix(crate::device_files::MOTION_DIR)?;
                    Some(MotionFileView {
                        name: name.to_owned(),
                        path: path.clone(),
                        size: bytes.len() as i64,
                    })
                })
                .collect())
        })
    }

    fn inspect(&self, id: i32) -> BoxFuture<'_, Result<Value, CommandError>> {
        Box::pin(async move {
            let device = self.connected(id)?;
            Ok(json!({
                "device": device, "pingMs": 38,
                "version": {"firmwareVersion": "2.4.1.0", "protocolVersion": "1.0.0.0", "deviceKind": 1, "error": null},
                "motors": (1..=4).map(|m| json!({"id": m, "displayId": format!("M{m}"), "motorType": "Servo",
                    "status": "Ready", "isError": false, "position": 512.0 * f64::from(m) / 4.0})).collect::<Vec<_>>(),
                "motorsError": null,
            }))
        })
    }
    fn relay(&self, id: i32, unlock: Option<bool>, _actor: Actor) -> RelayView {
        let mut admin = self.admin.lock().unwrap();
        match unlock {
            Some(true) => {
                admin.relay.insert(id, Instant::now() + RELAY_WINDOW);
            }
            Some(false) => {
                admin.relay.remove(&id);
            }
            None => {}
        }
        Self::relay_view(&admin, id)
    }
    fn power(
        &self,
        id: i32,
        on: bool,
        _actor: Actor,
    ) -> BoxFuture<'_, Result<PowerOutcome, CommandError>> {
        Box::pin(async move {
            let relay = Self::relay_view(&self.admin.lock().unwrap(), id);
            if !relay.is_unlocked {
                return Ok(PowerOutcome {
                    success: false,
                    error_detail: "Relay is not unlocked.".into(),
                    device: None,
                    relay,
                });
            }
            self.connected(id)?;
            let device = {
                let mut state = self.state.lock().unwrap();
                let d = state.devices.iter_mut().find(|d| d.id == id).ok_or(CommandError::NotFound)?;
                d.power_status = if on { "ON" } else { "OFF" }.into();
                d.clone()
            };
            let _ = self.events.send(HostEvent::Device(device.clone()));
            Ok(PowerOutcome {
                success: true,
                error_detail: String::new(),
                device: Some(device),
                relay: self.relay(id, Some(true), _actor),
            })
        })
    }
    fn scan(
        &self,
        start: i32,
        end: i32,
        _actor: Actor,
    ) -> BoxFuture<'_, Result<ScanOutcome, CommandError>> {
        Box::pin(async move {
            if !(1..=254).contains(&start) || !(1..=254).contains(&end) {
                return Err(CommandError::Device("Device id must be 1..=254.".into()));
            }
            self.scan_cancel.store(false, Ordering::SeqCst);
            let total = (end - start + 1).max(0);
            let known = self.state().devices;
            let mut found = Vec::new();
            for (step, id) in (start..=end).enumerate() {
                if self.scan_cancel.swap(false, Ordering::SeqCst) {
                    return Ok(ScanOutcome { devices: found, cancelled: true });
                }
                tokio::time::sleep(self.scan_step).await;
                if let Some(d) = known.iter().find(|d| d.id == id && d.is_connected) {
                    found.push(d.clone());
                }
                let _ = self.events.send(HostEvent::Progress { kind: "scan", done: step as i32 + 1, total });
            }
            // Like `device_scan`: a finished scan replaces the roster (offline devices drop out).
            self.state.lock().unwrap().devices = found.clone();
            let _ = self.events.send(HostEvent::Devices(found.clone()));
            Ok(ScanOutcome { devices: found, cancelled: false })
        })
    }
    fn scan_cancel(&self, _actor: Actor) -> bool {
        !self.scan_cancel.swap(true, Ordering::SeqCst)
    }
    fn connection(
        &self,
        action: ConnectionAction,
        _actor: Actor,
    ) -> BoxFuture<'_, Result<ConnectionView, CommandError>> {
        Box::pin(async move {
            let view = {
                let mut state = self.state.lock().unwrap();
                state.connection.connected = action == ConnectionAction::Reconnect;
                state.connection
            };
            let _ = self.events.send(HostEvent::Connection(view));
            Ok(view)
        })
    }
    fn schedule_load(&self) -> BoxFuture<'_, Value> {
        Box::pin(async move {
            let days = self.admin.lock().unwrap().server.clone();
            json!({"success": true, "fromCache": false, "message": "Loaded operating hours from server.", "code": null,
                "schedule": {"storeId": "dev-store", "storeName": "Dev store", "timezone": "Asia/Seoul", "modifiedAt": null, "days": days, "checksum": 0}})
        })
    }
    fn schedule_save(&self, days: Vec<WeekDay>, _actor: Actor) -> BoxFuture<'_, Value> {
        Box::pin(async move {
            if !valid_days(&days) {
                return json!({"success": false, "fromCache": false, "code": "invalid_days", "message": "Invalid days.", "schedule": null});
            }
            self.admin.lock().unwrap().server = days;
            self.schedule_load().await
        })
    }
    fn schedule_compare(
        &self,
        days: Vec<WeekDay>,
        start: i32,
        end: i32,
    ) -> BoxFuture<'_, Result<Value, CommandError>> {
        Box::pin(async move {
            let admin = self.admin.lock().unwrap();
            let results: Vec<Value> = self.ids(start, end).into_iter().map(|id| {
                if self.connected(id).is_err() {
                    return json!({"deviceId": id, "status": "error", "days": [], "message": "timeout"});
                }
                let stored = admin.stored.get(&id).cloned().unwrap_or_default();
                let rows: Vec<Value> = days.iter().map(|day| {
                    let device = stored.iter().find(|d| d.day_of_week == day.day_of_week);
                    let diff = device != Some(day);
                    json!({"dayOfWeek": day.day_of_week, "hasDeviceData": device.is_some(), "isDiff": diff,
                        "serverOpenMinutes": day.open_minutes, "serverCloseMinutes": day.close_minutes,
                        "serverIsClosed": day.open_minutes == 0 && day.close_minutes == 0,
                        "deviceOpenMinutes": device.map_or(0, |d| d.open_minutes), "deviceCloseMinutes": device.map_or(0, |d| d.close_minutes),
                        "deviceIsClosed": device.is_some_and(|d| d.open_minutes == 0 && d.close_minutes == 0), "diffFields": []})
                }).collect();
                let status = if rows.iter().any(|r| r["isDiff"] == true) { "diff" } else { "match" };
                json!({"deviceId": id, "status": status, "days": rows, "message": "OK"})
            }).collect();
            Ok(Value::Array(results))
        })
    }
    fn schedule_send(
        &self,
        days: Vec<WeekDay>,
        start: i32,
        end: i32,
        choice: Option<ConflictChoice>,
        actor: Actor,
    ) -> BoxFuture<'_, Result<SendOutcome, CommandError>> {
        Box::pin(async move {
            if !valid_days(&days) {
                return Err(CommandError::Device("Operating hours must cover all seven days.".into()));
            }
            if !self.state().connection.connected {
                return Err(CommandError::NotConnected);
            }
            let ids = self.ids(start, end);
            let conflicts = Self::override_lines(&self.admin.lock().unwrap(), &ids);
            if !conflicts.is_empty() && choice.is_none() {
                return Ok(SendOutcome::Conflict { devices: Value::Array(conflicts) });
            }
            let mut results = Vec::new();
            for (step, id) in ids.iter().enumerate() {
                let ok = self.connected(*id).is_ok();
                let mut admin = self.admin.lock().unwrap();
                if ok {
                    let mut sent = days.clone();
                    if choice == Some(ConflictChoice::KeepOverrides) {
                        // The device keeps its override lines; the rest is the weekly schedule.
                        for conflict in conflicts.iter().filter(|c| c["deviceId"] == *id) {
                            for line in conflict["lines"].as_array().into_iter().flatten() {
                                if let Some(day) = sent.iter_mut().find(|d| line["day"] == d.day_of_week.as_str()) {
                                    day.open_minutes = line["value"]["openMinutes"].as_u64().unwrap_or(0) as u16;
                                    day.close_minutes = line["value"]["closeMinutes"].as_u64().unwrap_or(0) as u16;
                                }
                            }
                        }
                    }
                    admin.stored.insert(*id, sent);
                    if choice == Some(ConflictChoice::OverwriteExclude) && conflicts.iter().any(|c| c["deviceId"] == *id) {
                        for o in admin.overrides.iter_mut() {
                            if in_scope(&o["scope"], *id) {
                                if let Some(list) = o["conflictExclusions"].as_array_mut() {
                                    list.push(json!({"deviceId": id, "at": Utc::now(), "actor": actor.session_key()}));
                                }
                            }
                        }
                    }
                }
                results.push(json!({"deviceId": id, "success": ok, "checksum": 0, "message": if ok { "OK" } else { "timeout" }}));
                let _ = self.events.send(HostEvent::Progress { kind: "send", done: step as i32 + 1, total: ids.len() as i32 });
            }
            Ok(SendOutcome::Sent { results: Value::Array(results) })
        })
    }
    fn overrides(&self) -> Value {
        let admin = self.admin.lock().unwrap();
        let ids: Vec<i32> = self.state().devices.iter().map(|d| d.id).collect();
        let lines: Vec<Value> = Self::override_lines(&admin, &ids)
            .into_iter()
            .flat_map(|device| {
                let id = device["deviceId"].clone();
                device["lines"].as_array().cloned().unwrap_or_default().into_iter().map(move |line| {
                    json!({"deviceId": id, "day": line["day"], "desired": line["value"], "converged": true,
                        "desiredSource": {"type": "override", "id": line["overrideId"], "date": line["date"]}})
                })
            })
            .collect();
        json!({"overrides": admin.overrides, "lineView": lines, "jobs": [], "devices": ids,
            "today": Utc::now().date_naive(), "timeZoneId": "Asia/Seoul", "workerRunning": false})
    }
    fn override_edit(&self, edit: OverrideEdit, actor: Actor) -> Value {
        let mut admin = self.admin.lock().unwrap();
        let refuse = |code: &str| json!({"id": null, "error": {"code": code}});
        match edit {
            OverrideEdit::Reconcile => json!({"id": null, "error": null}),
            OverrideEdit::Delete { id } => {
                let before = admin.overrides.len();
                admin.overrides.retain(|o| o["id"] != id.as_str());
                if admin.overrides.len() == before { refuse("notFound") } else { json!({"id": id, "error": null}) }
            }
            OverrideEdit::SetEnabled { id, enabled } => match admin.overrides.iter_mut().find(|o| o["id"] == id.as_str()) {
                Some(o) => {
                    o["enabled"] = json!(enabled);
                    json!({"id": id, "error": null})
                }
                None => refuse("notFound"),
            },
            OverrideEdit::Upsert { mut input } => {
                let (Some(from), Some(to)) = (date_of(&input["dateFrom"]), date_of(&input["dateTo"])) else {
                    return refuse("invalidDates");
                };
                if to < from {
                    return refuse("invalidDates");
                }
                if input["kind"]["type"] == "hours" {
                    let open = input["kind"]["openMinutes"].as_u64().unwrap_or(0);
                    let close = input["kind"]["closeMinutes"].as_u64().unwrap_or(0);
                    if open >= close || close > 23 * 60 + 59 {
                        return refuse("invalidHours");
                    }
                } else if input["kind"]["type"] != "closed" {
                    return refuse("invalidHours");
                }
                let id = match input["id"].as_str() {
                    Some(id) if admin.overrides.iter().any(|o| o["id"] == id) => id.to_owned(),
                    Some(_) => return refuse("notFound"),
                    None => {
                        admin.next_id += 1;
                        format!("ovr-{}", admin.next_id)
                    }
                };
                if input["enabled"] != false {
                    if let Some(other) = admin.overrides.iter().find(|o| {
                        o["id"] != id.as_str() && o["enabled"] == true
                            && date_of(&o["dateFrom"]).is_some_and(|f| f <= to)
                            && date_of(&o["dateTo"]).is_some_and(|t| from <= t)
                    }) {
                        return json!({"id": null, "error": {"code": "overlap", "title": other["title"]}});
                    }
                }
                input["id"] = json!(id);
                input["enabled"] = json!(input["enabled"] != false);
                input["actor"] = json!(actor.session_key());
                input["updatedAt"] = json!(Utc::now());
                let existing = admin.overrides.iter_mut().find(|o| o["id"] == id.as_str());
                match existing {
                    Some(o) => {
                        input["conflictExclusions"] = o["conflictExclusions"].clone();
                        input["createdAt"] = o["createdAt"].clone();
                        *o = input;
                    }
                    None => {
                        input["conflictExclusions"] = json!([]);
                        input["createdAt"] = json!(Utc::now());
                        admin.overrides.push(input);
                    }
                }
                json!({"id": id, "error": null})
            }
        }
    }
    fn store_status(&self) -> Value {
        json!({"storeId": "dev-store", "storeName": "Dev store", "pcId": "dev-pc", "pcName": self.pc_name(),
            "baseUrl": "http://localhost", "apiKeyPresent": true, "syncEnabled": true, "servicesRunning": false})
    }
    fn store_test(&self, _actor: Actor) -> BoxFuture<'_, Result<Value, CommandError>> {
        Box::pin(async move {
            Ok(json!({"overall": "pass", "totalMs": 42, "steps": [
                {"id": "baseUrl", "status": "pass", "elapsedMs": 1},
                {"id": "storeLookup", "status": "pass", "elapsedMs": 41}]}))
        })
    }

    fn files(&self, id: i32) -> BoxFuture<'_, Result<Vec<FileEntryView>, CommandError>> {
        Box::pin(async move {
            self.connected(id)?;
            let files = self.files.lock().unwrap();
            Ok(files.get(&id).map(listing).unwrap_or_default())
        })
    }
    fn file_read(&self, id: i32, path: String) -> BoxFuture<'_, Result<FileText, CommandError>> {
        Box::pin(async move { self.read_text(id, &path) })
    }
    fn file_save(
        &self,
        id: i32,
        path: String,
        content: String,
        expected_hash: String,
        _actor: Actor,
    ) -> BoxFuture<'_, Result<FileSaveOutcome, CommandError>> {
        Box::pin(async move {
            let fresh = self.read_text(id, &path)?;
            if fresh.save_blocked {
                return Ok(FileSaveOutcome::Blocked { outcome: fresh.outcome });
            }
            let current_hash = content_hash(&fresh.content);
            if current_hash != expected_hash {
                return Ok(FileSaveOutcome::Conflict { current_hash });
            }
            let content = crlf(&content);
            if content.len() >= SIM_CONTENT_MAX {
                return Ok(FileSaveOutcome::Done {
                    success: false,
                    outcome: "failed".into(),
                    detail: "file content exceeds the supported limit.".into(),
                });
            }
            self.pc_edit_file(id, &path, &content);
            Ok(FileSaveOutcome::Done { success: true, outcome: "saved".into(), detail: String::new() })
        })
    }
    fn transfer_active(&self) -> bool {
        self.transfer_active.load(Ordering::SeqCst)
    }
    fn motion_upload(
        &self,
        id: i32,
        path: String,
        bytes: Vec<u8>,
        start: Option<MotionUploadStart>,
        _actor: Actor,
    ) -> BoxFuture<'_, Result<MotionUploadOutcome, CommandError>> {
        Box::pin(async move {
            let outcome = |success: bool, cancelled: bool, code: &str, detail: &str| MotionUploadOutcome {
                success, cancelled, matched: success, outcome: code.into(), detail: detail.into(), path: path.clone(), choice: None,
            };
            let name = path.strip_prefix(crate::device_files::MOTION_DIR).unwrap_or_default();
            if bytes.len() > crate::device_files::MAX_MOTION_BYTES || crate::device_files::motion_path(name).as_deref() != Some(path.as_str()) {
                return Ok(outcome(false, false, "pushValidationFailed", "invalid"));
            }
            if self.connected(id).is_err() {
                return Ok(outcome(false, false, "pushGaveUp", "no answer"));
            }
            let resumed_at = match self.motion_upload_start(id, &path, &bytes, start) {
                Ok(offset) => offset,
                Err(choice) => {
                    return Ok(MotionUploadOutcome {
                        choice: Some(choice),
                        ..outcome(false, false, "pushNeedsChoice", "")
                    })
                }
            };
            self.transfer_cancel.store(false, Ordering::SeqCst);
            self.transfer_active.store(true, Ordering::SeqCst);
            let total = bytes.len() as u32;
            let send = |done: u32| {
                let _ = self.events.send(HostEvent::Transfer { device_id: id, path: path.clone(), done, total: Some(total) });
            };
            let mut done = resumed_at as u32;
            send(done);
            for chunk in bytes[resumed_at..].chunks(SIM_CHUNK) {
                if self.transfer_cancel.swap(false, Ordering::SeqCst) {
                    let held = done as usize;
                    let kept = held > 0;
                    if kept {
                        let partial = SimPartial { path: path.clone(), file: bytes, held };
                        self.partials.lock().unwrap().insert(id, partial);
                    }
                    self.transfer_active.store(false, Ordering::SeqCst);
                    let code = if kept { "pushPartialKept" } else { "pushCancelled" };
                    return Ok(outcome(false, true, code, ""));
                }
                tokio::time::sleep(self.transfer_step).await;
                done += chunk.len() as u32;
                send(done);
            }
            self.partials.lock().unwrap().remove(&id);
            self.files.lock().unwrap().entry(id).or_default().insert(path.clone(), bytes);
            self.transfer_active.store(false, Ordering::SeqCst);
            Ok(outcome(true, false, "pushOk", ""))
        })
    }
    fn motion_cancel(&self, _actor: Actor) -> bool {
        let active = self.transfer_active.load(Ordering::SeqCst);
        if active {
            self.transfer_cancel.store(true, Ordering::SeqCst);
        }
        active
    }
    fn wallpaper(&self) -> BoxFuture<'_, Result<Value, String>> {
        let wallpaper = self.wallpaper.clone();
        Box::pin(async move {
            tokio::task::spawn_blocking(move || wallpaper.run(|service| wallpaper_json(&service.status())))
                .await
                .map_err(|error| error.to_string())
        })
    }
    fn wallpaper_apply(
        &self,
        photos: Vec<(bytes::Bytes, acc_wallpaper::collage::Crop)>,
        _actor: Actor,
    ) -> BoxFuture<'_, Result<Value, String>> {
        let wallpaper = self.wallpaper.clone();
        Box::pin(async move {
            tokio::task::spawn_blocking(move || {
                let slots: Vec<(&[u8], acc_wallpaper::collage::Crop)> =
                    photos.iter().map(|(bytes, crop)| (&bytes[..], *crop)).collect();
                let collage = acc_wallpaper::collage::compose(&slots, wallpaper.monitor).map_err(|e| e.to_string())?;
                wallpaper.run(|service| {
                    service.set_collage(collage, slots.len(), chrono::Local::now()).map_err(|e| e.to_string())?;
                    Ok(wallpaper_json(&service.status()))
                })
            })
            .await
            .map_err(|error| error.to_string())?
        })
    }
    fn wallpaper_fit(&self, fit: acc_wallpaper::FitMode, _actor: Actor) -> BoxFuture<'_, Result<Value, String>> {
        let wallpaper = self.wallpaper.clone();
        Box::pin(async move {
            tokio::task::spawn_blocking(move || {
                wallpaper.run(|service| {
                    service.set_fit_mode(fit).map_err(|e| e.to_string())?;
                    Ok(wallpaper_json(&service.status()))
                })
            })
            .await
            .map_err(|error| error.to_string())?
        })
    }
    fn wallpaper_restore(&self, _actor: Actor) -> BoxFuture<'_, Result<Value, String>> {
        let wallpaper = self.wallpaper.clone();
        Box::pin(async move {
            tokio::task::spawn_blocking(move || {
                wallpaper.run(|service| {
                    service.restore_previous().map_err(|e| e.to_string())?;
                    Ok(wallpaper_json(&service.status()))
                })
            })
            .await
            .map_err(|error| error.to_string())?
        })
    }
}
