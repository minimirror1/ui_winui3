//! Replies with the security headers of spec §4.4, request body reading and the CSRF check.

use bytes::Bytes;
use http_body_util::{BodyExt, Full, Limited};
use hyper::body::Incoming;
use hyper::header::{HeaderMap, HeaderValue, CONTENT_TYPE, HOST, ORIGIN};
use hyper::{Method, Request, Response, StatusCode};
use serde_json::{json, Value};

pub type Reply = Response<Full<Bytes>>;

const MAX_JSON_BYTES: usize = 16 * 1024;
const BODY_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(30);
/// A 16 MB photo over a slow store Wi-Fi.
const UPLOAD_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(120);

pub const JSON: &str = "application/json; charset=utf-8";

/// `same-origin`, not `no-referrer`: under `no-referrer` browsers send `Origin: null` on the page's
/// own POSTs, which the Origin check refuses. Nothing is sent off the PC either way.
const SECURITY_HEADERS: [(&str, &str); 4] = [
    ("x-content-type-options", "nosniff"),
    ("referrer-policy", "same-origin"),
    ("x-frame-options", "DENY"),
    (
        "content-security-policy",
        "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self' ws:; \
         img-src 'self' data: blob:; base-uri 'self'; form-action 'none'; frame-ancestors 'none'",
    ),
];

pub fn reply(status: StatusCode, content_type: &'static str, body: impl Into<Bytes>) -> Reply {
    let mut reply = Response::new(Full::new(body.into()));
    *reply.status_mut() = status;
    let headers = reply.headers_mut();
    headers.insert(CONTENT_TYPE, HeaderValue::from_static(content_type));
    headers.insert("cache-control", HeaderValue::from_static("no-store"));
    secure(headers);
    reply
}

pub fn secure(headers: &mut HeaderMap) {
    for (name, value) in SECURITY_HEADERS {
        headers.insert(name, HeaderValue::from_static(value));
    }
}

pub fn json_reply(status: StatusCode, value: &Value) -> Reply {
    reply(status, JSON, value.to_string())
}

pub fn ok(value: &Value) -> Reply {
    json_reply(StatusCode::OK, value)
}

pub fn no_content() -> Reply {
    reply(StatusCode::NO_CONTENT, "text/plain", "")
}

/// `{ "error": code }`: the phone has a sentence for every code.
pub fn failure(status: StatusCode, code: &str) -> Reply {
    json_reply(status, &json!({ "error": code }))
}

pub fn with_cookie(mut reply: Reply, cookie: &str) -> Reply {
    if let Ok(value) = HeaderValue::from_str(cookie) {
        reply.headers_mut().append("set-cookie", value);
    }
    reply
}

/// Spec §4.4: state-changing requests carry `X-ACC-Request: 1`, a JSON body, and (when the
/// browser sends one) an `Origin` naming this very host. A form or a page elsewhere on the LAN
/// cannot set the header without a CORS preflight this server never answers.
pub fn csrf_ok(request: &Request<Incoming>) -> bool {
    csrf_ok_for(request, false)
}

/// [`csrf_ok`] for an upload route, whose body is the raw file (`application/octet-stream` or an
/// `image/…` type) instead of JSON. The custom header still needs a preflight nobody answers.
pub fn csrf_ok_for(request: &Request<Incoming>, upload: bool) -> bool {
    let headers = request.headers();
    if headers.get("x-acc-request").and_then(|v| v.to_str().ok()) != Some("1") {
        return false;
    }
    let has_body = matches!(*request.method(), Method::POST | Method::PUT);
    if has_body {
        let json = headers
            .get(CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .is_some_and(|v| {
                v.split(';').next().is_some_and(|t| {
                    let t = t.trim().to_ascii_lowercase();
                    if upload {
                        t == "application/octet-stream" || t.starts_with("image/")
                    } else {
                        t == "application/json"
                    }
                })
            });
        if !json {
            return false;
        }
    }
    origin_ok(headers)
}

/// No `Origin`, or one whose host:port is the `Host` the request was sent to.
pub fn origin_ok(headers: &HeaderMap) -> bool {
    let Some(origin) = headers.get(ORIGIN) else {
        return true;
    };
    let host = headers.get(HOST).and_then(|v| v.to_str().ok());
    let origin = origin.to_str().ok().and_then(|o| o.strip_prefix("http://"));
    matches!((origin, host), (Some(origin), Some(host)) if origin.eq_ignore_ascii_case(host))
}

/// The status and error code of a body that was not understood.
pub type Refused = (StatusCode, &'static str);

pub async fn read_json<T: serde::de::DeserializeOwned>(
    request: Request<Incoming>,
) -> Result<T, Refused> {
    let body = Limited::new(request.into_body(), MAX_JSON_BYTES).collect();
    let body = match tokio::time::timeout(BODY_TIMEOUT, body).await {
        Ok(Ok(body)) => body.to_bytes(),
        Ok(Err(error)) if error.is::<http_body_util::LengthLimitError>() => {
            return Err((StatusCode::PAYLOAD_TOO_LARGE, "badRequest"))
        }
        Ok(Err(_)) => return Err((StatusCode::BAD_REQUEST, "badRequest")),
        Err(_) => return Err((StatusCode::REQUEST_TIMEOUT, "badRequest")),
    };
    serde_json::from_slice(&body).map_err(|_| (StatusCode::BAD_REQUEST, "badRequest"))
}

/// [`read_json`] with a larger body (a text file the phone edited).
pub async fn read_json_limited<T: serde::de::DeserializeOwned>(
    request: Request<Incoming>,
    limit: usize,
) -> Result<T, Refused> {
    let body = read_bytes(request, limit).await?;
    serde_json::from_slice(&body).map_err(|_| (StatusCode::BAD_REQUEST, "badRequest"))
}

/// The whole body, at most `limit` bytes: a declared `Content-Length` over it is refused before
/// anything is read, and a body that grows past it is cut off (`413 tooLarge`).
pub async fn read_bytes(request: Request<Incoming>, limit: usize) -> Result<Bytes, Refused> {
    let declared = request
        .headers()
        .get(hyper::header::CONTENT_LENGTH)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.parse::<u64>().ok());
    if let Some(length) = declared.filter(|length| *length > limit as u64) {
        // A file a little too large is read to the end and dropped, so the browser gets the
        // answer instead of a broken connection; anything far larger is cut off at once.
        if length <= 2 * limit as u64 {
            let drain = Limited::new(request.into_body(), 2 * limit).collect();
            let _ = tokio::time::timeout(UPLOAD_TIMEOUT, drain).await;
        }
        return Err((StatusCode::PAYLOAD_TOO_LARGE, "tooLarge"));
    }
    let body = Limited::new(request.into_body(), limit).collect();
    match tokio::time::timeout(UPLOAD_TIMEOUT, body).await {
        Ok(Ok(body)) => Ok(body.to_bytes()),
        Ok(Err(error)) if error.is::<http_body_util::LengthLimitError>() => {
            Err((StatusCode::PAYLOAD_TOO_LARGE, "tooLarge"))
        }
        Ok(Err(_)) => Err((StatusCode::BAD_REQUEST, "badRequest")),
        Err(_) => Err((StatusCode::REQUEST_TIMEOUT, "badRequest")),
    }
}
