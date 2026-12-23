//! Port of `FirmwareFileTruncationCheck.cs`, `FirmwareFileRequestValidation.cs`,
//! `FirmwareFileContentFormatting.cs` and `SaveFileResponseProjection.cs`.
//!
//! **안전 로직 — 회귀 금지.** 장치는 잘린 파일 내용에도 `BIN_STATUS_OK` 를 붙여 보내므로,
//! 여기서 막지 않으면 사용자가 뒷부분이 사라진 내용을 그대로 저장해 장치의 원본을 지운다.

use crate::proto::{
    APP_CONTENT_MAX_LEN, APP_PATH_MAX_LEN, MAX_CONTENT_UTF8_BYTES, MAX_PATH_UTF8_BYTES,
    RESPONSE_HEADER_SIZE,
};
use crate::{deserializer, error_text};

// ── 파일 탭 결과 코드 ─────────────────────────────────────────────────
//
// 상태 문구(`status_message` 등)는 영어/한국어 원문 그대로 호환·로그용으로 남기고, UI 는 이
// 코드와 숫자·경로 필드로 ko/en 문장을 만든다. 와이어 형태는 `code()` 의 camelCase 문자열이며
// `app/src/routes/device-detail/FilesTab/fileOutcomeText.ts` 가 같은 목록을 읽는다.

/// GET_FILES — `device_get_files`' outcome.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FileListOutcome {
    /// The listing arrived with at least one entry.
    Ok,
    /// The listing arrived and is empty.
    Empty,
    /// No usable listing (no response / bad header / device error).
    Failed,
}

impl FileListOutcome {
    /// The listing outcome for a listing that arrived with `entry_count` entries.
    #[must_use]
    pub const fn for_entries(entry_count: usize) -> Self {
        if entry_count == 0 {
            Self::Empty
        } else {
            Self::Ok
        }
    }

    /// camelCase wire code.
    #[must_use]
    pub const fn code(self) -> &'static str {
        match self {
            Self::Ok => "ok",
            Self::Empty => "empty",
            Self::Failed => "failed",
        }
    }
}

/// GET_FILE — [`evaluate_get_file_response`]'s outcome.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FileLoadOutcome {
    /// Read intact; saving is allowed.
    Loaded,
    /// The device cut the content short; saving is blocked.
    Truncated,
    /// Nothing usable arrived; saving is blocked.
    Failed,
}

impl FileLoadOutcome {
    /// camelCase wire code.
    #[must_use]
    pub const fn code(self) -> &'static str {
        match self {
            Self::Loaded => "loaded",
            Self::Truncated => "truncated",
            Self::Failed => "failed",
        }
    }
}

/// SAVE_FILE — [`evaluate_save_file_response`] / [`save_refused`]'s outcome.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FileSaveOutcome {
    /// The device confirmed the exact path that was sent.
    Saved,
    /// Validation, transport or device failure.
    Failed,
    /// Refused before anything was sent: no intact read of this file backs the save
    /// ([`FileSaveGuard::authorize`]) — the file was truncated, unreadable or never read.
    RefusedTruncated,
}

impl FileSaveOutcome {
    /// camelCase wire code.
    #[must_use]
    pub const fn code(self) -> &'static str {
        match self {
            Self::Saved => "saved",
            Self::Failed => "failed",
            Self::RefusedTruncated => "refusedTruncated",
        }
    }
}

/// VERIFY_FILE — [`evaluate_verify_file_response`]'s outcome.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FileVerifyOutcome {
    /// Well-formed answer, content matches.
    Matched,
    /// Well-formed answer, content differs.
    Mismatched,
    /// No well-formed answer for this path (or the request was invalid).
    Failed,
}

impl FileVerifyOutcome {
    /// camelCase wire code.
    #[must_use]
    pub const fn code(self) -> &'static str {
        match self {
            Self::Matched => "matched",
            Self::Mismatched => "mismatched",
            Self::Failed => "failed",
        }
    }
}

/// `FirmwareFileTruncationCheck.TruncationResult`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TruncationResult {
    /// True when the device sent fewer bytes than the listing said the file holds.
    pub is_truncated: bool,
    /// Size GET_FILES reported.
    pub device_file_size: i64,
    /// Bytes the GET_FILE response actually carried.
    pub received_bytes: i64,
    /// Warning to show the user; empty when nothing is wrong.
    pub warning_message: String,
}

/// 장치가 CMD_GET_FILE 응답을 조용히 잘라 보냈는지 판정한다.
///
/// 펌웨어는 파일 내용을 `APP_CONTENT_MAX_LEN` 고정 버퍼로 읽고 NUL 1바이트를 뺀 만큼만 실어
/// 보내면서도 `BIN_STATUS_OK` 를 반환한다. 잘렸다는 신호가 응답 어디에도 없으므로, 파일
/// 목록(CMD_GET_FILES)이 알려준 크기와 비교하는 방법뿐이다.
///
/// * `device_file_size` — CMD_GET_FILES 가 보고한 장치상의 파일 크기. 0 이하면 판정하지 않는다.
/// * `received_bytes` — 응답에 실제로 실려 온 content 바이트 수. 반드시 와이어의 `content_len`
///   값을 쓴다 (`GetFileResponse::content_byte_length`) — 디코딩된 문자열을 다시 UTF-8 로
///   인코딩한 길이는 멀티바이트 문자가 중간에서 잘렸을 때 U+FFFD 치환 때문에 늘어나서 절단을
///   놓친다.
pub fn inspect_truncation(device_file_size: i64, received_bytes: i64) -> TruncationResult {
    // size 0 은 "빈 파일"과 "크기를 보고하지 않는 펌웨어"를 구분할 수 없어 판정 대상에서 뺀다.
    if device_file_size <= 0 || received_bytes >= device_file_size {
        return TruncationResult {
            is_truncated: false,
            device_file_size,
            received_bytes,
            warning_message: String::new(),
        };
    }

    // 메시지에 앱 쪽 한계 상수를 인용하면 안 된다. 그 값은 이 앱이 기대하는 펌웨어 버전의
    // 한계일 뿐, 눈앞의 장치가 실제로 어디서 잘랐는지가 아니다. 앱만 먼저 업데이트된
    // 상태에서는 "한계 2047바이트" 라고 쓰면서 1120바이트 파일을 막는 자기모순이 된다.
    // 실제로 관측한 두 숫자만 말한다.
    TruncationResult {
        is_truncated: true,
        device_file_size,
        received_bytes,
        // UI 문구는 `outcome`(truncated) + 두 숫자로 프런트엔드가 만든다. 이 영어 문장은 로그·호환용.
        warning_message: format!(
            "The device sent a truncated file: received {received_bytes} of {device_file_size} bytes. \
             Saving is blocked because it would erase the missing end of the file on the device."
        ),
    }
}

/// 내용을 읽어내지 못했을 때 저장을 막으며 남기는 경고 (영어, 로그·호환용 — UI 는 `outcome`
/// `failed` 로 ko/en 문구를 만든다).
///
/// **안전 로직 — 회귀 금지.** 읽기가 실패하면 장치의 원본이 무엇인지 알 수 없다. 이 상태에서
/// 저장을 허용하면 편집기에 남아 있던(혹은 비어 있는) 내용이 원본을 덮어쓴다.
pub const READ_FAILURE_SAVE_BLOCK_WARNING: &str =
    "The file content could not be read, so its integrity cannot be confirmed. Saving is blocked.";

/// `LoadFileContentAsync` 의 응답 처리 결과 — 편집기에 그대로 적용할 수 있는 형태.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GetFileResult {
    /// True when the content below can be trusted as what the device holds.
    pub success: bool,
    /// Path the device echoed back; empty on failure.
    pub path: String,
    /// Decoded content for the editor. Shown even when truncated — the user should see what
    /// arrived — but [`Self::is_save_blocked`] then forbids writing it back.
    pub content: String,
    /// Wire `content_len`, the only length the truncation check may use.
    pub received_bytes: i64,
    /// Size GET_FILES reported for this path, echoed back for the UI.
    pub device_file_size: i64,
    /// True when the device cut the content short.
    pub is_truncated: bool,
    /// True when saving must be refused — truncated *or* unreadable.
    pub is_save_blocked: bool,
    /// Warning to show next to the blocked editor; empty when nothing is wrong.
    pub save_block_warning: String,
    /// `FilesStatusMessage`.
    pub status_message: String,
    /// Failure detail for `RegisterLoadError("Files", …)`; empty on success.
    pub error_detail: String,
    /// Structured verdict for the UI.
    pub outcome: FileLoadOutcome,
}

/// `LoadFileContentAsync` 의 응답 처리 — 저장 차단 여부까지 정해서 돌려준다.
///
/// **안전 로직 — 회귀 금지.** 절단 판정의 입력은 여기서 고른다. 반드시 와이어의 `content_len`
/// ([`deserializer::GetFileResponse::content_byte_length`]) 을 쓴다 — `content` 를 다시 UTF-8 로
/// 인코딩한 길이는 멀티바이트 문자가 중간에서 잘렸을 때 U+FFFD 치환 때문에 오히려 늘어나서
/// 절단을 놓친다. 프런트엔드가 길이를 다시 재서 판정할 여지를 남기지 않으려고 판정 자체를
/// 이 안에 두었다.
///
/// 읽기에 실패하면(무응답 / 헤더 불량 / 오류 상태) 내용이 온전한지 확인할 방법이 없으므로
/// 그 자체로 저장을 막는다. `requested_path` 는 상태 문구에만 쓴다 — 응답이 echo 한 경로는
/// C# 과 마찬가지로 내용 판정에 쓰지 않는다 (명령·장치 단위 상관 키와 게이트가 응답을
/// 묶어 준다).
pub fn evaluate_get_file_response(
    response_bytes: Option<&[u8]>,
    requested_path: &str,
    device_file_size: i64,
) -> GetFileResult {
    let payload = match try_ok_payload(response_bytes) {
        Ok(payload) => payload,
        Err(detail) => {
            return GetFileResult {
                success: false,
                path: String::new(),
                content: String::new(),
                received_bytes: 0,
                device_file_size,
                is_truncated: false,
                is_save_blocked: true,
                save_block_warning: READ_FAILURE_SAVE_BLOCK_WARNING.to_owned(),
                status_message: format!("Failed to load file content: {detail}"),
                error_detail: detail,
                outcome: FileLoadOutcome::Failed,
            };
        }
    };

    let response = deserializer::parse_get_file_response(&payload);
    let truncation = inspect_truncation(device_file_size, response.content_byte_length as i64);

    GetFileResult {
        success: true,
        path: response.path,
        content: response.content,
        received_bytes: truncation.received_bytes,
        device_file_size: truncation.device_file_size,
        is_truncated: truncation.is_truncated,
        is_save_blocked: truncation.is_truncated,
        save_block_warning: truncation.warning_message,
        status_message: format!("Loaded file: {requested_path}"),
        error_detail: String::new(),
        outcome: if truncation.is_truncated {
            FileLoadOutcome::Truncated
        } else {
            FileLoadOutcome::Loaded
        },
    }
}

/// `FirmwareFileRequestValidation.ValidationResult`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ValidationResult {
    /// True when the request fits the device buffers.
    pub is_valid: bool,
    /// Why it was rejected; empty when valid.
    pub error_message: String,
}

/// `Validate` — refuses a path or content that would not fit the firmware's fixed buffers.
pub fn validate_file_request(path: &str, content: &str) -> ValidationResult {
    if path.len() >= APP_PATH_MAX_LEN {
        return ValidationResult {
            is_valid: false,
            error_message: format!(
                "file path exceeds firmware limit ({MAX_PATH_UTF8_BYTES} UTF-8 bytes)."
            ),
        };
    }

    if content.len() >= APP_CONTENT_MAX_LEN {
        // "firmware limit" 이라고 단정하지 않는다 — 구 펌웨어(512B)가 붙어 있으면 실제 한계는
        // 이보다 낮다. 이건 이 앱이 보내기로 한 상한이다.
        return ValidationResult {
            is_valid: false,
            error_message: format!(
                "file content exceeds the supported limit ({MAX_CONTENT_UTF8_BYTES} UTF-8 bytes)."
            ),
        };
    }

    ValidationResult {
        is_valid: true,
        error_message: String::new(),
    }
}

/// `NormalizeLineEndingsForDevice` — every line ending becomes CRLF, which is what the device
/// writes and what VERIFY_FILE compares against.
pub fn normalize_line_endings_for_device(content: &str) -> String {
    content
        .replace("\r\n", "\n")
        .replace('\r', "\n")
        .replace('\n', "\r\n")
}

/// `SaveFileResponseProjection.SaveFileResponseResult`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SaveFileResponseResult {
    /// True only when the device echoed back exactly the path that was sent.
    pub success: bool,
    /// Status line for the UI.
    pub status_message: String,
    /// Failure detail; empty on success.
    pub error_detail: String,
    /// Path the device confirmed; empty on failure.
    pub confirmed_path: String,
    /// Structured verdict for the UI.
    pub outcome: FileSaveOutcome,
}

/// `DeviceDetailViewModel.TryGetOkPayload` — the payload of a successful response, or the
/// message to show the user.
///
/// 응답의 `cmd` 는 확인하지 않는다 — C# 과 같고, 어느 명령의 응답인지는 이미 상관 키가
/// 맞춰 놓았다.
///
/// **읽기 실패는 저장을 막는 입력이다.** `Err` 가 나오면 내용이 온전한지 알 수 없으므로
/// 호출자는 저장을 차단해야 한다 (`device_get_file` → 프런트엔드의 `isFileSaveBlocked`).
pub fn try_ok_payload(response_bytes: Option<&[u8]>) -> Result<Vec<u8>, String> {
    let Some(response_bytes) = response_bytes else {
        return Err("No response from device.".to_owned());
    };

    let Some(header) = deserializer::try_parse_response_header(response_bytes) else {
        return Err("Invalid response header.".to_owned());
    };

    let payload_start = RESPONSE_HEADER_SIZE;
    let payload_len = usize::from(header.payload_len);
    if response_bytes.len() < payload_start + payload_len {
        return Err("Incomplete response payload.".to_owned());
    }

    if let Some(refused_cmd) = deserializer::parse_unsupported_response(response_bytes) {
        return Err(error_text::unsupported_command(refused_cmd));
    }

    let payload = &response_bytes[payload_start..payload_start + payload_len];
    if header.is_ok() {
        return Ok(payload.to_vec());
    }

    if payload.is_empty() {
        let status_label = header.status_label();
        let command_label = header.command_label();
        return Err(format!(
            "Device returned {status_label} for {command_label}."
        ));
    }

    let (code, message) = deserializer::parse_error_response(payload);
    Err(if message.trim().is_empty() {
        error_text::describe(code, header.cmd)
    } else {
        message
    })
}

/// `Evaluate` — turns a raw SAVE_FILE response into a UI verdict.
///
/// A path that does not match byte-for-byte is treated as a failure: the device may have
/// written somewhere else, and reporting success would hide that.
pub fn evaluate_save_file_response(
    response_bytes: Option<&[u8]>,
    expected_path: &str,
) -> SaveFileResponseResult {
    let payload = match try_ok_payload(response_bytes) {
        Ok(payload) => payload,
        Err(detail) => return save_failure(&detail),
    };

    let confirmed_path = deserializer::parse_save_file_response(&payload);
    if confirmed_path != expected_path {
        return save_failure("invalid device response.");
    }

    SaveFileResponseResult {
        success: true,
        status_message: format!("Saved file: {confirmed_path}"),
        error_detail: String::new(),
        confirmed_path,
        outcome: FileSaveOutcome::Saved,
    }
}

/// A save that failed (validation, transport or device) — `FilesStatusMessage = $"Failed to
/// save file: {…}"`.
#[must_use]
pub fn save_failure(detail: &str) -> SaveFileResponseResult {
    SaveFileResponseResult {
        success: false,
        status_message: format!("Failed to save file: {detail}"),
        error_detail: detail.to_owned(),
        confirmed_path: String::new(),
        outcome: FileSaveOutcome::Failed,
    }
}

/// A save [`FileSaveGuard::authorize`] refused — nothing was sent to the device.
#[must_use]
pub fn save_refused(detail: &str) -> SaveFileResponseResult {
    SaveFileResponseResult {
        outcome: FileSaveOutcome::RefusedTruncated,
        ..save_failure(detail)
    }
}

/// `DeviceDetailViewModel.VerifyFileAsync`'s response half.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VerifyFileResponseResult {
    /// True when the device answered with a well-formed VERIFY_FILE response for this path.
    /// Says nothing about whether the content matched — read [`Self::matched`] for that.
    pub success: bool,
    /// The device's match flag; always false when [`Self::success`] is false.
    pub matched: bool,
    /// `VerificationResult` — the line the verification dialog shows.
    pub result_message: String,
    /// Failure detail; empty when [`Self::success`] is true.
    pub error_detail: String,
    /// Structured verdict for the UI.
    pub outcome: FileVerifyOutcome,
}

/// `VerifyFileAsync`'s response handling — the match flag, but only once the response is
/// confirmed to be a well-formed VERIFY_FILE answer for the path that was sent.
///
/// The path check matters as much as it does for SAVE_FILE: a response that confirms a
/// different path tells us nothing about the file the user is looking at, and
/// [`deserializer::parse_verify_file_response`] on its own would still hand back a flag.
///
/// C# only surfaced a status line / load error for the `TryGetOkPayload` failures and left the
/// malformed-response cases to the dialog alone; here every failure carries `error_detail` so
/// the caller can report all of them the same way.
pub fn evaluate_verify_file_response(
    response_bytes: Option<&[u8]>,
    expected_path: &str,
) -> VerifyFileResponseResult {
    let payload = match try_ok_payload(response_bytes) {
        Ok(payload) => payload,
        Err(detail) => return verify_failure(&detail),
    };

    // `path_len(2) + 최소 0바이트 경로 + 일치 플래그(1)` 보다 짧으면 읽을 것이 없다.
    if payload.len() < 3 {
        return verify_failure("invalid device response.");
    }

    // 마지막 1바이트(일치 플래그)를 떼고 경로만 읽는다 — C# `payload[..^1]`.
    let confirmed_path = deserializer::parse_save_file_response(&payload[..payload.len() - 1]);
    if confirmed_path != expected_path {
        return verify_failure("invalid device response.");
    }

    let matched = deserializer::parse_verify_file_response(&payload);
    VerifyFileResponseResult {
        success: true,
        matched,
        result_message: if matched {
            "Content Matches Device".to_owned()
        } else {
            "Content Mismatch".to_owned()
        },
        error_detail: String::new(),
        outcome: if matched {
            FileVerifyOutcome::Matched
        } else {
            FileVerifyOutcome::Mismatched
        },
    }
}

/// A verification that produced no verdict (invalid request, transport or device failure).
#[must_use]
pub fn verify_failure(detail: &str) -> VerifyFileResponseResult {
    VerifyFileResponseResult {
        success: false,
        matched: false,
        result_message: format!("Verification failed: {detail}"),
        error_detail: detail.to_owned(),
        outcome: FileVerifyOutcome::Failed,
    }
}

// ── GET_FILES 목록에서 뽑아내는 요약 ──────────────────────────────────

/// `MotionFileSummary.CountMotionDataFiles` — `Media/MT_*.CSV` 의 개수.
///
/// 디렉터리 항목은 호출자가 걸러서 넘긴다 (C# `entries.Where(e => !e.IsDirectory)`).
pub fn count_motion_data_files<'a>(paths: impl IntoIterator<Item = &'a str>) -> i32 {
    let mut count = 0;

    for path in paths {
        if path.trim().is_empty() {
            continue;
        }

        let normalized = path.replace('\\', "/");
        if !normalized.to_ascii_lowercase().starts_with("media/") {
            continue;
        }

        let file_name = match normalized.rfind('/') {
            Some(slash) => &normalized[slash + 1..],
            None => normalized.as_str(),
        };
        let lowered = file_name.to_ascii_lowercase();
        if lowered.starts_with("mt_") && lowered.ends_with(".csv") {
            count += 1;
        }
    }

    count
}

// ── 저장 허가 토큰 ────────────────────────────────────────────────────

/// 이 세션에서 **온전히 읽힌** 파일만 저장을 허가하는 토큰 발급소.
///
/// **안전 로직 — 회귀 금지** (migration-plan R2). C# 은 `IsFileSaveBlocked` 라는 뷰모델
/// 플래그 하나로만 막아서, 프런트엔드의 실수 하나면 우회된다. 실제로 C# 에는 구멍이 있다:
/// 응답을 기다리는 동안 선택을 바꾸면 `SelectedFile.Path` 는 새 파일인데 `FileContent` 는
/// 이전 파일의 것이고 `IsFileSaveBlocked` 는 그대로 `false` 라, 저장이 새 파일을 이전 파일의
/// 내용으로 덮어쓴다.
///
/// 그래서 판정을 백엔드로 내렸다. 토큰은 [`Self::issue`] 로만 나오고, 그 호출은
/// `device_get_file` 이 절단도 읽기 실패도 아니라고 확인한 경로에만 있다. 토큰 없이 들어온
/// 저장은 [`Self::authorize`] 가 거부하므로, UI 가 어떤 상태를 들고 있든 "읽어본 적 없는
/// 파일" 과 "잘려서 읽힌 파일" 은 저장할 수 없다.
#[derive(Debug, Default)]
pub struct FileSaveGuard {
    tokens: std::collections::HashMap<(i32, String), String>,
    issued: u64,
}

/// [`FileSaveGuard::authorize`] 가 거부할 때의 사유 (영어, 로그·호환용 — UI 는 `outcome`
/// `refusedTruncated` 로 ko/en 문구를 만든다).
pub const SAVE_NOT_AUTHORIZED: &str =
    "Save refused: this file has no intact read on record. Reload the file, then save.";

impl FileSaveGuard {
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// 온전히 읽혔음을 기록하고, 저장할 때 제시해야 하는 토큰을 돌려준다.
    ///
    /// 같은 경로를 다시 읽으면 토큰이 새로 발급되고 이전 토큰은 더 이상 통하지 않는다 —
    /// 저장은 항상 가장 최근에 읽어낸 내용을 근거로만 허가된다.
    pub fn issue(&mut self, device_id: i32, path: &str) -> String {
        self.issued += 1;
        let token = format!("{device_id}:{}:{}", self.issued, path.len());
        self.tokens
            .insert((device_id, path.to_owned()), token.clone());
        token
    }

    /// 읽기가 실패했거나 잘렸을 때 — 이전에 발급한 토큰을 무효화한다.
    ///
    /// 한 번 온전히 읽었다가 다시 읽을 때 잘려서 온 경우, 예전 토큰이 살아 있으면 잘린
    /// 내용으로 저장할 수 있게 된다.
    pub fn revoke(&mut self, device_id: i32, path: &str) {
        self.tokens.remove(&(device_id, path.to_owned()));
    }

    /// 파일 목록을 새로 받았을 때 — 그 장치의 토큰을 모두 버린다.
    ///
    /// 목록이 바뀌면 파일 크기도 바뀌었을 수 있고, 절단 판정의 기준이 그 크기다.
    pub fn revoke_device(&mut self, device_id: i32) {
        self.tokens.retain(|(id, _), _| *id != device_id);
    }

    /// 저장을 허가할지 판정한다. `Err` 면 호출자는 장치에 아무것도 보내지 않아야 한다.
    pub fn authorize(&self, device_id: i32, path: &str, token: &str) -> Result<(), String> {
        let issued = self.tokens.get(&(device_id, path.to_owned()));
        if issued.is_some_and(|issued| issued == token) {
            Ok(())
        } else {
            Err(SAVE_NOT_AUTHORIZED.to_owned())
        }
    }
}
