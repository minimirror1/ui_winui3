//! Small JSON files that survive a crash mid-write and a corrupted copy.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use serde::de::DeserializeOwned;
use serde::Serialize;

/// Writes `<path>.tmp` and renames it over `path`, so a valid file is never half-replaced.
pub(crate) fn write_json_atomic<T: Serialize>(path: &Path, value: &T) -> io::Result<()> {
    let json = serde_json::to_vec_pretty(value).map_err(io::Error::other)?;
    write_atomic(path, &json)
}

/// [`write_json_atomic`] for any bytes.
pub(crate) fn write_atomic(path: &Path, bytes: &[u8]) -> io::Result<()> {
    if let Some(directory) = path.parent() {
        fs::create_dir_all(directory)?;
    }
    let mut tmp = path.as_os_str().to_owned();
    tmp.push(".tmp");
    let tmp = PathBuf::from(tmp);
    fs::write(&tmp, bytes)?;
    // Owner-only where the OS has modes; on Windows the folder is already under the user's
    // %LOCALAPPDATA%.
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&tmp, fs::Permissions::from_mode(0o600))?;
    }
    fs::rename(&tmp, path).inspect_err(|_| {
        let _ = fs::remove_file(&tmp);
    })
}

/// `None` for a missing file. A file that cannot be read or parsed is moved to
/// `<name>.corrupt` (replacing an older one) and also gives `None`, so the caller starts from its
/// defaults and never saves over the original. Logs carry the path only: never file content.
pub(crate) fn read_json_or_recover<T: DeserializeOwned>(path: &Path) -> Option<T> {
    let failure = match fs::read(path) {
        Ok(bytes) => match serde_json::from_slice(&bytes) {
            Ok(value) => return Some(value),
            Err(error) => format!("{:?}", error.classify()),
        },
        Err(error) if error.kind() == io::ErrorKind::NotFound => return None,
        Err(error) => format!("{:?}", error.kind()),
    };
    let backup = corrupt_backup_path(path);
    let moved = fs::rename(path, &backup).is_ok();
    tracing::warn!(path = %path.display(), failure, moved, "lan-web: unusable file set aside");
    None
}

pub(crate) fn corrupt_backup_path(path: &Path) -> PathBuf {
    let mut name = path.file_name().unwrap_or_default().to_os_string();
    name.push(".corrupt");
    path.with_file_name(name)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trips_and_sets_a_corrupt_file_aside() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("deep/x.json");
        write_json_atomic(&path, &vec![1, 2, 3]).unwrap();
        assert_eq!(read_json_or_recover::<Vec<u8>>(&path), Some(vec![1, 2, 3]));
        assert!(!dir.path().join("deep/x.json.tmp").exists());

        fs::write(&path, b"{not json").unwrap();
        assert_eq!(read_json_or_recover::<Vec<u8>>(&path), None);
        assert!(!path.exists());
        assert_eq!(fs::read(corrupt_backup_path(&path)).unwrap(), b"{not json");
        assert_eq!(read_json_or_recover::<Vec<u8>>(&path), None);
    }
}
