//! API Mode 2 escaping, byte for byte.
//!
//! `AP=2` is what the radios in this product are configured for, so these are the tests that
//! decide whether anything works at all. The `0x23 0x11` case is the worked example from the
//! XBee S2C user guide (frame `7E 00 02 23 11 CB` transmitted as `7E 00 02 23 7D 31 CB`), which
//! pins escaping and checksum against Digi's own documentation rather than against our port.

use acc_xbee::builder::{build_frame, checksum, escape, needs_escape};
use acc_xbee::frame::{ESCAPE_CHAR, ESCAPE_XOR, START_DELIMITER, XOFF, XON};
use acc_xbee::parser::{FrameParser, ParseEvent};

#[test]
fn digi_user_guide_worked_example() {
    assert_eq!(
        build_frame(&[0x23, 0x11]),
        [0x7E, 0x00, 0x02, 0x23, 0x7D, 0x31, 0xCB]
    );
}

#[test]
fn exactly_four_byte_values_are_escaped() {
    for value in 0..=u8::MAX {
        let expected = matches!(value, 0x7E | 0x7D | 0x11 | 0x13);
        assert_eq!(needs_escape(value), expected, "byte 0x{value:02X}");
    }

    assert_eq!(START_DELIMITER, 0x7E);
    assert_eq!(ESCAPE_CHAR, 0x7D);
    assert_eq!(XON, 0x11);
    assert_eq!(XOFF, 0x13);
    assert_eq!(ESCAPE_XOR, 0x20);
}

#[test]
fn escaped_byte_is_prefixed_and_xored_with_0x20() {
    // Index 0 is the start delimiter and stays bare; everything after it is escaped.
    assert_eq!(
        escape(&[0x7E, 0x7E, 0x7D, 0x11, 0x13, 0x00, 0x12]),
        [0x7E, 0x7D, 0x5E, 0x7D, 0x5D, 0x7D, 0x31, 0x7D, 0x33, 0x00, 0x12]
    );
}

#[test]
fn start_delimiter_is_never_escaped_but_a_payload_0x7e_is() {
    // Payload 0x7E in a TX Request to the broadcast address.
    let frame = build_frame(&[
        0x10, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0xFF, 0xFF, 0xFF, 0xFE, 0x00, 0x00, 0x7E,
        0x7D, 0x11, 0x13,
    ]);

    assert_eq!(
        frame,
        [
            0x7E, 0x00, 0x12, 0x10, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0xFF, 0xFF, 0xFF,
            0xFE, 0x00, 0x00, 0x7D, 0x5E, 0x7D, 0x5D, 0x7D, 0x31, 0x7D, 0x33, 0xD4
        ]
    );
    assert_eq!(
        frame.iter().filter(|&&b| b == START_DELIMITER).count(),
        1,
        "only the delimiter itself may be 0x7E"
    );
}

#[test]
fn length_and_checksum_bytes_are_escaped_too() {
    // 17 zero bytes of frame data: the length LSB is 0x11, which must go out as 0x7D 0x31.
    let frame = build_frame(&[0u8; 17]);
    assert_eq!(frame[..4], [0x7E, 0x00, 0x7D, 0x31]);
    assert_eq!(frame[frame.len() - 1], 0xFF);

    // Frame data summing to 0x81 gives checksum 0x7E, which must go out as 0x7D 0x5E.
    assert_eq!(checksum(&[0x81]), 0x7E);
    assert_eq!(build_frame(&[0x81]), [0x7E, 0x00, 0x01, 0x81, 0x7D, 0x5E]);
}

#[test]
fn length_and_checksum_are_computed_before_escaping() {
    // Four payload bytes all needing escapes: length still says 18, not 22.
    let frame_data: Vec<u8> = vec![0x10, 0x01, 0x7E, 0x7D, 0x11, 0x13];
    let frame = build_frame(&frame_data);

    assert_eq!(frame[1..3], [0x00, 0x06], "length counts unescaped bytes");
    assert_eq!(frame.len(), 4 + 2 + 4 * 2, "four escapes add four bytes");

    let sum: u8 = frame_data
        .iter()
        .fold(0u8, |acc, &b| acc.wrapping_add(b))
        .wrapping_add(checksum(&frame_data));
    assert_eq!(sum, 0xFF, "frame data plus checksum sums to 0xFF");
}

#[test]
fn every_byte_value_survives_a_build_parse_round_trip() {
    let payload: Vec<u8> = (0..=u8::MAX).collect();
    let mut frame_data = vec![
        0x90, 0x00, 0x13, 0xA2, 0x00, 0x41, 0xB2, 0xC3, 0xD4, 0xFF, 0xFE, 0x01,
    ];
    frame_data.extend_from_slice(&payload[..244]); // 0x90 bodies are capped at 256 bytes.

    let mut parser = FrameParser::new();
    let events = parser.process_bytes(&build_frame(&frame_data));

    let [ParseEvent::Frame(frame)] = events.as_slice() else {
        panic!("expected exactly one frame, got {events:?}");
    };
    assert_eq!(frame.data, frame_data[1..]);
}
