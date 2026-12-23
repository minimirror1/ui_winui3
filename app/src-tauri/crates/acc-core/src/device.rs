//! Port of `legacy-winui/.../Core/Models/Device.cs`.
//!
//! The WinUI type is an `ObservableObject` whose `[ObservableProperty]` setters re-raise
//! `CardStatus` / `MotionProgress`; here those are plain fields and two derived getters,
//! because change notification moves to the frontend store.

use std::collections::{BTreeMap, HashMap};
use std::time::Duration;

use acc_protocol::motors::MotorState;
use acc_protocol::PowerStatus;
use chrono::{DateTime, Utc};

use crate::settings::BackendServerObjectMappingSource;

/// `MotionState` — playback state as the app tracks it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default)]
pub enum MotionState {
    /// Nothing known yet; also the state a fresh [`Device`] starts in.
    #[default]
    Idle,
    /// Motion is running.
    Playing,
    /// Motion is held at its current position.
    ///
    /// Never produced by [`crate::status::apply`] — the firmware's PAUSE lands as
    /// `BinaryPingState::Stopped`. Kept because the WinUI card styling reads it.
    Paused,
    /// Motion is stopped.
    Stopped,
}

/// `DeviceCardStatus` — which visual state the dashboard card shows.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum DeviceCardStatus {
    /// Connected, no error, nothing known about the motion yet.
    Idle,
    /// Connected and stopped.
    Ready,
    /// Motion running or paused.
    Playing,
    /// Disconnected or reporting an error.
    Fault,
}

/// One device as the app knows it.
#[derive(Debug, Clone, PartialEq)]
pub struct Device {
    /// Device id (`tar_id` on the wire).
    pub id: i32,
    /// Display name.
    pub name: String,
    /// Whether the last exchange with the device succeeded.
    pub is_connected: bool,
    /// Human-readable state text; `"Unknown"` until the first PONG.
    pub status_message: String,
    /// Length of the loaded motion.
    pub motion_total_time: Duration,
    /// Number of motion files on the device. `None` until a GET_FILES listing has answered.
    pub motion_data_count: Option<i32>,
    /// When the motion was created. `None` is the C# `default(DateTime)`.
    pub motion_created_at: Option<DateTime<Utc>>,
    /// Playback state.
    pub motion_state: MotionState,
    /// Playback position.
    pub motion_current_time: Duration,
    /// XBee 64-bit address of the radio that answered.
    pub address64: u64,
    /// Firmware power rail state.
    pub power_status: PowerStatus,
    /// Whether the firmware is reporting an error.
    pub has_error: bool,
    /// Motors reported by GET_MOTORS / GET_MOTOR_STATE.
    pub motors: Vec<MotorState>,
}

impl Device {
    /// `new Device(int id)` — the C# constructor's field initialisers.
    pub fn new(id: i32) -> Self {
        Self {
            id,
            name: String::new(),
            is_connected: false,
            status_message: "Unknown".to_owned(),
            motion_total_time: Duration::ZERO,
            motion_data_count: None,
            motion_created_at: None,
            motion_state: MotionState::Idle,
            motion_current_time: Duration::ZERO,
            address64: 0,
            power_status: PowerStatus::Off,
            has_error: false,
            motors: Vec::new(),
        }
    }

    /// `CardStatus`.
    pub fn card_status(&self) -> DeviceCardStatus {
        if !self.is_connected || self.has_error {
            return DeviceCardStatus::Fault;
        }

        match self.motion_state {
            MotionState::Playing | MotionState::Paused => DeviceCardStatus::Playing,
            MotionState::Idle => DeviceCardStatus::Idle,
            MotionState::Stopped => DeviceCardStatus::Ready,
        }
    }

    /// `MotionProgress` — 0.0 while the total length is unknown.
    pub fn motion_progress(&self) -> f64 {
        let total = self.motion_total_time.as_secs_f64();
        if total <= 0.0 {
            return 0.0;
        }

        (self.motion_current_time.as_secs_f64() / total).clamp(0.0, 1.0)
    }

    /// `DashboardViewModel.ApplyDeviceStatus` — a successful ping's fields, merged onto an
    /// existing device rather than replacing it. `name`, `motion_data_count` and
    /// `motion_created_at` are untouched: a PONG carries none of them, so a wholesale replace would
    /// blank out what the dashboard already knows about this device. A PONG carries no motor list
    /// either, so real motor rows are kept; only the placeholder `DEVICE` row that
    /// [`Device::apply_disconnected_status`] leaves is removed, as the device has recovered.
    pub fn apply_status_from(&mut self, source: &Device) {
        self.is_connected = source.is_connected;
        self.status_message = source.status_message.clone();
        self.motion_state = source.motion_state;
        self.motion_current_time = source.motion_current_time;
        self.motion_total_time = source.motion_total_time;
        self.address64 = source.address64;
        self.power_status = source.power_status;
        self.has_error = source.has_error;
        self.motors.retain(|motor| motor.motor_type != "DEVICE");
    }

    /// `DashboardViewModel.ApplyDisconnectedStatus` — the projection a failed or missed ping
    /// leaves behind: not connected, no power, no error, motion stopped, and a single
    /// placeholder `DEVICE` motor row reporting "Disconnected".
    pub fn apply_disconnected_status(&mut self) {
        self.is_connected = false;
        self.power_status = PowerStatus::Off;
        self.has_error = false;
        self.motion_state = MotionState::Stopped;
        self.status_message = "Disconnected".to_owned();
        self.motors.clear();
        self.motors.push(MotorState {
            id: self.id,
            motor_type: "DEVICE".to_owned(),
            status: "Disconnected".to_owned(),
            ..MotorState::default()
        });
    }
}

/// Keeps the motion file counts already read when a scan builds fresh devices: a PONG carries none.
pub fn carry_motion_data_counts(devices: &mut [Device], previous: &[Device]) {
    for device in devices.iter_mut().filter(|d| d.motion_data_count.is_none()) {
        device.motion_data_count = previous
            .iter()
            .find(|p| p.id == device.id)
            .and_then(|p| p.motion_data_count);
    }
}

/// `DashboardViewModel.ApplyDeviceNames` — stamps a device's name from the backend object it is
/// mapped to, run over a freshly scanned list before `ReplaceDashboardDevices` hands it to
/// `BackendDashboardSyncService.ReplaceDevices`.
///
/// A device with no mapping, or one mapped to an object id the cached catalog does not contain,
/// keeps whatever name it already had. A mapped object whose `object_name` is `None` sets the
/// device name to the empty string — C#'s `o.ObjectName ?? string.Empty` does the same, not a
/// no-op.
pub fn apply_backend_names(
    devices: &mut [Device],
    mappings: &BTreeMap<i32, String>,
    server_objects: &[BackendServerObjectMappingSource],
) {
    // `ToDictionary(o => o.ObjectId, ...)` throws on a duplicate key; `or_insert` reproduces that
    // by keeping the first entry for a given object id rather than the last.
    let mut names: HashMap<&str, &str> = HashMap::new();
    for object in server_objects {
        names
            .entry(object.object_id.as_str())
            .or_insert_with(|| object.object_name.as_deref().unwrap_or(""));
    }

    for device in devices.iter_mut() {
        if let Some(object_id) = mappings.get(&device.id) {
            if let Some(name) = names.get(object_id.as_str()) {
                device.name = (*name).to_owned();
            }
        }
    }
}
