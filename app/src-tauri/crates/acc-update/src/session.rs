//! One process's view of `launch-state.json`: start, healthy, failed, exited.
//!
//! [`crate::launch_state::LaunchState`] is the record; this is the small state machine that drives
//! it for the running app, with no clock and no threads of its own (the caller passes `alive`), so
//! the rules below are tested without sleeping.
//!
//! **Healthy rule:** a launch is healthy once the frontend has reported ready *and* the process has
//! lived [`HEALTHY_AFTER`]. Neither alone is enough: a white screen never reports ready, and a
//! crash a few seconds after the UI came up never reaches 60 s.
//!
//! A session writes the record at most three times: at the start, once when the outcome is known
//! (healthy, panic, or clean exit), and never again — after an outcome, later events are ignored.
//! In particular a panic after the launch was declared healthy is a bug to fix with an update, not
//! a failed launch, so it does not feed the crash counter.

use std::path::PathBuf;
use std::time::Duration;

use chrono::{DateTime, Utc};

use crate::launch_state::LaunchState;

/// How long the process must have lived (with the frontend ready) to count as healthy.
pub const HEALTHY_AFTER: Duration = Duration::from_secs(60);

/// The healthy rule, as a function: frontend ready AND alive for [`HEALTHY_AFTER`].
pub fn is_healthy(frontend_ready: bool, alive: Duration) -> bool {
    frontend_ready && alive >= HEALTHY_AFTER
}

/// How much longer a process that has lived `alive` must run before it can be healthy.
pub fn healthy_delay(alive: Duration) -> Duration {
    HEALTHY_AFTER.saturating_sub(alive)
}

#[derive(Debug)]
pub struct LaunchSession {
    path: PathBuf,
    state: LaunchState,
    frontend_ready: bool,
    /// An outcome (healthy, failed, clean exit) has been recorded; nothing more is written.
    settled: bool,
    save_error: Option<String>,
}

impl LaunchSession {
    /// Loads the record (a missing or damaged file is an empty one), registers a start of
    /// `version` at `now`, and saves. A failed save is kept in [`Self::take_save_error`], not
    /// raised: not being able to write the record must never stop the app from starting.
    pub fn begin(path: PathBuf, version: &str, now: DateTime<Utc>) -> Self {
        let mut state = LaunchState::load(&path);
        state.record_start(version, now);
        let mut session = Self {
            path,
            state,
            frontend_ready: false,
            settled: false,
            save_error: None,
        };
        session.persist();
        session
    }

    pub fn state(&self) -> &LaunchState {
        &self.state
    }

    pub fn is_frontend_ready(&self) -> bool {
        self.frontend_ready
    }

    pub fn is_healthy(&self) -> bool {
        self.state.healthy
    }

    /// An outcome has been recorded; the session will not write again, so a watcher can stop.
    pub fn is_settled(&self) -> bool {
        self.settled
    }

    /// The frontend reports it is up. `true` the first time only (a page reload calls again).
    pub fn frontend_ready(&mut self) -> bool {
        !std::mem::replace(&mut self.frontend_ready, true)
    }

    /// Call with the process age whenever it is worth checking. Becomes healthy (and saves) when
    /// [`is_healthy`] says so; `true` exactly on that transition.
    pub fn tick(&mut self, alive: Duration) -> bool {
        if self.settled || !is_healthy(self.frontend_ready, alive) {
            return false;
        }
        self.state.record_healthy();
        self.settled = true;
        self.persist();
        true
    }

    /// A panic happened. The first one before an outcome counts as this launch's failure (with
    /// `detail` for the recovery page); later ones, and any after the launch was healthy, do not.
    pub fn record_panic(&mut self, detail: &str) -> bool {
        if self.settled {
            return false;
        }
        self.state.record_failure_with(detail);
        self.settled = true;
        self.persist();
        true
    }

    /// The process is exiting normally. If the UI had come up, the launch is not mistaken for a
    /// crash by the next start; if it had not, the record is left as `started` and *is* counted,
    /// because closing a window that never showed anything is what a user does about a white screen.
    pub fn record_exit(&mut self) -> bool {
        if self.settled || !self.frontend_ready {
            return false;
        }
        self.state.record_clean_exit();
        self.settled = true;
        self.persist();
        true
    }

    /// The error of the most recent failed save, once.
    pub fn take_save_error(&mut self) -> Option<String> {
        self.save_error.take()
    }

    fn persist(&mut self) {
        self.save_error = self.state.save(&self.path).err().map(|e| e.to_string());
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::launch_state::{LaunchResult, LAUNCH_STATE_FILE};

    fn t(secs: i64) -> DateTime<Utc> {
        DateTime::from_timestamp(1_700_000_000 + secs, 0).unwrap()
    }

    fn secs(s: u64) -> Duration {
        Duration::from_secs(s)
    }

    fn path(dir: &tempfile::TempDir) -> PathBuf {
        dir.path().join(LAUNCH_STATE_FILE)
    }

    fn on_disk(dir: &tempfile::TempDir) -> LaunchState {
        LaunchState::load(&path(dir))
    }

    #[test]
    fn the_healthy_rule_needs_both_conditions() {
        assert!(!is_healthy(false, secs(10_000)), "alive but never ready");
        assert!(!is_healthy(true, secs(59)), "ready but too young");
        assert!(is_healthy(true, secs(60)));
        assert!(is_healthy(true, secs(61)));
        assert_eq!(HEALTHY_AFTER, secs(60));
    }

    #[test]
    fn healthy_delay_counts_down_to_zero() {
        assert_eq!(healthy_delay(secs(0)), secs(60));
        assert_eq!(healthy_delay(secs(45)), secs(15));
        assert_eq!(healthy_delay(secs(60)), Duration::ZERO);
        assert_eq!(healthy_delay(secs(600)), Duration::ZERO);
    }

    #[test]
    fn begin_records_the_start_on_disk_immediately() {
        let dir = tempfile::tempdir().unwrap();
        let s = LaunchSession::begin(path(&dir), "1.1.20", t(0));
        assert_eq!(s.state().last_result, LaunchResult::Started);
        let disk = on_disk(&dir);
        assert_eq!(disk.version, "1.1.20");
        assert_eq!(disk.last_result, LaunchResult::Started);
    }

    #[test]
    fn frontend_ready_alone_does_not_make_the_launch_healthy() {
        let dir = tempfile::tempdir().unwrap();
        let mut s = LaunchSession::begin(path(&dir), "1.1.20", t(0));
        assert!(s.frontend_ready());
        assert!(!s.tick(secs(5)));
        assert!(!s.is_healthy());
        assert_eq!(on_disk(&dir).last_result, LaunchResult::Started);
    }

    #[test]
    fn ticking_before_the_frontend_is_ready_never_becomes_healthy() {
        let dir = tempfile::tempdir().unwrap();
        let mut s = LaunchSession::begin(path(&dir), "1.1.20", t(0));
        assert!(!s.tick(secs(3_600)));
        assert!(!s.is_healthy());
    }

    #[test]
    fn ready_then_sixty_seconds_is_healthy_and_clears_the_streak() {
        let dir = tempfile::tempdir().unwrap();
        // Two earlier failures of this version.
        for n in 0..2 {
            let mut s = LaunchSession::begin(path(&dir), "1.1.20", t(n));
            s.record_panic("boom");
        }
        assert_eq!(on_disk(&dir).consecutive_failures, 2);

        let mut s = LaunchSession::begin(path(&dir), "1.1.20", t(10));
        assert!(s.frontend_ready());
        assert!(!s.tick(secs(59)));
        assert!(s.tick(secs(60)), "transition reported once");
        assert!(!s.tick(secs(61)), "and only once");

        let disk = on_disk(&dir);
        assert!(disk.healthy);
        assert_eq!(disk.consecutive_failures, 0);
        assert_eq!(disk.last_result, LaunchResult::Healthy);
        assert_eq!(disk.last_failure, None);
    }

    #[test]
    fn settled_follows_every_outcome() {
        let dir = tempfile::tempdir().unwrap();
        let mut healthy = LaunchSession::begin(path(&dir), "1.1.20", t(0));
        assert!(!healthy.is_settled());
        healthy.frontend_ready();
        healthy.tick(secs(60));
        assert!(healthy.is_settled());

        let mut panicked = LaunchSession::begin(path(&dir), "1.1.21", t(1));
        panicked.record_panic("boom");
        assert!(panicked.is_settled());

        let mut exited = LaunchSession::begin(path(&dir), "1.1.22", t(2));
        exited.frontend_ready();
        exited.record_exit();
        assert!(exited.is_settled());
    }

    #[test]
    fn frontend_ready_reports_first_call_only() {
        let dir = tempfile::tempdir().unwrap();
        let mut s = LaunchSession::begin(path(&dir), "1.1.20", t(0));
        assert!(!s.is_frontend_ready());
        assert!(s.frontend_ready());
        assert!(!s.frontend_ready());
        assert!(s.is_frontend_ready());
    }

    #[test]
    fn a_panic_before_healthy_counts_once_and_keeps_its_message() {
        let dir = tempfile::tempdir().unwrap();
        let mut s = LaunchSession::begin(path(&dir), "1.1.20", t(0));
        assert!(s.record_panic("panic at lib.rs:1: first"));
        assert!(!s.record_panic("panic at lib.rs:2: second"));

        let disk = on_disk(&dir);
        assert_eq!(disk.consecutive_failures, 1);
        assert_eq!(disk.last_result, LaunchResult::Failed);
        assert_eq!(
            disk.last_failure.as_deref(),
            Some("panic at lib.rs:1: first")
        );
    }

    #[test]
    fn a_panic_after_the_launch_was_healthy_is_not_a_failed_launch() {
        let dir = tempfile::tempdir().unwrap();
        let mut s = LaunchSession::begin(path(&dir), "1.1.20", t(0));
        s.frontend_ready();
        assert!(s.tick(secs(60)));
        assert!(!s.record_panic("a command panicked an hour in"));

        let disk = on_disk(&dir);
        assert!(disk.healthy);
        assert_eq!(disk.consecutive_failures, 0);
    }

    #[test]
    fn two_panicking_launches_in_a_row_reach_safe_mode_on_the_third_start() {
        let dir = tempfile::tempdir().unwrap();
        for n in 0..2 {
            let mut s = LaunchSession::begin(path(&dir), "1.1.20", t(n));
            assert!(!s.state().should_enter_safe_mode("1.1.20"));
            s.record_panic("boom");
        }
        let third = LaunchSession::begin(path(&dir), "1.1.20", t(2));
        assert!(third.state().should_enter_safe_mode("1.1.20"));
    }

    #[test]
    fn silent_deaths_are_counted_by_the_next_start() {
        let dir = tempfile::tempdir().unwrap();
        LaunchSession::begin(path(&dir), "1.1.20", t(0)); // killed, nothing recorded
        LaunchSession::begin(path(&dir), "1.1.20", t(1)); // killed again
        let third = LaunchSession::begin(path(&dir), "1.1.20", t(2));
        assert!(third.state().should_enter_safe_mode("1.1.20"));
    }

    #[test]
    fn a_short_session_that_showed_the_ui_and_exited_cleanly_is_not_a_crash() {
        let dir = tempfile::tempdir().unwrap();
        for n in 0..5 {
            let mut s = LaunchSession::begin(path(&dir), "1.1.20", t(n));
            s.frontend_ready();
            assert!(s.record_exit());
        }
        let next = LaunchSession::begin(path(&dir), "1.1.20", t(5));
        assert_eq!(next.state().consecutive_failures, 0);
        assert!(!next.state().should_enter_safe_mode("1.1.20"));
    }

    #[test]
    fn closing_a_window_that_never_reported_ready_still_counts() {
        let dir = tempfile::tempdir().unwrap();
        let mut a = LaunchSession::begin(path(&dir), "1.1.20", t(0));
        assert!(!a.record_exit());
        let mut b = LaunchSession::begin(path(&dir), "1.1.20", t(1));
        assert!(!b.record_exit());
        let c = LaunchSession::begin(path(&dir), "1.1.20", t(2));
        assert!(c.state().should_enter_safe_mode("1.1.20"));
    }

    #[test]
    fn exit_after_an_outcome_changes_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let mut s = LaunchSession::begin(path(&dir), "1.1.20", t(0));
        s.frontend_ready();
        s.tick(secs(60));
        assert!(!s.record_exit());
        assert_eq!(on_disk(&dir).last_result, LaunchResult::Healthy);
    }

    #[test]
    fn an_unwritable_state_file_is_reported_not_fatal() {
        let dir = tempfile::tempdir().unwrap();
        let blocker = dir.path().join("file");
        std::fs::write(&blocker, b"x").unwrap();
        let mut s = LaunchSession::begin(blocker.join(LAUNCH_STATE_FILE), "1.1.20", t(0));
        assert!(s.take_save_error().is_some());
        assert!(s.take_save_error().is_none(), "reported once");
        // The in-memory machine keeps working.
        s.frontend_ready();
        assert!(s.tick(secs(60)));
    }

    #[test]
    fn a_damaged_state_file_starts_fresh() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(path(&dir), b"{ not json").unwrap();
        let s = LaunchSession::begin(path(&dir), "1.1.20", t(0));
        assert_eq!(s.state().consecutive_failures, 0);
        assert_eq!(on_disk(&dir).version, "1.1.20", "and the file is repaired");
    }
}
