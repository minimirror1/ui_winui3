//! `Motion/` directory rules and the size limits the chunked transfer path (`0x24`-`0x28`)
//! enforces: the max file size, the max bytes a single read/write chunk can carry inside the
//! 4096-byte frame limit, and the path rule `CMD_WRITE_FILE_BEGIN` applies.
//!
//! See `docs/motion-file-transfer.md` §2, §2.2, §3.3.

use crate::proto::{DEVICE_FRAME_MAX_BYTES, REQUEST_HEADER_SIZE, RESPONSE_HEADER_SIZE};

/// Virtual/real SD directory the chunked write path is confined to. Case-sensitive,
/// same path style as the existing `Media/`.
pub const MOTION_DIR: &str = "Motion/";

/// 10 * 1024 * 1024.
pub const MAX_MOTION_FILE_BYTES: u32 = 10 * 1024 * 1024;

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
