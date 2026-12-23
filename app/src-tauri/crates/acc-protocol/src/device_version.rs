//! What `CMD_GET_VERSION` (`0x07`) reports: the device's firmware version, the version of the
//! communication library it runs, and what kind of device it is.
//!
//! The communication library is the binary protocol plus the fragment layer — on this side the
//! `acc-protocol` and `acc-link` crates, which share one version number ([`COMM_LIB_VERSION`]). It
//! is not the XBee radio module's own firmware (`AT VR`).
//!
//! See `docs/device-version.md`.

use core::fmt;

/// Size of the `CMD_GET_VERSION` OK payload: two quads, one byte per field, plus the device kind.
/// The payload is exactly this long; any other length is rejected.
pub const DEVICE_VERSION_PAYLOAD_SIZE: usize = 9;

/// The version of this communication library: `acc-protocol`'s `Cargo.toml` version as
/// `major.minor.patch`, with `build` always 0.
///
/// `acc-link` carries the same number (`acc-xbee/tests/comm_lib_version.rs` fails when the two
/// differ). Bump both whenever either changes what goes over the air.
pub const COMM_LIB_VERSION: VersionQuad = VersionQuad::new(
    version_part(env!("CARGO_PKG_VERSION_MAJOR")),
    version_part(env!("CARGO_PKG_VERSION_MINOR")),
    version_part(env!("CARGO_PKG_VERSION_PATCH")),
    0,
);

/// One decimal part of a Cargo version. A part over 255 does not fit the wire and fails the build.
const fn version_part(text: &str) -> u8 {
    let bytes = text.as_bytes();
    let mut value = 0u8;
    let mut i = 0;
    while i < bytes.len() {
        value = value * 10 + (bytes[i] - b'0');
        i += 1;
    }
    value
}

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
    /// The communication library version the device runs.
    pub comm_lib: VersionQuad,
    /// Real board or virtual device.
    pub device_kind: DeviceKind,
}

impl DeviceVersion {
    /// Both quads, firmware first, then the kind — the wire order.
    #[must_use]
    pub const fn new(
        firmware: VersionQuad,
        comm_lib: VersionQuad,
        device_kind: DeviceKind,
    ) -> Self {
        Self {
            firmware,
            comm_lib,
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
            self.comm_lib.major,
            self.comm_lib.minor,
            self.comm_lib.patch,
            self.comm_lib.build,
            self.device_kind.as_u8(),
        ]
    }
}
