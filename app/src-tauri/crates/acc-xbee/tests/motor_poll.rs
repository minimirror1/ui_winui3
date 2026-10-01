//! Port of the `EnsureMotorsPollingState`/`RunMotorsPollingLoopAsync` half of
//! `DeviceDetailViewModel.cs:212-286`, against fakes for the motor-state sink, the selected
//! device/merge target and the settings live-read — no COM port, no Tauri.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use acc_protocol::motors::MotorStatePatch;
use acc_xbee::motor_poll::{MotorPollingPoller, MotorPollingSettings, MotorPollingTarget, MotorStatusSink};
use acc_xbee::{BoxFuture, SerialError, TokioSpawner};

/// Answers every GET_MOTOR_STATE for `device_id` with the same patch set, forever.
#[derive(Default)]
struct FakeSink {
    patches: Mutex<HashMap<u8, Vec<MotorStatePatch>>>,
}

impl FakeSink {
    fn new(patches: impl IntoIterator<Item = (u8, Vec<MotorStatePatch>)>) -> Self {
        Self {
            patches: Mutex::new(patches.into_iter().collect()),
        }
    }
}

impl MotorStatusSink for FakeSink {
    fn get_motor_state(&self, device_id: u8) -> BoxFuture<'_, Result<Vec<MotorStatePatch>, SerialError>> {
        let patches = self
            .patches
            .lock()
            .expect("patches mutex poisoned")
            .get(&device_id)
            .cloned()
            .unwrap_or_default();
        Box::pin(async move { Ok(patches) })
    }
}

/// `SelectedDevice`'s id (`None` while nothing is selected) plus a count of merge calls.
struct FakeTarget {
    device_id: Mutex<Option<u8>>,
    applied: Mutex<Vec<(u8, Vec<MotorStatePatch>)>>,
}

impl FakeTarget {
    fn new(device_id: Option<u8>) -> Self {
        Self {
            device_id: Mutex::new(device_id),
            applied: Mutex::new(Vec::new()),
        }
    }

    fn applied_count(&self) -> usize {
        self.applied.lock().expect("applied mutex poisoned").len()
    }
}

impl MotorPollingTarget for FakeTarget {
    fn device_id(&self) -> Option<u8> {
        *self.device_id.lock().expect("device_id mutex poisoned")
    }

    fn apply(&self, device_id: u8, patches: Vec<MotorStatePatch>) {
        self.applied
            .lock()
            .expect("applied mutex poisoned")
            .push((device_id, patches));
    }
}

/// `IsMotorPollingEnabled` / `MotorPollingIntervalMs`, both live-read.
struct FakeSettings {
    enabled: AtomicBool,
    interval_ms: AtomicU32,
}

impl FakeSettings {
    fn new(enabled: bool, interval_ms: u32) -> Self {
        Self {
            enabled: AtomicBool::new(enabled),
            interval_ms: AtomicU32::new(interval_ms),
        }
    }

    fn set_interval_ms(&self, interval_ms: u32) {
        self.interval_ms.store(interval_ms, Ordering::SeqCst);
    }
}

impl MotorPollingSettings for FakeSettings {
    fn is_motor_polling_enabled(&self) -> bool {
        self.enabled.load(Ordering::SeqCst)
    }

    fn motor_polling_interval_ms(&self) -> u32 {
        self.interval_ms.load(Ordering::SeqCst)
    }
}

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
async fn ensure_does_not_start_without_a_selected_device() {
    let sink = Arc::new(FakeSink::new([]));
    let target = Arc::new(FakeTarget::new(None));
    let settings = Arc::new(FakeSettings::new(true, 50));
    let mut poller = MotorPollingPoller::new(sink, target.clone(), settings);

    poller.ensure(&TokioSpawner, true, false);

    assert!(!poller.is_running());
    tokio::time::sleep(Duration::from_millis(80)).await;
    assert_eq!(target.applied_count(), 0);
}

#[tokio::test]
async fn ensure_does_not_start_while_the_toggle_is_off() {
    let sink = Arc::new(FakeSink::new([(2, vec![])]));
    let target = Arc::new(FakeTarget::new(Some(2)));
    let settings = Arc::new(FakeSettings::new(false, 50));
    let mut poller = MotorPollingPoller::new(sink, target, settings);

    poller.ensure(&TokioSpawner, true, false);

    assert!(!poller.is_running());
}

#[tokio::test]
async fn ensure_does_not_start_while_the_tab_is_not_allowed() {
    let sink = Arc::new(FakeSink::new([(2, vec![])]));
    let target = Arc::new(FakeTarget::new(Some(2)));
    let settings = Arc::new(FakeSettings::new(true, 50));
    let mut poller = MotorPollingPoller::new(sink, target, settings);

    // `allowed = false` — tab switched away from Overview, or the page not yet mounted.
    poller.ensure(&TokioSpawner, false, false);

    assert!(!poller.is_running());
}

#[tokio::test]
async fn running_loop_refreshes_immediately_and_then_on_the_interval() {
    let patch = MotorStatePatch {
        id: 1,
        position: Some(45.0),
        ..MotorStatePatch::default()
    };
    let sink = Arc::new(FakeSink::new([(2, vec![patch.clone()])]));
    let target = Arc::new(FakeTarget::new(Some(2)));
    let settings = Arc::new(FakeSettings::new(true, 50));
    let mut poller = MotorPollingPoller::new(sink, target.clone(), settings);

    poller.ensure(&TokioSpawner, true, false);
    assert!(poller.is_running());

    // The immediate pass before the first interval tick.
    wait_until("the immediate refresh", || target.applied_count() >= 1).await;

    wait_until("at least three refreshes on the interval", || target.applied_count() >= 3).await;
    let applied = target.applied.lock().expect("applied mutex poisoned");
    for (device_id, patches) in applied.iter() {
        assert_eq!(*device_id, 2);
        assert_eq!(patches, &vec![patch.clone()]);
    }
    drop(applied);

    poller.stop();
}

#[tokio::test]
async fn ensure_is_a_no_op_while_already_running_unless_told_to_restart() {
    let sink = Arc::new(FakeSink::new([(2, vec![])]));
    let target = Arc::new(FakeTarget::new(Some(2)));
    let settings = Arc::new(FakeSettings::new(true, 50));
    let mut poller = MotorPollingPoller::new(sink, target.clone(), settings.clone());

    poller.ensure(&TokioSpawner, true, false);
    wait_until("the first immediate refresh", || target.applied_count() >= 1).await;

    // Same toggle flip, no interval change — the running loop is left alone.
    poller.ensure(&TokioSpawner, true, false);
    let count_before_restart = target.applied_count();

    // `OnMotorPollingIntervalMsChanged` — a changed interval restarts the loop, which means a
    // second immediate refresh fires right away.
    settings.set_interval_ms(50);
    poller.ensure(&TokioSpawner, true, true);
    wait_until(
        "a fresh immediate refresh after the restart",
        || target.applied_count() > count_before_restart,
    )
    .await;

    poller.stop();
}

#[tokio::test]
async fn stop_cancels_a_running_loop() {
    let sink = Arc::new(FakeSink::new([(2, vec![])]));
    let target = Arc::new(FakeTarget::new(Some(2)));
    let settings = Arc::new(FakeSettings::new(true, 50));
    let mut poller = MotorPollingPoller::new(sink, target.clone(), settings);

    poller.ensure(&TokioSpawner, true, false);
    wait_until("the immediate refresh", || target.applied_count() >= 1).await;

    poller.stop();
    assert!(!poller.is_running());

    let after_stop = target.applied_count();
    tokio::time::sleep(Duration::from_millis(150)).await;
    assert_eq!(target.applied_count(), after_stop, "no refresh after stop()");
}
