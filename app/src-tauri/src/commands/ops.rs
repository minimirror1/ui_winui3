//! Operating Hours sync (Phase 9k) — port of `OperatingHoursSyncPage`'s server/device/compare
//! commands: `OperatingHoursSource` (server load/push + cache fallback),
//! `OperatingHoursDeviceSyncService` (batch device write), `SerialService.{Get,Set}
//! OperatingHoursAsync`, and the diffing half of `OperatingHoursSyncViewModel`
//! (`BuildScheduleFromServerDays`, `ComputeIsDiff`, `BuildCompareResult`).
//!
//! **No dedicated `acc_xbee::SerialService` method for GET/SET_OPERATE_TIME** — same reasoning as
//! `commands/files.rs`'s GET_FILE/SAVE_FILE/VERIFY_FILE: the packet is built here with
//! `acc_protocol::serializer::encode_*` and parsed here with `acc_protocol::deserializer::parse_*`
//! / `acc_protocol::firmware::try_ok_payload`; `SerialService::send_binary_query` is the only
//! transport primitive needed.
//!
//! **R6 — checksum asymmetry, do not "fix".** [`schedule_for_device_push`] always computes the
//! checksum with `timezone = None, modified_at = None` (`BuildScheduleFromServerDays` in C#),
//! while the schedule `ops_load_from_server`/`ops_push_to_server` return
//! (`acc_backend::operating_hours::schedule_from_store_detail`) uses the store's real timezone/
//! modified-at. The two checksums differ whenever the store has either — device verification
//! intentionally uses the null-metadata one. See `docs/migration-plan.md` R6 and
//! `acc-backend/src/operating_hours.rs`'s pin tests.
//!
//! **Device schedules are read from `Setting/MT_SC.TXT`, not with GET_OPERATE_TIME.** The firmware
//! answers the first GET_OPERATE_TIME after a boot with an error, so the Operating Hours page's
//! reads and compares go through [`device_read_schedule_file`]/`commands::schedule_file`.
//! [`device_get_operating_hours`] stays for diagnostics only.
//!
//! **A weekly schedule is sent only by the operator.** [`ops_send_to_device`] and
//! [`ops_send_to_device_range`] are called only from the Operating Hours page's send buttons — no
//! startup hook or timer sends the server schedule. The one background writer is the date-override
//! worker, which calls [`send_one_device`] through `commands::date_override::job::send_week` to
//! apply or restore an override the operator registered, and records every send. `acc-backend`'s
//! `tests/no_auto_operating_hours_send.rs` guards that with text scans of the sources, not a call
//! graph: which files may build a SET_OPERATE_TIME packet or name this
//! module, which functions in this file may call the send path, where the app starts tasks,
//! timers and listeners, and which commands are registered. The scans do not see every route (a
//! macro, an `include!`d file), so review a change to the send path as well.
//!
//! **Diff detection is minute-based**, not a string round trip: both the device panel's per-day
//! highlight and the compare dialog's diff fields come from
//! `acc_protocol::operating_hours::compare`, which compares `OperatingHoursDay`'s typed
//! `open_minutes`/`close_minutes`/`is_closed()` directly, with a missing device day as a diff
//! (audit I8). `MT_SC.TXT` holds no UTC offset, so a compare no longer judges one.

use crate::oplog::{self, OpActor, OpAction, OpEntry};
use std::sync::atomic::Ordering;

use acc_backend::dto::BackendStoreUpdateRequest;
use acc_backend::operating_hours::{operate_times_from_days, schedule_from_store_detail};
use acc_core::ops_cache;
use acc_core::timezone;
use acc_protocol::deserializer::{parse_operating_hours_payload, parse_set_operate_time_response};
use acc_protocol::firmware;
use acc_protocol::mt_sc::{ScheduleFile, ScheduleReadError};
use acc_protocol::operating_hours::compare::{compare_device_days, CompareStatus};
use acc_protocol::operating_hours::{
    is_complete_week, validate_days, OperatingHoursDay, OperatingHoursDeviceSchedule,
    OperatingHoursSchedule,
};
use acc_protocol::serializer::{encode_get_operate_time, encode_set_operate_time};
use acc_protocol::{BinaryCommand, HOST_ID};
use acc_xbee::{SerialError, SerialService, SystemClock};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, State};
use ts_rs::TS;

use crate::commands::backend::catalog_client;
use crate::commands::date_override;
use crate::commands::device::{live_service, ping_time_inputs, AnyLink, LiveService};
use crate::commands::schedule_file::read_schedule_file;
use crate::commands::serial::note_link_error;
use crate::commands::unicast_target;
use crate::events::OPS_BATCH_PROGRESS;
use crate::state::AppState;

// ── DTOs ────────────────────────────────────────────────────────────────

/// One day's window — `OperatingHoursDay`, minutes from midnight. Closed is `0`/`0`, same as the
/// wire and the cache; a UI "휴무" toggle sends that pair rather than a separate flag.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/OperatingHoursDayDto.ts")]
pub struct OperatingHoursDayDto {
    pub day_of_week: String,
    pub open_minutes: u16,
    pub close_minutes: u16,
}

impl From<&OperatingHoursDayDto> for OperatingHoursDay {
    fn from(dto: &OperatingHoursDayDto) -> Self {
        OperatingHoursDay::new(dto.day_of_week.clone(), dto.open_minutes, dto.close_minutes)
    }
}

impl From<&OperatingHoursDay> for OperatingHoursDayDto {
    fn from(day: &OperatingHoursDay) -> Self {
        Self {
            day_of_week: day.day_of_week.clone(),
            open_minutes: day.open_minutes,
            close_minutes: day.close_minutes,
        }
    }
}

/// `OperatingHoursSchedule` as the server/cache hold it — checksum included, computed from the
/// *real* timezone/modified-at (see the module doc's R6 note).
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/OperatingHoursScheduleDto.ts")]
pub struct OperatingHoursScheduleDto {
    pub store_id: String,
    pub store_name: Option<String>,
    pub timezone: Option<String>,
    pub modified_at: Option<String>,
    pub days: Vec<OperatingHoursDayDto>,
    pub checksum: u32,
}

impl From<&OperatingHoursSchedule> for OperatingHoursScheduleDto {
    fn from(schedule: &OperatingHoursSchedule) -> Self {
        Self {
            store_id: schedule.store_id.clone(),
            store_name: schedule.store_name.clone(),
            timezone: schedule.timezone.clone(),
            modified_at: schedule.modified_at.clone(),
            days: schedule
                .days
                .iter()
                .map(OperatingHoursDayDto::from)
                .collect(),
            checksum: schedule.checksum,
        }
    }
}

/// `OperatingHoursSourceResult` — `ops_load_from_server`/`ops_push_to_server`'s shared shape.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/OperatingHoursLoadResultDto.ts")]
pub struct OperatingHoursLoadResultDto {
    pub success: bool,
    pub from_cache: bool,
    pub message: String,
    /// Stable, UI-facing reason for `success == false`; `None` when `message` is already the
    /// server's/transport's own text.
    pub code: Option<String>,
    pub schedule: Option<OperatingHoursScheduleDto>,
}

/// `OperatingHoursDeviceSchedule` — what GET_OPERATE_TIME reports.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/OperatingHoursDeviceScheduleDto.ts")]
pub struct OperatingHoursDeviceScheduleDto {
    pub timezone_offset_minutes: i32,
    pub checksum: u32,
    pub days: Vec<OperatingHoursDayDto>,
}

impl From<&OperatingHoursDeviceSchedule> for OperatingHoursDeviceScheduleDto {
    fn from(schedule: &OperatingHoursDeviceSchedule) -> Self {
        Self {
            timezone_offset_minutes: schedule.timezone_offset_minutes,
            checksum: schedule.checksum,
            days: schedule
                .days
                .iter()
                .map(OperatingHoursDayDto::from)
                .collect(),
        }
    }
}

/// `OperatingHoursDeviceReadResult` — `device_get_operating_hours`'s result.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/OperatingHoursDeviceReadDto.ts")]
pub struct OperatingHoursDeviceReadDto {
    pub success: bool,
    pub schedule: Option<OperatingHoursDeviceScheduleDto>,
    pub message: String,
}

/// `device_read_schedule_file`'s result — the week stored in the device's `Setting/MT_SC.TXT`.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/DeviceScheduleFileDto.ts")]
pub struct DeviceScheduleFileDto {
    /// `false` for no response, a device error, a truncated file or an unreadable one.
    pub success: bool,
    /// Monday first, closed as 0/0. Empty when the read failed or nothing is stored yet; an open
    /// line whose two times are equal is left out.
    pub days: Vec<OperatingHoursDayDto>,
    pub message: String,
}

/// `OperatingHoursDeviceWriteResult` — one device's SET_OPERATE_TIME outcome.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/OperatingHoursWriteResultDto.ts")]
pub struct OperatingHoursWriteResultDto {
    pub device_id: i32,
    pub success: bool,
    pub checksum: u32,
    pub message: String,
}

/// One day of a compare row. `has_device_data` is `false` when the whole device read failed
/// (`status == "error"`) or the device reported no entry for this day (`diff_fields ==
/// ["missing"]`) — the device fields are `0`/`false` placeholders in that case, same as the WinUI
/// dialog showing `"—"` instead of a real value.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/OperatingHoursCompareDayDto.ts")]
pub struct OperatingHoursCompareDayDto {
    pub day_of_week: String,
    pub has_device_data: bool,
    pub server_open_minutes: u16,
    pub server_close_minutes: u16,
    pub server_is_closed: bool,
    pub device_open_minutes: u16,
    pub device_close_minutes: u16,
    pub device_is_closed: bool,
    pub is_diff: bool,
    /// Stable tokens for i18n lookup: `"closed"` (open/closed flag differs), `"open"` (open time
    /// differs), `"close"` (close time differs) — `OpsCompareDayDiff.DiffFields`'s 휴무여부/오픈/마감 —
    /// and `"missing"` (the device has no entry for this day).
    pub diff_fields: Vec<String>,
}

/// `OpsCompareDeviceResultVm` — one device's compare outcome. `status` is `"match"`, `"diff"` or
/// `"error"` (`DeviceCompareStatus`).
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/OperatingHoursCompareResultDto.ts")]
pub struct OperatingHoursCompareResultDto {
    pub device_id: i32,
    pub status: String,
    pub days: Vec<OperatingHoursCompareDayDto>,
    pub message: String,
    /// Always `None` since compares read `MT_SC.TXT`, which holds no UTC offset. The three offset
    /// fields stay so the compare dialog's shape does not change.
    pub device_timezone_offset_minutes: Option<i32>,
    /// Always `None`, as above.
    pub expected_timezone_offset_minutes: Option<i32>,
    /// Always `false`, as above.
    pub timezone_offset_mismatch: bool,
}

/// `OperatingHoursSyncViewModel`'s `BatchDone`/`BatchTotal`/`BatchProgressValue` — one event per
/// device written. `progress` travels pre-computed, same as `ScanProgressPayload` does for the
/// scan dialog (`commands/device.rs`).
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/OpsBatchProgressPayload.ts")]
pub struct OpsBatchProgressPayload {
    pub done: i32,
    pub total: i32,
    pub progress: f64,
}

// ── server load / push ─────────────────────────────────────────────────

/// `OperatingHoursSource.LoadAsync` — store detail, falling back to the local cache on any
/// failure (missing store id, transport error, non-success response, empty `operate_times`, or a
/// malformed `"HH:mm"` the server sent). A successful server load also refreshes the cache, same
/// as C#'s `_cache.SaveAsync` after a good read.
///
/// Loading never writes to a device: the schedule only reaches one through
/// [`ops_send_to_device`]/[`ops_send_to_device_range`], which the operator presses by hand.
#[tauri::command]
pub async fn ops_load_from_server(
    state: State<'_, AppState>,
) -> Result<OperatingHoursLoadResultDto, String> {
    Ok(load_from_server_or_cache(&state).await)
}

/// `OperatingHoursSource.SaveAsync` — read-modify-write: re-fetch the store detail for every field
/// except `operate_times`, PUT the edited days back, then re-load so the UI shows the canonical
/// server state (real checksum/timezone/modified-at) rather than the locally-built one.
///
/// Days that fail [`validate_days`] (overnight, equal open/close, past 23:59) are refused before
/// any request goes out, with the `"invalid_days"` code and the days named in `message`.
#[tauri::command]
pub async fn ops_push_to_server(
    state: State<'_, AppState>,
    days: Vec<OperatingHoursDayDto>,
) -> Result<OperatingHoursLoadResultDto, String> {
    oplog::track(
        &state,
        OpActor::Desktop,
        ops_push_to_server_inner(state.clone(), days),
        |r| OpEntry::bare(OpAction::OpsServerSave, &[]).outcome(oplog::outcome(r, |dto| {
            oplog::failed_if(!dto.success, dto.code.as_deref().unwrap_or("failed"), &dto.message)
        })),
    )
    .await
}

/// [`ops_push_to_server`]'s body, without the history entry.
async fn ops_push_to_server_inner(
    state: State<'_, AppState>,
    days: Vec<OperatingHoursDayDto>,
) -> Result<OperatingHoursLoadResultDto, String> {
    let result = push_to_server(&state, days).await;
    if let Ok(answer) = &result {
        crate::lan_web::pc_admin(&state, "scheduleSave", None, answer.success);
    }
    result
}

/// [`ops_push_to_server`]'s body; the LAN web's 「서버에 저장」 runs it too. Writes the server only.
pub(crate) async fn push_to_server(
    state: &AppState,
    days: Vec<OperatingHoursDayDto>,
) -> Result<OperatingHoursLoadResultDto, String> {
    let days: Vec<OperatingHoursDay> = days.iter().map(OperatingHoursDay::from).collect();
    if let Err(message) = validate_days(&days) {
        return Ok(failure_with_code("invalid_days", message));
    }

    let store_id = {
        let settings = state
            .backend_settings
            .lock()
            .expect("backend settings mutex poisoned");
        settings.store_id.clone()
    };
    if store_id.trim().is_empty() {
        return Ok(failure_with_code(
            "store_not_selected",
            "Backend store id is not selected.".to_owned(),
        ));
    }

    let client = catalog_client(state)?;

    let detail = match client.get_store_detail(&store_id).await.into_data() {
        Ok(detail) => detail,
        Err(message) => return Ok(failure_result(message)),
    };

    let request = BackendStoreUpdateRequest {
        store_name: detail.store_name,
        country_code: detail.country_code,
        address: detail.address,
        latitude: detail.latitude,
        longitude: detail.longitude,
        timezone: detail.timezone,
        operate_times: Some(operate_times_from_days(&days)),
    };

    let update_result = client.update_store(&store_id, &request).await;
    if !update_result.success {
        return Ok(failure_result(update_result.message));
    }

    Ok(load_from_server_or_cache(state).await)
}

/// `ops_load_from_server`'s body (server, else this store's cache); the LAN web reads it too.
pub(crate) async fn load_from_server_or_cache(state: &AppState) -> OperatingHoursLoadResultDto {
    let store_id = {
        let settings = state
            .backend_settings
            .lock()
            .expect("backend settings mutex poisoned");
        settings.store_id.clone()
    };
    if store_id.trim().is_empty() {
        return failure_with_code(
            "store_not_selected",
            "Backend store id is not selected.".to_owned(),
        );
    }

    let client = match catalog_client(state) {
        Ok(client) => client,
        Err(message) => return load_cache_or_failure(state, &store_id, message),
    };

    let detail = match client.get_store_detail(&store_id).await.into_data() {
        Ok(detail) => detail,
        Err(message) => return load_cache_or_failure(state, &store_id, message),
    };
    let has_operate_times = detail
        .operate_times
        .as_ref()
        .is_some_and(|times| !times.is_empty());
    if !has_operate_times {
        return load_cache_or_failure(
            state,
            &store_id,
            "Backend store detail does not contain operate_times.".to_owned(),
        );
    }

    match schedule_from_store_detail(&detail) {
        Ok(schedule) => {
            // Best-effort: a cache write failure should not turn a good server read into a
            // reported failure, matching `_cache.SaveAsync` being fire-and-forget here.
            let _ = ops_cache::save_for_store(
                &state.operating_hours_cache_file,
                &store_id,
                &schedule,
            );
            OperatingHoursLoadResultDto {
                success: true,
                from_cache: false,
                message: "Loaded operating hours from server.".to_owned(),
                code: None,
                schedule: Some(OperatingHoursScheduleDto::from(&schedule)),
            }
        }
        Err(message) => load_cache_or_failure(state, &store_id, message),
    }
}

/// Falls back to the cached schedule only when it belongs to `store_id`, the configured store the
/// request was made for; another store's cache is reported as the original failure.
fn load_cache_or_failure(
    state: &AppState,
    store_id: &str,
    message: String,
) -> OperatingHoursLoadResultDto {
    match ops_cache::load_for_store(&state.operating_hours_cache_file, store_id) {
        Some(schedule) => OperatingHoursLoadResultDto {
            success: true,
            from_cache: true,
            message: "Loaded operating hours from local cache.".to_owned(),
            code: None,
            schedule: Some(OperatingHoursScheduleDto::from(&schedule)),
        },
        None => failure_result(message),
    }
}

fn failure_result(message: String) -> OperatingHoursLoadResultDto {
    OperatingHoursLoadResultDto {
        success: false,
        from_cache: false,
        message,
        code: None,
        schedule: None,
    }
}

fn failure_with_code(code: &str, message: String) -> OperatingHoursLoadResultDto {
    OperatingHoursLoadResultDto {
        success: false,
        from_cache: false,
        message,
        code: Some(code.to_owned()),
        schedule: None,
    }
}

// ── device write ────────────────────────────────────────────────────────

/// What [`ops_send_to_device`]/[`ops_send_to_device_range`] answer when `days` is not a full week.
/// `src/ipc/invoke.ts` maps this exact text to its i18n key — change the two together.
const INCOMPLETE_WEEK_ERROR: &str = "Operating hours must cover all seven days.";

/// `OperatingHoursSyncViewModel.BuildScheduleFromServerDays` — **R6**: checksum from `days` alone,
/// timezone/modified-at always `None`. `store_id` is not part of the wire payload, so an empty one
/// is harmless here.
///
/// **Refuses anything but the seven days.** The payload always declares seven, so an empty or short
/// list would reach the device with zero-filled slots — a schedule nobody wrote. The Operating
/// Hours page only ever sends the days of a schedule it loaded (`operatingHoursStore`); this holds
/// the same line on the host side, and nothing here pads a gap with a default of its own.
///
/// **Refuses a day that is not a valid window** ([`validate_days`]: overnight, equal open/close on
/// an open day, or past 23:59), naming the days; a closed day (00:00–00:00) is fine.
fn schedule_for_device_push(
    days: &[OperatingHoursDayDto],
) -> Result<OperatingHoursSchedule, String> {
    let days: Vec<OperatingHoursDay> = days.iter().map(OperatingHoursDay::from).collect();
    if !is_complete_week(&days) {
        return Err(INCOMPLETE_WEEK_ERROR.to_owned());
    }
    validate_days(&days)?;
    let checksum = OperatingHoursSchedule::compute_checksum(None, None, &days);
    Ok(OperatingHoursSchedule {
        store_id: String::new(),
        store_name: None,
        timezone: None,
        modified_at: None,
        days,
        checksum,
    })
}

/// `SerialService.GetCurrentUtcOffsetMinutes` — `AppSettings::ping_time_zone_id` is resolved as
/// any IANA id (not only the ten catalog zones, so a store region such as `Asia/Singapore` keeps
/// its own offset) and the SNTP-corrected clock supplies "now".
///
/// Those are the same inputs the PING time payload reads, through the same [`ping_time_inputs`]
/// snapshot — see `commands::device::ping_time_source`. (Until Phase 25 they were only *meant* to
/// agree: the service builder sent PING with no time payload at all, so this was the only offset
/// that ever reached a device.)
pub(crate) fn current_utc_offset_minutes(state: &AppState) -> i32 {
    let time_zone_id = ping_time_inputs(&state.settings).time_zone_id;
    timezone::zone_offset_minutes(Some(&time_zone_id), state.time.utc_now())
}

/// `OperatingHoursDeviceSyncService.SyncRangeAsync`'s single-device call —
/// `SerialService.SetOperatingHoursAsync`.
#[tauri::command]
pub async fn ops_send_to_device(
    state: State<'_, AppState>,
    device_id: i32,
    days: Vec<OperatingHoursDayDto>,
) -> Result<OperatingHoursWriteResultDto, String> {
    oplog::track(
        &state,
        OpActor::Desktop,
        ops_send_to_device_inner(state.clone(), device_id, days),
        |r| OpEntry::operating_hours(OpAction::OpsSend, &oplog::target(device_id)).outcome(oplog::outcome(r, |sent| {
            oplog::failed_if(!sent.success, "send_failed", &sent.message)
        })),
    )
    .await
}

/// [`ops_send_to_device`]'s body, without the history entry.
async fn ops_send_to_device_inner(
    state: State<'_, AppState>,
    device_id: i32,
    days: Vec<OperatingHoursDayDto>,
) -> Result<OperatingHoursWriteResultDto, String> {
    let schedule = schedule_for_device_push(&days)?;
    let target = unicast_target(device_id)?;
    let mut service = live_service(&state).await?;

    let timezone_offset_minutes = current_utc_offset_minutes(&state);

    let result = send_one_device(&mut service, target, &schedule, timezone_offset_minutes)
        .await
        .unwrap_or_else(|err| failed_write(target, note_link_error(&state, &mut service, &err)));
    if result.success {
        date_override::note_manual_send(&state, target, &schedule);
    }
    Ok(result)
}

/// `OperatingHoursDeviceSyncService.SyncRangeAsync` — sequential, inclusive, range auto-normalized
/// (min/max swap if `from > to`). One device's failure does not stop the rest, same as C#'s
/// per-iteration `try`/`catch`. The port is borrowed per device ([`RangePort`]), so other
/// commands run between devices; a lost connection fails the devices left.
///
/// `BatchDone`/`BatchTotal`/`BatchProgressValue` (`OperatingHoursSyncViewModel.cs:226-238`) — one
/// [`OPS_BATCH_PROGRESS`] event per device written, so the batch dialog's progress bar moves
/// instead of sitting idle until the whole range finishes.
#[tauri::command]
pub async fn ops_send_to_device_range(
    app: AppHandle,
    state: State<'_, AppState>,
    start_device_id: i32,
    end_device_id: i32,
    days: Vec<OperatingHoursDayDto>,
) -> Result<Vec<OperatingHoursWriteResultDto>, String> {
    oplog::track(
        &state,
        OpActor::Desktop,
        ops_send_to_device_range_inner(app.clone(), state.clone(), start_device_id, end_device_id, days),
        |r| OpEntry::operating_hours(OpAction::OpsSendRange, &oplog::range(start_device_id, end_device_id))
            .outcome(oplog::outcome(r, |sent| oplog::batch(sent.iter().map(|one| one.success)))),
    )
    .await
}

/// [`ops_send_to_device_range`]'s body, without the history entry.
async fn ops_send_to_device_range_inner(
    app: AppHandle,
    state: State<'_, AppState>,
    start_device_id: i32,
    end_device_id: i32,
    days: Vec<OperatingHoursDayDto>,
) -> Result<Vec<OperatingHoursWriteResultDto>, String> {
    let schedule = schedule_for_device_push(&days)?;
    let result = send_schedule_to_device_range_reporting(
        &state,
        start_device_id,
        end_device_id,
        &schedule,
        |done, total| {
            let _ = app.emit(
                OPS_BATCH_PROGRESS,
                OpsBatchProgressPayload {
                    done,
                    total,
                    progress: if total > 0 {
                        (f64::from(done) / f64::from(total)) * 100.0
                    } else {
                        0.0
                    },
                },
            );
        },
    )
    .await;
    let all = result
        .as_ref()
        .is_ok_and(|results| results.iter().all(|r| r.success));
    crate::lan_web::pc_admin(&state, "scheduleSend", None, all);
    result
}

/// The LAN web admin's 「장치로 보내기」 (spec §3: an operator's button on the phone): the same
/// seven-day check and range send as [`ops_send_to_device_range`], progress reported per device.
pub(crate) async fn operator_range_send(
    state: &AppState,
    start_device_id: i32,
    end_device_id: i32,
    days: &[OperatingHoursDayDto],
    on_progress: impl Fn(i32, i32),
) -> Result<Vec<OperatingHoursWriteResultDto>, String> {
    let schedule = schedule_for_device_push(days)?;
    send_schedule_to_device_range_reporting(
        state,
        start_device_id,
        end_device_id,
        &schedule,
        on_progress,
    )
    .await
}

/// `OperatingHoursDeviceSyncService.SyncRangeAsync` proper, taking an already-built schedule —
/// `on_progress(done, total)` fires after each device's write, `done` being the 1-based count
/// pushed so far. It takes `&AppState` rather than Tauri's `State` so the tests below can drive it
/// without an app.
async fn send_schedule_to_device_range_reporting(
    state: &AppState,
    start_device_id: i32,
    end_device_id: i32,
    schedule: &OperatingHoursSchedule,
    on_progress: impl Fn(i32, i32),
) -> Result<Vec<OperatingHoursWriteResultDto>, String> {
    let (start, end) = unicast_range(start_device_id, end_device_id)?;
    let _batch = BatchRunning::send(state);
    let mut port = RangePort::open(state).await?;

    let timezone_offset_minutes = current_utc_offset_minutes(state);
    let total = i32::from(end) - i32::from(start) + 1;

    let batch_started = std::time::Instant::now();
    let mut results = Vec::new();
    for (step, device_id) in (start..=end).enumerate() {
        let result = match port.next().await {
            Ok(mut service) => {
                send_one_device(&mut service, device_id, schedule, timezone_offset_minutes)
                    .await
                    .unwrap_or_else(|err| {
                        failed_write(device_id, note_link_error(state, &mut service, &err))
                    })
            }
            Err(message) => failed_write(device_id, message),
        };
        if result.success {
            date_override::note_manual_send(state, device_id, schedule);
        }
        results.push(result);
        on_progress(step as i32 + 1, total);
    }

    // One summary for the range; each device's own SET_OPERATE_TIME has its line already.
    let succeeded = results.iter().filter(|result| result.success).count();
    let summary_ms = u64::try_from(batch_started.elapsed().as_millis()).unwrap_or(u64::MAX);
    if succeeded == results.len() {
        tracing::info!(
            target: "acc::comm",
            start,
            end,
            sent = results.len(),
            succeeded,
            ms = summary_ms,
            "operating hours range sent"
        );
    } else {
        tracing::warn!(
            target: "acc::comm",
            start,
            end,
            sent = results.len(),
            succeeded,
            failed = results.len() - succeeded,
            ms = summary_ms,
            "operating hours range sent with failures"
        );
    }
    Ok(results)
}

/// The port for a range send or compare, borrowed anew for each device. `AppState::live_serial`
/// is FIFO, so a Stop, power command or PING already waiting gets it before the next device.
struct RangePort<'a> {
    state: &'a AppState,
    /// The borrow the range opened with, until its first device takes it.
    opened: Option<LiveService<'a>>,
    stops: u64,
    /// Why a later borrow failed. The range does not touch the port again after that.
    lost: Option<String>,
}

impl<'a> RangePort<'a> {
    /// Without a connection to start with, the whole command fails.
    async fn open(state: &'a AppState) -> Result<Self, String> {
        // Read before waiting for the port, as `device::scan` does.
        let stops = state.lan_commands.stops();
        let opened = Some(live_service(state).await?);
        Ok(Self {
            state,
            opened,
            stops,
            lost: None,
        })
    }

    /// The port for the next device; drop it when that device is done.
    async fn next(&mut self) -> Result<LiveService<'a>, String> {
        if let Some(message) = &self.lost {
            return Err(message.clone());
        }
        let service = match self.opened.take() {
            Some(service) => service,
            None => live_service(self.state)
                .await
                .inspect_err(|message| self.lost = Some(message.clone()))?,
        };
        // Logged only: a Stop takes its turn on the port but does not cancel the range.
        let stops = self.state.lan_commands.stops();
        if stops != self.stops {
            self.stops = stops;
            tracing::info!(
                target: "acc::comm",
                "stop or power command during an operating hours range; the range continues"
            );
        }
        Ok(service)
    }
}

/// Holds the date-override worker back while a range is running, however it ends. Counted, because
/// the PC and the LAN web can each run one at once, taking turns on the port.
struct BatchRunning<'a> {
    state: &'a AppState,
    sends: bool,
}

impl<'a> BatchRunning<'a> {
    fn send(state: &'a AppState) -> Self {
        Self::hold(state, true)
    }

    fn compare(state: &'a AppState) -> Self {
        Self::hold(state, false)
    }

    fn hold(state: &'a AppState, sends: bool) -> Self {
        state.ops_batch_running.fetch_add(1, Ordering::SeqCst);
        Self { state, sends }
    }
}

impl Drop for BatchRunning<'_> {
    fn drop(&mut self) {
        self.state.ops_batch_running.fetch_sub(1, Ordering::SeqCst);
        if self.sends {
            date_override::after_manual_batch(self.state);
        }
    }
}

/// The result of a device whose write never got an answer to judge.
fn failed_write(device_id: u8, message: String) -> OperatingHoursWriteResultDto {
    OperatingHoursWriteResultDto {
        device_id: i32::from(device_id),
        success: false,
        checksum: 0,
        message,
    }
}

/// One SET_OPERATE_TIME and its checksum echo. Besides the two send commands, only
/// `commands::date_override::job::send_week` calls it.
///
/// `Err` is the port's own failure, for the caller that holds the port to report
/// (`note_link_error`).
pub(crate) async fn send_one_device(
    service: &mut SerialService<AnyLink, SystemClock>,
    device_id: u8,
    schedule: &OperatingHoursSchedule,
    timezone_offset_minutes: i32,
) -> Result<OperatingHoursWriteResultDto, SerialError> {
    let packet =
        match encode_set_operate_time(HOST_ID, device_id, schedule, timezone_offset_minutes) {
            Ok(packet) => packet,
            Err(err) => return Ok(failed_write(device_id, err.to_string())),
        };

    let response = service
        .send_binary_query(device_id, BinaryCommand::SetOperateTime, &packet)
        .await?;
    let outcome = firmware::try_ok_payload(response.as_deref());

    Ok(match outcome {
        Ok(payload) => {
            let checksum = parse_set_operate_time_response(&payload);
            let success = checksum == schedule.checksum;
            OperatingHoursWriteResultDto {
                device_id: i32::from(device_id),
                success,
                checksum,
                message: if success {
                    "OK".to_owned()
                } else {
                    "Checksum mismatch.".to_owned()
                },
            }
        }
        Err(message) => failed_write(device_id, message),
    })
}

// ── device read ─────────────────────────────────────────────────────────

/// `SerialService.GetOperatingHoursAsync` — GET_OPERATE_TIME as a command, for diagnostics only:
/// the first call after a device boots always fails (firmware bug), so nothing may judge a device
/// by it. The Operating Hours page uses [`device_read_schedule_file`].
#[tauri::command]
pub async fn device_get_operating_hours(
    state: State<'_, AppState>,
    device_id: i32,
) -> Result<OperatingHoursDeviceReadDto, String> {
    let target = unicast_target(device_id)?;
    let mut service = live_service(&state).await?;

    Ok(read_one_device(&mut service, target)
        .await
        .unwrap_or_else(|err| failed_read(note_link_error(&state, &mut service, &err))))
}

/// GET_FILE on `Setting/MT_SC.TXT` — the schedule the device has stored, for the Operating Hours
/// page's re-read and the read-back after a send. Reads only.
#[tauri::command]
pub async fn device_read_schedule_file(
    state: State<'_, AppState>,
    device_id: i32,
) -> Result<DeviceScheduleFileDto, String> {
    let target = unicast_target(device_id)?;
    let mut service = live_service(&state).await?;

    let read = read_schedule_file(&mut service, target)
        .await
        .unwrap_or_else(|err| {
            Err(ScheduleReadError::transport(note_link_error(&state, &mut service, &err)))
        });
    Ok(match read {
        Ok(file) => DeviceScheduleFileDto {
            success: true,
            days: stored_days(&file)
                .iter()
                .map(OperatingHoursDayDto::from)
                .collect(),
            message: "OK".to_owned(),
        },
        Err(error) => DeviceScheduleFileDto {
            success: false,
            days: Vec::new(),
            message: error.message,
        },
    })
}

/// The file's lines as the page's day values; empty when nothing is stored.
fn stored_days(file: &ScheduleFile) -> Vec<OperatingHoursDay> {
    file.week
        .iter()
        .flatten()
        .enumerate()
        .filter_map(|(index, line)| line.to_day(index))
        .collect()
}

/// A read that produced no schedule.
fn failed_read(message: String) -> OperatingHoursDeviceReadDto {
    OperatingHoursDeviceReadDto {
        success: false,
        schedule: None,
        message,
    }
}

async fn read_one_device(
    service: &mut SerialService<AnyLink, SystemClock>,
    device_id: u8,
) -> Result<OperatingHoursDeviceReadDto, SerialError> {
    let packet = encode_get_operate_time(HOST_ID, device_id);
    let response = service
        .send_binary_query(device_id, BinaryCommand::GetOperateTime, &packet)
        .await?;
    let outcome = firmware::try_ok_payload(response.as_deref())
        .and_then(|payload| parse_operating_hours_payload(&payload).map_err(|err| err.to_string()));

    Ok(match outcome {
        Ok(schedule) => OperatingHoursDeviceReadDto {
            success: true,
            schedule: Some(OperatingHoursDeviceScheduleDto::from(&schedule)),
            message: "OK".to_owned(),
        },
        Err(message) => failed_read(message),
    })
}

// ── compare ─────────────────────────────────────────────────────────────

/// `OperatingHoursSyncViewModel.CompareCurrentDeviceAsync` — read the device's `MT_SC.TXT`, diff against `days`.
#[tauri::command]
pub async fn ops_compare_device(
    state: State<'_, AppState>,
    device_id: i32,
    days: Vec<OperatingHoursDayDto>,
) -> Result<OperatingHoursCompareResultDto, String> {
    let target = unicast_target(device_id)?;
    let mut service = live_service(&state).await?;

    let server_days: Vec<OperatingHoursDay> = days.iter().map(OperatingHoursDay::from).collect();
    Ok(compare_one_device(&mut service, target, &server_days)
        .await
        .unwrap_or_else(|err| {
            let message = note_link_error(&state, &mut service, &err);
            build_compare_error(target, &server_days, message)
        }))
}

/// `OperatingHoursSyncViewModel.CompareAllDevicesAsync` — sequential over the range, same
/// normalization as [`ops_send_to_device_range`].
#[tauri::command]
pub async fn ops_compare_device_range(
    state: State<'_, AppState>,
    start_device_id: i32,
    end_device_id: i32,
    days: Vec<OperatingHoursDayDto>,
) -> Result<Vec<OperatingHoursCompareResultDto>, String> {
    compare_range(&state, start_device_id, end_device_id, days).await
}

/// [`ops_compare_device_range`]'s body, shared with the LAN web's 「장치와 비교」. Reads only.
pub(crate) async fn compare_range(
    state: &AppState,
    start_device_id: i32,
    end_device_id: i32,
    days: Vec<OperatingHoursDayDto>,
) -> Result<Vec<OperatingHoursCompareResultDto>, String> {
    let (start, end) = unicast_range(start_device_id, end_device_id)?;
    let _batch = BatchRunning::compare(state);
    let mut port = RangePort::open(state).await?;

    let server_days: Vec<OperatingHoursDay> = days.iter().map(OperatingHoursDay::from).collect();

    let mut results = Vec::new();
    for device_id in start..=end {
        results.push(match port.next().await {
            Ok(mut service) => {
                compare_one_device(&mut service, device_id, &server_days)
                    .await
                    .unwrap_or_else(|err| {
                        let message = note_link_error(state, &mut service, &err);
                        build_compare_error(device_id, &server_days, message)
                    })
            }
            Err(message) => build_compare_error(device_id, &server_days, message),
        });
    }
    Ok(results)
}

async fn compare_one_device(
    service: &mut SerialService<AnyLink, SystemClock>,
    device_id: u8,
    server_days: &[OperatingHoursDay],
) -> Result<OperatingHoursCompareResultDto, SerialError> {
    Ok(match read_schedule_file(service, device_id).await? {
        Ok(file) => build_compare_match_or_diff(device_id, server_days, &stored_days(&file)),
        Err(error) => build_compare_error(device_id, server_days, error.message),
    })
}

fn build_compare_match_or_diff(
    device_id: u8,
    server_days: &[OperatingHoursDay],
    device_days: &[OperatingHoursDay],
) -> OperatingHoursCompareResultDto {
    let (status, days) = compare_device_days(server_days, device_days);
    let days = days
        .into_iter()
        .map(|day| OperatingHoursCompareDayDto {
            day_of_week: day.day_of_week,
            has_device_data: day.has_device_data,
            server_open_minutes: day.server_open_minutes,
            server_close_minutes: day.server_close_minutes,
            server_is_closed: day.server_is_closed,
            device_open_minutes: day.device_open_minutes,
            device_close_minutes: day.device_close_minutes,
            device_is_closed: day.device_is_closed,
            is_diff: day.is_diff,
            diff_fields: day.diff_fields.into_iter().map(str::to_owned).collect(),
        })
        .collect();

    OperatingHoursCompareResultDto {
        device_id: i32::from(device_id),
        status: match status {
            CompareStatus::Match => "match",
            CompareStatus::Diff => "diff",
        }
        .to_owned(),
        days,
        message: "OK".to_owned(),
        device_timezone_offset_minutes: None,
        expected_timezone_offset_minutes: None,
        timezone_offset_mismatch: false,
    }
}

fn build_compare_error(
    device_id: u8,
    server_days: &[OperatingHoursDay],
    message: String,
) -> OperatingHoursCompareResultDto {
    let days = server_days
        .iter()
        .map(|server| OperatingHoursCompareDayDto {
            day_of_week: server.day_of_week.clone(),
            has_device_data: false,
            server_open_minutes: server.open_minutes,
            server_close_minutes: server.close_minutes,
            server_is_closed: server.is_closed(),
            device_open_minutes: 0,
            device_close_minutes: 0,
            device_is_closed: false,
            is_diff: false,
            diff_fields: Vec::new(),
        })
        .collect();

    OperatingHoursCompareResultDto {
        device_id: i32::from(device_id),
        status: "error".to_owned(),
        days,
        message,
        device_timezone_offset_minutes: None,
        expected_timezone_offset_minutes: None,
        timezone_offset_mismatch: false,
    }
}

// ── shared ──────────────────────────────────────────────────────────────

/// Both ends validated as unicast ids (rejected, not clipped — a range reaching 255 would
/// otherwise end on the broadcast address, and clipping to 254 would silently send to a range
/// the operator did not type), then swapped into `lo..=hi` as `SyncRangeAsync` does.
fn unicast_range(start_device_id: i32, end_device_id: i32) -> Result<(u8, u8), String> {
    let start = unicast_target(start_device_id)?;
    let end = unicast_target(end_device_id)?;
    Ok((start.min(end), start.max(end)))
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicU32, Ordering};
    use std::sync::Mutex as StdMutex;

    use acc_lan_web::host::Actor;
    use acc_protocol::operating_hours::ORDERED_DAYS;

    use super::*;
    use crate::commands::device::{motion_control, NOT_CONNECTED};

    /// A fresh, never-written-to settings directory per call, so parallel `#[tokio::test]`s do
    /// not race on the same files `AppState::new` reads.
    fn temp_state_dir() -> PathBuf {
        static COUNTER: AtomicU32 = AtomicU32::new(0);
        let id = COUNTER.fetch_add(1, Ordering::Relaxed);
        std::env::temp_dir().join(format!("acc-ops-test-{}-{id}", std::process::id()))
    }

    /// Virtual mode on, so [`live_service`] never needs a real COM port — `BinaryCommand::
    /// SetOperateTime` is fully handled by `acc_core::VirtualDeviceManager`.
    fn virtual_state() -> AppState {
        let state = AppState::new(temp_state_dir());
        state.serial.lock().expect("serial mutex poisoned").virtual_mode = true;
        state
    }

    /// The seven days the Operating Hours page sends: Monday–Sunday, 09:00–22:00.
    fn full_week() -> Vec<OperatingHoursDayDto> {
        ORDERED_DAYS
            .iter()
            .map(|day| OperatingHoursDayDto {
                day_of_week: (*day).to_owned(),
                open_minutes: 540,
                close_minutes: 1320,
            })
            .collect()
    }

    /// A device write carries the full week or nothing: an empty or short list would go out with
    /// zero-filled slots, a schedule nobody wrote, so the builder every send command goes through
    /// refuses it instead of padding the gap.
    #[test]
    fn a_device_write_refuses_an_incomplete_week() {
        let week = full_week();

        assert!(schedule_for_device_push(&week).is_ok());
        assert_eq!(
            schedule_for_device_push(&[]).unwrap_err(),
            INCOMPLETE_WEEK_ERROR
        );
        assert_eq!(
            schedule_for_device_push(&week[..5]).unwrap_err(),
            INCOMPLETE_WEEK_ERROR
        );

        let mut repeated = week.clone();
        repeated[6].day_of_week = "MON".to_owned();
        assert_eq!(
            schedule_for_device_push(&repeated).unwrap_err(),
            INCOMPLETE_WEEK_ERROR
        );
    }

    /// A full week with an overnight or out-of-range day is refused, the day named; a closed day
    /// (00:00–00:00) is not.
    #[test]
    fn a_device_write_refuses_an_invalid_day() {
        let mut week = full_week();
        week[6].open_minutes = 0;
        week[6].close_minutes = 0;
        assert!(schedule_for_device_push(&week).is_ok());

        week[1].open_minutes = 1320;
        week[1].close_minutes = 120;
        week[3].close_minutes = 1440;
        let error = schedule_for_device_push(&week).unwrap_err();
        assert!(error.ends_with("Invalid: TUE, THU"), "{error}");
    }

    /// `BatchDone`/`BatchTotal` (`OperatingHoursSyncViewModel.cs:226-238`) tick up one device at a
    /// time rather than jumping straight to the final count.
    #[tokio::test]
    async fn reporting_variant_reports_running_totals() {
        let state = virtual_state();
        let schedule = schedule_for_device_push(&full_week()).expect("a full week is sendable");
        let progress: StdMutex<Vec<(i32, i32)>> = StdMutex::new(Vec::new());

        let results = send_schedule_to_device_range_reporting(
            &state,
            1,
            3,
            &schedule,
            |done, total| {
                progress
                    .lock()
                    .expect("progress mutex poisoned")
                    .push((done, total));
            },
        )
        .await
        .expect("virtual mode never fails to borrow a service");

        assert_eq!(results.len(), 3);
        assert_eq!(
            *progress.lock().expect("progress mutex poisoned"),
            vec![(1, 3), (2, 3), (3, 3)],
        );
    }

    /// q10-c3-5: a range end of 255 (broadcast) or 0 (host) is refused before anything is sent,
    /// instead of being clamped into a SET_OPERATE_TIME frame every device would act on.
    #[tokio::test]
    async fn a_range_reaching_broadcast_or_host_is_refused_before_sending() {
        let state = virtual_state();
        let schedule = schedule_for_device_push(&full_week()).expect("a full week is sendable");

        for (start, end, bad) in [(250, 255, 255), (0, 3, 0), (1, 300, 300), (-1, 2, -1)] {
            let progress: StdMutex<Vec<(i32, i32)>> = StdMutex::new(Vec::new());
            let error = send_schedule_to_device_range_reporting(
                &state,
                start,
                end,
                &schedule,
                |done, total| {
                    progress
                        .lock()
                        .expect("progress mutex poisoned")
                        .push((done, total));
                },
            )
            .await
            .expect_err("an out-of-range end is refused");

            assert_eq!(error, format!("device id must be 1–254 (got {bad})"));
            assert!(progress.lock().expect("progress mutex poisoned").is_empty());
        }
    }

    /// Whether the date-override worker is being held off the port.
    fn worker_held(state: &AppState) -> bool {
        state.ops_batch_running.load(Ordering::SeqCst) > 0
    }

    fn real_mode(state: &AppState) {
        state
            .serial
            .lock()
            .expect("serial mutex poisoned")
            .virtual_mode = false;
    }

    /// SC-01: the range and another command both queue for the port, the range first. The other
    /// command gets it after one device, not after the whole range.
    #[tokio::test]
    async fn a_range_send_hands_the_port_to_a_waiting_command_between_devices() {
        let state = virtual_state();
        let schedule = schedule_for_device_push(&full_week()).expect("a full week is sendable");
        let done = AtomicU32::new(0);

        let port = live_service(&state).await.expect("the virtual port");
        let range = send_schedule_to_device_range_reporting(&state, 1, 3, &schedule, |step, _| {
            done.store(step as u32, Ordering::SeqCst);
        });
        let waiter = async {
            let _port = live_service(&state).await.expect("the virtual port");
            (done.load(Ordering::SeqCst), worker_held(&state))
        };
        let (results, seen, ()) = tokio::join!(range, waiter, async { drop(port) });

        assert_eq!(
            seen,
            (1, true),
            "(devices sent, worker held) when the waiter got the port"
        );
        assert_eq!(results.expect("the range completes").len(), 3);
        assert!(!worker_held(&state));
    }

    #[tokio::test]
    async fn a_range_compare_hands_the_port_to_a_waiting_command_between_devices() {
        let state = virtual_state();
        let finished = AtomicU32::new(0);

        let port = live_service(&state).await.expect("the virtual port");
        let range = async {
            let results = compare_range(&state, 1, 3, full_week()).await;
            finished.store(1, Ordering::SeqCst);
            results
        };
        let waiter = async {
            let _port = live_service(&state).await.expect("the virtual port");
            (finished.load(Ordering::SeqCst), worker_held(&state))
        };
        let (results, seen, ()) = tokio::join!(range, waiter, async { drop(port) });

        assert_eq!(
            seen,
            (0, true),
            "(range finished, worker held) when the waiter got the port"
        );
        assert_eq!(results.expect("the range completes").len(), 3);
        assert!(!worker_held(&state));
    }

    /// A Stop that comes in during a range goes out before the next device, and the range still
    /// sends to every device with the results it would have had.
    #[tokio::test]
    async fn a_stop_during_a_range_send_runs_between_devices_and_the_range_completes() {
        let state = virtual_state();
        let schedule = schedule_for_device_push(&full_week()).expect("a full week is sendable");
        let undisturbed =
            send_schedule_to_device_range_reporting(&state, 1, 3, &schedule, |_, _| {})
                .await
                .expect("the range completes");
        let done = AtomicU32::new(0);

        let port = live_service(&state).await.expect("the virtual port");
        let range = send_schedule_to_device_range_reporting(&state, 1, 3, &schedule, |step, _| {
            done.store(step as u32, Ordering::SeqCst);
        });
        // What `device_motion_ctrl` does for a Stop: count it, then send it.
        let stop = async {
            state
                .lan_commands
                .enqueue(2, &Actor::Pc, true)
                .expect("a Stop always gets a ticket");
            motion_control(&state, 2, "Stop", None)
                .await
                .expect("the Stop goes out");
            done.load(Ordering::SeqCst)
        };
        let (results, done_at_stop, ()) = tokio::join!(range, stop, async { drop(port) });

        assert_eq!(done_at_stop, 1, "devices sent when the Stop had gone out");
        assert_eq!(
            serde_json::to_value(results.expect("the range completes")).expect("serializes"),
            serde_json::to_value(undisturbed).expect("serializes"),
        );
    }

    /// The link goes away after the first device: the rest fail with that message and are not sent,
    /// even if a connection is back before the range ends.
    #[tokio::test]
    async fn a_range_send_that_loses_the_connection_fails_the_remaining_devices() {
        let state = virtual_state();
        let schedule = schedule_for_device_push(&full_week()).expect("a full week is sendable");
        let progress: StdMutex<Vec<(i32, i32)>> = StdMutex::new(Vec::new());

        let results =
            send_schedule_to_device_range_reporting(&state, 1, 4, &schedule, |done, total| {
                progress
                    .lock()
                    .expect("progress mutex poisoned")
                    .push((done, total));
                if done == 1 {
                    real_mode(&state);
                    state
                        .live_serial
                        .try_lock()
                        .expect("the port is free between devices")
                        .disconnect();
                } else if done == 2 {
                    state
                        .serial
                        .lock()
                        .expect("serial mutex poisoned")
                        .virtual_mode = true;
                }
            })
            .await
            .expect("a range that started reports every device");

        let outcomes: Vec<(i32, bool, &str)> = results
            .iter()
            .map(|r| (r.device_id, r.success, r.message.as_str()))
            .collect();
        assert_eq!(
            outcomes,
            vec![
                (1, true, "OK"),
                (2, false, NOT_CONNECTED),
                (3, false, NOT_CONNECTED),
                (4, false, NOT_CONNECTED),
            ]
        );
        assert_eq!(
            *progress.lock().expect("progress mutex poisoned"),
            vec![(1, 4), (2, 4), (3, 4), (4, 4)],
        );
        assert!(!worker_held(&state));
    }

    #[tokio::test]
    async fn a_range_compare_that_loses_the_connection_fails_the_remaining_devices() {
        let state = virtual_state();

        let port = live_service(&state).await.expect("the virtual port");
        let disconnect = async {
            let mut port = live_service(&state).await.expect("the virtual port");
            real_mode(&state);
            port.disconnect();
        };
        let (results, (), ()) = tokio::join!(
            compare_range(&state, 1, 3, full_week()),
            disconnect,
            async { drop(port) }
        );

        let results = results.expect("a range that started reports every device");
        assert_eq!(results.len(), 3);
        assert_ne!(results[0].message, NOT_CONNECTED);
        for (result, device_id) in results[1..].iter().zip([2, 3]) {
            assert_eq!(
                (
                    result.device_id,
                    result.status.as_str(),
                    result.message.as_str()
                ),
                (device_id, "error", NOT_CONNECTED),
            );
            assert_eq!(result.days.len(), 7);
        }
    }

    #[tokio::test]
    async fn a_range_started_without_a_connection_is_an_error() {
        let state = virtual_state();
        real_mode(&state);
        let schedule = schedule_for_device_push(&full_week()).expect("a full week is sendable");

        let sent =
            send_schedule_to_device_range_reporting(&state, 1, 3, &schedule, |_, _| {}).await;
        let compared = compare_range(&state, 1, 3, full_week()).await;

        assert_eq!(sent.expect_err("nothing to send over"), NOT_CONNECTED);
        assert_eq!(compared.expect_err("nothing to read over"), NOT_CONNECTED);
        assert!(!worker_held(&state));
    }

    /// The desktop and the LAN web can run ranges at once, taking turns on the port: the worker
    /// stays held off until the last one ends.
    #[tokio::test]
    async fn the_worker_stays_held_while_another_range_is_still_running() {
        let state = virtual_state();
        let schedule = schedule_for_device_push(&full_week()).expect("a full week is sendable");
        let held: StdMutex<Vec<bool>> = StdMutex::new(Vec::new());

        let port = live_service(&state).await.expect("the virtual port");
        let (compared, sent, ()) = tokio::join!(
            compare_range(&state, 1, 1, full_week()),
            send_schedule_to_device_range_reporting(&state, 1, 3, &schedule, |_, _| {
                held.lock()
                    .expect("held mutex poisoned")
                    .push(worker_held(&state));
            }),
            async { drop(port) }
        );

        compared.expect("the compare completes");
        sent.expect("the send completes");
        assert_eq!(*held.lock().expect("held mutex poisoned"), vec![true; 3]);
        assert!(!worker_held(&state));
    }

    #[test]
    fn unicast_range_swaps_a_reversed_range_and_keeps_254() {
        assert_eq!(unicast_range(254, 250), Ok((250, 254)));
        assert_eq!(unicast_range(1, 1), Ok((1, 1)));
        assert!(unicast_range(1, 255).is_err());
    }

    /// `BatchProgressValue => BatchTotal > 0 ? (double)BatchDone / BatchTotal * 100.0 : 0` —
    /// pinned on the wire shape `ops_send_to_device_range`'s emit closure builds.
    #[test]
    fn batch_progress_payload_serializes_camel_case() {
        let payload = OpsBatchProgressPayload {
            done: 2,
            total: 5,
            progress: 40.0,
        };

        let json = serde_json::to_value(&payload).expect("serializes");

        assert_eq!(json["done"], 2);
        assert_eq!(json["total"], 5);
        assert_eq!(json["progress"], 40.0);
    }
}

/// SC-07 for the operating-hours paths; see `commands::link_loss_paths` for the rest. Here because
/// only this file may name the writers.
#[cfg(test)]
mod link_loss_tests {
    use super::*;
    use crate::commands::device::NOT_CONNECTED;
    use crate::commands::link_loss_paths::tests::{
        assert_port_errors_close_the_session, assert_silence_keeps_the_session, text, Answer, Rig,
        Unplug, DEVICE,
    };

    /// One command that uses the port.
    #[derive(Debug, Clone, Copy)]
    enum Path {
        Send,
        ReadOperatingHours,
        SendRange,
        ReadScheduleFile,
        Compare,
        CompareRange,
    }

    const PATHS: [Path; 6] = [
        Path::Send,
        Path::ReadOperatingHours,
        Path::SendRange,
        Path::ReadScheduleFile,
        Path::Compare,
        Path::CompareRange,
    ];

    fn days() -> Vec<OperatingHoursDayDto> {
        acc_protocol::operating_hours::ORDERED_DAYS
            .iter()
            .map(|day| OperatingHoursDayDto {
                day_of_week: (*day).to_owned(),
                open_minutes: 540,
                close_minutes: 1320,
            })
            .collect()
    }

    fn run(path: Path, rig: &Rig) -> Answer<'_> {
        Box::pin(async move {
            match path {
                Path::Send => text(ops_send_to_device(rig.state(), DEVICE, days()).await),
                Path::ReadOperatingHours => {
                    text(device_get_operating_hours(rig.state(), DEVICE).await)
                }
                Path::SendRange => text(
                    operator_range_send(&rig.state(), DEVICE, DEVICE, &days(), |_, _| {}).await,
                ),
                Path::ReadScheduleFile => {
                    text(device_read_schedule_file(rig.state(), DEVICE).await)
                }
                Path::Compare => text(ops_compare_device(rig.state(), DEVICE, days()).await),
                Path::CompareRange => {
                    text(compare_range(&rig.state(), DEVICE, DEVICE, days()).await)
                }
            }
        })
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_port_error_on_any_path_closes_the_session() {
        assert_port_errors_close_the_session(&PATHS, run).await;
    }

    #[test]
    fn a_silent_device_on_any_path_keeps_the_session() {
        assert_silence_keeps_the_session(&PATHS, run);
    }

    /// SC-01: the holder of the failing device's turn reports the loss, and the devices left
    /// answer "not connected" without touching the port.
    #[tokio::test(flavor = "multi_thread")]
    async fn a_port_error_during_a_range_send_fails_the_remaining_devices_as_not_connected() {
        let mut rig = Rig::new(Unplug::Now).await;

        let results = operator_range_send(&rig.state(), 1, 3, &days(), |_, _| {})
            .await
            .expect("a range that started reports every device");

        let outcomes: Vec<(i32, bool, &str)> = results
            .iter()
            .map(|r| (r.device_id, r.success, r.message.as_str()))
            .collect();
        assert_eq!(
            outcomes,
            vec![
                (1, false, "serial read failed: peer gone"),
                (2, false, NOT_CONNECTED),
                (3, false, NOT_CONNECTED),
            ]
        );
        assert!(rig.link_was_lost().await);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_port_error_during_a_range_compare_fails_the_remaining_devices_as_not_connected() {
        let mut rig = Rig::new(Unplug::Now).await;

        let results = compare_range(&rig.state(), 1, 3, days())
            .await
            .expect("a range that started reports every device");

        let messages: Vec<&str> = results.iter().map(|r| r.message.as_str()).collect();
        assert_eq!(
            messages,
            vec![
                "serial read failed: peer gone",
                NOT_CONNECTED,
                NOT_CONNECTED
            ]
        );
        assert!(rig.link_was_lost().await);
    }
}
