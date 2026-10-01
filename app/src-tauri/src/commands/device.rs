//! `device_ping` / `device_scan` — port of the PING/scan half of `ISerialService` as the
//! dashboard and `ScanDialog` call it (`DashboardViewModel.ScanAsync`,
//! `ScanDialogViewModel.StartScanAsync`).
//!
//! Each call builds its own short-lived `acc_xbee::SerialService` from the current connection
//! settings rather than keeping one alive in `AppState`: virtual-mode responses do not depend on
//! any state the service itself holds (see `acc_core::VirtualDeviceManager`'s module doc), and a
//! real port is opened fresh so a stale/disconnected port fails the command cleanly instead of
//! wedging a shared connection. A longer-lived connection is left for the phase that wires up
//! continuous status polling.

use serde::Serialize;
use tauri::{AppHandle, Emitter, State};
use ts_rs::TS;

use acc_core::device::{Device as CoreDevice, DeviceCardStatus, MotionState};
use acc_xbee::port::{SerialLink, SerialPortLink, DEFAULT_BAUD_RATE};
use acc_xbee::{SerialConfig, SerialError, SerialService, SystemClock};

use crate::events::DEVICE_SCAN_PROGRESS;
use crate::state::{AppState, SerialConnectionState};

/// The byte pipe a device command drives: either nothing (virtual mode never touches it) or a
/// real, already-open port. Lets one `SerialService<_, _>` type serve both modes.
enum AnyLink {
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

/// Builds a service from the current connection settings. Virtual mode never fails; a real
/// connection fails cleanly if no port was ever probed via `serial_connect`, or if that port is
/// no longer reachable.
fn build_service(
    serial: &SerialConnectionState,
) -> Result<SerialService<AnyLink, SystemClock>, String> {
    let config = SerialConfig {
        virtual_mode: serial.virtual_mode,
        ..SerialConfig::default()
    };

    let mut service = if serial.virtual_mode {
        SerialService::new(config, AnyLink::Virtual, SystemClock::new(), Box::new(|| None))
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
            Box::new(|| None),
        )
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
    let serial = current_serial(&state);
    let mut service = build_service(&serial)?;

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
    let serial = current_serial(&state);
    let mut service = build_service(&serial)?;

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
            found.push(DeviceDto::from(&device));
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

    Ok(found)
}
