//! Port of `legacy-winui/.../Core/Utilities/BackendTrafficState.cs`,
//! `Core/Models/BackendTrafficEntry.cs` and `Infrastructure/BackendTrafficTap.cs`.
//!
//! `migration-status.md` files the traffic tap under `acc-core`, but every writer is a Phase 7
//! backend client and nothing else records into it, so it lands here; the row is annotated.
//!
//! The one behavioural change is the change notification. C# raises
//! `IBackendTrafficTap.TrafficChanged` after each record and the server-monitor page re-reads the
//! snapshot; here [`BackendTrafficTap`] bumps a counter that [`BackendTrafficTap::change_count`]
//! exposes. Pushing that to the frontend is a Tauri event, which is Phase 9's job.

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use chrono::{DateTime, Utc};

use crate::http::HttpMethod;

/// `BackendTrafficState.ActivityWindow` — how long an exchange keeps the arrow lit.
pub const ACTIVITY_WINDOW: Duration = Duration::from_millis(300);

/// `BackendTrafficState.OnlineWindow` — how long one success keeps the server "online".
pub const ONLINE_WINDOW: Duration = Duration::from_secs(5 * 60);

/// `BackendTrafficState.MaxEntries` — the log is a ring of the newest 100 entries.
pub const MAX_ENTRIES: usize = 100;

/// Which half of an exchange an entry describes.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum BackendTrafficPhase {
    /// A request went out.
    Request,
    /// A response came back, successful or not.
    Response,
    /// The exchange failed before producing a status.
    Error,
}

/// `BackendTrafficCounts` — the counters the server-monitor page shows and can reset.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct BackendTrafficCounts {
    /// Requests recorded since the last reset.
    pub request_count: u32,
    /// Responses recorded since the last reset.
    pub response_count: u32,
    /// Errors recorded since the last reset.
    pub error_count: u32,
}

impl BackendTrafficCounts {
    /// `TotalCount`.
    pub const fn total_count(&self) -> u32 {
        self.request_count + self.response_count + self.error_count
    }
}

/// One line of the traffic log.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BackendTrafficEntry {
    /// When it happened.
    pub timestamp: DateTime<Utc>,
    /// Request, response, or error.
    pub phase: BackendTrafficPhase,
    /// HTTP method.
    pub method: HttpMethod,
    /// `uri.AbsolutePath` — path only, no scheme, host or query.
    pub path: String,
    /// HTTP status, for [`BackendTrafficPhase::Response`] only.
    pub status_code: Option<u16>,
    /// Round-trip time, absent for a request entry.
    pub duration: Option<Duration>,
    /// `"Request sent"`, `"OK"`, a response body, or an error message.
    pub message: String,
}

/// `BackendTrafficSnapshot` — what the header indicator binds to.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct BackendTrafficSnapshot {
    /// A 2xx landed within [`ONLINE_WINDOW`].
    pub is_server_online: bool,
    /// A request went out within [`ACTIVITY_WINDOW`].
    pub is_uplink_active: bool,
    /// A response or error landed within [`ACTIVITY_WINDOW`].
    pub is_downlink_active: bool,
    /// When the last 2xx landed.
    pub last_success_at: Option<DateTime<Utc>>,
    /// When the last failure landed.
    pub last_failure_at: Option<DateTime<Utc>>,
    /// The last failure's message.
    pub last_error_message: Option<String>,
}

/// `BackendTrafficState` — the counters, the ring buffer, and the activity windows. Not
/// synchronised; [`BackendTrafficTap`] is the shared-access wrapper.
#[derive(Debug, Default)]
pub struct BackendTrafficState {
    entries: Vec<BackendTrafficEntry>,
    last_uplink_at: Option<DateTime<Utc>>,
    last_downlink_at: Option<DateTime<Utc>>,
    last_success_at: Option<DateTime<Utc>>,
    last_failure_at: Option<DateTime<Utc>>,
    last_error_message: Option<String>,
    counts: BackendTrafficCounts,
}

impl BackendTrafficState {
    /// An empty log.
    pub fn new() -> Self {
        Self::default()
    }

    /// `RecordRequest`.
    pub fn record_request(&mut self, method: HttpMethod, path: &str, timestamp: DateTime<Utc>) {
        self.last_uplink_at = Some(timestamp);
        self.counts.request_count += 1;
        self.add_entry(BackendTrafficEntry {
            timestamp,
            phase: BackendTrafficPhase::Request,
            method,
            path: path.to_owned(),
            status_code: None,
            duration: None,
            message: "Request sent".to_owned(),
        });
    }

    /// `RecordResponse`. A 2xx moves `LastSuccessAt`; anything else moves `LastFailureAt` and
    /// replaces `LastErrorMessage`.
    pub fn record_response(
        &mut self,
        method: HttpMethod,
        path: &str,
        status_code: u16,
        duration: Duration,
        message: &str,
        timestamp: DateTime<Utc>,
    ) {
        self.last_downlink_at = Some(timestamp);
        self.counts.response_count += 1;
        if (200..=299).contains(&status_code) {
            self.last_success_at = Some(timestamp);
        } else {
            self.last_failure_at = Some(timestamp);
            self.last_error_message = Some(message.to_owned());
        }

        self.add_entry(BackendTrafficEntry {
            timestamp,
            phase: BackendTrafficPhase::Response,
            method,
            path: path.to_owned(),
            status_code: Some(status_code),
            duration: Some(duration),
            message: message.to_owned(),
        });
    }

    /// `RecordError`.
    pub fn record_error(
        &mut self,
        method: HttpMethod,
        path: &str,
        duration: Duration,
        message: &str,
        timestamp: DateTime<Utc>,
    ) {
        self.last_downlink_at = Some(timestamp);
        self.last_failure_at = Some(timestamp);
        self.last_error_message = Some(message.to_owned());
        self.counts.error_count += 1;
        self.add_entry(BackendTrafficEntry {
            timestamp,
            phase: BackendTrafficPhase::Error,
            method,
            path: path.to_owned(),
            status_code: None,
            duration: Some(duration),
            message: message.to_owned(),
        });
    }

    /// `GetSnapshot`.
    pub fn snapshot(&self, now: DateTime<Utc>) -> BackendTrafficSnapshot {
        BackendTrafficSnapshot {
            is_server_online: is_within(self.last_success_at, now, ONLINE_WINDOW),
            is_uplink_active: is_within(self.last_uplink_at, now, ACTIVITY_WINDOW),
            is_downlink_active: is_within(self.last_downlink_at, now, ACTIVITY_WINDOW),
            last_success_at: self.last_success_at,
            last_failure_at: self.last_failure_at,
            last_error_message: self.last_error_message.clone(),
        }
    }

    /// `GetEntries` — oldest first.
    pub fn entries(&self) -> &[BackendTrafficEntry] {
        &self.entries
    }

    /// `GetCounts`.
    pub const fn counts(&self) -> BackendTrafficCounts {
        self.counts
    }

    /// `ClearCounts` — resets the counters and keeps the log, which
    /// `BackendTrafficStateTests.ClearCounts_DoesNotClearTrafficEntries` pins down.
    pub fn clear_counts(&mut self) {
        self.counts = BackendTrafficCounts::default();
    }

    fn add_entry(&mut self, entry: BackendTrafficEntry) {
        self.entries.push(entry);
        if self.entries.len() > MAX_ENTRIES {
            self.entries.drain(..self.entries.len() - MAX_ENTRIES);
        }
    }
}

/// `now - last <= window`, and `false` when nothing has been recorded.
///
/// `DateTimeOffset` subtraction is signed, so a timestamp in the future also counts as recent in
/// C#; `chrono`'s `signed_duration_since` keeps that.
fn is_within(last: Option<DateTime<Utc>>, now: DateTime<Utc>, window: Duration) -> bool {
    let Some(last) = last else {
        return false;
    };

    let Ok(window) = chrono::Duration::from_std(window) else {
        return false;
    };

    now.signed_duration_since(last) <= window
}

/// `IBackendTrafficTap` — what a backend client is handed so it can report what it did.
pub trait TrafficTap: Send + Sync {
    /// `RecordRequest`.
    fn record_request(&self, method: HttpMethod, path: &str, timestamp: DateTime<Utc>);

    /// `RecordResponse`.
    fn record_response(
        &self,
        method: HttpMethod,
        path: &str,
        status_code: u16,
        duration: Duration,
        message: &str,
        timestamp: DateTime<Utc>,
    );

    /// `RecordError`.
    fn record_error(
        &self,
        method: HttpMethod,
        path: &str,
        duration: Duration,
        message: &str,
        timestamp: DateTime<Utc>,
    );
}

/// `BackendTrafficTap` — a [`BackendTrafficState`] behind a lock, with a change counter standing
/// in for the C# `TrafficChanged` event.
#[derive(Debug, Default)]
pub struct BackendTrafficTap {
    state: Mutex<BackendTrafficState>,
    change_count: AtomicU64,
}

impl BackendTrafficTap {
    /// An empty tap.
    pub fn new() -> Self {
        Self::default()
    }

    /// How many times `TrafficChanged` would have fired.
    pub fn change_count(&self) -> u64 {
        self.change_count.load(Ordering::SeqCst)
    }

    /// `GetSnapshot`.
    pub fn snapshot(&self, now: DateTime<Utc>) -> BackendTrafficSnapshot {
        self.locked().snapshot(now)
    }

    /// `GetCounts`.
    pub fn counts(&self) -> BackendTrafficCounts {
        self.locked().counts()
    }

    /// `GetEntries` — a copy, as in C#, because the caller outlives the lock.
    pub fn entries(&self) -> Vec<BackendTrafficEntry> {
        self.locked().entries().to_vec()
    }

    /// `ClearCounts`, which also raises `TrafficChanged`.
    pub fn clear_counts(&self) {
        self.locked().clear_counts();
        self.changed();
    }

    /// The lock is only ever held for one record or one read, so a poisoned lock means a panic
    /// inside `BackendTrafficState` — recovering the guard keeps diagnostics alive instead of
    /// taking the whole sync loop down with it.
    fn locked(&self) -> std::sync::MutexGuard<'_, BackendTrafficState> {
        self.state
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    fn changed(&self) {
        self.change_count.fetch_add(1, Ordering::SeqCst);
    }
}

impl TrafficTap for BackendTrafficTap {
    fn record_request(&self, method: HttpMethod, path: &str, timestamp: DateTime<Utc>) {
        self.locked().record_request(method, path, timestamp);
        self.changed();
    }

    fn record_response(
        &self,
        method: HttpMethod,
        path: &str,
        status_code: u16,
        duration: Duration,
        message: &str,
        timestamp: DateTime<Utc>,
    ) {
        self.locked()
            .record_response(method, path, status_code, duration, message, timestamp);
        self.changed();
    }

    fn record_error(
        &self,
        method: HttpMethod,
        path: &str,
        duration: Duration,
        message: &str,
        timestamp: DateTime<Utc>,
    ) {
        self.locked()
            .record_error(method, path, duration, message, timestamp);
        self.changed();
    }
}
