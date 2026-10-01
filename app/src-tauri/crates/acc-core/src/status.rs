//! Port of `legacy-winui/.../Core/Models/FirmwareStatusProjection.cs`.
//!
//! One direction only: a decoded PONG payload plus the radio address it arrived from, written
//! onto a [`Device`]. The projection is what makes a device "connected" — nothing else sets
//! [`Device::is_connected`].

use std::time::Duration;

use acc_protocol::{BinaryPingState, PongStatus};

use crate::device::{Device, MotionState};

/// `FirmwareStatusProjection.Apply`.
///
/// `is_virtual` is the C# optional parameter; it only suffixes the status text with
/// `" (Virtual)"` so the operator can tell a simulated device from a real one.
pub fn apply(device: &mut Device, status: &PongStatus, address64: u64, is_virtual: bool) {
    device.is_connected = true;
    device.address64 = address64;
    device.motion_state = map_motion_state(status.state);
    device.motion_current_time = Duration::from_millis(u64::from(status.current_ms));
    device.motion_total_time = Duration::from_millis(u64::from(status.total_ms));
    // C# writes `status.PowerStatus == "ON" ? "ON" : "OFF"`, i.e. it normalises a free-form
    // string. `PowerStatus` is already the two-valued enum, so the copy is the normalisation.
    device.power_status = status.power_status;
    device.has_error = status.has_error;
    device.status_message = build_status_message(status.state, is_virtual);
}

/// `MapMotionState` — note `Paused` is unreachable: the firmware reports a paused motion as
/// `Stopped`.
fn map_motion_state(state: u8) -> MotionState {
    match BinaryPingState::from_u8(state) {
        Some(BinaryPingState::Playing) => MotionState::Playing,
        Some(BinaryPingState::Stopped) => MotionState::Stopped,
        _ => MotionState::Idle,
    }
}

/// `BuildStatusMessage`.
fn build_status_message(state: u8, is_virtual: bool) -> String {
    let message = match BinaryPingState::from_u8(state) {
        Some(BinaryPingState::Playing) => "Playing",
        Some(BinaryPingState::Stopped) => "Stopped",
        Some(BinaryPingState::InitBusy) => "Initializing",
        Some(BinaryPingState::InitDone) => "Ready",
        Some(BinaryPingState::Error) => "Error",
        None => "Unknown",
    };

    if is_virtual {
        format!("{message} (Virtual)")
    } else {
        message.to_owned()
    }
}
