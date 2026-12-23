//! Port of `DashboardViewModel.ApplyDeviceStatus` / `ApplyDisconnectedStatus`
//! (`DashboardViewModel.cs:271-297`) — the two projections the device-status polling loop
//! applies to a ping's outcome.

use std::time::Duration;

use acc_core::device::{carry_motion_data_counts, Device, MotionState};
use acc_protocol::motors::MotorState;
use acc_protocol::PowerStatus;

/// A device as it would look just after `device_scan` found it, before any status poll ran.
fn scanned_device(id: i32) -> Device {
    let mut device = Device::new(id);
    device.name = "Device 7".to_owned();
    device.motion_data_count = Some(42);
    device
}

#[test]
fn apply_status_from_merges_connection_fields_without_touching_name_or_motion_metadata() {
    let mut target = scanned_device(7);

    let mut source = Device::new(7);
    source.is_connected = true;
    source.status_message = "Running".to_owned();
    source.motion_state = MotionState::Playing;
    source.motion_current_time = Duration::from_secs(3);
    source.motion_total_time = Duration::from_secs(10);
    source.address64 = 0x0013_A200_41B2_C3D4;
    source.power_status = PowerStatus::On;
    source.has_error = true;

    target.apply_status_from(&source);

    assert!(target.is_connected);
    assert_eq!(target.status_message, "Running");
    assert_eq!(target.motion_state, MotionState::Playing);
    assert_eq!(target.motion_current_time, Duration::from_secs(3));
    assert_eq!(target.motion_total_time, Duration::from_secs(10));
    assert_eq!(target.address64, 0x0013_A200_41B2_C3D4);
    assert_eq!(target.power_status, PowerStatus::On);
    assert!(target.has_error);

    // Untouched by a PONG, so a merge must leave them exactly as the scan left them.
    assert_eq!(target.name, "Device 7");
    assert_eq!(target.motion_data_count, Some(42));
}

#[test]
fn apply_disconnected_status_resets_connection_fields_and_leaves_one_placeholder_motor() {
    let mut target = scanned_device(7);
    target.is_connected = true;
    target.power_status = PowerStatus::On;
    target.has_error = true;
    target.motion_state = MotionState::Playing;
    target.motors.push(acc_protocol::motors::MotorState {
        id: 1,
        ..acc_protocol::motors::MotorState::default()
    });

    target.apply_disconnected_status();

    assert!(!target.is_connected);
    assert_eq!(target.power_status, PowerStatus::Off);
    assert!(!target.has_error);
    assert_eq!(target.motion_state, MotionState::Stopped);
    assert_eq!(target.status_message, "Disconnected");
    assert_eq!(target.motors.len(), 1);
    assert_eq!(target.motors[0].id, 7);
    assert_eq!(target.motors[0].motor_type, "DEVICE");
    assert_eq!(target.motors[0].status, "Disconnected");

    // Still untouched — a disconnected device keeps its name and motion metadata too.
    assert_eq!(target.name, "Device 7");
    assert_eq!(target.motion_data_count, Some(42));
}

/// What a PONG from `id` projects onto a fresh device: connected, and no motor list.
fn pong(id: i32) -> Device {
    let mut device = Device::new(id);
    device.is_connected = true;
    device
}

#[test]
fn apply_status_from_removes_the_disconnect_placeholder_row() {
    let mut target = scanned_device(7);
    target.apply_disconnected_status();

    target.apply_status_from(&pong(7));

    assert!(target.is_connected);
    assert!(target.motors.is_empty(), "{:?}", target.motors);
}

#[test]
fn apply_status_from_keeps_real_motor_rows_whatever_their_status() {
    let real: Vec<MotorState> = [
        (1, "RC", "Normal"),
        (2, "AC", "Error"),
        (3, "DXL", "Overload"),
        (4, "BL", "Disconnected"),
    ]
    .into_iter()
    .map(|(id, motor_type, status)| MotorState {
        id,
        motor_type: motor_type.to_owned(),
        status: status.to_owned(),
        ..MotorState::default()
    })
    .collect();
    let mut target = scanned_device(7);
    target.apply_disconnected_status();
    target.motors.extend(real.clone());

    target.apply_status_from(&pong(7));

    assert_eq!(target.motors, real);
}

#[test]
fn a_new_device_has_not_been_asked_for_its_motion_files() {
    assert_eq!(Device::new(7).motion_data_count, None);
}

#[test]
fn carry_motion_data_counts_fills_only_what_a_fresh_scan_does_not_know() {
    let mut queried_empty = Device::new(2);
    queried_empty.motion_data_count = Some(0);
    let previous = [scanned_device(1), queried_empty];

    let mut newer = Device::new(1);
    newer.motion_data_count = Some(3);
    let mut found = [Device::new(2), Device::new(3), newer];

    carry_motion_data_counts(&mut found, &previous);

    let counts: Vec<Option<i32>> = found.iter().map(|d| d.motion_data_count).collect();
    assert_eq!(counts, [Some(0), None, Some(3)]);
}
