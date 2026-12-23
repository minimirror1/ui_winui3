//! The Files tab's four commands — port of `DeviceDetailViewModel`'s file half
//! (`LoadFilesForDeviceAsync`, `LoadFileContentAsync`, `SaveFileAsync`, `VerifyFileAsync`).
//!
//! **안전 로직 — 회귀 금지** (`docs/migration-plan.md` R2; 릴리즈 노트 1.1.17.0 의 실제 사고
//! 이력). 저장 가능 여부는 전부 여기서 정한다:
//!
//! * 잘림 판정의 입력은 와이어 `content_len` 이고, 그 판정은
//!   [`acc_protocol::firmware::evaluate_get_file_response`] 안에 있다 — 프런트엔드가 길이를
//!   다시 재서 판정할 여지를 두지 않는다.
//! * 읽기에 실패하면 장치의 원본을 알 수 없으므로 그 자체로 저장을 막는다.
//! * [`device_save_file`] 은 [`FileSaveGuard`] 가 발급한 토큰 없이는 장치에 아무것도 보내지
//!   않는다. 토큰은 "이 세션에서 온전히 읽힌 (장치, 경로)" 에만 나오므로, UI 가 어떤 상태를
//!   들고 있든 읽어본 적 없는 파일이나 잘려서 읽힌 파일은 저장할 수 없다. C# 은 뷰모델
//!   플래그 하나로만 막아서 프런트엔드의 실수 하나로 우회됐다.
//!
//! CRLF 정규화도 여기서 한다 ([`acc_protocol::firmware::normalize_line_endings_for_device`]).
//! HTML `<textarea>` 의 value 는 사양상 LF 로 정규화되어 올라오므로, 장치가 쓰는 CRLF 로
//! 되돌리는 일을 프런트엔드에 맡길 수 없다 — VERIFY_FILE 비교가 줄바꿈 때문에 어긋난다.

use crate::oplog::{self, OpActor, OpEntry, FileOp, FileRef};
use std::sync::MutexGuard;

use serde::Serialize;
use tauri::State;
use ts_rs::TS;

use acc_protocol::deserializer;
use acc_protocol::firmware::{self, FileListOutcome, FileSaveGuard};
use acc_protocol::mt_sc::is_mt_sc_path;
use acc_protocol::serializer::{
    encode_get_file, encode_get_files, encode_save_file, encode_verify_file,
};
use acc_protocol::{BinaryCommand, HOST_ID};

use crate::commands::date_override;
use crate::commands::device::{device_dto, live_service};
use crate::commands::serial::note_link_error;
use crate::commands::unicast_target;
use crate::state::AppState;

/// `BinaryDeserializer.FileEntry` — the flat listing, `parent_index` included so the frontend
/// restores the tree the way `BuildFileTreeFromFlatList` does.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/FileEntryDto.ts")]
pub struct FileEntryDto {
    pub is_directory: bool,
    /// Index of the containing directory **in this same list**; negative for a root entry.
    pub parent_index: i32,
    /// Size the device reports. This is the only input the truncation check compares the
    /// received byte count against, so it travels back to [`device_get_file`] unchanged.
    pub size: i32,
    pub name: String,
    pub path: String,
}

/// `LoadFilesForDeviceAsync`'s result — the listing plus the status line and the motion-file
/// summary it feeds into the Overview tab's file-info card.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/FileListingDto.ts")]
pub struct FileListingDto {
    pub success: bool,
    pub entries: Vec<FileEntryDto>,
    /// `FilesStatusMessage`.
    pub status_message: String,
    /// `RegisterLoadError("Files", …)`'s detail; empty on success.
    pub error_detail: String,
    /// `MotionFileSummary.CountMotionDataFiles` — `ApplyMotionFileSummary`'s only real value;
    /// the same method also resets total duration / created-at, which the caller mirrors.
    pub motion_data_count: i32,
    /// Structured outcome code for UI localization (`ok | empty | failed`); the message fields above stay
    /// for compatibility and logs. See `app/src/routes/device-detail/FilesTab/fileOutcomeText.ts`.
    #[ts(optional = nullable)]
    pub outcome: Option<String>,
}

/// `LoadFileContentAsync`'s result — the content plus the save verdict.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/GetFileDto.ts")]
pub struct GetFileDto {
    pub success: bool,
    /// Path the device echoed back, for display only — never used to judge the content.
    pub path: String,
    pub content: String,
    /// Wire `content_len`, the only length the truncation check may use.
    pub received_bytes: i32,
    pub device_file_size: i32,
    pub is_truncated: bool,
    /// `IsFileSaveBlocked` — truncated *or* unreadable.
    pub is_save_blocked: bool,
    /// `FileSaveBlockWarning`.
    pub save_block_warning: String,
    pub status_message: String,
    pub error_detail: String,
    /// The token [`device_save_file`] demands, and `null` whenever saving is blocked. A UI that
    /// loses track of `is_save_blocked` still cannot save without one.
    pub save_token: Option<String>,
    /// Structured outcome code for UI localization (`loaded | truncated | failed`); the message fields above stay
    /// for compatibility and logs. See `app/src/routes/device-detail/FilesTab/fileOutcomeText.ts`.
    #[ts(optional = nullable)]
    pub outcome: Option<String>,
}

/// `SaveFileResponseProjection.SaveFileResponseResult`.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/SaveFileDto.ts")]
pub struct SaveFileDto {
    pub success: bool,
    pub status_message: String,
    pub error_detail: String,
    pub confirmed_path: String,
    /// Structured outcome code for UI localization (`saved | failed | refusedTruncated`); the message fields above stay
    /// for compatibility and logs. See `app/src/routes/device-detail/FilesTab/fileOutcomeText.ts`.
    #[ts(optional = nullable)]
    pub outcome: Option<String>,
}

/// `VerifyFileAsync`'s result — `VerificationResult` plus the match flag behind it.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/VerifyFileDto.ts")]
pub struct VerifyFileDto {
    pub success: bool,
    pub matched: bool,
    /// `VerificationResult` — the one line the verification dialog shows.
    pub result_message: String,
    pub error_detail: String,
    /// Structured outcome code for UI localization (`matched | mismatched | failed`); the message fields above stay
    /// for compatibility and logs. See `app/src/routes/device-detail/FilesTab/fileOutcomeText.ts`.
    #[ts(optional = nullable)]
    pub outcome: Option<String>,
}

/// `LoadFilesForDeviceAsync` — GET_FILES as a flat listing.
///
/// A listing that *arrived* invalidates every save token for this device: file sizes may have
/// changed, and a size is what the truncation check compares against. C#'s equivalent is
/// `SelectedFile = null; FileContent = ""; ClearFileSaveBlock()` on every listing load. A listing
/// that failed revokes nothing — it says nothing about any file, and the caller keeps what it
/// already had (`SetFilesFailure` only reports).
#[tauri::command]
pub async fn device_get_files(
    state: State<'_, AppState>,
    device_id: i32,
) -> Result<FileListingDto, String> {
    let target = unicast_target(device_id)?;
    let mut service = live_service(&state).await?;

    let packet = encode_get_files(HOST_ID, target);
    let response = service
        .send_binary_query(target, BinaryCommand::GetFiles, &packet)
        .await
        .map_err(|err| note_link_error(&state, &mut service, &err))?;

    let payload = match firmware::try_ok_payload(response.as_deref()) {
        Ok(payload) => payload,
        // `SetFilesFailure`.
        Err(detail) => {
            return Ok(FileListingDto {
                success: false,
                entries: Vec::new(),
                status_message: format!("Failed to load files: {detail}"),
                error_detail: detail,
                motion_data_count: 0,
                outcome: Some(FileListOutcome::Failed.code().to_owned()),
            })
        }
    };

    guard(&state).revoke_device(device_id);

    let entries = deserializer::parse_get_files_response(&payload);
    let motion_data_count = firmware::count_motion_data_files(
        entries
            .iter()
            .filter(|entry| !entry.is_directory)
            .map(|entry| entry.path.as_str()),
    );
    remember_motion_data_count(&state, device_id, motion_data_count);

    Ok(FileListingDto {
        success: true,
        status_message: if entries.is_empty() {
            "No files found.".to_owned()
        } else {
            format!("Loaded {} file entries.", entries.len())
        },
        entries: entries.iter().map(FileEntryDto::from).collect(),
        error_detail: String::new(),
        motion_data_count,
        outcome: Some(FileListOutcome::for_entries(entries.len()).code().to_owned()),
    })
}

/// Puts a listing's motion file count on the rostered device, where status polls keep it, and
/// tells the phones.
fn remember_motion_data_count(state: &AppState, device_id: i32, count: i32) {
    state
        .device_roster
        .update(device_id, |device| device.motion_data_count = Some(count));
    if let Some(device) = state.device_roster.get(device_id) {
        crate::lan_web::device_changed(state, device_dto(state, &device));
    }
}

/// `LoadFileContentAsync` — GET_FILE, the truncation check, and the save verdict.
///
/// `device_file_size` is the listing's size for this path (`FileSystemItem.Size`). It is the
/// only thing a truncated-but-`BIN_STATUS_OK` response can be caught with, so a caller that
/// passes 0 gets an unjudged read — see `inspect_truncation`.
#[tauri::command]
pub async fn device_get_file(
    state: State<'_, AppState>,
    device_id: i32,
    path: String,
    device_file_size: i32,
) -> Result<GetFileDto, String> {
    let target = unicast_target(device_id)?;
    let mut service = live_service(&state).await?;

    let packet = encode_get_file(HOST_ID, target, &path);
    let response = service
        .send_binary_query(target, BinaryCommand::GetFile, &packet)
        .await
        .map_err(|err| note_link_error(&state, &mut service, &err))?;

    let result = firmware::evaluate_get_file_response(
        response.as_deref(),
        &path,
        i64::from(device_file_size),
    );

    // 토큰은 "온전히 읽혔다" 는 판정의 유일한 출구다. 차단된 읽기는 토큰을 발급하지 않고,
    // 예전에 발급한 토큰까지 무효화한다 — 한 번 온전히 읽었다가 다시 읽을 때 잘려서 온
    // 경우에 예전 토큰이 살아 있으면 잘린 내용으로 저장할 수 있게 된다.
    let save_token = {
        let mut tokens = guard(&state);
        if result.is_save_blocked {
            tokens.revoke(device_id, &path);
            None
        } else {
            Some(tokens.issue(device_id, &path))
        }
    };

    Ok(GetFileDto {
        success: result.success,
        path: result.path,
        content: result.content,
        received_bytes: clamp_size(result.received_bytes),
        device_file_size,
        is_truncated: result.is_truncated,
        is_save_blocked: result.is_save_blocked,
        save_block_warning: result.save_block_warning,
        status_message: result.status_message,
        error_detail: result.error_detail,
        save_token,
        outcome: Some(result.outcome.code().to_owned()),
    })
}

/// `SaveFileAsync` — the token check, CRLF normalization, request validation, then SAVE_FILE.
///
/// Nothing reaches the device until [`FileSaveGuard::authorize`] passes.
#[tauri::command]
pub async fn device_save_file(
    state: State<'_, AppState>,
    device_id: i32,
    path: String,
    content: String,
    save_token: String,
) -> Result<SaveFileDto, String> {
    let log_path = path.clone();
    let log_bytes = content.len() as u64;
    oplog::track(
        &state,
        OpActor::Desktop,
        device_save_file_inner(state.clone(), device_id, path, content, save_token),
        |r| {
            OpEntry::file(
                FileOp::Save,
                oplog::byte(device_id),
                Some(FileRef { path: &log_path, bytes: Some(log_bytes), crc32: None }),
            )
            .outcome(oplog::outcome(r, |dto| {
                oplog::failed_if(!dto.success, dto.outcome.as_deref().unwrap_or("save_failed"), &dto.error_detail)
            }))
        },
    )
    .await
}

/// [`device_save_file`]'s body, without the history entry.
pub(crate) async fn device_save_file_inner(
    state: State<'_, AppState>,
    device_id: i32,
    path: String,
    content: String,
    save_token: String,
) -> Result<SaveFileDto, String> {
    // 토큰 검사는 장치에 아무것도 보내기 전에. `MutexGuard` 는 `Send` 가 아니므로 `.await`
    // 앞에서 반드시 풀려야 한다 — 그래서 결과만 꺼내고 가드는 이 문장에서 버린다.
    let authorized = guard(&state).authorize(device_id, &path, &save_token);
    if let Err(detail) = authorized {
        return Ok(SaveFileDto::from(firmware::save_refused(&detail)));
    }

    let content_for_device = firmware::normalize_line_endings_for_device(&content);
    let validation = firmware::validate_file_request(&path, &content_for_device);
    if !validation.is_valid {
        return Ok(SaveFileDto::from(firmware::save_failure(&validation.error_message)));
    }

    let target = unicast_target(device_id)?;
    let mut service = live_service(&state).await?;

    let packet = encode_save_file(HOST_ID, target, &path, &content_for_device);
    let response = service
        .send_binary_query(target, BinaryCommand::SaveFile, &packet)
        .await
        .map_err(|err| note_link_error(&state, &mut service, &err))?;

    let result = SaveFileDto::from(firmware::evaluate_save_file_response(
        response.as_deref(),
        &path,
    ));
    if result.success && is_mt_sc_path(&path) {
        date_override::note_mt_sc_saved(&state, target);
    }
    Ok(result)
}

/// `VerifyFileAsync` — VERIFY_FILE against the editor's content.
///
/// No save token: verification only reads, and it is the one way to tell whether a blocked
/// editor's content already matches the device.
#[tauri::command]
pub async fn device_verify_file(
    state: State<'_, AppState>,
    device_id: i32,
    path: String,
    content: String,
) -> Result<VerifyFileDto, String> {
    let log_path = path.clone();
    let log_bytes = content.len() as u64;
    oplog::track(
        &state,
        OpActor::Desktop,
        device_verify_file_inner(state.clone(), device_id, path, content),
        |r| {
            OpEntry::file(
                FileOp::Verify,
                oplog::byte(device_id),
                Some(FileRef { path: &log_path, bytes: Some(log_bytes), crc32: None }),
            )
            .outcome(oplog::outcome(r, |dto| {
                oplog::failed_if(!dto.success, dto.outcome.as_deref().unwrap_or("verify_failed"), &dto.error_detail)
            }))
        },
    )
    .await
}

/// [`device_verify_file`]'s body, without the history entry.
async fn device_verify_file_inner(
    state: State<'_, AppState>,
    device_id: i32,
    path: String,
    content: String,
) -> Result<VerifyFileDto, String> {
    let content_for_device = firmware::normalize_line_endings_for_device(&content);
    let validation = firmware::validate_file_request(&path, &content_for_device);
    if !validation.is_valid {
        return Ok(VerifyFileDto::from(firmware::verify_failure(
            &validation.error_message,
        )));
    }

    let target = unicast_target(device_id)?;
    let mut service = live_service(&state).await?;

    let packet = encode_verify_file(HOST_ID, target, &path, &content_for_device);
    let response = service
        .send_binary_query(target, BinaryCommand::VerifyFile, &packet)
        .await
        .map_err(|err| note_link_error(&state, &mut service, &err))?;

    let result = firmware::evaluate_verify_file_response(response.as_deref(), &path);

    Ok(VerifyFileDto::from(result))
}

impl From<firmware::SaveFileResponseResult> for SaveFileDto {
    fn from(result: firmware::SaveFileResponseResult) -> Self {
        Self {
            success: result.success,
            status_message: result.status_message,
            error_detail: result.error_detail,
            confirmed_path: result.confirmed_path,
            outcome: Some(result.outcome.code().to_owned()),
        }
    }
}

impl From<firmware::VerifyFileResponseResult> for VerifyFileDto {
    fn from(result: firmware::VerifyFileResponseResult) -> Self {
        Self {
            success: result.success,
            matched: result.matched,
            result_message: result.result_message,
            error_detail: result.error_detail,
            outcome: Some(result.outcome.code().to_owned()),
        }
    }
}

impl From<&deserializer::FileEntry> for FileEntryDto {
    fn from(entry: &deserializer::FileEntry) -> Self {
        Self {
            is_directory: entry.is_directory,
            parent_index: entry.parent_index,
            size: i32::try_from(entry.size).unwrap_or(i32::MAX),
            name: entry.name.clone(),
            path: entry.path.clone(),
        }
    }
}

fn guard<'a>(state: &'a State<'_, AppState>) -> MutexGuard<'a, FileSaveGuard> {
    state
        .file_save_guard
        .lock()
        .expect("file save guard mutex poisoned")
}

fn clamp_size(bytes: i64) -> i32 {
    i32::try_from(bytes).unwrap_or(i32::MAX)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tauri::{test::mock_app, Manager};

    #[tokio::test]
    async fn a_listing_leaves_its_motion_count_on_the_rostered_device() {
        let dir = tempfile::tempdir().unwrap();
        let state = AppState::new(dir.path().into());
        state.serial.lock().unwrap().virtual_mode = true;
        state.device_roster.replace(vec![acc_core::Device::new(1)]);
        let mut events = state.lan_events.subscribe();
        let app = mock_app();
        app.manage(state);
        let state = app.state::<AppState>();
        let count = || state.device_roster.get(1).unwrap().motion_data_count;
        assert_eq!(count(), None);

        let listing = device_get_files(app.state(), 1).await.unwrap();

        assert!(listing.success);
        assert_eq!(count(), Some(listing.motion_data_count));
        assert!(matches!(
            events.try_recv(),
            Ok(acc_lan_web::host::HostEvent::Device(view))
                if view.motion_data_count == Some(listing.motion_data_count)
        ));
        // A later PONG carries no count and must not clear it.
        crate::commands::device::ping(&state, 1).await.unwrap();
        assert_eq!(count(), Some(listing.motion_data_count));
    }
}
