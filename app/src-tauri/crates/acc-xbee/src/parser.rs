//! Byte-at-a-time frame parser with API Mode 2 unescaping.
//!
//! Port of `Core/Transport/ApiFrameParser.cs`. The two C# events become
//! [`ParseEvent`] values returned from [`FrameParser::process_bytes`], in the order C# raises
//! them — a frame whose body is too short yields the error first and then the frame, with
//! [`FramePayload::None`].

use crate::frame::{
    frame_type, ApiFrame, AtCommandResponseFrame, ExplicitRxFrame, FramePayload, RxPacketFrame,
    TxStatusFrame, ESCAPE_CHAR, ESCAPE_XOR, START_DELIMITER,
};

/// Largest frame data length the parser accepts, matching the C# bound.
pub const MAX_FRAME_LENGTH: usize = 256;

/// What a chunk of received bytes produced.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ParseEvent {
    /// `OnFrameReceived`.
    Frame(ApiFrame),
    /// `OnParseError`.
    Error(ParseError),
}

/// The parse failures C# reports through `OnParseError`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ParseError {
    /// Declared frame data length was 0 or above [`MAX_FRAME_LENGTH`]; the parser resynchronises.
    InvalidFrameLength(usize),
    /// An unescaped start delimiter arrived before the frame in progress was complete. Under
    /// `AP=2` a data `0x7E` is always escaped, so the partial frame is dropped and the delimiter
    /// starts the next one. Not raised by C#, which swallowed the next frame instead.
    TruncatedFrame,
    /// Frame data plus checksum did not sum to `0xFF`.
    Checksum {
        /// The sum that was computed instead.
        got: u8,
    },
    /// An RX Packet (0x90) shorter than 12 bytes.
    RxPacketTooShort(usize),
    /// An Explicit RX Indicator (0x91) shorter than 18 bytes.
    ExplicitRxTooShort(usize),
    /// A TX Status (0x8B) shorter than 7 bytes.
    TxStatusTooShort(usize),
    /// An AT Command Response (0x88) shorter than 5 bytes.
    AtResponseTooShort(usize),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum State {
    WaitingForStart,
    LengthMsb,
    LengthLsb,
    FrameData,
    Checksum,
}

/// Incremental parser. Feed it everything the serial port hands over; it keeps partial frames
/// across calls.
#[derive(Debug, Clone)]
pub struct FrameParser {
    state: State,
    escaped: bool,
    frame_length: usize,
    buffer: Vec<u8>,
    checksum: u8,
}

impl Default for FrameParser {
    fn default() -> Self {
        Self::new()
    }
}

impl FrameParser {
    /// A parser waiting for a start delimiter.
    #[must_use]
    pub fn new() -> Self {
        Self {
            state: State::WaitingForStart,
            escaped: false,
            frame_length: 0,
            buffer: Vec::with_capacity(MAX_FRAME_LENGTH),
            checksum: 0,
        }
    }

    /// `ProcessBytes`.
    pub fn process_bytes(&mut self, data: &[u8]) -> Vec<ParseEvent> {
        let mut events = Vec::new();
        for &b in data {
            self.process_byte(b, &mut events);
        }
        events
    }

    /// `Reset` — drop any partial frame and hunt for the next start delimiter.
    pub fn reset(&mut self) {
        self.state = State::WaitingForStart;
        self.escaped = false;
        self.buffer.clear();
        self.frame_length = 0;
    }

    fn start_frame(&mut self) {
        self.state = State::LengthMsb;
        self.checksum = 0;
        self.buffer.clear();
        self.frame_length = 0;
    }

    fn process_byte(&mut self, byte: u8, events: &mut Vec<ParseEvent>) {
        let mut b = byte;

        // API Mode 2 unescaping. A 0x7D while hunting for the start delimiter is ordinary
        // garbage, not an escape prefix.
        if self.escaped {
            b ^= ESCAPE_XOR;
            self.escaped = false;
        } else if b == ESCAPE_CHAR && self.state != State::WaitingForStart {
            self.escaped = true;
            return;
        } else if b == START_DELIMITER && self.state != State::WaitingForStart {
            // Raw 0x7E mid-frame: bytes were lost, and this is the start of the next frame.
            events.push(ParseEvent::Error(ParseError::TruncatedFrame));
            self.start_frame();
            return;
        }

        match self.state {
            State::WaitingForStart => {
                if b == START_DELIMITER {
                    self.start_frame();
                }
            }

            State::LengthMsb => {
                self.frame_length = usize::from(b) << 8;
                self.state = State::LengthLsb;
            }

            State::LengthLsb => {
                self.frame_length |= usize::from(b);
                if self.frame_length > MAX_FRAME_LENGTH || self.frame_length == 0 {
                    events.push(ParseEvent::Error(ParseError::InvalidFrameLength(
                        self.frame_length,
                    )));
                    self.reset();
                } else {
                    self.buffer.clear();
                    self.state = State::FrameData;
                }
            }

            State::FrameData => {
                self.buffer.push(b);
                self.checksum = self.checksum.wrapping_add(b);
                if self.buffer.len() >= self.frame_length {
                    self.state = State::Checksum;
                }
            }

            State::Checksum => {
                self.checksum = self.checksum.wrapping_add(b);
                if self.checksum == 0xFF {
                    events.extend(parse_frame(&self.buffer));
                } else {
                    events.push(ParseEvent::Error(ParseError::Checksum {
                        got: self.checksum,
                    }));
                }
                self.reset();
            }
        }
    }
}

/// `ParseFrame` — split off the type byte and decode the bodies this crate understands.
///
/// Returns the error event before the frame event when a body is too short, matching the order
/// C# raises them.
fn parse_frame(data: &[u8]) -> Vec<ParseEvent> {
    debug_assert!(!data.is_empty(), "zero-length frames are rejected earlier");
    let Some((&frame_type, rest)) = data.split_first() else {
        return Vec::new();
    };

    let mut events = Vec::new();
    let payload = match frame_type {
        frame_type::RX_PACKET => match parse_rx_packet(data) {
            Ok(frame) => FramePayload::RxPacket(frame),
            Err(err) => {
                events.push(ParseEvent::Error(err));
                FramePayload::None
            }
        },
        frame_type::EXPLICIT_RX_INDICATOR => match parse_explicit_rx(data) {
            Ok(frame) => FramePayload::ExplicitRx(frame),
            Err(err) => {
                events.push(ParseEvent::Error(err));
                FramePayload::None
            }
        },
        frame_type::TX_STATUS => match parse_tx_status(data) {
            Ok(frame) => FramePayload::TxStatus(frame),
            Err(err) => {
                events.push(ParseEvent::Error(err));
                FramePayload::None
            }
        },
        frame_type::AT_COMMAND_RESPONSE => match parse_at_response(data) {
            Ok(frame) => FramePayload::AtResponse(frame),
            Err(err) => {
                events.push(ParseEvent::Error(err));
                FramePayload::None
            }
        },
        _ => FramePayload::None,
    };

    events.push(ParseEvent::Frame(ApiFrame {
        frame_type,
        data: rest.to_vec(),
        payload,
    }));
    events
}

/// `[FrameType][64-bit Src][16-bit Src][Options][RF Data...]`.
fn parse_rx_packet(data: &[u8]) -> Result<RxPacketFrame, ParseError> {
    if data.len() < 12 {
        return Err(ParseError::RxPacketTooShort(data.len()));
    }

    Ok(RxPacketFrame {
        source_address64: read_u64_be(&data[1..]),
        source_address16: read_u16_be(&data[9..]),
        receive_options: data[11],
        rf_data: data[12..].to_vec(),
    })
}

/// `[FrameType][64-bit Src][16-bit Src][SrcEP][DestEP][ClusterID][ProfileID][Options][RF Data...]`.
fn parse_explicit_rx(data: &[u8]) -> Result<ExplicitRxFrame, ParseError> {
    if data.len() < 18 {
        return Err(ParseError::ExplicitRxTooShort(data.len()));
    }

    Ok(ExplicitRxFrame {
        source_address64: read_u64_be(&data[1..]),
        source_address16: read_u16_be(&data[9..]),
        source_endpoint: data[11],
        dest_endpoint: data[12],
        cluster_id: read_u16_be(&data[13..]),
        profile_id: read_u16_be(&data[15..]),
        receive_options: data[17],
        rf_data: data[18..].to_vec(),
    })
}

/// `[FrameType][FrameId][16-bit Dest][RetryCount][DeliveryStatus][DiscoveryStatus]`.
fn parse_tx_status(data: &[u8]) -> Result<TxStatusFrame, ParseError> {
    if data.len() < 7 {
        return Err(ParseError::TxStatusTooShort(data.len()));
    }

    Ok(TxStatusFrame {
        frame_id: data[1],
        dest_address16: read_u16_be(&data[2..]),
        transmit_retry_count: data[4],
        delivery_status: data[5],
        discovery_status: data[6],
    })
}

/// `[FrameType][FrameId][AT command, 2 bytes][Status][Data...]`.
fn parse_at_response(data: &[u8]) -> Result<AtCommandResponseFrame, ParseError> {
    if data.len() < 5 {
        return Err(ParseError::AtResponseTooShort(data.len()));
    }

    Ok(AtCommandResponseFrame {
        frame_id: data[1],
        command: [data[2], data[3]],
        status: data[4],
        data: data[5..].to_vec(),
    })
}

fn read_u64_be(data: &[u8]) -> u64 {
    let mut bytes = [0u8; 8];
    bytes.copy_from_slice(&data[..8]);
    u64::from_be_bytes(bytes)
}

fn read_u16_be(data: &[u8]) -> u16 {
    u16::from_be_bytes([data[0], data[1]])
}
