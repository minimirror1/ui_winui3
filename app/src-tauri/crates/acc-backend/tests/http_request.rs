//! Port of `legacy-winui/.../Infrastructure/BackendHttpRequest.cs`'s behaviour.
//!
//! The C# suite asserts this indirectly, through `BackendServerCatalogClientTests`' header and
//! URL checks. The rules are worth pinning directly: the base-URL combination, both auth headers,
//! and `Uri.EscapeDataString`'s RFC 3986 escape set.

use acc_backend::http::{create_request, escape_data_string, try_create_uri, HttpRequest};
use acc_backend::{BackendConfig, HttpMethod};

fn config(bearer_token: &str, api_key: &str) -> BackendConfig {
    BackendConfig {
        bearer_token: bearer_token.to_owned(),
        api_key: api_key.to_owned(),
        ..BackendConfig::default()
    }
}

fn request(bearer_token: &str, api_key: &str) -> HttpRequest {
    create_request(
        &config(bearer_token, api_key),
        HttpMethod::Get,
        "https://example.invalid/v1/service/stores",
    )
}

#[test]
fn try_create_uri_joins_an_authority_only_base_url() {
    let uri = try_create_uri(
        "https://example.invalid",
        "/v1/service/stores/store-1/detail",
    )
    .expect("valid");

    assert_eq!(
        uri.url,
        "https://example.invalid/v1/service/stores/store-1/detail"
    );
    assert_eq!(uri.absolute_path, "/v1/service/stores/store-1/detail");
}

#[test]
fn try_create_uri_keeps_a_base_path_prefix() {
    let uri = try_create_uri("https://example.invalid/api", "/v1/service/stores").expect("valid");

    assert_eq!(uri.url, "https://example.invalid/api/v1/service/stores");
}

#[test]
fn try_create_uri_collapses_slashes_at_the_join() {
    // `baseUri.ToString().TrimEnd('/')` + `path.TrimStart('/')`, so neither side can double up.
    for base in [
        "https://example.invalid/api/",
        "https://example.invalid/api//",
        "  https://example.invalid/api  ",
    ] {
        let uri = try_create_uri(base, "v1/service/stores").expect("valid");
        assert_eq!(
            uri.url, "https://example.invalid/api/v1/service/stores",
            "{base}"
        );
    }
}

#[test]
fn try_create_uri_excludes_the_query_from_the_logged_path() {
    let uri = try_create_uri(
        "https://example.invalid",
        "/v1/service/stores?country_code=KR",
    )
    .expect("valid");

    assert_eq!(
        uri.url,
        "https://example.invalid/v1/service/stores?country_code=KR"
    );
    assert_eq!(uri.absolute_path, "/v1/service/stores");
}

#[test]
fn try_create_uri_rejects_a_blank_or_relative_base_url() {
    for base in ["", "   ", "example.invalid", "/v1/service"] {
        assert_eq!(
            try_create_uri(base, "/v1/service/stores"),
            Err("Backend base URL is invalid.".to_owned()),
            "{base}"
        );
    }
}

#[test]
fn create_request_attaches_both_auth_headers() {
    let request = request("token-1", "api-key-1");

    assert_eq!(request.header("Authorization"), Some("Bearer token-1"));
    assert_eq!(request.header("X-API-Key"), Some("api-key-1"));
    assert_eq!(request.method, HttpMethod::Get);
    assert!(request.body.is_none());
}

#[test]
fn create_request_omits_an_auth_header_whose_setting_is_blank() {
    assert!(request("", "api-key-1").header("Authorization").is_none());
    assert!(request("token-1", "").header("X-API-Key").is_none());

    // `IsNullOrWhiteSpace` after `Trim`, so whitespace counts as absent.
    let blank = request("   ", "  ");
    assert!(blank.header("Authorization").is_none());
    assert!(blank.header("X-API-Key").is_none());
    assert!(blank.headers.is_empty());
}

#[test]
fn create_request_trims_the_values_it_sends() {
    let request = request("  token-1  ", "  api-key-1  ");

    assert_eq!(request.header("Authorization"), Some("Bearer token-1"));
    assert_eq!(request.header("X-API-Key"), Some("api-key-1"));
}

#[test]
fn with_json_body_sets_the_utf8_content_type() {
    let request = request("", "").with_json_body(r#"{"a":1}"#.to_owned());

    assert_eq!(request.body.as_deref(), Some(r#"{"a":1}"#));
    assert_eq!(
        request.header("Content-Type"),
        Some("application/json; charset=utf-8")
    );
}

#[test]
fn escape_data_string_matches_the_rfc_3986_unreserved_set() {
    assert_eq!(escape_data_string("store-1"), "store-1");
    assert_eq!(escape_data_string("aZ09-._~"), "aZ09-._~");
    assert_eq!(escape_data_string("a/b"), "a%2Fb");
    assert_eq!(escape_data_string("a b"), "a%20b");
    // .NET Core 2.1 moved `EscapeDataString` to RFC 3986, so these no longer survive.
    assert_eq!(escape_data_string("!*'()"), "%21%2A%27%28%29");
    assert_eq!(escape_data_string("../etc"), "..%2Fetc");
    assert_eq!(escape_data_string("한"), "%ED%95%9C");
}
