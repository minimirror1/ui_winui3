//! Direct tests for the `BinaryDeserializer.cs` port.
//!
//! The MSTest suite reached most of these through `VirtualDeviceManager` or a ViewModel; the
//! leniency rules are pinned here instead, because the device really does send short frames.

use acc_protocol::deserializer;
use acc_protocol::proto::{
    BinaryCommand, BinaryErrorCode, ResponseStatus, REQUEST_HEADER_SIZE, RESPONSE_HEADER_SIZE,
};

#[test]
fn try_parse_response_header_reads_all_six_fields() {
    let packet: [u8; 8] = [0x07, 0x00, 0x22, 0x01, 0x02, 0x00, 0xAA, 0xBB];

    let header = deserializer::try_parse_response_header(&packet).expect("six bytes is enough");

    assert_eq!(7, header.src_id);
    assert_eq!(0, header.tar_id);
    assert_eq!(Some(BinaryCommand::SaveFile), header.command());
    assert_eq!(Some(ResponseStatus::Error), header.status());
    assert_eq!(2, header.payload_len);
    assert!(!header.is_ok());
    assert_eq!("SaveFile", header.command_label());
    assert_eq!("Error", header.status_label());
}

#[test]
fn try_parse_response_header_needs_the_full_header() {
    assert_eq!(
        None,
        deserializer::try_parse_response_header(&[0u8; RESPONSE_HEADER_SIZE - 1])
    );
}

#[test]
fn try_parse_request_header_reads_all_five_fields() {
    let packet: [u8; 6] = [0x00, 0x03, 0x05, 0x01, 0x00, 0x02];

    let header = deserializer::try_parse_request_header(&packet).expect("five bytes is enough");

    assert_eq!(0, header.src_id);
    assert_eq!(3, header.tar_id);
    assert_eq!(Some(BinaryCommand::PowerCtrl), header.command());
    assert_eq!(1, header.payload_len);
}

#[test]
fn try_parse_request_header_needs_the_full_header() {
    assert_eq!(
        None,
        deserializer::try_parse_request_header(&[0u8; REQUEST_HEADER_SIZE - 1])
    );
}

#[test]
fn headers_keep_an_undefined_command_byte() {
    let packet: [u8; 6] = [0x00, 0x01, 0x55, 0x00, 0x00, 0x00];

    let header = deserializer::try_parse_response_header(&packet).expect("parses");

    assert_eq!(None, header.command());
    assert_eq!("85", header.command_label());
}

#[test]
fn parse_get_files_response_reads_the_parent_index_tree() {
    let mut payload = 2u16.to_le_bytes().to_vec();
    payload.push(0x01); // directory
    payload.extend_from_slice(&(-1i16).to_le_bytes()); // root
    payload.extend_from_slice(&0u32.to_le_bytes());
    payload.push(7);
    payload.extend_from_slice(b"Setting");
    payload.extend_from_slice(&7u16.to_le_bytes());
    payload.extend_from_slice(b"Setting");
    payload.push(0x00); // file
    payload.extend_from_slice(&0i16.to_le_bytes()); // child of entry 0
    payload.extend_from_slice(&1120u32.to_le_bytes());
    payload.push(9);
    payload.extend_from_slice(b"MT_ST.TXT");
    payload.extend_from_slice(&17u16.to_le_bytes());
    payload.extend_from_slice(b"Setting/MT_ST.TXT");

    let entries = deserializer::parse_get_files_response(&payload);

    assert_eq!(2, entries.len());
    assert!(entries[0].is_directory);
    assert_eq!(-1, entries[0].parent_index);
    assert_eq!(0, entries[0].size);
    assert_eq!("Setting", entries[0].name);
    assert_eq!("Setting", entries[0].path);
    assert!(!entries[1].is_directory);
    assert_eq!(0, entries[1].parent_index);
    assert_eq!(1120, entries[1].size);
    assert_eq!("MT_ST.TXT", entries[1].name);
    assert_eq!("Setting/MT_ST.TXT", entries[1].path);
}

#[test]
fn parse_get_files_response_stops_at_the_first_entry_that_does_not_fit() {
    // 헤더가 2개라고 선언했지만 두 번째 엔트리의 경로가 잘려 왔다.
    let mut payload = 2u16.to_le_bytes().to_vec();
    payload.push(0x00);
    payload.extend_from_slice(&(-1i16).to_le_bytes());
    payload.extend_from_slice(&10u32.to_le_bytes());
    payload.push(1);
    payload.extend_from_slice(b"A");
    payload.extend_from_slice(&1u16.to_le_bytes());
    payload.extend_from_slice(b"A");
    payload.push(0x00);
    payload.extend_from_slice(&0i16.to_le_bytes());
    payload.extend_from_slice(&10u32.to_le_bytes());
    payload.push(20); // name_len 20 이지만 뒤에 아무것도 없다

    let entries = deserializer::parse_get_files_response(&payload);

    assert_eq!(1, entries.len());
    assert_eq!("A", entries[0].name);
}

#[test]
fn parse_get_files_response_tolerates_an_empty_or_short_payload() {
    assert!(deserializer::parse_get_files_response(&[]).is_empty());
    assert!(deserializer::parse_get_files_response(&[0x01]).is_empty());
    assert!(deserializer::parse_get_files_response(&[0x00, 0x00]).is_empty());
}

#[test]
fn parse_motor_state_response_keeps_the_entries_that_fit() {
    // motor_count 는 3 이라고 하는데 2개 분량만 왔다.
    let payload: [u8; 13] = [
        0x03, //
        0x01, 0x00, 0x04, 0x00, 0x00, 0x00, // id 1, pos 1024, vel 0, Normal
        0x02, 0x00, 0x08, 0xC8, 0x00, 0x02, // id 2, pos 2048, vel 2.0, Overload
    ];

    let patches = deserializer::parse_motor_state_response(&payload);

    assert_eq!(2, patches.len());
    assert_eq!(1, patches[0].id);
    assert_eq!(Some(1024.0), patches[0].position);
    assert_eq!(Some(0.0), patches[0].velocity);
    assert_eq!(Some("Normal".to_owned()), patches[0].status);
    assert_eq!(Some(2048.0), patches[1].position);
    assert_eq!(Some(2.0), patches[1].velocity);
    assert_eq!(Some("Overload".to_owned()), patches[1].status);
    // 부분 응답은 범위/종류를 건드리지 않는다.
    assert_eq!(None, patches[0].motor_type);
    assert_eq!(None, patches[0].min_angle);
    assert_eq!(None, patches[0].max_raw);
}

#[test]
fn parse_motor_state_response_tolerates_an_empty_payload() {
    assert!(deserializer::parse_motor_state_response(&[]).is_empty());
    assert!(deserializer::parse_motor_state_response(&[0x05]).is_empty());
    assert!(deserializer::parse_get_motors_response(&[]).is_empty());
}

#[test]
fn parse_error_response_drops_a_message_shorter_than_declared() {
    let (code, message) = deserializer::parse_error_response(&[0x07, 0x20, b'T', b'X']);

    assert_eq!(BinaryErrorCode::TxBusy.as_u8(), code);
    assert_eq!("", message);
}

#[test]
fn parse_error_response_reads_a_code_without_a_message() {
    let (code, message) = deserializer::parse_error_response(&[0x04]);

    assert_eq!(Some(BinaryErrorCode::FileNotFound), BinaryErrorCode::from_u8(code));
    assert_eq!("", message);
}

#[test]
fn parse_error_response_defaults_to_unknown_for_an_empty_payload() {
    let (code, message) = deserializer::parse_error_response(&[]);

    assert_eq!(BinaryErrorCode::Unknown.as_u8(), code);
    assert_eq!("", message);
}

#[test]
fn parse_save_file_response_returns_an_empty_path_for_a_short_payload() {
    assert_eq!("", deserializer::parse_save_file_response(&[0x01]));
    assert_eq!("", deserializer::parse_save_file_response(&[0x05, 0x00, b'A']));
}

#[test]
fn parse_move_and_motion_ctrl_responses_default_to_zero_when_short() {
    assert_eq!((3, 7), deserializer::parse_move_response(&[3, 7]));
    assert_eq!((0, 0), deserializer::parse_move_response(&[3]));
    assert_eq!((4, 2), deserializer::parse_motion_ctrl_response(&[4, 2]));
    assert_eq!((0, 0), deserializer::parse_motion_ctrl_response(&[]));
}

#[test]
fn parse_get_file_response_decodes_a_split_multi_byte_character_lossily() {
    // "가" 의 첫 2바이트만 실려 온 경우 — Encoding.UTF8.GetString 과 같이 U+FFFD 로 치환한다.
    let mut payload = 1u16.to_le_bytes().to_vec();
    payload.extend_from_slice(b"f");
    payload.extend_from_slice(&2u16.to_le_bytes());
    payload.extend_from_slice(&"가".as_bytes()[..2]);

    let response = deserializer::parse_get_file_response(&payload);

    assert_eq!("f", response.path);
    assert_eq!("\u{FFFD}", response.content);
    assert_eq!(2, response.content_byte_length);
}
