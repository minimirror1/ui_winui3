//! What `CMD_GET_VERSION` (`0x07`) reports: the device's firmware version, its protocol version,
//! and what kind of device it is.
//!
//! The protocol version is the release number of the communication library — the binary protocol
//! plus the fragment layer — and is raised by hand in [`PROTOCOL_VERSION`]. It is not the XBee
//! radio module's own firmware (`AT VR`).
//!
//! See `docs/device-version.md`.

use core::fmt;

/// Size of the `CMD_GET_VERSION` OK payload: two quads, one byte per field, plus the device kind.
/// The payload is exactly this long; any other length is rejected.
pub const DEVICE_VERSION_PAYLOAD_SIZE: usize = 9;

/// 프로토콜 버전. VD로 만든 통신 라이브러리를 배포할 때 직접 올립니다.
///
/// 배포할 때 고치는 곳은 여기 하나입니다. 크레이트 버전(`Cargo.toml`)과는 관계없습니다.
pub const PROTOCOL_VERSION: VersionQuad = VersionQuad::new(1, 0, 0, 0);

/// `major.minor.patch.build`, one byte each.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct VersionQuad {
    /// First part.
    pub major: u8,
    /// Second part.
    pub minor: u8,
    /// Third part.
    pub patch: u8,
    /// Fourth part.
    pub build: u8,
}

impl VersionQuad {
    /// The quad `major.minor.patch.build`.
    #[must_use]
    pub const fn new(major: u8, minor: u8, patch: u8, build: u8) -> Self {
        Self {
            major,
            minor,
            patch,
            build,
        }
    }
}

impl fmt::Display for VersionQuad {
    /// `"1.1.17.0"` — decimal, four parts, no padding and no `v` prefix.
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(
            f,
            "{}.{}.{}.{}",
            self.major, self.minor, self.patch, self.build
        )
    }
}

/// What answered: a real board or a simulator.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DeviceKind {
    /// `0x01` — a real STM32 board.
    Stm32,
    /// `0x02` — the VD virtual device.
    Virtual,
    /// A byte this build does not define. Kept, not rejected: a newer device's two versions are
    /// still readable.
    Unknown(u8),
}

impl DeviceKind {
    /// The kind a wire byte names.
    #[must_use]
    pub const fn from_u8(value: u8) -> Self {
        match value {
            0x01 => Self::Stm32,
            0x02 => Self::Virtual,
            other => Self::Unknown(other),
        }
    }

    /// The byte this kind occupies on the wire.
    #[must_use]
    pub const fn as_u8(self) -> u8 {
        match self {
            Self::Stm32 => 0x01,
            Self::Virtual => 0x02,
            Self::Unknown(value) => value,
        }
    }
}

impl fmt::Display for DeviceKind {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Stm32 => f.write_str("STM32"),
            Self::Virtual => f.write_str("VD"),
            Self::Unknown(value) => write!(f, "Unknown(0x{value:02X})"),
        }
    }
}

/// What one device answers `CMD_GET_VERSION` with.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct DeviceVersion {
    /// The device's own firmware version, from the App layer.
    pub firmware: VersionQuad,
    /// The protocol version the device speaks ([`PROTOCOL_VERSION`] on this side).
    pub protocol: VersionQuad,
    /// Real board or virtual device.
    pub device_kind: DeviceKind,
}

impl DeviceVersion {
    /// Both quads, firmware first, then the kind — the wire order.
    #[must_use]
    pub const fn new(
        firmware: VersionQuad,
        protocol: VersionQuad,
        device_kind: DeviceKind,
    ) -> Self {
        Self {
            firmware,
            protocol,
            device_kind,
        }
    }

    /// The 9-byte OK payload. Each field is one byte, so there is no endianness inside the
    /// payload — only the header's `payload_len` is u16 LE.
    #[must_use]
    pub const fn to_payload(self) -> [u8; DEVICE_VERSION_PAYLOAD_SIZE] {
        [
            self.firmware.major,
            self.firmware.minor,
            self.firmware.patch,
            self.firmware.build,
            self.protocol.major,
            self.protocol.minor,
            self.protocol.patch,
            self.protocol.build,
            self.device_kind.as_u8(),
        ]
    }
}
