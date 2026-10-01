//! Port of `legacy-winui/.../AnimatronicsControlCenter.Tests/BackendTrafficTapTests.cs`.
//!
//! The C# `changedCount` counts `TrafficChanged` invocations; the port counts the same events on
//! [`BackendTrafficTap::change_count`], because raising them at the frontend is Phase 9.

use std::time::Duration;

use acc_backend::{BackendTrafficTap, HttpMethod, TrafficTap};
use chrono::{DateTime, Utc};

fn now() -> DateTime<Utc> {
    DateTime::parse_from_rfc3339("2026-05-11T10:00:00+09:00")
        .expect("fixed timestamp parses")
        .with_timezone(&Utc)
}

#[test]
fn record_request_raises_traffic_changed_and_marks_uplink_active() {
    let tap = BackendTrafficTap::new();
    let now = now();

    tap.record_request(HttpMethod::Get, "/v1/stores", now);

    let snapshot = tap.snapshot(now);
    assert_eq!(tap.change_count(), 1);
    assert!(snapshot.is_uplink_active);
    assert_eq!(tap.entries().len(), 1);
}

#[test]
fn record_response_raises_traffic_changed_and_updates_log() {
    let tap = BackendTrafficTap::new();
    let now = now();

    tap.record_response(
        HttpMethod::Post,
        "/v1/logs",
        201,
        Duration::from_millis(35),
        "Created",
        now,
    );

    let snapshot = tap.snapshot(now);
    let entries = tap.entries();
    assert_eq!(tap.change_count(), 1);
    assert!(snapshot.is_downlink_active);
    assert!(snapshot.is_server_online);
    assert_eq!(entries.len(), 1);
    assert_eq!(entries[0].status_code, Some(201));
    assert_eq!(entries[0].path, "/v1/logs");
}

#[test]
fn clear_counts_raises_traffic_changed_and_keeps_entries() {
    let tap = BackendTrafficTap::new();
    tap.record_request(HttpMethod::Get, "/v1/stores", now());
    let before = tap.change_count();

    tap.clear_counts();

    assert_eq!(tap.change_count() - before, 1);
    assert_eq!(tap.counts().total_count(), 0);
    assert_eq!(tap.entries().len(), 1);
}

#[test]
fn record_error_marks_downlink_active_and_keeps_the_message() {
    let tap = BackendTrafficTap::new();
    let now = now();

    tap.record_error(
        HttpMethod::Get,
        "/v1/stores",
        Duration::ZERO,
        "network down",
        now,
    );

    let snapshot = tap.snapshot(now);
    assert!(snapshot.is_downlink_active);
    assert!(!snapshot.is_server_online);
    assert_eq!(snapshot.last_error_message.as_deref(), Some("network down"));
    assert_eq!(tap.counts().error_count, 1);
}
