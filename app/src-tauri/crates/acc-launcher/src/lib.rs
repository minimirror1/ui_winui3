//! `acc-launcher`: the Start-menu entry point that starts the app and watches it (Option B in
//! `docs/remote-update.md` §10). Slice 4a: spawn the app with the launcher's arguments, wait,
//! log, exit with the app's code. Slice 4b (`supervise`): count failed launches, safe mode after a
//! crash loop, bounded restarts, hang watchdog. No Tauri, no WebView.
//!
//! Everything but the Win32 job object (`platform`) is plain `std` and tested on Linux with the
//! TEST-ONLY `acc-launcher-fake-child` binary and a fake `watchdog::Clock`.

pub mod args;
pub mod log;
pub mod outcome;
pub mod paths;
mod platform;
pub mod supervise;
pub mod watchdog;

use std::ffi::OsString;
use std::fmt;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{Instant, SystemTime};

use outcome::ChildOutcome;
use supervise::{RunEnd, Target};
use watchdog::{Clock, HeartbeatWatch, SystemClock, WATCH_POLL};

/// The launcher's own exit code when it could not run the app at all (missing exe, spawn
/// failure). `EX_SOFTWARE` in sysexits terms, away from `acc_update::EXIT_INSTALL_UPDATE` (75).
pub const EXIT_LAUNCHER_FAILURE: i32 = 70;

#[derive(Debug)]
pub enum LaunchError {
    /// The app executable does not exist where the launcher looked.
    AppMissing(PathBuf),
    Spawn {
        exe: PathBuf,
        source: io::Error,
    },
    Wait {
        pid: u32,
        source: io::Error,
    },
}

impl fmt::Display for LaunchError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::AppMissing(exe) => write!(
                f,
                "app executable not found: {} (set {} to override)",
                exe.display(),
                paths::APP_EXE_ENV
            ),
            Self::Spawn { exe, source } => {
                write!(f, "could not start {}: {source}", exe.display())
            }
            Self::Wait { pid, source } => write!(f, "could not wait for pid {pid}: {source}"),
        }
    }
}

impl std::error::Error for LaunchError {}

/// Starts `exe` with `args`, ties it to the launcher's lifetime (Windows job object) and waits
/// for it, polling `heartbeat` every [`WATCH_POLL`] of `clock` and killing the app when it says
/// the app hangs. `log` gets one line when the child starts and one when it ends.
pub fn launch(
    exe: &Path,
    args: &[OsString],
    heartbeat: &mut HeartbeatWatch,
    clock: &dyn Clock,
    log: &mut dyn FnMut(&str),
) -> Result<RunEnd, LaunchError> {
    let started = Instant::now();
    let mut child = Command::new(exe).args(args).spawn().map_err(|source| {
        if source.kind() == io::ErrorKind::NotFound {
            LaunchError::AppMissing(exe.to_owned())
        } else {
            LaunchError::Spawn {
                exe: exe.to_owned(),
                source,
            }
        }
    })?;
    let pid = child.id();
    log(&format!("start pid={pid} exe={exe:?} args={args:?}"));

    // A job that cannot be set up (e.g. the launcher itself sits in a job that forbids nesting)
    // costs only the kill-on-close guarantee; the app still runs.
    let _containment = platform::contain(&child)
        .map_err(|e| log(&format!("warning: no job object for pid {pid}: {e}")))
        .ok();

    let wait_error = |source| LaunchError::Wait { pid, source };
    let mut stalled_for = None;
    let status = loop {
        if let Some(status) = child.try_wait().map_err(wait_error)? {
            break status;
        }
        if let Some(silence) = heartbeat.stalled(clock.now()) {
            log(&format!(
                "watchdog: no heartbeat for {}s, killing pid {pid}",
                silence.as_secs()
            ));
            stalled_for = Some(silence);
            // Fails only if it has just exited by itself, which `wait` then collects. The rest of
            // its process tree goes when `_containment` (the job) is dropped below.
            let _ = child.kill();
            break child.wait().map_err(wait_error)?;
        }
        clock.sleep(WATCH_POLL);
    };
    let outcome = ChildOutcome::from_status(pid, status, started.elapsed());
    log(&outcome.to_string());
    Ok(RunEnd {
        outcome,
        stalled_for,
    })
}

/// The whole launcher process: resolve paths from the environment, run (and if need be restart)
/// the app, return the exit code `main` passes to `std::process::exit`. Never panics on a missing
/// app or data dir.
pub fn run() -> i32 {
    let (launcher_flags, app_args) = args::partition(std::env::args_os().skip(1));
    let data_dir = paths::data_dir(|name| std::env::var_os(name));
    let log_file = data_dir.as_deref().map(log::log_path);

    let mut log = |line: &str| {
        // Release builds have no console; std drops writes to the missing stderr handle.
        let _ = writeln!(io::stderr(), "acc-launcher: {line}");
        if let Some(file) = &log_file {
            let stamped = log::stamp(SystemTime::now().into(), line);
            if let Err(e) = log::append(file, &stamped) {
                let _ = writeln!(io::stderr(), "acc-launcher: cannot write {file:?}: {e}");
            }
        }
    };

    if data_dir.is_none() {
        log(&format!(
            "warning: no data directory (set {}); launcher.log is not written and failed \
             launches are not counted",
            paths::DATA_DIR_ENV
        ));
    }
    if !launcher_flags.is_empty() {
        log(&format!("ignoring launcher flags {launcher_flags:?}"));
    }

    let exe = match std::env::current_exe() {
        Ok(own) => paths::app_exe(&own, std::env::var_os(paths::APP_EXE_ENV)),
        Err(e) => {
            log(&format!(
                "error: cannot locate the launcher executable: {e}"
            ));
            return EXIT_LAUNCHER_FAILURE;
        }
    };
    let clock = SystemClock::default();
    let result = match &data_dir {
        Some(data_dir) => {
            let safe_mode_env = std::env::var(acc_update::safe_mode::SAFE_MODE_ENV).ok();
            let target = Target {
                exe: &exe,
                args: &app_args,
                data_dir,
                version: paths::APP_VERSION,
                safe_mode_env: safe_mode_env.as_deref(),
            };
            supervise::supervise(&target, &clock, &mut log)
        }
        // Nowhere to keep counts or look for a heartbeat: a plain passthrough run.
        None => launch(
            &exe,
            &app_args,
            &mut HeartbeatWatch::disabled(),
            &clock,
            &mut log,
        )
        .map(|end| end.outcome.exit_code()),
    };
    match result {
        Ok(code) => code,
        Err(e) => {
            log(&format!("error: {e}"));
            EXIT_LAUNCHER_FAILURE
        }
    }
}
