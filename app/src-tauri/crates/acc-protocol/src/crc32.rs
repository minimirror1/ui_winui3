//! ISO-HDLC CRC32 (a.k.a. the zlib/PKZIP/Ethernet CRC-32): reflected polynomial
//! `0xEDB88320`, init `0xFFFFFFFF`, xorout `0xFFFFFFFF`, computed over raw bytes with no
//! newline normalization and no encoding conversion.
//!
//! This is a completely separate checksum from the fragment layer's CRC-16 (the transport
//! frame's own integrity check in `acc-xbee`): that CRC-16 guards one frame in flight, this
//! CRC32 guards a whole file's content identity end to end. Both layers stay in place — neither
//! replaces the other.
//!
//! `CMD_FILE_CRC32 (0x25)` and `CMD_WRITE_FILE_COMMIT (0x28)` both carry this CRC32
//! (see `docs/motion-file-transfer.md` §2.1), and ACC and VD call this one function to compute
//! it. If each side implemented its own, a mismatch between the two could be an ACC bug, a VD
//! bug, or real data corruption, with no way to tell which; sharing the function means a
//! mismatch can only ever mean the bytes differ.

/// `crc32_iso_hdlc(b"123456789") == 0xCBF4_3926`, `crc32_iso_hdlc(b"") == 0`.
///
/// Plain bitwise per-byte loop rather than a lookup table — this function runs once per file
/// transfer, not in a hot loop, so correctness-by-inspection is worth more here than the speed a
/// table would buy.
pub fn crc32_iso_hdlc(bytes: &[u8]) -> u32 {
    let mut crc: u32 = 0xFFFF_FFFF;
    for &byte in bytes {
        crc ^= u32::from(byte);
        for _ in 0..8 {
            crc = if (crc & 1) != 0 {
                (crc >> 1) ^ 0xEDB8_8320
            } else {
                crc >> 1
            };
        }
    }
    crc ^ 0xFFFF_FFFF
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matches_the_iso_hdlc_check_vector() {
        assert_eq!(0xCBF4_3926, crc32_iso_hdlc(b"123456789"));
    }

    #[test]
    fn empty_input_is_zero() {
        assert_eq!(0, crc32_iso_hdlc(b""));
    }
}
