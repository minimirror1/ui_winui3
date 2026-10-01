//! Golden frames out of `ApiFrameBuilder`, and the frame-id rules around them.

use acc_xbee::builder::FrameBuilder;
use acc_xbee::frame::{
    frame_type, TxRequestFrame, BROADCAST_ADDRESS_64, DEFAULT_BROADCAST_RADIUS,
    DEFAULT_TRANSMIT_OPTIONS, UNKNOWN_ADDRESS_16,
};

#[test]
fn broadcast_tx_request_golden_bytes() {
    let mut builder = FrameBuilder::new();
    let built = builder.build_tx_request(&TxRequestFrame {
        dest_address64: BROADCAST_ADDRESS_64,
        rf_data: b"Hi".to_vec(),
        ..TxRequestFrame::default()
    });

    assert_eq!(built.frame_id, 1);
    assert_eq!(
        built.bytes,
        [
            0x7E, // start delimiter
            0x00, 0x10, // frame data length = 16
            0x10, // TX Request
            0x01, // frame id
            0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0xFF, 0xFF, // 64-bit dest, big endian
            0xFF, 0xFE, // 16-bit dest = unknown
            0x00, // broadcast radius
            0x00, // options
            0x48, 0x69, // "Hi"
            0x42, // checksum
        ]
    );
}

#[test]
fn broadcast_address_is_the_digimesh_value() {
    assert_eq!(BROADCAST_ADDRESS_64, 0x0000_0000_0000_FFFF);
    assert_eq!(
        BROADCAST_ADDRESS_64.to_be_bytes(),
        [0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0xFF, 0xFF]
    );
}

#[test]
fn tx_request_defaults_match_the_csharp_property_initialisers() {
    let request = TxRequestFrame::default();
    assert_eq!(request.frame_id, 0);
    assert_eq!(request.dest_address16, UNKNOWN_ADDRESS_16);
    assert_eq!(request.broadcast_radius, DEFAULT_BROADCAST_RADIUS);
    assert_eq!(request.options, DEFAULT_TRANSMIT_OPTIONS);
    assert!(request.rf_data.is_empty());
}

#[test]
fn unicast_address_is_written_big_endian() {
    let mut builder = FrameBuilder::new();
    let built = builder.build_tx_request(&TxRequestFrame {
        frame_id: 0x42,
        dest_address64: 0x0013_A200_41B2_C3D4,
        ..TxRequestFrame::default()
    });

    assert_eq!(built.frame_id, 0x42, "an explicit frame id is kept");
    assert_eq!(built.bytes[3], frame_type::TX_REQUEST);
    assert_eq!(built.bytes[4], 0x42);
    // 0x13 inside the address has to be escaped.
    assert_eq!(
        built.bytes[5..14],
        [0x00, 0x7D, 0x33, 0xA2, 0x00, 0x41, 0xB2, 0xC3, 0xD4]
    );
}

#[test]
fn at_command_golden_bytes() {
    let mut builder = FrameBuilder::new();

    let sh = builder.build_at_command(1, *b"SH", None);
    assert_eq!(sh.bytes, [0x7E, 0x00, 0x04, 0x08, 0x01, 0x53, 0x48, 0x5B]);

    let ap = builder.build_at_command(7, *b"AP", Some(&[0x02]));
    assert_eq!(
        ap.bytes,
        [0x7E, 0x00, 0x05, 0x08, 0x07, 0x41, 0x50, 0x02, 0x5D]
    );
}

#[test]
fn frame_ids_run_1_to_255_and_wrap_to_1_never_0() {
    let mut builder = FrameBuilder::new();
    let ids: Vec<u8> = (0..255).map(|_| builder.next_frame_id()).collect();

    assert_eq!(ids.first(), Some(&1));
    assert_eq!(ids.last(), Some(&255));
    assert_eq!(builder.next_frame_id(), 1, "wraps past 255 back to 1");
    assert!(!ids.contains(&0), "0 means 'no response expected'");
}

#[test]
fn frame_id_zero_is_replaced_by_the_next_id() {
    // This is why `SendDataNoWait`'s FrameId = 0 never reaches the wire: the builder overwrites
    // it, so the radio answers with a TX Status that nothing is waiting for.
    let mut builder = FrameBuilder::new();
    let built = builder.build_tx_request(&TxRequestFrame {
        frame_id: 0,
        dest_address64: BROADCAST_ADDRESS_64,
        ..TxRequestFrame::default()
    });

    assert_eq!(built.frame_id, 1);
    assert_eq!(built.bytes[4], 1);

    let at = builder.build_at_command(0, *b"SL", None);
    assert_eq!(at.frame_id, 2);
    assert_eq!(at.bytes[4], 2);
}
