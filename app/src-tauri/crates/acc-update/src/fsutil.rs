//! The one file-system primitive the persisted records (`launch_state`, `endpoints`, the launcher's
//! `launcher-state.json`) need.

use std::ffi::OsString;
use std::fs;
use std::io::{self, Write};
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};

/// Makes every temp name of this process distinct; the pid separates processes.
static TMP_COUNTER: AtomicU64 = AtomicU64::new(0);

/// Writes `bytes` to a sibling `.<name>.<pid>.<n>.tmp`, flushes it to disk, then renames over
/// `path`, so a reader (or a crash) sees either the old file or the new one, never a half-written
/// one. The temp name is unique per write, so concurrent writers (threads, or the app and the
/// launcher) never share one; the last rename wins. Creates the parent directory when it is
/// missing.
pub fn atomic_write(path: &Path, bytes: &[u8]) -> io::Result<()> {
    if let Some(parent) = path.parent().filter(|p| !p.as_os_str().is_empty()) {
        fs::create_dir_all(parent)?;
    }
    let file_name = path
        .file_name()
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "path has no file name"))?;
    let mut tmp_name = OsString::from(".");
    tmp_name.push(file_name);
    tmp_name.push(format!(
        ".{}.{}.tmp",
        std::process::id(),
        TMP_COUNTER.fetch_add(1, Ordering::Relaxed)
    ));
    let tmp = path.with_file_name(tmp_name);

    let written = (|| {
        let mut file = fs::File::create(&tmp)?;
        file.write_all(bytes)?;
        file.sync_all()
    })();
    let result = written.and_then(|()| fs::rename(&tmp, path));
    if result.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn writes_new_file_and_replaces_existing_without_leaving_tmp() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("nested").join("state.json");

        atomic_write(&path, b"one").unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"one");
        atomic_write(&path, b"two").unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"two");

        let leftovers: Vec<_> = fs::read_dir(path.parent().unwrap())
            .unwrap()
            .map(|e| e.unwrap().file_name())
            .collect();
        assert_eq!(leftovers, vec![OsString::from("state.json")]);
    }

    #[test]
    fn failed_rename_cleans_up_the_tmp_file() {
        let dir = tempfile::tempdir().unwrap();
        // A directory at the destination makes the rename fail on every platform.
        let path = dir.path().join("dest");
        fs::create_dir(&path).unwrap();

        assert!(atomic_write(&path, b"x").is_err());
        let names: Vec<_> = fs::read_dir(dir.path())
            .unwrap()
            .map(|e| e.unwrap().file_name())
            .collect();
        assert_eq!(names, vec![OsString::from("dest")], "no temp file left");
    }

    #[test]
    fn concurrent_writers_never_collide_on_the_temp_file() {
        const WRITERS: usize = 8;
        const ROUNDS: usize = 50;
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("update-history.json");
        let payload = |w: usize| format!("writer {w} ").repeat(2000).into_bytes();

        std::thread::scope(|s| {
            for w in 0..WRITERS {
                let path = &path;
                let bytes = payload(w);
                s.spawn(move || {
                    for _ in 0..ROUNDS {
                        atomic_write(path, &bytes).unwrap();
                    }
                });
            }
        });

        let last = fs::read(&path).unwrap();
        assert!(
            (0..WRITERS).any(|w| last == payload(w)),
            "the file holds one complete payload"
        );
        let names: Vec<_> = fs::read_dir(dir.path())
            .unwrap()
            .map(|e| e.unwrap().file_name())
            .collect();
        assert_eq!(names, vec![OsString::from("update-history.json")]);
    }
}
