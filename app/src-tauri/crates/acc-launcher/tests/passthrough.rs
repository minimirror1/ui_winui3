//! Runs the real `acc-launcher` binary against the TEST-ONLY fake child (`tests/support`).
//! Restart and crash-loop behaviour is in `tests/supervise.rs` (fake clock, no real backoff).

#[path = "support/headless.rs"]
mod headless;

use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Output};

use acc_launcher::paths::{APP_EXE_ENV, APP_VERSION, DATA_DIR_ENV};
use acc_launcher::webview2::SKIP_ENV;
use acc_launcher::EXIT_LAUNCHER_FAILURE;
use acc_update::launch_state::{LaunchState, LAUNCH_STATE_FILE};

const FAKE_CHILD: &str = env!("CARGO_BIN_EXE_acc-launcher-fake-child");

/// The headless, offline launcher with a fresh data dir, pointed at `app_exe`, fake-child knobs
/// cleared, WebView2 check skipped (a Windows CI runner's registry is not this test's subject).
fn launcher(data_dir: &Path, app_exe: &str) -> Command {
    let mut cmd = headless::launcher_command();
    cmd.env(APP_EXE_ENV, app_exe)
        .env(DATA_DIR_ENV, data_dir)
        .env(SKIP_ENV, "1");
    for knob in [
        "FAKE_CHILD_ARGS_OUT",
        "FAKE_CHILD_RUNS",
        "FAKE_CHILD_DATA_DIR",
        "FAKE_CHILD_VERSION",
        "FAKE_CHILD_SLEEP_MS",
        "FAKE_CHILD_PLAN",
        acc_update::safe_mode::SAFE_MODE_ENV,
    ] {
        cmd.env_remove(knob);
    }
    cmd
}

/// The fake child records its start like the app does, then follows `plan`. A non-zero exit
/// after `healthy-` is not a failed launch, so the launcher passes it through without restarting.
fn as_app<'a>(cmd: &'a mut Command, data_dir: &Path, plan: &str) -> &'a mut Command {
    cmd.env("FAKE_CHILD_DATA_DIR", data_dir)
        .env("FAKE_CHILD_VERSION", APP_VERSION)
        .env("FAKE_CHILD_PLAN", plan)
}

fn run(cmd: &mut Command) -> Output {
    headless::output(cmd)
}

fn log_file(data_dir: &Path) -> PathBuf {
    data_dir.join("logs").join("launcher.log")
}

fn read_log(data_dir: &Path) -> String {
    fs::read_to_string(log_file(data_dir)).expect("launcher.log")
}

/// Log lines minus the Windows-only `warning: no job object for pid ...`, which may or may not
/// appear depending on whether the runner already put the launcher in a job.
fn lines_without_job_warning(log: &str) -> Vec<&str> {
    log.lines()
        .filter(|line| !line.contains("warning: no job object for pid"))
        .collect()
}

/// `key=value` from a log line, up to the next space.
fn field<'a>(line: &'a str, key: &str) -> &'a str {
    let start = line.find(&format!(" {key}=")).expect(key) + key.len() + 2;
    line[start..].split(' ').next().unwrap()
}

#[test]
fn passes_app_arguments_through_and_drops_launcher_flags() {
    let dir = tempfile::tempdir().unwrap();
    let args_out = dir.path().join("args.txt");
    let out = run(launcher(dir.path(), FAKE_CHILD)
        .env("FAKE_CHILD_ARGS_OUT", &args_out)
        .args([
            "--safe-mode",
            "--launcher-log",
            "two words",
            "한글",
            "--launcher-x=1",
            "-v",
        ]));
    assert_eq!(out.status.code(), Some(0), "{out:?}");
    assert_eq!(
        fs::read_to_string(&args_out).unwrap(),
        "--safe-mode\ntwo words\n한글\n-v\n"
    );
    assert!(read_log(dir.path())
        .contains("ignoring launcher flags [\"--launcher-log\", \"--launcher-x=1\"]"));
}

#[test]
fn exits_with_the_app_exit_code() {
    // 75 (`EXIT_INSTALL_UPDATE`) is not acted on yet: it passes through like any other code.
    for code in [0, 3, acc_update::EXIT_INSTALL_UPDATE] {
        let dir = tempfile::tempdir().unwrap();
        let out = run(as_app(
            &mut launcher(dir.path(), FAKE_CHILD),
            dir.path(),
            &format!("healthy-exit:{code}"),
        ));
        assert_eq!(out.status.code(), Some(code), "{out:?}");
    }
}

#[test]
fn logs_start_and_exit_with_pid_code_and_lifetime() {
    let dir = tempfile::tempdir().unwrap();
    let out = run(as_app(
        &mut launcher(dir.path(), FAKE_CHILD),
        dir.path(),
        "healthy-exit:3",
    )
    .env("FAKE_CHILD_SLEEP_MS", "300")
    .arg("--safe-mode"));
    assert_eq!(out.status.code(), Some(3));

    let log = read_log(dir.path());
    let lines = lines_without_job_warning(&log);
    assert_eq!(lines.len(), 5, "{log}");
    assert!(
        lines[0].contains(" ACC_LAUNCHER_OFFLINE=1: not contacting update servers"),
        "{log}"
    );
    assert!(
        lines[1].ends_with(" ACC_LAUNCHER_SKIP_WEBVIEW2=1: not checking for WebView2"),
        "{log}"
    );
    let (start, exit) = (lines[2], lines[3]);
    assert!(
        lines[4].contains(" not counted as a failed launch"),
        "{log}"
    );
    // Each line starts with an RFC 3339 UTC timestamp.
    for line in &lines {
        let stamp = line.split(' ').next().unwrap();
        assert!(chrono_like(stamp), "{line}\n{log}");
    }
    assert!(start.contains(" start pid="), "{start}\n{log}");
    assert!(start.contains("args=[\"--safe-mode\"]"), "{start}\n{log}");
    assert!(exit.contains(" exit pid="), "{exit}\n{log}");
    assert_eq!(field(start, "pid"), field(exit, "pid"), "{log}");
    assert_eq!(field(exit, "code"), "3", "{log}");
    let lifetime: f64 = field(exit, "lifetime")
        .trim_end_matches('s')
        .parse()
        .unwrap();
    assert!(lifetime >= 0.3, "{exit}\n{log}");

    // A second run appends.
    let first = lines.join("\n");
    run(&mut launcher(dir.path(), FAKE_CHILD));
    let log = read_log(dir.path());
    let lines = lines_without_job_warning(&log);
    assert_eq!(lines.len(), 9, "{log}");
    assert_eq!(lines[..5].join("\n"), first, "{log}");
    assert!(
        lines[5].contains(" ACC_LAUNCHER_OFFLINE=1: not contacting update servers"),
        "{log}"
    );
    assert!(
        lines[6].ends_with(" ACC_LAUNCHER_SKIP_WEBVIEW2=1: not checking for WebView2"),
        "{log}"
    );
    assert!(lines[7].contains(" start pid="), "{log}");
    assert!(lines[8].contains(" exit pid="), "{log}");
}

/// The real binary runs the WebView2 check before the app; off Windows the probe always passes.
#[cfg(not(windows))]
#[test]
fn the_webview2_check_runs_before_the_app() {
    let dir = tempfile::tempdir().unwrap();
    let out = run(launcher(dir.path(), FAKE_CHILD).env_remove(SKIP_ENV));
    assert_eq!(out.status.code(), Some(0), "{out:?}");
    let log = read_log(dir.path());
    let lines: Vec<&str> = log.lines().collect();
    assert!(
        lines[1].ends_with(" WebView2 runtime not needed off Windows"),
        "{log}"
    );
    assert!(lines[2].contains(" start pid="), "{log}");
}

fn chrono_like(stamp: &str) -> bool {
    stamp.len() == "2026-11-10T09:08:07.000Z".len()
        && stamp.ends_with('Z')
        && stamp.as_bytes()[10] == b'T'
}

#[test]
fn missing_app_exe_is_a_clear_error_not_a_panic() {
    let dir = tempfile::tempdir().unwrap();
    let missing = dir.path().join("no-such-app.exe");
    let out = run(&mut launcher(dir.path(), missing.to_str().unwrap()));
    assert_eq!(out.status.code(), Some(EXIT_LAUNCHER_FAILURE), "{out:?}");

    let stderr = String::from_utf8_lossy(&out.stderr);
    assert!(stderr.contains("app executable not found"), "{stderr}");
    assert!(stderr.contains("no-such-app.exe"), "{stderr}");
    assert!(stderr.contains(APP_EXE_ENV), "{stderr}");
    assert!(!stderr.contains("panicked"), "{stderr}");
    let log = read_log(dir.path());
    assert!(log.contains("error: app executable not found"), "{log}");

    // Since 4d a missing exe triggers recovery and ends in an alert: offline, recovery only looks
    // at the (empty) installer cache; headless, the alert is a line, not a blocking message box.
    assert!(log.contains("recovery 1/3"), "{log}");
    assert!(log.contains("no update from the server and no usable cached installer"), "{log}");
    assert!(!log.contains("update check failed"), "the network was tried: {log}");
    assert!(log.contains(" alert: Animatronics Control Center 2: app executable not found"), "{log}");
    assert!(stderr.contains("acc-launcher: alert: "), "{stderr}");
}

#[test]
fn check_only_refuses_to_run_offline() {
    let dir = tempfile::tempdir().unwrap();
    let out = run(launcher(dir.path(), FAKE_CHILD).arg("--check-only"));
    assert_eq!(out.status.code(), Some(EXIT_LAUNCHER_FAILURE), "{out:?}");
    assert!(read_log(dir.path()).contains("error: --check-only needs the network"));
}

#[cfg(unix)]
#[test]
fn a_killed_app_is_logged_as_killed_and_exits_128_plus_signal() {
    let dir = tempfile::tempdir().unwrap();
    let out = run(as_app(
        &mut launcher(dir.path(), FAKE_CHILD),
        dir.path(),
        "healthy-abort",
    ));
    assert_eq!(out.status.code(), Some(128 + 6), "{out:?}"); // SIGABRT
    assert!(read_log(dir.path()).contains("signal=6 killed"));
}

/// The wiring of 4b in the real binary: `APP_VERSION` is what the launcher compares, and a crash
/// loop recorded by earlier runs of it adds `--safe-mode`.
#[test]
fn a_recorded_crash_loop_of_the_installed_version_adds_safe_mode() {
    let dir = tempfile::tempdir().unwrap();
    let args_out = dir.path().join("args.txt");
    let mut crashed = LaunchState::default();
    for _ in 0..2 {
        crashed.record_start(APP_VERSION, std::time::SystemTime::now().into());
        crashed.record_failure_with("earlier crash");
    }
    crashed.save(&dir.path().join(LAUNCH_STATE_FILE)).unwrap();

    let out = run(launcher(dir.path(), FAKE_CHILD)
        .env("FAKE_CHILD_ARGS_OUT", &args_out)
        .arg("-v"));
    assert_eq!(out.status.code(), Some(0), "{out:?}");
    assert_eq!(fs::read_to_string(&args_out).unwrap(), "-v\n--safe-mode\n");
    assert!(read_log(dir.path()).contains("crash loop: 2 failed launches of"));

    // Another version's crash loop says nothing about the installed one.
    crashed.version = "0.0.1".into();
    crashed.save(&dir.path().join(LAUNCH_STATE_FILE)).unwrap();
    let out = run(launcher(dir.path(), FAKE_CHILD).env("FAKE_CHILD_ARGS_OUT", &args_out));
    assert_eq!(out.status.code(), Some(0), "{out:?}");
    assert_eq!(fs::read_to_string(&args_out).unwrap(), "");
}
