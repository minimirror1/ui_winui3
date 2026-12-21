//! Port of `DashboardViewModel.EnsureStatusPolling` / `RunStatusPollingLoopAsync`
//! (`DashboardViewModel.cs:182-245`) — the dashboard's background PING sweep.
//!
//! Three collaborators are abstracted the way [`crate::status_policy`]'s module doc anticipates:
//!
//! * [`DeviceStatusPingSink`] — `SerialService::ping_device`, reduced to what the loop calls.
//! * [`DeviceStatusSink`] — `_statusDevices.ToList()` plus `UpdateDeviceStatus`'s
//!   dispatcher-queue callback, collapsed into one synchronous round trip: the loop has no UI
//!   thread to marshal onto, so the caller's `apply` is the merge point instead.
//! * [`StatusPollingSettings`] — `ISettingsService.IsPeriodicPingEnabled` /
//!   `PingIntervalSeconds`, read live on every pass exactly as C# does
//!   (`GetIntervalMs(_settingsService.PingIntervalSeconds)` inside the loop, not a snapshot
//!   taken at start — unlike `acc_backend`'s two Phase 10 loops, which do snapshot their
//!   interval; see that crate's `config` module doc for why those three differ).
//!
//! What a ping produces is applied through [`acc_core::device::Device::apply_status_from`] /
//! `apply_disconnected_status`, not duplicated here — those are the pure
//! `ApplyDeviceStatus`/`ApplyDisconnectedStatus` projections, and the sink is expected to call
//! them (or their frontend-side equivalent) from [`DeviceStatusSink::apply`].

use std::sync::Arc;
use std::time::Duration;

use acc_core::Device;
use acc_protocol::BinaryCommand;
use tokio_util::sync::CancellationToken;

use crate::clock::{Clock, SystemClock};
use crate::comm_log::{CommScope, FailureKey, FailureTracker, Outcome};
use crate::error::SerialError;
use crate::polling::{BoxFuture, LoopSupervisor, TaskSpawner};
use crate::status_policy;

/// `SerialService.PingDeviceAsync`, reduced to what the loop calls.
pub trait DeviceStatusPingSink: Send + Sync {
    /// Pings one device. `Ok(None)` is every "no PONG" outcome C# folds into `null`; `Err` is a
    /// transport failure, treated the same as `Ok(None)` by [`run`] — a background sweep cannot
    /// do anything else with either.
    fn ping(&self, device_id: u8) -> BoxFuture<'_, Result<Option<Device>, SerialError>>;
}

/// `_statusDevices` plus `UpdateDeviceStatus`'s dispatcher-queue callback.
pub trait DeviceStatusSink: Send + Sync {
    /// `_statusDevices.ToList()` under the lock — the ids to ping this pass, in order.
    fn device_ids(&self) -> Vec<u8>;

    /// `UpdateDeviceStatus` — `Some` is a PONG to merge
    /// (`Device::apply_status_from`), `None` is a failed/missed ping
    /// (`Device::apply_disconnected_status`).
    fn apply(&self, device_id: u8, pong: Option<Device>);
}

/// `ISettingsService.IsPeriodicPingEnabled` / `PingIntervalSeconds`, read live every pass.
pub trait StatusPollingSettings: Send + Sync {
    /// `IsPeriodicPingEnabled`.
    fn is_periodic_ping_enabled(&self) -> bool;
    /// `PingIntervalSeconds`, fed through [`status_policy::get_interval_ms`].
    fn ping_interval_seconds(&self) -> f64;
}

/// `RunStatusPollingLoopAsync` — delay, then one ping per rostered device, until `cancel` fires
/// or the periodic-ping setting turns off mid-run.
///
/// The delay comes first, matching C#'s `await Task.Delay(...)` as the loop's first statement:
/// [`DeviceStatusPoller::ensure`] is what runs the *settings* gate before this is ever spawned,
/// so by the time this is running there is always at least one device to ping — the wait before
/// the first sweep is intentional, not a startup cost to avoid.
pub async fn run(
    ping: &dyn DeviceStatusPingSink,
    sink: &dyn DeviceStatusSink,
    settings: &dyn StatusPollingSettings,
    cancel: &CancellationToken,
) {
    run_with_clock(ping, sink, settings, cancel, &SystemClock::new()).await;
}

/// [`run`] over an explicit clock — the one the failure summaries are timed by.
///
/// The failure tracker lives and dies with this call, so a poller restart (the roster was
/// replaced, the link dropped and came back) starts every device's streak afresh.
pub async fn run_with_clock<C: Clock>(
    ping: &dyn DeviceStatusPingSink,
    sink: &dyn DeviceStatusSink,
    settings: &dyn StatusPollingSettings,
    cancel: &CancellationToken,
    clock: &C,
) {
    let mut failures = FailureTracker::new();
    while !cancel.is_cancelled() {
        let delay = Duration::from_millis(u64::from(status_policy::get_interval_ms(
            settings.ping_interval_seconds(),
        )));

        // `catch (OperationCanceledException) { return; }`.
        if tokio::time::timeout(delay, cancel.cancelled())
            .await
            .is_ok()
        {
            return;
        }

        // `if (!_settingsService.IsPeriodicPingEnabled) { StopStatusPolling(); return; }`.
        if !settings.is_periodic_ping_enabled() {
            return;
        }

        for device_id in sink.device_ids() {
            if cancel.is_cancelled() {
                return;
            }

            let pong = ping_logged(ping, device_id, &mut failures, clock.now_ms()).await;
            sink.apply(device_id, pong);
        }
    }
}

/// One status ping, with its result fed to the failure tracker (`acc::comm`: the first miss, a
/// summary every 10 minutes while it lasts, the recovery).
///
/// Returns what [`run`] has always used: the PONG, or `None` for both "no PONG" and a transport
/// error. A device that is simply off would otherwise cost one line per sweep.
pub async fn ping_logged(
    ping: &dyn DeviceStatusPingSink,
    device_id: u8,
    failures: &mut FailureTracker,
    now_ms: u64,
) -> Option<Device> {
    let (pong, failure) = match ping.ping(device_id).await {
        Ok(Some(device)) => (Some(device), None),
        Ok(None) => (None, Some(Outcome::NoResponse)),
        Err(_) => (None, Some(Outcome::PortError)),
    };
    let key = FailureKey::new(device_id, BinaryCommand::Ping.as_u8());
    failures.observe(key, failure, CommScope::StatusPoll, now_ms);
    pong
}

/// `EnsureStatusPolling`/`StopStatusPolling`'s owner — one loop, started against the current
/// roster and settings, stopped the moment either says it should not be running.
pub struct DeviceStatusPoller {
    ping: Arc<dyn DeviceStatusPingSink>,
    sink: Arc<dyn DeviceStatusSink>,
    settings: Arc<dyn StatusPollingSettings>,
    supervisor: LoopSupervisor,
}

impl DeviceStatusPoller {
    /// A poller over the given collaborators, with nothing running yet.
    pub fn new(
        ping: Arc<dyn DeviceStatusPingSink>,
        sink: Arc<dyn DeviceStatusSink>,
        settings: Arc<dyn StatusPollingSettings>,
    ) -> Self {
        Self {
            ping,
            sink,
            settings,
            supervisor: LoopSupervisor::new(),
        }
    }

    /// Whether a sweep is currently running.
    pub fn is_running(&self) -> bool {
        self.supervisor.is_running()
    }

    /// `EnsureStatusPolling` — `ReplaceDashboardDevices` calls this after every scan.
    ///
    /// `!_settingsService.IsPeriodicPingEnabled || _statusDevices.Count == 0` stops (or never
    /// starts) the loop; otherwise a loop already running is left alone (`_statusPollingTask is
    /// { IsCompleted: false }`), and a stopped one is (re)started.
    pub fn ensure(&mut self, spawner: &dyn TaskSpawner) {
        if !self.settings.is_periodic_ping_enabled() || self.sink.device_ids().is_empty() {
            self.stop();
            return;
        }

        let ping = Arc::clone(&self.ping);
        let sink = Arc::clone(&self.sink);
        let settings = Arc::clone(&self.settings);
        self.supervisor.start(
            spawner,
            move |cancel: CancellationToken| -> BoxFuture<'static, ()> {
                Box::pin(async move { run(&*ping, &*sink, &*settings, &cancel).await })
            },
        );
    }

    /// `StopStatusPolling`.
    pub fn stop(&mut self) {
        self.supervisor.stop();
    }
}
