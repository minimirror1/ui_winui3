//! Backend Settings page commands (Phase 9h/9i) — thin glue over `acc_backend`/`acc_core`.
//!
//! Phase 9h covered the four `TESTING` rows in `docs/migration-status.md`: the server-selection
//! cascade (`backend_get_store_list`/`backend_get_store_detail`), the connection/API-key section
//! (`api_key_get_presence`/`api_key_set`), the local-settings/compare panel
//! (`backend_get_settings`/`backend_save_settings`/`backend_compare`), and the read-only mapping
//! list (served by the same `BackendSettingsDto`). Phase 9i adds the catalog mutation commands
//! (`backend_create_store`/`backend_update_store`/`backend_create_pc`/`backend_update_pc`/
//! `backend_create_object`/`backend_update_object`) that the registration wizard and the mapping
//! editor dialog drive — see `BackendRegistrationViewModel` in the legacy source. Phase 9j wires
//! every [`BackendServerCatalogClient`] built here with the shared `AppState::backend_traffic`
//! tap (via [`traffic_tap`]), which `commands/server_monitor.rs` reads back out for the Server
//! Monitor page.
//!
//! **Policy change vs WinUI** (deliberate, see `BackendSettingsViewModel.BackendApiKey`): the
//! plaintext API key never crosses the IPC boundary in either direction. `api_key_set` writes
//! straight to the platform credential store; every other command only ever reports whether a
//! key is present.
//!
//! The catalog commands build a fresh [`BackendServerCatalogClient`] per call (no live connection
//! is held between calls) and degrade honestly: a network/parse failure is an `Err`, never a
//! fabricated catalog — this sandbox has no reachable backend, so these commands are expected to
//! fail closed here and are exercised against recording fakes at the `acc-backend` layer instead.
//!
//! **No rollback across the wizard's three steps** (matches `BackendRegistrationViewModel`): if
//! step 2 or 3 fails after step 1 already created a store/PC on the server, that partial creation
//! is left in place — the frontend only surfaces a warning (`BackendRegistration_PartialCreateWarning`),
//! it does not attempt to undo the earlier step.

use crate::oplog::{self, OpActor, OpAction, OpEntry, SecretChange};
use std::convert::Infallible;
use std::sync::Arc;

use acc_backend::catalog::{trimmed_object_name, BackendServerCatalogClient};
use acc_backend::compare::compare;
use acc_backend::config::BackendConfig;
use acc_backend::dto::{
    BackendFirmwareVersion, BackendObjectCreateRequest, BackendObjectUpdateRequest,
    BackendPcCreateRequest, BackendPcDetailResponse, BackendPcUpdateRequest,
    BackendStoreCreateRequest, BackendStoreDetailResponse, BackendStoreOperateTime,
    BackendStoreUpdateRequest, BackendTimeRange,
};
use acc_backend::http::ReqwestTransport;
use acc_backend::snapshot::{
    BackendLocalSettingsSnapshot, BackendServerObjectSnapshot, BackendServerSnapshot,
};
use acc_backend::TrafficTap;
use acc_core::country;
use acc_core::secret::ApiKeyStore;
use acc_core::settings::{
    reported_sw_version, update_and_save, BackendServerObjectMappingSource, BackendSettings,
};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, State};
use ts_rs::TS;

use crate::state::AppState;

/// The `sw_version` sent to (and compared with) the server: this build's version, not the
/// user-editable `BackendSettings::software_version` — see [`reported_sw_version`].
fn build_sw_version(app: &AppHandle, configured: &str) -> String {
    reported_sw_version(&app.package_info().version.to_string(), configured)
}

// ── DTOs ────────────────────────────────────────────────────────────────

/// One `BackendDeviceObjectMappings` entry — local device id -> backend object id. An array
/// instead of the C#/`acc-core` map so it survives `ts-rs`/JSON round trips without a key-type
/// cast; order is not meaningful.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/BackendMappingEntryDto.ts")]
pub struct BackendMappingEntryDto {
    pub device_id: i32,
    pub object_id: String,
}

/// One cached or live server object — `BackendServerObjectSnapshot` / `BackendServerObjectMappingSource`.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/BackendObjectSummaryDto.ts")]
pub struct BackendObjectSummaryDto {
    pub object_id: String,
    pub object_name: Option<String>,
}

/// `backend-settings.json`, camelCase to match the file and every other settings DTO. The API
/// key is not a field here — see the module doc.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/BackendSettingsDto.ts")]
pub struct BackendSettingsDto {
    pub is_sync_enabled: bool,
    pub base_url: String,
    pub bearer_token: String,
    pub store_id: String,
    pub store_name: String,
    pub store_country_code: String,
    pub pc_id: String,
    pub pc_name: String,
    pub software_version: String,
    pub device_object_mappings: Vec<BackendMappingEntryDto>,
    pub server_objects: Vec<BackendObjectSummaryDto>,
    pub sync_interval_seconds: i32,
}

impl From<&BackendSettings> for BackendSettingsDto {
    fn from(settings: &BackendSettings) -> Self {
        Self {
            is_sync_enabled: settings.is_sync_enabled,
            base_url: settings.base_url.clone(),
            bearer_token: settings.bearer_token.clone(),
            store_id: settings.store_id.clone(),
            store_name: settings.store_name.clone(),
            store_country_code: settings.store_country_code.clone(),
            pc_id: settings.pc_id.clone(),
            pc_name: settings.pc_name.clone(),
            software_version: settings.software_version.clone(),
            device_object_mappings: settings
                .device_object_mappings
                .iter()
                .map(|(device_id, object_id)| BackendMappingEntryDto {
                    device_id: *device_id,
                    object_id: object_id.clone(),
                })
                .collect(),
            server_objects: settings
                .server_objects
                .iter()
                .map(|object| BackendObjectSummaryDto {
                    object_id: object.object_id.clone(),
                    object_name: object.object_name.clone(),
                })
                .collect(),
            sync_interval_seconds: settings.sync_interval_seconds,
        }
    }
}

impl BackendSettingsDto {
    /// `BackendSettingsDto` -> `acc_core::settings::BackendSettings`, the save-boundary inverse
    /// of [`From<&BackendSettings>`].
    fn to_core(&self) -> BackendSettings {
        BackendSettings {
            is_sync_enabled: self.is_sync_enabled,
            base_url: self.base_url.clone(),
            bearer_token: self.bearer_token.clone(),
            store_id: self.store_id.clone(),
            store_name: self.store_name.trim().to_owned(),
            store_country_code: self.store_country_code.clone(),
            pc_id: self.pc_id.clone(),
            pc_name: self.pc_name.clone(),
            software_version: self.software_version.clone(),
            device_object_mappings: self
                .device_object_mappings
                .iter()
                .map(|entry| (entry.device_id, entry.object_id.clone()))
                .collect(),
            server_objects: self
                .server_objects
                .iter()
                .map(|object| {
                    BackendServerObjectMappingSource::new(
                        object.object_id.clone(),
                        object.object_name.clone(),
                    )
                })
                .collect(),
            sync_interval_seconds: self.sync_interval_seconds,
        }
    }
}

/// `backend_save_settings`'s result — the saved settings plus the PC-metadata PUT outcome
/// (`BackendSettingsViewModel.SaveAsync`'s "저장했지만 PC metadata 보고에 실패했습니다" branch).
/// `pc_sync_ok` is `None` when Store ID / PC ID are blank, so the PUT was never attempted.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/BackendSaveResultDto.ts")]
pub struct BackendSaveResultDto {
    pub settings: BackendSettingsDto,
    pub pc_sync_ok: Option<bool>,
    pub pc_sync_message: Option<String>,
}

/// One row of `GET /v1/service/stores` — `BackendStoreSummaryResponse`, camelCase.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/BackendStoreSummaryDto.ts")]
pub struct BackendStoreSummaryDto {
    pub store_id: String,
    pub store_name: Option<String>,
    pub country_code: Option<String>,
}

/// One PC inside a store detail — `BackendPcDetailResponse`, camelCase.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/BackendPcSummaryDto.ts")]
pub struct BackendPcSummaryDto {
    pub pc_id: String,
    pub pc_name: Option<String>,
    pub sw_version: Option<String>,
    pub objects: Vec<BackendObjectSummaryDto>,
}

impl From<&BackendPcDetailResponse> for BackendPcSummaryDto {
    fn from(pc: &BackendPcDetailResponse) -> Self {
        Self {
            pc_id: pc.pc_id.clone(),
            pc_name: pc.pc_name.clone(),
            sw_version: pc.sw_version.clone(),
            objects: pc
                .objects
                .iter()
                .map(|object| BackendObjectSummaryDto {
                    object_id: object.id.clone(),
                    object_name: object.object_name.clone(),
                })
                .collect(),
        }
    }
}

/// `GET /v1/service/stores/{store_id}/detail` — `BackendStoreDetailResponse`, camelCase. The
/// cascade/compare panels only use the first four fields; `address`/`latitude`/`longitude`/
/// `timezone` were added in Phase 9i for the registration wizard's store-edit prefill
/// (`BackendRegistrationViewModel.PopulateStoreEditFieldsAsync`).
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/BackendStoreDetailDto.ts")]
pub struct BackendStoreDetailDto {
    pub store_id: String,
    pub store_name: Option<String>,
    pub country_code: Option<String>,
    pub pcs: Vec<BackendPcSummaryDto>,
    pub address: Option<String>,
    pub latitude: Option<f64>,
    pub longitude: Option<f64>,
    pub timezone: Option<String>,
}

impl From<&BackendStoreDetailResponse> for BackendStoreDetailDto {
    fn from(detail: &BackendStoreDetailResponse) -> Self {
        Self {
            store_id: detail.store_id.clone(),
            store_name: detail.store_name.clone(),
            country_code: detail.country_code.clone(),
            pcs: detail.pcs.iter().map(BackendPcSummaryDto::from).collect(),
            address: detail.address.clone(),
            latitude: detail.latitude,
            longitude: detail.longitude,
            timezone: detail.timezone.clone(),
        }
    }
}

/// `backend_compare`'s local half — `BackendLocalSettingsSnapshot`, camelCase.
#[derive(Debug, Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/BackendLocalSnapshotDto.ts")]
pub struct BackendLocalSnapshotDto {
    pub store_id: String,
    pub store_name: String,
    pub store_country_code: Option<String>,
    pub pc_id: String,
    pub pc_name: String,
    pub sw_version: String,
    pub device_object_mappings: Vec<BackendMappingEntryDto>,
}

/// One row of the comparison table — `BackendFieldComparison`, camelCase.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/BackendFieldComparisonDto.ts")]
pub struct BackendFieldComparisonDto {
    pub field_name: String,
    pub is_match: bool,
    /// English, for logs / older frontends — the UI translates `code` + `params` instead.
    pub message: String,
    /// `acc_protocol::message_code::MessageCode` wire code; `null` when the row matches.
    #[ts(optional = nullable)]
    pub code: Option<String>,
    /// Values the translated sentence quotes; `null` when there are none.
    #[ts(optional = nullable)]
    pub params: Option<std::collections::BTreeMap<String, String>>,
}

/// `BackendSettingsComparisonResult`, camelCase.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/BackendComparisonDto.ts")]
pub struct BackendComparisonDto {
    pub can_compare: bool,
    /// English, for logs / older frontends — the UI translates `summary_code` instead.
    pub summary_message: String,
    /// `acc_protocol::message_code::MessageCode` wire code for the summary line.
    #[ts(optional = nullable)]
    pub summary_code: Option<String>,
    pub fields: Vec<BackendFieldComparisonDto>,
}

// ── commands ────────────────────────────────────────────────────────────

#[tauri::command]
pub fn backend_get_settings(state: State<AppState>) -> BackendSettingsDto {
    let settings = state
        .backend_settings
        .lock()
        .expect("backend settings mutex poisoned");
    BackendSettingsDto::from(&*settings)
}

/// `BackendSettingsViewModel.SaveAsync` — persists `backend-settings.json` unconditionally, then
/// (Store ID and PC ID both present) reports PC metadata to the server exactly as C# does. A
/// failed PUT does not undo the local save; it is reflected in `pc_sync_ok`/`pc_sync_message`
/// only, same as the WinUI "저장했지만 ... 실패했습니다" status line.
#[tauri::command]
pub async fn backend_save_settings(
    app: AppHandle,
    state: State<'_, AppState>,
    settings: BackendSettingsDto,
) -> Result<BackendSaveResultDto, String> {
    let before = state
        .backend_settings
        .lock()
        .expect("backend settings mutex poisoned")
        .clone();
    let (changed, bearer_token) = backend_changes(&before, &settings.to_core());
    oplog::track(
        &state,
        OpActor::Desktop,
        backend_save_settings_inner(app.clone(), state.clone(), settings),
        |r| OpEntry::backend_save(&changed, bearer_token).outcome(oplog::code_only(r)),
    )
    .await
}

/// [`backend_save_settings`]'s body, without the history entry.
async fn backend_save_settings_inner(
    app: AppHandle,
    state: State<'_, AppState>,
    settings: BackendSettingsDto,
) -> Result<BackendSaveResultDto, String> {
    let core_settings = settings.to_core();
    {
        let mut guard = state
            .backend_settings
            .lock()
            .expect("backend settings mutex poisoned");
        // Saved as a copy first: a failed write leaves the previous settings in memory too.
        update_and_save(&mut *guard, &state.backend_settings_file, |s| {
            *s = core_settings.clone();
            Ok::<_, Infallible>(())
        })
        .map_err(|err| err.to_string())?;
    }

    // Right after the local save: the two background loops hold a start-time snapshot of
    // `BackendConfig` (see `background::restart_backend_services_if_running`), so without this
    // the URL/token/interval just saved would not reach a loop that is already running.
    crate::background::restart_backend_services_if_running(&app);

    if core_settings.store_id.trim().is_empty() || core_settings.pc_id.trim().is_empty() {
        return Ok(BackendSaveResultDto {
            settings: BackendSettingsDto::from(&core_settings),
            pc_sync_ok: None,
            pc_sync_message: None,
        });
    }

    let config = match build_config(&core_settings, &state.api_key_store) {
        Ok(config) => config,
        // The local save above stands, so only the PC sync is reported as failed.
        Err(err) => {
            return Ok(BackendSaveResultDto {
                settings: BackendSettingsDto::from(&core_settings),
                pc_sync_ok: Some(false),
                pc_sync_message: Some(err),
            });
        }
    };
    let client = catalog_client_with(&state, config)?;
    let result = client
        .update_pc_metadata(
            &core_settings.store_id,
            &core_settings.pc_id,
            &BackendPcUpdateRequest {
                pc_name: core_settings.pc_name.clone(),
                sw_version: build_sw_version(&app, &core_settings.software_version),
            },
        )
        .await;

    Ok(BackendSaveResultDto {
        settings: BackendSettingsDto::from(&core_settings),
        pc_sync_ok: Some(result.success),
        pc_sync_message: Some(result.message),
    })
}

/// `BackendServerCatalogClient.GetStoreListAsync` via `ServerPanel`'s country selector. An empty
/// store list is a success (`Ok(vec![])`) — the WinUI page shows "해당 국가에 등록된 스토어가
/// 없습니다" rather than an error; only a transport/HTTP failure is `Err`.
#[tauri::command]
pub async fn backend_get_store_list(
    state: State<'_, AppState>,
    country_code: String,
) -> Result<Vec<BackendStoreSummaryDto>, String> {
    let client = catalog_client(&state)?;
    let data = client.get_store_list(&country_code).await.into_data()?;

    Ok(data
        .stores
        .into_iter()
        .map(|store| BackendStoreSummaryDto {
            store_id: store.store_id,
            store_name: store.store_name,
            country_code: store.country_code,
        })
        .collect())
}

/// `BackendServerCatalogClient.GetStoreDetailAsync` via `ServerPanel`'s store selector.
#[tauri::command]
pub async fn backend_get_store_detail(
    state: State<'_, AppState>,
    store_id: String,
) -> Result<BackendStoreDetailDto, String> {
    let client = catalog_client(&state)?;
    let detail = client.get_store_detail(&store_id).await.into_data()?;

    Ok(BackendStoreDetailDto::from(&detail))
}

/// `BackendSettingsComparison.Compare`, over a server snapshot assembled from the detail/PC the
/// `ServerPanel` cascade currently has selected — the pure projection `BackendServerSnapshot
/// .FromStoreDetail` performs in C#, reproduced here without needing the full wire DTO back from
/// the frontend.
#[tauri::command]
pub fn backend_compare(
    app: AppHandle,
    local: BackendLocalSnapshotDto,
    server_detail: Option<BackendStoreDetailDto>,
    pc_id: Option<String>,
) -> BackendComparisonDto {
    let server_snapshot = match (server_detail, pc_id) {
        (Some(detail), Some(pc_id)) => {
            let BackendStoreDetailDto {
                store_id,
                store_name,
                country_code,
                pcs,
                ..
            } = detail;
            pcs.into_iter()
                .find(|pc| pc.pc_id == pc_id)
                .map(|pc| BackendServerSnapshot {
                    store_id,
                    store_name,
                    store_country_code: country_code,
                    pc_id: Some(pc.pc_id),
                    pc_name: pc.pc_name,
                    sw_version: pc.sw_version,
                    objects: pc
                        .objects
                        .into_iter()
                        .map(|object| BackendServerObjectSnapshot {
                            object_id: object.object_id,
                            object_name: object.object_name,
                        })
                        .collect(),
                })
        }
        _ => None,
    };

    let local_snapshot = BackendLocalSettingsSnapshot {
        store_id: local.store_id,
        store_name: local.store_name,
        store_country_code: local.store_country_code,
        pc_id: local.pc_id,
        pc_name: local.pc_name,
        sw_version: build_sw_version(&app, &local.sw_version),
        device_object_mappings: local
            .device_object_mappings
            .into_iter()
            .map(|entry| (entry.device_id, entry.object_id))
            .collect(),
    };

    let result = compare(server_snapshot.as_ref(), &local_snapshot);
    BackendComparisonDto {
        can_compare: result.can_compare,
        summary_message: result.summary_message,
        summary_code: Some(result.summary_code.code().to_owned()),
        fields: result
            .fields
            .into_iter()
            .map(|field| BackendFieldComparisonDto {
                field_name: field.field_name,
                is_match: field.is_match,
                message: field.message,
                code: field.code.map(|code| code.code().to_owned()),
                params: (!field.params.is_empty()).then_some(field.params),
            })
            .collect(),
    }
}

/// The shared tap every catalog client reports into — `commands/server_monitor.rs` reads the same
/// `Arc` back out to drive the Server Monitor page (Phase 9j), and `commands/ops.rs` reuses it too
/// (Phase 9k) so operating-hours traffic shows up on the Server Monitor page like everything else.
pub(crate) fn traffic_tap(state: &AppState) -> Option<Arc<dyn TrafficTap>> {
    Some(state.backend_traffic.clone())
}

/// `BackendConfig` for the catalog client — the API key is read fresh from the credential store
/// on every call and never cached in `AppState`, so it never outlives the single exchange it
/// authenticates. `commands/ops.rs` reuses this rather than building its own `BackendConfig`.
///
/// `Err` when the store cannot be read. No stored key is not an error: the key is then `""`.
pub(crate) fn build_config(
    settings: &BackendSettings,
    api_keys: &impl ApiKeyStore,
) -> Result<BackendConfig, String> {
    let api_key = api_keys.load().map_err(|err| {
        tracing::warn!("could not read the backend API key: {err}");
        err.to_string()
    })?;
    Ok(config_with_key(settings, api_key))
}

/// [`build_config`] with a key the caller already holds.
pub(crate) fn config_with_key(settings: &BackendSettings, api_key: String) -> BackendConfig {
    BackendConfig {
        is_backend_sync_enabled: settings.is_sync_enabled,
        base_url: settings.base_url.clone(),
        bearer_token: settings.bearer_token.clone(),
        api_key,
        device_object_mappings: settings.device_object_mappings.clone(),
        sync_interval_seconds: u32::try_from(settings.sync_interval_seconds.max(0)).unwrap_or(5),
    }
}

/// A fresh catalog client over the current settings. The settings lock is released before this
/// returns, so callers can `.await` on the client; `commands/ops.rs` reuses it for the same reason
/// as [`build_config`].
pub(crate) fn catalog_client(
    state: &AppState,
) -> Result<BackendServerCatalogClient<ReqwestTransport>, String> {
    let config = {
        let settings = state
            .backend_settings
            .lock()
            .expect("backend settings mutex poisoned");
        build_config(&settings, &state.api_key_store)?
    };
    catalog_client_with(state, config)
}

/// [`catalog_client`] over an explicit config, for `backend_save_settings`, which must use the
/// settings it just saved rather than re-reading the lock. The transport is the shared, timed,
/// pooled one; the config (URL + credentials) is still this call's own.
fn catalog_client_with(
    state: &AppState,
    config: BackendConfig,
) -> Result<BackendServerCatalogClient<ReqwestTransport>, String> {
    let transport = ReqwestTransport::shared_command().map_err(|err| err.to_string())?;
    Ok(BackendServerCatalogClient::new(
        transport,
        config,
        traffic_tap(state),
    ))
}

/// `IBackendApiKeyStore.Load` presence check — `ApiKeyPromptDialog`/`ConnectionSection`'s "key is
/// set" indicator. Never returns the key itself (see the module doc).
#[tauri::command]
pub fn api_key_get_presence(state: State<AppState>) -> Result<bool, String> {
    state
        .api_key_store
        .load()
        .map(|key| !key.trim().is_empty())
        .map_err(|err| err.to_string())
}

/// `IBackendApiKeyStore.Save` — a blank key deletes the credential, as in WinUI. Returns the
/// presence after the write so the caller can refresh its indicator without a second round trip.
#[tauri::command]
pub fn api_key_set(
    app: AppHandle,
    state: State<AppState>,
    api_key: String,
) -> Result<bool, String> {
    let has_key = !api_key.trim().is_empty();
    oplog::track_sync(
        &state,
        OpActor::Desktop,
        || api_key_set_inner(&app, state.clone(), api_key),
        |r| OpEntry::api_key(has_key).outcome(oplog::code_only(r)),
    )
}

/// [`api_key_set`]'s body, without the history entry.
fn api_key_set_inner(
    app: &AppHandle,
    state: State<AppState>,
    api_key: String,
) -> Result<bool, String> {
    let store = &state.api_key_store;
    store.save(&api_key).map_err(|err| err.to_string())?;
    let has_key = store
        .load()
        .map(|key| !key.trim().is_empty())
        .map_err(|err| err.to_string())?;
    // Running loops hold a start-time copy of the key. Not on a clear: that restart would stop
    // them, and a key entered again later would not bring them back.
    if has_key {
        crate::background::restart_backend_services_if_running(app);
    }
    Ok(has_key)
}

// ── registration wizard / mapping dialog mutation DTOs (Phase 9i) ─────────

/// One row of a store's weekly opening hours — `OperateTimeEntry` / `BackendStoreOperateTime`.
#[derive(Debug, Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/BackendStoreOperateTimeDto.ts")]
pub struct BackendStoreOperateTimeDto {
    pub day_of_week: String,
    pub open_time: String,
    pub close_time: String,
}

impl From<BackendStoreOperateTimeDto> for BackendStoreOperateTime {
    fn from(value: BackendStoreOperateTimeDto) -> Self {
        Self {
            day_of_week: value.day_of_week,
            open_time: value.open_time,
            close_time: value.close_time,
        }
    }
}

/// `POST /v1/service/stores` body — `BackendRegistrationViewModel.ProcessStep1Async`'s "신규
/// 등록" branch.
#[derive(Debug, Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/BackendStoreCreateRequestDto.ts")]
pub struct BackendStoreCreateRequestDto {
    pub store_name: String,
    pub country_code: String,
    pub address: String,
    pub latitude: f64,
    pub longitude: f64,
    pub timezone: String,
    pub operate_times: Vec<BackendStoreOperateTimeDto>,
}

/// `PUT /v1/service/stores/{store_id}` body — the "기존 선택 수정" branch. Every field is
/// optional; `None` leaves that field unchanged on the server, same as `NullIfEmpty` in C#.
#[derive(Debug, Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/BackendStoreUpdateRequestDto.ts")]
pub struct BackendStoreUpdateRequestDto {
    pub store_name: Option<String>,
    pub country_code: Option<String>,
    pub address: Option<String>,
    pub latitude: Option<f64>,
    pub longitude: Option<f64>,
    pub timezone: Option<String>,
}

/// `POST /v1/service/stores/{store_id}/pcs` body and `PUT .../pcs/{pc_id}` body share this shape
/// in C# (`BackendPcCreateRequest` / `BackendPcUpdateRequest` are both `{pc_name, sw_version}`).
#[derive(Debug, Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/BackendPcCreateRequestDto.ts")]
pub struct BackendPcCreateRequestDto {
    pub pc_name: String,
    pub sw_version: String,
}

/// `PUT /v1/service/stores/{store_id}/pcs/{pc_id}` body.
#[derive(Debug, Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/BackendPcUpdateRequestDto.ts")]
pub struct BackendPcUpdateRequestDto {
    pub pc_name: String,
    pub sw_version: String,
}

/// `start_time` / `end_time` pair — `BackendTimeRange`.
#[derive(Debug, Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/BackendTimeRangeDto.ts")]
pub struct BackendTimeRangeDto {
    pub start_time: String,
    pub end_time: String,
}

impl From<BackendTimeRangeDto> for BackendTimeRange {
    fn from(value: BackendTimeRangeDto) -> Self {
        Self {
            start_time: value.start_time,
            end_time: value.end_time,
        }
    }
}

/// Firmware descriptor — `BackendFirmwareVersion`.
#[derive(Debug, Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/BackendFirmwareVersionDto.ts")]
pub struct BackendFirmwareVersionDto {
    pub board_id: String,
    pub board_type: String,
    pub version: String,
}

impl From<BackendFirmwareVersionDto> for BackendFirmwareVersion {
    fn from(value: BackendFirmwareVersionDto) -> Self {
        Self {
            board_id: value.board_id,
            board_type: value.board_type,
            version: value.version,
        }
    }
}

/// `POST /v1/service/stores/{store_id}/pcs/{pc_id}/objects` body — the "신규 등록" branch.
#[derive(Debug, Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/BackendObjectCreateRequestDto.ts")]
pub struct BackendObjectCreateRequestDto {
    pub object_name: String,
    pub object_operation_time: BackendTimeRangeDto,
    pub schedule_flag: bool,
    pub firmware_version: BackendFirmwareVersionDto,
    pub operation_status: String,
}

/// `PUT /v1/service/objects/{object_id}` body — the "기존 선택 수정" branch. `schedule_flag` is
/// never sent from the edit form (`ProcessStep3Async` always passes `null` for it), so it has no
/// field here either.
#[derive(Debug, Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/BackendObjectUpdateRequestDto.ts")]
pub struct BackendObjectUpdateRequestDto {
    pub object_name: Option<String>,
    pub object_operation_time: Option<BackendTimeRangeDto>,
    pub firmware_version: Option<BackendFirmwareVersionDto>,
    pub operation_status: Option<String>,
}

/// `BackendStoreCreateResponse`, trimmed to what the wizard needs back.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/BackendStoreCreateResponseDto.ts")]
pub struct BackendStoreCreateResponseDto {
    pub id: String,
    pub store_name: String,
}

/// `BackendPcAddResponse`, trimmed to what the wizard needs back.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/BackendPcAddResponseDto.ts")]
pub struct BackendPcAddResponseDto {
    pub store_id: String,
    pub pc_id: String,
}

/// `BackendObjectCreateResponse`, trimmed to what the wizard needs back.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/BackendObjectCreateResponseDto.ts")]
pub struct BackendObjectCreateResponseDto {
    pub object_id: String,
}

/// `BackendSendResult`, trimmed to the two fields the UI's soft-failure handling needs — a
/// failed update is a status message, not a thrown error, same as `updateResult.Success` /
/// `updateResult.Message` in C#.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/BackendMutationResultDto.ts")]
pub struct BackendMutationResultDto {
    pub success: bool,
    pub message: String,
}

/// What a `backend_save_settings` changed, for the history: the names of the fields that differ, and
/// what happened to the bearer token (never its value). Neither argument is ever formatted.
fn backend_changes(before: &BackendSettings, after: &BackendSettings) -> (Vec<&'static str>, SecretChange) {
    let mut changed = Vec::new();
    let mut note = |differs: bool, field: &'static str| {
        if differs {
            changed.push(field);
        }
    };
    note(before.is_sync_enabled != after.is_sync_enabled, "is_sync_enabled");
    note(before.base_url != after.base_url, "base_url");
    note(before.store_id != after.store_id, "store_id");
    note(before.store_name != after.store_name, "store_name");
    note(before.store_country_code != after.store_country_code, "store_country_code");
    note(before.pc_id != after.pc_id, "pc_id");
    note(before.pc_name != after.pc_name, "pc_name");
    note(before.software_version != after.software_version, "software_version");
    note(before.device_object_mappings != after.device_object_mappings, "device_object_mappings");
    note(before.server_objects != after.server_objects, "server_objects");
    note(before.sync_interval_seconds != after.sync_interval_seconds, "sync_interval_seconds");
    let token = if before.bearer_token == after.bearer_token {
        SecretChange::Unchanged
    } else if after.bearer_token.is_empty() {
        SecretChange::Cleared
    } else {
        SecretChange::Set
    };
    note(token != SecretChange::Unchanged, "bearer_token");
    (changed, token)
}

// ── registration wizard / mapping dialog mutation commands (Phase 9i) ─────

/// A store request's `country_code` as the server should get it: the canonical upper-case code
/// from the ISO 3166-1 list ([`country`]). Anything else is an error, and callers build their
/// payload before the catalog client, so a bad code never reaches the credential store or the
/// network.
fn checked_country_code(code: &str) -> Result<String, String> {
    country::parse_country_code(code)
        .map(str::to_owned)
        .map_err(|err| err.to_string())
}

/// The `POST /stores` body for `request`, refusing a country code that is not on the list.
fn store_create_payload(
    request: BackendStoreCreateRequestDto,
) -> Result<BackendStoreCreateRequest, String> {
    Ok(BackendStoreCreateRequest {
        store_name: request.store_name,
        country_code: checked_country_code(&request.country_code)?,
        address: request.address,
        latitude: request.latitude,
        longitude: request.longitude,
        timezone: request.timezone,
        operate_times: request.operate_times.into_iter().map(Into::into).collect(),
    })
}

/// The `PUT /stores/{id}` body for `request`. `None` leaves the country alone and needs no check;
/// a present code (blank included) must be on the list.
fn store_update_payload(
    request: BackendStoreUpdateRequestDto,
) -> Result<BackendStoreUpdateRequest, String> {
    Ok(BackendStoreUpdateRequest {
        store_name: request.store_name,
        country_code: request
            .country_code
            .as_deref()
            .map(checked_country_code)
            .transpose()?,
        address: request.address,
        latitude: request.latitude,
        longitude: request.longitude,
        timezone: request.timezone,
        operate_times: None,
    })
}

/// `BackendServerCatalogClient.CreateStoreAsync` — the Step 1 "신규 등록" branch.
#[tauri::command]
pub async fn backend_create_store(
    state: State<'_, AppState>,
    request: BackendStoreCreateRequestDto,
) -> Result<BackendStoreCreateResponseDto, String> {
    oplog::track(
        &state,
        OpActor::Desktop,
        backend_create_store_inner(state.clone(), request),
        |r| OpEntry::bare(OpAction::BackendCreateStore, &[]).outcome(oplog::plain(r)),
    )
    .await
}

/// [`backend_create_store`]'s body, without the history entry.
async fn backend_create_store_inner(
    state: State<'_, AppState>,
    request: BackendStoreCreateRequestDto,
) -> Result<BackendStoreCreateResponseDto, String> {
    let payload = store_create_payload(request)?;
    let client = catalog_client(&state)?;
    let data = client
        .create_store(&payload)
        .await
        .into_data_with_status()?;
    Ok(BackendStoreCreateResponseDto {
        id: data.id,
        store_name: data.store_name,
    })
}

/// `BackendServerCatalogClient.UpdateStoreAsync` — the Step 1 "기존 선택 수정" branch.
#[tauri::command]
pub async fn backend_update_store(
    state: State<'_, AppState>,
    store_id: String,
    request: BackendStoreUpdateRequestDto,
) -> Result<BackendMutationResultDto, String> {
    oplog::track(
        &state,
        OpActor::Desktop,
        backend_update_store_inner(state.clone(), store_id, request),
        |r| OpEntry::bare(OpAction::BackendUpdateStore, &[]).outcome(oplog::outcome(r, |done| oplog::failed_if(!done.success, "failed", &done.message))),
    )
    .await
}

/// [`backend_update_store`]'s body, without the history entry.
async fn backend_update_store_inner(
    state: State<'_, AppState>,
    store_id: String,
    request: BackendStoreUpdateRequestDto,
) -> Result<BackendMutationResultDto, String> {
    let payload = store_update_payload(request)?;
    let client = catalog_client(&state)?;
    let result = client.update_store(&store_id, &payload).await;
    Ok(BackendMutationResultDto {
        success: result.success,
        message: result.message,
    })
}

/// `BackendServerCatalogClient.CreatePcAsync` — the Step 2 "신규 등록" branch.
#[tauri::command]
pub async fn backend_create_pc(
    app: AppHandle,
    state: State<'_, AppState>,
    store_id: String,
    request: BackendPcCreateRequestDto,
) -> Result<BackendPcAddResponseDto, String> {
    oplog::track(
        &state,
        OpActor::Desktop,
        backend_create_pc_inner(app.clone(), state.clone(), store_id, request),
        |r| OpEntry::bare(OpAction::BackendCreatePc, &[]).outcome(oplog::plain(r)),
    )
    .await
}

/// [`backend_create_pc`]'s body, without the history entry.
async fn backend_create_pc_inner(
    app: AppHandle,
    state: State<'_, AppState>,
    store_id: String,
    request: BackendPcCreateRequestDto,
) -> Result<BackendPcAddResponseDto, String> {
    let client = catalog_client(&state)?;
    let payload = BackendPcCreateRequest {
        pc_name: request.pc_name,
        sw_version: build_sw_version(&app, &request.sw_version),
    };
    let data = client
        .create_pc(&store_id, &payload)
        .await
        .into_data_with_status()?;
    Ok(BackendPcAddResponseDto {
        store_id: data.store_id,
        pc_id: data.pc_id,
    })
}

/// `BackendServerCatalogClient.UpdatePcMetadataAsync` — the Step 2 "기존 선택 수정" branch. (The
/// same endpoint also backs `backend_save_settings`'s PC heartbeat; this is the standalone form
/// the wizard calls instead of going through a full settings save.)
#[tauri::command]
pub async fn backend_update_pc(
    app: AppHandle,
    state: State<'_, AppState>,
    store_id: String,
    pc_id: String,
    request: BackendPcUpdateRequestDto,
) -> Result<BackendMutationResultDto, String> {
    oplog::track(
        &state,
        OpActor::Desktop,
        backend_update_pc_inner(app.clone(), state.clone(), store_id, pc_id, request),
        |r| OpEntry::bare(OpAction::BackendUpdatePc, &[]).outcome(oplog::outcome(r, |done| oplog::failed_if(!done.success, "failed", &done.message))),
    )
    .await
}

/// [`backend_update_pc`]'s body, without the history entry.
async fn backend_update_pc_inner(
    app: AppHandle,
    state: State<'_, AppState>,
    store_id: String,
    pc_id: String,
    request: BackendPcUpdateRequestDto,
) -> Result<BackendMutationResultDto, String> {
    let client = catalog_client(&state)?;
    let payload = BackendPcUpdateRequest {
        pc_name: request.pc_name,
        sw_version: build_sw_version(&app, &request.sw_version),
    };
    let result = client.update_pc_metadata(&store_id, &pc_id, &payload).await;
    Ok(BackendMutationResultDto {
        success: result.success,
        message: result.message,
    })
}

/// `BackendServerCatalogClient.CreateObjectAsync` — the Step 3 "신규 등록" branch.
#[tauri::command]
pub async fn backend_create_object(
    state: State<'_, AppState>,
    store_id: String,
    pc_id: String,
    request: BackendObjectCreateRequestDto,
) -> Result<BackendObjectCreateResponseDto, String> {
    oplog::track(
        &state,
        OpActor::Desktop,
        backend_create_object_inner(state.clone(), store_id, pc_id, request),
        |r| OpEntry::bare(OpAction::BackendCreateObject, &[]).outcome(oplog::plain(r)),
    )
    .await
}

/// [`backend_create_object`]'s body, without the history entry.
async fn backend_create_object_inner(
    state: State<'_, AppState>,
    store_id: String,
    pc_id: String,
    request: BackendObjectCreateRequestDto,
) -> Result<BackendObjectCreateResponseDto, String> {
    // Before any client or request: a blank name is the wizard's bug, not a server answer.
    let object_name = trimmed_object_name(&request.object_name)?;
    let client = catalog_client(&state)?;
    let payload = BackendObjectCreateRequest {
        object_name,
        object_operation_time: request.object_operation_time.into(),
        schedule_flag: request.schedule_flag,
        firmware_version: request.firmware_version.into(),
        operation_status: request.operation_status,
    };
    let data = client
        .create_object(&store_id, &pc_id, &payload)
        .await
        .into_data_with_status()?;
    Ok(BackendObjectCreateResponseDto {
        object_id: data.object_id,
    })
}

/// `BackendServerCatalogClient.UpdateObjectAsync` — the Step 3 "기존 선택 수정" branch, and the
/// same endpoint the (deferred) Server Monitor would use for its own edits.
#[tauri::command]
pub async fn backend_update_object(
    state: State<'_, AppState>,
    object_id: String,
    request: BackendObjectUpdateRequestDto,
) -> Result<BackendMutationResultDto, String> {
    oplog::track(
        &state,
        OpActor::Desktop,
        backend_update_object_inner(state.clone(), object_id, request),
        |r| OpEntry::bare(OpAction::BackendUpdateObject, &[]).outcome(oplog::outcome(r, |done| oplog::failed_if(!done.success, "failed", &done.message))),
    )
    .await
}

/// [`backend_update_object`]'s body, without the history entry.
async fn backend_update_object_inner(
    state: State<'_, AppState>,
    object_id: String,
    request: BackendObjectUpdateRequestDto,
) -> Result<BackendMutationResultDto, String> {
    let client = catalog_client(&state)?;
    let payload = BackendObjectUpdateRequest {
        object_name: request.object_name,
        object_operation_time: request.object_operation_time.map(Into::into),
        schedule_flag: None,
        firmware_version: request.firmware_version.map(Into::into),
        operation_status: request.operation_status,
    };
    let result = client.update_object(&object_id, &payload).await;
    Ok(BackendMutationResultDto {
        success: result.success,
        message: result.message,
    })
}

#[cfg(test)]
mod tests {
    use acc_backend::dto::{
        BackendStoreCreateRequest, BackendStoreOperateTime, BackendStoreUpdateRequest,
    };

    use super::{
        backend_changes, store_create_payload, store_update_payload, BackendSettingsDto,
        BackendStoreCreateRequestDto, BackendStoreOperateTimeDto, BackendStoreUpdateRequestDto,
    };
    use crate::oplog::SecretChange;

    #[test]
    fn a_saved_store_name_is_trimmed_and_returned_trimmed() {
        let mut dto = BackendSettingsDto::from(&acc_core::settings::BackendSettings::default());
        dto.store_name = " \u{3000}Gentle  Store\t ".to_owned();

        let saved = dto.to_core();

        assert_eq!(saved.store_name, "Gentle  Store");
        assert_eq!(BackendSettingsDto::from(&saved).store_name, "Gentle  Store");
    }

    // The history learns which settings changed and what happened to the token, never the token.
    #[test]
    fn a_backend_save_is_recorded_as_field_names_and_a_token_verdict() {
        let before = acc_core::settings::BackendSettings::default();
        assert_eq!(backend_changes(&before, &before.clone()), (vec![], SecretChange::Unchanged));

        let mut after = before.clone();
        after.base_url = "https://example.invalid".to_owned();
        after.bearer_token = "sekret-token".to_owned();
        let (fields, token) = backend_changes(&before, &after);
        assert_eq!(fields, ["base_url", "bearer_token"]);
        assert_eq!(token, SecretChange::Set);

        let (fields, token) = backend_changes(&after, &before);
        assert_eq!(fields, ["base_url", "bearer_token"]);
        assert_eq!(token, SecretChange::Cleared);
    }

    // The store requests' country code is strict (ISO 3166-1 list) and is checked while the
    // payload is built — before `backend_create_store`/`backend_update_store` make a client, let
    // alone a request.

    fn create_request(country_code: &str) -> BackendStoreCreateRequestDto {
        BackendStoreCreateRequestDto {
            store_name: "Gentle Store".to_owned(),
            country_code: country_code.to_owned(),
            address: "Seoul".to_owned(),
            latitude: 37.5665,
            longitude: 126.978,
            timezone: "Asia/Seoul".to_owned(),
            operate_times: vec![BackendStoreOperateTimeDto {
                day_of_week: "MON".to_owned(),
                open_time: "09:00".to_owned(),
                close_time: "18:00".to_owned(),
            }],
        }
    }

    fn update_request(country_code: Option<&str>) -> BackendStoreUpdateRequestDto {
        BackendStoreUpdateRequestDto {
            store_name: Some("Gentle Store".to_owned()),
            country_code: country_code.map(str::to_owned),
            address: None,
            latitude: None,
            longitude: None,
            timezone: None,
        }
    }

    #[test]
    fn create_sends_the_canonical_code_and_everything_else_as_given() {
        let payload = store_create_payload(create_request("kr")).unwrap();

        assert_eq!(
            payload,
            BackendStoreCreateRequest {
                store_name: "Gentle Store".to_owned(),
                country_code: "KR".to_owned(),
                address: "Seoul".to_owned(),
                latitude: 37.5665,
                longitude: 126.978,
                timezone: "Asia/Seoul".to_owned(),
                operate_times: vec![BackendStoreOperateTime {
                    day_of_week: "MON".to_owned(),
                    open_time: "09:00".to_owned(),
                    close_time: "18:00".to_owned(),
                }],
            }
        );
    }

    #[test]
    fn create_accepts_listed_codes_in_either_case() {
        for (typed, sent) in [("KR", "KR"), ("US", "US"), ("th", "TH"), (" Th ", "TH")] {
            let payload = store_create_payload(create_request(typed)).unwrap();

            assert_eq!(payload.country_code, sent);
        }
    }

    #[test]
    fn create_refuses_a_country_code_that_is_not_on_the_list() {
        for code in ["ZZ", "XX", "K1", "", "  ", "KOR", "UK"] {
            let err = store_create_payload(create_request(code)).unwrap_err();

            assert!(err.contains("ISO 3166-1"), "{code:?}: {err}");
        }
    }

    #[test]
    fn update_without_a_country_code_leaves_it_out_and_checks_nothing() {
        let payload = store_update_payload(update_request(None)).unwrap();

        assert_eq!(
            payload,
            BackendStoreUpdateRequest {
                store_name: Some("Gentle Store".to_owned()),
                ..BackendStoreUpdateRequest::default()
            }
        );
    }

    #[test]
    fn update_sends_a_present_country_code_in_canonical_case() {
        let payload = store_update_payload(update_request(Some("th"))).unwrap();

        assert_eq!(payload.country_code.as_deref(), Some("TH"));
    }

    #[test]
    fn update_refuses_a_present_country_code_that_is_not_on_the_list() {
        for code in ["ZZ", "XX", "K1", "", "KOR"] {
            let err = store_update_payload(update_request(Some(code))).unwrap_err();

            assert!(err.contains("ISO 3166-1"), "{code:?}: {err}");
        }
    }
}
