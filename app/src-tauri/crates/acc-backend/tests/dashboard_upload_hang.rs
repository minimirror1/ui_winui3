//! Leak audit H1 — a backend that accepts `POST .../logs` and never answers.
//!
//! Before the fix the upload had no timeout and ignored the cancel token, so one silent backend
//! stopped every later upload, and each stop/restart left the old loop task and its socket
//! behind. The server here is a real `127.0.0.1` listener that counts connections it accepted
//! and connections the client closed, so a lingering request shows up as `accepted > closed`.

mod support;

use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Weak};
use std::time::{Duration, Instant};

use acc_backend::dashboard_sync::{BackendDashboardSyncService, DeviceRoster};
use acc_backend::http::{BoxFuture, ReqwestTransport};
use acc_backend::services::{BackendServiceSupervisor, ServiceTask, TokioSpawner};
use acc_backend::traffic::BackendTrafficPhase;
use acc_backend::BackendTrafficTap;
use acc_core::Device;
use support::{tap_handle, test_config_with_mapping, wait_until};
use tokio::io::AsyncReadExt;
use tokio::net::TcpListener;
use tokio_util::sync::CancellationToken;

/// Accepts, reads whatever the client sends, never writes a byte; counts the client's close.
struct HungServer {
    base_url: String,
    accepted: Arc<AtomicUsize>,
    closed: Arc<AtomicUsize>,
}

impl HungServer {
    async fn spawn() -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base_url = format!("http://{}", listener.local_addr().unwrap());
        let accepted = Arc::new(AtomicUsize::new(0));
        let closed = Arc::new(AtomicUsize::new(0));

        let (accepted_in, closed_in) = (Arc::clone(&accepted), Arc::clone(&closed));
        tokio::spawn(async move {
            while let Ok((mut stream, _)) = listener.accept().await {
                accepted_in.fetch_add(1, Ordering::SeqCst);
                let closed = Arc::clone(&closed_in);
                tokio::spawn(async move {
                    let mut buf = [0_u8; 1024];
                    while matches!(stream.read(&mut buf).await, Ok(n) if n > 0) {}
                    closed.fetch_add(1, Ordering::SeqCst);
                });
            }
        });

        Self {
            base_url,
            accepted,
            closed,
        }
    }

    fn accepted(&self) -> usize {
        self.accepted.load(Ordering::SeqCst)
    }

    fn closed(&self) -> usize {
        self.closed.load(Ordering::SeqCst)
    }
}

type Service = BackendDashboardSyncService<ReqwestTransport>;

fn service(
    server: &HungServer,
    transport: ReqwestTransport,
    devices: &[i32],
    tap: Option<&Arc<BackendTrafficTap>>,
) -> Service {
    let mut config = test_config_with_mapping(&server.base_url, devices[0], "obj-0");
    for (index, id) in devices.iter().enumerate() {
        config
            .device_object_mappings
            .insert(*id, format!("obj-{index}"));
    }
    config.sync_interval_seconds = 1;

    let roster = Arc::new(DeviceRoster::new());
    roster.replace(devices.iter().copied().map(Device::new).collect());
    BackendDashboardSyncService::new(transport, config, tap.map(tap_handle), roster)
}

/// A transport that only times out after `total`, connect bounded at 1 s.
fn timing_out(total: Duration) -> ReqwestTransport {
    ReqwestTransport::with_timeouts(Duration::from_secs(1), total).unwrap()
}

/// (a) The request timeout ends the hang: the device is reported as failed and the pass moves on
/// to the next device instead of waiting forever.
#[tokio::test]
async fn hung_upload_times_out_and_the_pass_moves_on() {
    let server = HungServer::spawn().await;
    let tap = Arc::new(BackendTrafficTap::new());
    let total = Duration::from_millis(200);
    let service = service(&server, timing_out(total), &[2, 3], Some(&tap));

    let started = Instant::now();
    tokio::time::timeout(
        Duration::from_secs(2),
        service.sync_once(&CancellationToken::new()),
    )
    .await
    .expect("both hung uploads time out within the bound");
    let elapsed = started.elapsed();

    assert!(
        elapsed >= total * 2,
        "each upload waited its timeout: {elapsed:?}"
    );
    assert_eq!(
        server.accepted(),
        2,
        "the second device was still attempted"
    );
    wait_until("both timed-out sockets closed", || server.closed() == 2).await;

    let errors = tap
        .entries()
        .into_iter()
        .filter(|entry| entry.phase == BackendTrafficPhase::Error)
        .count();
    assert_eq!(
        errors, 2,
        "each timeout is reported through the traffic tap"
    );
}

/// (a, cont.) A timeout is one failed pass, not a retry trigger: the next attempt still waits the
/// configured interval (1 s floor).
#[tokio::test]
async fn timed_out_upload_waits_the_interval_before_retrying() {
    let server = HungServer::spawn().await;
    let service = service(&server, timing_out(Duration::from_millis(100)), &[2], None);

    let cancel = CancellationToken::new();
    let task = tokio::spawn({
        let cancel = cancel.clone();
        async move { service.run(cancel).await }
    });

    wait_until("first upload accepted", || server.accepted() == 1).await;
    wait_until("first upload timed out", || server.closed() == 1).await;
    tokio::time::sleep(Duration::from_millis(500)).await;
    assert_eq!(server.accepted(), 1, "no tight retry after a timeout");

    wait_until("next tick's upload", || server.accepted() == 2).await;
    cancel.cancel();
    task.await.unwrap();
}

/// (c) Shutdown cancels an in-flight hung upload promptly — with the production 60 s timeout,
/// so only cancellation can be what frees it — and drops its connection.
#[tokio::test]
async fn cancel_aborts_a_hung_upload_promptly() {
    let server = HungServer::spawn().await;
    let service = service(&server, ReqwestTransport::rest().unwrap(), &[2], None);

    let cancel = CancellationToken::new();
    let task = tokio::spawn({
        let cancel = cancel.clone();
        async move { service.run(cancel).await }
    });
    wait_until("upload in flight", || server.accepted() == 1).await;

    cancel.cancel();
    tokio::time::timeout(Duration::from_millis(500), task)
        .await
        .expect("the loop returns promptly after cancel")
        .unwrap();
    wait_until("hung socket closed", || server.closed() == 1).await;
}

/// (b) The settings-save path: stop + start through the supervisor while the upload is hung,
/// many times over. Every old loop must end and every old connection must close.
#[tokio::test]
async fn repeated_restarts_during_a_hung_upload_leave_nothing_behind() {
    const RESTARTS: usize = 50;

    let server = HungServer::spawn().await;
    let mut supervisor = BackendServiceSupervisor::new(Arc::new(TokioSpawner));
    let mut services: Vec<Weak<Service>> = Vec::new();

    for round in 1..=RESTARTS {
        let service = Arc::new(service(
            &server,
            ReqwestTransport::rest().unwrap(),
            &[2],
            None,
        ));
        services.push(Arc::downgrade(&service));
        let config = test_config_with_mapping(&server.base_url, 2, "obj-0");
        let task: ServiceTask =
            Box::new(move |cancel: CancellationToken| -> BoxFuture<'static, ()> {
                Box::pin(async move { service.run(cancel).await })
            });

        assert_eq!(supervisor.start(true, &config, vec![task]), 1);
        wait_until("this round's upload in flight", || {
            server.accepted() == round
        })
        .await;
        supervisor.stop();
    }

    wait_until("every hung socket closed", || server.closed() == RESTARTS).await;
    wait_until("every old loop task ended", || {
        services.iter().all(|service| service.strong_count() == 0)
    })
    .await;
    assert_eq!(server.accepted(), RESTARTS);
}
