//! Port of `AnimatronicsControlCenter.Tests/FirmwareProtocolLimitTests.cs`.

use acc_protocol::error_text;
use acc_protocol::firmware;
use acc_protocol::proto::{
    BinaryCommand, BinaryErrorCode, APP_CONTENT_MAX_LEN, APP_PATH_MAX_LEN, MAX_CONTENT_UTF8_BYTES,
    MAX_PATH_UTF8_BYTES, REQUEST_HEADER_SIZE,
};
use acc_protocol::serializer;

#[test]
fn normalize_line_endings_for_device_converts_all_line_endings_to_crlf() {
    let cases = [
        ("A\nB", "A\r\nB"),
        ("A\rB", "A\r\nB"),
        ("A\r\nB", "A\r\nB"),
        ("A\nB\n", "A\r\nB\r\n"),
    ];

    for (input, expected) in cases {
        assert_eq!(
            expected,
            firmware::normalize_line_endings_for_device(input),
            "input={input:?}"
        );
    }
}

#[test]
fn save_file_payload_with_normalized_content_uses_only_crlf_line_endings() {
    let content_for_device = firmware::normalize_line_endings_for_device("A\nB\rC\r\nD");

    let packet = serializer::encode_save_file(0, 1, "Setting/MT_ST.TXT", &content_for_device);
    let content = extract_path_content_payload_content(&packet);

    assert!(content.contains(&0x0D));
    assert!(content.contains(&0x0A));
    assert_eq!(3, count_crlf(&content));
    assert_eq!(0, count_lone_cr(&content));
    assert_eq!(0, count_lone_lf(&content));
}

#[test]
fn validate_file_request_accepts_payloads_within_firmware_limits() {
    let path = "A".repeat(MAX_PATH_UTF8_BYTES);
    let content = "B".repeat(MAX_CONTENT_UTF8_BYTES);

    let result = firmware::validate_file_request(&path, &content);

    assert!(result.is_valid);
    assert_eq!("", result.error_message);
}

#[test]
fn validate_file_request_rejects_path_at_firmware_buffer_limit() {
    let path = "A".repeat(APP_PATH_MAX_LEN);

    let result = firmware::validate_file_request(&path, "ok");

    assert!(!result.is_valid);
    assert_eq!(
        "file path exceeds firmware limit (127 UTF-8 bytes).",
        result.error_message
    );
}

#[test]
fn validate_file_request_rejects_content_at_firmware_buffer_limit() {
    let content = "B".repeat(APP_CONTENT_MAX_LEN);

    let result = firmware::validate_file_request("Setting/MT_RP.TXT", &content);

    assert!(!result.is_valid);
    assert_eq!(
        format!("file content exceeds the supported limit ({MAX_CONTENT_UTF8_BYTES} UTF-8 bytes)."),
        result.error_message
    );
}

#[test]
fn validate_file_request_counts_utf8_bytes_not_characters() {
    // 한 글자가 3바이트인 경로는 글자 수로는 한계 안이어도 바이트로는 넘을 수 있다.
    let path = "가".repeat(43); // 129 bytes

    let result = firmware::validate_file_request(&path, "ok");

    assert!(!result.is_valid);
}

#[test]
fn describe_returns_readable_messages_for_firmware_error_codes() {
    assert_eq!(
        "Device response was too large.",
        error_text::describe(
            BinaryErrorCode::ResponseTooLarge.as_u8(),
            BinaryCommand::SaveFile.as_u8()
        )
    );
    assert_eq!(
        "Device transmitter is busy. Try again.",
        error_text::describe(
            BinaryErrorCode::TxBusy.as_u8(),
            BinaryCommand::SaveFile.as_u8()
        )
    );
    assert_eq!(
        "Device rejected the request parameters.",
        error_text::describe(
            BinaryErrorCode::InvalidParam.as_u8(),
            BinaryCommand::VerifyFile.as_u8()
        )
    );
}

#[test]
fn describe_falls_back_to_the_raw_code_and_command_names() {
    assert_eq!(
        "Device returned Unknown for SaveFile.",
        error_text::describe(
            BinaryErrorCode::Unknown.as_u8(),
            BinaryCommand::SaveFile.as_u8()
        )
    );
    assert_eq!(
        "Device returned 85 for 170.",
        error_text::describe(0x55, 0xAA)
    );
}

fn extract_path_content_payload_content(packet: &[u8]) -> Vec<u8> {
    let payload_offset = REQUEST_HEADER_SIZE;
    let path_len = usize::from(u16::from_le_bytes([
        packet[payload_offset],
        packet[payload_offset + 1],
    ]));
    let content_len_offset = payload_offset + 2 + path_len;
    let content_len = usize::from(u16::from_le_bytes([
        packet[content_len_offset],
        packet[content_len_offset + 1],
    ]));
    let content_offset = content_len_offset + 2;
    packet[content_offset..content_offset + content_len].to_vec()
}

fn count_crlf(content: &[u8]) -> usize {
    content
        .windows(2)
        .filter(|pair| pair[0] == 0x0D && pair[1] == 0x0A)
        .count()
}

fn count_lone_cr(content: &[u8]) -> usize {
    content
        .iter()
        .enumerate()
        .filter(|&(index, &byte)| byte == 0x0D && content.get(index + 1) != Some(&0x0A))
        .count()
}

fn count_lone_lf(content: &[u8]) -> usize {
    content
        .iter()
        .enumerate()
        .filter(|&(index, &byte)| byte == 0x0A && (index == 0 || content[index - 1] != 0x0D))
        .count()
}
