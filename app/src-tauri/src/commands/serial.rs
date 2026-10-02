//! `list_serial_ports` / `serial_connect` / `serial_disconnect` / `serial_status`.
//!
//! Port of the connection half of `SettingsViewModel` (`RefreshPorts`, `ConnectCoreAsync`).
//!
//! **상시 연결 유지** (Phase 27): `serial_connect` opens the port and *keeps* it, in
//! `AppState::live_serial`, until `serial_disconnect` or the next connect — C#'s singleton
//! `ISerialService` holding its port from `ConnectAsync` to `Disconnect`. Until Phase 27 this
//! command only probed (open, then immediately drop) and every device command re-opened the
//! port for itself. Virtual mode still never touches hardware, matching `IsVirtualModeEnabled`
//! short-circuiting `ConnectCoreAsync`, but it does get a held service all the same — the
//! singleton exists in C# whether or not there is a radio behind it.
//!
//! Lock order here is `live_serial` → `settings` → `serial`, and no two of them are ever held
//! at once; see `AppState::live_serial`.

use serde::{Deserialize, Serialize};
use tauri::State;
use ts_rs::TS;

use acc_xbee::port::list_ports;

use crate::commands::device::new_service;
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

/// `ConnectCoreAsync` — open the port and hold it.
///
/// `SerialSession::connect_with` drops whatever was held *before* building the new service, so
/// reconnecting to the same COM port does not have to beat its own handle to it — the same
/// reason C#'s `ConnectAsync` starts with `Disconnect()`.
#[tauri::command]
pub async fn serial_connect(
    state: State<'_, AppState>,
    request: SerialConnectRequest,
) -> Result<SerialConnectionStatus, String> {
    {
        let mut session = state.live_serial.lock().await;
        let opened = session.connect_with(|| {
            new_service(
                &state,
                request.virtual_mode,
                &request.port,
                request.baud_rate,
            )
        });

        if let Err(err) = opened {
            // 이전 연결은 `connect_with` 가 이미 끊었다 — 플래그도 같이 내려서 상태가
            // "연결됨" 인데 쥐고 있는 포트는 없는 상황을 만들지 않는다.
            state
                .serial
                .lock()
                .expect("serial mutex poisoned")
                .connected = false;
            return Err(err.to_string());
        }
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

/// `Disconnect` — stand the held service down and close the port.
///
/// Every later command fails with `NOT_CONNECTED` until the next `serial_connect`, because
/// `live_service` has nothing to borrow. (Virtual mode is the documented exception: it
/// materialises a hardware-free session on demand, exactly as the probe-era code did.)
#[tauri::command]
pub async fn serial_disconnect(
    state: State<'_, AppState>,
) -> Result<SerialConnectionStatus, String> {
    state.live_serial.lock().await.disconnect();

    let mut serial = state.serial.lock().expect("serial mutex poisoned");
    serial.connected = false;
    Ok(status_from(&serial))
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
