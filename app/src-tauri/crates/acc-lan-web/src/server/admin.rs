//! The Admin routes (spec §3 Admin column, §7.5). Each one hands the work to the [`Host`], which
//! runs the PC's own command code; here are the checks a phone must pass first (the 1.5 s hold,
//! a full week), the audit line and the `admin` event every other screen toasts.
//!
//! [`Host`]: crate::host::Host

use std::sync::atomic::Ordering;
use std::sync::Arc;

use hyper::body::Incoming;
use hyper::{Method, Request, StatusCode};
use serde::Deserialize;
use serde_json::{json, Value};

use super::bus::{self, actor_of};
use super::http::{failure, json_reply, ok, read_json, Reply};
use super::Shared;
use crate::audit::AuditEntry;
use crate::host::{
    CommandError, ConflictChoice, ConnectionAction, OverrideEdit, SendOutcome, WeekDay, DAYS,
};
use crate::Session;

/// The press-and-hold a power command needs on the phone (spec §3: replaces slide-to-unlock).
pub const POWER_HOLD_MS: u64 = 1500;
/// The widest scan the PC's dialog allows.
const ID_RANGE: std::ops::RangeInclusive<i32> = 1..=254;

fn error_reply(error: &CommandError) -> Reply {
    let (status, body) = bus::command_error(error);
    json_reply(status, &body)
}

/// The audit line and the actor toast for an admin action that changed something.
pub(super) fn announce(
    shared: &Shared,
    session: &Session,
    action: &str,
    device_id: Option<i32>,
    ok: bool,
) {
    shared.accounts.audit(
        AuditEntry::new(&format!("admin_{action}"))
            .session(session)
            .detail(json!({"deviceId": device_id, "ok": ok})),
    );
    shared.hub.event(
        "admin",
        &actor_of(session),
        json!({"action": action, "deviceId": device_id, "ok": ok}),
    );
}

pub(super) async fn inspect(shared: &Shared, id: i32) -> Reply {
    if shared.hub.device(id).is_none() {
        return failure(StatusCode::NOT_FOUND, "notFound");
    }
    match shared.host.inspect(id).await {
        Ok(value) => ok(&value),
        Err(error) => error_reply(&error),
    }
}

#[derive(Deserialize)]
struct RelayBody {
    unlock: bool,
}

pub(super) async fn relay(
    request: Request<Incoming>,
    shared: &Shared,
    session: &Session,
    id: i32,
) -> Reply {
    let Ok(body) = read_json::<RelayBody>(request).await else {
        return failure(StatusCode::BAD_REQUEST, "badRequest");
    };
    if shared.hub.device(id).is_none() {
        return failure(StatusCode::NOT_FOUND, "notFound");
    }
    let relay = shared.host.relay(id, Some(body.unlock), actor_of(session));
    shared.accounts.audit(
        AuditEntry::new(if body.unlock {
            "admin_relayUnlock"
        } else {
            "admin_relayLock"
        })
        .session(session)
        .detail(json!({"deviceId": id})),
    );
    ok(&json!({ "relay": relay }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PowerBody {
    cmd_id: String,
    on: bool,
    #[serde(default)]
    hold: bool,
    #[serde(default)]
    held_ms: u64,
}

/// `POST /api/devices/{id}/power`: only after a full 1.5 s hold, only inside the relay window,
/// once per `cmdId`.
pub(super) async fn power(
    request: Request<Incoming>,
    shared: Arc<Shared>,
    session: Session,
    id: i32,
) -> Reply {
    let body = match read_json::<PowerBody>(request).await {
        Ok(body) if bus::valid_cmd_id(&body.cmd_id) => body,
        _ => return failure(StatusCode::BAD_REQUEST, "badRequest"),
    };
    if !body.hold || body.held_ms < POWER_HOLD_MS {
        return failure(StatusCode::CONFLICT, "holdRequired");
    }
    if shared.hub.device(id).is_none() {
        return failure(StatusCode::NOT_FOUND, "notFound");
    }
    let on = body.on;
    let run = {
        let shared = shared.clone();
        let session = session.clone();
        async move {
            let action = if on { "powerOn" } else { "powerOff" };
            match shared.host.power(id, on, actor_of(&session)).await {
                Ok(outcome) if outcome.success => {
                    announce(&shared, &session, action, Some(id), true);
                    (StatusCode::OK, json!({ "outcome": outcome }))
                }
                Ok(outcome) => (
                    StatusCode::CONFLICT,
                    json!({"error": "relayLocked", "relay": outcome.relay}),
                ),
                Err(error) => {
                    announce(&shared, &session, action, Some(id), false);
                    bus::command_error(&error)
                }
            }
        }
    };
    let (status, mut answer) = shared.bus.once(&session, &body.cmd_id, run).await;
    answer["cmdId"] = json!(body.cmd_id);
    json_reply(status, &answer)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ScanBody {
    start_id: i32,
    end_id: i32,
}

/// `POST /api/devices/scan`: answered at once; progress and the result arrive over the socket
/// (`progress` `scan`, then `scan`).
pub(super) async fn scan(request: Request<Incoming>, shared: Arc<Shared>, session: Session) -> Reply {
    let Ok(body) = read_json::<ScanBody>(request).await else {
        return failure(StatusCode::BAD_REQUEST, "badRequest");
    };
    if !ID_RANGE.contains(&body.start_id) || !ID_RANGE.contains(&body.end_id) {
        return failure(StatusCode::BAD_REQUEST, "badRequest");
    }
    if shared.scanning.swap(true, Ordering::SeqCst) {
        return failure(StatusCode::CONFLICT, "busy");
    }
    let actor = actor_of(&session);
    shared.accounts.audit(
        AuditEntry::new("admin_scan")
            .session(&session)
            .detail(json!({"startId": body.start_id, "endId": body.end_id})),
    );
    shared.hub.event(
        "admin",
        &actor,
        json!({"action": "scan", "deviceId": null, "ok": true}),
    );
    let task = shared.clone();
    tokio::spawn(async move {
        let result = task
            .host
            .scan(body.start_id, body.end_id, actor.clone())
            .await;
        task.scanning.store(false, Ordering::SeqCst);
        let payload = match result {
            Ok(outcome) => json!({"ok": true, "cancelled": outcome.cancelled, "found": outcome.devices.len()}),
            Err(error) => json!({"ok": false, "error": error.to_string()}),
        };
        task.hub.event("scan", &actor, payload);
    });
    json_reply(StatusCode::ACCEPTED, &json!({"accepted": true}))
}

pub(super) fn scan_cancel(shared: &Shared, session: &Session) -> Reply {
    let cancelled = shared.host.scan_cancel(actor_of(session));
    shared
        .accounts
        .audit(AuditEntry::new("admin_scanCancel").session(session));
    ok(&json!({ "cancelled": cancelled }))
}

pub(super) async fn connection(
    shared: &Shared,
    session: &Session,
    action: ConnectionAction,
) -> Reply {
    let name = match action {
        ConnectionAction::Reconnect => "reconnect",
        ConnectionAction::Disconnect => "disconnect",
    };
    let result = shared.host.connection(action, actor_of(session)).await;
    announce(shared, session, name, None, result.is_ok());
    match result {
        Ok(connection) => ok(&json!({ "connection": connection })),
        Err(error) => error_reply(&error),
    }
}

/// Exactly the seven days, Monday to Sunday, each once.
fn full_week(days: &[WeekDay]) -> bool {
    days.len() == 7 && DAYS.iter().all(|day| days.iter().any(|d| d.day_of_week == *day))
}

#[derive(Deserialize)]
struct DaysBody {
    days: Vec<WeekDay>,
}

pub(super) async fn schedule(
    request: Request<Incoming>,
    shared: &Shared,
    session: &Session,
) -> Reply {
    if request.method() == Method::GET {
        return ok(&shared.host.schedule_load().await);
    }
    let body = match read_json::<DaysBody>(request).await {
        Ok(body) if full_week(&body.days) => body,
        _ => return failure(StatusCode::BAD_REQUEST, "badRequest"),
    };
    let result = shared
        .host
        .schedule_save(body.days, actor_of(session))
        .await;
    let saved = result["success"] == true;
    announce(shared, session, "scheduleSave", None, saved);
    ok(&result)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RangeBody {
    days: Vec<WeekDay>,
    start_id: Option<i32>,
    end_id: Option<i32>,
    #[serde(default)]
    choice: Option<ConflictChoice>,
}

/// The roster's first and last id when the phone names no range.
fn range(shared: &Shared, body: &RangeBody) -> Option<(i32, i32)> {
    let (_, state) = shared.hub.snapshot();
    let ids = state.devices.iter().map(|d| d.id);
    let start = body.start_id.or_else(|| ids.clone().min())?;
    let end = body.end_id.or_else(|| ids.max())?;
    (ID_RANGE.contains(&start) && ID_RANGE.contains(&end)).then_some((start, end))
}

pub(super) async fn compare(request: Request<Incoming>, shared: &Shared) -> Reply {
    let body = match read_json::<RangeBody>(request).await {
        Ok(body) if full_week(&body.days) => body,
        _ => return failure(StatusCode::BAD_REQUEST, "badRequest"),
    };
    let Some((start, end)) = range(shared, &body) else {
        return failure(StatusCode::CONFLICT, "noDevices");
    };
    match shared.host.schedule_compare(body.days, start, end).await {
        Ok(results) => ok(&json!({ "results": results })),
        Err(error) => error_reply(&error),
    }
}

/// 「장치로 보내기」: a send that would meet date overrides answers `409 conflict` with the
/// devices and lines, and goes out only once the phone repeats it with a `choice`.
pub(super) async fn send(request: Request<Incoming>, shared: &Shared, session: &Session) -> Reply {
    let body = match read_json::<RangeBody>(request).await {
        Ok(body) if full_week(&body.days) => body,
        _ => return failure(StatusCode::BAD_REQUEST, "badRequest"),
    };
    let Some((start, end)) = range(shared, &body) else {
        return failure(StatusCode::CONFLICT, "noDevices");
    };
    let result = shared
        .host
        .schedule_send(body.days, start, end, body.choice, actor_of(session))
        .await;
    match result {
        Ok(SendOutcome::Conflict { devices }) => json_reply(
            StatusCode::CONFLICT,
            &json!({"error": "conflict", "devices": devices}),
        ),
        Ok(SendOutcome::Sent { results }) => {
            let all = results
                .as_array()
                .is_some_and(|list| list.iter().all(|r| r["success"] == true));
            announce(shared, session, "scheduleSend", None, all);
            ok(&json!({"results": results, "choice": body.choice}))
        }
        Err(error) => {
            announce(shared, session, "scheduleSend", None, false);
            error_reply(&error)
        }
    }
}

#[derive(Deserialize)]
struct UpsertBody {
    input: Value,
}

pub(super) async fn overrides(
    request: Request<Incoming>,
    shared: &Shared,
    session: &Session,
) -> Reply {
    if request.method() == Method::GET {
        return ok(&shared.host.overrides());
    }
    let body = match read_json::<UpsertBody>(request).await {
        Ok(body) if body.input.is_object() => body,
        _ => return failure(StatusCode::BAD_REQUEST, "badRequest"),
    };
    override_edit(shared, session, OverrideEdit::Upsert { input: body.input })
}

#[derive(Deserialize)]
struct EnabledBody {
    enabled: bool,
}

pub(super) async fn override_enabled(
    request: Request<Incoming>,
    shared: &Shared,
    session: &Session,
    id: String,
) -> Reply {
    let Ok(body) = read_json::<EnabledBody>(request).await else {
        return failure(StatusCode::BAD_REQUEST, "badRequest");
    };
    override_edit(
        shared,
        session,
        OverrideEdit::SetEnabled {
            id,
            enabled: body.enabled,
        },
    )
}

/// A refusal (`error: {code}`) is a normal answer, as on the PC: the sheet shows it by the field.
pub(super) fn override_edit(shared: &Shared, session: &Session, edit: OverrideEdit) -> Reply {
    let action = match &edit {
        OverrideEdit::Upsert { .. } => "overrideSave",
        OverrideEdit::Delete { .. } => "overrideDelete",
        OverrideEdit::SetEnabled { enabled: true, .. } => "overrideEnable",
        OverrideEdit::SetEnabled { .. } => "overrideDisable",
        OverrideEdit::Reconcile => "overrideReconcile",
    };
    let result = shared.host.override_edit(edit, actor_of(session));
    if result["error"].is_null() {
        announce(shared, session, action, None, true);
    }
    ok(&result)
}

pub(super) fn store(shared: &Shared) -> Reply {
    let (_, state) = shared.hub.snapshot();
    ok(&json!({
        "store": shared.host.store_status(),
        "connection": state.connection,
        "pc": {
            "number": format!("{:02}", shared.identity.pc_number),
            "host": format!("acc-{:02}.local", shared.identity.pc_number),
            "address": shared.identity.address,
            "port": shared.port,
            "version": shared.host.app_version(),
            "name": shared.host.pc_name(),
            "devices": state.devices.iter().filter(|d| d.is_connected).count(),
        },
    }))
}

pub(super) async fn store_test(shared: &Shared, session: &Session) -> Reply {
    let result = shared.host.store_test(actor_of(session)).await;
    shared.accounts.audit(
        AuditEntry::new("admin_storeTest")
            .session(session)
            .detail(json!({"ok": result.as_ref().is_ok_and(|r| r["overall"] == "pass")})),
    );
    match result {
        Ok(report) => ok(&json!({ "report": report })),
        Err(error) => error_reply(&error),
    }
}
