//! Backend Settings page's "서버 연결 테스트" card — the Tauri surface over
//! `acc_backend::connection_test` (`docs/server-connection-test-plan.md` §4.5).
//!
//! The API key comes from the credential store via [`build_config`] unless `overrides.apiKey`
//! carries a pasted key the setup wizard wants checked *before* saving it. That field is input-only:
//! no DTO this module returns or emits can hold a header value — see the plan's §4.4 no-secret
//! guarantee. The DTO has no `Debug` impl and [`ConfigOverrides`]'s redacts the key.

use crate::oplog::{self, OpActor, OpAction, OpEntry, OpOutcome};
use acc_backend::config::{BackendConfig, ConfigOverrides};
use acc_backend::connection_test::{
    run_connection_test, ConnectionTestCode, ConnectionTestInput, ConnectionTestReport,
    ConnectionTestTimeouts, LocalSyncState, Overall, StepId, StepResult, StepStatus,
};
use acc_backend::services::CancellationToken;
use serde::{Deserialize, Serialize};
use std::sync::{Mutex, PoisonError};
use tauri::{AppHandle, Emitter, State};
use ts_rs::TS;

use crate::commands::backend::{build_config, config_with_key, traffic_tap};
use crate::events::BACKEND_CONNECTION_TEST_STEP;
use crate::state::AppState;

// ── DTOs ────────────────────────────────────────────────────────────────

/// The Backend Settings form's unsaved draft — `Some("")` is an empty URL (→ `InvalidUrl`),
/// `None` keeps the saved value. `apiKey` (optional) is a pasted key to check before it is saved;
/// it is never stored, echoed back, or logged.
#[derive(Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(
    export,
    export_to = "../../src/ipc/BackendConnectionTestOverridesDto.ts"
)]
pub struct BackendConnectionTestOverridesDto {
    pub base_url: Option<String>,
    pub bearer_token: Option<String>,
    #[ts(optional)]
    pub api_key: Option<String>,
}

impl From<BackendConnectionTestOverridesDto> for ConfigOverrides {
    fn from(dto: BackendConnectionTestOverridesDto) -> Self {
        Self {
            base_url: dto.base_url,
            bearer_token: dto.bearer_token,
            api_key: dto.api_key,
        }
    }
}

/// Declares a DTO enum mirroring an `acc_backend` enum variant-for-variant, plus its `From` impl.
/// `acc-backend` stays IPC-agnostic (no `Serialize`/`TS`), so the DTO lives here; adding a code means
/// editing the `acc-backend` enum and the one variant list below — the exhaustive `match` fails to
/// compile until both agree. Outer attributes (docs, `derive`, `ts(..)`) pass through verbatim, since
/// ts-rs copies the doc comment into the generated `.ts`. Test builds also get `ALL_SOURCE` (the
/// source variants in order) so tests need no hand-kept copy of the list.
macro_rules! mirror_enum {
    (
        $(#[$meta:meta])*
        pub enum $dto:ident from $src:ident {
            $($variant:ident),+ $(,)?
        }
    ) => {
        $(#[$meta])*
        pub enum $dto {
            $($variant),+
        }

        impl From<$src> for $dto {
            fn from(value: $src) -> Self {
                match value {
                    $($src::$variant => Self::$variant),+
                }
            }
        }

        #[cfg(test)]
        impl $dto {
            // Only the `ConnectionTestCode` round-trip test reads it; the others share the macro.
            #[allow(dead_code)]
            const ALL_SOURCE: &'static [$src] = &[$($src::$variant),+];
        }
    };
}

mirror_enum! {
    /// `acc_backend::connection_test::StepId`.
    #[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
    #[ts(export, export_to = "../../src/ipc/BackendConnectionTestStepIdDto.ts")]
    pub enum BackendConnectionTestStepIdDto from StepId {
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
}

mirror_enum! {
    /// `acc_backend::connection_test::StepStatus`.
    #[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
    #[ts(export, export_to = "../../src/ipc/BackendConnectionTestStatusDto.ts")]
    pub enum BackendConnectionTestStatusDto from StepStatus {
        Pass,
        Warn,
        Fail,
        Skip,
    }
}

mirror_enum! {
    /// `acc_backend::connection_test::ConnectionTestCode` — the 31 variants of
    /// `docs/server-connection-test-plan.md` §4.1 verbatim, plus `MappingObjectsMissing` (§7.5) and the
    /// accurate-skip-reason codes `PriorSkipped`/`TlsUndetermined`.
    #[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
    #[ts(export, export_to = "../../src/ipc/BackendConnectionTestCodeDto.ts")]
    pub enum BackendConnectionTestCodeDto from ConnectionTestCode {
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
}

mirror_enum! {
    /// `acc_backend::connection_test::Overall`.
    #[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
    #[ts(export, export_to = "../../src/ipc/BackendConnectionTestOverallDto.ts")]
    pub enum BackendConnectionTestOverallDto from Overall {
        Pass,
        Warn,
        Fail,
        Cancelled,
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

/// `overrides`, applied on top of the saved [`BackendConfig`] — the Backend Settings form's or the
/// setup wizard's unsaved draft ([`BackendConfig::with_overrides`]).
fn apply_overrides(
    config: BackendConfig,
    overrides: Option<BackendConnectionTestOverridesDto>,
) -> BackendConfig {
    match overrides {
        Some(overrides) => config.with_overrides(overrides.into()),
        None => config,
    }
}

/// Holds the `connection_test_cancel` slot for the lifetime of one run.
///
/// A present token means a run is still in flight — *cancelled or not*: cancelling only asks the
/// run to wind down, and its in-flight step may take a moment to notice. Treating a cancelled token
/// as "free" let a second run claim the slot, after which the first run's tail cleared the second
/// run's token and its cancel became a no-op. RAII (as `TransferSlot` in `motion_files.rs`) so the
/// slot is released on every exit, including a dropped future, and only by the run that owns it.
pub(crate) struct ConnectionTestSlot<'a>(&'a Mutex<Option<CancellationToken>>);

impl<'a> ConnectionTestSlot<'a> {
    /// `None` when another run — cancelled or not — still holds the slot.
    pub(crate) fn claim(
        slot: &'a Mutex<Option<CancellationToken>>,
    ) -> Option<(Self, CancellationToken)> {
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
/// top. The API key comes from the credential store unless `overrides.apiKey` supplies one to check
/// before saving; it is not persisted here.
#[tauri::command]
pub async fn backend_connection_test(
    app: AppHandle,
    state: State<'_, AppState>,
    overrides: Option<BackendConnectionTestOverridesDto>,
) -> Result<BackendConnectionTestReportDto, String> {
    oplog::track(
        &state,
        OpActor::Desktop,
        backend_connection_test_inner(app.clone(), state.clone(), overrides),
        |r| OpEntry::bare(OpAction::BackendConnectionTest, &[]).outcome(oplog::outcome(r, |report| match report.overall {
            BackendConnectionTestOverallDto::Cancelled => OpOutcome::Cancelled,
            BackendConnectionTestOverallDto::Fail => OpOutcome::error("test_failed", "The connection test failed."),
            _ => OpOutcome::Ok,
        })),
    )
    .await
}

/// [`backend_connection_test`]'s body, without the history entry.
async fn backend_connection_test_inner(
    app: AppHandle,
    state: State<'_, AppState>,
    overrides: Option<BackendConnectionTestOverridesDto>,
) -> Result<BackendConnectionTestReportDto, String> {
    run(&state, overrides, |step| {
        let _ = app.emit(
            BACKEND_CONNECTION_TEST_STEP,
            BackendConnectionTestStepDto::from(step.clone()),
        );
    })
    .await
}

/// [`backend_connection_test`]'s body; the LAN web's 연결 테스트 runs it with the saved settings
/// only (`overrides: None`: no key travels over the LAN).
pub(crate) async fn run(
    state: &AppState,
    overrides: Option<BackendConnectionTestOverridesDto>,
    mut on_step: impl FnMut(&StepResult) + Send + Sync,
) -> Result<BackendConnectionTestReportDto, String> {
    let (config, country_code, store_id, pc_id) = {
        let settings = state
            .backend_settings
            .lock()
            .expect("backend settings mutex poisoned");
        // A pasted key stands in for the stored one, so it can be tested even if that is unreadable.
        let saved = match overrides.as_ref().and_then(|o| o.api_key.clone()) {
            Some(key) => config_with_key(&settings, key),
            None => build_config(&settings, &state.api_key_store)?,
        };
        (
            apply_overrides(saved, overrides),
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

    let report = run_connection_test(
        ConnectionTestInput {
            config: &config,
            country_code: &country_code,
            store_id: &store_id,
            pc_id: &pc_id,
            sync,
            timeouts: ConnectionTestTimeouts::default(),
            traffic_tap: traffic_tap(state),
        },
        cancel,
        &mut on_step,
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

    /// Pins that every `ConnectionTestCode` variant's JSON string matches its Rust `Debug` name —
    /// i.e. the TS union member names match the `BackendTest_Code_<Variant>` i18n key suffixes.
    #[test]
    fn code_dto_round_trips_every_variant() {
        for &code in BackendConnectionTestCodeDto::ALL_SOURCE {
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
                api_key: None,
            }),
        );

        assert_eq!(overridden.base_url, "");
        assert_eq!(overridden.bearer_token, "original-bearer");

        let untouched = apply_overrides(base, None);
        assert_eq!(untouched.base_url, "https://original.example");
        assert_eq!(untouched.bearer_token, "original-bearer");
    }

    #[test]
    fn overrides_accept_a_missing_or_provided_api_key() {
        let without: BackendConnectionTestOverridesDto =
            serde_json::from_str(r#"{"baseUrl":null,"bearerToken":null}"#).expect("deserialises");
        assert!(without.api_key.is_none());

        let with: BackendConnectionTestOverridesDto =
            serde_json::from_str(r#"{"baseUrl":null,"bearerToken":null,"apiKey":" k "}"#)
                .expect("deserialises");
        let base = BackendConfig {
            api_key: "saved".to_owned(),
            ..BackendConfig::default()
        };
        assert_eq!(apply_overrides(base, Some(with)).api_key, "k");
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
