//! Port of
//! `legacy-winui/.../AnimatronicsControlCenter.Tests/BackendServerCatalogClientTests.cs`, plus
//! one case per endpoint the C# suite leaves uncovered so every path and method is pinned.

mod support;

use std::sync::Arc;

use acc_backend::catalog::BackendServerCatalogClient;
use acc_backend::dto::{
    BackendFirmwareVersion, BackendObjectCreateRequest, BackendObjectUpdateRequest,
    BackendPcCreateRequest, BackendPcUpdateRequest, BackendStoreCreateRequest, BackendTimeRange,
};
use acc_backend::traffic::BackendTrafficPhase;
use acc_backend::{BackendTrafficTap, HttpMethod};
use support::{tap_handle, test_config, RecordingTransport, ThrowingTransport};

const STORE_DETAIL_BODY: &str = r#"{"store_id":"store-1","store_name":"Main","country_code":"KR","pcs":[{"pc_id":"pc-1","pc_name":"PC","sw_version":"1.1.1.0","objects":[]}]}"#;
const EMPTY_STORE_DETAIL_BODY: &str =
    r#"{"store_id":"store-1","store_name":null,"country_code":null,"pcs":[]}"#;

fn pc_update() -> BackendPcUpdateRequest {
    BackendPcUpdateRequest {
        pc_name: "pc_name_001".to_owned(),
        sw_version: "1.1.1.0".to_owned(),
    }
}

#[tokio::test]
async fn get_store_detail_uses_absolute_store_detail_endpoint_and_reads_response() {
    let transport = Arc::new(RecordingTransport::new(STORE_DETAIL_BODY));
    let mut config = test_config("https://example.invalid/api");
    config.bearer_token = "token-1".to_owned();
    config.api_key = "api-key-1".to_owned();
    config.is_backend_sync_enabled = false;
    let client = BackendServerCatalogClient::new(Arc::clone(&transport), config, None);

    let result = client.get_store_detail("store-1").await;

    assert!(result.success, "{}", result.message);
    assert_eq!(result.data.expect("data").store_id, "store-1");

    let request = transport.request().expect("a request was sent");
    assert_eq!(request.method, HttpMethod::Get);
    assert_eq!(
        request.url,
        "https://example.invalid/api/v1/service/stores/store-1/detail"
    );
    assert_eq!(request.header("Authorization"), Some("Bearer token-1"));
    assert_eq!(request.header("X-API-Key"), Some("api-key-1"));
}

#[tokio::test]
async fn update_pc_metadata_puts_pc_name_and_software_version() {
    let transport = Arc::new(RecordingTransport::new(r#"{"ok":true}"#));
    let client = BackendServerCatalogClient::new(
        Arc::clone(&transport),
        test_config("https://example.invalid"),
        None,
    );

    let result = client
        .update_pc_metadata("store-1", "pc-1", &pc_update())
        .await;

    assert!(result.success, "{}", result.message);
    let request = transport.request().expect("a request was sent");
    assert_eq!(request.method, HttpMethod::Put);
    assert_eq!(
        request.url,
        "https://example.invalid/v1/service/stores/store-1/pcs/pc-1"
    );
    let body = request.body.expect("a body was sent");
    assert!(body.contains(r#""pc_name":"pc_name_001""#), "{body}");
    assert!(body.contains(r#""sw_version":"1.1.1.0""#), "{body}");
}

#[tokio::test]
async fn get_store_detail_empty_token_does_not_send_authorization_header() {
    let transport = Arc::new(RecordingTransport::new(EMPTY_STORE_DETAIL_BODY));
    let client = BackendServerCatalogClient::new(
        Arc::clone(&transport),
        test_config("https://example.invalid"),
        None,
    );

    client.get_store_detail("store-1").await;

    assert!(transport
        .request()
        .expect("a request was sent")
        .header("Authorization")
        .is_none());
}

#[tokio::test]
async fn get_store_detail_non_success_returns_failure_result() {
    let transport = RecordingTransport::with_status("nope", 400);
    let client =
        BackendServerCatalogClient::new(transport, test_config("https://example.invalid"), None);

    let result = client.get_store_detail("store-1").await;

    assert!(!result.success);
    assert_eq!(result.status_code, Some(400));
    assert!(result.message.contains("nope"), "{}", result.message);
    assert!(result.data.is_none());
}

#[tokio::test]
async fn get_store_detail_empty_body_returns_failure_result() {
    let transport = RecordingTransport::new("   ");
    let client =
        BackendServerCatalogClient::new(transport, test_config("https://example.invalid"), None);

    let result = client.get_store_detail("store-1").await;

    assert!(!result.success);
    assert_eq!(result.status_code, Some(200));
    assert_eq!(result.message, "Backend response body is empty.");
}

#[tokio::test]
async fn get_store_detail_null_body_returns_invalid_body() {
    // `JsonSerializer.Deserialize` returns null rather than throwing for a literal `null`.
    let transport = RecordingTransport::new("null");
    let client =
        BackendServerCatalogClient::new(transport, test_config("https://example.invalid"), None);

    let result = client.get_store_detail("store-1").await;

    assert!(!result.success);
    assert_eq!(result.status_code, Some(200));
    assert_eq!(result.message, "Backend response body is invalid.");
}

#[tokio::test]
async fn get_store_detail_invalid_base_url_sends_nothing() {
    let transport = Arc::new(RecordingTransport::new(STORE_DETAIL_BODY));
    let client = BackendServerCatalogClient::new(Arc::clone(&transport), test_config("  "), None);

    let result = client.get_store_detail("store-1").await;

    assert!(!result.success);
    assert_eq!(result.status_code, None);
    assert_eq!(result.message, "Backend base URL is invalid.");
    assert!(transport.request().is_none());
}

#[tokio::test]
async fn get_store_detail_records_backend_traffic() {
    let tap = Arc::new(BackendTrafficTap::new());
    let client = BackendServerCatalogClient::new(
        RecordingTransport::new(EMPTY_STORE_DETAIL_BODY),
        test_config("https://example.invalid"),
        Some(tap_handle(&tap)),
    );

    client.get_store_detail("store-1").await;

    let entries = tap.entries();
    assert_eq!(entries.len(), 2);
    assert_eq!(entries[0].phase, BackendTrafficPhase::Request);
    assert_eq!(entries[1].phase, BackendTrafficPhase::Response);
    assert_eq!(entries[1].path, "/v1/service/stores/store-1/detail");
    assert_eq!(entries[1].status_code, Some(200));
    assert_eq!(entries[1].message, "OK");
}

#[tokio::test]
async fn get_store_detail_records_backend_traffic_error() {
    let tap = Arc::new(BackendTrafficTap::new());
    let client = BackendServerCatalogClient::new(
        ThrowingTransport::new("network down"),
        test_config("https://example.invalid"),
        Some(tap_handle(&tap)),
    );

    let result = client.get_store_detail("store-1").await;

    let entries = tap.entries();
    assert!(!result.success);
    assert_eq!(result.status_code, None);
    assert_eq!(entries.len(), 2);
    assert_eq!(entries[0].phase, BackendTrafficPhase::Request);
    assert_eq!(entries[1].phase, BackendTrafficPhase::Error);
    assert!(entries[1].message.contains("network down"));
}

#[tokio::test]
async fn get_store_detail_records_a_response_body_on_rejection() {
    let tap = Arc::new(BackendTrafficTap::new());
    let client = BackendServerCatalogClient::new(
        RecordingTransport::with_status("nope", 400),
        test_config("https://example.invalid"),
        Some(tap_handle(&tap)),
    );

    client.get_store_detail("store-1").await;

    let entries = tap.entries();
    assert_eq!(entries[1].message, "nope");
    assert_eq!(entries[1].status_code, Some(400));
}

#[tokio::test]
async fn get_store_list_sends_the_country_code_as_a_query_parameter() {
    let transport = Arc::new(RecordingTransport::new(r#"{"stores":[]}"#));
    let client = BackendServerCatalogClient::new(
        Arc::clone(&transport),
        test_config("https://example.invalid"),
        None,
    );

    let result = client.get_store_list("KR").await;

    assert!(result.success, "{}", result.message);
    let request = transport.request().expect("a request was sent");
    assert_eq!(request.method, HttpMethod::Get);
    assert_eq!(
        request.url,
        "https://example.invalid/v1/service/stores?country_code=KR"
    );
}

#[tokio::test]
async fn path_ids_are_percent_encoded() {
    let transport = Arc::new(RecordingTransport::new(EMPTY_STORE_DETAIL_BODY));
    let client = BackendServerCatalogClient::new(
        Arc::clone(&transport),
        test_config("https://example.invalid"),
        None,
    );

    client.get_store_detail("store 1/x").await;

    assert_eq!(
        transport.request().expect("a request was sent").url,
        "https://example.invalid/v1/service/stores/store%201%2Fx/detail"
    );
}

#[tokio::test]
async fn every_write_endpoint_uses_its_documented_method_and_path() {
    let transport = Arc::new(RecordingTransport::new(
        r#"{"id":"s","store_name":"n","created_at":"t","store_id":"s","pc_id":"p","object_id":"o"}"#,
    ));
    let client = BackendServerCatalogClient::new(
        Arc::clone(&transport),
        test_config("https://example.invalid"),
        None,
    );

    client
        .create_store(&BackendStoreCreateRequest {
            store_name: "Main".to_owned(),
            country_code: "KR".to_owned(),
            address: "123 Seoul St".to_owned(),
            latitude: 37.5,
            longitude: 127.0,
            timezone: "Asia/Seoul".to_owned(),
            operate_times: Vec::new(),
        })
        .await;
    let request = transport.request().expect("a request was sent");
    assert_eq!(request.method, HttpMethod::Post);
    assert_eq!(request.url, "https://example.invalid/v1/service/stores");

    client.update_store("store-1", &Default::default()).await;
    let request = transport.request().expect("a request was sent");
    assert_eq!(request.method, HttpMethod::Put);
    assert_eq!(
        request.url,
        "https://example.invalid/v1/service/stores/store-1"
    );

    client
        .create_pc(
            "store-1",
            &BackendPcCreateRequest {
                pc_name: "PC".to_owned(),
                sw_version: "1.1.1.0".to_owned(),
            },
        )
        .await;
    let request = transport.request().expect("a request was sent");
    assert_eq!(request.method, HttpMethod::Post);
    assert_eq!(
        request.url,
        "https://example.invalid/v1/service/stores/store-1/pcs"
    );

    client
        .create_object(
            "store-1",
            "pc-1",
            &BackendObjectCreateRequest {
                object_name: "Robot A".to_owned(),
                object_operation_time: BackendTimeRange {
                    start_time: "09:00".to_owned(),
                    end_time: "21:00".to_owned(),
                },
                schedule_flag: true,
                firmware_version: BackendFirmwareVersion {
                    board_id: "1-2".to_owned(),
                    board_type: "AC".to_owned(),
                    version: "1.0.0".to_owned(),
                },
                operation_status: "STOP".to_owned(),
            },
        )
        .await;
    let request = transport.request().expect("a request was sent");
    assert_eq!(request.method, HttpMethod::Post);
    assert_eq!(
        request.url,
        "https://example.invalid/v1/service/stores/store-1/pcs/pc-1/objects"
    );

    client
        .update_object("obj-1", &BackendObjectUpdateRequest::default())
        .await;
    let request = transport.request().expect("a request was sent");
    assert_eq!(request.method, HttpMethod::Put);
    assert_eq!(
        request.url,
        "https://example.invalid/v1/service/objects/obj-1"
    );
}

fn object_request(name: &str) -> BackendObjectCreateRequest {
    BackendObjectCreateRequest {
        object_name: name.to_owned(),
        object_operation_time: BackendTimeRange {
            start_time: "09:00".to_owned(),
            end_time: "18:00".to_owned(),
        },
        schedule_flag: false,
        firmware_version: BackendFirmwareVersion {
            board_id: "1".to_owned(),
            board_type: "ACC".to_owned(),
            version: "unknown".to_owned(),
        },
        operation_status: "PLAY".to_owned(),
    }
}

#[tokio::test]
async fn create_object_refuses_a_blank_name_without_a_request() {
    for name in ["", "   ", "\t\n"] {
        let transport = Arc::new(RecordingTransport::new(
            r#"{"object_id":"obj-1","created_at":"2026-12-16T00:00:00Z"}"#,
        ));
        let client = BackendServerCatalogClient::new(
            Arc::clone(&transport),
            test_config("https://example.invalid"),
            None,
        );

        let result = client
            .create_object("store-1", "pc-1", &object_request(name))
            .await;

        assert!(!result.success, "{name:?} was accepted");
        assert_eq!(result.status_code, None);
        assert_eq!(result.message, acc_backend::catalog::BLANK_OBJECT_NAME);
        assert!(transport.request().is_none(), "{name:?} reached the server");
    }
}

#[tokio::test]
async fn create_object_sends_the_trimmed_name() {
    let transport = Arc::new(RecordingTransport::new(
        r#"{"object_id":"obj-1","created_at":"2026-12-16T00:00:00Z"}"#,
    ));
    let client = BackendServerCatalogClient::new(
        Arc::clone(&transport),
        test_config("https://example.invalid"),
        None,
    );

    let result = client
        .create_object("store-1", "pc-1", &object_request("  장치 1 "))
        .await;

    assert!(result.success, "{}", result.message);
    let body = transport
        .request()
        .expect("a request was sent")
        .body
        .expect("a body");
    assert!(body.contains(r#""object_name":"장치 1""#), "{body}");
}

#[test]
fn trimmed_object_name_trims_and_rejects_blank() {
    use acc_backend::catalog::trimmed_object_name;
    assert_eq!(trimmed_object_name("  Arm 01 "), Ok("Arm 01".to_owned()));
    assert!(trimmed_object_name("").is_err());
    assert!(trimmed_object_name(" \u{3000}").is_err());
}
