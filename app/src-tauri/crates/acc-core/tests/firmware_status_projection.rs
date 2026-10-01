//! Port of `AnimatronicsControlCenter.Tests/FirmwareStatusProjectionTests.cs`.
//!
//! The two `TryParsePongResponse` cases in that MSTest class test the decoder, not the
//! projection; they are in `acc-protocol`'s `tests/binary_protocol_compatibility.rs`.

use std::time::Duration;

use acc_core::device::{Device, DeviceCardStatus, MotionState};
use acc_core::{status, VirtualDeviceManager};
use acc_protocol::deserializer::try_parse_response_header;
use acc_protocol::serializer;
use acc_protocol::{
    BinaryCommand, BinaryPingState, PongStatus, PowerStatus, ResponseStatus, PONG_PAYLOAD_SIZE,
    RESPONSE_HEADER_SIZE,
};

fn pong(state: BinaryPingState, init_state: u8, current_ms: u32, total_ms: u32) -> PongStatus {
    PongStatus {
        state: state.as_u8(),
        init_state,
        current_ms,
        total_ms,
        power_status: PowerStatus::Off,
        has_error: false,
    }
}

#[test]
fn apply_maps_playing_state_and_times() {
    let mut device = Device::new(7);
    let status = pong(BinaryPingState::Playing, 0x03, 1500, 9000);

    status::apply(&mut device, &status, 0x1122_3344_5566_7788, false);

    assert!(device.is_connected);
    assert_eq!(MotionState::Playing, device.motion_state);
    assert_eq!("Playing", device.status_message);
    assert_eq!(Duration::from_millis(1500), device.motion_current_time);
    assert_eq!(Duration::from_millis(9000), device.motion_total_time);
    assert_eq!(0x1122_3344_5566_7788, device.address64);
}

#[test]
fn apply_maps_init_busy_to_the_initializing_message() {
    let mut device = Device::new(9);
    let status = pong(BinaryPingState::InitBusy, 0x02, 0, 0);

    status::apply(&mut device, &status, 0, true);

    assert_eq!(MotionState::Idle, device.motion_state);
    assert_eq!("Initializing (Virtual)", device.status_message);
}

#[test]
fn apply_projects_power_status() {
    let mut device = Device::new(7);
    let mut status = pong(BinaryPingState::Stopped, 0, 0, 0);
    status.power_status = PowerStatus::On;

    status::apply(&mut device, &status, 0, false);

    assert_eq!(PowerStatus::On, device.power_status);
}

#[test]
fn every_state_gets_a_message_and_the_virtual_suffix() {
    let expected = [
        (
            BinaryPingState::Stopped.as_u8(),
            "Stopped",
            MotionState::Stopped,
        ),
        (
            BinaryPingState::Playing.as_u8(),
            "Playing",
            MotionState::Playing,
        ),
        (
            BinaryPingState::InitBusy.as_u8(),
            "Initializing",
            MotionState::Idle,
        ),
        (
            BinaryPingState::InitDone.as_u8(),
            "Ready",
            MotionState::Idle,
        ),
        (BinaryPingState::Error.as_u8(), "Error", MotionState::Idle),
        // An undefined state byte survives the decoder and must not panic here.
        (0x7F, "Unknown", MotionState::Idle),
    ];

    for (state, message, motion_state) in expected {
        let mut device = Device::new(1);
        let mut status = pong(BinaryPingState::Stopped, 0, 0, 0);
        status.state = state;

        status::apply(&mut device, &status, 0, true);

        assert_eq!(format!("{message} (Virtual)"), device.status_message);
        assert_eq!(motion_state, device.motion_state, "state={state:#04X}");
    }
}

#[test]
fn apply_drives_the_card_status_and_progress() {
    let mut device = Device::new(3);
    assert_eq!(
        DeviceCardStatus::Fault,
        device.card_status(),
        "disconnected"
    );

    let mut status = pong(BinaryPingState::Playing, 0, 4500, 9000);
    status::apply(&mut device, &status, 0, false);
    assert_eq!(DeviceCardStatus::Playing, device.card_status());
    assert!((device.motion_progress() - 0.5).abs() < f64::EPSILON);

    status.state = BinaryPingState::Stopped.as_u8();
    status::apply(&mut device, &status, 0, false);
    assert_eq!(DeviceCardStatus::Ready, device.card_status());

    status.has_error = true;
    status::apply(&mut device, &status, 0, false);
    assert_eq!(DeviceCardStatus::Fault, device.card_status());
}

#[test]
fn a_device_without_a_known_motion_length_reports_no_progress() {
    let mut device = Device::new(3);

    status::apply(
        &mut device,
        &pong(BinaryPingState::Stopped, 0, 500, 0),
        0,
        false,
    );

    assert_eq!(0.0, device.motion_progress());
}

#[test]
fn the_virtual_managers_pong_is_firmware_shaped() {
    let mut manager = VirtualDeviceManager::new();

    let frame = manager
        .process_binary_command(&serializer::encode_ping(0, 4))
        .expect("device answered");

    let header = try_parse_response_header(&frame).expect("response header");
    assert_eq!(Some(BinaryCommand::Pong), header.command());
    assert_eq!(Some(ResponseStatus::Ok), header.status());

    let payload = &frame[RESPONSE_HEADER_SIZE..];
    assert_eq!(PONG_PAYLOAD_SIZE + 2, payload.len());
    assert_eq!(BinaryPingState::Stopped.as_u8(), payload[0]);
    assert_eq!(0, payload[1]);
    assert_eq!(
        0,
        u32::from_le_bytes([payload[2], payload[3], payload[4], payload[5]])
    );
    assert_eq!(
        0,
        u32::from_le_bytes([payload[6], payload[7], payload[8], payload[9]])
    );
    assert_eq!(0, payload[PONG_PAYLOAD_SIZE]);
    assert_eq!(0, payload[PONG_PAYLOAD_SIZE + 1]);
}

#[test]
fn a_virtual_pong_round_trips_through_the_projection() {
    let mut manager = VirtualDeviceManager::new();
    let mut device = Device::new(1);

    // Device 1 is the server-test device: Playing/ON or Stopped/OFF depending on the clock.
    let frame = manager
        .process_binary_command(&serializer::encode_ping(0, 1))
        .expect("device answered");
    let pong = acc_protocol::deserializer::try_parse_pong_response(&frame[RESPONSE_HEADER_SIZE..])
        .expect("pong payload");
    status::apply(&mut device, &pong, 0x0013_A200_4001_0203, true);

    assert!(device.is_connected);
    assert_eq!(Duration::from_millis(10_000), device.motion_total_time);
    assert!(
        device.status_message == "Playing (Virtual)"
            || device.status_message == "Stopped (Virtual)",
        "unexpected message {}",
        device.status_message
    );
}
