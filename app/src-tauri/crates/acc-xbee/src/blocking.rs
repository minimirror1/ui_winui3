//! Keeping the serial stack's blocking waits off the Tokio async workers.
//!
//! [`SerialService`](crate::SerialService)'s methods are `async` only to take the per-device
//! gate. What runs once the gate is held is synchronous: [`Clock::sleep_ms`](crate::Clock) is
//! `std::thread::sleep` (the 10–30 ms pacing between fragments, so ~4.8 s for one 4 KB motion
//! chunk), and every response or DONE wait pumps the port with blocking reads of up to
//! [`READ_TIMEOUT_MS`](crate::port::READ_TIMEOUT_MS). Run on a Tokio worker, that holds the
//! worker for the whole exchange, and with a handful of workers a motion transfer plus the two
//! polling loops starve every other async command.
//!
//! [`run_blocking`] is the one place that decides how to run such a section. The service calls
//! it around its gate-held bodies, so every caller — IPC commands, both polling loops, the
//! remote power sink — gets it without having to remember to.
//!
//! **Why `block_in_place` and not `spawn_blocking`.** `spawn_blocking` needs a `'static + Send`
//! closure, and the section borrows `&mut SerialService`, which itself lives behind the app's
//! `AsyncMutex` guard (`live_serial`) borrowed from Tauri's `State<'_>`. Moving all of that
//! into a closure would mean re-locking inside it and re-plumbing every command. `block_in_place`
//! has no such bounds, and it does the same job for the scheduler: the worker hands its queue to
//! another thread before the closure runs, so other tasks keep being polled while this one
//! blocks. Nothing is held across it except what the caller already held across an `.await`.
//!
//! **Tracing spans.** `block_in_place` keeps the caller's thread and task, so the `op{op_id, actor}`
//! span the app wraps around an operation (`oplog::track`) is still entered inside the job, and the
//! `acc::comm` lines written there carry its fields. `spawn_blocking` would start the job on a pool
//! thread with no span at all, and the lines would lose their `op_id`: if this ever changes, the job
//! must be wrapped in `span.in_scope` (the app's `oplog::with_current_span`). The app's `oplog` tests
//! and `tests/comm_logging.rs` pin that the span fields reach the line.

use tokio::runtime::{Handle, RuntimeFlavor};

/// Runs `job`, a section that blocks the calling thread (sleeps, serial reads), without letting
/// it occupy a Tokio async worker.
///
/// On a multi-thread runtime that is [`tokio::task::block_in_place`]: the worker's other tasks
/// move to another thread first. Where that is not available the job simply runs in place:
///
/// * **current-thread runtime** (the default for `#[tokio::test]`) — `block_in_place` panics
///   there, and a single-threaded runtime has no other worker to hand off to anyway;
/// * **no runtime at all** — a plain thread (the `acc-serial-debug` binary) has nothing to
///   starve.
///
/// A job that never blocks costs one worker hand-off, so only wrap sections that wait. Do not
/// call this from inside a `tokio::task::LocalSet`: `block_in_place` refuses to run there even on
/// a multi-thread runtime, and this crate does not use one.
pub fn run_blocking<R>(job: impl FnOnce() -> R) -> R {
    match Handle::try_current() {
        Ok(handle) if handle.runtime_flavor() == RuntimeFlavor::MultiThread => {
            tokio::task::block_in_place(job)
        }
        _ => job(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    use std::time::{Duration, Instant};

    /// How long the simulated serial exchange blocks. Far longer than the 10 ms the bystander
    /// task sleeps, so starving it is unmistakable.
    const BLOCKING_MS: u64 = 400;

    /// A task that only needs one timer tick, run while another task blocks `run_blocking`
    /// (or, for the control case, blocks the worker directly). Returns how long the bystander
    /// took from being spawned to finishing.
    async fn bystander_latency(blocking_job: impl FnOnce() + Send + 'static) -> Duration {
        let (started_tx, started_rx) = tokio::sync::oneshot::channel();
        let blocker = tokio::spawn(async move {
            let _ = started_tx.send(());
            blocking_job();
        });
        // The only worker is now (about to be) inside the blocking job; the bystander must be
        // spawned after that so it queues behind it.
        started_rx.await.expect("blocker started");
        std::thread::sleep(Duration::from_millis(20));

        let spawned = Instant::now();
        let bystander = tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(10)).await;
            spawned.elapsed()
        });
        let latency = bystander.await.expect("bystander finished");
        blocker.await.expect("blocker finished");
        latency
    }

    fn blocking_sleep() {
        std::thread::sleep(Duration::from_millis(BLOCKING_MS));
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 1)]
    async fn run_blocking_does_not_starve_other_tasks_on_a_single_worker() {
        let latency = bystander_latency(|| run_blocking(blocking_sleep)).await;

        assert!(
            latency < Duration::from_millis(200),
            "a task needing one 10 ms timer waited {latency:?} behind a {BLOCKING_MS} ms blocking job"
        );
    }

    #[tokio::test(flavor = "current_thread")]
    async fn run_blocking_runs_the_job_on_a_current_thread_runtime() {
        let ran = run_blocking(|| 7);

        assert_eq!(
            7, ran,
            "block_in_place would have panicked here; the job must just run"
        );
    }

    #[test]
    fn run_blocking_runs_the_job_outside_any_runtime() {
        assert_eq!("done", run_blocking(|| "done"));
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 1)]
    async fn run_blocking_returns_the_jobs_value_and_lets_the_task_keep_awaiting() {
        let value = run_blocking(|| 40 + 2);
        tokio::time::sleep(Duration::from_millis(5)).await;

        assert_eq!(42, value);
    }
}
