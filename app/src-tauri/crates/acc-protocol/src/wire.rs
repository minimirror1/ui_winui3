//! Primitives shared by the encode/decode modules.
//!
//! The reads mirror `System.Buffers.Binary.BinaryPrimitives` (little endian, panics on a
//! short buffer exactly where the BCL throws), and `round_half_even` mirrors the rounding
//! mode `Math.Round(double)` uses.

/// `BinaryPrimitives.ReadUInt16LittleEndian`.
pub(crate) fn read_u16_le(data: &[u8]) -> u16 {
    u16::from_le_bytes([data[0], data[1]])
}

/// `BinaryPrimitives.ReadInt16LittleEndian`.
pub(crate) fn read_i16_le(data: &[u8]) -> i16 {
    i16::from_le_bytes([data[0], data[1]])
}

/// `BinaryPrimitives.ReadUInt32LittleEndian`.
pub(crate) fn read_u32_le(data: &[u8]) -> u32 {
    u32::from_le_bytes([data[0], data[1], data[2], data[3]])
}

/// `Math.Round(double)` — banker's rounding (`MidpointRounding.ToEven`).
///
/// Rust's `f64::round` rounds midpoints away from zero, so using it directly would move a
/// motor one raw step further than the WinUI build at `.5` positions.
// Detecting an exact midpoint is what this function is for, so the float equality is the point.
#[allow(clippy::float_cmp)]
pub(crate) fn round_half_even(value: f64) -> f64 {
    let truncated = value.trunc();
    let fraction = value - truncated;
    if fraction.abs() != 0.5 {
        return value.round();
    }

    // Exact midpoint: pick the even neighbour.
    if (truncated / 2.0).fract() == 0.0 {
        truncated
    } else {
        truncated + fraction.signum()
    }
}
