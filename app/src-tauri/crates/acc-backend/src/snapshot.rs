//! Port of `legacy-winui/.../Core/Backend/BackendServerSnapshot.cs`.
//!
//! Seven plain records the backend-settings page passes between its server panel, its local
//! panel and [`crate::compare`]. `BackendObjectMappingDisplay` is the one row type that exists
//! purely for the WinUI list; it is kept so the Phase 9 React port has the same shape to build.

use std::collections::BTreeMap;

use acc_protocol::message_code::MessageCode;

use crate::dto::BackendStoreDetailResponse;

/// `BackendServerSnapshot` — the selected store/PC as the backend reports it.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct BackendServerSnapshot {
    /// Store id.
    pub store_id: String,
    /// Store name.
    pub store_name: Option<String>,
    /// Store country code.
    pub store_country_code: Option<String>,
    /// Selected PC id.
    pub pc_id: Option<String>,
    /// Selected PC name.
    pub pc_name: Option<String>,
    /// Selected PC's reported software version.
    pub sw_version: Option<String>,
    /// Objects under the selected PC.
    pub objects: Vec<BackendServerObjectSnapshot>,
}

impl BackendServerSnapshot {
    /// Projects a store detail onto the PC the local settings point at, or `None` when the
    /// store has no such PC.
    ///
    /// `BackendSettingsViewModel.OnSelectedPcChanged` builds the same record from the detail
    /// response and the PC the user picked, and nulls the snapshot when nothing is picked.
    /// Pulling it out of the view model is what lets [`crate::compare`] be tested without one.
    pub fn from_store_detail(detail: &BackendStoreDetailResponse, pc_id: &str) -> Option<Self> {
        let pc = detail.pcs.iter().find(|pc| pc.pc_id == pc_id)?;

        Some(Self {
            store_id: detail.store_id.clone(),
            store_name: detail.store_name.clone(),
            store_country_code: detail.country_code.clone(),
            pc_id: Some(pc.pc_id.clone()),
            pc_name: pc.pc_name.clone(),
            sw_version: pc.sw_version.clone(),
            objects: pc
                .objects
                .iter()
                .map(|object| BackendServerObjectSnapshot {
                    object_id: object.id.clone(),
                    object_name: object.object_name.clone(),
                })
                .collect(),
        })
    }
}

/// `BackendServerObjectSnapshot` — one object under the selected PC.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BackendServerObjectSnapshot {
    /// Backend object id.
    pub object_id: String,
    /// Backend object name.
    pub object_name: Option<String>,
}

/// `BackendServerObjectMappingSource` — the cached object list the settings file persists.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BackendServerObjectMappingSource {
    /// Backend object id.
    pub object_id: String,
    /// Backend object name.
    pub object_name: Option<String>,
}

/// `BackendObjectMappingDisplay` — one row of the mapping list.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BackendObjectMappingDisplay {
    /// Backend object id.
    pub object_id: String,
    /// Backend object name.
    pub object_name: Option<String>,
    /// The local device id as typed, `""` when unmapped.
    pub local_object_id_text: String,
}

/// `BackendLocalSettingsSnapshot` — what the local settings claim, for comparison.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct BackendLocalSettingsSnapshot {
    /// Store id.
    pub store_id: String,
    /// Store name.
    pub store_name: String,
    /// Store country code.
    pub store_country_code: Option<String>,
    /// PC id.
    pub pc_id: String,
    /// PC name.
    pub pc_name: String,
    /// Software version this build reports.
    pub sw_version: String,
    /// Local device id → backend object id.
    pub device_object_mappings: BTreeMap<i32, String>,
}

/// `BackendFieldComparison` — one row of the comparison table.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BackendFieldComparison {
    /// Stable key, e.g. `"StoreId"`. Kept in C#'s PascalCase because the WinUI tests and the
    /// Phase 9 UI both select rows by it.
    pub field_name: String,
    /// Whether server and local agree.
    pub is_match: bool,
    /// Why they differ, in English (logs / older frontends); empty when they agree.
    pub message: String,
    /// What the UI translates instead of `message`; `None` when they agree.
    pub code: Option<MessageCode>,
    /// Values the translated sentence quotes (camelCase names, see [`MessageCode`]).
    pub params: BTreeMap<String, String>,
}

/// `BackendSettingsComparisonResult`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BackendSettingsComparisonResult {
    /// `false` when the server has not been queried yet.
    pub can_compare: bool,
    /// The one-line summary above the table, in English (logs / older frontends).
    pub summary_message: String,
    /// What the UI translates instead of `summary_message`.
    pub summary_code: MessageCode,
    /// One row per compared field.
    pub fields: Vec<BackendFieldComparison>,
}
