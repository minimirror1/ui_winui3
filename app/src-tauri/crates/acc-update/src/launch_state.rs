//! `launch-state.json`: did the last launches of this version reach a healthy state?
//!
//! The app (or the launcher on its behalf) drives it like this:
//!
//! 1. At process start: `load`, [`LaunchState::record_start`], then ask
//!    [`LaunchState::should_enter_safe_mode`]. Call it *after* `record_start`, which is what turns
//!    a previous launch that never finished into a counted failure.
//! 2. When the frontend is ready and the process has lived long enough:
//!    [`LaunchState::record_healthy`].
//! 3. When something reports a failure explicitly (panic hook, launcher seeing a fast non-zero
//!    exit): [`LaunchState::record_failure`].
//! 4. When the process exits on purpose before it was declared healthy but after the UI had come
//!    up (the operator closed the window early): [`LaunchState::record_clean_exit`], so a short
//!    but fine session is not mistaken for a crash by the next start.
//! 5. `save` after each change.
//!
//! A launch that dies without anyone calling step 2 or 3 is caught by step 1 on the next start:
//! the record still says `started`. The counter belongs to one version; a different version
//! resets it, so a fix (or a rollback) always gets a clean slate.

use std::fs;
use std::io;
use std::path::Path;
use std::time::Duration;

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};

use crate::fsutil::atomic_write;

/// Conventional file name inside the app's local data directory.
pub const LAUNCH_STATE_FILE: &str = "launch-state.json";

/// File next to [`LAUNCH_STATE_FILE`] whose modification time the app refreshes every
/// [`HEARTBEAT_INTERVAL`] while it is responsive ([`touch_heartbeat`]); `acc-launcher` treats a
/// heartbeat that stops changing for [`HEARTBEAT_STALL`] as a hang. The launcher's watchdog stays
/// off for any run that has not touched it (apps before Phase 5d never do).
pub const HEARTBEAT_FILE: &str = "heartbeat";

/// How often the app touches [`HEARTBEAT_FILE`].
pub const HEARTBEAT_INTERVAL: Duration = Duration::from_secs(30);

/// Heartbeat silence after which `acc-launcher` kills the app as hung: ten missed beats.
pub const HEARTBEAT_STALL: Duration = Duration::from_secs(5 * 60);

/// Refreshes the heartbeat's modification time (the content is the time, for a human looking).
pub fn touch_heartbeat(path: &Path, now: DateTime<Utc>) -> io::Result<()> {
    fs::write(path, now.to_rfc3339())
}

/// Failures in a row, for one version, that put the app in safe mode.
pub const SAFE_MODE_FAILURES: u32 = 2;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LaunchResult {
    /// Started; neither `record_healthy` nor `record_failure` has run since.
    Started,
    Healthy,
    Failed,
    /// Exited on purpose after the UI was up, without having lived long enough to be `Healthy`.
    /// Counts as neither a failure nor a recovery: the streak stays as it was.
    CleanExit,
    /// Nothing recorded, or a value written by a newer build this one does not know.
    #[default]
    #[serde(other)]
    Unknown,
}

#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct LaunchState {
    /// The version the counters below belong to.
    pub version: String,
    pub consecutive_failures: u32,
    pub last_start: Option<DateTime<Utc>>,
    pub last_result: LaunchResult,
    pub healthy: bool,
    /// What the last explicit failure said (a panic message), for the recovery page. Cleared by a
    /// healthy launch and by a new version.
    pub last_failure: Option<String>,
}

/// Longest `last_failure` kept: enough for a panic message and its location, not a backtrace.
const MAX_FAILURE_DETAIL_CHARS: usize = 400;

impl LaunchState {
    /// Missing, unreadable or corrupt files give the default record: a damaged state file must
    /// never stop the app from starting.
    pub fn load(path: &Path) -> Self {
        fs::read(path)
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default()
    }

    /// Atomic (temp file + rename): a crash while saving leaves the previous record intact.
    pub fn save(&self, path: &Path) -> io::Result<()> {
        let bytes = serde_json::to_vec_pretty(self).map_err(io::Error::other)?;
        atomic_write(path, &bytes)
    }

    /// A process of `version` is starting at `now`.
    ///
    /// A different version resets the counter. For the same version, a record still saying
    /// `started` means the previous launch ended without reporting, which counts as one failure.
    pub fn record_start(&mut self, version: &str, now: DateTime<Utc>) {
        if self.version != version {
            self.version = version.to_owned();
            self.consecutive_failures = 0;
            self.last_failure = None;
        } else if self.last_result == LaunchResult::Started {
            self.consecutive_failures = self.consecutive_failures.saturating_add(1);
        }
        self.last_start = Some(now);
        self.last_result = LaunchResult::Started;
        self.healthy = false;
    }

    /// The current launch reached a healthy state: the failure streak is over.
    pub fn record_healthy(&mut self) {
        self.consecutive_failures = 0;
        self.last_result = LaunchResult::Healthy;
        self.healthy = true;
        self.last_failure = None;
    }

    /// The current launch is known to have failed.
    pub fn record_failure(&mut self) {
        self.consecutive_failures = self.consecutive_failures.saturating_add(1);
        self.last_result = LaunchResult::Failed;
        self.healthy = false;
    }

    /// [`Self::record_failure`], remembering what went wrong (cut to a sane length).
    pub fn record_failure_with(&mut self, detail: &str) {
        self.record_failure();
        let detail = detail.trim();
        self.last_failure =
            (!detail.is_empty()).then(|| detail.chars().take(MAX_FAILURE_DETAIL_CHARS).collect());
    }

    /// The process is exiting on purpose. Only a launch still marked `started` changes: it stops
    /// being "ended without reporting", so the next start does not count it. An earlier healthy or
    /// failed record is left alone.
    pub fn record_clean_exit(&mut self) {
        if self.last_result == LaunchResult::Started {
            self.last_result = LaunchResult::CleanExit;
        }
    }

    /// `version` has failed [`SAFE_MODE_FAILURES`] launches in a row. Another version's failures
    /// say nothing about this one.
    pub fn should_enter_safe_mode(&self, version: &str) -> bool {
        self.version == version && self.consecutive_failures >= SAFE_MODE_FAILURES
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn t(secs: i64) -> DateTime<Utc> {
        DateTime::from_timestamp(1_700_000_000 + secs, 0).unwrap()
    }

    #[test]
    fn heartbeat_touch_changes_the_modification_time_and_the_stall_allows_ten_missed_beats() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(HEARTBEAT_FILE);
        touch_heartbeat(&path, t(0)).unwrap();
        let old = std::time::SystemTime::UNIX_EPOCH + Duration::from_secs(1_000);
        fs::File::options()
            .write(true)
            .open(&path)
            .unwrap()
            .set_modified(old)
            .unwrap();
        touch_heartbeat(&path, t(30)).unwrap();
        assert!(fs::metadata(&path).unwrap().modified().unwrap() > old);
        assert_eq!(fs::read_to_string(&path).unwrap(), t(30).to_rfc3339());

        assert_eq!(HEARTBEAT_STALL, HEARTBEAT_INTERVAL * 10);
        assert!(touch_heartbeat(&dir.path().join("missing/heartbeat"), t(0)).is_err());
    }

    #[test]
    fn first_start_is_clean() {
        let mut s = LaunchState::default();
        s.record_start("1.1.20", t(0));
        assert_eq!(s.version, "1.1.20");
        assert_eq!(s.consecutive_failures, 0);
        assert_eq!(s.last_start, Some(t(0)));
        assert_eq!(s.last_result, LaunchResult::Started);
        assert!(!s.healthy);
        assert!(!s.should_enter_safe_mode("1.1.20"));
    }

    #[test]
    fn explicit_failures_reach_safe_mode_at_two() {
        let mut s = LaunchState::default();
        s.record_start("1.1.20", t(0));
        s.record_failure();
        assert!(!s.should_enter_safe_mode("1.1.20"));
        s.record_start("1.1.20", t(10));
        s.record_failure();
        assert_eq!(s.consecutive_failures, 2);
        assert!(s.should_enter_safe_mode("1.1.20"));
    }

    #[test]
    fn a_launch_that_never_reported_counts_on_the_next_start() {
        let mut s = LaunchState::default();
        s.record_start("1.1.20", t(0)); // crashes silently
        s.record_start("1.1.20", t(10)); // crashes silently
        assert_eq!(s.consecutive_failures, 1);
        assert!(!s.should_enter_safe_mode("1.1.20"));
        s.record_start("1.1.20", t(20));
        assert_eq!(s.consecutive_failures, 2);
        assert!(s.should_enter_safe_mode("1.1.20"));
    }

    #[test]
    fn an_explicit_failure_is_not_counted_twice_by_the_next_start() {
        let mut s = LaunchState::default();
        s.record_start("1.1.20", t(0));
        s.record_failure();
        s.record_start("1.1.20", t(10));
        assert_eq!(s.consecutive_failures, 1);
    }

    #[test]
    fn healthy_resets_the_counter_and_a_clean_exit_adds_nothing() {
        let mut s = LaunchState::default();
        s.record_start("1.1.20", t(0));
        s.record_failure();
        s.record_start("1.1.20", t(10));
        s.record_failure();
        assert!(s.should_enter_safe_mode("1.1.20"));

        s.record_start("1.1.20", t(20));
        s.record_healthy();
        assert_eq!(s.consecutive_failures, 0);
        assert!(s.healthy);
        assert_eq!(s.last_result, LaunchResult::Healthy);
        assert!(!s.should_enter_safe_mode("1.1.20"));

        // The process then exits normally; the next start must not count it as a failure.
        s.record_start("1.1.20", t(1000));
        assert_eq!(s.consecutive_failures, 0);
        assert!(!s.healthy);
    }

    #[test]
    fn a_new_version_resets_the_streak_and_safe_mode_is_per_version() {
        let mut s = LaunchState::default();
        s.record_start("1.1.20", t(0));
        s.record_failure();
        s.record_start("1.1.20", t(10));
        s.record_failure();
        assert!(s.should_enter_safe_mode("1.1.20"));
        assert!(!s.should_enter_safe_mode("1.1.21"));

        // Updated to the fix: clean slate, even though the old record was mid-failure.
        s.record_start("1.1.21", t(20));
        assert_eq!(s.version, "1.1.21");
        assert_eq!(s.consecutive_failures, 0);
        assert!(!s.should_enter_safe_mode("1.1.21"));

        // Rolled back to the previous version: also a clean slate.
        s.record_failure();
        s.record_start("1.1.19", t(30));
        assert_eq!(s.consecutive_failures, 0);
    }

    #[test]
    fn counter_saturates() {
        let mut s = LaunchState {
            version: "1.1.20".into(),
            consecutive_failures: u32::MAX,
            ..Default::default()
        };
        s.record_failure();
        assert_eq!(s.consecutive_failures, u32::MAX);
        s.last_result = LaunchResult::Started;
        s.record_start("1.1.20", t(0));
        assert_eq!(s.consecutive_failures, u32::MAX);
    }

    #[test]
    fn save_then_load_round_trips() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("sub").join(LAUNCH_STATE_FILE);
        let mut s = LaunchState::default();
        s.record_start("1.1.20", t(5));
        s.record_failure();

        s.save(&path).unwrap();
        assert_eq!(LaunchState::load(&path), s);
    }

    #[test]
    fn load_never_panics_on_missing_or_damaged_files() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(LAUNCH_STATE_FILE);
        assert_eq!(LaunchState::load(&path), LaunchState::default()); // missing

        let damaged: [&[u8]; 6] = [
            b"",
            b"{",
            b"not json at all",
            b"[1,2,3]",
            b"{\"consecutive_failures\": \"two\"}",
            &[0xff, 0xfe, 0x00, 0x80],
        ];
        for bytes in damaged {
            fs::write(&path, bytes).unwrap();
            assert_eq!(
                LaunchState::load(&path),
                LaunchState::default(),
                "{bytes:?}"
            );
        }

        // A directory where the file should be is unreadable, not a panic.
        let as_dir = dir.path().join("dir");
        fs::create_dir(&as_dir).unwrap();
        assert_eq!(LaunchState::load(&as_dir), LaunchState::default());
    }

    #[test]
    fn partial_and_newer_files_are_tolerated() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(LAUNCH_STATE_FILE);

        // Fields missing (older build) and unknown fields/values (newer build).
        fs::write(
            &path,
            br#"{"version":"1.1.20","consecutive_failures":1,"last_result":"quarantined","future":true}"#,
        )
        .unwrap();
        let s = LaunchState::load(&path);
        assert_eq!(s.version, "1.1.20");
        assert_eq!(s.consecutive_failures, 1);
        assert_eq!(s.last_result, LaunchResult::Unknown);
        assert!(!s.healthy && s.last_start.is_none());
    }

    #[test]
    fn json_shape_matches_the_documented_record() {
        let mut s = LaunchState::default();
        s.record_start("1.1.20", t(0));
        let value: serde_json::Value = serde_json::to_value(&s).unwrap();
        assert_eq!(value["version"], "1.1.20");
        assert_eq!(value["consecutive_failures"], 0);
        assert_eq!(value["last_result"], "started");
        assert_eq!(value["healthy"], false);
        assert_eq!(value["last_start"], "2023-11-14T22:13:20Z");
    }

    #[test]
    fn a_clean_exit_is_not_counted_by_the_next_start_and_keeps_the_streak() {
        let mut s = LaunchState::default();
        s.record_start("1.1.20", t(0));
        s.record_failure();

        s.record_start("1.1.20", t(10));
        s.record_clean_exit(); // closed on purpose after the UI came up
        assert_eq!(s.last_result, LaunchResult::CleanExit);
        s.record_start("1.1.20", t(20));
        assert_eq!(s.consecutive_failures, 1, "neither counted nor forgiven");
    }

    #[test]
    fn a_clean_exit_does_not_overwrite_healthy_or_failed() {
        let mut healthy = LaunchState::default();
        healthy.record_start("1.1.20", t(0));
        healthy.record_healthy();
        healthy.record_clean_exit();
        assert_eq!(healthy.last_result, LaunchResult::Healthy);

        let mut failed = LaunchState::default();
        failed.record_start("1.1.20", t(0));
        failed.record_failure();
        failed.record_clean_exit();
        assert_eq!(failed.last_result, LaunchResult::Failed);
    }

    #[test]
    fn failure_detail_is_kept_trimmed_and_cleared_by_healthy_and_new_versions() {
        let mut s = LaunchState::default();
        s.record_start("1.1.20", t(0));
        s.record_failure_with("  panic at lib.rs:1: boom \n");
        assert_eq!(s.consecutive_failures, 1);
        assert_eq!(s.last_failure.as_deref(), Some("panic at lib.rs:1: boom"));

        s.record_failure_with("   ");
        assert_eq!(s.last_failure, None, "a blank detail records no text");

        s.record_failure_with(&"x".repeat(5_000));
        assert_eq!(
            s.last_failure.as_deref().map(|d| d.chars().count()),
            Some(400)
        );

        s.record_start("1.1.21", t(10));
        assert_eq!(s.last_failure, None);

        s.record_failure_with("again");
        s.record_start("1.1.21", t(20));
        s.record_healthy();
        assert_eq!(s.last_failure, None);
    }

    #[test]
    fn save_failure_is_an_error_not_a_panic() {
        let dir = tempfile::tempdir().unwrap();
        let blocker = dir.path().join("file");
        fs::write(&blocker, b"x").unwrap();
        // The parent "directory" is a regular file.
        assert!(LaunchState::default()
            .save(&blocker.join(LAUNCH_STATE_FILE))
            .is_err());
    }
}
