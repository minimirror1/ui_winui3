//! The LAN server owns no WebView dependency: commands reach the same live Rust services.
use crate::oplog::{self, FileOp, FileRef, MotionKind, OpAction, OpActor, OpEntry, OpOutcome};
use crate::commands::motion_resume::MotionPushStart;
use crate::commands::{
    connection_test, date_override, device, files, motion_files, ops, ops::OperatingHoursDayDto,
    power, serial, wallpaper, wallpaper_phone,
};
use acc_wallpaper::Desktop;
use crate::{
    commands::device::{device_dto, DeviceDto},
    state::AppState,
};
use acc_core::date_override::{
    week_from_days, ConflictChoice as CoreChoice, DateOverrideSnapshot, DesiredSource, LineValue,
};
use acc_core::secret::ApiKeyStore;
use acc_protocol::operating_hours::ORDERED_DAYS;
use acc_lan_web::{
    host::*,
    service::{Service, Status},
    Role, Settings,
};
use std::{path::Path, sync::Arc};
use tauri::{AppHandle, Emitter, Listener, Manager, State};

pub struct LanWeb(pub Arc<Service>);
struct AppHost(AppHandle);

pub(crate) fn device_view(state: &AppState, d: DeviceDto) -> DeviceView {
    let saved_name = acc_core::saved_devices::load(&state.saved_devices_file)
        .ok()
        .flatten()
        .and_then(|list| list.devices.into_iter().find(|s| s.id == d.id))
        .map(|d| d.name);
    DeviceView {
        id: d.id,
        name: d.name,
        saved_name,
        is_connected: d.is_connected,
        motion_state: d.motion_state,
        card_status: d.card_status,
        has_error: d.has_error,
        power_status: d.power_status,
        motion_current_time_ms: d.motion_current_time_ms.into(),
        motion_total_time_ms: d.motion_total_time_ms.into(),
        motion_progress: d.motion_progress,
        motion_data_count: d.motion_data_count,
        status_message: d.status_message,
        last_response_at: None,
        ping_total: d.ping_total,
        ping_ok: d.ping_ok,
        consecutive_ping_misses: d.consecutive_ping_misses,
        ping_miss_threshold: d.ping_miss_threshold,
    }
}
pub(crate) fn connection(state: &AppState) -> ConnectionView {
    let serial = state.serial.lock().unwrap();
    ConnectionView {
        connected: serial.connected || serial.virtual_mode,
        virtual_mode: serial.virtual_mode,
    }
}
pub(crate) fn connection_changed(state: &AppState) {
    let _ = state
        .lan_events
        .send(HostEvent::Connection(connection(state)));
}
pub(crate) fn device_changed(state: &AppState, device: DeviceDto) {
    let _ = state
        .lan_events
        .send(HostEvent::Device(device_view(state, device)));
}
/// An admin action on the PC itself, for the phones' actor toasts.
pub(crate) fn pc_admin(state: &AppState, action: &str, device_id: Option<i32>, ok: bool) {
    let _ = state.lan_events.send(HostEvent::Pc(PcCommand::Admin {
        action: action.to_owned(),
        device_id,
        ok,
    }));
}
/// A long job's step (`scan`, `send`), for every admin phone's progress bar.
pub(crate) fn progress(state: &AppState, kind: &'static str, done: i32, total: i32) {
    let _ = state
        .lan_events
        .send(HostEvent::Progress { kind, done, total });
}
pub(crate) fn roster_changed(state: &AppState) {
    let devices = state
        .device_roster
        .snapshot()
        .iter()
        .map(|d| device_view(state, device_dto(state, d)))
        .collect();
    let _ = state.lan_events.send(HostEvent::Devices(devices));
}
impl AppHost {
    /// The PC window's toast for a phone's admin action (`useLanWebEvents`).
    fn tell_pc(&self, actor: &Actor, action: &str, device_id: Option<i32>, ok: bool) {
        let _ = self.0.emit(
            "lan-web://command",
            serde_json::json!({"actor": actor, "deviceId": device_id, "action": action, "ok": ok}),
        );
    }
}

/// How the date-override audit log names a phone: `lan-web:admin ···17`.
fn audit_actor(actor: &Actor) -> String {
    match actor {
        Actor::Pc => "operator".to_owned(),
        Actor::Web { role, label, .. } => {
            let role = if *role == Role::Admin { "admin" } else { "staff" };
            format!("lan-web:{role} {label}")
        }
    }
}

fn day_dtos(days: &[WeekDay]) -> Vec<OperatingHoursDayDto> {
    days.iter()
        .map(|d| OperatingHoursDayDto {
            day_of_week: d.day_of_week.clone(),
            open_minutes: d.open_minutes,
            close_minutes: d.close_minutes,
        })
        .collect()
}

/// One weekday line a date override owns on a device (the PC's `deviceOverrideLines`).
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct OverrideLine {
    day: String,
    date: chrono::NaiveDate,
    override_id: String,
    title: String,
    value: LineValue,
}

/// The devices among `ids` a weekly send may not simply overwrite (`overrideConflicts`).
fn override_conflicts(snapshot: &DateOverrideSnapshot, ids: &[i32]) -> Vec<(i32, Vec<OverrideLine>)> {
    ids.iter()
        .filter_map(|&id| {
            let lines: Vec<OverrideLine> = ORDERED_DAYS
                .iter()
                .filter_map(|day| {
                    let line = snapshot
                        .line_view
                        .iter()
                        .find(|l| i32::from(l.device_id) == id && l.day == *day)?;
                    let (DesiredSource::Override { id: override_id, date }, Some(value)) =
                        (&line.desired_source, line.desired)
                    else {
                        return None;
                    };
                    let title = snapshot
                        .overrides
                        .iter()
                        .find(|o| &o.id == override_id)
                        .map(|o| o.title.clone())
                        .unwrap_or_default();
                    Some(OverrideLine {
                        day: (*day).to_owned(),
                        date: *date,
                        override_id: override_id.clone(),
                        title,
                        value,
                    })
                })
                .collect();
            (!lines.is_empty()).then_some((id, lines))
        })
        .collect()
}

/// A JSON answer's `success` flag as an outcome (the phone's schedule save answers a plain object).
fn value_outcome(answer: &serde_json::Value, code: &str) -> OpOutcome {
    let message = answer["message"].as_str().unwrap_or("The server did not accept the schedule.");
    oplog::failed_if(answer["success"].as_bool() != Some(true), code, message)
}

/// The `error` member of an override edit's answer (`null`, or `{code, …}`) as an outcome.
fn value_error_outcome(error: &serde_json::Value) -> OpOutcome {
    if error.is_null() {
        return OpOutcome::Ok;
    }
    OpOutcome::error(error["code"].as_str().unwrap_or("failed"), "The date-override edit was refused.")
}

/// The week to send a device whose overrides stay: the server's, with the override lines
/// (`mergeWeeklyWithOverrides`).
fn merged_week(days: &[OperatingHoursDayDto], lines: &[OverrideLine]) -> Vec<OperatingHoursDayDto> {
    days.iter()
        .map(|day| match lines.iter().find(|l| l.day == day.day_of_week) {
            Some(line) if line.value.closed => OperatingHoursDayDto {
                open_minutes: 0,
                close_minutes: 0,
                ..day.clone()
            },
            Some(line) => OperatingHoursDayDto {
                open_minutes: line.value.open_minutes,
                close_minutes: line.value.close_minutes,
                ..day.clone()
            },
            None => day.clone(),
        })
        .collect()
}

/// Consecutive ids that get the same week, one range send each (`planSendRuns`).
fn send_runs(
    start: i32,
    end: i32,
    days: &[OperatingHoursDayDto],
    merged: &std::collections::HashMap<i32, Vec<OperatingHoursDayDto>>,
) -> Vec<(i32, i32, Vec<OperatingHoursDayDto>)> {
    let key = |days: &[OperatingHoursDayDto]| {
        days.iter()
            .map(|d| (d.day_of_week.clone(), d.open_minutes, d.close_minutes))
            .collect::<Vec<_>>()
    };
    let mut runs: Vec<(i32, i32, Vec<OperatingHoursDayDto>)> = Vec::new();
    for id in start..=end {
        let week = merged.get(&id).cloned().unwrap_or_else(|| days.to_vec());
        match runs.last_mut() {
            Some(run) if run.1 + 1 == id && key(&run.2) == key(&week) => run.1 = id,
            _ => runs.push((id, id, week)),
        }
    }
    runs
}

impl Host for AppHost {
    fn pc_name(&self) -> String {
        acc_core::host::computer_name()
    }
    fn app_version(&self) -> String {
        self.0.package_info().version.to_string()
    }
    fn state(&self) -> StateSnapshot {
        let state = self.0.state::<AppState>();
        StateSnapshot {
            connection: connection(&state),
            devices: state
                .device_roster
                .snapshot()
                .iter()
                .map(|d| device_view(&state, device_dto(&state, d)))
                .collect(),
        }
    }
    fn command_bus(&self) -> Arc<acc_lan_web::server::CommandBus> {
        self.0.state::<AppState>().lan_commands.clone()
    }
    fn subscribe(&self) -> tokio::sync::broadcast::Receiver<HostEvent> {
        self.0.state::<AppState>().lan_events.subscribe()
    }
    fn motion(
        &self,
        id: i32,
        action: MotionAction,
        actor: Actor,
    ) -> BoxFuture<'_, Result<Option<DeviceView>, CommandError>> {
        Box::pin(async move {
            let op_state = self.0.state::<AppState>();
            let op_actor = self.op_actor(&actor);
            let log_kind = match action {
                MotionAction::Play => MotionKind::Play,
                MotionAction::Pause => MotionKind::Pause,
                MotionAction::Stop => MotionKind::Stop,
                MotionAction::Repeat => MotionKind::Repeat,
                MotionAction::Seek { .. } => MotionKind::Seek,
            };
            oplog::track(
                &op_state,
                op_actor,
                async {
                    let state = self.0.state::<AppState>();
                    if !connection(&state).connected {
                        return Err(CommandError::NotConnected);
                    }
                    let (name, seconds) = match action {
                        MotionAction::Play => ("Play", None),
                        MotionAction::Pause => ("Pause", None),
                        MotionAction::Stop => ("Stop", None),
                        MotionAction::Repeat => ("RepeatPlay", None),
                        MotionAction::Seek { seconds } => ("Seek", Some(seconds)),
                    };
                    let result = crate::commands::device::motion_control(&state, id, name, seconds)
                        .await
                        .map(|(_, device)| device);
                    let _ = self.0.emit("lan-web://command", serde_json::json!({"actor": actor, "deviceId": id, "action": action.name(), "ok": result.is_ok()}));
                    if let Ok(Some(device)) = &result {
                        let _ = self.0.emit(crate::events::DEVICE_STATUS_CHANGED, device);
                    }
                    result
                        .map(|d| d.map(|d| device_view(&state, d)))
                        .map_err(CommandError::Device)
                },
                |r| OpEntry::motion(log_kind, &oplog::target(id)).outcome(oplog::lan_outcome(r, |_| OpOutcome::Ok)),
            )
            .await
        })
    }
    fn stop_all(&self, actor: Actor) -> BoxFuture<'_, Result<StopAllOutcome, CommandError>> {
        Box::pin(async move {
            let op_state = self.0.state::<AppState>();
            let op_actor = self.op_actor(&actor);
            oplog::track(
                &op_state,
                op_actor,
                async {
                    let state = self.0.state::<AppState>();
                    let result = stop_all(&state, actor.clone()).await;
                    emit_roster(&self.0, &state);
                    let _ = self.0.emit(
                        "lan-web://command",
                        serde_json::json!({"actor": actor, "action": "stopAll", "ok": result.is_ok()}),
                    );
                    result
                },
                |r| {
                    let devices: Vec<i32> = r.as_ref().map_or_else(|_| Vec::new(), |all| all.succeeded.iter().chain(&all.failed).copied().collect());
                    OpEntry::stop_all(&oplog::targets(&devices)).outcome(oplog::lan_outcome(r, |all| {
                        oplog::failed_if(!all.failed.is_empty(), "partial", &format!("{} devices did not stop.", all.failed.len()))
                    }))
                },
            )
            .await
        })
    }
    fn motion_files(&self, id: i32) -> BoxFuture<'_, Result<Vec<MotionFileView>, CommandError>> {
        Box::pin(async move {
            let state = self.0.state::<AppState>();
            if !connection(&state).connected {
                return Err(CommandError::NotConnected);
            }
            if !state.device_roster.snapshot().iter().any(|d| d.id == id) {
                return Err(CommandError::NotFound);
            }
            let result = crate::commands::motion_files::device_list_motion_files(state, id)
                .await
                .map_err(CommandError::Device)?;
            if !result.success {
                return Err(CommandError::Device(result.error_detail));
            }
            Ok(result
                .files
                .into_iter()
                .map(|f| MotionFileView {
                    name: f.name,
                    path: f.path,
                    size: f.size.into(),
                })
                .collect())
        })
    }

    fn inspect(&self, id: i32) -> BoxFuture<'_, Result<serde_json::Value, CommandError>> {
        Box::pin(async move {
            let state = self.0.state::<AppState>();
            if !connection(&state).connected {
                return Err(CommandError::NotConnected);
            }
            let started = std::time::Instant::now();
            let device = device::ping(&state, id).await.map_err(CommandError::Device)?;
            let ping_ms = started.elapsed().as_millis() as u64;
            device::emit_if_rostered(&self.0, &state, device.as_ref());
            let version = device::version(&state, id).await.map_err(CommandError::Device)?;
            let (motors, motors_error) = match device::motors(&state, id).await {
                Ok(motors) => (motors, None),
                Err(error) => (Vec::new(), Some(error)),
            };
            Ok(serde_json::json!({
                "device": device.map(|d| device_view(&state, d)),
                "pingMs": ping_ms, "version": version, "motors": motors, "motorsError": motors_error,
            }))
        })
    }
    fn relay(&self, id: i32, unlock: Option<bool>, actor: Actor) -> RelayView {
        let op_state = self.0.state::<AppState>();
        let op_actor = self.op_actor(&actor);
        oplog::track_sync(
            &op_state,
            op_actor,
            || {
                let state = self.0.state::<AppState>();
                let dto = match unlock {
                    Some(true) => power::relay_unlock(&state, id),
                    Some(false) => power::relay_lock(&state, id),
                    None => power::relay_state(&state, id),
                };
                RelayView {
                    is_unlocked: dto.is_unlocked,
                    seconds_remaining: dto.seconds_remaining,
                }
            },
            |_| unlock.map(|unlock| OpEntry::relay(oplog::byte(id), unlock)),
        )
    }
    fn power(
        &self,
        id: i32,
        on: bool,
        actor: Actor,
    ) -> BoxFuture<'_, Result<PowerOutcome, CommandError>> {
        Box::pin(async move {
            let op_state = self.0.state::<AppState>();
            let op_actor = self.op_actor(&actor);
            oplog::track(
                &op_state,
                op_actor,
                async {
                    let state = self.0.state::<AppState>();
                    if !connection(&state).connected {
                        return Err(CommandError::NotConnected);
                    }
                    let outcome = power::power_ctrl(&state, id, if on { "On" } else { "Off" })
                        .await
                        .map_err(CommandError::Device)?;
                    if outcome.success {
                        self.tell_pc(&actor, if on { "powerOn" } else { "powerOff" }, Some(id), true);
                        if let Some(device) = &outcome.device {
                            let _ = self.0.emit(crate::events::DEVICE_STATUS_CHANGED, device);
                        }
                    }
                    Ok(PowerOutcome {
                        success: outcome.success,
                        error_detail: outcome.error_detail,
                        device: outcome.device.map(|d| device_view(&state, d)),
                        relay: RelayView {
                            is_unlocked: outcome.relay.is_unlocked,
                            seconds_remaining: outcome.relay.seconds_remaining,
                        },
                    })
                },
                |r| OpEntry::power(oplog::byte(id), on).outcome(oplog::lan_outcome(r, |done| {
                    oplog::failed_if(!done.success, "relay_locked", &done.error_detail)
                })),
            )
            .await
        })
    }
    fn scan(
        &self,
        start: i32,
        end: i32,
        actor: Actor,
    ) -> BoxFuture<'_, Result<ScanOutcome, CommandError>> {
        Box::pin(async move {
            let op_state = self.0.state::<AppState>();
            let op_actor = self.op_actor(&actor);
            oplog::track(
                &op_state,
                op_actor,
                async {
                    let state = self.0.state::<AppState>();
                    if !connection(&state).connected {
                        return Err(CommandError::NotConnected);
                    }
                    let result = device::scan(&self.0, &state, start, end).await;
                    self.tell_pc(&actor, "scan", None, result.is_ok());
                    let result = result.map_err(CommandError::Device)?;
                    if !result.cancelled {
                        emit_roster(&self.0, &state);
                    }
                    Ok(ScanOutcome {
                        devices: result
                            .devices
                            .into_iter()
                            .map(|d| device_view(&state, d))
                            .collect(),
                        cancelled: result.cancelled,
                    })
                },
                |r| {
                    let finished = r.as_ref().ok().filter(|scan| !scan.cancelled);
                    OpEntry::scan(
                        oplog::byte(start),
                        oplog::byte(end),
                        finished.map(|scan| u32::try_from(scan.devices.len()).unwrap_or(u32::MAX)),
                    )
                    .outcome(match r {
                        Ok(scan) if scan.cancelled => OpOutcome::Cancelled,
                        other => oplog::lan_outcome(other, |_| OpOutcome::Ok),
                    })
                },
            )
            .await
        })
    }
    fn scan_cancel(&self, actor: Actor) -> bool {
        let op_state = self.0.state::<AppState>();
        let op_actor = self.op_actor(&actor);
        oplog::track_sync(
            &op_state,
            op_actor,
            || {
                self.0.state::<AppState>().scan_cancel.request_cancel()
            },
            |_| OpEntry::bare(OpAction::ScanCancel, &[]),
        )
    }
    fn connection(
        &self,
        action: ConnectionAction,
        actor: Actor,
    ) -> BoxFuture<'_, Result<ConnectionView, CommandError>> {
        Box::pin(async move {
            let op_state = self.0.state::<AppState>();
            let op_actor = self.op_actor(&actor);
            oplog::track(
                &op_state,
                op_actor,
                async {
                    let state = self.0.state::<AppState>();
                    let result = match action {
                        ConnectionAction::Disconnect => serial::disconnect(&state).await,
                        ConnectionAction::Reconnect => {
                            // The port, speed and mode this PC last used; choosing a port is PC-only.
                            let request = {
                                let serial = state.serial.lock().unwrap();
                                let settings = state.settings.lock().unwrap();
                                serial::SerialConnectRequest {
                                    port: serial.port.clone().unwrap_or_else(|| settings.last_com_port.clone()),
                                    baud_rate: serial
                                        .baud_rate
                                        .unwrap_or(u32::try_from(settings.last_baud_rate).unwrap_or(115_200)),
                                    virtual_mode: serial.virtual_mode,
                                    link_kind: serial.link_kind,
                                }
                            };
                            if request.port.trim().is_empty() && !request.virtual_mode {
                                Err("No COM port has been connected on this PC yet.".to_owned())
                            } else {
                                serial::connect(&state, request).await
                            }
                        }
                    };
                    let name = match action {
                        ConnectionAction::Reconnect => "reconnect",
                        ConnectionAction::Disconnect => "disconnect",
                    };
                    self.tell_pc(&actor, name, None, result.is_ok());
                    if let Ok(status) = &result {
                        let _ = self.0.emit(crate::events::SERIAL_CONNECTION_CHANGED, status);
                    }
                    result.map_err(CommandError::Device)?;
                    Ok(connection(&state))
                },
                |r| {
                    let entry = match action {
                        ConnectionAction::Reconnect => OpEntry::bare(OpAction::SerialReconnect, &[]),
                        ConnectionAction::Disconnect => OpEntry::bare(OpAction::SerialDisconnect, &[]),
                    };
                    entry.outcome(oplog::lan_outcome(r, |_| OpOutcome::Ok))
                },
            )
            .await
        })
    }
    fn schedule_load(&self) -> BoxFuture<'_, serde_json::Value> {
        Box::pin(async move {
            let state = self.0.state::<AppState>();
            serde_json::to_value(ops::load_from_server_or_cache(&state).await).unwrap_or_default()
        })
    }
    fn schedule_save(&self, days: Vec<WeekDay>, actor: Actor) -> BoxFuture<'_, serde_json::Value> {
        Box::pin(async move {
            let op_state = self.0.state::<AppState>();
            let op_actor = self.op_actor(&actor);
            oplog::track(
                &op_state,
                op_actor,
                async {
                    let state = self.0.state::<AppState>();
                    let result = ops::push_to_server(&state, day_dtos(&days)).await;
                    let ok = result.as_ref().is_ok_and(|r| r.success);
                    self.tell_pc(&actor, "scheduleSave", None, ok);
                    match result {
                        Ok(answer) => serde_json::to_value(answer).unwrap_or_default(),
                        Err(message) => serde_json::json!({"success": false, "fromCache": false, "code": null, "message": message, "schedule": null}),
                    }
                },
                |answer| OpEntry::bare(OpAction::OpsServerSave, &[]).outcome(value_outcome(answer, answer["code"].as_str().unwrap_or("failed"))),
            )
            .await
        })
    }
    fn schedule_compare(
        &self,
        days: Vec<WeekDay>,
        start: i32,
        end: i32,
    ) -> BoxFuture<'_, Result<serde_json::Value, CommandError>> {
        Box::pin(async move {
            let state = self.0.state::<AppState>();
            if !connection(&state).connected {
                return Err(CommandError::NotConnected);
            }
            let results = ops::compare_range(&state, start, end, day_dtos(&days))
                .await
                .map_err(CommandError::Device)?;
            Ok(serde_json::to_value(results).unwrap_or_default())
        })
    }
    fn schedule_send(
        &self,
        days: Vec<WeekDay>,
        start: i32,
        end: i32,
        choice: Option<ConflictChoice>,
        actor: Actor,
    ) -> BoxFuture<'_, Result<SendOutcome, CommandError>> {
        Box::pin(async move {
            let op_state = self.0.state::<AppState>();
            let op_actor = self.op_actor(&actor);
            oplog::track(
                &op_state,
                op_actor,
                async {
                    let state = self.0.state::<AppState>();
                    if !connection(&state).connected {
                        return Err(CommandError::NotConnected);
                    }
                    let (start, end) = (start.min(end), start.max(end));
                    let ids: Vec<i32> = (start..=end).collect();
                    let conflicts = override_conflicts(&date_override::web_snapshot(&state), &ids);
                    let Some(choice) = choice.or(conflicts.is_empty().then_some(ConflictChoice::KeepOverrides)) else {
                        let devices: Vec<_> = conflicts
                            .iter()
                            .map(|(id, lines)| serde_json::json!({"deviceId": id, "lines": lines}))
                            .collect();
                        return Ok(SendOutcome::Conflict { devices: devices.into() });
                    };
                    let weekly = day_dtos(&days);
                    let merged = if choice == ConflictChoice::KeepOverrides {
                        conflicts
                            .iter()
                            .map(|(id, lines)| (*id, merged_week(&weekly, lines)))
                            .collect()
                    } else {
                        std::collections::HashMap::new()
                    };
                    let total = end - start + 1;
                    let mut results = Vec::new();
                    for (from, to, week) in send_runs(start, end, &weekly, &merged) {
                        let offset = results.len() as i32;
                        let sent = ops::operator_range_send(&state, from, to, &week, |done, _| {
                            progress(&state, "send", offset + done, total)
                        })
                        .await
                        .map_err(CommandError::Device)?;
                        results.extend(sent);
                    }
                    // Tell the engine what was chosen, for the conflicting devices the send reached.
                    let reached: Vec<u8> = conflicts
                        .iter()
                        .filter(|(id, _)| results.iter().any(|r| r.device_id == *id && r.success))
                        .filter_map(|(id, _)| u8::try_from(*id).ok())
                        .collect();
                    if !reached.is_empty() {
                        let override_ids: Vec<String> = conflicts
                            .iter()
                            .filter(|(id, _)| u8::try_from(*id).is_ok_and(|id| reached.contains(&id)))
                            .flat_map(|(_, lines)| lines.iter().map(|l| l.override_id.clone()))
                            .collect::<std::collections::BTreeSet<_>>()
                            .into_iter()
                            .collect();
                        let core_days: Vec<_> = weekly
                            .iter()
                            .map(acc_protocol::operating_hours::OperatingHoursDay::from)
                            .collect();
                        if let Some(week) = week_from_days(&core_days) {
                            let core_choice = match choice {
                                ConflictChoice::KeepOverrides => CoreChoice::KeepOverrides,
                                ConflictChoice::OverwriteExclude => CoreChoice::OverwriteExclude,
                            };
                            if let Some(error) = date_override::web_resolve_conflict(
                                &self.0,
                                &state,
                                core_choice,
                                &reached,
                                &override_ids,
                                &week,
                                &audit_actor(&actor),
                            ) {
                                tracing::warn!(?error, "lan-web: date-override conflict answer refused");
                            }
                        }
                    }
                    self.tell_pc(&actor, "scheduleSend", None, results.iter().all(|r| r.success));
                    Ok(SendOutcome::Sent {
                        results: serde_json::to_value(results).unwrap_or_default(),
                    })
                },
                |r| match r {
                    Ok(SendOutcome::Conflict { .. }) => None,
                    Ok(SendOutcome::Sent { results }) => Some(
                        OpEntry::operating_hours(OpAction::OpsSendRange, &oplog::range(start, end)).outcome(oplog::batch(
                            results.as_array().into_iter().flatten().map(|sent| sent["success"].as_bool() == Some(true)),
                        )),
                    ),
                    Err(error) => Some(
                        OpEntry::operating_hours(OpAction::OpsSendRange, &oplog::range(start, end)).outcome(oplog::lan_error(error)),
                    ),
                },
            )
            .await
        })
    }
    fn overrides(&self) -> serde_json::Value {
        let state = self.0.state::<AppState>();
        serde_json::to_value(date_override::web_snapshot(&state)).unwrap_or_default()
    }
    fn override_edit(&self, edit: OverrideEdit, actor: Actor) -> serde_json::Value {
        let op_state = self.0.state::<AppState>();
        let op_actor = self.op_actor(&actor);
        let (log_action, log_id) = match &edit {
            OverrideEdit::Upsert { .. } => (OpAction::DateOverrideUpsert, None),
            OverrideEdit::Delete { id } => (OpAction::DateOverrideDelete, Some(id.clone())),
            OverrideEdit::SetEnabled { id, .. } => (OpAction::DateOverrideEnable, Some(id.clone())),
            OverrideEdit::Reconcile => (OpAction::DateOverrideReconcileNow, None),
        };
        oplog::track_sync(
            &op_state,
            op_actor,
            || {
                let state = self.0.state::<AppState>();
                let action = match &edit {
                    OverrideEdit::Upsert { .. } => "overrideSave",
                    OverrideEdit::Delete { .. } => "overrideDelete",
                    OverrideEdit::SetEnabled { .. } => "overrideEnable",
                    OverrideEdit::Reconcile => "overrideReconcile",
                };
                match date_override::web_edit(&self.0, &state, edit, &audit_actor(&actor)) {
                    Ok(result) => {
                        self.tell_pc(&actor, action, None, result.error.is_none());
                        serde_json::to_value(result).unwrap_or_default()
                    }
                    // The phone sent something that is not a `DateOverrideInput`.
                    Err(message) => serde_json::json!({"id": null, "error": {"code": "invalidInput", "message": message}}),
                }
            },
            |answer| {
                oplog::date_override_entry(log_action, log_id.as_deref().or(answer["id"].as_str()))
                    .outcome(value_error_outcome(&answer["error"]))
            },
        )
    }
    fn store_status(&self) -> serde_json::Value {
        let state = self.0.state::<AppState>();
        let api_key_present = state
            .api_key_store
            .load()
            .is_ok_and(|key| !key.trim().is_empty());
        let services_running = state.backend_services.lock().unwrap().is_running();
        let settings = state.backend_settings.lock().unwrap();
        serde_json::json!({
            "storeId": settings.store_id, "storeName": settings.store_name,
            "pcId": settings.pc_id, "pcName": settings.pc_name, "baseUrl": settings.base_url,
            "apiKeyPresent": api_key_present, "syncEnabled": settings.is_sync_enabled,
            "servicesRunning": services_running,
        })
    }
    fn store_test(&self, actor: Actor) -> BoxFuture<'_, Result<serde_json::Value, CommandError>> {
        Box::pin(async move {
            let op_state = self.0.state::<AppState>();
            let op_actor = self.op_actor(&actor);
            oplog::track(
                &op_state,
                op_actor,
                async {
                    let state = self.0.state::<AppState>();
                    // Saved settings only: no key or token travels over the LAN.
                    let report = connection_test::run(&state, None, |_| {})
                        .await
                        .map_err(CommandError::Device)?;
                    Ok(serde_json::to_value(report).unwrap_or_default())
                },
                |r| OpEntry::bare(OpAction::BackendConnectionTest, &[]).outcome(oplog::lan_outcome(r, |report| {
                    match report["overall"].as_str().map(str::to_ascii_lowercase).as_deref() {
                        Some("cancelled") => OpOutcome::Cancelled,
                        Some("fail") => OpOutcome::error("test_failed", "The connection test failed."),
                        _ => OpOutcome::Ok,
                    }
                })),
            )
            .await
        })
    }

    fn files(&self, id: i32) -> BoxFuture<'_, Result<Vec<FileEntryView>, CommandError>> {
        Box::pin(async move {
            if !connection(&self.0.state::<AppState>()).connected {
                return Err(CommandError::NotConnected);
            }
            let listing = files::device_get_files(self.0.state(), id)
                .await
                .map_err(CommandError::Device)?;
            if !listing.success {
                return Err(CommandError::Device(listing.error_detail));
            }
            Ok(listing
                .entries
                .into_iter()
                .map(|e| FileEntryView {
                    is_directory: e.is_directory,
                    parent_index: e.parent_index,
                    size: e.size,
                    name: e.name,
                    path: e.path,
                })
                .collect())
        })
    }
    fn file_read(&self, id: i32, path: String) -> BoxFuture<'_, Result<FileText, CommandError>> {
        Box::pin(async move { self.read_text(id, path).await.map(|(text, _)| text) })
    }
    fn file_save(
        &self,
        id: i32,
        path: String,
        content: String,
        expected_hash: String,
        actor: Actor,
    ) -> BoxFuture<'_, Result<FileSaveOutcome, CommandError>> {
        Box::pin(async move {
            let op_state = self.0.state::<AppState>();
            let op_actor = self.op_actor(&actor);
            let log_path = path.clone();
            let log_bytes = content.len() as u64;
            oplog::track(
                &op_state,
                op_actor,
                async {
                    // A fresh read: the version check and the save token the PC's guard demands.
                    let (fresh, token) = self.read_text(id, path.clone()).await?;
                    let Some(token) = token.filter(|_| !fresh.save_blocked) else {
                        return Ok(FileSaveOutcome::Blocked { outcome: fresh.outcome });
                    };
                    let current_hash = acc_lan_web::device_files::content_hash(&fresh.content);
                    if current_hash != expected_hash {
                        return Ok(FileSaveOutcome::Conflict { current_hash });
                    }
                    let saved = files::device_save_file_inner(self.0.state(), id, path, content, token)
                        .await
                        .map_err(CommandError::Device)?;
                    self.tell_pc(&actor, "fileSave", Some(id), saved.success);
                    Ok(FileSaveOutcome::Done {
                        success: saved.success,
                        outcome: saved.outcome.unwrap_or_default(),
                        detail: saved.error_detail,
                    })
                },
                |r| OpEntry::file(
                    FileOp::Save,
                    oplog::byte(id),
                    Some(FileRef { path: &log_path, bytes: Some(log_bytes), crc32: None }),
                )
                .outcome(oplog::lan_outcome(r, |saved| match saved {
                    FileSaveOutcome::Done { success, outcome, detail } => {
                        oplog::failed_if(!success, if outcome.is_empty() { "save_failed" } else { outcome }, detail)
                    }
                    FileSaveOutcome::Conflict { .. } => OpOutcome::error("conflict", "The device copy changed after the phone read it."),
                    FileSaveOutcome::Blocked { outcome } => OpOutcome::error(if outcome.is_empty() { "blocked" } else { outcome }, "The fresh read was truncated or failed."),
                })),
            )
            .await
        })
    }
    fn transfer_active(&self) -> bool {
        self.0.state::<AppState>().motion_transfer.is_active()
    }
    fn motion_upload(
        &self,
        id: i32,
        path: String,
        bytes: Vec<u8>,
        start: Option<MotionUploadStart>,
        actor: Actor,
    ) -> BoxFuture<'_, Result<MotionUploadOutcome, CommandError>> {
        Box::pin(async move {
            let op_state = self.0.state::<AppState>();
            let op_actor = self.op_actor(&actor);
            let log_path = path.clone();
            let log_bytes = bytes.len() as u64;
            oplog::track(
                &op_state,
                op_actor,
                async {
                    if !connection(&self.0.state::<AppState>()).connected {
                        return Err(CommandError::NotConnected);
                    }
                    // The PC's own push: pre-flight checks, chunks, CRC32, abort COMMIT on give-up/cancel,
                    // and `motion://transfer-progress` (relayed to phones as `transfer`).
                    let start = start.map(|start| match start {
                        MotionUploadStart::Resume => MotionPushStart::Resume,
                        MotionUploadStart::StartOver { held_total_bytes, held_crc32 } => {
                            MotionPushStart::StartOver { held_total_bytes, held_crc32 }
                        }
                    });
                    let pushed = motion_files::device_push_motion_file_inner(self.0.clone(), self.0.state(), id, path, bytes, None, start)
                        .await
                        .map_err(CommandError::Device)?;
                    if pushed.choice.is_none() {
                        self.tell_pc(&actor, "motionUpload", Some(id), pushed.success);
                    }
                    Ok(MotionUploadOutcome {
                        choice: pushed.choice.and_then(|choice| serde_json::to_value(choice).ok()),
                        success: pushed.success,
                        cancelled: pushed.cancelled,
                        matched: pushed.matched,
                        outcome: pushed.outcome.unwrap_or_default(),
                        detail: pushed.error_detail,
                        path: pushed.path,
                    })
                },
                |r| {
                    if r.as_ref().is_ok_and(|pushed| pushed.choice.is_some()) {
                        return None;
                    }
                    let entry = OpEntry::file(
                        FileOp::Upload,
                        oplog::byte(id),
                        Some(FileRef { path: &log_path, bytes: Some(log_bytes), crc32: None }),
                    )
                    .outcome(oplog::lan_outcome(r, |pushed| {
                        oplog::transfer_outcome(pushed.success, pushed.cancelled, Some(&pushed.outcome).filter(|o| !o.is_empty()).map(String::as_str), &pushed.detail)
                    }));
                    Some(entry)
                },
            )
            .await
        })
    }
    fn motion_cancel(&self, actor: Actor) -> bool {
        let op_state = self.0.state::<AppState>();
        let op_actor = self.op_actor(&actor);
        oplog::track_sync(
            &op_state,
            op_actor,
            || {
                motion_files::device_cancel_motion_transfer_inner(self.0.state()).cancelled
            },
            |_| OpEntry::bare(OpAction::MotionFileCancel, &[]),
        )
    }
    fn wallpaper(&self) -> BoxFuture<'_, Result<serde_json::Value, String>> {
        Box::pin(self.wallpaper_run(|_, service| Ok(service.status())))
    }
    fn wallpaper_apply(
        &self,
        photos: Vec<(Bytes, acc_wallpaper::collage::Crop)>,
        actor: Actor,
    ) -> BoxFuture<'_, Result<serde_json::Value, String>> {
        let app = self.0.clone();
        Box::pin(async move {
            let op_state = self.0.state::<AppState>();
            let op_actor = self.op_actor(&actor);
            oplog::track(
                &op_state,
                op_actor,
                async {
            let dir = wallpaper::storage_dir(&app)?;
            blocking(move || {
                let slots: Vec<(&[u8], acc_wallpaper::collage::Crop)> =
                    photos.iter().map(|(bytes, crop)| (&bytes[..], *crop)).collect();
                let monitor = acc_wallpaper::SystemDesktop::new(&dir).primary_monitor();
                let collage = acc_wallpaper::collage::compose(&slots, monitor).map_err(|e| e.to_string())?;
                // The 10-minute QR upload's apply: the PC shows its toast with Undo.
                wallpaper_phone::apply_collage(&app, dir.clone(), collage, slots.len())
                    .map_err(|e| e.to_string())?;
                Ok(wallpaper::with_service(dir, |service| {
                    acc_lan_web::device_files::wallpaper_json(&service.status())
                }))
            })
            .await
                },
                |r| OpEntry::bare(OpAction::WallpaperApply, &[]).outcome(oplog::outcome(r, |_| OpOutcome::Ok)),
            )
            .await
        })
    }
    fn wallpaper_fit(
        &self,
        fit: acc_wallpaper::FitMode,
        actor: Actor,
    ) -> BoxFuture<'_, Result<serde_json::Value, String>> {
        Box::pin(async move {
            let op_state = self.0.state::<AppState>();
            let op_actor = self.op_actor(&actor);
            oplog::track(
                &op_state,
                op_actor,
                async {
                    let result = self
                        .wallpaper_run(move |_, service| service.set_fit_mode(fit).map(|()| service.status()))
                        .await;
                    self.tell_pc(&actor, "wallpaperFit", None, result.is_ok());
                    result
                },
                |r| OpEntry::bare(OpAction::WallpaperSetFitMode, &[]).outcome(oplog::outcome(r, |_| OpOutcome::Ok)),
            )
            .await
        })
    }
    fn wallpaper_restore(&self, actor: Actor) -> BoxFuture<'_, Result<serde_json::Value, String>> {
        Box::pin(async move {
            let op_state = self.0.state::<AppState>();
            let op_actor = self.op_actor(&actor);
            oplog::track(
                &op_state,
                op_actor,
                async {
                    let result = self
                        .wallpaper_run(|_, service| service.restore_previous().map(|()| service.status()))
                        .await;
                    self.tell_pc(&actor, "wallpaperRestore", None, result.is_ok());
                    result
                },
                |r| OpEntry::bare(OpAction::WallpaperRestorePrevious, &[]).outcome(oplog::outcome(r, |_| OpOutcome::Ok)),
            )
            .await
        })
    }
}

/// Runs `work` on the blocking pool (decoding photos, the Windows wallpaper call).
async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(oplog::with_current_span(work))
        .await
        .map_err(|e| e.to_string())?
}

impl AppHost {
    /// The history's actor for a command: a phone's role, label and public session id come with the
    /// command, its client address from the session list (`unknown` once the session is gone).
    fn op_actor(&self, actor: &Actor) -> OpActor {
        let ip = match actor {
            Actor::Web { session_id, .. } => self.0.try_state::<LanWeb>().and_then(|web| {
                web.0
                    .accounts
                    .sessions()
                    .into_iter()
                    .find(|session| &session.id == session_id)
                    .map(|session| session.client_ip.to_string())
            }),
            Actor::Pc => None,
        };
        oplog::lan_actor(actor, ip)
    }

    /// `device_get_files` for the size, then `device_get_file`: the content, the PC's truncation
    /// verdict and the save token (`None` when saving is blocked).
    async fn read_text(&self, id: i32, path: String) -> Result<(FileText, Option<String>), CommandError> {
        let state = self.0.state::<AppState>();
        if !connection(&state).connected {
            return Err(CommandError::NotConnected);
        }
        let listing = files::device_get_files(self.0.state(), id)
            .await
            .map_err(CommandError::Device)?;
        if !listing.success {
            return Err(CommandError::Device(listing.error_detail));
        }
        let size = listing
            .entries
            .iter()
            .find(|e| !e.is_directory && e.path == path)
            .map(|e| e.size)
            .ok_or(CommandError::NotFound)?;
        let read = files::device_get_file(self.0.state(), id, path, size)
            .await
            .map_err(CommandError::Device)?;
        let blocked = read.is_save_blocked || !read.success;
        Ok((
            FileText {
                content: read.content,
                device_file_size: size,
                received_bytes: read.received_bytes,
                is_truncated: read.is_truncated,
                save_blocked: blocked,
                outcome: read.outcome.unwrap_or_default(),
                detail: read.error_detail,
            },
            read.save_token.filter(|_| !blocked),
        ))
    }

    /// `action` on the PC's wallpaper folder, one call at a time (`wallpaper::with_service`), off
    /// the async runtime; answers the phone's view of the status.
    fn wallpaper_run<F>(&self, action: F) -> impl std::future::Future<Output = Result<serde_json::Value, String>> + Send + 'static
    where
        F: FnOnce(&AppHandle, &acc_wallpaper::WallpaperService<acc_wallpaper::SystemDesktop>) -> Result<acc_wallpaper::Status, acc_wallpaper::WallpaperError>
            + Send
            + 'static,
    {
        let app = self.0.clone();
        async move {
            let dir = wallpaper::storage_dir(&app)?;
            blocking(move || {
                wallpaper::with_service(dir, |service| {
                    action(&app, service)
                        .map(|status| acc_lan_web::device_files::wallpaper_json(&status))
                        .map_err(|e| e.to_string())
                })
            })
            .await
        }
    }
}
/// `motion://transfer-progress`'s payload (`MotionTransferProgressPayload`) as a phone event.
fn transfer_event(payload: &str) -> Option<HostEvent> {
    let value: serde_json::Value = serde_json::from_str(payload).ok()?;
    Some(HostEvent::Transfer {
        device_id: i32::try_from(value["deviceId"].as_i64()?).ok()?,
        path: value["path"].as_str()?.to_owned(),
        done: u32::try_from(value["transferredBytes"].as_u64()?).ok()?,
        total: value["totalBytes"].as_u64().and_then(|t| u32::try_from(t).ok()),
    })
}
fn emit_roster(app: &AppHandle, state: &AppState) {
    for device in state.device_roster.snapshot() {
        let _ = app.emit(
            crate::events::DEVICE_STATUS_CHANGED,
            device_dto(state, &device),
        );
    }
}
/// 전체 정지's send order: connected devices first, so a silent one delays none of them. Roster
/// order is kept within each group.
fn stop_order(devices: &[acc_core::Device]) -> Vec<i32> {
    let mut ordered: Vec<&acc_core::Device> = devices.iter().collect();
    ordered.sort_by_key(|device| !device.is_connected);
    ordered.into_iter().map(|device| device.id).collect()
}
/// Whether a re-pinged device counts as stopped: an undelivered Stop does not, if it still plays.
fn stop_reached(delivered: bool, device: &DeviceDto) -> bool {
    delivered || device.motion_state != "Playing"
}
pub(crate) async fn stop_all(
    state: &AppState,
    actor: Actor,
) -> Result<StopAllOutcome, CommandError> {
    if !connection(state).connected {
        return Err(CommandError::NotConnected);
    }
    // Urgent for the whole run, so background work stays off the port between two devices too.
    let _urgent = state.urgent.begin();
    state.date_overrides.hold();
    let hold = state
        .lan_commands
        .hold_for_stop_all(stop_order(&state.device_roster.snapshot()), &actor);
    let _guard = state.lan_stop_all.lock().await;
    // Every Stop goes out before any device is asked how it is, so none waits for another's re-ping.
    let mut sent = Vec::with_capacity(hold.devices.len());
    for &(id, ref queue) in &hold.devices {
        let _turn = queue.lock().await;
        sent.push(crate::commands::device::send_stop(state, id).await);
    }
    let mut result = StopAllOutcome::default();
    for (&(id, ref queue), sent) in hold.devices.iter().zip(sent) {
        // A Stop that could not be sent has nothing to check.
        let Ok(delivered) = sent else {
            result.failed.push(id);
            continue;
        };
        let _turn = queue.lock().await;
        match crate::commands::device::check_stopped(state, id).await {
            Ok(Some(device)) if stop_reached(delivered, &device) => result.succeeded.push(id),
            _ => result.failed.push(id),
        }
    }
    Ok(result)
}
#[tauri::command]
pub async fn device_stop_all(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<StopAllOutcome, String> {
    oplog::track(
        &state,
        OpActor::Desktop,
        device_stop_all_inner(app.clone(), state.clone()),
        |r| {
            let (reached, missed) = r.as_ref().map_or((&[][..], &[][..]), |all| (&all.succeeded[..], &all.failed[..]));
            let devices: Vec<i32> = reached.iter().chain(missed).copied().collect();
            OpEntry::stop_all(&oplog::targets(&devices)).outcome(oplog::outcome(r, |all| {
                oplog::failed_if(!all.failed.is_empty(), "partial", &format!("{} devices did not stop.", all.failed.len()))
            }))
        },
    )
    .await
}

/// [`device_stop_all`]'s body, without the history entry.
async fn device_stop_all_inner(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<StopAllOutcome, String> {
    let result = stop_all(&state, Actor::Pc)
        .await
        .map_err(|e| e.to_string())?;
    emit_roster(&app, &state);
    let _ = state
        .lan_events
        .send(HostEvent::Pc(PcCommand::StopAll(result.clone())));
    Ok(result)
}
impl LanWeb {
    pub fn new(app: &AppHandle, dir: &Path) -> Self {
        // Native listeners receive the same Rust emissions as the desktop, without a WebView relay.
        for topic in [
            crate::events::DATE_OVERRIDE_STATE,
            crate::events::OPS_BATCH_PROGRESS,
            crate::events::MOTION_TRANSFER_PROGRESS,
            crate::events::WALLPAPER_APPLIED,
        ] {
            let events = app.state::<AppState>().lan_events.clone();
            app.listen(topic, move |event| {
                // Motion transfers carry their real byte counts to the phones' progress bars.
                let transfer = (topic == crate::events::MOTION_TRANSFER_PROGRESS)
                    .then(|| transfer_event(event.payload()))
                    .flatten();
                let _ = events.send(transfer.unwrap_or_else(|| HostEvent::Activity(topic.into())));
            });
        }
        let service = Arc::new(Service::new(
            &dir.join(acc_lan_web::DIR_NAME),
            Arc::new(AppHost(app.clone())),
            Arc::new(acc_winperm::os()),
        ));
        Self(service)
    }
}
#[tauri::command]
pub fn lan_web_status(web: State<LanWeb>) -> serde_json::Value {
    let settings = web.0.settings();
    let status = web.0.status();
    let port = status.port.unwrap_or(80);
    let suffix = if port == 80 {
        String::new()
    } else {
        format!(":{port}")
    };
    let primary = format!("http://acc-{:02}.local{suffix}", settings.pc_number);
    let ip = status.addresses.first().cloned().unwrap_or_default();
    let ip_qr = if ip.is_empty() {
        None
    } else {
        Service::qr_svg(&ip)
    };
    serde_json::json!({"status": status, "settings": settings, "auth": {"staff": web.0.accounts.secret_info(Role::Staff), "admin": web.0.accounts.secret_info(Role::Admin)}, "adapters": web.0.adapters(), "firewall": web.0.firewall(), "peers": web.0.peers(), "lockouts": web.0.accounts.lockouts(), "audit": web.0.accounts.audit_tail(50), "urls": {"primary": primary, "ip": ip}, "qr": {"primarySvg": Service::qr_svg(&primary), "ipSvg": ip_qr}, "wallpaperQr": "independent"})
}
#[tauri::command]
pub async fn lan_web_set_enabled(web: State<'_, LanWeb>, enabled: bool, app_state: State<'_, AppState>) -> Result<Status, String> {
    oplog::track(
        &app_state,
        OpActor::Desktop,
        lan_web_set_enabled_inner(web.clone(), enabled),
        |r| OpEntry::toggle(OpAction::LanWebEnable, enabled).outcome(oplog::plain(r)),
    )
    .await
}

/// [`lan_web_set_enabled`]'s body, without the history entry.
async fn lan_web_set_enabled_inner(web: State<'_, LanWeb>, enabled: bool) -> Result<Status, String> {
    let mut settings = web.0.settings();
    settings.enabled = enabled;
    web.0.configure(settings).await
}
#[tauri::command]
pub async fn lan_web_configure(
    web: State<'_, LanWeb>,
    settings: Settings,
    app_state: State<'_, AppState>,
) -> Result<Status, String> {
    let (was_enabled, enabled) = (web.0.settings().enabled, settings.enabled);
    oplog::track(
        &app_state,
        OpActor::Desktop,
        lan_web_configure_inner(web.clone(), settings),
        |r| configure_entry(was_enabled, enabled).outcome(oplog::plain(r)),
    )
    .await
}

/// The PC tab saves every change through `lan_web_configure`, its on/off switch included.
fn configure_entry(was_enabled: bool, enabled: bool) -> OpEntry {
    if was_enabled == enabled {
        OpEntry::bare(OpAction::LanWebConfigure, &[])
    } else {
        OpEntry::toggle(OpAction::LanWebEnable, enabled)
    }
}

/// [`lan_web_configure`]'s body, without the history entry.
async fn lan_web_configure_inner(
    web: State<'_, LanWeb>,
    settings: Settings,
) -> Result<Status, String> {
    // Do not briefly withdraw/rebind the current server when a newly chosen PC number already
    // loses the deterministic discovery tie-break. Startup performs the same probe after its
    // browse window, because no PC tab action exists then.
    if settings.pc_number != web.0.settings().pc_number {
        let (free, conflict, _) = web.0.probe_pc_number(settings.pc_number).await;
        if !free {
            return Err(format!("PC number is already in use by {}", conflict.map(|peer| peer.ip.to_string()).unwrap_or_default()));
        }
    }
    web.0.configure(settings).await
}
#[tauri::command]
pub async fn lan_web_set_password(
    web: State<'_, LanWeb>,
    role: Role,
    secret: String,
    app_state: State<'_, AppState>,
) -> Result<serde_json::Value, String> {
    oplog::track(
        &app_state,
        OpActor::Desktop,
        lan_web_set_password_inner(web.clone(), role, secret),
        |r| OpEntry::lan_web_password_set().outcome(oplog::code_only(r)),
    )
    .await
}

/// [`lan_web_set_password`]'s body, without the history entry.
async fn lan_web_set_password_inner(
    web: State<'_, LanWeb>,
    role: Role,
    secret: String,
) -> Result<serde_json::Value, String> {
    let accounts = web.0.accounts.clone();
    tauri::async_runtime::spawn_blocking(move || {
        accounts
            .set_password(role, &secret)
            .map(|outcome| serde_json::json!({"hints": outcome.hints}))
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub fn lan_web_sessions(web: State<LanWeb>) -> Vec<acc_lan_web::Session> {
    web.0.accounts.sessions()
}
#[tauri::command]
pub fn lan_web_end_session(web: State<LanWeb>, id: Option<String>, app_state: State<'_, AppState>) {
    oplog::track_sync(
        &app_state,
        OpActor::Desktop,
        || lan_web_end_session_inner(web.clone(), id),
        |_| OpEntry::bare(OpAction::LanWebSessionEnd, &[]),
    )
}

/// [`lan_web_end_session`]'s body, without the history entry.
fn lan_web_end_session_inner(web: State<LanWeb>, id: Option<String>) {
    if let Some(id) = id {
        web.0.accounts.end_session(&id, Some("pc"));
    } else {
        web.0
            .accounts
            .end_all_sessions(acc_lan_web::accounts::close::SESSION_ENDED);
    }
}
#[tauri::command]
pub async fn lan_web_firewall(
    web: State<'_, LanWeb>,
    allow: bool,
    app_state: State<'_, AppState>,
) -> Result<acc_winperm::Firewall, String> {
    oplog::track(
        &app_state,
        OpActor::Desktop,
        lan_web_firewall_inner(web.clone(), allow),
        |r| allow.then(|| OpEntry::bare(OpAction::LanWebFirewallAllow, &[]).outcome(oplog::plain(r))),
    )
    .await
}

/// [`lan_web_firewall`]'s body, without the history entry.
async fn lan_web_firewall_inner(
    web: State<'_, LanWeb>,
    allow: bool,
) -> Result<acc_winperm::Firewall, String> {
    if allow {
        return web.0.allow_firewall_and_start().await;
    }
    let service = web.0.clone();
    tauri::async_runtime::spawn_blocking(move || service.firewall())
        .await
        .map_err(|e| e.to_string())
}
#[tauri::command]
pub async fn lan_web_probe_pc_number(
    web: State<'_, LanWeb>,
    number: u8,
) -> Result<serde_json::Value, String> {
    let (free, conflict, suggested) = web.0.probe_pc_number(number).await;
    Ok(serde_json::json!({"free": free, "conflict": conflict, "suggested": suggested}))
}
#[tauri::command]
pub fn lan_web_clear_lockout(web: State<LanWeb>, ip: std::net::IpAddr, role: Role, app_state: State<'_, AppState>) -> bool {
    oplog::track_sync(
        &app_state,
        OpActor::Desktop,
        || lan_web_clear_lockout_inner(web.clone(), ip, role),
        |_| OpEntry::bare(OpAction::LanWebLockoutClear, &[]),
    )
}

/// [`lan_web_clear_lockout`]'s body, without the history entry.
fn lan_web_clear_lockout_inner(web: State<LanWeb>, ip: std::net::IpAddr, role: Role) -> bool {
    web.0.accounts.clear_lockout(ip, role)
}
#[tauri::command]
pub fn lan_web_audit(web: State<LanWeb>) -> Vec<acc_lan_web::AuditEntry> {
    web.0.accounts.audit_tail(50)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn phone_limits_are_the_device_and_wallpaper_limits() {
        assert_eq!(
            acc_lan_web::device_files::MAX_MOTION_BYTES,
            acc_protocol::motion::MAX_MOTION_FILE_BYTES as usize
        );
        assert_eq!(acc_lan_web::device_files::MOTION_DIR, acc_protocol::motion::MOTION_DIR);
        assert_eq!(
            acc_lan_web::device_files::MAX_PHOTO_BYTES,
            acc_wallpaper::upload::MAX_PHOTO_BYTES
        );
        // Every name the phone may upload is one the PC's push accepts.
        let path = acc_lan_web::device_files::motion_path("wave.bin").unwrap();
        assert!(acc_protocol::motion::is_motion_file_path(&path));
    }

    #[test]
    fn transfer_progress_reaches_phones_with_its_bytes() {
        let payload = serde_json::to_string(&motion_files::MotionTransferProgressPayload {
            device_id: 4,
            path: "Motion/a.bin".into(),
            transferred_bytes: 4083,
            resumed_from_bytes: 0,
            total_bytes: Some(9000),
            retries: 1,
        })
        .unwrap();
        assert_eq!(
            transfer_event(&payload),
            Some(HostEvent::Transfer {
                device_id: 4,
                path: "Motion/a.bin".into(),
                done: 4083,
                total: Some(9000),
            })
        );
        assert_eq!(transfer_event("{}"), None);
    }

    #[test]
    fn the_pc_tab_switch_is_recorded_as_on_or_off() {
        let dir = tempfile::tempdir().unwrap();
        let log = acc_core::oplog::OpLog::new(dir.path().join("history.jsonl"));
        let recorded = |was_enabled, enabled| {
            log.record(configure_entry(was_enabled, enabled));
            let line = log.recent(1, &Default::default()).remove(0);
            (line["action"].clone(), line["params"].clone())
        };
        let switched = |on: bool| ("lan_web.enable".into(), serde_json::json!({ "enabled": on }));
        assert_eq!(recorded(false, true), switched(true));
        assert_eq!(recorded(true, false), switched(false));
        assert_eq!(
            recorded(true, true),
            ("lan_web.configure".into(), serde_json::json!({}))
        );
    }

    /// The watcher starts the server on an adapter change, so safe mode must not start it.
    /// `setup` needs a whole app, so this reads the source.
    #[test]
    fn the_network_watcher_is_started_only_outside_safe_mode() {
        const CALL: &str = "start_network_watcher(";
        let module = include_str!("lan_web.rs").split("#[cfg(test)]").next().unwrap();
        assert!(!module.contains(CALL));
        let setup = include_str!("lib.rs").replace("\r\n", "\n");
        assert_eq!(setup.matches(CALL).count(), 1);
        let (_, gated) = setup.split_once("if safe_mode.is_none() {").unwrap();
        let (gated, _) = gated.split_once("\n            }\n").unwrap();
        assert!(gated.contains(CALL));
    }

    #[tokio::test]
    async fn stop_all_requires_a_receiver_and_virtual_mode_reuses_live_services() {
        let dir = tempfile::tempdir().unwrap();
        let state = AppState::new(dir.path().into());
        state.serial.lock().unwrap().virtual_mode = false;
        assert_eq!(
            stop_all(&state, Actor::Pc).await,
            Err(CommandError::NotConnected)
        );
        state.serial.lock().unwrap().virtual_mode = true;
        // An invalid id fails without preventing later valid devices from receiving Stop.
        state.device_roster.replace(vec![
            acc_core::Device::new(1),
            acc_core::Device::new(255),
            acc_core::Device::new(2),
        ]);
        let mut events = state.lan_events.subscribe();
        let outcome = stop_all(&state, Actor::Pc).await.unwrap();
        assert_eq!(outcome.succeeded, [1, 2]);
        assert_eq!(outcome.failed, [255]);
        assert!(matches!(events.try_recv(), Ok(HostEvent::Device(_))));
    }

    #[test]
    fn an_undelivered_stop_on_a_playing_device_is_reported_failed() {
        let dir = tempfile::tempdir().unwrap();
        let state = AppState::new(dir.path().into());
        let reply = |motion_state| {
            device_dto(&state, &acc_core::Device { motion_state, ..acc_core::Device::new(1) })
        };
        let playing = reply(acc_core::MotionState::Playing);
        assert!(!stop_reached(false, &playing));
        assert!(stop_reached(true, &playing));
        assert!(stop_reached(false, &reply(acc_core::MotionState::Stopped)));
    }

    #[tokio::test]
    async fn stop_all_reaches_connected_devices_before_silent_ones() {
        let dir = tempfile::tempdir().unwrap();
        let state = AppState::new(dir.path().into());
        state.serial.lock().unwrap().virtual_mode = true;
        state.device_roster.replace(
            [(1, false), (2, true), (3, false), (4, true)]
                .into_iter()
                .map(|(id, is_connected)| acc_core::Device {
                    is_connected,
                    ..acc_core::Device::new(id)
                })
                .collect(),
        );
        // Virtual mode answers every id, so `succeeded` lists them in the order Stop was sent.
        let outcome = stop_all(&state, Actor::Pc).await.unwrap();
        assert_eq!(outcome.succeeded, [2, 4, 1, 3]);
    }

    #[tokio::test]
    async fn a_play_arriving_during_stop_all_does_not_cancel_its_stop() {
        let dir = tempfile::tempdir().unwrap();
        let state = AppState::new(dir.path().into());
        state.serial.lock().unwrap().virtual_mode = true;
        state
            .device_roster
            .replace(vec![acc_core::Device::new(1), acc_core::Device::new(2)]);
        crate::commands::device::motion_control(&state, 2, "Play", None)
            .await
            .unwrap();
        // Holding 전체 정지's own lock parks it between taking its tickets and its first Stop.
        let parked = state.lan_stop_all.lock().await;
        let stop = stop_all(&state, Actor::Pc);
        let play = async {
            // What both the phone's and the PC's motion paths do first.
            let lan = &state.lan_commands;
            assert!(lan.enqueue(2, &Actor::Pc, false).is_err());
            // A per-device Stop is let in, and does not take stop-all's own Stop away either.
            assert!(lan.enqueue(2, &Actor::Pc, true).is_ok());
            drop(parked);
        };
        let (outcome, ()) = tokio::join!(stop, play);
        // Device 2 answered its Play, so it is connected and goes first; device 1 never answered.
        assert_eq!(outcome.unwrap().succeeded, [2, 1]);
        assert!(state.lan_commands.enqueue(2, &Actor::Pc, false).is_ok());
        assert_eq!(
            device_dto(&state, &state.device_roster.snapshot()[1]).motion_state,
            "Stopped"
        );
    }
}
