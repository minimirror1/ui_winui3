//! The three chunked motion-file-transfer commands (`0x24`-`0x28`): `device_list_motion_files`,
//! `device_pull_motion_file`, `device_push_motion_file`. See `docs/motion-file-transfer.md`.
//!
//! This is a separate path from the Files tab's four commands in `files.rs`. `0x20`-`0x23` keep
//! their existing behaviour untouched (`docs/motion-file-transfer.md` §1) — nothing in this file
//! talks to them except `device_list_motion_files`, which reuses plain `GET_FILES (0x20)` and
//! filters the result to `Motion/`.
//!
//! **No [`acc_protocol::firmware::FileSaveGuard`] / `save_token` here** — see
//! `docs/motion-file-transfer.md` §5.1. That guard exists to stop a truncated *read* from being
//! written back over good device content (the 1.1.17.0 incident, `docs/migration-plan.md` R2):
//! `device_save_file` cannot send SAVE_FILE without a token minted by a save that read the whole
//! file. `device_push_motion_file` has no such read-modify-write step — the host's byte buffer is
//! the source of truth, and nothing read back from the device is ever re-sent to it — so there is
//! no truncated-read-becomes-a-bad-write hazard to guard against. End-to-end CRC32
//! ([`acc_protocol::crc32::crc32_iso_hdlc`]) plus the device deleting its own partial file on a
//! CRC mismatch (§3.5) is the check that fits this path instead. The text-editor path
//! (`0x21`/`0x22`/`0x23` + save token, `files.rs`) is not touched by anything here.
//!
//! Every command below returns `Ok(failure_dto)` for a device-level failure — no response, a
//! malformed payload, a rejected offset, a CRC mismatch — the same convention `files.rs` uses.
//! `Err` is reserved for [`live_service`] itself failing (e.g. not connected and not in virtual
//! mode).

use serde::Serialize;
use tauri::State;
use ts_rs::TS;

use acc_protocol::crc32::crc32_iso_hdlc;
use acc_protocol::deserializer;
use acc_protocol::firmware;
use acc_protocol::motion::{
    is_motion_file_path, max_write_chunk_len, MAX_MOTION_FILE_BYTES, MAX_READ_CHUNK_BYTES,
};
use acc_protocol::serializer::{
    encode_file_crc32, encode_get_files, encode_read_file_chunk, encode_write_file_begin,
    encode_write_file_chunk, encode_write_file_commit,
};
use acc_protocol::{BinaryCommand, HOST_ID};

use crate::commands::device::live_service;
use crate::commands::files::clamp_device_id;
use crate::state::AppState;

/// One `Motion/`-folder entry, as `device_list_motion_files` reports it.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/MotionFileDto.ts")]
pub struct MotionFileDto {
    pub name: String,
    pub size: i32,
    pub path: String,
}

/// `device_list_motion_files`'s result.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/MotionFileListingDto.ts")]
pub struct MotionFileListingDto {
    pub success: bool,
    pub files: Vec<MotionFileDto>,
    pub status_message: String,
    pub error_detail: String,
}

/// `device_pull_motion_file`'s result. `bytes`/`host_crc32`/`device_crc32` are populated even on
/// a CRC mismatch (`success: false`) — they are the only diagnosis available at that point, so
/// dropping them would throw away the one thing that tells a human what happened.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/MotionPullDto.ts")]
pub struct MotionPullDto {
    pub success: bool,
    pub path: String,
    pub bytes: Vec<u8>,
    pub size: i32,
    pub host_crc32: u32,
    pub device_crc32: u32,
    pub crc_matches: bool,
    pub status_message: String,
    pub error_detail: String,
}

/// `device_push_motion_file`'s result. `success` is `matched`, never merely "the loop finished".
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/MotionPushDto.ts")]
pub struct MotionPushDto {
    pub success: bool,
    pub path: String,
    pub matched: bool,
    pub host_crc32: u32,
    pub device_crc32: u32,
    pub status_message: String,
    pub error_detail: String,
}

/// `GET_FILES (0x20)` filtered to files directly under `Motion/`.
///
/// Reuses the existing, unchanged `0x20` listing rather than any new opcode — §4 of the contract
/// keeps the listing as-is and has ACC do the filtering. If the device answers
/// `ERR_RESPONSE_TOO_LARGE (0x06)` because the card grew past one frame, that surfaces as a
/// failure here rather than a silently shorter list: a truncated listing is indistinguishable
/// from "the Motion folder is empty", and that confusion is exactly what would let a user
/// overwrite the wrong file.
#[tauri::command]
pub async fn device_list_motion_files(
    state: State<'_, AppState>,
    device_id: i32,
) -> Result<MotionFileListingDto, String> {
    let mut service = live_service(&state).await?;

    let target = clamp_device_id(device_id);
    let packet = encode_get_files(HOST_ID, target);
    let response = service
        .send_binary_query(target, BinaryCommand::GetFiles, &packet)
        .await
        .map_err(|err| err.to_string())?;

    let payload = match firmware::try_ok_payload(response.as_deref()) {
        Ok(payload) => payload,
        Err(detail) => {
            return Ok(MotionFileListingDto {
                success: false,
                files: Vec::new(),
                status_message: format!("Failed to load motion files: {detail}"),
                error_detail: detail,
            })
        }
    };

    let entries = deserializer::parse_get_files_response(&payload);
    let files = motion_files_from_entries(&entries);

    Ok(MotionFileListingDto {
        status_message: if files.is_empty() {
            "No motion files found.".to_owned()
        } else {
            format!("Loaded {} motion files.", files.len())
        },
        success: true,
        files,
        error_detail: String::new(),
    })
}

/// `CMD_READ_FILE_CHUNK (0x24)` repeated to assemble the whole file, then `CMD_FILE_CRC32 (0x25)`
/// to check the device's own CRC32 of its stored bytes against what was assembled. `success` is
/// `crc_matches`, not merely "the loop finished" — a loop that reads garbage but stays internally
/// consistent (right offsets, an eventual EOF flag) still needs the CRC check to be caught.
///
/// Holds the live-service lock for the whole chunk loop, the same way `files.rs`'s commands hold
/// it for one request — just for longer: a 10MB file at `MAX_READ_CHUNK_BYTES` (4083) is roughly
/// 2500 round trips before this returns. Stage 2 will likely want to stream straight to disk
/// instead of handing a multi-megabyte `Vec<u8>` back over Tauri IPC; that rework is out of scope
/// here.
#[tauri::command]
pub async fn device_pull_motion_file(
    state: State<'_, AppState>,
    device_id: i32,
    path: String,
) -> Result<MotionPullDto, String> {
    let mut service = live_service(&state).await?;
    let target = clamp_device_id(device_id);

    let mut bytes: Vec<u8> = Vec::new();
    let mut offset: u32 = 0;

    loop {
        let packet =
            encode_read_file_chunk(HOST_ID, target, &path, offset, MAX_READ_CHUNK_BYTES as u16);
        let response = service
            .send_binary_query(target, BinaryCommand::ReadFileChunk, &packet)
            .await
            .map_err(|err| err.to_string())?;

        let payload = match firmware::try_ok_payload(response.as_deref()) {
            Ok(payload) => payload,
            Err(detail) => return Ok(pull_failure(&path, detail)),
        };

        let Some(chunk) = deserializer::parse_read_file_chunk_response(&payload) else {
            return Ok(pull_failure(
                &path,
                "Malformed CMD_READ_FILE_CHUNK response.".to_owned(),
            ));
        };

        match fold_read_chunk(&mut bytes, offset, &chunk) {
            Ok(true) => break,
            Ok(false) => offset = bytes.len() as u32,
            Err(detail) => return Ok(pull_failure(&path, detail)),
        }
    }

    let crc_packet = encode_file_crc32(HOST_ID, target, &path);
    let crc_response = service
        .send_binary_query(target, BinaryCommand::FileCrc32, &crc_packet)
        .await
        .map_err(|err| err.to_string())?;

    let crc_payload = match firmware::try_ok_payload(crc_response.as_deref()) {
        Ok(payload) => payload,
        Err(detail) => return Ok(pull_failure(&path, detail)),
    };

    let Some(crc) = deserializer::parse_file_crc32_response(&crc_payload) else {
        return Ok(pull_failure(
            &path,
            "Malformed CMD_FILE_CRC32 response.".to_owned(),
        ));
    };

    Ok(build_pull_result(path, bytes, crc.crc32))
}

/// `CMD_WRITE_FILE_BEGIN (0x26)` → `CMD_WRITE_FILE_CHUNK (0x27)` repeated → `CMD_WRITE_FILE_COMMIT
/// (0x28)`. `success` is `matched`: on `matched == false` the device has already deleted the
/// partial file (§3.5), so the status message must say the transfer failed and nothing was
/// stored — never that the file was saved.
///
/// See the module doc comment for why no `FileSaveGuard`/`save_token` is involved. A zero-length
/// `bytes` is legal and produces no `CMD_WRITE_FILE_CHUNK` calls at all: BEGIN with
/// `total_size = 0`, then straight to COMMIT.
#[tauri::command]
pub async fn device_push_motion_file(
    state: State<'_, AppState>,
    device_id: i32,
    path: String,
    bytes: Vec<u8>,
) -> Result<MotionPushDto, String> {
    // Pre-flight: reject locally, before anything goes on the wire, exactly what
    // CMD_WRITE_FILE_BEGIN would reject on the device anyway (§3.3) — catching it here just
    // saves the round trip and avoids opening a session that will be refused.
    if let Err(detail) = validate_push_request(&path, &bytes) {
        return Ok(push_failure(&path, 0, detail));
    }

    let mut service = live_service(&state).await?;
    let target = clamp_device_id(device_id);

    let host_crc32 = crc32_iso_hdlc(&bytes);

    let begin_packet =
        encode_write_file_begin(HOST_ID, target, &path, bytes.len() as u32, host_crc32);
    let begin_response = service
        .send_binary_query(target, BinaryCommand::WriteFileBegin, &begin_packet)
        .await
        .map_err(|err| err.to_string())?;

    let begin_payload = match firmware::try_ok_payload(begin_response.as_deref()) {
        Ok(payload) => payload,
        Err(detail) => return Ok(push_failure(&path, host_crc32, detail)),
    };

    let Some(echoed_path) = deserializer::parse_write_file_begin_response(&begin_payload) else {
        return Ok(push_failure(
            &path,
            host_crc32,
            "Malformed CMD_WRITE_FILE_BEGIN response.".to_owned(),
        ));
    };
    if echoed_path != path {
        return Ok(push_failure(
            &path,
            host_crc32,
            format!("Device began a different path (\"{echoed_path}\") than requested."),
        ));
    }

    let step = max_write_chunk_len(path.len());
    if step == 0 {
        return Ok(push_failure(
            &path,
            host_crc32,
            "Path leaves no room for chunk data within the frame limit.".to_owned(),
        ));
    }

    let mut offset: u32 = 0;
    for slice in bytes.chunks(step) {
        let chunk_packet = encode_write_file_chunk(HOST_ID, target, &path, offset, slice);
        let chunk_response = service
            .send_binary_query(target, BinaryCommand::WriteFileChunk, &chunk_packet)
            .await
            .map_err(|err| err.to_string())?;

        let chunk_payload = match firmware::try_ok_payload(chunk_response.as_deref()) {
            Ok(payload) => payload,
            Err(detail) => return Ok(push_failure(&path, host_crc32, detail)),
        };

        let Some(ack) = deserializer::parse_write_file_chunk_response(&chunk_payload) else {
            return Ok(push_failure(
                &path,
                host_crc32,
                "Malformed CMD_WRITE_FILE_CHUNK response.".to_owned(),
            ));
        };

        if let Err(detail) = check_chunk_ack(&path, offset, &ack) {
            return Ok(push_failure(&path, host_crc32, detail));
        }

        offset += slice.len() as u32;
    }

    let commit_packet = encode_write_file_commit(HOST_ID, target, &path);
    let commit_response = service
        .send_binary_query(target, BinaryCommand::WriteFileCommit, &commit_packet)
        .await
        .map_err(|err| err.to_string())?;

    let commit_payload = match firmware::try_ok_payload(commit_response.as_deref()) {
        Ok(payload) => payload,
        Err(detail) => return Ok(push_failure(&path, host_crc32, detail)),
    };

    let Some(commit) = deserializer::parse_write_file_commit_response(&commit_payload) else {
        return Ok(push_failure(
            &path,
            host_crc32,
            "Malformed CMD_WRITE_FILE_COMMIT response.".to_owned(),
        ));
    };

    Ok(build_push_result(path, host_crc32, commit))
}

// ── pure helpers — factored out so the edge cases are unit-testable without a live device ──

/// `Motion/`-only files from a `GET_FILES` listing: not a directory, and
/// `acc_protocol::motion::is_motion_file_path` accepts the path.
fn motion_files_from_entries(entries: &[deserializer::FileEntry]) -> Vec<MotionFileDto> {
    entries
        .iter()
        .filter(|entry| !entry.is_directory && is_motion_file_path(&entry.path))
        .map(|entry| MotionFileDto {
            name: entry.name.clone(),
            size: i32::try_from(entry.size).unwrap_or(i32::MAX),
            path: entry.path.clone(),
        })
        .collect()
}

/// One step of the `CMD_READ_FILE_CHUNK` assembly loop: validates `chunk` against the offset
/// that was just requested and the overall `MAX_MOTION_FILE_BYTES` cap, then appends its data to
/// `bytes`. Returns `Ok(true)` when this chunk ends the file, `Ok(false)` when the loop must
/// keep going, `Err(detail)` on any violation (the caller turns that into a failure DTO and lets
/// `bytes` — the partial file — be dropped).
///
/// The empty-chunk-without-EOF check is mandatory: without it, a device that returns nothing and
/// never sets the EOF flag would spin this loop forever.
fn fold_read_chunk(
    bytes: &mut Vec<u8>,
    requested_offset: u32,
    chunk: &deserializer::ReadFileChunk,
) -> Result<bool, String> {
    if chunk.offset != requested_offset {
        return Err(format!(
            "Device answered offset {} for a chunk requested at offset {requested_offset}.",
            chunk.offset
        ));
    }

    if bytes.len() + chunk.data.len() > MAX_MOTION_FILE_BYTES as usize {
        return Err("Assembled file would exceed the maximum motion file size.".to_owned());
    }

    bytes.extend_from_slice(&chunk.data);

    if chunk.end_of_file {
        return Ok(true);
    }

    if chunk.data.is_empty() {
        return Err("Device returned an empty chunk without signalling end-of-file.".to_owned());
    }

    Ok(false)
}

/// Builds the final [`MotionPullDto`] from the assembled bytes and the device's own
/// `CMD_FILE_CRC32` answer: computes the host CRC32 and the match verdict. `success` tracks
/// `crc_matches` only; the bytes and both CRCs are always included so a mismatch is diagnosable.
fn build_pull_result(path: String, bytes: Vec<u8>, device_crc32: u32) -> MotionPullDto {
    let host_crc32 = crc32_iso_hdlc(&bytes);
    let crc_matches = host_crc32 == device_crc32;
    let size = i32::try_from(bytes.len()).unwrap_or(i32::MAX);

    MotionPullDto {
        success: crc_matches,
        status_message: if crc_matches {
            format!("Pulled motion file ({size} bytes); CRC32 matches the device.")
        } else {
            "Pulled motion file, but its CRC32 does not match the device's stored copy — the \
             assembled bytes and the device's copy disagree."
                .to_owned()
        },
        error_detail: if crc_matches {
            String::new()
        } else {
            "CRC32 mismatch between the assembled bytes and the device's stored copy.".to_owned()
        },
        path,
        bytes,
        size,
        host_crc32,
        device_crc32,
        crc_matches,
    }
}

/// Pre-flight checks for `device_push_motion_file`, run before anything is sent: an oversized
/// buffer or a path outside `Motion/` is rejected locally instead of on the wire.
fn validate_push_request(path: &str, bytes: &[u8]) -> Result<(), String> {
    if bytes.len() > MAX_MOTION_FILE_BYTES as usize {
        return Err(format!(
            "File is {} bytes, exceeding the {MAX_MOTION_FILE_BYTES}-byte motion file limit.",
            bytes.len()
        ));
    }
    if !is_motion_file_path(path) {
        return Err(format!("\"{path}\" is not a direct child of Motion/."));
    }
    Ok(())
}

/// Validates one `CMD_WRITE_FILE_CHUNK` ack against what was just sent (same path, same offset).
fn check_chunk_ack(
    path: &str,
    sent_offset: u32,
    ack: &deserializer::WriteFileChunkAck,
) -> Result<(), String> {
    if ack.path != path || ack.offset != sent_offset {
        return Err(format!(
            "Device acknowledged (path \"{}\", offset {}) but host sent (path \"{path}\", \
             offset {sent_offset}).",
            ack.path, ack.offset
        ));
    }
    Ok(())
}

/// Builds the final [`MotionPushDto`] from the `CMD_WRITE_FILE_COMMIT` response. `matched ==
/// false` is never reported as success — the device has already discarded the partial file
/// (§3.5), so the message must say so rather than imply the file was stored.
fn build_push_result(
    path: String,
    host_crc32: u32,
    commit: deserializer::WriteFileCommit,
) -> MotionPushDto {
    MotionPushDto {
        success: commit.matched,
        matched: commit.matched,
        status_message: if commit.matched {
            "Pushed motion file; the device's stored CRC32 matches.".to_owned()
        } else {
            "Failed to push motion file: the device's stored CRC32 did not match, and it \
             discarded the partial file. The file was not stored."
                .to_owned()
        },
        error_detail: if commit.matched {
            String::new()
        } else {
            "CRC32 mismatch on commit; device discarded the partial file.".to_owned()
        },
        path,
        host_crc32,
        device_crc32: commit.device_crc32,
    }
}

fn pull_failure(path: &str, detail: String) -> MotionPullDto {
    MotionPullDto {
        success: false,
        path: path.to_owned(),
        bytes: Vec::new(),
        size: 0,
        host_crc32: 0,
        device_crc32: 0,
        crc_matches: false,
        status_message: format!("Failed to pull motion file: {detail}"),
        error_detail: detail,
    }
}

fn push_failure(path: &str, host_crc32: u32, detail: String) -> MotionPushDto {
    MotionPushDto {
        success: false,
        path: path.to_owned(),
        matched: false,
        host_crc32,
        device_crc32: 0,
        status_message: format!("Failed to push motion file: {detail}"),
        error_detail: detail,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(is_directory: bool, path: &str, name: &str, size: u64) -> deserializer::FileEntry {
        deserializer::FileEntry {
            is_directory,
            parent_index: -1,
            size,
            name: name.to_owned(),
            path: path.to_owned(),
        }
    }

    fn chunk(offset: u32, data: &[u8], end_of_file: bool) -> deserializer::ReadFileChunk {
        deserializer::ReadFileChunk {
            offset,
            data: data.to_vec(),
            end_of_file,
        }
    }

    fn ack(path: &str, offset: u32) -> deserializer::WriteFileChunkAck {
        deserializer::WriteFileChunkAck {
            path: path.to_owned(),
            offset,
        }
    }

    // ── listing filter ───────────────────────────────────────────────

    #[test]
    fn motion_files_from_entries_keeps_only_direct_motion_children() {
        let entries = vec![
            entry(true, "Motion", "Motion", 0),
            entry(false, "Motion/a.bin", "a.bin", 42),
            entry(false, "Media/clip.csv", "clip.csv", 7),
            entry(false, "Motion/sub/b.bin", "b.bin", 9),
        ];

        let files = motion_files_from_entries(&entries);

        assert_eq!(1, files.len());
        assert_eq!("a.bin", files[0].name);
        assert_eq!("Motion/a.bin", files[0].path);
        assert_eq!(42, files[0].size);
    }

    // ── chunked read assembly (0x24) ─────────────────────────────────

    #[test]
    fn fold_read_chunk_appends_and_continues_when_not_eof() {
        let mut bytes = Vec::new();
        let is_eof = fold_read_chunk(&mut bytes, 0, &chunk(0, b"abc", false)).expect("accepted");

        assert!(!is_eof);
        assert_eq!(b"abc", bytes.as_slice());
    }

    #[test]
    fn fold_read_chunk_stops_on_the_eof_flag() {
        let mut bytes = Vec::new();
        let is_eof = fold_read_chunk(&mut bytes, 0, &chunk(0, b"abc", true)).expect("accepted");

        assert!(is_eof);
        assert_eq!(b"abc", bytes.as_slice());
    }

    #[test]
    fn fold_read_chunk_accepts_a_zero_byte_file() {
        let mut bytes = Vec::new();
        let is_eof = fold_read_chunk(&mut bytes, 0, &chunk(0, b"", true)).expect("accepted");

        assert!(is_eof);
        assert!(bytes.is_empty());
    }

    #[test]
    fn fold_read_chunk_rejects_an_offset_that_does_not_match_the_request() {
        let mut bytes = Vec::new();
        let err = fold_read_chunk(&mut bytes, 10, &chunk(4, b"abc", false)).unwrap_err();

        assert!(err.contains("offset"));
        assert!(bytes.is_empty(), "a rejected chunk must not be appended");
    }

    #[test]
    fn fold_read_chunk_rejects_an_empty_chunk_that_does_not_claim_eof() {
        // Without this guard a buggy or faulted device that returns nothing and never sets EOF
        // would spin the pull loop forever.
        let mut bytes = Vec::new();
        let err = fold_read_chunk(&mut bytes, 0, &chunk(0, b"", false)).unwrap_err();

        assert!(err.contains("empty chunk"));
    }

    #[test]
    fn fold_read_chunk_rejects_growing_past_the_motion_file_cap() {
        let mut bytes = vec![0u8; MAX_MOTION_FILE_BYTES as usize];
        let requested_offset = bytes.len() as u32;
        let err =
            fold_read_chunk(&mut bytes, requested_offset, &chunk(requested_offset, &[0], false))
                .unwrap_err();

        assert!(err.contains("maximum motion file size"));
        assert_eq!(
            MAX_MOTION_FILE_BYTES as usize,
            bytes.len(),
            "a rejected chunk must not be appended"
        );
    }

    // ── CRC32 comparison / pull result (0x25) ───────────────────────

    #[test]
    fn build_pull_result_succeeds_when_crc32_matches() {
        let bytes = b"123456789".to_vec();
        let device_crc32 = crc32_iso_hdlc(&bytes);

        let dto = build_pull_result("Motion/a.bin".to_owned(), bytes.clone(), device_crc32);

        assert!(dto.success);
        assert!(dto.crc_matches);
        assert_eq!(0xCBF4_3926, dto.host_crc32);
        assert_eq!(device_crc32, dto.device_crc32);
        assert_eq!(bytes, dto.bytes);
        assert!(dto.error_detail.is_empty());
    }

    #[test]
    fn build_pull_result_fails_but_keeps_the_bytes_when_crc32_disagrees() {
        let bytes = b"123456789".to_vec();
        let wrong_device_crc32 = crc32_iso_hdlc(&bytes) ^ 1;

        let dto = build_pull_result("Motion/a.bin".to_owned(), bytes.clone(), wrong_device_crc32);

        assert!(!dto.success);
        assert!(!dto.crc_matches);
        assert_eq!(
            bytes, dto.bytes,
            "the only diagnosis available on a mismatch must not be dropped"
        );
        assert!(!dto.error_detail.is_empty());
    }

    // ── chunked write ack checking (0x27) ────────────────────────────

    #[test]
    fn check_chunk_ack_accepts_a_matching_ack() {
        check_chunk_ack("Motion/a.bin", 128, &ack("Motion/a.bin", 128)).expect("accepted");
    }

    #[test]
    fn check_chunk_ack_rejects_a_mismatched_offset() {
        check_chunk_ack("Motion/a.bin", 128, &ack("Motion/a.bin", 64)).unwrap_err();
    }

    #[test]
    fn check_chunk_ack_rejects_a_mismatched_path() {
        check_chunk_ack("Motion/a.bin", 0, &ack("Motion/b.bin", 0)).unwrap_err();
    }

    // ── commit / push result (0x28) ──────────────────────────────────

    #[test]
    fn build_push_result_succeeds_when_device_confirms_the_match() {
        let commit = deserializer::WriteFileCommit {
            path: "Motion/a.bin".to_owned(),
            matched: true,
            device_crc32: 0xCBF4_3926,
        };

        let dto = build_push_result("Motion/a.bin".to_owned(), 0xCBF4_3926, commit);

        assert!(dto.success);
        assert!(dto.matched);
        assert!(dto.error_detail.is_empty());
    }

    #[test]
    fn build_push_result_never_reports_success_on_a_mismatch() {
        let commit = deserializer::WriteFileCommit {
            path: "Motion/a.bin".to_owned(),
            matched: false,
            device_crc32: 0x1111_1111,
        };

        let dto = build_push_result("Motion/a.bin".to_owned(), 0xCBF4_3926, commit);

        assert!(!dto.success);
        assert!(!dto.matched);
        assert!(!dto.status_message.contains("file was stored"));
        assert!(
            dto.status_message.contains("not stored") || dto.status_message.contains("discarded")
        );
    }

    // ── push pre-flight validation (nothing goes on the wire) ───────

    #[test]
    fn validate_push_request_rejects_an_oversized_file() {
        let bytes = vec![0u8; MAX_MOTION_FILE_BYTES as usize + 1];
        validate_push_request("Motion/a.bin", &bytes).unwrap_err();
    }

    #[test]
    fn validate_push_request_rejects_a_path_outside_motion() {
        validate_push_request("Media/a.bin", &[]).unwrap_err();
    }

    #[test]
    fn validate_push_request_accepts_a_zero_length_file() {
        validate_push_request("Motion/a.bin", &[]).expect("zero-length push is legal");
    }
}
