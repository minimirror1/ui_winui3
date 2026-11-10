//! Slice 4e: the WebView2 check in front of the real `supervise`, with a fake probe and a fake
//! bootstrapper runner, and the TEST-ONLY fake child (`tests/support`) as the app. Knobs travel as
//! `--fake-child-*` arguments, so no test touches the shared environment.

use std::cell::{Cell, RefCell};
use std::ffi::OsString;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::time::Duration;

use acc_launcher::install::NsisInstaller;
use acc_launcher::supervise::{supervise, Target};
use acc_launcher::watchdog::Clock;
use acc_launcher::webview2::{
    Bootstrapper, Gate, SilentBootstrapper, WebViewProbe, BOOTSTRAPPER_NAME, DOWNLOAD_URL,
};
use acc_launcher::{gate_then_start, EXIT_WEBVIEW2_MISSING};
use acc_update::launch_state::{LaunchState, LAUNCH_STATE_FILE};
use chrono::DateTime;

const FAKE_CHILD: &str = env!("CARGO_BIN_EXE_acc-launcher-fake-child");
const VERSION: &str = "1.1.20";

struct NoSleep;

impl Clock for NoSleep {
    fn now(&self) -> Duration {
        Duration::ZERO
    }

    fn sleep(&self, _: Duration) {
        std::thread::yield_now();
    }
}

/// Installed once `installed` is set; counts how often it was asked.
#[derive(Default)]
struct FakeProbe {
    installed: Cell<bool>,
    asked: Cell<u32>,
}

impl WebViewProbe for FakeProbe {
    fn version(&self) -> Option<String> {
        self.asked.set(self.asked.get() + 1);
        self.installed.get().then(|| "131.0.2903.112".to_owned())
    }
}

/// What a fake bootstrapper run returns.
type RunResult = fn() -> io::Result<i32>;

/// Records each run; `installs` makes the probe report the runtime afterwards.
struct FakeBootstrapper<'a> {
    probe: &'a FakeProbe,
    result: RunResult,
    installs: bool,
    runs: RefCell<Vec<PathBuf>>,
}

impl Bootstrapper for FakeBootstrapper<'_> {
    fn run(&self, exe: &Path) -> io::Result<i32> {
        self.runs.borrow_mut().push(exe.to_owned());
        if self.installs {
            self.probe.installed.set(true);
        }
        (self.result)()
    }
}

struct Outcome {
    code: i32,
    /// Lines in the fake child's runs file: how often the app was started.
    app_runs: usize,
    alerts: Vec<String>,
    bootstrapper_runs: Vec<PathBuf>,
    log: Vec<String>,
}

/// One launcher start in `dir`: the gate, then `supervise` of a fake app that exits 0.
fn start(
    dir: &Path,
    skip_env: Option<&str>,
    probe: &FakeProbe,
    runner: &FakeBootstrapper,
    with_bootstrapper_file: bool,
) -> Outcome {
    let bootstrapper = dir.join(BOOTSTRAPPER_NAME);
    if with_bootstrapper_file {
        fs::write(&bootstrapper, b"TEST-ONLY placeholder").unwrap();
    }
    let runs_file = dir.join("runs.txt");
    let args = [OsString::from(format!(
        "--fake-child-runs={}",
        runs_file.display()
    ))];
    let alerts = RefCell::new(Vec::new());
    let alert = |text: &str| alerts.borrow_mut().push(text.to_owned());
    let log_file = dir.join("launcher.log");
    let gate = Gate {
        skip_env,
        probe,
        bootstrapper: &bootstrapper,
        runner,
        alert: &alert,
        log_file: Some(&log_file),
    };
    let exe = PathBuf::from(FAKE_CHILD);
    let target = Target {
        exe: &exe,
        args: &args,
        data_dir: dir,
        version: VERSION,
        safe_mode_env: None,
        keys: None,
        installer: &NsisInstaller,
        fetchers: None,
        alert: &alert,
    };
    let mut log = Vec::new();
    let code = gate_then_start(&gate, &mut |line| log.push(line.to_owned()), |log| {
        supervise(&target, &NoSleep, log)
    })
    .unwrap();
    Outcome {
        code,
        app_runs: fs::read_to_string(&runs_file).map_or(0, |r| r.lines().count()),
        alerts: alerts.into_inner(),
        bootstrapper_runs: runner.runs.take(),
        log,
    }
}

fn runner(probe: &FakeProbe, installs: bool, result: RunResult) -> FakeBootstrapper<'_> {
    FakeBootstrapper {
        probe,
        result,
        installs,
        runs: RefCell::new(Vec::new()),
    }
}

/// Two failed launches of `VERSION` on record: the next counted failure would mean safe mode.
fn seed_failures(dir: &Path) -> Vec<u8> {
    let mut state = LaunchState::default();
    for i in 0..2 {
        state.record_start(
            VERSION,
            DateTime::from_timestamp(1_700_000_000 + i, 0).unwrap(),
        );
        state.record_failure_with("earlier failure");
    }
    let path = dir.join(LAUNCH_STATE_FILE);
    state.save(&path).unwrap();
    fs::read(path).unwrap()
}

#[test]
fn present_runtime_starts_the_app_without_the_bootstrapper() {
    let dir = tempfile::tempdir().unwrap();
    let probe = FakeProbe::default();
    probe.installed.set(true);
    let runner = runner(&probe, false, || Ok(0));
    let out = start(dir.path(), None, &probe, &runner, true);
    assert_eq!((out.code, out.app_runs), (0, 1), "{:?}", out.log);
    assert!(out.bootstrapper_runs.is_empty());
    assert!(out.alerts.is_empty());
    assert_eq!(out.log[0], "WebView2 runtime 131.0.2903.112");
}

#[test]
fn absent_runtime_installed_by_the_bootstrapper_starts_the_app() {
    let dir = tempfile::tempdir().unwrap();
    let probe = FakeProbe::default();
    let runner = runner(&probe, true, || Ok(0));
    let out = start(dir.path(), None, &probe, &runner, true);
    assert_eq!((out.code, out.app_runs), (0, 1), "{:?}", out.log);
    assert_eq!(out.bootstrapper_runs, [dir.path().join(BOOTSTRAPPER_NAME)]);
    assert_eq!(probe.asked.get(), 2, "probed again after the bootstrapper");
    assert!(out.alerts.is_empty());
    assert!(
        out.log.iter().any(|l| l.ends_with("/silent /install")),
        "{:?}",
        out.log
    );
    assert!(out
        .log
        .contains(&"WebView2 runtime 131.0.2903.112 installed".to_owned()));
}

/// The bootstrapper's exit code is logged but the second probe decides: a non-zero code after a
/// successful install (e.g. "already installed for another user") still starts the app.
#[test]
fn the_second_probe_not_the_exit_code_decides() {
    let dir = tempfile::tempdir().unwrap();
    let probe = FakeProbe::default();
    let runner = runner(&probe, true, || Ok(5));
    let out = start(dir.path(), None, &probe, &runner, true);
    assert_eq!((out.code, out.app_runs), (0, 1), "{:?}", out.log);
}

/// Each way of failing: alert with the URL, no app start, the launch record untouched (so no
/// failed launch, no safe mode, no recovery reinstall).
#[test]
fn absent_runtime_that_cannot_be_installed_alerts_and_counts_nothing() {
    let cases: [(&str, bool, RunResult, &str); 3] = [
        (
            "no bootstrapper file",
            false,
            || Ok(0),
            "no bootstrapper at ",
        ),
        (
            "bootstrapper fails",
            true,
            || Ok(1),
            "still missing after the bootstrapper (exit code 1)",
        ),
        (
            "bootstrapper will not run",
            true,
            || Err(io::Error::new(io::ErrorKind::PermissionDenied, "blocked")),
            "could not run ",
        ),
    ];
    for (name, file, result, why) in cases {
        let dir = tempfile::tempdir().unwrap();
        let record = seed_failures(dir.path());
        let probe = FakeProbe::default();
        let runner = runner(&probe, false, result);
        let out = start(dir.path(), None, &probe, &runner, file);

        assert_eq!(out.code, EXIT_WEBVIEW2_MISSING, "{name}: {:?}", out.log);
        assert_eq!(out.app_runs, 0, "{name}");
        assert_eq!(out.bootstrapper_runs.len(), usize::from(file), "{name}");
        assert_eq!(out.alerts.len(), 1, "{name}");
        let alert = &out.alerts[0];
        assert!(alert.contains(DOWNLOAD_URL), "{name}: {alert}");
        assert!(alert.contains("WebView2 런타임"), "{name}: {alert}");
        assert!(alert.contains(why), "{name}: {alert}");
        assert!(alert.contains("launcher.log"), "{name}: {alert}");
        assert_eq!(
            fs::read(dir.path().join(LAUNCH_STATE_FILE)).unwrap(),
            record,
            "{name}: launch record changed"
        );
        let last = out.log.last().unwrap();
        assert!(
            last.starts_with("error: WebView2 runtime missing ("),
            "{name}: {last}"
        );
        assert!(last.ends_with("; not starting the app"), "{name}: {last}");
    }
}

#[test]
fn skip_env_one_skips_the_probe() {
    let dir = tempfile::tempdir().unwrap();
    let probe = FakeProbe::default();
    let runner = runner(&probe, false, || Ok(1));
    let out = start(dir.path(), Some("1"), &probe, &runner, false);
    assert_eq!((out.code, out.app_runs), (0, 1), "{:?}", out.log);
    assert_eq!(probe.asked.get(), 0);
    assert_eq!(
        out.log[0],
        "ACC_LAUNCHER_SKIP_WEBVIEW2=1: not checking for WebView2"
    );

    // Anything but `1` checks.
    let dir = tempfile::tempdir().unwrap();
    let out = start(dir.path(), Some("0"), &probe, &runner, false);
    assert_eq!(out.code, EXIT_WEBVIEW2_MISSING);
    assert_eq!(probe.asked.get(), 1);
}

/// The real runner passes `/silent /install` and returns the exit code (fake child as the
/// bootstrapper).
#[test]
fn silent_bootstrapper_passes_silent_install_and_reports_the_code() {
    let dir = tempfile::tempdir().unwrap();
    let args_out = dir.path().join("args.txt");
    let status = SilentBootstrapper::command(Path::new(FAKE_CHILD))
        .arg("--fake-child-plan=exit:3")
        .arg(format!("--fake-child-args-out={}", args_out.display()))
        .status()
        .unwrap();
    assert_eq!(status.code(), Some(3));
    assert_eq!(fs::read_to_string(args_out).unwrap(), "/silent\n/install\n");
}
