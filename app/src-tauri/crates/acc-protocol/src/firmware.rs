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
        warning_message: format!("장치가 파일을 잘라서 보냈습니다. {device_file_size}바이트 중 {received_bytes}바이트만 수신했습니다. 저장하면 수신하지 못한 뒷부분이 장치에서 사라지므로 저장을 막았습니다."),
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
}

/// `Evaluate` — turns a raw SAVE_FILE response into a UI verdict.
///
/// A path that does not match byte-for-byte is treated as a failure: the device may have
/// written somewhere else, and reporting success would hide that.
pub fn evaluate_save_file_response(
    response_bytes: Option<&[u8]>,
    expected_path: &str,
) -> SaveFileResponseResult {
    let Some(response_bytes) = response_bytes else {
        return failure("No response from device.");
    };

    let Some(header) = deserializer::try_parse_response_header(response_bytes) else {
        return failure("Invalid response header.");
    };

    let payload_start = RESPONSE_HEADER_SIZE;
    let payload_len = usize::from(header.payload_len);
    if response_bytes.len() < payload_start + payload_len {
        return failure("Incomplete response payload.");
    }

    let payload = &response_bytes[payload_start..payload_start + payload_len];
    if !header.is_ok() {
        let status_label = header.status_label();
        let command_label = header.command_label();
        let mut error = format!("Device returned {status_label} for {command_label}.");
        if !payload.is_empty() {
            let (code, message) = deserializer::parse_error_response(payload);
            error = if message.trim().is_empty() {
                error_text::describe(code, header.cmd)
            } else {
                message
            };
        }

        return failure(&error);
    }

    let confirmed_path = deserializer::parse_save_file_response(payload);
    if confirmed_path != expected_path {
        return failure("invalid device response.");
    }

    SaveFileResponseResult {
        success: true,
        status_message: format!("Saved file: {confirmed_path}"),
        error_detail: String::new(),
        confirmed_path,
    }
}

fn failure(detail: &str) -> SaveFileResponseResult {
    SaveFileResponseResult {
        success: false,
        status_message: format!("Failed to save file: {detail}"),
        error_detail: detail.to_owned(),
        confirmed_path: String::new(),
    }
}
