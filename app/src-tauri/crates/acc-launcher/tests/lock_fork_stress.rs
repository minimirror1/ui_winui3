//! Both process locks (`acc_launcher::lock::SupervisorLock`, `acc_update::handoff::AppInstanceLock`)
//! must be free the moment they are dropped, even while other threads spawn child processes. On
//! Unix a child forked by another thread shares our lock file's open file description until it
//! execs, so a lock released only by closing our fd stayed held for that window and an immediate
//! re-acquire saw `WouldBlock`. Both types now unlock explicitly on drop.
//!
//! Spawner threads keep short children in flight while the test thread cycles
//! acquire → drop → re-acquire. Bounded by a cycle count and a wall-clock cap; any failed
//! re-acquire fails the test. (Windows: std opens handles non-inheritable, so the race does not
//! exist there; the test runs anyway as a regression check.)

use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant};

use acc_launcher::lock;
use acc_update::handoff;

const SPAWNERS: usize = 4;
const MAX_CYCLES: usize = 20_000;
const TIME_CAP: Duration = Duration::from_millis(1_200);

fn short_child() -> Command {
    #[cfg(unix)]
    let mut command = {
        let mut c = Command::new("sh");
        c.args(["-c", "true"]);
        c
    };
    #[cfg(windows)]
    let mut command = {
        let mut c = Command::new("cmd");
        c.args(["/C", "exit"]);
        c
    };
    command
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    command
}

/// Runs `cycle` (true = the re-acquire succeeded) while children are being spawned; returns
/// (failures, cycles).
fn stress(cycle: impl Fn() -> bool) -> (usize, usize) {
    let stop = Arc::new(AtomicBool::new(false));
    let spawned = Arc::new(AtomicUsize::new(0));
    let spawners: Vec<_> = (0..SPAWNERS)
        .map(|_| {
            let stop = Arc::clone(&stop);
            let spawned = Arc::clone(&spawned);
            thread::spawn(move || {
                while !stop.load(Ordering::Relaxed) {
                    short_child().status().expect("spawn short child");
                    spawned.fetch_add(1, Ordering::Relaxed);
                }
            })
        })
        .collect();

    // Start cycling only once spawning is under way, so no run passes without any overlap.
    let warmup = Instant::now();
    while spawned.load(Ordering::Relaxed) < SPAWNERS && warmup.elapsed() < Duration::from_secs(5) {
        thread::yield_now();
    }

    let started = Instant::now();
    let mut failures = 0;
    let mut cycles = 0;
    while cycles < MAX_CYCLES && started.elapsed() < TIME_CAP {
        if !cycle() {
            failures += 1;
        }
        cycles += 1;
    }

    stop.store(true, Ordering::Relaxed);
    for spawner in spawners {
        spawner.join().unwrap();
    }
    assert!(
        spawned.load(Ordering::Relaxed) >= SPAWNERS,
        "children were spawned during the run"
    );
    (failures, cycles)
}

fn supervisor_cycle(dir: &Path) -> bool {
    // A first acquire that fails means the previous cycle's lock is still held: also a failure.
    let Some(held) = lock::try_acquire(dir).unwrap() else {
        return false;
    };
    drop(held);
    lock::try_acquire(dir).unwrap().is_some()
}

fn app_instance_cycle(dir: &Path) -> bool {
    let Some(held) = handoff::hold_app_instance_lock(dir).unwrap() else {
        return false;
    };
    drop(held);
    // The probe takes and releases the lock too: it must not leave it held either.
    let probe_saw_holder = handoff::app_instance_running(dir);
    !probe_saw_holder && handoff::hold_app_instance_lock(dir).unwrap().is_some()
}

#[test]
fn supervisor_lock_is_free_right_after_drop_while_children_spawn() {
    let dir = tempfile::tempdir().unwrap();
    let (failures, cycles) = stress(|| supervisor_cycle(dir.path()));
    assert_eq!(failures, 0, "{failures}/{cycles} re-acquires failed");
}

#[test]
fn app_instance_lock_is_free_right_after_drop_while_children_spawn() {
    let dir = tempfile::tempdir().unwrap();
    let (failures, cycles) = stress(|| app_instance_cycle(dir.path()));
    assert_eq!(failures, 0, "{failures}/{cycles} re-acquires failed");
}
