//! `get_app_settings` / `set_*` — thin wrappers around `acc_core::settings::AppSettings`.
//!
//! Port of the subset of `Infrastructure/SettingsService.cs` the shell/theme/connection
//! skeleton needs (Phase 9a), plus the read-only fields the dashboard/scan dialog need
//! (Phase 9b): `pingTimeZoneId` for the time-sync badge and `scanStartId`/`scanEndId` to seed
//! `ScanDialog`, mirroring `ScanDialogViewModel`'s constructor. No command writes any of the
//! three yet — that is the rest of the settings screen.

use serde::{Deserialize, Serialize};
use tauri::State;
use ts_rs::TS;

use acc_core::settings::{normalize_theme, AppSettings};

use crate::state::AppState;

/// Mirrors `AppSettings` field-for-field, camelCase to match `app-settings.json` itself.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/AppSettingsDto.ts")]
pub struct AppSettingsDto {
    pub last_com_port: String,
    pub last_baud_rate: i32,
    pub theme: String,
    pub is_virtual_mode_enabled: bool,
    pub is_last_port_auto_connect_enabled: bool,
    pub language: String,
    pub ping_time_zone_id: String,
    pub scan_start_id: i32,
    pub scan_end_id: i32,
}

impl From<&AppSettings> for AppSettingsDto {
    fn from(settings: &AppSettings) -> Self {
        let (scan_start_id, scan_end_id) = settings.normalized_scan_range();
        Self {
            last_com_port: settings.last_com_port.clone(),
            last_baud_rate: settings.last_baud_rate,
            theme: settings.theme.clone(),
            is_virtual_mode_enabled: settings.is_virtual_mode_enabled,
            is_last_port_auto_connect_enabled: settings.is_last_port_auto_connect_enabled,
            language: settings.language.clone(),
            ping_time_zone_id: settings.ping_time_zone_id.clone(),
            scan_start_id,
            scan_end_id,
        }
    }
}

#[tauri::command]
pub fn get_app_settings(state: State<AppState>) -> AppSettingsDto {
    let settings = state.settings.lock().expect("settings mutex poisoned");
    AppSettingsDto::from(&*settings)
}

#[tauri::command]
pub fn set_theme(state: State<AppState>, theme: String) -> Result<AppSettingsDto, String> {
    let mut settings = state.settings.lock().expect("settings mutex poisoned");
    settings.theme = normalize_theme(Some(&theme)).to_owned();
    settings
        .save(&state.settings_file)
        .map_err(|err| err.to_string())?;
    Ok(AppSettingsDto::from(&*settings))
}

#[tauri::command]
pub fn set_virtual_mode(state: State<AppState>, enabled: bool) -> Result<AppSettingsDto, String> {
    let mut settings = state.settings.lock().expect("settings mutex poisoned");
    settings.is_virtual_mode_enabled = enabled;
    settings
        .save(&state.settings_file)
        .map_err(|err| err.to_string())?;

    let mut serial = state.serial.lock().expect("serial mutex poisoned");
    serial.virtual_mode = enabled;
    if !enabled {
        serial.connected = false;
    }

    Ok(AppSettingsDto::from(&*settings))
}

#[tauri::command]
pub fn set_last_port_auto_connect(
    state: State<AppState>,
    enabled: bool,
) -> Result<AppSettingsDto, String> {
    let mut settings = state.settings.lock().expect("settings mutex poisoned");
    settings.is_last_port_auto_connect_enabled = enabled;
    settings
        .save(&state.settings_file)
        .map_err(|err| err.to_string())?;
    Ok(AppSettingsDto::from(&*settings))
}
