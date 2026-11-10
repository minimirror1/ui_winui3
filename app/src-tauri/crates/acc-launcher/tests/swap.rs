//! Slice 4f: the guarded swap of the launcher executable on a temp install directory. The "new
//! launcher" is the TEST-ONLY fake child (or the real `acc-launcher`) linked in as
//! `acc-launcher[.exe]`; the "old launcher" is a plain file the restore must bring back. Installers
//! are signed with ephemeral TEST-ONLY keys generated here.

#[path = "../../acc-update/src/testkit.rs"]
mod testkit;

use std::cell::Cell;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use acc_launcher::install::{install_pending, Handoff, InstallContext, Installer};
use acc_launcher::paths::DATA_DIR_ENV;
use acc_launcher::recovery::{LauncherState, LAUNCHER_STATE_FILE};
use acc_launcher::swap::{
    cleanup_old, guard, run_self_test, self_test_command, Cleanup, GuardedInstaller, LauncherFiles,
    SelfTestRun, SelfTester, Swap, SwapGuard,
};
use acc_launcher::watchdog::SystemClock;
use acc_update::handoff;
use acc_update::history::{HistoryOutcome, UpdateHistory, UPDATE_HISTORY_FILE};
use acc_update::launch_state::{LaunchState, LAUNCH_STATE_FILE};
use acc_update::signature::TrustedKeys;
use acc_update::Version;
use chrono::{DateTime, TimeDelta, Utc};
use testkit::TestKey;

const FAKE_CHILD: &str = env!("CARGO_BIN_EXE_acc-launcher-fake-child");
const LAUNCHER: &str = env!("CARGO_BIN_EXE_acc-launcher");
const OLD_BYTES: &[u8] = b"TEST-ONLY previous launcher";
const LAUNCHER_VERSION: &str = "1.1.20";

fn t(secs: i64) -> DateTime<Utc> {
    DateTime::from_timestamp(1_800_000_000 + secs, 0).unwrap()
}

/// The fake child (or real launcher) as the new copy: `plan` is its fake-child plan, `envs` go to
/// that process only.
struct TestTester {
    plan: &'static str,
    timeout: Duration,
    runs: PathBuf,
    envs: Vec<(&'static str, PathBuf)>,
    called: Cell<u32>,
}

impl SelfTester for TestTester {
    fn self_test(&self, exe: &Path) -> SelfTestRun {
        self.called.set(self.called.get() + 1);
        let mut command = self_test_command(exe);
        command
            .arg(format!("--fake-child-plan={}", self.plan))
            .arg(format!("--fake-child-runs={}", self.runs.display()));
        for (name, value) in &self.envs {
            command.env(name, value);
        }
        run_self_test(command, self.timeout, &SystemClock::default())
    }
}

struct Case {
    dir: tempfile::TempDir,
}

impl Case {
    /// Under the target dir, so the new copy can be a hard link (a freshly written executable can
    /// fail to start with "text file busy" while other test threads fork).
    fn new() -> Self {
        let dir = tempfile::tempdir_in(env!("CARGO_TARGET_TMPDIR")).unwrap();
        fs::create_dir(dir.path().join("install")).unwrap();
        fs::create_dir(dir.path().join("data")).unwrap();
        Self { dir }
    }

    fn install(&self) -> PathBuf {
        self.dir.path().join("install")
    }

    fn data(&self) -> PathBuf {
        self.dir.path().join("data")
    }

    fn files(&self) -> LauncherFiles {
        LauncherFiles::in_dir(&self.install())
    }

    /// What the installer leaves: the previous launcher renamed to `.old`, `new` (if any) in place.
    fn swapped(&self, new: Option<&str>) {
        let files = self.files();
        fs::write(&files.old, OLD_BYTES).unwrap();
        if let Some(new) = new {
            put(new, &files.exe);
        }
    }

    fn tester(&self, plan: &'static str, timeout: Duration) -> TestTester {
        TestTester {
            plan,
            timeout,
            runs: self.dir.path().join("self-test-runs"),
            envs: vec![(DATA_DIR_ENV, self.data())],
            called: Cell::new(0),
        }
    }

    fn guard(&self, tester: &TestTester) -> (Swap, Vec<String>) {
        let mut log = Vec::new();
        let swap = guard(
            &SwapGuard {
                install_dir: &self.install(),
                data_dir: &self.data(),
                launcher_version: LAUNCHER_VERSION,
                tester,
            },
            t(0),
            &mut |line| log.push(line.to_owned()),
        );
        (swap, log)
    }

    fn history(&self) -> UpdateHistory {
        UpdateHistory::load(&self.data().join(UPDATE_HISTORY_FILE))
    }

    fn since(&self) -> Option<DateTime<Utc>> {
        LauncherState::load(&self.data().join(LAUNCHER_STATE_FILE)).old_launcher_since
    }

    /// A swap the guard recorded at `since`.
    fn set_since(&self, since: DateTime<Utc>) {
        let state = LauncherState {
            old_launcher_since: Some(since),
            ..LauncherState::default()
        };
        state.save(&self.data().join(LAUNCHER_STATE_FILE)).unwrap();
    }

    fn cleanup(&self, own: &Path, self_test: Result<String, String>) -> Cleanup {
        cleanup_old(
            &self.install(),
            &self.data(),
            own,
            &|| self_test.clone(),
            t(100),
            &mut |_| {},
        )
    }

    /// The app's record: started at `start`, healthy or not.
    fn app_ran(&self, start: DateTime<Utc>, healthy: bool) {
        let mut state = LaunchState::default();
        state.record_start("1.1.21", start);
        if healthy {
            state.record_healthy();
        }
        state.save(&self.data().join(LAUNCH_STATE_FILE)).unwrap();
    }
}

/// Hard-links (or, across file systems, copies) the executable `from` to `to`.
fn put(from: &str, to: &Path) {
    if fs::hard_link(from, to).is_err() {
        fs::copy(from, to).unwrap();
    }
}

fn same_file(a: &Path, b: &str) -> bool {
    fs::read(a).unwrap() == fs::read(b).unwrap()
}

#[test]
fn a_new_launcher_that_passes_is_kept_and_old_stays() {
    let case = Case::new();
    case.swapped(Some(FAKE_CHILD));
    let tester = case.tester("exit:0", Duration::from_secs(30));
    let (swap, _) = case.guard(&tester);
    assert_eq!(swap, Swap::Kept);
    let files = case.files();
    assert!(same_file(&files.exe, FAKE_CHILD));
    assert_eq!(fs::read(&files.old).unwrap(), OLD_BYTES);
    assert!(!files.bad.exists());
    assert_eq!(
        fs::read_to_string(&tester.runs).unwrap(),
        "--self-test\n",
        "ran once, with the flag"
    );
    assert_eq!(case.since(), Some(t(0)));
    let entry = case.history().entries.pop().unwrap();
    assert_eq!(entry.outcome, HistoryOutcome::Ok);
    assert_eq!(entry.from_version, LAUNCHER_VERSION);
}

#[test]
fn the_real_launcher_passes_its_own_self_test_as_the_new_copy() {
    let case = Case::new();
    case.swapped(Some(LAUNCHER));
    let tester = case.tester("exit:1", Duration::from_secs(30));
    assert_eq!(
        case.guard(&tester).0,
        Swap::Kept,
        "fake-child knobs are ignored"
    );
}

fn assert_restored(case: &Case, swap: &Swap, why: &str, bad_is_fake_child: bool) {
    match swap {
        Swap::Restored(detail) => assert!(detail.contains(why), "{detail:?} lacks {why:?}"),
        other => panic!("not restored: {other:?}"),
    }
    let files = case.files();
    assert_eq!(fs::read(&files.exe).unwrap(), OLD_BYTES);
    assert!(!files.old.exists());
    assert_eq!(files.bad.exists(), bad_is_fake_child);
    if bad_is_fake_child {
        assert!(same_file(&files.bad, FAKE_CHILD));
    }
    assert_eq!(case.since(), None);
    let entry = case.history().entries.pop().unwrap();
    assert_eq!(entry.outcome, HistoryOutcome::Error);
    assert!(entry.error.unwrap().detail.contains(why));
}

#[test]
fn a_new_launcher_that_fails_is_replaced_by_the_old_one() {
    let case = Case::new();
    case.swapped(Some(FAKE_CHILD));
    // An older rejected copy is replaced.
    fs::write(case.files().bad, b"older bad").unwrap();
    let (swap, log) = case.guard(&case.tester("exit:1", Duration::from_secs(30)));
    assert_restored(&case, &swap, "self-test failed", true);
    assert!(log.iter().any(|l| l.contains("previous launcher restored")));
}

#[test]
fn a_missing_new_launcher_restores_the_old_one() {
    let case = Case::new();
    case.swapped(None);
    let (swap, _) = case.guard(&case.tester("exit:0", Duration::from_secs(30)));
    assert_restored(&case, &swap, "is missing", false);
}

#[test]
fn a_hanging_new_launcher_is_killed_and_the_old_one_restored() {
    let case = Case::new();
    case.swapped(Some(FAKE_CHILD));
    let started = Instant::now();
    let (swap, _) = case.guard(&case.tester("hang", Duration::from_millis(300)));
    assert!(started.elapsed() < Duration::from_secs(10), "not killed");
    assert_restored(&case, &swap, "did not finish", true);
}

#[test]
fn without_old_nothing_was_swapped_and_nothing_runs() {
    let case = Case::new();
    put(FAKE_CHILD, &case.files().exe);
    let tester = case.tester("exit:1", Duration::from_secs(30));
    assert_eq!(case.guard(&tester).0, Swap::NotSwapped);
    assert_eq!(tester.called.get(), 0);
    assert!(case.history().entries.is_empty());
}

/// Like NSIS with Phase 5's pre-install hook: renames the running launcher to `.old`, puts the new
/// one in place, exits `code`.
struct SwappingInstaller<'a> {
    case: &'a Case,
    code: i32,
}

impl Installer for SwappingInstaller<'_> {
    fn run(&self, _installer: &Path) -> io::Result<i32> {
        let files = self.case.files();
        fs::rename(&files.exe, &files.old)?;
        put(FAKE_CHILD, &files.exe);
        Ok(self.code)
    }
}

fn install_with_guard(plan: &'static str, installer_code: i32) -> (Case, Handoff) {
    let case = Case::new();
    fs::write(case.files().exe, OLD_BYTES).unwrap();
    let key = TestKey::generate();
    let bytes = b"TEST-ONLY installer 1.1.21";
    let sig = key.tauri_signature(bytes, "timestamp:1\tfile:setup.exe");
    let updates = case.data().join(handoff::UPDATES_DIR);
    let version = Version::parse("1.1.21").unwrap();
    handoff::stage(&updates, &version, bytes, &sig, false, t(0)).unwrap();
    let keys = TrustedKeys::parse(&[key.pubkey_tauri()]).unwrap();
    let tester = case.tester(plan, Duration::from_secs(30));
    let inner = SwappingInstaller {
        case: &case,
        code: installer_code,
    };
    let installer = GuardedInstaller {
        inner: &inner,
        guard: SwapGuard {
            install_dir: &case.install(),
            data_dir: &case.data(),
            launcher_version: LAUNCHER_VERSION,
            tester: &tester,
        },
    };
    let data = case.data();
    let ctx = InstallContext {
        data_dir: &data,
        installed: LAUNCHER_VERSION,
        keys: Some(&keys),
        installer: &installer,
    };
    let handoff = install_pending(&ctx, t(0), &mut |_| {});
    (case, handoff)
}

#[test]
fn an_install_runs_the_guard_after_the_installer() {
    let (case, handoff) = install_with_guard("exit:0", 0);
    assert!(matches!(handoff, Handoff::Installed { .. }), "{handoff:?}");
    assert!(same_file(&case.files().exe, FAKE_CHILD));
    assert!(case.files().old.exists());

    let (case, handoff) = install_with_guard("exit:3", 0);
    assert!(
        matches!(handoff, Handoff::Installed { .. }),
        "the app install itself stands"
    );
    assert_eq!(fs::read(case.files().exe).unwrap(), OLD_BYTES);
    assert!(case.files().bad.exists());
}

#[test]
fn a_failed_install_does_not_run_the_guard() {
    let (case, handoff) = install_with_guard("exit:3", 1);
    assert!(matches!(handoff, Handoff::Failed(_)), "{handoff:?}");
    // The installer swapped, but the guard only follows a successful install.
    assert!(!case.dir.path().join("self-test-runs").exists());
    assert!(case.files().old.exists());
}

#[test]
fn old_is_deleted_only_after_the_app_ran_healthy_since_the_swap() {
    let case = Case::new();
    case.swapped(Some(FAKE_CHILD));
    let files = case.files();
    let own = files.exe.clone();
    let ok = || Ok("ok".to_owned());
    // An install the launcher did not guard: the wait starts now.
    assert!(matches!(case.cleanup(&own, ok()), Cleanup::Waiting(_)));
    assert_eq!(case.since(), Some(t(100)));

    case.set_since(t(0));
    case.app_ran(t(-1), true);
    assert!(
        matches!(case.cleanup(&own, ok()), Cleanup::Waiting(_)),
        "healthy before the swap"
    );
    case.app_ran(t(1), false);
    assert!(
        matches!(case.cleanup(&own, ok()), Cleanup::Waiting(_)),
        "started, not healthy"
    );
    case.app_ran(t(1), true);
    assert!(
        matches!(case.cleanup(&own, Err("x".into())), Cleanup::Waiting(_)),
        "this launcher fails its checks"
    );
    assert_eq!(case.cleanup(&files.old, ok()), Cleanup::RunningFromOld);
    assert!(files.old.exists());

    assert_eq!(case.cleanup(&own, ok()), Cleanup::Deleted);
    assert!(!files.old.exists());
    assert!(files.exe.exists());
    assert_eq!(case.since(), None);
    assert_eq!(case.cleanup(&own, ok()), Cleanup::NoOld);
}

#[test]
fn a_delete_that_fails_is_tried_again_next_start() {
    let case = Case::new();
    let files = case.files();
    // Stands in for Windows refusing to delete a running image.
    fs::create_dir(&files.old).unwrap();
    fs::write(files.old.join("busy"), b"x").unwrap();
    case.set_since(t(0));
    case.app_ran(t(0) + TimeDelta::seconds(1), true);
    let own = files.exe.clone();
    let ok = || Ok("ok".to_owned());

    assert!(matches!(case.cleanup(&own, ok()), Cleanup::DeleteFailed(_)));
    assert_eq!(case.since(), Some(t(0)), "still waiting");
    fs::remove_dir_all(&files.old).unwrap();
    fs::write(&files.old, OLD_BYTES).unwrap();
    assert_eq!(case.cleanup(&own, ok()), Cleanup::Deleted);
}

#[test]
fn a_stale_record_without_old_is_cleared() {
    let case = Case::new();
    case.set_since(t(0));
    let own = case.files().exe;
    assert_eq!(case.cleanup(&own, Ok("ok".into())), Cleanup::NoOld);
    assert_eq!(case.since(), None);
}
