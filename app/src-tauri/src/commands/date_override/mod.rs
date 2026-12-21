//! 「날짜별 예외」 — the commands behind the date-override screens, and the hooks that tell the engine
//! what the rest of the app did.
//!
//! The engine is not here: `acc_core::date_override` decides what each device should hold and
//! `acc_backend::date_override` drives it, both tested without a COM port (this crate cannot be
//! compiled on a host without the GUI system libraries). This module holds the adapters:
//! [`scheduler`] gives the worker the app's clock, device list and link, and [`job`] is the one
//! place outside `commands::ops` that sends SET_OPERATE_TIME.
//!
//! **No command here writes to a device.** Each changes the book and asks for a pass
//! (`request_reconcile`); the worker does the rest. `acc-backend`'s
//! `tests/no_auto_operating_hours_send.rs` pins that.
//!
//! Virtual mode stays outside: a simulated device's schedule must never become the weekly baseline
//! of the real device with the same id, so the worker treats it as "not connected" and the hooks
//! ignore it.

pub mod job;
pub mod scheduler;

use crate::oplog::{self, OpActor, OpAction, OpEntry, OpOutcome};
use acc_core::date_override::audit::{Moment, HISTORY_LIMIT};
use acc_core::date_override::triggers::{EDIT_DEBOUNCE_SECONDS, MANUAL_SEND_DELAY_SECONDS};
use acc_core::date_override::{
    week_from_days, ConflictChoice, DateOverrideInput, DateOverrideSnapshot, MutationError,
    Trigger, Week,
};
use acc_core::saved_devices;
use acc_protocol::operating_hours::OperatingHoursSchedule;
use acc_protocol::parse_unicast_device_id;
use serde::Serialize;
use tauri::{AppHandle, Emitter, State};

use crate::commands::device::ping_time_inputs;
use crate::commands::unicast_target;
use crate::events::DATE_OVERRIDE_STATE;
use crate::state::AppState;

/// What an edit answers. A refusal is a normal answer with a code, not an `Err`: the dialog shows it
/// next to the field.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DateOverrideEditDto {
    /// The override that was added or changed.
    pub id: Option<String>,
    pub error: Option<MutationError>,
}

/// What the history records of an edit's answer: ok, or the code the dialog shows next to the field.
fn edit_outcome(error: &Option<MutationError>) -> OpOutcome {
    let Some(error) = error else {
        return OpOutcome::Ok;
    };
    let code = serde_json::to_value(error)
        .ok()
        .and_then(|value| value["code"].as_str().map(str::to_owned))
        .unwrap_or_else(|| "failed".to_owned());
    OpOutcome::error(code, "The date-override edit was refused.")
}

// ── commands ────────────────────────────────────────────────────────────

/// Everything the screens draw; the same payload as `DATE_OVERRIDE_STATE`.
#[tauri::command]
pub fn date_override_list(state: State<AppState>) -> DateOverrideSnapshot {
    snapshot(&state)
}

/// The newest audit entries, newest first, as they stand in `date-override-audit.jsonl`.
#[tauri::command]
pub async fn date_override_get_audit(
    state: State<'_, AppState>,
) -> Result<Vec<serde_json::Value>, String> {
    Ok(state.date_overrides.audit().recent(HISTORY_LIMIT))
}

#[tauri::command]
pub fn date_override_upsert(
    app: AppHandle,
    state: State<AppState>,
    input: DateOverrideInput,
) -> DateOverrideEditDto {
    oplog::track_sync(
        &state,
        OpActor::Desktop,
        || date_override_upsert_inner(app.clone(), state.clone(), input),
        |dto| oplog::date_override_entry(OpAction::DateOverrideUpsert, dto.id.as_deref()).outcome(edit_outcome(&dto.error)),
    )
}

/// [`date_override_upsert`]'s body, without the history entry.
fn date_override_upsert_inner(
    app: AppHandle,
    state: State<AppState>,
    input: DateOverrideInput,
) -> DateOverrideEditDto {
    let result = state
        .date_overrides
        .book()
        .upsert(input, &moment(&state), &operator());
    edited(&app, &state, result)
}

#[tauri::command]
pub fn date_override_delete(
    app: AppHandle,
    state: State<AppState>,
    id: String,
) -> DateOverrideEditDto {
    let log_id = id.clone();
    oplog::track_sync(
        &state,
        OpActor::Desktop,
        || date_override_delete_inner(app.clone(), state.clone(), id),
        |dto| OpEntry::date_override(OpAction::DateOverrideDelete, &log_id).outcome(edit_outcome(&dto.error)),
    )
}

/// [`date_override_delete`]'s body, without the history entry.
fn date_override_delete_inner(
    app: AppHandle,
    state: State<AppState>,
    id: String,
) -> DateOverrideEditDto {
    let result = state
        .date_overrides
        .book()
        .delete(&id, &moment(&state), &operator());
    edited(&app, &state, result.map(|()| id))
}

#[tauri::command]
pub fn date_override_set_enabled(
    app: AppHandle,
    state: State<AppState>,
    id: String,
    enabled: bool,
) -> DateOverrideEditDto {
    let log_id = id.clone();
    oplog::track_sync(
        &state,
        OpActor::Desktop,
        || date_override_set_enabled_inner(app.clone(), state.clone(), id, enabled),
        |dto| OpEntry::date_override(OpAction::DateOverrideEnable, &log_id).outcome(edit_outcome(&dto.error)),
    )
}

/// [`date_override_set_enabled`]'s body, without the history entry.
fn date_override_set_enabled_inner(
    app: AppHandle,
    state: State<AppState>,
    id: String,
    enabled: bool,
) -> DateOverrideEditDto {
    let result =
        state
            .date_overrides
            .book()
            .set_enabled(&id, enabled, &moment(&state), &operator());
    edited(&app, &state, result.map(|()| id))
}

/// 「다시 포함」 — undoes the exclusion a manual weekly send made.
#[tauri::command]
pub fn date_override_reinclude_device(
    app: AppHandle,
    state: State<AppState>,
    id: String,
    device_id: i32,
) -> Result<DateOverrideEditDto, String> {
    let log_id = id.clone();
    oplog::track_sync(
        &state,
        OpActor::Desktop,
        || date_override_reinclude_device_inner(app.clone(), state.clone(), id, device_id),
        |r| OpEntry::date_override(OpAction::DateOverrideReinclude, &log_id)
            .outcome(oplog::outcome(r, |dto| edit_outcome(&dto.error))),
    )
}

/// [`date_override_reinclude_device`]'s body, without the history entry.
fn date_override_reinclude_device_inner(
    app: AppHandle,
    state: State<AppState>,
    id: String,
    device_id: i32,
) -> Result<DateOverrideEditDto, String> {
    let target = unicast_target(device_id)?;
    let result =
        state
            .date_overrides
            .book()
            .reinclude_device(&id, target, &moment(&state), &operator());
    Ok(edited(&app, &state, result.map(|()| id)))
}

/// 「실패 장치만 재시도」 — the devices that were queued again. Verified ones are never sent again.
#[tauri::command]
pub fn date_override_retry_failed(app: AppHandle, state: State<AppState>) -> Vec<u8> {
    oplog::track_sync(
        &state,
        OpActor::Desktop,
        || date_override_retry_failed_inner(app.clone(), state.clone()),
        |devices| OpEntry::bare(OpAction::DateOverrideRetry, devices),
    )
}

/// [`date_override_retry_failed`]'s body, without the history entry.
fn date_override_retry_failed_inner(app: AppHandle, state: State<AppState>) -> Vec<u8> {
    let devices = state
        .date_overrides
        .book()
        .retry_failed(&moment(&state), &operator());
    state.date_overrides.wake();
    emit_state(&app, &state);
    devices
}

/// 「다시 전송」 — `false` when the device has no failed job.
#[tauri::command]
pub fn date_override_retry_device(
    app: AppHandle,
    state: State<AppState>,
    device_id: i32,
) -> Result<bool, String> {
    oplog::track_sync(
        &state,
        OpActor::Desktop,
        || date_override_retry_device_inner(app.clone(), state.clone(), device_id),
        |r| OpEntry::bare(OpAction::DateOverrideRetry, &oplog::target(device_id)).outcome(oplog::plain(r)),
    )
}

/// [`date_override_retry_device`]'s body, without the history entry.
fn date_override_retry_device_inner(
    app: AppHandle,
    state: State<AppState>,
    device_id: i32,
) -> Result<bool, String> {
    let target = unicast_target(device_id)?;
    let queued = state
        .date_overrides
        .book()
        .retry_device(target, &moment(&state), &operator());
    state.date_overrides.wake();
    emit_state(&app, &state);
    Ok(queued)
}

/// 「지금 다시 확인」 — reads every device an override touches, then sends only what is off.
#[tauri::command]
pub fn date_override_reconcile_now(state: State<AppState>) {
    oplog::track_sync(
        &state,
        OpActor::Desktop,
        || date_override_reconcile_now_inner(state.clone()),
        |_| OpEntry::bare(OpAction::DateOverrideReconcileNow, &[]),
    )
}

/// [`date_override_reconcile_now`]'s body, without the history entry.
fn date_override_reconcile_now_inner(state: State<AppState>) {
    state
        .date_overrides
        .request_reconcile(Trigger::Manual, &moment(&state), 0);
}

/// Records the operator's choice after a manual weekly send met active overrides. The page has sent
/// already, through the Operating Hours send commands; `weekly` is the server's week, Monday first.
#[tauri::command]
pub fn date_override_resolve_conflict(
    app: AppHandle,
    state: State<AppState>,
    choice: ConflictChoice,
    device_ids: Vec<u8>,
    override_ids: Vec<String>,
    weekly: Option<Week>,
) -> DateOverrideEditDto {
    let log_devices = device_ids.clone();
    oplog::track_sync(
        &state,
        OpActor::Desktop,
        || date_override_resolve_conflict_inner(app.clone(), state.clone(), choice, device_ids, override_ids, weekly),
        |dto| OpEntry::bare(OpAction::DateOverrideResolveConflict, &log_devices).outcome(edit_outcome(&dto.error)),
    )
}

/// [`date_override_resolve_conflict`]'s body, without the history entry.
fn date_override_resolve_conflict_inner(
    app: AppHandle,
    state: State<AppState>,
    choice: ConflictChoice,
    device_ids: Vec<u8>,
    override_ids: Vec<String>,
    weekly: Option<Week>,
) -> DateOverrideEditDto {
    if is_virtual(&state) {
        // The simulated send reached no device, so nothing about the real ones changes.
        return DateOverrideEditDto {
            id: None,
            error: None,
        };
    }
    let result = state.date_overrides.book().resolve_conflict(
        choice,
        &device_ids,
        &override_ids,
        weekly.as_ref(),
        &moment(&state),
        &operator(),
    );
    match result {
        Ok(()) => {
            request_reconcile(&state);
            emit_state(&app, &state);
            DateOverrideEditDto {
                id: None,
                error: None,
            }
        }
        Err(error) => DateOverrideEditDto {
            id: None,
            error: Some(error),
        },
    }
}

// ── LAN web admin ───────────────────────────────────────────────────────

/// The phone's edit of the book, through the same `OverrideBook` methods, `edited` and reconcile
/// as the commands above; `actor` names the phone (`lan-web:admin ···17`) in the audit log.
pub(crate) fn web_edit(
    app: &AppHandle,
    state: &AppState,
    edit: acc_lan_web::host::OverrideEdit,
    actor: &str,
) -> Result<DateOverrideEditDto, String> {
    use acc_lan_web::host::OverrideEdit;
    let at = moment(state);
    let result = match edit {
        OverrideEdit::Upsert { input } => {
            let input: DateOverrideInput =
                serde_json::from_value(input).map_err(|err| err.to_string())?;
            state.date_overrides.book().upsert(input, &at, actor)
        }
        OverrideEdit::Delete { id } => state
            .date_overrides
            .book()
            .delete(&id, &at, actor)
            .map(|()| id),
        OverrideEdit::SetEnabled { id, enabled } => state
            .date_overrides
            .book()
            .set_enabled(&id, enabled, &at, actor)
            .map(|()| id),
        OverrideEdit::Reconcile => {
            state
                .date_overrides
                .request_reconcile(Trigger::Manual, &at, 0);
            return Ok(DateOverrideEditDto {
                id: None,
                error: None,
            });
        }
    };
    Ok(edited(app, state, result))
}

/// `date_override_resolve_conflict` for the phone's weekly send: the same book call, then a pass.
pub(crate) fn web_resolve_conflict(
    app: &AppHandle,
    state: &AppState,
    choice: ConflictChoice,
    device_ids: &[u8],
    override_ids: &[String],
    weekly: &Week,
    actor: &str,
) -> Option<MutationError> {
    if is_virtual(state) {
        return None;
    }
    let result = state.date_overrides.book().resolve_conflict(
        choice,
        device_ids,
        override_ids,
        Some(weekly),
        &moment(state),
        actor,
    );
    match result {
        Ok(()) => {
            request_reconcile(state);
            emit_state(app, state);
            None
        }
        Err(error) => Some(error),
    }
}

/// Everything the screens draw (`date_override_list`).
pub(crate) fn web_snapshot(state: &AppState) -> DateOverrideSnapshot {
    snapshot(state)
}

fn edited(
    app: &AppHandle,
    state: &AppState,
    result: Result<String, MutationError>,
) -> DateOverrideEditDto {
    match result {
        Ok(id) => {
            request_reconcile(state);
            emit_state(app, state);
            DateOverrideEditDto {
                id: Some(id),
                error: None,
            }
        }
        Err(error) => DateOverrideEditDto {
            id: None,
            error: Some(error),
        },
    }
}

// ── hooks ───────────────────────────────────────────────────────────────

/// Something a pass should look at changed: an edit, the link, the device list, the time zone.
pub(crate) fn request_reconcile(state: &AppState) {
    state
        .date_overrides
        .request_reconcile(Trigger::Event, &moment(state), EDIT_DEBOUNCE_SECONDS);
}

/// The operator's send reached the device: that week is its weekly baseline now.
pub(crate) fn note_manual_send(state: &AppState, device_id: u8, schedule: &OperatingHoursSchedule) {
    if is_virtual(state) {
        return;
    }
    if let Some(week) = week_from_days(&schedule.days) {
        let at = moment(state);
        state
            .date_overrides
            .book()
            .note_manual_send(device_id, &week, &at, &operator());
        state.date_overrides.wake();
    }
}

/// A range send ended. The pass waits a little, so the answer to the conflict dialog comes first.
pub(crate) fn after_manual_batch(state: &AppState) {
    state.date_overrides.request_reconcile(
        Trigger::Event,
        &moment(state),
        MANUAL_SEND_DELAY_SECONDS,
    );
}

/// `MT_SC.TXT` was saved from the Files tab.
pub(crate) fn note_mt_sc_saved(state: &AppState, device_id: u8) {
    if is_virtual(state) {
        return;
    }
    let at = moment(state);
    state
        .date_overrides
        .book()
        .note_external_write(device_id, &at, &operator());
    state.date_overrides.wake();
}

/// The status poll heard from a device that had stopped answering.
pub(crate) fn note_device_online(state: &AppState, device_id: u8) {
    if is_virtual(state) {
        return;
    }
    let at = moment(state);
    state
        .date_overrides
        .book()
        .note_device_online(device_id, &at);
    state.date_overrides.wake();
}

// ── shared with the scheduler ───────────────────────────────────────────

fn moment(state: &AppState) -> Moment {
    Moment {
        now: state.time.utc_now(),
        time_zone_id: ping_time_inputs(&state.settings).time_zone_id,
    }
}

fn is_virtual(state: &AppState) -> bool {
    state
        .serial
        .lock()
        .expect("serial mutex poisoned")
        .virtual_mode
}

/// The saved list plus the devices found on the link. An unreadable saved list counts as empty
/// here; the dashboard reports it.
fn known_devices(state: &AppState) -> Vec<u8> {
    let saved = saved_devices::load(&state.saved_devices_file)
        .ok()
        .flatten()
        .map(|list| list.devices)
        .unwrap_or_default();
    saved
        .iter()
        .map(|device| device.id)
        .chain(
            state
                .device_roster
                .snapshot()
                .iter()
                .map(|device| device.id),
        )
        .filter_map(|id| parse_unicast_device_id(id).ok())
        .collect()
}

fn snapshot(state: &AppState) -> DateOverrideSnapshot {
    state
        .date_overrides
        .snapshot(&known_devices(state), &moment(state))
}

fn emit_state(app: &AppHandle, state: &AppState) {
    let _ = app.emit(DATE_OVERRIDE_STATE, snapshot(state));
}

/// Who the audit log says did it. Stays on this PC.
fn operator() -> String {
    match std::env::var("USERNAME") {
        Ok(user) if !user.trim().is_empty() => format!("operator:{user}"),
        _ => "operator".to_owned(),
    }
}
