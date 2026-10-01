//! CRC-16/CCITT-FALSE vectors.
//!
//! `Core/Link/Crc16.cs` has no MSTest coverage, so these are the standard CCITT-FALSE vectors
//! (`"123456789"` → `0x29B1`) plus values recomputed from the C# algorithm by hand.

use acc_link::crc16;

#[test]
fn known_ccitt_false_vectors() {
    assert_eq!(
        crc16::compute(b""),
        0xFFFF,
        "initial value with nothing consumed"
    );
    assert_eq!(
        crc16::compute(b"123456789"),
        0x29B1,
        "CRC-16/CCITT-FALSE check value"
    );
    assert_eq!(crc16::compute(b"A"), 0xB915);
    assert_eq!(crc16::compute(&[0x00]), 0xE1F0);
    assert_eq!(crc16::compute(&[0x00, 0x00]), 0x1D0F);
    assert_eq!(crc16::compute(&[0xFF]), 0xFF00);
    assert_eq!(crc16::compute(&[0xDE, 0xAD, 0xBE, 0xEF]), 0x4097);
}

#[test]
fn append_writes_big_endian_and_verifies() {
    let mut buffer = b"123456789".to_vec();
    crc16::append(&mut buffer);

    assert_eq!(&buffer[9..], &[0x29, 0xB1], "CRC is stored big endian");
    assert!(crc16::verify(&buffer));
}

#[test]
fn verify_rejects_a_single_flipped_bit() {
    let mut buffer = b"123456789".to_vec();
    crc16::append(&mut buffer);

    for i in 0..buffer.len() {
        let mut corrupted = buffer.clone();
        corrupted[i] ^= 0x01;
        assert!(
            !crc16::verify(&corrupted),
            "bit flip at {i} must fail the CRC"
        );
    }
}

#[test]
fn verify_rejects_frames_shorter_than_the_crc() {
    // C#: `if (lengthWithCrc < 2) return false;`
    assert!(!crc16::verify(&[]));
    assert!(!crc16::verify(&[0x01]));
    // Two bytes means an empty body, whose CRC is the initial value.
    assert!(crc16::verify(&[0xFF, 0xFF]));
}
