//! `<data_dir>/logs/launcher.log`: one timestamped text line per event, appended. Past
//! [`MAX_LOG_BYTES`] the file is moved to `launcher.log.1` (replacing the previous one) and a
//! fresh one is started, so the launcher never needs more than about 2 MB.

use std::fs::{self, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};

use chrono::{DateTime, SecondsFormat, Utc};

/// The app's log directory under the data dir (`src/logging.rs` `LOG_DIR_NAME`).
pub const LOG_DIR: &str = "logs";

pub const LAUNCHER_LOG_FILE: &str = "launcher.log";

pub const MAX_LOG_BYTES: u64 = 1024 * 1024;

pub fn log_path(data_dir: &Path) -> PathBuf {
    data_dir.join(LOG_DIR).join(LAUNCHER_LOG_FILE)
}

/// `line` prefixed with `now` in RFC 3339 UTC, milliseconds.
pub fn stamp(now: DateTime<Utc>, line: &str) -> String {
    format!(
        "{} {line}",
        now.to_rfc3339_opts(SecondsFormat::Millis, true)
    )
}

/// Appends `line` and a newline to `path`, rotating first if the file is over the limit.
/// Creates the directory when it is missing.
pub fn append(path: &Path, line: &str) -> io::Result<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    if fs::metadata(path).is_ok_and(|m| m.len() > MAX_LOG_BYTES) {
        let mut rotated = path.as_os_str().to_owned();
        rotated.push(".1");
        fs::rename(path, rotated)?;
    }
    let mut file = OpenOptions::new().create(true).append(true).open(path)?;
    writeln!(file, "{line}")
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::TimeZone;

    #[test]
    fn stamp_is_rfc3339_utc_with_millis() {
        let now = Utc.with_ymd_and_hms(2026, 11, 10, 9, 8, 7).unwrap();
        assert_eq!(stamp(now, "hi"), "2026-11-10T09:08:07.000Z hi");
    }

    #[test]
    fn appends_lines_and_creates_the_directory() {
        let dir = tempfile::tempdir().unwrap();
        let path = log_path(dir.path());
        append(&path, "one").unwrap();
        append(&path, "two").unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "one\ntwo\n");
    }

    #[test]
    fn rotates_once_over_the_limit() {
        let dir = tempfile::tempdir().unwrap();
        let path = log_path(dir.path());
        let rotated = path.with_file_name("launcher.log.1");

        append(&path, &"x".repeat(MAX_LOG_BYTES as usize - 1)).unwrap();
        // Exactly at the limit: not over it yet, keeps appending.
        append(&path, "at limit").unwrap();
        assert!(!rotated.exists());

        fs::write(&rotated, "older").unwrap();
        append(&path, "fresh").unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "fresh\n");
        let old = fs::read_to_string(&rotated).unwrap();
        assert!(old.ends_with("at limit\n"), "previous .1 is replaced");
    }
}
