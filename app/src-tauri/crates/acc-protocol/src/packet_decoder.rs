//! Port of `BinaryPacketDecoder.cs` and `BinaryPacketDecodeResult.cs`.
//!
//! Feeds the serial monitor's "Packets" tab: given a captured frame it produces a one-line
//! summary plus a key=value detail block, and never fails — an unparseable frame comes back as
//! an invalid result carrying the reason, so the monitor can count parse errors.

use crate::deserializer::{self, decode_utf8};
use crate::error_text;
use crate::proto::{
    BinaryCommand, BinaryErrorCode, BinaryMotionAction, BinaryPingState, BinaryPowerAction,
    RequestHeader, ResponseHeader, ResponseStatus, PING_TIME_PAYLOAD_SIZE, REQUEST_HEADER_SIZE,
    RESPONSE_HEADER_SIZE,
};
use crate::wire::{read_i16_le, read_u16_le};
use crate::write_resume::{
    parse_write_file_resume_request, parse_write_file_resume_response, WriteResumeAction,
    WriteResumeRequestError,
};

/// Separator between detail lines.
///
/// The C# original uses `Environment.NewLine`, i.e. CRLF on its Windows-only host. A bare LF is
/// used here because the detail block now travels to a web frontend; split on `'\n'` either way.
const LINE_SEPARATOR: &str = "\n";

/// Highest number of motor/file entries previewed in the detail block.
const PREVIEW_LIMIT: usize = 20;

/// What the serial monitor renders for one captured frame.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BinaryPacketDecodeResult {
    /// False when the frame could not be parsed; [`Self::parse_error`] then says why.
    pub is_valid: bool,
    /// True when the frame was read as a response rather than a request.
    pub is_response: bool,
    /// Command name, or `""` when no header could be read at all.
    pub command: String,
    /// Response status name; `None` for requests.
    pub status: Option<String>,
    /// Sender id.
    pub src_id: u8,
    /// Recipient id.
    pub tar_id: u8,
    /// Payload length taken from the header.
    pub payload_length: u16,
    /// One-line summary for the list view.
    pub summary: String,
    /// `key=value` block for the detail pane.
    pub details: String,
    /// The whole frame as space-separated upper-case hex.
    pub raw_hex: String,
    /// Reason the frame was rejected, if it was.
    pub parse_error: Option<String>,
}

/// Fields `Invalid(...)` needs; bundled so the helper keeps a sane signature.
struct InvalidPacket<'a> {
    is_response: bool,
    command: String,
    status: Option<String>,
    src_id: u8,
    tar_id: u8,
    payload_length: u16,
    parse_error: &'a str,
    raw_hex: &'a str,
}

/// `Decode` — reads a frame, preferring the interpretation whose declared length actually fits.
///
/// Request shape is tried first *only* when its length matches exactly; otherwise a response is
/// tried before falling back to a request. Without that order a POWER_CTRL request's action byte
/// would be mistaken for a response status.
pub fn decode(data: &[u8]) -> BinaryPacketDecodeResult {
    let raw_hex = to_hex(data);

    if data.is_empty() {
        return invalid(InvalidPacket {
            is_response: false,
            command: String::new(),
            status: None,
            src_id: 0,
            tar_id: 0,
            payload_length: 0,
            parse_error: "empty packet",
            raw_hex: &raw_hex,
        });
    }

    if is_exact_request(data) {
        if let Some(request) = try_decode_request(data, &raw_hex) {
            return request;
        }
    }

    if let Some(response) = try_decode_response(data, &raw_hex) {
        return response;
    }

    if let Some(request) = try_decode_request(data, &raw_hex) {
        return request;
    }

    invalid(InvalidPacket {
        is_response: false,
        command: String::new(),
        status: None,
        src_id: 0,
        tar_id: 0,
        payload_length: 0,
        parse_error: "Cannot parse binary header",
        raw_hex: &raw_hex,
    })
}

/// `DecodeHex` — accepts the space-separated hex the monitor logs.
pub fn decode_hex(hex: &str) -> BinaryPacketDecodeResult {
    match try_parse_hex(hex) {
        Some(data) => decode(&data),
        None => BinaryPacketDecodeResult {
            is_valid: false,
            is_response: false,
            command: String::new(),
            status: None,
            src_id: 0,
            tar_id: 0,
            payload_length: 0,
            summary: "Invalid hex packet".to_owned(),
            details: hex.to_owned(),
            raw_hex: hex.to_owned(),
            parse_error: Some("Not a binary hex packet".to_owned()),
        },
    }
}

fn try_decode_response(data: &[u8], raw_hex: &str) -> Option<BinaryPacketDecodeResult> {
    if data.len() < RESPONSE_HEADER_SIZE {
        return None;
    }

    let header = deserializer::try_parse_response_header(data)?;
    // `Enum.IsDefined(header.Status)` — an undefined status byte means this is not a response.
    header.status()?;

    let actual_payload_length = data.len() - RESPONSE_HEADER_SIZE;
    // The refused opcode is the whole content of a `CMD_UNSUPPORTED` frame, so the list row names
    // it. `app/src/lib/serialTraffic.ts` `packetCommandText` reads this form.
    let command = match deserializer::parse_unsupported_response(data) {
        Some(refused_cmd) => format!("Unsupported(0x{refused_cmd:02X})"),
        None => header.command_label(),
    };
    let status = header.status_label();

    if actual_payload_length != usize::from(header.payload_len) {
        let declared = header.payload_len;
        let error =
            format!("payload length mismatch: header={declared} actual={actual_payload_length}");
        return Some(invalid(InvalidPacket {
            is_response: true,
            command,
            status: Some(status),
            src_id: header.src_id,
            tar_id: header.tar_id,
            payload_length: header.payload_len,
            parse_error: &error,
            raw_hex,
        }));
    }

    let payload_len = usize::from(header.payload_len);
    let payload = &data[RESPONSE_HEADER_SIZE..RESPONSE_HEADER_SIZE + payload_len];
    let details = match deserializer::parse_unsupported_response(data) {
        Some(refused_cmd) => decode_unsupported(refused_cmd, payload, &header),
        None => decode_response_payload(&header, payload),
    };
    let upper_status = status.to_uppercase();
    let mut summary = format!("{command} {upper_status}");
    let protocol_name = protocol_command_name(header.cmd);
    if protocol_name != command {
        summary.push_str(&format!(" ({protocol_name} {upper_status})"));
    }

    Some(BinaryPacketDecodeResult {
        is_valid: true,
        is_response: true,
        command,
        status: Some(status),
        src_id: header.src_id,
        tar_id: header.tar_id,
        payload_length: header.payload_len,
        summary,
        details,
        raw_hex: raw_hex.to_owned(),
        parse_error: None,
    })
}

fn is_exact_request(data: &[u8]) -> bool {
    match deserializer::try_parse_request_header(data) {
        Some(header) => data.len() - REQUEST_HEADER_SIZE == usize::from(header.payload_len),
        None => false,
    }
}

fn try_decode_request(data: &[u8], raw_hex: &str) -> Option<BinaryPacketDecodeResult> {
    if data.len() < REQUEST_HEADER_SIZE {
        return None;
    }

    let header = deserializer::try_parse_request_header(data)?;
    let actual_payload_length = data.len() - REQUEST_HEADER_SIZE;
    let command = header.command_label();

    if actual_payload_length != usize::from(header.payload_len) {
        let declared = header.payload_len;
        let error =
            format!("payload length mismatch: header={declared} actual={actual_payload_length}");
        return Some(invalid(InvalidPacket {
            is_response: false,
            command,
            status: None,
            src_id: header.src_id,
            tar_id: header.tar_id,
            payload_length: header.payload_len,
            parse_error: &error,
            raw_hex,
        }));
    }

    let payload_len = usize::from(header.payload_len);
    let payload = &data[REQUEST_HEADER_SIZE..REQUEST_HEADER_SIZE + payload_len];
    let protocol_name = protocol_command_name(header.cmd);
    Some(BinaryPacketDecodeResult {
        is_valid: true,
        is_response: false,
        summary: format!("{command} REQUEST ({protocol_name} REQUEST)"),
        command,
        status: None,
        src_id: header.src_id,
        tar_id: header.tar_id,
        payload_length: header.payload_len,
        details: decode_request_payload(&header, payload),
        raw_hex: raw_hex.to_owned(),
        parse_error: None,
    })
}

fn invalid(packet: InvalidPacket<'_>) -> BinaryPacketDecodeResult {
    let summary = if packet.command.trim().is_empty() {
        packet.parse_error.to_owned()
    } else {
        format!("{} parse error", packet.command)
    };

    let error = packet.parse_error;
    let raw_hex = packet.raw_hex;
    BinaryPacketDecodeResult {
        is_valid: false,
        is_response: packet.is_response,
        command: packet.command,
        status: packet.status,
        src_id: packet.src_id,
        tar_id: packet.tar_id,
        payload_length: packet.payload_length,
        summary,
        details: join(&[format!("error={error}"), format!("raw={raw_hex}")]),
        raw_hex: raw_hex.to_owned(),
        parse_error: Some(error.to_owned()),
    }
}

// ── 응답 페이로드 ──────────────────────────────────────────────────────

fn decode_response_payload(header: &ResponseHeader, payload: &[u8]) -> String {
    if header.status == ResponseStatus::Error.as_u8() || header.cmd == BinaryCommand::Error.as_u8()
    {
        let (code, message) = deserializer::parse_error_response(payload);
        let readable = error_text::describe(code, header.cmd);
        let code_label = BinaryErrorCode::label(code);
        let mut lines = response_header_lines(header);
        lines.push(format!("error_code={code_label}"));
        lines.push(format!("message={message}"));
        lines.push(format!("description={readable}"));
        lines.push(format!("raw={}", to_hex(payload)));
        return join(&lines);
    }

    match header.command() {
        Some(BinaryCommand::Pong) => decode_pong(payload, header),
        Some(BinaryCommand::GetVersion) => decode_device_version(payload, header),
        Some(BinaryCommand::Reboot) => decode_reboot(
            payload,
            response_header_lines(header),
            "description=reboot accepted; the MCU resets after this ACK",
        ),
        Some(BinaryCommand::SaveFile) => decode_path_payload(payload, header, "path"),
        Some(BinaryCommand::VerifyFile) => decode_verify(payload, header),
        Some(BinaryCommand::MotionCtrl) => decode_motion_ctrl(payload, header),
        Some(BinaryCommand::PowerCtrl) => decode_power_ctrl(payload, header),
        Some(BinaryCommand::Move) => decode_move(payload, header),
        Some(BinaryCommand::GetMotors) => decode_motor_list(payload, header, true),
        Some(BinaryCommand::GetMotorState) => decode_motor_list(payload, header, false),
        Some(BinaryCommand::GetFiles) => decode_files(payload, header),
        Some(BinaryCommand::GetFile) => decode_file(payload, header),
        Some(BinaryCommand::WriteFileResume) => decode_write_file_resume(payload, header),
        _ => {
            let mut lines = response_header_lines(header);
            lines.push(format!("raw={}", to_hex(payload)));
            join(&lines)
        }
    }
}

fn decode_pong(payload: &[u8], header: &ResponseHeader) -> String {
    let Some(status) = deserializer::try_parse_pong_response(payload) else {
        return malformed_payload(header, payload, "invalid PONG payload");
    };

    let state = BinaryPingState::label(status.state);
    let init_state = status.init_state;
    let current_ms = status.current_ms;
    let total_ms = status.total_ms;
    let mut lines = response_header_lines(header);
    lines.push(format!("state={state}"));
    lines.push(format!("init_state={init_state}"));
    lines.push(format!("current_ms={current_ms}"));
    lines.push(format!("total_ms={total_ms}"));
    lines.push(format!("current={}", format_timespan(current_ms)));
    lines.push(format!("total={}", format_timespan(total_ms)));
    lines.push(format!("raw={}", to_hex(payload)));
    join(&lines)
}

/// `CMD_UNSUPPORTED` — the refused opcode, with the command it names when this build defines one.
fn decode_unsupported(refused_cmd: u8, payload: &[u8], header: &ResponseHeader) -> String {
    let mut lines = response_header_lines(header);
    lines.push(format!("unsupported_cmd=0x{refused_cmd:02X}"));
    lines.push(format!(
        "description={}",
        error_text::unsupported_command(refused_cmd)
    ));
    lines.push(format!("raw={}", to_hex(payload)));
    join(&lines)
}

fn decode_device_version(payload: &[u8], header: &ResponseHeader) -> String {
    let Ok(version) = deserializer::parse_get_version_response(payload) else {
        return malformed_payload(header, payload, "invalid GET_VERSION payload");
    };

    let mut lines = response_header_lines(header);
    lines.push(format!("firmware={}", version.firmware));
    lines.push(format!("protocol={}", version.protocol));
    lines.push(format!("device_kind={}", version.device_kind));
    lines.push(format!("raw={}", to_hex(payload)));
    join(&lines)
}

fn decode_verify(payload: &[u8], header: &ResponseHeader) -> String {
    let Some((path, offset)) = try_read_path(payload) else {
        return malformed_payload(header, payload, "invalid VERIFY_FILE payload");
    };

    if payload.len() != offset + 1 {
        return malformed_payload(header, payload, "invalid VERIFY_FILE match flag");
    }

    let matched = bool_text(payload[offset] != 0);
    let mut lines = response_header_lines(header);
    lines.push(format!("path={path}"));
    lines.push(format!("match={matched}"));
    lines.push(format!("raw={}", to_hex(payload)));
    join(&lines)
}

fn decode_path_payload(payload: &[u8], header: &ResponseHeader, field_name: &str) -> String {
    // The path must consume the whole payload; trailing bytes mean a different response shape.
    let path = match try_read_path(payload) {
        Some((path, offset)) if offset == payload.len() => path,
        _ => {
            let cmd = header.command_label();
            return malformed_payload(header, payload, &format!("invalid {cmd} payload"));
        }
    };

    let mut lines = response_header_lines(header);
    lines.push(format!("{field_name}={path}"));
    lines.push(format!("raw={}", to_hex(payload)));
    join(&lines)
}

fn decode_motion_ctrl(payload: &[u8], header: &ResponseHeader) -> String {
    let (action_byte, device_id) = deserializer::parse_motion_ctrl_response(payload);
    let action = BinaryMotionAction::label(action_byte);
    let mut lines = response_header_lines(header);
    lines.push(format!("action={action}"));
    lines.push(format!("device_id={device_id}"));
    lines.push(format!("raw={}", to_hex(payload)));
    join(&lines)
}

fn decode_power_ctrl(payload: &[u8], header: &ResponseHeader) -> String {
    let action = BinaryPowerAction::label(payload.first().copied().unwrap_or_default());
    let accepted = bool_text(payload.len() >= 2 && payload[1] == 0x01);
    let mut lines = response_header_lines(header);
    lines.push(format!("action={action}"));
    lines.push(format!("accepted={accepted}"));
    lines.push(format!("raw={}", to_hex(payload)));
    join(&lines)
}

fn decode_move(payload: &[u8], header: &ResponseHeader) -> String {
    let (device_id, motor_id) = deserializer::parse_move_response(payload);
    let mut lines = response_header_lines(header);
    lines.push(format!("device_id={device_id}"));
    lines.push(format!("motor_id={motor_id}"));
    lines.push(format!("raw={}", to_hex(payload)));
    join(&lines)
}

fn decode_motor_list(payload: &[u8], header: &ResponseHeader, full_snapshot: bool) -> String {
    let motors = if full_snapshot {
        deserializer::parse_get_motors_response(payload)
    } else {
        deserializer::parse_motor_state_response(payload)
    };

    let count = motors.len();
    let mut lines = response_header_lines(header);
    lines.push(format!("motor_count={count}"));

    for motor in motors.iter().take(PREVIEW_LIMIT) {
        let id = motor.id;
        let status = motor.status.as_deref().unwrap_or_default();
        let position = optional_double(motor.position);
        lines.push(format!("motor id={id} status={status} pos={position}"));
    }

    if count > PREVIEW_LIMIT {
        let hidden = count - PREVIEW_LIMIT;
        lines.push(format!("motor_preview_truncated={hidden}"));
    }

    lines.push(format!("raw={}", to_hex(payload)));
    join(&lines)
}

fn decode_files(payload: &[u8], header: &ResponseHeader) -> String {
    let files = deserializer::parse_get_files_response(payload);
    let count = files.len();
    let mut lines = response_header_lines(header);
    lines.push(format!("entry_count={count}"));

    for file in files.iter().take(PREVIEW_LIMIT) {
        let kind = if file.is_directory { "dir" } else { "file" };
        let path = &file.path;
        let size = file.size;
        lines.push(format!("{kind} path={path} size={size}"));
    }

    if count > PREVIEW_LIMIT {
        let hidden = count - PREVIEW_LIMIT;
        lines.push(format!("entry_preview_truncated={hidden}"));
    }

    lines.push(format!("raw={}", to_hex(payload)));
    join(&lines)
}

fn decode_file(payload: &[u8], header: &ResponseHeader) -> String {
    let response = deserializer::parse_get_file_response(payload);
    let path = &response.path;
    let content_len = response.content.len();
    let preview = preview_text(&response.content);
    let mut lines = response_header_lines(header);
    lines.push(format!("path={path}"));
    lines.push(format!("content_len={content_len}"));
    lines.push(format!("preview={preview}"));
    lines.push(format!("raw={}", to_hex(payload)));
    join(&lines)
}

fn decode_write_file_resume(payload: &[u8], header: &ResponseHeader) -> String {
    let Some(status) = parse_write_file_resume_response(payload) else {
        return malformed_payload(header, payload, "invalid WRITE_FILE_RESUME payload");
    };
    let mut lines = response_header_lines(header);
    lines.push(format!("op={:?}({})", status.op, status.op.as_u8()));
    lines.push(format!("path={}", status.path));
    lines.push(format!("state={:?}({})", status.state, status.state.as_u8()));
    lines.push(format!("resume_offset={}", status.resume_offset));
    lines.push(format!("prefix_crc32=0x{:08X}", status.prefix_crc32));
    lines.push(format!("held_total_size={}", status.held.total_size));
    lines.push(format!("held_expected_crc32=0x{:08X}", status.held.crc32));
    lines.push(format!("raw={}", to_hex(payload)));
    join(&lines)
}

fn malformed_payload(header: &ResponseHeader, payload: &[u8], error: &str) -> String {
    let mut lines = response_header_lines(header);
    lines.push(format!("payload_error={error}"));
    lines.push(format!("raw={}", to_hex(payload)));
    join(&lines)
}

/// The six lines every response detail block starts with.
fn response_header_lines(header: &ResponseHeader) -> Vec<String> {
    let cmd = header.command_label();
    let status = header.status_label();
    let src = header.src_id;
    let tar = header.tar_id;
    let payload_len = header.payload_len;
    vec![
        "type=RESPONSE".to_owned(),
        format!("cmd={cmd}"),
        format!("status={status}"),
        format!("src={src}"),
        format!("tar={tar}"),
        format!("payload_len={payload_len}"),
    ]
}

// ── 요청 페이로드 ──────────────────────────────────────────────────────

fn decode_request_payload(header: &RequestHeader, payload: &[u8]) -> String {
    match header.command() {
        Some(BinaryCommand::Ping) => decode_ping_request(payload, header),
        Some(BinaryCommand::PowerCtrl) => decode_power_ctrl_request(payload, header),
        Some(BinaryCommand::Reboot) => decode_reboot(
            payload,
            request_header_lines(header),
            "description=reset the device MCU (not the power relay)",
        ),
        Some(BinaryCommand::WriteFileResume) => decode_write_file_resume_request(payload, header),
        _ => {
            let mut lines = request_header_lines(header);
            lines.push(format!("raw={}", to_hex(payload)));
            join(&lines)
        }
    }
}

/// CMD_REBOOT, either way: neither the request nor its ACK carries a payload.
fn decode_reboot(payload: &[u8], mut lines: Vec<String>, description: &str) -> String {
    lines.push(if payload.is_empty() {
        description.to_owned()
    } else {
        "payload_error=invalid REBOOT payload".to_owned()
    });
    lines.push(format!("raw={}", to_hex(payload)));
    join(&lines)
}

fn decode_write_file_resume_request(payload: &[u8], header: &RequestHeader) -> String {
    let mut lines = request_header_lines(header);
    match parse_write_file_resume_request(payload) {
        Ok(request) => {
            let op = request.action.op();
            lines.push(format!("op={op:?}({})", op.as_u8()));
            lines.push(format!("path={}", request.path));
            lines.push(format!("total_size={}", request.identity.total_size));
            lines.push(format!("expected_crc32=0x{:08X}", request.identity.crc32));
            if let WriteResumeAction::Resume {
                resume_offset,
                prefix_crc32,
            } = request.action
            {
                lines.push(format!("resume_offset={resume_offset}"));
                lines.push(format!("prefix_crc32=0x{prefix_crc32:08X}"));
            }
        }
        Err(WriteResumeRequestError::UnknownOp(op)) => {
            lines.push(format!("payload_error=unknown WRITE_FILE_RESUME op {op}"));
        }
        Err(WriteResumeRequestError::Malformed) => {
            lines.push("payload_error=invalid WRITE_FILE_RESUME payload".to_owned());
        }
    }
    lines.push(format!("raw={}", to_hex(payload)));
    join(&lines)
}

fn decode_power_ctrl_request(payload: &[u8], header: &RequestHeader) -> String {
    let action = BinaryPowerAction::label(payload.first().copied().unwrap_or_default());
    let mut lines = request_header_lines(header);
    lines.push(format!("action={action}"));
    lines.push(format!("raw={}", to_hex(payload)));
    join(&lines)
}

fn decode_ping_request(payload: &[u8], header: &RequestHeader) -> String {
    if payload.is_empty() {
        let mut lines = request_header_lines(header);
        lines.push("time_payload=absent".to_owned());
        lines.push(format!("raw={}", to_hex(payload)));
        return join(&lines);
    }

    if payload.len() != PING_TIME_PAYLOAD_SIZE {
        let mut lines = request_header_lines(header);
        lines.push("payload_error=invalid PING time payload length".to_owned());
        lines.push(format!("raw={}", to_hex(payload)));
        return join(&lines);
    }

    let time_format = payload[0];
    let country_code = decode_ascii(&payload[1..3]);
    let year = read_u16_le(&payload[3..5]);
    let month = payload[5];
    let day = payload[6];
    let hour = payload[7];
    let minute = payload[8];
    let second = payload[9];
    let utc_offset_min = read_i16_le(&payload[10..12]);

    let mut lines = request_header_lines(header);
    lines.push(format!("time_fmt={time_format}"));
    lines.push(format!("country_code={country_code}"));
    lines.push(format!(
        "timestamp={year:04}-{month:02}-{day:02} {hour:02}:{minute:02}:{second:02}"
    ));
    lines.push(format!("utc_offset_min={utc_offset_min}"));
    lines.push(format!("raw={}", to_hex(payload)));
    join(&lines)
}

/// The five lines every request detail block starts with.
fn request_header_lines(header: &RequestHeader) -> Vec<String> {
    let cmd = header.command_label();
    let src = header.src_id;
    let tar = header.tar_id;
    let payload_len = header.payload_len;
    vec![
        "type=REQUEST".to_owned(),
        format!("cmd={cmd}"),
        format!("src={src}"),
        format!("tar={tar}"),
        format!("payload_len={payload_len}"),
    ]
}

// ── 헬퍼 ──────────────────────────────────────────────────────────────

/// `TryReadPath` — returns the path and the offset just past it.
fn try_read_path(payload: &[u8]) -> Option<(String, usize)> {
    if payload.len() < 2 {
        return None;
    }

    let path_len = usize::from(read_u16_le(payload));
    if payload.len() < 2 + path_len {
        return None;
    }

    Some((decode_utf8(&payload[2..2 + path_len]), 2 + path_len))
}

/// `TryParseHex`. `Convert.ToByte(token, 16)` tolerates an `0x` prefix, so this does too.
fn try_parse_hex(hex: &str) -> Option<Vec<u8>> {
    hex.split(' ')
        .filter(|token| !token.is_empty())
        .map(|token| {
            let digits = token
                .strip_prefix("0x")
                .or_else(|| token.strip_prefix("0X"))
                .unwrap_or(token);
            u8::from_str_radix(digits, 16).ok()
        })
        .collect()
}

/// `ProtocolCommandName` — the firmware's own `CMD_*` spelling.
fn protocol_command_name(cmd: u8) -> String {
    match BinaryCommand::from_u8(cmd) {
        Some(BinaryCommand::GetVersion) => "GET_VERSION".to_owned(),
        Some(BinaryCommand::GetMotors) => "GET_MOTORS".to_owned(),
        Some(BinaryCommand::GetMotorState) => "GET_MOTOR_STATE".to_owned(),
        Some(BinaryCommand::GetFiles) => "GET_FILES".to_owned(),
        Some(BinaryCommand::GetFile) => "GET_FILE".to_owned(),
        Some(BinaryCommand::SaveFile) => "SAVE_FILE".to_owned(),
        Some(BinaryCommand::VerifyFile) => "VERIFY_FILE".to_owned(),
        Some(BinaryCommand::ReadFileChunk) => "READ_FILE_CHUNK".to_owned(),
        Some(BinaryCommand::FileCrc32) => "FILE_CRC32".to_owned(),
        Some(BinaryCommand::WriteFileBegin) => "WRITE_FILE_BEGIN".to_owned(),
        Some(BinaryCommand::WriteFileChunk) => "WRITE_FILE_CHUNK".to_owned(),
        Some(BinaryCommand::WriteFileCommit) => "WRITE_FILE_COMMIT".to_owned(),
        Some(BinaryCommand::WriteFileResume) => "WRITE_FILE_RESUME".to_owned(),
        Some(BinaryCommand::MotionCtrl) => "MOTION_CTRL".to_owned(),
        Some(BinaryCommand::PowerCtrl) => "POWER_CTRL".to_owned(),
        _ => BinaryCommand::label(cmd).to_uppercase(),
    }
}

/// `ToHex` — `"01 02 FF"`.
fn to_hex(bytes: &[u8]) -> String {
    bytes
        .iter()
        .map(|byte| format!("{byte:02X}"))
        .collect::<Vec<_>>()
        .join(" ")
}

fn join(lines: &[String]) -> String {
    lines.join(LINE_SEPARATOR)
}

/// C# interpolates `bool` as `True` / `False`.
const fn bool_text(value: bool) -> &'static str {
    if value {
        "True"
    } else {
        "False"
    }
}

/// C# interpolates a null `double?` as the empty string.
fn optional_double(value: Option<f64>) -> String {
    value.map(|number| number.to_string()).unwrap_or_default()
}

/// `Encoding.ASCII.GetString` — bytes above 0x7F become `?`.
fn decode_ascii(bytes: &[u8]) -> String {
    bytes
        .iter()
        .map(|&byte| if byte < 0x80 { byte as char } else { '?' })
        .collect()
}

/// First 80 characters of the file content, with an ellipsis when it was cut.
///
/// C# slices by UTF-16 code unit; slicing by `char` is used instead so a preview can never
/// split a character in half.
fn preview_text(content: &str) -> String {
    if content.chars().count() <= 80 {
        return content.to_owned();
    }

    let head: String = content.chars().take(80).collect();
    format!("{head}...")
}

/// .NET's `TimeSpan` `"c"` format: `[d.]hh:mm:ss[.fffffff]`.
fn format_timespan(total_ms: u32) -> String {
    const TICKS_PER_MS: u64 = 10_000;
    const TICKS_PER_SECOND: u64 = 10_000_000;
    const TICKS_PER_MINUTE: u64 = 60 * TICKS_PER_SECOND;
    const TICKS_PER_HOUR: u64 = 60 * TICKS_PER_MINUTE;
    const TICKS_PER_DAY: u64 = 24 * TICKS_PER_HOUR;

    let mut remaining = u64::from(total_ms) * TICKS_PER_MS;
    let days = remaining / TICKS_PER_DAY;
    remaining %= TICKS_PER_DAY;
    let hours = remaining / TICKS_PER_HOUR;
    remaining %= TICKS_PER_HOUR;
    let minutes = remaining / TICKS_PER_MINUTE;
    remaining %= TICKS_PER_MINUTE;
    let seconds = remaining / TICKS_PER_SECOND;
    let fraction = remaining % TICKS_PER_SECOND;

    let mut text = String::new();
    if days > 0 {
        text.push_str(&format!("{days}."));
    }
    text.push_str(&format!("{hours:02}:{minutes:02}:{seconds:02}"));
    if fraction > 0 {
        text.push_str(&format!(".{fraction:07}"));
    }
    text
}
