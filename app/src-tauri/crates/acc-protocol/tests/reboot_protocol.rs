//! Integration coverage for `CMD_REBOOT` (`0x08`) — the device MCU reset. Byte vectors are written
//! out by hand; see `docs/protocols/binary-protocol-spec.md` §4.12.

use acc_protocol::firmware;
use acc_protocol::packet_decoder;
use acc_protocol::proto::{
    BinaryCommand, BinaryPowerAction, InvalidDeviceId, BROADCAST_ID, HOST_ID, UNICAST_MAX,
};
use acc_protocol::serializer::{encode_power_ctrl, encode_reboot, encode_unsupported_response};

/// Device 2's ACK: `src tar cmd status len(2)`, no payload.
const ACK: [u8; 6] = [0x02, 0x00, 0x08, 0x00, 0x00, 0x00];

#[test]
fn the_request_is_the_bare_five_byte_header_with_opcode_0x08() {
    assert_eq!(0x08, BinaryCommand::Reboot.as_u8());
    assert_eq!(Some(BinaryCommand::Reboot), BinaryCommand::from_u8(0x08));
    assert_eq!(
        Ok(vec![0x00, 0x02, 0x08, 0x00, 0x00]),
        encode_reboot(HOST_ID, 2)
    );
    assert!(encode_reboot(HOST_ID, UNICAST_MAX).is_ok());
}

#[test]
fn a_broadcast_or_host_target_is_never_encoded() {
    assert_eq!(Err(InvalidDeviceId(255)), encode_reboot(HOST_ID, BROADCAST_ID));
    assert_eq!(Err(InvalidDeviceId(0)), encode_reboot(HOST_ID, HOST_ID));
}

#[test]
fn it_is_not_the_power_relay_reboot() {
    assert_eq!(
        vec![0x00, 0x02, 0x05, 0x01, 0x00, 0x02],
        encode_power_ctrl(HOST_ID, 2, BinaryPowerAction::Reboot)
    );
}

#[test]
fn the_ack_is_an_ok_frame_with_an_empty_payload() {
    assert_eq!(Ok(Vec::new()), firmware::try_ok_payload(Some(&ACK)));
}

#[test]
fn a_board_without_the_command_is_named_in_the_refusal() {
    let frame = encode_unsupported_response(2, HOST_ID, 0x08);
    assert_eq!(vec![0x02, 0x00, 0xFD, 0x01, 0x01, 0x00, 0x08], frame);
    assert_eq!(
        "Unsupported CMD 0x08 (Reboot).",
        firmware::try_ok_payload(Some(&frame)).unwrap_err()
    );
}

#[test]
fn the_packet_decoder_describes_the_request_and_the_ack() {
    let request = packet_decoder::decode(&[0x00, 0x02, 0x08, 0x00, 0x00]);
    assert!(request.is_valid && !request.is_response);
    assert_eq!("Reboot REQUEST (REBOOT REQUEST)", request.summary);
    assert!(
        request
            .details
            .contains("description=reset the device MCU (not the power relay)"),
        "{}",
        request.details
    );

    let ack = packet_decoder::decode(&ACK);
    assert!(ack.is_valid && ack.is_response);
    assert_eq!("Reboot OK (REBOOT OK)", ack.summary);
    assert!(
        ack.details
            .contains("description=reboot accepted; the MCU resets after this ACK"),
        "{}",
        ack.details
    );

    let malformed = packet_decoder::decode(&[0x00, 0x02, 0x08, 0x01, 0x00, 0xAA]);
    assert!(
        malformed.details.contains("payload_error=invalid REBOOT payload"),
        "{}",
        malformed.details
    );
}
