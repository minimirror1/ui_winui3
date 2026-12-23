//! Port of `legacy-winui/.../Core/Protocol/BinaryDeserializer.cs`.
//!
//! STM32 → PC 방향 응답 디코딩. 부분/절단 응답을 던지지 않고 흘려보내는 C# 동작을 유지한다 —
//! 장치는 잘린 프레임에도 `BIN_STATUS_OK` 를 붙여 보내므로 파서가 관대해야 한다.

use crate::device_version::{
    DeviceKind, DeviceVersion, VersionQuad, DEVICE_VERSION_PAYLOAD_SIZE,
};
use crate::error::ProtocolError;
use crate::motion::READ_CHUNK_FLAG_EOF;
use crate::motors::MotorStatePatch;
use crate::operating_hours::{
    decode_day_of_week, OperatingHoursDay, OperatingHoursDeviceSchedule,
};
use crate::proto::{
    BinaryCommand, BinaryErrorCode, PongStatus, PowerStatus, RequestHeader, ResponseHeader,
    OPERATING_HOURS_PAYLOAD_SIZE, PONG_PAYLOAD_SIZE, REQUEST_HEADER_SIZE, RESPONSE_HEADER_SIZE,
    UNSUPPORTED_PAYLOAD_SIZE,
};
use crate::wire::{read_i16_le, read_u16_le, read_u32_le};

// ── 응답 헤더 파싱 ────────────────────────────────────────────────────

/// `TryParseResponseHeader`.
pub fn try_parse_response_header(data: &[u8]) -> Option<ResponseHeader> {
    if data.len() < RESPONSE_HEADER_SIZE {
        return None;
    }

    Some(ResponseHeader {
        src_id: data[0],
        tar_id: data[1],
        cmd: data[2],
        status: data[3],
        payload_len: read_u16_le(&data[4..]),
    })
}

// ── 요청 헤더 파싱 (가상 장치용) ───────────────────────────────────────

/// `TryParseRequestHeader`.
pub fn try_parse_request_header(data: &[u8]) -> Option<RequestHeader> {
    if data.len() < REQUEST_HEADER_SIZE {
        return None;
    }

    Some(RequestHeader {
        src_id: data[0],
        tar_id: data[1],
        cmd: data[2],
        payload_len: read_u16_le(&data[3..]),
    })
}

// ── §4.1 PONG 응답 ────────────────────────────────────────────────────

/// `TryParsePongResponse`. The two trailing bytes (power, error) are optional.
pub fn try_parse_pong_response(payload: &[u8]) -> Option<PongStatus> {
    if payload.len() != PONG_PAYLOAD_SIZE
        && payload.len() != PONG_PAYLOAD_SIZE + 1
        && payload.len() != PONG_PAYLOAD_SIZE + 2
    {
        return None;
    }

    Some(PongStatus {
        state: payload[0],
        init_state: payload[1],
        current_ms: read_u32_le(&payload[2..]),
        total_ms: read_u32_le(&payload[6..]),
        power_status: decode_power_status(payload),
        has_error: decode_error_status(payload),
    })
}

/// `ParsePongResponse` — the throwing overload.
pub fn parse_pong_response(payload: &[u8]) -> Result<PongStatus, ProtocolError> {
    try_parse_pong_response(payload).ok_or(ProtocolError::InvalidPongPayload)
}

/// `DecodePowerStatus` — absent byte means OFF, and only `0x01` means ON.
fn decode_power_status(payload: &[u8]) -> PowerStatus {
    if payload.len() <= PONG_PAYLOAD_SIZE {
        return PowerStatus::Off;
    }

    if payload[PONG_PAYLOAD_SIZE] == 0x01 {
        PowerStatus::On
    } else {
        PowerStatus::Off
    }
}

/// `DecodeErrorStatus` — any non-zero byte after the power byte means "errored".
fn decode_error_status(payload: &[u8]) -> bool {
    let offset = PONG_PAYLOAD_SIZE + 1;
    payload.len() > offset && payload[offset] != 0x00
}

// ── 0x07 CMD_GET_VERSION 응답 ─────────────────────────────────────────

/// `CMD_GET_VERSION` 응답 — 펌웨어 버전, 통신 라이브러리 버전, 장치 종류.
///
/// 길이는 정확히 [`DEVICE_VERSION_PAYLOAD_SIZE`] 여야 한다. 짧거나 긴 응답은 다른 형식이므로
/// 앞부분만 읽어 버전을 꾸며 내지 않고 오류로 돌려준다. 모르는 장치 종류 바이트는 오류가
/// 아니다([`DeviceKind::Unknown`]). See docs/device-version.md §3.
pub fn parse_get_version_response(payload: &[u8]) -> Result<DeviceVersion, ProtocolError> {
    let payload: &[u8; DEVICE_VERSION_PAYLOAD_SIZE] =
        payload
            .try_into()
            .map_err(|_| ProtocolError::InvalidVersionPayload {
                expected: DEVICE_VERSION_PAYLOAD_SIZE,
                actual: payload.len(),
            })?;

    Ok(DeviceVersion {
        firmware: VersionQuad::new(payload[0], payload[1], payload[2], payload[3]),
        comm_lib: VersionQuad::new(payload[4], payload[5], payload[6], payload[7]),
        device_kind: DeviceKind::from_u8(payload[8]),
    })
}

// ── 0xFD CMD_UNSUPPORTED 응답 ─────────────────────────────────────────

/// 장치가 "지원하지 않는 CMD" 로 거절한 opcode. **응답 프레임 전체**를 받는다.
///
/// `CMD_UNSUPPORTED` 가 아니거나 payload 가 정확히 1바이트가 아니면 `None`. status 는 보지
/// 않는다 — 명령 바이트만으로 뜻이 정해진다.
pub fn parse_unsupported_response(frame: &[u8]) -> Option<u8> {
    let header = try_parse_response_header(frame)?;
    let payload = &frame[RESPONSE_HEADER_SIZE..];
    (header.cmd == BinaryCommand::Unsupported.as_u8()
        && usize::from(header.payload_len) == UNSUPPORTED_PAYLOAD_SIZE
        && payload.len() == UNSUPPORTED_PAYLOAD_SIZE)
        .then(|| payload[0])
}

// ── §4.5 GET_MOTOR_STATE 응답 ─────────────────────────────────────────

/// `ParseMotorStateResponse` — partial responses are kept, not rejected.
pub fn parse_motor_state_response(payload: &[u8]) -> Vec<MotorStatePatch> {
    const ENTRY_SIZE: usize = 6;

    let mut result = Vec::new();
    if payload.is_empty() {
        return result;
    }

    let motor_count = usize::from(payload[0]);
    let mut offset = 1usize;

    for _ in 0..motor_count {
        if offset + ENTRY_SIZE > payload.len() {
            break;
        }

        result.push(MotorStatePatch {
            id: i32::from(payload[offset]),
            position: Some(f64::from(read_u16_le(&payload[offset + 1..]))),
            velocity: Some(f64::from(read_u16_le(&payload[offset + 3..])) / 100.0),
            status: Some(decode_motor_status(payload[offset + 5]).to_owned()),
            ..MotorStatePatch::default()
        });
        offset += ENTRY_SIZE;
    }

    result
}

// ── §4.4 GET_MOTORS 응답 ──────────────────────────────────────────────

/// `ParseGetMotorsResponse` — the full 17-byte-per-motor snapshot.
pub fn parse_get_motors_response(payload: &[u8]) -> Vec<MotorStatePatch> {
    const ENTRY_SIZE: usize = 17;

    let mut result = Vec::new();
    if payload.is_empty() {
        return result;
    }

    let motor_count = usize::from(payload[0]);
    let mut offset = 1usize;

    for _ in 0..motor_count {
        if offset + ENTRY_SIZE > payload.len() {
            break;
        }

        result.push(MotorStatePatch {
            id: i32::from(payload[offset]),
            group_id: Some(i32::from(payload[offset + 1])),
            sub_id: Some(i32::from(payload[offset + 2])),
            motor_type: Some(decode_motor_type(payload[offset + 3]).to_owned()),
            status: Some(decode_motor_status(payload[offset + 4]).to_owned()),
            position: Some(f64::from(read_u16_le(&payload[offset + 5..]))),
            velocity: Some(f64::from(read_u16_le(&payload[offset + 7..])) / 100.0),
            min_angle: Some(f64::from(read_i16_le(&payload[offset + 9..])) / 10.0),
            max_angle: Some(f64::from(read_i16_le(&payload[offset + 11..])) / 10.0),
            min_raw: Some(f64::from(read_u16_le(&payload[offset + 13..]))),
            max_raw: Some(f64::from(read_u16_le(&payload[offset + 15..]))),
        });
        offset += ENTRY_SIZE;
    }

    result
}

// ── §4.6 GET_FILES 응답 ───────────────────────────────────────────────

/// One entry of a GET_FILES listing.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FileEntry {
    /// `flags & 0x01`.
    pub is_directory: bool,
    /// Index of the containing directory in the same listing; negative for a root entry.
    pub parent_index: i32,
    /// Size the device reports, bytes.
    pub size: u64,
    /// Leaf name.
    pub name: String,
    /// Full device path.
    pub path: String,
}

/// `ParseGetFilesResponse` — stops at the first entry the buffer cannot hold in full.
pub fn parse_get_files_response(payload: &[u8]) -> Vec<FileEntry> {
    let mut result = Vec::new();
    if payload.len() < 2 {
        return result;
    }

    let entry_count = read_u16_le(payload);
    let mut offset = 2usize;

    for _ in 0..entry_count {
        // C# guards with `offset < payload.Length` as well, which this subsumes.
        if offset + 8 > payload.len() {
            break;
        }

        let flags = payload[offset];
        let is_directory = (flags & 0x01) != 0;
        let parent_index = i32::from(read_i16_le(&payload[offset + 1..]));
        let size = u64::from(read_u32_le(&payload[offset + 3..]));
        let name_len = usize::from(payload[offset + 7]);
        offset += 8;

        if offset + name_len > payload.len() {
            break;
        }
        let name = decode_utf8(&payload[offset..offset + name_len]);
        offset += name_len;

        if offset + 2 > payload.len() {
            break;
        }
        let path_len = usize::from(read_u16_le(&payload[offset..]));
        offset += 2;

        if offset + path_len > payload.len() {
            break;
        }
        let path = decode_utf8(&payload[offset..offset + path_len]);
        offset += path_len;

        result.push(FileEntry {
            is_directory,
            parent_index,
            size,
            name,
            path,
        });
    }

    result
}

// ── §4.7 GET_FILE 응답 ────────────────────────────────────────────────

/// `ParseGetFileResponse` result.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct GetFileResponse {
    /// Path the device echoed back.
    pub path: String,
    /// File content, invalid UTF-8 replaced with U+FFFD as `Encoding.UTF8.GetString` does.
    pub content: String,
    /// 와이어에 실려 온 content 바이트 수. 절단 판정에는 이 값을 쓴다 — `content` 를 다시
    /// UTF-8 로 인코딩한 길이는 멀티바이트 문자가 잘렸을 때 U+FFFD 치환 때문에 늘어난다.
    pub content_byte_length: usize,
}

/// `ParseGetFileResponse` — a short buffer yields empty fields and a zero length, never an error.
pub fn parse_get_file_response(payload: &[u8]) -> GetFileResponse {
    if payload.len() < 2 {
        return GetFileResponse::default();
    }

    let path_len = usize::from(read_u16_le(payload));
    if payload.len() < 2 + path_len + 2 {
        return GetFileResponse::default();
    }

    let path = decode_utf8(&payload[2..2 + path_len]);
    let content_offset = 2 + path_len;
    let content_len = usize::from(read_u16_le(&payload[content_offset..]));
    if payload.len() < content_offset + 2 + content_len {
        return GetFileResponse {
            path,
            ..GetFileResponse::default()
        };
    }

    let content_start = content_offset + 2;
    GetFileResponse {
        path,
        content: decode_utf8(&payload[content_start..content_start + content_len]),
        content_byte_length: content_len,
    }
}

// ── §4.8 SAVE_FILE 응답 ───────────────────────────────────────────────

/// `ParseSaveFileResponse` — the path the device confirmed, or `""`.
pub fn parse_save_file_response(payload: &[u8]) -> String {
    if payload.len() < 2 {
        return String::new();
    }

    let path_len = usize::from(read_u16_le(payload));
    if payload.len() < 2 + path_len {
        return String::new();
    }

    decode_utf8(&payload[2..2 + path_len])
}

// ── §4.9 VERIFY_FILE 응답 ─────────────────────────────────────────────

/// `ParseVerifyFileResponse` — the trailing match flag, and `false` for anything malformed.
///
/// 길이가 `path_len + 3` 과 정확히 같아야 한다. 느슨하게 보면 경로 바이트를 플래그로 읽어
/// "일치함" 으로 오판할 수 있다.
pub fn parse_verify_file_response(payload: &[u8]) -> bool {
    if payload.len() < 3 {
        return false;
    }

    let path_len = usize::from(read_u16_le(payload));
    let match_offset = 2 + path_len;
    if payload.len() != match_offset + 1 {
        return false;
    }

    payload[match_offset] != 0
}

// ── §0x24-0x28 motion 파일 청크 응답 — 엄격 파싱 ─────────────────────────
//
// 위의 `0x20`-`0x23` 디코더들은 관대하다: 잘린 payload 를 오류로 만들지 않고 빈 필드로
// 흘려보낸다. 장치가 잘린 프레임에도 `BIN_STATUS_OK` 를 붙여 보내기 때문에 생긴 의도적인
// 선택이고, 그 경로에서는 그대로 유지된다.
//
// 이 다섯 디코더는 반대로 엄격하다 (`Option` 반환, 길이가 어긋나면 `None`). 이 경로에서는
// 관대함이 데이터 손상이 되기 때문이다 — 잘린 청크 응답을 "빈 청크" 로 읽으면 조립된 파일에
// 소리 없이 구멍이 생긴다. 엄격한 파싱이 1차 방어선이고, 전구간 CRC32(§2.1)가 2차 방어선이다.
// See docs/motion-file-transfer.md §5.

/// Decoded §0x24 response.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ReadFileChunk {
    /// Offset the chunk started at (echoes the request).
    pub offset: u32,
    /// Raw bytes; may contain NUL.
    pub data: Vec<u8>,
    /// `flags` bit0 — this chunk ends the file.
    pub end_of_file: bool,
}

/// Strict: requires `len >= 7` and `len == 4 + 2 + data_len + 1`, i.e. no trailing or missing
/// bytes either way.
pub fn parse_read_file_chunk_response(payload: &[u8]) -> Option<ReadFileChunk> {
    if payload.len() < 7 {
        return None;
    }

    let offset = read_u32_le(payload);
    let data_len = usize::from(read_u16_le(&payload[4..]));
    if payload.len() != 4 + 2 + data_len + 1 {
        return None;
    }

    let data_start = 6;
    let data = payload[data_start..data_start + data_len].to_vec();
    let flags = payload[data_start + data_len];
    Some(ReadFileChunk {
        offset,
        data,
        end_of_file: (flags & READ_CHUNK_FLAG_EOF) != 0,
    })
}

/// Decoded §0x25 response.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FileCrc32 {
    /// Path the device echoed back.
    pub path: String,
    /// ISO-HDLC CRC32 of the stored raw bytes.
    pub crc32: u32,
}

/// Strict: requires `len >= 6` and `len == 2 + path_len + 4`.
pub fn parse_file_crc32_response(payload: &[u8]) -> Option<FileCrc32> {
    if payload.len() < 6 {
        return None;
    }

    let path_len = usize::from(read_u16_le(payload));
    if payload.len() != 2 + path_len + 4 {
        return None;
    }

    let path = decode_utf8(&payload[2..2 + path_len]);
    let crc32 = read_u32_le(&payload[2 + path_len..]);
    Some(FileCrc32 { path, crc32 })
}

/// §0x26 response — the path the device echoed.
///
/// Strict: requires `len >= 2` and `len == 2 + path_len`.
pub fn parse_write_file_begin_response(payload: &[u8]) -> Option<String> {
    if payload.len() < 2 {
        return None;
    }

    let path_len = usize::from(read_u16_le(payload));
    if payload.len() != 2 + path_len {
        return None;
    }

    Some(decode_utf8(&payload[2..2 + path_len]))
}

/// Decoded §0x27 response.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WriteFileChunkAck {
    /// Path the device echoed back.
    pub path: String,
    /// Offset the device accepted (echoes the request).
    pub offset: u32,
}

/// Strict: requires `len >= 6` and `len == 2 + path_len + 4`.
pub fn parse_write_file_chunk_response(payload: &[u8]) -> Option<WriteFileChunkAck> {
    if payload.len() < 6 {
        return None;
    }

    let path_len = usize::from(read_u16_le(payload));
    if payload.len() != 2 + path_len + 4 {
        return None;
    }

    let path = decode_utf8(&payload[2..2 + path_len]);
    let offset = read_u32_le(&payload[2 + path_len..]);
    Some(WriteFileChunkAck { path, offset })
}

/// Decoded §0x28 response.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WriteFileCommit {
    /// Path the device echoed back.
    pub path: String,
    /// Whether the device's stored-bytes CRC32 matched the BEGIN-declared `expected_crc32`.
    pub matched: bool,
    /// CRC32 the device actually computed over the stored bytes.
    pub device_crc32: u32,
}

/// Strict: requires `len >= 7` and `len == 2 + path_len + 1 + 4`.
pub fn parse_write_file_commit_response(payload: &[u8]) -> Option<WriteFileCommit> {
    if payload.len() < 7 {
        return None;
    }

    let path_len = usize::from(read_u16_le(payload));
    if payload.len() != 2 + path_len + 1 + 4 {
        return None;
    }

    let path = decode_utf8(&payload[2..2 + path_len]);
    let matched_offset = 2 + path_len;
    let matched = payload[matched_offset] != 0;
    let device_crc32 = read_u32_le(&payload[matched_offset + 1..]);
    Some(WriteFileCommit {
        path,
        matched,
        device_crc32,
    })
}

// ── SET_OPERATE_TIME / GET_OPERATE_TIME 응답 ──────────────────────────

/// `TryParseOperatingHoursPayload` / `ParseOperatingHoursPayload` collapsed into one `Result`.
pub fn parse_operating_hours_payload(
    payload: &[u8],
) -> Result<OperatingHoursDeviceSchedule, ProtocolError> {
    if payload.len() != OPERATING_HOURS_PAYLOAD_SIZE {
        return Err(ProtocolError::InvalidOperatingHoursPayload);
    }

    if payload[0] != 1 {
        return Err(ProtocolError::UnsupportedOperatingHoursVersion);
    }

    let timezone_offset_minutes = i32::from(read_i16_le(&payload[1..]));
    let checksum = read_u32_le(&payload[3..]);
    let day_count = payload[7];
    if day_count != 7 {
        return Err(ProtocolError::OperatingHoursDayCountMismatch);
    }

    let mut days = Vec::with_capacity(7);
    let mut offset = 8usize;
    for _ in 0..day_count {
        days.push(OperatingHoursDay::new(
            decode_day_of_week(payload[offset])?,
            read_u16_le(&payload[offset + 1..]),
            read_u16_le(&payload[offset + 3..]),
        ));
        offset += 5;
    }

    Ok(OperatingHoursDeviceSchedule {
        timezone_offset_minutes,
        checksum,
        days,
    })
}

/// `ParseSetOperateTimeResponse` — the checksum the device stored, or 0.
pub fn parse_set_operate_time_response(payload: &[u8]) -> u32 {
    if payload.len() < 4 {
        return 0;
    }

    read_u32_le(payload)
}

// ── §4.2 MOVE / §4.3 MOTION_CTRL 응답 ─────────────────────────────────

/// `ParseMoveResponse` — `(device_id, motor_id)`, `(0, 0)` when too short.
pub fn parse_move_response(payload: &[u8]) -> (u8, u8) {
    if payload.len() >= 2 {
        (payload[0], payload[1])
    } else {
        (0, 0)
    }
}

/// `ParseMotionCtrlResponse` — `(raw action byte, device_id)`.
///
/// The C# fallback is `(BinaryMotionAction.Play, 0)`, and `Play` is `0x00`, so a short payload
/// reads back as `(0, 0)` either way.
pub fn parse_motion_ctrl_response(payload: &[u8]) -> (u8, u8) {
    if payload.len() >= 2 {
        (payload[0], payload[1])
    } else {
        (0, 0)
    }
}

// ── §4.10 ERROR 응답 ──────────────────────────────────────────────────

/// `ParseErrorResponse` — `(raw error-code byte, message)`.
pub fn parse_error_response(payload: &[u8]) -> (u8, String) {
    if payload.is_empty() {
        return (BinaryErrorCode::Unknown.as_u8(), String::new());
    }

    let code = payload[0];
    if payload.len() < 2 {
        return (code, String::new());
    }

    let msg_len = usize::from(payload[1]);
    if payload.len() < 2 + msg_len {
        return (code, String::new());
    }

    (code, decode_utf8(&payload[2..2 + msg_len]))
}

// ── Enum 디코딩 헬퍼 ──────────────────────────────────────────────────

/// `DecodeMotorType` — firmware names, `"Unknown"` for anything else.
pub const fn decode_motor_type(value: u8) -> &'static str {
    match value {
        0x00 => "Null",
        0x01 => "RC",
        0x02 => "AC",
        0x03 => "BL",
        0x04 => "ZER",
        0x05 => "DXL",
        0x06 => "AC2",
        _ => "Unknown",
    }
}

/// `DecodeMotorStatus` — firmware names, `"Unknown"` for anything else.
pub const fn decode_motor_status(value: u8) -> &'static str {
    match value {
        0x00 => "Normal",
        0x01 => "Error",
        0x02 => "Overload",
        0x03 => "Disconnected",
        _ => "Unknown",
    }
}

/// `EncodeMotorType` — unknown names fall back to `Null`, as in C#.
pub fn encode_motor_type(motor_type: &str) -> u8 {
    match motor_type {
        "RC" => 0x01,
        "AC" => 0x02,
        "BL" => 0x03,
        "ZER" => 0x04,
        "DXL" => 0x05,
        "AC2" => 0x06,
        _ => 0x00,
    }
}

/// `EncodeMotorStatus` — unknown names fall back to `Normal`, as in C#.
pub fn encode_motor_status(status: &str) -> u8 {
    match status {
        "Error" => 0x01,
        "Overload" => 0x02,
        "Disconnected" => 0x03,
        _ => 0x00,
    }
}

/// `Encoding.UTF8.GetString` — invalid sequences become U+FFFD rather than an error.
pub(crate) fn decode_utf8(bytes: &[u8]) -> String {
    String::from_utf8_lossy(bytes).into_owned()
}
