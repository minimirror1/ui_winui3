//! `get_app_settings` / `set_*` / `settings_patch` — thin wrappers around
//! `acc_core::settings::AppSettings`, plus the communication/time-sync/app-section commands the
//! rest of the settings screen needs (Phase 9g).
//!
//! Port of the subset of `Infrastructure/SettingsService.cs` the shell/theme/connection
//! skeleton needs (Phase 9a), plus the read-only fields the dashboard/scan dialog need
//! (Phase 9b): `pingTimeZoneId` for the time-sync badge and `scanStartId`/`scanEndId` to seed
//! `ScanDialog`, mirroring `ScanDialogViewModel`'s constructor. `settings_patch` below is where
//! the remaining `AppSettings` fields (communication/ping/scan-range/language) become writable —
//! one partial-update command instead of a one-off setter per field, since none of them need the
//! extra side effects `set_virtual_mode`/`set_theme` have.

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, State};
use ts_rs::TS;

use acc_core::settings::{normalize_theme, AppSettings};
use acc_core::timezone;

use crate::events::TIME_SYNC_STATUS;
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
    pub response_timeout_seconds: f64,
    pub is_periodic_ping_enabled: bool,
    pub ping_interval_seconds: f64,
    pub ping_country_code: String,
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
            response_timeout_seconds: settings.response_timeout_seconds,
            is_periodic_ping_enabled: settings.is_periodic_ping_enabled,
            ping_interval_seconds: settings.ping_interval_seconds,
            ping_country_code: settings.ping_country_code.clone(),
            ping_time_zone_id: settings.ping_time_zone_id.clone(),
            scan_start_id,
            scan_end_id,
        }
    }
}

/// Partial update for the communication/ping/app fields `settings_patch` writes. Every field is
/// optional so the frontend only ever sends what actually changed; a `None` leaves the stored
/// value untouched.
#[derive(Debug, Clone, Default, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/SettingsPatch.ts")]
pub struct SettingsPatch {
    #[ts(optional)]
    pub response_timeout_seconds: Option<f64>,
    #[ts(optional)]
    pub is_periodic_ping_enabled: Option<bool>,
    #[ts(optional)]
    pub ping_interval_seconds: Option<f64>,
    #[ts(optional)]
    pub ping_country_code: Option<String>,
    #[ts(optional)]
    pub ping_time_zone_id: Option<String>,
    #[ts(optional)]
    pub scan_start_id: Option<i32>,
    #[ts(optional)]
    pub scan_end_id: Option<i32>,
    #[ts(optional)]
    pub language: Option<String>,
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

/// `IsVirtualModeEnabled` 토글. 모드가 바뀌면 지금 쥐고 있는 연결은 더 이상 유효하지 않다 —
/// 실장치 → 가상이면 COM 포트를 계속 쥐고 있을 이유가 없고, 가상 → 실장치면 하드웨어 없는
/// 세션으로 장치에 명령을 보낼 수는 없다. 그래서 어느 방향이든 먼저 끊는다 (Phase 27).
/// 잠금 순서는 `live_serial` → `settings` → `serial`.
#[tauri::command]
pub async fn set_virtual_mode(
    state: State<'_, AppState>,
    enabled: bool,
) -> Result<AppSettingsDto, String> {
    state.live_serial.lock().await.disconnect();

    let mut settings = state.settings.lock().expect("settings mutex poisoned");
    settings.is_virtual_mode_enabled = enabled;
    settings
        .save(&state.settings_file)
        .map_err(|err| err.to_string())?;

    let mut serial = state.serial.lock().expect("serial mutex poisoned");
    serial.virtual_mode = enabled;
    // 방금 세션을 버렸으므로 어느 방향이든 "연결 안 됨" 이다. Phase 27 이전에는 실장치 →
    // 가상 전환에서 이 플래그가 `true` 로 남았는데, 그때는 쥐고 있는 포트 자체가 없어서
    // 거짓말이 될 수 없었다.
    serial.connected = false;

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

/// Communication/ping/scan-range/language partial update — `SettingsViewModel`'s
/// `OnResponseTimeoutSecondsChanged`/`OnPingIntervalSecondsChanged`/`OnPingCountryCodeChanged`/
/// `OnSelectedPingTimeZoneOptionChanged`/`OnScanStartIdChanged`/`OnScanEndIdChanged`/
/// `OnSelectedLanguageChanged`, collapsed into one command. Each clamp/normalize rule is
/// reapplied here (not just in the frontend `NumberBox`) so a patch sent by anything other than
/// the settings screen cannot write an out-of-range value to disk.
#[tauri::command]
pub fn settings_patch(
    state: State<AppState>,
    patch: SettingsPatch,
) -> Result<AppSettingsDto, String> {
    let mut settings = state.settings.lock().expect("settings mutex poisoned");

    if let Some(value) = patch.response_timeout_seconds {
        settings.response_timeout_seconds = clamp_seconds(value);
    }
    if let Some(value) = patch.is_periodic_ping_enabled {
        settings.is_periodic_ping_enabled = value;
    }
    if let Some(value) = patch.ping_interval_seconds {
        settings.ping_interval_seconds = clamp_seconds(value);
    }
    if let Some(value) = patch.ping_country_code {
        settings.ping_country_code = timezone::normalize_country_code_or_default(&value);
    }
    if let Some(value) = patch.ping_time_zone_id {
        settings.ping_time_zone_id = timezone::find_by_time_zone_id_or_default(Some(&value))
            .time_zone_id
            .to_owned();
    }
    if let Some(value) = patch.scan_start_id {
        settings.scan_start_id = value;
    }
    if let Some(value) = patch.scan_end_id {
        settings.scan_end_id = value;
    }
    if let Some(value) = patch.language {
        settings.language = value;
    }

    settings
        .save(&state.settings_file)
        .map_err(|err| err.to_string())?;
    Ok(AppSettingsDto::from(&*settings))
}

/// `Math.Clamp(Math.Round(value, 1), 0.1, 60)` — the response-timeout/ping-interval `NumberBox`
/// clamp, reapplied at the save boundary.
fn clamp_seconds(value: f64) -> f64 {
    ((value * 10.0).round() / 10.0).clamp(0.1, 60.0)
}

/// `SettingsViewModel.PingPreviewText` + `FormatPingPayloadPreview`, evaluated at "now" since
/// the settings screen always previews the payload it would send if a PING went out this
/// instant.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/PingPreviewDto.ts")]
pub struct PingPreviewDto {
    pub text: String,
    pub payload_hex: String,
}

#[tauri::command]
pub fn ping_payload_preview(country_code: String, time_zone_id: String) -> PingPreviewDto {
    PingPreviewDto {
        text: timezone::format_preview_now(&country_code, Some(&time_zone_id)),
        payload_hex: timezone::format_payload_hex_preview(&country_code, Some(&time_zone_id)),
    }
}

/// `NetworkTimeService.Status`, camelCase for the time-sync card. `lastSyncUtc` is RFC 3339;
/// `correctionSeconds` is signed seconds (`+` = server clock ahead of the PC clock).
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/TimeSyncStatusDto.ts")]
pub struct TimeSyncStatusDto {
    pub is_synchronized: bool,
    pub synced_server: Option<String>,
    pub last_sync_utc: Option<String>,
    pub correction_seconds: f64,
    pub last_error: Option<String>,
}

impl From<&acc_core::time_sync::TimeSyncStatus> for TimeSyncStatusDto {
    fn from(status: &acc_core::time_sync::TimeSyncStatus) -> Self {
        Self {
            is_synchronized: status.is_synchronized,
            synced_server: status.synced_server.clone(),
            last_sync_utc: status.last_sync_utc_rfc3339(),
            correction_seconds: status.correction_seconds(),
            last_error: status.last_error.clone(),
        }
    }
}

/// `TimeSyncSourceText`/`TimeSyncDetailText` on page load — reads the status without
/// triggering a sync, so opening the settings screen never blocks on network I/O.
#[tauri::command]
pub fn get_time_sync_status(state: State<AppState>) -> TimeSyncStatusDto {
    TimeSyncStatusDto::from(&state.time.status())
}

/// `SyncTimeNowAsync` — one blocking SNTP round trip (see `acc_core::time_sync`). The PC clock
/// is never written; a failure (e.g. no network in this sandbox) degrades to
/// `isSynchronized: false` with `lastError` set rather than fabricating a successful sync.
#[tauri::command]
pub fn time_sync_now(app: AppHandle, state: State<AppState>) -> TimeSyncStatusDto {
    state.time.synchronize();
    let dto = TimeSyncStatusDto::from(&state.time.status());
    let _ = app.emit(TIME_SYNC_STATUS, &dto);
    dto
}

/// `OnOpenAppSettingsFileClicked` — creates `app-settings.json` first if it does not exist yet,
/// then hands the path to the OS default handler. No `notepad.exe` hard-code: `tauri-plugin-
/// opener` picks whatever the OS associates with `.json`.
#[tauri::command]
pub fn settings_open_file(app: AppHandle, state: State<AppState>) -> Result<(), String> {
    {
        let settings = state.settings.lock().expect("settings mutex poisoned");
        if !state.settings_file.exists() {
            settings
                .save(&state.settings_file)
                .map_err(|err| err.to_string())?;
        }
    }

    open_path(&app, &state.settings_file)
}

/// `OnOpenAppSettingsFolderClicked` — no `explorer.exe` hard-code, see [`settings_open_file`].
#[tauri::command]
pub fn settings_open_folder(app: AppHandle, state: State<AppState>) -> Result<(), String> {
    let directory = state
        .settings_file
        .parent()
        .ok_or_else(|| "설정 파일의 상위 폴더를 확인할 수 없습니다.".to_owned())?;
    std::fs::create_dir_all(directory).map_err(|err| err.to_string())?;

    open_path(&app, directory)
}

fn open_path(app: &AppHandle, path: &std::path::Path) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;

    app.opener()
        .open_path(path.to_string_lossy(), None::<&str>)
        .map_err(|err| err.to_string())
}
