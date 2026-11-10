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
}
