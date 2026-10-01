//! Port of `AnimatronicsControlCenter.Tests/VerifyFileProtocolTests.cs`.
//!
//! `VirtualDeviceManager_VerifyResponse_IsFirmwareShaped` is not ported: it drives
//! `Infrastructure/VirtualDeviceManager`, which is destined for `acc-core`. The request shape it
//! feeds that manager is covered here by `encode_verify_file_matches_the_save_file_request_shape`.

use acc_protocol::deserializer;
use acc_protocol::firmware;
use acc_protocol::proto::{
    BinaryCommand, BinaryErrorCode, ResponseStatus, REQUEST_HEADER_SIZE, RESPONSE_HEADER_SIZE,
};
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

// ── VERIFY_FILE 응답 투영 (`DeviceDetailViewModel.VerifyFileAsync` 의 응답 처리) ─────────

fn build_verify_response(status: ResponseStatus, payload: &[u8]) -> Vec<u8> {
    let length = (payload.len() as u16).to_le_bytes();
    let mut packet = Vec::with_capacity(RESPONSE_HEADER_SIZE + payload.len());
    packet.extend_from_slice(&[
        1,
        0,
        BinaryCommand::VerifyFile.as_u8(),
        status.as_u8(),
        length[0],
        length[1],
    ]);
    packet.extend_from_slice(payload);
    packet
}

#[test]
fn evaluate_verify_reports_a_match_for_a_well_formed_ok_response() {
    let packet = build_verify_response(
        ResponseStatus::Ok,
        &build_verify_response_payload("Setting/MT_RP.TXT", true),
    );

    let result = firmware::evaluate_verify_file_response(Some(&packet), "Setting/MT_RP.TXT");

    assert!(result.success);
    assert!(result.matched);
    assert_eq!("Content Matches Device", result.result_message);
    assert_eq!("", result.error_detail);
}

#[test]
fn evaluate_verify_reports_a_mismatch_without_calling_it_a_failure() {
    let packet = build_verify_response(
        ResponseStatus::Ok,
        &build_verify_response_payload("Setting/MT_RP.TXT", false),
    );

    let result = firmware::evaluate_verify_file_response(Some(&packet), "Setting/MT_RP.TXT");

    assert!(result.success, "응답 자체는 정상이다 — 내용만 다르다.");
    assert!(!result.matched);
    assert_eq!("Content Mismatch", result.result_message);
}

#[test]
fn evaluate_verify_fails_when_there_is_no_response() {
    let result = firmware::evaluate_verify_file_response(None, "Setting/MT_RP.TXT");

    assert!(!result.success);
    assert!(!result.matched);
    assert_eq!("No response from device.", result.error_detail);
    assert_eq!(
        "Verification failed: No response from device.",
        result.result_message
    );
}

#[test]
fn evaluate_verify_fails_on_an_error_status() {
    let payload = [BinaryErrorCode::FileNotFound.as_u8()];
    let packet = build_verify_response(ResponseStatus::Error, &payload);

    let result = firmware::evaluate_verify_file_response(Some(&packet), "Setting/MT_RP.TXT");

    assert!(!result.success);
    assert!(!result.matched);
    assert_ne!("", result.error_detail);
}

#[test]
fn evaluate_verify_fails_when_the_payload_cannot_hold_a_match_flag() {
    // path_len(2) 만 왔다 — 플래그 자리가 없다.
    let packet = build_verify_response(ResponseStatus::Ok, &[0x00, 0x00]);

    let result = firmware::evaluate_verify_file_response(Some(&packet), "Setting/MT_RP.TXT");

    assert!(!result.success);
    assert!(!result.matched);
    assert_eq!("invalid device response.", result.error_detail);
}

#[test]
fn evaluate_verify_fails_when_the_device_confirms_a_different_path() {
    // 다른 파일에 대한 일치 플래그를 이 파일의 결과로 보고하면 안 된다.
    let packet = build_verify_response(
        ResponseStatus::Ok,
        &build_verify_response_payload("Setting/OTHER.TXT", true),
    );

    let result = firmware::evaluate_verify_file_response(Some(&packet), "Setting/MT_RP.TXT");

    assert!(!result.success);
    assert!(
        !result.matched,
        "경로가 다르면 플래그가 참이어도 일치로 보고하면 안 된다."
    );
    assert_eq!("invalid device response.", result.error_detail);
}

#[test]
fn evaluate_verify_fails_on_trailing_bytes_after_the_match_flag() {
    // `parse_verify_file_response` 의 엄격한 길이 검사가 투영을 통해서도 유지되어야 한다.
    let mut payload = build_verify_response_payload("Setting/MT_RP.TXT", true);
    payload.push(0x01);
    let packet = build_verify_response(ResponseStatus::Ok, &payload);

    let result = firmware::evaluate_verify_file_response(Some(&packet), "Setting/MT_RP.TXT");

    assert!(
        !result.matched,
        "길이가 어긋난 응답을 일치로 읽으면 안 된다."
    );
}
