//! Port of the `EnsureStatusPolling`/`RunStatusPollingLoopAsync` half of
//! `DashboardViewModel.cs:182-245`, against fakes for the ping sink, the device roster/apply
//! sink and the settings live-read — no COM port, no Tauri.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use acc_core::Device;
use acc_xbee::status_poll::{DeviceStatusPingSink, DeviceStatusPoller, DeviceStatusSink, PingResult, StatusPollingSettings};
use acc_xbee::{BoxFuture, SerialError, TokioSpawner};

/// Answers every ping id in `responses`, [`PingResult::NoReply`] for anything else.
#[derive(Default)]
struct FakePing {
    responses: Mutex<HashMap<u8, Option<Device>>>,
}

impl FakePing {
    fn new(responses: impl IntoIterator<Item = (u8, Option<Device>)>) -> Self {
        Self {
            responses: Mutex::new(responses.into_iter().collect()),
        }
    }
}

impl DeviceStatusPingSink for FakePing {
    fn ping(&self, device_id: u8) -> BoxFuture<'_, Result<PingResult, SerialError>> {
        let result = self
            .responses
            .lock()
            .expect("responses mutex poisoned")
            .get(&device_id)
            .cloned()
            .unwrap_or(None)
            .map_or(PingResult::NoReply, PingResult::Reply);
        Box::pin(async move { Ok(result) })
    }
}

/// The dashboard's roster (`device_ids`) plus what every pass applied (`apply`), recorded in
/// call order.
#[derive(Default)]
struct FakeSink {
    ids: Mutex<Vec<u8>>,
    applied: Mutex<Vec<(u8, PingResult)>>,
}

impl FakeSink {
    fn with_ids(ids: impl IntoIterator<Item = u8>) -> Self {
        Self {
            ids: Mutex::new(ids.into_iter().collect()),
            applied: Mutex::new(Vec::new()),
        }
    }

    fn applied_count(&self) -> usize {
        self.applied.lock().expect("applied mutex poisoned").len()
    }
}

impl DeviceStatusSink for FakeSink {
    fn device_ids(&self) -> Vec<u8> {
        self.ids.lock().expect("ids mutex poisoned").clone()
    }

    fn apply(&self, device_id: u8, result: PingResult) {
        self.applied
            .lock()
            .expect("applied mutex poisoned")
            .push((device_id, result));
    }
}

/// `IsPeriodicPingEnabled` toggled live, `PingIntervalSeconds` fixed at the 100 ms floor so a
/// handful of passes fit inside a test's budget.
struct FakeSettings {
    enabled: std::sync::atomic::AtomicBool,
}

impl FakeSettings {
    fn new(enabled: bool) -> Self {
        Self {
            enabled: std::sync::atomic::AtomicBool::new(enabled),
        }
    }

    fn set_enabled(&self, enabled: bool) {
        self.enabled.store(enabled, std::sync::atomic::Ordering::SeqCst);
    }
}

impl StatusPollingSettings for FakeSettings {
    fn is_periodic_ping_enabled(&self) -> bool {
        self.enabled.load(std::sync::atomic::Ordering::SeqCst)
    }

    fn ping_interval_seconds(&self) -> f64 {
        0.1
    }
}

/// Polls `condition` for up to two seconds of real time before giving up — the same budget
/// `acc_backend`'s test support uses for its background-loop tests.
async fn wait_until(label: &str, mut condition: impl FnMut() -> bool) {
    for _ in 0..200 {
        if condition() {
            return;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    panic!("timed out waiting for: {label}");
}

#[tokio::test]
async fn ensure_does_not_start_when_periodic_ping_is_disabled() {
    let ping = Arc::new(FakePing::new([]));
    let sink = Arc::new(FakeSink::with_ids([2]));
    let settings = Arc::new(FakeSettings::new(false));
    let mut poller = DeviceStatusPoller::new(ping, sink.clone(), settings);

    poller.ensure(&TokioSpawner);

    assert!(!poller.is_running());
    tokio::time::sleep(Duration::from_millis(150)).await;
    assert_eq!(sink.applied_count(), 0);
}

#[tokio::test]
async fn ensure_does_not_start_when_the_roster_is_empty() {
    let ping = Arc::new(FakePing::new([]));
    let sink = Arc::new(FakeSink::with_ids([]));
    let settings = Arc::new(FakeSettings::new(true));
    let mut poller = DeviceStatusPoller::new(ping, sink, settings);

    poller.ensure(&TokioSpawner);

    assert!(!poller.is_running());
}

#[tokio::test]
async fn running_loop_pings_every_rostered_device_each_pass() {
    let device2 = {
        let mut device = Device::new(2);
        device.is_connected = true;
        device
    };
    let ping = Arc::new(FakePing::new([(2, Some(device2.clone())), (3, None)]));
    let sink = Arc::new(FakeSink::with_ids([2, 3]));
    let settings = Arc::new(FakeSettings::new(true));
    let mut poller = DeviceStatusPoller::new(ping, sink.clone(), settings);

    poller.ensure(&TokioSpawner);
    assert!(poller.is_running());

    wait_until("two devices applied at least once", || sink.applied_count() >= 2).await;

    let applied = sink.applied.lock().expect("applied mutex poisoned");
    assert_eq!(applied[0], (2, PingResult::Reply(device2)));
    assert_eq!(applied[1], (3, PingResult::NoReply));

    drop(applied);
    poller.stop();
}

/// A host link that is down (the sink says so, or the port errors) must reach the sink as
/// "nothing was sent", never as a device that did not answer.
#[tokio::test]
async fn a_host_side_failure_is_applied_as_not_sent() {
    struct HostDown;

    impl DeviceStatusPingSink for HostDown {
        fn ping(&self, device_id: u8) -> BoxFuture<'_, Result<PingResult, SerialError>> {
            let result = match device_id {
                2 => Ok(PingResult::NotSent),
                _ => Err(SerialError::Write(std::io::Error::other("port gone"))),
            };
            Box::pin(async move { result })
        }
    }

    let sink = Arc::new(FakeSink::with_ids([2, 3]));
    let settings = Arc::new(FakeSettings::new(true));
    let mut poller = DeviceStatusPoller::new(Arc::new(HostDown), sink.clone(), settings);

    poller.ensure(&TokioSpawner);
    wait_until("both devices applied", || sink.applied_count() >= 2).await;
    poller.stop();

    let applied = sink.applied.lock().expect("applied mutex poisoned");
    assert_eq!(applied[0], (2, PingResult::NotSent));
    assert_eq!(applied[1], (3, PingResult::NotSent));
}

#[tokio::test]
async fn ensure_is_a_no_op_while_already_running() {
    let ping = Arc::new(FakePing::new([(2, None)]));
    let sink = Arc::new(FakeSink::with_ids([2]));
    let settings = Arc::new(FakeSettings::new(true));
    let mut poller = DeviceStatusPoller::new(ping, sink, settings);

    poller.ensure(&TokioSpawner);
    assert!(poller.is_running());
    poller.ensure(&TokioSpawner);
    assert!(poller.is_running());

    poller.stop();
}

#[tokio::test]
async fn turning_periodic_ping_off_stops_the_loop_promptly() {
    let ping = Arc::new(FakePing::new([(2, None)]));
    let sink = Arc::new(FakeSink::with_ids([2]));
    let settings = Arc::new(FakeSettings::new(true));
    let mut poller = DeviceStatusPoller::new(ping, sink.clone(), settings.clone());

    poller.ensure(&TokioSpawner);
    wait_until("at least one pass", || sink.applied_count() >= 1).await;

    settings.set_enabled(false);
    wait_until("the loop stops itself", || !poller.is_running()).await;

    let after_stop = sink.applied_count();
    tokio::time::sleep(Duration::from_millis(150)).await;
    assert_eq!(sink.applied_count(), after_stop, "no pass after the setting turned off");
}

#[tokio::test]
async fn ensure_restarts_a_sweep_that_ended_because_the_setting_was_off() {
    let ping = Arc::new(FakePing::new([(2, None)]));
    let sink = Arc::new(FakeSink::with_ids([2]));
    let settings = Arc::new(FakeSettings::new(true));
    let mut poller = DeviceStatusPoller::new(ping, sink.clone(), settings.clone());

    poller.ensure(&TokioSpawner);
    wait_until("at least one pass", || sink.applied_count() >= 1).await;
    settings.set_enabled(false);
    wait_until("the loop stops itself", || !poller.is_running()).await;
    let after_stop = sink.applied_count();

    settings.set_enabled(true);
    poller.ensure(&TokioSpawner);
    assert!(poller.is_running());
    wait_until("a pass after the restart", || sink.applied_count() > after_stop).await;

    poller.stop();
}

#[tokio::test]
async fn stop_cancels_a_running_loop() {
    let ping = Arc::new(FakePing::new([(2, None)]));
    let sink = Arc::new(FakeSink::with_ids([2]));
    let settings = Arc::new(FakeSettings::new(true));
    let mut poller = DeviceStatusPoller::new(ping, sink.clone(), settings);

    poller.ensure(&TokioSpawner);
    wait_until("at least one pass", || sink.applied_count() >= 1).await;

    poller.stop();
    assert!(!poller.is_running());

    let after_stop = sink.applied_count();
    tokio::time::sleep(Duration::from_millis(150)).await;
    assert_eq!(sink.applied_count(), after_stop, "no pass after stop()");
}

/// Device 2 answers, 3 and 4 do not, 5 cannot be sent to; counts the unanswered sweeps.
#[derive(Default)]
struct CountingPing {
    unanswered: std::sync::atomic::AtomicUsize,
}

impl DeviceStatusPingSink for CountingPing {
    fn ping(&self, device_id: u8) -> BoxFuture<'_, Result<PingResult, SerialError>> {
        let result = match device_id {
            2 => PingResult::Reply(Device::new(2)),
            5 => PingResult::NotSent,
            _ => PingResult::NoReply,
        };
        Box::pin(async move { Ok(result) })
    }

    fn unanswered(&self, _since: std::time::Instant) -> BoxFuture<'_, ()> {
        self.unanswered
            .fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        Box::pin(async {})
    }
}

/// How often two or more sweeps over `ids` reported nobody answering, and the sweeps made.
async fn sweeps_reported_unanswered(ids: &[u8]) -> (usize, usize) {
    let ping = Arc::new(CountingPing::default());
    let sink = Arc::new(FakeSink::with_ids(ids.iter().copied()));
    let settings = Arc::new(FakeSettings::new(true));
    let cancel = tokio_util::sync::CancellationToken::new();
    let stop = async {
        wait_until("two sweeps", || sink.applied_count() >= 2 * ids.len()).await;
        cancel.cancel();
    };
    tokio::join!(
        acc_xbee::status_poll::run(&*ping, &*sink, &*settings, &cancel),
        stop
    );

    (
        ping.unanswered.load(std::sync::atomic::Ordering::SeqCst),
        sink.applied_count() / ids.len(),
    )
}

#[tokio::test]
async fn only_a_sweep_that_every_ping_went_out_on_and_none_answered_is_reported() {
    let (reported, sweeps) = sweeps_reported_unanswered(&[3, 4]).await;
    // The last sweep may be cancelled before its report.
    assert!(
        reported >= sweeps - 1 && reported > 0,
        "{reported} of {sweeps}"
    );

    for ids in [[2, 3], [3, 2], [3, 5], [5, 3]] {
        assert_eq!(sweeps_reported_unanswered(&ids).await.0, 0, "{ids:?}");
    }
}

#[tokio::test]
async fn a_sweep_of_an_empty_roster_is_not_reported() {
    let ping = CountingPing::default();
    let sink = FakeSink::with_ids([]);
    let settings = FakeSettings::new(true);
    let cancel = tokio_util::sync::CancellationToken::new();
    let stop = async {
        tokio::time::sleep(Duration::from_millis(350)).await;
        cancel.cancel();
    };
    tokio::join!(
        acc_xbee::status_poll::run(&ping, &sink, &settings, &cancel),
        stop
    );

    assert_eq!(ping.unanswered.load(std::sync::atomic::Ordering::SeqCst), 0);
}
