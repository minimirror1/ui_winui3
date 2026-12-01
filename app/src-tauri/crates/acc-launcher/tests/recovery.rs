//! Slice 4d against real processes: `supervise` starts the TEST-ONLY fake child as the app (or a
//! path where the app is missing), and a fake `Installer` runs the fake child as the "installer"
//! (it records `<installer> /P /UPDATE` and can put the app back in place). "The server" is a fake
//! `Fetcher` answering from a map, so nothing touches the network; with an empty map it is a PC
//! without network. Installers and manifests are signed with ephemeral TEST-ONLY keys generated
//! here.

#[path = "../../acc-update/src/testkit.rs"]
mod testkit;

use std::cell::{Cell, RefCell};
use std::collections::HashMap;
use std::ffi::OsString;
use std::fs;
use std::io;
use std::path::{Path, PathBuf, MAIN_SEPARATOR};
use std::process::Command;
use std::sync::{Mutex, PoisonError};
use std::time::Duration;

use acc_launcher::check::platform_key;
use acc_launcher::install::{Installer, NSIS_ARGS};
use acc_launcher::recovery::{Fetchers, LauncherState, LAUNCHER_STATE_FILE, MAX_RECOVERY_ATTEMPTS};
use acc_launcher::supervise::{supervise, Target};
use acc_launcher::watchdog::Clock;
use acc_launcher::LaunchError;
use acc_update::endpoints::{EndpointCache, FetchError, Fetcher, Stage, ENDPOINT_CACHE_FILE};
use acc_update::handoff::{self, EXEC_DIR, UPDATES_DIR};
use acc_update::history::UPDATE_HISTORY_FILE;
use acc_update::history::{HistoryEntry, HistoryEvent, HistoryOutcome, UpdateHistory};
use acc_update::signature::TrustedKeys;
use acc_update::status::ErrorStage;
use acc_update::Version;
use serde_json::json;
use testkit::TestKey;

const FAKE_CHILD: &str = env!("CARGO_BIN_EXE_acc-launcher-fake-child");
const VERSION: &str = "1.1.20";
const APP: &str = "app";
const ENDPOINT: &str = "https://updates.invalid/latest.json";

#[derive(Default)]
struct FakeClock(Cell<Duration>);

impl Clock for FakeClock {
    fn now(&self) -> Duration {
        self.0.get()
    }

    fn sleep(&self, duration: Duration) {
        self.0.set(self.0.get() + duration);
        std::thread::yield_now();
    }
}

/// The fake child as the installer; when `restores` is set it also copies the fake child there,
/// like an installer writing the app's exe.
struct FakeInstaller {
    runs: PathBuf,
    restores: Option<PathBuf>,
}

impl Installer for FakeInstaller {
    fn run(&self, installer: &Path) -> io::Result<i32> {
        let status = Command::new(FAKE_CHILD)
            .arg("--fake-child-plan=exit:0")
            .arg(format!("--fake-child-runs={}", self.runs.display()))
            .arg(installer)
            .args(NSIS_ARGS)
            .status()?;
        if let Some(exe) = &self.restores {
            fs::create_dir_all(exe.parent().unwrap())?;
            // A link where possible: a copy is a file opened for writing, which a process forked
            // meanwhile by another test thread may hold open (ETXTBSY on exec).
            fs::hard_link(FAKE_CHILD, exe).or_else(|_| fs::copy(FAKE_CHILD, exe).map(drop))?;
        }
        Ok(status.code().unwrap_or(-1))
    }
}

/// Serves fixed bodies by URL and counts every request; anything else fails like a dead network.
#[derive(Default)]
struct MapFetcher {
    bodies: HashMap<String, Vec<u8>>,
    requests: Cell<usize>,
}

impl Fetcher for MapFetcher {
    fn fetch(&self, url: &str) -> Result<Vec<u8>, FetchError> {
        self.requests.set(self.requests.get() + 1);
        self.bodies.get(url).cloned().ok_or_else(|| FetchError {
            stage: Stage::Dns,
            status: None,
            detail: format!("no network for {url}"),
        })
    }
}

fn installer_bytes(version: &str) -> Vec<u8> {
    format!("TEST-ONLY installer {version}").into_bytes()
}

struct Case {
    dir: tempfile::TempDir,
    key: TestKey,
    /// `None`: the fake child, which exists.
    missing_exe: Option<PathBuf>,
    installer_restores: bool,
    server: MapFetcher,
}

struct Run {
    result: Result<i32, LaunchError>,
    log: Vec<String>,
    alerts: Vec<String>,
}

impl Case {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("app-settings.json"), b"{}").unwrap();
        Self {
            dir,
            key: TestKey::generate(),
            missing_exe: None,
            installer_restores: false,
            server: MapFetcher::default(),
        }
    }

    fn d(&self) -> &Path {
        self.dir.path()
    }

    fn updates(&self) -> PathBuf {
        self.d().join(UPDATES_DIR)
    }

    /// Puts a TEST-ONLY installer for `version`, signed by `key`, in the cache as an earlier
    /// install left it (no marker).
    fn cache(&self, key: &TestKey, version: &str) {
        let bytes = installer_bytes(version);
        let sig = key.tauri_signature(&bytes, "timestamp:1\tfile:setup.exe");
        let version = Version::parse(version).unwrap();
        handoff::stage(&self.updates(), &version, &bytes, &sig, false, now()).unwrap();
        handoff::clear(&self.updates()).unwrap();
    }

    fn app_exe(&self) -> PathBuf {
        self.d().join("install").join("app.exe")
    }

    fn supervise(&self, plan: &str) -> Run {
        // One `supervise` at a time in this test binary. Its `launcher.lock` is an flock, owned by
        // the open file description: a child forked meanwhile by another test thread shares it
        // until its exec, so a lock dropped in that window stays held and the next `supervise` of
        // the same case finds "another launcher". Serialized, no other thread forks then.
        static SUPERVISING: Mutex<()> = Mutex::new(());
        let _one_at_a_time = SUPERVISING.lock().unwrap_or_else(PoisonError::into_inner);
        let d = self.d();
        let exe = self
            .missing_exe
            .clone()
            .unwrap_or_else(|| PathBuf::from(FAKE_CHILD));
        let args: Vec<OsString> = [
            format!("--fake-child-plan={plan}"),
            format!("--fake-child-runs={}", d.join("runs.txt").display()),
            format!("--fake-child-data-dir={}", d.display()),
            format!("--fake-child-version={VERSION}"),
            APP.to_owned(),
        ]
        .into_iter()
        .map(OsString::from)
        .collect();
        let installer = FakeInstaller {
            runs: d.join("runs.txt"),
            restores: self.installer_restores.then(|| self.app_exe()),
        };
        let keys = TrustedKeys::parse(&[self.key.pubkey_tauri()]).unwrap();
        let alerts = RefCell::new(Vec::new());
        let alert = |text: &str| alerts.borrow_mut().push(text.to_owned());
        let target = Target {
            exe: &exe,
            args: &args,
            data_dir: d,
            version: VERSION,
            safe_mode_env: None,
            keys: Some(&keys),
            installer: &installer,
            fetchers: Some(Fetchers {
                fetcher: &self.server,
                downloader: &self.server,
            }),
            alert: &alert,
        };
        let mut log = Vec::new();
        let result = supervise(&target, &FakeClock::default(), &mut |line| {
            log.push(line.to_owned())
        });
        Run {
            result,
            log,
            alerts: alerts.into_inner(),
        }
    }

    /// The installer runs from a private copy `updates/.exec/<unique>/<name>` (audit I9); shown
    /// here as `updates/<name>`, the cached file it was copied from.
    fn runs(&self) -> Vec<String> {
        let exec = format!(
            "{}{MAIN_SEPARATOR}",
            self.updates().join(EXEC_DIR).display()
        );
        let updates = format!("{}{MAIN_SEPARATOR}", self.updates().display());
        fs::read_to_string(self.d().join("runs.txt"))
            .unwrap_or_default()
            .lines()
            .map(|line| match line.strip_prefix(&exec) {
                Some(rest) => {
                    let (_unique, rest) = rest.split_once(MAIN_SEPARATOR).expect("a private copy");
                    format!("{updates}{rest}")
                }
                None => line.to_owned(),
            })
            .collect()
    }

    fn installer_line(&self, version: &str) -> String {
        let path = self.updates().join(format!("{version}-setup.exe"));
        format!("{} /P /UPDATE", path.display())
    }

    fn installs(&self) -> Vec<HistoryEntry> {
        UpdateHistory::load(&self.d().join(UPDATE_HISTORY_FILE))
            .entries
            .into_iter()
            .filter(|e| e.event == HistoryEvent::Install)
            .collect()
    }

    fn attempts(&self) -> u32 {
        LauncherState::load(&self.d().join(LAUNCHER_STATE_FILE)).recovery_attempts
    }

    fn set_attempts(&self, attempts: u32) {
        let state = LauncherState {
            recovery_attempts: attempts,
            ..LauncherState::default()
        };
        state.save(&self.d().join(LAUNCHER_STATE_FILE)).unwrap();
    }
}

fn now() -> chrono::DateTime<chrono::Utc> {
    std::time::SystemTime::now().into()
}

fn has(log: &[String], needle: &str) -> bool {
    log.iter().any(|line| line.contains(needle))
}

/// Two crashes, then the safe-mode start crashes too (run index 2); the plan's later steps are
/// the runs after the recovery installer (which takes an index of its own).
const CRASH_LOOP_THEN_OK: &str = "exit:1,exit:1,exit:1,exit:0";

#[test]
fn a_missing_app_exe_is_reinstalled_from_the_cached_installer_of_this_version() {
    let mut case = Case::new();
    case.missing_exe = Some(case.app_exe());
    case.installer_restores = true;
    case.cache(&case.key, "1.1.19");
    case.cache(&case.key, VERSION);

    let run = case.supervise("exit:0");

    assert_eq!(run.result.unwrap(), 0);
    assert_eq!(case.runs(), [case.installer_line(VERSION), APP.into()]);
    assert!(has(&run.log, "recovery 1/3 of 1.1.20 (AppWontStart)"));
    let installs = case.installs();
    assert_eq!(installs.len(), 1);
    assert_eq!(installs[0].outcome, HistoryOutcome::Ok);
    assert_eq!(installs[0].to_version.as_deref(), Some(VERSION));
    assert_eq!(
        installs[0].note.as_deref(),
        Some("launcher recovery: installer exited 0")
    );
    assert_eq!(case.attempts(), 1);
    assert!(run.alerts.is_empty());
}

#[test]
fn a_crash_loop_without_network_runs_the_previous_cached_installer() {
    let case = Case::new();
    case.cache(&case.key, "1.1.18");
    case.cache(&case.key, "1.1.19");

    let run = case.supervise(CRASH_LOOP_THEN_OK);

    assert_eq!(run.result.unwrap(), 0);
    assert_eq!(
        case.runs(),
        [
            APP.into(),
            APP.into(),
            format!("{APP} --safe-mode"),
            case.installer_line("1.1.19"),
            // 1.1.19 has no crash loop of its own: a normal start.
            APP.into(),
        ]
    );
    assert!(case.server.requests.get() > 0, "the server was tried first");
    assert!(has(&run.log, "recovery: update check failed"));
    assert!(has(&run.log, "recovery 1/3 of 1.1.20 (CrashLoop)"));
    let installs = case.installs();
    assert_eq!(installs.len(), 1);
    assert_eq!(installs[0].to_version.as_deref(), Some("1.1.19"));
    assert_eq!(installs[0].outcome, HistoryOutcome::Ok);
    // A snapshot of the failing version's data is taken before going back.
    assert!(case
        .d()
        .join("backups")
        .join(VERSION)
        .join("app-settings.json")
        .exists());
}

#[test]
fn a_cached_installer_whose_signature_fails_is_skipped() {
    let case = Case::new();
    case.cache(&case.key, "1.1.18");
    case.cache(&TestKey::generate(), "1.1.19");

    let run = case.supervise(CRASH_LOOP_THEN_OK);

    assert_eq!(run.result.unwrap(), 0);
    assert_eq!(case.runs()[3], case.installer_line("1.1.18"));
    assert!(!case.runs().contains(&case.installer_line("1.1.19")));
    assert!(has(&run.log, "recovery: cached 1.1.19 skipped"));
    let installs = case.installs();
    assert_eq!(installs.len(), 2);
    assert_eq!(installs[0].to_version.as_deref(), Some("1.1.19"));
    assert_eq!(installs[0].outcome, HistoryOutcome::Error);
    assert_eq!(
        installs[0].error.as_ref().unwrap().stage,
        ErrorStage::Signature
    );
    assert_eq!(installs[1].to_version.as_deref(), Some("1.1.18"));
    assert_eq!(installs[1].outcome, HistoryOutcome::Ok);
}

#[test]
fn with_nothing_usable_the_operator_sees_the_error_and_the_log_path() {
    let case = Case::new();
    case.cache(&TestKey::generate(), "1.1.19");

    let run = case.supervise("exit:1");

    assert_eq!(run.result.unwrap(), 1);
    assert_eq!(case.runs().len(), 3, "two crashes and the safe-mode start");
    assert_eq!(run.alerts.len(), 1);
    let alert = &run.alerts[0];
    assert!(alert.contains("1.1.20 failed in safe mode"), "{alert}");
    assert!(alert.contains("no usable cached installer"), "{alert}");
    assert!(alert.contains("launcher.log"), "{alert}");
}

#[test]
fn the_server_comes_first_and_its_rollback_is_installed() {
    let mut case = Case::new();
    case.cache(&case.key, "1.1.18");
    let previous = installer_bytes("1.1.19");
    let platform = json!({
        "signature": case.key.tauri_signature(&installer_bytes(VERSION), "timestamp:1"),
        "url": "https://updates.invalid/1.1.20-setup.exe",
    });
    let manifest = json!({
        "version": VERSION,
        "pub_date": "2026-11-20T02:00:00Z",
        "platforms": { platform_key().unwrap(): platform },
        "acc": {
            "schema": 1,
            "previous": {
                "version": "1.1.19",
                "url": "https://updates.invalid/1.1.19-setup.exe",
                "signature": case.key.tauri_signature(&previous, "timestamp:1"),
            }
        }
    })
    .to_string()
    .into_bytes();
    let minisig = case.key.sign(&manifest, "timestamp:1").into_bytes();
    case.server.bodies = HashMap::from([
        (ENDPOINT.to_owned(), manifest),
        (format!("{ENDPOINT}.minisig"), minisig),
        (
            "https://updates.invalid/1.1.19-setup.exe".to_owned(),
            previous,
        ),
    ]);
    EndpointCache {
        endpoints: vec![ENDPOINT.to_owned()],
        channel: None,
    }
    .save(&case.d().join(ENDPOINT_CACHE_FILE))
    .unwrap();

    let run = case.supervise(CRASH_LOOP_THEN_OK);

    assert_eq!(run.result.unwrap(), 0);
    assert_eq!(case.runs()[3], case.installer_line("1.1.19"));
    assert_eq!(case.runs().len(), 5);
    let installed: Vec<_> = case
        .installs()
        .into_iter()
        .map(|e| (e.to_version.unwrap(), e.outcome))
        .collect();
    assert_eq!(installed, [("1.1.19".to_owned(), HistoryOutcome::Ok)]);
    // The downloaded rollback joined the cache; the cached 1.1.18 was never needed.
    assert!(case.updates().join("1.1.19-setup.exe.sig").exists());
    assert!(case.updates().join("1.1.18-setup.exe").exists());
}

#[test]
fn an_installer_that_does_not_fix_the_app_is_retried_only_up_to_the_cap() {
    let mut case = Case::new();
    case.missing_exe = Some(case.app_exe());
    case.cache(&case.key, VERSION);

    let run = case.supervise("exit:0");

    assert!(matches!(run.result, Err(LaunchError::AppMissing(_))));
    let line = case.installer_line(VERSION);
    assert_eq!(case.runs(), vec![line; MAX_RECOVERY_ATTEMPTS as usize]);
    assert_eq!(case.attempts(), MAX_RECOVERY_ATTEMPTS);
    assert_eq!(run.alerts.len(), 1);
    assert!(run.alerts[0].contains("app executable not found"));
    assert!(run.alerts[0].contains("3 recovery attempts used"));

    // The count is persisted: the next launcher start does not run the installer again.
    let again = case.supervise("exit:0");
    assert!(again.result.is_err());
    assert_eq!(case.runs().len(), MAX_RECOVERY_ATTEMPTS as usize);
    assert_eq!(again.alerts.len(), 1);
}

#[test]
fn the_cap_holds_at_the_start_and_a_healthy_run_resets_it() {
    let case = Case::new();
    case.cache(&case.key, "1.1.19");
    case.set_attempts(MAX_RECOVERY_ATTEMPTS);

    // Safe mode failed last time, but the attempts are used up: no installer, the error.
    let run = case.supervise("exit:1,exit:1,exit:1,healthy-exit:0");
    assert_eq!(run.result.unwrap(), 1);
    assert!(!case.runs().iter().any(|r| r.ends_with("/P /UPDATE")));
    assert!(has(
        &run.log,
        "could not repair it (3 recovery attempts used"
    ));
    assert_eq!(run.alerts.len(), 1);

    // Started by hand once more (safe mode, run index 3), the app now runs healthy.
    let run = case.supervise("exit:1,exit:1,exit:1,healthy-exit:0");
    assert!(has(&run.log, "not recovered (3 recovery attempts used"));
    assert_eq!(run.result.unwrap(), 0);
    assert_eq!(case.runs().last().unwrap(), &format!("{APP} --safe-mode"));
    assert_eq!(case.attempts(), 0);
}
