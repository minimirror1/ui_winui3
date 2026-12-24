//! Port of `legacy-winui/.../Core/Protocol/BinaryProtocol.cs`.
//!
//! Wire enums, size constants and the parsed header shapes. The `§` references in the
//! comments are the firmware spec sections the C# original cites
//! (see `docs/protocols/binary-protocol-spec.md`).

use core::fmt;

/// Declares a firmware enum together with the byte conversions the C# casts rely on.
///
/// C# reaches the wire through unchecked `(Enum)byte` casts, so an undefined byte survives
/// parsing and prints as its decimal value. `from_u8` + `label` reproduce both halves of
/// that behaviour without smuggling invalid values into the Rust enum.
macro_rules! wire_enum {
    (
        $(#[$meta:meta])*
        pub enum $name:ident { $($variant:ident = $value:literal),+ $(,)? }
    ) => {
        $(#[$meta])*
        #[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
        #[repr(u8)]
        pub enum $name { $($variant = $value),+ }

        impl $name {
            /// The byte this variant occupies on the wire.
            pub const fn as_u8(self) -> u8 {
                self as u8
            }

            /// `None` when the firmware enum does not define `value`.
            pub const fn from_u8(value: u8) -> Option<Self> {
                match value {
                    $($value => Some($name::$variant),)+
                    _ => None,
                }
            }

            /// The C# member name. The serial-monitor decoder prints these verbatim.
            pub const fn name(self) -> &'static str {
                match self {
                    $($name::$variant => stringify!($variant),)+
                }
            }

            /// Mirrors C# `((Enum)value).ToString()`: the member name, or the decimal value
            /// when the byte is undefined.
            pub fn label(value: u8) -> String {
                match Self::from_u8(value) {
                    Some(parsed) => parsed.name().to_owned(),
                    None => value.to_string(),
                }
            }
        }

        impl fmt::Display for $name {
            fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
                f.write_str(self.name())
            }
        }
    };
}

wire_enum! {
    /// §3.1 Command (uint8)
    pub enum BinaryCommand {
        Ping = 0x01,
        Pong = 0x02,
        Move = 0x03,
        MotionCtrl = 0x04,
        PowerCtrl = 0x05,
        ErrorClear = 0x06,
        // `0x07` is NOT in the current `stm32_xbee_com` firmware: `.ref/stm32_xbee_com`'s
        // `Inc/binary_com.h` jumps from `0x06` straight to `0x10`, leaving `0x07`-`0x0F` unused.
        // This is the contract STM32 should implement later for the version query; see
        // docs/device-version.md.
        GetVersion = 0x07,
        // `0x08` is NOT in the current `stm32_xbee_com` firmware either. It resets the device's
        // MCU (controller board); `PowerCtrl` with `BinaryPowerAction::Reboot` cycles the power
        // relay instead. See binary-protocol-spec.md §4.12.
        Reboot = 0x08,
        GetMotors = 0x10,
        GetMotorState = 0x11,
        GetFiles = 0x20,
        GetFile = 0x21,
        SaveFile = 0x22,
        VerifyFile = 0x23,
        // `0x24`-`0x29` are NOT in the current `stm32_xbee_com` firmware: `.ref/stm32_xbee_com`'s
        // `Inc/binary_com.h` leaves `0x24`-`0x2F` unused. These six are the contract STM32
        // should implement later for chunked motion-file transfer; see
        // docs/motion-file-transfer.md.
        ReadFileChunk = 0x24,
        FileCrc32 = 0x25,
        WriteFileBegin = 0x26,
        WriteFileChunk = 0x27,
        WriteFileCommit = 0x28,
        // Query, resume or discard an interrupted `WriteFileBegin` transfer: `crate::write_resume`.
        WriteFileResume = 0x29,
        SetOperateTime = 0x30,
        GetOperateTime = 0x31,
        // "지원하지 않는 CMD": a response only. Its one payload byte is the opcode the device
        // refused, which `CMD_ERROR` cannot carry. See binary-protocol-spec.md §4.11.
        Unsupported = 0xFD,
        Error = 0xFF,
    }
}

wire_enum! {
    /// §3.2 ResponseStatus (uint8)
    pub enum ResponseStatus {
        Ok = 0x00,
        Error = 0x01,
    }
}

wire_enum! {
    /// §3.3 MotorType (uint8).
    ///
    /// The names are the firmware's own, so the acronym-casing lint is off here rather than
    /// renaming values that have to stay comparable with the device.
    #[allow(clippy::upper_case_acronyms)]
    pub enum BinaryMotorType {
        Null = 0x00,
        RC = 0x01,
        AC = 0x02,
        BL = 0x03,
        ZER = 0x04,
        DXL = 0x05,
        AC2 = 0x06,
    }
}

wire_enum! {
    /// §3.4 MotorStatus (uint8)
    pub enum BinaryMotorStatus {
        Normal = 0x00,
        Error = 0x01,
        Overload = 0x02,
        Disconnected = 0x03,
    }
}

wire_enum! {
    /// §3.5 MotionAction (uint8)
    pub enum BinaryMotionAction {
        Play = 0x00,
        Stop = 0x01,
        Pause = 0x02,
        Seek = 0x03,
        RepeatPlay = 0x04,
    }
}

wire_enum! {
    /// POWER_CTRL action (uint8)
    pub enum BinaryPowerAction {
        Off = 0x00,
        On = 0x01,
        Reboot = 0x02,
    }
}

wire_enum! {
    /// §3.6 ErrorCode (uint8)
    ///
    /// `UnknownCmd` is only what boards from before `CMD_UNSUPPORTED` send; a device on the current
    /// communication library refuses an opcode with [`BinaryCommand::Unsupported`] instead.
    pub enum BinaryErrorCode {
        Unknown = 0x00,
        InvalidInput = 0x01,
        UnknownCmd = 0x02,
        InvalidParam = 0x03,
        FileNotFound = 0x04,
        MotorNotFound = 0x05,
        ResponseTooLarge = 0x06,
        TxBusy = 0x07,
    }
}

wire_enum! {
    /// PING/PONG motion state (uint8)
    pub enum BinaryPingState {
        Stopped = 0x00,
        Playing = 0x01,
        InitBusy = 0x02,
        InitDone = 0x03,
        Error = 0x04,
    }
}

// ── 헤더 크기 상수 (BinaryProtocolConst) ─────────────────────────────

/// `src(1)+tar(1)+cmd(1)+payload_len(2)`
pub const REQUEST_HEADER_SIZE: usize = 5;
/// `src(1)+tar(1)+cmd(1)+status(1)+payload_len(2)`
pub const RESPONSE_HEADER_SIZE: usize = 6;
/// Size of the `CMD_UNSUPPORTED` payload: the refused opcode.
pub const UNSUPPORTED_PAYLOAD_SIZE: usize = 1;
/// Mandatory part of a PONG payload; one or two optional bytes may follow.
pub const PONG_PAYLOAD_SIZE: usize = 10;
/// Size of the optional PING time payload.
pub const PING_TIME_PAYLOAD_SIZE: usize = 12;
/// Size of the SET_OPERATE_TIME / GET_OPERATE_TIME payload.
pub const OPERATING_HOURS_PAYLOAD_SIZE: usize = 43;
/// `time_fmt` value meaning "local civil time with a UTC offset".
pub const PING_TIME_FORMAT_LOCAL: u8 = 0x01;
/// Firmware `APP_PATH_MAX_LEN` — buffer size, NUL included.
pub const APP_PATH_MAX_LEN: usize = 128;
/// Firmware `APP_CONTENT_MAX_LEN` — buffer size, NUL included.
pub const APP_CONTENT_MAX_LEN: usize = 2048;
/// Longest path the device accepts, in UTF-8 bytes.
pub const MAX_PATH_UTF8_BYTES: usize = APP_PATH_MAX_LEN - 1;
/// Longest file content the device accepts, in UTF-8 bytes.
pub const MAX_CONTENT_UTF8_BYTES: usize = APP_CONTENT_MAX_LEN - 1;
/// 장치가 한 프레임으로 주고받을 수 있는 최대 바이트.
///
/// 펌웨어의 `BIN_TX_BUFFER_SIZE` 와 `FRAG_MAX_MESSAGE_SIZE` 가 둘 다 4096 이라 그 값이
/// 상한이다. `APP_CONTENT_MAX_LEN` 을 올릴 때는 최악 경로(`MAX_PATH_UTF8_BYTES`) 기준으로
/// 이 한계를 넘지 않아야 한다.
pub const DEVICE_FRAME_MAX_BYTES: usize = 4096;
/// `src_id` the PC uses.
pub const HOST_ID: u8 = 0;
/// `tar_id` that addresses every device.
pub const BROADCAST_ID: u8 = 0xFF;
/// Lowest `tar_id` that addresses a single device (`HOST_ID` + 1).
pub const UNICAST_MIN: u8 = 1;
/// Highest `tar_id` that addresses a single device (`BROADCAST_ID` - 1).
pub const UNICAST_MAX: u8 = 254;

/// A device id outside `UNICAST_MIN..=UNICAST_MAX`; carries the rejected value.
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
#[error("device id must be 1–254 (got {0})")]
pub struct InvalidDeviceId(pub i64);

/// Checks that `id` addresses exactly one device: never the host (0), never broadcast (255),
/// never something that would wrap or clamp into either.
pub fn parse_unicast_device_id(id: impl Into<i64>) -> Result<u8, InvalidDeviceId> {
    let id = id.into();
    match u8::try_from(id) {
        Ok(value) if (UNICAST_MIN..=UNICAST_MAX).contains(&value) => Ok(value),
        _ => Err(InvalidDeviceId(id)),
    }
}

// ── 파싱된 헤더 ──────────────────────────────────────────────────────

/// 요청 헤더 (parsed).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct RequestHeader {
    /// Sender id.
    pub src_id: u8,
    /// Recipient id.
    pub tar_id: u8,
    /// Raw command byte. C# stores an unchecked `(BinaryCommand)` cast, so bytes the
    /// firmware does not define survive parsing; see [`RequestHeader::command`].
    pub cmd: u8,
    /// Declared payload length — not yet checked against the buffer.
    pub payload_len: u16,
}

impl RequestHeader {
    /// The command, or `None` when [`RequestHeader::cmd`] is undefined.
    pub const fn command(&self) -> Option<BinaryCommand> {
        BinaryCommand::from_u8(self.cmd)
    }

    /// `header.Cmd.ToString()`.
    pub fn command_label(&self) -> String {
        BinaryCommand::label(self.cmd)
    }
}

/// 응답 헤더 (parsed).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct ResponseHeader {
    /// Sender id.
    pub src_id: u8,
    /// Recipient id.
    pub tar_id: u8,
    /// Raw command byte; see [`RequestHeader::cmd`].
    pub cmd: u8,
    /// Raw status byte. Undefined values survive parsing, as in C#.
    pub status: u8,
    /// Declared payload length — not yet checked against the buffer.
    pub payload_len: u16,
}

impl ResponseHeader {
    /// The command, or `None` when [`ResponseHeader::cmd`] is undefined.
    pub const fn command(&self) -> Option<BinaryCommand> {
        BinaryCommand::from_u8(self.cmd)
    }

    /// The status, or `None` when [`ResponseHeader::status`] is undefined.
    pub const fn status(&self) -> Option<ResponseStatus> {
        ResponseStatus::from_u8(self.status)
    }

    /// `header.Cmd.ToString()`.
    pub fn command_label(&self) -> String {
        BinaryCommand::label(self.cmd)
    }

    /// `header.Status.ToString()`.
    pub fn status_label(&self) -> String {
        ResponseStatus::label(self.status)
    }

    /// `BinaryDeserializer.IsOk` — true only for the exact `Ok` byte.
    pub const fn is_ok(&self) -> bool {
        self.status == ResponseStatus::Ok.as_u8()
    }
}

/// `PongStatus.PowerStatus`, which the C# original carries as the literal `"ON"` / `"OFF"`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum PowerStatus {
    /// `"OFF"` — also the value used when the device omits the byte.
    #[default]
    Off,
    /// `"ON"`.
    On,
}

impl PowerStatus {
    /// The string the WinUI build stores and compares against.
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Off => "OFF",
            Self::On => "ON",
        }
    }
}

impl fmt::Display for PowerStatus {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

/// Decoded §4.1 PONG payload.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct PongStatus {
    /// Raw [`BinaryPingState`] byte; undefined values survive, as in C#.
    pub state: u8,
    /// Firmware init progress byte.
    pub init_state: u8,
    /// Motion playback position, milliseconds.
    pub current_ms: u32,
    /// Motion total length, milliseconds.
    pub total_ms: u32,
    /// Optional 11th byte; `Off` when absent.
    pub power_status: PowerStatus,
    /// Optional 12th byte; `false` when absent.
    pub has_error: bool,
}

impl PongStatus {
    /// The motion state, or `None` when [`PongStatus::state`] is undefined.
    pub const fn ping_state(&self) -> Option<BinaryPingState> {
        BinaryPingState::from_u8(self.state)
    }
}

/// Civil local time as it travels on the wire.
///
/// `BinarySerializer.EncodePing` reads exactly these fields off a `DateTimeOffset`; resolving
/// an IANA zone into them (DST included) is the timezone catalog's job and lands in
/// `acc-core`, so this crate stays free of a calendar dependency.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct LocalTimestamp {
    /// Calendar year.
    pub year: i32,
    /// Month, 1-12.
    pub month: u32,
    /// Day of month, 1-31.
    pub day: u32,
    /// Hour, 0-23.
    pub hour: u32,
    /// Minute, 0-59.
    pub minute: u32,
    /// Second, 0-59.
    pub second: u32,
    /// `DateTimeOffset.Offset.TotalMinutes`.
    pub utc_offset_minutes: i32,
}

/// Optional PING time payload (`PingTimePayload`).
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct PingTimePayload {
    /// Two-letter country code; normalised to upper case when encoded.
    pub country_code: String,
    /// Local civil time plus its UTC offset.
    pub timestamp: LocalTimestamp,
}

impl PingTimePayload {
    /// Convenience constructor.
    pub fn new(country_code: impl Into<String>, timestamp: LocalTimestamp) -> Self {
        Self {
            country_code: country_code.into(),
            timestamp,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unicast_device_id_accepts_only_1_to_254() {
        assert_eq!(parse_unicast_device_id(1), Ok(1));
        assert_eq!(parse_unicast_device_id(254), Ok(254));
        assert_eq!(parse_unicast_device_id(42_i64), Ok(42));
        for bad in [
            0_i64,
            255,
            300,
            -1,
            i64::from(i32::MAX),
            i64::from(i32::MIN),
        ] {
            assert_eq!(
                parse_unicast_device_id(bad),
                Err(InvalidDeviceId(bad)),
                "{bad}"
            );
        }
        assert_eq!(
            parse_unicast_device_id(i32::MAX),
            Err(InvalidDeviceId(i64::from(i32::MAX)))
        );
    }

    #[test]
    fn invalid_device_id_message_names_the_value() {
        assert_eq!(
            parse_unicast_device_id(255).unwrap_err().to_string(),
            "device id must be 1–254 (got 255)"
        );
        assert_eq!(
            parse_unicast_device_id(-1).unwrap_err().to_string(),
            "device id must be 1–254 (got -1)"
        );
        assert_eq!(UNICAST_MIN, HOST_ID + 1);
        assert_eq!(UNICAST_MAX, BROADCAST_ID - 1);
    }
}
