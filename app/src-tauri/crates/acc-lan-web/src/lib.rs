//! 로컬 웹 제어 (LAN Web Control): phones on the store LAN control ACC2 through a web page the app
//! serves itself.
//!
//! Phase 0 holds the parts that decide *who* may do *what*, and *where* the server listens, as
//! plain units without a network:
//! - [`config`]: `lan-web.json` (on/off, PC number, adapter, custom port);
//! - [`auth::password`]: the staff and admin secrets, Argon2id-hashed in `auth.json`;
//! - [`auth::session`]: cookie sessions (staff 12 h, admin 30 min, absolute);
//! - [`auth::ratelimit`]: 5 failures → 5 min lockout, doubling, kept across restarts;
//! - [`audit`]: `lan-web-audit.jsonl`, 30 days rolling;
//! - [`ports`]: 80 → 8080 → 48120 → custom.
//!
//! Everything lives under one folder (`<app data>/lan-web/`), apart from the wallpaper's
//! `phone-upload.json`: the 10-minute wallpaper QR (port 48123) shares nothing with this crate.

pub mod audit;
pub mod auth;
pub mod clock;
pub mod config;
pub mod device_files;
mod files;
pub mod ports;

use serde::{Deserialize, Serialize};

pub use audit::{AuditEntry, AuditLog};
pub use auth::password::{PasswordStore, SecretKind};
pub use auth::ratelimit::{Attempt, RateLimiter};
pub use auth::session::{Session, SessionStore};
pub use clock::{Clock, ManualClock, SystemClock};
pub use config::Settings;

/// The folder under the app's data directory that holds every file of this crate.
pub const DIR_NAME: &str = "lan-web";

/// Who logged in. Passwords are shared per role by design: there are no personal accounts.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Role {
    /// 매장 직원: status, 전체 정지 and playback only.
    Staff,
    /// 관리자: most of ACC2 apart from the PC-only items.
    Admin,
}

impl Role {
    pub const ALL: [Role; 2] = [Role::Staff, Role::Admin];

    pub fn other(self) -> Self {
        match self {
            Self::Staff => Self::Admin,
            Self::Admin => Self::Staff,
        }
    }
}

pub mod accounts;
pub mod host;
pub mod hub;
pub mod server;
pub mod dev;
pub mod service;
pub mod peers;
pub mod mdns;
