//! Port of `legacy-winui/.../Infrastructure/VirtualDeviceManager.cs`.
//!
//! An in-process stand-in for the firmware: it takes a request frame exactly as `acc-xbee`
//! would put it on the wire and returns the response frame the device would send back, so the
//! whole app above the transport can run with no hardware attached.
//!
//! The simulation is deliberately shallow — it is a fixture, not an emulator. Motors drift on
//! a tick counter, GET_MOTOR_STATE alternates between a partial and a full report to exercise
//! the merge path, and device 1 flips between Playing/ON and Stopped/OFF every ten seconds so
//! the dashboard has something moving.

use std::collections::hash_map::Entry;
use std::collections::HashMap;

use acc_protocol::deserializer::{
    encode_motor_status, encode_motor_type, parse_operating_hours_payload, try_parse_request_header,
};
use acc_protocol::motors::MotorState;
use acc_protocol::mt_sc::MT_SC_PATH;
use acc_protocol::operating_hours::{OperatingHoursDay, ORDERED_DAYS};
use acc_protocol::{
    BinaryCommand, BinaryErrorCode, BinaryMotionAction, BinaryPingState, BinaryPowerAction,
    PongStatus, PowerStatus, RequestHeader, ResponseStatus, BROADCAST_ID,
    OPERATING_HOURS_PAYLOAD_SIZE, PONG_PAYLOAD_SIZE, REQUEST_HEADER_SIZE, RESPONSE_HEADER_SIZE,
};
use chrono::Utc;

use crate::virtual_fs::VirtualFileSystem;

/// Wall clock the virtual device reads, as Unix seconds.
///
/// Replaces the C# `Func<DateTimeOffset>`: `ToUnixTimeSeconds()` is the only thing the original
/// ever asks of it.
pub type UnixSecondsProvider = Box<dyn Fn() -> i64 + Send + Sync>;

/// Longest error message the device echoes back, in bytes.
const MAX_ERROR_MESSAGE_BYTES: usize = 64;

/// GET_MOTORS entry: `id, group, sub, type, status, pos(2), vel(2), min_angle(2), max_angle(2),
/// min_raw(2), max_raw(2)`.
const MOTOR_DESCRIPTOR_SIZE: usize = 17;
/// GET_MOTOR_STATE entry: `id, pos(2), vel(2), status`.
const MOTOR_STATE_SIZE: usize = 6;

/// In-process firmware simulator.
pub struct VirtualDeviceManager {
    file_systems: HashMap<u8, VirtualFileSystem>,
    motors: HashMap<u8, Vec<MotorState>>,
    motor_ticks: HashMap<u8, u32>,
    ping_statuses: HashMap<u8, PongStatus>,
    operating_hours_payloads: HashMap<u8, Vec<u8>>,
    now_unix_seconds: UnixSecondsProvider,
}

impl Default for VirtualDeviceManager {
    fn default() -> Self {
        Self::new()
    }
}

impl std::fmt::Debug for VirtualDeviceManager {
    /// Hand-written because the clock is a boxed closure.
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("VirtualDeviceManager")
            .field("devices", &self.file_systems.len())
            .finish_non_exhaustive()
    }
}

impl VirtualDeviceManager {
    /// `new VirtualDeviceManager()` — reads the real clock.
    pub fn new() -> Self {
        Self::with_clock(Box::new(|| Utc::now().timestamp()))
    }

    /// `new VirtualDeviceManager(Func<DateTimeOffset>)` — injectable clock, for tests.
    pub fn with_clock(now_unix_seconds: UnixSecondsProvider) -> Self {
        Self {
            file_systems: HashMap::new(),
            motors: HashMap::new(),
            motor_ticks: HashMap::new(),
            ping_statuses: HashMap::new(),
            operating_hours_payloads: HashMap::new(),
            now_unix_seconds,
        }
    }

    /// `ProcessBinaryCommand` — request frame in, response frame out.
    ///
    /// `None` means "the device stays silent": the header did not parse, or the frame was
    /// addressed to the broadcast id.
    pub fn process_binary_command(&mut self, data: &[u8]) -> Option<Vec<u8>> {
        let header = try_parse_request_header(data)?;
        if header.tar_id == BROADCAST_ID {
            return None;
        }

        // C# clamps the declared length against what actually arrived rather than rejecting
        // the frame, so a truncated payload reaches the handler and fails its own length check.
        let payload_len = usize::from(header.payload_len).min(data.len() - REQUEST_HEADER_SIZE);
        let payload = data[REQUEST_HEADER_SIZE..REQUEST_HEADER_SIZE + payload_len].to_vec();

        Some(match header.command() {
            Some(BinaryCommand::Ping) => self.handle_ping(&header),
            Some(BinaryCommand::Move) => self.handle_move(&header, &payload),
            Some(BinaryCommand::MotionCtrl) => self.handle_motion_ctrl(&header, &payload),
            Some(BinaryCommand::PowerCtrl) => self.handle_power_ctrl(&header, &payload),
            Some(BinaryCommand::ErrorClear) => self.handle_error_clear(&header),
            Some(BinaryCommand::GetMotors) => self.handle_get_motors(&header),
            Some(BinaryCommand::GetMotorState) => self.handle_get_motor_state(&header),
            Some(BinaryCommand::GetFiles) => self.handle_get_files(&header),
            Some(BinaryCommand::GetFile) => self.handle_get_file(&header, &payload),
            Some(BinaryCommand::SaveFile) => self.handle_save_file(&header, &payload),
            Some(BinaryCommand::VerifyFile) => self.handle_verify_file(&header, &payload),
            Some(BinaryCommand::SetOperateTime) => self.handle_set_operate_time(&header, &payload),
            Some(BinaryCommand::GetOperateTime) => self.handle_get_operate_time(&header),
            _ => build_error_response(
                header.tar_id,
                header.src_id,
                header.cmd,
                BinaryErrorCode::UnknownCmd,
                &format!("Unknown command: 0x{:02X}", header.cmd),
            ),
        })
    }

    // ── 상태 조회 ────────────────────────────────────────────────────

    /// `GetPingStatus`. Device 1 is the server-test device and is recomputed every call, so
    /// anything MOTION_CTRL / POWER_CTRL stored for it is written but never read back.
    fn ping_status(&mut self, device_id: u8) -> PongStatus {
        if device_id == 1 {
            return self.device_one_server_test_status();
        }

        *self.ping_statuses.entry(device_id).or_insert(PongStatus {
            state: BinaryPingState::Stopped.as_u8(),
            init_state: 0,
            current_ms: 0,
            total_ms: 0,
            power_status: PowerStatus::Off,
            has_error: false,
        })
    }

    /// `CreateDeviceOneServerTestStatus` — a 20-second square wave, 10 seconds per half.
    fn device_one_server_test_status(&self) -> PongStatus {
        let period = (self.now_unix_seconds)() / 10;
        let active = period % 2 == 0;
        PongStatus {
            state: if active {
                BinaryPingState::Playing.as_u8()
            } else {
                BinaryPingState::Stopped.as_u8()
            },
            init_state: 0,
            current_ms: 0,
            total_ms: 10_000,
            power_status: if active {
                PowerStatus::On
            } else {
                PowerStatus::Off
            },
            has_error: false,
        }
    }

    fn file_system(&mut self, device_id: u8) -> &mut VirtualFileSystem {
        self.file_systems
            .entry(device_id)
            .or_insert_with(|| VirtualFileSystem::default_for(device_id))
    }

    /// `GetMotors` — also seeds the tick counter, which `HandleGetMotorState` relies on.
    fn motors(&mut self, device_id: u8) -> &mut Vec<MotorState> {
        if let Entry::Vacant(slot) = self.motors.entry(device_id) {
            slot.insert(default_motors());
            self.motor_ticks.insert(device_id, 0);
        }

        self.motors.get_mut(&device_id).expect("seeded above")
    }

    // ── 명령 핸들러 ──────────────────────────────────────────────────

    /// §4.1 PING → PONG. The payload carries both optional trailing bytes.
    fn handle_ping(&mut self, header: &RequestHeader) -> Vec<u8> {
        let status = self.ping_status(header.tar_id);

        let mut payload = vec![0u8; PONG_PAYLOAD_SIZE + 2];
        payload[0] = status.state;
        payload[1] = status.init_state;
        payload[2..6].copy_from_slice(&status.current_ms.to_le_bytes());
        payload[6..10].copy_from_slice(&status.total_ms.to_le_bytes());
        payload[PONG_PAYLOAD_SIZE] = u8::from(status.power_status == PowerStatus::On);
        payload[PONG_PAYLOAD_SIZE + 1] = u8::from(status.has_error);

        build_ok_response(header.tar_id, header.src_id, BinaryCommand::Pong, &payload)
    }

    /// §4.2 MOVE. An unknown motor id is accepted and ignored, as in C#.
    fn handle_move(&mut self, header: &RequestHeader, payload: &[u8]) -> Vec<u8> {
        if payload.len() < 3 {
            return self.invalid_param(header, "MOVE: payload too short");
        }

        let motor_id = payload[0];
        let position = f64::from(u16::from_le_bytes([payload[1], payload[2]]));

        if let Some(motor) = self
            .motors(header.tar_id)
            .iter_mut()
            .find(|motor| motor.id == i32::from(motor_id))
        {
            motor.position = position;
        }

        build_ok_response(
            header.tar_id,
            header.src_id,
            BinaryCommand::Move,
            &[header.tar_id, motor_id],
        )
    }

    /// §4.3 MOTION_CTRL. An undefined action leaves the state untouched but still succeeds.
    fn handle_motion_ctrl(&mut self, header: &RequestHeader, payload: &[u8]) -> Vec<u8> {
        if payload.is_empty() {
            return self.invalid_param(header, "MOTION_CTRL: payload too short");
        }

        let action = payload[0];
        let mut status = self.ping_status(header.tar_id);

        match BinaryMotionAction::from_u8(action) {
            Some(BinaryMotionAction::Play | BinaryMotionAction::RepeatPlay) => {
                status.state = BinaryPingState::Playing.as_u8();
            }
            Some(BinaryMotionAction::Stop) => {
                status.state = BinaryPingState::Stopped.as_u8();
                status.current_ms = 0;
            }
            Some(BinaryMotionAction::Pause) => {
                status.state = BinaryPingState::Stopped.as_u8();
            }
            Some(BinaryMotionAction::Seek) if payload.len() >= 5 => {
                status.current_ms =
                    u32::from_le_bytes([payload[1], payload[2], payload[3], payload[4]]);
            }
            // A SEEK without its 4-byte position, and any action the firmware does not
            // define, leave the state untouched — but still answer OK, as C# does.
            _ => {}
        }

        self.ping_statuses.insert(header.tar_id, status);

        build_ok_response(
            header.tar_id,
            header.src_id,
            BinaryCommand::MotionCtrl,
            &[action, header.tar_id],
        )
    }

    /// POWER_CTRL. Unlike MOTION_CTRL, an undefined action is rejected.
    fn handle_power_ctrl(&mut self, header: &RequestHeader, payload: &[u8]) -> Vec<u8> {
        if payload.is_empty() {
            return self.invalid_param(header, "POWER_CTRL: payload too short");
        }

        let action = payload[0];
        let mut status = self.ping_status(header.tar_id);

        match BinaryPowerAction::from_u8(action) {
            Some(BinaryPowerAction::Off) => {
                status.state = BinaryPingState::Stopped.as_u8();
                status.current_ms = 0;
                status.power_status = PowerStatus::Off;
            }
            Some(BinaryPowerAction::On) => {
                status.power_status = PowerStatus::On;
            }
            Some(BinaryPowerAction::Reboot) => {
                status.state = BinaryPingState::Stopped.as_u8();
                status.current_ms = 0;
                status.power_status = PowerStatus::On;
            }
            None => {
                return self.invalid_param(
                    header,
                    &format!("POWER_CTRL: invalid action 0x{action:02X}"),
                );
            }
        }

        self.ping_statuses.insert(header.tar_id, status);

        build_ok_response(
            header.tar_id,
            header.src_id,
            BinaryCommand::PowerCtrl,
            &[action, 0x01],
        )
    }

    /// ERROR_CLEAR — empty OK payload.
    fn handle_error_clear(&mut self, header: &RequestHeader) -> Vec<u8> {
        let mut status = self.ping_status(header.tar_id);
        status.has_error = false;
        self.ping_statuses.insert(header.tar_id, status);

        build_ok_response(header.tar_id, header.src_id, BinaryCommand::ErrorClear, &[])
    }

    /// §4.4 GET_MOTORS — full descriptor for every motor.
    fn handle_get_motors(&mut self, header: &RequestHeader) -> Vec<u8> {
        let motors = self.motors(header.tar_id);

        let mut payload = vec![0u8; 1 + motors.len() * MOTOR_DESCRIPTOR_SIZE];
        payload[0] = motors.len() as u8;

        for (index, motor) in motors.iter().enumerate() {
            let entry = &mut payload[1 + index * MOTOR_DESCRIPTOR_SIZE..][..MOTOR_DESCRIPTOR_SIZE];
            entry[0] = motor.id as u8;
            entry[1] = motor.group_id as u8;
            entry[2] = motor.sub_id as u8;
            entry[3] = encode_motor_type(&motor.motor_type);
            entry[4] = encode_motor_status(&motor.status);
            entry[5..7].copy_from_slice(&to_wire_u16(motor.position).to_le_bytes());
            entry[7..9].copy_from_slice(&to_wire_u16(motor.velocity * 100.0).to_le_bytes());
            entry[9..11].copy_from_slice(&to_wire_i16(motor.min_angle * 10.0).to_le_bytes());
            entry[11..13].copy_from_slice(&to_wire_i16(motor.max_angle * 10.0).to_le_bytes());
            entry[13..15].copy_from_slice(&to_wire_u16(motor.min_raw).to_le_bytes());
            entry[15..17].copy_from_slice(&to_wire_u16(motor.max_raw).to_le_bytes());
        }

        build_ok_response(
            header.tar_id,
            header.src_id,
            BinaryCommand::GetMotors,
            &payload,
        )
    }

    /// §4.5 GET_MOTOR_STATE — advances the simulation one tick, then reports.
    ///
    /// Odd ticks answer with motors 1 and 3 only. That is on purpose: it keeps the host-side
    /// `MotorStateMerger` honest about partial reports, which the firmware does send.
    fn handle_get_motor_state(&mut self, header: &RequestHeader) -> Vec<u8> {
        self.motors(header.tar_id);

        let tick = self
            .motor_ticks
            .get(&header.tar_id)
            .map_or(1, |previous| previous + 1);
        self.motor_ticks.insert(header.tar_id, tick);

        let motors = self.motors.get_mut(&header.tar_id).expect("seeded above");
        for motor in motors.iter_mut() {
            let step = f64::from((tick % 5) * 32);
            let next_raw = motor.position + step;
            motor.position = if next_raw > motor.max_raw {
                motor.min_raw
            } else {
                next_raw
            };
        }

        let subset: Vec<&MotorState> = if tick.is_multiple_of(2) {
            motors.iter().collect()
        } else {
            motors
                .iter()
                .filter(|motor| motor.id == 1 || motor.id == 3)
                .collect()
        };

        let mut payload = vec![0u8; 1 + subset.len() * MOTOR_STATE_SIZE];
        payload[0] = subset.len() as u8;

        for (index, motor) in subset.iter().enumerate() {
            let entry = &mut payload[1 + index * MOTOR_STATE_SIZE..][..MOTOR_STATE_SIZE];
            entry[0] = motor.id as u8;
            entry[1..3].copy_from_slice(&to_wire_u16(motor.position).to_le_bytes());
            entry[3..5].copy_from_slice(&to_wire_u16(motor.velocity * 100.0).to_le_bytes());
            entry[5] = encode_motor_status(&motor.status);
        }

        build_ok_response(
            header.tar_id,
            header.src_id,
            BinaryCommand::GetMotorState,
            &payload,
        )
    }

    /// §4.6 GET_FILES — the whole tree, flattened depth-first with parent indices.
    fn handle_get_files(&mut self, header: &RequestHeader) -> Vec<u8> {
        let payload = self.file_system(header.tar_id).get_files_payload();
        build_ok_response(
            header.tar_id,
            header.src_id,
            BinaryCommand::GetFiles,
            &payload,
        )
    }

    /// §4.7 GET_FILE.
    fn handle_get_file(&mut self, header: &RequestHeader, payload: &[u8]) -> Vec<u8> {
        if payload.len() < 2 {
            return self.invalid_param(header, "GET_FILE: payload too short");
        }

        let path_len = usize::from(u16::from_le_bytes([payload[0], payload[1]]));
        if payload.len() < 2 + path_len {
            return self.invalid_param(header, "GET_FILE: truncated path");
        }

        let path = decode_utf8(&payload[2..2 + path_len]);
        let Some(content) = self
            .file_system(header.tar_id)
            .get(&path)
            .map(str::to_owned)
        else {
            return build_error_response(
                header.tar_id,
                header.src_id,
                header.cmd,
                BinaryErrorCode::FileNotFound,
                "File not found",
            );
        };

        build_ok_response(
            header.tar_id,
            header.src_id,
            BinaryCommand::GetFile,
            &build_path_content_payload(&path, &content),
        )
    }

    /// §4.8 SAVE_FILE.
    fn handle_save_file(&mut self, header: &RequestHeader, payload: &[u8]) -> Vec<u8> {
        let Some((path, content)) = parse_path_content(payload) else {
            return self.invalid_param(header, "SAVE_FILE: invalid payload");
        };
        if path.is_empty() {
            return self.invalid_param(header, "SAVE_FILE: invalid payload");
        }

        self.file_system(header.tar_id).set(&path, &content);

        build_ok_response(
            header.tar_id,
            header.src_id,
            BinaryCommand::SaveFile,
            &encode_length_prefixed(&path),
        )
    }

    /// §4.9 VERIFY_FILE — compares with line endings normalised to LF on both sides.
    fn handle_verify_file(&mut self, header: &RequestHeader, payload: &[u8]) -> Vec<u8> {
        let Some((path, content)) = parse_path_content(payload) else {
            return self.invalid_param(header, "VERIFY_FILE: invalid payload");
        };

        let Some(stored) = self
            .file_system(header.tar_id)
            .get(&path)
            .map(str::to_owned)
        else {
            return build_error_response(
                header.tar_id,
                header.src_id,
                header.cmd,
                BinaryErrorCode::FileNotFound,
                "File not found",
            );
        };

        let matches = normalize_newlines(&stored) == normalize_newlines(&content);

        let mut response_payload = encode_length_prefixed(&path);
        response_payload.push(u8::from(matches));

        build_ok_response(
            header.tar_id,
            header.src_id,
            BinaryCommand::VerifyFile,
            &response_payload,
        )
    }

    /// SET_OPERATE_TIME — stores the payload verbatim, rewrites `Setting/MT_SC.TXT` as the firmware
    /// does, and echoes the checksum it carried.
    fn handle_set_operate_time(&mut self, header: &RequestHeader, payload: &[u8]) -> Vec<u8> {
        if payload.len() != OPERATING_HOURS_PAYLOAD_SIZE {
            return self.invalid_param(header, "SET_OPERATE_TIME: invalid payload");
        }

        let parsed = match parse_operating_hours_payload(payload) {
            Ok(parsed) => parsed,
            // C# lets the `ArgumentException` out of the handler and into
            // `ProcessBinaryCommand`'s catch-all, which answers from device 0 with CMD_ERROR
            // and `ERR_UNKNOWN`. The `(Parameter 'payload')` suffix is .NET's own.
            Err(error) => {
                return build_error_response(
                    0,
                    0,
                    BinaryCommand::Error.as_u8(),
                    BinaryErrorCode::Unknown,
                    &format!("{error} (Parameter 'payload')"),
                )
            }
        };

        self.operating_hours_payloads
            .insert(header.tar_id, payload.to_vec());
        self.file_system(header.tar_id)
            .set(MT_SC_PATH, &schedule_file_text(&parsed.days));

        build_ok_response(
            header.tar_id,
            header.src_id,
            BinaryCommand::SetOperateTime,
            &parsed.checksum.to_le_bytes(),
        )
    }

    /// GET_OPERATE_TIME — only answers once a schedule has been pushed.
    fn handle_get_operate_time(&mut self, header: &RequestHeader) -> Vec<u8> {
        match self.operating_hours_payloads.get(&header.tar_id) {
            Some(payload) => build_ok_response(
                header.tar_id,
                header.src_id,
                BinaryCommand::GetOperateTime,
                &payload.clone(),
            ),
            None => build_error_response(
                header.tar_id,
                header.src_id,
                header.cmd,
                BinaryErrorCode::FileNotFound,
                "Operating hours not found",
            ),
        }
    }

    fn invalid_param(&self, header: &RequestHeader, message: &str) -> Vec<u8> {
        build_error_response(
            header.tar_id,
            header.src_id,
            header.cmd,
            BinaryErrorCode::InvalidParam,
            message,
        )
    }
}

// ── 응답 빌더 ────────────────────────────────────────────────────────

/// `BuildOkResponse`. `src_id` is the device, `tar_id` the host — the request's ids swapped.
fn build_ok_response(src_id: u8, tar_id: u8, cmd: BinaryCommand, payload: &[u8]) -> Vec<u8> {
    build_response(src_id, tar_id, cmd.as_u8(), ResponseStatus::Ok, payload)
}

/// `BuildErrorResponse` — `code(1) + msg_len(1) + msg`, the message cut at 64 bytes.
fn build_error_response(
    src_id: u8,
    tar_id: u8,
    cmd: u8,
    code: BinaryErrorCode,
    message: &str,
) -> Vec<u8> {
    // C# truncates the UTF-8 bytes, so a multi-byte character on the boundary is cut in half.
    let message_bytes = &message.as_bytes()[..message.len().min(MAX_ERROR_MESSAGE_BYTES)];

    let mut payload = Vec::with_capacity(2 + message_bytes.len());
    payload.push(code.as_u8());
    payload.push(message_bytes.len() as u8);
    payload.extend_from_slice(message_bytes);

    build_response(src_id, tar_id, cmd, ResponseStatus::Error, &payload)
}

fn build_response(
    src_id: u8,
    tar_id: u8,
    cmd: u8,
    status: ResponseStatus,
    payload: &[u8],
) -> Vec<u8> {
    let mut frame = Vec::with_capacity(RESPONSE_HEADER_SIZE + payload.len());
    frame.push(src_id);
    frame.push(tar_id);
    frame.push(cmd);
    frame.push(status.as_u8());
    frame.extend_from_slice(&(payload.len() as u16).to_le_bytes());
    frame.extend_from_slice(payload);
    frame
}

// ── 페이로드 헬퍼 ────────────────────────────────────────────────────

/// The seven `open,close,flag` lines of `Setting/MT_SC.TXT`, Monday first, CRLF.
fn schedule_file_text(days: &[OperatingHoursDay]) -> String {
    let line = |code: &&str| {
        let (open, close) = days
            .iter()
            .find(|day| day.day_of_week == **code)
            .map_or((0, 0), |day| (day.open_minutes, day.close_minutes));
        let flag = u8::from((open, close) != (0, 0));
        format!(
            "{:02}:{:02},{:02}:{:02},{flag}\r\n",
            open / 60,
            open % 60,
            close / 60,
            close % 60
        )
    };
    ORDERED_DAYS.iter().map(line).collect()
}

/// `len(2) + bytes`.
fn encode_length_prefixed(text: &str) -> Vec<u8> {
    let bytes = text.as_bytes();
    let mut buffer = Vec::with_capacity(2 + bytes.len());
    buffer.extend_from_slice(&(bytes.len() as u16).to_le_bytes());
    buffer.extend_from_slice(bytes);
    buffer
}

/// `BuildPathContentPayload`.
fn build_path_content_payload(path: &str, content: &str) -> Vec<u8> {
    let mut buffer = encode_length_prefixed(path);
    buffer.extend_from_slice(&encode_length_prefixed(content));
    buffer
}

/// `ParsePathContent`. `None` is the C# `Ok == false`; the partially parsed path it returns
/// alongside is never used by a caller, so it is dropped here.
fn parse_path_content(payload: &[u8]) -> Option<(String, String)> {
    if payload.len() < 2 {
        return None;
    }

    let path_len = usize::from(u16::from_le_bytes([payload[0], payload[1]]));
    if payload.len() < 2 + path_len + 2 {
        return None;
    }

    let path = decode_utf8(&payload[2..2 + path_len]);
    let content_base = 2 + path_len;
    let content_len = usize::from(u16::from_le_bytes([
        payload[content_base],
        payload[content_base + 1],
    ]));
    if payload.len() < content_base + 2 + content_len {
        return None;
    }

    let content = decode_utf8(&payload[content_base + 2..content_base + 2 + content_len]);
    Some((path, content))
}

/// `Encoding.UTF8.GetString` — never fails, invalid sequences become U+FFFD.
fn decode_utf8(bytes: &[u8]) -> String {
    String::from_utf8_lossy(bytes).into_owned()
}

fn normalize_newlines(text: &str) -> String {
    text.replace("\r\n", "\n").replace('\r', "\n")
}

/// `(ushort)Math.Clamp(Math.Round(value), 0, 65535)`.
fn to_wire_u16(value: f64) -> u16 {
    round_half_even(value).clamp(0.0, f64::from(u16::MAX)) as u16
}

/// `(short)Math.Clamp(Math.Round(value), short.MinValue, short.MaxValue)`.
fn to_wire_i16(value: f64) -> i16 {
    round_half_even(value).clamp(f64::from(i16::MIN), f64::from(i16::MAX)) as i16
}

/// `Math.Round(double)` — banker's rounding, same as `acc_protocol`'s internal `round_half_even`
/// (not public there). `f64::round` rounds midpoints away from zero and would put a motor one
/// raw step off the WinUI value.
// Detecting an exact midpoint is the point of the comparison.
#[allow(clippy::float_cmp)]
fn round_half_even(value: f64) -> f64 {
    let truncated = value.trunc();
    let fraction = value - truncated;
    if fraction.abs() != 0.5 {
        return value.round();
    }

    if (truncated / 2.0).fract() == 0.0 {
        truncated
    } else {
        truncated + fraction.signum()
    }
}

// ── 기본 장치 상태 ───────────────────────────────────────────────────

/// `GetMotors`' seed list: one of each interesting shape (RC/AC/DXL, normal/error, signed range).
fn default_motors() -> Vec<MotorState> {
    vec![
        MotorState {
            id: 1,
            group_id: 1,
            sub_id: 1,
            motor_type: "RC".to_owned(),
            status: "Normal".to_owned(),
            position: 2048.0,
            velocity: 0.5,
            min_angle: 0.0,
            max_angle: 180.0,
            min_raw: 0.0,
            max_raw: 3072.0,
        },
        MotorState {
            id: 2,
            group_id: 1,
            sub_id: 2,
            motor_type: "AC".to_owned(),
            status: "Error".to_owned(),
            position: 768.0,
            velocity: 1.0,
            min_angle: 0.0,
            max_angle: 180.0,
            min_raw: 0.0,
            max_raw: 3072.0,
        },
        MotorState {
            id: 3,
            group_id: 2,
            sub_id: 1,
            motor_type: "DXL".to_owned(),
            status: "Normal".to_owned(),
            position: 0.0,
            velocity: 0.2,
            min_angle: -90.0,
            max_angle: 90.0,
            min_raw: 0.0,
            max_raw: 4095.0,
        },
    ]
}
