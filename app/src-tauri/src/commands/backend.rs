//! Backend Settings page commands (Phase 9h) — thin glue over `acc_backend`/`acc_core`.
//!
//! Scope is the four `TESTING` rows in `docs/migration-status.md`: the server-selection cascade
//! (`backend_get_store_list`/`backend_get_store_detail`), the connection/API-key section
//! (`api_key_get_presence`/`api_key_set`), the local-settings/compare panel
//! (`backend_get_settings`/`backend_save_settings`/`backend_compare`), and the read-only mapping
//! list (served by the same `BackendSettingsDto`). The registration wizard, the mapping editor
//! dialog, and the API-key startup prompt are deferred — see `docs/migration-status.md`.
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

use acc_backend::catalog::BackendServerCatalogClient;
use acc_backend::compare::compare;
use acc_backend::config::BackendConfig;
use acc_backend::dto::{
    BackendPcDetailResponse, BackendPcUpdateRequest, BackendStoreDetailResponse,
};
use acc_backend::http::ReqwestTransport;
use acc_backend::snapshot::{
    BackendLocalSettingsSnapshot, BackendServerObjectSnapshot, BackendServerSnapshot,
};
use acc_core::secret::{ApiKeyStore, KeyringApiKeyStore};
use acc_core::settings::{BackendServerObjectMappingSource, BackendSettings};
use serde::{Deserialize, Serialize};
use tauri::State;
use ts_rs::TS;

use crate::state::AppState;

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
            store_name: self.store_name.clone(),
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

/// `GET /v1/service/stores/{store_id}/detail` — `BackendStoreDetailResponse`, camelCase and
/// trimmed to the fields the cascade/compare panels use.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/BackendStoreDetailDto.ts")]
pub struct BackendStoreDetailDto {
    pub store_id: String,
    pub store_name: Option<String>,
    pub country_code: Option<String>,
    pub pcs: Vec<BackendPcSummaryDto>,
}

impl From<&BackendStoreDetailResponse> for BackendStoreDetailDto {
    fn from(detail: &BackendStoreDetailResponse) -> Self {
        Self {
            store_id: detail.store_id.clone(),
            store_name: detail.store_name.clone(),
            country_code: detail.country_code.clone(),
            pcs: detail.pcs.iter().map(BackendPcSummaryDto::from).collect(),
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
    pub message: String,
}

/// `BackendSettingsComparisonResult`, camelCase.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/BackendComparisonDto.ts")]
pub struct BackendComparisonDto {
    pub can_compare: bool,
    pub summary_message: String,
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
    state: State<'_, AppState>,
    settings: BackendSettingsDto,
) -> Result<BackendSaveResultDto, String> {
    let core_settings = settings.to_core();
    {
        let mut guard = state
            .backend_settings
            .lock()
            .expect("backend settings mutex poisoned");
        *guard = core_settings.clone();
        guard
            .save(&state.backend_settings_file)
            .map_err(|err| err.to_string())?;
    }

    if core_settings.store_id.trim().is_empty() || core_settings.pc_id.trim().is_empty() {
        return Ok(BackendSaveResultDto {
            settings: BackendSettingsDto::from(&core_settings),
            pc_sync_ok: None,
            pc_sync_message: None,
        });
    }

    let config = build_config(&core_settings);
    let transport = ReqwestTransport::new().map_err(|err| err.to_string())?;
    let client = BackendServerCatalogClient::new(transport, config, None);
    let result = client
        .update_pc_metadata(
            &core_settings.store_id,
            &core_settings.pc_id,
            &BackendPcUpdateRequest {
                pc_name: core_settings.pc_name.clone(),
                sw_version: core_settings.software_version.clone(),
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
    let config = {
        let settings = state
            .backend_settings
            .lock()
            .expect("backend settings mutex poisoned");
        build_config(&settings)
    };
    let transport = ReqwestTransport::new().map_err(|err| err.to_string())?;
    let client = BackendServerCatalogClient::new(transport, config, None);
    let result = client.get_store_list(&country_code).await;

    if !result.success {
        return Err(result.message);
    }
    let data = result
        .data
        .ok_or_else(|| "Backend response body is empty.".to_owned())?;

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
    let config = {
        let settings = state
            .backend_settings
            .lock()
            .expect("backend settings mutex poisoned");
        build_config(&settings)
    };
    let transport = ReqwestTransport::new().map_err(|err| err.to_string())?;
    let client = BackendServerCatalogClient::new(transport, config, None);
    let result = client.get_store_detail(&store_id).await;

    if !result.success {
        return Err(result.message);
    }
    let detail = result
        .data
        .ok_or_else(|| "Backend response body is empty.".to_owned())?;

    Ok(BackendStoreDetailDto::from(&detail))
}

/// `BackendSettingsComparison.Compare`, over a server snapshot assembled from the detail/PC the
/// `ServerPanel` cascade currently has selected — the pure projection `BackendServerSnapshot
/// .FromStoreDetail` performs in C#, reproduced here without needing the full wire DTO back from
/// the frontend.
#[tauri::command]
pub fn backend_compare(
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
        sw_version: local.sw_version,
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
        fields: result
            .fields
            .into_iter()
            .map(|field| BackendFieldComparisonDto {
                field_name: field.field_name,
                is_match: field.is_match,
                message: field.message,
            })
            .collect(),
    }
}

/// `BackendConfig` for the catalog client — the API key is read fresh from the credential store
/// on every call and never cached in `AppState`, so it never outlives the single exchange it
/// authenticates.
fn build_config(settings: &BackendSettings) -> BackendConfig {
    let api_key = KeyringApiKeyStore::new().load().unwrap_or_default();
    BackendConfig {
        is_backend_sync_enabled: settings.is_sync_enabled,
        base_url: settings.base_url.clone(),
        bearer_token: settings.bearer_token.clone(),
        api_key,
        device_object_mappings: settings.device_object_mappings.clone(),
        sync_interval_seconds: u32::try_from(settings.sync_interval_seconds.max(0)).unwrap_or(5),
    }
}

/// `IBackendApiKeyStore.Load` presence check — `ApiKeyPromptDialog`/`ConnectionSection`'s "key is
/// set" indicator. Never returns the key itself (see the module doc).
#[tauri::command]
pub fn api_key_get_presence() -> Result<bool, String> {
    KeyringApiKeyStore::new()
        .load()
        .map(|key| !key.trim().is_empty())
        .map_err(|err| err.to_string())
}

/// `IBackendApiKeyStore.Save` — a blank key deletes the credential, as in WinUI. Returns the
/// presence after the write so the caller can refresh its indicator without a second round trip.
#[tauri::command]
pub fn api_key_set(api_key: String) -> Result<bool, String> {
    let store = KeyringApiKeyStore::new();
    store.save(&api_key).map_err(|err| err.to_string())?;
    store
        .load()
        .map(|key| !key.trim().is_empty())
        .map_err(|err| err.to_string())
}
