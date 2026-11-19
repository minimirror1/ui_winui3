//! `acc-launcher`: the Start-menu entry point that starts the app and watches it (Option B in
//! `docs/remote-update.md` §10). Slice 4a: spawn the app with the launcher's arguments, wait,
//! log, exit with the app's code. Slice 4b (`supervise`): count failed launches, safe mode after a
//! crash loop, bounded restarts, hang watchdog. Slice 4c (`install`, `check`): install a staged
//! update on exit code 75, and `--check-only`. Slice 4d (`recovery`, `cache`): repair an install
//! that fails in safe mode too or will not start, from the server or the cached installers. Slice
//! 4e (`webview2`): make sure the WebView2 runtime is installed before the app starts. Slice 4f
//! (`selftest`, `swap`): `--self-test`, `--version`, and the guarded swap of the launcher's own
//! executable after an install. No Tauri, no WebView.
//!
//! Everything but the Win32 job object, message box and registry read (`platform`) is plain `std` and tested on
//! Linux with the TEST-ONLY `acc-launcher-fake-child` binary and a fake `watchdog::Clock`.

pub mod args;
#[cfg(test)]
mod build_version;
pub mod cache;
pub mod check;
pub mod install;
pub mod lock;
pub mod log;
pub mod outcome;
pub mod paths;
mod platform;
pub mod recovery;
pub mod selftest;
pub mod supervise;
pub mod swap;
pub mod watchdog;
pub mod webview2;

use std::cell::OnceCell;
use std::ffi::OsString;
use std::fmt;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{Duration, Instant, SystemTime};

use acc_update::config::COMPILED_PUBKEYS;
use acc_update::endpoints::{FetchError, Fetcher, Stage};
use acc_update::handoff::{LAUNCHED_BY_ENV, LAUNCHED_BY_LAUNCHER, MAX_INSTALLER_BYTES};
use acc_update::http::HttpFetcher;
use acc_update::signature::TrustedKeys;
use check::{CheckEnd, CheckOnly, DOWNLOAD_TIMEOUT, FETCH_TIMEOUT};
use install::{Handoff, Installer, NsisInstaller};
use outcome::ChildOutcome;
use recovery::Fetchers;
use selftest::{Invariants, EXIT_SELF_TEST_FAILED};
use supervise::{RunEnd, Target};
use swap::{GuardedInstaller, ProcessSelfTester, SwapGuard};
use watchdog::{Clock, HeartbeatWatch, SystemClock, WATCH_POLL};
use webview2::{Gate, SilentBootstrapper, SystemProbe};

/// The launcher's own exit code when it could not run the app at all (missing exe, spawn
/// failure). `EX_SOFTWARE` in sysexits terms, away from `acc_update::EXIT_INSTALL_UPDATE` (75).
pub const EXIT_LAUNCHER_FAILURE: i32 = 70;

/// The launcher's exit code when the WebView2 runtime is missing and could not be installed
/// (`EX_UNAVAILABLE`). The app was not started, so nothing was counted.
pub const EXIT_WEBVIEW2_MISSING: i32 = 69;

/// Set to `1` for headless runs (tests, CI): alerts go to stderr and `launcher.log` instead of a
/// message box, which would block a runner with no one to click it.
pub const NO_UI_ENV: &str = "ACC_LAUNCHER_NO_UI";

/// Set to `1` to never contact the update servers (tests, CI): recovery uses the cached installers
/// only, and `--check-only` fails.
pub const OFFLINE_ENV: &str = "ACC_LAUNCHER_OFFLINE";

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
///
/// `installs_on_handoff`: this launcher will install a staged update when the app exits 75, so
/// the app is told (`acc_update::handoff::LAUNCHED_BY_ENV`) to hand updates off instead of
/// running the installer itself. Without it the variable is removed, not inherited.
pub fn launch(
    exe: &Path,
    args: &[OsString],
    installs_on_handoff: bool,
    heartbeat: &mut HeartbeatWatch,
    clock: &dyn Clock,
    log: &mut dyn FnMut(&str),
) -> Result<RunEnd, LaunchError> {
    let started = Instant::now();
    let mut command = Command::new(exe);
    command.args(args);
    if installs_on_handoff {
        command.env(LAUNCHED_BY_ENV, LAUNCHED_BY_LAUNCHER);
    } else {
        command.env_remove(LAUNCHED_BY_ENV);
    }
    let mut child = command.spawn().map_err(|source| {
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

/// The WebView2 check (4e), then `start` (the app run). A missing runtime returns
/// [`EXIT_WEBVIEW2_MISSING`] before anything is spawned, counted or recovered: the app would only
/// die in Tauri's runtime check, and a reinstall (`/P /UPDATE`) does not bring WebView2 back.
pub fn gate_then_start(
    gate: &Gate,
    log: &mut dyn FnMut(&str),
    start: impl FnOnce(&mut dyn FnMut(&str)) -> Result<i32, LaunchError>,
) -> Result<i32, LaunchError> {
    match webview2::ensure(gate, log) {
        Ok(_) => start(log),
        Err(_) => Ok(EXIT_WEBVIEW2_MISSING),
    }
}

/// The whole launcher process: resolve paths from the environment, run (and if need be restart)
/// the app, return the exit code `main` passes to `std::process::exit`. Never panics on a missing
/// app or data dir.
pub fn run() -> i32 {
    let (launcher_flags, app_args) = args::partition(std::env::args_os().skip(1));
    let has_flag = |flag: &str| launcher_flags.iter().any(|f| f == flag);
    if has_flag(args::VERSION_FLAG) {
        println!("acc-launcher {}", paths::APP_VERSION);
        return 0;
    }
    let data_dir = paths::data_dir(|name| std::env::var_os(name));
    if has_flag(args::SELF_TEST_FLAG) {
        // Nothing else: no log file, no app, no network. The caller reads the line from stdout.
        let result = selftest::check(&Invariants::compiled(data_dir.as_deref()));
        println!("{}", selftest::result_line(&result));
        return if result.is_ok() {
            0
        } else {
            EXIT_SELF_TEST_FAILED
        };
    }
    let log_file = data_dir.as_deref().map(log::log_path);

    let mut log = |line: &str| write_line(log_file.as_deref(), line);
    let no_ui = std::env::var(NO_UI_ENV).is_ok_and(|v| v == "1");
    let headless_alert = |text: &str| write_line(log_file.as_deref(), &format!("alert: {text}"));
    let alert: &dyn Fn(&str) = if no_ui {
        &headless_alert
    } else {
        &platform::alert
    };
    let offline = std::env::var(OFFLINE_ENV).is_ok_and(|v| v == "1");

    if data_dir.is_none() {
        log(&format!(
            "warning: no data directory (set {}); launcher.log is not written and failed \
             launches are not counted",
            paths::DATA_DIR_ENV
        ));
    }
    if offline {
        log(&format!(
            "{OFFLINE_ENV}=1: not contacting update servers (recovery from cached installers only)"
        ));
    }
    let check_only = has_flag(args::CHECK_ONLY_FLAG);
    let ignored: Vec<_> = launcher_flags
        .iter()
        .filter(|f| *f != args::CHECK_ONLY_FLAG)
        .collect();
    if !ignored.is_empty() {
        log(&format!("ignoring launcher flags {ignored:?}"));
    }
    let keys = TrustedKeys::parse(COMPILED_PUBKEYS)
        .map_err(|e| {
            log(&format!(
                "error: compiled-in update keys: {e}; not installing updates"
            ))
        })
        .ok();

    let own = match std::env::current_exe() {
        Ok(own) => own,
        Err(e) => {
            log(&format!(
                "error: cannot locate the launcher executable: {e}"
            ));
            return EXIT_LAUNCHER_FAILURE;
        }
    };
    let install_dir = own.parent().unwrap_or(Path::new("."));
    let clock = SystemClock::default();
    let tester = ProcessSelfTester { clock: &clock };
    let guarded = |data_dir| GuardedInstaller {
        inner: &NsisInstaller,
        guard: SwapGuard {
            install_dir,
            data_dir,
            launcher_version: paths::APP_VERSION,
            tester: &tester,
        },
    };
    if let Some(data_dir) = &data_dir {
        let self_test = || selftest::check(&Invariants::compiled(Some(data_dir)));
        swap::cleanup_old(
            install_dir,
            data_dir,
            &own,
            &self_test,
            SystemTime::now().into(),
            &mut log,
        );
    }

    if check_only {
        if offline {
            log(&format!("error: --check-only needs the network ({OFFLINE_ENV}=1)"));
            return EXIT_LAUNCHER_FAILURE;
        }
        return match (&data_dir, &keys) {
            (Some(data_dir), Some(keys)) => {
                run_check_only(data_dir, keys, &guarded(data_dir), &mut log)
            }
            _ => {
                log("error: --check-only needs a data directory and the update keys");
                EXIT_LAUNCHER_FAILURE
            }
        };
    }

    let exe = paths::app_exe(&own, std::env::var_os(paths::APP_EXE_ENV), &mut log);
    let skip_webview2 = std::env::var(webview2::SKIP_ENV).ok();
    let bootstrapper = own.with_file_name(webview2::BOOTSTRAPPER_NAME);
    let gate = Gate {
        skip_env: skip_webview2.as_deref(),
        probe: &SystemProbe,
        bootstrapper: &bootstrapper,
        runner: &SilentBootstrapper,
        alert,
        log_file: log_file.as_deref(),
    };
    let fetcher = LazyHttp::new(FETCH_TIMEOUT, None);
    let downloader = LazyHttp::new(DOWNLOAD_TIMEOUT, Some(MAX_INSTALLER_BYTES as usize));
    let result = gate_then_start(&gate, &mut log, |log| match &data_dir {
        Some(data_dir) => {
            let safe_mode_env = std::env::var(acc_update::safe_mode::SAFE_MODE_ENV).ok();
            let installer = guarded(data_dir);
            let target = Target {
                exe: &exe,
                args: &app_args,
                data_dir,
                version: paths::APP_VERSION,
                safe_mode_env: safe_mode_env.as_deref(),
                keys: keys.as_ref(),
                installer: &installer,
                fetchers: (!offline).then_some(Fetchers {
                    fetcher: &fetcher,
                    downloader: &downloader,
                }),
                alert,
            };
            supervise::supervise(&target, &clock, log)
        }
        // Nowhere to keep counts or look for a heartbeat: a plain passthrough run.
        None => launch(
            &exe,
            &app_args,
            false,
            &mut HeartbeatWatch::disabled(),
            &clock,
            log,
        )
        .map(|end| end.outcome.exit_code()),
    });
    match result {
        Ok(code) => code,
        Err(e) => {
            log(&format!("error: {e}"));
            EXIT_LAUNCHER_FAILURE
        }
    }
}

/// One line to stderr and, when there is a data directory, stamped to `launcher.log`.
fn write_line(log_file: Option<&Path>, line: &str) {
    // Release builds have no console; std drops writes to the missing stderr handle.
    let _ = writeln!(io::stderr(), "acc-launcher: {line}");
    if let Some(file) = log_file {
        let stamped = log::stamp(SystemTime::now().into(), line);
        if let Err(e) = log::append(file, &stamped) {
            let _ = writeln!(io::stderr(), "acc-launcher: cannot write {file:?}: {e}");
        }
    }
}

/// An [`HttpFetcher`] built on first use: only recovery fetches anything during a normal start, so
/// most starts never create an HTTP client.
struct LazyHttp {
    timeout: Duration,
    max_body: Option<usize>,
    client: OnceCell<Result<HttpFetcher, String>>,
}

impl LazyHttp {
    fn new(timeout: Duration, max_body: Option<usize>) -> Self {
        Self {
            timeout,
            max_body,
            client: OnceCell::new(),
        }
    }
}

impl Fetcher for LazyHttp {
    fn fetch(&self, url: &str) -> Result<Vec<u8>, FetchError> {
        let client = self.client.get_or_init(|| {
            let client = HttpFetcher::new(self.timeout).map_err(|e| e.to_string())?;
            Ok(match self.max_body {
                Some(max) => client.with_max_body(max),
                None => client,
            })
        });
        match client {
            Ok(client) => client.fetch(url),
            Err(detail) => Err(FetchError {
                stage: Stage::Http,
                status: None,
                detail: format!("cannot create the HTTP client: {detail}"),
            }),
        }
    }
}

/// `--check-only`: 0 when the check ran (whatever it found) and anything staged was installed or left
/// for the supervising launcher; [`EXIT_LAUNCHER_FAILURE`] when the check, the download or the
/// install failed.
fn run_check_only(
    data_dir: &Path,
    keys: &TrustedKeys,
    installer: &dyn Installer,
    log: &mut dyn FnMut(&str),
) -> i32 {
    let fetchers = HttpFetcher::new(FETCH_TIMEOUT).and_then(|fetcher| {
        let downloader =
            HttpFetcher::new(DOWNLOAD_TIMEOUT)?.with_max_body(MAX_INSTALLER_BYTES as usize);
        Ok((fetcher, downloader))
    });
    let (fetcher, downloader) = match fetchers {
        Ok(fetchers) => fetchers,
        Err(e) => {
            log(&format!("error: cannot create the HTTP client: {e}"));
            return EXIT_LAUNCHER_FAILURE;
        }
    };
    let check = CheckOnly {
        data_dir,
        installed: paths::APP_VERSION,
        keys,
        fetcher: &fetcher,
        downloader: &downloader,
        installer,
    };
    match check::check_only(&check, SystemTime::now().into(), log) {
        Ok(CheckEnd::NothingToInstall(_) | CheckEnd::Staged { .. })
        | Ok(CheckEnd::Ran(Handoff::Installed { .. })) => 0,
        Ok(CheckEnd::Ran(_)) | Err(_) => EXIT_LAUNCHER_FAILURE,
    }
}
