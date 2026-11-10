//! Slice 4f: the real `acc-launcher` binary with `--self-test` and `--version`. Environment
//! overrides are set on the child only.

use std::fs;
use std::path::Path;
use std::process::{Command, Output};

use acc_launcher::paths::{APP_EXE_ENV, APP_VERSION, DATA_DIR_ENV};
use acc_launcher::selftest::EXIT_SELF_TEST_FAILED;

const LAUNCHER: &str = env!("CARGO_BIN_EXE_acc-launcher");
const FAKE_CHILD: &str = env!("CARGO_BIN_EXE_acc-launcher-fake-child");

/// Runs the launcher with `flag`, `data_dir` as its data directory, and the fake child as the app
/// (recording any run in `runs`, which must stay absent).
fn launcher(flag: &str, data_dir: &Path, runs: &Path) -> Output {
    Command::new(LAUNCHER)
        .arg(flag)
        .env(DATA_DIR_ENV, data_dir)
        .env(APP_EXE_ENV, FAKE_CHILD)
        .env("FAKE_CHILD_RUNS", runs)
        .output()
        .unwrap()
}

fn stdout(output: &Output) -> String {
    String::from_utf8(output.stdout.clone()).unwrap()
}

#[test]
fn self_test_passes_in_a_normal_environment_without_starting_the_app() {
    let dir = tempfile::tempdir().unwrap();
    let data = dir.path().join("data");
    let runs = dir.path().join("runs");
    let output = launcher("--self-test", &data, &runs);
    let line = stdout(&output);
    assert_eq!(output.status.code(), Some(0), "{line}");
    assert_eq!(line.lines().count(), 1, "{line}");
    assert!(
        line.starts_with(&format!("acc-launcher self-test ok: version {APP_VERSION}")),
        "{line}"
    );
    assert!(!runs.exists(), "the app was started");
    assert_eq!(
        fs::read_dir(&data).unwrap().count(),
        0,
        "no log, no probe left"
    );
}

#[test]
fn a_failing_invariant_exits_with_the_self_test_code() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("a-file");
    fs::write(&file, b"x").unwrap();
    let runs = dir.path().join("runs");
    let output = launcher("--self-test", &file.join("data"), &runs);
    let line = stdout(&output);
    assert_eq!(output.status.code(), Some(EXIT_SELF_TEST_FAILED), "{line}");
    assert!(
        line.starts_with("acc-launcher self-test FAILED: data dir"),
        "{line}"
    );
    assert!(!runs.exists());
}

#[test]
fn version_prints_the_build_version() {
    let dir = tempfile::tempdir().unwrap();
    let runs = dir.path().join("runs");
    let output = launcher("--version", dir.path(), &runs);
    assert_eq!(output.status.code(), Some(0));
    assert_eq!(stdout(&output), format!("acc-launcher {APP_VERSION}\n"));
    assert!(!runs.exists());
}
