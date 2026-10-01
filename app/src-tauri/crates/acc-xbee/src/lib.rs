//! XBee transport: API Mode 2 frame building and parsing, frame-id correlation, the serial
//! port wrapper, the per-device command gate, and the response-correlation helpers the service
//! layer waits on.
//!
//! Faithful port of `legacy-winui/AnimatronicsControlCenter/AnimatronicsControlCenter/Core/Transport/*.cs`,
//! plus `Infrastructure/DeviceCommandGate.cs` and the correlation/timeout half of
//! `Infrastructure/SerialService.cs`.
//!
//! **API Mode 2 is the whole game.** The XBee modules are configured `AP=2`, so every byte after
//! the start delimiter that happens to be `0x7E`, `0x7D`, `0x11` or `0x13` is sent as `0x7D`
//! followed by the byte XORed with `0x20`. Length and checksum are computed on the *unescaped*
//! frame data. Getting this wrong produces frames the radio silently ignores, which is why
//! [`builder`] and [`parser`] are pinned by golden-byte tests.
//!
//! Everything except [`port`] and [`transport`] is I/O-free: [`builder`], [`parser`],
//! [`device`], [`correlation`] and [`gate`] can be unit-tested without a radio. Deviations from
//! the C# behaviour are listed in `README.md`.

#![forbid(unsafe_code)]

pub mod builder;
pub mod correlation;
pub mod device;
pub mod error;
pub mod frame;
pub mod gate;
pub mod parser;
pub mod port;
pub mod transport;

pub use builder::{BuiltFrame, FrameBuilder};
pub use correlation::{ResponseCorrelator, ResponseKey, SlidingDeadline};
pub use device::{DeviceEvent, XBeeDevice};
pub use error::SerialError;
pub use frame::{
    ApiFrame, AtCommandResponseFrame, DeliveryStatus, ExplicitRxFrame, FramePayload, RxPacketFrame,
    TxRequestFrame, TxStatusFrame, BROADCAST_ADDRESS_64,
};
pub use gate::DeviceCommandGate;
pub use parser::{FrameParser, ParseError, ParseEvent};
pub use port::{SerialLink, SerialPortLink};
pub use transport::XBeeTransport;
