//! `device_ping` / `device_scan` — port of the PING/scan half of `ISerialService` as the
//! dashboard and `ScanDialog` call it (`DashboardViewModel.ScanAsync`,
//! `ScanDialogViewModel.StartScanAsync`).
//!
//! Each call builds its own short-lived `acc_xbee::SerialService` from the current connection
//! settings rather than keeping one alive in `AppState`: virtual-mode responses do not depend on
//! any state the service itself holds (see `acc_core::VirtualDeviceManager`'s module doc), and a
//! real port is opened fresh so a stale/disconnected port fails the command cleanly instead of
//! wedging a shared connection.
//!
//! The state that must *not* be per-call is injected instead — the device command gate, the two
//! traffic taps and the PING time source all come from `AppState`, see [`build_service`]. Making
//! `serial_connect` hold one open port (C#'s singleton `ISerialService`) is still open.

use std::sync::{Arc, Mutex};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, State};
use ts_rs::TS;

use acc_core::device::{Device as CoreDevice, DeviceCardStatus, MotionState};
use acc_core::settings::AppSettings;
use acc_core::timezone;
use acc_protocol::motors::MotorState as CoreMotorState;
use acc_protocol::{motors, serializer::encode_move, BinaryMotionAction, HOST_ID};
use acc_xbee::port::{SerialLink, SerialPortLink, DEFAULT_BAUD_RATE};
use acc_xbee::serial::PingTimeSource;
use acc_xbee::{SerialConfig, SerialError, SerialService, SystemClock};

use crate::events::DEVICE_SCAN_PROGRESS;
use crate::state::{AppState, SerialConnectionState};

/// The byte pipe a device command drives: either nothing (virtual mode never touches it) or a
/// real, already-open port. Lets one `SerialService<_, _>` type serve both modes.
pub(crate) enum AnyLink {
    Virtual,
    Real(SerialPortLink),
}

impl SerialLink for AnyLink {
    fn write_frame(&mut self, data: &[u8]) -> Result<(), SerialError> {
        match self {
            Self::Virtual => Ok(()),
            Self::Real(link) => link.write_frame(data),
        }
    }

    fn read_chunk(&mut self, buf: &mut [u8]) -> Result<usize, SerialError> {
        match self {
            Self::Virtual => Ok(0),
            Self::Real(link) => link.read_chunk(buf),
        }
    }

    fn clear_buffers(&mut self) -> Result<(), SerialError> {
        match self {
            Self::Virtual => Ok(()),
            Self::Real(link) => link.clear_buffers(),
        }
    }
}

/// Dashboard card projection of `Device` — `card_status`/`motion_progress` travel pre-computed
/// since both are plain derived getters on the Rust type (see `acc_core::device::Device`).
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/DeviceDto.ts")]
pub struct DeviceDto {
    pub id: i32,
    pub name: String,
    pub is_connected: bool,
    pub status_message: String,
    pub motion_total_time_ms: i32,
    pub motion_current_time_ms: i32,
    pub motion_state: String,
    pub card_status: String,
    pub motion_progress: f64,
    pub power_status: String,
    pub has_error: bool,
    pub motor_count: i32,
    /// `DeviceDetailViewModel.SelectedDeviceAddress` — `"0x{Address64:X16}"`, or `"—"` while the
    /// address is still unknown (0, the value `Device::new` starts at).
    pub address_hex: String,
    /// `MotionDataCountDisplay` — always a count, `"0"` included; never "Unavailable".
    pub motion_data_count: i32,
    /// `MotionCreatedAtDisplay`'s source value; `null` renders as "Unavailable" on the frontend,
    /// same as `MotionTotalTime == TimeSpan.Zero` does for the total-duration field.
    pub motion_created_at: Option<String>,
}

impl From<&CoreDevice> for DeviceDto {
    fn from(device: &CoreDevice) -> Self {
        Self {
            id: device.id,
            name: device.name.clone(),
            is_connected: device.is_connected,
            status_message: device.status_message.clone(),
            motion_total_time_ms: i32::try_from(device.motion_total_time.as_millis())
                .unwrap_or(i32::MAX),
            motion_current_time_ms: i32::try_from(device.motion_current_time.as_millis())
                .unwrap_or(i32::MAX),
            motion_state: motion_state_str(device.motion_state).to_owned(),
            card_status: card_status_str(device.card_status()).to_owned(),
            motion_progress: device.motion_progress(),
            power_status: device.power_status.as_str().to_owned(),
            has_error: device.has_error,
            motor_count: i32::try_from(device.motors.len()).unwrap_or(i32::MAX),
            address_hex: address_hex(device.address64),
            motion_data_count: device.motion_data_count,
            motion_created_at: device.motion_created_at.map(|at| at.to_rfc3339()),
        }
    }
}

fn address_hex(address64: u64) -> String {
    if address64 == 0 {
        "—".to_owned()
    } else {
        format!("0x{address64:016X}")
    }
}

/// Motor grid projection of `acc_protocol::motors::MotorState` — the display-only fields
/// (`isError`, `displayId`, `anglePosition`, `positionDisplay`) travel pre-computed since they
/// are plain derived getters on the C# `MotorState` the grid binds to.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/MotorDto.ts")]
pub struct MotorDto {
    pub id: i32,
    pub group_id: i32,
    pub sub_id: i32,
    pub display_id: String,
    pub motor_type: String,
    pub status: String,
    pub is_error: bool,
    pub position: f64,
    pub velocity: f64,
    pub min_angle: f64,
    pub max_angle: f64,
    pub min_raw: f64,
    pub max_raw: f64,
    pub angle_position: f64,
    pub position_display: String,
}

impl From<&CoreMotorState> for MotorDto {
    fn from(motor: &CoreMotorState) -> Self {
        Self {
            id: motor.id,
            group_id: motor.group_id,
            sub_id: motor.sub_id,
            display_id: motor.display_id(),
            motor_type: motor.motor_type.clone(),
            status: motor.status.clone(),
            is_error: motor.is_error(),
            position: motor.position,
            velocity: motor.velocity,
            min_angle: motor.min_angle,
            max_angle: motor.max_angle,
            min_raw: motor.min_raw,
            max_raw: motor.max_raw,
            angle_position: motor.angle_position(),
            position_display: motor.position_display(),
        }
    }
}

impl From<&MotorDto> for CoreMotorState {
    fn from(dto: &MotorDto) -> Self {
        Self {
            id: dto.id,
            group_id: dto.group_id,
            sub_id: dto.sub_id,
            motor_type: dto.motor_type.clone(),
            status: dto.status.clone(),
            position: dto.position,
            velocity: dto.velocity,
            min_angle: dto.min_angle,
            max_angle: dto.max_angle,
            min_raw: dto.min_raw,
            max_raw: dto.max_raw,
        }
    }
}

fn motion_state_str(state: MotionState) -> &'static str {
    match state {
        MotionState::Idle => "Idle",
        MotionState::Playing => "Playing",
        MotionState::Paused => "Paused",
        MotionState::Stopped => "Stopped",
    }
}

fn card_status_str(status: DeviceCardStatus) -> &'static str {
    match status {
        DeviceCardStatus::Idle => "Idle",
        DeviceCardStatus::Ready => "Ready",
        DeviceCardStatus::Playing => "Playing",
        DeviceCardStatus::Fault => "Fault",
    }
}

/// `ScanDialogViewModel.Progress` — one event per id scanned, in range order.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/ScanProgressPayload.ts")]
pub struct ScanProgressPayload {
    pub scanned: i32,
    pub total: i32,
    pub progress: f64,
}

/// `PingTimePayloadFactory`'s two `AppSettings` inputs, read out from under the settings lock.
///
/// Snapshotted rather than read in place because the other half of the payload is
/// `AppState::time`'s SNTP-corrected "now", and `NetworkTimeService` takes its own lock — so the
/// settings lock is always released before that call rather than held across it.
pub(crate) struct PingTimeInputs {
    /// `AppSettings::ping_country_code`.
    pub country_code: String,
    /// `AppSettings::ping_time_zone_id`.
    pub time_zone_id: String,
}

pub(crate) fn ping_time_inputs(settings: &Mutex<AppSettings>) -> PingTimeInputs {
    let settings = settings.lock().expect("settings mutex poisoned");
    PingTimeInputs {
        country_code: settings.ping_country_code.clone(),
        time_zone_id: settings.ping_time_zone_id.clone(),
    }
}

/// `PingTimePayloadFactory.Create(settings.PingCountryCode, settings.PingTimeZoneId, utcNow)` as
/// the [`PingTimeSource`] `SerialService` calls for every PING it builds.
///
/// The closure owns handles to the settings and the time service rather than a snapshot of their
/// values, so each PING carries the *current* country/timezone and a freshly corrected clock
/// reading — the Settings page can change either between two PINGs (Phase 25, parity GAP G2;
/// before it, both branches of [`build_service`] passed `Box::new(|| None)` and PING never
/// carried a time payload at all).
fn ping_time_source(state: &AppState) -> PingTimeSource {
    let settings = Arc::clone(&state.settings);
    let time = Arc::clone(&state.time);

    Box::new(move || {
        let inputs = ping_time_inputs(&settings);
        Some(timezone::create_ping_time_payload(
            &inputs.country_code,
            Some(&inputs.time_zone_id),
            time.utc_now(),
        ))
    })
}

/// Builds a service from the current connection settings. Virtual mode never fails; a real
/// connection fails cleanly if no port was ever probed via `serial_connect`, or if that port is
/// no longer reachable.
///
/// Three things are shared with `AppState` rather than created per call, so that a fresh
/// `SerialService` per IPC/polling call still behaves like C#'s singleton `ISerialService`:
///
/// * `AppState::command_gate` — the `DeviceCommandGate`, so "one command in flight per device"
///   holds *between* two concurrent calls and not just inside one of them (Phase 25, GAP G1).
/// * `AppState::traffic.serial` — so the Serial Monitor sees real protocol traffic instead of
///   only the demo generator (Phase 23). `AppState::traffic.comraw` carries the raw API Mode 2
///   wire bytes and is only attached on the real-link branch: virtual mode never opens a COM
///   port, so faking ComRaw traffic for a link that writes and reads nothing would just be noise
///   (Phase 24).
/// * `AppState::{settings, time}` — via [`ping_time_source`], on both branches (Phase 25, G2).
///
/// What is still *not* shared is the open port itself: `serial_connect` only probes, and each
/// call here opens its own `SerialPortLink`, so a stale port fails the command cleanly instead of
/// wedging a shared connection. See this module's doc.
pub(crate) fn build_service(
    state: &AppState,
) -> Result<SerialService<AnyLink, SystemClock>, String> {
    let serial = current_serial(state);
    let config = SerialConfig {
        virtual_mode: serial.virtual_mode,
        ..SerialConfig::default()
    };

    let mut service = if serial.virtual_mode {
        SerialService::new(
            config,
            AnyLink::Virtual,
            SystemClock::new(),
            ping_time_source(state),
        )
        .with_shared_gate(Arc::clone(&state.command_gate))
        .with_traffic_tap(state.traffic.serial.clone())
    } else {
        let port = serial
            .port
            .as_deref()
            .ok_or_else(|| "Not connected to a serial port".to_owned())?;
        let baud_rate = serial.baud_rate.unwrap_or(DEFAULT_BAUD_RATE);
        let link =
            SerialPortLink::open(port, baud_rate).map_err(|err| err.to_string())?;
        SerialService::new(
            config,
            AnyLink::Real(link),
            SystemClock::new(),
            ping_time_source(state),
        )
        .with_shared_gate(Arc::clone(&state.command_gate))
        .with_traffic_tap(state.traffic.serial.clone())
        .with_comraw_tap(state.traffic.comraw.clone())
    };

    service.connect().map_err(|err| err.to_string())?;
    Ok(service)
}

fn current_serial(state: &AppState) -> SerialConnectionState {
    let serial = state.serial.lock().expect("serial mutex poisoned");
    SerialConnectionState {
        connected: serial.connected,
        port: serial.port.clone(),
        baud_rate: serial.baud_rate,
        virtual_mode: serial.virtual_mode,
    }
}

/// `SerialService.PingDeviceAsync` as a command — `ScanDialogViewModel.StartScanAsync`'s inner
/// loop calls the same operation per id; this is also what a future single-device refresh uses.
#[tauri::command]
pub async fn device_ping(
    state: State<'_, AppState>,
    device_id: i32,
) -> Result<Option<DeviceDto>, String> {
    let mut service = build_service(&state)?;

    let device_id = device_id.clamp(0, i32::from(u8::MAX)) as u8;
    let device = service
        .ping_device(device_id)
        .await
        .map_err(|err| err.to_string())?;

    Ok(device.as_ref().map(DeviceDto::from))
}

/// `ScanDialogViewModel.StartScanAsync` — sequential ping over `start_id..=end_id`, emitting
/// [`DEVICE_SCAN_PROGRESS`] after every id so the dialog's progress bar tracks it live. Unlike
/// `SerialService::scan_devices`, the loop lives here so progress can be reported per step.
#[tauri::command]
pub async fn device_scan(
    app: AppHandle,
    state: State<'_, AppState>,
    start_id: i32,
    end_id: i32,
) -> Result<Vec<DeviceDto>, String> {
    let mut service = build_service(&state)?;

    let start = start_id.clamp(1, i32::from(u8::MAX));
    let end = end_id.clamp(start, i32::from(u8::MAX));
    let total = end - start + 1;

    let mut found = Vec::new();
    for (step, id) in (start..=end).enumerate() {
        let device = service
            .ping_device(id as u8)
            .await
            .map_err(|err| err.to_string())?;
        if let Some(device) = device {
            found.push(device);
        }

        let scanned = step as i32 + 1;
        let _ = app.emit(
            DEVICE_SCAN_PROGRESS,
            ScanProgressPayload {
                scanned,
                total,
                progress: (f64::from(scanned) / f64::from(total)) * 100.0,
            },
        );
    }

    // `ReplaceDashboardDevices` -> `_backendDashboardSyncService.ReplaceDevices(Devices)` +
    // `EnsureStatusPolling` (Phase 15): the Phase 10 dashboard sync loop uploads this list, and
    // the device-status polling loop (re)starts against it.
    state.device_roster.replace(found.clone());
    crate::polling::ensure_status_polling(&app);

    Ok(found.iter().map(DeviceDto::from).collect())
}

/// `LoadMotorsForDeviceAsync` — GET_MOTORS as a full motor-state snapshot for the Overview tab's
/// grid, loaded once when the device is selected (and again on "Refresh").
#[tauri::command]
pub async fn device_get_motors(
    state: State<'_, AppState>,
    device_id: i32,
) -> Result<Vec<MotorDto>, String> {
    let mut service = build_service(&state)?;

    let device_id = device_id.clamp(0, i32::from(u8::MAX)) as u8;
    let motors = service
        .get_motors(device_id)
        .await
        .map_err(|err| err.to_string())?;

    Ok(motors.iter().map(MotorDto::from).collect())
}

/// `RefreshMotorStateForDeviceAsync` — GET_MOTOR_STATE, merged onto the `motors` snapshot the
/// caller already holds (as `MotorStateMerger.Apply(device.Motors, patches)` merges onto the
/// view model's own `Motors` collection). The motor polling loop calls this every tick.
#[tauri::command]
pub async fn device_get_motor_state(
    state: State<'_, AppState>,
    device_id: i32,
    motors: Vec<MotorDto>,
) -> Result<Vec<MotorDto>, String> {
    let mut service = build_service(&state)?;

    let device_id = device_id.clamp(0, i32::from(u8::MAX)) as u8;
    let mut current: Vec<CoreMotorState> = motors.iter().map(CoreMotorState::from).collect();
    let patches = service
        .get_motor_state(device_id)
        .await
        .map_err(|err| err.to_string())?;
    motors::apply_patches(&mut current, &patches);

    Ok(current.iter().map(MotorDto::from).collect())
}

/// `PlayMotionAsync`/`StopMotionAsync`/`PauseMotionAsync`/`RepeatPlayMotionAsync`/
/// `SeekMotionAsync` — fire MOTION_CTRL, then re-ping so the caller gets the resulting state in
/// one round trip instead of the two separate calls the view model makes.
#[tauri::command]
pub async fn device_motion_ctrl(
    state: State<'_, AppState>,
    device_id: i32,
    action: String,
    time_seconds: Option<f64>,
) -> Result<Option<DeviceDto>, String> {
    let mut service = build_service(&state)?;

    let device_id = device_id.clamp(0, i32::from(u8::MAX)) as u8;
    let action = parse_motion_action(&action)?;

    service
        .motion_ctrl(device_id, action, time_seconds)
        .await
        .map_err(|err| err.to_string())?;

    let device = service
        .ping_device(device_id)
        .await
        .map_err(|err| err.to_string())?;

    Ok(device.as_ref().map(DeviceDto::from))
}

/// `MoveMotorAsync` — MOVE, fire-and-forget like `SendBinaryCommandAsync`: no response to wait
/// for, and no re-ping, since the motor-status polling loop (Phase 15) picks up the result.
#[tauri::command]
pub async fn device_move_motor(
    state: State<'_, AppState>,
    device_id: i32,
    motor_id: i32,
    position: f64,
) -> Result<(), String> {
    let mut service = build_service(&state)?;

    let device_id = device_id.clamp(0, i32::from(u8::MAX)) as u8;
    let motor_id = motor_id.clamp(0, i32::from(u8::MAX)) as u8;
    let packet = encode_move(HOST_ID, device_id, motor_id, position);

    service
        .send_binary_command(device_id, &packet)
        .await
        .map_err(|err| err.to_string())
}

/// `BinaryMotionAction`'s names as the frontend sends them — PascalCase strings, matching
/// `motion_state_str`/`card_status_str` elsewhere in this file.
fn parse_motion_action(action: &str) -> Result<BinaryMotionAction, String> {
    match action {
        "Play" => Ok(BinaryMotionAction::Play),
        "Stop" => Ok(BinaryMotionAction::Stop),
        "Pause" => Ok(BinaryMotionAction::Pause),
        "Seek" => Ok(BinaryMotionAction::Seek),
        "RepeatPlay" => Ok(BinaryMotionAction::RepeatPlay),
        other => Err(format!("Unknown motion action: {other}")),
    }
}
