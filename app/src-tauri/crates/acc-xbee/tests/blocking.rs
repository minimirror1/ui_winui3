//! `SerialService` must not hold a Tokio async worker while its gate-held section blocks.
//!
//! The service's critical section sleeps (`Clock::sleep_ms` is `std::thread::sleep` in
//! production) and pumps the port with blocking reads. These tests drive it through a clock that
//! really sleeps, on a runtime with a single worker thread, and check that an unrelated task
//! still runs promptly in the meantime. They are the guard for `blocking::run_blocking` being in
//! place around every gate-held body: take it out and the bystander waits out the whole sleep.

mod support;

use std::time::{Duration, Instant};

use acc_protocol::serializer::encode_write_file_chunk;
use acc_protocol::HOST_ID;
use acc_xbee::{Clock, SerialConfig, SerialService};
use tokio::sync::oneshot;

use support::{ManualClock, ScriptedLink};

const DEVICE_ID: u8 = 2;

/// How long one `Clock::sleep_ms` really blocks the calling thread.
const REAL_SLEEP: Duration = Duration::from_millis(300);

/// Largest wait the bystander may see. Without `run_blocking` it is the full blocking time.
const PROMPT: Duration = Duration::from_millis(200);

/// A [`ManualClock`] whose `sleep_ms` also blocks the thread for [`REAL_SLEEP`], standing in for
/// `SystemClock`'s `std::thread::sleep` without making every deadline in the stack real.
#[derive(Debug, Clone)]
struct SleepingClock(ManualClock);

impl Clock for SleepingClock {
    fn now_ms(&self) -> u64 {
        self.0.now_ms()
    }

    fn sleep_ms(&self, duration_ms: u64) {
        self.0.advance(duration_ms);
        std::thread::sleep(REAL_SLEEP);
    }
}

fn service(virtual_mode: bool) -> SerialService<ScriptedLink, SleepingClock> {
    let manual = ManualClock::new();
    SerialService::new(
        SerialConfig {
            virtual_mode,
            ..SerialConfig::default()
        },
        ScriptedLink::silent(manual.clone()),
        SleepingClock(manual),
        Box::new(|| None),
    )
}

/// Runs `drive` (a serial exchange that blocks) as a task on the runtime's one worker, then
/// times a task that needs nothing but a 10 ms timer. Returns `(bystander wait, exchange
/// duration)`.
async fn bystander_wait_during<F, Fut>(drive: F) -> (Duration, Duration)
where
    F: FnOnce() -> Fut + Send + 'static,
    Fut: std::future::Future<Output = ()> + Send + 'static,
{
    let (started_tx, started_rx) = oneshot::channel();
    let exchange = tokio::spawn(async move {
        let _ = started_tx.send(());
        let begun = Instant::now();
        drive().await;
        begun.elapsed()
    });
    started_rx.await.expect("the exchange task started");
    // Let the exchange get past its (uncontended) gate and into the blocking section.
    std::thread::sleep(Duration::from_millis(30));

    let spawned = Instant::now();
    let bystander = tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(10)).await;
        spawned.elapsed()
    });
    let wait = bystander.await.expect("the bystander finished");
    let exchange_took = exchange.await.expect("the exchange finished");
    (wait, exchange_took)
}

#[tokio::test(flavor = "multi_thread", worker_threads = 1)]
async fn a_virtual_query_does_not_hold_the_only_worker() {
    let mut service = service(true);
    service.connect().expect("virtual connect cannot fail");

    let (wait, exchange_took) = bystander_wait_during(move || async move {
        let device = service
            .ping_device(DEVICE_ID)
            .await
            .expect("no serial error");
        assert!(
            device.is_some(),
            "the simulator answers every non-broadcast id"
        );
    })
    .await;

    assert!(
        exchange_took >= REAL_SLEEP,
        "the exchange only took {exchange_took:?}: it never blocked, so this proves nothing"
    );
    assert!(
        wait < PROMPT,
        "a 10 ms timer task waited {wait:?} behind a query that blocked for {exchange_took:?}"
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 1)]
async fn a_paced_fragment_send_does_not_hold_the_only_worker() {
    let mut service = service(false);

    let (wait, exchange_took) = bystander_wait_during(move || async move {
        // Three 30-byte fragments, so `send_plan` sleeps twice between them on the (really
        // sleeping) clock.
        let packet = encode_write_file_chunk(HOST_ID, DEVICE_ID, "Motion/a.mot", 0, &[0xA5; 40]);
        let delivered = service
            .send_binary_command(DEVICE_ID, &packet)
            .await
            .expect("a silent link still accepts the writes");
        assert!(!delivered);
    })
    .await;

    assert!(
        exchange_took >= REAL_SLEEP,
        "the send only took {exchange_took:?}: it was not paced, so this proves nothing"
    );
    assert!(
        wait < PROMPT,
        "a 10 ms timer task waited {wait:?} behind a paced send that blocked for {exchange_took:?}"
    );
}

#[tokio::test(flavor = "current_thread")]
async fn queries_still_complete_on_a_current_thread_runtime() {
    let mut service = service(true);
    service.connect().expect("virtual connect cannot fail");

    let device = service
        .ping_device(DEVICE_ID)
        .await
        .expect("block_in_place would panic here; the fallback must run the query in place");

    assert!(device.is_some());
}
