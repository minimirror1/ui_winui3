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
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Guess {
    /// Locked out or slowed down; the answer was not looked at.
    Refused(Attempt),
    Valid,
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

pub struct Accounts {
    passwords: Mutex<PasswordStore>,
    sessions: Mutex<SessionStore>,
    limiter: Mutex<RateLimiter>,
    audit: Mutex<AuditLog>,
    closes: broadcast::Sender<Close>,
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

    /// One login answer: lockout check, verification and bookkeeping as a single step. The password
    /// lock is held throughout, so logins sent at once are judged one after another and none gets
    /// past a lockout the others are about to cause. Wrong answers are audited here, so they count
    /// even if the phone has hung up.
    ///
    /// Blocking (Argon2id): call from a blocking thread.
    pub fn guess(&self, ip: IpAddr, role: Role, label: &str, secret: &str) -> Guess {
        let passwords = lock(&self.passwords);
        match lock(&self.limiter).check(ip, role) {
            Attempt::Allowed { .. } => {}
            refused => return Guess::Refused(refused),
        }
        match passwords.verify(role, secret) {
            Verification::Valid => {
                lock(&self.limiter).record_success(ip, role);
                Guess::Valid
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
                        .client(ip, label)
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
