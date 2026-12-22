//! Port of
//! `legacy-winui/.../AnimatronicsControlCenter.Tests/BackendDashboardSyncServiceTests.cs`.
//!
//! The WinUI tests assert "did not ping" through a `FakeSerialService` the service never gets
//! handed. The Rust service cannot ping at all — it only owns a monitoring client — so the
//! equivalent assertion is that every request the transport saw is a `POST .../logs`, which is
//! the property those tests were protecting (`/power` is the SSE path, never this loop's).
//!
//! `WaitAsync`'s 2-second budget is [`support::wait_until`].

mod support;

use std::sync::Arc;
use std::time::Duration;

use acc_backend::dashboard_sync::{BackendDashboardSyncService, DeviceRoster};
use acc_backend::error::TransportError;
use acc_backend::http::{BoxFuture, HttpRequest, HttpResponse, HttpTransport};
use acc_core::{Device, MotionState};
use acc_protocol::motors::MotorState;
use acc_protocol::PowerStatus;
use support::{test_config_with_mapping, AccumulatingTransport};
use tokio_util::sync::CancellationToken;

/// `TestSettings()` — a mapped device 2 and 3, an API key, and the 1-second interval floor the
/// WinUI tests use so two passes fit inside their wait.
fn config() -> acc_backend::BackendConfig {
    let mut config = test_config_with_mapping("https://example.invalid", 2, "obj-2");
    config.device_object_mappings.insert(3, "obj-3".to_owned());
    config.sync_interval_seconds = 1;
    config
}

fn service(
    transport: &Arc<AccumulatingTransport>,
    config: acc_backend::BackendConfig,
    roster: &Arc<DeviceRoster>,
) -> BackendDashboardSyncService<Arc<AccumulatingTransport>> {
    BackendDashboardSyncService::new(Arc::clone(transport), config, None, Arc::clone(roster))
}

/// Runs the loop until `condition` holds, then cancels and waits for it to finish.
async fn run_until(
    service: BackendDashboardSyncService<Arc<AccumulatingTransport>>,
    label: &str,
    condition: impl FnMut() -> bool,
) {
    let cancel = CancellationToken::new();
    let task = tokio::spawn({
        let cancel = cancel.clone();
        async move { service.run(cancel).await }
    });

    support::wait_until(label, condition).await;
    cancel.cancel();
    task.await.expect("the sync loop finishes");
}

/// `Start_SendsDevicesAndDoesNotPing`.
#[tokio::test]
async fn start_sends_every_rostered_device_and_never_pings() {
    let transport = Arc::new(AccumulatingTransport::new());
    let roster = Arc::new(DeviceRoster::new());
    roster.replace(vec![Device::new(2), Device::new(3)]);

    run_until(
        service(&transport, config(), &roster),
        "two object logs",
        || transport.request_count() >= 2,
    )
    .await;

    let requests = transport.requests();
    assert_eq!(
        requests[0].url,
        "https://example.invalid/v1/service/objects/obj-2/logs"
    );
    assert_eq!(
        requests[1].url,
        "https://example.invalid/v1/service/objects/obj-3/logs"
    );
    // The C# "did not ping" assertion: nothing but log uploads ever leaves this loop.
    for request in &requests {
        assert!(request.url.ends_with("/logs"), "{}", request.url);
        assert!(!request.url.contains("/power"), "{}", request.url);
    }
}

/// `Start_SendsSnapshotDevicesWithoutPinging` — the loop uploads the state the dashboard handed
/// it rather than re-reading the device.
#[tokio::test]
async fn start_uploads_the_rostered_snapshot_as_is() {
    let transport = Arc::new(AccumulatingTransport::new());
    let roster = Arc::new(DeviceRoster::new());
    let mut device = Device::new(2);
    device.power_status = PowerStatus::On;
    device.motion_state = MotionState::Playing;
    roster.replace(vec![device]);

    run_until(
        service(&transport, config(), &roster),
        "one object log",
        || transport.request_count() >= 1,
    )
    .await;

    let body = transport.requests()[0]
        .body
        .clone()
        .expect("a body was sent");
    assert!(body.contains(r#""power_status":"ON""#), "{body}");
    assert!(body.contains(r#""operation_status":"PLAY""#), "{body}");
}

/// `Start_SendsExistingDisconnectedSnapshot` — a disconnected snapshot is still uploaded, motor
/// rows and all.
#[tokio::test]
async fn start_uploads_a_disconnected_snapshot() {
    let transport = Arc::new(AccumulatingTransport::new());
    let roster = Arc::new(DeviceRoster::new());
    let mut device = Device::new(2);
    device.is_connected = false;
    device.power_status = PowerStatus::Off;
    device.motion_state = MotionState::Stopped;
    device.status_message = "Disconnected".to_owned();
    device.motors.push(MotorState {
        id: 2,
        motor_type: "DEVICE".to_owned(),
        status: "Disconnected".to_owned(),
        ..MotorState::default()
    });
    roster.replace(vec![device]);

    run_until(
        service(&transport, config(), &roster),
        "one object log",
        || transport.request_count() >= 1,
    )
    .await;

    let body = transport.requests()[0]
        .body
        .clone()
        .expect("a body was sent");
    assert!(body.contains(r#""power_status":"OFF""#), "{body}");
    // `sent.Motors[0]` — the disconnected motor row travels as one `error_data` entry.
    assert!(body.contains(r#""boardType":"DEVICE""#), "{body}");
    assert!(body.contains(r#""errorCode":"Disconnected""#), "{body}");
}

/// `Start_Disabled_DoesNotPingOrSend`.
#[tokio::test]
async fn start_with_backend_sync_disabled_sends_nothing() {
    let transport = Arc::new(AccumulatingTransport::new());
    let roster = Arc::new(DeviceRoster::new());
    roster.replace(vec![Device::new(2)]);
    let mut config = config();
    config.is_backend_sync_enabled = false;

    let service = service(&transport, config, &roster);
    assert!(!service.is_startable());

    let cancel = CancellationToken::new();
    service.run(cancel).await;

    assert_eq!(transport.request_count(), 0);
}

/// `Start_MissingApiKey_DoesNotSend` — `docs/architecture.md` §10 item 10.
#[tokio::test]
async fn start_without_an_api_key_sends_nothing() {
    let transport = Arc::new(AccumulatingTransport::new());
    let roster = Arc::new(DeviceRoster::new());
    roster.replace(vec![Device::new(2)]);
    let mut config = config();
    config.api_key = "   ".to_owned();

    let service = service(&transport, config, &roster);
    assert!(!service.is_startable());

    // An uncancelled token: a service that ignored the guard would loop forever here instead of
    // returning, so this also pins that the guard is checked before the first pass.
    service.run(CancellationToken::new()).await;

    assert_eq!(transport.request_count(), 0);
}

/// `Math.Max(1, BackendSyncIntervalSeconds)` — the Phase 7 floor, read through the service.
#[tokio::test]
async fn interval_floors_at_one_second() {
    let transport = Arc::new(AccumulatingTransport::new());
    let roster = Arc::new(DeviceRoster::new());

    let mut zero = config();
    zero.sync_interval_seconds = 0;
    assert_eq!(
        service(&transport, zero, &roster).interval(),
        Duration::from_secs(1)
    );

    let mut five = config();
    five.sync_interval_seconds = 5;
    assert_eq!(
        service(&transport, five, &roster).interval(),
        Duration::from_secs(5)
    );
}

/// `ReplaceDevices` — the loop reads the roster every pass, so a replacement mid-run changes what
/// goes out next without restarting anything.
#[tokio::test]
async fn replacing_the_roster_changes_the_next_pass() {
    let transport = Arc::new(AccumulatingTransport::new());
    let roster = Arc::new(DeviceRoster::new());
    assert!(roster.is_empty());
    roster.replace(vec![Device::new(2)]);
    assert_eq!(roster.len(), 1);

    let cancel = CancellationToken::new();
    let service = service(&transport, config(), &roster);
    let task = tokio::spawn({
        let cancel = cancel.clone();
        async move { service.run(cancel).await }
    });

    support::wait_until("the first pass", || transport.request_count() >= 1).await;
    roster.replace(vec![Device::new(3)]);
    support::wait_until("the second pass", || transport.request_count() >= 2).await;

    cancel.cancel();
    task.await.expect("the sync loop finishes");

    let requests = transport.requests();
    assert!(requests[0].url.contains("obj-2"), "{}", requests[0].url);
    assert!(
        requests
            .last()
            .expect("a last request")
            .url
            .contains("obj-3"),
        "{}",
        requests.last().expect("a last request").url
    );
}

/// `DeviceRoster::update` (Phase 15) — the device-status polling loop's write-back path.
#[test]
fn update_mutates_the_matching_device_in_place() {
    let roster = DeviceRoster::new();
    roster.replace(vec![Device::new(2), Device::new(3)]);

    roster.update(3, |device| device.is_connected = true);

    let snapshot = roster.snapshot();
    assert!(!snapshot[0].is_connected);
    assert!(snapshot[1].is_connected);
}

/// `Devices.FirstOrDefault` finding nothing — a silent no-op, not a panic.
#[test]
fn update_is_a_no_op_for_an_id_the_roster_does_not_hold() {
    let roster = DeviceRoster::new();
    roster.replace(vec![Device::new(2)]);

    roster.update(99, |device| device.is_connected = true);

    assert!(!roster.snapshot()[0].is_connected);
}

/// `DeviceRoster::upsert` (§10 F5) — replaces the matching id in place rather than appending a
/// second entry for it.
#[test]
fn upsert_replaces_the_matching_device_in_place() {
    let roster = DeviceRoster::new();
    roster.replace(vec![Device::new(2), Device::new(3)]);

    let mut replacement = Device::new(3);
    replacement.is_connected = true;
    roster.upsert(replacement);

    let snapshot = roster.snapshot();
    assert_eq!(snapshot.len(), 2);
    assert!(snapshot.iter().find(|device| device.id == 3).unwrap().is_connected);
}

/// `DeviceRoster::upsert` for an id the roster does not already hold — appends it rather than
/// requiring a caller to read the roster back out first.
#[test]
fn upsert_appends_a_new_device() {
    let roster = DeviceRoster::new();
    roster.replace(vec![Device::new(2)]);

    roster.upsert(Device::new(5));

    let snapshot = roster.snapshot();
    assert_eq!(snapshot.len(), 2);
    assert!(snapshot.iter().any(|device| device.id == 5));
}

/// Cancellation ends the loop even while the roster still has work queued, which is what
/// `WindowEvent::CloseRequested` relies on.
#[tokio::test]
async fn cancelling_stops_the_loop() {
    let transport = Arc::new(AccumulatingTransport::new());
    let roster = Arc::new(DeviceRoster::new());
    roster.replace(vec![Device::new(2)]);

    let cancel = CancellationToken::new();
    let service = service(&transport, config(), &roster);
    let task = tokio::spawn({
        let cancel = cancel.clone();
        async move { service.run(cancel).await }
    });

    support::wait_until("the first pass", || transport.request_count() >= 1).await;
    cancel.cancel();
    task.await.expect("the sync loop finishes promptly");

    let after_stop = transport.request_count();
    tokio::time::sleep(Duration::from_millis(50)).await;
    assert_eq!(
        transport.request_count(),
        after_stop,
        "no further uploads after the token fired"
    );
}

/// Runs `during_send` while each request is in flight, standing in for the dashboard writing to
/// the roster during a slow upload.
struct MutatingTransport {
    recorder: AccumulatingTransport,
    during_send: Box<dyn Fn() + Send + Sync>,
}

impl MutatingTransport {
    fn new(during_send: impl Fn() + Send + Sync + 'static) -> Arc<Self> {
        Arc::new(Self {
            recorder: AccumulatingTransport::new(),
            during_send: Box::new(during_send),
        })
    }
}

impl HttpTransport for MutatingTransport {
    fn send(&self, request: HttpRequest) -> BoxFuture<'_, Result<HttpResponse, TransportError>> {
        (self.during_send)();
        self.recorder.send(request)
    }
}

/// A later device's upload carries what the roster says when it goes out, not what it said when
/// the pass began.
#[tokio::test]
async fn each_upload_uses_the_state_at_send_time() {
    let roster = Arc::new(DeviceRoster::new());
    roster.replace(vec![Device::new(2), Device::new(3)]);
    let transport = MutatingTransport::new({
        let roster = Arc::clone(&roster);
        move || {
            roster.update(3, |device| {
                device.power_status = PowerStatus::On;
                device.motion_state = MotionState::Playing;
            })
        }
    });
    let service = BackendDashboardSyncService::new(Arc::clone(&transport), config(), None, roster);

    service.sync_once(&CancellationToken::new()).await;

    let requests = transport.recorder.requests();
    assert_eq!(requests.len(), 2);
    let body = requests[1].body.as_deref().expect("a body was sent");
    assert!(body.contains(r#""power_status":"ON""#), "{body}");
    assert!(body.contains(r#""operation_status":"PLAY""#), "{body}");
}

/// A device that leaves the roster mid-pass is not uploaded, and the ones after it still are.
#[tokio::test]
async fn a_device_removed_mid_pass_is_skipped() {
    let roster = Arc::new(DeviceRoster::new());
    roster.replace(vec![Device::new(2), Device::new(3), Device::new(4)]);
    let transport = MutatingTransport::new({
        let roster = Arc::clone(&roster);
        move || roster.replace(vec![Device::new(2), Device::new(4)])
    });
    let mut config = config();
    config.device_object_mappings.insert(4, "obj-4".to_owned());
    let service = BackendDashboardSyncService::new(Arc::clone(&transport), config, None, roster);

    service.sync_once(&CancellationToken::new()).await;

    let urls: Vec<String> = transport
        .recorder
        .requests()
        .into_iter()
        .map(|request| request.url)
        .collect();
    assert_eq!(
        urls,
        [
            "https://example.invalid/v1/service/objects/obj-2/logs",
            "https://example.invalid/v1/service/objects/obj-4/logs",
        ]
    );
}
