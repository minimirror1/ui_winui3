//! Audit I9: the installer that runs must be the bytes that were verified. A same-user process can
//! replace `updates/<version>-setup.exe` between the signature check and the exec (the data
//! snapshot in between can take a while). Signed with ephemeral TEST-ONLY keys generated here.

#[path = "../../acc-update/src/testkit.rs"]
mod testkit;

use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use acc_launcher::install::{install_pending, Handoff, InstallContext, Installer};
use acc_update::handoff::{self, UPDATES_DIR};
use acc_update::signature::TrustedKeys;
use acc_update::Version;
use testkit::TestKey;

const INSTALLED: &str = "1.1.20";
const VERIFIED: &[u8] = b"TEST-ONLY installer 1.1.21";
const EVIL: &[u8] = b"TEST-ONLY unsigned replacement";

/// Records the path it is given and the bytes found there when it "executes" them. With
/// `swap_cache`, it first overwrites the cached installer in `updates/` the way an attacker racing
/// the launcher would, right before the exec.
struct ProbeInstaller {
    swap_cache: Option<PathBuf>,
    seen: Mutex<Vec<(PathBuf, Vec<u8>)>>,
}

impl Installer for ProbeInstaller {
    fn run(&self, installer: &Path) -> io::Result<i32> {
        if let Some(cached) = &self.swap_cache {
            fs::write(cached, EVIL)?;
        }
        let bytes = fs::read(installer)?;
        self.seen
            .lock()
            .unwrap()
            .push((installer.to_owned(), bytes));
        Ok(0)
    }
}

fn stage(updates: &Path, key: &TestKey) {
    let sig = key.tauri_signature(VERIFIED, "timestamp:1\tfile:setup.exe");
    let version = Version::parse("1.1.21").unwrap();
    let now = std::time::SystemTime::now().into();
    handoff::stage(updates, &version, VERIFIED, &sig, false, now).unwrap();
}

fn install(data_dir: &Path, key: &TestKey, installer: &ProbeInstaller) -> Handoff {
    let keys = TrustedKeys::parse(&[key.pubkey_tauri()]).unwrap();
    let ctx = InstallContext {
        data_dir,
        installed: INSTALLED,
        keys: Some(&keys),
        installer,
    };
    install_pending(&ctx, std::time::SystemTime::now().into(), &mut |_| {})
}

fn names(dir: &Path) -> Vec<String> {
    let mut names: Vec<_> = fs::read_dir(dir)
        .unwrap()
        .map(|e| e.unwrap().file_name().into_string().unwrap())
        .collect();
    names.sort();
    names
}

#[test]
fn a_cached_installer_replaced_after_verification_is_not_what_runs() {
    let dir = tempfile::tempdir().unwrap();
    let updates = dir.path().join(UPDATES_DIR);
    let key = TestKey::generate();
    stage(&updates, &key);
    let cached = updates.join("1.1.21-setup.exe");
    let installer = ProbeInstaller {
        swap_cache: Some(cached.clone()),
        seen: Mutex::default(),
    };

    let result = install(dir.path(), &key, &installer);

    let seen = installer.seen.into_inner().unwrap();
    assert_eq!(seen.len(), 1, "{result:?}");
    let (ran, bytes) = &seen[0];
    assert_eq!(bytes, VERIFIED, "the executed bytes are the verified ones");
    assert_ne!(ran, &cached, "the installer runs from a private copy");
    assert_eq!(
        result,
        Handoff::Installed {
            version: Version::parse("1.1.21").unwrap()
        }
    );
    assert!(!ran.exists(), "the private copy is removed after the run");
}

#[test]
fn a_clean_install_runs_a_private_copy_and_leaves_the_cache_as_before() {
    let dir = tempfile::tempdir().unwrap();
    let updates = dir.path().join(UPDATES_DIR);
    let key = TestKey::generate();
    stage(&updates, &key);
    let installer = ProbeInstaller {
        swap_cache: None,
        seen: Mutex::default(),
    };

    assert_eq!(
        install(dir.path(), &key, &installer),
        Handoff::Installed {
            version: Version::parse("1.1.21").unwrap()
        }
    );

    let seen = installer.seen.into_inner().unwrap();
    assert_eq!(seen.len(), 1);
    let (ran, bytes) = &seen[0];
    assert_eq!(bytes, VERIFIED);
    assert_eq!(ran.file_name().unwrap(), "1.1.21-setup.exe");
    assert!(!ran.exists(), "the private copy is removed after the run");
    // The rollback cache keeps the installed version's installer and signature; no private copy
    // or marker is left behind.
    assert_eq!(
        names(&updates),
        ["1.1.21-setup.exe", "1.1.21-setup.exe.sig"]
    );
    assert_eq!(fs::read(updates.join("1.1.21-setup.exe")).unwrap(), VERIFIED);
}

/// Only `--check-only`'s direct install looks at the app-instance lock. The supervised installs
/// (before the first start, on exit 75, recovery) run while the launcher owns the app's lifetime,
/// so a held app lock never blocks them and the two locks cannot deadlock.
#[test]
fn the_supervised_install_path_ignores_the_app_instance_lock() {
    let dir = tempfile::tempdir().unwrap();
    let key = TestKey::generate();
    stage(&dir.path().join(UPDATES_DIR), &key);
    let _app = handoff::hold_app_instance_lock(dir.path()).unwrap().unwrap();
    let installer = ProbeInstaller {
        swap_cache: None,
        seen: Mutex::default(),
    };

    assert!(matches!(
        install(dir.path(), &key, &installer),
        Handoff::Installed { .. }
    ));
}

#[test]
fn the_private_copy_is_removed_when_the_installer_fails_too() {
    struct Failing(Mutex<Option<PathBuf>>);
    impl Installer for Failing {
        fn run(&self, installer: &Path) -> io::Result<i32> {
            *self.0.lock().unwrap() = Some(installer.to_owned());
            Err(io::Error::other("TEST-ONLY cannot start"))
        }
    }
    let dir = tempfile::tempdir().unwrap();
    let updates = dir.path().join(UPDATES_DIR);
    let key = TestKey::generate();
    stage(&updates, &key);
    let keys = TrustedKeys::parse(&[key.pubkey_tauri()]).unwrap();
    let failing = Failing(Mutex::default());
    let ctx = InstallContext {
        data_dir: dir.path(),
        installed: INSTALLED,
        keys: Some(&keys),
        installer: &failing,
    };

    let result = install_pending(&ctx, std::time::SystemTime::now().into(), &mut |_| {});

    assert!(matches!(result, Handoff::Failed(_)), "{result:?}");
    let ran = failing.0.into_inner().unwrap().unwrap();
    assert!(!ran.exists());
    assert_eq!(
        names(&updates),
        ["1.1.21-setup.exe", "1.1.21-setup.exe.sig"],
        "the user's cached installer stays"
    );
}
