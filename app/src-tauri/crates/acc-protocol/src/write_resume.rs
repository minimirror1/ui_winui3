//! `CMD_WRITE_FILE_RESUME` (`0x29`): what a device still holds of an interrupted push, and what to
//! do with it. Request and response, both directions, so ACC and VD share one codec.
//!
//! Three operations in one command, told apart by the first byte:
//!
//! * [`WriteResumeAction::Query`] only reads. It never opens a session and never changes anything.
//! * [`WriteResumeAction::Resume`] opens the write session **in resume mode**: the next
//!   `CMD_WRITE_FILE_CHUNK` starts at `resume_offset`. `CMD_WRITE_FILE_BEGIN` (`0x26`) is the only
//!   other way to open one, and it always starts at 0. That is how a device knows which it is.
//! * [`WriteResumeAction::Discard`] deletes the partial it names.
//!
//! Byte layouts: `docs/protocols/binary-protocol-spec.md` §4.13. Flow and device rules:
//! `docs/motion-file-transfer.md` §11.

use crate::deserializer::decode_utf8;
use crate::proto::BinaryCommand;
use crate::serializer::build_request;
use crate::wire::{read_u16_le, read_u32_le};

/// `op(1) + path_len(2)`, before the path, in requests and responses.
const PREFIX: usize = 3;
/// `total_size(4) + expected_crc32(4)`, after the path in every request.
const REQUEST_IDENTITY: usize = 8;
/// `resume_offset(4) + prefix_crc32(4)`, only in a resume request.
const REQUEST_RESUME_POINT: usize = 8;
/// `state(1) + resume_offset(4) + prefix_crc32(4) + held_total_size(4) + held_expected_crc32(4)`,
/// after the path in every response.
const RESPONSE_FIXED: usize = 17;

/// Size and CRC32 of a whole file: together with its path, which file a partial belongs to.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct FileIdentity {
    /// Whole-file length in bytes.
    pub total_size: u32,
    /// Whole-file CRC32 ([`crate::crc32::crc32_iso_hdlc`]).
    pub crc32: u32,
}

/// The first byte of a request and of its OK response.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[repr(u8)]
pub enum WriteResumeOp {
    /// See [`WriteResumeAction::Query`].
    Query = 0,
    /// See [`WriteResumeAction::Resume`].
    Resume = 1,
    /// See [`WriteResumeAction::Discard`].
    Discard = 2,
}

impl WriteResumeOp {
    /// The byte on the wire.
    #[must_use]
    pub const fn as_u8(self) -> u8 {
        self as u8
    }

    /// `None` for a byte this library does not define.
    #[must_use]
    pub const fn from_u8(value: u8) -> Option<Self> {
        Some(match value {
            0 => Self::Query,
            1 => Self::Resume,
            2 => Self::Discard,
            _ => return None,
        })
    }
}

/// What a request asks for.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WriteResumeAction {
    /// `op = 0`. Read-only.
    Query,
    /// `op = 1`. Open the session at `resume_offset`, provided the device holds exactly the first
    /// `resume_offset` bytes of this file and their CRC32 is `prefix_crc32`.
    Resume {
        /// Where the next chunk will start.
        resume_offset: u32,
        /// CRC32 of the **host's** first `resume_offset` bytes.
        prefix_crc32: u32,
    },
    /// `op = 2`. Delete the held partial if its identity is the request's. The path is not
    /// compared: a host asking about one file is told the size and CRC32 of the partial in its way,
    /// not its name.
    Discard,
}

impl WriteResumeAction {
    /// The `op` it is sent as.
    #[must_use]
    pub const fn op(&self) -> WriteResumeOp {
        match self {
            Self::Query => WriteResumeOp::Query,
            Self::Resume { .. } => WriteResumeOp::Resume,
            Self::Discard => WriteResumeOp::Discard,
        }
    }
}

/// A `CMD_WRITE_FILE_RESUME` request.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WriteFileResumeRequest {
    /// The file being asked about; echoed in the response.
    pub path: String,
    /// The file being sent (query, resume), or the partial to delete (discard).
    pub identity: FileIdentity,
    /// What to do.
    pub action: WriteResumeAction,
}

/// Why a request payload could not be read. The device answers the two differently.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WriteResumeRequestError {
    /// The length does not match the fields: `ERR_INVALID_INPUT`.
    Malformed,
    /// An `op` this library does not define: `ERR_INVALID_PARAM`.
    UnknownOp(u8),
}

/// What the device holds, relative to the file a request names.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[repr(u8)]
pub enum WriteResumeState {
    /// No partial. Only `CMD_WRITE_FILE_BEGIN` can follow.
    NothingHeld = 0,
    /// The first `resume_offset` bytes of this file. In the answer to a resume: the session is open
    /// and the next chunk starts there. No other state ever opens one.
    Resumable = 1,
    /// This very file, whole and verified, is what is stored at the path.
    AlreadyStored = 2,
    /// Part of a different file (another path, size or CRC32), and no session is writing it.
    DifferentPartialSuspended = 3,
    /// Part of a different file, and its session is still open.
    DifferentPartialActive = 4,
}

impl WriteResumeState {
    /// The byte on the wire.
    #[must_use]
    pub const fn as_u8(self) -> u8 {
        self as u8
    }

    /// `None` for a byte this library does not define.
    #[must_use]
    pub const fn from_u8(value: u8) -> Option<Self> {
        Some(match value {
            0 => Self::NothingHeld,
            1 => Self::Resumable,
            2 => Self::AlreadyStored,
            3 => Self::DifferentPartialSuspended,
            4 => Self::DifferentPartialActive,
            _ => return None,
        })
    }
}

/// A `CMD_WRITE_FILE_RESUME` OK response; the same layout for all three operations.
///
/// The last three fields describe the held partial whatever `state` says, and are all 0 when there
/// is none. **`resume_offset` is a place to continue from only in [`WriteResumeState::Resumable`]**;
/// in the other states it is just how many bytes of that other partial there are.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WriteFileResumeStatus {
    /// The request's `op`, echoed. A resent request can be answered twice, and the late second
    /// answer must not pass for the answer to the next one: "resumable" is not "resumed".
    pub op: WriteResumeOp,
    /// The request's path, echoed.
    pub path: String,
    /// See [`WriteResumeState`].
    pub state: WriteResumeState,
    /// Bytes held.
    pub resume_offset: u32,
    /// CRC32 of the bytes held.
    pub prefix_crc32: u32,
    /// Which file the held bytes are the start of.
    pub held: FileIdentity,
}

impl WriteFileResumeStatus {
    /// Whether the device holds a partial at all, of whichever file.
    #[must_use]
    pub fn holds_partial(&self) -> bool {
        self.held != FileIdentity::default() || self.resume_offset > 0
    }
}

fn push_prefix(payload: &mut Vec<u8>, op: WriteResumeOp, path: &str) {
    payload.push(op.as_u8());
    payload.extend_from_slice(&(path.len() as u16).to_le_bytes());
    payload.extend_from_slice(path.as_bytes());
}

/// §0x29 request frame: `op(1) + path_len(2) + path + total_size(4) + expected_crc32(4)`, and for a
/// resume `+ resume_offset(4) + prefix_crc32(4)`.
#[must_use]
pub fn encode_write_file_resume(
    src_id: u8,
    tar_id: u8,
    path: &str,
    identity: FileIdentity,
    action: WriteResumeAction,
) -> Vec<u8> {
    let mut payload =
        Vec::with_capacity(PREFIX + path.len() + REQUEST_IDENTITY + REQUEST_RESUME_POINT);
    push_prefix(&mut payload, action.op(), path);
    payload.extend_from_slice(&identity.total_size.to_le_bytes());
    payload.extend_from_slice(&identity.crc32.to_le_bytes());
    if let WriteResumeAction::Resume {
        resume_offset,
        prefix_crc32,
    } = action
    {
        payload.extend_from_slice(&resume_offset.to_le_bytes());
        payload.extend_from_slice(&prefix_crc32.to_le_bytes());
    }
    build_request(src_id, tar_id, BinaryCommand::WriteFileResume, &payload)
}

/// The device's side of [`encode_write_file_resume`]. Strict: the length must be exactly what the
/// `op` calls for.
pub fn parse_write_file_resume_request(
    payload: &[u8],
) -> Result<WriteFileResumeRequest, WriteResumeRequestError> {
    let op = *payload.first().ok_or(WriteResumeRequestError::Malformed)?;
    let op = WriteResumeOp::from_u8(op).ok_or(WriteResumeRequestError::UnknownOp(op))?;
    let tail_len = match op {
        WriteResumeOp::Query | WriteResumeOp::Discard => REQUEST_IDENTITY,
        WriteResumeOp::Resume => REQUEST_IDENTITY + REQUEST_RESUME_POINT,
    };
    if payload.len() < PREFIX {
        return Err(WriteResumeRequestError::Malformed);
    }
    let path_end = PREFIX + usize::from(read_u16_le(&payload[1..]));
    if payload.len() != path_end + tail_len {
        return Err(WriteResumeRequestError::Malformed);
    }

    let tail = &payload[path_end..];
    Ok(WriteFileResumeRequest {
        path: decode_utf8(&payload[PREFIX..path_end]),
        identity: FileIdentity {
            total_size: read_u32_le(tail),
            crc32: read_u32_le(&tail[4..]),
        },
        action: match op {
            WriteResumeOp::Query => WriteResumeAction::Query,
            WriteResumeOp::Discard => WriteResumeAction::Discard,
            WriteResumeOp::Resume => WriteResumeAction::Resume {
                resume_offset: read_u32_le(&tail[8..]),
                prefix_crc32: read_u32_le(&tail[12..]),
            },
        },
    })
}

/// §0x29 OK response payload: `op(1) + path_len(2) + path + state(1) + resume_offset(4) +
/// prefix_crc32(4) + held_total_size(4) + held_expected_crc32(4)`.
#[must_use]
pub fn encode_write_file_resume_response(status: &WriteFileResumeStatus) -> Vec<u8> {
    let mut payload = Vec::with_capacity(PREFIX + status.path.len() + RESPONSE_FIXED);
    push_prefix(&mut payload, status.op, &status.path);
    payload.push(status.state.as_u8());
    for field in [
        status.resume_offset,
        status.prefix_crc32,
        status.held.total_size,
        status.held.crc32,
    ] {
        payload.extend_from_slice(&field.to_le_bytes());
    }
    payload
}

/// The host's side of [`encode_write_file_resume_response`]. Strict, like the other motion decoders:
/// a wrong length or an undefined `op` or `state` is `None`, because a guess here would append to the wrong
/// bytes.
#[must_use]
pub fn parse_write_file_resume_response(payload: &[u8]) -> Option<WriteFileResumeStatus> {
    if payload.len() < PREFIX {
        return None;
    }
    let path_end = PREFIX + usize::from(read_u16_le(&payload[1..]));
    if payload.len() != path_end + RESPONSE_FIXED {
        return None;
    }

    let fixed = &payload[path_end..];
    Some(WriteFileResumeStatus {
        op: WriteResumeOp::from_u8(payload[0])?,
        path: decode_utf8(&payload[PREFIX..path_end]),
        state: WriteResumeState::from_u8(fixed[0])?,
        resume_offset: read_u32_le(&fixed[1..]),
        prefix_crc32: read_u32_le(&fixed[5..]),
        held: FileIdentity {
            total_size: read_u32_le(&fixed[9..]),
            crc32: read_u32_le(&fixed[13..]),
        },
    })
}
