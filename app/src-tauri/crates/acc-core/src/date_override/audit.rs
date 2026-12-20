//! `date-override-audit.jsonl` — what was sent to which device, why, and what came back.
//!
//! One JSON object per line, keys in snake_case: `ts`, `local`, `actor`, `event`, `device_id`,
//! `override_ids`, `reason`, plus the event's own fields. Append-only; past
//! [`MAX_BYTES`] the file moves to `<name>.1` (replacing the previous one), and
//! [`AuditLog::prune`] drops lines older than [`RETENTION_DAYS`].

use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};

use chrono::{DateTime, Duration, SecondsFormat, Utc};
use serde::Serialize;
use serde_json::{Map, Value};

use super::desired::local_time;
use super::model::JobReason;

/// Rotate once the file is this large.
pub const MAX_BYTES: u64 = 5 * 1024 * 1024;
/// Entries older than this are dropped by [`AuditLog::prune`].
pub const RETENTION_DAYS: i64 = 90;
/// How many entries the history view reads.
pub const HISTORY_LIMIT: usize = 500;

/// "Now", and the zone that turns it into the store's date.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Moment {
    pub now: DateTime<Utc>,
    pub time_zone_id: String,
}

/// One entry, before the timestamp and the actor are put on it.
#[derive(Debug, Clone)]
pub struct AuditEvent {
    event: &'static str,
    device_id: Option<u8>,
    override_ids: Vec<String>,
    reason: Option<&'static str>,
    fields: Map<String, Value>,
}

impl AuditEvent {
    pub fn new(event: &'static str) -> Self {
        Self {
            event,
            device_id: None,
            override_ids: Vec::new(),
            reason: None,
            fields: Map::new(),
        }
    }

    pub fn device(mut self, device_id: u8) -> Self {
        self.device_id = Some(device_id);
        self
    }

    pub fn overrides(mut self, ids: impl IntoIterator<Item = String>) -> Self {
        self.override_ids.extend(ids);
        self
    }

    /// The job's reason, and the overrides behind it.
    pub fn reason(mut self, reason: &JobReason) -> Self {
        self.reason = Some(reason.code());
        self.overrides(reason.override_ids().iter().cloned())
    }

    pub fn field(mut self, key: &str, value: impl Serialize) -> Self {
        let value = serde_json::to_value(value).unwrap_or(Value::Null);
        self.fields.insert(key.to_owned(), value);
        self
    }

    fn line(self, at: &Moment, actor: &str) -> String {
        let mut entry = Map::new();
        let mut put = |key: &str, value: Value| entry.insert(key.to_owned(), value);
        put(
            "ts",
            at.now.to_rfc3339_opts(SecondsFormat::Millis, true).into(),
        );
        let local = local_time(at.now, &at.time_zone_id).format("%Y-%m-%dT%H:%M:%S");
        put("local", local.to_string().into());
        put("actor", actor.into());
        put("event", self.event.into());
        if let Some(device_id) = self.device_id {
            put("device_id", device_id.into());
        }
        put("override_ids", self.override_ids.into());
        if let Some(reason) = self.reason {
            put("reason", reason.into());
        }
        for (key, value) in self.fields {
            put(&key, value);
        }
        format!("{}\n", Value::Object(entry))
    }
}

/// Handle on the audit file. Clones share one lock, so a rotation never races an append.
#[derive(Debug, Clone)]
pub struct AuditLog {
    path: PathBuf,
    max_bytes: u64,
    lock: Arc<Mutex<()>>,
}

impl AuditLog {
    pub fn new(path: impl Into<PathBuf>) -> Self {
        Self::with_max_bytes(path, MAX_BYTES)
    }

    /// [`AuditLog::new`] with another rotation size, for tests.
    pub fn with_max_bytes(path: impl Into<PathBuf>, max_bytes: u64) -> Self {
        Self {
            path: path.into(),
            max_bytes,
            lock: Arc::default(),
        }
    }

    /// `<name>.1`, the rotated-out file.
    pub fn rotated_path(&self) -> PathBuf {
        let mut name = self.path.clone().into_os_string();
        name.push(".1");
        name.into()
    }

    /// The newest `limit` entries, newest first.
    pub fn recent(&self, limit: usize) -> Vec<Value> {
        let _guard = self.guard();
        let mut entries: Vec<Value> = [self.rotated_path(), self.path.clone()]
            .iter()
            .flat_map(|path| read_lines(path))
            .filter_map(|line| serde_json::from_str(&line).ok())
            .collect();
        entries.reverse();
        entries.truncate(limit);
        entries
    }

    /// Drops entries older than [`RETENTION_DAYS`]. Run once per launch.
    pub fn prune(&self, now: DateTime<Utc>) {
        let _guard = self.guard();
        for path in [self.rotated_path(), self.path.clone()] {
            if let Err(error) = prune_file(&path, now - Duration::days(RETENTION_DAYS)) {
                tracing::warn!(path = %path.display(), %error, "date override audit: prune failed");
            }
        }
    }

    fn append(&self, line: &str) -> io::Result<()> {
        let _guard = self.guard();
        let size = fs::metadata(&self.path).map_or(0, |meta| meta.len());
        if size > 0 && size + line.len() as u64 > self.max_bytes {
            fs::rename(&self.path, self.rotated_path())?;
        }
        if let Some(directory) = self.path.parent() {
            fs::create_dir_all(directory)?;
        }
        fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(&self.path)?
            .write_all(line.as_bytes())
    }

    fn guard(&self) -> MutexGuard<'_, ()> {
        self.lock.lock().unwrap_or_else(|err| err.into_inner())
    }
}

/// Appends one entry. A log that cannot be written is reported to the app log and never stops the
/// work it describes: a store must still close on the day it was told to.
pub fn record(log: &AuditLog, at: &Moment, actor: &str, event: AuditEvent) {
    let name = event.event;
    if let Err(error) = log.append(&event.line(at, actor)) {
        tracing::warn!(event = name, %error, "date override audit: write failed");
    }
}

fn read_lines(path: &Path) -> Vec<String> {
    let bytes = fs::read(path).unwrap_or_default();
    String::from_utf8_lossy(&bytes)
        .lines()
        .map(str::to_owned)
        .collect()
}

fn prune_file(path: &Path, oldest: DateTime<Utc>) -> io::Result<()> {
    let lines = read_lines(path);
    let is_old = |line: &String| {
        serde_json::from_str::<Value>(line)
            .ok()
            .and_then(|entry| entry["ts"].as_str()?.parse::<DateTime<Utc>>().ok())
            .is_some_and(|ts| ts < oldest)
    };
    let kept: Vec<&String> = lines.iter().filter(|line| !is_old(line)).collect();
    if kept.len() == lines.len() {
        return Ok(());
    }
    if kept.is_empty() {
        return fs::remove_file(path);
    }
    let mut text = String::new();
    for line in kept {
        text.push_str(line);
        text.push('\n');
    }
    let mut tmp = path.to_path_buf().into_os_string();
    tmp.push(".tmp");
    fs::write(&tmp, text)?;
    fs::rename(&tmp, path)
}
