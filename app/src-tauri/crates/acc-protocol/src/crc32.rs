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
pub fn crc32_iso_hdlc(bytes: &[u8]) -> u32 {
    let mut crc = Crc32::new();
    crc.update(bytes);
    crc.value()
}

/// The same CRC32 over bytes that arrive in pieces. A device keeps one next to the partial it is
/// receiving, so `CMD_WRITE_FILE_RESUME (0x29)` can report the CRC32 of the bytes held without
/// reading them back from the card.
///
/// Plain bitwise per-byte loop rather than a lookup table — it runs once per file transfer, not in
/// a hot loop, so correctness-by-inspection is worth more here than the speed a table would buy.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Crc32(u32);

impl Default for Crc32 {
    fn default() -> Self {
        Self::new()
    }
}

impl Crc32 {
    /// Of no bytes yet.
    #[must_use]
    pub const fn new() -> Self {
        Self(0xFFFF_FFFF)
    }

    /// Takes in the next bytes.
    pub fn update(&mut self, bytes: &[u8]) {
        let mut crc = self.0;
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
        self.0 = crc;
    }

    /// The CRC32 of everything taken in so far.
    #[must_use]
    pub const fn value(self) -> u32 {
        self.0 ^ 0xFFFF_FFFF
    }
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

    #[test]
    fn a_running_crc_is_the_crc_of_every_prefix() {
        let data = b"123456789";
        let mut running = Crc32::new();
        for end in 0..=data.len() {
            assert_eq!(crc32_iso_hdlc(&data[..end]), running.value());
            running.update(&data[end..(end + 1).min(data.len())]);
        }
    }
}
