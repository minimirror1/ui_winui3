//! Backend Settings page's "서버 연결 테스트" card — the Tauri surface over
//! `acc_backend::connection_test` (`docs/server-connection-test-plan.md` §4.5).
//!
//! The API key always comes from the credential store via [`build_config`]; `overrides` only ever
//! carries the draft `baseUrl`/`bearerToken` the Backend Settings form has not saved yet. No field
//! on any DTO here can hold a header value — see the plan's §4.4 no-secret guarantee.

use acc_backend::config::BackendConfig;
use acc_backend::connection_test::{
    run_connection_test, ConnectionTestCode, ConnectionTestInput, ConnectionTestReport,
    ConnectionTestTimeouts, LocalSyncState, Overall, StepId, StepResult, StepStatus,
};
use acc_backend::services::CancellationToken;
use serde::{Deserialize, Serialize};
use std::sync::{Mutex, PoisonError};
use tauri::{AppHandle, Emitter, State};
use ts_rs::TS;

use crate::commands::backend::{build_config, traffic_tap};
use crate::events::BACKEND_CONNECTION_TEST_STEP;
use crate::state::AppState;

// ── DTOs ────────────────────────────────────────────────────────────────

/// The Backend Settings form's unsaved draft — `Some("")` is an empty URL (→ `InvalidUrl`),
/// `None` keeps the saved value.
#[derive(Debug, Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(
    export,
    export_to = "../../src/ipc/BackendConnectionTestOverridesDto.ts"
)]
pub struct BackendConnectionTestOverridesDto {
    pub base_url: Option<String>,
    pub bearer_token: Option<String>,
}

/// `acc_backend::connection_test::StepId`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../../src/ipc/BackendConnectionTestStepIdDto.ts")]
pub enum BackendConnectionTestStepIdDto {
    Config,
    Dns,
    Tcp,
    Tls,
    Http,
    Latency,
    Auth,
    Endpoint,
    Clock,
    Sync,
}

impl From<StepId> for BackendConnectionTestStepIdDto {
    fn from(value: StepId) -> Self {
        match value {
            StepId::Config => Self::Config,
            StepId::Dns => Self::Dns,
            StepId::Tcp => Self::Tcp,
            StepId::Tls => Self::Tls,
            StepId::Http => Self::Http,
            StepId::Latency => Self::Latency,
            StepId::Auth => Self::Auth,
            StepId::Endpoint => Self::Endpoint,
            StepId::Clock => Self::Clock,
            StepId::Sync => Self::Sync,
        }
    }
}

/// `acc_backend::connection_test::StepStatus`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../../src/ipc/BackendConnectionTestStatusDto.ts")]
pub enum BackendConnectionTestStatusDto {
    Pass,
    Warn,
    Fail,
    Skip,
}

impl From<StepStatus> for BackendConnectionTestStatusDto {
    fn from(value: StepStatus) -> Self {
        match value {
            StepStatus::Pass => Self::Pass,
            StepStatus::Warn => Self::Warn,
            StepStatus::Fail => Self::Fail,
            StepStatus::Skip => Self::Skip,
        }
    }
}

/// `acc_backend::connection_test::ConnectionTestCode` — the 31 variants of
/// `docs/server-connection-test-plan.md` §4.1 verbatim, plus `MappingObjectsMissing` (§7.5) and the
/// accurate-skip-reason codes `PriorSkipped`/`TlsUndetermined`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../../src/ipc/BackendConnectionTestCodeDto.ts")]
pub enum BackendConnectionTestCodeDto {
    InvalidUrl,
    InsecureScheme,
    ClientBuildFailed,
    DnsFailed,
    TcpRefused,
    TcpTimeout,
    TcpFailed,
    TlsFailed,
    HttpTimeout,
    HttpFailed,
    Redirected,
    AuthRejected,
    AuthForbidden,
    EndpointNotFound,
    ServerError,
    UnexpectedStatus,
    InvalidResponse,
    StoreNotFound,
    PcNotFound,
    MappingObjectsMissing,
    SlowLatency,
    ClockSkew,
    NoDateHeader,
    NoApiKey,
    StoreNotConfigured,
    SyncDisabled,
    ServicesNotRunning,
    NoMappings,
    NotApplicable,
    Timeout,
    Cancelled,
    Skipped,
    PriorSkipped,
    TlsUndetermined,
}

impl From<ConnectionTestCode> for BackendConnectionTestCodeDto {
    fn from(value: ConnectionTestCode) -> Self {
        match value {
            ConnectionTestCode::InvalidUrl => Self::InvalidUrl,
            ConnectionTestCode::InsecureScheme => Self::InsecureScheme,
            ConnectionTestCode::ClientBuildFailed => Self::ClientBuildFailed,
            ConnectionTestCode::DnsFailed => Self::DnsFailed,
            ConnectionTestCode::TcpRefused => Self::TcpRefused,
            ConnectionTestCode::TcpTimeout => Self::TcpTimeout,
            ConnectionTestCode::TcpFailed => Self::TcpFailed,
            ConnectionTestCode::TlsFailed => Self::TlsFailed,
            ConnectionTestCode::HttpTimeout => Self::HttpTimeout,
            ConnectionTestCode::HttpFailed => Self::HttpFailed,
            ConnectionTestCode::Redirected => Self::Redirected,
            ConnectionTestCode::AuthRejected => Self::AuthRejected,
            ConnectionTestCode::AuthForbidden => Self::AuthForbidden,
            ConnectionTestCode::EndpointNotFound => Self::EndpointNotFound,
            ConnectionTestCode::ServerError => Self::ServerError,
            ConnectionTestCode::UnexpectedStatus => Self::UnexpectedStatus,
            ConnectionTestCode::InvalidResponse => Self::InvalidResponse,
            ConnectionTestCode::StoreNotFound => Self::StoreNotFound,
            ConnectionTestCode::PcNotFound => Self::PcNotFound,
            ConnectionTestCode::MappingObjectsMissing => Self::MappingObjectsMissing,
            ConnectionTestCode::SlowLatency => Self::SlowLatency,
            ConnectionTestCode::ClockSkew => Self::ClockSkew,
            ConnectionTestCode::NoDateHeader => Self::NoDateHeader,
            ConnectionTestCode::NoApiKey => Self::NoApiKey,
            ConnectionTestCode::StoreNotConfigured => Self::StoreNotConfigured,
            ConnectionTestCode::SyncDisabled => Self::SyncDisabled,
            ConnectionTestCode::ServicesNotRunning => Self::ServicesNotRunning,
            ConnectionTestCode::NoMappings => Self::NoMappings,
            ConnectionTestCode::NotApplicable => Self::NotApplicable,
            ConnectionTestCode::Timeout => Self::Timeout,
            ConnectionTestCode::Cancelled => Self::Cancelled,
            ConnectionTestCode::Skipped => Self::Skipped,
            ConnectionTestCode::PriorSkipped => Self::PriorSkipped,
            ConnectionTestCode::TlsUndetermined => Self::TlsUndetermined,
        }
    }
}

/// `acc_backend::connection_test::Overall`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../../src/ipc/BackendConnectionTestOverallDto.ts")]
pub enum BackendConnectionTestOverallDto {
    Pass,
    Warn,
    Fail,
    Cancelled,
}

impl From<Overall> for BackendConnectionTestOverallDto {
    fn from(value: Overall) -> Self {
        match value {
            Overall::Pass => Self::Pass,
            Overall::Warn => Self::Warn,
            Overall::Fail => Self::Fail,
            Overall::Cancelled => Self::Cancelled,
        }
    }
}

/// One finished step — also the `backend://connection-test-step` event payload.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/BackendConnectionTestStepDto.ts")]
pub struct BackendConnectionTestStepDto {
    pub id: BackendConnectionTestStepIdDto,
    pub status: BackendConnectionTestStatusDto,
    pub elapsed_ms: Option<f64>,
    pub code: Option<BackendConnectionTestCodeDto>,
    pub detail: Option<String>,
}

impl From<StepResult> for BackendConnectionTestStepDto {
    fn from(step: StepResult) -> Self {
        Self {
            id: step.id.into(),
            status: step.status.into(),
            elapsed_ms: step.elapsed_ms.map(|ms| ms as f64),
            code: step.code.map(Into::into),
            detail: step.detail,
        }
    }
}

/// `backend_connection_test`'s result.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/BackendConnectionTestReportDto.ts")]
pub struct BackendConnectionTestReportDto {
    pub started_at_ms: f64,
    pub total_ms: f64,
    pub overall: BackendConnectionTestOverallDto,
    pub target_url: String,
    pub scheme: String,
    pub host: String,
    pub port: u16,
    pub probe_path: String,
    pub api_key_present: bool,
    pub bearer_present: bool,
    pub steps: Vec<BackendConnectionTestStepDto>,
}

impl From<ConnectionTestReport> for BackendConnectionTestReportDto {
    fn from(report: ConnectionTestReport) -> Self {
        Self {
            started_at_ms: report.started_at.timestamp_millis() as f64,
            total_ms: report.total_ms as f64,
            overall: report.overall.into(),
            target_url: report.target_url,
            scheme: report.scheme,
            host: report.host,
            port: report.port,
            probe_path: report.probe_path,
            api_key_present: report.api_key_present,
            bearer_present: report.bearer_present,
            steps: report.steps.into_iter().map(Into::into).collect(),
        }
    }
}

// ── commands ────────────────────────────────────────────────────────────

/// `overrides`, applied on top of the saved [`BackendConfig`] — the Backend Settings form's
/// unsaved draft. The API key is never touched: it always comes from `build_config`.
fn apply_overrides(
    mut config: BackendConfig,
    overrides: Option<BackendConnectionTestOverridesDto>,
) -> BackendConfig {
    if let Some(overrides) = overrides {
        if let Some(base_url) = overrides.base_url {
            config.base_url = base_url;
        }
        if let Some(bearer_token) = overrides.bearer_token {
            config.bearer_token = bearer_token;
        }
    }
    config
}

/// Holds the `connection_test_cancel` slot for the lifetime of one run.
///
/// A present token means a run is still in flight — *cancelled or not*: cancelling only asks the
/// run to wind down, and its in-flight step may take a moment to notice. Treating a cancelled token
/// as "free" let a second run claim the slot, after which the first run's tail cleared the second
/// run's token and its cancel became a no-op. RAII (as `TransferSlot` in `motion_files.rs`) so the
/// slot is released on every exit, including a dropped future, and only by the run that owns it.
struct ConnectionTestSlot<'a>(&'a Mutex<Option<CancellationToken>>);

impl<'a> ConnectionTestSlot<'a> {
    /// `None` when another run — cancelled or not — still holds the slot.
    fn claim(slot: &'a Mutex<Option<CancellationToken>>) -> Option<(Self, CancellationToken)> {
        let mut guard = slot.lock().expect("connection test cancel mutex poisoned");
        if guard.is_some() {
            return None;
        }
        let token = CancellationToken::new();
        *guard = Some(token.clone());
        Some((Self(slot), token))
    }
}

impl Drop for ConnectionTestSlot<'_> {
    fn drop(&mut self) {
        *self.0.lock().unwrap_or_else(PoisonError::into_inner) = None;
    }
}

/// Runs the ten-step server diagnostic of `docs/server-connection-test-plan.md` §3 against the
/// saved backend settings, with `overrides` (the Backend Settings form's unsaved draft) applied on
/// top. The API key always comes from the credential store and never from the caller.
#[tauri::command]
pub async fn backend_connection_test(
    app: AppHandle,
    state: State<'_, AppState>,
    overrides: Option<BackendConnectionTestOverridesDto>,
) -> Result<BackendConnectionTestReportDto, String> {
    let (config, country_code, store_id, pc_id) = {
        let settings = state
            .backend_settings
            .lock()
            .expect("backend settings mutex poisoned");
        (
            apply_overrides(build_config(&settings), overrides),
            settings.store_country_code.clone(),
            settings.store_id.clone(),
            settings.pc_id.clone(),
        )
    };

    let sync = {
        let supervisor = state
            .backend_services
            .lock()
            .expect("backend services mutex poisoned");
        LocalSyncState {
            services_running: supervisor.is_running(),
            running_task_count: supervisor.running_task_count(),
        }
    };

    let Some((_slot, cancel)) = ConnectionTestSlot::claim(&state.connection_test_cancel) else {
        return Err("Connection test already running.".into());
    };

    let mut emit = |step: &StepResult| {
        let _ = app.emit(
            BACKEND_CONNECTION_TEST_STEP,
            BackendConnectionTestStepDto::from(step.clone()),
        );
    };

    let report = run_connection_test(
        ConnectionTestInput {
            config: &config,
            country_code: &country_code,
            store_id: &store_id,
            pc_id: &pc_id,
            sync,
            timeouts: ConnectionTestTimeouts::default(),
            traffic_tap: traffic_tap(&state),
        },
        cancel,
        &mut emit,
    )
    .await;

    tracing::info!(overall = ?report.overall, total_ms = report.total_ms, "backend connection test finished");

    Ok(BackendConnectionTestReportDto::from(report))
}

/// Cancels the run in flight; `false` (not an error) when nothing is running — same contract as
/// `device_cancel_motion_transfer`.
#[tauri::command]
pub fn backend_connection_test_cancel(state: State<AppState>) -> bool {
    let slot = state
        .connection_test_cancel
        .lock()
        .expect("connection test cancel mutex poisoned");
    match &*slot {
        Some(token) if !token.is_cancelled() => {
            token.cancel();
            true
        }
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const ALL_CODES: [ConnectionTestCode; 34] = [
        ConnectionTestCode::InvalidUrl,
        ConnectionTestCode::InsecureScheme,
        ConnectionTestCode::ClientBuildFailed,
        ConnectionTestCode::DnsFailed,
        ConnectionTestCode::TcpRefused,
        ConnectionTestCode::TcpTimeout,
        ConnectionTestCode::TcpFailed,
        ConnectionTestCode::TlsFailed,
        ConnectionTestCode::HttpTimeout,
        ConnectionTestCode::HttpFailed,
        ConnectionTestCode::Redirected,
        ConnectionTestCode::AuthRejected,
        ConnectionTestCode::AuthForbidden,
        ConnectionTestCode::EndpointNotFound,
        ConnectionTestCode::ServerError,
        ConnectionTestCode::UnexpectedStatus,
        ConnectionTestCode::InvalidResponse,
        ConnectionTestCode::StoreNotFound,
        ConnectionTestCode::PcNotFound,
        ConnectionTestCode::MappingObjectsMissing,
        ConnectionTestCode::SlowLatency,
        ConnectionTestCode::ClockSkew,
        ConnectionTestCode::NoDateHeader,
        ConnectionTestCode::NoApiKey,
        ConnectionTestCode::StoreNotConfigured,
        ConnectionTestCode::SyncDisabled,
        ConnectionTestCode::ServicesNotRunning,
        ConnectionTestCode::NoMappings,
        ConnectionTestCode::NotApplicable,
        ConnectionTestCode::Timeout,
        ConnectionTestCode::Cancelled,
        ConnectionTestCode::Skipped,
        ConnectionTestCode::PriorSkipped,
        ConnectionTestCode::TlsUndetermined,
    ];

    /// Pins that every `ConnectionTestCode` variant's JSON string matches its Rust `Debug` name —
    /// i.e. the TS union member names match the `BackendTest_Code_<Variant>` i18n key suffixes.
    #[test]
    fn code_dto_round_trips_every_variant() {
        for code in ALL_CODES {
            let dto = BackendConnectionTestCodeDto::from(code);
            let json = serde_json::to_string(&dto).expect("code dto serialises");
            assert_eq!(json, format!("\"{code:?}\""));
        }
    }

    #[test]
    fn overrides_replace_only_provided_fields() {
        let base = BackendConfig {
            base_url: "https://original.example".to_owned(),
            bearer_token: "original-bearer".to_owned(),
            ..BackendConfig::default()
        };

        let overridden = apply_overrides(
            base.clone(),
            Some(BackendConnectionTestOverridesDto {
                base_url: Some(String::new()),
                bearer_token: None,
            }),
        );

        assert_eq!(overridden.base_url, "");
        assert_eq!(overridden.bearer_token, "original-bearer");

        let untouched = apply_overrides(base, None);
        assert_eq!(untouched.base_url, "https://original.example");
        assert_eq!(untouched.bearer_token, "original-bearer");
    }

    #[test]
    fn a_cancelled_run_still_blocks_a_new_one_until_it_finishes() {
        let slot = Mutex::new(None);

        let (first, first_token) = ConnectionTestSlot::claim(&slot).expect("idle slot is free");
        assert!(ConnectionTestSlot::claim(&slot).is_none());

        // Cancelling only asks the run to wind down; it still owns the slot until it drops.
        first_token.cancel();
        assert!(ConnectionTestSlot::claim(&slot).is_none());

        drop(first);
        let (_second, second_token) =
            ConnectionTestSlot::claim(&slot).expect("a finished run releases the slot");
        assert!(!second_token.is_cancelled());
    }

    #[test]
    fn the_slot_holds_the_running_runs_own_token() {
        let slot = Mutex::new(None);

        let (_run, run_token) = ConnectionTestSlot::claim(&slot).expect("idle slot is free");

        // `backend_connection_test_cancel` cancels whatever the slot holds; it must be this run's.
        let held = slot
            .lock()
            .expect("slot lock")
            .clone()
            .expect("the run's token is in the slot");
        held.cancel();
        assert!(run_token.is_cancelled());
    }
}
