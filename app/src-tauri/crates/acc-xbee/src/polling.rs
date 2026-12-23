//! The one piece [`crate::status_poll`] and [`crate::motor_poll`] share: a single cancellable
//! background loop, started and stopped the way `EnsureStatusPolling`/`StopStatusPolling` and
//! `EnsureMotorsPollingState`/`StopMotorsPolling` do — a `CancellationTokenSource` field that is
//! `Some` while a loop is in flight, swapped for `None` (after cancelling it) to stop.
//!
//! Spawning itself stays a trait for the same reason `acc_backend::services::TaskSpawner` is one:
//! `tauri::async_runtime::spawn` has to be used from the app crate's synchronous command
//! handlers, where a bare `tokio::spawn` would panic for want of an ambient runtime, while the
//! test suite below spawns straight onto the `#[tokio::test]` runtime it already has.

use std::future::Future;
use std::pin::Pin;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use tokio_util::sync::CancellationToken;

/// A boxed, `'static`-returning future — what a spawned task hands over.
pub type BoxFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

/// Where a loop's future actually runs.
pub trait TaskSpawner: Send + Sync {
    /// Spawns `task` and forgets it; the supervisor's token is the only handle left on it.
    fn spawn(&self, task: BoxFuture<'static, ()>);
}

/// A spawner for callers already inside a `tokio` runtime — the test suite, and any future
/// caller that is not Tauri's synchronous command/setup context.
#[derive(Debug, Clone, Copy, Default)]
pub struct TokioSpawner;

impl TaskSpawner for TokioSpawner {
    fn spawn(&self, task: BoxFuture<'static, ()>) {
        tokio::spawn(task);
    }
}

/// Sets the flag when dropped, so a panic's unwind marks the loop finished too.
struct FinishGuard(Arc<AtomicBool>);

impl Drop for FinishGuard {
    fn drop(&mut self) {
        self.0.store(true, Ordering::SeqCst);
    }
}

/// One cancellable loop at a time.
///
/// Holds nothing about what the loop does — [`crate::status_poll::DeviceStatusPoller`] and
/// [`crate::motor_poll::MotorStatusPoller`] each build their own future and hand it to
/// [`LoopSupervisor::start`].
#[derive(Default)]
pub struct LoopSupervisor {
    cancel: Option<CancellationToken>,
    /// Set once the spawned future is over — it returned on its own (`status_poll::run`'s settings
    /// check, `motor_poll::run`'s missing-device check) or on cancellation, panicked, or was
    /// dropped. Needed because [`CancellationToken::is_cancelled`] alone cannot tell "running"
    /// from "already over without anyone cancelling it," which is exactly how C#'s
    /// `_task is { IsCompleted: false }` differs from checking its `CancellationTokenSource` alone.
    finished: Option<Arc<AtomicBool>>,
}

impl LoopSupervisor {
    /// A supervisor with nothing running.
    pub fn new() -> Self {
        Self::default()
    }

    /// Whether a [`start`](Self::start) is currently in effect — C#'s
    /// `_task is { IsCompleted: false }`.
    pub fn is_running(&self) -> bool {
        match (&self.cancel, &self.finished) {
            (Some(cancel), Some(finished)) => {
                !cancel.is_cancelled() && !finished.load(Ordering::SeqCst)
            }
            _ => false,
        }
    }

    /// Spawns `task(token)` against a fresh token unless one is already running, in which case
    /// this is a no-op (the C# `if (_task is { IsCompleted: false }) return;` guard).
    ///
    /// Returns whether a task was actually spawned.
    pub fn start(
        &mut self,
        spawner: &dyn TaskSpawner,
        task: impl FnOnce(CancellationToken) -> BoxFuture<'static, ()>,
    ) -> bool {
        if self.is_running() {
            return false;
        }

        let cancel = CancellationToken::new();
        let finished = Arc::new(AtomicBool::new(false));
        let inner = task(cancel.clone());
        // Built outside the block and moved in, so the future owns it even before its first poll.
        let guard = FinishGuard(Arc::clone(&finished));
        spawner.spawn(Box::pin(async move {
            let _guard = guard;
            inner.await;
        }));

        self.cancel = Some(cancel);
        self.finished = Some(finished);
        true
    }

    /// Cancels whatever is running. Idempotent, and safe to call when nothing ever started.
    pub fn stop(&mut self) {
        if let Some(cancel) = self.cancel.take() {
            cancel.cancel();
        }
        self.finished = None;
    }
}

impl Drop for LoopSupervisor {
    /// Last resort for a teardown path that never ran: dropping the supervisor must not leave a
    /// detached loop holding a live token.
    fn drop(&mut self) {
        self.stop();
    }
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
    use std::sync::Arc;
    use std::time::Duration;

    use super::*;

    #[tokio::test]
    async fn start_spawns_once_and_reports_it_started() {
        let mut supervisor = LoopSupervisor::new();
        let runs = Arc::new(AtomicUsize::new(0));

        let started = supervisor.start(&TokioSpawner, {
            let runs = Arc::clone(&runs);
            move |cancel: CancellationToken| -> BoxFuture<'static, ()> {
                Box::pin(async move {
                    runs.fetch_add(1, Ordering::SeqCst);
                    cancel.cancelled().await;
                })
            }
        });

        assert!(started);
        assert!(supervisor.is_running());
        tokio::time::sleep(Duration::from_millis(10)).await;
        assert_eq!(runs.load(Ordering::SeqCst), 1);
    }

    #[tokio::test]
    async fn start_is_a_no_op_while_already_running() {
        let mut supervisor = LoopSupervisor::new();
        let runs = Arc::new(AtomicUsize::new(0));

        let spawn = |runs: Arc<AtomicUsize>| {
            move |cancel: CancellationToken| -> BoxFuture<'static, ()> {
                Box::pin(async move {
                    runs.fetch_add(1, Ordering::SeqCst);
                    cancel.cancelled().await;
                })
            }
        };

        assert!(supervisor.start(&TokioSpawner, spawn(Arc::clone(&runs))));
        assert!(!supervisor.start(&TokioSpawner, spawn(Arc::clone(&runs))));

        tokio::time::sleep(Duration::from_millis(10)).await;
        assert_eq!(runs.load(Ordering::SeqCst), 1);
    }

    #[tokio::test]
    async fn stop_cancels_the_running_loop_and_allows_a_restart() {
        let mut supervisor = LoopSupervisor::new();
        let runs = Arc::new(AtomicUsize::new(0));

        let spawn = |runs: Arc<AtomicUsize>| {
            move |cancel: CancellationToken| -> BoxFuture<'static, ()> {
                Box::pin(async move {
                    runs.fetch_add(1, Ordering::SeqCst);
                    cancel.cancelled().await;
                })
            }
        };

        supervisor.start(&TokioSpawner, spawn(Arc::clone(&runs)));
        supervisor.stop();
        assert!(!supervisor.is_running());

        assert!(supervisor.start(&TokioSpawner, spawn(Arc::clone(&runs))));
        tokio::time::sleep(Duration::from_millis(10)).await;
        assert_eq!(runs.load(Ordering::SeqCst), 2);
    }

    #[tokio::test]
    async fn is_running_turns_false_once_the_task_returns_on_its_own() {
        let mut supervisor = LoopSupervisor::new();

        supervisor.start(&TokioSpawner, |_cancel: CancellationToken| -> BoxFuture<'static, ()> {
            // Returns immediately, the way `status_poll::run` does when a settings check fails
            // — no cancellation involved.
            Box::pin(async move {})
        });

        assert!(
            tokio::time::timeout(Duration::from_millis(100), async {
                while supervisor.is_running() {
                    tokio::time::sleep(Duration::from_millis(5)).await;
                }
            })
            .await
            .is_ok(),
            "is_running() never turned false after the task returned on its own"
        );
    }

    #[tokio::test]
    async fn a_panicking_task_is_marked_finished_and_can_be_restarted() {
        let mut supervisor = LoopSupervisor::new();

        // The panic message this prints is expected; tokio catches the unwind in the task.
        supervisor.start(&TokioSpawner, |_cancel: CancellationToken| -> BoxFuture<'static, ()> {
            Box::pin(async move { panic!("expected panic from the polling test task") })
        });

        assert!(
            tokio::time::timeout(Duration::from_millis(100), async {
                while supervisor.is_running() {
                    tokio::time::sleep(Duration::from_millis(5)).await;
                }
            })
            .await
            .is_ok(),
            "is_running() never turned false after the task panicked"
        );

        let runs = Arc::new(AtomicUsize::new(0));
        assert!(supervisor.start(&TokioSpawner, {
            let runs = Arc::clone(&runs);
            move |cancel: CancellationToken| -> BoxFuture<'static, ()> {
                Box::pin(async move {
                    runs.fetch_add(1, Ordering::SeqCst);
                    cancel.cancelled().await;
                })
            }
        }));
        tokio::time::sleep(Duration::from_millis(10)).await;
        assert_eq!(runs.load(Ordering::SeqCst), 1);
        assert!(supervisor.is_running());
    }

    #[test]
    fn a_task_dropped_before_it_runs_is_marked_finished() {
        struct DroppingSpawner;
        impl TaskSpawner for DroppingSpawner {
            fn spawn(&self, task: BoxFuture<'static, ()>) {
                drop(task);
            }
        }
        let mut supervisor = LoopSupervisor::new();

        supervisor.start(&DroppingSpawner, |_cancel: CancellationToken| -> BoxFuture<'static, ()> {
            Box::pin(async move {})
        });

        assert!(!supervisor.is_running());
    }

    #[tokio::test]
    async fn dropping_the_supervisor_cancels_the_token() {
        let observed = Arc::new(AtomicBool::new(false));
        {
            let mut supervisor = LoopSupervisor::new();
            let observed = Arc::clone(&observed);
            supervisor.start(&TokioSpawner, move |cancel: CancellationToken| -> BoxFuture<'static, ()> {
                Box::pin(async move {
                    cancel.cancelled().await;
                    observed.store(true, Ordering::SeqCst);
                })
            });
        }

        tokio::time::sleep(Duration::from_millis(10)).await;
        assert!(observed.load(Ordering::SeqCst));
    }
}
