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
//! [`service`] and [`serial`] are the orchestration layer on top: [`XBeeService`] routes RF data
//! between `acc-link`'s receiver and transmitter, paces a `SendPlan` and waits for DONE, and
//! [`SerialService`] puts the binary protocol on top of that with the virtual-mode branch, the
//! per-device gate and the sliding response timeout. [`session`] is the singleton *lifetime*
//! around that service — one connected [`SerialService`] held from `ConnectAsync` to
//! `Disconnect` instead of one built per command.
//!
//! Everything except [`port`] is I/O-free in the sense that matters for tests: [`transport`],
//! [`service`] and [`serial`] reach the wire only through the [`SerialLink`] trait and the clock
//! only through [`Clock`], so the whole stack runs against an in-memory link and a manual clock.
//! Deviations from the C# behaviour are listed in `README.md`.

#![forbid(unsafe_code)]

pub mod blocking;
pub mod builder;
pub mod clock;
pub mod comm_log;
pub mod correlation;
pub mod device;
pub mod error;
pub mod frame;
pub mod gate;
pub mod motor_poll;
pub mod parser;
pub mod polling;
pub mod port;
pub mod progress;
pub mod push_profile;
pub mod serial;
pub mod service;
pub mod session;
pub mod status_policy;
pub mod status_poll;
pub mod transport;
pub mod virtual_xbee;

pub use builder::{BuiltFrame, FrameBuilder};
pub use clock::{Clock, SystemClock};
pub use correlation::{ResponseCorrelator, ResponseKey, SlidingDeadline};
pub use device::{DeviceEvent, XBeeDevice};
pub use error::{is_link_lost, SerialError};
pub use frame::{
    ApiFrame, AtCommandResponseFrame, DeliveryStatus, ExplicitRxFrame, FramePayload, RxPacketFrame,
    TxRequestFrame, TxStatusFrame, BROADCAST_ADDRESS_64,
};
pub use gate::DeviceCommandGate;
pub use motor_poll::{MotorPollingPoller, MotorPollingSettings, MotorPollingTarget, MotorStatusSink};
pub use parser::{FrameParser, ParseError, ParseEvent};
pub use polling::{BoxFuture, LoopSupervisor, TaskSpawner, TokioSpawner};
pub use port::{SerialLink, SerialPortLink};
pub use progress::{ExchangeProgress, ProgressDirection, ProgressObserver};
pub use push_profile::{estimate_push, ExchangeTuning, PushEstimate, PushProfile};
pub use serial::{SerialConfig, SerialService};
pub use service::{ServiceEvent, XBeeService};
pub use session::SerialSession;
pub use status_poll::{DeviceStatusPingSink, DeviceStatusPoller, DeviceStatusSink, StatusPollingSettings};
pub use transport::XBeeTransport;
pub use virtual_xbee::{VirtualXBeeLink, BOARD64, HOST64};
