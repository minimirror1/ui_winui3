//! CRC-16/CCITT-FALSE over fragment frames.
//!
//! Port of `Core/Link/Crc16.cs`: polynomial `0x1021`, initial value `0xFFFF`, no reflection,
//! no final XOR, stored big endian at the end of the frame. The 256-entry table is generated
//! at compile time the same way C# generates it at type-init.

const POLYNOMIAL: u16 = 0x1021;

/// `Crc16.GenerateTable()`.
const TABLE: [u16; 256] = {
    let mut table = [0u16; 256];
    let mut i = 0usize;
    while i < 256 {
        let mut crc = (i as u16) << 8;
        let mut j = 0;
        while j < 8 {
            crc = if crc & 0x8000 != 0 {
                (crc << 1) ^ POLYNOMIAL
            } else {
                crc << 1
            };
            j += 1;
        }
        table[i] = crc;
        i += 1;
    }
    table
};

/// `Crc16.Compute` — CRC over `data`.
#[must_use]
pub fn compute(data: &[u8]) -> u16 {
    let mut crc: u16 = 0xFFFF;
    for &byte in data {
        let index = ((crc >> 8) as u8) ^ byte;
        crc = (crc << 8) ^ TABLE[index as usize];
    }
    crc
}

/// `Crc16.Verify` — `data` ends with its own big-endian CRC over everything before it.
///
/// A frame shorter than the CRC itself is rejected, matching the C# `lengthWithCrc < 2` guard.
#[must_use]
pub fn verify(data: &[u8]) -> bool {
    if data.len() < 2 {
        return false;
    }
    let (body, stored) = data.split_at(data.len() - 2);
    compute(body) == u16::from_be_bytes([stored[0], stored[1]])
}

/// `Crc16.Append` — push the big-endian CRC of the current contents onto `buffer`.
pub fn append(buffer: &mut Vec<u8>) {
    let crc = compute(buffer);
    buffer.extend_from_slice(&crc.to_be_bytes());
}
