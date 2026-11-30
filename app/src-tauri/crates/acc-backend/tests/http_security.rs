//! t19-c14a: the HTTP client's security edges — base-URL scheme policy, same-origin redirects,
//! response size cap and secret redaction. Every socket is a local `127.0.0.1` listener.

mod support;

use std::sync::Arc;
use std::time::Duration;

use acc_backend::http::{
    check_base_url_scheme, create_request, try_create_uri, BackendHttpClient, HttpMethod,
    HttpTransport, ReqwestTransport, INSECURE_BASE_URL, MAX_RESPONSE_BODY_BYTES,
    RESPONSE_TOO_LARGE,
};
use acc_backend::BackendTrafficTap;
use support::mock_http::{self, MockReply};
use support::{tap_handle, test_config, RecordingTransport};

const KEY: &str = "TEST-KEY-DO-NOT-LOG";

fn keyed_config(base_url: &str) -> acc_backend::BackendConfig {
    let mut config = test_config(base_url);
    config.api_key = KEY.to_owned();
    config.bearer_token = format!("{KEY}-bearer");
    config
}

fn ok(body: &str) -> MockReply {
    MockReply::Http {
        status: 200,
        headers: Vec::new(),
        body: body.to_owned(),
    }
}

#[test]
fn scheme_policy_allows_https_and_loopback_http_only() {
    for allowed in [
        "https://robot-monitor-api.innergm.com",
        "https://example.invalid:8443/api",
        "http://localhost:3000",
        "http://LOCALHOST",
        "http://127.0.0.1:8080",
        "http://127.10.0.1",
        "http://[::1]:9000/api",
    ] {
        let url = url::Url::parse(allowed).unwrap();
        assert_eq!(check_base_url_scheme(&url), Ok(()), "{allowed}");
    }

    for refused in [
        "http://example.invalid",
        "http://10.0.0.5",
        "http://[::2]",
        "http://localhost.example.invalid",
        "ftp://example.invalid",
    ] {
        let url = url::Url::parse(refused).unwrap();
        assert_eq!(
            check_base_url_scheme(&url),
            Err(INSECURE_BASE_URL.to_owned()),
            "{refused}"
        );
        assert_eq!(
            try_create_uri(refused, "/v1/service/stores").map(|uri| uri.url),
            Err(INSECURE_BASE_URL.to_owned()),
            "{refused}"
        );
    }
}

/// A refused base URL never reaches the transport, so the key is never put on the wire.
#[tokio::test]
async fn insecure_base_url_is_refused_before_any_request() {
    let transport = Arc::new(RecordingTransport::new("{}"));
    let client = BackendHttpClient::new(
        Arc::clone(&transport),
        keyed_config("http://example.invalid/api"),
        None,
    );

    let result = client.send(HttpMethod::Get, "/v1/service/stores", None).await;

    assert!(!result.success);
    assert_eq!(result.message, INSECURE_BASE_URL);
    assert!(transport.request().is_none());
}

/// reqwest drops `Authorization` on a cross-host redirect but forwards `X-API-Key`; the transport
/// must not follow a redirect to another origin at all (another port counts).
#[tokio::test]
async fn cross_origin_redirect_is_not_followed() {
    let elsewhere = mock_http::spawn(|_| ok("{}")).await;
    let target = format!("http://{}/steal", elsewhere.addr);
    let origin = mock_http::spawn(move |_| MockReply::Http {
        status: 302,
        headers: vec![("Location", target.clone())],
        body: String::new(),
    })
    .await;

    for transport in [
        ReqwestTransport::rest().unwrap(),
        ReqwestTransport::new().unwrap(),
    ] {
        let config = keyed_config(&format!("http://{}", origin.addr));
        let url = format!("http://{}/v1/service/stores", origin.addr);
        let response = transport
            .send(create_request(&config, HttpMethod::Get, &url))
            .await
            .expect("the 302 comes back as a response");

        assert_eq!(response.status, 302);
    }
    assert!(elsewhere.heads.lock().unwrap().is_empty());
}

/// Same-origin redirects (e.g. a trailing-slash fix-up) are still followed.
#[tokio::test]
async fn same_origin_redirect_is_followed() {
    let server = mock_http::spawn(|head| {
        if head.starts_with("GET /old ") {
            MockReply::Http {
                status: 301,
                headers: vec![("Location", "/new".to_owned())],
                body: String::new(),
            }
        } else {
            ok("{\"moved\":true}")
        }
    })
    .await;

    let config = keyed_config(&format!("http://{}", server.addr));
    let response = ReqwestTransport::rest()
        .unwrap()
        .send(create_request(
            &config,
            HttpMethod::Get,
            &format!("http://{}/old", server.addr),
        ))
        .await
        .unwrap();

    assert_eq!(response.status, 200);
    assert_eq!(response.body, "{\"moved\":true}");
    let heads = server.heads.lock().unwrap();
    assert_eq!(heads.len(), 2);
    assert!(heads[1].contains(KEY), "same-origin hop keeps the key");
}

#[tokio::test]
async fn oversized_body_with_content_length_fails_without_buffering() {
    let server = mock_http::spawn(|_| ok(&"a".repeat(MAX_RESPONSE_BODY_BYTES + 1))).await;
    let error = ReqwestTransport::rest()
        .unwrap()
        .send(create_request(
            &test_config("http://127.0.0.1"),
            HttpMethod::Get,
            &format!("http://{}/big", server.addr),
        ))
        .await
        .expect_err("the body is over the cap");

    assert!(
        error.message.starts_with(RESPONSE_TOO_LARGE),
        "{}",
        error.message
    );
}

/// No `Content-Length`: the body is read to EOF, and the cap still stops it.
#[tokio::test]
async fn oversized_body_without_content_length_fails() {
    let mut raw = b"HTTP/1.1 200 OK\r\nConnection: close\r\n\r\n".to_vec();
    raw.extend(std::iter::repeat_n(b'b', MAX_RESPONSE_BODY_BYTES + 1));
    let server = mock_http::spawn(move |_| MockReply::Raw(raw.clone())).await;

    let error = ReqwestTransport::rest()
        .unwrap()
        .send(create_request(
            &test_config("http://127.0.0.1"),
            HttpMethod::Get,
            &format!("http://{}/big", server.addr),
        ))
        .await
        .expect_err("the body is over the cap");

    assert!(
        error.message.starts_with(RESPONSE_TOO_LARGE),
        "{}",
        error.message
    );

    // At the cap is fine.
    let server = mock_http::spawn(|_| ok(&"c".repeat(MAX_RESPONSE_BODY_BYTES))).await;
    let response = ReqwestTransport::rest()
        .unwrap()
        .send(create_request(
            &test_config("http://127.0.0.1"),
            HttpMethod::Get,
            &format!("http://{}/edge", server.addr),
        ))
        .await
        .unwrap();
    assert_eq!(response.body.len(), MAX_RESPONSE_BODY_BYTES);
}

#[test]
fn request_debug_redacts_credentials() {
    let config = keyed_config("https://example.invalid");
    let request = create_request(&config, HttpMethod::Get, "https://example.invalid/x")
        .with_header("Accept", "text/event-stream");

    let printed = format!("{request:?} {request:#?} {config:?}");
    assert!(!printed.contains(KEY), "{printed}");
    assert!(printed.contains("<redacted>"));
    assert!(printed.contains("text/event-stream"));
    // The real value is still sent.
    assert_eq!(request.header("X-API-Key"), Some(KEY));
}

/// Neither the traffic log nor the error string of a failed or rejected keyed request carries
/// the key: credentials travel only in headers, and neither records headers.
#[tokio::test]
async fn traffic_and_errors_never_contain_the_key() {
    let tap = Arc::new(BackendTrafficTap::new());

    let refused = format!("http://127.0.0.1:{}", mock_http::refused_port());
    let client = BackendHttpClient::new(
        ReqwestTransport::with_timeouts(Duration::from_secs(2), Duration::from_secs(5)).unwrap(),
        keyed_config(&refused),
        Some(tap_handle(&tap)),
    );
    let failed = client.send(HttpMethod::Get, "/v1/service/stores", None).await;
    assert!(!failed.success);
    assert!(!failed.message.contains(KEY), "{}", failed.message);

    let server = mock_http::spawn(|_| MockReply::Http {
        status: 401,
        headers: Vec::new(),
        body: "{\"error\":\"unauthorized\"}".to_owned(),
    })
    .await;
    let client = BackendHttpClient::new(
        ReqwestTransport::rest().unwrap(),
        keyed_config(&format!("http://{}", server.addr)),
        Some(tap_handle(&tap)),
    );
    let rejected = client.send(HttpMethod::Get, "/v1/service/stores", None).await;
    assert_eq!(rejected.status_code, Some(401));
    assert!(server.heads.lock().unwrap()[0].contains(KEY), "the key was sent");

    let entries = tap.entries();
    assert!(entries.len() >= 3, "{entries:?}");
    let printed = format!("{entries:?}");
    assert!(!printed.contains(KEY), "{printed}");
}
