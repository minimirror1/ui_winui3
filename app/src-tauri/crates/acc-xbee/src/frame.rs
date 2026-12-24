//! API Mode 2 constants and the frame shapes the builder and parser exchange.
//!
//! Port of `Core/Transport/ApiFrameTypes.cs`. The `static class` members become module
//! constants; the frame classes become plain structs with the same field order as the wire
//! layout they describe.

/// XBee API frame type identifiers.
///
/// Port of `ApiFrameType`. Only the four receive types the parser decodes and the two
/// transmit types the builder emits are used by this crate; the rest are kept so the set
/// stays complete.
pub mod frame_type {
    /// Transmit Request (host → XBee).
    pub const TX_REQUEST: u8 = 0x10;
    /// Explicit Addressing Command Frame.
    pub const EXPLICIT_TX_REQUEST: u8 = 0x11;
    /// AT Command.
    pub const AT_COMMAND: u8 = 0x08;
    /// AT Command — Queue Parameter Value.
    pub const AT_COMMAND_QUEUE: u8 = 0x09;
    /// Remote AT Command Request.
    pub const REMOTE_AT_COMMAND: u8 = 0x17;

    /// Receive Packet (`AO=0`).
    pub const RX_PACKET: u8 = 0x90;
    /// Explicit Rx Indicator (`AO=1`).
    pub const EXPLICIT_RX_INDICATOR: u8 = 0x91;
    /// Transmit Status.
    pub const TX_STATUS: u8 = 0x8B;
    /// AT Command Response.
    pub const AT_COMMAND_RESPONSE: u8 = 0x88;
    /// Modem Status.
    pub const MODEM_STATUS: u8 = 0x8A;
    /// Remote AT Command Response.
    pub const REMOTE_AT_RESPONSE: u8 = 0x97;
}

/// Frame delimiter. Never escaped, which is what makes resynchronisation possible.
pub const START_DELIMITER: u8 = 0x7E;

/// Escape prefix in API Mode 2.
pub const ESCAPE_CHAR: u8 = 0x7D;

/// Software flow control XON, escaped so the XBee never consumes it as flow control.
pub const XON: u8 = 0x11;

/// Software flow control XOFF, escaped for the same reason.
pub const XOFF: u8 = 0x13;

/// Value XORed into an escaped byte.
pub const ESCAPE_XOR: u8 = 0x20;

/// DigiMesh broadcast destination. Every host → device command in this app uses it.
pub const BROADCAST_ADDRESS_64: u64 = 0x0000_0000_0000_FFFF;

/// 16-bit broadcast address.
pub const BROADCAST_ADDRESS_16: u16 = 0xFFFE;

/// 16-bit address meaning "unknown", which is what a 64-bit addressed TX request sends.
pub const UNKNOWN_ADDRESS_16: u16 = 0xFFFE;

/// Broadcast radius 0 = maximum hops.
pub const DEFAULT_BROADCAST_RADIUS: u8 = 0x00;

/// Transmit options 0 = no special handling.
pub const DEFAULT_TRANSMIT_OPTIONS: u8 = 0x00;

/// Delivery status codes in a Transmit Status (0x8B) frame.
///
/// [`TxStatusFrame::delivery_status`] keeps the raw byte because the C# `(DeliveryStatus)data[5]`
/// cast lets undefined values through; use [`DeliveryStatus::from_u8`] to name the defined ones.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
#[repr(u8)]
pub enum DeliveryStatus {
    /// Delivered.
    Success = 0x00,
    /// MAC ACK failure.
    MacAckFailure = 0x01,
    /// CCA failure.
    CcaFailure = 0x02,
    /// Invalid destination endpoint.
    InvalidDestinationEndpoint = 0x15,
    /// Network ACK failure.
    NetworkAckFailure = 0x21,
    /// Not joined to network.
    NotJoinedToNetwork = 0x22,
    /// Self-addressed.
    SelfAddressed = 0x23,
    /// Address not found.
    AddressNotFound = 0x24,
    /// Route not found.
    RouteNotFound = 0x25,
    /// Broadcast source failed to hear a neighbour relay.
    BroadcastSourceFailed = 0x26,
    /// Invalid binding table index.
    InvalidBindingTableIndex = 0x2B,
    /// Resource error, lack of free buffers or timers.
    ResourceError = 0x2C,
    /// Attempted broadcast with APS transmission.
    AttemptedBroadcast = 0x2D,
    /// Attempted unicast with APS transmission but `EE=0`.
    AttemptedUnicast = 0x2E,
    /// Resource error, second code.
    ResourceError2 = 0x32,
    /// Data payload too large.
    DataPayloadTooLarge = 0x74,
    /// Indirect message unrequested.
    IndirectMessageUnrequested = 0x75,
}

impl DeliveryStatus {
    /// The byte this variant occupies on the wire.
    #[must_use]
    pub const fn as_u8(self) -> u8 {
        self as u8
    }

    /// `None` when the firmware does not define `value`.
    #[must_use]
    pub const fn from_u8(value: u8) -> Option<Self> {
        match value {
            0x00 => Some(Self::Success),
            0x01 => Some(Self::MacAckFailure),
            0x02 => Some(Self::CcaFailure),
            0x15 => Some(Self::InvalidDestinationEndpoint),
            0x21 => Some(Self::NetworkAckFailure),
            0x22 => Some(Self::NotJoinedToNetwork),
            0x23 => Some(Self::SelfAddressed),
            0x24 => Some(Self::AddressNotFound),
            0x25 => Some(Self::RouteNotFound),
            0x26 => Some(Self::BroadcastSourceFailed),
            0x2B => Some(Self::InvalidBindingTableIndex),
            0x2C => Some(Self::ResourceError),
            0x2D => Some(Self::AttemptedBroadcast),
            0x2E => Some(Self::AttemptedUnicast),
            0x32 => Some(Self::ResourceError2),
            0x74 => Some(Self::DataPayloadTooLarge),
            0x75 => Some(Self::IndirectMessageUnrequested),
            _ => None,
        }
    }
}

/// TX Request (0x10) to build.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TxRequestFrame {
    /// `0` asks the builder to assign the next id; see [`crate::builder::FrameBuilder`].
    pub frame_id: u8,
    /// 64-bit destination, big endian on the wire.
    pub dest_address64: u64,
    /// 16-bit destination; [`UNKNOWN_ADDRESS_16`] when addressing by 64-bit address.
    pub dest_address16: u16,
    /// Hop limit, `0` for maximum.
    pub broadcast_radius: u8,
    /// Transmit options bitfield.
    pub options: u8,
    /// Payload.
    pub rf_data: Vec<u8>,
}

impl Default for TxRequestFrame {
    fn default() -> Self {
        Self {
            frame_id: 0,
            dest_address64: 0,
            dest_address16: UNKNOWN_ADDRESS_16,
            broadcast_radius: DEFAULT_BROADCAST_RADIUS,
            options: DEFAULT_TRANSMIT_OPTIONS,
            rf_data: Vec::new(),
        }
    }
}

/// Parsed RX Packet (0x90).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RxPacketFrame {
    /// Sender's 64-bit address.
    pub source_address64: u64,
    /// Sender's 16-bit address.
    pub source_address16: u16,
    /// Receive options bitfield.
    pub receive_options: u8,
    /// Payload.
    pub rf_data: Vec<u8>,
}

/// Parsed Explicit RX Indicator (0x91).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ExplicitRxFrame {
    /// Sender's 64-bit address.
    pub source_address64: u64,
    /// Sender's 16-bit address.
    pub source_address16: u16,
    /// Source endpoint.
    pub source_endpoint: u8,
    /// Destination endpoint.
    pub dest_endpoint: u8,
    /// Cluster id.
    pub cluster_id: u16,
    /// Profile id.
    pub profile_id: u16,
    /// Receive options bitfield.
    pub receive_options: u8,
    /// Payload.
    pub rf_data: Vec<u8>,
}

impl ExplicitRxFrame {
    /// `XBeeDevice.HandleFrame`'s 0x91 → 0x90 conversion, so the application layer only ever
    /// sees [`RxPacketFrame`]. The endpoint/cluster/profile fields are dropped, as in C#.
    #[must_use]
    pub fn to_rx_packet(&self) -> RxPacketFrame {
        RxPacketFrame {
            source_address64: self.source_address64,
            source_address16: self.source_address16,
            receive_options: self.receive_options,
            rf_data: self.rf_data.clone(),
        }
    }
}

/// Parsed TX Status (0x8B).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct TxStatusFrame {
    /// Frame id of the TX Request this answers.
    pub frame_id: u8,
    /// 16-bit address the packet was delivered to.
    pub dest_address16: u16,
    /// Retransmission count.
    pub transmit_retry_count: u8,
    /// Raw delivery status; see [`DeliveryStatus`].
    pub delivery_status: u8,
    /// Raw discovery status.
    pub discovery_status: u8,
}

impl TxStatusFrame {
    /// Whether the module considers the frame delivered. For a broadcast that only means it was sent.
    #[must_use]
    pub const fn is_success(&self) -> bool {
        self.delivery_status == DeliveryStatus::Success as u8
    }
}

/// Parsed AT Command Response (0x88).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AtCommandResponseFrame {
    /// Frame id of the AT Command this answers.
    pub frame_id: u8,
    /// The two command characters, e.g. `*b"SH"`.
    pub command: [u8; 2],
    /// `0` is OK; anything else is an error.
    pub status: u8,
    /// Register value, empty for a write.
    pub data: Vec<u8>,
}

impl AtCommandResponseFrame {
    /// `AtCommandResponseFrame.IsSuccess`.
    #[must_use]
    pub const fn is_success(&self) -> bool {
        self.status == 0
    }

    /// The command as text. Mirrors C# `$"{(char)data[2]}{(char)data[3]}"`, which maps each
    /// byte to the code point of the same value rather than decoding UTF-8.
    #[must_use]
    pub fn command_string(&self) -> String {
        self.command.iter().map(|&b| char::from(b)).collect()
    }
}

/// A frame the parser accepted: its type byte, the frame data after the type byte, and the
/// decoded payload when the type is one the parser understands.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ApiFrame {
    /// Type byte.
    pub frame_type: u8,
    /// Frame data with the type byte removed — C# `ApiFrame.Data`.
    pub data: Vec<u8>,
    /// Decoded payload, or [`FramePayload::None`].
    pub payload: FramePayload,
}

/// The typed half of [`ApiFrame`], replacing C#'s four nullable properties of which at most
/// one is ever set.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum FramePayload {
    /// Either an unhandled frame type, or a handled one whose body was too short — C# emits
    /// the frame with a `null` typed property in both cases.
    None,
    /// 0x90.
    RxPacket(RxPacketFrame),
    /// 0x91.
    ExplicitRx(ExplicitRxFrame),
    /// 0x8B.
    TxStatus(TxStatusFrame),
    /// 0x88.
    AtResponse(AtCommandResponseFrame),
}
