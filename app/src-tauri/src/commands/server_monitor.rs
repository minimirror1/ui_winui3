//! Server Monitor page commands (Phase 9j) — a thin read/clear surface over the
//! `acc_backend::BackendTrafficTap` every `BackendServerCatalogClient` in `commands/backend.rs`
//! already reports into (Phase 7/9j wiring, see `commands/backend.rs::traffic_tap`).
//!
//! Port of `UI/Views/ServerMonitorPage.xaml` / `UI/ViewModels/ServerMonitorViewModel.cs`.
//! `ServerMonitorViewModel.Refresh` re-read the tap's snapshot, counts and entries on every
//! `TrafficChanged`; here that trio is one `BackendTrafficBatchDto`, returned by
//! [`traffic_backend_snapshot`] for the initial load and pushed again by
//! [`run_backend_traffic_emit_loop`] over [`crate::events::BACKEND_TRAFFIC_CHANGED`] whenever the
//! tap's change counter moves. The ring never holds more than
//! `acc_backend::traffic::MAX_ENTRIES` (100) entries, so — unlike the serial taps — there is no
//! need to batch records themselves; only the *poll* is batched, to avoid emitting on every single
//! record during a burst.

use std::time::Duration;

use acc_backend::traffic::{BackendTrafficCounts, BackendTrafficEntry, BackendTrafficPhase};
use acc_backend::{HttpMethod, TrafficTap};
use chrono::{DateTime, Utc};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};
use ts_rs::TS;

use crate::events::BACKEND_TRAFFIC_CHANGED;
use crate::state::AppState;

/// How often [`run_backend_traffic_emit_loop`] checks the tap's change counter. Unlike
/// `commands/diagnostics.rs`'s `FLUSH_INTERVAL_MS`, this does not drain anything — it just decides
/// whether a snapshot is worth re-sending.
const EMIT_POLL_INTERVAL_MS: u64 = 75;

/// Duration the demo helper reports for its synthetic response, in `traffic_backend_demo_record`.
const DEMO_RESPONSE_DURATION: Duration = Duration::from_millis(42);

/// `BackendTrafficPhase.ToString()`.
#[derive(Debug, Clone, Copy, Serialize, TS)]
#[ts(export, export_to = "../../src/ipc/BackendTrafficPhaseDto.ts")]
pub enum BackendTrafficPhaseDto {
    Request,
    Response,
    Error,
}

impl From<BackendTrafficPhase> for BackendTrafficPhaseDto {
    fn from(value: BackendTrafficPhase) -> Self {
        match value {
            BackendTrafficPhase::Request => Self::Request,
            BackendTrafficPhase::Response => Self::Response,
            BackendTrafficPhase::Error => Self::Error,
        }
    }
}

/// `ServerTrafficEntryViewModel`, minus the formatting that only needs to happen once: timestamp
/// and duration ride over the wire as raw numbers (like `SerialTrafficEntryDto.timestampMs`) so the
/// frontend can render the timestamp in the viewer's own local time zone.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/BackendTrafficEntryDto.ts")]
pub struct BackendTrafficEntryDto {
    pub timestamp_ms: f64,
    pub phase: BackendTrafficPhaseDto,
    pub method: String,
    pub path: String,
    pub status_code: Option<u16>,
    pub duration_ms: Option<f64>,
    pub message: String,
}

impl From<&BackendTrafficEntry> for BackendTrafficEntryDto {
    fn from(entry: &BackendTrafficEntry) -> Self {
        Self {
            timestamp_ms: entry.timestamp.timestamp_millis() as f64,
            phase: entry.phase.into(),
            method: entry.method.to_string(),
            path: entry.path.clone(),
            status_code: entry.status_code,
            duration_ms: entry
                .duration
                .map(|duration| duration.as_secs_f64() * 1000.0),
            message: entry.message.clone(),
        }
    }
}

/// `BackendTrafficCounts` + `TotalCount`.
#[derive(Debug, Clone, Copy, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/BackendTrafficCountsDto.ts")]
pub struct BackendTrafficCountsDto {
    pub request_count: u32,
    pub response_count: u32,
    pub error_count: u32,
    pub total_count: u32,
}

impl From<BackendTrafficCounts> for BackendTrafficCountsDto {
    fn from(counts: BackendTrafficCounts) -> Self {
        Self {
            request_count: counts.request_count,
            response_count: counts.response_count,
            error_count: counts.error_count,
            total_count: counts.total_count(),
        }
    }
}

/// `BackendTrafficSnapshot` plus `SettingsService.BackendBaseUrl` — the status panel's five rows in
/// one struct, so the page needs no second round trip for the server URL.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/BackendTrafficStatusDto.ts")]
pub struct BackendTrafficStatusDto {
    pub server_url: String,
    pub is_server_online: bool,
    pub is_uplink_active: bool,
    pub is_downlink_active: bool,
    pub last_success_at: Option<f64>,
    pub last_failure_at: Option<f64>,
    pub last_error_message: Option<String>,
}

/// `traffic_backend_snapshot`'s return shape and `backend://traffic-changed`'s payload —
/// `ServerMonitorViewModel.Refresh`'s three reads (`GetSnapshot`/`GetCounts`/`GetEntries`) in one
/// trip, since all three come from the same lock and nothing is saved by spreading them over
/// separate commands.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/BackendTrafficBatchDto.ts")]
pub struct BackendTrafficBatchDto {
    pub status: BackendTrafficStatusDto,
    pub counts: BackendTrafficCountsDto,
    pub entries: Vec<BackendTrafficEntryDto>,
}

fn to_millis(at: DateTime<Utc>) -> f64 {
    at.timestamp_millis() as f64
}

fn build_batch(state: &AppState) -> BackendTrafficBatchDto {
    let tap = &state.backend_traffic;
    let snapshot = tap.snapshot(Utc::now());
    let server_url = state
        .backend_settings
        .lock()
        .expect("backend settings mutex poisoned")
        .base_url
        .clone();

    BackendTrafficBatchDto {
        status: BackendTrafficStatusDto {
            server_url,
            is_server_online: snapshot.is_server_online,
            is_uplink_active: snapshot.is_uplink_active,
            is_downlink_active: snapshot.is_downlink_active,
            last_success_at: snapshot.last_success_at.map(to_millis),
            last_failure_at: snapshot.last_failure_at.map(to_millis),
            last_error_message: snapshot.last_error_message,
        },
        counts: tap.counts().into(),
        entries: tap
            .entries()
            .iter()
            .map(BackendTrafficEntryDto::from)
            .collect(),
    }
}

/// `ServerMonitorViewModel.Refresh` — the page's initial load and the detached-window-equivalent
/// case of a page re-mounting after the ring buffer already has history.
#[tauri::command]
pub fn traffic_backend_snapshot(state: State<AppState>) -> BackendTrafficBatchDto {
    build_batch(&state)
}

/// `ClearCountsCommand` — resets the four counters only; `acc_backend::BackendTrafficTap` keeps
/// the entries, which `tests/traffic_tap.rs::clear_counts_raises_traffic_changed_and_keeps_entries`
/// already pins at the crate level.
#[tauri::command]
pub fn traffic_backend_clear_counts(state: State<AppState>) -> BackendTrafficCountsDto {
    state.backend_traffic.clear_counts();
    state.backend_traffic.counts().into()
}

/// Feeds the shared tap one synthetic request/response pair, so the page is usable with no
/// reachable backend (Vitest and manual UI checks alike). This never claims a real HTTP exchange
/// happened — the message says so — unlike `backend_get_store_list` and friends, which fail
/// closed instead of fabricating a response when the network is down.
#[tauri::command]
pub fn traffic_backend_demo_record(state: State<AppState>) {
    let tap = &state.backend_traffic;
    let path = "/v1/service/stores";
    tap.record_request(HttpMethod::Get, path, Utc::now());
    tap.record_response(
        HttpMethod::Get,
        path,
        200,
        DEMO_RESPONSE_DURATION,
        "OK (demo traffic, no server contacted)",
        Utc::now(),
    );
}

/// Polls `BackendTrafficTap::change_count` and re-emits the full batch whenever it moves —
/// `IBackendTrafficTap.TrafficChanged` moved behind the IPC boundary. A snapshot at 100 entries is
/// cheap enough that, unlike the serial taps, nothing needs draining or batching here; the poll
/// interval alone caps the emit rate during a burst.
pub async fn run_backend_traffic_emit_loop(app: AppHandle) {
    let mut ticker = tokio::time::interval(Duration::from_millis(EMIT_POLL_INTERVAL_MS));
    let mut last_seen = app.state::<AppState>().backend_traffic.change_count();
    loop {
        ticker.tick().await;
        let state = app.state::<AppState>();
        let current = state.backend_traffic.change_count();
        if current == last_seen {
            continue;
        }
        last_seen = current;

        // A failed emit means no window is listening; the ring buffer still holds the entries, so
        // a monitor opened later picks them up from `traffic_backend_snapshot`.
        let _ = app.emit(BACKEND_TRAFFIC_CHANGED, build_batch(&state));
    }
}
