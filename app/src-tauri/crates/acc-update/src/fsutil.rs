//! The one file-system primitive the persisted records (`launch_state`, `endpoints`, the launcher's
//! `launcher-state.json`) need.

use std::ffi::OsString;
use std::fs;
use std::io::{self, Write};
use std::path::Path;

/// Writes `bytes` to a sibling `<name>.tmp`, flushes it to disk, then renames over `path`, so a
/// reader (or a crash) sees either the old file or the new one, never a half-written one. Creates
/// the parent directory when it is missing.
pub fn atomic_write(path: &Path, bytes: &[u8]) -> io::Result<()> {
    if let Some(parent) = path.parent().filter(|p| !p.as_os_str().is_empty()) {
        fs::create_dir_all(parent)?;
    }
    let mut tmp_name: OsString = path
        .file_name()
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "path has no file name"))?
        .to_owned();
    tmp_name.push(".tmp");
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
        assert!(!dir.path().join("dest.tmp").exists());
    }
}
