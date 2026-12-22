//! Port of `legacy-winui/.../AnimatronicsControlCenter.Tests/BackendDeviceMapperTests.cs`.
//!
//! The C# `CreateObjectLog_UsesFirmwarePowerStatus` rows for `""` and `"UNKNOWN"` have no
//! counterpart: `Device.PowerStatus` is a `PowerStatus` enum here, so "anything that is not
//! `ON` maps to `OFF`" is enforced by the type rather than by a branch.

use acc_backend::mapper::create_object_log;
use acc_core::{Device, MotionState};
use acc_protocol::motors::MotorState;
use acc_protocol::PowerStatus;

fn device_with_motor(status: &str) -> Device {
    let mut device = Device::new(2);
    device.power_status = PowerStatus::On;
    device.motion_state = MotionState::Stopped;
    device.motors.push(MotorState {
        id: 2,
        group_id: 1,
        sub_id: 2,
        motor_type: "AC".to_owned(),
        status: status.to_owned(),
        ..MotorState::default()
    });

    device
}

#[test]
fn create_object_log_maps_motion_state() {
    for (state, expected) in [
        (MotionState::Playing, "PLAY"),
        (MotionState::Stopped, "STOP"),
        (MotionState::Idle, "STOP"),
        (MotionState::Paused, "STOP"),
    ] {
        let mut device = Device::new(2);
        device.motion_state = state;
        device.power_status = PowerStatus::On;

        assert_eq!(
            create_object_log(&device).operation_status,
            expected,
            "{state:?}"
        );
    }
}

#[test]
fn create_object_log_uses_firmware_power_status() {
    for (power_status, expected) in [(PowerStatus::On, "ON"), (PowerStatus::Off, "OFF")] {
        let mut device = Device::new(2);
        device.power_status = power_status;

        assert_eq!(create_object_log(&device).power_status, expected);
    }
}

#[test]
fn create_object_log_maps_motor_errors_to_error_data() {
    let device = device_with_motor("Error");

    let log = create_object_log(&device);

    assert_eq!(log.power_status, "ON");
    assert_eq!(log.operation_status, "STOP");
    assert_eq!(log.error_data.len(), 1);
    assert_eq!(log.error_data[0].board_id.as_deref(), Some("1-2"));
    assert_eq!(log.error_data[0].board_type.as_deref(), Some("AC"));
    assert_eq!(log.error_data[0].error_code.as_deref(), Some("Error"));
}

#[test]
fn create_object_log_reports_only_the_three_error_statuses() {
    for status in ["Error", "Overload", "Disconnected"] {
        assert_eq!(
            create_object_log(&device_with_motor(status))
                .error_data
                .len(),
            1,
            "{status}"
        );
    }

    // `"Null"` is `MotorState.IsError` but not a backend error — an uninitialised motor must not
    // be reported.
    for status in ["Normal", "Null"] {
        assert!(
            create_object_log(&device_with_motor(status))
                .error_data
                .is_empty(),
            "{status}"
        );
    }
}

#[test]
fn create_object_log_falls_back_to_the_motor_id_without_a_group() {
    let mut device = Device::new(2);
    device.motors.push(MotorState {
        id: 7,
        group_id: 0,
        sub_id: 0,
        motor_type: "DC".to_owned(),
        status: "Overload".to_owned(),
        ..MotorState::default()
    });

    let log = create_object_log(&device);

    assert_eq!(log.error_data[0].board_id.as_deref(), Some("7"));
}

/// The device answers a PING again. A PONG carries no motor list.
fn recover(device: &mut Device) {
    let mut pong = Device::new(device.id);
    pong.is_connected = true;
    device.apply_status_from(&pong);
}

#[test]
fn create_object_log_reports_no_error_after_a_ping_recovery() {
    let mut device = Device::new(1);
    device.apply_disconnected_status();
    assert_eq!(create_object_log(&device).error_data.len(), 1);

    recover(&mut device);

    assert!(create_object_log(&device).error_data.is_empty());
}

#[test]
fn create_object_log_keeps_a_real_motor_error_after_a_ping_recovery() {
    let mut device = Device::new(2);
    device.apply_disconnected_status();
    // A real motor row next to the placeholder.
    device.motors.extend(device_with_motor("Error").motors);

    recover(&mut device);

    let log = create_object_log(&device);
    assert_eq!(log.error_data.len(), 1);
    assert_eq!(log.error_data[0].board_type.as_deref(), Some("AC"));
    assert_eq!(log.error_data[0].error_code.as_deref(), Some("Error"));
}

#[test]
fn create_object_log_never_reports_power_consumption() {
    // The firmware does not measure it; the WinUI build has always sent `null`.
    assert!(create_object_log(&Device::new(2))
        .power_consumption
        .is_none());
}
