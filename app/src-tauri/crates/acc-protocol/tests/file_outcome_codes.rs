//! The Files tab's structured outcome codes — one test per outcome the UI localizes from
//! (`app/src/routes/device-detail/FilesTab/fileOutcomeText.ts`). The codes are wire strings, so
//! they are pinned literally here: renaming one breaks the frontend's mapping silently.

use acc_protocol::firmware::{
    self, FileListOutcome, FileLoadOutcome, FileSaveGuard, FileSaveOutcome, FileVerifyOutcome,
};
use acc_protocol::proto::{BinaryCommand, ResponseStatus, RESPONSE_HEADER_SIZE};

const PATH: &str = "Setting/MT_ST.TXT";

fn build_response(cmd: BinaryCommand, status: ResponseStatus, payload: &[u8]) -> Vec<u8> {
    let length = (payload.len() as u16).to_le_bytes();
    let mut packet = Vec::with_capacity(RESPONSE_HEADER_SIZE + payload.len());
    packet.extend_from_slice(&[1, 0, cmd.as_u8(), status.as_u8(), length[0], length[1]]);
    packet.extend_from_slice(payload);
    packet
}

fn path_payload(path: &str) -> Vec<u8> {
    let mut payload = (path.len() as u16).to_le_bytes().to_vec();
    payload.extend_from_slice(path.as_bytes());
    payload
}

fn get_file_response(path: &str, content: &[u8]) -> Vec<u8> {
    let mut payload = path_payload(path);
    payload.extend_from_slice(&(content.len() as u16).to_le_bytes());
    payload.extend_from_slice(content);
    build_response(BinaryCommand::GetFile, ResponseStatus::Ok, &payload)
}

fn verify_response(path: &str, matched: bool) -> Vec<u8> {
    let mut payload = path_payload(path);
    payload.push(u8::from(matched));
    build_response(BinaryCommand::VerifyFile, ResponseStatus::Ok, &payload)
}

// ── wire codes ────────────────────────────────────────────────────────

#[test]
fn outcome_codes_are_the_camel_case_strings_the_ui_maps() {
    assert_eq!("ok", FileListOutcome::Ok.code());
    assert_eq!("empty", FileListOutcome::Empty.code());
    assert_eq!("failed", FileListOutcome::Failed.code());

    assert_eq!("loaded", FileLoadOutcome::Loaded.code());
    assert_eq!("truncated", FileLoadOutcome::Truncated.code());
    assert_eq!("failed", FileLoadOutcome::Failed.code());

    assert_eq!("saved", FileSaveOutcome::Saved.code());
    assert_eq!("failed", FileSaveOutcome::Failed.code());
    assert_eq!("refusedTruncated", FileSaveOutcome::RefusedTruncated.code());

    assert_eq!("matched", FileVerifyOutcome::Matched.code());
    assert_eq!("mismatched", FileVerifyOutcome::Mismatched.code());
    assert_eq!("failed", FileVerifyOutcome::Failed.code());
}

// ── list ──────────────────────────────────────────────────────────────

#[test]
fn list_outcome_is_empty_for_no_entries_and_ok_otherwise() {
    assert_eq!(FileListOutcome::Empty, FileListOutcome::for_entries(0));
    assert_eq!(FileListOutcome::Ok, FileListOutcome::for_entries(1));
    assert_eq!(FileListOutcome::Ok, FileListOutcome::for_entries(42));
}

// ── load ──────────────────────────────────────────────────────────────

#[test]
fn load_outcome_is_loaded_for_an_intact_read() {
    let content = b"Value=1\r\n";
    let packet = get_file_response(PATH, content);

    let result = firmware::evaluate_get_file_response(Some(&packet), PATH, content.len() as i64);

    assert_eq!(FileLoadOutcome::Loaded, result.outcome);
    assert!(!result.is_save_blocked);
}

#[test]
fn load_outcome_is_truncated_with_both_byte_counts() {
    let packet = get_file_response(PATH, &[b'A'; 511]);

    let result = firmware::evaluate_get_file_response(Some(&packet), PATH, 1120);

    assert_eq!(FileLoadOutcome::Truncated, result.outcome);
    assert!(result.success, "the bytes that did arrive are still shown");
    assert!(result.is_save_blocked);
    assert_eq!(1120, result.device_file_size);
    assert_eq!(511, result.received_bytes);
}

#[test]
fn load_outcome_is_failed_without_a_response() {
    let result = firmware::evaluate_get_file_response(None, PATH, 1120);

    assert_eq!(FileLoadOutcome::Failed, result.outcome);
    assert!(result.is_save_blocked);
    assert_eq!("No response from device.", result.error_detail);
}

#[test]
fn load_outcome_is_failed_for_a_device_error_status() {
    let packet = build_response(BinaryCommand::GetFile, ResponseStatus::Error, &[]);

    let result = firmware::evaluate_get_file_response(Some(&packet), PATH, 1120);

    assert_eq!(FileLoadOutcome::Failed, result.outcome);
    assert!(!result.error_detail.is_empty());
}

// ── save ──────────────────────────────────────────────────────────────

#[test]
fn save_outcome_is_saved_when_the_device_confirms_the_path() {
    let packet = build_response(
        BinaryCommand::SaveFile,
        ResponseStatus::Ok,
        &path_payload(PATH),
    );

    let result = firmware::evaluate_save_file_response(Some(&packet), PATH);

    assert_eq!(FileSaveOutcome::Saved, result.outcome);
    assert_eq!(PATH, result.confirmed_path);
}

#[test]
fn save_outcome_is_failed_for_a_different_path_or_no_response() {
    let packet = build_response(
        BinaryCommand::SaveFile,
        ResponseStatus::Ok,
        &path_payload("Setting/OTHER.TXT"),
    );
    assert_eq!(
        FileSaveOutcome::Failed,
        firmware::evaluate_save_file_response(Some(&packet), PATH).outcome
    );
    assert_eq!(
        FileSaveOutcome::Failed,
        firmware::evaluate_save_file_response(None, PATH).outcome
    );
}

#[test]
fn save_failure_carries_the_failed_outcome_and_detail() {
    let result =
        firmware::save_failure("file content exceeds the supported limit (2047 UTF-8 bytes).");

    assert!(!result.success);
    assert_eq!(FileSaveOutcome::Failed, result.outcome);
    assert_eq!(
        "file content exceeds the supported limit (2047 UTF-8 bytes).",
        result.error_detail
    );
}

#[test]
fn save_refused_by_the_guard_is_refused_truncated() {
    // A truncated read issues no token — exactly the save `device_save_file` refuses.
    let guard = FileSaveGuard::new();
    let detail = guard.authorize(1, PATH, "stale").unwrap_err();

    let result = firmware::save_refused(&detail);

    assert!(!result.success);
    assert_eq!(FileSaveOutcome::RefusedTruncated, result.outcome);
    assert_eq!(firmware::SAVE_NOT_AUTHORIZED, result.error_detail);
    assert_eq!("", result.confirmed_path);
}

// ── verify ────────────────────────────────────────────────────────────

#[test]
fn verify_outcome_is_matched_or_mismatched_for_a_well_formed_answer() {
    let matched = firmware::evaluate_verify_file_response(Some(&verify_response(PATH, true)), PATH);
    assert_eq!(FileVerifyOutcome::Matched, matched.outcome);

    let mismatched =
        firmware::evaluate_verify_file_response(Some(&verify_response(PATH, false)), PATH);
    assert_eq!(FileVerifyOutcome::Mismatched, mismatched.outcome);
    assert!(mismatched.success);
}

#[test]
fn verify_outcome_is_failed_for_no_answer_a_wrong_path_or_an_invalid_request() {
    assert_eq!(
        FileVerifyOutcome::Failed,
        firmware::evaluate_verify_file_response(None, PATH).outcome
    );
    assert_eq!(
        FileVerifyOutcome::Failed,
        firmware::evaluate_verify_file_response(Some(&verify_response("Other.TXT", true)), PATH)
            .outcome
    );

    let invalid = firmware::verify_failure("file path exceeds firmware limit (63 UTF-8 bytes).");
    assert_eq!(FileVerifyOutcome::Failed, invalid.outcome);
    assert!(!invalid.matched);
}
