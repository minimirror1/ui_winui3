//! Port of
//! `legacy-winui/.../AnimatronicsControlCenter.Tests/OperatingHoursAutoSyncServiceTests.cs`,
//! plus direct coverage of the loop's cancellation, which C# has no test for.

mod support;

use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use acc_backend::http::BoxFuture;
use acc_backend::ops_autosync::{
    delay_to_next_top_of_hour, AutosyncCountdownPayload, OperatingHoursAutoSyncService,
    OperatingHoursDeviceSync, OperatingHoursScheduleSource,
};
use acc_protocol::operating_hours::{OperatingHoursDay, OperatingHoursSchedule};
use chrono::{FixedOffset, TimeZone};
use support::test_config_with_mapping;
use tokio_util::sync::CancellationToken;

/// `FakeSource` — counts loads and replays one canned result.
#[derive(Debug, Default)]
struct FakeSource {
    load_count: AtomicUsize,
    result: Option<OperatingHoursSchedule>,
}

impl FakeSource {
    fn with(result: Option<OperatingHoursSchedule>) -> Self {
        Self {
            load_count: AtomicUsize::new(0),
            result,
        }
    }

    fn load_count(&self) -> usize {
        self.load_count.load(Ordering::SeqCst)
    }
}

impl OperatingHoursScheduleSource for FakeSource {
    fn load(&self) -> BoxFuture<'_, Option<OperatingHoursSchedule>> {
        self.load_count.fetch_add(1, Ordering::SeqCst);
        let result = self.result.clone();
        Box::pin(async move { result })
    }
}

/// `FakeSyncService` — records the range and schedule it was asked to write.
#[derive(Debug, Default)]
struct FakeDeviceSync {
    calls: Mutex<Vec<(i32, i32, OperatingHoursSchedule)>>,
}

impl FakeDeviceSync {
    fn calls(&self) -> Vec<(i32, i32, OperatingHoursSchedule)> {
        self.calls.lock().unwrap().clone()
    }
}

impl OperatingHoursDeviceSync for FakeDeviceSync {
    fn sync_range(
        &self,
        start_device_id: i32,
        end_device_id: i32,
        schedule: OperatingHoursSchedule,
    ) -> BoxFuture<'_, ()> {
        self.calls
            .lock()
            .unwrap()
            .push((start_device_id, end_device_id, schedule));
        Box::pin(async {})
    }
}

/// `TestSchedule()`.
fn test_schedule() -> OperatingHoursSchedule {
    let days = vec![
        OperatingHoursDay::new("MON", 540, 1080),
        OperatingHoursDay::new("TUE", 540, 1080),
        OperatingHoursDay::new("WED", 540, 1080),
        OperatingHoursDay::new("THU", 540, 1080),
        OperatingHoursDay::new("FRI", 540, 1080),
        OperatingHoursDay::closed("SAT"),
        OperatingHoursDay::closed("SUN"),
    ];

    OperatingHoursSchedule {
        store_id: "store-1".to_owned(),
        store_name: Some("Seoul Store".to_owned()),
        timezone: Some("Asia/Seoul".to_owned()),
        modified_at: None,
        days,
        checksum: 1234,
    }
}

/// `RunOnceAsync_LoadsScheduleAndSyncsConfiguredRange`.
#[tokio::test]
async fn run_once_loads_the_schedule_and_syncs_the_configured_range() {
    let schedule = test_schedule();
    let device_sync = Arc::new(FakeDeviceSync::default());
    let service = OperatingHoursAutoSyncService::new(
        &test_config_with_mapping("https://example.invalid", 2, "obj-1"),
        2,
        4,
        FakeSource::with(Some(schedule.clone())),
        Arc::clone(&device_sync),
    );

    service.run_once().await;

    let calls = device_sync.calls();
    assert_eq!(calls.len(), 1);
    assert_eq!(calls[0].0, 2);
    assert_eq!(calls[0].1, 4);
    // R6: the schedule is forwarded as loaded, server checksum and all — never rebuilt.
    assert_eq!(calls[0].2, schedule);
}

/// `RunOnceAsync` with a source that produced nothing — C#'s `!result.Success || result.Schedule
/// is null` early return.
#[tokio::test]
async fn run_once_without_a_schedule_writes_nothing() {
    let device_sync = Arc::new(FakeDeviceSync::default());
    let service = OperatingHoursAutoSyncService::new(
        &test_config_with_mapping("https://example.invalid", 2, "obj-1"),
        2,
        4,
        FakeSource::with(None),
        Arc::clone(&device_sync),
    );

    service.run_once().await;

    assert!(device_sync.calls().is_empty());
}

/// `GetDelayToNextTopOfHour_ReturnsRemainingTimeToNextHour` — 16:12:30 → 47.5 minutes.
#[test]
fn delay_to_next_top_of_hour_returns_the_remaining_time() {
    let now = FixedOffset::east_opt(0)
        .expect("UTC is a valid offset")
        .with_ymd_and_hms(2026, 5, 19, 16, 12, 30)
        .single()
        .expect("an unambiguous timestamp");

    assert_eq!(
        delay_to_next_top_of_hour(&now),
        Duration::from_secs(47 * 60 + 30)
    );
}

/// Exactly at the top of an hour C# computes `nextHour - now` = a full hour, not zero — which is
/// what keeps the loop from spinning when a pass happens to land on the minute.
#[test]
fn delay_at_the_top_of_the_hour_is_a_full_hour() {
    let now = FixedOffset::east_opt(0)
        .expect("UTC is a valid offset")
        .with_ymd_and_hms(2026, 5, 19, 16, 0, 0)
        .single()
        .expect("an unambiguous timestamp");

    assert_eq!(delay_to_next_top_of_hour(&now), Duration::from_secs(3600));
}

/// A non-whole-hour zone (`+05:45`, Asia/Kathmandu) still gets the time to *its* next top of
/// hour, because the minute is read in local time as `DateTimeOffset` does.
#[test]
fn delay_respects_a_non_whole_hour_offset() {
    let now = FixedOffset::east_opt(5 * 3600 + 45 * 60)
        .expect("+05:45 is a valid offset")
        .with_ymd_and_hms(2026, 5, 19, 16, 12, 30)
        .single()
        .expect("an unambiguous timestamp");

    assert_eq!(
        delay_to_next_top_of_hour(&now),
        Duration::from_secs(47 * 60 + 30)
    );
}

/// `Start_MissingApiKey_DoesNotLoadSchedule` — `docs/architecture.md` §10 item 10.
#[tokio::test]
async fn run_without_an_api_key_does_not_load_the_schedule() {
    let mut config = test_config_with_mapping("https://example.invalid", 2, "obj-1");
    config.api_key = "   ".to_owned();
    let source = Arc::new(FakeSource::with(Some(test_schedule())));
    let device_sync = Arc::new(FakeDeviceSync::default());
    let service = OperatingHoursAutoSyncService::new(
        &config,
        2,
        4,
        Arc::clone(&source),
        Arc::clone(&device_sync),
    );

    assert!(!service.is_startable());
    // An uncancelled token: a service that ignored the guard would loop for an hour here.
    service.run(CancellationToken::new()).await;

    assert_eq!(source.load_count(), 0);
    assert!(device_sync.calls().is_empty());
}

/// `Start` runs one pass immediately (C# calls `RunOnceAsync` before its first `Task.Delay`), and
/// `Stop` ends the loop — the pair `WindowEvent::CloseRequested` depends on.
#[tokio::test]
async fn run_syncs_once_immediately_then_stops_on_cancel() {
    let source = Arc::new(FakeSource::with(Some(test_schedule())));
    let device_sync = Arc::new(FakeDeviceSync::default());
    let service = Arc::new(OperatingHoursAutoSyncService::new(
        &test_config_with_mapping("https://example.invalid", 2, "obj-1"),
        2,
        4,
        Arc::clone(&source),
        Arc::clone(&device_sync),
    ));

    let cancel = CancellationToken::new();
    let task = tokio::spawn({
        let service = Arc::clone(&service);
        let cancel = cancel.clone();
        async move { service.run(cancel).await }
    });

    support::wait_until("the immediate first pass", || source.load_count() >= 1).await;
    // The second pass is an hour out, so cancelling now must end the loop rather than wait.
    cancel.cancel();
    task.await.expect("the auto-sync loop finishes promptly");

    assert_eq!(source.load_count(), 1);
    assert_eq!(device_sync.calls().len(), 1);
}

/// `ops://autosync-countdown`'s payload must serialize with the TS listener's field name
/// (`AutosyncCountdownBadge.tsx`'s `secondsRemaining`), not Rust's `seconds_remaining`.
#[test]
fn countdown_payload_serializes_as_camel_case() {
    let payload = AutosyncCountdownPayload {
        seconds_remaining: 60,
    };

    assert_eq!(
        serde_json::to_string(&payload).expect("serializable"),
        r#"{"secondsRemaining":60}"#,
    );
}
