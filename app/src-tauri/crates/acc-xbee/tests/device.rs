//! `XBeeDevice`'s frame-id correlation and event projection, with no port involved.

use acc_xbee::builder::build_frame;
use acc_xbee::device::{at_register_u32, DeviceEvent, XBeeDevice};
use acc_xbee::frame::{AtCommandResponseFrame, BROADCAST_ADDRESS_64};

fn tx_status_frame(frame_id: u8, delivery_status: u8) -> Vec<u8> {
    build_frame(&[0x8B, frame_id, 0xFF, 0xFE, 0x00, delivery_status, 0x00])
}

fn at_response_frame(frame_id: u8, command: [u8; 2], status: u8, data: &[u8]) -> Vec<u8> {
    let mut frame_data = vec![0x88, frame_id, command[0], command[1], status];
    frame_data.extend_from_slice(data);
    build_frame(&frame_data)
}

#[test]
fn tx_status_is_surfaced_only_for_an_awaited_frame_id() {
    let mut device = XBeeDevice::new();
    let built = device.begin_send_data(BROADCAST_ADDRESS_64, b"payload");
    assert!(device.is_tx_status_pending(built.frame_id));

    // A status for some other frame id is dropped, as C# does when the dictionary misses.
    let other = built.frame_id.wrapping_add(7);
    assert!(device
        .handle_bytes(&tx_status_frame(other, 0x00))
        .is_empty());

    let events = device.handle_bytes(&tx_status_frame(built.frame_id, 0x00));
    let [DeviceEvent::TxStatus(status)] = events.as_slice() else {
        panic!("expected one TX status, got {events:?}");
    };
    assert_eq!(status.frame_id, built.frame_id);
    assert!(
        !device.is_tx_status_pending(built.frame_id),
        "consumed once"
    );

    // A duplicate is dropped.
    assert!(device
        .handle_bytes(&tx_status_frame(built.frame_id, 0x00))
        .is_empty());
}

#[test]
fn send_data_no_wait_does_not_await_a_tx_status() {
    let mut device = XBeeDevice::new();
    let built = device.send_data_no_wait(BROADCAST_ADDRESS_64, b"fragment");

    // The builder still stamps a real frame id, so the radio answers — and the answer is
    // dropped, which is exactly what WinUI does.
    assert_ne!(built.frame_id, 0);
    assert!(!device.is_tx_status_pending(built.frame_id));
    assert!(device
        .handle_bytes(&tx_status_frame(built.frame_id, 0x00))
        .is_empty());
}

#[test]
fn at_response_is_surfaced_only_for_an_awaited_frame_id() {
    let mut device = XBeeDevice::new();
    let built = device.begin_at_command(*b"SH", None);
    assert!(device.is_at_response_pending(built.frame_id));

    assert!(device
        .handle_bytes(&at_response_frame(
            built.frame_id.wrapping_add(1),
            *b"SH",
            0,
            &[0x00, 0x13, 0xA2, 0x00]
        ))
        .is_empty());

    let events = device.handle_bytes(&at_response_frame(
        built.frame_id,
        *b"SH",
        0,
        &[0x00, 0x13, 0xA2, 0x00],
    ));
    let [DeviceEvent::AtResponse(response)] = events.as_slice() else {
        panic!("expected one AT response, got {events:?}");
    };
    assert_eq!(response.command, *b"SH");
    assert_eq!(response.data, [0x00, 0x13, 0xA2, 0x00]);
}

#[test]
fn rx_packets_and_explicit_rx_both_arrive_as_rf_data() {
    let mut device = XBeeDevice::new();

    let rx = build_frame(&[
        0x90, 0x00, 0x13, 0xA2, 0x00, 0x41, 0xB2, 0xC3, 0xD4, 0xFF, 0xFE, 0x01, 0xDE, 0xAD,
    ]);
    let explicit = build_frame(&[
        0x91, 0x00, 0x13, 0xA2, 0x00, 0x41, 0xB2, 0xC3, 0xD5, 0xFF, 0xFE, 0xE8, 0xE8, 0x00, 0x11,
        0xC1, 0x05, 0x01, 0xBE, 0xEF,
    ]);

    let mut events = device.handle_bytes(&rx);
    events.extend(device.handle_bytes(&explicit));

    let [DeviceEvent::RxPacket(first), DeviceEvent::RxPacket(second)] = events.as_slice() else {
        panic!("expected two RX packets, got {events:?}");
    };
    assert_eq!(first.source_address64, 0x0013_A200_41B2_C3D4);
    assert_eq!(first.rf_data, [0xDE, 0xAD]);
    assert_eq!(second.source_address64, 0x0013_A200_41B2_C3D5);
    assert_eq!(second.rf_data, [0xBE, 0xEF]);
}

#[test]
fn parse_errors_are_surfaced_rather_than_swallowed() {
    let mut device = XBeeDevice::new();
    let events = device.handle_bytes(&[0x7E, 0x00, 0x00]);
    assert!(
        matches!(events.as_slice(), [DeviceEvent::ParseError(_)]),
        "got {events:?}"
    );
}

#[test]
fn reset_abandons_every_outstanding_response() {
    let mut device = XBeeDevice::new();
    let tx = device.begin_send_data(BROADCAST_ADDRESS_64, b"x");
    let at = device.begin_at_command(*b"SL", None);

    device.reset();

    assert!(!device.is_tx_status_pending(tx.frame_id));
    assert!(!device.is_at_response_pending(at.frame_id));
    assert!(device
        .handle_bytes(&tx_status_frame(tx.frame_id, 0))
        .is_empty());
}

#[test]
fn at_register_needs_four_bytes_and_a_success_status() {
    let ok = AtCommandResponseFrame {
        frame_id: 1,
        command: *b"SH",
        status: 0,
        data: vec![0x00, 0x13, 0xA2, 0x00, 0xEE],
    };
    assert_eq!(
        at_register_u32(&ok),
        Some(0x0013_A200),
        "extra bytes ignored"
    );

    let failed = AtCommandResponseFrame {
        status: 1,
        ..ok.clone()
    };
    assert_eq!(at_register_u32(&failed), None);

    let short = AtCommandResponseFrame {
        data: vec![0x00, 0x13, 0xA2],
        ..ok
    };
    assert_eq!(at_register_u32(&short), None);
}
