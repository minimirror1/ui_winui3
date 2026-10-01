//! `get_app_settings` / `set_*` — thin wrappers around `acc_core::settings::AppSettings`.
//!
//! Port of the subset of `Infrastructure/SettingsService.cs` the shell/theme/connection
//! skeleton needs (Phase 9a). The remaining `app-settings.json` fields (Ping/XBee/scan range)
//! stay on the DTO so later settings sections don't need another round-trip type, but no command
//! writes them yet.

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
}

impl From<&AppSettings> for AppSettingsDto {
    fn from(settings: &AppSettings) -> Self {
        Self {
            last_com_port: settings.last_com_port.clone(),
            last_baud_rate: settings.last_baud_rate,
            theme: settings.theme.clone(),
            is_virtual_mode_enabled: settings.is_virtual_mode_enabled,
            is_last_port_auto_connect_enabled: settings.is_last_port_auto_connect_enabled,
            language: settings.language.clone(),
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
