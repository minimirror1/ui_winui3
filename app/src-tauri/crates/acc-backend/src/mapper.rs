//! Port of `legacy-winui/.../Core/Backend/BackendDeviceMapper.cs`.

use acc_core::{Device, MotionState};
use acc_protocol::motors::MotorState;

use crate::dto::{BackendErrorData, BackendObjectLogRequest};

/// `BackendDeviceMapper.ErrorStatuses` — the motor statuses worth reporting upstream.
///
/// Narrower than `MotorState.IsError` (which is "anything but `Normal`") on purpose: an
/// uninitialised motor reads `"Null"` and must not become a backend error.
pub const ERROR_STATUSES: [&str; 3] = ["Error", "Overload", "Disconnected"];

/// `CreateObjectLog`.
///
/// `power_consumption` is always `None`: the firmware does not report volt/ampere/watt, and the
/// WinUI build has always sent `null`.
pub fn create_object_log(device: &Device) -> BackendObjectLogRequest {
    BackendObjectLogRequest {
        // C# compares the stored string to `"ON"` and sends `"OFF"` for anything else; the port's
        // `PowerStatus` is a two-valued enum, so the "anything else" branch cannot be reached.
        power_status: device.power_status.as_str().to_owned(),
        operation_status: if device.motion_state == MotionState::Playing {
            "PLAY"
        } else {
            "STOP"
        }
        .to_owned(),
        power_consumption: None,
        error_data: device
            .motors
            .iter()
            .filter(|motor| ERROR_STATUSES.contains(&motor.status.as_str()))
            .map(create_error_data)
            .collect(),
    }
}

/// `CreateErrorData` — `"{group}-{sub}"`, falling back to the motor id when the device reports
/// neither.
fn create_error_data(motor: &MotorState) -> BackendErrorData {
    let board_id = if motor.group_id != 0 || motor.sub_id != 0 {
        format!("{}-{}", motor.group_id, motor.sub_id)
    } else {
        motor.id.to_string()
    };

    BackendErrorData {
        board_id: Some(board_id),
        board_type: Some(motor.motor_type.clone()),
        error_code: Some(motor.status.clone()),
    }
}
