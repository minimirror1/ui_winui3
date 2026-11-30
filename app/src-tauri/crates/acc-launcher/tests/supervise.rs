//! Slice 4b against real processes: `supervise` starts the TEST-ONLY fake child (`tests/support`)
//! while a fake clock stands in for time, so backoff and the five-minute watchdog cost
//! milliseconds. Process lifetimes are real (the children here exit at once, well under
//! `FAST_FAILURE`). The fake child's knobs travel as `--fake-child-*` arguments, which it leaves
//! out of what it reports, so no test touches the shared environment.

use std::cell::{Cell, RefCell};
use std::ffi::OsString;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::Duration;

use acc_launcher::install::NsisInstaller;
use acc_launcher::supervise::{supervise, Target, MAX_AUTO_RESTARTS};
use acc_launcher::watchdog::{Clock, HEARTBEAT_STALL, WATCH_POLL};
use acc_update::launch_state::{LaunchResult, LaunchState, LAUNCH_STATE_FILE};

const FAKE_CHILD: &str = env!("CARGO_BIN_EXE_acc-launcher-fake-child");
const VERSION: &str = "1.1.20";

/// Time moves only when the launcher sleeps, by the full requested amount and at once (a yield,
/// so the child gets to run; no real sleep, whose resolution is ~15 ms on Windows).
#[derive(Default)]
struct FakeClock {
    now: Cell<Duration>,
    sleeps: RefCell<Vec<Duration>>,
}

impl Clock for FakeClock {
    fn now(&self) -> Duration {
        self.now.get()
    }

    fn sleep(&self, duration: Duration) {
        self.now.set(self.now.get() + duration);
        self.sleeps.borrow_mut().push(duration);
        std::thread::yield_now();
    }
}

impl FakeClock {
    /// The restart backoffs in seconds (every sleep that is not a watch poll).
    fn backoffs(&self) -> Vec<u64> {
        let sleeps = self.sleeps.borrow();
        sleeps
            .iter()
            .filter(|&&d| d != WATCH_POLL)
            .map(Duration::as_secs)
            .collect()
    }
}

struct Run {
    code: i32,
    log: Vec<String>,
    clock: FakeClock,
}

/// The fake child as the app: it records its start in `dir` as `version` (`None`: it dies before
/// it can, like an app failing before `setup`) and then follows `plan`.
fn knobs(dir: &Path, plan: &str, version: Option<&str>) -> Vec<String> {
    let mut knobs = vec![
        format!("--fake-child-plan={plan}"),
        format!("--fake-child-runs={}", dir.join("runs.txt").display()),
    ];
    if let Some(version) = version {
        knobs.push(format!("--fake-child-data-dir={}", dir.display()));
        knobs.push(format!("--fake-child-version={version}"));
    }
    knobs
}

fn supervise_in(dir: &Path, knobs: &[String], args: &[&str]) -> Run {
    let exe = PathBuf::from(FAKE_CHILD);
    let args: Vec<OsString> = knobs
        .iter()
        .map(OsString::from)
        .chain(args.iter().map(OsString::from))
        .collect();
    let target = Target {
        exe: &exe,
        args: &args,
        data_dir: dir,
        version: VERSION,
        safe_mode_env: None,
        keys: None,
        installer: &NsisInstaller,
        fetchers: None,
        alert: &|_| {},
    };
    let clock = FakeClock::default();
    let mut log = Vec::new();
    let code = supervise(&target, &clock, &mut |line| log.push(line.to_owned())).unwrap();
    Run { code, log, clock }
}

/// One line per spawn: the (non-knob) arguments the child got.
fn runs(dir: &Path) -> Vec<String> {
    fs::read_to_string(dir.join("runs.txt"))
        .unwrap_or_default()
        .lines()
        .map(str::to_owned)
        .collect()
}

fn state(dir: &Path) -> LaunchState {
    LaunchState::load(&dir.join(LAUNCH_STATE_FILE))
}

fn has(log: &[String], needle: &str) -> bool {
    log.iter().any(|line| line.contains(needle))
}

#[test]
fn two_fast_crashes_before_setup_then_the_third_spawn_is_in_safe_mode() {
    // An app that dies before it can record anything: the launcher keeps the count.
    let dir = tempfile::tempdir().unwrap();
    let d = dir.path();
    let run = supervise_in(d, &knobs(d, "exit:3", None), &["-v"]);

    assert_eq!(run.code, 3);
    assert_eq!(runs(d), ["-v", "-v", "-v --safe-mode"]);
    assert_eq!(run.clock.backoffs(), [2, 4]);
    assert!(has(&run.log, "crash loop: 2 failed launches of 1.1.20"));
    // Slice 4d would repair the install now, but without trusted keys there is nothing to run.
    assert!(has(
        &run.log,
        "1.1.20 failed in safe mode, and the launcher could not repair it (no trusted update keys"
    ));

    let s = state(d);
    assert_eq!(s.version, VERSION);
    assert_eq!(s.consecutive_failures, 3);
    assert_eq!(s.last_result, LaunchResult::Failed);
    let detail = s.last_failure.unwrap();
    assert!(
        detail.starts_with("launcher: exit code 3 after "),
        "{detail}"
    );
}

#[test]
fn failures_the_app_recorded_itself_are_not_counted_twice() {
    let dir = tempfile::tempdir().unwrap();
    let d = dir.path();
    let run = supervise_in(d, &knobs(d, "panic", Some(VERSION)), &[]);

    assert_eq!(run.code, 101);
    assert_eq!(runs(d), ["", "", "--safe-mode"]);
    let s = state(d);
    assert_eq!(s.consecutive_failures, 3, "one per launch");
    assert_eq!(s.last_failure.as_deref(), Some("fake panic"));
    assert!(has(&run.log, "already recorded by the app (1 in a row)"));
    assert!(has(&run.log, "already recorded by the app (2 in a row)"));
}

#[test]
fn silent_deaths_after_setup_are_counted_once_each() {
    // The app records `started` and dies; the launcher marks it failed, so the app's next
    // `record_start` does not add it again.
    let dir = tempfile::tempdir().unwrap();
    let d = dir.path();
    let run = supervise_in(d, &knobs(d, "exit:3", Some(VERSION)), &[]);

    assert_eq!(runs(d), ["", "", "--safe-mode"]);
    assert_eq!(state(d).consecutive_failures, 3);
    assert!(has(&run.log, "failed launch counted (1 in a row)"));
    assert!(has(&run.log, "failed launch counted (2 in a row)"));
}

#[test]
fn a_healthy_run_resets_the_streak() {
    let dir = tempfile::tempdir().unwrap();
    let d = dir.path();
    let run = supervise_in(d, &knobs(d, "exit:3,healthy-exit:3", Some(VERSION)), &[]);
    assert_eq!(run.code, 3);
    assert_eq!(runs(d).len(), 2, "the uncounted exit is not restarted");
    let s = state(d);
    assert_eq!(s.consecutive_failures, 0);
    assert_eq!(s.last_result, LaunchResult::Healthy);

    // The next invocation starts from zero: one crash is not a crash loop.
    fs::remove_file(d.join("runs.txt")).unwrap();
    let run = supervise_in(d, &knobs(d, "exit:3,exit:0", Some(VERSION)), &[]);
    assert_eq!(run.code, 0);
    assert_eq!(runs(d), ["", ""]);
    assert_eq!(state(d).consecutive_failures, 1);
}

#[test]
fn the_restart_cap_holds_when_safe_mode_never_triggers() {
    // The app reports another version than the launcher was built with (e.g. an old launcher kept
    // after a failed self-update), so the launcher never predicts a crash loop of its version.
    let dir = tempfile::tempdir().unwrap();
    let d = dir.path();
    let run = supervise_in(d, &knobs(d, "exit:3", Some("9.9.9")), &[]);

    assert_eq!(run.code, 3);
    assert_eq!(runs(d).len(), 1 + MAX_AUTO_RESTARTS as usize);
    assert!(runs(d).iter().all(String::is_empty), "never safe mode");
    assert_eq!(run.clock.backoffs(), [2, 4, 8]);
    assert!(has(&run.log, "3 automatic restarts used; not restarting"));
}

#[test]
fn exit_zero_does_not_restart_and_install_handoff_is_not_a_failure() {
    // Exit 75 starts the app again after the handoff (slice 4c, `tests/handoff.rs`), without a
    // backoff and without counting anything.
    for (plan, spawns) in [("exit:0", 1), ("exit:75,exit:0", 2)] {
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path();
        let run = supervise_in(d, &knobs(d, plan, Some(VERSION)), &[]);
        assert_eq!(run.code, 0);
        assert_eq!(runs(d).len(), spawns, "{plan}");
        assert!(run.clock.backoffs().is_empty());
        assert_eq!(state(d).consecutive_failures, 0);
    }
}

#[test]
fn an_explicit_safe_mode_run_that_crashes_is_not_restarted() {
    let dir = tempfile::tempdir().unwrap();
    let d = dir.path();
    let run = supervise_in(d, &knobs(d, "exit:3", Some(VERSION)), &["--safe-mode"]);
    assert_eq!(runs(d), ["--safe-mode"], "flag not added twice");
    assert!(has(&run.log, "failed in safe mode; not restarting"));
    assert_eq!(state(d).consecutive_failures, 1);
}

#[test]
fn a_stalled_heartbeat_kills_counts_and_restarts() {
    let dir = tempfile::tempdir().unwrap();
    let d = dir.path();
    let run = supervise_in(d, &knobs(d, "healthy-beat-hang,exit:0", Some(VERSION)), &[]);

    assert_eq!(run.code, 0, "the restarted run's code");
    assert_eq!(runs(d).len(), 2);
    assert!(has(
        &run.log,
        "watchdog: no heartbeat for 301s, killing pid"
    ));
    assert!(run.clock.now() > HEARTBEAT_STALL);
    assert_eq!(run.clock.backoffs(), [2]);

    // Counted although the run had been declared healthy. The restart then exited 0 before
    // reaching healthy, which leaves the count as it was.
    let s = state(d);
    assert_eq!(s.consecutive_failures, 1);
    let detail = s.last_failure.unwrap();
    assert!(
        detail.starts_with("launcher: no heartbeat for 301s, killed after "),
        "{detail}"
    );
}

#[test]
fn no_heartbeat_file_means_no_kill() {
    // Runs for half a real second, far past the stall limit on the fake clock, without ever touching
    // the heartbeat file (like every app version so far).
    let dir = tempfile::tempdir().unwrap();
    let d = dir.path();
    let mut knobs = knobs(d, "exit:0", Some(VERSION));
    knobs.push("--fake-child-sleep-ms=500".into());
    let run = supervise_in(d, &knobs, &[]);

    assert_eq!(run.code, 0);
    assert!(run.clock.now() > HEARTBEAT_STALL, "{:?}", run.clock.now());
    assert!(!has(&run.log, "watchdog"));
    assert_eq!(runs(d).len(), 1);
}

/// A launcher killed mid-install leaves its private installer copy under `updates/.exec/`; the next
/// launcher that holds the supervisor lock removes it before anything else.
#[test]
fn a_leftover_installer_copy_is_removed_at_start() {
    let dir = tempfile::tempdir().unwrap();
    let d = dir.path();
    let exec = d.join("updates").join(".exec");
    fs::create_dir_all(exec.join("1-0-1800000000000000000")).unwrap();
    fs::write(
        exec.join("1-0-1800000000000000000/1.1.21-setup.exe"),
        b"TEST-ONLY",
    )
    .unwrap();

    let run = supervise_in(d, &knobs(d, "exit:0", Some(VERSION)), &[]);

    assert_eq!(run.code, 0);
    assert!(!exec.exists(), "{:?}", run.log);
    assert!(has(&run.log, "leftover installer copy"));
}

#[test]
fn a_launcher_without_the_supervisor_lock_leaves_installer_copies_alone() {
    let dir = tempfile::tempdir().unwrap();
    let d = dir.path();
    let _first = acc_launcher::lock::try_acquire(d).unwrap().unwrap();
    let copy = d.join("updates").join(".exec").join("1-0-1");
    fs::create_dir_all(&copy).unwrap();

    supervise_in(d, &knobs(d, "exit:0", Some(VERSION)), &[]);

    assert!(copy.exists());
}
