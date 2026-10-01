//! Port of `legacy-winui/.../Core/Backend/BackendDtos.cs`.
//!
//! Every field name on the wire comes from a `[JsonPropertyName]` attribute, so the port spells
//! each one out with `#[serde(rename = ...)]` instead of relying on a container-level
//! `rename_all`. Two places make that non-negotiable:
//!
//! * [`BackendErrorData`] is camelCase (`boardId`) while its siblings are snake_case — a backend
//!   quirk the WinUI build matches field by field.
//! * [`BackendStoreDetailResponse`] accepts the store id under either `id` or the legacy
//!   `store_id`, and `store_id` wins when it is present and not blank.
//!
//! `JsonSerializer.Serialize` with no options writes nulls, so none of the request DTOs skip
//! `None` — `BackendDtoSerializationTests` asserts `"power_consumption":null` is on the wire.

use serde::{Deserialize, Serialize};

/// `POST /v1/service/stores` body.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct BackendStoreCreateRequest {
    /// `store_name`.
    #[serde(rename = "store_name")]
    pub store_name: String,
    /// `country_code`.
    #[serde(rename = "country_code")]
    pub country_code: String,
    /// `address`.
    #[serde(rename = "address")]
    pub address: String,
    /// `latitude`.
    #[serde(rename = "latitude")]
    pub latitude: f64,
    /// `longitude`.
    #[serde(rename = "longitude")]
    pub longitude: f64,
    /// IANA zone name, e.g. `"Asia/Seoul"`.
    #[serde(rename = "timezone")]
    pub timezone: String,
    /// Weekly opening hours.
    #[serde(rename = "operate_times")]
    pub operate_times: Vec<BackendStoreOperateTime>,
}

/// One row of a store's weekly opening hours.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BackendStoreOperateTime {
    /// Day name as the backend spells it.
    #[serde(rename = "day_of_week")]
    pub day_of_week: String,
    /// `"HH:mm"`.
    #[serde(rename = "open_time")]
    pub open_time: String,
    /// `"HH:mm"`.
    #[serde(rename = "close_time")]
    pub close_time: String,
}

/// `POST /v1/service/stores/{store_id}/pcs` body.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BackendPcCreateRequest {
    /// `pc_name`.
    #[serde(rename = "pc_name")]
    pub pc_name: String,
    /// `sw_version`.
    #[serde(rename = "sw_version")]
    pub sw_version: String,
}

/// `PUT /v1/service/stores/{store_id}/pcs/{pc_id}` body.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BackendPcUpdateRequest {
    /// `pc_name`.
    #[serde(rename = "pc_name")]
    pub pc_name: String,
    /// `sw_version`.
    #[serde(rename = "sw_version")]
    pub sw_version: String,
}

/// `POST /v1/service/stores/{store_id}/pcs/{pc_id}/objects` body.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct BackendObjectCreateRequest {
    /// `object_name`.
    #[serde(rename = "object_name")]
    pub object_name: String,
    /// Daily operating window.
    #[serde(rename = "object_operation_time")]
    pub object_operation_time: BackendTimeRange,
    /// Whether the schedule is honoured.
    #[serde(rename = "schedule_flag")]
    pub schedule_flag: bool,
    /// Firmware descriptor.
    #[serde(rename = "firmware_version")]
    pub firmware_version: BackendFirmwareVersion,
    /// `"PLAY"` / `"STOP"`.
    #[serde(rename = "operation_status")]
    pub operation_status: String,
}

/// `start_time` / `end_time` pair.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BackendTimeRange {
    /// `"HH:mm"`.
    #[serde(rename = "start_time")]
    pub start_time: String,
    /// `"HH:mm"`.
    #[serde(rename = "end_time")]
    pub end_time: String,
}

/// Firmware descriptor carried by the object DTOs.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BackendFirmwareVersion {
    /// `board_id`.
    #[serde(rename = "board_id")]
    pub board_id: String,
    /// `board_type`.
    #[serde(rename = "board_type")]
    pub board_type: String,
    /// `version`.
    #[serde(rename = "version")]
    pub version: String,
}

/// `POST /v1/service/objects/{object_id}/logs` body.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct BackendObjectLogRequest {
    /// `"ON"` / `"OFF"`.
    #[serde(rename = "power_status")]
    pub power_status: String,
    /// `"PLAY"` / `"STOP"`.
    #[serde(rename = "operation_status")]
    pub operation_status: String,
    /// Always `None` in this build — the firmware does not report consumption yet.
    #[serde(rename = "power_consumption")]
    pub power_consumption: Option<BackendPowerConsumption>,
    /// One entry per motor in an error state.
    #[serde(rename = "error_data")]
    pub error_data: Vec<BackendErrorData>,
}

/// Volt / ampere / watt triple, all optional strings on the wire.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BackendPowerConsumption {
    /// `volt`.
    #[serde(rename = "volt")]
    pub volt: Option<String>,
    /// `ampere`.
    #[serde(rename = "ampere")]
    pub ampere: Option<String>,
    /// `watt`.
    #[serde(rename = "watt")]
    pub watt: Option<String>,
}

/// One motor error. **camelCase on the wire**, unlike every other DTO here.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BackendErrorData {
    /// `boardId` — `"{group}-{sub}"`, or the motor id when both are zero.
    #[serde(rename = "boardId")]
    pub board_id: Option<String>,
    /// `boardType` — the motor's type name.
    #[serde(rename = "boardType")]
    pub board_type: Option<String>,
    /// `errorCode` — the firmware status name, e.g. `"Overload"`.
    #[serde(rename = "errorCode")]
    pub error_code: Option<String>,
}

/// `GET /v1/service/stores/{store_id}/detail` response.
///
/// Deserialization goes through [`StoreDetailRepr`] so that the legacy `store_id` key keeps
/// winning over `id`, exactly as the C# `LegacyStoreId` init accessor does. Serialization writes
/// `id` only — `LegacyStoreId` is set-only in C# and therefore never serialized.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(from = "StoreDetailRepr")]
pub struct BackendStoreDetailResponse {
    /// Store id, from `id` or the legacy `store_id`.
    #[serde(rename = "id")]
    pub store_id: String,
    /// `store_name`.
    #[serde(rename = "store_name")]
    pub store_name: Option<String>,
    /// `country_code`.
    #[serde(rename = "country_code")]
    pub country_code: Option<String>,
    /// PCs registered under the store.
    #[serde(rename = "pcs")]
    pub pcs: Vec<BackendPcDetailResponse>,
    /// `address`.
    #[serde(rename = "address")]
    pub address: Option<String>,
    /// `latitude`.
    #[serde(rename = "latitude")]
    pub latitude: Option<f64>,
    /// `longitude`.
    #[serde(rename = "longitude")]
    pub longitude: Option<f64>,
    /// IANA zone name.
    #[serde(rename = "timezone")]
    pub timezone: Option<String>,
    /// Weekly opening hours.
    #[serde(rename = "operate_times")]
    pub operate_times: Option<Vec<BackendStoreOperateTime>>,
    /// `created_at`.
    #[serde(rename = "created_at")]
    pub created_at: Option<String>,
    /// `modified_at` — part of the operating-hours checksum.
    #[serde(rename = "modified_at")]
    pub modified_at: Option<String>,
}

/// Wire shape of [`BackendStoreDetailResponse`]: both store-id keys, every list optional.
///
/// `pcs` is `Option` here and flattened to an empty `Vec` on the way out. C# leaves the property
/// null in that case and faults on first use, which is not a behaviour worth porting.
#[derive(Debug, Clone, Deserialize)]
struct StoreDetailRepr {
    #[serde(default)]
    id: Option<String>,
    #[serde(default)]
    store_id: Option<String>,
    #[serde(default)]
    store_name: Option<String>,
    #[serde(default)]
    country_code: Option<String>,
    #[serde(default)]
    pcs: Option<Vec<BackendPcDetailResponse>>,
    #[serde(default)]
    address: Option<String>,
    #[serde(default)]
    latitude: Option<f64>,
    #[serde(default)]
    longitude: Option<f64>,
    #[serde(default)]
    timezone: Option<String>,
    #[serde(default)]
    operate_times: Option<Vec<BackendStoreOperateTime>>,
    #[serde(default)]
    created_at: Option<String>,
    #[serde(default)]
    modified_at: Option<String>,
}

impl From<StoreDetailRepr> for BackendStoreDetailResponse {
    fn from(raw: StoreDetailRepr) -> Self {
        // `LegacyStoreId`'s init accessor runs after the constructor and only overwrites when
        // the value is not blank, so `store_id` wins whenever it carries something.
        let store_id = match raw.store_id {
            Some(legacy) if !legacy.trim().is_empty() => legacy,
            _ => raw.id.unwrap_or_default(),
        };

        Self {
            store_id,
            store_name: raw.store_name,
            country_code: raw.country_code,
            pcs: raw.pcs.unwrap_or_default(),
            address: raw.address,
            latitude: raw.latitude,
            longitude: raw.longitude,
            timezone: raw.timezone,
            operate_times: raw.operate_times,
            created_at: raw.created_at,
            modified_at: raw.modified_at,
        }
    }
}

/// One PC inside a store detail.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct BackendPcDetailResponse {
    /// `pc_id`.
    #[serde(rename = "pc_id")]
    pub pc_id: String,
    /// `pc_name`.
    #[serde(rename = "pc_name")]
    pub pc_name: Option<String>,
    /// `sw_version`.
    #[serde(rename = "sw_version")]
    pub sw_version: Option<String>,
    /// Objects registered under the PC.
    #[serde(rename = "objects", default)]
    pub objects: Vec<BackendObjectDetailResponse>,
}

/// One object inside a PC detail.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BackendObjectDetailResponse {
    /// `id`.
    #[serde(rename = "id")]
    pub id: String,
    /// `object_name`.
    #[serde(rename = "object_name")]
    pub object_name: Option<String>,
    /// `power_status`.
    #[serde(rename = "power_status")]
    pub power_status: Option<String>,
    /// `error_data`.
    #[serde(rename = "error_data")]
    pub error_data: Option<Vec<BackendErrorData>>,
}

/// `GET /v1/service/stores?country_code=` response.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BackendStoreListResponse {
    /// `stores`.
    #[serde(rename = "stores", default)]
    pub stores: Vec<BackendStoreSummaryResponse>,
}

/// One row of the store list.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BackendStoreSummaryResponse {
    /// `id`.
    #[serde(rename = "id")]
    pub store_id: String,
    /// `store_name`.
    #[serde(rename = "store_name")]
    pub store_name: Option<String>,
    /// `country_code`.
    #[serde(rename = "country_code")]
    pub country_code: Option<String>,
}

/// `PUT /v1/service/stores/{store_id}` body. Every field is optional — a partial update, so
/// [`Default`] is the patch that changes nothing.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct BackendStoreUpdateRequest {
    /// `store_name`.
    #[serde(rename = "store_name")]
    pub store_name: Option<String>,
    /// `country_code`.
    #[serde(rename = "country_code")]
    pub country_code: Option<String>,
    /// `address`.
    #[serde(rename = "address")]
    pub address: Option<String>,
    /// `latitude`.
    #[serde(rename = "latitude")]
    pub latitude: Option<f64>,
    /// `longitude`.
    #[serde(rename = "longitude")]
    pub longitude: Option<f64>,
    /// IANA zone name.
    #[serde(rename = "timezone")]
    pub timezone: Option<String>,
    /// Weekly opening hours.
    #[serde(rename = "operate_times")]
    pub operate_times: Option<Vec<BackendStoreOperateTime>>,
}

/// `PUT /v1/service/objects/{object_id}` body. Every field is optional — a partial update, so
/// [`Default`] is the patch that changes nothing.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct BackendObjectUpdateRequest {
    /// `object_name`.
    #[serde(rename = "object_name")]
    pub object_name: Option<String>,
    /// Daily operating window.
    #[serde(rename = "object_operation_time")]
    pub object_operation_time: Option<BackendTimeRange>,
    /// Whether the schedule is honoured.
    #[serde(rename = "schedule_flag")]
    pub schedule_flag: Option<bool>,
    /// Firmware descriptor.
    #[serde(rename = "firmware_version")]
    pub firmware_version: Option<BackendFirmwareVersion>,
    /// `"PLAY"` / `"STOP"`.
    #[serde(rename = "operation_status")]
    pub operation_status: Option<String>,
}

/// `POST /v1/service/stores` response.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BackendStoreCreateResponse {
    /// `id`.
    #[serde(rename = "id")]
    pub id: String,
    /// `store_name`.
    #[serde(rename = "store_name")]
    pub store_name: String,
    /// `created_at`.
    #[serde(rename = "created_at")]
    pub created_at: String,
}

/// `POST /v1/service/stores/{store_id}/pcs` response.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BackendPcAddResponse {
    /// `store_id`.
    #[serde(rename = "store_id")]
    pub store_id: String,
    /// `pc_id`.
    #[serde(rename = "pc_id")]
    pub pc_id: String,
    /// `created_at`.
    #[serde(rename = "created_at")]
    pub created_at: String,
}

/// `POST /v1/service/stores/{store_id}/pcs/{pc_id}/objects` response.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BackendObjectCreateResponse {
    /// `object_id`.
    #[serde(rename = "object_id")]
    pub object_id: String,
    /// `created_at`.
    #[serde(rename = "created_at")]
    pub created_at: String,
}
