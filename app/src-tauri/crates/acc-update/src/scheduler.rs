//! When to check for updates, and when it is safe to restart the app.
//!
//! Pure: every function takes its inputs as parameters (durations, flags), so the app's background
//! task is a thin loop around [`CheckSchedule`] and [`relaunch_gate`], and the numbers below are
//! pinned by tests rather than buried in glue.

use std::time::Duration;

use serde::{Deserialize, Serialize};

/// Wait this long after start before the first check, so the check never competes with startup.
pub const INITIAL_DELAY: Duration = Duration::from_secs(10);

/// Time between checks while they succeed.
pub const CHECK_INTERVAL: Duration = Duration::from_secs(4 * 60 * 60);

/// First retry delay after a failed check; it doubles per further failure up to [`CHECK_INTERVAL`].
pub const BACKOFF_BASE: Duration = Duration::from_secs(5 * 60);

/// How often an install that is waiting for the app to become idle looks again.
pub const RELAUNCH_RECHECK: Duration = Duration::from_secs(30);

/// Delay between two automatic checks.
///
/// After `n` failures in a row it is `BACKOFF_BASE * 2^(n-1)` (5, 10, 20, 40 ... minutes), never
/// more than [`CHECK_INTERVAL`]: a PC that cannot reach the update host retries sooner than a
/// healthy one would check, but never hammers it.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct CheckSchedule {
    consecutive_failures: u32,
}

impl CheckSchedule {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn initial_delay(&self) -> Duration {
        INITIAL_DELAY
    }

    pub fn consecutive_failures(&self) -> u32 {
        self.consecutive_failures
    }

    pub fn record_success(&mut self) {
        self.consecutive_failures = 0;
    }

    pub fn record_failure(&mut self) {
        self.consecutive_failures = self.consecutive_failures.saturating_add(1);
    }

    /// How long to sleep before the next automatic check.
    pub fn next_delay(&self) -> Duration {
        if self.consecutive_failures == 0 {
            return CHECK_INTERVAL;
        }
        // 2^16 already exceeds the cap many times over; clamping the exponent keeps the shift in range.
        let doublings = (self.consecutive_failures - 1).min(16);
        BACKOFF_BASE
            .saturating_mul(1u32 << doublings)
            .min(CHECK_INTERVAL)
    }
}

/// Why an install must not restart the app right now.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum BusyReason {
    /// A motion file is being pulled from or pushed to a device.
    MotionTransfer,
    /// An operator has unlocked a relay; the window is short but a restart would end it mid-use.
    RelayUnlock,
}

/// What the app is doing that a restart would interrupt. The app fills it in from its own state;
/// anything new that must not be interrupted is one more field here and one more [`BusyReason`].
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct BusyInput {
    pub motion_transfer_active: bool,
    pub relay_unlock_active: bool,
}

impl BusyInput {
    pub fn reasons(&self) -> Vec<BusyReason> {
        let mut reasons = Vec::new();
        if self.motion_transfer_active {
            reasons.push(BusyReason::MotionTransfer);
        }
        if self.relay_unlock_active {
            reasons.push(BusyReason::RelayUnlock);
        }
        reasons
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RelaunchGate {
    /// Nothing in flight: install and restart.
    Go,
    /// Wait and ask again after [`RELAUNCH_RECHECK`].
    Wait(Vec<BusyReason>),
}

/// The single rule for "may the app restart now". It applies to every install, forced or not: a
/// forced update changes *which* updates install without asking, never whether a transfer in
/// flight may be cut off.
pub fn relaunch_gate(input: BusyInput) -> RelaunchGate {
    let reasons = input.reasons();
    if reasons.is_empty() {
        RelaunchGate::Go
    } else {
        RelaunchGate::Wait(reasons)
    }
}

/// Keeps download progress events from flooding the UI: a chunk arrives every few milliseconds, a
/// status update is only worth sending a few times a second.
#[derive(Debug, Clone, Copy)]
pub struct ProgressThrottle {
    min_interval: Duration,
    last_emit: Option<Duration>,
}

/// At most this often (the final chunk is always sent).
pub const PROGRESS_MIN_INTERVAL: Duration = Duration::from_millis(250);

impl Default for ProgressThrottle {
    fn default() -> Self {
        Self::new(PROGRESS_MIN_INTERVAL)
    }
}

impl ProgressThrottle {
    pub fn new(min_interval: Duration) -> Self {
        Self {
            min_interval,
            last_emit: None,
        }
    }

    /// `elapsed` is the time since the download started; `total` the announced length, if any.
    /// The first chunk and the one that completes a known total always pass.
    pub fn should_emit(&mut self, elapsed: Duration, downloaded: u64, total: Option<u64>) -> bool {
        let complete = total.is_some_and(|t| t > 0 && downloaded >= t);
        let due = match self.last_emit {
            None => true,
            Some(last) => elapsed.saturating_sub(last) >= self.min_interval,
        };
        if due || complete {
            self.last_emit = Some(elapsed);
            true
        } else {
            false
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mins(m: u64) -> Duration {
        Duration::from_secs(m * 60)
    }

    #[test]
    fn the_cadence_constants_are_the_specified_ones() {
        assert_eq!(INITIAL_DELAY, Duration::from_secs(10));
        assert_eq!(CHECK_INTERVAL, Duration::from_secs(4 * 3600));
        assert_eq!(CheckSchedule::new().initial_delay(), INITIAL_DELAY);
    }

    #[test]
    fn healthy_schedule_checks_every_four_hours() {
        let mut s = CheckSchedule::new();
        assert_eq!(s.next_delay(), CHECK_INTERVAL);
        s.record_success();
        assert_eq!(s.next_delay(), CHECK_INTERVAL);
    }

    #[test]
    fn failures_back_off_exponentially_up_to_the_regular_interval() {
        let mut s = CheckSchedule::new();
        let expected = [5, 10, 20, 40, 80, 160, 240, 240, 240];
        for (n, minutes) in expected.into_iter().enumerate() {
            s.record_failure();
            assert_eq!(s.consecutive_failures() as usize, n + 1);
            assert_eq!(s.next_delay(), mins(minutes), "after {} failure(s)", n + 1);
        }
    }

    #[test]
    fn a_success_ends_the_backoff() {
        let mut s = CheckSchedule::new();
        s.record_failure();
        s.record_failure();
        assert_eq!(s.next_delay(), mins(10));
        s.record_success();
        assert_eq!(s.consecutive_failures(), 0);
        assert_eq!(s.next_delay(), CHECK_INTERVAL);
    }

    #[test]
    fn backoff_never_overflows_or_exceeds_the_interval() {
        let mut s = CheckSchedule {
            consecutive_failures: u32::MAX,
        };
        assert_eq!(s.next_delay(), CHECK_INTERVAL);
        s.record_failure();
        assert_eq!(s.consecutive_failures(), u32::MAX);
        assert!(
            CheckSchedule {
                consecutive_failures: 17
            }
            .next_delay()
                <= CHECK_INTERVAL
        );
    }

    #[test]
    fn relaunch_is_allowed_only_when_nothing_is_in_flight() {
        assert_eq!(relaunch_gate(BusyInput::default()), RelaunchGate::Go);
        assert_eq!(
            relaunch_gate(BusyInput {
                motion_transfer_active: true,
                relay_unlock_active: false
            }),
            RelaunchGate::Wait(vec![BusyReason::MotionTransfer])
        );
        assert_eq!(
            relaunch_gate(BusyInput {
                motion_transfer_active: false,
                relay_unlock_active: true
            }),
            RelaunchGate::Wait(vec![BusyReason::RelayUnlock])
        );
        assert_eq!(
            relaunch_gate(BusyInput {
                motion_transfer_active: true,
                relay_unlock_active: true
            }),
            RelaunchGate::Wait(vec![BusyReason::MotionTransfer, BusyReason::RelayUnlock])
        );
    }

    #[test]
    fn busy_reasons_serialize_as_camel_case_strings() {
        assert_eq!(
            serde_json::to_string(&[BusyReason::MotionTransfer, BusyReason::RelayUnlock]).unwrap(),
            r#"["motionTransfer","relayUnlock"]"#
        );
    }

    #[test]
    fn progress_is_throttled_but_first_and_final_chunks_pass() {
        let mut t = ProgressThrottle::new(Duration::from_millis(250));
        let ms = Duration::from_millis;
        assert!(t.should_emit(ms(0), 10, Some(1000)), "first chunk");
        assert!(!t.should_emit(ms(100), 200, Some(1000)));
        assert!(!t.should_emit(ms(249), 300, Some(1000)));
        assert!(t.should_emit(ms(250), 400, Some(1000)));
        assert!(!t.should_emit(ms(300), 900, Some(1000)));
        assert!(t.should_emit(ms(310), 1000, Some(1000)), "completing chunk");
    }

    #[test]
    fn unknown_total_is_throttled_by_time_alone() {
        let mut t = ProgressThrottle::default();
        assert!(t.should_emit(Duration::ZERO, 1, None));
        assert!(!t.should_emit(Duration::from_millis(10), 1_000_000_000, None));
        assert!(t.should_emit(Duration::from_millis(300), 1_000_000_001, None));
    }

    #[test]
    fn a_zero_length_total_is_not_mistaken_for_complete() {
        let mut t = ProgressThrottle::default();
        assert!(t.should_emit(Duration::ZERO, 0, Some(0)));
        assert!(!t.should_emit(Duration::from_millis(1), 0, Some(0)));
    }
}
