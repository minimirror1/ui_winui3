//! Passwords, sessions, lockouts and the audit log behind one handle. It outlives a server run:
//! the PC sets passwords and ends sessions whether the server is up or not, and lockouts survive
//! a restart (`lockouts.json`).

use std::net::IpAddr;
use std::path::Path;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use argon2::Params;
use serde_json::json;
use tokio::sync::broadcast;

use crate::audit::{AuditEntry, AuditLog};
use crate::auth::password::{production_cost, SecretInfo, SetError, SetOutcome, Verification};
use crate::auth::ratelimit::Lockout;
use crate::auth::session::{Client, Lookup, Token};
use crate::clock::Clock;
use crate::{Attempt, PasswordStore, RateLimiter, Role, Session, SessionStore};

/// WebSocket close codes (spec §7.6).
pub mod close {
    pub const NORMAL: u16 = 1000;
    pub const TOO_SLOW: u16 = 1008;
    pub const SERVER_STOPPING: u16 = 4001;
    pub const SESSION_EXPIRED: u16 = 4401;
    pub const PASSWORD_CHANGED: u16 = 4403;
    pub const SESSION_ENDED: u16 = 4404;
    pub const TOO_MANY_CLIENTS: u16 = 4429;
}

/// What became of one login answer.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Guess {
    /// Locked out or slowed down; the answer was not looked at.
    Refused(Attempt),
    /// The session issued for it; `None` when there was no randomness for one.
    Valid(Option<(Token, Session)>),
    NotSet,
    /// Counted: `Allowed` with the tries left, or `Locked` when this was the last one.
    Wrong(Attempt),
}

/// Tells open WebSockets that their session is over.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Close {
    /// Public session ids.
    pub sessions: Vec<String>,
    pub code: u16,
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

#[cfg(test)]
type BeforeVerify = Box<dyn Fn(&str) + Send + Sync>;

pub struct Accounts {
    passwords: Mutex<PasswordStore>,
    sessions: Mutex<SessionStore>,
    limiter: Mutex<RateLimiter>,
    audit: Mutex<AuditLog>,
    closes: broadcast::Sender<Close>,
    /// Lets a test hold a login that passed the lockout check and is not judged yet.
    #[cfg(test)]
    before_verify: Option<BeforeVerify>,
}

impl Accounts {
    pub fn open(dir: &Path, clock: Arc<dyn Clock>) -> Self {
        Self::open_with_cost(dir, clock, production_cost())
    }

    /// Tests and the dev harness use a cheap Argon2 cost.
    pub fn open_with_cost(dir: &Path, clock: Arc<dyn Clock>, cost: Params) -> Self {
        Self {
            passwords: Mutex::new(PasswordStore::open_with_cost(dir, clock.clone(), cost)),
            sessions: Mutex::new(SessionStore::new(clock.clone())),
            limiter: Mutex::new(RateLimiter::open(dir, clock.clone())),
            audit: Mutex::new(AuditLog::open(dir, clock)),
            closes: broadcast::channel(64).0,
            #[cfg(test)]
            before_verify: None,
        }
    }

    pub fn audit(&self, entry: AuditEntry) {
        let event = entry.event.clone();
        if let Err(error) = lock(&self.audit).append(entry) {
            tracing::warn!(%error, event, "lan-web: audit line not written");
        }
    }

    pub fn audit_tail(&self, limit: usize) -> Vec<AuditEntry> {
        lock(&self.audit).tail(limit)
    }

    pub fn subscribe_closes(&self) -> broadcast::Receiver<Close> {
        self.closes.subscribe()
    }

    fn announce(&self, sessions: &[Session], code: u16) {
        if !sessions.is_empty() {
            let _ = self.closes.send(Close {
                sessions: sessions.iter().map(|s| s.id.clone()).collect(),
                code,
            });
        }
    }

    // ── Passwords (PC only) ──

    pub fn secret_info(&self, role: Role) -> Option<SecretInfo> {
        lock(&self.passwords).info(role)
    }

    /// Ends that role's sessions (`4403`) and forgets its lockouts.
    pub fn set_password(&self, role: Role, secret: &str) -> Result<SetOutcome, SetError> {
        let outcome = lock(&self.passwords).set(role, secret)?;
        self.after_password_change(role);
        Ok(outcome)
    }

    pub fn clear_password(&self, role: Role) -> std::io::Result<()> {
        lock(&self.passwords).clear(role)?;
        self.after_password_change(role);
        Ok(())
    }

    fn after_password_change(&self, role: Role) {
        let ended = lock(&self.sessions).end_role(role);
        self.announce(&ended, close::PASSWORD_CHANGED);
        lock(&self.limiter).clear_role(role);
        self.audit(AuditEntry::new("password_changed").role(role));
    }

    // ── Login ──

    /// One login answer: lockout check, verification, bookkeeping and the new session as a single
    /// step. The password lock is held throughout, so logins sent at once are judged one after
    /// another and none gets past a lockout the others are about to cause, and a password change
    /// cannot slip in between verifying the old secret and issuing its session. Answers are audited
    /// here, so they count even if the phone has hung up.
    ///
    /// Blocking (Argon2id): call from a blocking thread.
    pub fn guess(&self, client: Client, role: Role, secret: &str) -> Guess {
        let ip = client.ip;
        let passwords = lock(&self.passwords);
        match lock(&self.limiter).check(ip, role) {
            Attempt::Allowed { .. } => {}
            refused => return Guess::Refused(refused),
        }
        #[cfg(test)]
        if let Some(hook) = &self.before_verify {
            hook(secret);
        }
        match passwords.verify(role, secret) {
            Verification::Valid => {
                lock(&self.limiter).record_success(ip, role);
                let issued = self.create_session(role, client);
                if let Some((_, session)) = &issued {
                    self.audit(AuditEntry::new("login_ok").session(session));
                }
                Guess::Valid(issued)
            }
            Verification::NotSet => Guess::NotSet,
            Verification::Invalid => {
                let after = lock(&self.limiter).record_failure(ip, role);
                let (event, detail) = match after {
                    Attempt::Allowed { attempts_left } => {
                        ("login_fail", json!({ "attemptsLeft": attempts_left }))
                    }
                    _ => (
                        "lockout",
                        json!({ "retryAfterSec": after.retry_after_secs() }),
                    ),
                };
                self.audit(
                    AuditEntry::new(event)
                        .role(role)
                        .client(ip, &client.label)
                        .detail(detail),
                );
                Guess::Wrong(after)
            }
        }
    }

    // ── Lockouts ──

    pub fn lockouts(&self) -> Vec<Lockout> {
        lock(&self.limiter).lockouts()
    }

    /// 잠금 해제 on the PC.
    pub fn clear_lockout(&self, ip: IpAddr, role: Role) -> bool {
        let cleared = lock(&self.limiter).clear(ip, role);
        if cleared {
            self.audit(
                AuditEntry::new("lockout_cleared")
                    .role(role)
                    .client(ip, "PC"),
            );
        }
        cleared
    }

    // ── Sessions ──

    pub fn create_session(&self, role: Role, client: Client) -> Option<(Token, Session)> {
        lock(&self.sessions)
            .create(role, client)
            .inspect_err(|error| tracing::error!(%error, "lan-web: no randomness for a session"))
            .ok()
    }

    /// A cookie value's session. An expired one is removed, audited and its sockets closed.
    pub fn lookup(&self, token: &str) -> Lookup {
        let found = lock(&self.sessions).lookup(token);
        if let Lookup::Expired(session) = &found {
            self.audit(AuditEntry::new("session_expired").session(session));
            self.announce(std::slice::from_ref(session), close::SESSION_EXPIRED);
        }
        found
    }

    pub fn sessions(&self) -> Vec<Session> {
        let mut store = lock(&self.sessions);
        let expired = store.prune_expired();
        drop(store);
        for session in &expired {
            self.audit(AuditEntry::new("session_expired").session(session));
        }
        self.announce(&expired, close::SESSION_EXPIRED);
        lock(&self.sessions).list()
    }

    /// Logout (`by` = `None`), or `종료` by the PC / an admin.
    pub fn end_session(&self, id: &str, by: Option<&str>) -> Option<Session> {
        let session = lock(&self.sessions).end(id)?;
        let (event, code) = match by {
            None => ("logout", close::NORMAL),
            Some(_) => ("session_ended_by", close::SESSION_ENDED),
        };
        let mut entry = AuditEntry::new(event).session(&session);
        if let Some(by) = by {
            entry = entry.detail(serde_json::json!({ "actor": by }));
        }
        self.audit(entry);
        self.announce(std::slice::from_ref(&session), code);
        Some(session)
    }

    /// `모두 로그아웃` (`4404`), or the server stopping (`4001`).
    pub fn end_all_sessions(&self, code: u16) -> usize {
        let ended = lock(&self.sessions).end_all();
        if code == close::SESSION_ENDED {
            for session in &ended {
                self.audit(
                    AuditEntry::new("session_ended_by")
                        .session(session)
                        .detail(serde_json::json!({ "actor": "pc" })),
                );
            }
        }
        self.announce(&ended, code);
        ended.len()
    }
}

#[cfg(test)]
mod tests {
    use std::net::Ipv4Addr;
    use std::sync::mpsc;
    use std::thread;
    use std::time::{Duration, Instant};

    use super::*;
    use crate::SystemClock;

    #[test]
    fn a_password_change_during_a_login_ends_that_logins_session() {
        let dir = tempfile::tempdir().unwrap();
        let cost = Params::new(32, 1, 1, None).unwrap();
        let accounts = Accounts::open_with_cost(dir.path(), Arc::new(SystemClock), cost);
        accounts.set_password(Role::Staff, "1234").unwrap();
        let client = Client {
            ip: Ipv4Addr::LOCALHOST.into(),
            user_agent: "test".into(),
            label: "test".into(),
        };
        let attempts_left = || match lock(&accounts.limiter).check(client.ip, Role::Staff) {
            Attempt::Allowed { attempts_left } => attempts_left,
            refused => panic!("{refused:?}"),
        };
        // One wrong answer, so the right one is seen when it resets the count.
        accounts.guess(client.clone(), Role::Staff, "0000");
        assert_eq!(attempts_left(), 4);

        thread::scope(|scope| {
            // Holds the login between verifying the old PIN and issuing its session.
            let sessions = lock(&accounts.sessions);
            let login = scope.spawn(|| accounts.guess(client.clone(), Role::Staff, "1234"));
            let deadline = Instant::now() + Duration::from_secs(5);
            while attempts_left() != 5 {
                assert!(Instant::now() < deadline, "the PIN was never verified");
                thread::yield_now();
            }
            thread::sleep(Duration::from_millis(50));
            let held = accounts.passwords.try_lock().is_err();
            let change = scope.spawn(|| accounts.set_password(Role::Staff, "4321"));
            drop(sessions);

            change.join().unwrap().unwrap();
            let Guess::Valid(Some((token, _))) = login.join().unwrap() else {
                panic!("the old PIN was right when it was checked");
            };
            assert!(
                held,
                "the password could change before the session was issued"
            );
            assert_eq!(accounts.lookup(token.as_str()), Lookup::Unknown);
        });
    }

    #[test]
    fn the_right_pin_sent_during_the_last_wrong_one_does_not_beat_the_lockout() {
        let dir = tempfile::tempdir().unwrap();
        let cost = Params::new(32, 1, 1, None).unwrap();
        let mut accounts = Accounts::open_with_cost(dir.path(), Arc::new(SystemClock), cost);
        accounts.set_password(Role::Staff, "1234").unwrap();
        let client = Client {
            ip: Ipv4Addr::LOCALHOST.into(),
            user_agent: "test".into(),
            label: "test".into(),
        };
        for _ in 0..4 {
            accounts.guess(client.clone(), Role::Staff, "0000");
        }
        let (entered, fifth_entered) = mpsc::channel();
        let (release, released) = mpsc::channel::<()>();
        let released = Mutex::new(released);
        accounts.before_verify = Some(Box::new(move |secret| {
            if secret == "0000" {
                entered.send(()).unwrap();
                // Bounded, so a failing assertion below ends the test instead of hanging it.
                let _ = lock(&released).recv_timeout(Duration::from_secs(10));
            }
        }));

        let (answered, right) = mpsc::channel();
        thread::scope(|scope| {
            let fifth = scope.spawn(|| accounts.guess(client.clone(), Role::Staff, "0000"));
            fifth_entered.recv_timeout(Duration::from_secs(10)).unwrap();
            scope.spawn(|| {
                let verdict = accounts.guess(client.clone(), Role::Staff, "1234");
                answered.send(verdict).unwrap();
            });
            // It has to wait for the fifth. One that does not would answer well within this.
            let early = right.recv_timeout(Duration::from_millis(200));
            assert!(early.is_err(), "judged beside the fifth: {early:?}");
            release.send(()).unwrap();

            assert!(matches!(
                fifth.join().unwrap(),
                Guess::Wrong(Attempt::Locked { .. })
            ));
            assert!(matches!(
                right.recv_timeout(Duration::from_secs(10)).unwrap(),
                Guess::Refused(Attempt::Locked { .. })
            ));
        });
        assert_eq!(accounts.lockouts().len(), 1);
    }
}
