//! `GET /ws` (spec §7.6): hello, then a replay or a snapshot, then every hub message. At most
//! [`crate::config::MAX_WS_CLIENTS`] at once; a socket that falls [`crate::hub::CLIENT_QUEUE`]
//! messages behind is closed and comes back with `since`.

use std::sync::Arc;
use std::time::Instant;

use futures_util::{SinkExt, StreamExt};
use hyper::body::Incoming;
use hyper::header::{
    HeaderValue, CONNECTION, SEC_WEBSOCKET_ACCEPT, SEC_WEBSOCKET_KEY, SEC_WEBSOCKET_VERSION,
    UPGRADE,
};
use hyper::{Request, StatusCode};
use hyper_util::rt::TokioIo;
use serde_json::json;
use tokio::sync::{broadcast, OwnedSemaphorePermit};
use tokio_tungstenite::tungstenite::handshake::derive_accept_key;
use tokio_tungstenite::tungstenite::protocol::frame::coding::CloseCode;
use tokio_tungstenite::tungstenite::protocol::{CloseFrame, Role as WsRole};
use tokio_tungstenite::tungstenite::Message as Frame;
use tokio_tungstenite::WebSocketStream;

use super::http::{failure, origin_ok, reply, secure, Reply};
use super::Shared;
use crate::accounts::close;
use crate::auth::session::Lookup;
use crate::hub::CatchUp;
use crate::Session;

pub(super) fn upgrade(
    mut request: Request<Incoming>,
    shared: Arc<Shared>,
    session: Session,
    token: String,
) -> Reply {
    let headers = request.headers();
    let wants_ws = headers
        .get(UPGRADE)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| v.eq_ignore_ascii_case("websocket"));
    let version_ok = headers
        .get(SEC_WEBSOCKET_VERSION)
        .is_some_and(|v| v.as_bytes() == b"13");
    let Some(key) = headers
        .get(SEC_WEBSOCKET_KEY)
        .filter(|_| wants_ws && version_ok)
    else {
        return failure(StatusCode::BAD_REQUEST, "badRequest");
    };
    // Browsers always send Origin on a WebSocket: refuse other pages (cross-site WS hijacking).
    if !origin_ok(headers) {
        return failure(StatusCode::FORBIDDEN, "forbidden");
    }
    let accept = derive_accept_key(key.as_bytes());
    let (since, start) = resume_point(request.uri().query().unwrap_or_default());
    let permit = shared.ws_slots.clone().try_acquire_owned().ok();
    let upgraded = hyper::upgrade::on(&mut request);
    tokio::spawn(async move {
        let Ok(upgraded) = upgraded.await else {
            return;
        };
        let socket =
            WebSocketStream::from_raw_socket(TokioIo::new(upgraded), WsRole::Server, None).await;
        match permit {
            Some(permit) => run(socket, shared, session, token, since, start, permit).await,
            None => {
                let mut socket = socket;
                let _ = socket
                    .close(Some(close_frame(close::TOO_MANY_CLIENTS)))
                    .await;
            }
        }
    });

    let mut response = reply(StatusCode::SWITCHING_PROTOCOLS, "text/plain", "");
    let headers = response.headers_mut();
    headers.remove("content-type");
    headers.remove("cache-control");
    headers.insert(UPGRADE, HeaderValue::from_static("websocket"));
    headers.insert(CONNECTION, HeaderValue::from_static("Upgrade"));
    if let Ok(value) = HeaderValue::from_str(&accept) {
        headers.insert(SEC_WEBSOCKET_ACCEPT, value);
    }
    secure(headers);
    response
}

/// `?since=<seq>&start=<serverStartId>`.
fn resume_point(query: &str) -> (Option<u64>, Option<String>) {
    let mut since = None;
    let mut start = None;
    for pair in query.split('&') {
        match pair.split_once('=') {
            Some(("since", value)) => since = value.parse().ok(),
            Some(("start", value)) if value.len() <= 32 => start = Some(value.to_owned()),
            _ => {}
        }
    }
    (since, start)
}

fn close_frame(code: u16) -> CloseFrame {
    let reason = match code {
        close::SERVER_STOPPING => "server-stopping",
        close::SESSION_EXPIRED => "session-expired",
        close::PASSWORD_CHANGED => "password-changed",
        close::SESSION_ENDED => "session-ended",
        close::TOO_MANY_CLIENTS => "too-many-clients",
        close::TOO_SLOW => "too-slow",
        _ => "",
    };
    CloseFrame {
        code: CloseCode::from(code),
        reason: reason.into(),
    }
}

fn until_expiry(shared: &Shared, session: &Session) -> std::time::Duration {
    (session.expires_at - shared.clock.now())
        .to_std()
        .unwrap_or_default()
}

async fn run(
    socket: WebSocketStream<TokioIo<hyper::upgrade::Upgraded>>,
    shared: Arc<Shared>,
    session: Session,
    token: String,
    since: Option<u64>,
    start: Option<String>,
    _permit: OwnedSemaphorePermit,
) {
    let (mut sink, mut stream) = socket.split();
    let mut closes = shared.accounts.subscribe_closes();
    let mut stopping = shared.stopping.clone();
    let attached = shared.hub.attach(since, start.as_deref());
    let mut messages = attached.receiver;

    let hello = json!({
        "t": "hello",
        "serverStartId": shared.hub.start_id(),
        "serverTime": shared.clock.now(),
        "session": {
            "role": session.role, "sessionId": session.id, "label": session.label,
            "expiresAt": session.expires_at,
        },
    });
    let mut first = vec![hello.to_string()];
    match attached.catch_up {
        CatchUp::Replay(missed) => first.extend(missed.iter().map(|m| m.text.clone())),
        CatchUp::Snapshot { seq, state } => {
            first.push(json!({"t": "snapshot", "seq": seq, "state": state}).to_string());
        }
    }
    for text in first {
        if sink.send(Frame::text(text)).await.is_err() {
            return;
        }
    }

    let options = &shared.options;
    let mut ping = tokio::time::interval_at(
        tokio::time::Instant::now() + options.ping_interval,
        options.ping_interval,
    );
    let mut heard = Instant::now();
    // Expiry is enforced on time, not only at the next ping: a 30-minute admin socket closes with
    // `4401` the moment its session runs out.
    let expiry = tokio::time::sleep(until_expiry(&shared, &session));
    tokio::pin!(expiry);
    let code = loop {
        tokio::select! {
            () = &mut expiry => match shared.accounts.lookup(&token) {
                Lookup::Valid(current) => {
                    let wait = until_expiry(&shared, &current).max(std::time::Duration::from_secs(1));
                    expiry.as_mut().reset(tokio::time::Instant::now() + wait);
                }
                Lookup::Expired(_) => break close::SESSION_EXPIRED,
                Lookup::Unknown => break close::SESSION_ENDED,
            },
            message = messages.recv() => match message {
                Ok(message) => {
                    if sink.send(Frame::text(message.text.clone())).await.is_err() {
                        return;
                    }
                }
                Err(broadcast::error::RecvError::Lagged(_)) => break close::TOO_SLOW,
                Err(broadcast::error::RecvError::Closed) => break close::SERVER_STOPPING,
            },
            ended = closes.recv() => match ended {
                Ok(ended) if ended.sessions.contains(&session.id) => break ended.code,
                Ok(_) | Err(broadcast::error::RecvError::Lagged(_)) => {}
                Err(broadcast::error::RecvError::Closed) => break close::SERVER_STOPPING,
            },
            _ = stopping.changed() => break close::SERVER_STOPPING,
            incoming = stream.next() => match incoming {
                Some(Ok(Frame::Close(_))) | None | Some(Err(_)) => return,
                // `{t:"pong"}` or anything else: the phone is alive.
                Some(Ok(_)) => heard = Instant::now(),
            },
            _ = ping.tick() => {
                if heard.elapsed() > options.idle_timeout {
                    break close::NORMAL;
                }
                match shared.accounts.lookup(&token) {
                    Lookup::Valid(_) => {}
                    Lookup::Expired(_) => break close::SESSION_EXPIRED,
                    Lookup::Unknown => break close::SESSION_ENDED,
                }
                if sink.send(Frame::text(r#"{"t":"ping"}"#)).await.is_err() {
                    return;
                }
            }
        }
    };
    let _ = sink.send(Frame::Close(Some(close_frame(code)))).await;
    let _ = sink.close().await;
}
