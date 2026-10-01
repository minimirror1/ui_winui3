//! Port of `DeviceDetailViewModel.EnsureMotorsPollingState` / `RunMotorsPollingLoopAsync`
//! (`DeviceDetailViewModel.cs:212-286`) — the device-detail Overview tab's motor-state sweep.
//!
//! Three collaborators, same shape as [`crate::status_poll`]:
//!
//! * [`MotorStatusSink`] — `SerialService::get_motor_state`.
//! * [`MotorPollingTarget`] — `SelectedDevice` (`None` folds in both "nothing selected" and
//!   `IsInitialLoadInProgress`, since C# stops polling for either) plus
//!   `RefreshMotorStateForDeviceAsync`'s merge-onto-the-existing-grid step
//!   (`MotorStateMerger.Apply`/`acc_protocol::motors::apply_patches`), which the sink is expected
//!   to call from [`MotorPollingTarget::apply`].
//! * [`MotorPollingSettings`] — `IsMotorPollingEnabled` / `MotorPollingIntervalMs`.
//!
//! What [`MotorPollingPoller::ensure`] does *not* take from its collaborators is
//! `_isMotorsPollingAllowed` — that one is screen/tab lifecycle (`SetMotorsPollingAllowed`), so
//! it is a plain argument the caller passes on every tab switch, mount and unmount.

use std::sync::Arc;
use std::time::Duration;

use acc_protocol::motors::MotorStatePatch;
use tokio_util::sync::CancellationToken;

use crate::error::SerialError;
use crate::polling::{BoxFuture, LoopSupervisor, TaskSpawner};

/// `SerialService::get_motor_state`, reduced to what the loop calls.
pub trait MotorStatusSink: Send + Sync {
    /// GET_MOTOR_STATE for one device. `Ok(vec![])` is every "nothing to merge" outcome — no
    /// response, a parse failure, or a genuinely empty patch set — matching
    /// `RefreshMotorStateForDeviceAsync(updateStatusMessage: false)`'s blanket swallow; `Err`
    /// is treated the same way by [`run`].
    fn get_motor_state(
        &self,
        device_id: u8,
    ) -> BoxFuture<'_, Result<Vec<MotorStatePatch>, SerialError>>;
}

/// `SelectedDevice` plus `MotorStateMerger.Apply`'s merge-onto-the-grid step.
pub trait MotorPollingTarget: Send + Sync {
    /// The device to poll, or `None` when there is nothing to poll right now — folds in both
    /// `SelectedDevice == null` and `IsInitialLoadInProgress`, since neither leaves anything for
    /// the loop to do.
    fn device_id(&self) -> Option<u8>;

    /// `MotorStateMerger.Apply(device.Motors, patches)`.
    fn apply(&self, device_id: u8, patches: Vec<MotorStatePatch>);
}

/// `IsMotorPollingEnabled` / `MotorPollingIntervalMs`.
pub trait MotorPollingSettings: Send + Sync {
    /// `IsMotorPollingEnabled`.
    fn is_motor_polling_enabled(&self) -> bool;
    /// `MotorPollingIntervalMs`. Floored at 100 ms by [`run`] regardless of what this returns,
    /// the same floor `OnMotorPollingIntervalMsChanged` enforces on the setter.
    fn motor_polling_interval_ms(&self) -> u32;
}

/// `RunMotorsPollingLoopAsync` — one immediate refresh, then one per `MotorPollingIntervalMs`
/// until `cancel` fires.
///
/// The device is read once, at the top (`var device = SelectedDevice;`), and polled by that id
/// for the loop's whole life — a device change takes effect through
/// [`MotorPollingPoller::ensure`] restarting the loop, not through this function noticing mid-run.
pub async fn run(
    sink: &dyn MotorStatusSink,
    target: &dyn MotorPollingTarget,
    settings: &dyn MotorPollingSettings,
    cancel: &CancellationToken,
) {
    let Some(device_id) = target.device_id() else {
        return;
    };

    poll_once(sink, target, device_id).await;

    while !cancel.is_cancelled() {
        let interval = Duration::from_millis(u64::from(settings.motor_polling_interval_ms().max(100)));
        if tokio::time::timeout(interval, cancel.cancelled())
            .await
            .is_ok()
        {
            return;
        }

        poll_once(sink, target, device_id).await;
    }
}

async fn poll_once(sink: &dyn MotorStatusSink, target: &dyn MotorPollingTarget, device_id: u8) {
    if let Ok(patches) = sink.get_motor_state(device_id).await {
        target.apply(device_id, patches);
    }
}

/// `EnsureMotorsPollingState`/`StopMotorsPolling`'s owner.
pub struct MotorPollingPoller {
    sink: Arc<dyn MotorStatusSink>,
    target: Arc<dyn MotorPollingTarget>,
    settings: Arc<dyn MotorPollingSettings>,
    supervisor: LoopSupervisor,
}

impl MotorPollingPoller {
    /// A poller over the given collaborators, with nothing running yet.
    pub fn new(
        sink: Arc<dyn MotorStatusSink>,
        target: Arc<dyn MotorPollingTarget>,
        settings: Arc<dyn MotorPollingSettings>,
    ) -> Self {
        Self {
            sink,
            target,
            settings,
            supervisor: LoopSupervisor::new(),
        }
    }

    /// Whether a sweep is currently running.
    pub fn is_running(&self) -> bool {
        self.supervisor.is_running()
    }

    /// `EnsureMotorsPollingState(restartIfRunning)`.
    ///
    /// `allowed` is `_isMotorsPollingAllowed` — the screen/tab lifecycle half of the guard
    /// (`SetMotorsPollingAllowed`); `SelectedDevice == null`, `!IsMotorPollingEnabled` and
    /// `IsInitialLoadInProgress` are `target`/`settings`' business. `restart_if_running` is
    /// `OnMotorPollingIntervalMsChanged`'s `true`; every other caller (the toggle, the tab
    /// lifecycle) passes `false`, matching C#'s default parameter.
    pub fn ensure(&mut self, spawner: &dyn TaskSpawner, allowed: bool, restart_if_running: bool) {
        let should_run = allowed
            && self.settings.is_motor_polling_enabled()
            && self.target.device_id().is_some();

        if !should_run {
            self.stop();
            return;
        }

        if self.supervisor.is_running() {
            if !restart_if_running {
                return;
            }
            self.stop();
        }

        let sink = Arc::clone(&self.sink);
        let target = Arc::clone(&self.target);
        let settings = Arc::clone(&self.settings);
        self.supervisor.start(
            spawner,
            move |cancel: CancellationToken| -> BoxFuture<'static, ()> {
                Box::pin(async move { run(&*sink, &*target, &*settings, &cancel).await })
            },
        );
    }

    /// `StopMotorsPolling`.
    pub fn stop(&mut self) {
        self.supervisor.stop();
    }
}
