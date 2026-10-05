//! Integration coverage for `CMD_GET_VERSION` (`0x07`) — the firmware / XBee-protocol version
//! query.
//!
//! Byte vectors are written out by hand on both sides, the way
//! `tests/motion_chunk_protocol.rs` does, so a change to field order would show up as a byte
//! diff rather than passing a round trip with itself. See `docs/device-version.md`.

use acc_protocol::deserializer::{parse_error_response, parse_get_version_response};
use acc_protocol::device_version::{DeviceVersion, VersionQuad, DEVICE_VERSION_PAYLOAD_SIZE};
use acc_protocol::firmware;
use acc_protocol::packet_decoder;
use acc_protocol::proto::{
    BinaryCommand, BinaryErrorCode, ResponseStatus, HOST_ID, RESPONSE_HEADER_SIZE,
};
use acc_protocol::serializer::encode_get_version;

/// Firmware `1.0.0.0`, library `1.1.17.0` — VD's defaults, and the example in the doc.
fn sample_version() -> DeviceVersion {
    DeviceVersion::new(VersionQuad::new(1, 0, 0, 0), VersionQuad::new(1, 1, 17, 0))
}

fn build_response(status: ResponseStatus, payload: &[u8]) -> Vec<u8> {
    let length = (payload.len() as u16).to_le_bytes();
    let mut frame = Vec::with_capacity(RESPONSE_HEADER_SIZE + payload.len());
    frame.extend_from_slice(&[
        1,
        HOST_ID,
        BinaryCommand::GetVersion.as_u8(),
        status.as_u8(),
        length[0],
        length[1],
    ]);
    frame.extend_from_slice(payload);
    frame
}

/// The firmware's refusal of an unknown command: `CMD_ERROR` as the command byte, not `0x07`.
fn build_unknown_cmd_response() -> Vec<u8> {
    let payload = [BinaryErrorCode::UnknownCmd.as_u8(), 0x00];
    let mut frame = vec![
        1,
        HOST_ID,
        BinaryCommand::Error.as_u8(),
        ResponseStatus::Error.as_u8(),
        payload.len() as u8,
        0x00,
    ];
    frame.extend_from_slice(&payload);
    frame
}

// ── 1. 요청 인코딩 ────────────────────────────────────────────────────────

#[test]
fn the_request_is_the_bare_five_byte_header_with_no_payload() {
    // docs/device-version.md §3 의 예시 바이트와 같아야 한다.
    assert_eq!(
        vec![HOST_ID, 1, 0x07, 0x00, 0x00],
        encode_get_version(HOST_ID, 1)
    );
}

#[test]
fn the_opcode_is_0x07() {
    assert_eq!(0x07, BinaryCommand::GetVersion.as_u8());
    assert_eq!(
        Some(BinaryCommand::GetVersion),
        BinaryCommand::from_u8(0x07)
    );
}

// ── 2. 응답 페이로드 ──────────────────────────────────────────────────────

#[test]
fn the_ok_payload_is_the_firmware_quad_then_the_protocol_quad() {
    assert_eq!(8, DEVICE_VERSION_PAYLOAD_SIZE);
    assert_eq!(
        [0x01, 0x00, 0x00, 0x00, 0x01, 0x01, 0x11, 0x00],
        sample_version().to_payload()
    );
}

#[test]
fn decoding_the_payload_recovers_both_versions() {
    let decoded =
        parse_get_version_response(&sample_version().to_payload()).expect("8 bytes decode");

    assert_eq!(sample_version(), decoded);
    assert_eq!("1.0.0.0", decoded.firmware.to_string());
    assert_eq!("1.1.17.0", decoded.protocol.to_string());
}

#[test]
fn a_payload_shorter_than_eight_bytes_is_rejected() {
    // 7바이트를 받아들이면 둘 중 한 버전을 0 으로 꾸며 보여주게 된다 — "모른다" 와
    // "0.0.0.0 이다" 를 섞지 않는다.
    let full = sample_version().to_payload();
    for length in 0..DEVICE_VERSION_PAYLOAD_SIZE {
        assert_eq!(
            None,
            parse_get_version_response(&full[..length]),
            "{length} bytes must not decode"
        );
    }
}

#[test]
fn trailing_bytes_past_the_eighth_are_ignored() {
    let mut payload = sample_version().to_payload().to_vec();
    payload.extend_from_slice(&[0xAA, 0xBB, 0xCC]);

    assert_eq!(
        Some(sample_version()),
        parse_get_version_response(&payload),
        "reserved trailing fields must not void the two versions we do understand"
    );
}

#[test]
fn the_whole_byte_range_survives_the_round_trip() {
    let extremes = DeviceVersion::new(
        VersionQuad::new(255, 255, 255, 255),
        VersionQuad::new(0, 0, 0, 0),
    );

    let decoded = parse_get_version_response(&extremes.to_payload()).expect("8 bytes decode");

    assert_eq!(extremes, decoded);
    assert_eq!("255.255.255.255", decoded.firmware.to_string());
    assert_eq!("0.0.0.0", decoded.protocol.to_string());
}

// ── 3. 표시 형식 ──────────────────────────────────────────────────────────

#[test]
fn a_quad_renders_as_four_decimal_parts() {
    assert_eq!("1.1.17.0", VersionQuad::new(1, 1, 17, 0).to_string());
    // 0 채우기도, `v` 접두사도 없다.
    assert_eq!("0.0.0.0", VersionQuad::default().to_string());
    assert_eq!("10.2.3.40", VersionQuad::new(10, 2, 3, 40).to_string());
}

// ── 4. 커맨드 레이어가 보는 응답 ─────────────────────────────────────────

#[test]
fn try_ok_payload_hands_back_the_eight_bytes() {
    let frame = build_response(ResponseStatus::Ok, &sample_version().to_payload());

    let payload = firmware::try_ok_payload(Some(frame.as_slice())).expect("an OK frame");

    assert_eq!(sample_version().to_payload().to_vec(), payload);
}

#[test]
fn an_unknown_command_refusal_becomes_the_devices_own_sentence() {
    // 0x07 을 모르는 현재 펌웨어의 답. 버전 문자열을 꾸며 내지 않고 이 문장을 보여준다.
    let frame = build_unknown_cmd_response();

    let message = firmware::try_ok_payload(Some(frame.as_slice())).unwrap_err();

    assert_eq!("Device did not recognize the command.", message);
    assert_eq!(
        (BinaryErrorCode::UnknownCmd.as_u8(), String::new()),
        parse_error_response(&frame[RESPONSE_HEADER_SIZE..])
    );
}

#[test]
fn no_response_at_all_reports_silence() {
    assert_eq!(
        "No response from device.",
        firmware::try_ok_payload(None).unwrap_err()
    );
}

// ── 5. 시리얼 모니터 패킷 디코더 ─────────────────────────────────────────

#[test]
fn the_packet_decoder_names_the_command_and_both_versions() {
    let frame = build_response(ResponseStatus::Ok, &sample_version().to_payload());

    let result = packet_decoder::decode(&frame);

    assert!(result.is_valid, "{:?}", result.parse_error);
    assert!(result.is_response);
    assert_eq!("GetVersion", result.command);
    assert_eq!("GetVersion OK (GET_VERSION OK)", result.summary);
    assert!(
        result.details.contains("firmware=1.0.0.0"),
        "{}",
        result.details
    );
    assert!(
        result.details.contains("protocol=1.1.17.0"),
        "{}",
        result.details
    );
}

#[test]
fn the_packet_decoder_names_a_short_version_payload_as_malformed() {
    let frame = build_response(ResponseStatus::Ok, &[0x01, 0x00, 0x00]);

    let result = packet_decoder::decode(&frame);

    assert!(
        result
            .details
            .contains("payload_error=invalid GET_VERSION payload"),
        "{}",
        result.details
    );
}

#[test]
fn the_packet_decoder_reads_the_request_frame_too() {
    let result = packet_decoder::decode(&encode_get_version(HOST_ID, 1));

    assert!(result.is_valid, "{:?}", result.parse_error);
    assert!(!result.is_response);
    assert_eq!("GetVersion REQUEST (GET_VERSION REQUEST)", result.summary);
    assert_eq!(0, result.payload_length);
}

#[test]
fn the_packet_decoder_describes_the_unknown_command_refusal() {
    let result = packet_decoder::decode(&build_unknown_cmd_response());

    assert!(result.is_valid, "{:?}", result.parse_error);
    assert!(
        result.details.contains("error_code=UnknownCmd"),
        "{}",
        result.details
    );
    assert!(
        result
            .details
            .contains("description=Device did not recognize the command."),
        "{}",
        result.details
    );
}
