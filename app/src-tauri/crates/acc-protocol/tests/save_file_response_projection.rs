//! Tests for the `SaveFileResponseProjection.cs` port.
//!
//! The MSTest suite has no dedicated class for this type — it was only covered indirectly through
//! `DeviceDetailViewModel`. These are new tests pinning the four verdicts it can reach.

use acc_protocol::firmware;
use acc_protocol::proto::{BinaryCommand, BinaryErrorCode, ResponseStatus, RESPONSE_HEADER_SIZE};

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

#[test]
fn evaluate_succeeds_when_the_device_echoes_the_expected_path() {
    let packet = build_response(
        BinaryCommand::SaveFile,
        ResponseStatus::Ok,
        &build_path_payload("Setting/MT_RP.TXT"),
    );

    let result = firmware::evaluate_save_file_response(Some(&packet), "Setting/MT_RP.TXT");

    assert!(result.success);
    assert_eq!("Setting/MT_RP.TXT", result.confirmed_path);
    assert_eq!("Saved file: Setting/MT_RP.TXT", result.status_message);
    assert_eq!("", result.error_detail);
}

#[test]
fn evaluate_fails_when_there_is_no_response() {
    let result = firmware::evaluate_save_file_response(None, "Setting/MT_RP.TXT");

    assert!(!result.success);
    assert_eq!("No response from device.", result.error_detail);
    assert_eq!(
        "Failed to save file: No response from device.",
        result.status_message
    );
}

#[test]
fn evaluate_fails_on_a_header_shorter_than_the_response_header() {
    let packet: [u8; 3] = [0x01, 0x00, 0x22];

    let result = firmware::evaluate_save_file_response(Some(&packet[..]), "x");

    assert!(!result.success);
    assert_eq!("Invalid response header.", result.error_detail);
}

#[test]
fn evaluate_fails_when_the_payload_is_shorter_than_the_header_declares() {
    let mut packet = build_response(
        BinaryCommand::SaveFile,
        ResponseStatus::Ok,
        &build_path_payload("Setting/MT_RP.TXT"),
    );
    packet.truncate(packet.len() - 4);

    let result = firmware::evaluate_save_file_response(Some(&packet), "Setting/MT_RP.TXT");

    assert!(!result.success);
    assert_eq!("Incomplete response payload.", result.error_detail);
}

#[test]
fn evaluate_prefers_the_device_message_over_the_canned_description() {
    let payload = [BinaryErrorCode::TxBusy.as_u8(), 7, b'T', b'X', b' ', b'b', b'u', b's', b'y'];
    let packet = build_response(BinaryCommand::SaveFile, ResponseStatus::Error, &payload);

    let result = firmware::evaluate_save_file_response(Some(&packet), "Setting/MT_RP.TXT");

    assert!(!result.success);
    assert_eq!("TX busy", result.error_detail);
}

#[test]
fn evaluate_falls_back_to_the_canned_description_when_the_device_sends_no_message() {
    let payload = [BinaryErrorCode::ResponseTooLarge.as_u8()];
    let packet = build_response(BinaryCommand::SaveFile, ResponseStatus::Error, &payload);

    let result = firmware::evaluate_save_file_response(Some(&packet), "Setting/MT_RP.TXT");

    assert!(!result.success);
    assert_eq!("Device response was too large.", result.error_detail);
}

#[test]
fn evaluate_reports_the_status_when_an_error_response_has_no_payload() {
    let packet = build_response(BinaryCommand::SaveFile, ResponseStatus::Error, &[]);

    let result = firmware::evaluate_save_file_response(Some(&packet), "Setting/MT_RP.TXT");

    assert!(!result.success);
    assert_eq!(
        "Device returned Error for SaveFile.",
        result.error_detail
    );
}

#[test]
fn evaluate_fails_when_the_device_confirms_a_different_path() {
    // 장치가 다른 경로에 썼을 수 있으므로 성공으로 보고하면 안 된다.
    let packet = build_response(
        BinaryCommand::SaveFile,
        ResponseStatus::Ok,
        &build_path_payload("Setting/OTHER.TXT"),
    );

    let result = firmware::evaluate_save_file_response(Some(&packet), "Setting/MT_RP.TXT");

    assert!(!result.success);
    assert_eq!("invalid device response.", result.error_detail);
    assert_eq!("", result.confirmed_path);
}
