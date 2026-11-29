//! `Motion/` directory rules and the size limits the chunked transfer path (`0x24`-`0x28`)
//! enforces: the max file size, the max bytes a single read/write chunk can carry inside the
//! 4096-byte frame limit, the path rule `CMD_WRITE_FILE_BEGIN` applies, and what a push that
//! gave up may report after its abort COMMIT ([`push_give_up_verdict`]).
//!
//! See `docs/motion-file-transfer.md` §2, §2.2, §3.3, §3.5, §8.5.

use crate::deserializer::{self, WriteFileCommit};
use crate::firmware;
use crate::proto::{DEVICE_FRAME_MAX_BYTES, REQUEST_HEADER_SIZE, RESPONSE_HEADER_SIZE};

/// Virtual/real SD directory the chunked write path is confined to. Case-sensitive,
/// same path style as the existing `Media/`.
pub const MOTION_DIR: &str = "Motion/";

/// 2 * 1024 * 1024.
pub const MAX_MOTION_FILE_BYTES: u32 = 2 * 1024 * 1024;

/// Largest `data` a CMD_READ_FILE_CHUNK response can carry inside the 4096-byte frame limit.
/// DEVICE_FRAME_MAX_BYTES - RESPONSE_HEADER_SIZE - 4(offset) - 2(data_len) - 1(flags) = 4083
pub const MAX_READ_CHUNK_BYTES: usize = DEVICE_FRAME_MAX_BYTES - RESPONSE_HEADER_SIZE - 4 - 2 - 1;

/// Largest `data` a CMD_WRITE_FILE_CHUNK request can carry for a path of `path_len` bytes.
/// Saturating, so an absurd path_len yields 0 rather than panicking.
pub fn max_write_chunk_len(path_len: usize) -> usize {
    DEVICE_FRAME_MAX_BYTES
        .saturating_sub(REQUEST_HEADER_SIZE)
        .saturating_sub(2) // path_len field
        .saturating_sub(path_len)
        .saturating_sub(4) // offset
        .saturating_sub(2) // data_len field
}

/// `flags` bit0 of a read-chunk response: this chunk ends the file.
pub const READ_CHUNK_FLAG_EOF: u8 = 0x01;

/// Whether `path` is a single file directly under `Motion/` — the only thing
/// CMD_WRITE_FILE_BEGIN accepts. See docs/motion-file-transfer.md §3.3.
pub fn is_motion_file_path(path: &str) -> bool {
    match path.strip_prefix(MOTION_DIR) {
        Some(name) => {
            !name.is_empty()
                && !name.contains('/')
                && !name.contains('\\')
                && name != "."
                && name != ".."
                && !name.contains('\0')
        }
        None => false,
    }
}

/// Where a push gave up (every attempt unanswered) before ACC sent the abort
/// `CMD_WRITE_FILE_COMMIT` (`docs/motion-file-transfer.md` §8.5).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PushGaveUpOn {
    /// `CMD_WRITE_FILE_BEGIN` went unanswered. `total_bytes` is what BEGIN declared.
    Begin { total_bytes: u32 },
    /// A `CMD_WRITE_FILE_CHUNK` went unanswered. `is_last_chunk`: that chunk ended the file
    /// (`offset + data_len == total_bytes`).
    Chunk { is_last_chunk: bool },
}

/// What came back for the abort `CMD_WRITE_FILE_COMMIT`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AbortCommitAnswer {
    /// Every abort attempt went unanswered.
    NoAnswer,
    /// A frame came back, but not a usable OK commit answer: an `ERR_*` frame or a malformed
    /// payload.
    Unusable,
    /// A parsed OK commit answer.
    Answered(WriteFileCommit),
}

impl AbortCommitAnswer {
    /// Reads one response frame to the abort COMMIT.
    pub fn from_frame(frame: &[u8]) -> Self {
        firmware::try_ok_payload(Some(frame))
            .ok()
            .and_then(|payload| deserializer::parse_write_file_commit_response(&payload))
            .map_or(Self::Unusable, Self::Answered)
    }
}

/// What a give-up-then-abort push may truthfully report.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PushGiveUpVerdict {
    /// The device's buffer was provably short of the file, so the abort COMMIT's CRC check
    /// deleted it (§3.5).
    NotStored,
    /// The device may hold every byte, so the abort COMMIT may have stored the file — the same
    /// "did not confirm" outcome as a give-up on COMMIT itself.
    Unconfirmed,
    /// The abort COMMIT answered `match = 1` for this path with the host's CRC32: the device
    /// itself confirmed it stored the file.
    StoredVerified { device_crc32: u32 },
}

/// Decides what a push that gave up at `gave_up_on` reports, given the abort COMMIT's answer.
///
/// The abort is an ordinary COMMIT (§9.5): the device CRC32s whatever it buffered against
/// BEGIN's `expected_crc32`. A short buffer fails that check and is deleted; a complete one —
/// the last chunk arrived and only its ACKs were lost, or a zero-length file — passes it and is
/// **stored**. So "not stored" is only said when the buffer was provably short and the device
/// did not claim a match; it is never "stored" unless the device answered `match = 1` with the
/// host's CRC32 for this path.
pub fn push_give_up_verdict(
    gave_up_on: PushGaveUpOn,
    abort: &AbortCommitAnswer,
    path: &str,
    host_crc32: u32,
) -> PushGiveUpVerdict {
    if let AbortCommitAnswer::Answered(commit) = abort {
        if commit.path == path && commit.matched {
            return if commit.device_crc32 == host_crc32 {
                PushGiveUpVerdict::StoredVerified {
                    device_crc32: commit.device_crc32,
                }
            } else {
                // The device says it kept *something*; never call that "not stored".
                PushGiveUpVerdict::Unconfirmed
            };
        }
    }

    let device_may_hold_every_byte = match gave_up_on {
        PushGaveUpOn::Begin { total_bytes } => total_bytes == 0,
        PushGaveUpOn::Chunk { is_last_chunk } => is_last_chunk,
    };
    if device_may_hold_every_byte {
        PushGiveUpVerdict::Unconfirmed
    } else {
        PushGiveUpVerdict::NotStored
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_a_direct_child_of_motion() {
        assert!(is_motion_file_path("Motion/a.bin"));
    }

    #[test]
    fn rejects_the_bare_directory() {
        assert!(!is_motion_file_path("Motion/"));
    }

    #[test]
    fn rejects_a_nested_path() {
        assert!(!is_motion_file_path("Motion/sub/a.bin"));
    }

    #[test]
    fn rejects_dot_dot() {
        assert!(!is_motion_file_path("Motion/.."));
    }

    #[test]
    fn rejects_dot() {
        assert!(!is_motion_file_path("Motion/."));
    }

    #[test]
    fn rejects_a_backslash_in_the_name() {
        assert!(!is_motion_file_path("Motion/a\\b.bin"));
    }

    #[test]
    fn rejects_a_different_directory() {
        assert!(!is_motion_file_path("Media/a.bin"));
    }

    #[test]
    fn rejects_a_lowercase_prefix() {
        assert!(!is_motion_file_path("motion/a.bin"));
    }

    #[test]
    fn rejects_a_traversal_attempt() {
        assert!(!is_motion_file_path("Motion/../x"));
    }

    #[test]
    fn rejects_an_interior_nul() {
        assert!(!is_motion_file_path("Motion/a\0b.bin"));
    }

    #[test]
    fn rejects_the_prefix_without_its_trailing_slash() {
        assert!(!is_motion_file_path("Motion"));
    }

    #[test]
    fn max_write_chunk_len_of_an_empty_path_is_the_frame_limit_minus_the_fixed_fields() {
        assert_eq!(4083, max_write_chunk_len(0));
    }

    #[test]
    fn max_write_chunk_len_shrinks_by_exactly_one_byte_per_path_byte() {
        assert_eq!(max_write_chunk_len(0) - 1, max_write_chunk_len(1));
        assert_eq!(max_write_chunk_len(10) - 1, max_write_chunk_len(11));
    }

    #[test]
    fn max_write_chunk_len_saturates_to_zero_for_an_absurd_path_len() {
        assert_eq!(0, max_write_chunk_len(usize::MAX));
    }
}
