//! Time and the hang watchdog. Both take a [`Clock`] so tests run minutes of watching in
//! milliseconds.
//!
//! The watchdog follows `<data_dir>/heartbeat` (`acc_update::launch_state::HEARTBEAT_FILE`). It
//! does not compare the file's time with the clock; it notes *when, by the clock, the
//! modification time last changed*. So it is armed only once a run has touched the file: a run of
//! an app that never writes it (every version so far), or a file left over from an earlier run,
//! never gets the app killed.

use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant, SystemTime};

/// How often the launcher looks at the child and the heartbeat while the app runs.
pub const WATCH_POLL: Duration = Duration::from_secs(1);

/// Heartbeat silence after which a running app counts as hung and is killed; defined next to the
/// app's beat interval so the two cannot drift.
pub use acc_update::launch_state::HEARTBEAT_STALL;

pub trait Clock {
    /// Monotonic time since an arbitrary origin.
    fn now(&self) -> Duration;
    fn sleep(&self, duration: Duration);
}

/// The real clock.
pub struct SystemClock(Instant);

impl Default for SystemClock {
    fn default() -> Self {
        Self(Instant::now())
    }
}

impl Clock for SystemClock {
    fn now(&self) -> Duration {
        self.0.elapsed()
    }

    fn sleep(&self, duration: Duration) {
        std::thread::sleep(duration);
    }
}

/// A gap this long between two looks means the launcher itself was not running (the PC slept):
/// the app could not beat either, so the silence starts again from the wake-up.
pub const SUSPEND_GAP: Duration = Duration::from_secs(60);

/// One run's view of the heartbeat file.
pub struct HeartbeatWatch {
    /// `None`: nothing to watch, never stalls.
    path: Option<PathBuf>,
    last_modified: Option<SystemTime>,
    /// Clock time at which a change was last seen; `None` until the first one (watchdog off).
    last_beat: Option<Duration>,
    /// Clock time of the previous [`Self::stalled`] call.
    last_look: Option<Duration>,
}

impl HeartbeatWatch {
    /// Create this *before* spawning, so a beat written right after the start counts as a change.
    pub fn new(path: PathBuf) -> Self {
        Self {
            last_modified: modified(&path),
            path: Some(path),
            last_beat: None,
            last_look: None,
        }
    }

    /// A watch that never fires (no data directory to look in).
    pub fn disabled() -> Self {
        Self {
            path: None,
            last_modified: None,
            last_beat: None,
            last_look: None,
        }
    }

    /// Looks at the file at clock time `now`. `Some(silence)` when this run has beaten at least
    /// once and the last beat is more than [`HEARTBEAT_STALL`] ago. A look more than
    /// [`SUSPEND_GAP`] after the previous one counts as a beat.
    pub fn stalled(&mut self, now: Duration) -> Option<Duration> {
        let current = modified(self.path.as_deref()?);
        let woke_up = self
            .last_look
            .replace(now)
            .is_some_and(|before| now.saturating_sub(before) > SUSPEND_GAP);
        if current.is_some() && current != self.last_modified {
            self.last_modified = current;
            self.last_beat = Some(now);
        } else if woke_up && self.last_beat.is_some() {
            self.last_beat = Some(now);
        }
        let silence = now.saturating_sub(self.last_beat?);
        (silence > HEARTBEAT_STALL).then_some(silence)
    }
}

fn modified(path: &Path) -> Option<SystemTime> {
    fs::metadata(path).and_then(|m| m.modified()).ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs::File;

    fn secs(s: u64) -> Duration {
        Duration::from_secs(s)
    }

    /// Writes the file with an explicit modification time, so the test does not depend on the
    /// file system's timestamp resolution.
    fn beat(path: &Path, at_secs: u64) {
        let file = File::create(path).unwrap();
        file.set_modified(SystemTime::UNIX_EPOCH + secs(1_700_000_000 + at_secs))
            .unwrap();
    }

    /// Looks every second after `from` up to `to`, like the launcher's poll; every look before
    /// `to` must be quiet. Returns the look at `to`.
    fn look_until(watch: &mut HeartbeatWatch, from: u64, to: u64) -> Option<Duration> {
        for t in from + 1..to {
            assert_eq!(watch.stalled(secs(t)), None, "t={t}");
        }
        watch.stalled(secs(to))
    }

    #[test]
    fn no_file_never_stalls() {
        let dir = tempfile::tempdir().unwrap();
        let mut watch = HeartbeatWatch::new(dir.path().join("heartbeat"));
        for t in [0, 60, 3_600, 86_400] {
            assert_eq!(watch.stalled(secs(t)), None);
        }
    }

    #[test]
    fn disabled_never_stalls() {
        let mut watch = HeartbeatWatch::disabled();
        assert_eq!(watch.stalled(secs(86_400)), None);
    }

    #[test]
    fn a_file_left_from_before_the_run_does_not_arm_the_watchdog() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("heartbeat");
        beat(&path, 0);
        let mut watch = HeartbeatWatch::new(path);
        assert_eq!(watch.stalled(secs(0)), None);
        assert_eq!(watch.stalled(secs(86_400)), None);
    }

    #[test]
    fn stalls_only_after_the_limit_since_the_last_change() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("heartbeat");
        let mut watch = HeartbeatWatch::new(path.clone());

        beat(&path, 0);
        assert_eq!(watch.stalled(secs(10)), None, "first beat seen at t=10");
        assert_eq!(
            look_until(&mut watch, 10, 10 + 300),
            None,
            "exactly at the limit"
        );

        beat(&path, 30); // a new beat resets the silence
        assert_eq!(watch.stalled(secs(311)), None);
        assert_eq!(look_until(&mut watch, 311, 611), None);
        assert_eq!(watch.stalled(secs(612)), Some(secs(301)));
    }

    #[test]
    fn a_deleted_file_keeps_counting_from_the_last_beat() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("heartbeat");
        let mut watch = HeartbeatWatch::new(path.clone());
        beat(&path, 0);
        assert_eq!(watch.stalled(secs(0)), None);
        fs::remove_file(&path).unwrap();
        assert_eq!(look_until(&mut watch, 0, 301), Some(secs(301)));
    }

    #[test]
    fn a_long_gap_between_looks_is_a_suspend_not_a_hang() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("heartbeat");
        let mut watch = HeartbeatWatch::new(path.clone());
        beat(&path, 0);
        assert_eq!(watch.stalled(secs(0)), None);
        assert_eq!(watch.stalled(secs(1)), None);

        // The PC slept for an hour: no kill on wake-up, the silence counts from there.
        assert_eq!(watch.stalled(secs(3_601)), None);
        assert_eq!(look_until(&mut watch, 3_601, 3_901), None);
        assert_eq!(watch.stalled(secs(3_902)), Some(secs(301)));

        // Before the first beat a gap arms nothing.
        let mut idle = HeartbeatWatch::new(dir.path().join("never"));
        assert_eq!(idle.stalled(secs(0)), None);
        assert_eq!(idle.stalled(secs(86_400)), None);
    }

    #[test]
    fn system_clock_moves_forward() {
        let clock = SystemClock::default();
        let a = clock.now();
        clock.sleep(Duration::from_millis(5));
        assert!(clock.now() >= a + Duration::from_millis(5));
    }
}
