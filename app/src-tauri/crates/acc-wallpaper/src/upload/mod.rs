//! The page a phone opens from the QR code, and the few requests it makes. Plain HTTP on the store
//! network; nothing is loaded from or sent to anywhere else.
//!
//! The address holds a random token that is good for one phone and ten minutes. Photos stay in
//! memory until the session ends.

mod session;

use std::convert::Infallible;
use std::net::{IpAddr, SocketAddr};
use std::sync::Arc;
use std::time::{Duration, Instant};

use bytes::Bytes;
use chrono::Utc;
use http_body_util::{BodyExt, Full, Limited};
use hyper::body::Incoming;
use hyper::header::{HeaderValue, CONTENT_TYPE};
use hyper::service::service_fn;
use hyper::{Method, Request, Response, StatusCode};
use hyper_util::rt::{TokioIo, TokioTimer};
use image::RgbImage;
use serde::Deserialize;
use serde_json::json;
use tokio::net::TcpListener;
use tokio::runtime::Handle;
use tokio::sync::{oneshot, Semaphore};
use tokio::task::{JoinHandle, JoinSet};

use crate::collage::{self, Crop, LAYOUTS, MAX_PHOTOS};
use crate::{photo, Monitor, WallpaperError};

use session::Refusal;
pub use session::{Phase, Session, SESSION_TTL};

/// One photo. The page scales photos down first, so a real one is a few MB at most.
pub const MAX_PHOTO_BYTES: usize = 16 * 1024 * 1024;
const MAX_JSON_BYTES: usize = 16 * 1024;
/// A browser opens about six.
const MAX_CONNECTIONS: usize = 16;
const HEADER_TIMEOUT: Duration = Duration::from_secs(15);
const BODY_TIMEOUT: Duration = Duration::from_secs(90);

const PAGE: &str = include_str!("../../mobile/index.html");
const GONE_PAGE: &str = include_str!("../../mobile/gone.html");
const BUSY_PAGE: &str = include_str!("../../mobile/busy.html");
const CSS: &str = include_str!("../../mobile/app.css");
const APP_JS: &str = include_str!("../../mobile/app.js");
const LOGIC_JS: &str = include_str!("../../mobile/logic.js");
const STRINGS_JS: &str = include_str!("../../mobile/strings.js");

const HTML: &str = "text/html; charset=utf-8";
const JAVASCRIPT: &str = "text/javascript; charset=utf-8";

/// What the server needs from the rest of the app.
pub trait Host: Send + Sync + 'static {
    /// Shown on the phone, so staff can tell which PC they are changing.
    fn pc_name(&self) -> String;
    fn monitor(&self) -> Monitor;
    /// Makes the collage the wallpaper. Blocking.
    fn apply(&self, collage: RgbImage, count: usize) -> Result<(), WallpaperError>;
    /// The session has a new [`Phase`]. Only pass it on: calling [`crate::PhoneUpload`] from here can
    /// wait for the very server that is waiting for this.
    fn session_changed(&self);
}

/// A running server. Dropping it stops it as well, but only [`Self::stop`] waits for the port.
pub struct Server {
    pub session: Arc<Session>,
    stop: Option<oneshot::Sender<()>>,
    task: JoinHandle<()>,
}

impl Server {
    /// Binds `address` and serves until `ttl` is over or [`Self::stop`]. Callers must have made
    /// sure that the firewall lets the port in: binding without a rule makes Windows ask the user,
    /// and a "cancel" there creates a lasting block rule.
    pub fn start(
        runtime: &Handle,
        address: SocketAddr,
        ttl: Duration,
        host: Arc<dyn Host>,
    ) -> Result<Self, WallpaperError> {
        let listener = std::net::TcpListener::bind(address).map_err(|error| {
            use std::io::ErrorKind;
            match error.kind() {
                // Windows says "denied" for a port another program holds exclusively or Hyper-V has
                // reserved.
                ErrorKind::AddrInUse | ErrorKind::PermissionDenied => {
                    WallpaperError::PortInUse(address.port())
                }
                _ => WallpaperError::Server(error),
            }
        })?;
        listener
            .set_nonblocking(true)
            .map_err(WallpaperError::Server)?;
        let session = Session::new(ttl, Instant::now())
            .map_err(|error| WallpaperError::Server(std::io::Error::other(error.to_string())))?;
        let session = Arc::new(session);
        let (stop, stopped) = oneshot::channel();
        let _guard = runtime.enter();
        let listener = TcpListener::from_std(listener).map_err(WallpaperError::Server)?;
        let task = runtime.spawn(serve(listener, session.clone(), host, stopped));
        Ok(Self {
            session,
            stop: Some(stop),
            task,
        })
    }

    /// Ends the session and waits until the port is free. Blocking.
    pub fn stop(mut self, runtime: &Handle) {
        self.session.end(Phase::Stopped);
        drop(self.stop.take());
        let _ = runtime.block_on(self.task);
    }
}

async fn serve(
    listener: TcpListener,
    session: Arc<Session>,
    host: Arc<dyn Host>,
    mut stopped: oneshot::Receiver<()>,
) {
    let slots = Arc::new(Semaphore::new(MAX_CONNECTIONS));
    // Dropped at the end, which cuts every open connection.
    let mut connections = JoinSet::new();
    let deadline = tokio::time::sleep_until(session.deadline().into());
    tokio::pin!(deadline);
    let end = loop {
        while connections.try_join_next().is_some() {}
        let accepted = tokio::select! {
            accepted = listener.accept() => accepted,
            () = &mut deadline => break Phase::Expired,
            _ = &mut stopped => break Phase::Stopped,
        };
        let (stream, peer) = match accepted {
            Ok(connection) => connection,
            Err(error) => {
                // One client's failed handshake, or out of sockets: either way, not a busy loop.
                tracing::warn!(%error, "wallpaper upload: accept failed");
                tokio::time::sleep(Duration::from_millis(100)).await;
                continue;
            }
        };
        let Ok(permit) = slots.clone().try_acquire_owned() else {
            continue;
        };
        let (session, host) = (session.clone(), host.clone());
        connections.spawn(async move {
            let _permit = permit;
            let service = service_fn(|request| {
                let (session, host) = (session.clone(), host.clone());
                async move { Ok::<_, Infallible>(respond(request, peer.ip(), session, host).await) }
            });
            // Errors here are phones that went away.
            let _ = hyper::server::conn::http1::Builder::new()
                .timer(TokioTimer::new())
                .header_read_timeout(HEADER_TIMEOUT)
                .serve_connection(TokioIo::new(stream), service)
                .await;
        });
    };
    drop(listener);
    if session.end(end) {
        host.session_changed();
    }
}

type Reply = Response<Full<Bytes>>;

async fn respond(
    request: Request<Incoming>,
    phone: IpAddr,
    session: Arc<Session>,
    host: Arc<dyn Host>,
) -> Reply {
    let path = request.uri().path().to_owned();
    let Some((token, route)) = path
        .strip_prefix("/u/")
        .map(|rest| rest.split_once('/').unwrap_or((rest, "")))
    else {
        return plain(StatusCode::NOT_FOUND);
    };
    if let Err(refusal) = session.admit(token, phone, Instant::now()) {
        let (status, page, code) = match refusal {
            Refusal::Gone => (StatusCode::GONE, GONE_PAGE, "expired"),
            Refusal::Busy => (StatusCode::FORBIDDEN, BUSY_PAGE, "busy"),
        };
        return if route.is_empty() {
            reply(status, HTML, page)
        } else {
            failure(status, code, None)
        };
    }

    match (request.method(), route) {
        (&Method::GET, "") => {
            if session.opened() {
                host.session_changed();
            }
            reply(
                StatusCode::OK,
                HTML,
                PAGE.replace("__BASE__", session.token()),
            )
        }
        (&Method::GET, "app.css") => reply(StatusCode::OK, "text/css; charset=utf-8", CSS),
        (&Method::GET, "app.js") => reply(StatusCode::OK, JAVASCRIPT, APP_JS),
        (&Method::GET, "logic.js") => reply(StatusCode::OK, JAVASCRIPT, LOGIC_JS),
        (&Method::GET, "strings.js") => reply(StatusCode::OK, JAVASCRIPT, STRINGS_JS),
        (&Method::GET, "api/session") => describe(&session, host.as_ref()),
        (&Method::POST, "api/editing") => editing(request, &session, host.as_ref()).await,
        (&Method::POST, "api/compose") => compose(request, session, host).await,
        (method, route) => match route
            .strip_prefix("api/photos/")
            .and_then(|slot| slot.parse().ok())
            .filter(|slot| *slot < MAX_PHOTOS)
        {
            Some(slot) if method == Method::GET => match session.photo(slot) {
                // The stored bytes are a JPEG, PNG or WebP; browsers look at the content.
                Some(photo) => reply(StatusCode::OK, "image/jpeg", photo),
                None => plain(StatusCode::NOT_FOUND),
            },
            Some(slot) if method == Method::PUT => {
                store(slot, request, &session, host.as_ref()).await
            }
            _ => plain(StatusCode::NOT_FOUND),
        },
    }
}

fn describe(session: &Session, host: &dyn Host) -> Reply {
    let monitor = host.monitor();
    json_reply(
        StatusCode::OK,
        &json!({
            "pc": host.pc_name(),
            "monitor": { "width": monitor.width, "height": monitor.height },
            "layouts": LAYOUTS,
            "secondsLeft": session.deadline().saturating_duration_since(Instant::now()).as_secs(),
            "stored": session.stored(),
            "maxPhotoBytes": MAX_PHOTO_BYTES,
        }),
    )
}

#[derive(Deserialize)]
struct Editing {
    count: usize,
}

async fn editing(request: Request<Incoming>, session: &Session, host: &dyn Host) -> Reply {
    match read_json::<Editing>(request).await {
        Ok(Editing { count }) if (1..=MAX_PHOTOS).contains(&count) => {
            if session.phase() != Phase::Composing && session.advance(Phase::Editing { count }) {
                host.session_changed();
            }
            plain(StatusCode::NO_CONTENT)
        }
        Ok(_) => failure(StatusCode::BAD_REQUEST, "invalid", None),
        Err((status, code)) => failure(status, code, None),
    }
}

async fn store(
    slot: usize,
    request: Request<Incoming>,
    session: &Session,
    host: &dyn Host,
) -> Reply {
    if session.phase() == Phase::Composing {
        return failure(StatusCode::CONFLICT, "composing", None);
    }
    if session.advance(Phase::Receiving) {
        host.session_changed();
    }
    let photo = match read_body(request, MAX_PHOTO_BYTES).await {
        Ok(photo) => photo,
        Err((status, code)) => return failure(status, code, None),
    };
    if photo::phone_format(&photo).is_err() {
        return failure(StatusCode::UNSUPPORTED_MEDIA_TYPE, "format", None);
    }
    session.store(slot, photo);
    plain(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
struct Compose {
    /// In cell order.
    slots: Vec<Slot>,
}

#[derive(Deserialize)]
struct Slot {
    photo: usize,
    crop: Crop,
}

async fn compose(request: Request<Incoming>, session: Arc<Session>, host: Arc<dyn Host>) -> Reply {
    let slots = match read_json::<Compose>(request).await {
        Ok(request) => request.slots,
        Err((status, code)) => return failure(status, code, None),
    };
    let count = slots.len();
    if !(1..=MAX_PHOTOS).contains(&count) {
        return failure(StatusCode::BAD_REQUEST, "invalid", None);
    }
    let photos: Option<Vec<(Bytes, Crop)>> = slots
        .iter()
        .map(|slot| Some((session.photo(slot.photo)?, slot.crop)))
        .collect();
    // The page sends the missing ones again.
    let Some(photos) = photos else {
        return failure(StatusCode::CONFLICT, "missing", None);
    };
    if !session.begin_compose() {
        return failure(StatusCode::CONFLICT, "composing", None);
    }
    host.session_changed();

    // Everything up to the new phase happens in the blocking task: it finishes even when the phone
    // loses its connection meanwhile.
    let outcome = tokio::task::spawn_blocking(move || {
        let slots: Vec<(&[u8], Crop)> = photos.iter().map(|(p, crop)| (&p[..], *crop)).collect();
        let outcome = collage::compose(&slots, host.monitor()).and_then(|image| {
            if session.phase().is_over() {
                return Err(WallpaperError::Invalid("the session is over"));
            }
            host.apply(image, count)
        });
        let phase = match &outcome {
            Ok(()) => Phase::Applied {
                at: Utc::now(),
                count,
            },
            Err(error) => {
                tracing::warn!(%error, "wallpaper upload: collage failed");
                Phase::Failed {
                    detail: error.to_string(),
                }
            }
        };
        if session.advance(phase) {
            host.session_changed();
        }
        outcome
    })
    .await;
    match outcome {
        Ok(Ok(())) => plain(StatusCode::NO_CONTENT),
        Ok(Err(error)) => failure(
            StatusCode::INTERNAL_SERVER_ERROR,
            "apply",
            Some(error.to_string()),
        ),
        Err(_) => failure(StatusCode::INTERNAL_SERVER_ERROR, "apply", None),
    }
}

/// The status and error code of a request that was not understood.
type Refused = (StatusCode, &'static str);

async fn read_body(request: Request<Incoming>, limit: usize) -> Result<Bytes, Refused> {
    let body = Limited::new(request.into_body(), limit).collect();
    match tokio::time::timeout(BODY_TIMEOUT, body).await {
        Ok(Ok(body)) => Ok(body.to_bytes()),
        Ok(Err(error)) if error.is::<http_body_util::LengthLimitError>() => {
            Err((StatusCode::PAYLOAD_TOO_LARGE, "tooLarge"))
        }
        Ok(Err(_)) => Err((StatusCode::BAD_REQUEST, "invalid")),
        Err(_) => Err((StatusCode::REQUEST_TIMEOUT, "timeout")),
    }
}

async fn read_json<T: serde::de::DeserializeOwned>(
    request: Request<Incoming>,
) -> Result<T, Refused> {
    let body = read_body(request, MAX_JSON_BYTES).await?;
    serde_json::from_slice(&body).map_err(|_| (StatusCode::BAD_REQUEST, "invalid"))
}

fn plain(status: StatusCode) -> Reply {
    reply(status, "text/plain", "")
}

/// `error` is a stable code the page has a sentence for.
fn failure(status: StatusCode, error: &str, detail: Option<String>) -> Reply {
    json_reply(status, &json!({ "error": error, "detail": detail }))
}

fn json_reply(status: StatusCode, value: &serde_json::Value) -> Reply {
    reply(status, "application/json", value.to_string())
}

fn reply(status: StatusCode, content_type: &'static str, body: impl Into<Bytes>) -> Reply {
    let mut reply = Response::new(Full::new(body.into()));
    *reply.status_mut() = status;
    let headers = reply.headers_mut();
    headers.insert(CONTENT_TYPE, HeaderValue::from_static(content_type));
    for (name, value) in [
        ("cache-control", "no-store"),
        // The address is the key: do not pass it on.
        ("referrer-policy", "no-referrer"),
        ("x-content-type-options", "nosniff"),
        (
            "content-security-policy",
            "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; \
             img-src 'self' blob: data:; base-uri 'self'; form-action 'none'; \
             frame-ancestors 'none'",
        ),
    ] {
        headers.insert(name, HeaderValue::from_static(value));
    }
    reply
}

#[cfg(test)]
mod tests;
