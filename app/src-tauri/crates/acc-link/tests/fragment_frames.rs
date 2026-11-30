//! Golden bytes for the fragment protocol v1 frame shapes.
//!
//! The expectations are read off `Core/Link/FragmentProtocol.cs`: big-endian header fields,
//! trailing big-endian CRC over everything before it.

use acc_link::fragment::{self, done, FragmentHeader, FragmentType, NackMessage};

#[test]
fn constants_match_the_csharp_source() {
    assert_eq!(fragment::VERSION, 0x01);
    assert_eq!(fragment::HEADER_SIZE, 13);
    assert_eq!(fragment::CRC_SIZE, 2);
    assert_eq!(fragment::MAX_PAYLOAD_SIZE, 30);
    assert_eq!(fragment::MAX_MESSAGE_SIZE, 10 * 1024);
    assert_eq!(fragment::FRAGMENT_TIMEOUT_MS, 500);
    assert_eq!(fragment::SESSION_TIMEOUT_MS, 30_000);
    assert_eq!(fragment::NACK_INTERVAL_MS, 200);
    assert_eq!(fragment::MAX_NACK_ROUNDS, 10);
    // NP = 49 holds a 7-byte NACK shell plus 21 two-byte indices, and not 22.
    assert_eq!(fragment::MAX_NACK_INDICES, 21);
    let full = NackMessage {
        msg_id: 1,
        missing_indices: (0..21).collect(),
    };
    assert_eq!(full.to_bytes().len(), 49);

    assert_eq!(FragmentType::Data as u8, 0x01);
    assert_eq!(FragmentType::Nack as u8, 0x02);
    assert_eq!(FragmentType::Done as u8, 0x03);
    assert_eq!(FragmentType::from_u8(0x04), None);
}

/// Two packet intervals, not a new number: the sender's DONE give-up is
/// `FRAG_TIMEOUT_MS * 2` in `Src/fragment_tx.c` and 1 000 ms in `vd_link::DONE_TIMEOUT_MS`, and
/// ACC now measures the same thing with the same value (`docs/link-recovery.md` §3).
#[test]
fn the_done_wait_is_twice_the_fragment_timeout() {
    assert_eq!(fragment::DONE_TIMEOUT_MS, 2 * fragment::FRAGMENT_TIMEOUT_MS);
    assert_eq!(fragment::DONE_TIMEOUT_MS, 1_000);
}

#[test]
fn header_round_trips_through_golden_bytes() {
    const GOLDEN: [u8; 13] = [
        0x01, 0x01, 0x12, 0x34, 0x00, 0x0A, 0xBB, 0xCC, 0x00, 0x05, 0x00, 0x2A, 0x1E,
    ];

    let header = FragmentHeader {
        version: 0x01,
        frame_type: FragmentType::Data as u8,
        msg_id: 0x1234,
        total_len: 0x000A_BBCC,
        frag_idx: 5,
        frag_cnt: 42,
        payload_len: 30,
    };

    assert_eq!(header.to_bytes(), GOLDEN);
    assert_eq!(FragmentHeader::read_from(&GOLDEN), Some(header));
    assert_eq!(header.total_size(), 13 + 30 + 2);
    assert_eq!(header.fragment_type(), Some(FragmentType::Data));
}

#[test]
fn header_keeps_an_undefined_type_byte() {
    // C# casts `(FragmentType)buffer[offset + 1]`, which keeps values outside the enum.
    let mut bytes = [0u8; 13];
    bytes[0] = 0x01;
    bytes[1] = 0x7F;

    let header = FragmentHeader::read_from(&bytes).expect("13 bytes is a full header");
    assert_eq!(header.frame_type, 0x7F);
    assert_eq!(header.fragment_type(), None);
}

#[test]
fn header_needs_thirteen_bytes() {
    assert_eq!(FragmentHeader::read_from(&[0u8; 12]), None);
}

#[test]
fn nack_golden_bytes() {
    const GOLDEN: [u8; 11] = [
        0x01, 0x02, 0x12, 0x34, 0x02, 0x00, 0x01, 0x00, 0x05, 0x21, 0x54,
    ];

    let nack = NackMessage {
        msg_id: 0x1234,
        missing_indices: vec![1, 5],
    };

    assert_eq!(nack.to_bytes(), GOLDEN);
    assert_eq!(NackMessage::from_bytes(&GOLDEN), Some(nack));
}

/// The count byte is one byte: a longer list is cut to the first 255 indices so the count
/// still matches what follows it, instead of wrapping (256 used to encode as count 0).
#[test]
fn nack_with_more_than_255_indices_is_truncated_not_wrapped() {
    let nack = NackMessage {
        msg_id: 7,
        missing_indices: (0..300).collect(),
    };

    let bytes = nack.to_bytes();
    assert_eq!(bytes[4], 255);
    assert_eq!(bytes.len(), 5 + 255 * 2 + 2);
    assert_eq!(
        NackMessage::from_bytes(&bytes),
        Some(NackMessage {
            msg_id: 7,
            missing_indices: (0..255).collect(),
        })
    );
}

#[test]
fn nack_with_no_indices_is_seven_bytes_but_unparseable() {
    let frame = NackMessage {
        msg_id: 1,
        missing_indices: Vec::new(),
    }
    .to_bytes();

    assert_eq!(frame, [0x01, 0x02, 0x00, 0x01, 0x00, 0x65, 0x04]);
    // `FromBytes` needs 7 bytes, so an empty NACK is exactly on the boundary and parses back.
    assert_eq!(
        NackMessage::from_bytes(&frame),
        Some(NackMessage {
            msg_id: 1,
            missing_indices: Vec::new(),
        })
    );
}

#[test]
fn nack_rejects_short_bad_crc_and_wrong_discriminators() {
    let valid = NackMessage {
        msg_id: 9,
        missing_indices: vec![3],
    }
    .to_bytes();

    assert_eq!(
        NackMessage::from_bytes(&valid[..6]),
        None,
        "below the 7-byte floor"
    );

    let mut bad_crc = valid.clone();
    *bad_crc.last_mut().expect("non-empty") ^= 0xFF;
    assert_eq!(NackMessage::from_bytes(&bad_crc), None);

    // Version and type are checked after the CRC, so the CRC has to be rebuilt to reach them.
    let mut wrong_version = valid.clone();
    wrong_version[0] = 0x02;
    recrc(&mut wrong_version);
    assert_eq!(NackMessage::from_bytes(&wrong_version), None);

    let mut wrong_type = valid.clone();
    wrong_type[1] = FragmentType::Data as u8;
    recrc(&mut wrong_type);
    assert_eq!(NackMessage::from_bytes(&wrong_type), None);
}

#[test]
fn nack_rejects_a_count_longer_than_the_frame() {
    let mut frame = NackMessage {
        msg_id: 9,
        missing_indices: vec![3],
    }
    .to_bytes();
    frame[4] = 4; // claims four indices in a frame sized for one
    recrc(&mut frame);

    assert_eq!(NackMessage::from_bytes(&frame), None);
}

#[test]
fn done_golden_bytes() {
    assert_eq!(done::to_bytes(0xBEEF), [0x01, 0x03, 0xBE, 0xEF, 0x9A, 0xE7]);
    assert_eq!(done::to_bytes(1), [0x01, 0x03, 0x00, 0x01, 0xBB, 0x05]);

    assert_eq!(done::from_bytes(&done::to_bytes(0xBEEF)), Some(0xBEEF));
    assert_eq!(done::SIZE, 6);
}

#[test]
fn done_rejects_anything_but_six_valid_bytes() {
    let valid = done::to_bytes(7);

    assert_eq!(done::from_bytes(&valid[..5]), None, "too short");

    let mut too_long = valid.clone();
    too_long.push(0x00);
    assert_eq!(done::from_bytes(&too_long), None, "length must be exact");

    let mut bad_crc = valid.clone();
    bad_crc[5] ^= 0xFF;
    assert_eq!(done::from_bytes(&bad_crc), None);

    let mut wrong_type = valid.clone();
    wrong_type[1] = FragmentType::Nack as u8;
    recrc(&mut wrong_type);
    assert_eq!(done::from_bytes(&wrong_type), None);
}

/// Recompute the trailing CRC after editing a frame body.
fn recrc(frame: &mut [u8]) {
    let len = frame.len();
    let crc = acc_link::crc16::compute(&frame[..len - 2]);
    frame[len - 2..].copy_from_slice(&crc.to_be_bytes());
}
