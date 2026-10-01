//! Port of `legacy-winui/.../AnimatronicsControlCenter.Tests/BackendTrafficStateTests.cs`.
//!
//! C# passes a `Uri` and the state stores `uri.AbsolutePath`; the port takes the path directly,
//! so the test URLs collapse to the paths the C# assertions already compare against.

use std::time::Duration;

use acc_backend::traffic::{BackendTrafficPhase, BackendTrafficState};
use acc_backend::HttpMethod;
use chrono::{DateTime, Utc};

fn now() -> DateTime<Utc> {
    DateTime::parse_from_rfc3339("2026-05-11T10:00:00+09:00")
        .expect("fixed timestamp parses")
        .with_timezone(&Utc)
}

#[test]
fn snapshot_marks_uplink_and_downlink_active_within_activity_window() {
    let mut state = BackendTrafficState::new();
    let now = now();

    state.record_request(HttpMethod::Get, "/v1/stores", now);
    state.record_response(
        HttpMethod::Get,
        "/v1/stores",
        200,
        Duration::from_millis(42),
        "OK",
        now + chrono::Duration::milliseconds(20),
    );

    let snapshot = state.snapshot(now + chrono::Duration::milliseconds(250));

    assert!(snapshot.is_uplink_active);
    assert!(snapshot.is_downlink_active);
}

#[test]
fn snapshot_expires_activity_after_activity_window() {
    let mut state = BackendTrafficState::new();
    let now = now();

    state.record_request(HttpMethod::Post, "/v1/logs", now);
    state.record_response(
        HttpMethod::Post,
        "/v1/logs",
        200,
        Duration::from_millis(20),
        "OK",
        now,
    );

    let snapshot = state.snapshot(now + chrono::Duration::milliseconds(351));

    assert!(!snapshot.is_uplink_active);
    assert!(!snapshot.is_downlink_active);
}

#[test]
fn snapshot_returns_online_when_successful_communication_is_recent() {
    let mut state = BackendTrafficState::new();
    let now = now();

    state.record_response(
        HttpMethod::Get,
        "/v1/stores",
        204,
        Duration::from_millis(12),
        "OK",
        now,
    );

    let snapshot = state.snapshot(now + chrono::Duration::seconds(30));

    assert!(snapshot.is_server_online);
    assert_eq!(snapshot.last_success_at, Some(now));
    assert!(snapshot.last_failure_at.is_none());
}

#[test]
fn snapshot_returns_offline_when_successful_communication_is_stale() {
    let mut state = BackendTrafficState::new();
    let now = now();

    state.record_response(
        HttpMethod::Get,
        "/v1/stores",
        200,
        Duration::from_millis(12),
        "OK",
        now,
    );

    let snapshot = state.snapshot(now + chrono::Duration::minutes(6));

    assert!(!snapshot.is_server_online);
}

#[test]
fn a_non_success_response_records_a_failure_and_its_message() {
    let mut state = BackendTrafficState::new();
    let now = now();

    state.record_response(
        HttpMethod::Get,
        "/v1/stores",
        400,
        Duration::from_millis(12),
        "nope",
        now,
    );

    let snapshot = state.snapshot(now);

    assert!(!snapshot.is_server_online);
    assert_eq!(snapshot.last_failure_at, Some(now));
    assert_eq!(snapshot.last_error_message.as_deref(), Some("nope"));
}

#[test]
fn entries_keep_the_latest_one_hundred_records() {
    let mut state = BackendTrafficState::new();
    let now = now();

    for index in 0..105i64 {
        state.record_response(
            HttpMethod::Get,
            &format!("/v1/items/{index}"),
            200,
            Duration::from_millis(index as u64),
            "OK",
            now + chrono::Duration::seconds(index),
        );
    }

    let entries = state.entries();

    assert_eq!(entries.len(), 100);
    assert_eq!(entries.first().expect("first").path, "/v1/items/5");
    assert_eq!(entries.last().expect("last").path, "/v1/items/104");
}

#[test]
fn record_traffic_updates_request_response_error_and_total_counts() {
    let mut state = BackendTrafficState::new();
    let now = now();

    state.record_request(HttpMethod::Get, "/v1/stores", now);
    state.record_response(
        HttpMethod::Get,
        "/v1/stores",
        200,
        Duration::from_millis(42),
        "OK",
        now,
    );
    state.record_error(HttpMethod::Get, "/v1/stores", Duration::ZERO, "Failed", now);

    let counts = state.counts();

    assert_eq!(counts.request_count, 1);
    assert_eq!(counts.response_count, 1);
    assert_eq!(counts.error_count, 1);
    assert_eq!(counts.total_count(), 3);
}

#[test]
fn clear_counts_does_not_clear_traffic_entries() {
    let mut state = BackendTrafficState::new();
    let now = now();
    state.record_request(HttpMethod::Get, "/v1/stores", now);
    state.record_response(
        HttpMethod::Get,
        "/v1/stores",
        200,
        Duration::from_millis(42),
        "OK",
        now,
    );

    state.clear_counts();

    assert_eq!(state.counts().total_count(), 0);
    assert_eq!(state.entries().len(), 2);
}

#[test]
fn entries_record_the_phase_the_caller_asked_for() {
    let mut state = BackendTrafficState::new();
    let now = now();

    state.record_request(HttpMethod::Put, "/v1/stores", now);
    state.record_error(HttpMethod::Put, "/v1/stores", Duration::ZERO, "boom", now);

    let entries = state.entries();

    assert_eq!(entries[0].phase, BackendTrafficPhase::Request);
    assert_eq!(entries[0].message, "Request sent");
    assert!(entries[0].duration.is_none());
    assert_eq!(entries[1].phase, BackendTrafficPhase::Error);
    assert_eq!(entries[1].method, HttpMethod::Put);
    assert!(entries[1].status_code.is_none());
}
