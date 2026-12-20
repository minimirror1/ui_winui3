//! Pre-install snapshot of the app's data directory: `backups/<from-version>/`.
//!
//! Before an update replaces the program, the user's settings are copied aside so a release that
//! mangles them can be undone by hand (or by a later restore step). Two parts:
//!
//! * [`plan`] — pure: given the names found at the top level of the data directory, which ones are
//!   worth copying. Everything not in [`EXCLUDED_DIRS`] / [`EXCLUDED_FILES`] is; the exclusions are
//!   the update machinery's own state, logs, the WebView's profile (huge, locked while the app
//!   runs) and the backups themselves.
//! * [`take_snapshot`] — the `std::fs` implementation: copy into a partial directory, write
//!   `snapshot.json` last, swap into place, then [`prune`] to the newest [`KEEP_SNAPSHOTS`].
//!
//! Symlinks are never followed or copied, and a file larger than [`MAX_FILE_BYTES`] is skipped and
//! reported rather than copied: the snapshot must stay cheap enough that it never makes an update
//! slow. A failed snapshot is the caller's to weigh (the app logs it and installs anyway).

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};

use crate::fsutil::atomic_write;

/// Directory (inside the data directory) that holds the snapshots.
pub const BACKUPS_DIR: &str = "backups";

/// Marker file written last inside each snapshot; its presence is what makes a directory ours to prune.
pub const SNAPSHOT_MANIFEST: &str = "snapshot.json";

/// Snapshots kept after pruning, newest first.
pub const KEEP_SNAPSHOTS: usize = 2;

/// Larger files are not copied.
pub const MAX_FILE_BYTES: u64 = 32 * 1024 * 1024;

/// Directories never copied (top level of the data directory; compared ignoring ASCII case, like NTFS).
///
/// `.secrets` is `acc_core::secret::SECRETS_DIR` — the encrypted API key and its install key
/// (non-Windows builds). Key material must never be duplicated into a backup.
/// `wallpaper` is `acc_wallpaper::STORAGE_DIR` — photos up to 100 MB each, not settings.
pub const EXCLUDED_DIRS: &[&str] = &[
    "backups",
    "updates",
    "logs",
    "EBWebView",
    ".secrets",
    "wallpaper",
];

/// Files never copied: the update machinery's own state, which must not travel back in a restore.
pub const EXCLUDED_FILES: &[&str] = &[
    "launch-state.json",
    "update-history.json",
    "update-endpoints.json",
    // `acc-launcher`'s supervisor lock: locked (unreadable on Windows) while a launcher runs.
    "launcher.lock",
];

/// How deep a copied directory may nest before the copy gives up on it.
const MAX_DEPTH: usize = 8;

/// One name found at the top level of the data directory.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Listed {
    pub name: String,
    pub kind: ListedKind,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ListedKind {
    File,
    Dir,
    /// Symlinks, sockets, anything else: never copied.
    Other,
}

/// The names to copy, sorted. Temp files left by an interrupted atomic write (`*.tmp`) are not data.
pub fn plan(listing: &[Listed]) -> Vec<&Listed> {
    let mut chosen: Vec<&Listed> = listing
        .iter()
        .filter(|entry| match entry.kind {
            ListedKind::File => {
                !is_in(EXCLUDED_FILES, &entry.name)
                    && !entry.name.to_ascii_lowercase().ends_with(".tmp")
            }
            ListedKind::Dir => !is_in(EXCLUDED_DIRS, &entry.name),
            ListedKind::Other => false,
        })
        .collect();
    chosen.sort_by(|a, b| a.name.cmp(&b.name));
    chosen
}

fn is_in(list: &[&str], name: &str) -> bool {
    list.iter().any(|item| item.eq_ignore_ascii_case(name))
}

/// The directory name for a snapshot taken before leaving `version`: the version itself when it
/// is made of path-safe characters, `_` in place of any other, `None` when nothing usable is left.
pub fn snapshot_dir_name(version: &str) -> Option<String> {
    let name: String = version
        .trim()
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '+') {
                c
            } else {
                '_'
            }
        })
        .collect();
    let all_dots = name.chars().all(|c| c == '.');
    (!name.is_empty() && !all_dots).then_some(name)
}

/// `backups/<name>/snapshot.json`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotManifest {
    pub from_version: String,
    pub taken_at: DateTime<Utc>,
    pub files: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SnapshotReport {
    pub dir: PathBuf,
    /// Top-level names copied.
    pub copied: Vec<String>,
    /// Files skipped for size (relative paths).
    pub skipped_large: Vec<String>,
    /// Older snapshots removed by pruning.
    pub pruned: Vec<String>,
}

/// Copies the data directory's user data into `backups/<from_version>/`, replacing an earlier
/// snapshot of the same version, then prunes to [`KEEP_SNAPSHOTS`].
pub fn take_snapshot(
    data_dir: &Path,
    from_version: &str,
    now: DateTime<Utc>,
) -> io::Result<SnapshotReport> {
    let name = snapshot_dir_name(from_version).ok_or_else(|| {
        io::Error::new(
            io::ErrorKind::InvalidInput,
            "version has no usable directory name",
        )
    })?;
    // Not `create_dir_all`'d below: a data directory that is not there is an error, not a reason to
    // conjure one containing only a snapshot of nothing.
    if !data_dir.is_dir() {
        return Err(io::Error::new(
            io::ErrorKind::NotFound,
            "data directory does not exist",
        ));
    }
    let backups = data_dir.join(BACKUPS_DIR);
    let target = backups.join(&name);
    let partial = backups.join(format!(".{name}.partial"));

    fs::create_dir_all(&backups)?;
    remove_if_exists(&partial)?;
    fs::create_dir(&partial)?;

    let built = build(data_dir, &partial, from_version, now);
    let (copied, skipped_large) = match built {
        Ok(done) => done,
        Err(error) => {
            let _ = fs::remove_dir_all(&partial);
            return Err(error);
        }
    };

    let swapped = remove_if_exists(&target).and_then(|()| fs::rename(&partial, &target));
    if let Err(error) = swapped {
        let _ = fs::remove_dir_all(&partial);
        return Err(error);
    }

    let pruned = prune(&backups, KEEP_SNAPSHOTS)?;
    Ok(SnapshotReport {
        dir: target,
        copied,
        skipped_large,
        pruned,
    })
}

fn build(
    data_dir: &Path,
    partial: &Path,
    from_version: &str,
    now: DateTime<Utc>,
) -> io::Result<(Vec<String>, Vec<String>)> {
    let listing = list_top_level(data_dir)?;
    let mut copied = Vec::new();
    let mut skipped_large = Vec::new();
    for entry in plan(&listing) {
        let from = data_dir.join(&entry.name);
        let to = partial.join(&entry.name);
        match entry.kind {
            ListedKind::File => {
                if !copy_file(&from, &to, &entry.name, &mut skipped_large)? {
                    continue;
                }
            }
            ListedKind::Dir => copy_dir(&from, &to, &entry.name, 0, &mut skipped_large)?,
            ListedKind::Other => continue,
        }
        copied.push(entry.name.clone());
    }

    let manifest = SnapshotManifest {
        from_version: from_version.to_owned(),
        taken_at: now,
        files: copied.clone(),
    };
    let bytes = serde_json::to_vec_pretty(&manifest).map_err(io::Error::other)?;
    atomic_write(&partial.join(SNAPSHOT_MANIFEST), &bytes)?;
    Ok((copied, skipped_large))
}

fn list_top_level(dir: &Path) -> io::Result<Vec<Listed>> {
    let mut listing = Vec::new();
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let Some(name) = entry.file_name().to_str().map(str::to_owned) else {
            continue; // not valid UTF-8: not one of ours
        };
        listing.push(Listed {
            name,
            kind: kind_of(&entry.path())?,
        });
    }
    Ok(listing)
}

/// Classified without following symlinks.
fn kind_of(path: &Path) -> io::Result<ListedKind> {
    let file_type = fs::symlink_metadata(path)?.file_type();
    Ok(if file_type.is_symlink() {
        ListedKind::Other
    } else if file_type.is_dir() {
        ListedKind::Dir
    } else if file_type.is_file() {
        ListedKind::File
    } else {
        ListedKind::Other
    })
}

/// `Ok(false)` when the file was skipped for size.
fn copy_file(from: &Path, to: &Path, rel: &str, skipped: &mut Vec<String>) -> io::Result<bool> {
    if fs::symlink_metadata(from)?.len() > MAX_FILE_BYTES {
        skipped.push(rel.to_owned());
        return Ok(false);
    }
    fs::copy(from, to)?;
    Ok(true)
}

fn copy_dir(
    from: &Path,
    to: &Path,
    rel: &str,
    depth: usize,
    skipped: &mut Vec<String>,
) -> io::Result<()> {
    if depth >= MAX_DEPTH {
        return Ok(());
    }
    fs::create_dir_all(to)?;
    for entry in fs::read_dir(from)? {
        let entry = entry?;
        let Some(name) = entry.file_name().to_str().map(str::to_owned) else {
            continue;
        };
        let child_rel = format!("{rel}/{name}");
        match kind_of(&entry.path())? {
            ListedKind::File => {
                copy_file(&entry.path(), &to.join(&name), &child_rel, skipped)?;
            }
            ListedKind::Dir => copy_dir(
                &entry.path(),
                &to.join(&name),
                &child_rel,
                depth + 1,
                skipped,
            )?,
            ListedKind::Other => {}
        }
    }
    Ok(())
}

fn remove_if_exists(path: &Path) -> io::Result<()> {
    match fs::remove_dir_all(path) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e),
    }
}

/// Removes all but the newest `keep` snapshots in `backups_dir` and returns their names.
///
/// Newest is by the `taken_at` in each `snapshot.json`. Only directories that carry a readable
/// manifest are candidates: anything else in `backups/` (a half-built `.partial`, a folder someone
/// put there by hand) is left alone.
pub fn prune(backups_dir: &Path, keep: usize) -> io::Result<Vec<String>> {
    let mut snapshots: Vec<(DateTime<Utc>, String)> = Vec::new();
    let read = match fs::read_dir(backups_dir) {
        Ok(read) => read,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(e),
    };
    for entry in read {
        let entry = entry?;
        if kind_of(&entry.path())? != ListedKind::Dir {
            continue;
        }
        let Some(name) = entry.file_name().to_str().map(str::to_owned) else {
            continue;
        };
        let manifest = fs::read(entry.path().join(SNAPSHOT_MANIFEST))
            .ok()
            .and_then(|bytes| serde_json::from_slice::<SnapshotManifest>(&bytes).ok());
        if let Some(manifest) = manifest {
            snapshots.push((manifest.taken_at, name));
        }
    }
    // Newest first; the name breaks ties so the outcome is deterministic.
    snapshots.sort_by(|a, b| b.cmp(a));

    let mut pruned = Vec::new();
    for (_, name) in snapshots.into_iter().skip(keep) {
        fs::remove_dir_all(backups_dir.join(&name))?;
        pruned.push(name);
    }
    Ok(pruned)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn t(secs: i64) -> DateTime<Utc> {
        DateTime::from_timestamp(1_700_000_000 + secs, 0).unwrap()
    }

    fn listed(name: &str, kind: ListedKind) -> Listed {
        Listed {
            name: name.into(),
            kind,
        }
    }

    fn names(plan: Vec<&Listed>) -> Vec<&str> {
        plan.into_iter().map(|l| l.name.as_str()).collect()
    }

    #[test]
    fn plan_keeps_user_data_and_drops_machinery_logs_profile_and_backups() {
        use ListedKind::*;
        let listing = [
            listed("app-settings.json", File),
            listed("backend-settings.json", File),
            listed("operating-hours-cache.json", File),
            listed("saved-devices.json", File),
            listed("launch-state.json", File),
            listed("update-history.json", File),
            listed("update-endpoints.json", File),
            listed("app-settings.json.tmp", File),
            listed("logs", Dir),
            listed("backups", Dir),
            listed("updates", Dir),
            listed("EBWebView", Dir),
            listed("wallpaper", Dir),
            listed("motion-files", Dir),
            listed("link", Other),
        ];
        assert_eq!(
            names(plan(&listing)),
            [
                "app-settings.json",
                "backend-settings.json",
                "motion-files",
                "operating-hours-cache.json",
                "saved-devices.json",
            ]
        );
    }

    #[test]
    fn exclusions_ignore_ascii_case() {
        use ListedKind::*;
        let listing = [
            listed("Logs", Dir),
            listed("BACKUPS", Dir),
            listed("ebwebview", Dir),
            listed("Launch-State.JSON", File),
            listed("X.TMP", File),
            listed("keep.json", File),
        ];
        assert_eq!(names(plan(&listing)), ["keep.json"]);
    }

    #[test]
    fn a_file_named_like_an_excluded_dir_is_still_copied_and_vice_versa() {
        use ListedKind::*;
        let listing = [listed("logs", File), listed("launch-state.json", Dir)];
        assert_eq!(names(plan(&listing)), ["launch-state.json", "logs"]);
    }

    #[test]
    fn the_secrets_dir_is_never_planned_in_any_case() {
        use ListedKind::*;
        let listing = [
            listed(".secrets", Dir),
            listed(".SECRETS", Dir),
            listed("keep.json", File),
        ];
        assert_eq!(names(plan(&listing)), ["keep.json"]);
    }

    #[test]
    fn a_snapshot_never_copies_the_api_key_store() {
        let dir = tempfile::tempdir().unwrap();
        seed_data_dir(dir.path());
        let secrets = dir.path().join(".secrets");
        fs::create_dir_all(&secrets).unwrap();
        fs::write(secrets.join("api-key.enc"), b"ciphertext").unwrap();
        fs::write(secrets.join("install.key"), [7u8; 32]).unwrap();

        let report = take_snapshot(dir.path(), "1.1.19", t(0)).unwrap();

        assert!(!report.copied.iter().any(|name| name == ".secrets"));
        assert!(!report.dir.join(".secrets").exists());
        assert!(!relative_files(&report.dir)
            .iter()
            .any(|f| f.contains("api-key") || f.contains("install.key")));
        // The live store is left where it is.
        assert!(secrets.join("api-key.enc").exists());
    }

    #[test]
    fn snapshot_dir_names_are_path_safe() {
        assert_eq!(snapshot_dir_name("1.1.19").as_deref(), Some("1.1.19"));
        assert_eq!(
            snapshot_dir_name("1.2.0-rc.1+build5").as_deref(),
            Some("1.2.0-rc.1+build5")
        );
        assert_eq!(snapshot_dir_name("1/2\\3").as_deref(), Some("1_2_3"));
        assert_eq!(snapshot_dir_name("../x").as_deref(), Some(".._x"));
        assert_eq!(snapshot_dir_name(""), None);
        assert_eq!(snapshot_dir_name("   "), None);
        assert_eq!(snapshot_dir_name(".."), None);
        assert_eq!(snapshot_dir_name("."), None);
    }

    fn seed_data_dir(dir: &Path) {
        fs::write(dir.join("app-settings.json"), br#"{"a":1}"#).unwrap();
        fs::write(dir.join("backend-settings.json"), br#"{"b":2}"#).unwrap();
        fs::write(dir.join("launch-state.json"), b"state").unwrap();
        fs::write(dir.join("update-history.json"), b"hist").unwrap();
        fs::write(dir.join("stray.tmp"), b"tmp").unwrap();
        fs::create_dir_all(dir.join("logs")).unwrap();
        fs::write(dir.join("logs").join("acc.log"), b"log").unwrap();
        fs::create_dir_all(dir.join("EBWebView").join("Default")).unwrap();
        fs::write(dir.join("EBWebView").join("Default").join("cache"), b"c").unwrap();
        fs::create_dir_all(dir.join("updates")).unwrap();
        fs::write(dir.join("updates").join("setup.exe"), b"exe").unwrap();
        fs::create_dir_all(dir.join("motion-files").join("nested")).unwrap();
        fs::write(dir.join("motion-files").join("a.mot"), b"mot").unwrap();
        fs::write(
            dir.join("motion-files").join("nested").join("b.mot"),
            b"mot2",
        )
        .unwrap();
    }

    fn relative_files(root: &Path) -> Vec<String> {
        fn walk(dir: &Path, prefix: &str, out: &mut Vec<String>) {
            for entry in fs::read_dir(dir).unwrap() {
                let entry = entry.unwrap();
                let name = format!("{prefix}{}", entry.file_name().to_str().unwrap());
                if entry.path().is_dir() {
                    walk(&entry.path(), &format!("{name}/"), out);
                } else {
                    out.push(name);
                }
            }
        }
        let mut out = Vec::new();
        walk(root, "", &mut out);
        out.sort();
        out
    }

    #[test]
    fn snapshot_copies_user_data_only_into_backups_version() {
        let dir = tempfile::tempdir().unwrap();
        seed_data_dir(dir.path());

        let report = take_snapshot(dir.path(), "1.1.19", t(0)).unwrap();

        assert_eq!(report.dir, dir.path().join("backups").join("1.1.19"));
        assert_eq!(
            report.copied,
            ["app-settings.json", "backend-settings.json", "motion-files"]
        );
        assert!(report.skipped_large.is_empty() && report.pruned.is_empty());
        assert_eq!(
            relative_files(&report.dir),
            [
                "app-settings.json",
                "backend-settings.json",
                "motion-files/a.mot",
                "motion-files/nested/b.mot",
                "snapshot.json",
            ]
        );
        assert_eq!(
            fs::read(report.dir.join("app-settings.json")).unwrap(),
            br#"{"a":1}"#
        );

        let manifest: SnapshotManifest =
            serde_json::from_slice(&fs::read(report.dir.join(SNAPSHOT_MANIFEST)).unwrap()).unwrap();
        assert_eq!(manifest.from_version, "1.1.19");
        assert_eq!(manifest.taken_at, t(0));

        // The originals are untouched.
        assert!(dir.path().join("launch-state.json").exists());
        assert!(dir
            .path()
            .join("EBWebView")
            .join("Default")
            .join("cache")
            .exists());
    }

    #[test]
    fn a_snapshot_never_contains_backups_so_it_cannot_grow_recursively() {
        let dir = tempfile::tempdir().unwrap();
        seed_data_dir(dir.path());
        take_snapshot(dir.path(), "1.1.18", t(0)).unwrap();
        let report = take_snapshot(dir.path(), "1.1.19", t(10)).unwrap();
        assert!(!report.dir.join("backups").exists());
        assert!(!relative_files(&report.dir)
            .iter()
            .any(|f| f.contains("1.1.18")));
    }

    #[test]
    fn retaking_a_snapshot_of_the_same_version_replaces_it() {
        let dir = tempfile::tempdir().unwrap();
        seed_data_dir(dir.path());
        take_snapshot(dir.path(), "1.1.19", t(0)).unwrap();

        fs::write(dir.path().join("app-settings.json"), b"changed").unwrap();
        fs::remove_file(dir.path().join("backend-settings.json")).unwrap();
        let report = take_snapshot(dir.path(), "1.1.19", t(60)).unwrap();

        assert_eq!(
            fs::read(report.dir.join("app-settings.json")).unwrap(),
            b"changed"
        );
        assert!(
            !report.dir.join("backend-settings.json").exists(),
            "no stale files"
        );
        let leftovers: Vec<_> = fs::read_dir(dir.path().join("backups"))
            .unwrap()
            .map(|e| e.unwrap().file_name().to_str().unwrap().to_owned())
            .collect();
        assert_eq!(leftovers, ["1.1.19"], "no .partial left behind");
    }

    #[test]
    fn pruning_keeps_the_two_newest_snapshots() {
        let dir = tempfile::tempdir().unwrap();
        seed_data_dir(dir.path());
        take_snapshot(dir.path(), "1.1.17", t(0)).unwrap();
        take_snapshot(dir.path(), "1.1.18", t(100)).unwrap();
        let third = take_snapshot(dir.path(), "1.1.19", t(200)).unwrap();

        assert_eq!(third.pruned, ["1.1.17"]);
        let backups = dir.path().join("backups");
        assert!(!backups.join("1.1.17").exists());
        assert!(backups.join("1.1.18").exists() && backups.join("1.1.19").exists());
    }

    #[test]
    fn newest_means_most_recently_taken_not_highest_version() {
        // Rolled back from 1.1.21 to 1.1.19, then updating again from 1.1.19.
        let dir = tempfile::tempdir().unwrap();
        seed_data_dir(dir.path());
        take_snapshot(dir.path(), "1.1.20", t(0)).unwrap();
        take_snapshot(dir.path(), "1.1.21", t(100)).unwrap();
        let report = take_snapshot(dir.path(), "1.1.19", t(200)).unwrap();

        assert_eq!(report.pruned, ["1.1.20"]);
        assert!(dir.path().join("backups").join("1.1.21").exists());
    }

    #[test]
    fn prune_leaves_directories_without_a_manifest_and_plain_files_alone() {
        let dir = tempfile::tempdir().unwrap();
        let backups = dir.path().join("backups");
        for (name, secs) in [("a", 0), ("b", 1), ("c", 2)] {
            let d = backups.join(name);
            fs::create_dir_all(&d).unwrap();
            let manifest = SnapshotManifest {
                from_version: name.into(),
                taken_at: t(secs),
                files: vec![],
            };
            fs::write(
                d.join(SNAPSHOT_MANIFEST),
                serde_json::to_vec(&manifest).unwrap(),
            )
            .unwrap();
        }
        fs::create_dir_all(backups.join("hand-made")).unwrap();
        fs::create_dir_all(backups.join(".x.partial")).unwrap();
        fs::write(backups.join("notes.txt"), b"hi").unwrap();

        assert_eq!(prune(&backups, 2).unwrap(), ["a"]);
        assert!(backups.join("hand-made").exists());
        assert!(backups.join(".x.partial").exists());
        assert!(backups.join("notes.txt").exists());
        assert!(backups.join("b").exists() && backups.join("c").exists());
    }

    #[test]
    fn prune_of_a_missing_backups_dir_is_a_no_op() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(
            prune(&dir.path().join("backups"), 2).unwrap(),
            Vec::<String>::new()
        );
    }

    #[test]
    fn oversized_files_are_skipped_and_reported() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("small.json"), b"{}").unwrap();
        let big = fs::File::create(dir.path().join("big.bin")).unwrap();
        big.set_len(MAX_FILE_BYTES + 1).unwrap(); // sparse: costs no disk
        drop(big);

        let report = take_snapshot(dir.path(), "1.1.19", t(0)).unwrap();
        assert_eq!(report.copied, ["small.json"]);
        assert_eq!(report.skipped_large, ["big.bin"]);
        assert!(!report.dir.join("big.bin").exists());
    }

    #[cfg(unix)]
    #[test]
    fn symlinks_are_neither_followed_nor_copied() {
        let dir = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        fs::write(outside.path().join("secret.txt"), b"secret").unwrap();
        fs::write(dir.path().join("app-settings.json"), b"{}").unwrap();
        std::os::unix::fs::symlink(outside.path(), dir.path().join("linked-dir")).unwrap();
        std::os::unix::fs::symlink(
            outside.path().join("secret.txt"),
            dir.path().join("linked-file.json"),
        )
        .unwrap();
        fs::create_dir_all(dir.path().join("data")).unwrap();
        std::os::unix::fs::symlink(outside.path(), dir.path().join("data").join("inner-link"))
            .unwrap();

        let report = take_snapshot(dir.path(), "1.1.19", t(0)).unwrap();
        assert_eq!(report.copied, ["app-settings.json", "data"]);
        assert_eq!(
            relative_files(&report.dir),
            ["app-settings.json", "snapshot.json"],
            "nothing reached through a link"
        );
    }

    #[test]
    fn an_unusable_version_or_data_dir_is_an_error_and_leaves_no_partial() {
        let dir = tempfile::tempdir().unwrap();
        assert!(take_snapshot(dir.path(), "..", t(0)).is_err());
        assert!(!dir.path().join("backups").exists());

        let missing = dir.path().join("does-not-exist");
        assert!(take_snapshot(&missing, "1.1.19", t(0)).is_err());
    }
}
