//! Port of `AnimatronicsControlCenter.Tests/VerifyFileProtocolTests.cs`.
//!
//! `VirtualDeviceManager_VerifyResponse_IsFirmwareShaped` is not ported: it drives
//! `Infrastructure/VirtualDeviceManager`, which is destined for `acc-core`. The request shape it
//! feeds that manager is covered here by `encode_verify_file_matches_the_save_file_request_shape`.

use acc_protocol::deserializer;
use acc_protocol::proto::{BinaryCommand, REQUEST_HEADER_SIZE};
use acc_protocol::serializer;

fn build_verify_response_payload(path: &str, matched: bool) -> Vec<u8> {
    let path_bytes = path.as_bytes();
    let mut payload = Vec::with_capacity(2 + path_bytes.len() + 1);
    payload.extend_from_slice(&(path_bytes.len() as u16).to_le_bytes());
    payload.extend_from_slice(path_bytes);
    payload.push(u8::from(matched));
    payload
}

#[test]
fn parse_verify_file_response_uses_trailing_match_flag() {
    let payload = build_verify_response_payload("Setting/MT_RP.TXT", false);

    assert!(!deserializer::parse_verify_file_response(&payload));
    assert!(deserializer::parse_verify_file_response(
        &build_verify_response_payload("Setting/MT_RP.TXT", true)
    ));
}

#[test]
fn parse_verify_file_response_returns_false_for_malformed_payload() {
    // path_len 은 5 라고 하는데 실제로는 2바이트만 왔다. 느슨하게 읽으면 경로 바이트를
    // 일치 플래그로 오해해 "일치함" 으로 보고하게 된다.
    let payload = [0x05, 0x00, b'A', b'B'];

    assert!(!deserializer::parse_verify_file_response(&payload));
}

#[test]
fn parse_verify_file_response_rejects_trailing_bytes_after_the_match_flag() {
    let mut payload = build_verify_response_payload("Setting/MT_RP.TXT", true);
    payload.push(0x01);

    assert!(!deserializer::parse_verify_file_response(&payload));
}

#[test]
fn encode_verify_file_matches_the_save_file_request_shape() {
    let path = "Setting/MT_RP.TXT";
    let content = "Value=1000";

    let verify = serializer::encode_verify_file(0, 1, path, content);
    let save = serializer::encode_save_file(0, 1, path, content);

    assert_eq!(BinaryCommand::VerifyFile.as_u8(), verify[2]);
    assert_eq!(BinaryCommand::SaveFile.as_u8(), save[2]);
    assert_eq!(verify[3..], save[3..]);

    let payload = &verify[REQUEST_HEADER_SIZE..];
    assert_eq!(2 + path.len() + 2 + content.len(), payload.len());
    assert_eq!(
        path.len() as u16,
        u16::from_le_bytes([payload[0], payload[1]])
    );
    assert_eq!(path.as_bytes(), &payload[2..2 + path.len()]);

    let content_len_offset = 2 + path.len();
    assert_eq!(
        content.len() as u16,
        u16::from_le_bytes([payload[content_len_offset], payload[content_len_offset + 1]])
    );
    assert_eq!(content.as_bytes(), &payload[content_len_offset + 2..]);
}
