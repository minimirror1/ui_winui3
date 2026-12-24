//! Phase 15 — the two screen/tab-lifecycle-driven polling loops: `DashboardViewModel`'s device
//! status sweep and `DeviceDetailViewModel`'s motor status sweep
//! (`docs/migration-status.md` §7's `장치 상태 폴링`/`모터 상태 폴링` rows).
//!
//! Unlike `background.rs`'s two Phase 10 services, neither loop is started from `setup()` or
//! gated on the API key — [`ensure_status_polling`] runs from `commands::device::device_scan`
//! (`ReplaceDashboardDevices` → `EnsureStatusPolling`), and the motor loop is driven entirely by
//! [`device_motor_polling_ensure`]/[`device_motor_polling_stop`], which the Overview tab calls on
//! mount, on every tab switch, and on every toggle/interval change
//! (`SetMotorsPollingAllowed`/`EnsureMotorsPollingState`/`StopMotorsPolling`).
//!
//! The loop/orchestration logic itself lives in `acc_xbee::{status_poll, motor_poll}`, tested
//! there against fakes; everything here is the adapter the module docs of those two modules
//! anticipate — borrowing the one live `SerialService` per tick
//! (`commands::device::background_service`: a sweep waits its turn on the same open port an IPC
//! command uses, and lets urgent commands go first) and turning a poll's result into an emitted
//! event.
//!
//! **Motor polling has no Rust-held "current motors" of its own.** Unlike the device roster
//! (`AppState::device_roster`), the merge target for GET_MOTOR_STATE patches
//! (`acc_protocol::motors::apply_patches`) is seeded from whatever `motors` snapshot the
//! frontend passes into [`device_motor_polling_ensure`] — its own `fetchMotors`/`refreshMotors`
//! result — and held only for that one running loop's lifetime. A restart (device change,
//! interval change) reseeds from a fresh snapshot rather than carrying state across loops.

use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};
use ts_rs::TS;

use acc_core::LinkKind;
use acc_protocol::motors::{apply_patches, MotorState as CoreMotorState, MotorStatePatch};
use acc_protocol::parse_unicast_device_id;
use acc_xbee::motor_poll::{self, MotorPollingSettings, MotorPollingTarget, MotorStatusSink};
use acc_xbee::comm_log::CommScope;
use acc_xbee::polling::BoxFuture;
use acc_xbee::status_poll::{
    self, DeviceStatusPingSink, DeviceStatusSink, PingResult, StatusPollingSettings,
};
use acc_xbee::{is_link_lost, SerialError};

use crate::background::TauriSpawner;
use crate::commands::device::{background_service, device_dto, MotorDto};
use crate::commands::serial::{
    handle_link_lost, note_link_error, status_from, SerialConnectionStatus,
};
use crate::events::{DEVICE_MOTOR_STATE, DEVICE_STATUS_CHANGED, SERIAL_BOARD_STATE};
use crate::state::AppState;

// ── Device status polling (dashboard) ──────────────────────────────────

struct AppDeviceStatusPingSink {
    app: AppHandle,
}

impl DeviceStatusPingSink for AppDeviceStatusPingSink {
    fn ping(&self, device_id: u8) -> BoxFuture<'_, Result<PingResult, SerialError>> {
        let app = self.app.clone();

        Box::pin(async move { poll_status_ping(&app.state::<AppState>(), device_id).await })
    }

    fn unanswered(&self, since: Instant) -> BoxFuture<'_, ()> {
        let app = self.app.clone();

        Box::pin(async move { check_local_radio(&app.state::<AppState>(), since).await })
    }
}

/// The status sink's end of a sweep, begun at `since`, that no device answered: if the local XBee
/// has stopped answering too, the link is lost and auto-reconnect starts. Devices that are only
/// switched off leave it connected. Over the state alone, so tests can run it without an app.
pub(crate) async fn check_local_radio(state: &AppState, since: Instant) {
    let Ok(mut service) = background_service(state).await else {
        return;
    };
    match service.local_radio_lost(since).await {
        Ok(false) => {}
        Ok(true) => {
            tracing::warn!("status poll: local XBee stopped answering, disconnecting");
            handle_link_lost(state, &mut service);
        }
        Err(err) => {
            note_link_error(state, &mut service, &err);
        }
    }
}

/// The status sink's PING over the state alone, so tests can run it without an app.
pub(crate) async fn poll_status_ping(
    state: &AppState,
    device_id: u8,
) -> Result<PingResult, SerialError> {
    // No live connection is `PingDeviceAsync`'s "not connected" branch, not a sweep failure — the
    // sweep keeps ticking and reports the devices as disconnected. Nothing is sent, so it is not a
    // miss either.
    let Ok(mut service) = background_service(state).await else {
        return Ok(PingResult::NotSent);
    };
    // A held session whose radio is down answers `Ok(None)` without sending.
    let link_up = service.is_connected();

    // Failed pings are the status tracker's business (`status_poll::run`); a plain `Manual`
    // scope would report every missed sweep of an unplugged device as a warning.
    let pinged = service
        .scoped(CommScope::StatusPoll)
        .ping_device(device_id)
        .await;
    match pinged {
        Err(err) if is_link_lost(&err) => {
            // The peer is gone (Issue #7): nothing was tearing the held session down or telling
            // the frontend, so ACC kept showing "connected" forever. This does the teardown +
            // emit; the device itself was not shown to be silent.
            tracing::warn!(error = %err, "status poll: link lost, disconnecting");
            handle_link_lost(state, &mut service);
            Ok(PingResult::NotSent)
        }
        other => other.map(|pong| match pong {
            Some(device) => PingResult::Reply(device),
            None if link_up => PingResult::NoReply,
            None => PingResult::NotSent,
        }),
    }
}

struct AppDeviceStatusSink {
    app: AppHandle,
}

impl DeviceStatusSink for AppDeviceStatusSink {
    fn device_ids(&self) -> Vec<u8> {
        self.app
            .state::<AppState>()
            .device_roster
            .snapshot()
            .iter()
            // Only ids that address one device — a stray 0/255 in the roster must not turn the
            // status poll into a host or broadcast PING.
            .filter_map(|device| parse_unicast_device_id(device.id).ok())
            .collect()
    }

    fn apply(&self, device_id: u8, result: PingResult) {
        let state = self.app.state::<AppState>();
        // Read before the roster lock is taken.
        let threshold = state
            .settings
            .lock()
            .expect("settings mutex poisoned")
            .ping_miss_threshold
            .unsigned_abs();
        let mut came_online = false;
        state.device_roster.update(i32::from(device_id), |device| {
            let was_connected = device.is_connected;
            state.ping_stats.apply(device, &result, threshold);
            came_online = !was_connected && device.is_connected;
        });
        if came_online {
            crate::commands::date_override::note_device_online(&state, device_id);
        }

        // Read the merged result back out rather than threading it through `update`'s closure,
        // so the roster's lock is never held across the `emit` call.
        if let Some(updated) = state
            .device_roster
            .snapshot()
            .into_iter()
            .find(|device| device.id == i32::from(device_id))
        {
            let dto = device_dto(&state, &updated);
            crate::lan_web::device_changed(&state, dto.clone());
            let _ = self.app.emit(DEVICE_STATUS_CHANGED, dto);
        }
    }
}

struct AppStatusPollingSettings {
    app: AppHandle,
}

impl StatusPollingSettings for AppStatusPollingSettings {
    fn is_periodic_ping_enabled(&self) -> bool {
        self.app
            .state::<AppState>()
            .settings
            .lock()
            .expect("settings mutex poisoned")
            .is_periodic_ping_enabled
    }

    fn ping_interval_seconds(&self) -> f64 {
        self.app
            .state::<AppState>()
            .settings
            .lock()
            .expect("settings mutex poisoned")
            .ping_interval_seconds
    }
}

/// `EnsureStatusPolling` — `device_scan` calls this after every `ReplaceDevices`, and
/// `settings_patch` when `IsPeriodicPingEnabled` changes. The latter goes beyond WinUI, where only
/// a fresh scan restarted the sweep.
///
/// Starts nothing while the setting is off or the roster is empty; a sweep already running is left
/// alone. A new sweep waits one interval before its first PING.
pub fn ensure_status_polling(app: &AppHandle) {
    let state = app.state::<AppState>();
    let ping: Arc<dyn DeviceStatusPingSink> = Arc::new(AppDeviceStatusPingSink { app: app.clone() });
    let sink: Arc<dyn DeviceStatusSink> = Arc::new(AppDeviceStatusSink { app: app.clone() });
    let settings: Arc<dyn StatusPollingSettings> =
        Arc::new(AppStatusPollingSettings { app: app.clone() });

    let mut supervisor = state
        .status_polling
        .lock()
        .expect("status polling mutex poisoned");

    if !settings.is_periodic_ping_enabled() || sink.device_ids().is_empty() {
        supervisor.stop();
        return;
    }

    supervisor.start(
        &TauriSpawner,
        move |cancel| -> BoxFuture<'static, ()> {
            Box::pin(async move { status_poll::run(&*ping, &*sink, &*settings, &cancel).await })
        },
    );
}

// ── Motor status polling (device detail, Overview tab) ─────────────────

struct AppMotorStatusSink {
    app: AppHandle,
}

impl MotorStatusSink for AppMotorStatusSink {
    fn get_motor_state(
        &self,
        device_id: u8,
    ) -> BoxFuture<'_, Result<Vec<MotorStatePatch>, SerialError>> {
        let app = self.app.clone();

        Box::pin(async move { poll_motor_state(&app.state::<AppState>(), device_id).await })
    }
}

/// The motor sink's poll over the state alone, so tests can run it without an app.
pub(crate) async fn poll_motor_state(
    state: &AppState,
    device_id: u8,
) -> Result<Vec<MotorStatePatch>, SerialError> {
    let Ok(mut service) = background_service(state).await else {
        return Ok(Vec::new());
    };

    let patches = service
        .scoped(CommScope::MotorPoll)
        .get_motor_state(device_id)
        .await;
    if let Err(err) = &patches {
        note_link_error(state, &mut service, err);
    }
    patches
}

/// `device.Motors` — the merge target, seeded from the frontend's last fetched snapshot when the
/// loop (re)starts and held only for that running loop's lifetime (see this module's doc).
struct AppMotorTarget {
    app: AppHandle,
    device_id: u8,
    motors: Mutex<Vec<CoreMotorState>>,
}

impl MotorPollingTarget for AppMotorTarget {
    fn device_id(&self) -> Option<u8> {
        Some(self.device_id)
    }

    fn apply(&self, device_id: u8, patches: Vec<MotorStatePatch>) {
        let mut motors = self.motors.lock().expect("motors mutex poisoned");
        apply_patches(&mut motors, &patches);
        let dto: Vec<MotorDto> = motors.iter().map(MotorDto::from).collect();

        let _ = self.app.emit(
            DEVICE_MOTOR_STATE,
            MotorStatePayload {
                device_id: i32::from(device_id),
                motors: dto,
            },
        );
    }
}

/// The toggle/interval pair as the frontend passed them into [`device_motor_polling_ensure`] —
/// fixed for the running loop's lifetime, unlike the device-status settings, since a change on
/// either reaches this module through a fresh `ensure` call rather than a live settings read.
struct FixedMotorPollingSettings {
    enabled: bool,
    interval_ms: u32,
}

impl MotorPollingSettings for FixedMotorPollingSettings {
    fn is_motor_polling_enabled(&self) -> bool {
        self.enabled
    }

    fn motor_polling_interval_ms(&self) -> u32 {
        self.interval_ms
    }
}

/// `device://motor-state`'s payload.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/MotorStatePayload.ts")]
pub struct MotorStatePayload {
    pub device_id: i32,
    pub motors: Vec<MotorDto>,
}

/// `EnsureMotorsPollingState` — the Overview tab calls this on mount, on every tab switch, when
/// the polling toggle flips, and when the interval changes.
///
/// `allowed` is `_isMotorsPollingAllowed` (`SetMotorsPollingAllowed` — the screen/tab lifecycle
/// half of the guard); `enabled`/`interval_ms` are the toggle and the combo box.
/// `restart` is `OnMotorPollingIntervalMsChanged`'s `restartIfRunning: true` — every other
/// caller passes `false`, matching C#'s default parameter. `motors` seeds the merge target with
/// the frontend's current grid, so the first interval tick merges onto real data.
#[tauri::command]
#[allow(clippy::too_many_arguments)] // the argument list is the IPC contract the frontend calls
pub fn device_motor_polling_ensure(
    app: AppHandle,
    state: State<'_, AppState>,
    device_id: i32,
    motors: Vec<MotorDto>,
    allowed: bool,
    enabled: bool,
    interval_ms: u32,
    restart: bool,
) {
    let mut supervisor = state
        .motor_polling
        .lock()
        .expect("motor polling mutex poisoned");

    // Not a unicast id (0 = host, 255 = broadcast, or out of byte range): poll nothing rather
    // than clamp onto the broadcast address.
    let Ok(device_id) = parse_unicast_device_id(device_id) else {
        supervisor.stop();
        return;
    };
    let seed: Vec<CoreMotorState> = motors.iter().map(CoreMotorState::from).collect();

    let sink: Arc<dyn MotorStatusSink> = Arc::new(AppMotorStatusSink { app: app.clone() });
    let target: Arc<dyn MotorPollingTarget> = Arc::new(AppMotorTarget {
        app: app.clone(),
        device_id,
        motors: Mutex::new(seed),
    });
    let settings: Arc<dyn MotorPollingSettings> = Arc::new(FixedMotorPollingSettings {
        enabled,
        interval_ms,
    });

    if !allowed || !settings.is_motor_polling_enabled() {
        supervisor.stop();
        return;
    }

    if supervisor.is_running() {
        if !restart {
            return;
        }
        supervisor.stop();
    }

    supervisor.start(
        &TauriSpawner,
        move |cancel| -> BoxFuture<'static, ()> {
            Box::pin(async move { motor_poll::run(&*sink, &*target, &*settings, &cancel).await })
        },
    );
}

/// `StopMotorsPolling` — leaving the page, or switching the Overview tab away.
#[tauri::command]
pub fn device_motor_polling_stop(state: State<'_, AppState>) {
    state
        .motor_polling
        .lock()
        .expect("motor polling mutex poisoned")
        .stop();
}

// ── Board check (direct cable) ─────────────────────────────────────────

/// How often the board on a direct cable is checked, and how fresh a reply must be to spare the
/// PING.
const BOARD_CHECK_INTERVAL: Duration = Duration::from_secs(3);
/// Unanswered checks in a row before a board that had been answering is shown as silent.
const BOARD_MISSES: u32 = 2;

/// A direct cable stays open with its board off or miswired, so "connected" says nothing about the
/// board. This asks it: any reply within the last [`BOARD_CHECK_INTERVAL`] counts, else it is
/// PINGed. Keeps the answer in `board_responding` and returns the status to publish; `None` when
/// there is no direct cable to check. Runs whether or not periodic PING is on.
pub(crate) async fn check_board(
    state: &AppState,
    misses: &mut u32,
) -> Option<SerialConnectionStatus> {
    let cabled = |state: &AppState| {
        let serial = state.serial.lock().expect("serial mutex poisoned");
        serial.connected && !serial.virtual_mode && serial.link_kind == LinkKind::Direct
    };
    if !cabled(state) {
        *misses = 0;
        return None;
    }
    let mut service = background_service(state).await.ok()?;
    // Looked at again: the connection may have changed while this waited for the port.
    if !cabled(state) || !service.xbee().link().is_direct() {
        return None;
    }

    let fresh = service
        .last_reply_at()
        .is_some_and(|at| at.elapsed() < BOARD_CHECK_INTERVAL);
    let mut answered = fresh;
    if !fresh {
        let pinged = service.scoped(CommScope::StatusPoll).discover_device().await;
        match pinged {
            Ok(board) => answered = board.is_some(),
            Err(err) => {
                note_link_error(state, &mut service, &err);
                return None;
            }
        }
    }

    // The port is still held, so no connect or disconnect can come in between.
    let mut serial = state.serial.lock().expect("serial mutex poisoned");
    if answered {
        *misses = 0;
        serial.board_responding = Some(true);
    } else {
        *misses = misses.saturating_add(1);
        if serial.board_responding != Some(true) || *misses >= BOARD_MISSES {
            serial.board_responding = Some(false);
        }
    }
    Some(status_from(&serial))
}

/// Runs [`check_board`] for as long as the app does.
pub async fn run_board_check_loop(app: AppHandle) {
    let mut ticker = tokio::time::interval(BOARD_CHECK_INTERVAL);
    ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    let mut misses = 0;
    loop {
        ticker.tick().await;
        if let Some(status) = check_board(&app.state::<AppState>(), &mut misses).await {
            let _ = app.emit(SERIAL_BOARD_STATE, status);
        }
    }
}

/// How often the changed PING counts are written while the app runs.
const PING_STATS_FLUSH_INTERVAL: Duration = Duration::from_secs(5 * 60);

/// Writes `ping-stats.json` if any count changed since the last write.
pub fn flush_ping_stats(app: &AppHandle) {
    if let Err(error) = app.state::<AppState>().ping_stats.flush() {
        tracing::warn!(%error, "ping stats: not saved");
    }
}

/// The background half of [`flush_ping_stats`]; the exit paths call it directly.
pub async fn run_ping_stats_flush_loop(app: AppHandle) {
    let mut ticker = tokio::time::interval(PING_STATS_FLUSH_INTERVAL);
    loop {
        ticker.tick().await;
        flush_ping_stats(&app);
    }
}

/// `MainWindow_Closed` teardown's Phase 15 half — stops both screen-lifecycle loops alongside
/// the two Phase 10 backend services, and saves the PING counts the status loop collected.
pub fn stop_all_polling(app: &AppHandle) {
    flush_ping_stats(app);
    let state = app.state::<AppState>();
    state
        .status_polling
        .lock()
        .expect("status polling mutex poisoned")
        .stop();
    state
        .motor_polling
        .lock()
        .expect("motor polling mutex poisoned")
        .stop();
}
