//! The I/O-free half of `Core/Transport/XBeeDevice.cs`: frame construction, frame-id
//! correlation, and the projection of parsed frames onto the events the application layer
//! consumes.
//!
//! The C# class owns a `SerialPortWrapper` and completes `TaskCompletionSource`es; here the
//! bytes to write are returned to the caller and the responses come back as
//! [`DeviceEvent`] values. [`crate::transport::XBeeTransport`] bolts this onto a real port.

use std::collections::HashSet;
use std::time::Instant;

use crate::builder::{BuiltFrame, FrameBuilder};
use crate::frame::{
    AtCommandResponseFrame, FramePayload, RxPacketFrame, TxRequestFrame, TxStatusFrame,
};
use crate::parser::{FrameParser, ParseError, ParseEvent};

/// What arriving bytes meant.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DeviceEvent {
    /// RF data from a remote device. A 0x91 Explicit Rx Indicator is normalised into the same
    /// shape, exactly as `XBeeDevice.HandleFrame` does before raising `OnRxPacketReceived`.
    RxPacket(RxPacketFrame),
    /// A TX Status whose frame id matched an outstanding [`XBeeDevice::begin_send_data`].
    TxStatus(TxStatusFrame),
    /// An AT Command Response whose frame id matched an outstanding
    /// [`XBeeDevice::begin_at_command`].
    AtResponse(AtCommandResponseFrame),
    /// A parse failure. C# forwards these to `OnError`, which nothing in WinUI subscribes to.
    ParseError(ParseError),
}

/// Frame construction and response correlation for one XBee module.
#[derive(Debug, Clone)]
pub struct XBeeDevice {
    builder: FrameBuilder,
    parser: FrameParser,
    pending_tx_status: HashSet<u8>,
    pending_at_response: HashSet<u8>,
    /// When the module last sent a frame of any kind.
    last_module_frame: Option<Instant>,
}

impl Default for XBeeDevice {
    fn default() -> Self {
        Self::new()
    }
}

impl XBeeDevice {
    /// A device with an empty parser and no outstanding responses.
    #[must_use]
    pub fn new() -> Self {
        Self {
            builder: FrameBuilder::new(),
            parser: FrameParser::new(),
            pending_tx_status: HashSet::new(),
            pending_at_response: HashSet::new(),
            last_module_frame: None,
        }
    }

    /// Whether the module has sent a frame since `since`: a TX Status, received data, an AT
    /// Command Response, anything.
    #[must_use]
    pub fn heard_since(&self, since: Instant) -> bool {
        self.last_module_frame.is_some_and(|at| at >= since)
    }

    /// `SendDataAsync`'s framing half: build the TX Request and record its frame id so the
    /// matching TX Status is surfaced. The caller writes [`BuiltFrame::bytes`] and, when it
    /// gives up waiting, calls [`XBeeDevice::forget_tx_status`].
    pub fn begin_send_data(&mut self, dest_address64: u64, data: &[u8]) -> BuiltFrame {
        let built = self.builder.build_tx_request(&TxRequestFrame {
            dest_address64,
            rf_data: data.to_vec(),
            ..TxRequestFrame::default()
        });
        self.pending_tx_status.insert(built.frame_id);
        built
    }

    /// `SendDataNoWait`'s framing half.
    ///
    /// The returned frame id is non-zero — see [`FrameBuilder::build_tx_request`] — but it is
    /// not recorded, so the TX Status the XBee sends back is dropped, as in C#.
    pub fn send_data_no_wait(&mut self, dest_address64: u64, data: &[u8]) -> BuiltFrame {
        self.builder.build_tx_request(&TxRequestFrame {
            dest_address64,
            rf_data: data.to_vec(),
            ..TxRequestFrame::default()
        })
    }

    /// `SendAtCommandAsync`'s framing half: take the next frame id, build the AT Command, and
    /// record the id so the response is surfaced.
    pub fn begin_at_command(&mut self, command: [u8; 2], parameter: Option<&[u8]>) -> BuiltFrame {
        let frame_id = self.builder.next_frame_id();
        let built = self.builder.build_at_command(frame_id, command, parameter);
        self.pending_at_response.insert(built.frame_id);
        built
    }

    /// Stop expecting a TX Status for `frame_id` — the `finally` block of `SendDataAsync`.
    pub fn forget_tx_status(&mut self, frame_id: u8) {
        self.pending_tx_status.remove(&frame_id);
    }

    /// Stop expecting an AT Command Response for `frame_id` — the `finally` block of
    /// `SendAtCommandAsync`.
    pub fn forget_at_response(&mut self, frame_id: u8) {
        self.pending_at_response.remove(&frame_id);
    }

    /// `SerialPortWrapper.OnDataReceived` → `ApiFrameParser.ProcessBytes` → `HandleFrame`.
    pub fn handle_bytes(&mut self, data: &[u8]) -> Vec<DeviceEvent> {
        let mut events = Vec::new();

        for event in self.parser.process_bytes(data) {
            match event {
                ParseEvent::Error(err) => events.push(DeviceEvent::ParseError(err)),
                ParseEvent::Frame(frame) => {
                    // What a module sends has the top bit of its type set, so an echo of what
                    // was written to the port does not count.
                    if frame.frame_type >= 0x80 {
                        self.last_module_frame = Some(Instant::now());
                    }
                    match frame.payload {
                        FramePayload::RxPacket(rx) => events.push(DeviceEvent::RxPacket(rx)),
                        FramePayload::ExplicitRx(explicit) => {
                            events.push(DeviceEvent::RxPacket(explicit.to_rx_packet()));
                        }
                        FramePayload::TxStatus(status) => {
                            if self.pending_tx_status.remove(&status.frame_id) {
                                events.push(DeviceEvent::TxStatus(status));
                            }
                        }
                        FramePayload::AtResponse(response) => {
                            if self.pending_at_response.remove(&response.frame_id) {
                                events.push(DeviceEvent::AtResponse(response));
                            }
                        }
                        // Unhandled frame type, or a body too short to decode: C# raises no
                        // event.
                        FramePayload::None => {}
                    }
                }
            }
        }

        events
    }

    /// `ResetParser` — drop the partial frame and abandon every outstanding response.
    pub fn reset(&mut self) {
        self.parser.reset();
        self.pending_tx_status.clear();
        self.pending_at_response.clear();
    }

    /// Whether a TX Status for `frame_id` is still expected.
    #[must_use]
    pub fn is_tx_status_pending(&self, frame_id: u8) -> bool {
        self.pending_tx_status.contains(&frame_id)
    }

    /// Whether an AT Command Response for `frame_id` is still expected.
    #[must_use]
    pub fn is_at_response_pending(&self, frame_id: u8) -> bool {
        self.pending_at_response.contains(&frame_id)
    }
}

/// `ReadAddress64Async`'s register check: the first four bytes of a successful AT response,
/// big endian.
///
/// `None` when the response failed or carried fewer than four bytes — the case C# reports by
/// giving up and leaving the address at 0. Extra bytes are ignored, as in C#.
#[must_use]
pub fn at_register_u32(response: &AtCommandResponseFrame) -> Option<u32> {
    if !response.is_success() || response.data.len() < 4 {
        return None;
    }

    Some(u32::from_be_bytes([
        response.data[0],
        response.data[1],
        response.data[2],
        response.data[3],
    ]))
}
