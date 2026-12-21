//! Login guessing limits (spec §4.5).
//!
//! Per (client IP, role): 5 wrong answers in a row lock that pair for 5 minutes; every further
//! lockout doubles (10, 20, 40, then 60 minutes at most). After a lockout runs out the phone gets
//! 5 more tries. A correct answer, 24 hours without any attempt, `잠금 해제` on the PC or a new
//! password for the role start over. Lockouts are saved in `lockouts.json`, so restarting ACC2
//! does not reset them.
//!
//! Per role, across all IPs: more than 20 wrong answers within a minute slow every login for that
//! role down for 60 seconds (HTTP 429). Not saved.

use std::collections::{HashMap, VecDeque};
use std::net::IpAddr;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use chrono::{DateTime, Duration, Utc};
use serde::{Deserialize, Serialize};

use crate::clock::Clock;
use crate::files::{read_json_or_recover, write_json_atomic};
use crate::Role;

pub const LOCKOUTS_FILE: &str = "lockouts.json";
pub const ATTEMPTS: u32 = 5;
pub const FIRST_LOCKOUT_MINUTES: i64 = 5;
pub const LONGEST_LOCKOUT_MINUTES: i64 = 60;
pub const FORGET_AFTER_HOURS: i64 = 24;
pub const GLOBAL_FAILURES_PER_MINUTE: usize = 20;
pub const GLOBAL_SLOWDOWN_SECONDS: i64 = 60;
/// More distinct (IP, role) pairs than a store LAN has; the oldest goes first.
const MAX_ENTRIES: usize = 1024;

/// May this login be checked, and what the phone is told.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Attempt {
    /// 401 `{ error: "invalid", attemptsLeft }` after a wrong answer.
    Allowed { attempts_left: u32 },
    /// 423 `{ error: "locked", retryAfterSec }`.
    Locked { retry_after: Duration },
    /// 429 with `Retry-After`.
    Throttled { retry_after: Duration },
}

impl Attempt {
    /// Whole seconds, rounded up, for `retryAfterSec` and `Retry-After`.
    pub fn retry_after_secs(&self) -> Option<i64> {
        match self {
            Self::Allowed { .. } => None,
            Self::Locked { retry_after } | Self::Throttled { retry_after } => {
                Some((retry_after.num_milliseconds() + 999) / 1000)
            }
        }
    }
}

/// An active lockout, for the PC's list with `잠금 해제`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Lockout {
    pub ip: IpAddr,
    pub role: Role,
    pub until: DateTime<Utc>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Entry {
    ip: IpAddr,
    role: Role,
    /// Wrong answers since the last lockout or success.
    failures: u32,
    /// Lockouts so far; sets the next one's length.
    lockouts: u32,
    locked_until: Option<DateTime<Utc>>,
    last_attempt: DateTime<Utc>,
}

pub struct RateLimiter {
    path: PathBuf,
    entries: HashMap<(IpAddr, Role), Entry>,
    recent_failures: HashMap<Role, VecDeque<DateTime<Utc>>>,
    slowed_until: HashMap<Role, DateTime<Utc>>,
    clock: Arc<dyn Clock>,
}

impl RateLimiter {
    pub fn open(dir: &Path, clock: Arc<dyn Clock>) -> Self {
        let path = dir.join(LOCKOUTS_FILE);
        let saved: Vec<Entry> = read_json_or_recover(&path).unwrap_or_default();
        let mut limiter = Self {
            path,
            entries: saved
                .into_iter()
                .map(|entry| ((entry.ip, entry.role), entry))
                .collect(),
            recent_failures: HashMap::new(),
            slowed_until: HashMap::new(),
            clock,
        };
        let now = limiter.clock.now();
        limiter.entries.retain(|_, entry| !forgotten(entry, now));
        limiter
    }

    /// Before checking a password.
    pub fn check(&mut self, ip: IpAddr, role: Role) -> Attempt {
        let now = self.clock.now();
        if let Some(until) = self.slowed_until.get(&role).filter(|until| **until > now) {
            return Attempt::Throttled {
                retry_after: *until - now,
            };
        }
        let key = (ip, role);
        if self
            .entries
            .get(&key)
            .is_some_and(|entry| forgotten(entry, now))
        {
            self.entries.remove(&key);
            self.save();
        }
        match self.entries.get(&key) {
            Some(Entry {
                locked_until: Some(until),
                ..
            }) if *until > now => Attempt::Locked {
                retry_after: *until - now,
            },
            Some(entry) => Attempt::Allowed {
                attempts_left: ATTEMPTS.saturating_sub(entry.failures),
            },
            None => Attempt::Allowed {
                attempts_left: ATTEMPTS,
            },
        }
    }

    /// After a wrong (or unset-role) answer: `Locked` when this was the last try.
    pub fn record_failure(&mut self, ip: IpAddr, role: Role) -> Attempt {
        let now = self.clock.now();
        self.note_global_failure(role, now);

        let entry = self.entries.entry((ip, role)).or_insert(Entry {
            ip,
            role,
            failures: 0,
            lockouts: 0,
            locked_until: None,
            last_attempt: now,
        });
        if forgotten(entry, now) {
            entry.lockouts = 0;
            entry.failures = 0;
        }
        if entry.locked_until.is_some_and(|until| until <= now) {
            entry.locked_until = None;
        }
        entry.last_attempt = now;
        entry.failures += 1;
        let attempt = if entry.failures >= ATTEMPTS {
            let minutes =
                (FIRST_LOCKOUT_MINUTES << entry.lockouts.min(8)).min(LONGEST_LOCKOUT_MINUTES);
            let retry_after = Duration::minutes(minutes);
            entry.locked_until = Some(now + retry_after);
            entry.lockouts += 1;
            entry.failures = 0;
            Attempt::Locked { retry_after }
        } else {
            Attempt::Allowed {
                attempts_left: ATTEMPTS - entry.failures,
            }
        };
        self.trim();
        self.save();
        attempt
    }

    pub fn record_success(&mut self, ip: IpAddr, role: Role) {
        if self.entries.remove(&(ip, role)).is_some() {
            self.save();
        }
    }

    /// `잠금 해제` on the PC. `true` when there was something to clear.
    pub fn clear(&mut self, ip: IpAddr, role: Role) -> bool {
        let cleared = self.entries.remove(&(ip, role)).is_some();
        if cleared {
            self.save();
        }
        cleared
    }

    /// A new password for `role` starts every phone over.
    pub fn clear_role(&mut self, role: Role) {
        let before = self.entries.len();
        self.entries.retain(|(_, r), _| *r != role);
        self.recent_failures.remove(&role);
        self.slowed_until.remove(&role);
        if self.entries.len() != before {
            self.save();
        }
    }

    /// Lockouts still running, soonest to end first.
    pub fn lockouts(&self) -> Vec<Lockout> {
        let now = self.clock.now();
        let mut active: Vec<Lockout> = self
            .entries
            .values()
            .filter_map(|entry| {
                let until = entry.locked_until.filter(|until| *until > now)?;
                Some(Lockout {
                    ip: entry.ip,
                    role: entry.role,
                    until,
                })
            })
            .collect();
        active.sort_by_key(|lockout| (lockout.until, lockout.ip, lockout.role));
        active
    }

    fn note_global_failure(&mut self, role: Role, now: DateTime<Utc>) {
        let window = self.recent_failures.entry(role).or_default();
        window.push_back(now);
        while window
            .front()
            .is_some_and(|at| now - *at >= Duration::minutes(1))
        {
            window.pop_front();
        }
        if window.len() > GLOBAL_FAILURES_PER_MINUTE {
            self.slowed_until
                .insert(role, now + Duration::seconds(GLOBAL_SLOWDOWN_SECONDS));
        }
    }

    fn trim(&mut self) {
        while self.entries.len() > MAX_ENTRIES {
            // Phones that are not locked out go first.
            let oldest = self
                .entries
                .iter()
                .min_by_key(|(_, entry)| (entry.locked_until.is_some(), entry.last_attempt))
                .map(|(key, _)| *key);
            match oldest {
                Some(key) => self.entries.remove(&key),
                None => break,
            };
        }
    }

    fn save(&self) {
        let mut entries: Vec<&Entry> = self.entries.values().collect();
        entries.sort_by_key(|entry| (entry.ip, entry.role));
        if let Err(error) = write_json_atomic(&self.path, &entries) {
            tracing::warn!(%error, "lan-web: could not save lockouts");
        }
    }
}

/// 24 hours without an attempt, and not locked right now.
fn forgotten(entry: &Entry, now: DateTime<Utc>) -> bool {
    entry.locked_until.is_none_or(|until| until <= now)
        && now - entry.last_attempt >= Duration::hours(FORGET_AFTER_HOURS)
}

#[cfg(test)]
mod tests {
    use chrono::TimeZone;

    use super::*;
    use crate::clock::ManualClock;

    const PHONE: IpAddr = IpAddr::V4(std::net::Ipv4Addr::new(192, 168, 0, 77));
    const OTHER: IpAddr = IpAddr::V4(std::net::Ipv4Addr::new(192, 168, 0, 78));

    fn rig(dir: &Path) -> (Arc<ManualClock>, RateLimiter) {
        let clock = Arc::new(ManualClock::new(
            Utc.with_ymd_and_hms(2026, 12, 21, 1, 0, 0).unwrap(),
        ));
        let limiter = RateLimiter::open(dir, clock.clone());
        (clock, limiter)
    }

    fn fail_until_locked(limiter: &mut RateLimiter, ip: IpAddr, role: Role) -> Attempt {
        for left in (1..ATTEMPTS).rev() {
            assert_eq!(
                limiter.record_failure(ip, role),
                Attempt::Allowed {
                    attempts_left: left
                }
            );
        }
        limiter.record_failure(ip, role)
    }

    fn locked(minutes: i64) -> Attempt {
        Attempt::Locked {
            retry_after: Duration::minutes(minutes),
        }
    }

    #[test]
    fn five_wrong_answers_lock_for_five_minutes() {
        let dir = tempfile::tempdir().unwrap();
        let (clock, mut limiter) = rig(dir.path());
        assert_eq!(
            limiter.check(PHONE, Role::Staff),
            Attempt::Allowed { attempts_left: 5 }
        );
        assert_eq!(
            fail_until_locked(&mut limiter, PHONE, Role::Staff),
            locked(5)
        );
        assert_eq!(limiter.check(PHONE, Role::Staff), locked(5));
        assert_eq!(locked(5).retry_after_secs(), Some(300));

        // Only that phone, only that role.
        assert_eq!(
            limiter.check(OTHER, Role::Staff),
            Attempt::Allowed { attempts_left: 5 }
        );
        assert_eq!(
            limiter.check(PHONE, Role::Admin),
            Attempt::Allowed { attempts_left: 5 }
        );

        clock.advance(Duration::minutes(4) + Duration::seconds(59) + Duration::milliseconds(500));
        let still = limiter.check(PHONE, Role::Staff);
        assert_eq!(still.retry_after_secs(), Some(1));
        clock.advance(Duration::milliseconds(500));
        assert_eq!(
            limiter.check(PHONE, Role::Staff),
            Attempt::Allowed { attempts_left: 5 }
        );
    }

    #[test]
    fn each_further_lockout_doubles_up_to_an_hour() {
        let dir = tempfile::tempdir().unwrap();
        let (clock, mut limiter) = rig(dir.path());
        for minutes in [5, 10, 20, 40, 60, 60] {
            assert_eq!(
                fail_until_locked(&mut limiter, PHONE, Role::Admin),
                locked(minutes)
            );
            clock.advance(Duration::minutes(minutes));
        }
    }

    #[test]
    fn success_or_a_quiet_day_starts_over() {
        let dir = tempfile::tempdir().unwrap();
        let (clock, mut limiter) = rig(dir.path());
        fail_until_locked(&mut limiter, PHONE, Role::Staff);
        clock.advance(Duration::minutes(5));
        limiter.record_failure(PHONE, Role::Staff);
        limiter.record_success(PHONE, Role::Staff);
        assert_eq!(
            limiter.check(PHONE, Role::Staff),
            Attempt::Allowed { attempts_left: 5 }
        );
        // After a success the next lockout is the first one again.
        assert_eq!(
            fail_until_locked(&mut limiter, PHONE, Role::Staff),
            locked(5)
        );

        clock.advance(Duration::minutes(5));
        limiter.record_failure(PHONE, Role::Staff);
        clock.advance(Duration::hours(24));
        assert_eq!(
            limiter.check(PHONE, Role::Staff),
            Attempt::Allowed { attempts_left: 5 }
        );
        assert_eq!(
            fail_until_locked(&mut limiter, PHONE, Role::Staff),
            locked(5)
        );
    }

    #[test]
    fn lockouts_survive_a_restart() {
        let dir = tempfile::tempdir().unwrap();
        let (clock, mut limiter) = rig(dir.path());
        fail_until_locked(&mut limiter, PHONE, Role::Staff);
        limiter.record_failure(OTHER, Role::Admin);
        clock.advance(Duration::minutes(1));
        drop(limiter);

        let mut reopened = RateLimiter::open(dir.path(), clock.clone());
        assert_eq!(reopened.check(PHONE, Role::Staff), locked(4));
        assert_eq!(
            reopened.check(OTHER, Role::Admin),
            Attempt::Allowed { attempts_left: 4 }
        );
        assert_eq!(
            reopened.lockouts(),
            vec![Lockout {
                ip: PHONE,
                role: Role::Staff,
                until: clock.now() + Duration::minutes(4),
            }]
        );
        // The doubling is remembered too.
        clock.advance(Duration::minutes(4));
        assert_eq!(
            fail_until_locked(&mut reopened, PHONE, Role::Staff),
            locked(10)
        );

        // Entries quiet for a day are dropped on open.
        clock.advance(Duration::hours(25));
        let fresh = RateLimiter::open(dir.path(), clock.clone());
        assert!(fresh.entries.is_empty());
    }

    #[test]
    fn the_pc_can_clear_one_lockout_or_a_whole_role() {
        let dir = tempfile::tempdir().unwrap();
        let (_, mut limiter) = rig(dir.path());
        fail_until_locked(&mut limiter, PHONE, Role::Staff);
        fail_until_locked(&mut limiter, OTHER, Role::Staff);
        fail_until_locked(&mut limiter, PHONE, Role::Admin);
        assert_eq!(limiter.lockouts().len(), 3);

        assert!(limiter.clear(PHONE, Role::Staff));
        assert!(!limiter.clear(PHONE, Role::Staff));
        assert_eq!(
            limiter.check(PHONE, Role::Staff),
            Attempt::Allowed { attempts_left: 5 }
        );
        limiter.clear_role(Role::Staff);
        assert_eq!(limiter.lockouts().len(), 1);
        assert_eq!(limiter.lockouts()[0].role, Role::Admin);
        let saved = std::fs::read_to_string(dir.path().join(LOCKOUTS_FILE)).unwrap();
        assert!(!saved.contains("192.168.0.78"), "{saved}");
    }

    #[test]
    fn a_flood_from_many_addresses_slows_the_role_down() {
        let dir = tempfile::tempdir().unwrap();
        let (clock, mut limiter) = rig(dir.path());
        for last in 1..=GLOBAL_FAILURES_PER_MINUTE as u8 {
            limiter.record_failure(IpAddr::from([10, 0, 0, last]), Role::Admin);
            clock.advance(Duration::seconds(1));
        }
        assert!(matches!(
            limiter.check(PHONE, Role::Admin),
            Attempt::Allowed { .. }
        ));
        limiter.record_failure(IpAddr::from([10, 0, 1, 1]), Role::Admin);
        let throttled = limiter.check(PHONE, Role::Admin);
        assert_eq!(
            throttled,
            Attempt::Throttled {
                retry_after: Duration::seconds(60)
            }
        );
        assert!(matches!(
            limiter.check(PHONE, Role::Staff),
            Attempt::Allowed { .. }
        ));
        clock.advance(Duration::seconds(60));
        assert!(matches!(
            limiter.check(PHONE, Role::Admin),
            Attempt::Allowed { .. }
        ));
    }

    #[test]
    fn failures_spread_over_more_than_a_minute_do_not_slow_down() {
        let dir = tempfile::tempdir().unwrap();
        let (clock, mut limiter) = rig(dir.path());
        for last in 1..=40u8 {
            limiter.record_failure(IpAddr::from([10, 0, 0, last]), Role::Staff);
            clock.advance(Duration::seconds(3));
        }
        assert!(matches!(
            limiter.check(PHONE, Role::Staff),
            Attempt::Allowed { .. }
        ));
    }

    #[test]
    fn the_table_stays_bounded() {
        let dir = tempfile::tempdir().unwrap();
        let (clock, mut limiter) = rig(dir.path());
        for n in 0..(MAX_ENTRIES as u32 + 10) {
            limiter.record_failure(IpAddr::from(n.to_be_bytes()), Role::Staff);
            // Keep the global slow-down out of the picture.
            clock.advance(Duration::seconds(4));
        }
        assert_eq!(limiter.entries.len(), MAX_ENTRIES);
    }
}
