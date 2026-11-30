//! Slice 4d: the installers left in `<data_dir>/updates/` (`<version>-setup.exe` + `.sig`, written by
//! `acc_update::handoff::stage`) are the rollback cache. After an install of version N the cache
//! keeps N's installer and the [`KEEP_INSTALLERS`]` - 1` newest older ones (the first of them is
//! the version N replaced), plus whatever the pending-update marker names; the rest is deleted.
//!
//! "Previous" is the newest cached version below the installed one. The cache only ever receives
//! versions that were installed through it, so that is the version installed before N, also after
//! a rollback (installed N-1 with N-2 and N cached: N-2 is previous, N is the one that failed).

use std::fs;
use std::io;
use std::path::Path;

use acc_update::handoff::{self, installer_file_name, signature_file_name, UPDATES_DIR};
use acc_update::Version;

/// The installed version's installer and two older ones.
pub const KEEP_INSTALLERS: usize = 3;

/// Every version with an installer or a signature in `updates_dir`, newest first.
pub fn scan(updates_dir: &Path) -> Vec<Version> {
    let mut versions: Vec<Version> = fs::read_dir(updates_dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|entry| handoff::version_of_file_name(entry.file_name().to_str()?))
        .collect();
    versions.sort_by(|a, b| b.cmp_precedence(a));
    versions.dedup_by(|a, b| a.cmp_precedence(b).is_eq());
    versions
}

/// What [`prune`] deletes from `cached` once `installed` is installed: everything except
/// `installed`, `pinned` (named by the pending-update marker) and the [`KEEP_INSTALLERS`]` - 1`
/// newest versions below `installed`. Versions above `installed` that nothing pins are the ones
/// a rollback came from, or leftovers.
pub fn to_prune(cached: &[Version], installed: &Version, pinned: Option<&Version>) -> Vec<Version> {
    let mut older = 0;
    let mut newest_first = cached.to_vec();
    newest_first.sort_by(|a, b| b.cmp_precedence(a));
    newest_first
        .into_iter()
        .filter(|version| {
            let keep = version.cmp_precedence(installed).is_eq()
                || pinned.is_some_and(|p| version.cmp_precedence(p).is_eq())
                || (version.cmp_precedence(installed).is_lt() && {
                    older += 1;
                    older < KEEP_INSTALLERS
                });
            !keep
        })
        .collect()
}

/// Why the launcher is recovering.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Trigger {
    /// The installed version failed in safe mode too.
    CrashLoop,
    /// The app executable is missing or cannot be started (an install cut off half way).
    AppWontStart,
}

/// Cached installers to try, in order. A crash loop goes back: previous first, then older. An app
/// that will not start is reinstalled as it was, and only then goes back.
pub fn candidates(cached: &[Version], installed: &Version, trigger: Trigger) -> Vec<Version> {
    let mut older: Vec<Version> = cached
        .iter()
        .filter(|v| v.cmp_precedence(installed).is_lt())
        .cloned()
        .collect();
    older.sort_by(|a, b| b.cmp_precedence(a));
    let same = cached.iter().find(|v| v.cmp_precedence(installed).is_eq());
    match (trigger, same) {
        (Trigger::AppWontStart, Some(same)) => std::iter::once(same.clone()).chain(older).collect(),
        _ => older,
    }
}

/// Applies [`to_prune`] to `<data_dir>/updates/` after `installed` was installed. Failures are
/// logged only: a full cache must never stop the app.
pub fn prune(data_dir: &Path, installed: &Version, log: &mut dyn FnMut(&str)) {
    let updates = data_dir.join(UPDATES_DIR);
    let pinned = handoff::load(&updates)
        .ok()
        .flatten()
        .and_then(|marker| Version::parse(&marker.version).ok());
    for version in to_prune(&scan(&updates), installed, pinned.as_ref()) {
        for name in [installer_file_name(&version), signature_file_name(&version)] {
            match fs::remove_file(updates.join(&name)) {
                Err(e) if e.kind() != io::ErrorKind::NotFound => {
                    log(&format!("warning: cannot remove cached {name}: {e}"));
                }
                _ => {}
            }
        }
        log(&format!("installer cache: removed {version}"));
    }
}

/// Whether `name` is an [`ExecCopy`](handoff::ExecCopy) directory name: `<pid>-<counter>-<nanos>`.
fn is_exec_copy_name(name: &str) -> bool {
    let mut parts = name.split('-');
    let numbers = parts
        .by_ref()
        .take(3)
        .filter(|part| !part.is_empty() && part.bytes().all(|b| b.is_ascii_digit()));
    numbers.count() == 3 && parts.next().is_none()
}

/// Removes the private installer copies (`updates/.exec/<pid>-<counter>-<nanos>/`) a launcher left
/// behind when it was killed mid-install, then `.exec` itself when it is empty. Call it only while
/// holding the supervisor lock: no other launcher can be running one of them then. Other names are
/// left alone; a symlink is removed as a link, never followed. Copies of this process are skipped,
/// and anything that cannot be removed (Windows: an installer that is still running) is logged and
/// left for the next start.
pub fn sweep_exec_copies(data_dir: &Path, log: &mut dyn FnMut(&str)) {
    let root = data_dir.join(UPDATES_DIR).join(handoff::EXEC_DIR);
    let entries = match fs::read_dir(&root) {
        Ok(entries) => entries,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return,
        Err(e) => {
            log(&format!("warning: cannot list {}: {e}", root.display()));
            return;
        }
    };
    let own = format!("{}-", std::process::id());
    for entry in entries.flatten() {
        let name = entry.file_name();
        let Some(name) = name.to_str().filter(|n| is_exec_copy_name(n)) else {
            continue;
        };
        if name.starts_with(&own) {
            continue;
        }
        let path = entry.path();
        // `file_type` does not follow symlinks: a link (to a directory too) is removed as a file.
        let removed = match entry.file_type() {
            Ok(kind) if kind.is_dir() => fs::remove_dir_all(&path),
            Ok(_) => fs::remove_file(&path),
            Err(e) => Err(e),
        };
        match removed {
            Ok(()) => log(&format!("removed a leftover installer copy {name}")),
            Err(e) if e.kind() == io::ErrorKind::NotFound => {}
            Err(e) => log(&format!(
                "warning: cannot remove the leftover installer copy {name}: {e}"
            )),
        }
    }
    let _ = fs::remove_dir(&root); // only when empty
}

#[cfg(test)]
mod tests {
    use super::*;

    fn vs(list: &[&str]) -> Vec<Version> {
        list.iter().map(|s| Version::parse(s).unwrap()).collect()
    }

    fn v(s: &str) -> Version {
        Version::parse(s).unwrap()
    }

    fn names(list: Vec<Version>) -> Vec<String> {
        list.iter().map(Version::to_string).collect()
    }

    #[test]
    fn prune_keeps_installed_previous_and_one_more_older() {
        /// (cached, installed, pinned, pruned)
        type Row = (
            &'static [&'static str],
            &'static str,
            Option<&'static str>,
            &'static [&'static str],
        );
        let table: &[Row] = &[
            (&[], "1.1.20", None, &[]),
            (&["1.1.20"], "1.1.20", None, &[]),
            (&["1.1.19", "1.1.20"], "1.1.20", None, &[]),
            (&["1.1.18", "1.1.19", "1.1.20"], "1.1.20", None, &[]),
            (
                &["1.1.16", "1.1.17", "1.1.18", "1.1.19", "1.1.20"],
                "1.1.20",
                None,
                &["1.1.17", "1.1.16"],
            ),
            // Order on disk does not matter; semver precedence decides, not string order.
            (
                &["1.1.9", "1.1.20", "1.1.10", "1.1.8"],
                "1.1.20",
                None,
                &["1.1.8"],
            ),
            // The installed version was never cached (installed by hand): two older still kept.
            (&["1.1.17", "1.1.18", "1.1.19"], "1.1.20", None, &["1.1.17"]),
            // After a rollback to 1.1.19: the failed 1.1.20 goes, 1.1.18 is now "previous".
            (
                &["1.1.17", "1.1.18", "1.1.19", "1.1.20"],
                "1.1.19",
                None,
                &["1.1.20"],
            ),
            // A newer version staged but not installed yet is pinned by the marker.
            (
                &["1.1.17", "1.1.18", "1.1.19", "1.1.20"],
                "1.1.19",
                Some("1.1.20"),
                &[],
            ),
            // A pinned old version does not use up one of the two older slots.
            (
                &["1.1.15", "1.1.16", "1.1.17", "1.1.18"],
                "1.1.18",
                Some("1.1.15"),
                &[],
            ),
            (&["1.1.21-rc.1", "1.1.20"], "1.1.21", None, &[]),
            (&["1.1.21-rc.1", "1.1.21"], "1.1.21-rc.1", None, &["1.1.21"]),
        ];
        for (cached, installed, pinned, pruned) in table {
            let pinned = pinned.map(v);
            assert_eq!(
                names(to_prune(&vs(cached), &v(installed), pinned.as_ref())),
                *pruned,
                "cached {cached:?}, installed {installed}, pinned {pinned:?}"
            );
        }
    }

    #[test]
    fn candidates_go_back_from_previous_and_reinstall_first_when_the_app_will_not_start() {
        let cached = vs(&["1.1.18", "1.1.21", "1.1.20", "1.1.19"]);
        let installed = v("1.1.20");
        assert_eq!(
            names(candidates(&cached, &installed, Trigger::CrashLoop)),
            ["1.1.19", "1.1.18"]
        );
        assert_eq!(
            names(candidates(&cached, &installed, Trigger::AppWontStart)),
            ["1.1.20", "1.1.19", "1.1.18"]
        );
        let without_installed = vs(&["1.1.19"]);
        assert_eq!(
            names(candidates(
                &without_installed,
                &installed,
                Trigger::AppWontStart
            )),
            ["1.1.19"]
        );
        assert!(candidates(&[], &installed, Trigger::CrashLoop).is_empty());
        assert!(candidates(&vs(&["1.1.21"]), &installed, Trigger::CrashLoop).is_empty());
    }

    #[test]
    fn scan_reads_versions_from_installer_and_sig_names_only() {
        let dir = tempfile::tempdir().unwrap();
        assert!(scan(dir.path()).is_empty());
        for name in [
            "1.1.19-setup.exe",
            "1.1.19-setup.exe.sig",
            "1.1.20-setup.exe.sig",
            "1.1.21-setup.exe",
            "1.1.22-setup.exe.part",
            "pending-update.json",
            "notes.txt",
        ] {
            fs::write(dir.path().join(name), b"x").unwrap();
        }
        assert_eq!(names(scan(dir.path())), ["1.1.21", "1.1.20", "1.1.19"]);
    }

    #[test]
    fn prune_deletes_both_files_and_spares_the_marker_and_strangers() {
        let dir = tempfile::tempdir().unwrap();
        let updates = dir.path().join(UPDATES_DIR);
        fs::create_dir_all(&updates).unwrap();
        for version in ["1.1.16", "1.1.17", "1.1.18", "1.1.19", "1.1.20"] {
            let version = v(version);
            fs::write(updates.join(installer_file_name(&version)), b"x").unwrap();
            fs::write(updates.join(signature_file_name(&version)), b"x").unwrap();
        }
        fs::write(updates.join("1.1.21-setup.exe.part"), b"x").unwrap();
        let marker = handoff::PendingUpdate {
            version: "1.1.16".into(),
            installer: "1.1.16-setup.exe".into(),
            sig: "1.1.16-setup.exe.sig".into(),
            written_at: chrono::DateTime::from_timestamp(1_800_000_000, 0).unwrap(),
            rollback: true,
        };
        fs::write(
            updates.join(handoff::PENDING_UPDATE_FILE),
            serde_json::to_vec(&marker).unwrap(),
        )
        .unwrap();

        let mut log = Vec::new();
        prune(dir.path(), &v("1.1.20"), &mut |l| log.push(l.to_owned()));

        assert_eq!(
            names(scan(&updates)),
            ["1.1.20", "1.1.19", "1.1.18", "1.1.16"]
        );
        assert!(!updates.join("1.1.17-setup.exe.sig").exists());
        assert!(updates.join("1.1.21-setup.exe.part").exists());
        assert!(updates.join(handoff::PENDING_UPDATE_FILE).exists());
        assert_eq!(log, ["installer cache: removed 1.1.17"]);
    }

    fn exec_root(data_dir: &Path) -> std::path::PathBuf {
        data_dir.join(UPDATES_DIR).join(handoff::EXEC_DIR)
    }

    #[test]
    fn sweep_removes_leftover_copies_and_the_empty_exec_dir() {
        let dir = tempfile::tempdir().unwrap();
        let leftover = exec_root(dir.path()).join("4294967295-0-1800000000000000000");
        fs::create_dir_all(&leftover).unwrap();
        fs::write(leftover.join("1.1.21-setup.exe"), b"TEST-ONLY").unwrap();

        let mut log = Vec::new();
        sweep_exec_copies(dir.path(), &mut |l| log.push(l.to_owned()));

        assert!(!exec_root(dir.path()).exists());
        assert!(dir.path().join(UPDATES_DIR).exists());
        assert_eq!(log.len(), 1, "{log:?}");
    }

    #[test]
    fn sweep_leaves_other_names_and_this_process_alone() {
        let dir = tempfile::tempdir().unwrap();
        let root = exec_root(dir.path());
        let own = format!("{}-0-1", std::process::id());
        let strangers = ["notes", "1-2", "1-2-3-4", "1-2-x", "-1-2", "a-1-2"];
        for name in strangers.iter().copied().chain([own.as_str()]) {
            fs::create_dir_all(root.join(name)).unwrap();
        }
        fs::write(root.join("1-2-3.txt"), b"x").unwrap();

        sweep_exec_copies(dir.path(), &mut |_| {});

        for name in strangers.iter().copied().chain([own.as_str(), "1-2-3.txt"]) {
            assert!(root.join(name).exists(), "{name}");
        }
    }

    #[cfg(unix)]
    #[test]
    fn sweep_removes_a_symlink_but_never_its_target() {
        let dir = tempfile::tempdir().unwrap();
        let outside = dir.path().join("outside");
        fs::create_dir_all(&outside).unwrap();
        fs::write(outside.join("keep.txt"), b"x").unwrap();
        let root = exec_root(dir.path());
        fs::create_dir_all(&root).unwrap();
        std::os::unix::fs::symlink(&outside, root.join("1-2-3")).unwrap();
        std::os::unix::fs::symlink(outside.join("keep.txt"), root.join("4-5-6")).unwrap();

        sweep_exec_copies(dir.path(), &mut |_| {});

        assert!(outside.join("keep.txt").exists());
        assert!(!root.exists());
    }

    #[test]
    fn sweep_without_an_exec_dir_does_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let mut log = Vec::new();
        sweep_exec_copies(dir.path(), &mut |l| log.push(l.to_owned()));
        assert!(log.is_empty());
        assert!(!dir.path().join(UPDATES_DIR).exists());
    }
}
