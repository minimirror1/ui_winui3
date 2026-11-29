//! `ApiFrameParser`: unescaping, framing, checksum, and the four decoded body types.

use acc_xbee::frame::{frame_type, DeliveryStatus, FramePayload};
use acc_xbee::parser::{FrameParser, ParseError, ParseEvent, MAX_FRAME_LENGTH};

/// 0x90 from 0013A20041B2C3D4, options 0x01, payload `01 02 7E`.
const RX_PACKET: &[u8] = &[
    0x7E, 0x00, 0x0F, 0x90, 0x00, 0x7D, 0x33, 0xA2, 0x00, 0x41, 0xB2, 0xC3, 0xD4, 0xFF, 0xFE, 0x01,
    0x01, 0x02, 0x7D, 0x5E, 0xB1,
];

/// 0x91 from the same address, endpoints E8/E8, cluster 0x0011, profile 0xC105, payload `AA BB`.
const EXPLICIT_RX: &[u8] = &[
    0x7E, 0x00, 0x14, 0x91, 0x00, 0x7D, 0x33, 0xA2, 0x00, 0x41, 0xB2, 0xC3, 0xD4, 0xFF, 0xFE, 0xE8,
    0xE8, 0x00, 0x7D, 0x31, 0xC1, 0x05, 0x01, 0xAA, 0xBB, 0x25,
];

/// 0x8B for frame id 0x52, dest16 0x7D84, 0 retries, SUCCESS, discovery 0x01.
const TX_STATUS: &[u8] = &[
    0x7E, 0x00, 0x07, 0x8B, 0x52, 0x7D, 0x5D, 0x84, 0x00, 0x00, 0x01, 0x20,
];

/// 0x88 answering `SH` with 0013A200.
const AT_RESPONSE: &[u8] = &[
    0x7E, 0x00, 0x09, 0x88, 0x01, 0x53, 0x48, 0x00, 0x00, 0x7D, 0x33, 0xA2, 0x00, 0x26,
];

fn parse_one(bytes: &[u8]) -> FramePayload {
    let mut parser = FrameParser::new();
    let events = parser.process_bytes(bytes);
    let [ParseEvent::Frame(frame)] = events.as_slice() else {
        panic!("expected exactly one frame, got {events:?}");
    };
    frame.payload.clone()
}

#[test]
fn parses_rx_packet() {
    let FramePayload::RxPacket(rx) = parse_one(RX_PACKET) else {
        panic!("expected an RX packet");
    };

    assert_eq!(rx.source_address64, 0x0013_A200_41B2_C3D4);
    assert_eq!(rx.source_address16, 0xFFFE);
    assert_eq!(rx.receive_options, 0x01);
    assert_eq!(rx.rf_data, [0x01, 0x02, 0x7E]);
}

#[test]
fn parses_explicit_rx_indicator() {
    let FramePayload::ExplicitRx(explicit) = parse_one(EXPLICIT_RX) else {
        panic!("expected an explicit RX indicator");
    };

    assert_eq!(explicit.source_address64, 0x0013_A200_41B2_C3D4);
    assert_eq!(explicit.source_endpoint, 0xE8);
    assert_eq!(explicit.dest_endpoint, 0xE8);
    assert_eq!(explicit.cluster_id, 0x0011);
    assert_eq!(explicit.profile_id, 0xC105);
    assert_eq!(explicit.receive_options, 0x01);
    assert_eq!(explicit.rf_data, [0xAA, 0xBB]);

    // The 0x91 → 0x90 conversion `XBeeDevice.HandleFrame` performs.
    let rx = explicit.to_rx_packet();
    assert_eq!(rx.source_address64, explicit.source_address64);
    assert_eq!(rx.source_address16, explicit.source_address16);
    assert_eq!(rx.receive_options, explicit.receive_options);
    assert_eq!(rx.rf_data, explicit.rf_data);
}

#[test]
fn parses_tx_status() {
    let FramePayload::TxStatus(status) = parse_one(TX_STATUS) else {
        panic!("expected a TX status");
    };

    assert_eq!(status.frame_id, 0x52);
    assert_eq!(status.dest_address16, 0x7D84);
    assert_eq!(status.transmit_retry_count, 0);
    assert_eq!(
        DeliveryStatus::from_u8(status.delivery_status),
        Some(DeliveryStatus::Success)
    );
    assert_eq!(status.discovery_status, 0x01);
}

#[test]
fn undefined_delivery_status_survives_parsing() {
    // C# casts the raw byte to the enum, so an unknown code is carried, not rejected.
    let frame = acc_xbee::builder::build_frame(&[0x8B, 0x52, 0xFF, 0xFE, 0x00, 0x99, 0x01]);

    let FramePayload::TxStatus(status) = parse_one(&frame) else {
        panic!("expected a TX status");
    };
    assert_eq!(status.delivery_status, 0x99);
    assert_eq!(DeliveryStatus::from_u8(0x99), None);
}

#[test]
fn parses_at_command_response() {
    let FramePayload::AtResponse(response) = parse_one(AT_RESPONSE) else {
        panic!("expected an AT response");
    };

    assert_eq!(response.frame_id, 1);
    assert_eq!(response.command, *b"SH");
    assert_eq!(response.command_string(), "SH");
    assert!(response.is_success());
    assert_eq!(response.data, [0x00, 0x13, 0xA2, 0x00]);
}

#[test]
fn unknown_frame_type_is_reported_without_a_decoded_body() {
    // 0x8A Modem Status, which this crate does not decode.
    let mut parser = FrameParser::new();
    let events = parser.process_bytes(&[0x7E, 0x00, 0x02, 0x8A, 0x00, 0x75]);

    let [ParseEvent::Frame(frame)] = events.as_slice() else {
        panic!("expected exactly one frame, got {events:?}");
    };
    assert_eq!(frame.frame_type, frame_type::MODEM_STATUS);
    assert_eq!(frame.data, [0x00]);
    assert_eq!(frame.payload, FramePayload::None);
}

#[test]
fn frames_split_across_reads_are_reassembled() {
    let mut parser = FrameParser::new();

    // One byte per read, the worst case a 100 ms read timeout can produce.
    let mut events = Vec::new();
    for byte in RX_PACKET {
        events.extend(parser.process_bytes(&[*byte]));
    }
    assert!(matches!(events.as_slice(), [ParseEvent::Frame(_)]));

    // And split right between an escape prefix and its escaped byte.
    let split = RX_PACKET.iter().position(|&b| b == 0x7D).unwrap() + 1;
    let mut parser = FrameParser::new();
    assert!(parser.process_bytes(&RX_PACKET[..split]).is_empty());
    assert!(matches!(
        parser.process_bytes(&RX_PACKET[split..]).as_slice(),
        [ParseEvent::Frame(_)]
    ));
}

#[test]
fn leading_garbage_is_skipped() {
    let mut noisy = vec![0x00, 0xFF, 0x7D, 0x11, 0x13, 0x42];
    noisy.extend_from_slice(RX_PACKET);

    let mut parser = FrameParser::new();
    let events = parser.process_bytes(&noisy);
    assert!(
        matches!(events.as_slice(), [ParseEvent::Frame(_)]),
        "got {events:?}"
    );
}

#[test]
fn two_frames_in_one_read_both_come_out() {
    let mut both = RX_PACKET.to_vec();
    both.extend_from_slice(AT_RESPONSE);

    let mut parser = FrameParser::new();
    let events = parser.process_bytes(&both);
    assert_eq!(events.len(), 2, "got {events:?}");
    assert!(matches!(
        events[0],
        ParseEvent::Frame(ref f) if matches!(f.payload, FramePayload::RxPacket(_))
    ));
    assert!(matches!(
        events[1],
        ParseEvent::Frame(ref f) if matches!(f.payload, FramePayload::AtResponse(_))
    ));
}

#[test]
fn checksum_error_is_reported_and_the_parser_resynchronises() {
    let mut corrupted = RX_PACKET.to_vec();
    *corrupted.last_mut().unwrap() ^= 0x01;

    let mut parser = FrameParser::new();
    let events = parser.process_bytes(&corrupted);
    assert_eq!(
        events,
        // The parser reports the sum it reached: 0xFF for a good frame, one less here.
        [ParseEvent::Error(ParseError::Checksum { got: 0xFE })]
    );

    // The next good frame still parses.
    assert!(matches!(
        parser.process_bytes(RX_PACKET).as_slice(),
        [ParseEvent::Frame(_)]
    ));
}

#[test]
fn zero_and_oversized_lengths_are_rejected() {
    let mut parser = FrameParser::new();
    assert_eq!(
        parser.process_bytes(&[0x7E, 0x00, 0x00]),
        [ParseEvent::Error(ParseError::InvalidFrameLength(0))]
    );

    assert_eq!(
        parser.process_bytes(&[0x7E, 0x01, 0x01]),
        [ParseEvent::Error(ParseError::InvalidFrameLength(257))]
    );

    // 256 is still accepted: frame data length 0x0100.
    assert_eq!(MAX_FRAME_LENGTH, 256);
    let frame = acc_xbee::builder::build_frame(&vec![0x8A; MAX_FRAME_LENGTH]);
    assert_eq!(frame[1..3], [0x01, 0x00]);
    assert!(matches!(
        parser.process_bytes(&frame).as_slice(),
        [ParseEvent::Frame(_)]
    ));
}

#[test]
fn short_body_reports_the_error_then_the_undecoded_frame() {
    // An RX Packet truncated to 11 bytes of frame data: one byte short of the 12-byte minimum.
    let frame_data = [
        0x90, 0x00, 0x13, 0xA2, 0x00, 0x41, 0xB2, 0xC3, 0xD4, 0xFF, 0xFE,
    ];
    let mut parser = FrameParser::new();
    let events = parser.process_bytes(&acc_xbee::builder::build_frame(&frame_data));

    assert_eq!(events.len(), 2, "got {events:?}");
    assert_eq!(
        events[0],
        ParseEvent::Error(ParseError::RxPacketTooShort(11))
    );
    let ParseEvent::Frame(frame) = &events[1] else {
        panic!("expected the frame after the error");
    };
    assert_eq!(frame.frame_type, frame_type::RX_PACKET);
    assert_eq!(frame.payload, FramePayload::None);
}

#[test]
fn short_bodies_of_every_decoded_type_are_reported() {
    let cases: [(&[u8], ParseError); 3] = [
        (
            &[0x91, 0x00, 0x13, 0xA2, 0x00, 0x41, 0xB2, 0xC3, 0xD4],
            ParseError::ExplicitRxTooShort(9),
        ),
        (&[0x8B, 0x52, 0x7D], ParseError::TxStatusTooShort(3)),
        (&[0x88, 0x01, 0x53, 0x48], ParseError::AtResponseTooShort(4)),
    ];

    for (frame_data, expected) in cases {
        let mut parser = FrameParser::new();
        let events = parser.process_bytes(&acc_xbee::builder::build_frame(frame_data));
        assert_eq!(events[0], ParseEvent::Error(expected), "for {frame_data:?}");
    }
}

/// Asserts `events` is exactly one `TruncatedFrame` error followed by the RX packet and the AT
/// response.
fn assert_truncated_then_two_frames(events: &[ParseEvent]) {
    assert_eq!(events.len(), 3, "got {events:?}");
    assert_eq!(events[0], ParseEvent::Error(ParseError::TruncatedFrame));
    assert!(matches!(
        events[1],
        ParseEvent::Frame(ref f) if matches!(f.payload, FramePayload::RxPacket(_))
    ));
    assert!(matches!(
        events[2],
        ParseEvent::Frame(ref f) if matches!(f.payload, FramePayload::AtResponse(_))
    ));
}

fn truncated_then_two_frames(truncated: &[u8]) -> Vec<u8> {
    let mut stream = truncated.to_vec();
    stream.extend_from_slice(RX_PACKET);
    stream.extend_from_slice(AT_RESPONSE);
    stream
}

#[test]
fn raw_delimiter_mid_frame_data_abandons_the_truncated_frame() {
    // Header promises 5 bytes of frame data; only one arrives before the next frame.
    let stream = truncated_then_two_frames(&[0x7E, 0x00, 0x05, 0x8A]);
    let mut parser = FrameParser::new();
    assert_truncated_then_two_frames(&parser.process_bytes(&stream));
}

#[test]
fn raw_delimiter_in_length_and_checksum_states_abandons_the_truncated_frame() {
    let cases: [(&str, &[u8]); 4] = [
        ("length msb", &[0x7E]),
        ("length lsb", &[0x7E, 0x00]),
        ("checksum", &[0x7E, 0x00, 0x02, 0x8A, 0x00]),
        // Checksum state reached through an escaped 0x7E data byte.
        (
            "checksum after escaped data",
            &[0x7E, 0x00, 0x01, 0x7D, 0x5E],
        ),
    ];
    for (state, truncated) in cases {
        let mut parser = FrameParser::new();
        let events = parser.process_bytes(&truncated_then_two_frames(truncated));
        assert_eq!(events.len(), 3, "{state}: got {events:?}");
        assert_truncated_then_two_frames(&events);
    }
}

#[test]
fn escaped_delimiter_is_still_literal_frame_data() {
    // RX_PACKET carries 0x7E in its payload as 7D 5E.
    assert!(RX_PACKET.windows(2).any(|w| w == [0x7D, 0x5E]));
    let FramePayload::RxPacket(rx) = parse_one(RX_PACKET) else {
        panic!("expected an RX packet");
    };
    assert_eq!(rx.rf_data, [0x01, 0x02, 0x7E]);

    // Escaped 0x7E in the length LSB and in every data byte, via the escaping builder.
    let frame = acc_xbee::builder::build_frame(&[0x7E; 0x7E]);
    assert_eq!(frame[1..4], [0x00, 0x7D, 0x5E]);
    let mut parser = FrameParser::new();
    let events = parser.process_bytes(&frame);
    let [ParseEvent::Frame(parsed)] = events.as_slice() else {
        panic!("expected exactly one frame, got {events:?}");
    };
    assert_eq!(parsed.frame_type, 0x7E);
    assert_eq!(parsed.data, [0x7E; 0x7D]);
}

#[test]
fn byte_by_byte_and_chunked_feeding_give_identical_events() {
    let mut stream = vec![0x00, 0x7D, 0x13];
    stream.extend(truncated_then_two_frames(&[0x7E, 0x00, 0x05, 0x8A]));
    stream.extend_from_slice(&[0x7E, 0x00]);
    stream.extend_from_slice(EXPLICIT_RX);
    let mut corrupted = TX_STATUS.to_vec();
    *corrupted.last_mut().unwrap() ^= 0x01;
    stream.extend(corrupted);
    stream.extend_from_slice(&[0x7E, 0x01, 0x01]);
    stream.extend_from_slice(TX_STATUS);

    let whole = FrameParser::new().process_bytes(&stream);
    assert_eq!(
        whole
            .iter()
            .filter(|e| matches!(e, ParseEvent::Frame(_)))
            .count(),
        4,
        "got {whole:?}"
    );

    for chunk in 1..=stream.len() {
        let mut parser = FrameParser::new();
        let events: Vec<_> = stream
            .chunks(chunk)
            .flat_map(|c| parser.process_bytes(c))
            .collect();
        assert_eq!(events, whole, "chunk size {chunk}");
    }
}

#[test]
fn random_bytes_never_panic_and_a_good_frame_still_parses_afterwards() {
    // Deterministic xorshift, biased toward the framing bytes so every state is exercised.
    let mut state: u32 = 0x2545_F491;
    let mut next = move || {
        state ^= state << 13;
        state ^= state >> 17;
        state ^= state << 5;
        state
    };
    let mut parser = FrameParser::new();
    for _ in 0..200 {
        let len = (next() % 600) as usize;
        let bytes: Vec<u8> = (0..len)
            .map(|_| match next() % 8 {
                0 => 0x7E,
                1 => 0x7D,
                2 => 0x00,
                _ => next() as u8,
            })
            .collect();
        let _ = parser.process_bytes(&bytes);

        // Whatever state the noise left behind, a whole frame resynchronises the parser. The
        // leading 0x00 absorbs a dangling escape prefix, which would otherwise turn the
        // delimiter into data.
        let mut events = parser.process_bytes(&[0x00]);
        events.extend(parser.process_bytes(AT_RESPONSE));
        assert!(
            matches!(
                events.last(),
                Some(ParseEvent::Frame(f)) if matches!(f.payload, FramePayload::AtResponse(_))
            ),
            "got {events:?}"
        );
    }
}

#[test]
fn reset_drops_a_partial_frame() {
    let mut parser = FrameParser::new();
    assert!(parser.process_bytes(&RX_PACKET[..10]).is_empty());

    parser.reset();

    // The rest of the old frame is garbage now; only the next whole frame comes out.
    let mut events = parser.process_bytes(&RX_PACKET[10..]);
    events.extend(parser.process_bytes(AT_RESPONSE));
    assert_eq!(events.len(), 1, "got {events:?}");
    assert!(matches!(
        events[0],
        ParseEvent::Frame(ref f) if matches!(f.payload, FramePayload::AtResponse(_))
    ));
}
