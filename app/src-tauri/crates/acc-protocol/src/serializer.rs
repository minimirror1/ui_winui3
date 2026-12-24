//! Port of `legacy-winui/.../Core/Protocol/BinarySerializer.cs`.
//!
//! PC → STM32 방향 요청 인코딩. 모든 함수는 완전한 패킷(헤더+페이로드)을 반환한다.
//! Everything is little endian and tightly packed, with no alignment padding.

use crate::error::ProtocolError;
use crate::motion::MAX_READ_CHUNK_BYTES;
use crate::operating_hours::{encode_day_of_week, OperatingHoursSchedule};
use crate::proto::{
    parse_unicast_device_id, BinaryCommand, BinaryMotionAction, BinaryPowerAction, InvalidDeviceId,
    PingTimePayload, ResponseStatus, OPERATING_HOURS_PAYLOAD_SIZE, PING_TIME_FORMAT_LOCAL, PING_TIME_PAYLOAD_SIZE,
    REQUEST_HEADER_SIZE, UNSUPPORTED_PAYLOAD_SIZE,
};
use crate::wire::round_half_even;

// ── 공통 헤더 빌더 ────────────────────────────────────────────────────

/// `BuildRequest` — `src(1) tar(1) cmd(1) payload_len(2, LE)` followed by the payload.
pub(crate) fn build_request(src_id: u8, tar_id: u8, cmd: BinaryCommand, payload: &[u8]) -> Vec<u8> {
    let length = (payload.len() as u16).to_le_bytes();
    let mut buf = Vec::with_capacity(REQUEST_HEADER_SIZE + payload.len());
    buf.extend_from_slice(&[src_id, tar_id, cmd.as_u8(), length[0], length[1]]);
    buf.extend_from_slice(payload);
    buf
}

// ── 명령별 인코딩 ──────────────────────────────────────────────────────

/// §4.1 PING — payload 없음.
pub fn encode_ping(src_id: u8, tar_id: u8) -> Vec<u8> {
    build_request(src_id, tar_id, BinaryCommand::Ping, &[])
}

/// §4.1 PING with the optional 12-byte local-time payload.
pub fn encode_ping_with_time(
    src_id: u8,
    tar_id: u8,
    time_payload: &PingTimePayload,
) -> Result<Vec<u8>, ProtocolError> {
    let country_code = normalize_country_code(&time_payload.country_code)?;
    let timestamp = time_payload.timestamp;
    let mut payload = [0u8; PING_TIME_PAYLOAD_SIZE];

    payload[0] = PING_TIME_FORMAT_LOCAL;
    payload[1] = country_code[0];
    payload[2] = country_code[1];
    payload[3..5].copy_from_slice(&fit_u16(timestamp.year, "year")?.to_le_bytes());
    payload[5] = fit_u8(timestamp.month, "month")?;
    payload[6] = fit_u8(timestamp.day, "day")?;
    payload[7] = fit_u8(timestamp.hour, "hour")?;
    payload[8] = fit_u8(timestamp.minute, "minute")?;
    payload[9] = fit_u8(timestamp.second, "second")?;
    payload[10..12].copy_from_slice(
        &fit_i16(timestamp.utc_offset_minutes, "utc_offset_min")?.to_le_bytes(),
    );

    Ok(build_request(src_id, tar_id, BinaryCommand::Ping, &payload))
}

/// §4.2 MOVE — `motor_id(1) + pos(2)`.
pub fn encode_move(src_id: u8, tar_id: u8, motor_id: u8, pos_raw: f64) -> Vec<u8> {
    let position = round_half_even(pos_raw).clamp(0.0, 65535.0) as u16;
    let mut payload = [0u8; 3];
    payload[0] = motor_id;
    payload[1..3].copy_from_slice(&position.to_le_bytes());
    build_request(src_id, tar_id, BinaryCommand::Move, &payload)
}

/// §4.3 MOTION_CTRL — `action(1)`, plus `time_ms(4)` for SEEK with a time.
pub fn encode_motion_ctrl(
    src_id: u8,
    tar_id: u8,
    action: BinaryMotionAction,
    time_seconds: Option<f64>,
) -> Vec<u8> {
    let mut payload = [action.as_u8(), 0, 0, 0, 0];
    let mut length = 1usize;
    if let (BinaryMotionAction::Seek, Some(seconds)) = (action, time_seconds) {
        let time_ms = round_half_even(seconds * 1000.0).clamp(0.0, f64::from(u32::MAX)) as u32;
        payload[1..5].copy_from_slice(&time_ms.to_le_bytes());
        length = 5;
    }

    build_request(src_id, tar_id, BinaryCommand::MotionCtrl, &payload[..length])
}

/// POWER_CTRL — `action(1)`.
pub fn encode_power_ctrl(src_id: u8, tar_id: u8, action: BinaryPowerAction) -> Vec<u8> {
    build_request(src_id, tar_id, BinaryCommand::PowerCtrl, &[action.as_u8()])
}

/// ERROR_CLEAR — payload 없음.
pub fn encode_error_clear(src_id: u8, tar_id: u8) -> Vec<u8> {
    build_request(src_id, tar_id, BinaryCommand::ErrorClear, &[])
}

/// `0x07` CMD_GET_VERSION — payload 없음. 비어 있지 않은 payload 는 장치가
/// `ERR_INVALID_INPUT` 로 거절한다. See docs/device-version.md.
pub fn encode_get_version(src_id: u8, tar_id: u8) -> Vec<u8> {
    build_request(src_id, tar_id, BinaryCommand::GetVersion, &[])
}

/// `0x08` CMD_REBOOT — 장치의 MCU(제어기 보드)를 다시 시작한다. payload 없음. 전원 릴레이를 껐다
/// 켜는 것은 [`encode_power_ctrl`] 의 [`BinaryPowerAction::Reboot`] 이다.
///
/// 장치 하나만 받는다. 브로드캐스트(`0xFF`)와 호스트(`0`)는 인코딩하지 않으므로, 한 번에 모든
/// 보드를 다시 시작하는 프레임은 만들 수 없다. See binary-protocol-spec.md §4.12.
pub fn encode_reboot(src_id: u8, tar_id: u8) -> Result<Vec<u8>, InvalidDeviceId> {
    let tar_id = parse_unicast_device_id(tar_id)?;
    Ok(build_request(src_id, tar_id, BinaryCommand::Reboot, &[]))
}

/// `0xFD` CMD_UNSUPPORTED — "지원하지 않는 CMD" 응답 프레임 전체(7바이트). 장치 쪽(가상 장치,
/// VD)이 쓴다. `refused_cmd` 는 요청에 있던 opcode 그대로이며 정의되지 않은 값도 싣는다.
pub fn encode_unsupported_response(src_id: u8, tar_id: u8, refused_cmd: u8) -> Vec<u8> {
    let length = (UNSUPPORTED_PAYLOAD_SIZE as u16).to_le_bytes();
    vec![
        src_id,
        tar_id,
        BinaryCommand::Unsupported.as_u8(),
        ResponseStatus::Error.as_u8(),
        length[0],
        length[1],
        refused_cmd,
    ]
}

/// §4.4 GET_MOTORS — payload 없음.
pub fn encode_get_motors(src_id: u8, tar_id: u8) -> Vec<u8> {
    build_request(src_id, tar_id, BinaryCommand::GetMotors, &[])
}

/// §4.5 GET_MOTOR_STATE — payload 없음.
pub fn encode_get_motor_state(src_id: u8, tar_id: u8) -> Vec<u8> {
    build_request(src_id, tar_id, BinaryCommand::GetMotorState, &[])
}

/// §4.6 GET_FILES — payload 없음.
pub fn encode_get_files(src_id: u8, tar_id: u8) -> Vec<u8> {
    build_request(src_id, tar_id, BinaryCommand::GetFiles, &[])
}

/// §4.7 GET_FILE — `path_len(2) + path`.
pub fn encode_get_file(src_id: u8, tar_id: u8, path: &str) -> Vec<u8> {
    let path_bytes = path.as_bytes();
    let mut payload = Vec::with_capacity(2 + path_bytes.len());
    payload.extend_from_slice(&(path_bytes.len() as u16).to_le_bytes());
    payload.extend_from_slice(path_bytes);
    build_request(src_id, tar_id, BinaryCommand::GetFile, &payload)
}

/// §4.8 SAVE_FILE — `path_len(2)+path + content_len(2)+content`.
pub fn encode_save_file(src_id: u8, tar_id: u8, path: &str, content: &str) -> Vec<u8> {
    encode_path_content(src_id, tar_id, BinaryCommand::SaveFile, path, content)
}

/// §4.9 VERIFY_FILE — SAVE_FILE 요청과 동일 구조.
pub fn encode_verify_file(src_id: u8, tar_id: u8, path: &str, content: &str) -> Vec<u8> {
    encode_path_content(src_id, tar_id, BinaryCommand::VerifyFile, path, content)
}

/// SET_OPERATE_TIME — fixed 43-byte schedule payload.
pub fn encode_set_operate_time(
    src_id: u8,
    tar_id: u8,
    schedule: &OperatingHoursSchedule,
    timezone_offset_minutes: i32,
) -> Result<Vec<u8>, ProtocolError> {
    let mut payload = [0u8; OPERATING_HOURS_PAYLOAD_SIZE];
    payload[0] = 1;
    payload[1..3].copy_from_slice(
        &fit_i16(timezone_offset_minutes, "timezone_offset_min")?.to_le_bytes(),
    );
    payload[3..7].copy_from_slice(&schedule.checksum.to_le_bytes());
    payload[7] = 7;

    let mut offset = 8usize;
    for day in &schedule.days {
        // C# would throw IndexOutOfRangeException past the fixed buffer; report it instead.
        if offset + 5 > OPERATING_HOURS_PAYLOAD_SIZE {
            return Err(ProtocolError::ScheduleTooLong);
        }

        payload[offset] = encode_day_of_week(&day.day_of_week)?;
        payload[offset + 1..offset + 3].copy_from_slice(&day.open_minutes.to_le_bytes());
        payload[offset + 3..offset + 5].copy_from_slice(&day.close_minutes.to_le_bytes());
        offset += 5;
    }

    Ok(build_request(
        src_id,
        tar_id,
        BinaryCommand::SetOperateTime,
        &payload,
    ))
}

/// GET_OPERATE_TIME — payload 없음.
pub fn encode_get_operate_time(src_id: u8, tar_id: u8) -> Vec<u8> {
    build_request(src_id, tar_id, BinaryCommand::GetOperateTime, &[])
}

// ── motion 파일 청크 전송 (§0x24-0x28) ────────────────────────────────

/// §0x24 CMD_READ_FILE_CHUNK — `path_len(2) + path + offset(4) + max_len(2)`.
/// `max_len` is clamped to `MAX_READ_CHUNK_BYTES` so the response fits one frame.
pub fn encode_read_file_chunk(
    src_id: u8,
    tar_id: u8,
    path: &str,
    offset: u32,
    max_len: u16,
) -> Vec<u8> {
    let path_bytes = path.as_bytes();
    let clamped_max_len = max_len.min(MAX_READ_CHUNK_BYTES as u16);
    let mut payload = Vec::with_capacity(2 + path_bytes.len() + 4 + 2);
    payload.extend_from_slice(&(path_bytes.len() as u16).to_le_bytes());
    payload.extend_from_slice(path_bytes);
    payload.extend_from_slice(&offset.to_le_bytes());
    payload.extend_from_slice(&clamped_max_len.to_le_bytes());
    build_request(src_id, tar_id, BinaryCommand::ReadFileChunk, &payload)
}

/// §0x25 CMD_FILE_CRC32 — `path_len(2) + path`.
pub fn encode_file_crc32(src_id: u8, tar_id: u8, path: &str) -> Vec<u8> {
    let path_bytes = path.as_bytes();
    let mut payload = Vec::with_capacity(2 + path_bytes.len());
    payload.extend_from_slice(&(path_bytes.len() as u16).to_le_bytes());
    payload.extend_from_slice(path_bytes);
    build_request(src_id, tar_id, BinaryCommand::FileCrc32, &payload)
}

/// §0x26 CMD_WRITE_FILE_BEGIN — `path_len(2) + path + total_size(4) + expected_crc32(4)`.
pub fn encode_write_file_begin(
    src_id: u8,
    tar_id: u8,
    path: &str,
    total_size: u32,
    expected_crc32: u32,
) -> Vec<u8> {
    let path_bytes = path.as_bytes();
    let mut payload = Vec::with_capacity(2 + path_bytes.len() + 4 + 4);
    payload.extend_from_slice(&(path_bytes.len() as u16).to_le_bytes());
    payload.extend_from_slice(path_bytes);
    payload.extend_from_slice(&total_size.to_le_bytes());
    payload.extend_from_slice(&expected_crc32.to_le_bytes());
    build_request(src_id, tar_id, BinaryCommand::WriteFileBegin, &payload)
}

/// §0x27 CMD_WRITE_FILE_CHUNK — `path_len(2) + path + offset(4) + data_len(2) + data`.
/// `data` is raw bytes and may contain NUL — this never goes through a C-string helper.
/// Not clamped here: the caller is expected to chunk with `crate::motion::max_write_chunk_len`
/// before calling this.
pub fn encode_write_file_chunk(
    src_id: u8,
    tar_id: u8,
    path: &str,
    offset: u32,
    data: &[u8],
) -> Vec<u8> {
    let path_bytes = path.as_bytes();
    let mut payload = Vec::with_capacity(2 + path_bytes.len() + 4 + 2 + data.len());
    payload.extend_from_slice(&(path_bytes.len() as u16).to_le_bytes());
    payload.extend_from_slice(path_bytes);
    payload.extend_from_slice(&offset.to_le_bytes());
    payload.extend_from_slice(&(data.len() as u16).to_le_bytes());
    payload.extend_from_slice(data);
    build_request(src_id, tar_id, BinaryCommand::WriteFileChunk, &payload)
}

/// §0x28 CMD_WRITE_FILE_COMMIT — `path_len(2) + path`.
pub fn encode_write_file_commit(src_id: u8, tar_id: u8, path: &str) -> Vec<u8> {
    let path_bytes = path.as_bytes();
    let mut payload = Vec::with_capacity(2 + path_bytes.len());
    payload.extend_from_slice(&(path_bytes.len() as u16).to_le_bytes());
    payload.extend_from_slice(path_bytes);
    build_request(src_id, tar_id, BinaryCommand::WriteFileCommit, &payload)
}

/// `EncodePathContent` — shared SAVE_FILE / VERIFY_FILE request body.
fn encode_path_content(
    src_id: u8,
    tar_id: u8,
    cmd: BinaryCommand,
    path: &str,
    content: &str,
) -> Vec<u8> {
    let path_bytes = path.as_bytes();
    let content_bytes = content.as_bytes();
    let mut payload = Vec::with_capacity(2 + path_bytes.len() + 2 + content_bytes.len());
    payload.extend_from_slice(&(path_bytes.len() as u16).to_le_bytes());
    payload.extend_from_slice(path_bytes);
    payload.extend_from_slice(&(content_bytes.len() as u16).to_le_bytes());
    payload.extend_from_slice(content_bytes);
    build_request(src_id, tar_id, cmd, &payload)
}

/// `NormalizeCountryCode` — exactly two ASCII letters, upper-cased.
fn normalize_country_code(country_code: &str) -> Result<[u8; 2], ProtocolError> {
    let bytes = country_code.as_bytes();
    if bytes.len() != 2 || !bytes[0].is_ascii_alphabetic() || !bytes[1].is_ascii_alphabetic() {
        return Err(ProtocolError::InvalidCountryCode);
    }

    Ok([
        bytes[0].to_ascii_uppercase(),
        bytes[1].to_ascii_uppercase(),
    ])
}

/// C# `checked((ushort)value)`.
fn fit_u16(value: i32, field: &'static str) -> Result<u16, ProtocolError> {
    u16::try_from(value).map_err(|_| ProtocolError::ValueOutOfRange {
        field,
        value: i64::from(value),
    })
}

/// C# `checked((byte)value)`.
fn fit_u8(value: u32, field: &'static str) -> Result<u8, ProtocolError> {
    u8::try_from(value).map_err(|_| ProtocolError::ValueOutOfRange {
        field,
        value: i64::from(value),
    })
}

/// C# `checked((short)value)`.
fn fit_i16(value: i32, field: &'static str) -> Result<i16, ProtocolError> {
    i16::try_from(value).map_err(|_| ProtocolError::ValueOutOfRange {
        field,
        value: i64::from(value),
    })
}
