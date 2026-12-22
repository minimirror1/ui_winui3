//! Port of `legacy-winui/.../Infrastructure/BackendDashboardSyncService.cs`.
//!
//! One `POST /v1/service/objects/{object_id}/logs` per known device, every
//! `BackendSyncIntervalSeconds` (floor 1s — [`BackendConfig::effective_sync_interval_seconds`]).
//! The loop never pings: it uploads whatever snapshot the dashboard last handed it, which is why
//! `BackendDashboardSyncServiceTests` asserts `PingedDeviceIds.Count == 0`.
//!
//! Two pieces of the C# service are split out:
//!
//! * [`DeviceRoster`] — `ReplaceDevices` plus the `lock (_lock) { _devices.ToList() }` snapshot.
//!   The dashboard owns the list; this crate only reads it, so a roster can be shared with the
//!   app's scan/poll path without this crate knowing what fills it.
//! * The start guard is [`is_startable`](BackendDashboardSyncService::is_startable), so the
//!   caller can ask without starting anything — the same shape as
//!   [`crate::sse::BackendPowerSseService::subscription_object_ids`].
//!
//! **Config is a snapshot, not a live view** (see [`crate::config`]'s module doc): C# re-reads
//! `ISettingsService.BackendSyncIntervalSeconds` on every iteration, so an interval edited while
//! the loop runs takes effect on the next tick. Here the interval is fixed when the service is
//! built, and a settings change is picked up by stopping and restarting the service — which is
//! what the app's start/stop commands do. The SSE service has the same property in C# itself
//! (it reads the mapping table once, in `Start`).

use std::sync::{Arc, Mutex};
use std::time::Duration;

use acc_core::Device;
use tokio_util::sync::CancellationToken;

use crate::config::BackendConfig;
use crate::http::HttpTransport;
use crate::monitoring::BackendMonitoringService;
use crate::traffic::TrafficTap;

/// `BackendDashboardSyncService._devices` and the lock around it.
///
/// Shared as an `Arc` so the producer (the dashboard scan/poll path) and the sync loop hold the
/// same roster, matching the single `IBackendDashboardSyncService` singleton in C#'s DI.
#[derive(Debug, Default)]
pub struct DeviceRoster {
    devices: Mutex<Vec<Device>>,
}

impl DeviceRoster {
    /// An empty roster — nothing is uploaded until something calls [`replace`](Self::replace).
    pub fn new() -> Self {
        Self::default()
    }

    /// `ReplaceDevices`.
    pub fn replace(&self, devices: Vec<Device>) {
        *self.devices.lock().expect("device roster mutex poisoned") = devices;
    }

    /// `SyncOnceAsync`'s `snapshot` — a copy, so the upload loop never holds the lock across an
    /// `await`.
    pub fn snapshot(&self) -> Vec<Device> {
        self.devices
            .lock()
            .expect("device roster mutex poisoned")
            .clone()
    }

    /// A copy of one rostered device as it is now, or `None` when the roster no longer holds it.
    pub fn get(&self, device_id: i32) -> Option<Device> {
        self.devices
            .lock()
            .expect("device roster mutex poisoned")
            .iter()
            .find(|device| device.id == device_id)
            .cloned()
    }

    /// How many devices the next pass would upload.
    pub fn len(&self) -> usize {
        self.devices
            .lock()
            .expect("device roster mutex poisoned")
            .len()
    }

    /// Whether the next pass would upload nothing.
    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }

    /// `UpdateDeviceStatus`'s write half (Phase 15) — mutates one rostered device in place, by
    /// id, so a status poll's result lands on the same list this roster already uploads.
    ///
    /// A `device_id` the roster does not hold is a silent no-op, same as C#'s
    /// `Devices.FirstOrDefault(d => d.Id == id)` failing to match — it cannot happen through the
    /// device-status polling loop, which only ever polls ids drawn from [`snapshot`](Self::snapshot).
    pub fn update(&self, device_id: i32, apply: impl FnOnce(&mut Device)) {
        let mut devices = self.devices.lock().expect("device roster mutex poisoned");
        if let Some(device) = devices.iter_mut().find(|device| device.id == device_id) {
            apply(device);
        }
    }

    /// Adds `device`, or replaces the existing entry with the same id — the missing-device
    /// retry's path for a device it recovers (`docs/scan-saved-devices-plan.md` §10 F5), which
    /// `replace` cannot express without first reading the whole roster back out.
    pub fn upsert(&self, device: Device) {
        let mut devices = self.devices.lock().expect("device roster mutex poisoned");
        match devices.iter_mut().find(|existing| existing.id == device.id) {
            Some(existing) => *existing = device,
            None => devices.push(device),
        }
    }
}

/// `BackendDashboardSyncService` — the upload loop and its interval.
pub struct BackendDashboardSyncService<T> {
    monitoring: BackendMonitoringService<T>,
    roster: Arc<DeviceRoster>,
    interval: Duration,
    is_startable: bool,
}

impl<T: HttpTransport> BackendDashboardSyncService<T> {
    /// `new BackendDashboardSyncService(backendMonitoringService, settingsService)`, with the
    /// roster the dashboard writes into.
    pub fn new(
        transport: T,
        config: BackendConfig,
        traffic_tap: Option<Arc<dyn TrafficTap>>,
        roster: Arc<DeviceRoster>,
    ) -> Self {
        // `Start`'s guard, evaluated before `config` moves into the monitoring service.
        let is_startable = config.is_backend_sync_enabled && !config.api_key.trim().is_empty();
        let interval = Duration::from_secs(u64::from(config.effective_sync_interval_seconds()));

        Self {
            monitoring: BackendMonitoringService::new(transport, config, traffic_tap),
            roster,
            interval,
            is_startable,
        }
    }

    /// `Start`'s guard, without starting anything: backend sync on **and** an API key stored.
    ///
    /// The API-key half is `docs/architecture.md` §10 item 10 — no key, no backend task.
    pub fn is_startable(&self) -> bool {
        self.is_startable
    }

    /// `Math.Max(1, BackendSyncIntervalSeconds)` as a [`Duration`].
    pub fn interval(&self) -> Duration {
        self.interval
    }

    /// `Start` followed by `RunAsync` — upload, wait one interval, repeat until `cancel` fires.
    ///
    /// Returns immediately when [`is_startable`](Self::is_startable) is false, which is what
    /// keeps a key-less launch from producing any traffic.
    pub async fn run(&self, cancel: CancellationToken) {
        if !self.is_startable {
            return;
        }

        while !cancel.is_cancelled() {
            self.sync_once(&cancel).await;

            // `Task.Delay(interval, cancellationToken)` — cancellation ends the loop rather than
            // completing the wait.
            if tokio::time::timeout(self.interval, cancel.cancelled())
                .await
                .is_ok()
            {
                break;
            }
        }
    }

    /// `SyncOnceAsync` — one `POST .../logs` per rostered device, in roster order.
    ///
    /// The pass fixes only the ids and their order up front. Each device's state is read right
    /// before its upload, because earlier uploads can be slow. A device removed mid-pass is
    /// skipped; one added mid-pass goes out on the next pass.
    ///
    /// A single device's failure is swallowed (C#'s empty `catch`) so one unmapped or unreachable
    /// device cannot stop the rest; `send_object_log` already reports failures through the traffic
    /// tap.
    ///
    /// The upload itself is raced against `cancel`: a backend that accepted the request and
    /// never answers would otherwise pin this loop — and its socket — past every stop/restart
    /// (leak audit H1). Dropping the in-flight request closes its connection. The transport's
    /// own timeout ([`crate::http::ReqwestTransport::rest`]) is what ends a hang when nobody
    /// cancels; that counts as one failed device, and the loop moves on.
    pub async fn sync_once(&self, cancel: &CancellationToken) {
        let ids: Vec<i32> = self
            .roster
            .snapshot()
            .iter()
            .map(|device| device.id)
            .collect();
        for id in ids {
            let Some(device) = self.roster.get(id) else {
                continue;
            };
            if cancel
                .run_until_cancelled(self.monitoring.send_object_log(&device))
                .await
                .is_none()
            {
                return;
            }
        }
    }
}
