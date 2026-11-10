//! Runs the real `acc-launcher` binary against the TEST-ONLY fake child (`tests/support`).

use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Output};

use acc_launcher::paths::{APP_EXE_ENV, DATA_DIR_ENV};
use acc_launcher::EXIT_LAUNCHER_FAILURE;

const LAUNCHER: &str = env!("CARGO_BIN_EXE_acc-launcher");
const FAKE_CHILD: &str = env!("CARGO_BIN_EXE_acc-launcher-fake-child");

/// The launcher with a fresh data dir, pointed at `app_exe`, fake-child knobs cleared.
fn launcher(data_dir: &Path, app_exe: &str) -> Command {
    let mut cmd = Command::new(LAUNCHER);
    cmd.env(APP_EXE_ENV, app_exe).env(DATA_DIR_ENV, data_dir);
    for knob in [
        "FAKE_CHILD_ARGS_OUT",
        "FAKE_CHILD_SLEEP_MS",
        "FAKE_CHILD_ABORT",
        "FAKE_CHILD_EXIT_CODE",
    ] {
        cmd.env_remove(knob);
    }
    cmd
}

fn run(cmd: &mut Command) -> Output {
    cmd.output().expect("run acc-launcher")
}

fn log_file(data_dir: &Path) -> PathBuf {
    data_dir.join("logs").join("launcher.log")
}

fn read_log(data_dir: &Path) -> String {
    fs::read_to_string(log_file(data_dir)).expect("launcher.log")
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
        let out =
            run(launcher(dir.path(), FAKE_CHILD).env("FAKE_CHILD_EXIT_CODE", code.to_string()));
        assert_eq!(out.status.code(), Some(code), "{out:?}");
    }
}

#[test]
fn logs_start_and_exit_with_pid_code_and_lifetime() {
    let dir = tempfile::tempdir().unwrap();
    let out = run(launcher(dir.path(), FAKE_CHILD)
        .env("FAKE_CHILD_EXIT_CODE", "3")
        .env("FAKE_CHILD_SLEEP_MS", "300")
        .arg("--safe-mode"));
    assert_eq!(out.status.code(), Some(3));

    let log = read_log(dir.path());
    let lines: Vec<&str> = log.lines().collect();
    assert_eq!(lines.len(), 2, "{log}");
    let (start, exit) = (lines[0], lines[1]);
    // Each line starts with an RFC 3339 UTC timestamp.
    for line in &lines {
        let stamp = line.split(' ').next().unwrap();
        assert!(chrono_like(stamp), "{line}");
    }
    assert!(start.contains(" start pid="), "{start}");
    assert!(start.contains("args=[\"--safe-mode\"]"), "{start}");
    assert!(exit.contains(" exit pid="), "{exit}");
    assert_eq!(field(start, "pid"), field(exit, "pid"));
    assert_eq!(field(exit, "code"), "3");
    let lifetime: f64 = field(exit, "lifetime")
        .trim_end_matches('s')
        .parse()
        .unwrap();
    assert!(lifetime >= 0.3, "{exit}");

    // A second run appends.
    run(&mut launcher(dir.path(), FAKE_CHILD));
    assert_eq!(read_log(dir.path()).lines().count(), 4);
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
    assert!(read_log(dir.path()).contains("error: app executable not found"));
}

#[cfg(unix)]
#[test]
fn a_killed_app_is_logged_as_killed_and_exits_128_plus_signal() {
    let dir = tempfile::tempdir().unwrap();
    let out = run(launcher(dir.path(), FAKE_CHILD).env("FAKE_CHILD_ABORT", "1"));
    assert_eq!(out.status.code(), Some(128 + 6), "{out:?}"); // SIGABRT
    assert!(read_log(dir.path()).contains("signal=6 killed"));
}
