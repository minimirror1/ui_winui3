//! Routes and who may use them (spec §3, §7.5). Every `/api` route has one [`Access`]; staff on
//! an admin route get 403, no session gets 401.

use std::net::{IpAddr, SocketAddr};
use std::sync::Arc;
use std::time::Instant;

use hyper::body::Incoming;
use hyper::header::{COOKIE, USER_AGENT};
use hyper::{Method, Request, StatusCode};
use serde::Deserialize;
use serde_json::json;

use super::http::{
    csrf_ok, csrf_ok_for, failure, host_ok, json_reply, no_content, ok, read_json, with_cookie,
    Reply,
};
use super::{admin, assets, bus, files, wallpaper, ws, Shared};
use crate::audit::AuditEntry;
use crate::auth::password::Verification;
use crate::auth::session::{clear_cookie, set_cookie, token_from_cookie_header, Client, Lookup};
use crate::host::{ConnectionAction, MotionAction, OverrideEdit};
use crate::{Attempt, Role, Session};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Access {
    Public,
    /// Staff or admin.
    Session,
    Admin,
}

/// One `/api` route (or `/ws`) with its parameters.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Route {
    Info,
    Login,
    SessionGet,
    Logout,
    State,
    StopAll,
    Motion(i32),
    Motions(i32),
    /// `GET /api/devices/{id}`: the card plus the relay window.
    Device(i32),
    Inspect(i32),
    Relay(i32),
    Power(i32),
    Scan,
    ScanCancel,
    /// GET (server week) / PUT (save to the server).
    Schedule,
    ScheduleCompare,
    /// Send the week to devices (with the date-override conflict question).
    ScheduleSync,
    /// GET (snapshot) / POST (add or change).
    Overrides,
    OverridesReconcile,
    OverrideDelete(String),
    OverrideEnabled(String),
    Audit,
    Store,
    StoreTest,
    Reconnect,
    Disconnect,
    Sessions,
    Peers,
    PeerIdentity,
    EndSession(String),
    /// `GET`: the device's file listing.
    Files(i32),
    /// `GET` (read) / `PUT` (hash-guarded save) `?path=`.
    FileContent(i32),
    /// `PUT ?name=`: a motion file from the phone.
    MotionUpload(i32),
    MotionCancel(i32),
    Wallpaper,
    WallpaperPhoto(usize),
    WallpaperCompose,
    WallpaperFit,
    WallpaperRestore,
    Ws,
    /// Known path, wrong method.
    MethodNotAllowed,
    NotFound,
}

impl Route {
    pub fn parse(method: &Method, path: &str) -> Self {
        let segments: Vec<&str> = path.trim_end_matches('/').split('/').skip(1).collect();
        let m = method;
        match segments.as_slice() {
            ["ws"] if m == Method::GET => Self::Ws,
            ["api", "info"] if m == Method::GET => Self::Info,
            ["api", "auth", "login"] if m == Method::POST => Self::Login,
            ["api", "auth", "session"] if m == Method::GET => Self::SessionGet,
            ["api", "auth", "session"] if m == Method::DELETE => Self::Logout,
            ["api", "state"] if m == Method::GET => Self::State,
            ["api", "stop-all"] if m == Method::POST => Self::StopAll,
            ["api", "devices", id, "motion"] if m == Method::POST => {
                id.parse().map_or(Self::NotFound, Self::Motion)
            }
            ["api", "devices", id, "motions"] if m == Method::GET => {
                id.parse().map_or(Self::NotFound, Self::Motions)
            }
            ["api", "devices", id, "motions"] if m == Method::PUT => {
                id.parse().map_or(Self::NotFound, Self::MotionUpload)
            }
            ["api", "devices", id, "motions", "cancel"] if m == Method::POST => {
                id.parse().map_or(Self::NotFound, Self::MotionCancel)
            }
            ["api", "devices", id, "files"] if m == Method::GET => {
                id.parse().map_or(Self::NotFound, Self::Files)
            }
            ["api", "devices", id, "files", "content"] if m == Method::GET || m == Method::PUT => {
                id.parse().map_or(Self::NotFound, Self::FileContent)
            }
            ["api", "wallpaper"] if m == Method::GET => Self::Wallpaper,
            ["api", "wallpaper", "photos", slot] if m == Method::PUT => {
                slot.parse().map_or(Self::NotFound, Self::WallpaperPhoto)
            }
            ["api", "wallpaper", "compose"] if m == Method::POST => Self::WallpaperCompose,
            ["api", "wallpaper", "fit"] if m == Method::POST => Self::WallpaperFit,
            ["api", "wallpaper", "restore"] if m == Method::POST => Self::WallpaperRestore,
            ["api", "devices", "scan"] if m == Method::POST => Self::Scan,
            ["api", "devices", "scan", "cancel"] if m == Method::POST => Self::ScanCancel,
            ["api", "devices", id] if m == Method::GET => {
                id.parse().map_or(Self::NotFound, Self::Device)
            }
            ["api", "devices", id, "inspect"] if m == Method::GET => {
                id.parse().map_or(Self::NotFound, Self::Inspect)
            }
            ["api", "devices", id, "relay"] if m == Method::POST => {
                id.parse().map_or(Self::NotFound, Self::Relay)
            }
            ["api", "devices", id, "power"] if m == Method::POST => {
                id.parse().map_or(Self::NotFound, Self::Power)
            }
            ["api", "schedule"] if m == Method::GET || m == Method::PUT => Self::Schedule,
            ["api", "schedule", "compare"] if m == Method::POST => Self::ScheduleCompare,
            ["api", "schedule", "sync"] if m == Method::POST => Self::ScheduleSync,
            ["api", "schedule", "overrides"] if m == Method::GET || m == Method::POST => {
                Self::Overrides
            }
            ["api", "schedule", "overrides", "reconcile"] if m == Method::POST => {
                Self::OverridesReconcile
            }
            ["api", "schedule", "overrides", id] if m == Method::DELETE => {
                Self::OverrideDelete((*id).to_owned())
            }
            ["api", "schedule", "overrides", id, "enabled"] if m == Method::POST => {
                Self::OverrideEnabled((*id).to_owned())
            }
            ["api", "audit"] if m == Method::GET => Self::Audit,
            ["api", "store"] if m == Method::GET => Self::Store,
            ["api", "store", "test"] if m == Method::POST => Self::StoreTest,
            ["api", "connection", "reconnect"] if m == Method::POST => Self::Reconnect,
            ["api", "connection", "disconnect"] if m == Method::POST => Self::Disconnect,
            ["api", "sessions"] if m == Method::GET => Self::Sessions,
            ["api", "peers"] if m == Method::GET => Self::Peers,
            ["api", "peer", "identity"] if m == Method::GET => Self::PeerIdentity,
            ["api", "sessions", id] if m == Method::DELETE => Self::EndSession((*id).to_owned()),
            ["ws"]
            | ["api", "info" | "state" | "stop-all" | "sessions" | "peers"]
            | ["api", "peer", "identity"]
            | ["api", "auth", "login" | "session"]
            | ["api", "devices", _, "motion" | "motions" | "inspect" | "relay" | "power" | "files"]
            | ["api", "devices", _, "files", "content"]
            | ["api", "devices", _, "motions", "cancel"]
            | ["api", "wallpaper"]
            | ["api", "wallpaper", "photos", _]
            | ["api", "wallpaper", "compose" | "fit" | "restore"]
            | ["api", "devices", _]
            | ["api", "schedule" | "audit" | "store"]
            | ["api", "schedule", "compare" | "sync" | "overrides"]
            | ["api", "store", "test"]
            | ["api", "connection", "reconnect" | "disconnect"]
            | ["api", "sessions", _] => Self::MethodNotAllowed,
            _ => Self::NotFound,
        }
    }

    pub fn access(&self) -> Access {
        match self {
            Self::Info
            | Self::Login
            | Self::PeerIdentity
            | Self::MethodNotAllowed
            | Self::NotFound => Access::Public,
            Self::SessionGet
            | Self::Logout
            | Self::State
            | Self::StopAll
            | Self::Motion(_)
            | Self::Motions(_)
            | Self::Peers
            | Self::Ws => Access::Session,
            Self::Sessions
            | Self::EndSession(_)
            | Self::Device(_)
            | Self::Inspect(_)
            | Self::Relay(_)
            | Self::Power(_)
            | Self::Scan
            | Self::ScanCancel
            | Self::Schedule
            | Self::ScheduleCompare
            | Self::ScheduleSync
            | Self::Overrides
            | Self::OverridesReconcile
            | Self::OverrideDelete(_)
            | Self::OverrideEnabled(_)
            | Self::Audit
            | Self::Store
            | Self::StoreTest
            | Self::Reconnect
            | Self::Disconnect
            | Self::Files(_)
            | Self::FileContent(_)
            | Self::MotionUpload(_)
            | Self::MotionCancel(_)
            | Self::Wallpaper
            | Self::WallpaperPhoto(_)
            | Self::WallpaperCompose
            | Self::WallpaperFit
            | Self::WallpaperRestore => Access::Admin,
        }
    }

    /// The body is a raw file instead of JSON.
    pub fn is_upload(&self) -> bool {
        matches!(self, Self::MotionUpload(_) | Self::WallpaperPhoto(_))
    }

    /// A distinct number per variant. No wildcard arm: a new route does not compile until it is
    /// numbered here, and [`ROUTE_COUNT`] then makes the census test ask for its sample.
    #[cfg(test)]
    fn ordinal(&self) -> usize {
        match self {
            Self::Info => 0,
            Self::Login => 1,
            Self::SessionGet => 2,
            Self::Logout => 3,
            Self::State => 4,
            Self::StopAll => 5,
            Self::Motion(_) => 6,
            Self::Motions(_) => 7,
            Self::Device(_) => 8,
            Self::Inspect(_) => 9,
            Self::Relay(_) => 10,
            Self::Power(_) => 11,
            Self::Scan => 12,
            Self::ScanCancel => 13,
            Self::Schedule => 14,
            Self::ScheduleCompare => 15,
            Self::ScheduleSync => 16,
            Self::Overrides => 17,
            Self::OverridesReconcile => 18,
            Self::OverrideDelete(_) => 19,
            Self::OverrideEnabled(_) => 20,
            Self::Audit => 21,
            Self::Store => 22,
            Self::StoreTest => 23,
            Self::Reconnect => 24,
            Self::Disconnect => 25,
            Self::Sessions => 26,
            Self::Peers => 27,
            Self::PeerIdentity => 28,
            Self::EndSession(_) => 29,
            Self::Files(_) => 30,
            Self::FileContent(_) => 31,
            Self::MotionUpload(_) => 32,
            Self::MotionCancel(_) => 33,
            Self::Wallpaper => 34,
            Self::WallpaperPhoto(_) => 35,
            Self::WallpaperCompose => 36,
            Self::WallpaperFit => 37,
            Self::WallpaperRestore => 38,
            Self::Ws => 39,
            Self::MethodNotAllowed => 40,
            Self::NotFound => 41,
        }
    }
}

/// Variants of [`Route`], including `MethodNotAllowed` and `NotFound`.
#[cfg(test)]
const ROUTE_COUNT: usize = 42;

/// One request per real route (method + path, every method a path accepts), so tests can walk
/// the whole API: the Staff 403 matrix, the CSRF checks on every state change, … The unit test
/// below proves every [`Route`] variant appears.
const CENSUS: [(&str, &str); 45] = [
    ("GET", "/api/info"),
    ("POST", "/api/auth/login"),
    ("GET", "/api/auth/session"),
    ("DELETE", "/api/auth/session"),
    ("GET", "/api/state"),
    ("POST", "/api/stop-all"),
    ("POST", "/api/devices/1/motion"),
    ("GET", "/api/devices/1/motions"),
    ("GET", "/api/devices/1"),
    ("GET", "/api/devices/1/inspect"),
    ("POST", "/api/devices/1/relay"),
    ("POST", "/api/devices/1/power"),
    ("POST", "/api/devices/scan"),
    ("POST", "/api/devices/scan/cancel"),
    ("GET", "/api/schedule"),
    ("PUT", "/api/schedule"),
    ("POST", "/api/schedule/compare"),
    ("POST", "/api/schedule/sync"),
    ("GET", "/api/schedule/overrides"),
    ("POST", "/api/schedule/overrides"),
    ("POST", "/api/schedule/overrides/reconcile"),
    ("DELETE", "/api/schedule/overrides/ovr-1"),
    ("POST", "/api/schedule/overrides/ovr-1/enabled"),
    ("GET", "/api/audit"),
    ("GET", "/api/store"),
    ("POST", "/api/store/test"),
    ("POST", "/api/connection/reconnect"),
    ("POST", "/api/connection/disconnect"),
    ("GET", "/api/sessions"),
    ("GET", "/api/peers"),
    ("GET", "/api/peer/identity"),
    ("DELETE", "/api/sessions/some-id"),
    ("GET", "/api/devices/1/files"),
    ("GET", "/api/devices/1/files/content?path=Setting/MT_SC.TXT"),
    ("PUT", "/api/devices/1/files/content?path=Setting/MT_SC.TXT"),
    ("PUT", "/api/devices/1/motions?name=census.bin"),
    ("POST", "/api/devices/1/motions/cancel"),
    ("GET", "/api/wallpaper"),
    ("PUT", "/api/wallpaper/photos/0"),
    ("POST", "/api/wallpaper/compose"),
    ("POST", "/api/wallpaper/fit"),
    ("POST", "/api/wallpaper/restore"),
    ("GET", "/ws"),
    // Not routes: what the router answers for a known path with the wrong method or no path.
    ("PATCH", "/api/state"),
    ("GET", "/api/nothing-here"),
];

/// One entry of [`census`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RouteSample {
    pub method: &'static str,
    /// Path and query.
    pub path: &'static str,
    pub access: Access,
    /// POST/PUT/DELETE: needs `X-ACC-Request: 1`, a same-origin request and the right body type.
    pub changes_state: bool,
    /// The body is a raw file (`application/octet-stream` / `image/*`) instead of JSON.
    pub upload: bool,
}

/// Every route of the API with its access rule (see [`CENSUS`]); `MethodNotAllowed`/`NotFound`
/// samples are left out.
pub fn census() -> Vec<RouteSample> {
    CENSUS
        .iter()
        .filter_map(|&(method, path)| {
            let parsed = Method::from_bytes(method.as_bytes()).ok()?;
            let route = Route::parse(&parsed, path.split('?').next().unwrap_or(path));
            if matches!(route, Route::MethodNotAllowed | Route::NotFound) {
                return None;
            }
            Some(RouteSample {
                method,
                path,
                access: route.access(),
                changes_state: matches!(parsed, Method::POST | Method::PUT | Method::DELETE),
                upload: route.is_upload(),
            })
        })
        .collect()
}

pub(crate) async fn respond(
    request: Request<Incoming>,
    peer: SocketAddr,
    shared: Arc<Shared>,
) -> Reply {
    if !host_ok(request.headers()) {
        return failure(StatusCode::MISDIRECTED_REQUEST, "badHost");
    }
    let path = request.uri().path().to_owned();
    let is_api = path == "/ws" || path == "/api" || path.starts_with("/api/");
    if !is_api {
        if request.method() != Method::GET && request.method() != Method::HEAD {
            return failure(StatusCode::METHOD_NOT_ALLOWED, "badRequest");
        }
        if path.starts_with("/assets/") {
            return assets::asset(&path, request.headers())
                .unwrap_or_else(|| failure(StatusCode::NOT_FOUND, "notFound"));
        }
        return assets::index(request.headers());
    }
    if *shared.stopping.borrow() {
        return failure(StatusCode::SERVICE_UNAVAILABLE, "serverStopping");
    }

    let route = Route::parse(request.method(), &path);
    let ip = peer.ip();
    match route {
        Route::NotFound => return failure(StatusCode::NOT_FOUND, "notFound"),
        Route::MethodNotAllowed => return failure(StatusCode::METHOD_NOT_ALLOWED, "badRequest"),
        Route::Info => return info(&request, &shared),
        Route::PeerIdentity => return peer_identity(&shared),
        Route::Login => {
            if !csrf_ok(&request) {
                return failure(StatusCode::FORBIDDEN, "forbidden");
            }
            return login(request, ip, &shared).await;
        }
        _ => {}
    }

    // Everything else needs a session.
    let token = request
        .headers()
        .get(COOKIE)
        .and_then(|v| v.to_str().ok())
        .and_then(token_from_cookie_header)
        .map(str::to_owned);
    let session = match token.as_deref().map(|token| shared.accounts.lookup(token)) {
        Some(Lookup::Valid(session)) => session,
        Some(Lookup::Expired(_)) => {
            return with_cookie(
                failure(StatusCode::UNAUTHORIZED, "expired"),
                &clear_cookie(),
            )
        }
        // A cookie the server no longer knows (ended, expired and already swept, from before a
        // restart) is cleared too, so the phone stops sending it.
        Some(Lookup::Unknown) => {
            return with_cookie(
                failure(StatusCode::UNAUTHORIZED, "unauthorized"),
                &clear_cookie(),
            )
        }
        None => return failure(StatusCode::UNAUTHORIZED, "unauthorized"),
    };
    if route.access() == Access::Admin && session.role != Role::Admin {
        return failure(StatusCode::FORBIDDEN, "forbidden");
    }
    let changes_state = matches!(
        *request.method(),
        Method::POST | Method::PUT | Method::DELETE
    );
    if changes_state && !csrf_ok_for(&request, route.is_upload()) {
        return failure(StatusCode::FORBIDDEN, "forbidden");
    }

    match route {
        Route::SessionGet => ok(&session_json(&session, &shared)),
        Route::Logout => {
            shared.accounts.end_session(&session.id, None);
            with_cookie(no_content(), &clear_cookie())
        }
        Route::State => {
            let (seq, state) = shared.hub.snapshot();
            ok(&json!({
                "seq": seq, "serverStartId": shared.hub.start_id(),
                "serverTime": shared.clock.now(), "state": state,
            }))
        }
        Route::StopAll => command(request, shared, session, None).await,
        Route::Motion(id) => command(request, shared, session, Some(id)).await,
        Route::Motions(id) => motions(&shared, id).await,
        Route::Device(id) => device_detail(&shared, id),
        Route::Inspect(id) => admin::inspect(&shared, id).await,
        Route::Relay(id) => admin::relay(request, &shared, &session, id).await,
        Route::Power(id) => admin::power(request, shared, session, id).await,
        Route::Scan => admin::scan(request, shared, session).await,
        Route::ScanCancel => admin::scan_cancel(&shared, &session),
        Route::Schedule => admin::schedule(request, &shared, &session).await,
        Route::ScheduleCompare => admin::compare(request, &shared).await,
        Route::ScheduleSync => admin::send(request, &shared, &session).await,
        Route::Overrides => admin::overrides(request, &shared, &session).await,
        Route::OverridesReconcile => admin::override_edit(&shared, &session, OverrideEdit::Reconcile),
        Route::OverrideDelete(id) => {
            admin::override_edit(&shared, &session, OverrideEdit::Delete { id })
        }
        Route::OverrideEnabled(id) => admin::override_enabled(request, &shared, &session, id).await,
        Route::Audit => ok(&json!({"entries": shared.accounts.audit_tail(50)})),
        Route::Store => admin::store(&shared),
        Route::StoreTest => admin::store_test(&shared, &session).await,
        Route::Reconnect => {
            admin::connection(&shared, &session, ConnectionAction::Reconnect).await
        }
        Route::Disconnect => {
            admin::connection(&shared, &session, ConnectionAction::Disconnect).await
        }
        Route::Sessions => {
            let sessions: Vec<_> = shared
                .accounts
                .sessions()
                .into_iter()
                .map(|s| {
                    json!({
                        "id": s.id, "role": s.role, "label": s.label, "clientIp": s.client_ip,
                        "userAgent": s.user_agent, "createdAt": s.created_at,
                        "expiresAt": s.expires_at, "lastSeenAt": s.last_seen_at,
                        "current": s.id == session.id,
                    })
                })
                .collect();
            ok(&json!({ "sessions": sessions }))
        }
        Route::Peers => {
            // A switcher refresh is deliberately bounded: dead mDNS cache entries are retained
            // as offline rows, while live peers are verified through their small identity route.
            if request
                .uri()
                .query()
                .is_some_and(|q| q.split('&').any(|p| p == "refresh=1"))
            {
                shared.peers.refresh();
            }
            ok(&json!({"peers": shared.peers.list()}))
        }
        Route::EndSession(id) => {
            let by = format!("admin {}", session.label);
            match shared.accounts.end_session(&id, Some(&by)) {
                Some(_) => {
                    admin::announce(&shared, &session, "sessionEnd", None, true);
                    no_content()
                }
                None => failure(StatusCode::NOT_FOUND, "notFound"),
            }
        }
        Route::Files(id) => files::list(&shared, id).await,
        Route::FileContent(id) => files::content(request, shared, session, id).await,
        Route::MotionUpload(id) => files::upload(request, shared, session, id).await,
        Route::MotionCancel(_) => files::cancel(&shared, &session),
        Route::Wallpaper => wallpaper::status(&shared, &session).await,
        Route::WallpaperPhoto(slot) => wallpaper::photo(request, &shared, &session, slot).await,
        Route::WallpaperCompose => wallpaper::compose(request, shared, session).await,
        Route::WallpaperFit => wallpaper::fit(request, &shared, &session).await,
        Route::WallpaperRestore => wallpaper::restore(&shared, &session).await,
        Route::Ws => ws::upgrade(request, shared, session, token.unwrap_or_default()),
        Route::Info
        | Route::Login
        | Route::PeerIdentity
        | Route::MethodNotAllowed
        | Route::NotFound => failure(StatusCode::NOT_FOUND, "notFound"),
    }
}

fn peer_identity(shared: &Shared) -> Reply {
    let (_, state) = shared.hub.snapshot();
    ok(
        &json!({"pc": format!("{:02}", shared.identity.pc_number), "host": format!("acc-{:02}.local", shared.identity.pc_number), "port": shared.port, "id": shared.identity.instance_id, "ver": shared.host.app_version(), "name": shared.host.pc_name(), "devices": state.devices.iter().filter(|d| d.is_connected).count()}),
    )
}

fn info(request: &Request<Incoming>, shared: &Shared) -> Reply {
    let (_, state) = shared.hub.snapshot();
    // Whether this phone's own cookie is a live session, so the page only asks for the session
    // when there is one (an anonymous first visit then logs no 401 in the browser console).
    let signed_in = request
        .headers()
        .get(COOKIE)
        .and_then(|v| v.to_str().ok())
        .and_then(token_from_cookie_header)
        .is_some_and(|token| matches!(shared.accounts.lookup(token), Lookup::Valid(_)));
    let role = |role: Role| {
        let info = shared.accounts.secret_info(role);
        json!({ "set": info.is_some(), "kind": info.map(|i| i.kind) })
    };
    let host = format!("acc-{:02}", shared.identity.pc_number);
    ok(&json!({
        "pc": format!("{:02}", shared.identity.pc_number),
        "host": host,
        "mdnsHost": format!("{host}.local"),
        "pcName": shared.host.pc_name(),
        "address": shared.identity.address,
        "port": shared.port,
        "version": shared.host.app_version(),
        "serverTime": shared.clock.now(),
        "serverStartId": shared.hub.start_id(),
        "roles": { "staff": role(Role::Staff), "admin": role(Role::Admin) },
        "deviceCount": state.devices.iter().filter(|d| d.is_connected).count(),
        "connected": state.connection.connected,
        "signedIn": signed_in,
    }))
}

fn session_json(session: &Session, shared: &Shared) -> serde_json::Value {
    json!({
        "role": session.role, "sessionId": session.id, "label": session.label,
        "createdAt": session.created_at, "expiresAt": session.expires_at,
        "serverTime": shared.clock.now(),
    })
}

fn device_detail(shared: &Shared, id: i32) -> Reply {
    match shared.hub.device(id) {
        Some(device) => ok(&json!({"device": device, "relay": shared.host.relay(id, None)})),
        None => failure(StatusCode::NOT_FOUND, "notFound"),
    }
}

/// `···17`: what other screens call this phone.
pub fn client_label(ip: IpAddr) -> String {
    let last = match ip {
        IpAddr::V4(v4) => u16::from(v4.octets()[3]),
        IpAddr::V6(v6) => v6
            .to_ipv4_mapped()
            .map_or(v6.segments()[7], |v4| u16::from(v4.octets()[3])),
    };
    format!("···{:02}", last % 100)
}

#[derive(Deserialize)]
struct LoginBody {
    role: Role,
    secret: String,
}

async fn login(request: Request<Incoming>, ip: IpAddr, shared: &Arc<Shared>) -> Reply {
    let started = Instant::now();
    let previous = request
        .headers()
        .get(COOKIE)
        .and_then(|v| v.to_str().ok())
        .and_then(token_from_cookie_header)
        .map(str::to_owned);
    let user_agent = request
        .headers()
        .get(USER_AGENT)
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default()
        .to_owned();
    let reply = match read_json::<LoginBody>(request).await {
        Ok(body) if body.secret.len() <= 256 => {
            check_login(body, ip, user_agent, previous, shared).await
        }
        Ok(_) => failure(StatusCode::BAD_REQUEST, "badRequest"),
        Err((status, code)) => failure(status, code),
    };
    // Same floor for every outcome, so the answer time says nothing (spec §4.5).
    let floor = shared.options.min_login_time;
    if let Some(rest) = floor.checked_sub(started.elapsed()) {
        tokio::time::sleep(rest).await;
    }
    reply
}

async fn check_login(
    body: LoginBody,
    ip: IpAddr,
    user_agent: String,
    previous: Option<String>,
    shared: &Arc<Shared>,
) -> Reply {
    let LoginBody { role, secret } = body;
    let accounts = &shared.accounts;
    let label = client_label(ip);
    match accounts.check_attempt(ip, role) {
        Attempt::Allowed { .. } => {}
        refused => return refusal(refused),
    }
    let verification = {
        let accounts = accounts.clone();
        tokio::task::spawn_blocking(move || accounts.verify(role, &secret))
            .await
            .unwrap_or(Verification::Invalid)
    };
    match verification {
        Verification::Valid => {
            accounts.record_success(ip, role);
            // Logging in as the other role (역할 전환) ends the session this phone had.
            if let Some(Lookup::Valid(old)) = previous.as_deref().map(|t| accounts.lookup(t)) {
                accounts.end_session(&old.id, None);
            }
            let client = Client {
                ip,
                user_agent,
                label: label.clone(),
            };
            let Some((token, session)) = accounts.create_session(role, client) else {
                return failure(StatusCode::INTERNAL_SERVER_ERROR, "badRequest");
            };
            accounts.audit(AuditEntry::new("login_ok").session(&session));
            with_cookie(
                ok(&session_json(&session, shared)),
                &set_cookie(&token, role),
            )
        }
        Verification::NotSet => failure(StatusCode::CONFLICT, "notSet"),
        Verification::Invalid => {
            let after = accounts.record_failure(ip, role);
            match after {
                Attempt::Allowed { attempts_left } => {
                    accounts.audit(
                        AuditEntry::new("login_fail")
                            .role(role)
                            .client(ip, &label)
                            .detail(json!({ "attemptsLeft": attempts_left })),
                    );
                    json_reply(
                        StatusCode::UNAUTHORIZED,
                        &json!({ "error": "invalid", "attemptsLeft": attempts_left }),
                    )
                }
                locked => {
                    accounts.audit(
                        AuditEntry::new("lockout")
                            .role(role)
                            .client(ip, &label)
                            .detail(json!({ "retryAfterSec": locked.retry_after_secs() })),
                    );
                    refusal(locked)
                }
            }
        }
    }
}

fn refusal(attempt: Attempt) -> Reply {
    let seconds = attempt.retry_after_secs().unwrap_or(0).max(1);
    let mut reply = match attempt {
        Attempt::Throttled { .. } => json_reply(
            StatusCode::TOO_MANY_REQUESTS,
            &json!({ "error": "tooMany", "retryAfterSec": seconds }),
        ),
        _ => json_reply(
            StatusCode::LOCKED,
            &json!({
                "error": "locked", "retryAfterSec": seconds,
                "lockMinutes": (seconds + 59) / 60, "attemptsLeft": 0,
            }),
        ),
    };
    if let Ok(value) = seconds.to_string().parse() {
        reply.headers_mut().insert("retry-after", value);
    }
    reply
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CommandBody {
    cmd_id: String,
    #[serde(default)]
    action: Option<String>,
    #[serde(default)]
    seconds: Option<f64>,
}

/// 전체 정지 (`device` = `None`) or one device's motion command, deduplicated by `cmdId`.
async fn command(
    request: Request<Incoming>,
    shared: Arc<Shared>,
    session: Session,
    device: Option<i32>,
) -> Reply {
    let body = match read_json::<CommandBody>(request).await {
        Ok(body) if bus::valid_cmd_id(&body.cmd_id) => body,
        Ok(_) => return failure(StatusCode::BAD_REQUEST, "badRequest"),
        Err((status, code)) => return failure(status, code),
    };
    let cmd_id = body.cmd_id.clone();
    let (status, mut answer) = match device {
        None => {
            let run = bus::stop_all(shared.clone(), session.clone());
            shared.bus.once(&session, &cmd_id, run).await
        }
        Some(id) => {
            let Some(action) = body
                .action
                .as_deref()
                .and_then(|name| MotionAction::parse(name, body.seconds))
            else {
                return failure(StatusCode::BAD_REQUEST, "badRequest");
            };
            let run = bus::motion(shared.clone(), session.clone(), id, action);
            shared.bus.once(&session, &cmd_id, run).await
        }
    };
    answer["cmdId"] = json!(cmd_id);
    json_reply(status, &answer)
}

async fn motions(shared: &Shared, id: i32) -> Reply {
    if shared.hub.device(id).is_none() {
        return failure(StatusCode::NOT_FOUND, "notFound");
    }
    match shared.host.motion_files(id).await {
        Ok(files) => ok(&json!({ "deviceId": id, "readOnly": true, "files": files })),
        Err(crate::host::CommandError::NotConnected) => {
            failure(StatusCode::SERVICE_UNAVAILABLE, "notConnected")
        }
        Err(crate::host::CommandError::NotFound) => failure(StatusCode::NOT_FOUND, "notFound"),
        Err(crate::host::CommandError::Device(detail)) => json_reply(
            StatusCode::BAD_GATEWAY,
            &json!({ "error": "deviceError", "detail": detail }),
        ),
    }
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeSet;

    use super::*;

    #[test]
    fn the_census_names_every_route() {
        let mut seen = BTreeSet::new();
        for (method, path) in CENSUS {
            let method = Method::from_bytes(method.as_bytes()).unwrap();
            let route = Route::parse(&method, path.split('?').next().unwrap());
            seen.insert(route.ordinal());
        }
        let missing: Vec<usize> = (0..ROUTE_COUNT).filter(|n| !seen.contains(n)).collect();
        assert_eq!(missing, Vec::<usize>::new(), "routes without a census sample");
        // Each real sample is a different route, except paths that take two methods.
        assert_eq!(census().len(), CENSUS.len() - 2);
    }

    #[test]
    fn every_route_outside_login_and_identity_needs_a_session() {
        let public: Vec<_> = census()
            .into_iter()
            .filter(|sample| sample.access == Access::Public)
            .map(|sample| (sample.method, sample.path))
            .collect();
        assert_eq!(
            public,
            [("GET", "/api/info"), ("POST", "/api/auth/login"), ("GET", "/api/peer/identity")]
        );
        let staff: Vec<_> = census()
            .into_iter()
            .filter(|sample| sample.access == Access::Session)
            .map(|sample| sample.path)
            .collect();
        // What spec §3 lets Staff do: status, 전체 정지, playback, the motion list, peers, logout.
        assert_eq!(
            staff,
            [
                "/api/auth/session",
                "/api/auth/session",
                "/api/state",
                "/api/stop-all",
                "/api/devices/1/motion",
                "/api/devices/1/motions",
                "/api/peers",
                "/ws",
            ]
        );
    }
}
