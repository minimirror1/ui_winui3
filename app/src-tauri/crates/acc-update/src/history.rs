//! `update-history.json`: what the updater remembers between runs.
//!
//! * the **anti-replay clock** (`last_accepted_pub_date`, only ever moves forward),
//! * when the last check happened,
//! * the version a kill switch demanded (`required_version`), so "update required" survives a
//!   restart on a PC that cannot reach the update host,
//! * a bounded log of what was tried and how it went, for the Settings card and support.

use std::fs;
use std::io;
use std::path::Path;

use chrono::{DateTime, Utc};
use semver::Version;
use serde::{Deserialize, Serialize};

use crate::fsutil::atomic_write;
use crate::status::UpdateError;

/// Conventional file name inside the app's local data directory.
pub const UPDATE_HISTORY_FILE: &str = "update-history.json";

/// Oldest entries beyond this are dropped.
pub const MAX_HISTORY_ENTRIES: usize = 50;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum HistoryEvent {
    Check,
    Download,
    Snapshot,
    Install,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum HistoryOutcome {
    Ok,
    /// Went on regardless (a snapshot that failed does not stop an update).
    Warning,
    Error,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryEntry {
    pub at: DateTime<Utc>,
    pub event: HistoryEvent,
    pub outcome: HistoryOutcome,
    pub from_version: String,
    pub to_version: Option<String>,
    pub error: Option<UpdateError>,
    pub note: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct UpdateHistory {
    pub last_accepted_pub_date: Option<DateTime<Utc>>,
    pub last_check_at: Option<DateTime<Utc>>,
    pub required_version: Option<String>,
    pub entries: Vec<HistoryEntry>,
}

impl UpdateHistory {
    /// Missing, unreadable or corrupt files give an empty history.
    pub fn load(path: &Path) -> Self {
        fs::read(path)
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default()
    }

    /// Atomic (temp file + rename).
    pub fn save(&self, path: &Path) -> io::Result<()> {
        let bytes = serde_json::to_vec_pretty(self).map_err(io::Error::other)?;
        atomic_write(path, &bytes)
    }

    /// Re-reads `path` (missing or corrupt → empty, as [`Self::load`]), applies `change`, saves
    /// atomically and returns what was saved. The app and the launcher's `--check-only` both write
    /// this file, so every edit starts from what is on disk now rather than from a copy loaded
    /// earlier, which would erase the other writer's entries. Whatever `change` does, the
    /// anti-replay clock does not go back behind the value on disk.
    pub fn edit(path: &Path, change: impl FnOnce(&mut Self)) -> io::Result<Self> {
        let mut history = Self::load(path);
        let floor = history.last_accepted_pub_date;
        change(&mut history);
        if let Some(floor) = floor {
            history.note_accepted(floor);
        }
        history.save(path)?;
        Ok(history)
    }

    pub fn push(&mut self, entry: HistoryEntry) {
        self.entries.push(entry);
        let excess = self.entries.len().saturating_sub(MAX_HISTORY_ENTRIES);
        self.entries.drain(..excess);
    }

    /// A manifest with this `pub_date` was verified and accepted. The clock never goes backwards.
    pub fn note_accepted(&mut self, pub_date: DateTime<Utc>) {
        if self
            .last_accepted_pub_date
            .is_none_or(|last| pub_date > last)
        {
            self.last_accepted_pub_date = Some(pub_date);
        }
    }

    /// A kill switch demanded `version` (`Some`), or a fresh manifest withdrew the demand (`None`).
    pub fn set_required_version(&mut self, version: Option<&Version>) {
        self.required_version = version.map(Version::to_string);
    }

    /// Whether a remembered kill-switch demand still applies to `current`: it does until the
    /// client reaches the demanded version. An unreadable remembered version never blocks.
    pub fn required_for(&self, current: &Version) -> bool {
        self.required_version
            .as_deref()
            .and_then(|v| Version::parse(v).ok())
            .is_some_and(|demanded| current.cmp_precedence(&demanded).is_lt())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::status::ErrorStage;

    fn t(secs: i64) -> DateTime<Utc> {
        DateTime::from_timestamp(1_700_000_000 + secs, 0).unwrap()
    }

    fn entry(n: i64) -> HistoryEntry {
        HistoryEntry {
            at: t(n),
            event: HistoryEvent::Check,
            outcome: HistoryOutcome::Ok,
            from_version: "1.1.20".into(),
            to_version: None,
            error: None,
            note: Some(format!("#{n}")),
        }
    }

    fn v(s: &str) -> Version {
        Version::parse(s).unwrap()
    }

    #[test]
    fn push_keeps_only_the_newest_entries() {
        let mut h = UpdateHistory::default();
        for n in 0..(MAX_HISTORY_ENTRIES as i64 + 7) {
            h.push(entry(n));
        }
        assert_eq!(h.entries.len(), MAX_HISTORY_ENTRIES);
        assert_eq!(h.entries.first().unwrap().note.as_deref(), Some("#7"));
        assert_eq!(
            h.entries.last().unwrap().note,
            Some(format!("#{}", MAX_HISTORY_ENTRIES + 6))
        );
    }

    #[test]
    fn the_anti_replay_clock_only_moves_forward() {
        let mut h = UpdateHistory::default();
        h.note_accepted(t(100));
        h.note_accepted(t(50));
        assert_eq!(h.last_accepted_pub_date, Some(t(100)));
        h.note_accepted(t(100));
        assert_eq!(
            h.last_accepted_pub_date,
            Some(t(100)),
            "an equal date is accepted again"
        );
        h.note_accepted(t(200));
        assert_eq!(h.last_accepted_pub_date, Some(t(200)));
    }

    #[test]
    fn a_remembered_demand_lasts_until_the_client_reaches_the_version() {
        let mut h = UpdateHistory::default();
        assert!(!h.required_for(&v("1.1.20")));

        h.set_required_version(Some(&v("1.1.21")));
        assert!(h.required_for(&v("1.1.20")));
        assert!(!h.required_for(&v("1.1.21")));
        assert!(!h.required_for(&v("1.1.22")));

        h.set_required_version(None);
        assert!(!h.required_for(&v("1.1.20")));
    }

    #[test]
    fn an_unreadable_remembered_version_never_blocks() {
        let h = UpdateHistory {
            required_version: Some("garbage".into()),
            ..Default::default()
        };
        assert!(!h.required_for(&v("1.0.0")));
    }

    #[test]
    fn save_then_load_round_trips_including_errors() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("sub").join(UPDATE_HISTORY_FILE);
        let mut h = UpdateHistory::default();
        h.note_accepted(t(5));
        h.last_check_at = Some(t(6));
        h.set_required_version(Some(&v("1.2.0")));
        h.push(HistoryEntry {
            event: HistoryEvent::Download,
            outcome: HistoryOutcome::Error,
            to_version: Some("1.2.0".into()),
            error: Some(
                UpdateError::new(ErrorStage::Download, "reset by peer")
                    .with_endpoint("https://updates.example.com/setup.exe")
                    .with_elapsed_ms(1234),
            ),
            ..entry(1)
        });
        h.save(&path).unwrap();
        assert_eq!(UpdateHistory::load(&path), h);
    }

    #[test]
    fn load_never_panics_on_missing_or_damaged_files() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(UPDATE_HISTORY_FILE);
        assert_eq!(UpdateHistory::load(&path), UpdateHistory::default());
        for bytes in [&b""[..], b"{", b"[1]", b"{\"entries\": 5}", &[0xff, 0xfe]] {
            fs::write(&path, bytes).unwrap();
            assert_eq!(
                UpdateHistory::load(&path),
                UpdateHistory::default(),
                "{bytes:?}"
            );
        }
    }

    #[test]
    fn partial_and_newer_files_are_tolerated() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(UPDATE_HISTORY_FILE);
        fs::write(&path, br#"{"requiredVersion":"1.2.0","future":{"x":1}}"#).unwrap();
        let h = UpdateHistory::load(&path);
        assert_eq!(h.required_version.as_deref(), Some("1.2.0"));
        assert!(h.entries.is_empty() && h.last_check_at.is_none());
    }

    #[test]
    fn interleaved_edits_from_two_writers_keep_both_entries() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(UPDATE_HISTORY_FILE);

        // The launcher records a check while the app is running.
        UpdateHistory::edit(&path, |h| {
            h.note_accepted(t(100));
            h.set_required_version(Some(&v("1.2.0")));
            h.push(entry(1));
        })
        .unwrap();
        // The app's next record re-reads the file instead of saving the copy it loaded at start.
        let app_copy = UpdateHistory::edit(&path, |h| h.push(entry(2))).unwrap();
        UpdateHistory::edit(&path, |h| h.push(entry(3))).unwrap();

        let on_disk = UpdateHistory::load(&path);
        let notes: Vec<_> = on_disk.entries.iter().map(|e| e.note.clone()).collect();
        assert_eq!(
            notes,
            [Some("#1".into()), Some("#2".into()), Some("#3".into())]
        );
        assert_eq!(on_disk.last_accepted_pub_date, Some(t(100)));
        assert_eq!(on_disk.required_version.as_deref(), Some("1.2.0"));
        assert_eq!(app_copy.entries.len(), 2, "edit returns what it saved");
    }

    #[test]
    fn edit_never_moves_the_anti_replay_clock_backwards() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(UPDATE_HISTORY_FILE);
        UpdateHistory::edit(&path, |h| h.note_accepted(t(200))).unwrap();

        let saved = UpdateHistory::edit(&path, |h| h.last_accepted_pub_date = Some(t(50))).unwrap();
        assert_eq!(saved.last_accepted_pub_date, Some(t(200)));
        let saved = UpdateHistory::edit(&path, |h| h.last_accepted_pub_date = None).unwrap();
        assert_eq!(saved.last_accepted_pub_date, Some(t(200)));
        assert_eq!(
            UpdateHistory::load(&path).last_accepted_pub_date,
            Some(t(200))
        );

        let saved = UpdateHistory::edit(&path, |h| h.note_accepted(t(300))).unwrap();
        assert_eq!(saved.last_accepted_pub_date, Some(t(300)));
    }

    #[test]
    fn edit_starts_fresh_from_a_missing_or_corrupt_file() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("sub").join(UPDATE_HISTORY_FILE);
        let saved = UpdateHistory::edit(&path, |h| h.push(entry(1))).unwrap();
        assert_eq!(saved.entries.len(), 1);
        assert_eq!(UpdateHistory::load(&path), saved);

        fs::write(&path, b"{ not json").unwrap();
        let saved = UpdateHistory::edit(&path, |h| h.push(entry(2))).unwrap();
        assert_eq!(saved.entries.len(), 1);
        assert_eq!(saved.entries[0].note.as_deref(), Some("#2"));
        assert_eq!(UpdateHistory::load(&path), saved);
    }

    #[test]
    fn edit_keeps_the_entry_cap() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(UPDATE_HISTORY_FILE);
        for n in 0..(MAX_HISTORY_ENTRIES as i64 + 3) {
            UpdateHistory::edit(&path, |h| h.push(entry(n))).unwrap();
        }
        let h = UpdateHistory::load(&path);
        assert_eq!(h.entries.len(), MAX_HISTORY_ENTRIES);
        assert_eq!(h.entries[0].note.as_deref(), Some("#3"));
    }

    #[test]
    fn a_failed_save_is_reported() {
        let dir = tempfile::tempdir().unwrap();
        // A directory at the destination makes the rename fail on every platform.
        let path = dir.path().join(UPDATE_HISTORY_FILE);
        fs::create_dir(&path).unwrap();
        assert!(UpdateHistory::edit(&path, |h| h.push(entry(1))).is_err());
    }

    #[test]
    fn json_is_camel_case() {
        let mut h = UpdateHistory::default();
        h.push(entry(0));
        let json = serde_json::to_value(&h).unwrap();
        assert!(json.get("lastAcceptedPubDate").is_some());
        assert_eq!(json["entries"][0]["fromVersion"], "1.1.20");
        assert_eq!(json["entries"][0]["event"], "check");
        assert_eq!(json["entries"][0]["outcome"], "ok");
    }
}
