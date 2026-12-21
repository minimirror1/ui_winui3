//! Cookie sessions. The server keeps only `sha256(token)`, so a copy of its memory or a log line
//! cannot be replayed as a cookie.
//!
//! Lifetimes are absolute from login, never renewed: staff 12 h, admin 30 min. Sessions are not
//! bound to the client IP (phones roam between access points); the IP is kept for the PC's
//! session list only. Sessions live in memory: an app restart logs every phone out.

use std::collections::HashMap;
use std::fmt;
use std::net::IpAddr;
use std::sync::Arc;

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use chrono::{DateTime, Duration, Utc};
use serde::Serialize;
use sha2::{Digest, Sha256};

use crate::clock::Clock;
use crate::Role;

pub const COOKIE_NAME: &str = "acc_sid";
const USER_AGENT_LIMIT: usize = 256;
const LABEL_LIMIT: usize = 40;

pub fn lifetime(role: Role) -> Duration {
    match role {
        Role::Staff => Duration::hours(12),
        Role::Admin => Duration::minutes(30),
    }
}

/// The cookie value: 32 random bytes, base64url (43 characters). `Debug` never shows it.
#[derive(Clone, PartialEq, Eq)]
pub struct Token(String);

impl Token {
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl fmt::Debug for Token {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("Token(…)")
    }
}

/// What the phone told us about itself at login.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Client {
    pub ip: IpAddr,
    pub user_agent: String,
    /// `휴대폰 ···17` or a name the phone chose.
    pub label: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Session {
    /// Public id for the session list and `DELETE /api/sessions/{id}`; not the cookie.
    pub id: String,
    pub role: Role,
    pub created_at: DateTime<Utc>,
    pub expires_at: DateTime<Utc>,
    pub last_seen_at: DateTime<Utc>,
    pub client_ip: IpAddr,
    pub user_agent: String,
    pub label: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Lookup {
    Valid(Session),
    /// Was valid; now past `expires_at` and removed (WS close `4401 session-expired`).
    Expired(Session),
    /// Never issued, logged out, ended, or ended by a password change.
    Unknown,
}

pub struct SessionStore {
    sessions: HashMap<[u8; 32], Session>,
    clock: Arc<dyn Clock>,
}

impl SessionStore {
    pub fn new(clock: Arc<dyn Clock>) -> Self {
        Self {
            sessions: HashMap::new(),
            clock,
        }
    }

    pub fn create(
        &mut self,
        role: Role,
        client: Client,
    ) -> Result<(Token, Session), getrandom::Error> {
        let mut secret = [0u8; 32];
        getrandom::fill(&mut secret)?;
        let mut id = [0u8; 12];
        getrandom::fill(&mut id)?;
        let token = Token(URL_SAFE_NO_PAD.encode(secret));
        let now = self.clock.now();
        let session = Session {
            id: URL_SAFE_NO_PAD.encode(id),
            role,
            created_at: now,
            expires_at: now + lifetime(role),
            last_seen_at: now,
            client_ip: client.ip,
            user_agent: truncate(&client.user_agent, USER_AGENT_LIMIT),
            label: truncate(&client.label, LABEL_LIMIT),
        };
        self.sessions.insert(digest(&token.0), session.clone());
        Ok((token, session))
    }

    /// The session behind a cookie value; refreshes `last_seen_at` (display only, no renewal).
    pub fn lookup(&mut self, token: &str) -> Lookup {
        let key = digest(token);
        let now = self.clock.now();
        let Some(session) = self.sessions.get_mut(&key) else {
            return Lookup::Unknown;
        };
        if now >= session.expires_at {
            return self
                .sessions
                .remove(&key)
                .map_or(Lookup::Unknown, Lookup::Expired);
        }
        session.last_seen_at = now;
        Lookup::Valid(session.clone())
    }

    /// Logout, or `종료` from the PC / an admin.
    pub fn end(&mut self, id: &str) -> Option<Session> {
        let key = *self.sessions.iter().find(|(_, s)| s.id == id)?.0;
        self.sessions.remove(&key)
    }

    /// After that role's password changed or was cleared (WS close `4403 password-changed`).
    pub fn end_role(&mut self, role: Role) -> Vec<Session> {
        self.take(|session| session.role == role)
    }

    /// `모두 로그아웃`, or the server being turned off.
    pub fn end_all(&mut self) -> Vec<Session> {
        self.take(|_| true)
    }

    /// Removes and returns the sessions that ran out.
    pub fn prune_expired(&mut self) -> Vec<Session> {
        let now = self.clock.now();
        self.take(|session| now >= session.expires_at)
    }

    /// Live sessions, oldest first.
    pub fn list(&self) -> Vec<Session> {
        let now = self.clock.now();
        let mut live: Vec<Session> = self
            .sessions
            .values()
            .filter(|session| now < session.expires_at)
            .cloned()
            .collect();
        live.sort_by(|a, b| (a.created_at, &a.id).cmp(&(b.created_at, &b.id)));
        live
    }

    pub fn remaining(&self, session: &Session) -> Duration {
        (session.expires_at - self.clock.now()).max(Duration::zero())
    }

    fn take(&mut self, mut condition: impl FnMut(&Session) -> bool) -> Vec<Session> {
        let mut taken = Vec::new();
        self.sessions.retain(|_, session| {
            if condition(session) {
                taken.push(session.clone());
                false
            } else {
                true
            }
        });
        taken.sort_by(|a, b| (a.created_at, &a.id).cmp(&(b.created_at, &b.id)));
        taken
    }
}

/// `Set-Cookie` for a new session. No `Secure`: the page is plain HTTP on the LAN.
pub fn set_cookie(token: &Token, role: Role) -> String {
    format!(
        "{COOKIE_NAME}={}; Path=/; HttpOnly; SameSite=Strict; Max-Age={}",
        token.0,
        lifetime(role).num_seconds()
    )
}

/// `Set-Cookie` that removes it (logout, expiry).
pub fn clear_cookie() -> String {
    format!("{COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0")
}

/// The session cookie's value from a `Cookie` request header.
pub fn token_from_cookie_header(header: &str) -> Option<&str> {
    header
        .split(';')
        .filter_map(|pair| pair.trim().split_once('='))
        .find(|(name, _)| *name == COOKIE_NAME)
        .map(|(_, value)| value)
        .filter(|value| !value.is_empty())
}

fn digest(token: &str) -> [u8; 32] {
    Sha256::digest(token.as_bytes()).into()
}

fn truncate(text: &str, limit: usize) -> String {
    text.chars()
        .filter(|c| !c.is_control())
        .take(limit)
        .collect()
}

#[cfg(test)]
mod tests {
    use chrono::TimeZone;

    use super::*;
    use crate::clock::ManualClock;

    fn rig() -> (Arc<ManualClock>, SessionStore) {
        let clock = Arc::new(ManualClock::new(
            Utc.with_ymd_and_hms(2026, 12, 21, 1, 0, 0).unwrap(),
        ));
        let store = SessionStore::new(clock.clone());
        (clock, store)
    }

    fn phone(last: u8) -> Client {
        Client {
            ip: IpAddr::from([192, 168, 0, last]),
            user_agent: "Mozilla/5.0 (iPhone)".to_owned(),
            label: format!("휴대폰 ···{last}"),
        }
    }

    fn valid(lookup: Lookup) -> Session {
        match lookup {
            Lookup::Valid(session) => session,
            other => panic!("expected a valid session, got {other:?}"),
        }
    }

    #[test]
    fn tokens_are_random_url_safe_and_never_stored() {
        let (_, mut store) = rig();
        let (token, session) = store.create(Role::Staff, phone(17)).unwrap();
        assert_eq!(token.as_str().len(), 43);
        assert!(token
            .as_str()
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_'));
        assert_ne!(store.create(Role::Staff, phone(17)).unwrap().0, token);
        assert!(!format!("{token:?}").contains(token.as_str()));
        assert!(store
            .sessions
            .keys()
            .all(|key| key != token.as_str().as_bytes()));
        assert_ne!(session.id, token.as_str());
        assert_eq!(valid(store.lookup(token.as_str())).id, session.id);
        assert_eq!(store.lookup("forged"), Lookup::Unknown);
    }

    #[test]
    fn staff_lasts_12_hours_and_admin_30_minutes_from_login() {
        let (clock, mut store) = rig();
        let (staff, _) = store.create(Role::Staff, phone(17)).unwrap();
        let (admin, _) = store.create(Role::Admin, phone(42)).unwrap();

        clock.advance(Duration::minutes(29) + Duration::seconds(59));
        let session = valid(store.lookup(admin.as_str()));
        assert_eq!(store.remaining(&session), Duration::seconds(1));
        // Being used does not extend it.
        clock.advance(Duration::seconds(1));
        assert!(
            matches!(store.lookup(admin.as_str()), Lookup::Expired(s) if s.role == Role::Admin)
        );
        assert_eq!(store.lookup(admin.as_str()), Lookup::Unknown);

        clock.advance(Duration::hours(11) + Duration::minutes(29) + Duration::seconds(59));
        valid(store.lookup(staff.as_str()));
        clock.advance(Duration::seconds(1));
        assert!(matches!(store.lookup(staff.as_str()), Lookup::Expired(_)));
    }

    #[test]
    fn a_phone_that_changes_address_keeps_its_session() {
        let (_, mut store) = rig();
        let (token, session) = store.create(Role::Staff, phone(17)).unwrap();
        // Nothing about the request's address is part of the lookup.
        assert_eq!(
            valid(store.lookup(token.as_str())).client_ip,
            session.client_ip
        );
    }

    #[test]
    fn ends_one_a_role_or_all() {
        let (clock, mut store) = rig();
        let (staff_a, a) = store.create(Role::Staff, phone(17)).unwrap();
        clock.advance(Duration::seconds(1));
        let (staff_b, _) = store.create(Role::Staff, phone(18)).unwrap();
        clock.advance(Duration::seconds(1));
        let (admin, _) = store.create(Role::Admin, phone(42)).unwrap();
        assert_eq!(store.list().len(), 3);

        assert_eq!(store.end(&a.id).map(|s| s.id), Some(a.id.clone()));
        assert_eq!(store.end(&a.id), None);
        assert_eq!(store.lookup(staff_a.as_str()), Lookup::Unknown);

        let ended = store.end_role(Role::Staff);
        assert_eq!(ended.len(), 1);
        assert_eq!(store.lookup(staff_b.as_str()), Lookup::Unknown);
        valid(store.lookup(admin.as_str()));

        assert_eq!(store.end_all().len(), 1);
        assert!(store.list().is_empty());
    }

    #[test]
    fn prunes_and_hides_expired_sessions() {
        let (clock, mut store) = rig();
        store.create(Role::Admin, phone(42)).unwrap();
        store.create(Role::Staff, phone(17)).unwrap();
        clock.advance(Duration::minutes(31));
        assert_eq!(store.list().len(), 1);
        let pruned = store.prune_expired();
        assert_eq!(pruned.len(), 1);
        assert_eq!(pruned[0].role, Role::Admin);
        assert!(store.prune_expired().is_empty());
    }

    #[test]
    fn client_details_are_bounded() {
        let (_, mut store) = rig();
        let client = Client {
            user_agent: "x".repeat(1000),
            label: "a\nb".repeat(100),
            ..phone(17)
        };
        let (_, session) = store.create(Role::Staff, client).unwrap();
        assert_eq!(session.user_agent.len(), USER_AGENT_LIMIT);
        assert_eq!(session.label.chars().count(), LABEL_LIMIT);
        assert!(!session.label.contains('\n'));
    }

    #[test]
    fn cookies_are_http_only_strict_and_sized_to_the_role() {
        let (_, mut store) = rig();
        let (token, _) = store.create(Role::Admin, phone(42)).unwrap();
        let cookie = set_cookie(&token, Role::Admin);
        assert!(cookie.starts_with(&format!("acc_sid={}; ", token.as_str())));
        assert!(cookie.contains("; HttpOnly; SameSite=Strict; Max-Age=1800"));
        assert!(!cookie.contains("Secure"));
        assert!(set_cookie(&token, Role::Staff).ends_with("Max-Age=43200"));
        assert!(clear_cookie().ends_with("Max-Age=0"));

        assert_eq!(
            token_from_cookie_header("theme=dark; acc_sid=abc"),
            Some("abc")
        );
        assert_eq!(token_from_cookie_header("acc_sid=abc;x=1"), Some("abc"));
        assert_eq!(token_from_cookie_header("xacc_sid=abc"), None);
        assert_eq!(token_from_cookie_header("acc_sid="), None);
        assert_eq!(token_from_cookie_header(""), None);
    }
}
