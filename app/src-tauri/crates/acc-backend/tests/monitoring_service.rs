//! Port of
//! `legacy-winui/.../AnimatronicsControlCenter.Tests/BackendMonitoringServiceTests.cs`.
//!
//! The WinUI test builds a real `SettingsService` over a temp file; the port passes a
//! [`acc_backend::BackendConfig`] instead, so nothing touches the filesystem.

mod support;

use std::sync::Arc;

use acc_backend::monitoring::BackendMonitoringService;
use acc_backend::traffic::BackendTrafficPhase;
use acc_backend::{BackendTrafficTap, HttpMethod};
use acc_core::{Device, MotionState};
use support::{tap_handle, test_config, test_config_with_mapping, RecordingTransport};

#[tokio::test]
async fn send_object_log_posts_log_to_mapped_object() {
    let transport = Arc::new(RecordingTransport::new(r#"{"ok":true}"#));
    let service = BackendMonitoringService::new(
        Arc::clone(&transport),
        test_config_with_mapping("https://example.invalid", 2, "obj-1"),
        None,
    );
    let mut device = Device::new(2);
    device.motion_state = MotionState::Playing;

    let result = service.send_object_log(&device).await;

    assert!(result.success, "{}", result.message);
    let request = transport.request().expect("a request was sent");
    assert_eq!(request.method, HttpMethod::Post);
    assert_eq!(
        request.url,
        "https://example.invalid/v1/service/objects/obj-1/logs"
    );
    // `/power` is the SSE subscription; the log upload must never hit it.
    assert!(!request.url.contains("/power"), "{}", request.url);

    let body = request.body.expect("a body was sent");
    assert!(body.contains(r#""power_status""#), "{body}");
    assert!(body.contains(r#""operation_status":"PLAY""#), "{body}");
    assert!(body.contains(r#""error_data""#), "{body}");
}

#[tokio::test]
async fn send_object_log_missing_object_mapping_does_not_send_network_request() {
    let transport = Arc::new(RecordingTransport::new(r#"{"ok":true}"#));
    let service = BackendMonitoringService::new(
        Arc::clone(&transport),
        test_config("https://example.invalid"),
        None,
    );

    let result = service.send_object_log(&Device::new(2)).await;

    assert!(!result.success);
    assert_eq!(result.message, "No backend object mapping for device 2.");
    assert!(transport.request().is_none());
}

#[tokio::test]
async fn send_object_log_blank_object_mapping_does_not_send_network_request() {
    let transport = Arc::new(RecordingTransport::new(r#"{"ok":true}"#));
    let service = BackendMonitoringService::new(
        Arc::clone(&transport),
        test_config_with_mapping("https://example.invalid", 2, "   "),
        None,
    );

    let result = service.send_object_log(&Device::new(2)).await;

    assert!(!result.success);
    assert!(transport.request().is_none());
}

#[tokio::test]
async fn send_object_log_disabled_returns_failure_without_network_request() {
    let transport = Arc::new(RecordingTransport::new(r#"{"ok":true}"#));
    let mut config = test_config_with_mapping("https://example.invalid", 2, "obj-1");
    config.is_backend_sync_enabled = false;
    let service = BackendMonitoringService::new(Arc::clone(&transport), config, None);

    let result = service.send_object_log(&Device::new(2)).await;

    assert!(!result.success);
    assert_eq!(result.message, "Backend sync disabled.");
    assert!(transport.request().is_none());
}

#[tokio::test]
async fn send_object_log_records_backend_traffic() {
    let tap = Arc::new(BackendTrafficTap::new());
    let service = BackendMonitoringService::new(
        RecordingTransport::new(r#"{"ok":true}"#),
        test_config_with_mapping("https://example.invalid", 2, "obj-1"),
        Some(tap_handle(&tap)),
    );

    service.send_object_log(&Device::new(2)).await;

    let entries = tap.entries();
    assert_eq!(entries.len(), 2);
    assert_eq!(entries[0].phase, BackendTrafficPhase::Request);
    assert_eq!(entries[1].phase, BackendTrafficPhase::Response);
    assert_eq!(entries[1].path, "/v1/service/objects/obj-1/logs");
    assert_eq!(entries[1].status_code, Some(200));
}

#[tokio::test]
async fn send_object_log_rejection_reports_the_response_body() {
    let service = BackendMonitoringService::new(
        RecordingTransport::with_status("bad request", 400),
        test_config_with_mapping("https://example.invalid", 2, "obj-1"),
        None,
    );

    let result = service.send_object_log(&Device::new(2)).await;

    assert!(!result.success);
    assert_eq!(result.status_code, Some(400));
    assert_eq!(result.message, "bad request");
}
