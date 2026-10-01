//! `list_serial_ports` / `serial_connect` / `serial_disconnect` / `serial_status`.
//!
//! Port of the connection half of `SettingsViewModel` (`RefreshPorts`, `ConnectCoreAsync`).
//! `serial_connect` only *probes* that the port opens (open, then immediately drop) — holding a
//! live `SerialPortLink` and pumping `acc_xbee::SerialService` is the rest of the Phase 9 serial
//! screen, not this skeleton. Virtual mode never touches hardware, matching
//! `IsVirtualModeEnabled` short-circuiting `ConnectCoreAsync` in the legacy view model.

use serde::{Deserialize, Serialize};
use tauri::State;
use ts_rs::TS;

use acc_xbee::port::{list_ports, SerialPortLink};

use crate::state::AppState;

#[derive(Debug, Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/SerialConnectRequest.ts")]
pub struct SerialConnectRequest {
    pub port: String,
    pub baud_rate: u32,
    pub virtual_mode: bool,
}

#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/SerialConnectionStatus.ts")]
pub struct SerialConnectionStatus {
    pub connected: bool,
    pub port: Option<String>,
    pub baud_rate: Option<u32>,
    pub virtual_mode: bool,
}

/// `SettingsViewModel.RefreshPorts` → `SerialPort.GetPortNames()`.
#[tauri::command]
pub fn list_serial_ports() -> Vec<String> {
    list_ports()
}

#[tauri::command]
pub fn serial_connect(
    state: State<AppState>,
    request: SerialConnectRequest,
) -> Result<SerialConnectionStatus, String> {
    if !request.virtual_mode {
        // Probe only: confirms the port exists and is free, then releases it immediately.
        SerialPortLink::open(&request.port, request.baud_rate).map_err(|err| err.to_string())?;
    }

    {
        let mut settings = state.settings.lock().expect("settings mutex poisoned");
        settings.last_com_port = request.port.clone();
        settings.last_baud_rate = request.baud_rate as i32;
        settings
            .save(&state.settings_file)
            .map_err(|err| err.to_string())?;
    }

    let mut serial = state.serial.lock().expect("serial mutex poisoned");
    serial.connected = true;
    serial.port = Some(request.port);
    serial.baud_rate = Some(request.baud_rate);
    serial.virtual_mode = request.virtual_mode;

    Ok(status_from(&serial))
}

#[tauri::command]
pub fn serial_disconnect(state: State<AppState>) -> SerialConnectionStatus {
    let mut serial = state.serial.lock().expect("serial mutex poisoned");
    serial.connected = false;
    status_from(&serial)
}

#[tauri::command]
pub fn serial_status(state: State<AppState>) -> SerialConnectionStatus {
    let serial = state.serial.lock().expect("serial mutex poisoned");
    status_from(&serial)
}

fn status_from(serial: &crate::state::SerialConnectionState) -> SerialConnectionStatus {
    SerialConnectionStatus {
        connected: serial.connected,
        port: serial.port.clone(),
        baud_rate: serial.baud_rate,
        virtual_mode: serial.virtual_mode,
    }
}
