//! Encoder vectors for the commands the MSTest suite only exercised through the UI layer.
//!
//! Every expectation here is read off `BinarySerializer.cs`: little endian, tightly packed, no
//! alignment padding, and `Math.Round`'s banker's rounding on the clamped numeric inputs.

use acc_protocol::deserializer;
use acc_protocol::proto::{BinaryCommand, BinaryMotionAction, HOST_ID, REQUEST_HEADER_SIZE};
use acc_protocol::serializer;

fn payload_of(packet: &[u8]) -> &[u8] {
    let declared = usize::from(u16::from_le_bytes([packet[3], packet[4]]));
    assert_eq!(
        declared,
        packet.len() - REQUEST_HEADER_SIZE,
        "header length must match the real payload"
    );
    &packet[REQUEST_HEADER_SIZE..]
}

#[test]
fn payload_free_commands_are_five_bytes_of_header() {
    let cases: [(Vec<u8>, BinaryCommand); 5] = [
        (serializer::encode_get_motors(HOST_ID, 1), BinaryCommand::GetMotors),
        (
            serializer::encode_get_motor_state(HOST_ID, 1),
            BinaryCommand::GetMotorState,
        ),
        (serializer::encode_get_files(HOST_ID, 1), BinaryCommand::GetFiles),
        (
            serializer::encode_get_operate_time(HOST_ID, 1),
            BinaryCommand::GetOperateTime,
        ),
        (
            serializer::encode_error_clear(HOST_ID, 1),
            BinaryCommand::ErrorClear,
        ),
    ];

    for (packet, command) in cases {
        assert_eq!(REQUEST_HEADER_SIZE, packet.len(), "command={command}");
        assert_eq!(HOST_ID, packet[0], "command={command}");
        assert_eq!(1, packet[1], "command={command}");
        assert_eq!(command.as_u8(), packet[2], "command={command}");
        assert!(payload_of(&packet).is_empty(), "command={command}");
    }
}

#[test]
fn encode_move_writes_a_little_endian_clamped_position() {
    let packet = serializer::encode_move(HOST_ID, 2, 5, 2048.0);

    let expected: [u8; 8] = [0x00, 0x02, 0x03, 0x03, 0x00, 0x05, 0x00, 0x08];
    assert_eq!(expected.as_slice(), packet.as_slice());
}

#[test]
fn encode_move_clamps_out_of_range_positions() {
    let floor: [u8; 3] = [0x05, 0x00, 0x00];
    let ceiling: [u8; 3] = [0x05, 0xFF, 0xFF];

    assert_eq!(
        floor.as_slice(),
        payload_of(&serializer::encode_move(HOST_ID, 2, 5, -1.0))
    );
    assert_eq!(
        ceiling.as_slice(),
        payload_of(&serializer::encode_move(HOST_ID, 2, 5, 99_999.0))
    );
}

#[test]
fn encode_move_rounds_midpoints_to_even_like_math_round() {
    // .NET `Math.Round(double)` is MidpointRounding.ToEven; Rust's `f64::round` is not.
    let cases: [(f64, [u8; 3]); 4] = [
        (0.5, [0x01, 0x00, 0x00]),
        (1.5, [0x01, 0x02, 0x00]),
        (2.5, [0x01, 0x02, 0x00]),
        (3.5, [0x01, 0x04, 0x00]),
    ];

    for (position, expected) in cases {
        let packet = serializer::encode_move(HOST_ID, 2, 1, position);
        assert_eq!(expected.as_slice(), payload_of(&packet), "position={position}");
    }
}

#[test]
fn encode_motion_ctrl_seek_appends_the_time_in_milliseconds() {
    let packet = serializer::encode_motion_ctrl(HOST_ID, 2, BinaryMotionAction::Seek, Some(12.345));

    let expected: [u8; 5] = [0x03, 0x39, 0x30, 0x00, 0x00];
    assert_eq!(expected.as_slice(), payload_of(&packet));
}

#[test]
fn encode_motion_ctrl_seek_without_a_time_stays_single_byte() {
    let packet = serializer::encode_motion_ctrl(HOST_ID, 2, BinaryMotionAction::Seek, None);

    let expected: [u8; 1] = [BinaryMotionAction::Seek.as_u8()];
    assert_eq!(expected.as_slice(), payload_of(&packet));
}

#[test]
fn encode_motion_ctrl_ignores_a_time_for_non_seek_actions() {
    let packet =
        serializer::encode_motion_ctrl(HOST_ID, 2, BinaryMotionAction::Play, Some(12.345));

    let expected: [u8; 1] = [BinaryMotionAction::Play.as_u8()];
    assert_eq!(expected.as_slice(), payload_of(&packet));
}

#[test]
fn encode_motion_ctrl_clamps_a_negative_seek_time_to_zero() {
    let packet = serializer::encode_motion_ctrl(HOST_ID, 2, BinaryMotionAction::Seek, Some(-5.0));

    let expected: [u8; 5] = [0x03, 0x00, 0x00, 0x00, 0x00];
    assert_eq!(expected.as_slice(), payload_of(&packet));
}

#[test]
fn encode_get_file_prefixes_the_utf8_path_length() {
    let packet = serializer::encode_get_file(HOST_ID, 1, "Setting/MT_ST.TXT");
    let payload = payload_of(&packet);

    assert_eq!(BinaryCommand::GetFile.as_u8(), packet[2]);
    assert_eq!(17, u16::from_le_bytes([payload[0], payload[1]]));
    assert_eq!(b"Setting/MT_ST.TXT".as_slice(), &payload[2..]);
}

#[test]
fn encode_get_file_counts_utf8_bytes_for_a_multi_byte_path() {
    let packet = serializer::encode_get_file(HOST_ID, 1, "설정/파일.TXT");
    let payload = payload_of(&packet);

    let path_len = usize::from(u16::from_le_bytes([payload[0], payload[1]]));
    assert_eq!("설정/파일.TXT".len(), path_len);
    assert_eq!("설정/파일.TXT".as_bytes(), &payload[2..2 + path_len]);
}

#[test]
fn encode_save_file_round_trips_through_the_response_parsers() {
    let path = "Setting/MT_ST.TXT";
    let content = "AC2,1.1,CW,8000\r\n";
    let packet = serializer::encode_save_file(HOST_ID, 1, path, content);
    let payload = payload_of(&packet);

    assert_eq!(BinaryCommand::SaveFile.as_u8(), packet[2]);
    // The SAVE_FILE request body and the GET_FILE response body share a layout.
    let parsed = deserializer::parse_get_file_response(payload);
    assert_eq!(path, parsed.path);
    assert_eq!(content, parsed.content);
    assert_eq!(content.len(), parsed.content_byte_length);
}

#[test]
fn encode_save_file_accepts_empty_path_and_content() {
    let packet = serializer::encode_save_file(HOST_ID, 1, "", "");

    let expected: [u8; 4] = [0x00, 0x00, 0x00, 0x00];
    assert_eq!(expected.as_slice(), payload_of(&packet));
}
