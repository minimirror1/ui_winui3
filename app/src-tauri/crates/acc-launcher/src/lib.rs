//! `acc-launcher`: the Start-menu entry point that starts the app and watches it (Option B in
//! `docs/remote-update.md` §10). Slice 4a is a passthrough: spawn the app with the launcher's
//! arguments, wait, log, exit with the app's code. No Tauri, no WebView.
//!
//! Everything but the Win32 job object (`platform`) is plain `std` and tested on Linux with the
//! TEST-ONLY `acc-launcher-fake-child` binary.

pub mod args;
pub mod log;
pub mod outcome;
pub mod paths;
mod platform;

use std::ffi::OsString;
use std::fmt;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{Instant, SystemTime};

use outcome::ChildOutcome;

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
/// for it. `log` gets one line when the child starts and one when it ends.
pub fn launch(
    exe: &Path,
    args: &[OsString],
    log: &mut dyn FnMut(&str),
) -> Result<ChildOutcome, LaunchError> {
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

    let status = child
        .wait()
        .map_err(|source| LaunchError::Wait { pid, source })?;
    let outcome = ChildOutcome::from_status(pid, status, started.elapsed());
    log(&outcome.to_string());
    Ok(outcome)
}

/// The whole launcher process: resolve paths from the environment, run the app, return the
/// exit code `main` passes to `std::process::exit`. Never panics on a missing app or data dir.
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
            "warning: no data directory (set {}); launcher.log is not written",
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
    match launch(&exe, &app_args, &mut log) {
        Ok(outcome) => outcome.exit_code(),
        Err(e) => {
            log(&format!("error: {e}"));
            EXIT_LAUNCHER_FAILURE
        }
    }
}
