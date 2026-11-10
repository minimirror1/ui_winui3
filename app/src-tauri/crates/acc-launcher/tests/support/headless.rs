//! The real `acc-launcher` binary as the integration tests run it: headless (`NO_UI_ENV`: an alert
//! is a stderr/log line, not a message box nobody on a CI runner can click), offline
//! (`OFFLINE_ENV`: recovery never reaches the compiled-in update servers), and with a deadline, so
//! a launcher that blocks fails its test instead of hanging the run.

use std::fs::{self, File};
use std::process::{Command, Output, Stdio};
use std::thread;
use std::time::{Duration, Instant};

use acc_launcher::{NO_UI_ENV, OFFLINE_ENV};

const LAUNCHER: &str = env!("CARGO_BIN_EXE_acc-launcher");

/// Far above any test's run (the slowest sleeps 300 ms), far below CI's step timeout.
const DEADLINE: Duration = Duration::from_secs(60);

pub fn launcher_command() -> Command {
    let mut cmd = Command::new(LAUNCHER);
    cmd.env(NO_UI_ENV, "1").env(OFFLINE_ENV, "1");
    cmd
}

/// Like `Command::output`, but kills the launcher (and, on Windows, its job with the app) after
/// [`DEADLINE`]. Output goes to files, so a full pipe cannot block it either.
pub fn output(cmd: &mut Command) -> Output {
    let dir = tempfile::tempdir().unwrap();
    let (out, err) = (dir.path().join("stdout"), dir.path().join("stderr"));
    let mut child = cmd
        .stdin(Stdio::null())
        .stdout(File::create(&out).unwrap())
        .stderr(File::create(&err).unwrap())
        .spawn()
        .expect("run acc-launcher");
    let deadline = Instant::now() + DEADLINE;
    let status = loop {
        if let Some(status) = child.try_wait().unwrap() {
            break status;
        }
        if Instant::now() >= deadline {
            let _ = child.kill();
            let _ = child.wait();
            panic!(
                "acc-launcher still running after {DEADLINE:?}; stderr:\n{}",
                fs::read_to_string(&err).unwrap_or_default()
            );
        }
        thread::sleep(Duration::from_millis(20));
    };
    Output {
        status,
        stdout: fs::read(&out).unwrap(),
        stderr: fs::read(&err).unwrap(),
    }
}
