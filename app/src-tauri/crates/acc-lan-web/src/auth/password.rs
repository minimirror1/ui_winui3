//! The two shared secrets (매장 직원, 관리자), set on the PC only and stored as Argon2id hashes
//! in `auth.json`. Neither the secret nor anything derived from it besides the PHC string is ever
//! written, logged or returned.
//!
//! Policy (spec §4.2): a numeric PIN of 4–8 ASCII digits, or a text password of 8–64 characters
//! after NFC normalization without leading/trailing spaces. The two roles must differ. A short
//! admin PIN and a text password without both a letter and a digit only earn a hint.

use std::io;
use std::path::{Path, PathBuf};
use std::sync::{Arc, OnceLock};

use argon2::password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString};
use argon2::{Algorithm, Argon2, Params, Version};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use unicode_normalization::UnicodeNormalization;

use crate::clock::Clock;
use crate::files::{read_json_or_recover, write_json_atomic};
use crate::Role;

pub const AUTH_FILE: &str = "auth.json";
pub const PIN_LENGTH: std::ops::RangeInclusive<usize> = 4..=8;
pub const TEXT_LENGTH: std::ops::RangeInclusive<usize> = 8..=64;
/// Admin PINs shorter than this get a (non-blocking) hint.
pub const RECOMMENDED_ADMIN_PIN: usize = 6;

/// `m = 64 MiB, t = 3, p = 1` (spec §4.2): about 100–250 ms on a store PC.
pub fn production_cost() -> Params {
    Params::new(64 * 1024, 3, 1, None).expect("valid Argon2 parameters")
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SecretKind {
    /// Digits only: the phone shows a keypad first.
    Pin,
    Text,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum PolicyError {
    #[error("a PIN has 4 to 8 digits")]
    PinLength,
    #[error("a text password has 8 to 64 characters")]
    TextLength,
    #[error("no spaces at the start or the end")]
    OuterWhitespace,
    #[error("control characters are not allowed")]
    ControlCharacter,
    #[error("the staff and admin passwords must differ")]
    SameAsOtherRole,
}

/// Advice the PC dialog shows; never blocks saving.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum PolicyHint {
    /// 관리자는 6자리 이상을 권장합니다.
    ShortAdminPin,
    /// A text password with at least one letter and one digit is harder to guess.
    TextWithoutLetterAndDigit,
}

/// What the PC shows about a role's secret: never the hash.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SecretInfo {
    pub kind: SecretKind,
    /// In characters, so the tab can say `숫자 PIN 6자리` / `문자 10자`.
    pub length: u8,
    pub changed_at: DateTime<Utc>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SetOutcome {
    pub kind: SecretKind,
    pub hints: Vec<PolicyHint>,
}

#[derive(Debug, thiserror::Error)]
pub enum SetError {
    #[error(transparent)]
    Policy(#[from] PolicyError),
    #[error("could not hash the password")]
    Hash,
    #[error("could not save the password: {0}")]
    Storage(#[from] io::Error),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Verification {
    Valid,
    Invalid,
    /// The role has no secret, so nobody can log in as it. Costs as much time as a real check.
    NotSet,
}

/// The secret as it is compared, plus what the policy made of it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Checked {
    normalized: String,
    pub kind: SecretKind,
    pub length: usize,
    pub hints: Vec<PolicyHint>,
}

/// The policy alone, for live hints in the dialog; [`PasswordStore::set`] applies it again.
pub fn check_policy(role: Role, secret: &str) -> Result<Checked, PolicyError> {
    let normalized: String = secret.nfc().collect();
    if normalized.chars().any(char::is_control) {
        return Err(PolicyError::ControlCharacter);
    }
    if normalized.trim() != normalized {
        return Err(PolicyError::OuterWhitespace);
    }
    let length = normalized.chars().count();
    let digits_only = !normalized.is_empty() && normalized.bytes().all(|b| b.is_ascii_digit());
    // Nine digits or more are a (numeric) text password: 8–64 covers them.
    let kind = if digits_only && length <= *PIN_LENGTH.end() {
        if !PIN_LENGTH.contains(&length) {
            return Err(PolicyError::PinLength);
        }
        SecretKind::Pin
    } else {
        if !TEXT_LENGTH.contains(&length) {
            return Err(PolicyError::TextLength);
        }
        SecretKind::Text
    };
    let mut hints = Vec::new();
    if role == Role::Admin && kind == SecretKind::Pin && length < RECOMMENDED_ADMIN_PIN {
        hints.push(PolicyHint::ShortAdminPin);
    }
    let has_letter = normalized.chars().any(char::is_alphabetic);
    let has_digit = normalized.chars().any(|c| c.is_ascii_digit());
    if kind == SecretKind::Text && !(has_letter && has_digit) {
        hints.push(PolicyHint::TextWithoutLetterAndDigit);
    }
    Ok(Checked {
        normalized,
        kind,
        length,
        hints,
    })
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct StoredSecret {
    /// `$argon2id$v=19$m=…,t=…,p=…$salt$hash`
    phc: String,
    kind: SecretKind,
    length: u8,
    changed_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct AuthFile {
    staff: Option<StoredSecret>,
    admin: Option<StoredSecret>,
}

impl AuthFile {
    fn slot(&mut self, role: Role) -> &mut Option<StoredSecret> {
        match role {
            Role::Staff => &mut self.staff,
            Role::Admin => &mut self.admin,
        }
    }

    fn get(&self, role: Role) -> Option<&StoredSecret> {
        match role {
            Role::Staff => self.staff.as_ref(),
            Role::Admin => self.admin.as_ref(),
        }
    }
}

pub struct PasswordStore {
    path: PathBuf,
    file: AuthFile,
    cost: Params,
    /// Checked against when a role has no secret, so "not set" takes as long as "wrong".
    dummy: OnceLock<String>,
    clock: Arc<dyn Clock>,
}

impl PasswordStore {
    pub fn open(dir: &Path, clock: Arc<dyn Clock>) -> Self {
        Self::open_with_cost(dir, clock, production_cost())
    }

    /// Tests use a cheap cost; a stored hash always verifies with the cost it was made with.
    pub fn open_with_cost(dir: &Path, clock: Arc<dyn Clock>, cost: Params) -> Self {
        let path = dir.join(AUTH_FILE);
        let mut file: AuthFile = read_json_or_recover(&path).unwrap_or_default();
        // A hash that does not parse can never match: treat the role as not set.
        for role in Role::ALL {
            let slot = file.slot(role);
            if slot
                .as_ref()
                .is_some_and(|stored| PasswordHash::new(&stored.phc).is_err())
            {
                tracing::warn!(?role, "lan-web: unreadable password hash ignored");
                *slot = None;
            }
        }
        Self {
            path,
            file,
            cost,
            dummy: OnceLock::new(),
            clock,
        }
    }

    pub fn info(&self, role: Role) -> Option<SecretInfo> {
        self.file.get(role).map(|stored| SecretInfo {
            kind: stored.kind,
            length: stored.length,
            changed_at: stored.changed_at,
        })
    }

    pub fn is_set(&self, role: Role) -> bool {
        self.file.get(role).is_some()
    }

    /// Hashes and saves. Slow (one hash, plus one verify against the other role): call it off
    /// the async runtime. The caller ends that role's sessions and lockouts
    /// ([`super::session::SessionStore::end_role`], [`super::ratelimit::RateLimiter::clear_role`]).
    pub fn set(&mut self, role: Role, secret: &str) -> Result<SetOutcome, SetError> {
        let checked = check_policy(role, secret)?;
        if let Some(other) = self.file.get(role.other()) {
            if self.matches(&other.phc, &checked.normalized) {
                return Err(PolicyError::SameAsOtherRole.into());
            }
        }
        let phc = self.hash(&checked.normalized)?;
        let mut file = self.file.clone();
        *file.slot(role) = Some(StoredSecret {
            phc,
            kind: checked.kind,
            length: u8::try_from(checked.length).unwrap_or(u8::MAX),
            changed_at: self.clock.now(),
        });
        write_json_atomic(&self.path, &file)?;
        self.file = file;
        Ok(SetOutcome {
            kind: checked.kind,
            hints: checked.hints,
        })
    }

    pub fn clear(&mut self, role: Role) -> io::Result<()> {
        let mut file = self.file.clone();
        *file.slot(role) = None;
        write_json_atomic(&self.path, &file)?;
        self.file = file;
        Ok(())
    }

    /// Always runs one Argon2id verification, whatever the outcome. Slow: call it off the async
    /// runtime.
    pub fn verify(&self, role: Role, secret: &str) -> Verification {
        let normalized: String = secret.nfc().collect();
        match self.file.get(role) {
            Some(stored) if self.matches(&stored.phc, &normalized) => Verification::Valid,
            Some(_) => Verification::Invalid,
            None => {
                let _ = self.matches(self.dummy(), &normalized);
                Verification::NotSet
            }
        }
    }

    fn argon2(&self) -> Argon2<'static> {
        Argon2::new(Algorithm::Argon2id, Version::V0x13, self.cost.clone())
    }

    fn hash(&self, normalized: &str) -> Result<String, SetError> {
        let mut salt = [0u8; 16];
        getrandom::fill(&mut salt).map_err(|_| SetError::Hash)?;
        let salt = SaltString::encode_b64(&salt).map_err(|_| SetError::Hash)?;
        self.argon2()
            .hash_password(normalized.as_bytes(), &salt)
            .map(|hash| hash.to_string())
            .map_err(|_| SetError::Hash)
    }

    fn matches(&self, phc: &str, normalized: &str) -> bool {
        PasswordHash::new(phc).is_ok_and(|hash| {
            // The parameters come from the PHC string, not from `self.cost`.
            Argon2::default()
                .verify_password(normalized.as_bytes(), &hash)
                .is_ok()
        })
    }

    fn dummy(&self) -> &str {
        self.dummy.get_or_init(|| {
            self.hash("acc-lan-web dummy secret")
                .unwrap_or_else(|_| String::new())
        })
    }
}

#[cfg(test)]
pub(crate) fn test_cost() -> Params {
    Params::new(8, 1, 1, None).unwrap()
}

#[cfg(test)]
mod tests {
    use chrono::TimeZone;

    use super::*;
    use crate::clock::ManualClock;

    fn store(dir: &Path) -> PasswordStore {
        let clock = Arc::new(ManualClock::new(
            Utc.with_ymd_and_hms(2026, 12, 2, 1, 0, 0).unwrap(),
        ));
        PasswordStore::open_with_cost(dir, clock, test_cost())
    }

    #[test]
    fn pins_have_4_to_8_digits_and_text_8_to_64_characters() {
        for (secret, kind) in [
            ("1234", SecretKind::Pin),
            ("12345678", SecretKind::Pin),
            ("123456789", SecretKind::Text),
            ("store-pass1", SecretKind::Text),
            ("매장비밀번호입니다", SecretKind::Text),
        ] {
            assert_eq!(
                check_policy(Role::Staff, secret).unwrap().kind,
                kind,
                "{secret}"
            );
        }
        assert_eq!(
            check_policy(Role::Staff, "123"),
            Err(PolicyError::PinLength)
        );
        assert_eq!(check_policy(Role::Staff, ""), Err(PolicyError::TextLength));
        assert_eq!(
            check_policy(Role::Staff, "abc1234"),
            Err(PolicyError::TextLength)
        );
        assert_eq!(
            check_policy(Role::Staff, &"a1".repeat(33)),
            Err(PolicyError::TextLength)
        );
        assert!(check_policy(Role::Staff, &"a1".repeat(32)).is_ok());
        assert_eq!(
            check_policy(Role::Staff, " 123456"),
            Err(PolicyError::OuterWhitespace)
        );
        assert_eq!(
            check_policy(Role::Staff, "pass word1 "),
            Err(PolicyError::OuterWhitespace)
        );
        assert!(check_policy(Role::Staff, "pass word1").is_ok());
        assert_eq!(
            check_policy(Role::Staff, "pass\u{0}word1"),
            Err(PolicyError::ControlCharacter)
        );
        // Full-width digits are not a PIN.
        assert_eq!(
            check_policy(Role::Staff, "１２３４"),
            Err(PolicyError::TextLength)
        );
    }

    #[test]
    fn short_admin_pins_and_simple_text_only_get_a_hint() {
        let hints = |role, secret| check_policy(role, secret).unwrap().hints;
        assert_eq!(hints(Role::Admin, "1234"), vec![PolicyHint::ShortAdminPin]);
        assert_eq!(hints(Role::Admin, "12345"), vec![PolicyHint::ShortAdminPin]);
        assert!(hints(Role::Admin, "123456").is_empty());
        assert!(hints(Role::Staff, "1234").is_empty());
        assert_eq!(
            hints(Role::Staff, "password"),
            vec![PolicyHint::TextWithoutLetterAndDigit]
        );
        assert!(hints(Role::Staff, "password1").is_empty());
    }

    #[test]
    fn stores_only_an_argon2id_hash_and_verifies_it() {
        let dir = tempfile::tempdir().unwrap();
        let mut passwords = store(dir.path());
        assert!(!passwords.is_set(Role::Staff));
        assert_eq!(
            passwords.verify(Role::Staff, "123456"),
            Verification::NotSet
        );

        let outcome = passwords.set(Role::Staff, "123456").unwrap();
        assert_eq!(outcome.kind, SecretKind::Pin);
        passwords.set(Role::Admin, "Admin pass 7").unwrap();
        assert_eq!(passwords.verify(Role::Staff, "123456"), Verification::Valid);
        assert_eq!(
            passwords.verify(Role::Staff, "123457"),
            Verification::Invalid
        );
        assert_eq!(
            passwords.verify(Role::Admin, "123456"),
            Verification::Invalid
        );

        let json = std::fs::read_to_string(dir.path().join(AUTH_FILE)).unwrap();
        assert!(!json.contains("123456"), "{json}");
        assert!(!json.contains("Admin pass 7"), "{json}");
        assert_eq!(json.matches("$argon2id$v=19$").count(), 2, "{json}");

        // A restart reads the same hashes back.
        let reopened = store(dir.path());
        assert_eq!(
            reopened.verify(Role::Admin, "Admin pass 7"),
            Verification::Valid
        );
        let info = reopened.info(Role::Admin).unwrap();
        assert_eq!((info.kind, info.length), (SecretKind::Text, 12));
        assert_eq!(info.changed_at.to_rfc3339(), "2026-12-02T01:00:00+00:00");
    }

    #[cfg(unix)]
    #[test]
    fn the_hash_file_is_owner_only() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        store(dir.path()).set(Role::Staff, "123456").unwrap();
        let mode = std::fs::metadata(dir.path().join(AUTH_FILE))
            .unwrap()
            .permissions()
            .mode();
        assert_eq!(mode & 0o777, 0o600);
    }

    #[test]
    fn the_same_word_typed_composed_or_decomposed_matches() {
        let dir = tempfile::tempdir().unwrap();
        let mut passwords = store(dir.path());
        // "한글비밀번호1" as precomposed syllables, then as conjoining jamo (NFD).
        let composed = "한글비밀번호12";
        let decomposed: String = composed.nfd().collect();
        assert_ne!(composed, decomposed);
        passwords.set(Role::Admin, composed).unwrap();
        assert_eq!(
            passwords.verify(Role::Admin, &decomposed),
            Verification::Valid
        );
    }

    #[test]
    fn the_roles_must_not_share_a_secret() {
        let dir = tempfile::tempdir().unwrap();
        let mut passwords = store(dir.path());
        passwords.set(Role::Staff, "123456").unwrap();
        assert!(matches!(
            passwords.set(Role::Admin, "123456"),
            Err(SetError::Policy(PolicyError::SameAsOtherRole))
        ));
        assert!(!passwords.is_set(Role::Admin));
        passwords.set(Role::Admin, "654321").unwrap();
        // Changing staff to the admin's secret is refused as well; the old one stays.
        assert!(passwords.set(Role::Staff, "654321").is_err());
        assert_eq!(passwords.verify(Role::Staff, "123456"), Verification::Valid);
    }

    #[test]
    fn clearing_a_role_locks_it() {
        let dir = tempfile::tempdir().unwrap();
        let mut passwords = store(dir.path());
        passwords.set(Role::Staff, "123456").unwrap();
        passwords.clear(Role::Staff).unwrap();
        assert_eq!(
            passwords.verify(Role::Staff, "123456"),
            Verification::NotSet
        );
        assert!(!store(dir.path()).is_set(Role::Staff));
    }

    #[test]
    fn a_damaged_file_or_hash_means_not_set() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(
            dir.path().join(AUTH_FILE),
            r#"{"staff":{"phc":"plain-text","kind":"pin","length":4,"changedAt":"2026-12-02T01:00:00Z"}}"#,
        )
        .unwrap();
        let passwords = store(dir.path());
        assert_eq!(
            passwords.verify(Role::Staff, "plain-text"),
            Verification::NotSet
        );
        std::fs::write(dir.path().join(AUTH_FILE), b"[").unwrap();
        assert!(!store(dir.path()).is_set(Role::Staff));
    }

    #[test]
    fn production_cost_is_the_spec_value() {
        let cost = production_cost();
        assert_eq!((cost.m_cost(), cost.t_cost(), cost.p_cost()), (65536, 3, 1));
    }
}
