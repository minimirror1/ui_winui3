//! `acc-link` fragments carried over `acc-xbee` framing and back.
//!
//! The fragment header's length and CRC fields regularly land on `0x7E`, `0x11` or `0x13`, so
//! this is where an escaping mistake in either direction shows up as a lost message rather than
//! as a failed byte comparison.

use acc_link::{FragmentReceiver, FragmentTransmitter, RxEvent, SessionManager};
use acc_xbee::builder::build_frame;
use acc_xbee::device::DeviceEvent;
use acc_xbee::frame::{frame_type, FramePayload, BROADCAST_ADDRESS_64};
use acc_xbee::parser::{FrameParser, ParseEvent};
use acc_xbee::XBeeDevice;

const HOST_ADDRESS: u64 = 0x0013_A200_41B2_C3D4;

/// What the local radio does with a TX Request: unescape it, strip the API header, and put the
/// RF data on the air. `[FrameId][64-bit Dest][16-bit Dest][Radius][Options]` is 13 bytes.
fn rf_data_from_tx_request(frame: &[u8]) -> Vec<u8> {
    let mut parser = FrameParser::new();
    let events = parser.process_bytes(frame);

    let [ParseEvent::Frame(parsed)] = events.as_slice() else {
        panic!("expected one frame, got {events:?}");
    };
    assert_eq!(parsed.frame_type, frame_type::TX_REQUEST);
    assert_eq!(parsed.payload, FramePayload::None, "0x10 is not decoded");
    parsed.data[13..].to_vec()
}

/// What the remote radio does with RF data: wrap it in a 0x90 RX Packet and escape it.
fn rx_packet_frame(rf_data: &[u8], source: u64) -> Vec<u8> {
    let mut frame_data = vec![frame_type::RX_PACKET];
    frame_data.extend_from_slice(&source.to_be_bytes());
    frame_data.extend_from_slice(&0xFFFEu16.to_be_bytes());
    frame_data.push(0x01);
    frame_data.extend_from_slice(rf_data);
    build_frame(&frame_data)
}

fn round_trip(message: &[u8]) -> Vec<Vec<u8>> {
    let mut host = XBeeDevice::new();
    let mut transmitter = FragmentTransmitter::new();
    let mut tx_sessions = SessionManager::new();

    let plan = transmitter
        .begin_send(&mut tx_sessions, message, 0)
        .expect("message within the 10 KiB ceiling");

    let mut peer = XBeeDevice::new();
    let mut receiver = FragmentReceiver::new();
    let mut rx_sessions = SessionManager::new();
    let mut received = Vec::new();

    for (index, fragment) in plan.fragments.iter().enumerate() {
        // Host side: fragment → TX Request → escaped bytes.
        let built = host.send_data_no_wait(BROADCAST_ADDRESS_64, fragment);
        let on_air = rf_data_from_tx_request(&built.bytes);
        assert_eq!(&on_air, fragment, "fragment {index} survived escaping");

        // Peer side: escaped RX Packet → RF data → fragment receiver.
        let now = index as u64 * 10;
        for event in peer.handle_bytes(&rx_packet_frame(&on_air, HOST_ADDRESS)) {
            let DeviceEvent::RxPacket(rx) = event else {
                panic!("unexpected event: {event:?}");
            };
            assert_eq!(rx.source_address64, HOST_ADDRESS);

            for rx_event in
                receiver.process_rf_data(&mut rx_sessions, &rx.rf_data, rx.source_address64, now)
            {
                if let RxEvent::MessageReceived { data, .. } = rx_event {
                    received.push(data);
                }
            }
        }
    }

    received
}

#[test]
fn a_single_fragment_message_round_trips() {
    let message = b"PING".to_vec();
    assert_eq!(round_trip(&message), [message]);
}

#[test]
fn a_multi_fragment_message_of_reserved_bytes_round_trips() {
    // Every payload byte needs escaping, and the header's length fields do too.
    let message = vec![0x7E; 200];
    assert_eq!(round_trip(&message), [message]);
}

#[test]
fn a_message_covering_every_byte_value_round_trips() {
    let message: Vec<u8> = (0..=u8::MAX).cycle().take(1_000).collect();
    assert_eq!(round_trip(&message), [message]);
}

#[test]
fn an_empty_message_round_trips_as_one_fragment() {
    assert_eq!(round_trip(&[]), [Vec::<u8>::new()]);
}
