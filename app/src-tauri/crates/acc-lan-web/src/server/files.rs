//! Admin 파일 tab (spec §3: 장치 파일 view/edit, 모션 파일 transfer, 파일 관리; §7.5).
//!
//! The device work is the PC's own commands behind the [`Host`]; here are the phone's checks:
//! a path that is a plain device path, a body within its limit, one motion transfer at a time
//! (PC or phone), and a save that goes out only while the device still holds the version the
//! phone read (`409 conflict` otherwise).
//!
//! [`Host`]: crate::host::Host

use std::sync::atomic::Ordering;
use std::sync::Arc;

use hyper::body::Incoming;
use hyper::{Method, Request, StatusCode};
use serde::Deserialize;
use serde_json::json;

use super::admin::announce;
use super::bus::{self, actor_of};
use super::http::{failure, json_reply, ok, read_bytes, read_json_limited, Reply};
use super::Shared;
use crate::device_files::{
    content_hash, motion_path, valid_device_path, MAX_MOTION_BYTES, MAX_TEXT_BODY_BYTES,
};
use crate::host::{CommandError, FileSaveOutcome, MotionUploadStart};
use crate::Session;

fn error_reply(error: &CommandError) -> Reply {
    let (status, body) = bus::command_error(error);
    json_reply(status, &body)
}

/// `name`'s value in the query string, percent-decoded (UTF-8). `None` when absent or malformed.
pub(super) fn query_param(request: &Request<Incoming>, name: &str) -> Option<String> {
    let query = request.uri().query()?;
    query.split('&').find_map(|pair| {
        let (key, value) = pair.split_once('=').unwrap_or((pair, ""));
        (key == name).then(|| percent_decode(value)).flatten()
    })
}

fn percent_decode(text: &str) -> Option<String> {
    let mut bytes = Vec::with_capacity(text.len());
    let mut input = text.bytes();
    while let Some(byte) = input.next() {
        match byte {
            b'%' => {
                let hex = [input.next()?, input.next()?];
                let hex = std::str::from_utf8(&hex).ok()?;
                bytes.push(u8::from_str_radix(hex, 16).ok()?);
            }
            b'+' => bytes.push(b' '),
            other => bytes.push(other),
        }
    }
    String::from_utf8(bytes).ok()
}

/// The refusal when the device is unknown or a motion transfer holds the link.
fn not_ready(shared: &Shared, id: i32) -> Option<Reply> {
    if shared.hub.device(id).is_none() {
        return Some(failure(StatusCode::NOT_FOUND, "notFound"));
    }
    if shared.host.transfer_active() || shared.transferring.load(Ordering::SeqCst) {
        return Some(failure(StatusCode::CONFLICT, "busy"));
    }
    None
}

/// `GET /api/devices/{id}/files`: the flat listing.
pub(super) async fn list(shared: &Shared, id: i32) -> Reply {
    if let Some(reply) = not_ready(shared, id) {
        return reply;
    }
    match shared.host.files(id).await {
        Ok(entries) => ok(&json!({ "deviceId": id, "entries": entries })),
        Err(error) => error_reply(&error),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SaveBody {
    content: String,
    expected_hash: String,
}

/// `GET|PUT /api/devices/{id}/files/content?path=`.
pub(super) async fn content(
    request: Request<Incoming>,
    shared: Arc<Shared>,
    session: Session,
    id: i32,
) -> Reply {
    let Some(path) = query_param(&request, "path").filter(|p| valid_device_path(p)) else {
        return failure(StatusCode::BAD_REQUEST, "badPath");
    };
    if let Some(reply) = not_ready(&shared, id) {
        return reply;
    }
    if request.method() == Method::GET {
        return match shared.host.file_read(id, path.clone()).await {
            Ok(text) => ok(&json!({
                "deviceId": id, "path": path,
                "hash": content_hash(&text.content),
                "content": text.content,
                "deviceFileSize": text.device_file_size,
                "receivedBytes": text.received_bytes,
                "isTruncated": text.is_truncated,
                "saveBlocked": text.save_blocked,
                "outcome": text.outcome,
                "detail": text.detail,
            })),
            Err(error) => error_reply(&error),
        };
    }
    let body = match read_json_limited::<SaveBody>(request, MAX_TEXT_BODY_BYTES).await {
        Ok(body) if body.expected_hash.len() == 64 => body,
        Ok(_) => return failure(StatusCode::BAD_REQUEST, "badRequest"),
        Err((status, code)) => return failure(status, code),
    };
    // On its own task: a phone that drops the connection does not cut a save in half.
    let task = {
        let shared = shared.clone();
        let actor = actor_of(&session);
        let path = path.clone();
        tokio::spawn(async move {
            shared
                .host
                .file_save(id, path, body.content, body.expected_hash, actor)
                .await
        })
    };
    let Ok(result) = task.await else {
        return failure(StatusCode::INTERNAL_SERVER_ERROR, "badRequest");
    };
    match result {
        Ok(FileSaveOutcome::Done {
            success,
            outcome,
            detail,
        }) => {
            announce(&shared, &session, "fileSave", Some(id), success);
            ok(&json!({"saved": success, "outcome": outcome, "detail": detail, "path": path}))
        }
        Ok(FileSaveOutcome::Conflict { current_hash }) => {
            shared.accounts.audit(
                crate::audit::AuditEntry::new("admin_fileSaveConflict")
                    .session(&session)
                    .detail(json!({"deviceId": id, "path": path})),
            );
            json_reply(
                StatusCode::CONFLICT,
                &json!({"error": "conflict", "currentHash": current_hash}),
            )
        }
        Ok(FileSaveOutcome::Blocked { outcome }) => json_reply(
            StatusCode::CONFLICT,
            &json!({"error": "saveBlocked", "outcome": outcome}),
        ),
        Err(error) => {
            announce(&shared, &session, "fileSave", Some(id), false);
            error_reply(&error)
        }
    }
}

/// What an upload says about data the device already has: `start=resume`, or
/// `start=over&heldTotalBytes=&heldCrc32=` with the two numbers of the `choice` it answers. `Err` for
/// anything else, because a misread answer could delete a partial nobody gave up.
fn upload_start(request: &Request<Incoming>) -> Result<Option<MotionUploadStart>, ()> {
    let number = |name| query_param(request, name).and_then(|value| value.parse().ok()).ok_or(());
    match query_param(request, "start").as_deref() {
        None => Ok(None),
        Some("resume") => Ok(Some(MotionUploadStart::Resume)),
        Some("over") => Ok(Some(MotionUploadStart::StartOver {
            held_total_bytes: number("heldTotalBytes")?,
            held_crc32: number("heldCrc32")?,
        })),
        Some(_) => Err(()),
    }
}

/// `PUT /api/devices/{id}/motions?name=[&start=]`: the raw file. Answered once the PC holds the bytes
/// (`202`); the device transfer reports over the socket (`transfer` progress, then
/// `transferDone`), so a phone that locks its screen does not abort it.
///
/// When the device already holds something, `transferDone` carries `pushNeedsChoice` and a `choice`
/// instead of a result. The phone still has the file, asks, and uploads it again with `start`.
pub(super) async fn upload(
    request: Request<Incoming>,
    shared: Arc<Shared>,
    session: Session,
    id: i32,
) -> Reply {
    let Some(path) = query_param(&request, "name").and_then(|name| motion_path(&name)) else {
        return failure(StatusCode::BAD_REQUEST, "badName");
    };
    let Ok(start) = upload_start(&request) else {
        return failure(StatusCode::BAD_REQUEST, "badStart");
    };
    if shared.hub.device(id).is_none() {
        return failure(StatusCode::NOT_FOUND, "notFound");
    }
    if shared.host.transfer_active() || shared.transferring.swap(true, Ordering::SeqCst) {
        return failure(StatusCode::CONFLICT, "busy");
    }
    let bytes = match read_bytes(request, MAX_MOTION_BYTES).await {
        Ok(bytes) if !bytes.is_empty() => bytes,
        Ok(_) => {
            shared.transferring.store(false, Ordering::SeqCst);
            return failure(StatusCode::BAD_REQUEST, "empty");
        }
        Err((status, code)) => {
            shared.transferring.store(false, Ordering::SeqCst);
            return json_reply(
                status,
                &json!({"error": code, "maxBytes": MAX_MOTION_BYTES}),
            );
        }
    };
    let size = bytes.len();
    let actor = actor_of(&session);
    let task = shared.clone();
    let reply_path = path.clone();
    tokio::spawn(async move {
        let result = task
            .host
            .motion_upload(id, path.clone(), bytes.to_vec(), start, actor.clone())
            .await;
        task.transferring.store(false, Ordering::SeqCst);
        let payload = match &result {
            Ok(outcome) => json!({"deviceId": id, "path": path, "ok": outcome.success,
                "cancelled": outcome.cancelled, "outcome": outcome.outcome, "detail": outcome.detail, "choice": outcome.choice}),
            Err(error) => json!({"deviceId": id, "path": path, "ok": false, "cancelled": false,
                "outcome": "pushDeviceError", "detail": error.to_string()}),
        };
        let ok = result.as_ref().is_ok_and(|o| o.success);
        task.hub.event("transferDone", &actor, payload);
        // A question is not a result: nothing was uploaded and nothing failed.
        if !result.is_ok_and(|o| o.choice.is_some()) {
            announce(&task, &session, "motionUpload", Some(id), ok);
        }
    });
    json_reply(
        StatusCode::ACCEPTED,
        &json!({"accepted": true, "path": reply_path, "bytes": size}),
    )
}

/// `POST /api/devices/{id}/motions/cancel`.
pub(super) fn cancel(shared: &Shared, session: &Session) -> Reply {
    let cancelled = shared.host.motion_cancel(super::bus::actor_of(session));
    shared.accounts.audit(
        crate::audit::AuditEntry::new("admin_motionCancel")
            .session(session)
            .detail(json!({"cancelled": cancelled})),
    );
    ok(&json!({ "cancelled": cancelled }))
}
