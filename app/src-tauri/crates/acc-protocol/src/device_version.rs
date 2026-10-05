//! The two four-part version numbers `CMD_GET_VERSION` (`0x07`) reports: the device firmware's,
//! and the XBee communication library's.
//!
//! "XBee 프로토콜 버전" is the version of `stm32_xbee_com` itself — the binary-protocol plus
//! fragment layer the board and this app share — not the XBee radio module's own firmware
//! (`AT VR`). It is four parts because that library versions itself that way
//! (`docs/VERSION_HISTORY.md`: "SW v1.1.17.0").
//!
//! See `docs/device-version.md`.

use core::fmt;

/// Size of the `CMD_GET_VERSION` OK payload: two quads, one byte per field.
pub const DEVICE_VERSION_PAYLOAD_SIZE: usize = 8;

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

/// What one device answers `CMD_GET_VERSION` with.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct DeviceVersion {
    /// The board's own firmware version, from the App layer.
    pub firmware: VersionQuad,
    /// The `stm32_xbee_com` communication library version the board was built against.
    pub protocol: VersionQuad,
}

impl DeviceVersion {
    /// Both quads, firmware first.
    #[must_use]
    pub const fn new(firmware: VersionQuad, protocol: VersionQuad) -> Self {
        Self { firmware, protocol }
    }

    /// The 8-byte OK payload: the firmware quad, then the protocol quad. Each field is one byte,
    /// so there is no endianness inside the payload — only the header's `payload_len` is u16 LE.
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
        ]
    }
}
