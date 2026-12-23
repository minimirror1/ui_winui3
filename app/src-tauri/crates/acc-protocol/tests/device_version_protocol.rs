//! Integration coverage for `CMD_GET_VERSION` (`0x07`) — firmware version, communication library
//! version and device kind — and for `CMD_UNSUPPORTED` (`0xFD`), the refusal of any opcode.
//!
//! Byte vectors are written out by hand on both sides, the way
//! `tests/motion_chunk_protocol.rs` does, so a change to field order would show up as a byte
//! diff rather than passing a round trip with itself. See `docs/device-version.md`.

use acc_protocol::deserializer::{
    parse_error_response, parse_get_version_response, parse_unsupported_response,
};
use acc_protocol::device_version::{
    DeviceKind, DeviceVersion, VersionQuad, COMM_LIB_VERSION, DEVICE_VERSION_PAYLOAD_SIZE,
};
use acc_protocol::firmware;
use acc_protocol::packet_decoder;
use acc_protocol::proto::{
    BinaryCommand, BinaryErrorCode, ResponseStatus, HOST_ID, RESPONSE_HEADER_SIZE,
};
use acc_protocol::serializer::{encode_get_version, encode_unsupported_response};
use acc_protocol::ProtocolError;

/// Firmware `2.0.1.5`, library `1.0.0.0`, VD — the example in the doc.
fn sample_version() -> DeviceVersion {
    DeviceVersion::new(
        VersionQuad::new(2, 0, 1, 5),
        VersionQuad::new(1, 0, 0, 0),
        DeviceKind::Virtual,
    )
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

/// How firmware from before `CMD_UNSUPPORTED` refuses an unknown command: `CMD_ERROR` as the
/// command byte, not `0x07`.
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
fn the_ok_payload_is_the_firmware_quad_the_library_quad_then_the_kind() {
    assert_eq!(9, DEVICE_VERSION_PAYLOAD_SIZE);
    assert_eq!(
        [0x02, 0x00, 0x01, 0x05, 0x01, 0x00, 0x00, 0x00, 0x02],
        sample_version().to_payload()
    );
}

#[test]
fn decoding_the_payload_recovers_both_versions_and_the_kind() {
    let decoded =
        parse_get_version_response(&sample_version().to_payload()).expect("9 bytes decode");

    assert_eq!(sample_version(), decoded);
    assert_eq!("2.0.1.5", decoded.firmware.to_string());
    assert_eq!("1.0.0.0", decoded.comm_lib.to_string());
    assert_eq!(DeviceKind::Virtual, decoded.device_kind);
}

#[test]
fn every_kind_byte_decodes_and_goes_back_unchanged() {
    let mut payload = sample_version().to_payload();
    for byte in 0..=u8::MAX {
        payload[8] = byte;
        let decoded = parse_get_version_response(&payload).expect("an unknown kind is no error");
        let expected = match byte {
            0x01 => DeviceKind::Stm32,
            0x02 => DeviceKind::Virtual,
            other => DeviceKind::Unknown(other),
        };
        assert_eq!(expected, decoded.device_kind);
        assert_eq!(payload, decoded.to_payload());
    }
    assert_eq!("Unknown(0x7F)", DeviceKind::from_u8(0x7F).to_string());
}

#[test]
fn the_library_version_is_this_crates_cargo_version_with_build_zero() {
    assert_eq!(
        format!("{}.0", env!("CARGO_PKG_VERSION")),
        COMM_LIB_VERSION.to_string()
    );
}

#[test]
fn any_length_other_than_nine_is_rejected_and_says_so() {
    // 8바이트는 예전 형식(뒤 4바이트의 뜻이 다르다)이고, 9바이트를 넘으면 모르는 형식이다. 어느
    // 쪽도 앞부분만 읽어 버전을 꾸며 내지 않는다.
    let mut long = sample_version().to_payload().to_vec();
    long.extend_from_slice(&[0xAA, 0xBB, 0xCC]);
    for length in (0..=long.len()).filter(|&length| length != DEVICE_VERSION_PAYLOAD_SIZE) {
        assert_eq!(
            Err(ProtocolError::InvalidVersionPayload {
                expected: 9,
                actual: length
            }),
            parse_get_version_response(&long[..length]),
            "{length} bytes must not decode"
        );
    }
    assert_eq!(
        "Invalid version payload: expected 9 bytes, got 8.",
        parse_get_version_response(&long[..8])
            .unwrap_err()
            .to_string()
    );
}

#[test]
fn the_whole_byte_range_survives_the_round_trip() {
    let extremes = DeviceVersion::new(
        VersionQuad::new(255, 255, 255, 255),
        VersionQuad::new(0, 0, 0, 0),
        DeviceKind::Stm32,
    );

    let decoded = parse_get_version_response(&extremes.to_payload()).expect("9 bytes decode");

    assert_eq!(extremes, decoded);
    assert_eq!("255.255.255.255", decoded.firmware.to_string());
    assert_eq!("0.0.0.0", decoded.comm_lib.to_string());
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
fn try_ok_payload_hands_back_the_nine_bytes() {
    let frame = build_response(ResponseStatus::Ok, &sample_version().to_payload());

    let payload = firmware::try_ok_payload(Some(frame.as_slice())).expect("an OK frame");

    assert_eq!(sample_version().to_payload().to_vec(), payload);
}

#[test]
fn an_unknown_command_refusal_becomes_the_devices_own_sentence() {
    // 0x07 을 모르는 구형 펌웨어의 답. 버전 문자열을 꾸며 내지 않고 이 문장을 보여준다.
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
fn the_packet_decoder_names_the_command_both_versions_and_the_kind() {
    let frame = build_response(ResponseStatus::Ok, &sample_version().to_payload());

    let result = packet_decoder::decode(&frame);

    assert!(result.is_valid, "{:?}", result.parse_error);
    assert!(result.is_response);
    assert_eq!("GetVersion", result.command);
    assert_eq!("GetVersion OK (GET_VERSION OK)", result.summary);
    assert!(
        result
            .details
            .contains("firmware=2.0.1.5\ncomm_lib=1.0.0.0\ndevice_kind=VD\n"),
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

// ── 6. `0xFD` CMD_UNSUPPORTED — "지원하지 않는 CMD" ──────────────────────

#[test]
fn the_unsupported_answer_is_seven_bytes_and_carries_the_refused_opcode() {
    assert_eq!(0xFD, BinaryCommand::Unsupported.as_u8());
    // binary-protocol-spec.md §4.11 의 예시 바이트: 장치 1 이 0x24 를 거절한다.
    let frame = encode_unsupported_response(1, HOST_ID, 0x24);
    assert_eq!(vec![0x01, 0x00, 0xFD, 0x01, 0x01, 0x00, 0x24], frame);
    assert_eq!(Some(0x24), parse_unsupported_response(&frame));
}

#[test]
fn every_opcode_survives_the_unsupported_round_trip() {
    for cmd in 0..=u8::MAX {
        let frame = encode_unsupported_response(9, HOST_ID, cmd);
        assert_eq!(Some(cmd), parse_unsupported_response(&frame));
    }
}

#[test]
fn only_a_well_formed_unsupported_frame_is_read_as_one() {
    let frame = encode_unsupported_response(1, HOST_ID, 0x24);
    for length in 0..frame.len() {
        assert_eq!(None, parse_unsupported_response(&frame[..length]));
    }
    let mut long = frame.clone();
    long.push(0x00);
    assert_eq!(None, parse_unsupported_response(&long));
    // `CMD_ERROR` 의 첫 payload 바이트는 오류 코드이지 opcode 가 아니다.
    assert_eq!(
        None,
        parse_unsupported_response(&build_unknown_cmd_response())
    );
}

#[test]
fn an_unsupported_answer_names_the_opcode_to_the_command_layer() {
    let known = encode_unsupported_response(1, HOST_ID, 0x24);
    assert_eq!(
        "Unsupported CMD 0x24 (ReadFileChunk).",
        firmware::try_ok_payload(Some(known.as_slice())).unwrap_err()
    );

    let undefined = encode_unsupported_response(1, HOST_ID, 0x7F);
    assert_eq!(
        "Unsupported CMD 0x7F.",
        firmware::try_ok_payload(Some(undefined.as_slice())).unwrap_err()
    );
}

#[test]
fn the_packet_decoder_describes_the_unsupported_answer() {
    let result = packet_decoder::decode(&encode_unsupported_response(1, HOST_ID, 0x24));

    assert!(result.is_valid, "{:?}", result.parse_error);
    assert!(result.is_response);
    assert_eq!("Unsupported(0x24)", result.command);
    assert_eq!(Some("Error"), result.status.as_deref());
    assert!(
        result.details.contains(
            "unsupported_cmd=0x24\ndescription=Unsupported CMD 0x24 (ReadFileChunk).\nraw=24"
        ),
        "{}",
        result.details
    );
}
