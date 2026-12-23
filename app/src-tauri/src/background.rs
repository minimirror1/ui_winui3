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
//! `WindowEvent::CloseRequested` and `RunEvent::ExitRequested`, so the SSE subscriptions and the
//! dashboard log loop both stop with the window — the dashboard loop being the one WinUI leaves
//! running until the process dies.
//!
//! **`docs/architecture.md` §10 item 10 — no API key, no backend task.** The decision is
//! [`acc_backend::services::backend_tasks_allowed`], re-checked here against the credential store
//! on every start, so the frontend cannot talk the two services into existence without a key;
//! see `acc_backend::services`' module doc. Each service re-checks its own half too.
//!
//! **No weekly schedule is sent from here.** It goes out only when the operator presses a send button
//! on the Operating Hours page (`commands::ops`) — never at startup and never on a timer. The third
//! service is the date-override worker (`commands::date_override`), the one background writer: it
//! applies and restores the overrides the operator registered, nothing else. `acc-backend`'s `tests/no_auto_operating_hours_send.rs` guards that with text
//! scans, not a call graph: this module may not name the `ops` module, the supervisor may start
//! only the SSE, dashboard and date-override services, and the app's places that start tasks, timers and
//! listeners are an exact list. The scans do not see every route (a macro, an `include!`d file).
//! The one hourly timer in this module is the SNTP clock sync ([`run_network_time_loop`]), which
//! never writes to a device.
//!
//! This module holds the *adapters* the `acc-backend` services need and nothing else: the loops
//! themselves live in `acc_backend::{sse, dashboard_sync}`, where they are tested
//! without a socket or a COM port (this crate cannot be compiled on a host without the GUI
//! system libraries, so logic does not belong here).

use crate::oplog::{self, OpAction, OpActor, OpEntry, OpOutcome};
use std::future::Future;
use std::sync::Arc;
use std::time::Duration;

use acc_backend::config::BackendConfig;
use acc_backend::dashboard_sync::BackendDashboardSyncService;
use acc_backend::http::{BoxFuture, ReqwestTransport};
use acc_backend::services::{CancellationToken, ServiceTask, TaskSpawner};
use acc_backend::sse::{BackendPowerSseService, PowerCommandSink};
use acc_backend::{TrafficTap, TransportError};
use acc_protocol::serializer::encode_power_ctrl;
use acc_protocol::{BinaryPowerAction, PowerStatus, HOST_ID};
use acc_xbee::comm_log::CommScope;
use tauri::{AppHandle, Emitter, Manager, Runtime, Wry};

use crate::commands::backend::{build_config, traffic_tap};
use crate::commands::date_override;
use crate::commands::device::{apply_ping_reply, live_service};
use crate::commands::serial::note_link_error;
use crate::commands::settings::TimeSyncStatusDto;
use crate::events::{DEVICE_STATUS_CHANGED, TIME_SYNC_STATUS};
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
pub struct SerialPowerSink<R: Runtime = Wry> {
    app: AppHandle<R>,
}

impl<R: Runtime> SerialPowerSink<R> {
    /// A sink that sends over whatever port the Connection section currently holds.
    pub fn new(app: AppHandle<R>) -> Self {
        Self { app }
    }
}

impl<R: Runtime> PowerCommandSink for SerialPowerSink<R> {
    fn send_power_ctrl(
        &self,
        device_id: i32,
        packet: Vec<u8>,
    ) -> BoxFuture<'_, Result<(), TransportError>> {
        let app = self.app.clone();

        Box::pin(async move {
            let target = acc_protocol::parse_unicast_device_id(device_id)
                .map_err(|err| TransportError::new(err.to_string()))?;
            // The server sends the encoded packet, not the word: compare it with each encoding,
            // anything but On and Reboot was an Off.
            let is = |action| packet == encode_power_ctrl(HOST_ID, target, action);
            let action = if is(BinaryPowerAction::On) {
                BinaryPowerAction::On
            } else if is(BinaryPowerAction::Reboot) {
                BinaryPowerAction::Reboot
            } else {
                BinaryPowerAction::Off
            };
            let state = app.state::<AppState>();
            // A scan or motion transfer holding the port gives it up (`CommandBus::stops`).
            state.lan_commands.raise_stops();
            // Urgent until confirmed: background work waits out the retries and the re-ping too.
            let _urgent = state.urgent.begin();
            // The one op span of a remote power command: its `acc::comm` line and its history entry
            // are the server's (`actor=server_sse`), not an operator's.
            oplog::track(
                &state,
                OpActor::ServerSse,
                confirm_power(
                    action,
                    || async {
                        // The one live connection `serial_connect` holds, same as every other
                        // device command in this app (Phase 27) — a remote POWER_CTRL waits its turn
                        // on the port rather than opening a second handle to it. Each attempt
                        // releases it.
                        let mut service = live_service(&state).await.map_err(TransportError::new)?;

                        service
                            .send_binary_command(target, &packet)
                            .await
                            .map_err(|err| {
                                TransportError::new(note_link_error(&state, &mut service, &err))
                            })
                    },
                    || async {
                        // A re-ping that fails only leaves the command unconfirmed.
                        let mut service = live_service(&state).await.ok()?;
                        let pinged = service
                            .scoped(CommScope::Reping)
                            .ping_device(target)
                            .await;
                        let device = pinged
                            .map_err(|err| note_link_error(&state, &mut service, &err))
                            .ok()??;
                        let power = device.power_status;
                        let _ = app.emit(DEVICE_STATUS_CHANGED, apply_ping_reply(&state, device));
                        Some(power)
                    },
                ),
                |sent| {
                    power_entry(target, action).outcome(match sent {
                        Ok(()) => OpOutcome::Ok,
                        Err(error) => oplog::error_from_message(&error.message),
                    })
                },
            )
            .await
        })
    }
}

/// The history entry of a server's power command, before its outcome.
fn power_entry(device: u8, action: BinaryPowerAction) -> OpEntry {
    match action {
        BinaryPowerAction::On => OpEntry::power(device, true),
        BinaryPowerAction::Off => OpEntry::power(device, false),
        BinaryPowerAction::Reboot => OpEntry::power_reboot(device),
    }
}

/// Sends a server's power command and confirms it. ON and OFF go out up to three times while
/// undelivered, REBOOT once. It succeeds when delivered, or when the re-ping (made either way)
/// reads the requested power state; REBOOT has no state to read.
async fn confirm_power<S, R>(
    action: BinaryPowerAction,
    mut send: impl FnMut() -> S,
    reping: impl FnOnce() -> R,
) -> Result<(), TransportError>
where
    S: Future<Output = Result<bool, TransportError>>,
    R: Future<Output = Option<PowerStatus>>,
{
    let attempts = if action == BinaryPowerAction::Reboot { 1 } else { 3 };
    let mut delivered = false;
    for _ in 0..attempts {
        delivered = send().await?;
        if delivered {
            break;
        }
    }
    let requested = match action {
        BinaryPowerAction::On => Some(PowerStatus::On),
        BinaryPowerAction::Off => Some(PowerStatus::Off),
        BinaryPowerAction::Reboot => None,
    };
    let power = reping().await;
    if delivered || (requested.is_some() && power == requested) {
        Ok(())
    } else {
        Err(TransportError::new("No response from device to the power command."))
    }
}

/// `StartBackendServices()` — builds the three services and hands them to the supervisor.
///
/// Returns how many tasks actually started: `3` when the gate is open, `0` when it is shut
/// (§10-10) or when a start is already in effect. `Err` when the API key cannot be read or the
/// HTTP client cannot be constructed, in which case nothing started — the supervisor is never left
/// half-up.
pub fn start_backend_services(app: &AppHandle, boot_gate_allowed: bool) -> Result<usize, String> {
    let config = current_config(&app.state::<AppState>())?;
    start_with_config(app, boot_gate_allowed, config)
}

/// The saved settings plus the API key, which comes out of the platform credential store here, not
/// from the caller.
fn current_config(state: &AppState) -> Result<BackendConfig, String> {
    let settings = state
        .backend_settings
        .lock()
        .expect("backend settings mutex poisoned");
    build_config(&settings, &state.api_key_store)
}

/// [`start_backend_services`] on a config already read.
fn start_with_config(
    app: &AppHandle,
    boot_gate_allowed: bool,
    config: BackendConfig,
) -> Result<usize, String> {
    let state = app.state::<AppState>();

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
        ReqwestTransport::rest().map_err(|err| err.to_string())?,
        config.clone(),
        traffic_tap(&state),
        state.device_roster.clone(),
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
    let date_override_app = app.clone();
    let date_override_task: ServiceTask =
        Box::new(move |cancel: CancellationToken| -> BoxFuture<'static, ()> {
            Box::pin(async move { date_override::scheduler::run(date_override_app, cancel).await })
        });

    let mut supervisor = state
        .backend_services
        .lock()
        .expect("backend services mutex poisoned");
    Ok(supervisor.start(
        boot_gate_allowed,
        &config,
        vec![sse_task, dashboard_task, date_override_task],
    ))
}

/// `MainWindow_Closed`'s `Stop()` calls — one cancellation for all services. Idempotent, so
/// `WindowEvent::CloseRequested` and `RunEvent::ExitRequested` can both fire for one shutdown.
pub fn stop_backend_services(app: &AppHandle) {
    app.state::<AppState>()
        .backend_services
        .lock()
        .expect("backend services mutex poisoned")
        .stop();
}

/// Rebuilds the backend loops from the settings on disk, if they are currently running.
///
/// C#'s `ISettingsService` is a singleton every loop reads live — `BackendDashboardSyncService
/// .RunAsync` re-reads `BackendSyncIntervalSeconds` every iteration, and `BackendPowerSseService`
/// is built over that same singleton. [`start_backend_services`] instead hands each loop a
/// one-shot `BackendConfig` snapshot, so a save made while the loops are already running would
/// otherwise never reach them; this restarts them on the new snapshot.
///
/// A no-op when nothing is running — a save made before the boot gate opens (`docs/architecture.md`
/// §9 item 5 / §10 item 10) still cannot start the services behind `useBackendServices`'s back, it
/// only takes effect the next time that gate opens. The start re-checks the §10-10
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

    restart_on_fresh_config(
        || current_config(&app.state::<AppState>()),
        || stop_backend_services(app),
        |config| {
            if let Err(err) = start_with_config(app, true, config) {
                tracing::warn!("backend services did not restart: {err}");
            }
        },
    );
}

/// Reads before it stops: if the read fails, the running services stay up on their old config.
fn restart_on_fresh_config(
    read: impl FnOnce() -> Result<BackendConfig, String>,
    stop: impl FnOnce(),
    start: impl FnOnce(BackendConfig),
) {
    match read() {
        Ok(config) => {
            stop();
            start(config);
        }
        Err(err) => tracing::warn!("backend services keep running on their old settings: {err}"),
    }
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

/// `setBackendTasksAllowed`'s Rust half — the frontend mirroring its boot gate onto the two
/// backend background services.
///
/// `true` runs `StartBackendServices()` and reports how many tasks started (`0` if no key is
/// stored after all, or if they are already running); `false` stops them. The frontend calls this
/// from `shell/useBackendServices`, and nothing else starts the services — a key written later
/// from the Backend Settings page does **not**, matching WinUI's one-shot `OnLaunched` check.
#[tauri::command]
pub fn backend_tasks_set_allowed(app: AppHandle, allowed: bool) -> Result<usize, String> {
    let state = app.state::<AppState>();
    oplog::track_sync(
        &state,
        OpActor::System,
        || backend_tasks_set_allowed_inner(app.clone(), allowed),
        |r| OpEntry::toggle(OpAction::BackendTasksSetAllowed, allowed).outcome(oplog::plain(r)),
    )
}

/// [`backend_tasks_set_allowed`]'s body, without the history entry.
fn backend_tasks_set_allowed_inner(app: AppHandle, allowed: bool) -> Result<usize, String> {
    if !allowed {
        stop_backend_services(&app);
        return Ok(0);
    }
    // Safe mode starts no backend services (the page asking is not the React app anyway).
    if crate::launch::safe_mode().is_some() {
        return Ok(0);
    }

    start_backend_services(&app, true)
}

#[cfg(test)]
mod tests {
    use super::*;
    use acc_core::secret::{ApiKeyError, ApiKeyStore, MemoryApiKeyStore};
    use acc_core::settings::BackendSettings;
    use std::cell::Cell;

    /// A credential store that refuses every call.
    struct UnreadableStore;

    impl ApiKeyStore for UnreadableStore {
        fn load(&self) -> Result<String, ApiKeyError> {
            Err(ApiKeyError::Unavailable)
        }

        fn save(&self, _: &str) -> Result<(), ApiKeyError> {
            Err(ApiKeyError::Unavailable)
        }
    }

    /// Runs a restart over `store`, returning whether it stopped and the key it started on.
    fn restart_over(store: &impl ApiKeyStore) -> (bool, Option<String>) {
        let stopped = Cell::new(false);
        let mut started_on = None;
        restart_on_fresh_config(
            || build_config(&BackendSettings::default(), store),
            || stopped.set(true),
            |config| started_on = Some(config.api_key),
        );
        (stopped.get(), started_on)
    }

    #[test]
    fn a_failed_key_read_keeps_running_services() {
        assert_eq!(restart_over(&UnreadableStore), (false, None));
    }

    #[test]
    fn a_missing_key_is_not_a_read_failure() {
        // The restart goes ahead; the start's own gate then refuses the empty key.
        assert_eq!(
            restart_over(&MemoryApiKeyStore::new()),
            (true, Some(String::new()))
        );
    }

    /// Runs `confirm_power` over a port that never confirms a frame, counting the sends.
    async fn undelivered(
        action: BinaryPowerAction,
        power: Option<PowerStatus>,
    ) -> (u32, Result<(), TransportError>) {
        let sends = Cell::new(0);
        let result = confirm_power(
            action,
            || {
                sends.set(sends.get() + 1);
                std::future::ready(Ok(false))
            },
            || std::future::ready(power),
        )
        .await;
        (sends.get(), result)
    }

    #[tokio::test]
    async fn an_undelivered_power_on_is_retried_twice() {
        let (sends, result) = undelivered(BinaryPowerAction::On, None).await;
        assert_eq!(sends, 3);
        assert!(result.is_err());
    }

    #[tokio::test]
    async fn reboot_is_never_retried() {
        // A device reading ON says nothing about whether it rebooted.
        let (sends, result) =
            undelivered(BinaryPowerAction::Reboot, Some(PowerStatus::On)).await;
        assert_eq!(sends, 1);
        assert!(result.is_err());
    }

    #[test]
    fn a_server_reboot_is_logged_as_reboot() {
        for (action, name) in [
            (BinaryPowerAction::Reboot, "power.reboot "),
            (BinaryPowerAction::On, "power.on "),
            (BinaryPowerAction::Off, "power.off "),
        ] {
            assert!(power_entry(12, action).summary().starts_with(name));
        }
    }

    #[tokio::test]
    async fn a_matching_reping_counts_as_success() {
        for (action, power) in [
            (BinaryPowerAction::On, PowerStatus::On),
            (BinaryPowerAction::Off, PowerStatus::Off),
        ] {
            assert!(undelivered(action, Some(power)).await.1.is_ok());
        }
        let off = Some(PowerStatus::Off);
        assert!(undelivered(BinaryPowerAction::On, off).await.1.is_err());
    }
}
