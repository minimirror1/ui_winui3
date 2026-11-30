//! Fragment protocol v1 constants and frame shapes.
//!
//! Port of `Core/Link/FragmentProtocol.cs`. Every frame is `header | payload | crc`, with the
//! header fields written big endian and the CRC covering everything before it.

use crate::crc16;

/// Protocol version carried in byte 0 of every frame.
pub const VERSION: u8 = 0x01;

/// Default payload bytes per fragment, excluding the header.
///
/// DigiMesh with encryption gives `NP=49`; minus the 13-byte header and 2-byte CRC that leaves
/// 34, and C# picks 30 to keep a 4-byte margin.
pub const MAX_PAYLOAD_SIZE: usize = 30;

/// `ver(1) + type(1) + msg_id(2) + total_len(4) + frag_idx(2) + frag_cnt(2) + payload_len(1)`.
pub const HEADER_SIZE: usize = 13;

/// Trailing CRC-16 size.
pub const CRC_SIZE: usize = 2;

/// Largest message that may be fragmented (10 KiB).
pub const MAX_MESSAGE_SIZE: usize = 10 * 1024;

/// Inactivity on an RX session that triggers a NACK round.
pub const FRAGMENT_TIMEOUT_MS: u64 = 500;

/// Total lifetime of a TX or RX session before it is abandoned.
pub const SESSION_TIMEOUT_MS: u64 = 30_000;

/// Silence since the last fragment went out that makes the **sender** conclude the message never
/// landed: two packet intervals, the firmware's own DONE give-up.
///
/// `Src/fragment_tx.c` abandons a TX session when `now - session->last_send_tick >
/// FRAG_TIMEOUT_MS * 2`, and VD mirrors it as `vd_link::DONE_TIMEOUT_MS`. The comparison is
/// strictly `>`, so a DONE landing exactly on the deadline is still accepted. Derived from
/// [`FRAGMENT_TIMEOUT_MS`] rather than written as 1000 because it is the same interval counted
/// twice, not a new number — one interval is what the receiver waits before NACKing a hole, two
/// is what the sender waits before giving up. See `docs/link-recovery.md` §3.
pub const DONE_TIMEOUT_MS: u64 = 2 * FRAGMENT_TIMEOUT_MS;

/// Minimum spacing between NACK rounds.
///
/// Declared in C# but never read by the link layer; the RX NACK cadence comes from
/// [`FRAGMENT_TIMEOUT_MS`] instead. Kept so the constant set stays complete.
pub const NACK_INTERVAL_MS: u64 = 200;

/// NACK rounds allowed per session before it is dropped.
pub const MAX_NACK_ROUNDS: u32 = 10;

/// Most missing indices one NACK frame lists.
///
/// A NACK is `5 + 2n + CRC_SIZE` bytes and has to fit the same DigiMesh-with-encryption
/// `NP = 49` transmission as a data fragment, so `n = (49 - 7) / 2 = 21`. Any more and the XBee
/// refuses the frame; since NACKs are fire-and-forget the sender would never hear of the holes.
/// The receiver therefore asks for the lowest 21 and NACKs the rest in later rounds.
pub const MAX_NACK_INDICES: usize = (49 - 5 - CRC_SIZE) / 2;

/// Frame type in byte 1.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FragmentType {
    /// Data fragment with a 13-byte header.
    Data = 0x01,
    /// Negative acknowledgement listing missing fragment indices.
    Nack = 0x02,
    /// Whole message received.
    Done = 0x03,
}

impl FragmentType {
    /// Typed view of a raw type byte; unknown values yield `None`.
    #[must_use]
    pub fn from_u8(value: u8) -> Option<Self> {
        match value {
            0x01 => Some(Self::Data),
            0x02 => Some(Self::Nack),
            0x03 => Some(Self::Done),
            _ => None,
        }
    }
}

/// Parsed 13-byte data-fragment header.
///
/// `frame_type` stays a raw `u8` because the C# `(FragmentType)buffer[offset + 1]` cast keeps
/// undefined values; use [`FragmentHeader::fragment_type`] for the typed view.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct FragmentHeader {
    /// Protocol version byte.
    pub version: u8,
    /// Raw frame type byte.
    pub frame_type: u8,
    /// Sender-assigned message id.
    pub msg_id: u16,
    /// Length of the whole reassembled message.
    pub total_len: u32,
    /// Zero-based index of this fragment.
    pub frag_idx: u16,
    /// Fragment count for the message.
    pub frag_cnt: u16,
    /// Payload bytes that follow the header in this frame.
    pub payload_len: u8,
}

impl FragmentHeader {
    /// `FragmentHeader.WriteTo`.
    #[must_use]
    pub fn to_bytes(&self) -> [u8; HEADER_SIZE] {
        let msg_id = self.msg_id.to_be_bytes();
        let total = self.total_len.to_be_bytes();
        let idx = self.frag_idx.to_be_bytes();
        let cnt = self.frag_cnt.to_be_bytes();
        [
            self.version,
            self.frame_type,
            msg_id[0],
            msg_id[1],
            total[0],
            total[1],
            total[2],
            total[3],
            idx[0],
            idx[1],
            cnt[0],
            cnt[1],
            self.payload_len,
        ]
    }

    /// `FragmentHeader.ReadFrom`. Returns `None` when fewer than [`HEADER_SIZE`] bytes are
    /// available, where C# would throw `IndexOutOfRangeException`.
    #[must_use]
    pub fn read_from(data: &[u8]) -> Option<Self> {
        if data.len() < HEADER_SIZE {
            return None;
        }
        Some(Self {
            version: data[0],
            frame_type: data[1],
            msg_id: u16::from_be_bytes([data[2], data[3]]),
            total_len: u32::from_be_bytes([data[4], data[5], data[6], data[7]]),
            frag_idx: u16::from_be_bytes([data[8], data[9]]),
            frag_cnt: u16::from_be_bytes([data[10], data[11]]),
            payload_len: data[12],
        })
    }

    /// Typed view of [`FragmentHeader::frame_type`].
    #[must_use]
    pub fn fragment_type(&self) -> Option<FragmentType> {
        FragmentType::from_u8(self.frame_type)
    }

    /// `FragmentHeader.TotalSize` — header + payload + CRC.
    #[must_use]
    pub fn total_size(&self) -> usize {
        HEADER_SIZE + usize::from(self.payload_len) + CRC_SIZE
    }
}

/// NACK frame: `ver(1) + type(1) + msg_id(2) + count(1) + indices(N*2) + crc(2)`.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct NackMessage {
    /// Message the missing fragments belong to.
    pub msg_id: u16,
    /// Indices the receiver has not stored yet.
    pub missing_indices: Vec<u16>,
}

impl NackMessage {
    /// `NackMessage.ToBytes`.
    ///
    /// The count field is one byte, so only the first 255 indices are written (C# wraps the
    /// count instead). The receiver never gets near that: it lists at most [`MAX_NACK_INDICES`].
    #[must_use]
    pub fn to_bytes(&self) -> Vec<u8> {
        let indices = &self.missing_indices[..self.missing_indices.len().min(255)];
        let mut buffer = Vec::with_capacity(5 + indices.len() * 2 + CRC_SIZE);
        buffer.push(VERSION);
        buffer.push(FragmentType::Nack as u8);
        buffer.extend_from_slice(&self.msg_id.to_be_bytes());
        buffer.push(indices.len() as u8);
        for idx in indices {
            buffer.extend_from_slice(&idx.to_be_bytes());
        }
        crc16::append(&mut buffer);
        buffer
    }

    /// `NackMessage.FromBytes`.
    #[must_use]
    pub fn from_bytes(data: &[u8]) -> Option<Self> {
        if data.len() < 7 {
            return None;
        }
        if !crc16::verify(data) {
            return None;
        }
        if data[0] != VERSION || data[1] != FragmentType::Nack as u8 {
            return None;
        }

        let count = usize::from(data[4]);
        if data.len() < 5 + count * 2 + CRC_SIZE {
            return None;
        }

        let missing_indices = data[5..5 + count * 2]
            .as_chunks::<2>()
            .0
            .iter()
            .map(|pair| u16::from_be_bytes(*pair))
            .collect();

        Some(Self {
            msg_id: u16::from_be_bytes([data[2], data[3]]),
            missing_indices,
        })
    }
}

/// DONE frame: `ver(1) + type(1) + msg_id(2) + crc(2)`.
pub mod done {
    use super::{crc16, FragmentType, VERSION};

    /// Encoded size of a DONE frame.
    pub const SIZE: usize = 6;

    /// `DoneMessage.ToBytes`.
    #[must_use]
    pub fn to_bytes(msg_id: u16) -> Vec<u8> {
        let mut buffer = Vec::with_capacity(SIZE);
        buffer.push(VERSION);
        buffer.push(FragmentType::Done as u8);
        buffer.extend_from_slice(&msg_id.to_be_bytes());
        crc16::append(&mut buffer);
        buffer
    }

    /// `DoneMessage.FromBytes` — the length must be exactly [`SIZE`].
    #[must_use]
    pub fn from_bytes(data: &[u8]) -> Option<u16> {
        if data.len() != SIZE {
            return None;
        }
        if !crc16::verify(data) {
            return None;
        }
        if data[0] != VERSION || data[1] != FragmentType::Done as u8 {
            return None;
        }
        Some(u16::from_be_bytes([data[2], data[3]]))
    }
}
