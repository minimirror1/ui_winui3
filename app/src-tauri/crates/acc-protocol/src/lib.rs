//! Pure logic for the Animatronics Control Center binary protocol: wire enums, encoders,
//! decoders, the serial-monitor packet decoder, the firmware file-safety checks, and the
//! operating-hours / motor values those carry.
//!
//! This is a faithful port of `legacy-winui/AnimatronicsControlCenter/AnimatronicsControlCenter/Core/Protocol/*.cs`
//! (plus `Core/Motors/*` and the device-facing half of `Core/OperatingHours/*`). It performs no
//! I/O and knows nothing about serial ports, XBee, or fragmentation — those live in `acc-link`
//! and `acc-xbee`.
//!
//! Byte-for-byte compatibility with the firmware is the whole point, so where C# behaviour
//! depends on a .NET detail (banker's rounding in `Math.Round`, `Encoding.UTF8.GetString`
//! replacing invalid sequences, `(Enum)byte` casts keeping undefined values) the port reproduces
//! that detail rather than the more obvious Rust equivalent. Deviations are listed in `README.md`.

#![forbid(unsafe_code)]

pub mod compliance;
pub mod crc32;
pub mod deserializer;
pub mod device_version;
pub mod error;
pub mod error_text;
pub mod firmware;
pub mod message_code;
pub mod motion;
pub mod motors;
pub mod mt_sc;
pub mod operating_hours;
pub mod packet_decoder;
pub mod proto;
pub mod relay;
pub mod serializer;
pub mod write_resume;

mod wire;

pub use error::ProtocolError;
pub use packet_decoder::BinaryPacketDecodeResult;
pub use proto::*;
