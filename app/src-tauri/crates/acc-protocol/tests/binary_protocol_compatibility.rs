//! Port of `AnimatronicsControlCenter.Tests/BinaryProtocolCompatibilityTests.cs`.

use acc_protocol::deserializer;
use acc_protocol::proto::{
    BinaryCommand, BinaryErrorCode, BinaryMotionAction, BinaryMotorType, BinaryPingState,
    BinaryPowerAction, LocalTimestamp, PingTimePayload, PowerStatus, HOST_ID,
    PING_TIME_PAYLOAD_SIZE, REQUEST_HEADER_SIZE,
};
use acc_protocol::serializer;
use acc_protocol::ProtocolError;

fn read_u16(packet: &[u8], offset: usize) -> u16 {
    u16::from_le_bytes([packet[offset], packet[offset + 1]])
}

fn build_error_payload(code: u8, message: &str) -> Vec<u8> {
    let message_bytes = message.as_bytes();
    let mut payload = vec![code, message_bytes.len() as u8];
    payload.extend_from_slice(message_bytes);
    payload
}

#[test]
fn motor_type_wire_values_match_firmware_enum() {
    assert_eq!(0x00, BinaryMotorType::Null.as_u8());
    assert_eq!(0x01, BinaryMotorType::RC.as_u8());
    assert_eq!(0x02, BinaryMotorType::AC.as_u8());
    assert_eq!(0x03, BinaryMotorType::BL.as_u8());
    assert_eq!(0x04, BinaryMotorType::ZER.as_u8());
    assert_eq!(0x05, BinaryMotorType::DXL.as_u8());
    assert_eq!(0x06, BinaryMotorType::AC2.as_u8());
}

#[test]
fn decode_and_encode_motor_type_use_firmware_names() {
    assert_eq!("Null", deserializer::decode_motor_type(0x00));
    assert_eq!("RC", deserializer::decode_motor_type(0x01));
    assert_eq!("AC", deserializer::decode_motor_type(0x02));
    assert_eq!("BL", deserializer::decode_motor_type(0x03));
    assert_eq!("ZER", deserializer::decode_motor_type(0x04));
    assert_eq!("DXL", deserializer::decode_motor_type(0x05));
    assert_eq!("AC2", deserializer::decode_motor_type(0x06));
    assert_eq!("Unknown", deserializer::decode_motor_type(0x7F));

    assert_eq!(0x00, deserializer::encode_motor_type("Null"));
    assert_eq!(0x01, deserializer::encode_motor_type("RC"));
    assert_eq!(0x02, deserializer::encode_motor_type("AC"));
    assert_eq!(0x03, deserializer::encode_motor_type("BL"));
    assert_eq!(0x04, deserializer::encode_motor_type("ZER"));
    assert_eq!(0x05, deserializer::encode_motor_type("DXL"));
    assert_eq!(0x06, deserializer::encode_motor_type("AC2"));
}

#[test]
fn decode_and_encode_motor_status_use_firmware_names() {
    assert_eq!("Normal", deserializer::decode_motor_status(0x00));
    assert_eq!("Error", deserializer::decode_motor_status(0x01));
    assert_eq!("Overload", deserializer::decode_motor_status(0x02));
    assert_eq!("Disconnected", deserializer::decode_motor_status(0x03));
    assert_eq!("Unknown", deserializer::decode_motor_status(0x7F));

    assert_eq!(0x00, deserializer::encode_motor_status("Normal"));
    assert_eq!(0x01, deserializer::encode_motor_status("Error"));
    assert_eq!(0x02, deserializer::encode_motor_status("Overload"));
    assert_eq!(0x03, deserializer::encode_motor_status("Disconnected"));
    assert_eq!(0x00, deserializer::encode_motor_status("nonsense"));
}

#[test]
fn parse_get_motors_response_decodes_firmware_motor_type() {
    let payload = [
        0x01, //
        0x01, 0x02, 0x03, 0x05, 0x00, //
        0x00, 0x08, //
        0x64, 0x00, //
        0x00, 0x00, //
        0x08, 0x07, //
        0x00, 0x00, //
        0xFF, 0x0F,
    ];

    let patches = deserializer::parse_get_motors_response(&payload);

    assert_eq!(1, patches.len());
    assert_eq!(Some("DXL".to_owned()), patches[0].motor_type);
}

#[test]
fn parse_get_motors_response_applies_fixed_point_scaling() {
    let payload = [
        0x01, //
        0x01, 0x02, 0x03, 0x05, 0x00, //
        0x00, 0x08, // position 2048
        0x64, 0x00, // velocity 100 → 1.0
        0x00, 0x00, // min angle 0 → 0.0
        0x08, 0x07, // max angle 1800 → 180.0
        0x00, 0x00, // min raw 0
        0xFF, 0x0F, // max raw 4095
    ];

    let patch = &deserializer::parse_get_motors_response(&payload)[0];

    assert_eq!(1, patch.id);
    assert_eq!(Some(2), patch.group_id);
    assert_eq!(Some(3), patch.sub_id);
    assert_eq!(Some(2048.0), patch.position);
    assert_eq!(Some(1.0), patch.velocity);
    assert_eq!(Some(0.0), patch.min_angle);
    assert_eq!(Some(180.0), patch.max_angle);
    assert_eq!(Some(0.0), patch.min_raw);
    assert_eq!(Some(4095.0), patch.max_raw);
}

#[test]
fn parse_pong_response_reads_state_init_and_motion_times() {
    let payload = [0x01, 0x03, 0x10, 0x27, 0x00, 0x00, 0x20, 0x4E, 0x00, 0x00];

    let status = deserializer::parse_pong_response(&payload).expect("valid PONG payload");

    assert_eq!(Some(BinaryPingState::Playing), status.ping_state());
    assert_eq!(0x03, status.init_state);
    assert_eq!(10_000, status.current_ms);
    assert_eq!(20_000, status.total_ms);
}

#[test]
fn parse_pong_response_reads_error_status_after_power_status() {
    for (error_status, expected_has_error) in [(0x00u8, false), (0x01, true), (0x7F, true)] {
        let payload = [
            0x01,
            0x03,
            0x10,
            0x27,
            0x00,
            0x00,
            0x20,
            0x4E,
            0x00,
            0x00,
            0x01,
            error_status,
        ];

        let status = deserializer::parse_pong_response(&payload).expect("valid PONG payload");

        assert_eq!(PowerStatus::On, status.power_status, "error={error_status:#04X}");
        assert_eq!(
            expected_has_error, status.has_error,
            "error={error_status:#04X}"
        );
    }
}

#[test]
fn parse_pong_response_rejects_unexpected_lengths() {
    assert_eq!(
        Err(ProtocolError::InvalidPongPayload),
        deserializer::parse_pong_response(&[0u8; 9])
    );
    assert_eq!(
        Err(ProtocolError::InvalidPongPayload),
        deserializer::parse_pong_response(&[0u8; 13])
    );
}

#[test]
fn parse_pong_response_defaults_power_off_without_optional_bytes() {
    let mut payload = [0u8; 10];
    payload[0] = BinaryPingState::Stopped.as_u8();

    let status = deserializer::parse_pong_response(&payload).expect("valid PONG payload");

    assert_eq!(PowerStatus::Off, status.power_status);
    assert!(!status.has_error);
}

#[test]
fn parse_pong_response_reads_optional_power_status_byte() {
    let mut payload = [0u8; 11];
    payload[0] = BinaryPingState::Stopped.as_u8();
    payload[10] = 0x01;

    let status = deserializer::parse_pong_response(&payload).expect("valid PONG payload");

    assert_eq!(PowerStatus::On, status.power_status);
    assert_eq!("ON", status.power_status.as_str());
}

#[test]
fn encode_ping_with_time_payload_uses_firmware_time_shape() {
    let timestamp = LocalTimestamp {
        year: 2026,
        month: 4,
        day: 24,
        hour: 15,
        minute: 30,
        second: 45,
        utc_offset_minutes: 540,
    };

    let packet = serializer::encode_ping_with_time(HOST_ID, 1, &PingTimePayload::new("kr", timestamp))
        .expect("kr is a valid country code");

    assert_eq!(REQUEST_HEADER_SIZE + PING_TIME_PAYLOAD_SIZE, packet.len());
    assert_eq!(HOST_ID, packet[0]);
    assert_eq!(1, packet[1]);
    assert_eq!(BinaryCommand::Ping.as_u8(), packet[2]);
    assert_eq!(12, read_u16(&packet, 3));

    let expected_payload: [u8; 12] = [
        0x01, 0x4B, 0x52, 0xEA, 0x07, 0x04, 0x18, 0x0F, 0x1E, 0x2D, 0x1C, 0x02,
    ];
    assert_eq!(expected_payload.as_slice(), &packet[REQUEST_HEADER_SIZE..]);
}

#[test]
fn encode_ping_rejects_a_country_code_that_is_not_two_ascii_letters() {
    let timestamp = LocalTimestamp::default();

    for country_code in ["K", "KOR", "K1", "한국"] {
        assert_eq!(
            Err(ProtocolError::InvalidCountryCode),
            serializer::encode_ping_with_time(
                HOST_ID,
                1,
                &PingTimePayload::new(country_code, timestamp)
            ),
            "country_code={country_code}"
        );
    }
}

#[test]
fn encode_ping_still_allows_zero_length_payload() {
    let packet = serializer::encode_ping(HOST_ID, 1);

    assert_eq!(REQUEST_HEADER_SIZE, packet.len());
    assert_eq!(0, read_u16(&packet, 3));
}

#[test]
fn encode_error_clear_uses_no_payload_command() {
    let packet = serializer::encode_error_clear(HOST_ID, 2);

    let expected: [u8; 5] = [0x00, 0x02, 0x06, 0x00, 0x00];
    assert_eq!(expected.as_slice(), packet.as_slice());
}

#[test]
fn encode_power_ctrl_uses_single_byte_action_payload() {
    let cases: [(BinaryPowerAction, [u8; 6]); 3] = [
        (BinaryPowerAction::Off, [0x00, 0x02, 0x05, 0x01, 0x00, 0x00]),
        (BinaryPowerAction::On, [0x00, 0x02, 0x05, 0x01, 0x00, 0x01]),
        (
            BinaryPowerAction::Reboot,
            [0x00, 0x02, 0x05, 0x01, 0x00, 0x02],
        ),
    ];

    for (action, expected) in cases {
        let packet = serializer::encode_power_ctrl(HOST_ID, 2, action);
        assert_eq!(expected.as_slice(), packet.as_slice(), "action={action}");
    }
}

#[test]
fn encode_motion_ctrl_repeat_play_uses_single_byte_action_payload() {
    let packet = serializer::encode_motion_ctrl(HOST_ID, 2, BinaryMotionAction::RepeatPlay, None);

    let expected: [u8; 6] = [0x00, 0x02, 0x04, 0x01, 0x00, 0x04];
    assert_eq!(expected.as_slice(), packet.as_slice());
}

#[test]
fn parse_error_response_supports_response_too_large_and_tx_busy() {
    let response_too_large_payload = build_error_payload(0x06, "Response too large");
    let tx_busy_payload = build_error_payload(0x07, "TX busy");

    let (response_too_large_code, response_too_large_message) =
        deserializer::parse_error_response(&response_too_large_payload);
    let (tx_busy_code, tx_busy_message) = deserializer::parse_error_response(&tx_busy_payload);

    assert_eq!("ResponseTooLarge", BinaryErrorCode::label(response_too_large_code));
    assert_eq!("Response too large", response_too_large_message);
    assert_eq!("TxBusy", BinaryErrorCode::label(tx_busy_code));
    assert_eq!("TX busy", tx_busy_message);
}

#[test]
fn undefined_wire_bytes_keep_their_decimal_label() {
    // C# casts straight to the enum, so an unknown byte survives parsing and prints as a number.
    assert_eq!(None, BinaryCommand::from_u8(0x55));
    assert_eq!("85", BinaryCommand::label(0x55));
    assert_eq!("Ping", BinaryCommand::label(0x01));
}
