//! Slice 4f: the guarded swap of the launcher itself.
//!
//! The installer cannot overwrite a running `acc-launcher.exe`, so Phase 5's `NSIS_HOOK_PREINSTALL`
//! renames it to `acc-launcher.exe.old` first and then copies the new one into place. The launcher
//! that ran the installer keeps running from the `.old` file. After an install that exited 0 it
//! runs `<install dir>/acc-launcher.exe --self-test` ([`guard`]):
//!
//! * exit 0 within [`SELF_TEST_TIMEOUT`]: keep the new copy. `.old` stays until the app has started
//!   after this and run healthy, and is deleted by a later launcher start ([`cleanup_old`]).
//! * anything else (non-zero, killed, timed out, missing, will not start): rename the new copy to
//!   `acc-launcher.exe.bad`, rename `.old` back to `acc-launcher.exe`, and record it.
//!
//! Only plain renames and deletes in the install directory; a delete Windows refuses (the file is
//! a running image) is logged and tried again on the next start.

use std::fs;
use std::io::{self, Read};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::Duration;

use acc_update::history::{HistoryEntry, HistoryEvent, HistoryOutcome};
use acc_update::launch_state::{LaunchState, LAUNCH_STATE_FILE};
use acc_update::status::{ErrorStage, UpdateError};
use chrono::{DateTime, Utc};

use crate::args::SELF_TEST_FLAG;
use crate::install::{append_history, Installer};
use crate::recovery::{LauncherState, LAUNCHER_STATE_FILE};
use crate::watchdog::Clock;

/// The launcher's file name in the install directory.
#[cfg(windows)]
pub const LAUNCHER_EXE_NAME: &str = "acc-launcher.exe";
#[cfg(not(windows))]
pub const LAUNCHER_EXE_NAME: &str = "acc-launcher";

/// Longest the new launcher's `--self-test` may take before it counts as failed.
pub const SELF_TEST_TIMEOUT: Duration = Duration::from_secs(30);

/// How often the running self-test is looked at.
const SELF_TEST_POLL: Duration = Duration::from_millis(50);

/// The launcher's files in an install directory.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LauncherFiles {
    /// `acc-launcher.exe`: the copy started from the shortcut.
    pub exe: PathBuf,
    /// `acc-launcher.exe.old`: the previous copy, renamed away by the installer.
    pub old: PathBuf,
    /// `acc-launcher.exe.bad`: a new copy that failed its self-test, kept for diagnosis.
    pub bad: PathBuf,
}

impl LauncherFiles {
    pub fn in_dir(install_dir: &Path) -> Self {
        let named = |suffix: &str| install_dir.join(format!("{LAUNCHER_EXE_NAME}{suffix}"));
        Self {
            exe: named(""),
            old: named(".old"),
            bad: named(".bad"),
        }
    }
}

/// How one `--self-test` run went.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SelfTestRun {
    /// Exit 0; what it printed.
    Passed(String),
    /// Exited otherwise or was killed: the exit status and what it printed.
    Failed(String),
    TimedOut,
    Missing,
    /// Could not be started for another reason.
    Unstartable(String),
}

/// Runs `--self-test` on a launcher executable.
pub trait SelfTester {
    fn self_test(&self, exe: &Path) -> SelfTestRun;
}

/// `<exe> --self-test`.
pub fn self_test_command(exe: &Path) -> Command {
    let mut command = Command::new(exe);
    command.arg(SELF_TEST_FLAG);
    command
}

/// Runs `command`, killing it after `timeout` of `clock`. Its stdout (the one-line result) is read
/// once it has exited.
pub fn run_self_test(mut command: Command, timeout: Duration, clock: &dyn Clock) -> SelfTestRun {
    let spawned = command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn();
    let mut child = match spawned {
        Ok(child) => child,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return SelfTestRun::Missing,
        Err(e) => return SelfTestRun::Unstartable(e.to_string()),
    };
    let deadline = clock.now() + timeout;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if clock.now() >= deadline => {
                let _ = child.kill();
                let _ = child.wait();
                return SelfTestRun::TimedOut;
            }
            Ok(None) => clock.sleep(SELF_TEST_POLL),
            Err(e) => {
                let _ = child.kill();
                return SelfTestRun::Unstartable(format!("cannot wait for it: {e}"));
            }
        }
    };
    let mut output = String::new();
    if let Some(mut stdout) = child.stdout.take() {
        let _ = stdout.read_to_string(&mut output);
    }
    let output = output.trim().to_owned();
    if status.success() {
        SelfTestRun::Passed(output)
    } else {
        SelfTestRun::Failed(format!("{status}: {output}"))
    }
}

/// The real tester: [`self_test_command`] with [`SELF_TEST_TIMEOUT`].
pub struct ProcessSelfTester<'a> {
    pub clock: &'a dyn Clock,
}

impl SelfTester for ProcessSelfTester<'_> {
    fn self_test(&self, exe: &Path) -> SelfTestRun {
        run_self_test(self_test_command(exe), SELF_TEST_TIMEOUT, self.clock)
    }
}

/// Where and how to guard.
pub struct SwapGuard<'a> {
    /// The directory the running launcher was started from.
    pub install_dir: &'a Path,
    pub data_dir: &'a Path,
    /// The running (previous) launcher's version, for `update-history.json`.
    pub launcher_version: &'a str,
    pub tester: &'a dyn SelfTester,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Swap {
    /// No `.old`: the installer did not swap the launcher.
    NotSwapped,
    /// The new copy passed and stays.
    Kept,
    /// The new copy failed (why); the previous one is back.
    Restored(String),
    /// The new copy failed, and putting the previous one back failed too.
    RestoreFailed(String),
}

/// Checks the launcher copy an install just put in place; see the module docs.
pub fn guard(g: &SwapGuard, now: DateTime<Utc>, log: &mut dyn FnMut(&str)) -> Swap {
    let files = LauncherFiles::in_dir(g.install_dir);
    if !files.old.exists() {
        return Swap::NotSwapped;
    }
    let why = match g.tester.self_test(&files.exe) {
        SelfTestRun::Passed(output) => {
            log(&format!(
                "new launcher passed its self-test ({output}); keeping it, {:?} goes after the next healthy run",
                files.old
            ));
            set_old_since(g.data_dir, Some(now), log);
            record(
                g,
                now,
                HistoryOutcome::Ok,
                None,
                "launcher self-test passed; new launcher kept",
                log,
            );
            return Swap::Kept;
        }
        SelfTestRun::Failed(detail) => format!("self-test failed ({detail})"),
        SelfTestRun::TimedOut => format!(
            "self-test did not finish within {}s",
            SELF_TEST_TIMEOUT.as_secs()
        ),
        SelfTestRun::Missing => format!("{:?} is missing", files.exe),
        SelfTestRun::Unstartable(e) => format!("cannot start {:?}: {e}", files.exe),
    };
    log(&format!(
        "new launcher rejected: {why}; restoring the previous one"
    ));
    let (result, note, detail) = match restore(&files) {
        Ok(()) => {
            log(&format!("previous launcher restored to {:?}", files.exe));
            let note = "launcher self-test failed; previous launcher restored";
            (Swap::Restored(why.clone()), note, why)
        }
        Err(e) => {
            let detail = format!("{why}; restoring the previous launcher failed: {e}");
            log(&format!("error: {detail}"));
            let note = "launcher self-test failed; previous launcher NOT restored";
            (Swap::RestoreFailed(detail.clone()), note, detail)
        }
    };
    set_old_since(g.data_dir, None, log);
    record(g, now, HistoryOutcome::Error, Some(detail), note, log);
    result
}

/// New copy (if any) to `.bad`, replacing an older `.bad`; then `.old` back to the exe name.
fn restore(files: &LauncherFiles) -> io::Result<()> {
    if files.exe.exists() {
        match fs::remove_file(&files.bad) {
            Err(e) if e.kind() != io::ErrorKind::NotFound => return Err(e),
            _ => {}
        }
        fs::rename(&files.exe, &files.bad)?;
    }
    fs::rename(&files.old, &files.exe)
}

fn record(
    g: &SwapGuard,
    now: DateTime<Utc>,
    outcome: HistoryOutcome,
    error: Option<String>,
    note: &str,
    log: &mut dyn FnMut(&str),
) {
    let entry = HistoryEntry {
        at: now,
        event: HistoryEvent::Install,
        outcome,
        from_version: g.launcher_version.to_owned(),
        to_version: None,
        error: error.map(|detail| UpdateError::new(ErrorStage::Install, detail)),
        note: Some(note.to_owned()),
    };
    append_history(g.data_dir, entry, log);
}

fn set_old_since(data_dir: &Path, since: Option<DateTime<Utc>>, log: &mut dyn FnMut(&str)) {
    let path = data_dir.join(LAUNCHER_STATE_FILE);
    let mut state = LauncherState::load(&path);
    if state.old_launcher_since == since {
        return;
    }
    state.old_launcher_since = since;
    if let Err(e) = state.save(&path) {
        log(&format!("warning: cannot save {path:?}: {e}"));
    }
}

/// An [`Installer`] that runs `inner` and then [`guard`]s the launcher copy it may have replaced.
pub struct GuardedInstaller<'a> {
    pub inner: &'a dyn Installer,
    pub guard: SwapGuard<'a>,
}

impl Installer for GuardedInstaller<'_> {
    fn run(&self, installer: &Path) -> io::Result<i32> {
        self.inner.run(installer)
    }

    fn after_install(&self, now: DateTime<Utc>, log: &mut dyn FnMut(&str)) {
        guard(&self.guard, now, log);
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Cleanup {
    /// No `.old`.
    NoOld,
    /// This process runs from `.old`: never delete it from under itself.
    RunningFromOld,
    /// `.old` stays: the app has not run healthy since the swap, or this launcher failed its own
    /// checks (why).
    Waiting(String),
    Deleted,
    /// Tried again on the next start.
    DeleteFailed(String),
}

/// At launcher start: delete `.old` once this launcher passes its own checks (`self_test`, only
/// run when there is a `.old`) and the app has started after the swap and run healthy. A `.old`
/// with no recorded swap (an install the launcher did not guard) starts its wait now.
pub fn cleanup_old(
    install_dir: &Path,
    data_dir: &Path,
    own_exe: &Path,
    self_test: &dyn Fn() -> Result<String, String>,
    now: DateTime<Utc>,
    log: &mut dyn FnMut(&str),
) -> Cleanup {
    let files = LauncherFiles::in_dir(install_dir);
    let state = LauncherState::load(&data_dir.join(LAUNCHER_STATE_FILE));
    if !files.old.exists() {
        if state.old_launcher_since.is_some() {
            set_old_since(data_dir, None, log);
        }
        return Cleanup::NoOld;
    }
    if own_exe == files.old {
        return Cleanup::RunningFromOld;
    }
    if let Err(failed) = self_test() {
        log(&format!(
            "keeping {:?}: this launcher fails its self-test: {failed}",
            files.old
        ));
        return Cleanup::Waiting(format!("self-test failed: {failed}"));
    }
    let Some(since) = state.old_launcher_since else {
        log(&format!(
            "found {:?} from an unguarded install; deleting it after the next healthy run",
            files.old
        ));
        set_old_since(data_dir, Some(now), log);
        return Cleanup::Waiting("swap first seen now".to_owned());
    };
    let launch = LaunchState::load(&data_dir.join(LAUNCH_STATE_FILE));
    if !(launch.healthy && launch.last_start.is_some_and(|start| start > since)) {
        return Cleanup::Waiting(format!("the app has not run healthy since {since}"));
    }
    match fs::remove_file(&files.old) {
        Ok(()) => {
            log(&format!(
                "deleted {:?}: the new launcher and the app ran healthy",
                files.old
            ));
            set_old_since(data_dir, None, log);
            Cleanup::Deleted
        }
        Err(e) => {
            log(&format!(
                "warning: cannot delete {:?} yet ({e}); trying again next start",
                files.old
            ));
            Cleanup::DeleteFailed(e.to_string())
        }
    }
}
