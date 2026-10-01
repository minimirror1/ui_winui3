//! Port of `legacy-winui/.../AnimatronicsControlCenter.Tests/SntpPacketTests.cs`.

use acc_core::time_sync::{
    self, SntpError, PACKET_SIZE, RECEIVE_TIMESTAMP_OFFSET, TRANSMIT_TIMESTAMP_OFFSET,
};
use chrono::{DateTime, TimeDelta, TimeZone, Utc};

/// `SntpPacketTests.T1`.
fn t1() -> DateTime<Utc> {
    Utc.with_ymd_and_hms(2026, 9, 4, 12, 0, 0)
        .single()
        .expect("an unambiguous UTC instant")
}

/// `BuildServerResponse` — a stratum-2 server reply stamped at T2 and T3.
fn server_response(receive_time: DateTime<Utc>, transmit_time: DateTime<Utc>) -> [u8; PACKET_SIZE] {
    let mut response = [0u8; PACKET_SIZE];
    response[0] = 0x24; // LI=0, VN=4, Mode=4 (server)
    response[1] = 2; // stratum 2
    time_sync::write_timestamp(&mut response, RECEIVE_TIMESTAMP_OFFSET, receive_time);
    time_sync::write_timestamp(&mut response, TRANSMIT_TIMESTAMP_OFFSET, transmit_time);
    response
}

#[test]
fn build_request_is_48_bytes_with_client_mode_header() {
    let request = time_sync::build_request();

    assert_eq!(request.len(), 48);
    assert_eq!(request[0], 0x23, "LI=0, VN=4, Mode=3 (client)");
    assert!(request[1..].iter().all(|byte| *byte == 0));
}

#[test]
fn timestamp_write_and_read_round_trips_within_one_millisecond() {
    let mut buffer = [0u8; PACKET_SIZE];
    let time = Utc
        .with_ymd_and_hms(2026, 9, 4, 1, 2, 3)
        .single()
        .expect("an unambiguous UTC instant")
        + TimeDelta::milliseconds(456);

    time_sync::write_timestamp(&mut buffer, TRANSMIT_TIMESTAMP_OFFSET, time);
    let round_tripped = time_sync::read_timestamp(&buffer, TRANSMIT_TIMESTAMP_OFFSET);

    assert!((round_tripped - time).abs() < TimeDelta::milliseconds(1));
}

#[test]
fn parse_correction_server_ahead_ten_seconds_returns_plus_ten_correction() {
    // The server clock is +10s, the one-way delay is a symmetric 50ms, server processing is 0.
    let t4 = t1() + TimeDelta::milliseconds(100);
    let server_receive = t1() + TimeDelta::milliseconds(50) + TimeDelta::seconds(10);
    let response = server_response(server_receive, server_receive);

    let correction = time_sync::parse_correction(&response, t1(), t4).expect("a usable reply");

    assert!(
        (correction - TimeDelta::seconds(10)).abs() < TimeDelta::milliseconds(5),
        "correction={}ms",
        correction.num_milliseconds()
    );
}

#[test]
fn parse_correction_clocks_in_sync_returns_near_zero() {
    let t4 = t1() + TimeDelta::milliseconds(80);
    let server_receive = t1() + TimeDelta::milliseconds(40);
    let response = server_response(server_receive, server_receive);

    let correction = time_sync::parse_correction(&response, t1(), t4).expect("a usable reply");

    assert!(correction.abs() < TimeDelta::milliseconds(5));
}

#[test]
fn parse_correction_too_short_response_fails() {
    let error = time_sync::parse_correction(&[0u8; 10], t1(), t1() + TimeDelta::milliseconds(100))
        .expect_err("a rejection");

    assert_eq!(error, SntpError::ResponseTooShort(10));
}

#[test]
fn parse_correction_non_server_mode_fails() {
    let mut response = server_response(t1(), t1());
    response[0] = 0x23; // Mode=3 (client) — not a server reply

    let error = time_sync::parse_correction(&response, t1(), t1() + TimeDelta::milliseconds(100))
        .expect_err("a rejection");

    assert_eq!(error, SntpError::NotAServerResponse(3));
}

#[test]
fn parse_correction_kiss_of_death_stratum_zero_fails() {
    let mut response = server_response(t1(), t1());
    response[1] = 0; // stratum 0 = kiss-of-death

    let error = time_sync::parse_correction(&response, t1(), t1() + TimeDelta::milliseconds(100))
        .expect_err("a rejection");

    assert_eq!(error, SntpError::InvalidStratum(0));
}

/// The C# guard is `stratum is < 1 or > 15`; 16 and above means the server is unsynchronized.
#[test]
fn parse_correction_unsynchronized_stratum_fails() {
    let mut response = server_response(t1(), t1());
    response[1] = 16;

    let error = time_sync::parse_correction(&response, t1(), t1() + TimeDelta::milliseconds(100))
        .expect_err("a rejection");

    assert_eq!(error, SntpError::InvalidStratum(16));
}

#[test]
fn parse_correction_zero_transmit_timestamp_fails() {
    let mut response = [0u8; PACKET_SIZE];
    response[0] = 0x24; // LI=0, VN=4, Mode=4 (server)
    response[1] = 2; // stratum 2
    time_sync::write_timestamp(&mut response, RECEIVE_TIMESTAMP_OFFSET, t1());
    // Transmit (offset 40) is left at zero.

    let error = time_sync::parse_correction(&response, t1(), t1() + TimeDelta::milliseconds(100))
        .expect_err("a rejection");

    assert_eq!(error, SntpError::ZeroTransmitTimestamp);
}

/// The messages end up in `TimeSyncStatus.last_error` and from there on screen, so the wording
/// is part of the port.
#[test]
fn rejection_messages_match_the_winui_text() {
    assert_eq!(
        SntpError::ResponseTooShort(10).to_string(),
        "Response too short: 10 bytes."
    );
    assert_eq!(
        SntpError::NotAServerResponse(3).to_string(),
        "Not a server response (mode=3)."
    );
    assert_eq!(
        SntpError::InvalidStratum(0).to_string(),
        "Invalid stratum 0 (kiss-of-death or unsynchronized)."
    );
    assert_eq!(
        SntpError::ZeroTransmitTimestamp.to_string(),
        "Transmit timestamp is zero."
    );
}
