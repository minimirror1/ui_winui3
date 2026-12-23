//! Fragment link layer: CRC-16, fragment protocol v1, and the session/transmitter/receiver state
//! machines that carry a message over an XBee RF hop.
//!
//! Faithful port of `legacy-winui/AnimatronicsControlCenter/AnimatronicsControlCenter/Core/Link/*.cs`.
//! It performs no I/O and holds no clock: the C# `IXBeeTransport` calls and `event Action<...>`
//! callbacks become values returned to the caller, and `DateTime.UtcNow` becomes a
//! [`session::Millis`] argument. Driving the frames onto a serial port, pacing them, and running
//! the cleanup tick are `acc-xbee`'s job.
//!
//! The timing and sizing constants — 13-byte header, 30-byte payload, 10 KiB message, 500 ms
//! fragment timeout, 30 s session timeout, 200 ms NACK interval, 10 NACK rounds — are the
//! interoperability contract with the firmware and live in [`fragment`]. Deviations from the C#
//! behaviour are listed in `README.md`.

#![forbid(unsafe_code)]

/// This crate's version. Together with `acc-protocol` it is the communication library, and both
/// carry the same number (`acc_protocol::device_version::COMM_LIB_VERSION`).
pub const CRATE_VERSION: &str = env!("CARGO_PKG_VERSION");

pub mod crc16;
pub mod error;
pub mod fragment;
pub mod receiver;
pub mod session;
pub mod transmitter;

pub use error::LinkError;
pub use fragment::{FragmentHeader, FragmentType, NackMessage};
pub use receiver::{DropReason, FragmentReceiver, RxEvent};
pub use session::{Millis, RxSession, SessionManager, SessionTimeout, TxSession};
pub use transmitter::{FragmentTransmitter, NackOutcome, SendPlan};
