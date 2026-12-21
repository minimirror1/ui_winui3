//! `legacy_import_*` / `legacy_removal_*` — the one-time import of the legacy WinUI3 (MSIX) app's
//! settings and the one-time offer to remove that app. The rules, the parsing and the once-only
//! record are all in `acc_core::legacy_import`; this file holds the locks, saves, and runs the
//! two blocking PowerShell calls off the async workers.
//!
//! Secrets never cross this boundary: rows carry a `secret` flag instead of a value, and the API
//! key is only ever reported as "kept" or "re-enter".

use crate::oplog::{self, OpActor, OpAction, OpEntry, OpOutcome};
use std::convert::Infallible;
use std::path::PathBuf;

use serde::Serialize;
use tauri::{AppHandle, State};
use ts_rs::TS;

use acc_core::legacy_import::removal::{self, RemovalOutcome};
use acc_core::legacy_import::{
    self, ImportAnswer, LegacyField, LegacyImportState, PlanEntry, RemovalAnswer, StartupPrompt,
};
use acc_core::secret::ApiKeyStore;
use acc_core::settings::update_and_save;

use crate::state::AppState;

/// What the shell shows at startup (`acc_core::legacy_import::StartupPrompt`).
#[derive(Debug, Clone, Copy, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/LegacyImportPromptDto.ts")]
pub enum LegacyImportPromptDto {
    None,
    Import,
    Removal,
}

/// `legacy_import_status` — `supported` is false off Windows (no legacy app can exist there).
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/LegacyImportStatusDto.ts")]
pub struct LegacyImportStatusDto {
    pub supported: bool,
    pub prompt: LegacyImportPromptDto,
    pub source_path: Option<String>,
    pub candidates: u32,
}

/// A row's value as the preview shows it (`acc_core::legacy_import::ValueDisplay`). A secret is
/// only `secret: true`, never its text.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/LegacyImportValueDto.ts")]
pub struct LegacyImportValueDto {
    pub text: Option<String>,
    pub flag: Option<bool>,
    pub count: Option<u32>,
    pub secret: bool,
}

/// One row: `field` is a `LegacyField::id`, `action` `import`/`keep`/`same`/`skip`, `reason` a
/// `SkipReason::id` for a skip.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/LegacyImportEntryDto.ts")]
pub struct LegacyImportEntryDto {
    pub field: String,
    pub action: String,
    pub reason: Option<String>,
    pub value: LegacyImportValueDto,
}

impl From<&PlanEntry> for LegacyImportEntryDto {
    fn from(entry: &PlanEntry) -> Self {
        let shown = entry.display();
        Self {
            field: entry.field.id().to_owned(),
            action: entry.action.id().to_owned(),
            reason: entry.action.reason().map(|reason| reason.id().to_owned()),
            value: LegacyImportValueDto {
                text: shown.text,
                flag: shown.flag,
                count: shown.count,
                secret: shown.secret,
            },
        }
    }
}

/// `legacy_import_preview` — `found` false when the legacy files went away since the status call.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/LegacyImportPreviewDto.ts")]
pub struct LegacyImportPreviewDto {
    pub found: bool,
    pub source_path: Option<String>,
    pub entries: Vec<LegacyImportEntryDto>,
}

/// `legacy_import_apply` — the summary, and whether the removal offer follows.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/LegacyImportResultDto.ts")]
pub struct LegacyImportResultDto {
    pub imported: u32,
    pub kept: u32,
    pub same: u32,
    pub not_imported: Vec<LegacyImportEntryDto>,
    pub restart_recommended: bool,
    pub removal_available: bool,
}

/// One removal attempt (`acc_core::legacy_import::removal::RemovalOutcome`).
#[derive(Debug, Clone, Copy, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/LegacyRemovalOutcomeDto.ts")]
pub enum LegacyRemovalOutcomeDto {
    Removed,
    NotInstalled,
    Failed,
    NotAllowed,
}

/// `legacy_removal_run` — `detail` is PowerShell's error message for a failure.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/LegacyRemovalResultDto.ts")]
pub struct LegacyRemovalResultDto {
    pub outcome: LegacyRemovalOutcomeDto,
    pub detail: Option<String>,
}

fn local_app_data() -> Option<PathBuf> {
    std::env::var_os("LOCALAPPDATA").map(PathBuf::from)
}

/// The one place this file leaves the async workers: the PowerShell calls block for a second or
/// two, and a sync command would run on the main thread.
async fn off_main_thread<T: Send + 'static>(
    job: impl FnOnce() -> T + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(oplog::with_current_span(job))
        .await
        .map_err(|err| err.to_string())
}

/// Loads the record, applies `change`, and saves it when it changed.
fn update_record(
    state: &AppState,
    change: impl FnOnce(&mut LegacyImportState) -> bool,
) -> Result<(), String> {
    let mut record = LegacyImportState::load(&state.legacy_import_state_file);
    if change(&mut record) {
        record
            .save(&state.legacy_import_state_file)
            .map_err(|err| err.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub async fn legacy_import_status(
    state: State<'_, AppState>,
) -> Result<LegacyImportStatusDto, String> {
    let unsupported = LegacyImportStatusDto {
        supported: false,
        prompt: LegacyImportPromptDto::None,
        source_path: None,
        candidates: 0,
    };
    if !cfg!(windows) {
        return Ok(unsupported);
    }
    let Some(local) = local_app_data() else {
        return Ok(unsupported);
    };
    let state_file = state.legacy_import_state_file.clone();
    let status = off_main_thread(move || {
        legacy_import::startup_status(
            &state_file,
            &local,
            removal::package_installed,
            &legacy_import::now_rfc3339(),
        )
    })
    .await?
    .map_err(|err| err.to_string())?;

    Ok(LegacyImportStatusDto {
        supported: true,
        prompt: match status.prompt {
            StartupPrompt::None => LegacyImportPromptDto::None,
            StartupPrompt::Import => LegacyImportPromptDto::Import,
            StartupPrompt::Removal => LegacyImportPromptDto::Removal,
        },
        source_path: status
            .source
            .as_ref()
            .map(|source| source.root.display().to_string()),
        candidates: status.source.map_or(0, |source| {
            u32::try_from(source.candidates).unwrap_or(u32::MAX)
        }),
    })
}

/// The plan against the current settings, or `None` when no legacy folder is found.
fn current_plan(
    state: &AppState,
) -> Option<(legacy_import::LegacySource, legacy_import::ImportPlan)> {
    let legacy_import::Discovery::Found(source) = legacy_import::discover(&local_app_data()?)
    else {
        return None;
    };
    let legacy = legacy_import::read_legacy(&source);
    let has_api_key = state
        .api_key_store
        .load()
        .map(|key| !key.trim().is_empty())
        .unwrap_or(false);
    let app = state
        .settings
        .lock()
        .expect("settings mutex poisoned")
        .clone();
    let backend = state
        .backend_settings
        .lock()
        .expect("backend settings mutex poisoned")
        .clone();
    let plan = legacy_import::build_plan(&legacy, &app, &backend, has_api_key);
    Some((source, plan))
}

#[tauri::command]
pub fn legacy_import_preview(state: State<AppState>) -> LegacyImportPreviewDto {
    match current_plan(&state) {
        Some((source, plan)) => LegacyImportPreviewDto {
            found: true,
            source_path: Some(source.root.display().to_string()),
            entries: plan
                .entries
                .iter()
                .map(LegacyImportEntryDto::from)
                .collect(),
        },
        None => LegacyImportPreviewDto {
            found: false,
            source_path: None,
            entries: Vec::new(),
        },
    }
}

/// Re-plans against the current files and settings (never trusts a stale preview), writes the
/// `import` rows, records `imported`, and checks whether the removal offer applies. A failed save
/// is an `Err` and records nothing, so the dialog can retry.
#[tauri::command]
pub async fn legacy_import_apply(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<LegacyImportResultDto, String> {
    oplog::track(
        &state,
        OpActor::Desktop,
        legacy_import_apply_inner(app.clone(), state.clone()),
        |r| OpEntry::bare(OpAction::LegacyImportApply, &[]).outcome(oplog::plain(r)),
    )
    .await
}

/// [`legacy_import_apply`]'s body, without the history entry.
async fn legacy_import_apply_inner(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<LegacyImportResultDto, String> {
    let Some((_, plan)) = current_plan(&state) else {
        return Ok(LegacyImportResultDto {
            imported: 0,
            kept: 0,
            same: 0,
            not_imported: Vec::new(),
            restart_recommended: false,
            removal_available: false,
        });
    };

    if plan.touches_backend() {
        let mut backend = state
            .backend_settings
            .lock()
            .expect("backend settings mutex poisoned");
        update_and_save(&mut *backend, &state.backend_settings_file, |s| {
            legacy_import::apply_to_backend(&plan, s);
            Ok::<_, Infallible>(())
        })
        .map_err(|err| err.to_string())?;
    }
    if plan.touches_app() {
        let mut settings = state.settings.lock().expect("settings mutex poisoned");
        update_and_save(&mut *settings, &state.settings_file, |s| {
            legacy_import::apply_to_app(&plan, s);
            Ok::<_, Infallible>(())
        })
        .map_err(|err| err.to_string())?;
    }
    if plan.touches_backend() {
        // Running loops hold a start-time copy of the URL/token/interval (see backend.rs).
        crate::background::restart_backend_services_if_running(&app);
    }

    let at = legacy_import::now_rfc3339();
    if let Err(error) = update_record(&state, |record| {
        legacy_import::record_import(record, ImportAnswer::Imported, &at)
    }) {
        // The settings are in; only the "asked once" mark is missing, so the next launch asks
        // again (and finds everything the same). Not worth failing the import over.
        tracing::warn!(%error, "legacy import: imported, but the record could not be saved");
    }

    let removal_available = off_main_thread(removal::package_installed).await? == Some(true);
    let counts = plan.counts();
    Ok(LegacyImportResultDto {
        imported: counts.imported,
        kept: counts.kept,
        same: counts.same,
        not_imported: plan.skipped().map(LegacyImportEntryDto::from).collect(),
        // The serial session's virtual flag is set at startup; the rest applies live or on the
        // next connect.
        restart_recommended: plan.imports(LegacyField::VirtualMode),
        removal_available,
    })
}

/// "가져오지 않기", Esc, or the close button. Never undoes an import.
#[tauri::command]
pub fn legacy_import_decline(state: State<AppState>) -> Result<(), String> {
    oplog::track_sync(
        &state,
        OpActor::Desktop,
        || legacy_import_decline_inner(state.clone()),
        |r| OpEntry::bare(OpAction::LegacyImportDecline, &[]).outcome(oplog::plain(r)),
    )
}

/// [`legacy_import_decline`]'s body, without the history entry.
fn legacy_import_decline_inner(state: State<AppState>) -> Result<(), String> {
    let at = legacy_import::now_rfc3339();
    update_record(&state, |record| {
        legacy_import::record_import(record, ImportAnswer::Declined, &at)
    })
}

/// Removes the legacy package for this user. Allowed only after an import (a failed attempt can
/// be retried from the same dialog); each outcome is recorded.
#[tauri::command]
pub async fn legacy_removal_run(
    state: State<'_, AppState>,
) -> Result<LegacyRemovalResultDto, String> {
    oplog::track(
        &state,
        OpActor::Desktop,
        legacy_removal_run_inner(state.clone()),
        |r| OpEntry::bare(OpAction::LegacyRemovalRun, &[]).outcome(oplog::outcome(r, |done| match done.outcome {
            LegacyRemovalOutcomeDto::Failed => OpOutcome::error("removal_failed", "The legacy app could not be removed."),
            LegacyRemovalOutcomeDto::NotAllowed => OpOutcome::error("not_allowed", "Removal is not allowed yet."),
            LegacyRemovalOutcomeDto::Removed | LegacyRemovalOutcomeDto::NotInstalled => OpOutcome::Ok,
        })),
    )
    .await
}

/// [`legacy_removal_run`]'s body, without the history entry.
async fn legacy_removal_run_inner(
    state: State<'_, AppState>,
) -> Result<LegacyRemovalResultDto, String> {
    if !legacy_import::removal_allowed(&LegacyImportState::load(&state.legacy_import_state_file)) {
        return Ok(LegacyRemovalResultDto {
            outcome: LegacyRemovalOutcomeDto::NotAllowed,
            detail: None,
        });
    }
    let outcome = off_main_thread(removal::remove_package).await?;
    let (answer, dto) = match outcome {
        RemovalOutcome::Removed => (
            RemovalAnswer::Removed,
            LegacyRemovalResultDto {
                outcome: LegacyRemovalOutcomeDto::Removed,
                detail: None,
            },
        ),
        RemovalOutcome::NotInstalled => (
            RemovalAnswer::NotInstalled,
            LegacyRemovalResultDto {
                outcome: LegacyRemovalOutcomeDto::NotInstalled,
                detail: None,
            },
        ),
        RemovalOutcome::Failed(detail) => {
            tracing::warn!(%detail, "legacy import: legacy package removal failed");
            (
                RemovalAnswer::Failed,
                LegacyRemovalResultDto {
                    outcome: LegacyRemovalOutcomeDto::Failed,
                    detail: Some(detail),
                },
            )
        }
    };
    let at = legacy_import::now_rfc3339();
    update_record(&state, |record| {
        legacy_import::record_removal(record, answer, &at)
    })?;
    Ok(dto)
}

/// "그대로 두기", Esc, or the close button. Keeps an earlier `failed`.
#[tauri::command]
pub fn legacy_removal_decline(state: State<AppState>) -> Result<(), String> {
    oplog::track_sync(
        &state,
        OpActor::Desktop,
        || legacy_removal_decline_inner(state.clone()),
        |r| OpEntry::bare(OpAction::LegacyRemovalDecline, &[]).outcome(oplog::plain(r)),
    )
}

/// [`legacy_removal_decline`]'s body, without the history entry.
fn legacy_removal_decline_inner(state: State<AppState>) -> Result<(), String> {
    let at = legacy_import::now_rfc3339();
    update_record(&state, |record| {
        legacy_import::record_removal(record, RemovalAnswer::Declined, &at)
    })
}
