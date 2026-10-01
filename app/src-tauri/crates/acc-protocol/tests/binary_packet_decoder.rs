//! Port of `AnimatronicsControlCenter.Tests/BinaryPacketDecoderTests.cs`.

use acc_protocol::packet_decoder;
use acc_protocol::proto::{
    BinaryCommand, BinaryErrorCode, BinaryPowerAction, LocalTimestamp, PingTimePayload,
    ResponseStatus, HOST_ID, RESPONSE_HEADER_SIZE,
};
use acc_protocol::serializer;

fn build_response(command: BinaryCommand, status: ResponseStatus, payload: &[u8]) -> Vec<u8> {
    let length = (payload.len() as u16).to_le_bytes();
    let mut packet = Vec::with_capacity(RESPONSE_HEADER_SIZE + payload.len());
    packet.extend_from_slice(&[
        1,
        0,
        command.as_u8(),
        status.as_u8(),
        length[0],
        length[1],
    ]);
    packet.extend_from_slice(payload);
    packet
}

fn build_path_payload(path: &str) -> Vec<u8> {
    let path_bytes = path.as_bytes();
    let mut payload = Vec::with_capacity(2 + path_bytes.len());
    payload.extend_from_slice(&(path_bytes.len() as u16).to_le_bytes());
    payload.extend_from_slice(path_bytes);
    payload
}

fn build_verify_payload(path: &str, matched: bool) -> Vec<u8> {
    let mut payload = build_path_payload(path);
    payload.push(u8::from(matched));
    payload
}

fn build_error_payload(code: BinaryErrorCode, message: &str) -> Vec<u8> {
    let message_bytes = message.as_bytes();
    let mut payload = vec![code.as_u8(), message_bytes.len() as u8];
    payload.extend_from_slice(message_bytes);
    payload
}

#[test]
fn decode_pong_response_includes_state_and_times() {
    let payload = [0x01, 0x03, 0x39, 0x30, 0x00, 0x00, 0x60, 0xEA, 0x00, 0x00];
    let packet = build_response(BinaryCommand::Pong, ResponseStatus::Ok, &payload);

    let result = packet_decoder::decode(&packet);

    assert!(result.is_valid);
    assert!(result.is_response);
    assert_eq!("Pong", result.command);
    assert_eq!(Some("Ok".to_owned()), result.status);
    assert!(result.summary.contains("PONG OK"), "{}", result.summary);
    assert!(result.details.contains("state=Playing"), "{}", result.details);
    assert!(result.details.contains("init_state=3"), "{}", result.details);
    assert!(
        result.details.contains("current_ms=12345"),
        "{}",
        result.details
    );
    assert!(
        result.details.contains("total_ms=60000"),
        "{}",
        result.details
    );
    // .NET `TimeSpan` "c" formatting: fractional seconds only when non-zero.
    assert!(
        result.details.contains("current=00:00:12.3450000"),
        "{}",
        result.details
    );
    assert!(
        result.details.contains("total=00:01:00"),
        "{}",
        result.details
    );
}

#[test]
fn decode_ping_request_includes_time_payload() {
    let timestamp = LocalTimestamp {
        year: 2026,
        month: 4,
        day: 24,
        hour: 15,
        minute: 30,
        second: 45,
        utc_offset_minutes: 540,
    };
    let packet = serializer::encode_ping_with_time(HOST_ID, 1, &PingTimePayload::new("KR", timestamp))
        .expect("KR is a valid country code");

    let result = packet_decoder::decode(&packet);

    assert!(result.is_valid);
    assert!(!result.is_response);
    assert_eq!("Ping", result.command);
    assert!(result.details.contains("time_fmt=1"), "{}", result.details);
    assert!(
        result.details.contains("country_code=KR"),
        "{}",
        result.details
    );
    assert!(
        result.details.contains("timestamp=2026-04-24 15:30:45"),
        "{}",
        result.details
    );
    assert!(
        result.details.contains("utc_offset_min=540"),
        "{}",
        result.details
    );
}

#[test]
fn decode_ping_request_without_time_payload_says_absent() {
    let result = packet_decoder::decode(&serializer::encode_ping(HOST_ID, 1));

    assert!(result.is_valid);
    assert!(
        result.details.contains("time_payload=absent"),
        "{}",
        result.details
    );
}

#[test]
fn decode_error_response_includes_error_code_and_message() {
    let payload = build_error_payload(BinaryErrorCode::TxBusy, "TX busy");
    let packet = build_response(BinaryCommand::SaveFile, ResponseStatus::Error, &payload);

    let result = packet_decoder::decode(&packet);

    assert!(result.is_valid);
    assert_eq!("SaveFile", result.command);
    assert_eq!(Some("Error".to_owned()), result.status);
    assert!(
        result.summary.contains("SaveFile ERROR"),
        "{}",
        result.summary
    );
    assert!(
        result.details.contains("error_code=TxBusy"),
        "{}",
        result.details
    );
    assert!(
        result.details.contains("message=TX busy"),
        "{}",
        result.details
    );
    assert!(
        result
            .details
            .contains("description=Device transmitter is busy. Try again."),
        "{}",
        result.details
    );
    assert_eq!(None, result.parse_error);
}

#[test]
fn decode_save_file_response_includes_returned_path() {
    let packet = build_response(
        BinaryCommand::SaveFile,
        ResponseStatus::Ok,
        &build_path_payload("Setting/MT_RP.TXT"),
    );

    let result = packet_decoder::decode(&packet);

    assert!(result.is_valid);
    assert!(
        result.summary.contains("SAVE_FILE OK"),
        "{}",
        result.summary
    );
    assert!(
        result.details.contains("path=Setting/MT_RP.TXT"),
        "{}",
        result.details
    );
}

#[test]
fn decode_verify_file_response_includes_path_and_match() {
    let payload = build_verify_payload("Setting/MT_RP.TXT", false);
    let packet = build_response(BinaryCommand::VerifyFile, ResponseStatus::Ok, &payload);

    let result = packet_decoder::decode(&packet);

    assert!(result.is_valid);
    assert!(
        result.summary.contains("VERIFY_FILE OK"),
        "{}",
        result.summary
    );
    assert!(
        result.details.contains("path=Setting/MT_RP.TXT"),
        "{}",
        result.details
    );
    // C# interpolates `bool` as `False`, and the monitor's filters match on that text.
    assert!(result.details.contains("match=False"), "{}", result.details);
}

#[test]
fn decode_power_ctrl_response_includes_action_and_accepted() {
    let packet = build_response(BinaryCommand::PowerCtrl, ResponseStatus::Ok, &[0x02, 0x01]);

    let result = packet_decoder::decode(&packet);

    assert!(result.is_valid);
    assert_eq!("PowerCtrl", result.command);
    assert!(
        result.summary.contains("POWER_CTRL OK"),
        "{}",
        result.summary
    );
    assert!(
        result.details.contains("action=Reboot"),
        "{}",
        result.details
    );
    assert!(
        result.details.contains("accepted=True"),
        "{}",
        result.details
    );
}

#[test]
fn decode_power_ctrl_request_does_not_treat_action_as_response_status() {
    let packet = serializer::encode_power_ctrl(HOST_ID, 1, BinaryPowerAction::On);

    let result = packet_decoder::decode(&packet);

    assert!(result.is_valid);
    assert!(!result.is_response);
    assert_eq!("PowerCtrl", result.command);
    assert_eq!(None, result.status);
    assert!(
        result.summary.contains("POWER_CTRL REQUEST"),
        "{}",
        result.summary
    );
    assert!(result.details.contains("action=On"), "{}", result.details);
}

#[test]
fn decode_packet_reports_payload_length_mismatch() {
    let mut packet = build_response(BinaryCommand::Pong, ResponseStatus::Ok, &[0x01, 0x03]);
    packet[4..6].copy_from_slice(&10u16.to_le_bytes());

    let result = packet_decoder::decode(&packet);

    assert!(!result.is_valid);
    assert_eq!(
        Some("payload length mismatch: header=10 actual=2".to_owned()),
        result.parse_error
    );
    assert!(result.details.contains("raw="), "{}", result.details);
    assert_eq!("Pong parse error", result.summary);
}

#[test]
fn decode_empty_packet_is_reported_as_invalid() {
    let result = packet_decoder::decode(&[]);

    assert!(!result.is_valid);
    assert_eq!(Some("empty packet".to_owned()), result.parse_error);
    assert_eq!("empty packet", result.summary);
    assert_eq!("", result.raw_hex);
}

#[test]
fn decode_hex_reads_the_space_separated_capture_format() {
    let packet = serializer::encode_get_motors(HOST_ID, 3);
    let hex = packet
        .iter()
        .map(|byte| format!("{byte:02X}"))
        .collect::<Vec<_>>()
        .join(" ");

    let result = packet_decoder::decode_hex(&hex);

    assert!(result.is_valid);
    assert_eq!("GetMotors", result.command);
    assert_eq!("00 03 10 00 00", result.raw_hex);
    assert!(
        result.summary.contains("GET_MOTORS REQUEST"),
        "{}",
        result.summary
    );
}

#[test]
fn decode_hex_rejects_text_that_is_not_hex() {
    let result = packet_decoder::decode_hex("hello world");

    assert!(!result.is_valid);
    assert_eq!(
        Some("Not a binary hex packet".to_owned()),
        result.parse_error
    );
    assert_eq!("Invalid hex packet", result.summary);
}

#[test]
fn decode_get_motors_response_previews_each_motor() {
    let mut payload = vec![0x02u8];
    for id in 1u8..=2 {
        payload.extend_from_slice(&[id, 0x00, id, 0x01, 0x00]);
        payload.extend_from_slice(&512u16.to_le_bytes());
        payload.extend_from_slice(&0u16.to_le_bytes());
        payload.extend_from_slice(&0i16.to_le_bytes());
        payload.extend_from_slice(&1800i16.to_le_bytes());
        payload.extend_from_slice(&0u16.to_le_bytes());
        payload.extend_from_slice(&4095u16.to_le_bytes());
    }
    let packet = build_response(BinaryCommand::GetMotors, ResponseStatus::Ok, &payload);

    let result = packet_decoder::decode(&packet);

    assert!(result.is_valid);
    assert!(
        result.details.contains("motor_count=2"),
        "{}",
        result.details
    );
    assert!(
        result.details.contains("motor id=1 status=Normal pos=512"),
        "{}",
        result.details
    );
    assert!(
        result.details.contains("motor id=2 status=Normal pos=512"),
        "{}",
        result.details
    );
}

#[test]
fn decode_get_files_response_lists_directories_and_files() {
    let mut payload = 2u16.to_le_bytes().to_vec();
    // dir "Setting" at the root
    payload.extend_from_slice(&[0x01]);
    payload.extend_from_slice(&(-1i16).to_le_bytes());
    payload.extend_from_slice(&0u32.to_le_bytes());
    payload.push(7);
    payload.extend_from_slice(b"Setting");
    payload.extend_from_slice(&7u16.to_le_bytes());
    payload.extend_from_slice(b"Setting");
    // file "MT_ST.TXT" inside it
    payload.extend_from_slice(&[0x00]);
    payload.extend_from_slice(&0i16.to_le_bytes());
    payload.extend_from_slice(&1120u32.to_le_bytes());
    payload.push(9);
    payload.extend_from_slice(b"MT_ST.TXT");
    payload.extend_from_slice(&17u16.to_le_bytes());
    payload.extend_from_slice(b"Setting/MT_ST.TXT");

    let packet = build_response(BinaryCommand::GetFiles, ResponseStatus::Ok, &payload);
    let result = packet_decoder::decode(&packet);

    assert!(result.is_valid);
    assert!(
        result.details.contains("entry_count=2"),
        "{}",
        result.details
    );
    assert!(
        result.details.contains("dir path=Setting size=0"),
        "{}",
        result.details
    );
    assert!(
        result
            .details
            .contains("file path=Setting/MT_ST.TXT size=1120"),
        "{}",
        result.details
    );
}

#[test]
fn decode_unhandled_command_falls_back_to_header_lines() {
    let packet = build_response(
        BinaryCommand::GetOperateTime,
        ResponseStatus::Ok,
        &[0xAA, 0xBB],
    );

    let result = packet_decoder::decode(&packet);

    assert!(result.is_valid);
    assert_eq!("GetOperateTime", result.command);
    assert!(
        result.summary.contains("GETOPERATETIME OK"),
        "{}",
        result.summary
    );
    assert!(result.details.contains("raw=AA BB"), "{}", result.details);
}
