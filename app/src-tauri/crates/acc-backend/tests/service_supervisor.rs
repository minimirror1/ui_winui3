//! `App.xaml.cs`'s `StartBackendServices()` / `MainWindow_Closed` lifetime, which WinUI has no
//! test for.
//!
//! The three `docs/migration-plan.md` Phase 10 verification points live here:
//!
//! * **(a)** no API key / gate shut → nothing starts,
//! * **(b)** key present and gate open → all three tasks start,
//! * **(c)** shutdown → every task observes cancellation and finishes.
//!
//! The tasks are counters rather than the real services, so what is under test is the lifetime
//! and the guard; each real service's own guard is covered in `dashboard_sync.rs`,
//! `ops_autosync.rs` and `power_sse.rs`.

mod support;

use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::Duration;

use acc_backend::services::{
    backend_tasks_allowed, BackendServiceSupervisor, ServiceTask, TokioSpawner,
};
use support::{test_config_with_mapping, wait_until};
use tokio_util::sync::CancellationToken;

/// How many of the spawned tasks have started, and how many have ended.
#[derive(Debug, Default)]
struct TaskLedger {
    started: AtomicUsize,
    finished: AtomicUsize,
}

impl TaskLedger {
    fn started(&self) -> usize {
        self.started.load(Ordering::SeqCst)
    }

    fn finished(&self) -> usize {
        self.finished.load(Ordering::SeqCst)
    }
}

/// `count` tasks that each run until their token fires, recording both ends.
fn ledger_tasks(ledger: &Arc<TaskLedger>, count: usize) -> Vec<ServiceTask> {
    (0..count)
        .map(|_| {
            let ledger = Arc::clone(ledger);
            Box::new(move |cancel: CancellationToken| {
                let future: std::pin::Pin<Box<dyn std::future::Future<Output = ()> + Send>> =
                    Box::pin(async move {
                        ledger.started.fetch_add(1, Ordering::SeqCst);
                        cancel.cancelled().await;
                        ledger.finished.fetch_add(1, Ordering::SeqCst);
                    });
                future
            }) as ServiceTask
        })
        .collect()
}

fn supervisor() -> BackendServiceSupervisor {
    BackendServiceSupervisor::new(Arc::new(TokioSpawner))
}

/// The §10-10 guard on its own: both halves must hold.
#[test]
fn backend_tasks_allowed_needs_both_the_boot_gate_and_a_key() {
    let with_key = test_config_with_mapping("https://example.invalid", 2, "obj-1");
    let mut blank_key = with_key.clone();
    blank_key.api_key = String::new();
    let mut whitespace_key = with_key.clone();
    whitespace_key.api_key = "   ".to_owned();

    assert!(backend_tasks_allowed(true, &with_key));
    // 나중에 — the gate stays shut even though a key is stored.
    assert!(!backend_tasks_allowed(false, &with_key));
    assert!(!backend_tasks_allowed(true, &blank_key));
    assert!(!backend_tasks_allowed(true, &whitespace_key));
}

/// **(a)** No key stored → nothing starts, even with the frontend gate open.
#[tokio::test]
async fn start_without_an_api_key_starts_nothing() {
    let ledger = Arc::new(TaskLedger::default());
    let mut config = test_config_with_mapping("https://example.invalid", 2, "obj-1");
    config.api_key = String::new();
    let mut supervisor = supervisor();

    let started = supervisor.start(true, &config, ledger_tasks(&ledger, 3));

    assert_eq!(started, 0);
    assert!(!supervisor.is_running());
    assert_eq!(supervisor.running_task_count(), 0);
    // Give a wrongly spawned task time to record itself.
    tokio::time::sleep(Duration::from_millis(50)).await;
    assert_eq!(ledger.started(), 0);
}

/// **(a)** A key exists but the user dismissed the startup prompt with 나중에 → still nothing.
#[tokio::test]
async fn start_with_the_boot_gate_shut_starts_nothing() {
    let ledger = Arc::new(TaskLedger::default());
    let config = test_config_with_mapping("https://example.invalid", 2, "obj-1");
    let mut supervisor = supervisor();

    let started = supervisor.start(false, &config, ledger_tasks(&ledger, 3));

    assert_eq!(started, 0);
    assert!(!supervisor.is_running());
    tokio::time::sleep(Duration::from_millis(50)).await;
    assert_eq!(ledger.started(), 0);
}

/// **(b)** Key present and gate open → all three tasks start.
#[tokio::test]
async fn start_with_a_key_starts_all_three_tasks() {
    let ledger = Arc::new(TaskLedger::default());
    let config = test_config_with_mapping("https://example.invalid", 2, "obj-1");
    let mut supervisor = supervisor();

    let started = supervisor.start(true, &config, ledger_tasks(&ledger, 3));

    assert_eq!(started, 3);
    assert!(supervisor.is_running());
    assert_eq!(supervisor.running_task_count(), 3);
    wait_until("all three tasks running", || ledger.started() == 3).await;

    supervisor.stop();
}

/// **(c)** Shutdown cancels every task, and the supervisor reports nothing running afterwards.
#[tokio::test]
async fn stop_cancels_every_started_task() {
    let ledger = Arc::new(TaskLedger::default());
    let config = test_config_with_mapping("https://example.invalid", 2, "obj-1");
    let mut supervisor = supervisor();

    supervisor.start(true, &config, ledger_tasks(&ledger, 3));
    wait_until("all three tasks running", || ledger.started() == 3).await;

    supervisor.stop();

    wait_until("all three tasks finished", || ledger.finished() == 3).await;
    assert!(!supervisor.is_running());
    assert_eq!(supervisor.running_task_count(), 0);
}

/// `Stop()` on a supervisor that never started, and twice in a row — both no-ops, because
/// `WindowEvent::CloseRequested` and `RunEvent::ExitRequested` can both fire for one shutdown.
#[tokio::test]
async fn stop_is_idempotent() {
    let mut supervisor = supervisor();
    supervisor.stop();
    supervisor.stop();
    assert!(!supervisor.is_running());

    let ledger = Arc::new(TaskLedger::default());
    let config = test_config_with_mapping("https://example.invalid", 2, "obj-1");
    supervisor.start(true, &config, ledger_tasks(&ledger, 3));
    wait_until("all three tasks running", || ledger.started() == 3).await;

    supervisor.stop();
    supervisor.stop();

    wait_until("all three tasks finished", || ledger.finished() == 3).await;
}

/// C#'s `if (_cts is { IsCancellationRequested: false }) return;` — a second start while the
/// first is in effect spawns nothing, so a repeated boot event cannot double the loops.
#[tokio::test]
async fn start_while_already_running_starts_nothing_more() {
    let ledger = Arc::new(TaskLedger::default());
    let config = test_config_with_mapping("https://example.invalid", 2, "obj-1");
    let mut supervisor = supervisor();

    assert_eq!(supervisor.start(true, &config, ledger_tasks(&ledger, 3)), 3);
    wait_until("all three tasks running", || ledger.started() == 3).await;

    assert_eq!(supervisor.start(true, &config, ledger_tasks(&ledger, 3)), 0);
    tokio::time::sleep(Duration::from_millis(50)).await;
    assert_eq!(ledger.started(), 3);

    supervisor.stop();
}

/// After a stop the supervisor can start again — the API key having been entered mid-session and
/// the gate re-opened is exactly this path.
#[tokio::test]
async fn start_after_stop_starts_a_fresh_set() {
    let first = Arc::new(TaskLedger::default());
    let second = Arc::new(TaskLedger::default());
    let config = test_config_with_mapping("https://example.invalid", 2, "obj-1");
    let mut supervisor = supervisor();

    supervisor.start(true, &config, ledger_tasks(&first, 3));
    wait_until("the first set running", || first.started() == 3).await;
    supervisor.stop();
    wait_until("the first set finished", || first.finished() == 3).await;

    assert_eq!(supervisor.start(true, &config, ledger_tasks(&second, 3)), 3);
    wait_until("the second set running", || second.started() == 3).await;
    // The first set stayed down: its token is a different one.
    assert_eq!(first.started(), 3);

    supervisor.stop();
}

/// Dropping the supervisor without a stop still cancels — the `Drop` safety net.
#[tokio::test]
async fn dropping_the_supervisor_cancels_its_tasks() {
    let ledger = Arc::new(TaskLedger::default());
    let config = test_config_with_mapping("https://example.invalid", 2, "obj-1");

    {
        let mut supervisor = supervisor();
        supervisor.start(true, &config, ledger_tasks(&ledger, 3));
        wait_until("all three tasks running", || ledger.started() == 3).await;
    }

    wait_until("all three tasks finished", || ledger.finished() == 3).await;
}
