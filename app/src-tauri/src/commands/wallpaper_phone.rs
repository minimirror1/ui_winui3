//! `wallpaper_phone_*` — 설정 › 바탕화면, photos from a phone. The rules, the upload server and the
//! Windows calls are in `acc_wallpaper::phone` / `acc_winperm`; this file owns the one instance and
//! turns what happens into events.

use crate::state::AppState;
use crate::oplog::{self, OpActor, OpAction, OpEntry};
use std::path::{Path, PathBuf};
use std::sync::Arc;

use acc_core::secret::{KeyringApiKeyStore, WIFI_PASSWORD_SECRET};
use acc_wallpaper::{
    os_system, Desktop, ElevationResult, Host, Monitor, OsSystem, PhoneStatus, PhoneUpload,
    RgbImage, SessionStatus, SettingsChange, SystemDesktop, WallpaperError,
};
use chrono::Local;
use serde::Serialize;
use tauri::{AppHandle, Emitter, State};

use super::wallpaper::{with_service, WallpaperFitModeDto, WallpaperStatusDto};
use crate::events;

type Phone = PhoneUpload<OsSystem>;

/// Managed state.
pub struct WallpaperPhone(Arc<Phone>);

impl WallpaperPhone {
    pub fn new(app: &AppHandle, data_dir: &Path) -> Self {
        let dir = data_dir.join(acc_wallpaper::STORAGE_DIR);
        let host = AppHost {
            app: app.clone(),
            dir: dir.clone(),
        };
        Self(Arc::new(PhoneUpload::new(
            os_system(),
            Box::new(KeyringApiKeyStore::for_secret(
                WIFI_PASSWORD_SECRET,
                data_dir,
            )),
            Arc::new(host),
            dir,
            tauri::async_runtime::handle().inner().clone(),
        )))
    }
}

/// Payload of [`events::WALLPAPER_APPLIED`].
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct WallpaperAppliedDto {
    status: WallpaperStatusDto,
    count: usize,
    /// The photo from before, if it was one of ours; `null`: undo restores the backup.
    undo: Option<UndoDto>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct UndoDto {
    path: String,
    fit: WallpaperFitModeDto,
}

struct AppHost {
    app: AppHandle,
    dir: PathBuf,
}

impl Host for AppHost {
    fn pc_name(&self) -> String {
        acc_core::host::computer_name()
    }

    fn monitor(&self) -> Monitor {
        SystemDesktop::new(&self.dir).primary_monitor()
    }

    fn apply(&self, collage: RgbImage, count: usize) -> Result<(), WallpaperError> {
        apply_collage(&self.app, self.dir.clone(), collage, count)
    }

    fn session_changed(&self) {
        let _ = self.app.emit(events::WALLPAPER_PHONE_SESSION, ());
    }
}

/// Makes a phone collage the wallpaper and tells the PC window (its toast with Undo). Blocking.
/// The 10-minute QR upload and the LAN web admin's 바탕화면 tab both end here.
pub(crate) fn apply_collage(
    app: &AppHandle,
    dir: PathBuf,
    collage: RgbImage,
    count: usize,
) -> Result<(), WallpaperError> {
    let applied = with_service(dir, |service| {
        let before = service.status();
        service.set_collage(collage, count, Local::now())?;
        Ok::<_, WallpaperError>(WallpaperAppliedDto {
            undo: before.current.map(|current| UndoDto {
                path: current.path.to_string_lossy().into_owned(),
                fit: before.fit.into(),
            }),
            status: service.status().into(),
            count,
        })
    })?;
    let _ = app.emit(events::WALLPAPER_APPLIED, applied);
    Ok(())
}

/// What a UAC prompt came to, with the status read after it.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ElevationDto {
    result: ElevationResult,
    status: PhoneStatus,
}

/// Runs `action` off the main thread: COM, the Wi-Fi service and above all a UAC prompt block.
async fn run<T: Send + 'static>(
    phone: State<'_, WallpaperPhone>,
    action: impl FnOnce(&Phone) -> Result<T, WallpaperError> + Send + 'static,
) -> Result<T, String> {
    let phone = phone.0.clone();
    tauri::async_runtime::spawn_blocking(oplog::with_current_span(move || {
        action(&phone).map_err(|err| {
            tracing::warn!(error = %err, "wallpaper: phone upload");
            err.to_string()
        })
    }))
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
pub async fn wallpaper_phone_status(
    phone: State<'_, WallpaperPhone>,
) -> Result<PhoneStatus, String> {
    run(phone, |phone| Ok(phone.status())).await
}

#[tauri::command]
pub async fn wallpaper_phone_session(
    phone: State<'_, WallpaperPhone>,
) -> Result<Option<SessionStatus>, String> {
    run(phone, |phone| Ok(phone.session())).await
}

#[tauri::command]
pub async fn wallpaper_phone_start(
    phone: State<'_, WallpaperPhone>,
    restart: bool,
    app_state: State<'_, AppState>,
) -> Result<PhoneStatus, String> {
    oplog::track(
        &app_state,
        OpActor::Desktop,
        wallpaper_phone_start_inner(phone.clone(), restart),
        |r| OpEntry::bare(OpAction::WallpaperPhoneStart, &[]).outcome(oplog::plain(r)),
    )
    .await
}

/// [`wallpaper_phone_start`]'s body, without the history entry.
async fn wallpaper_phone_start_inner(
    phone: State<'_, WallpaperPhone>,
    restart: bool,
) -> Result<PhoneStatus, String> {
    run(phone, move |phone| {
        phone.start(restart)?;
        Ok(phone.status())
    })
    .await
}

#[tauri::command]
pub async fn wallpaper_phone_stop(phone: State<'_, WallpaperPhone>, app_state: State<'_, AppState>) -> Result<PhoneStatus, String> {
    oplog::track(
        &app_state,
        OpActor::Desktop,
        wallpaper_phone_stop_inner(phone.clone()),
        |r| OpEntry::bare(OpAction::WallpaperPhoneStop, &[]).outcome(oplog::plain(r)),
    )
    .await
}

/// [`wallpaper_phone_stop`]'s body, without the history entry.
async fn wallpaper_phone_stop_inner(phone: State<'_, WallpaperPhone>) -> Result<PhoneStatus, String> {
    run(phone, |phone| {
        phone.stop();
        Ok(phone.status())
    })
    .await
}

#[tauri::command]
pub async fn wallpaper_phone_allow_firewall(
    phone: State<'_, WallpaperPhone>,
    app_state: State<'_, AppState>,
) -> Result<ElevationDto, String> {
    oplog::track(
        &app_state,
        OpActor::Desktop,
        wallpaper_phone_allow_firewall_inner(phone.clone()),
        |r| OpEntry::bare(OpAction::WallpaperPhoneAllowFirewall, &[]).outcome(oplog::plain(r)),
    )
    .await
}

/// [`wallpaper_phone_allow_firewall`]'s body, without the history entry.
async fn wallpaper_phone_allow_firewall_inner(
    phone: State<'_, WallpaperPhone>,
) -> Result<ElevationDto, String> {
    run(phone, |phone| {
        Ok(ElevationDto {
            result: phone.allow_firewall()?,
            status: phone.status(),
        })
    })
    .await
}

#[tauri::command]
pub async fn wallpaper_phone_read_wifi(
    phone: State<'_, WallpaperPhone>,
) -> Result<ElevationDto, String> {
    run(phone, |phone| {
        Ok(ElevationDto {
            result: phone.read_wifi()?,
            status: phone.status(),
        })
    })
    .await
}

#[tauri::command]
pub async fn wallpaper_phone_enter_wifi(
    phone: State<'_, WallpaperPhone>,
    ssid: String,
    password: String,
    hidden: bool,
    app_state: State<'_, AppState>,
) -> Result<PhoneStatus, String> {
    oplog::track(
        &app_state,
        OpActor::Desktop,
        wallpaper_phone_enter_wifi_inner(phone.clone(), ssid, password, hidden),
        |r| OpEntry::bare(OpAction::WallpaperPhoneEnterWifi, &[]).outcome(oplog::code_only(r)),
    )
    .await
}

/// [`wallpaper_phone_enter_wifi`]'s body, without the history entry.
async fn wallpaper_phone_enter_wifi_inner(
    phone: State<'_, WallpaperPhone>,
    ssid: String,
    password: String,
    hidden: bool,
) -> Result<PhoneStatus, String> {
    run(phone, move |phone| {
        phone.enter_wifi(ssid, password, hidden)?;
        Ok(phone.status())
    })
    .await
}

/// The Wi-Fi password in clear, only for the moment staff press "표시".
#[tauri::command]
pub async fn wallpaper_phone_reveal_wifi(
    phone: State<'_, WallpaperPhone>,
    app_state: State<'_, AppState>,
) -> Result<Option<String>, String> {
    oplog::track(
        &app_state,
        OpActor::Desktop,
        wallpaper_phone_reveal_wifi_inner(phone.clone()),
        |r| OpEntry::bare(OpAction::WallpaperPhoneRevealWifi, &[]).outcome(oplog::code_only(r)),
    )
    .await
}

/// [`wallpaper_phone_reveal_wifi`]'s body, without the history entry.
async fn wallpaper_phone_reveal_wifi_inner(
    phone: State<'_, WallpaperPhone>,
) -> Result<Option<String>, String> {
    run(phone, |phone| {
        Ok(phone.reveal_wifi().map(|password| password.0))
    })
    .await
}

#[tauri::command]
pub async fn wallpaper_phone_forget_wifi(
    phone: State<'_, WallpaperPhone>,
    app_state: State<'_, AppState>,
) -> Result<PhoneStatus, String> {
    oplog::track(
        &app_state,
        OpActor::Desktop,
        wallpaper_phone_forget_wifi_inner(phone.clone()),
        |r| OpEntry::bare(OpAction::WallpaperPhoneForgetWifi, &[]).outcome(oplog::plain(r)),
    )
    .await
}

/// [`wallpaper_phone_forget_wifi`]'s body, without the history entry.
async fn wallpaper_phone_forget_wifi_inner(
    phone: State<'_, WallpaperPhone>,
) -> Result<PhoneStatus, String> {
    run(phone, |phone| {
        phone.forget_wifi();
        Ok(phone.status())
    })
    .await
}

#[tauri::command]
pub async fn wallpaper_phone_change_settings(
    phone: State<'_, WallpaperPhone>,
    change: SettingsChange,
    app_state: State<'_, AppState>,
) -> Result<PhoneStatus, String> {
    oplog::track(
        &app_state,
        OpActor::Desktop,
        wallpaper_phone_change_settings_inner(phone.clone(), change),
        |r| OpEntry::bare(OpAction::WallpaperPhoneChangeSettings, &[]).outcome(oplog::plain(r)),
    )
    .await
}

/// [`wallpaper_phone_change_settings`]'s body, without the history entry.
async fn wallpaper_phone_change_settings_inner(
    phone: State<'_, WallpaperPhone>,
    change: SettingsChange,
) -> Result<PhoneStatus, String> {
    run(phone, move |phone| {
        phone.change_settings(change)?;
        Ok(phone.status())
    })
    .await
}
