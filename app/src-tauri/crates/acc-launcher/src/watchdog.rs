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

/// Heartbeat silence after which a running app counts as hung and is killed (the app beats about
/// every 30 s, so this is ten missed beats).
pub const HEARTBEAT_STALL: Duration = Duration::from_secs(5 * 60);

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

/// One run's view of the heartbeat file.
pub struct HeartbeatWatch {
    /// `None`: nothing to watch, never stalls.
    path: Option<PathBuf>,
    last_modified: Option<SystemTime>,
    /// Clock time at which a change was last seen; `None` until the first one (watchdog off).
    last_beat: Option<Duration>,
}

impl HeartbeatWatch {
    /// Create this *before* spawning, so a beat written right after the start counts as a change.
    pub fn new(path: PathBuf) -> Self {
        Self {
            last_modified: modified(&path),
            path: Some(path),
            last_beat: None,
        }
    }

    /// A watch that never fires (no data directory to look in).
    pub fn disabled() -> Self {
        Self {
            path: None,
            last_modified: None,
            last_beat: None,
        }
    }

    /// Looks at the file at clock time `now`. `Some(silence)` when this run has beaten at least
    /// once and the last beat is more than [`HEARTBEAT_STALL`] ago.
    pub fn stalled(&mut self, now: Duration) -> Option<Duration> {
        let current = modified(self.path.as_deref()?);
        if current.is_some() && current != self.last_modified {
            self.last_modified = current;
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
        assert_eq!(watch.stalled(secs(10 + 300)), None, "exactly at the limit");

        beat(&path, 30); // a new beat resets the silence
        assert_eq!(watch.stalled(secs(320)), None);
        assert_eq!(watch.stalled(secs(620)), None);
        assert_eq!(watch.stalled(secs(621)), Some(secs(301)));
    }

    #[test]
    fn a_deleted_file_keeps_counting_from_the_last_beat() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("heartbeat");
        let mut watch = HeartbeatWatch::new(path.clone());
        beat(&path, 0);
        assert_eq!(watch.stalled(secs(0)), None);
        fs::remove_file(&path).unwrap();
        assert_eq!(watch.stalled(secs(301)), Some(secs(301)));
    }

    #[test]
    fn system_clock_moves_forward() {
        let clock = SystemClock::default();
        let a = clock.now();
        clock.sleep(Duration::from_millis(5));
        assert!(clock.now() >= a + Duration::from_millis(5));
    }
}
