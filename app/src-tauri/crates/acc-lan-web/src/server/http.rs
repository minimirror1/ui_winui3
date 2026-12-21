//! Replies with the security headers of spec §4.4, request body reading and the CSRF check.

use bytes::Bytes;
use http_body_util::{BodyExt, Full, Limited};
use hyper::body::Incoming;
use hyper::header::{HeaderMap, HeaderValue, CONTENT_TYPE, HOST, ORIGIN, REFERER};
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
const SECURITY_HEADERS: [(&str, &str); 7] = [
    ("x-content-type-options", "nosniff"),
    ("referrer-policy", "same-origin"),
    ("x-frame-options", "DENY"),
    // Another page (even one opened from here) gets no handle on this window, and nothing here
    // may be embedded or read by a page from another origin.
    ("cross-origin-opener-policy", "same-origin"),
    ("cross-origin-resource-policy", "same-origin"),
    // The page needs none of these; the photo picker is a plain `<input type=file>`.
    (
        "permissions-policy",
        "camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), bluetooth=()",
    ),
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

/// The request comes from this server's own page (or from no page at all):
/// - `Sec-Fetch-Site`, when the browser sends it, is `same-origin` or `none`;
/// - `Origin`, when present, is `http://` + the `Host` the request was sent to (`Origin: null`,
///   which sandboxed frames and some redirects send, is refused);
/// - with no `Origin`, a `Referer`, when present, points at that same host.
///
/// A request with none of these comes from a non-browser client (a test, `curl`); for a state
/// change it still needs `X-ACC-Request: 1`, which no other page can send without a preflight.
pub fn origin_ok(headers: &HeaderMap) -> bool {
    let site = headers.get("sec-fetch-site").map(HeaderValue::as_bytes);
    if site.is_some_and(|site| site != b"same-origin" && site != b"none") {
        return false;
    }
    let host = headers.get(HOST).and_then(|v| v.to_str().ok());
    if let Some(origin) = headers.get(ORIGIN) {
        let origin = origin.to_str().ok().and_then(|o| o.strip_prefix("http://"));
        return matches!((origin, host), (Some(origin), Some(host)) if origin.eq_ignore_ascii_case(host));
    }
    if let Some(referer) = headers.get(REFERER) {
        let from = referer
            .to_str()
            .ok()
            .and_then(|r| r.strip_prefix("http://"))
            .map(|r| r.split(['/', '?', '#']).next().unwrap_or_default());
        return matches!((from, host), (Some(from), Some(host)) if from.eq_ignore_ascii_case(host));
    }
    true
}

/// DNS rebinding guard: a page on some public domain whose name the attacker re-points at this
/// PC would otherwise be "same origin" with the server. Phones reach the PC by an IP address,
/// `acc-NN.local`, or a bare LAN name, so only those `Host` values are served; any dotted name
/// outside the local-only suffixes is refused (`421`).
pub fn host_ok(headers: &HeaderMap) -> bool {
    let Some(host) = headers.get(HOST).and_then(|v| v.to_str().ok()) else {
        return false;
    };
    local_host_name(host)
}

/// Suffixes that never resolve through public DNS (RFC 6762, RFC 8375) or are only used inside
/// home/store networks.
const LOCAL_SUFFIXES: [&str; 5] = [".local", ".lan", ".home.arpa", ".internal", ".localdomain"];

fn local_host_name(host: &str) -> bool {
    // `[v6]:port` or `[v6]`.
    if let Some(rest) = host.strip_prefix('[') {
        return rest
            .split_once(']')
            .is_some_and(|(ip, port)| {
                ip.parse::<std::net::Ipv6Addr>().is_ok()
                    && (port.is_empty() || port.strip_prefix(':').is_some_and(valid_port))
            });
    }
    let (name, port) = match host.rsplit_once(':') {
        Some((name, port)) => (name, Some(port)),
        None => (host, None),
    };
    if port.is_some_and(|port| !valid_port(port)) {
        return false;
    }
    let name = name.strip_suffix('.').unwrap_or(name).to_ascii_lowercase();
    let label_ok = |label: &str| {
        !label.is_empty()
            && label.len() <= 63
            && label.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
    };
    if name.is_empty() || name.len() > 253 || !name.split('.').all(label_ok) {
        return false;
    }
    name.parse::<std::net::Ipv4Addr>().is_ok()
        || !name.contains('.')
        || LOCAL_SUFFIXES.iter().any(|suffix| name.ends_with(suffix))
}

fn valid_port(port: &str) -> bool {
    !port.is_empty() && port.len() <= 5 && port.parse::<u16>().is_ok()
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

#[cfg(test)]
mod tests {
    use super::*;

    fn headers(pairs: &[(&'static str, &'static str)]) -> HeaderMap {
        let mut map = HeaderMap::new();
        for (name, value) in pairs {
            map.append(*name, HeaderValue::from_static(value));
        }
        map
    }

    #[test]
    fn origin_referer_and_fetch_metadata_must_name_this_host() {
        let host = ("host", "192.168.0.23:8080");
        assert!(origin_ok(&headers(&[host])));
        assert!(origin_ok(&headers(&[host, ("origin", "http://192.168.0.23:8080")])));
        assert!(origin_ok(&headers(&[host, ("sec-fetch-site", "same-origin")])));
        assert!(origin_ok(&headers(&[host, ("sec-fetch-site", "none")])));
        assert!(origin_ok(&headers(&[host, ("referer", "http://192.168.0.23:8080/a/s?x#y")])));
        for refused in [
            [("origin", "http://192.168.0.23")].as_slice(),
            &[("origin", "http://192.168.0.23:48123")],
            &[("origin", "null")],
            &[("origin", "https://192.168.0.23:8080")],
            &[("origin", "http://192.168.0.23:8080.evil.example")],
            &[("referer", "http://192.168.0.24:8080/")],
            &[("referer", "http://192.168.0.23:8080.evil.example/")],
            &[("sec-fetch-site", "cross-site")],
            &[("sec-fetch-site", "same-site")],
            &[("origin", "http://192.168.0.23:8080"), ("sec-fetch-site", "cross-site")],
        ] {
            let mut pairs = vec![host];
            pairs.extend_from_slice(refused);
            assert!(!origin_ok(&headers(&pairs)), "{refused:?}");
        }
        // No Host at all: an Origin cannot match.
        assert!(!origin_ok(&headers(&[("origin", "http://acc-01.local")])));
    }

    #[test]
    fn only_lan_host_names_are_served() {
        for ok in [
            "192.168.0.23",
            "192.168.0.23:80",
            "127.0.0.1:48120",
            "acc-01.local",
            "ACC-01.LOCAL:8080",
            "acc-01.local.",
            "localhost:8080",
            "store-pc",
            "store-pc.lan",
            "acc.home.arpa",
            "[::1]:8080",
            "[fe80::1]",
        ] {
            assert!(local_host_name(ok), "{ok}");
        }
        for refused in [
            "",
            "evil.example.com",
            "rebind.attacker.net:80",
            "acc-01.local.evil.com",
            "192.168.0.23:99999",
            "192.168.0.23:",
            "acc_01.local",
            "a..local",
            "[::1",
            "[nonsense]:80",
            "host:80:80",
        ] {
            assert!(!local_host_name(refused), "{refused}");
        }
        assert!(!host_ok(&HeaderMap::new()));
    }
}
