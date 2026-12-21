//! Admin 바탕화면 tab (spec §3, §5.5, §7.5): photos from the admin's phone, a collage of 1–6 of
//! them, the fit and 이전 배경화면 복원, through the same `WallpaperService` as the PC.
//!
//! Independent of the 10-minute QR upload (port 48123, `acc_wallpaper::upload`): nothing here
//! starts, stops or reads that server or its token. Photos are kept in memory per admin session
//! until the collage is applied or the session's set is pushed out by a newer one.

use std::collections::HashMap;
use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Instant;

use acc_wallpaper::collage::{Crop, MAX_PHOTOS};
use acc_wallpaper::FitMode;
use bytes::Bytes;
use hyper::body::Incoming;
use hyper::{Request, StatusCode};
use serde::Deserialize;
use serde_json::{json, Value};

use super::admin::announce;
use super::bus::actor_of;
use super::http::{failure, json_reply, ok, read_bytes, read_json, Reply};
use super::Shared;
use crate::device_files::{is_phone_photo, wallpaper_error_code, MAX_PHOTO_BYTES};
use crate::Session;

/// Admin phones whose photos are kept at once (each up to 6 × 16 MB).
const MAX_PHOTO_SETS: usize = 2;

/// Photos by admin session: `(last touched, slots)`.
type Sets = HashMap<String, (Instant, Vec<Option<Bytes>>)>;

#[derive(Default)]
pub struct PhotoSets(Mutex<Sets>);

impl PhotoSets {
    fn lock(&self) -> std::sync::MutexGuard<'_, Sets> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn store(&self, session: &str, slot: usize, photo: Bytes) -> Vec<bool> {
        let mut sets = self.lock();
        if !sets.contains_key(session) && sets.len() >= MAX_PHOTO_SETS {
            let oldest = sets
                .iter()
                .min_by_key(|(_, (at, _))| *at)
                .map(|(id, _)| id.clone());
            if let Some(oldest) = oldest {
                sets.remove(&oldest);
            }
        }
        let (at, slots) = sets
            .entry(session.to_owned())
            .or_insert_with(|| (Instant::now(), vec![None; MAX_PHOTOS]));
        *at = Instant::now();
        slots[slot] = Some(photo);
        slots.iter().map(Option::is_some).collect()
    }

    fn stored(&self, session: &str) -> Vec<bool> {
        self.lock().get(session).map_or_else(
            || vec![false; MAX_PHOTOS],
            |(_, slots)| slots.iter().map(Option::is_some).collect(),
        )
    }

    fn photo(&self, session: &str, slot: usize) -> Option<Bytes> {
        self.lock().get(session)?.1.get(slot)?.clone()
    }

    pub(super) fn clear(&self, session: &str) {
        self.lock().remove(session);
    }
}

/// A `WallpaperError` text as a reply: `{error: "wallpaper", code}`.
fn wallpaper_failure(text: &str) -> Reply {
    let code = wallpaper_error_code(text);
    let status = match code {
        "WALLPAPER_UNSUPPORTED_FORMAT" | "WALLPAPER_DECODE" | "WALLPAPER_TOO_LARGE"
        | "WALLPAPER_COLLAGE" | "WALLPAPER_INVALID" => StatusCode::UNPROCESSABLE_ENTITY,
        "WALLPAPER_STORAGE" | "WALLPAPER_APPLY" | "WALLPAPER_UNKNOWN" => {
            StatusCode::INTERNAL_SERVER_ERROR
        }
        _ => StatusCode::CONFLICT,
    };
    json_reply(status, &json!({"error": "wallpaper", "code": code}))
}

/// The status plus which of this phone's slots hold a photo.
fn with_photos(shared: &Shared, session: &Session, status: Value) -> Value {
    json!({"status": status, "photos": shared.photos.stored(&session.id)})
}

/// `GET /api/wallpaper`.
pub(super) async fn status(shared: &Shared, session: &Session) -> Reply {
    match shared.host.wallpaper().await {
        Ok(status) => ok(&with_photos(shared, session, status)),
        Err(text) => wallpaper_failure(&text),
    }
}

/// `PUT /api/wallpaper/photos/{slot}`: one JPEG, PNG or WebP.
pub(super) async fn photo(
    request: Request<Incoming>,
    shared: &Shared,
    session: &Session,
    slot: usize,
) -> Reply {
    if slot >= MAX_PHOTOS {
        return failure(StatusCode::NOT_FOUND, "notFound");
    }
    let photo = match read_bytes(request, MAX_PHOTO_BYTES).await {
        Ok(photo) => photo,
        Err((status, code)) => {
            return json_reply(status, &json!({"error": code, "maxBytes": MAX_PHOTO_BYTES}))
        }
    };
    if !is_phone_photo(&photo) {
        return failure(StatusCode::UNSUPPORTED_MEDIA_TYPE, "format");
    }
    ok(&json!({"photos": shared.photos.store(&session.id, slot, photo)}))
}

#[derive(Deserialize)]
struct ComposeBody {
    /// In cell order.
    slots: Vec<SlotBody>,
}

#[derive(Deserialize)]
struct SlotBody {
    photo: usize,
    crop: Crop,
}

/// `POST /api/wallpaper/compose`: the collage, applied (one at a time).
pub(super) async fn compose(
    request: Request<Incoming>,
    shared: Arc<Shared>,
    session: Session,
) -> Reply {
    let slots = match read_json::<ComposeBody>(request).await {
        Ok(body) if (1..=MAX_PHOTOS).contains(&body.slots.len()) => body.slots,
        Ok(_) => return failure(StatusCode::BAD_REQUEST, "badRequest"),
        Err((status, code)) => return failure(status, code),
    };
    let photos: Option<Vec<(Bytes, Crop)>> = slots
        .iter()
        .map(|slot| Some((shared.photos.photo(&session.id, slot.photo)?, slot.crop)))
        .collect();
    let Some(photos) = photos else {
        return json_reply(
            StatusCode::CONFLICT,
            &json!({"error": "missing", "photos": shared.photos.stored(&session.id)}),
        );
    };
    if shared.composing.swap(true, Ordering::SeqCst) {
        return failure(StatusCode::CONFLICT, "busy");
    }
    // Its own task: the collage is applied even when the phone loses its connection meanwhile.
    let task = {
        let shared = shared.clone();
        let actor = actor_of(&session);
        tokio::spawn(async move { shared.host.wallpaper_apply(photos, actor).await })
    };
    let result = task.await;
    shared.composing.store(false, Ordering::SeqCst);
    match result {
        Ok(Ok(status)) => {
            shared.photos.clear(&session.id);
            announce(&shared, &session, "wallpaperApply", None, true);
            ok(&with_photos(&shared, &session, status))
        }
        Ok(Err(text)) => {
            announce(&shared, &session, "wallpaperApply", None, false);
            wallpaper_failure(&text)
        }
        Err(_) => failure(StatusCode::INTERNAL_SERVER_ERROR, "badRequest"),
    }
}

#[derive(Deserialize)]
struct FitBody {
    fit: FitMode,
}

/// `POST /api/wallpaper/fit`.
pub(super) async fn fit(request: Request<Incoming>, shared: &Shared, session: &Session) -> Reply {
    let Ok(body) = read_json::<FitBody>(request).await else {
        return failure(StatusCode::BAD_REQUEST, "badRequest");
    };
    let result = shared.host.wallpaper_fit(body.fit, actor_of(session)).await;
    announce(shared, session, "wallpaperFit", None, result.is_ok());
    match result {
        Ok(status) => ok(&with_photos(shared, session, status)),
        Err(text) => wallpaper_failure(&text),
    }
}

/// `POST /api/wallpaper/restore`.
pub(super) async fn restore(shared: &Shared, session: &Session) -> Reply {
    let result = shared.host.wallpaper_restore(actor_of(session)).await;
    announce(shared, session, "wallpaperRestore", None, result.is_ok());
    match result {
        Ok(status) => ok(&with_photos(shared, session, status)),
        Err(text) => wallpaper_failure(&text),
    }
}
