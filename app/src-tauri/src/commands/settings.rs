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

use crate::oplog::{self, OpActor, OpAction, OpEntry, SettingChange, SettingValue};
use std::convert::Infallible;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};
use ts_rs::TS;

use acc_core::country;
use acc_core::settings::{
    clamp_ping_miss_threshold, normalize_theme, update_and_save, AppSettings, SettingsRecovery,
    SettingsRecoveryReason,
};
use acc_core::timezone;

use crate::commands::device::new_service;
use crate::events::TIME_SYNC_STATUS;
use crate::state::AppState;

/// Mirrors `AppSettings` field-for-field, camelCase to match `app-settings.json` itself.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/AppSettingsDto.ts")]
pub struct AppSettingsDto {
    pub last_com_port: String,
    pub last_baud_rate: i32,
    /// Always sent; optional in TypeScript, where absent reads as `"xbee"`.
    #[serde(default)]
    #[ts(optional, type = "\"xbee\" | \"direct\"")]
    pub last_link_kind: Option<acc_core::LinkKind>,
    pub theme: String,
    pub is_virtual_mode_enabled: bool,
    pub is_last_port_auto_connect_enabled: bool,
    pub language: String,
    pub response_timeout_seconds: f64,
    pub is_periodic_ping_enabled: bool,
    pub ping_interval_seconds: f64,
    pub ping_miss_threshold: i32,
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
            last_link_kind: Some(settings.last_link_kind),
            theme: settings.theme.clone(),
            is_virtual_mode_enabled: settings.is_virtual_mode_enabled,
            is_last_port_auto_connect_enabled: settings.is_last_port_auto_connect_enabled,
            language: settings.language.clone(),
            response_timeout_seconds: settings.response_timeout_seconds,
            is_periodic_ping_enabled: settings.is_periodic_ping_enabled,
            ping_interval_seconds: settings.ping_interval_seconds,
            ping_miss_threshold: settings.ping_miss_threshold,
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
    pub ping_miss_threshold: Option<i32>,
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

/// A settings file that existed at launch but could not be used, so the app started from the
/// defaults (`acc_core::settings::SettingsRecovery`). `backupPath` is where the original was moved
/// (`<file>.corrupt`), or `null` if it could not be moved and is still at `file`.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/SettingsRecoveryDto.ts")]
pub struct SettingsRecoveryDto {
    pub file: String,
    pub backup_path: Option<String>,
    pub reason: SettingsRecoveryReasonDto,
}

/// `acc_core::settings::SettingsRecoveryReason`.
#[derive(Debug, Clone, Copy, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/SettingsRecoveryReasonDto.ts")]
pub enum SettingsRecoveryReasonDto {
    Corrupt,
    Unreadable,
}

impl From<&SettingsRecovery> for SettingsRecoveryDto {
    fn from(recovery: &SettingsRecovery) -> Self {
        Self {
            file: recovery.file.display().to_string(),
            backup_path: recovery
                .backup_path
                .as_ref()
                .map(|path| path.display().to_string()),
            reason: match recovery.reason {
                SettingsRecoveryReason::Corrupt => SettingsRecoveryReasonDto::Corrupt,
                SettingsRecoveryReason::Unreadable => SettingsRecoveryReasonDto::Unreadable,
            },
        }
    }
}

/// The settings resets `AppState::new` recorded before any webview existed (pull, not an event,
/// so the shell cannot miss them). Take-once: the list is emptied, so a page reload does not
/// show the warning again.
#[tauri::command]
pub fn settings_take_startup_notices(state: State<AppState>) -> Vec<SettingsRecoveryDto> {
    let mut notices = state
        .startup_notices
        .lock()
        .expect("startup notices mutex poisoned");
    notices.drain(..).map(|recovery| SettingsRecoveryDto::from(&recovery)).collect()
}

#[tauri::command]
pub fn get_app_settings(state: State<AppState>) -> AppSettingsDto {
    let settings = state.settings.lock().expect("settings mutex poisoned");
    AppSettingsDto::from(&*settings)
}

#[tauri::command]
pub fn set_theme(state: State<AppState>, theme: String) -> Result<AppSettingsDto, String> {
    let log_theme = theme.clone();
    oplog::track_sync(
        &state,
        OpActor::Desktop,
        || set_theme_inner(state.clone(), theme),
        |r| OpEntry::theme(&log_theme).outcome(oplog::plain(r)),
    )
}

/// [`set_theme`]'s body, without the history entry.
fn set_theme_inner(state: State<AppState>, theme: String) -> Result<AppSettingsDto, String> {
    let mut settings = state.settings.lock().expect("settings mutex poisoned");
    update_and_save(&mut *settings, &state.settings_file, |s| {
        s.theme = normalize_theme(Some(&theme)).to_owned();
        Ok::<_, Infallible>(())
    })
    .map_err(|err| err.to_string())?;
    Ok(AppSettingsDto::from(&*settings))
}

/// `IsVirtualModeEnabled` 토글 — C# `OnIsVirtualModeEnabledChanged` 전체 ( `_ =
/// ConnectCoreAsync(autoScanAfterConnect: false)` 쪽까지 ): 지금 쥐고 있는 연결은 모드가
/// 바뀌는 순간 더 이상 유효하지 않으므로 먼저 끊는다 (Phase 27). 그다음은 세 갈래다 —
/// 켜는데 원래 연결 중이었으면 그걸로 끝 (토글, 연결 안 됨); 켜는데 원래 연결 중이
/// 아니었으면 가상 세션을 새로 연결 (하드웨어를 건드리지 않으므로 실패할 수 없다); 끄면
/// 어느 쪽이든 연결 안 됨. 잠금 순서는 `live_serial` → `settings` → `serial` — 그래서
/// 토글 직전 상태를 읽는 것도 `live_serial` 을 쥔 다음이다.
///
/// **저장이 세션 전환보다 먼저다** (q10-c7-5). 예전에는 세션을 끊고(필요하면 가상 세션을
/// 연결한) 다음에 저장했기 때문에, 저장이 실패하면 세션은 이미 바뀌었는데 `serial` 플래그와
/// 메모리 설정은 옛 값으로 남아 UI 와 실제 연결이 어긋났다. 이제는 후보 사본을 먼저 저장하고
/// (`update_and_save` — 실패하면 메모리 설정도 그대로) 저장이 실패하면 세션을 건드리지 않고
/// 오류를 돌려준다: 아무것도 바뀌지 않았다는 것이 사실이다. 저장 뒤 가상 세션 연결이 실패하면
/// (가상 분기는 실패하지 않지만 시그니처는 `Result` 다) 모드는 이미 저장됐으므로 `serial` 은
/// 새 모드 + 연결 안 됨으로 맞추고 그 오류를 돌려준다.
#[tauri::command]
pub async fn set_virtual_mode(
    state: State<'_, AppState>,
    enabled: bool,
) -> Result<AppSettingsDto, String> {
    oplog::track(
        &state,
        OpActor::Desktop,
        set_virtual_mode_inner(state.clone(), enabled),
        |r| OpEntry::toggle(OpAction::SerialVirtualMode, enabled).outcome(oplog::plain(r)),
    )
    .await
}

/// [`set_virtual_mode`]'s body, without the history entry.
async fn set_virtual_mode_inner(
    state: State<'_, AppState>,
    enabled: bool,
) -> Result<AppSettingsDto, String> {
    let mut session = state.live_serial.lock().await;
    let was_connected = {
        let serial = state.serial.lock().expect("serial mutex poisoned");
        serial.connected
    };

    // 먼저 저장한다 — 실패하면 세션·`serial`·메모리 설정 모두 그대로 두고 돌아간다.
    // `settings` 는 여기서 놓는다: 아래 `new_service` 가 응답 시간 설정을 읽으려고 다시 잡는다.
    let dto = {
        let mut settings = state.settings.lock().expect("settings mutex poisoned");
        update_and_save(&mut *settings, &state.settings_file, |s| {
            s.is_virtual_mode_enabled = enabled;
            Ok::<_, Infallible>(())
        })
        .map_err(|err| err.to_string())?;
        AppSettingsDto::from(&*settings)
    };

    // 모드가 바뀌면 지금 쥐고 있는 연결은 더 이상 유효하지 않다 (Phase 27).
    session.disconnect();

    // C# `OnIsVirtualModeEnabledChanged(true)` 는 `ConnectCoreAsync` 로 간다: 그 전에 연결이
    // 있었으면 끊고 끝나고(토글), 없었으면 바로 연결한다. 가상 모드의 연결은 하드웨어를
    // 건드리지 않으므로 실패할 수 없다 — 포트/보율은 `new_service` 의 가상 분기가 무시한다.
    let connected = if virtual_mode_connects(enabled, was_connected) {
        session
            .connect_with(|| {
                new_service(
                    &state,
                    true,
                    acc_core::LinkKind::Xbee,
                    "",
                    acc_xbee::port::DEFAULT_BAUD_RATE,
                )
            })
            .map(|()| true)
            .map_err(|err| err.to_string())
    } else {
        Ok(false)
    };

    let mut serial = state.serial.lock().expect("serial mutex poisoned");
    // 셋 중 하나다: 켜는데 원래 연결 중이었으면 토글(연결 해제), 켜는데 원래 연결 중이
    // 아니었으면 방금 연결한 가상 세션, 끄면 항상 연결 안 됨. 연결이 실패했으면 세션은
    // 비어 있으므로 연결 안 됨.
    serial.virtual_mode = enabled;
    serial.connected = matches!(connected, Ok(true));
    drop(serial);
    drop(session);
    crate::lan_web::connection_changed(&state);

    connected?;
    Ok(dto)
}

/// The net effect of `OnIsVirtualModeEnabledChanged` / `ConnectCoreAsync`'s toggle-or-connect
/// branch, pulled out of [`set_virtual_mode`] so the three-way behaviour is unit-testable without
/// a live `AsyncMutex<SerialSession>`: turning it on while already connected is a pure toggle
/// (disconnect, report not connected); turning it on while not connected opens the virtual session
/// (which cannot fail to connect — see [`set_virtual_mode`]); turning it off always ends not
/// connected.
fn virtual_mode_connects(enabled: bool, was_connected: bool) -> bool {
    enabled && !was_connected
}

#[tauri::command]
pub fn set_last_port_auto_connect(
    state: State<AppState>,
    enabled: bool,
) -> Result<AppSettingsDto, String> {
    oplog::track_sync(
        &state,
        OpActor::Desktop,
        || set_last_port_auto_connect_inner(state.clone(), enabled),
        |r| OpEntry::toggle(OpAction::SerialAutoConnect, enabled).outcome(oplog::plain(r)),
    )
}

/// [`set_last_port_auto_connect`]'s body, without the history entry.
fn set_last_port_auto_connect_inner(
    state: State<AppState>,
    enabled: bool,
) -> Result<AppSettingsDto, String> {
    let mut settings = state.settings.lock().expect("settings mutex poisoned");
    update_and_save(&mut *settings, &state.settings_file, |s| {
        s.is_last_port_auto_connect_enabled = enabled;
        Ok::<_, Infallible>(())
    })
    .map_err(|err| err.to_string())?;
    Ok(AppSettingsDto::from(&*settings))
}

/// Communication/ping/scan-range/language partial update — `SettingsViewModel`'s
/// `OnResponseTimeoutSecondsChanged`/`OnPingIntervalSecondsChanged`/`OnPingCountryCodeChanged`/
/// `OnSelectedPingTimeZoneOptionChanged`/`OnScanStartIdChanged`/`OnScanEndIdChanged`/
/// `OnSelectedLanguageChanged`, collapsed into one command. Each clamp/normalize rule is
/// reapplied here (not just in the frontend `NumberBox`) so a patch sent by anything other than
/// the settings screen cannot write an out-of-range value to disk — and a ping country code that
/// is not on the ISO 3166-1 list is refused rather than defaulted.
#[tauri::command]
pub fn settings_patch(
    app: AppHandle,
    state: State<AppState>,
    patch: SettingsPatch,
) -> Result<AppSettingsDto, String> {
    let changes = patch_changes(&patch);
    oplog::track_sync(
        &state,
        OpActor::Desktop,
        || settings_patch_inner(app, state.clone(), patch),
        |r| {
            (!changes.is_empty()).then(|| OpEntry::settings_patch(&changes).outcome(oplog::plain(r)))
        },
    )
}

/// [`settings_patch`]'s body, without the history entry.
fn settings_patch_inner(
    app: AppHandle,
    state: State<AppState>,
    patch: SettingsPatch,
) -> Result<AppSettingsDto, String> {
    let (saved, time_zone_changed, ping_toggled) = {
        let mut settings = state.settings.lock().expect("settings mutex poisoned");
        let time_zone_before = settings.ping_time_zone_id.clone();
        let ping_enabled_before = settings.is_periodic_ping_enabled;

        // Patched and saved as a copy: a refused patch or a failed save leaves memory as it was.
        update_and_save(&mut *settings, &state.settings_file, |s| {
            apply_settings_patch(s, patch)
        })
        .map_err(|err| err.to_string())?;
        let changed = settings.ping_time_zone_id != time_zone_before;
        let toggled = settings.is_periodic_ping_enabled != ping_enabled_before;
        (AppSettingsDto::from(&*settings), changed, toggled)
    };
    if ping_toggled {
        // The sweep ends itself when the setting goes off; only this starts it again.
        crate::polling::ensure_status_polling(&app);
    }
    if time_zone_changed {
        // Another zone can mean another date for the date overrides.
        crate::commands::date_override::request_reconcile(&state);
    }
    Ok(saved)
}

/// What the history records of a patch: which fields it sets and, for the closed ones, to what. Free
/// text (the time-zone id) is only marked as changed.
fn patch_changes(patch: &SettingsPatch) -> Vec<SettingChange> {
    let mut changes = Vec::new();
    let mut push = |field: &'static str, value: SettingValue| {
        changes.push(SettingChange { field, value });
    };
    if let Some(value) = patch.response_timeout_seconds {
        push("response_timeout_seconds", SettingValue::Float(clamp_seconds(value)));
    }
    if let Some(value) = patch.is_periodic_ping_enabled {
        push("is_periodic_ping_enabled", SettingValue::Bool(value));
    }
    if let Some(value) = patch.ping_interval_seconds {
        push("ping_interval_seconds", SettingValue::Float(clamp_seconds(value)));
    }
    if let Some(value) = patch.ping_miss_threshold {
        let value = clamp_ping_miss_threshold(value);
        push("ping_miss_threshold", SettingValue::Int(i64::from(value)));
    }
    if let Some(value) = &patch.ping_country_code {
        let code = country::parse_country_code(value).ok();
        push("ping_country_code", code.map_or(SettingValue::Unlisted, SettingValue::Choice));
    }
    if patch.ping_time_zone_id.is_some() {
        push("ping_time_zone_id", SettingValue::Unlisted);
    }
    if let Some(value) = patch.scan_start_id {
        push("scan_start_id", SettingValue::Int(i64::from(value)));
    }
    if let Some(value) = patch.scan_end_id {
        push("scan_end_id", SettingValue::Int(i64::from(value)));
    }
    if let Some(value) = &patch.language {
        let language = oplog::known(value, &["ko-KR", "en-US", "zh-CN", "ko", "en", "zh"]);
        push("language", language.map_or(SettingValue::Unlisted, SettingValue::Choice));
    }
    changes
}

/// The field-by-field half of [`settings_patch`], split out so a refused patch is testable without
/// a Tauri app. The ping country code must be on the ISO 3166-1 list ([`country`]) and that is
/// checked before any field is written, so a refused patch leaves `settings` exactly as it was
/// instead of half applied. (`normalize_country_code_or_default` still serves the PING payload and
/// the catalog lookups; here an unknown code is an error, not a silent KR.)
fn apply_settings_patch(settings: &mut AppSettings, patch: SettingsPatch) -> Result<(), String> {
    let ping_country_code = patch
        .ping_country_code
        .as_deref()
        .map(country::parse_country_code)
        .transpose()
        .map_err(|err| err.to_string())?;

    if let Some(value) = patch.response_timeout_seconds {
        settings.response_timeout_seconds = clamp_seconds(value);
    }
    if let Some(value) = patch.is_periodic_ping_enabled {
        settings.is_periodic_ping_enabled = value;
    }
    if let Some(value) = patch.ping_interval_seconds {
        settings.ping_interval_seconds = clamp_seconds(value);
    }
    if let Some(value) = patch.ping_miss_threshold {
        settings.ping_miss_threshold = clamp_ping_miss_threshold(value);
    }
    if let Some(country_code) = ping_country_code {
        settings.ping_country_code = country_code.to_owned();
        // `OnPingCountryCodeChanged` — 국가를 고르면 그 나라의 첫 시간대가 함께 선택된다
        // (`GetOptionsForCountry(normalized).FirstOrDefault()`); 카탈로그에 없는 나라면
        // 국가 코드만 저장한다. 같은 패치가 시간대를 직접 지정했으면 아래의 그쪽이 이긴다.
        if patch.ping_time_zone_id.is_none() {
            if let Some(time_zone_id) = matching_time_zone_for_country(&settings.ping_country_code)
            {
                settings.ping_time_zone_id = time_zone_id.to_owned();
            }
        }
    }
    if let Some(value) = patch.ping_time_zone_id {
        settings.ping_time_zone_id = timezone::normalize_time_zone_id(&value);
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

    Ok(())
}

/// `Math.Clamp(Math.Round(value, 1), 0.1, 60)` — the response-timeout/ping-interval `NumberBox`
/// clamp, reapplied at the save boundary.
fn clamp_seconds(value: f64) -> f64 {
    ((value * 10.0).round() / 10.0).clamp(0.1, 60.0)
}

/// `GetOptionsForCountry(normalized).FirstOrDefault()` — `None` when the (already normalized)
/// country code has no catalog entry, matching `OnPingCountryCodeChanged`'s "country code only"
/// fallback.
fn matching_time_zone_for_country(country_code: &str) -> Option<&'static str> {
    timezone::options_for_country(country_code)
        .first()
        .map(|option| option.time_zone_id)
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
///
/// Offline, the round trip can take 9 s or more (3 servers × 3 s plus DNS). The blocking part runs
/// on the blocking pool (`spawn_blocking`, the same shape as `background::run_network_time_loop`)
/// so it neither freezes the window nor parks an async-runtime worker that other commands need.
/// No extra in-flight guard: `NetworkTimeService` serialises its own state, an overlapping call
/// (or the hourly loop) only repeats the round trip, and the settings card disables the button
/// while a call is pending.
#[tauri::command]
pub async fn time_sync_now(app: AppHandle) -> TimeSyncStatusDto {
    let state = app.state::<AppState>();
    oplog::track(
        &state,
        OpActor::Desktop,
        time_sync_now_inner(app.clone()),
        |_| OpEntry::bare(OpAction::TimeSyncNow, &[]),
    )
    .await
}

/// [`time_sync_now`]'s body, without the history entry.
async fn time_sync_now_inner(app: AppHandle) -> TimeSyncStatusDto {
    let handle = app.clone();
    let _ = tauri::async_runtime::spawn_blocking(oplog::with_current_span(move || {
        handle.state::<AppState>().time.synchronize();
    }))
    .await;
    let dto = TimeSyncStatusDto::from(&app.state::<AppState>().time.status());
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
        .ok_or_else(|| {
            acc_protocol::message_code::MessageCode::SettingsFolderUnknown
                .error("The settings file's parent folder could not be determined.")
        })?;
    std::fs::create_dir_all(directory).map_err(|err| err.to_string())?;

    open_path(&app, directory)
}

pub(crate) fn open_path(app: &AppHandle, path: &std::path::Path) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;

    app.opener()
        .open_path(path.to_string_lossy(), None::<&str>)
        .map_err(|err| err.to_string())
}

#[cfg(test)]
mod tests {
    use super::{
        apply_settings_patch, matching_time_zone_for_country, patch_changes, virtual_mode_connects,
        AppSettings, SettingsPatch,
    };
    use crate::oplog::SettingValue;

    // What the operation history keeps of a patch: the fields it sets and, for the closed ones, to
    // what; free text only as "changed"; an unknown choice never as typed.
    #[test]
    fn a_patch_is_recorded_as_field_names_and_closed_values() {
        let patch = SettingsPatch {
            response_timeout_seconds: Some(2.5),
            is_periodic_ping_enabled: Some(true),
            scan_start_id: Some(3),
            ping_time_zone_id: Some("Asia/Seoul".to_owned()),
            ping_country_code: Some("not-a-country".to_owned()),
            language: Some("zh".to_owned()),
            ..SettingsPatch::default()
        };
        let changes = patch_changes(&patch);
        let value = |field: &str| changes.iter().find(|c| c.field == field).map(|c| c.value);
        assert_eq!(value("response_timeout_seconds"), Some(SettingValue::Float(2.5)));
        assert_eq!(value("is_periodic_ping_enabled"), Some(SettingValue::Bool(true)));
        assert_eq!(value("scan_start_id"), Some(SettingValue::Int(3)));
        assert_eq!(value("ping_time_zone_id"), Some(SettingValue::Unlisted));
        assert_eq!(value("ping_country_code"), Some(SettingValue::Unlisted));
        assert_eq!(value("language"), Some(SettingValue::Choice("zh")));
        assert_eq!(changes.len(), 6, "only the fields the patch sets: {changes:?}");
        assert!(patch_changes(&SettingsPatch::default()).is_empty());
    }

    // The settings screen sends full locales (`AppSection.tsx` `LANGUAGE_OPTIONS`).
    #[test]
    fn a_language_switch_is_recorded_with_the_locale_chosen() {
        for locale in ["ko-KR", "en-US", "zh-CN"] {
            let patch = SettingsPatch {
                language: Some(locale.to_owned()),
                ..SettingsPatch::default()
            };
            assert_eq!(patch_changes(&patch)[0].value, SettingValue::Choice(locale));
        }
    }

    // `OnIsVirtualModeEnabledChanged` / `ConnectCoreAsync`'s net effect.

    #[test]
    fn turning_on_while_already_connected_is_a_toggle_off() {
        assert!(!virtual_mode_connects(true, true));
    }

    #[test]
    fn turning_on_while_not_connected_connects() {
        assert!(virtual_mode_connects(true, false));
    }

    #[test]
    fn turning_off_is_never_connected() {
        assert!(!virtual_mode_connects(false, true));
        assert!(!virtual_mode_connects(false, false));
    }

    // `OnPingCountryCodeChanged`'s auto-selected time zone.

    #[test]
    fn country_with_catalog_entries_picks_the_first_one() {
        // `OPTIONS` lists the US zones in the order Eastern, Central, Mountain, Pacific.
        assert_eq!(
            matching_time_zone_for_country("US"),
            Some("America/New_York")
        );
        assert_eq!(matching_time_zone_for_country("KR"), Some("Asia/Seoul"));
    }

    #[test]
    fn country_without_catalog_entries_has_no_match() {
        assert_eq!(matching_time_zone_for_country("ZZ"), None);
    }

    // `settings_patch`'s ping country code is strict: only the ISO 3166-1 list gets in.

    fn country_patch(code: &str) -> SettingsPatch {
        SettingsPatch {
            ping_country_code: Some(code.to_owned()),
            ..SettingsPatch::default()
        }
    }

    #[test]
    fn a_listed_country_code_is_saved_in_canonical_case_with_its_first_zone() {
        let mut settings = AppSettings::default();

        apply_settings_patch(&mut settings, country_patch("us")).unwrap();

        assert_eq!(settings.ping_country_code, "US");
        assert_eq!(settings.ping_time_zone_id, "America/New_York");
    }

    #[test]
    fn a_listed_country_without_a_catalog_zone_saves_the_code_alone() {
        let mut settings = AppSettings {
            ping_country_code: "US".to_owned(),
            ping_time_zone_id: "America/Denver".to_owned(),
            ..AppSettings::default()
        };

        apply_settings_patch(&mut settings, country_patch("th")).unwrap();

        assert_eq!(settings.ping_country_code, "TH");
        assert_eq!(settings.ping_time_zone_id, "America/Denver");
    }

    #[test]
    fn a_time_zone_in_the_same_patch_wins_over_the_countrys_first_zone() {
        let mut settings = AppSettings::default();
        let patch = SettingsPatch {
            ping_country_code: Some("US".to_owned()),
            ping_time_zone_id: Some("America/Denver".to_owned()),
            ..SettingsPatch::default()
        };

        apply_settings_patch(&mut settings, patch).unwrap();

        assert_eq!(settings.ping_country_code, "US");
        assert_eq!(settings.ping_time_zone_id, "America/Denver");
    }

    #[test]
    fn an_unknown_country_code_is_refused_instead_of_defaulted_to_kr() {
        for code in ["ZZ", "XX", "K1", "", "KOR", "UK"] {
            let mut settings = AppSettings {
                ping_country_code: "JP".to_owned(),
                ..AppSettings::default()
            };
            let before = settings.clone();

            let err = apply_settings_patch(&mut settings, country_patch(code)).unwrap_err();

            assert!(err.contains("ISO 3166-1"), "{code:?}: {err}");
            assert_eq!(settings, before, "{code:?} must not touch the settings");
        }
    }

    #[test]
    fn a_refused_patch_writes_none_of_its_other_fields() {
        let mut settings = AppSettings::default();
        let patch = SettingsPatch {
            response_timeout_seconds: Some(9.0),
            scan_end_id: Some(99),
            language: Some("en".to_owned()),
            ping_country_code: Some("ZZ".to_owned()),
            ..SettingsPatch::default()
        };

        assert!(apply_settings_patch(&mut settings, patch).is_err());

        assert_eq!(settings, AppSettings::default());
    }

    #[test]
    fn a_patch_without_a_country_code_leaves_a_stored_legacy_one_alone() {
        // A file written before the allowlist can hold `ZZ`; patching another field must not
        // trip over it (the load path is not the strict one).
        let mut settings = AppSettings {
            ping_country_code: "ZZ".to_owned(),
            ..AppSettings::default()
        };
        let patch = SettingsPatch {
            ping_interval_seconds: Some(7.0),
            ..SettingsPatch::default()
        };

        apply_settings_patch(&mut settings, patch).unwrap();

        assert_eq!(settings.ping_country_code, "ZZ");
        assert_eq!(settings.ping_interval_seconds, 7.0);
    }

    #[test]
    fn a_patched_ping_miss_threshold_is_clamped_and_recorded_as_saved() {
        for (sent, saved) in [(0, 1), (5, 5), (999, 20)] {
            let patch = SettingsPatch {
                ping_miss_threshold: Some(sent),
                ..SettingsPatch::default()
            };
            assert_eq!(
                patch_changes(&patch)[0].value,
                SettingValue::Int(i64::from(saved))
            );

            let mut settings = AppSettings::default();
            apply_settings_patch(&mut settings, patch).unwrap();
            assert_eq!(settings.ping_miss_threshold, saved);
        }
    }

    // `pingTimeZoneId` accepts any IANA zone chrono-tz knows, not only the ten catalog zones.

    fn zone_patch(country: &str, zone: &str) -> SettingsPatch {
        SettingsPatch {
            ping_country_code: Some(country.to_owned()),
            ping_time_zone_id: Some(zone.to_owned()),
            ..SettingsPatch::default()
        }
    }

    #[test]
    fn a_non_catalog_iana_zone_is_saved_as_is() {
        let mut settings = AppSettings::default();

        apply_settings_patch(&mut settings, zone_patch("SG", "Asia/Singapore")).unwrap();

        assert_eq!(settings.ping_country_code, "SG");
        assert_eq!(settings.ping_time_zone_id, "Asia/Singapore");
    }

    #[test]
    fn a_zone_id_is_saved_in_its_canonical_spelling() {
        let mut settings = AppSettings::default();

        apply_settings_patch(&mut settings, zone_patch("SG", "asia/singapore")).unwrap();

        assert_eq!(settings.ping_time_zone_id, "Asia/Singapore");
    }

    #[test]
    fn an_unknown_zone_id_still_falls_back_to_seoul() {
        let mut settings = AppSettings {
            ping_time_zone_id: "America/Denver".to_owned(),
            ..AppSettings::default()
        };

        apply_settings_patch(&mut settings, zone_patch("US", "Not/AZone")).unwrap();

        assert_eq!(settings.ping_time_zone_id, "Asia/Seoul");
    }
}
