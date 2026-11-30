//! The install handoff between whoever downloaded an update and `acc-launcher`, which installs it.
//!
//! The downloader (the app before it exits with [`crate::EXIT_INSTALL_UPDATE`], or the launcher's
//! own `--check-only`) calls [`stage`]: it writes into `<data_dir>/updates/`
//!
//! * `<version>-setup.exe` — the installer bytes, already verified,
//! * `<version>-setup.exe.sig` — the Tauri signature for them (base64 of the minisign `.sig` text,
//!   the manifest's `signature` field and what `tauri signer sign` writes),
//! * `pending-update.json` — the [`PendingUpdate`] marker, last, so a marker never names a file that
//!   is not there yet.
//!
//! The installer [`load`]s the marker and [`verify`]s it again before running anything: the file
//! names must stay inside `updates/`, the signature must come from a trusted key, and the version
//! must be newer than the installed one unless the marker says the policy chose a rollback.
//!
//! The app hands off only when [`install_route`] says a launcher is waiting to install: started by
//! `acc-launcher` ([`LAUNCHED_BY_ENV`]) *and* the supervisor lock is held. Otherwise it installs by
//! itself as before, and never touches the marker.

use std::fs::{self, OpenOptions, TryLockError};
use std::io::{self, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;

use chrono::{DateTime, Utc};
use semver::Version;
use serde::{Deserialize, Serialize};

use crate::fsutil::atomic_write;
use crate::signature::{verify_artifact, KeyId, SignatureError, TrustedKeys};

/// Under the app's data directory.
pub const UPDATES_DIR: &str = "updates";

/// Inside [`UPDATES_DIR`].
pub const PENDING_UPDATE_FILE: &str = "pending-update.json";

/// Upper bound for an installer, downloaded or staged. A real NSIS installer is about 10 MB.
pub const MAX_INSTALLER_BYTES: u64 = 256 * 1024 * 1024;

/// Set in the app's environment by `acc-launcher`, to [`LAUNCHED_BY_LAUNCHER`], only when that
/// launcher holds the supervisor lock and will install a staged update on exit
/// [`crate::EXIT_INSTALL_UPDATE`].
pub const LAUNCHED_BY_ENV: &str = "ACC_LAUNCHED_BY";

/// The value of [`LAUNCHED_BY_ENV`].
pub const LAUNCHED_BY_LAUNCHER: &str = "acc-launcher";

/// Under the data directory: the OS file lock a supervising launcher holds for as long as it runs.
pub const SUPERVISOR_LOCK_FILE: &str = "launcher.lock";

/// How the app gets a downloaded update installed.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum InstallRoute {
    /// [`stage`] it and exit with [`crate::EXIT_INSTALL_UPDATE`]; the launcher installs it.
    Handoff,
    /// Run the installer from the app (no launcher, an old shortcut, a dev run).
    Direct,
}

/// [`InstallRoute::Handoff`] only when `launched_by` (the value of [`LAUNCHED_BY_ENV`]) names the
/// launcher and [`supervisor_lock_held`]: an inherited variable alone (the launcher died, its job
/// object could not be set up) would hand the update to no one.
pub fn install_route(launched_by: Option<&str>, data_dir: &Path) -> InstallRoute {
    if launched_by == Some(LAUNCHED_BY_LAUNCHER) && supervisor_lock_held(data_dir) {
        InstallRoute::Handoff
    } else {
        InstallRoute::Direct
    }
}

/// Whether another process holds [`SUPERVISOR_LOCK_FILE`]. A free lock is taken and released
/// again at once by this probe; a missing file or any error counts as not held.
pub fn supervisor_lock_held(data_dir: &Path) -> bool {
    lock_held_elsewhere(&data_dir.join(SUPERVISOR_LOCK_FILE))
}

/// Under the data directory: the OS file lock a running app instance holds for its lifetime,
/// however it was started (launcher, old shortcut, dev run). `acc-launcher --check-only` does not
/// install a forced update while it is held: the NSIS installer would kill the app mid-transfer.
/// The OS releases it when the app dies. Apps older than this lock hold nothing.
pub const APP_INSTANCE_LOCK_FILE: &str = "app-instance.lock";

/// [`APP_INSTANCE_LOCK_FILE`] held by this process; released on drop.
#[derive(Debug)]
pub struct AppInstanceLock {
    file: fs::File,
}

/// Unlocks explicitly instead of relying on the close, like `acc_launcher::lock::SupervisorLock`.
/// On Unix the lock belongs to the open file description, and a child forked by another thread of
/// this process (std `Command`) shares that description until it execs (`O_CLOEXEC` closes it only
/// then). Closing our fd alone left the lock held for that window, so a re-acquire right after the
/// drop could see `WouldBlock`. `flock(LOCK_UN)` releases it for every sharer.
impl Drop for AppInstanceLock {
    fn drop(&mut self) {
        let _ = self.file.unlock();
    }
}

/// Takes [`APP_INSTANCE_LOCK_FILE`] for this process. `Ok(None)` when another instance holds it
/// (it already keeps installs away).
pub fn hold_app_instance_lock(data_dir: &Path) -> io::Result<Option<AppInstanceLock>> {
    fs::create_dir_all(data_dir)?;
    let file = OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .open(data_dir.join(APP_INSTANCE_LOCK_FILE))?;
    match file.try_lock() {
        Ok(()) => Ok(Some(AppInstanceLock { file })),
        Err(TryLockError::WouldBlock) => Ok(None),
        Err(TryLockError::Error(e)) => Err(e),
    }
}

/// Whether another process holds [`APP_INSTANCE_LOCK_FILE`], probed like [`supervisor_lock_held`].
pub fn app_instance_running(data_dir: &Path) -> bool {
    lock_held_elsewhere(&data_dir.join(APP_INSTANCE_LOCK_FILE))
}

/// A free lock is taken and released again at once (explicitly, for the reason on
/// [`AppInstanceLock`]'s `Drop`: a concurrently forked child would otherwise keep the probe's lock
/// and lock the real holder out); a missing file or any error is "not held".
fn lock_held_elsewhere(path: &Path) -> bool {
    let Ok(file) = OpenOptions::new().write(true).open(path) else {
        return false;
    };
    match file.try_lock() {
        Ok(()) => {
            let _ = file.unlock();
            false
        }
        Err(TryLockError::WouldBlock) => true,
        Err(TryLockError::Error(_)) => false,
    }
}

/// `<version>-setup.exe`.
pub fn installer_file_name(version: &Version) -> String {
    format!("{version}-setup.exe")
}

/// `<installer>.sig`.
pub fn signature_file_name(version: &Version) -> String {
    format!("{}.sig", installer_file_name(version))
}

/// The version an [`installer_file_name`] or [`signature_file_name`] names; `None` for anything
/// else in `updates/` (the marker, `.part` files).
pub fn version_of_file_name(name: &str) -> Option<Version> {
    let stem = name.strip_suffix(".sig").unwrap_or(name);
    let version = Version::parse(stem.strip_suffix("-setup.exe")?).ok()?;
    (installer_file_name(&version) == stem).then_some(version)
}

/// `pending-update.json`. `installer` and `sig` are file names inside [`UPDATES_DIR`], never paths.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PendingUpdate {
    pub version: String,
    pub installer: String,
    pub sig: String,
    pub written_at: DateTime<Utc>,
    /// The policy chose `acc.previous` (an older version) on purpose. Without it only a newer
    /// version is installed.
    #[serde(default)]
    pub rollback: bool,
}

#[derive(Debug, thiserror::Error)]
pub enum HandoffError {
    #[error("pending-update.json is unreadable: {0}")]
    Marker(String),
    #[error("{field} {name:?} is not a plain file name inside updates/")]
    OutsideUpdates { field: &'static str, name: String },
    #[error("{0} is missing or unreadable: {1}")]
    Missing(PathBuf, io::Error),
    #[error("installer is {0} bytes, limit is {MAX_INSTALLER_BYTES}")]
    TooLarge(u64),
    #[error("version {0:?} is not a semantic version")]
    BadVersion(String),
    #[error("{version} is not newer than the installed {installed}")]
    NotNewer {
        version: Version,
        installed: Version,
    },
    #[error("installer signature: {0}")]
    Signature(#[from] SignatureError),
    #[error("could not write updates/: {0}")]
    Write(io::Error),
}

/// What [`verify`] proved. `installer` is where the bytes were read from; run
/// [`VerifiedHandoff::exec_copy`], not that path, which another process may have replaced since.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VerifiedHandoff {
    pub installer: PathBuf,
    pub version: Version,
    pub key_id: KeyId,
    bytes: VerifiedBytes,
}

/// The exact bytes the signature check passed (at most [`MAX_INSTALLER_BYTES`]).
#[derive(Clone, PartialEq, Eq)]
struct VerifiedBytes(Arc<[u8]>);

impl std::fmt::Debug for VerifiedBytes {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "<{} verified bytes>", self.0.len())
    }
}

/// Inside [`UPDATES_DIR`]: one fresh subdirectory per [`ExecCopy`]. Not a version name, so the
/// installer cache never lists it, and no marker can name it (names must be plain files).
pub const EXEC_DIR: &str = ".exec";

/// A private copy of verified installer bytes, written into a new directory under [`EXEC_DIR`],
/// read back through the handle it keeps open and compared before it is handed out. On Windows that
/// handle allows others to read (and execute) only: no writer, rename or delete until it is dropped.
/// Dropping it removes the copy (never the cached installer it came from).
#[derive(Debug)]
pub struct ExecCopy {
    path: PathBuf,
    dir: PathBuf,
    file: Option<fs::File>,
}

impl ExecCopy {
    /// Run this one.
    pub fn path(&self) -> &Path {
        &self.path
    }
}

impl Drop for ExecCopy {
    fn drop(&mut self) {
        // Closed first: Windows refuses to delete a file that is still open without share-delete.
        self.file = None;
        let _ = fs::remove_file(&self.path);
        let _ = fs::remove_dir(&self.dir);
        if let Some(root) = self.dir.parent() {
            let _ = fs::remove_dir(root); // only when empty
        }
    }
}

impl VerifiedHandoff {
    /// Writes the verified bytes to a new private file under `updates_dir/`[`EXEC_DIR`] (Unix:
    /// owner-only directory and file) and checks them again through a read-only handle that it
    /// holds, so what runs is what was verified even if the cached installer is replaced.
    pub fn exec_copy(&self, updates_dir: &Path) -> io::Result<ExecCopy> {
        static NEXT: AtomicU64 = AtomicU64::new(0);
        let root = updates_dir.join(EXEC_DIR);
        private_dir(&root, true)?;
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |d| d.as_nanos());
        let unique = format!(
            "{}-{}-{nanos}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        );
        let dir = root.join(unique);
        private_dir(&dir, false)?;
        let mut copy = ExecCopy {
            path: dir.join(installer_file_name(&self.version)),
            dir,
            file: None,
        };

        let mut create = OpenOptions::new();
        create.write(true).create_new(true);
        #[cfg(unix)]
        std::os::unix::fs::OpenOptionsExt::mode(&mut create, 0o700);
        // Windows: nobody else may open it at all while it is being written.
        #[cfg(windows)]
        std::os::windows::fs::OpenOptionsExt::share_mode(&mut create, 0);
        let mut writer = create.open(&copy.path)?;
        writer.write_all(&self.bytes.0)?;
        writer.sync_all()?;
        drop(writer);

        let mut open = OpenOptions::new();
        open.read(true);
        // FILE_SHARE_READ only: the installer can still be started (image loads need read and
        // execute), but no one can write, rename or delete it while this handle is held. Opening
        // fails if someone already got a writer in during the gap above.
        #[cfg(windows)]
        std::os::windows::fs::OpenOptionsExt::share_mode(&mut open, 0x0000_0001);
        let mut reader = open.open(&copy.path)?;
        let mut back = Vec::with_capacity(self.bytes.0.len());
        (&mut reader)
            .take(MAX_INSTALLER_BYTES + 1)
            .read_to_end(&mut back)?;
        if back[..] != self.bytes.0[..] {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "the private installer copy changed before it was run",
            ));
        }
        copy.file = Some(reader);
        Ok(copy)
    }
}

/// Creates `dir` (owner-only on Unix). `existing_ok` for the shared [`EXEC_DIR`] root only: each
/// copy's own directory must be new.
fn private_dir(dir: &Path, existing_ok: bool) -> io::Result<()> {
    let mut builder = fs::DirBuilder::new();
    builder.recursive(existing_ok);
    #[cfg(unix)]
    std::os::unix::fs::DirBuilderExt::mode(&mut builder, 0o700);
    builder.create(dir)?;
    #[cfg(unix)]
    if existing_ok {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(dir, fs::Permissions::from_mode(0o700))?;
    }
    Ok(())
}

/// `Ok(None)` when there is no marker; a marker that exists but does not parse is an error, so the
/// caller can record it and clear it.
pub fn load(updates_dir: &Path) -> Result<Option<PendingUpdate>, HandoffError> {
    let bytes = match fs::read(updates_dir.join(PENDING_UPDATE_FILE)) {
        Ok(bytes) => bytes,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(HandoffError::Marker(e.to_string())),
    };
    serde_json::from_slice(&bytes)
        .map(Some)
        .map_err(|e| HandoffError::Marker(e.to_string()))
}

/// Removes the marker (not the files it names). A missing marker is fine.
pub fn clear(updates_dir: &Path) -> io::Result<()> {
    match fs::remove_file(updates_dir.join(PENDING_UPDATE_FILE)) {
        Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e),
        _ => Ok(()),
    }
}

/// Writes already-verified installer bytes, their signature and then the marker. The installer goes
/// to `<name>.part` first and is renamed into place, so a crash leaves no truncated installer
/// under the final name.
pub fn stage(
    updates_dir: &Path,
    version: &Version,
    installer: &[u8],
    tauri_signature: &str,
    rollback: bool,
    now: DateTime<Utc>,
) -> Result<PendingUpdate, HandoffError> {
    let marker = PendingUpdate {
        version: version.to_string(),
        installer: installer_file_name(version),
        sig: signature_file_name(version),
        written_at: now,
        rollback,
    };
    let write = || -> io::Result<()> {
        fs::create_dir_all(updates_dir)?;
        let final_path = updates_dir.join(&marker.installer);
        let part = updates_dir.join(format!("{}.part", marker.installer));
        fs::write(&part, installer)?;
        fs::rename(&part, &final_path)?;
        atomic_write(&updates_dir.join(&marker.sig), tauri_signature.as_bytes())?;
        let json = serde_json::to_vec_pretty(&marker).map_err(io::Error::other)?;
        atomic_write(&updates_dir.join(PENDING_UPDATE_FILE), &json)
    };
    write().map_err(HandoffError::Write)?;
    Ok(marker)
}

/// [`stage`], after checking `installer` the way the launcher will check the staged files (size,
/// signature by one of `keys` for `version`), so a download it would refuse is never staged.
pub fn stage_verified(
    updates_dir: &Path,
    version: &Version,
    installer: &[u8],
    tauri_signature: &str,
    keys: &TrustedKeys,
    rollback: bool,
    now: DateTime<Utc>,
) -> Result<PendingUpdate, HandoffError> {
    let size = installer.len() as u64;
    if size > MAX_INSTALLER_BYTES {
        return Err(HandoffError::TooLarge(size));
    }
    verify_artifact(installer, tauri_signature, keys, version, false)?;
    stage(
        updates_dir,
        version,
        installer,
        tauri_signature,
        rollback,
        now,
    )
}

/// Checks a marker before anything is run: its version is newer than `installed` (older only with
/// `rollback`), and [`verify_files`] passes for the files it names.
pub fn verify(
    updates_dir: &Path,
    marker: &PendingUpdate,
    keys: &TrustedKeys,
    installed: &Version,
) -> Result<VerifiedHandoff, HandoffError> {
    let version = Version::parse(&marker.version)
        .map_err(|_| HandoffError::BadVersion(marker.version.clone()))?;
    let allowed = match version.cmp_precedence(installed) {
        std::cmp::Ordering::Greater => true,
        std::cmp::Ordering::Less => marker.rollback,
        std::cmp::Ordering::Equal => false,
    };
    if !allowed {
        return Err(HandoffError::NotNewer {
            version,
            installed: installed.clone(),
        });
    }
    verify_files(updates_dir, &marker.installer, &marker.sig, &version, keys)
}

/// Checks an installer in `updates_dir` whatever its version (the launcher's cached installers
/// too): both names resolve to files directly inside `updates_dir` (no separators, no `..`, no
/// symlink out), and the installer is within [`MAX_INSTALLER_BYTES`] and carries a valid
/// signature from `keys` for `version`.
pub fn verify_files(
    updates_dir: &Path,
    installer: &str,
    sig: &str,
    version: &Version,
    keys: &TrustedKeys,
) -> Result<VerifiedHandoff, HandoffError> {
    let installer = inside(updates_dir, "installer", installer)?;
    let sig = inside(updates_dir, "sig", sig)?;
    let size = fs::metadata(&installer)
        .map_err(|e| HandoffError::Missing(installer.clone(), e))?
        .len();
    if size > MAX_INSTALLER_BYTES {
        return Err(HandoffError::TooLarge(size));
    }
    let bytes = fs::read(&installer).map_err(|e| HandoffError::Missing(installer.clone(), e))?;
    let signature = fs::read_to_string(&sig).map_err(|e| HandoffError::Missing(sig.clone(), e))?;
    // Like the plugin: a `version:` in the trusted comment must match, an absent one is accepted.
    let verified = verify_artifact(&bytes, &signature, keys, version, false)?;
    Ok(VerifiedHandoff {
        installer,
        version: version.clone(),
        key_id: verified.key_id,
        bytes: VerifiedBytes(bytes.into()),
    })
}

/// `updates_dir/name` when `name` is one plain path component and the file, once symlinks are
/// resolved, still sits directly in `updates_dir`.
fn inside(updates_dir: &Path, field: &'static str, name: &str) -> Result<PathBuf, HandoffError> {
    let outside = || HandoffError::OutsideUpdates {
        field,
        name: name.to_owned(),
    };
    // `/`, `\` and `:` (drive letters, NTFS alternate streams) are refused on every platform, so a
    // marker means the same thing wherever it is checked.
    if name.contains(['/', '\\', ':']) {
        return Err(outside());
    }
    let mut components = Path::new(name).components();
    if !matches!(
        (components.next(), components.next()),
        (Some(Component::Normal(_)), None)
    ) {
        return Err(outside());
    }
    let path = updates_dir.join(name);
    let resolved = path
        .canonicalize()
        .map_err(|e| HandoffError::Missing(path.clone(), e))?;
    let dir = updates_dir
        .canonicalize()
        .map_err(|e| HandoffError::Missing(updates_dir.to_owned(), e))?;
    if resolved.parent() != Some(dir.as_path()) {
        return Err(outside());
    }
    Ok(path)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testkit::TestKey;

    fn v(s: &str) -> Version {
        Version::parse(s).unwrap()
    }

    fn keys_of(key: &TestKey) -> TrustedKeys {
        TrustedKeys::parse(&[key.pubkey_tauri()]).unwrap()
    }

    fn now() -> DateTime<Utc> {
        DateTime::from_timestamp(1_800_000_000, 0).unwrap()
    }

    /// Stages `bytes` for `version`, signed by `key`.
    fn staged(dir: &Path, key: &TestKey, version: &str, rollback: bool) -> PendingUpdate {
        let bytes = format!("installer {version}").into_bytes();
        let sig = key.tauri_signature(&bytes, "timestamp:1\tfile:setup.exe");
        stage(dir, &v(version), &bytes, &sig, rollback, now()).unwrap()
    }

    #[test]
    fn stage_writes_the_files_and_the_marker_load_reads_back() {
        let dir = tempfile::tempdir().unwrap();
        let key = TestKey::generate();
        let marker = staged(dir.path(), &key, "1.1.21", false);

        assert_eq!(marker.installer, "1.1.21-setup.exe");
        assert_eq!(marker.sig, "1.1.21-setup.exe.sig");
        assert_eq!(load(dir.path()).unwrap(), Some(marker.clone()));
        let mut names: Vec<_> = fs::read_dir(dir.path())
            .unwrap()
            .map(|e| e.unwrap().file_name().into_string().unwrap())
            .collect();
        names.sort();
        assert_eq!(
            names,
            [
                "1.1.21-setup.exe",
                "1.1.21-setup.exe.sig",
                PENDING_UPDATE_FILE
            ]
        );

        let verified = verify(dir.path(), &marker, &keys_of(&key), &v("1.1.20")).unwrap();
        assert_eq!(verified.installer, dir.path().join("1.1.21-setup.exe"));
        assert_eq!(verified.version, v("1.1.21"));

        clear(dir.path()).unwrap();
        clear(dir.path()).unwrap();
        assert_eq!(load(dir.path()).unwrap(), None);
    }

    #[test]
    fn stage_verified_stages_what_verify_accepts_and_writes_nothing_otherwise() {
        let dir = tempfile::tempdir().unwrap();
        let key = TestKey::generate();
        let keys = keys_of(&key);
        let bytes = b"installer 1.1.21";
        let sig = key.tauri_signature(bytes, "timestamp:1\tversion:1.1.21");

        let stranger = TestKey::generate();
        let foreign = stranger.tauri_signature(bytes, "timestamp:1");
        let refused = [
            (&bytes[..], foreign.as_str(), v("1.1.21")),
            (b"installer 1.1.21 but changed", sig.as_str(), v("1.1.21")),
            (&bytes[..], sig.as_str(), v("1.1.22")),
            (&bytes[..], "not a signature", v("1.1.21")),
        ];
        for (data, signature, version) in refused {
            let err = stage_verified(dir.path(), &version, data, signature, &keys, false, now())
                .unwrap_err();
            assert!(matches!(err, HandoffError::Signature(_)), "{err:?}");
        }
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 0);

        let marker =
            stage_verified(dir.path(), &v("1.1.21"), bytes, &sig, &keys, true, now()).unwrap();
        assert!(marker.rollback);
        assert_eq!(load(dir.path()).unwrap(), Some(marker.clone()));
        assert_eq!(
            fs::read_to_string(dir.path().join(&marker.sig)).unwrap(),
            sig,
            "the manifest's signature text is staged as is"
        );
        let verified = verify(dir.path(), &marker, &keys, &v("1.1.22")).unwrap();
        assert_eq!(verified.version, v("1.1.21"));
    }

    #[test]
    fn handoff_only_when_launched_by_the_launcher_and_its_lock_is_held() {
        let dir = tempfile::tempdir().unwrap();
        let data = dir.path();
        let launcher = Some(LAUNCHED_BY_LAUNCHER);

        // No lock file at all (no launcher ever ran here).
        assert_eq!(install_route(launcher, data), InstallRoute::Direct);
        assert!(
            !data.join(SUPERVISOR_LOCK_FILE).exists(),
            "the probe creates nothing"
        );

        let lock_file = || {
            OpenOptions::new()
                .create(true)
                .truncate(false)
                .write(true)
                .open(data.join(SUPERVISOR_LOCK_FILE))
                .unwrap()
        };
        // The file is there but nobody holds it (the launcher died): direct, and the probe leaves
        // the lock free for the next launcher.
        let free = lock_file();
        assert_eq!(install_route(launcher, data), InstallRoute::Direct);
        free.try_lock().expect("the probe released the lock");
        drop(free);

        let held = lock_file();
        held.try_lock().unwrap();
        assert_eq!(install_route(launcher, data), InstallRoute::Handoff);
        for other in [None, Some(""), Some("explorer"), Some("ACC-LAUNCHER")] {
            assert_eq!(
                install_route(other, data),
                InstallRoute::Direct,
                "{other:?}"
            );
        }
        drop(held);
        assert_eq!(install_route(launcher, data), InstallRoute::Direct);
    }

    #[test]
    fn the_app_instance_lock_is_held_by_one_instance_and_released_on_drop() {
        let dir = tempfile::tempdir().unwrap();
        let data = dir.path().join("data");
        assert!(!app_instance_running(&data), "no file: not running");

        let held = hold_app_instance_lock(&data).unwrap().expect("first instance");
        assert!(app_instance_running(&data));
        assert!(hold_app_instance_lock(&data).unwrap().is_none());
        assert!(app_instance_running(&data), "the probe did not steal it");

        drop(held);
        assert!(!app_instance_running(&data));
        assert!(hold_app_instance_lock(&data).unwrap().is_some());
    }

    #[test]
    fn exec_copy_holds_the_verified_bytes_privately_and_cleans_up() {
        let dir = tempfile::tempdir().unwrap();
        let key = TestKey::generate();
        let marker = staged(dir.path(), &key, "1.1.21", false);
        let verified = verify(dir.path(), &marker, &keys_of(&key), &v("1.1.20")).unwrap();
        assert_eq!(
            format!("{:?}", verified.bytes),
            "<16 verified bytes>",
            "logs never dump the installer"
        );
        let cached = dir.path().join(&marker.installer);
        fs::write(&cached, b"replaced after verification").unwrap();

        let first = verified.exec_copy(dir.path()).unwrap();
        let second = verified.exec_copy(dir.path()).unwrap();
        assert_ne!(first.path(), second.path(), "a fresh file each time");
        assert_eq!(first.path().file_name().unwrap(), "1.1.21-setup.exe");
        assert_eq!(fs::read(first.path()).unwrap(), b"installer 1.1.21");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = |p: &Path| fs::metadata(p).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode(&dir.path().join(EXEC_DIR)), 0o700);
            assert_eq!(mode(first.path().parent().unwrap()), 0o700);
            assert_eq!(mode(first.path()), 0o700);
        }
        let (a, b) = (first.path().to_owned(), second.path().to_owned());
        drop(first);
        assert!(!a.exists() && b.exists());
        drop(second);
        assert!(!dir.path().join(EXEC_DIR).exists());
        assert_eq!(
            fs::read(&cached).unwrap(),
            b"replaced after verification",
            "the cached file is never touched"
        );
    }

    #[test]
    fn version_of_file_name_reads_back_only_installer_and_sig_names() {
        for version in ["1.1.21", "1.1.21-rc.1"] {
            let version = v(version);
            assert_eq!(
                version_of_file_name(&installer_file_name(&version)),
                Some(version.clone())
            );
            assert_eq!(
                version_of_file_name(&signature_file_name(&version)),
                Some(version)
            );
        }
        for name in [
            PENDING_UPDATE_FILE,
            "1.1.21-setup.exe.part",
            "1.1.21-setup.exe.sig.tmp",
            "latest-setup.exe",
            "01.1.21-setup.exe",
            "1.1.21.exe",
        ] {
            assert_eq!(version_of_file_name(name), None, "{name}");
        }
    }

    #[test]
    fn the_marker_format_is_the_contract() {
        let marker: PendingUpdate = serde_json::from_str(
            r#"{"version":"1.1.21","installer":"a.exe","sig":"a.exe.sig",
                "written_at":"2026-11-10T00:00:00Z"}"#,
        )
        .unwrap();
        assert!(!marker.rollback, "rollback defaults to false");
        let json = serde_json::to_value(&marker).unwrap();
        let mut keys: Vec<_> = json.as_object().unwrap().keys().cloned().collect();
        keys.sort();
        assert_eq!(
            keys,
            ["installer", "rollback", "sig", "version", "written_at"]
        );
    }

    #[test]
    fn a_corrupt_marker_is_an_error_not_absent() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join(PENDING_UPDATE_FILE), b"{not json").unwrap();
        assert!(matches!(load(dir.path()), Err(HandoffError::Marker(_))));
    }

    #[test]
    fn names_that_leave_updates_are_refused_before_anything_is_read() {
        let dir = tempfile::tempdir().unwrap();
        let updates = dir.path().join(UPDATES_DIR);
        let key = TestKey::generate();
        let good = staged(&updates, &key, "1.1.21", false);
        fs::write(dir.path().join("evil.exe"), b"x").unwrap();

        for name in [
            "../evil.exe",
            "..",
            ".",
            "",
            "sub/1.1.21-setup.exe",
            "..\\evil.exe",
            "C:evil.exe",
            "1.1.21-setup.exe:stream",
            dir.path().join("evil.exe").to_str().unwrap(),
        ] {
            for field in ["installer", "sig"] {
                let mut marker = good.clone();
                match field {
                    "installer" => marker.installer = name.to_owned(),
                    _ => marker.sig = name.to_owned(),
                }
                let err = verify(&updates, &marker, &keys_of(&key), &v("1.1.20")).unwrap_err();
                assert!(
                    matches!(err, HandoffError::OutsideUpdates { .. }),
                    "{field}={name:?}: {err:?}"
                );
            }
        }
    }

    #[cfg(unix)]
    #[test]
    fn a_symlink_out_of_updates_is_refused() {
        let dir = tempfile::tempdir().unwrap();
        let updates = dir.path().join(UPDATES_DIR);
        let key = TestKey::generate();
        let mut marker = staged(&updates, &key, "1.1.21", false);
        let outside = dir.path().join("elsewhere.exe");
        fs::copy(updates.join(&marker.installer), &outside).unwrap();
        std::os::unix::fs::symlink(&outside, updates.join("link.exe")).unwrap();
        marker.installer = "link.exe".into();

        assert!(matches!(
            verify(&updates, &marker, &keys_of(&key), &v("1.1.20")),
            Err(HandoffError::OutsideUpdates { .. })
        ));
    }

    #[test]
    fn wrong_key_tampered_bytes_and_missing_files_are_refused() {
        let dir = tempfile::tempdir().unwrap();
        let key = TestKey::generate();
        let marker = staged(dir.path(), &key, "1.1.21", false);

        let stranger = TestKey::generate();
        assert!(matches!(
            verify(dir.path(), &marker, &keys_of(&stranger), &v("1.1.20")),
            Err(HandoffError::Signature(SignatureError::UnknownKey { .. }))
        ));

        let installer = dir.path().join(&marker.installer);
        fs::write(&installer, b"installer 1.1.21 but changed").unwrap();
        assert!(matches!(
            verify(dir.path(), &marker, &keys_of(&key), &v("1.1.20")),
            Err(HandoffError::Signature(SignatureError::Invalid { .. }))
        ));

        fs::remove_file(&installer).unwrap();
        assert!(matches!(
            verify(dir.path(), &marker, &keys_of(&key), &v("1.1.20")),
            Err(HandoffError::Missing(..))
        ));
    }

    #[test]
    fn a_signed_version_must_match_the_marker() {
        let dir = tempfile::tempdir().unwrap();
        let key = TestKey::generate();
        let bytes = b"old installer";
        let sig = key.tauri_signature(bytes, "timestamp:1\tversion:1.1.18");
        let marker = stage(dir.path(), &v("1.1.21"), bytes, &sig, false, now()).unwrap();
        assert!(matches!(
            verify(dir.path(), &marker, &keys_of(&key), &v("1.1.20")),
            Err(HandoffError::Signature(
                SignatureError::SignedVersionMismatch { .. }
            ))
        ));
    }

    #[test]
    fn only_newer_versions_unless_the_policy_chose_a_rollback() {
        let dir = tempfile::tempdir().unwrap();
        let key = TestKey::generate();
        let keys = keys_of(&key);
        let older = staged(dir.path(), &key, "1.1.19", false);
        let same = staged(dir.path(), &key, "1.1.20", true);

        for marker in [&older, &same] {
            assert!(matches!(
                verify(dir.path(), marker, &keys, &v("1.1.20")),
                Err(HandoffError::NotNewer { .. })
            ));
        }
        let rollback = PendingUpdate {
            rollback: true,
            ..older
        };
        assert!(verify(dir.path(), &rollback, &keys, &v("1.1.20")).is_ok());
        // Prerelease ordering is semver's: an rc is older than its release.
        let rc = staged(dir.path(), &key, "1.1.21-rc.1", false);
        assert!(verify(dir.path(), &rc, &keys, &v("1.1.20")).is_ok());
        assert!(verify(dir.path(), &rc, &keys, &v("1.1.21")).is_err());

        let mut bad = rc;
        bad.version = "latest".into();
        assert!(matches!(
            verify(dir.path(), &bad, &keys, &v("1.1.20")),
            Err(HandoffError::BadVersion(_))
        ));
    }
}
