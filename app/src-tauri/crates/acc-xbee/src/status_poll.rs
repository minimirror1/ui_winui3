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
//! What a ping produces ([`PingResult`]) is applied by
//! [`acc_core::ping_stats::PingStatsStore::apply`], not duplicated here: the sink is expected to
//! call it from [`DeviceStatusSink::apply`].

use std::sync::Arc;
use std::time::{Duration, Instant};

pub use acc_core::ping_stats::PingResult;
use acc_protocol::BinaryCommand;
use tokio_util::sync::CancellationToken;

use crate::clock::{Clock, SystemClock};
use crate::comm_log::{CommScope, FailureKey, FailureTracker, Outcome};
use crate::error::SerialError;
use crate::polling::{BoxFuture, LoopSupervisor, TaskSpawner};
use crate::status_policy;

/// `SerialService.PingDeviceAsync`, reduced to what the loop calls.
pub trait DeviceStatusPingSink: Send + Sync {
    /// Pings one device. [`PingResult::NoReply`] means the PING went out unanswered;
    /// [`PingResult::NotSent`] that the host link was not there to carry it. `Err` is a transport
    /// failure, which [`run`] also treats as not sent.
    fn ping(&self, device_id: u8) -> BoxFuture<'_, Result<PingResult, SerialError>>;

    /// Called after a sweep, begun at `since`, in which every PING went out and none was
    /// answered. That is what a hung host radio looks like too.
    fn unanswered(&self, since: Instant) -> BoxFuture<'_, ()> {
        let _ = since;
        Box::pin(async {})
    }
}

/// `_statusDevices` plus `UpdateDeviceStatus`'s dispatcher-queue callback.
pub trait DeviceStatusSink: Send + Sync {
    /// `_statusDevices.ToList()` under the lock — the ids to ping this pass, in order.
    fn device_ids(&self) -> Vec<u8>;

    /// `UpdateDeviceStatus` — one ping's result for one device.
    fn apply(&self, device_id: u8, result: PingResult);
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

        let since = Instant::now();
        let device_ids = sink.device_ids();
        let mut unanswered = !device_ids.is_empty();
        for device_id in device_ids {
            if cancel.is_cancelled() {
                return;
            }

            let result = ping_logged(ping, device_id, &mut failures, clock.now_ms()).await;
            unanswered &= result == PingResult::NoReply;
            sink.apply(device_id, result);
        }

        if unanswered && !cancel.is_cancelled() {
            ping.unanswered(since).await;
        }
    }
}

/// One status ping, with its result fed to the failure tracker (`acc::comm`: the first miss, a
/// summary every 10 minutes while it lasts, the recovery).
///
/// Returns what [`run`] hands the sink, with a transport error folded into
/// [`PingResult::NotSent`]. A device that is simply off would otherwise cost one line per sweep.
pub async fn ping_logged(
    ping: &dyn DeviceStatusPingSink,
    device_id: u8,
    failures: &mut FailureTracker,
    now_ms: u64,
) -> PingResult {
    let (result, failure) = match ping.ping(device_id).await {
        Ok(result @ PingResult::Reply(_)) => (result, None),
        Ok(PingResult::NoReply) => (PingResult::NoReply, Some(Outcome::NoResponse)),
        Ok(PingResult::NotSent) => (PingResult::NotSent, Some(Outcome::NotConnected)),
        Err(_) => (PingResult::NotSent, Some(Outcome::PortError)),
    };
    let key = FailureKey::new(device_id, BinaryCommand::Ping.as_u8());
    failures.observe(key, failure, CommScope::StatusPoll, now_ms);
    result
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
