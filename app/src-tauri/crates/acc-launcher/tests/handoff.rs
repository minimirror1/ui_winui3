//! Slice 4c against real processes: `supervise` starts the TEST-ONLY fake child as the app, and a
//! fake `Installer` runs the same fake child as the "installer" (it records its arguments and exits
//! with a chosen code). The app's staging is the fake child's `stage-` plan step, which copies a
//! prepared `updates/` into place during the run. Installers are signed with ephemeral TEST-ONLY
//! keys generated here; the compiled-in keys are never used.

#[path = "../../acc-update/src/testkit.rs"]
mod testkit;

use std::cell::Cell;
use std::ffi::OsString;
use std::fs;
use std::io;
use std::path::{Path, PathBuf, MAIN_SEPARATOR};
use std::process::Command;
use std::time::Duration;

use acc_launcher::install::{Installer, NSIS_ARGS};
use acc_launcher::lock;
use acc_launcher::supervise::{supervise, Target, MAX_INSTALL_HANDOFFS};
use acc_launcher::watchdog::Clock;
use acc_update::handoff::{self, PendingUpdate, EXEC_DIR, PENDING_UPDATE_FILE, UPDATES_DIR};
use acc_update::history::{
    HistoryEntry, HistoryEvent, HistoryOutcome, UpdateHistory, UPDATE_HISTORY_FILE,
};
use acc_update::signature::TrustedKeys;
use acc_update::status::ErrorStage;
use acc_update::Version;
use testkit::TestKey;

const FAKE_CHILD: &str = env!("CARGO_BIN_EXE_acc-launcher-fake-child");
const VERSION: &str = "1.1.20";

/// Time moves only when the launcher sleeps.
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

/// The fake child as the installer: appends `<installer> /P /UPDATE` to the shared runs file and
/// exits with `code`.
struct FakeInstaller {
    runs: PathBuf,
    code: i32,
}

impl Installer for FakeInstaller {
    fn run(&self, installer: &Path) -> io::Result<i32> {
        let status = Command::new(FAKE_CHILD)
            .arg(format!("--fake-child-plan=exit:{}", self.code))
            .arg(format!("--fake-child-runs={}", self.runs.display()))
            .arg(installer)
            .args(NSIS_ARGS)
            .status()?;
        Ok(status.code().unwrap_or(-1))
    }
}

fn keys_of(key: &TestKey) -> TrustedKeys {
    TrustedKeys::parse(&[key.pubkey_tauri()]).unwrap()
}

/// Stages a TEST-ONLY installer for `version`, signed by `key`, into `dir` (an `updates/`, or the
/// prepared copy the fake app stages from).
fn stage(dir: &Path, key: &TestKey, version: &str) -> PendingUpdate {
    let bytes = format!("TEST-ONLY installer {version}").into_bytes();
    let sig = key.tauri_signature(&bytes, "timestamp:1\tfile:setup.exe");
    let version = Version::parse(version).unwrap();
    handoff::stage(
        dir,
        &version,
        &bytes,
        &sig,
        false,
        std::time::SystemTime::now().into(),
    )
    .unwrap()
}

struct Case {
    dir: tempfile::TempDir,
    key: TestKey,
    installer_code: i32,
}

struct Run {
    code: i32,
    log: Vec<String>,
}

impl Case {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("app-settings.json"), b"{}").unwrap();
        Self {
            dir,
            key: TestKey::generate(),
            installer_code: 0,
        }
    }

    fn d(&self) -> &Path {
        self.dir.path()
    }

    fn updates(&self) -> PathBuf {
        self.d().join(UPDATES_DIR)
    }

    /// What the fake app's `stage-` step copies into `updates/`.
    fn prepared(&self) -> PathBuf {
        self.d().join("prepared")
    }

    /// Supervises the fake app (argument `app`, recording its launches as [`VERSION`], following
    /// `plan`) with this case's key trusted.
    fn supervise(&self, plan: &str) -> Run {
        let d = self.d();
        let exe = PathBuf::from(FAKE_CHILD);
        let args: Vec<OsString> = [
            format!("--fake-child-plan={plan}"),
            format!("--fake-child-runs={}", d.join("runs.txt").display()),
            format!("--fake-child-data-dir={}", d.display()),
            format!("--fake-child-version={VERSION}"),
            format!("--fake-child-stage-from={}", self.prepared().display()),
            format!("--fake-child-route-out={}", self.route_out().display()),
            "app".to_owned(),
        ]
        .into_iter()
        .map(OsString::from)
        .collect();
        let installer = FakeInstaller {
            runs: d.join("runs.txt"),
            code: self.installer_code,
        };
        let keys = keys_of(&self.key);
        let target = Target {
            exe: &exe,
            args: &args,
            data_dir: d,
            version: VERSION,
            safe_mode_env: None,
            keys: Some(&keys),
            installer: &installer,
            fetchers: None,
            alert: &|_| {},
        };
        let mut log = Vec::new();
        let code = supervise(&target, &FakeClock::default(), &mut |line| {
            log.push(line.to_owned())
        })
        .unwrap();
        Run { code, log }
    }

    /// One line per process, in order: `app` for the app, `<installer> /P /UPDATE` for the
    /// installer.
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

    fn route_out(&self) -> PathBuf {
        self.d().join("routes.txt")
    }

    /// Per app run, what its updater would do with a download: `handoff` or `direct`.
    fn routes(&self) -> Vec<String> {
        fs::read_to_string(self.route_out())
            .unwrap_or_default()
            .lines()
            .map(str::to_owned)
            .collect()
    }

    fn installer_line(&self, marker: &PendingUpdate) -> String {
        let path = self.updates().join(&marker.installer);
        format!("{} /P /UPDATE", path.display())
    }

    fn installs(&self) -> Vec<HistoryEntry> {
        UpdateHistory::load(&self.d().join(UPDATE_HISTORY_FILE))
            .entries
            .into_iter()
            .filter(|e| e.event == HistoryEvent::Install)
            .collect()
    }

    fn marker_left(&self) -> bool {
        self.updates().join(PENDING_UPDATE_FILE).exists()
    }
}

fn has(log: &[String], needle: &str) -> bool {
    log.iter().any(|line| line.contains(needle))
}

const APP: &str = "app";

#[test]
fn exit_75_runs_the_verified_installer_then_starts_the_app_again() {
    let case = Case::new();
    let marker = stage(&case.prepared(), &case.key, "1.1.21");

    let run = case.supervise("stage-exit:75,exit:0");

    assert_eq!(run.code, 0);
    assert_eq!(
        case.runs(),
        [APP.into(), case.installer_line(&marker), APP.into()]
    );
    assert!(!case.marker_left());
    assert!(has(&run.log, "installing 1.1.21"));
    let installs = case.installs();
    assert_eq!(installs.len(), 1);
    assert_eq!(installs[0].outcome, HistoryOutcome::Ok);
    assert_eq!(installs[0].from_version, VERSION);
    assert_eq!(installs[0].to_version.as_deref(), Some("1.1.21"));
    // The app took no snapshot, so the launcher did.
    let backup = case.d().join("backups").join(VERSION);
    assert!(backup.join("app-settings.json").exists());
    assert!(!backup.join(UPDATE_HISTORY_FILE).exists());
}

#[test]
fn an_update_staged_before_the_start_is_installed_before_the_app_runs() {
    let case = Case::new();
    let marker = stage(&case.updates(), &case.key, "1.1.21");

    let run = case.supervise("exit:0");

    assert_eq!(run.code, 0);
    assert_eq!(case.runs(), [case.installer_line(&marker), APP.into()]);
    assert!(!case.marker_left());
}

#[test]
fn a_bad_signature_is_refused_and_the_app_starts_normally() {
    let case = Case::new();
    stage(&case.prepared(), &TestKey::generate(), "1.1.21");

    let run = case.supervise("stage-exit:75,exit:0");

    assert_eq!(run.code, 0);
    assert_eq!(case.runs(), [APP, APP], "the installer never ran");
    assert!(!case.marker_left());
    assert!(has(&run.log, "staged update refused"));
    let installs = case.installs();
    assert_eq!(installs.len(), 1);
    assert_eq!(installs[0].outcome, HistoryOutcome::Error);
    assert_eq!(
        installs[0].error.as_ref().unwrap().stage,
        ErrorStage::Signature
    );
}

#[test]
fn a_marker_pointing_outside_updates_is_refused() {
    let case = Case::new();
    let mut marker = stage(&case.prepared(), &case.key, "1.1.21");
    // A correctly signed installer, but named by a path that leaves `updates/`.
    let evil = case.d().join("evil.exe");
    fs::copy(case.prepared().join(&marker.installer), &evil).unwrap();
    marker.installer = format!("..{}evil.exe", std::path::MAIN_SEPARATOR);
    fs::write(
        case.prepared().join(PENDING_UPDATE_FILE),
        serde_json::to_vec(&marker).unwrap(),
    )
    .unwrap();

    let run = case.supervise("stage-exit:75,exit:0");

    assert_eq!(run.code, 0);
    assert_eq!(case.runs(), [APP, APP]);
    assert!(!case.marker_left());
    assert!(has(&run.log, "not a plain file name inside updates/"));
    assert_eq!(case.installs()[0].outcome, HistoryOutcome::Error);
}

#[test]
fn a_failing_installer_is_recorded_and_the_app_starts_again() {
    let mut case = Case::new();
    case.installer_code = 2;
    let marker = stage(&case.prepared(), &case.key, "1.1.21");

    let run = case.supervise("stage-exit:75,exit:0");

    assert_eq!(run.code, 0);
    assert_eq!(
        case.runs(),
        [APP.into(), case.installer_line(&marker), APP.into()]
    );
    let install = &case.installs()[0];
    assert_eq!(install.outcome, HistoryOutcome::Error);
    assert_eq!(
        install.error.as_ref().unwrap().detail,
        "installer exited with code 2"
    );
}

#[test]
fn an_app_that_keeps_exiting_75_is_restarted_a_bounded_number_of_times() {
    let case = Case::new();

    let run = case.supervise("exit:75");

    assert_eq!(run.code, 75);
    assert_eq!(case.runs().len(), 1 + MAX_INSTALL_HANDOFFS as usize);
    assert!(has(&run.log, "exit 75 but nothing is staged"));
    assert!(case.installs().is_empty());
    // The app is told to hand off only while an exit 75 would still be installed; the last run
    // (handoffs used up) installs by itself instead of exiting 75 into a launcher that gives up.
    let mut expected = vec!["handoff"; MAX_INSTALL_HANDOFFS as usize];
    expected.push("direct");
    assert_eq!(case.routes(), expected);
}

#[test]
fn the_app_is_told_to_hand_off_while_this_launcher_holds_the_lock() {
    let case = Case::new();
    stage(&case.prepared(), &case.key, "1.1.21");

    case.supervise("stage-exit:75,exit:0");

    assert_eq!(case.routes(), ["handoff", "handoff"]);
    assert!(
        lock::try_acquire(case.d()).unwrap().is_some(),
        "released when supervise returned"
    );
}

#[test]
fn without_the_supervisor_lock_nothing_is_installed() {
    let case = Case::new();
    stage(&case.prepared(), &case.key, "1.1.21");
    let _other_launcher = lock::try_acquire(case.d()).unwrap().unwrap();

    let run = case.supervise("stage-exit:75,exit:0");

    assert_eq!(run.code, 75, "exit 75 is passed through as in 4b");
    assert_eq!(case.runs(), [APP]);
    assert_eq!(
        case.routes(),
        ["direct"],
        "a launcher that would not install does not ask for a handoff"
    );
    assert!(
        case.marker_left(),
        "left for the launcher that holds the lock"
    );
    assert!(has(&run.log, "another launcher holds the supervisor lock"));
}
