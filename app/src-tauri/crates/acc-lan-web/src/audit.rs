//! `lan-web-audit.jsonl`: one JSON object per line for every login, lockout and command from a
//! phone, kept for 30 days (older lines are dropped once a day and when the log is opened). A flood
//! inside those 30 days (a script guessing PINs) cannot grow the file past [`MAX_BYTES`]: the
//! oldest lines go first, down to half of it.
//!
//! Callers pass structured facts only. Nothing here may ever carry a password, a session token
//! or a cookie: sessions appear by their public id.

use std::fs::{self, OpenOptions};
use std::io::{self, Write};
use std::net::IpAddr;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use chrono::{DateTime, Duration, Utc};
use serde::{Deserialize, Serialize};

use crate::auth::session::Session;
use crate::clock::Clock;
use crate::files::write_atomic;
use crate::Role;

pub const AUDIT_FILE: &str = "lan-web-audit.jsonl";
pub const RETENTION_DAYS: i64 = 30;
/// Months of normal store use are a few hundred KB.
pub const MAX_BYTES: u64 = 8 * 1024 * 1024;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuditEntry {
    pub ts: DateTime<Utc>,
    /// `login_ok`, `login_fail`, `lockout`, `stop_all`, `motion_cmd`, … (spec §4.6).
    pub event: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub role: Option<Role>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub session_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub client_ip: Option<IpAddr>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub client_label: Option<String>,
    #[serde(default, skip_serializing_if = "serde_json::Value::is_null")]
    pub detail: serde_json::Value,
}

impl AuditEntry {
    /// `ts` is filled in by [`AuditLog::append`].
    pub fn new(event: &str) -> Self {
        Self {
            ts: DateTime::<Utc>::MIN_UTC,
            event: event.to_owned(),
            role: None,
            session_id: None,
            client_ip: None,
            client_label: None,
            detail: serde_json::Value::Null,
        }
    }

    pub fn role(mut self, role: Role) -> Self {
        self.role = Some(role);
        self
    }

    pub fn client(mut self, ip: IpAddr, label: &str) -> Self {
        self.client_ip = Some(ip);
        self.client_label = Some(label.to_owned());
        self
    }

    /// Role, public session id and client of `session`.
    pub fn session(self, session: &Session) -> Self {
        let mut entry = self
            .role(session.role)
            .client(session.client_ip, &session.label);
        entry.session_id = Some(session.id.clone());
        entry
    }

    pub fn detail(mut self, detail: serde_json::Value) -> Self {
        self.detail = detail;
        self
    }
}

pub struct AuditLog {
    path: PathBuf,
    clock: Arc<dyn Clock>,
    pruned_on: Option<chrono::NaiveDate>,
    max_bytes: u64,
}

impl AuditLog {
    pub fn open(dir: &Path, clock: Arc<dyn Clock>) -> Self {
        let mut log = Self {
            path: dir.join(AUDIT_FILE),
            clock,
            pruned_on: None,
            max_bytes: MAX_BYTES,
        };
        log.prune_daily();
        log
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    pub fn append(&mut self, mut entry: AuditEntry) -> io::Result<()> {
        self.prune_daily();
        entry.ts = self.clock.now();
        let mut line = serde_json::to_vec(&entry).map_err(io::Error::other)?;
        line.push(b'\n');
        if let Some(directory) = self.path.parent() {
            fs::create_dir_all(directory)?;
        }
        let mut options = OpenOptions::new();
        options.create(true).append(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        // One `write` call per line, so concurrent appends never interleave mid-line.
        let mut file = options.open(&self.path)?;
        file.write_all(&line)?;
        if file.metadata()?.len() > self.max_bytes {
            drop(file);
            self.shrink()?;
        }
        Ok(())
    }

    /// Keeps the newest whole lines that fit in half of `max_bytes`.
    fn shrink(&self) -> io::Result<()> {
        let text = fs::read_to_string(&self.path)?;
        let budget = usize::try_from(self.max_bytes / 2).unwrap_or(usize::MAX);
        let mut start = text.len();
        for line in text.split_inclusive('\n').rev() {
            let size = line.len();
            if text.len() - start + size > budget {
                break;
            }
            start -= size;
        }
        write_atomic(&self.path, &text.as_bytes()[start..])
    }

    /// The newest `limit` entries, oldest first (the admin web shows the latest 50).
    pub fn tail(&self, limit: usize) -> Vec<AuditEntry> {
        let entries = self.read();
        let skip = entries.len().saturating_sub(limit);
        entries.into_iter().skip(skip).collect()
    }

    /// Drops lines older than [`RETENTION_DAYS`] (and lines that do not parse).
    pub fn prune(&mut self) -> io::Result<()> {
        let now = self.clock.now();
        self.pruned_on = Some(now.date_naive());
        let text = match fs::read_to_string(&self.path) {
            Ok(text) => text,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(()),
            Err(error) => return Err(error),
        };
        let cutoff = now - Duration::days(RETENTION_DAYS);
        let mut kept = String::with_capacity(text.len());
        let mut dropped = false;
        for line in text.lines() {
            match serde_json::from_str::<AuditEntry>(line) {
                Ok(entry) if entry.ts >= cutoff => {
                    kept.push_str(line);
                    kept.push('\n');
                }
                _ => dropped = true,
            }
        }
        if dropped {
            write_atomic(&self.path, kept.as_bytes())?;
        }
        Ok(())
    }

    fn prune_daily(&mut self) {
        if self.pruned_on == Some(self.clock.now().date_naive()) {
            return;
        }
        if let Err(error) = self.prune() {
            tracing::warn!(%error, "lan-web: could not prune the audit log");
        }
    }

    fn read(&self) -> Vec<AuditEntry> {
        fs::read_to_string(&self.path)
            .unwrap_or_default()
            .lines()
            .filter_map(|line| serde_json::from_str(line).ok())
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use chrono::TimeZone;
    use serde_json::json;

    use super::*;
    use crate::clock::ManualClock;

    fn rig(dir: &Path) -> (Arc<ManualClock>, AuditLog) {
        let clock = Arc::new(ManualClock::new(
            Utc.with_ymd_and_hms(2026, 12, 1, 9, 0, 0).unwrap(),
        ));
        let log = AuditLog::open(dir, clock.clone());
        (clock, log)
    }

    const PHONE: IpAddr = IpAddr::V4(std::net::Ipv4Addr::new(192, 168, 0, 17));

    #[test]
    fn appends_one_json_line_per_event() {
        let dir = tempfile::tempdir().unwrap();
        let (_, mut log) = rig(dir.path());
        log.append(
            AuditEntry::new("login_fail")
                .role(Role::Staff)
                .client(PHONE, "휴대폰 ···17")
                .detail(json!({ "attemptsLeft": 3 })),
        )
        .unwrap();
        log.append(AuditEntry::new("server_start").detail(json!({ "port": 80 })))
            .unwrap();
        let text = fs::read_to_string(dir.path().join(AUDIT_FILE)).unwrap();
        let lines: Vec<&str> = text.lines().collect();
        assert_eq!(lines.len(), 2);
        assert_eq!(
            serde_json::from_str::<serde_json::Value>(lines[0]).unwrap(),
            json!({
                "ts": "2026-12-01T09:00:00Z",
                "event": "login_fail",
                "role": "staff",
                "clientIp": "192.168.0.17",
                "clientLabel": "휴대폰 ···17",
                "detail": { "attemptsLeft": 3 },
            })
        );
        assert_eq!(
            lines[1],
            r#"{"ts":"2026-12-01T09:00:00Z","event":"server_start","detail":{"port":80}}"#
        );
    }

    #[test]
    fn sessions_appear_by_public_id_only() {
        let dir = tempfile::tempdir().unwrap();
        let (clock, mut log) = rig(dir.path());
        let mut sessions = crate::auth::session::SessionStore::new(clock);
        let client = crate::auth::session::Client {
            ip: PHONE,
            user_agent: "UA".to_owned(),
            label: "휴대폰 ···17".to_owned(),
        };
        let (token, session) = sessions.create(Role::Admin, client).unwrap();
        log.append(AuditEntry::new("login_ok").session(&session))
            .unwrap();
        let text = fs::read_to_string(log.path()).unwrap();
        assert!(text.contains(&session.id));
        assert!(!text.contains(token.as_str()));
        assert_eq!(log.tail(1)[0].role, Some(Role::Admin));
    }

    #[test]
    fn tail_gives_the_newest_entries_oldest_first() {
        let dir = tempfile::tempdir().unwrap();
        let (clock, mut log) = rig(dir.path());
        for n in 0..60 {
            log.append(AuditEntry::new("motion_cmd").detail(json!({ "n": n })))
                .unwrap();
            clock.advance(Duration::seconds(1));
        }
        let tail = log.tail(50);
        assert_eq!(tail.len(), 50);
        assert_eq!(tail[0].detail, json!({ "n": 10 }));
        assert_eq!(tail[49].detail, json!({ "n": 59 }));
        assert!(log.tail(0).is_empty());
    }

    #[test]
    fn keeps_thirty_days_rolling() {
        let dir = tempfile::tempdir().unwrap();
        let (clock, mut log) = rig(dir.path());
        log.append(AuditEntry::new("old")).unwrap();
        clock.advance(Duration::days(10));
        log.append(AuditEntry::new("newer")).unwrap();

        // Day 30 exactly still keeps the first line.
        clock.advance(Duration::days(20));
        log.append(AuditEntry::new("day30")).unwrap();
        assert_eq!(log.tail(10).len(), 3);

        // The first append of a later day drops what fell out of the window.
        clock.advance(Duration::days(1));
        log.append(AuditEntry::new("day31")).unwrap();
        let events: Vec<String> = log.tail(10).into_iter().map(|e| e.event).collect();
        assert_eq!(events, ["newer", "day30", "day31"]);
    }

    #[test]
    fn opening_prunes_and_drops_damaged_lines() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(
            dir.path().join(AUDIT_FILE),
            "{\"ts\":\"2026-10-01T00:00:00Z\",\"event\":\"ancient\"}\nnot json\n{\"ts\":\"2026-11-30T00:00:00Z\",\"event\":\"recent\"}\n",
        )
        .unwrap();
        let (_, log) = rig(dir.path());
        let text = fs::read_to_string(log.path()).unwrap();
        assert_eq!(
            text,
            "{\"ts\":\"2026-11-30T00:00:00Z\",\"event\":\"recent\"}\n"
        );
    }

    #[test]
    fn a_flood_cannot_grow_the_file_without_bound() {
        let dir = tempfile::tempdir().unwrap();
        let (clock, mut log) = rig(dir.path());
        log.max_bytes = 4096;
        for n in 0..400 {
            log.append(AuditEntry::new("login_fail").detail(json!({ "n": n })))
                .unwrap();
            clock.advance(Duration::milliseconds(10));
            let size = fs::metadata(log.path()).unwrap().len();
            assert!(size <= 4096, "{size} bytes after line {n}");
        }
        let kept = log.tail(1000);
        // Whole lines only, newest kept, in order.
        assert!(kept.len() > 20, "{}", kept.len());
        assert_eq!(kept.last().unwrap().detail, json!({ "n": 399 }));
        let numbers: Vec<i64> = kept.iter().map(|e| e.detail["n"].as_i64().unwrap()).collect();
        assert!(numbers.windows(2).all(|w| w[1] == w[0] + 1), "{numbers:?}");
        let text = fs::read_to_string(log.path()).unwrap();
        assert_eq!(text.lines().count(), kept.len());
    }

    #[test]
    fn a_missing_log_is_empty() {
        let dir = tempfile::tempdir().unwrap();
        let (_, log) = rig(&dir.path().join("not-yet"));
        assert!(log.tail(50).is_empty());
    }
}
