//! Port of `legacy-winui/.../AnimatronicsControlCenter.Tests/NetworkTimeServiceTests.cs`.
//!
//! Two MSTest cases have no counterpart, both because the piece they test is not in this crate:
//!
//! - `SynchronizeAsync_RaisesStatusChanged` — the `StatusChanged` event becomes a Tauri event
//!   emitted by the caller, which reads `status()` after `synchronize()` returns. The state that
//!   event would have carried is asserted by every test below.
//! - `Start_TriggersInitialSynchronization` — `Start(TimeSpan)` and its timer move to the Phase 10
//!   background task.

use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;

use acc_core::time_sync::{
    self, NetworkTimeService, SntpTransport, PACKET_SIZE, RECEIVE_TIMESTAMP_OFFSET,
    TRANSMIT_TIMESTAMP_OFFSET,
};
use chrono::{DateTime, TimeDelta, TimeZone, Utc};

/// `NetworkTimeServiceTests.BaseUtc`.
fn base_utc() -> DateTime<Utc> {
    Utc.with_ymd_and_hms(2026, 9, 4, 12, 0, 0)
        .single()
        .expect("an unambiguous UTC instant")
}

/// The pinned PC clock every test injects.
fn base_clock() -> Box<dyn Fn() -> DateTime<Utc> + Send + Sync> {
    Box::new(base_utc)
}

/// `MakeTransport` — fakes an SNTP reply from a server whose clock runs `server_offset` ahead.
///
/// It uses the same base as the injected clock, so `correction == server_offset`.
fn reply_with_offset(server_offset: TimeDelta) -> Vec<u8> {
    let server_now = base_utc() + server_offset;
    let mut response = [0u8; PACKET_SIZE];
    response[0] = 0x24; // server mode
    response[1] = 2; // stratum 2
    time_sync::write_timestamp(&mut response, RECEIVE_TIMESTAMP_OFFSET, server_now);
    time_sync::write_timestamp(&mut response, TRANSMIT_TIMESTAMP_OFFSET, server_now);
    response.to_vec()
}

fn working_transport(server_offset: TimeDelta) -> SntpTransport {
    Box::new(move |_server, _request| Ok(reply_with_offset(server_offset)))
}

/// `FailingTransport`.
fn failing_transport() -> SntpTransport {
    Box::new(|_server, _request| Err("unreachable".to_owned()))
}

fn servers(names: &[&str]) -> Vec<String> {
    names.iter().map(|name| (*name).to_owned()).collect()
}

#[test]
fn utc_now_before_any_sync_returns_the_pc_clock() {
    let service =
        NetworkTimeService::new(servers(&["ntp.example"]), failing_transport(), base_clock());

    assert_eq!(service.utc_now(), base_utc());
    assert!(!service.status().is_synchronized);
    assert_eq!(service.status().correction, TimeDelta::zero());
}

#[test]
fn synchronize_server_ahead_ten_seconds_applies_correction_to_utc_now() {
    let service = NetworkTimeService::new(
        servers(&["ntp.example"]),
        working_transport(TimeDelta::seconds(10)),
        base_clock(),
    );

    assert!(service.synchronize());

    let status = service.status();
    assert!(status.is_synchronized);
    assert_eq!(status.synced_server.as_deref(), Some("ntp.example"));
    assert!(status.last_error.is_none());
    let drift = (service.utc_now() - (base_utc() + TimeDelta::seconds(10))).abs();
    assert!(
        drift < TimeDelta::milliseconds(50),
        "drift={}ms",
        drift.num_milliseconds()
    );
}

#[test]
fn synchronize_first_server_fails_falls_back_to_second() {
    let calls = Arc::new(AtomicUsize::new(0));
    let counter = Arc::clone(&calls);
    let transport: SntpTransport = Box::new(move |server, _request| {
        counter.fetch_add(1, Ordering::SeqCst);
        if server == "bad.example" {
            return Err("no response".to_owned());
        }
        Ok(reply_with_offset(TimeDelta::zero()))
    });
    let service = NetworkTimeService::new(
        servers(&["bad.example", "good.example"]),
        transport,
        base_clock(),
    );

    assert!(service.synchronize());

    assert_eq!(calls.load(Ordering::SeqCst), 2);
    assert_eq!(
        service.status().synced_server.as_deref(),
        Some("good.example")
    );
}

#[test]
fn synchronize_all_servers_fail_keeps_the_pc_clock_and_reports_the_error() {
    let service = NetworkTimeService::new(
        servers(&["a.example", "b.example"]),
        failing_transport(),
        base_clock(),
    );

    assert!(!service.synchronize());

    let status = service.status();
    assert!(!status.is_synchronized);
    assert_eq!(status.last_error.as_deref(), Some("b.example: unreachable"));
    assert_eq!(service.utc_now(), base_utc());
}

#[test]
fn synchronize_failure_after_success_keeps_the_last_correction() {
    let fail = Arc::new(AtomicUsize::new(0));
    let flag = Arc::clone(&fail);
    let transport: SntpTransport = Box::new(move |_server, _request| {
        if flag.load(Ordering::SeqCst) == 1 {
            return Err("offline".to_owned());
        }
        Ok(reply_with_offset(TimeDelta::seconds(10)))
    });
    let service = NetworkTimeService::new(servers(&["ntp.example"]), transport, base_clock());
    assert!(service.synchronize());

    fail.store(1, Ordering::SeqCst);
    assert!(!service.synchronize());

    let status = service.status();
    assert!(
        status.is_synchronized,
        "a previous success must survive a later failure"
    );
    assert_eq!(status.last_error.as_deref(), Some("ntp.example: offline"));
    let drift = (service.utc_now() - (base_utc() + TimeDelta::seconds(10))).abs();
    assert!(drift < TimeDelta::milliseconds(50));
}

/// A reply that arrives but does not parse is a per-server failure like any other, and the
/// recorded message is `"{server}: {reason}"`.
#[test]
fn synchronize_unusable_reply_records_the_parse_error_against_the_server() {
    let transport: SntpTransport = Box::new(|_server, _request| Ok(vec![0u8; 10]));
    let service = NetworkTimeService::new(servers(&["ntp.example"]), transport, base_clock());

    assert!(!service.synchronize());

    assert_eq!(
        service.status().last_error.as_deref(),
        Some("ntp.example: Response too short: 10 bytes.")
    );
}

/// `_status = _status with { LastError = lastError }` — a success clears the stored error.
#[test]
fn a_later_success_clears_the_stored_error() {
    let fail = Arc::new(AtomicUsize::new(1));
    let flag = Arc::clone(&fail);
    let transport: SntpTransport = Box::new(move |_server, _request| {
        if flag.load(Ordering::SeqCst) == 1 {
            return Err("offline".to_owned());
        }
        Ok(reply_with_offset(TimeDelta::seconds(10)))
    });
    let service = NetworkTimeService::new(servers(&["ntp.example"]), transport, base_clock());
    assert!(!service.synchronize());
    assert!(service.status().last_error.is_some());

    fail.store(0, Ordering::SeqCst);
    assert!(service.synchronize());

    assert!(service.status().last_error.is_none());
}

/// `last_sync_utc` is the *corrected* time, not the PC clock.
#[test]
fn last_sync_utc_is_the_corrected_time() {
    let service = NetworkTimeService::new(
        servers(&["ntp.example"]),
        working_transport(TimeDelta::seconds(10)),
        base_clock(),
    );

    assert!(service.synchronize());

    let last_sync = service.status().last_sync_utc.expect("a sync time");
    let drift = (last_sync - (base_utc() + TimeDelta::seconds(10))).abs();
    assert!(drift < TimeDelta::milliseconds(50));
}

/// An empty server list cannot succeed and has nothing to blame.
#[test]
fn synchronize_without_servers_fails_without_an_error_message() {
    let service = NetworkTimeService::new(Vec::new(), failing_transport(), base_clock());

    assert!(!service.synchronize());

    let status = service.status();
    assert!(!status.is_synchronized);
    assert!(status.last_error.is_none());
}

// ── plain-type conversions for the Tauri command boundary (Phase 9g) ──

/// Before any sync there is nothing to format.
#[test]
fn last_sync_utc_rfc3339_is_none_before_any_sync() {
    let service =
        NetworkTimeService::new(servers(&["ntp.example"]), failing_transport(), base_clock());

    assert_eq!(service.status().last_sync_utc_rfc3339(), None);
    assert_eq!(service.status().correction_seconds(), 0.0);
}

/// After a sync, the RFC 3339 string round-trips the same instant `last_sync_utc` holds, and
/// `correction_seconds` carries the sign (server ahead of the PC clock is positive).
#[test]
fn helpers_expose_last_sync_and_correction_as_plain_types() {
    let service = NetworkTimeService::new(
        servers(&["ntp.example"]),
        working_transport(TimeDelta::seconds(10)),
        base_clock(),
    );

    assert!(service.synchronize());

    let status = service.status();
    let formatted = status
        .last_sync_utc_rfc3339()
        .expect("a sync time was recorded");
    let parsed: DateTime<Utc> = formatted
        .parse::<DateTime<chrono::FixedOffset>>()
        .expect("a valid RFC 3339 timestamp")
        .into();
    assert_eq!(parsed, status.last_sync_utc.expect("a sync time"));

    assert!((status.correction_seconds() - 10.0).abs() < 0.05);
}

/// A negative correction (PC clock ahead of the server) keeps its sign through the f64
/// conversion.
#[test]
fn correction_seconds_keeps_the_sign_when_the_pc_clock_is_ahead() {
    let service = NetworkTimeService::new(
        servers(&["ntp.example"]),
        working_transport(TimeDelta::seconds(-5)),
        base_clock(),
    );

    assert!(service.synchronize());

    assert!((service.status().correction_seconds() - (-5.0)).abs() < 0.05);
}
