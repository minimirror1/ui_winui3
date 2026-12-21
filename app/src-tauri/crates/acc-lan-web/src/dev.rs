//! Simulated devices for the standalone development harness and integration tests.
//!
//! The admin half mirrors the PC's rules where a phone can see them: the relay needs a 15 s
//! unlock window before a power command, a weekly send that meets a date override asks first, and
//! date-override edits are refused with the engine's codes (`invalidHours`, `invalidDates`,
//! `overlap`, `notFound`).
use crate::host::*;
use chrono::{Datelike, Duration as Days, NaiveDate, Utc};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tokio::sync::broadcast;

/// The relay window `device_relay_unlock` opens (`acc_protocol::relay`).
const RELAY_WINDOW: Duration = Duration::from_secs(15);

struct Admin {
    /// The server's week (what `ops_load_from_server` would answer).
    server: Vec<WeekDay>,
    /// What each device last stored (`MT_SC.TXT`).
    stored: HashMap<i32, Vec<WeekDay>>,
    overrides: Vec<Value>,
    relay: HashMap<i32, Instant>,
    next_id: u32,
}

pub struct SimHost {
    state: Mutex<StateSnapshot>,
    events: broadcast::Sender<HostEvent>,
    bus: std::sync::Arc<crate::server::CommandBus>,
    stop: tokio::sync::Mutex<()>,
    admin: Mutex<Admin>,
    scan_cancel: AtomicBool,
    /// Wall-clock delay per scanned id, so a test or the harness can watch progress.
    pub scan_step: Duration,
}

fn week(open: u16, close: u16) -> Vec<WeekDay> {
    DAYS.iter()
        .map(|day| WeekDay {
            day_of_week: (*day).into(),
            open_minutes: if *day == "SUN" { 0 } else { open },
            close_minutes: if *day == "SUN" { 0 } else { close },
        })
        .collect()
}

fn valid_days(days: &[WeekDay]) -> bool {
    days.len() == 7
        && DAYS.iter().all(|day| days.iter().any(|d| d.day_of_week == *day))
        && days.iter().all(|d| {
            (d.open_minutes == 0 && d.close_minutes == 0)
                || (d.open_minutes < d.close_minutes && d.close_minutes <= 23 * 60 + 59)
        })
}

fn date_of(value: &Value) -> Option<NaiveDate> {
    value.as_str()?.parse().ok()
}

fn in_scope(scope: &Value, id: i32) -> bool {
    let listed = scope["deviceIds"]
        .as_array()
        .is_some_and(|ids| ids.iter().any(|v| v.as_i64() == Some(i64::from(id))));
    match scope["type"].as_str() {
        Some("include") => listed,
        Some("exclude") => !listed,
        _ => true,
    }
}
impl Default for SimHost {
    fn default() -> Self {
        Self {
            state: Mutex::new(StateSnapshot {
                connection: ConnectionView {
                    connected: true,
                    virtual_mode: true,
                },
                devices: (1..=3)
                    .map(|id| DeviceView {
                        id,
                        name: format!("Device {id}"),
                        saved_name: None,
                        is_connected: id != 3,
                        motion_state: if id == 1 { "Playing" } else { "Paused" }.into(),
                        card_status: "Ready".into(),
                        has_error: false,
                        power_status: "ON".into(),
                        motion_current_time_ms: 42000,
                        motion_total_time_ms: 190000,
                        motion_progress: 42.0 / 190.0,
                        motion_data_count: 1,
                        status_message: String::new(),
                        last_response_at: None,
                    })
                    .collect(),
            }),
            events: broadcast::channel(256).0,
            bus: Default::default(),
            stop: Default::default(),
            admin: Mutex::new(Admin {
                server: week(600, 1320),
                stored: (1..=3).map(|id| (id, week(600, 1320))).collect(),
                overrides: Vec::new(),
                relay: HashMap::new(),
                next_id: 1,
            }),
            scan_cancel: AtomicBool::new(false),
            scan_step: Duration::from_millis(5),
        }
    }
}

impl SimHost {
    /// The device lines date overrides own this week: `[{deviceId, lines: [...]}]` for `ids`.
    fn override_lines(admin: &Admin, ids: &[i32]) -> Vec<Value> {
        let today = Utc::now().date_naive();
        ids.iter()
            .filter_map(|&id| {
                let lines: Vec<Value> = (0..7)
                    .map(|offset| today + Days::days(offset))
                    .filter_map(|date| {
                        let o = admin.overrides.iter().find(|o| {
                            o["enabled"] == true
                                && in_scope(&o["scope"], id)
                                && !o["conflictExclusions"].as_array().is_some_and(|list| {
                                    list.iter().any(|e| e["deviceId"] == id)
                                })
                                && date_of(&o["dateFrom"]).is_some_and(|from| from <= date)
                                && date_of(&o["dateTo"]).is_some_and(|to| date <= to)
                        })?;
                        let closed = o["kind"]["type"] == "closed";
                        Some(json!({
                            "day": DAYS[date.weekday().num_days_from_monday() as usize],
                            "date": date.to_string(), "overrideId": o["id"], "title": o["title"],
                            "value": {"closed": closed,
                                "openMinutes": if closed { json!(0) } else { o["kind"]["openMinutes"].clone() },
                                "closeMinutes": if closed { json!(0) } else { o["kind"]["closeMinutes"].clone() }},
                        }))
                    })
                    .collect();
                (!lines.is_empty()).then(|| json!({"deviceId": id, "lines": lines}))
            })
            .collect()
    }

    fn ids(&self, start: i32, end: i32) -> Vec<i32> {
        let (start, end) = (start.min(end), start.max(end));
        self.state()
            .devices
            .iter()
            .map(|d| d.id)
            .filter(|id| (start..=end).contains(id))
            .collect()
    }

    fn connected(&self, id: i32) -> Result<DeviceView, CommandError> {
        let device = self
            .state()
            .devices
            .into_iter()
            .find(|d| d.id == id)
            .ok_or(CommandError::NotFound)?;
        if !device.is_connected {
            return Err(CommandError::Device("timeout".into()));
        }
        Ok(device)
    }

    fn relay_view(admin: &Admin, id: i32) -> RelayView {
        let left = admin
            .relay
            .get(&id)
            .map(|until| until.saturating_duration_since(Instant::now()))
            .unwrap_or_default();
        RelayView {
            is_unlocked: !left.is_zero(),
            seconds_remaining: left.as_secs_f64().ceil() as i32,
        }
    }
}
impl Host for SimHost {
    fn pc_name(&self) -> String {
        "ACC2 development".into()
    }
    fn app_version(&self) -> String {
        env!("CARGO_PKG_VERSION").into()
    }
    fn state(&self) -> StateSnapshot {
        self.state.lock().unwrap().clone()
    }
    fn command_bus(&self) -> std::sync::Arc<crate::server::CommandBus> {
        self.bus.clone()
    }
    fn subscribe(&self) -> broadcast::Receiver<HostEvent> {
        self.events.subscribe()
    }
    fn motion(
        &self,
        id: i32,
        action: MotionAction,
        _actor: Actor,
    ) -> BoxFuture<'_, Result<Option<DeviceView>, CommandError>> {
        Box::pin(async move {
            let mut state = self.state.lock().unwrap();
            let d = state
                .devices
                .iter_mut()
                .find(|d| d.id == id)
                .ok_or(CommandError::NotFound)?;
            if !d.is_connected {
                return Err(CommandError::Device("offline".into()));
            }
            match action {
                MotionAction::Play | MotionAction::Repeat => d.motion_state = "Playing".into(),
                MotionAction::Pause => d.motion_state = "Paused".into(),
                MotionAction::Stop => {
                    d.motion_state = "Stopped".into();
                    d.motion_current_time_ms = 0;
                }
                MotionAction::Seek { seconds } => {
                    d.motion_current_time_ms = (seconds * 1000.0) as i64
                }
            }
            d.motion_progress =
                (d.motion_current_time_ms as f64 / d.motion_total_time_ms as f64).clamp(0.0, 1.0);
            let d = d.clone();
            let _ = self.events.send(HostEvent::Device(d.clone()));
            Ok(Some(d))
        })
    }
    fn stop_all(&self, actor: Actor) -> BoxFuture<'_, Result<StopAllOutcome, CommandError>> {
        Box::pin(async move {
            let tickets: Vec<_> = self
                .state()
                .devices
                .iter()
                .map(|d| (d.id, self.bus.enqueue(d.id, &actor)))
                .collect();
            let _stop = self.stop.lock().await;
            let mut outcome = StopAllOutcome::default();
            for (id, (number, queue)) in tickets {
                let _turn = queue.lock().await;
                if self.bus.still_latest(id, number).is_err() {
                    outcome.failed.push(id);
                    continue;
                }
                if self
                    .motion(id, MotionAction::Stop, actor.clone())
                    .await
                    .is_ok()
                {
                    outcome.succeeded.push(id);
                } else {
                    outcome.failed.push(id);
                }
            }
            Ok(outcome)
        })
    }
    fn motion_files(&self, id: i32) -> BoxFuture<'_, Result<Vec<MotionFileView>, CommandError>> {
        Box::pin(async move {
            if !self.state().devices.iter().any(|d| d.id == id) {
                return Err(CommandError::NotFound);
            }
            Ok(vec![MotionFileView {
                name: "demo.bin".into(),
                path: "Motion/demo.bin".into(),
                size: 1024,
            }])
        })
    }

    fn inspect(&self, id: i32) -> BoxFuture<'_, Result<Value, CommandError>> {
        Box::pin(async move {
            let device = self.connected(id)?;
            Ok(json!({
                "device": device, "pingMs": 38,
                "version": {"firmwareVersion": "2.4.1", "protocolVersion": "1.3.0", "error": null},
                "motors": (1..=4).map(|m| json!({"id": m, "displayId": format!("M{m}"), "motorType": "Servo",
                    "status": "Ready", "isError": false, "position": 512.0 * f64::from(m) / 4.0})).collect::<Vec<_>>(),
                "motorsError": null,
            }))
        })
    }
    fn relay(&self, id: i32, unlock: Option<bool>) -> RelayView {
        let mut admin = self.admin.lock().unwrap();
        match unlock {
            Some(true) => {
                admin.relay.insert(id, Instant::now() + RELAY_WINDOW);
            }
            Some(false) => {
                admin.relay.remove(&id);
            }
            None => {}
        }
        Self::relay_view(&admin, id)
    }
    fn power(
        &self,
        id: i32,
        on: bool,
        _actor: Actor,
    ) -> BoxFuture<'_, Result<PowerOutcome, CommandError>> {
        Box::pin(async move {
            let relay = Self::relay_view(&self.admin.lock().unwrap(), id);
            if !relay.is_unlocked {
                return Ok(PowerOutcome {
                    success: false,
                    error_detail: "Relay is not unlocked.".into(),
                    device: None,
                    relay,
                });
            }
            self.connected(id)?;
            let device = {
                let mut state = self.state.lock().unwrap();
                let d = state.devices.iter_mut().find(|d| d.id == id).ok_or(CommandError::NotFound)?;
                d.power_status = if on { "ON" } else { "OFF" }.into();
                d.clone()
            };
            let _ = self.events.send(HostEvent::Device(device.clone()));
            Ok(PowerOutcome {
                success: true,
                error_detail: String::new(),
                device: Some(device),
                relay: self.relay(id, Some(true)),
            })
        })
    }
    fn scan(
        &self,
        start: i32,
        end: i32,
        _actor: Actor,
    ) -> BoxFuture<'_, Result<ScanOutcome, CommandError>> {
        Box::pin(async move {
            if !(1..=254).contains(&start) || !(1..=254).contains(&end) {
                return Err(CommandError::Device("Device id must be 1..=254.".into()));
            }
            self.scan_cancel.store(false, Ordering::SeqCst);
            let total = (end - start + 1).max(0);
            let known = self.state().devices;
            let mut found = Vec::new();
            for (step, id) in (start..=end).enumerate() {
                if self.scan_cancel.swap(false, Ordering::SeqCst) {
                    return Ok(ScanOutcome { devices: found, cancelled: true });
                }
                tokio::time::sleep(self.scan_step).await;
                if let Some(d) = known.iter().find(|d| d.id == id && d.is_connected) {
                    found.push(d.clone());
                }
                let _ = self.events.send(HostEvent::Progress { kind: "scan", done: step as i32 + 1, total });
            }
            // Like `device_scan`: a finished scan replaces the roster (offline devices drop out).
            self.state.lock().unwrap().devices = found.clone();
            let _ = self.events.send(HostEvent::Devices(found.clone()));
            Ok(ScanOutcome { devices: found, cancelled: false })
        })
    }
    fn scan_cancel(&self) -> bool {
        !self.scan_cancel.swap(true, Ordering::SeqCst)
    }
    fn connection(
        &self,
        action: ConnectionAction,
        _actor: Actor,
    ) -> BoxFuture<'_, Result<ConnectionView, CommandError>> {
        Box::pin(async move {
            let view = {
                let mut state = self.state.lock().unwrap();
                state.connection.connected = action == ConnectionAction::Reconnect;
                state.connection
            };
            let _ = self.events.send(HostEvent::Connection(view));
            Ok(view)
        })
    }
    fn schedule_load(&self) -> BoxFuture<'_, Value> {
        Box::pin(async move {
            let days = self.admin.lock().unwrap().server.clone();
            json!({"success": true, "fromCache": false, "message": "Loaded operating hours from server.", "code": null,
                "schedule": {"storeId": "dev-store", "storeName": "Dev store", "timezone": "Asia/Seoul", "modifiedAt": null, "days": days, "checksum": 0}})
        })
    }
    fn schedule_save(&self, days: Vec<WeekDay>, _actor: Actor) -> BoxFuture<'_, Value> {
        Box::pin(async move {
            if !valid_days(&days) {
                return json!({"success": false, "fromCache": false, "code": "invalid_days", "message": "Invalid days.", "schedule": null});
            }
            self.admin.lock().unwrap().server = days;
            self.schedule_load().await
        })
    }
    fn schedule_compare(
        &self,
        days: Vec<WeekDay>,
        start: i32,
        end: i32,
    ) -> BoxFuture<'_, Result<Value, CommandError>> {
        Box::pin(async move {
            let admin = self.admin.lock().unwrap();
            let results: Vec<Value> = self.ids(start, end).into_iter().map(|id| {
                if self.connected(id).is_err() {
                    return json!({"deviceId": id, "status": "error", "days": [], "message": "timeout"});
                }
                let stored = admin.stored.get(&id).cloned().unwrap_or_default();
                let rows: Vec<Value> = days.iter().map(|day| {
                    let device = stored.iter().find(|d| d.day_of_week == day.day_of_week);
                    let diff = device != Some(day);
                    json!({"dayOfWeek": day.day_of_week, "hasDeviceData": device.is_some(), "isDiff": diff,
                        "serverOpenMinutes": day.open_minutes, "serverCloseMinutes": day.close_minutes,
                        "serverIsClosed": day.open_minutes == 0 && day.close_minutes == 0,
                        "deviceOpenMinutes": device.map_or(0, |d| d.open_minutes), "deviceCloseMinutes": device.map_or(0, |d| d.close_minutes),
                        "deviceIsClosed": device.is_some_and(|d| d.open_minutes == 0 && d.close_minutes == 0), "diffFields": []})
                }).collect();
                let status = if rows.iter().any(|r| r["isDiff"] == true) { "diff" } else { "match" };
                json!({"deviceId": id, "status": status, "days": rows, "message": "OK"})
            }).collect();
            Ok(Value::Array(results))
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
            if !valid_days(&days) {
                return Err(CommandError::Device("Operating hours must cover all seven days.".into()));
            }
            if !self.state().connection.connected {
                return Err(CommandError::NotConnected);
            }
            let ids = self.ids(start, end);
            let conflicts = Self::override_lines(&self.admin.lock().unwrap(), &ids);
            if !conflicts.is_empty() && choice.is_none() {
                return Ok(SendOutcome::Conflict { devices: Value::Array(conflicts) });
            }
            let mut results = Vec::new();
            for (step, id) in ids.iter().enumerate() {
                let ok = self.connected(*id).is_ok();
                let mut admin = self.admin.lock().unwrap();
                if ok {
                    let mut sent = days.clone();
                    if choice == Some(ConflictChoice::KeepOverrides) {
                        // The device keeps its override lines; the rest is the weekly schedule.
                        for conflict in conflicts.iter().filter(|c| c["deviceId"] == *id) {
                            for line in conflict["lines"].as_array().into_iter().flatten() {
                                if let Some(day) = sent.iter_mut().find(|d| line["day"] == d.day_of_week.as_str()) {
                                    day.open_minutes = line["value"]["openMinutes"].as_u64().unwrap_or(0) as u16;
                                    day.close_minutes = line["value"]["closeMinutes"].as_u64().unwrap_or(0) as u16;
                                }
                            }
                        }
                    }
                    admin.stored.insert(*id, sent);
                    if choice == Some(ConflictChoice::OverwriteExclude) && conflicts.iter().any(|c| c["deviceId"] == *id) {
                        for o in admin.overrides.iter_mut() {
                            if in_scope(&o["scope"], *id) {
                                if let Some(list) = o["conflictExclusions"].as_array_mut() {
                                    list.push(json!({"deviceId": id, "at": Utc::now(), "actor": actor.session_key()}));
                                }
                            }
                        }
                    }
                }
                results.push(json!({"deviceId": id, "success": ok, "checksum": 0, "message": if ok { "OK" } else { "timeout" }}));
                let _ = self.events.send(HostEvent::Progress { kind: "send", done: step as i32 + 1, total: ids.len() as i32 });
            }
            Ok(SendOutcome::Sent { results: Value::Array(results) })
        })
    }
    fn overrides(&self) -> Value {
        let admin = self.admin.lock().unwrap();
        let ids: Vec<i32> = self.state().devices.iter().map(|d| d.id).collect();
        let lines: Vec<Value> = Self::override_lines(&admin, &ids)
            .into_iter()
            .flat_map(|device| {
                let id = device["deviceId"].clone();
                device["lines"].as_array().cloned().unwrap_or_default().into_iter().map(move |line| {
                    json!({"deviceId": id, "day": line["day"], "desired": line["value"], "converged": true,
                        "desiredSource": {"type": "override", "id": line["overrideId"], "date": line["date"]}})
                })
            })
            .collect();
        json!({"overrides": admin.overrides, "lineView": lines, "jobs": [], "devices": ids,
            "today": Utc::now().date_naive(), "timeZoneId": "Asia/Seoul", "workerRunning": false})
    }
    fn override_edit(&self, edit: OverrideEdit, actor: Actor) -> Value {
        let mut admin = self.admin.lock().unwrap();
        let refuse = |code: &str| json!({"id": null, "error": {"code": code}});
        match edit {
            OverrideEdit::Reconcile => json!({"id": null, "error": null}),
            OverrideEdit::Delete { id } => {
                let before = admin.overrides.len();
                admin.overrides.retain(|o| o["id"] != id.as_str());
                if admin.overrides.len() == before { refuse("notFound") } else { json!({"id": id, "error": null}) }
            }
            OverrideEdit::SetEnabled { id, enabled } => match admin.overrides.iter_mut().find(|o| o["id"] == id.as_str()) {
                Some(o) => {
                    o["enabled"] = json!(enabled);
                    json!({"id": id, "error": null})
                }
                None => refuse("notFound"),
            },
            OverrideEdit::Upsert { mut input } => {
                let (Some(from), Some(to)) = (date_of(&input["dateFrom"]), date_of(&input["dateTo"])) else {
                    return refuse("invalidDates");
                };
                if to < from {
                    return refuse("invalidDates");
                }
                if input["kind"]["type"] == "hours" {
                    let open = input["kind"]["openMinutes"].as_u64().unwrap_or(0);
                    let close = input["kind"]["closeMinutes"].as_u64().unwrap_or(0);
                    if open >= close || close > 23 * 60 + 59 {
                        return refuse("invalidHours");
                    }
                } else if input["kind"]["type"] != "closed" {
                    return refuse("invalidHours");
                }
                let id = match input["id"].as_str() {
                    Some(id) if admin.overrides.iter().any(|o| o["id"] == id) => id.to_owned(),
                    Some(_) => return refuse("notFound"),
                    None => {
                        admin.next_id += 1;
                        format!("ovr-{}", admin.next_id)
                    }
                };
                if input["enabled"] != false {
                    if let Some(other) = admin.overrides.iter().find(|o| {
                        o["id"] != id.as_str() && o["enabled"] == true
                            && date_of(&o["dateFrom"]).is_some_and(|f| f <= to)
                            && date_of(&o["dateTo"]).is_some_and(|t| from <= t)
                    }) {
                        return json!({"id": null, "error": {"code": "overlap", "title": other["title"]}});
                    }
                }
                input["id"] = json!(id);
                input["enabled"] = json!(input["enabled"] != false);
                input["actor"] = json!(actor.session_key());
                input["updatedAt"] = json!(Utc::now());
                let existing = admin.overrides.iter_mut().find(|o| o["id"] == id.as_str());
                match existing {
                    Some(o) => {
                        input["conflictExclusions"] = o["conflictExclusions"].clone();
                        input["createdAt"] = o["createdAt"].clone();
                        *o = input;
                    }
                    None => {
                        input["conflictExclusions"] = json!([]);
                        input["createdAt"] = json!(Utc::now());
                        admin.overrides.push(input);
                    }
                }
                json!({"id": id, "error": null})
            }
        }
    }
    fn store_status(&self) -> Value {
        json!({"storeId": "dev-store", "storeName": "Dev store", "pcId": "dev-pc", "pcName": self.pc_name(),
            "baseUrl": "http://localhost", "apiKeyPresent": true, "syncEnabled": true, "servicesRunning": false})
    }
    fn store_test(&self) -> BoxFuture<'_, Result<Value, CommandError>> {
        Box::pin(async move {
            Ok(json!({"overall": "pass", "totalMs": 42, "steps": [
                {"id": "baseUrl", "status": "pass", "elapsedMs": 1},
                {"id": "storeLookup", "status": "pass", "elapsedMs": 41}]}))
        })
    }
}
