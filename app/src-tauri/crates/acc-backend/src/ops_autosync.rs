//! Port of `legacy-winui/.../Infrastructure/OperatingHoursAutoSyncService.cs`.
//!
//! Every top of the hour: load the store's schedule from the server (with the local cache
//! fallback the source provides) and write it to the whole configured device range. The first
//! pass runs immediately on start — C#'s `RunLoopAsync` calls `RunOnceAsync` *before* its first
//! `Task.Delay` — so a launch at 10:58 syncs at once and again at 11:00.
//!
//! **Why this lives in `acc-backend` and not `acc-core`.** The service is pure orchestration over
//! two collaborators the app owns, so it needs no backend DTO; what it does need is the async
//! machinery (`tokio::time`, [`CancellationToken`]) that this crate already depends on and
//! `acc-core` deliberately does not — see `acc_core::time_sync`'s module doc on keeping `tokio`
//! out of that crate. The schedule type itself comes from `acc-protocol`, and the server half of
//! the source is [`crate::operating_hours`], one module over.
//!
//! The two collaborators are traits for the same reason [`crate::sse::PowerCommandSink`] is: the
//! real source reads `GET /stores/{id}/detail` *and* `operating-hours-cache.json`, and the real
//! device sync drives `acc-xbee`. Keeping both abstract means the loop is testable without a
//! socket or a COM port, and this crate still does not depend on `acc-xbee`.
//!
//! **R6 — the schedule is forwarded as loaded.** `RunOnceAsync` hands `result.Schedule` straight
//! to `SyncRangeAsync`, so the auto-sync path pushes the schedule carrying the *server*
//! (real-metadata) checksum, while the manual Operating Hours page pushes a null-metadata one
//! (`commands/ops.rs::schedule_for_device_push`). The two differ whenever the store has a
//! timezone or a modified-at stamp, so a device's echoed checksum can read as a mismatch on this
//! path — C# discards `SyncRangeAsync`'s results here, so nothing surfaces it. Do not "fix" it by
//! recomputing the checksum: see `docs/migration-plan.md` R6.

use std::sync::Arc;
use std::time::Duration;

use chrono::{DateTime, TimeZone, Timelike};

use acc_protocol::operating_hours::OperatingHoursSchedule;
use serde::Serialize;
use tokio_util::sync::CancellationToken;

use crate::config::BackendConfig;
use crate::http::BoxFuture;

/// `ops://autosync-countdown`'s payload — `CountdownStartRequested`'s argument
/// (`OperatingHoursSyncViewModel.cs:323`). Owned here, next to the other `acc-backend` types the
/// app crate emits, even though the emit call itself happens in `commands/ops.rs` (this crate has
/// no Tauri dependency to call `app.emit()` with — see this module's doc). `camelCase` so the
/// field matches the TS listener's `secondsRemaining` without a frontend-side rename.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AutosyncCountdownPayload {
    pub seconds_remaining: u32,
}

/// One hour in nanoseconds — the length of the window [`delay_to_next_top_of_hour`] measures from.
const HOUR_NANOS: u64 = 3_600 * 1_000_000_000;

/// `IOperatingHoursSource.LoadAsync`, reduced to what the loop uses.
///
/// `None` covers both C# bail-outs — `!result.Success` and `result.Schedule is null` — because the
/// loop does nothing different for them. The cache fallback is the implementation's business, as
/// it is in `OperatingHoursSource`.
pub trait OperatingHoursScheduleSource: Send + Sync {
    /// Loads the current schedule, or `None` when neither server nor cache could supply one.
    fn load(&self) -> BoxFuture<'_, Option<OperatingHoursSchedule>>;
}

/// `IOperatingHoursDeviceSyncService.SyncRangeAsync`, reduced to what the loop uses.
///
/// The per-device results are dropped, because `RunOnceAsync` drops them too.
pub trait OperatingHoursDeviceSync: Send + Sync {
    /// Writes `schedule` to every device in `start_device_id..=end_device_id`.
    fn sync_range(
        &self,
        start_device_id: i32,
        end_device_id: i32,
        schedule: OperatingHoursSchedule,
    ) -> BoxFuture<'_, ()>;
}

impl<T: OperatingHoursScheduleSource + ?Sized> OperatingHoursScheduleSource for Arc<T> {
    fn load(&self) -> BoxFuture<'_, Option<OperatingHoursSchedule>> {
        (**self).load()
    }
}

impl<T: OperatingHoursDeviceSync + ?Sized> OperatingHoursDeviceSync for Arc<T> {
    fn sync_range(
        &self,
        start_device_id: i32,
        end_device_id: i32,
        schedule: OperatingHoursSchedule,
    ) -> BoxFuture<'_, ()> {
        (**self).sync_range(start_device_id, end_device_id, schedule)
    }
}

/// `OperatingHoursAutoSyncService.GetDelayToNextTopOfHour`.
///
/// C# builds `new DateTimeOffset(y, m, d, hour, 0, 0, now.Offset).AddHours(1)` and subtracts
/// `now`, i.e. the time left in the current *local* hour. Reading the local minute/second/
/// sub-second off `now` gives the same answer for any offset, whole-hour or not (`+05:45` style
/// zones included), and cannot produce a non-existent local time across a DST jump the way
/// rebuilding a local timestamp can.
///
/// The result is in `(0, 1h]`: exactly at the top of an hour it is a full hour, matching C#.
pub fn delay_to_next_top_of_hour<Tz: TimeZone>(now: &DateTime<Tz>) -> Duration {
    let elapsed_nanos = u64::from(now.minute()) * 60 * 1_000_000_000
        + u64::from(now.second()) * 1_000_000_000
        // A leap second reports 1_000_000_000..2_000_000_000 here; folding it back keeps the
        // subtraction below from underflowing.
        + u64::from(now.nanosecond() % 1_000_000_000);

    Duration::from_nanos(HOUR_NANOS - elapsed_nanos)
}

/// `OperatingHoursAutoSyncService` — the top-of-hour loop and its one-shot body.
pub struct OperatingHoursAutoSyncService<S, D> {
    source: S,
    device_sync: D,
    scan_start_id: i32,
    scan_end_id: i32,
    is_startable: bool,
}

impl<S: OperatingHoursScheduleSource, D: OperatingHoursDeviceSync>
    OperatingHoursAutoSyncService<S, D>
{
    /// `new OperatingHoursAutoSyncService(settingsService, source, syncService)`.
    ///
    /// `scan_start_id`/`scan_end_id` are `ISettingsService.ScanStartId`/`ScanEndId` read once,
    /// where C# re-reads them per pass — see [`crate::dashboard_sync`]'s module doc on why a
    /// snapshot plus restart-on-change is the port's choice for all three services.
    pub fn new(
        config: &BackendConfig,
        scan_start_id: i32,
        scan_end_id: i32,
        source: S,
        device_sync: D,
    ) -> Self {
        Self {
            source,
            device_sync,
            scan_start_id,
            scan_end_id,
            // `Start`'s only guard. Note what is *not* here: unlike the other two backend
            // services, C# does not check `IsBackendSyncEnabled` — operating-hours auto-sync runs
            // on the API key alone.
            is_startable: !config.api_key.trim().is_empty(),
        }
    }

    /// `Start`'s guard, without starting anything — `docs/architecture.md` §10 item 10.
    pub fn is_startable(&self) -> bool {
        self.is_startable
    }

    /// `RunLoopAsync` — one pass now, then one at every top of the hour until `cancel` fires.
    ///
    /// Returns immediately when [`is_startable`](Self::is_startable) is false, which is what keeps
    /// a key-less launch from reaching the server.
    pub async fn run(&self, cancel: CancellationToken) {
        if !self.is_startable {
            return;
        }

        while !cancel.is_cancelled() {
            self.run_once().await;

            // `Task.Delay(GetDelayToNextTopOfHour(_nowProvider()), cancellationToken)` — the
            // `OperationCanceledException` C# catches is this `Ok`, and it ends the loop.
            let delay = delay_to_next_top_of_hour(&chrono::Local::now());
            if tokio::time::timeout(delay, cancel.cancelled())
                .await
                .is_ok()
            {
                break;
            }
        }
    }

    /// `RunOnceAsync` — load, then write the configured range. A load that produced nothing is a
    /// silent no-op, same as C#'s early `return`.
    pub async fn run_once(&self) {
        let Some(schedule) = self.source.load().await else {
            return;
        };

        self.device_sync
            .sync_range(self.scan_start_id, self.scan_end_id, schedule)
            .await;
    }
}
