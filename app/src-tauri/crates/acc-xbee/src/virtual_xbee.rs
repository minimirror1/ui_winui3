//! The XBee module of a board that has none: ACC on one end of a USB-UART cable, the board's UART
//! on the other (one cable, one board).
//!
//! [`VirtualXBeeLink`] sits between the port and [`crate::transport::XBeeTransport`], so everything
//! above it (fragments, DONE/NACK, TX Status pacing, motion transfers) runs as it does over radio.
//! Both sides speak API Mode 2.
//!
//! | From | Frame | What happens |
//! |---|---|---|
//! | ACC | 0x10 TX Request | the board gets a 0x90 RX Packet from [`HOST64`]; ACC gets a successful 0x8B once the port has taken it |
//! | ACC | 0x08 AT Command | ACC gets a 0x88; the board never sees it |
//! | board | 0x10 TX Request | ACC gets a 0x90 RX Packet from [`BOARD64`] |
//! | board | 0x08, or 0x10 with a frame id | the board is answered too (the reference firmware sends neither) |
//!
//! A successful 0x8B means "written to the port", not "received by the board". A lost frame is
//! repaired the way it is over radio: by NACK and by the DONE and response timeouts.
//!
//! The firmware parser does not resynchronise on a `0x7E` inside a frame, so one cut frame costs
//! the next one too. [`SerialLink::clear_buffers`], which runs once as a connection opens and may
//! itself cut a frame, therefore ends by writing [`RESYNC_BYTES`] zeros: more than the longest
//! frame, ignored by a parser that is waiting for a start delimiter.

use std::collections::VecDeque;
use std::sync::Arc;

use acc_core::traffic::{TrafficDirection, TrafficTap};

use crate::builder::build_frame;
use crate::error::SerialError;
use crate::frame::{
    frame_type, ApiFrame, DeliveryStatus, BROADCAST_ADDRESS_64, UNKNOWN_ADDRESS_16,
};
use crate::parser::{FrameParser, ParseEvent};
use crate::port::{SerialLink, READ_CHUNK_SIZE};

/// The 64-bit address the virtual XBee gives ACC. The board keys its receive session on it and
/// accepts DONE and NACK from it alone, so it never changes. No byte of either address needs
/// escaping, and neither starts with Digi's `0013A200`.
pub const HOST64: u64 = 0x4143_4300_4449_5201;

/// The 64-bit address ACC sees the board at.
pub const BOARD64: u64 = 0x4143_4300_4449_52B1;

/// Zeros written after the buffers are cleared, to bring the board's parser back to "waiting for
/// start" (about 23 ms at 115200 baud).
pub const RESYNC_BYTES: usize = 260;

/// Receive options of a 0x90: acknowledged unicast, or broadcast.
const RECEIVED_UNICAST: u8 = 0x01;
const RECEIVED_BROADCAST: u8 = 0x02;

/// Bytes of a 0x10's frame data, type byte excluded, before its RF data: frame id, 64-bit and
/// 16-bit destination, radius, options.
const TX_REQUEST_HEADER: usize = 13;

/// AT command status for a command the virtual module does not have.
const AT_INVALID_COMMAND: u8 = 0x02;

/// See the module doc.
pub struct VirtualXBeeLink<L: SerialLink> {
    link: L,
    /// Parses what ACC writes. Each write is whole frames.
    from_host: FrameParser,
    /// Parses what the board sends, across reads.
    from_board: FrameParser,
    /// Escaped frames waiting for ACC to read, in the order they arose.
    to_host: VecDeque<u8>,
    read_buffer: Vec<u8>,
    /// The bytes actually on the cable. The transport's own tap would show the virtual frames.
    wire_tap: Option<Arc<TrafficTap>>,
}

impl<L: SerialLink> VirtualXBeeLink<L> {
    /// Stand in for the XBee of the board on `link`.
    pub fn new(link: L) -> Self {
        Self {
            link,
            from_host: FrameParser::new(),
            from_board: FrameParser::new(),
            to_host: VecDeque::new(),
            read_buffer: vec![0u8; READ_CHUNK_SIZE],
            wire_tap: None,
        }
    }

    /// Records the bytes on the cable, both ways, in `tap` (the COM raw monitor).
    #[must_use]
    pub fn with_wire_tap(mut self, tap: Arc<TrafficTap>) -> Self {
        self.wire_tap = Some(tap);
        self
    }

    /// The cable side.
    pub fn inner(&self) -> &L {
        &self.link
    }

    fn write_to_board(&mut self, bytes: &[u8]) -> Result<(), SerialError> {
        if let Some(tap) = &self.wire_tap {
            tap.record_bytes(TrafficDirection::Tx, bytes);
        }
        self.link.write_frame(bytes)
    }

    fn queue_to_host(&mut self, frame_data: &[u8]) {
        self.to_host.extend(build_frame(frame_data));
    }

    /// A frame ACC wrote to its "XBee".
    fn frame_from_host(&mut self, frame: &ApiFrame) -> Result<(), SerialError> {
        let data = frame.data.as_slice();
        match frame.frame_type {
            frame_type::TX_REQUEST if data.len() >= TX_REQUEST_HEADER => {
                let frame_id = data[0];
                let options = if data[1..9] == BROADCAST_ADDRESS_64.to_be_bytes() {
                    RECEIVED_BROADCAST
                } else {
                    RECEIVED_UNICAST
                };
                let packet = rx_packet(HOST64, options, &data[TX_REQUEST_HEADER..]);
                self.write_to_board(&build_frame(&packet))?;
                if frame_id != 0 {
                    self.queue_to_host(&tx_status(frame_id));
                }
            }
            frame_type::AT_COMMAND | frame_type::AT_COMMAND_QUEUE => {
                if let Some(response) = at_response(data, HOST64) {
                    self.queue_to_host(&response);
                }
            }
            other => tracing::warn!(frame_type = other, "direct link: frame from ACC ignored"),
        }
        Ok(())
    }

    /// A frame the board wrote to its "XBee".
    fn frame_from_board(&mut self, frame: &ApiFrame) -> Result<(), SerialError> {
        let data = frame.data.as_slice();
        match frame.frame_type {
            frame_type::TX_REQUEST if data.len() >= TX_REQUEST_HEADER => {
                let frame_id = data[0];
                let packet = rx_packet(BOARD64, RECEIVED_UNICAST, &data[TX_REQUEST_HEADER..]);
                self.queue_to_host(&packet);
                if frame_id != 0 {
                    self.write_to_board(&build_frame(&tx_status(frame_id)))?;
                }
            }
            frame_type::AT_COMMAND | frame_type::AT_COMMAND_QUEUE => {
                if let Some(response) = at_response(data, BOARD64) {
                    self.write_to_board(&build_frame(&response))?;
                }
            }
            other => tracing::debug!(frame_type = other, "direct link: frame from board ignored"),
        }
        Ok(())
    }
}

impl<L: SerialLink> SerialLink for VirtualXBeeLink<L> {
    fn write_frame(&mut self, data: &[u8]) -> Result<(), SerialError> {
        for event in self.from_host.process_bytes(data) {
            match event {
                ParseEvent::Frame(frame) => self.frame_from_host(&frame)?,
                ParseEvent::Error(err) => {
                    tracing::warn!(?err, "direct link: unreadable frame from ACC");
                }
            }
        }
        Ok(())
    }

    /// Queued frames first; only then the port. A read that ends inside a board frame returns
    /// `Ok(0)` and keeps the part for the next one.
    fn read_chunk(&mut self, buf: &mut [u8]) -> Result<usize, SerialError> {
        if self.to_host.is_empty() {
            let read = self.link.read_chunk(&mut self.read_buffer)?;
            if read > 0 {
                if let Some(tap) = &self.wire_tap {
                    tap.record_bytes(TrafficDirection::Rx, &self.read_buffer[..read]);
                }
                for event in self.from_board.process_bytes(&self.read_buffer[..read]) {
                    match event {
                        ParseEvent::Frame(frame) => self.frame_from_board(&frame)?,
                        ParseEvent::Error(err) => {
                            tracing::warn!(?err, "direct link: unreadable frame from board");
                        }
                    }
                }
            }
        }

        let count = buf.len().min(self.to_host.len());
        for (slot, byte) in buf.iter_mut().zip(self.to_host.drain(..count)) {
            *slot = byte;
        }
        Ok(count)
    }

    fn bytes_available(&mut self) -> Result<usize, SerialError> {
        Ok(self.to_host.len() + self.link.bytes_available()?)
    }

    fn clear_buffers(&mut self) -> Result<(), SerialError> {
        self.link.clear_buffers()?;
        self.from_host.reset();
        self.from_board.reset();
        self.to_host.clear();
        self.write_to_board(&[0u8; RESYNC_BYTES])
    }
}

/// Frame data of a 0x90 RX Packet.
fn rx_packet(source_address64: u64, options: u8, rf_data: &[u8]) -> Vec<u8> {
    let mut data = Vec::with_capacity(12 + rf_data.len());
    data.push(frame_type::RX_PACKET);
    data.extend_from_slice(&source_address64.to_be_bytes());
    data.extend_from_slice(&UNKNOWN_ADDRESS_16.to_be_bytes());
    data.push(options);
    data.extend_from_slice(rf_data);
    data
}

/// Frame data of a successful 0x8B TX Status.
fn tx_status(frame_id: u8) -> [u8; 7] {
    let [high, low] = UNKNOWN_ADDRESS_16.to_be_bytes();
    let delivered = DeliveryStatus::Success.as_u8();
    [frame_type::TX_STATUS, frame_id, high, low, 0, delivered, 0]
}

/// Frame data of the 0x88 answering the AT command `request` (`[frame id, c, c, parameter..]`),
/// for a module at `address64`. `None` when there is nothing to answer: too short, or frame id 0,
/// which asks for no response. A write is accepted and ignored.
fn at_response(request: &[u8], address64: u64) -> Option<Vec<u8>> {
    let [frame_id, first, second, parameter @ ..] = request else {
        return None;
    };
    if *frame_id == 0 {
        return None;
    }

    let address = address64.to_be_bytes();
    let value: Option<&[u8]> = match &[*first, *second] {
        b"SH" => Some(&address[..4]),
        b"SL" => Some(&address[4..]),
        b"MY" => Some(&[0xFF, 0xFE]),
        b"NI" => Some(b"ACC-DIRECT"),
        // 115200 baud.
        b"BD" => Some(&[0, 0, 0, 7]),
        b"AP" => Some(&[2]),
        _ => None,
    };

    let status = if value.is_some() {
        0
    } else {
        AT_INVALID_COMMAND
    };
    let mut data = vec![
        frame_type::AT_COMMAND_RESPONSE,
        *frame_id,
        *first,
        *second,
        status,
    ];
    if parameter.is_empty() {
        data.extend_from_slice(value.unwrap_or_default());
    }
    Some(data)
}
