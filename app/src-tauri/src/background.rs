//! Phase 10 — the app's background services, their start sequence and their teardown.
//!
//! Port of `App.xaml.cs:27-63` (`OnLaunched`) and `MainWindow.xaml.cs:358-371`
//! (`MainWindow_Closed`), mapped onto Tauri's `setup` / `on_window_event` / `RunEvent` as
//! `docs/architecture.md` §9 lays out. The start sequence, in order:
//!
//! 1. `SettingsService.Load()` — already done by [`crate::state::AppState::new`].
//! 2. `NetworkTimeService.Start(1h)` — [`run_network_time_loop`], spawned from `setup`.
//!    Unconditional: it has nothing to do with the backend API key.
//! 3. `LocalizationService.SetLanguage` / window activation — the frontend's, not this module's.
//! 4. The API-key prompt — Phase 9i's `shell/useBackendApiKeyBoot` + `ApiKeyPromptDialog`.
//! 5. `StartBackendServices()` — [`backend_tasks_set_allowed`], the one command the frontend
//!    calls once the boot gate (`backendSettingsStore.backendTasksAllowed`) has settled.
//!
//! Teardown is Rust-owned: `lib.rs` calls [`stop_backend_services`] from both
//! `WindowEvent::CloseRequested` and `RunEvent::ExitRequested`, so the SSE subscriptions, the
//! dashboard log loop and the top-of-hour sync all stop with the window — one more than WinUI,
//! which leaves `BackendDashboardSyncService` running until the process dies.
//!
//! **`docs/architecture.md` §10 item 10 — no API key, no backend task.** The decision is
//! [`acc_backend::services::backend_tasks_allowed`], re-checked here against the credential store
//! on every start, so the frontend cannot talk the three services into existence without a key;
//! see `acc_backend::services`' module doc. Each service re-checks its own half too.
//!
//! This module holds the *adapters* the `acc-backend` services need and nothing else: the loops
//! themselves live in `acc_backend::{sse, dashboard_sync, ops_autosync}`, where they are tested
//! without a socket or a COM port (this crate cannot be compiled on a host without the GUI
//! system libraries, so logic does not belong here).

use std::sync::Arc;
use std::time::Duration;

use acc_backend::dashboard_sync::BackendDashboardSyncService;
use acc_backend::http::{BoxFuture, ReqwestTransport};
use acc_backend::ops_autosync::{
    OperatingHoursAutoSyncService, OperatingHoursDeviceSync, OperatingHoursScheduleSource,
};
use acc_backend::services::{CancellationToken, ServiceTask, TaskSpawner};
use acc_backend::sse::{BackendPowerSseService, PowerCommandSink};
use acc_backend::{TrafficTap, TransportError};
use acc_protocol::operating_hours::OperatingHoursSchedule;
use tauri::{AppHandle, Emitter, Manager};

use crate::commands::backend::{build_config, traffic_tap};
use crate::commands::device::live_service;
use crate::commands::ops;
use crate::commands::settings::TimeSyncStatusDto;
use crate::events::TIME_SYNC_STATUS;
use crate::state::AppState;

/// `NetworkTimeService.Start(TimeSpan.FromHours(1))` — `App.xaml.cs:33`.
const NETWORK_TIME_SYNC_INTERVAL: Duration = Duration::from_secs(60 * 60);

/// Spawns background tasks on Tauri's runtime.
///
/// `tokio::spawn` cannot be used: `setup` and the IPC commands that reach
/// [`start_backend_services`] are synchronous, so there is no ambient runtime to spawn into.
/// `tauri::async_runtime::spawn` carries its own handle.
pub struct TauriSpawner;

impl TaskSpawner for TauriSpawner {
    fn spawn(&self, task: BoxFuture<'static, ()>) {
        tauri::async_runtime::spawn(task);
    }
}

/// The same spawner, for `acc_xbee`'s identically-shaped `TaskSpawner` (Phase 15's
/// `status_poll`/`motor_poll` loops) — `acc-backend` and `acc-xbee` each define their own trait
/// rather than share one, so `TauriSpawner` carries both impls.
impl acc_xbee::polling::TaskSpawner for TauriSpawner {
    fn spawn(&self, task: acc_xbee::polling::BoxFuture<'static, ()>) {
        tauri::async_runtime::spawn(task);
    }
}

/// `ISerialService` as the SSE service sees it — where a decoded `POWER_CTRL` goes.
///
/// **No relay-unlock guard here, deliberately** (`docs/architecture.md` §10 item 4): the guard in
/// `commands/power.rs` protects the *local* relay UI, and WinUI's `BackendPowerSseService` calls
/// `SendBinaryCommandAsync` directly. Requiring a slide-to-unlock would break remote power
/// control, which is the entire point of the SSE subscription.
pub struct SerialPowerSink {
    app: AppHandle,
}

impl SerialPowerSink {
    /// A sink that sends over whatever port the Connection section currently holds.
    pub fn new(app: AppHandle) -> Self {
        Self { app }
    }
}

impl PowerCommandSink for SerialPowerSink {
    fn send_power_ctrl(
        &self,
        device_id: i32,
        packet: Vec<u8>,
    ) -> BoxFuture<'_, Result<(), TransportError>> {
        let app = self.app.clone();

        Box::pin(async move {
            // The one live connection `serial_connect` holds, same as every other device
            // command in this app (Phase 27) — a remote POWER_CTRL waits its turn on the port
            // rather than opening a second handle to it.
            let state = app.state::<AppState>();
            let mut service = live_service(&state).await.map_err(TransportError::new)?;

            service
                .send_binary_command(clamp_device_id(device_id), &packet)
                .await
                .map_err(|err| TransportError::new(err.to_string()))
        })
    }
}

/// `IOperatingHoursSource` for the top-of-hour task — the same server-then-cache load the
/// Operating Hours page's "서버에서 불러오기" button runs.
pub struct AppOperatingHoursSource {
    app: AppHandle,
}

impl AppOperatingHoursSource {
    /// A source over the app's backend settings and `operating-hours-cache.json`.
    pub fn new(app: AppHandle) -> Self {
        Self { app }
    }
}

impl OperatingHoursScheduleSource for AppOperatingHoursSource {
    fn load(&self) -> BoxFuture<'_, Option<OperatingHoursSchedule>> {
        let app = self.app.clone();

        Box::pin(async move {
            let state = app.state::<AppState>();
            let result = ops::load_from_server_or_cache(&state).await;

            // `!result.Success || result.Schedule is null` — one early return in C#.
            if !result.success {
                return None;
            }

            result.schedule.as_ref().map(OperatingHoursSchedule::from)
        })
    }
}

/// `IOperatingHoursDeviceSyncService` for the top-of-hour task — the batch SET_OPERATE_TIME write
/// over the configured scan range.
pub struct AppOperatingHoursDeviceSync {
    app: AppHandle,
}

impl AppOperatingHoursDeviceSync {
    /// A device sync over whatever port the Connection section currently holds.
    pub fn new(app: AppHandle) -> Self {
        Self { app }
    }
}

impl OperatingHoursDeviceSync for AppOperatingHoursDeviceSync {
    fn sync_range(
        &self,
        start_device_id: i32,
        end_device_id: i32,
        schedule: OperatingHoursSchedule,
    ) -> BoxFuture<'_, ()> {
        let app = self.app.clone();

        Box::pin(async move {
            let state = app.state::<AppState>();
            // Results are dropped, as in `RunOnceAsync`: there is no UI listening to an
            // unattended hourly write, and a disconnected port must not stop the next hour's
            // attempt. The failure is still visible in the serial traffic log.
            let _ = ops::send_schedule_to_device_range(
                &state,
                start_device_id,
                end_device_id,
                &schedule,
            )
            .await;
        })
    }
}

/// `StartBackendServices()` — builds the three services and hands them to the supervisor.
///
/// Returns how many tasks actually started: `3` when the gate is open, `0` when it is shut
/// (§10-10) or when a start is already in effect. `Err` only when the HTTP client itself cannot
/// be constructed, in which case nothing started — the supervisor is never left half-up.
pub fn start_backend_services(app: &AppHandle, boot_gate_allowed: bool) -> Result<usize, String> {
    let state = app.state::<AppState>();

    // The API key comes out of the platform credential store here, not from the caller.
    let config = {
        let settings = state
            .backend_settings
            .lock()
            .expect("backend settings mutex poisoned");
        build_config(&settings)
    };
    let (scan_start_id, scan_end_id) = {
        let settings = state.settings.lock().expect("settings mutex poisoned");
        (settings.scan_start_id, settings.scan_end_id)
    };

    // Ask before building: a shut gate must not even construct a client.
    if !acc_backend::backend_tasks_allowed(boot_gate_allowed, &config) {
        return Ok(0);
    }

    let tap: Arc<dyn TrafficTap> = state.backend_traffic.clone();

    let sse = Arc::new(BackendPowerSseService::new(
        ReqwestTransport::new().map_err(|err| err.to_string())?,
        config.clone(),
        tap,
        Some(Arc::new(SerialPowerSink::new(app.clone()))),
    ));
    let dashboard = Arc::new(BackendDashboardSyncService::new(
        ReqwestTransport::new().map_err(|err| err.to_string())?,
        config.clone(),
        traffic_tap(&state),
        state.device_roster.clone(),
    ));
    let autosync = Arc::new(OperatingHoursAutoSyncService::new(
        &config,
        scan_start_id,
        scan_end_id,
        Arc::new(AppOperatingHoursSource::new(app.clone())),
        Arc::new(AppOperatingHoursDeviceSync::new(app.clone())),
    ));

    // Each task's return type is spelled out because `ServiceTask` erases it: without the
    // annotation the closure's concrete future type never gets unsized to `BoxFuture`.
    let sse_task: ServiceTask =
        Box::new(move |cancel: CancellationToken| -> BoxFuture<'static, ()> {
            Box::pin(async move { sse.run(cancel).await })
        });
    let dashboard_task: ServiceTask =
        Box::new(move |cancel: CancellationToken| -> BoxFuture<'static, ()> {
            Box::pin(async move { dashboard.run(cancel).await })
        });
    let autosync_task: ServiceTask =
        Box::new(move |cancel: CancellationToken| -> BoxFuture<'static, ()> {
            Box::pin(async move { autosync.run(cancel).await })
        });

    let mut supervisor = state
        .backend_services
        .lock()
        .expect("backend services mutex poisoned");
    Ok(supervisor.start(
        boot_gate_allowed,
        &config,
        vec![sse_task, dashboard_task, autosync_task],
    ))
}

/// `MainWindow_Closed`'s `Stop()` calls — one cancellation for all three services. Idempotent, so
/// `WindowEvent::CloseRequested` and `RunEvent::ExitRequested` can both fire for one shutdown.
pub fn stop_backend_services(app: &AppHandle) {
    app.state::<AppState>()
        .backend_services
        .lock()
        .expect("backend services mutex poisoned")
        .stop();
}

/// Rebuilds the three backend loops from the settings on disk, if they are currently running.
///
/// C#'s `ISettingsService` is a singleton every loop reads live — `BackendDashboardSyncService
/// .RunAsync` re-reads `BackendSyncIntervalSeconds` every iteration, `OperatingHoursAutoSyncService
/// .RunOnceAsync` re-reads `ScanStartId`/`ScanEndId` every run, and `BackendPowerSseService` is
/// built over that same singleton. [`start_backend_services`] instead hands each loop a one-shot
/// `BackendConfig`/scan-range snapshot, so a save made while the loops are already running would
/// otherwise never reach them; this restarts them on the new snapshot.
///
/// A no-op when nothing is running — a save made before the boot gate opens (`docs/architecture.md`
/// §9 item 5 / §10 item 10) still cannot start the services behind `useBackendServices`'s back, it
/// only takes effect the next time that gate opens. [`start_backend_services`] re-checks the §10-10
/// API-key gate on the way back up, so this restart can legitimately start nothing (e.g. the key
/// was cleared while the loops were running).
pub fn restart_backend_services_if_running(app: &AppHandle) {
    let running = {
        let state = app.state::<AppState>();
        let supervisor = state
            .backend_services
            .lock()
            .expect("backend services mutex poisoned");
        supervisor.is_running()
    };
    if !running {
        return;
    }

    stop_backend_services(app);
    let _ = start_backend_services(app, true);
}

/// `NetworkTimeService.Start(TimeSpan.FromHours(1))` — architecture §9 item 1.
///
/// `tokio::time::interval`'s first tick fires immediately, which is C#'s "즉시 1회 동기화" before
/// the hourly timer. The sync itself is blocking (one UDP round trip per server, 3-second timeout
/// each — see `acc_core::time_sync`), so it runs on the blocking pool rather than stalling the
/// runtime, and the result is emitted on `time://sync-status` for the dashboard badge and the
/// settings card to pick up without polling.
///
/// Not gated on the API key: this is SNTP, not the backend.
pub async fn run_network_time_loop(app: AppHandle) {
    let mut ticker = tokio::time::interval(NETWORK_TIME_SYNC_INTERVAL);

    loop {
        ticker.tick().await;

        let handle = app.clone();
        let _ = tauri::async_runtime::spawn_blocking(move || {
            let state = handle.state::<AppState>();
            state.time.synchronize();
            let _ = handle.emit(
                TIME_SYNC_STATUS,
                TimeSyncStatusDto::from(&state.time.status()),
            );
        })
        .await;
    }
}

/// `setBackendTasksAllowed`'s Rust half — the frontend mirroring its boot gate onto the three
/// backend background services.
///
/// `true` runs `StartBackendServices()` and reports how many tasks started (`0` if no key is
/// stored after all, or if they are already running); `false` stops them. The frontend calls this
/// from `shell/useBackendServices`, and nothing else starts the services — a key written later
/// from the Backend Settings page does **not**, matching WinUI's one-shot `OnLaunched` check.
#[tauri::command]
pub fn backend_tasks_set_allowed(app: AppHandle, allowed: bool) -> Result<usize, String> {
    if !allowed {
        stop_backend_services(&app);
        return Ok(0);
    }

    start_backend_services(&app, true)
}

/// `checked((byte)deviceId)` with a clamp instead of a throw — same as `commands/ops.rs`.
fn clamp_device_id(device_id: i32) -> u8 {
    device_id.clamp(0, i32::from(u8::MAX)) as u8
}
