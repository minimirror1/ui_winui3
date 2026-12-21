//! `wallpaper_*` — 설정 › 바탕화면, one photo from this PC. The rules, the storage folder and the
//! Windows calls are in `acc_wallpaper`; this file finds the folder and runs one call at a time.
//!
//! Every change answers with the new [`WallpaperStatusDto`], so the card never has to guess. Errors
//! start with a stable `WALLPAPER_…:` code (`acc_wallpaper::WallpaperError`).

use crate::state::AppState;
use crate::oplog::{self, OpActor, OpAction, OpEntry};
use std::path::PathBuf;
use std::sync::{Mutex, PoisonError};

use acc_wallpaper::{
    CurrentWallpaper, FitMode, Monitor, Status, SystemDesktop, WallpaperError, WallpaperService,
};
use chrono::{Local, SecondsFormat};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};
use ts_rs::TS;

/// How the photo is placed on the monitor (`acc_wallpaper::FitMode`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/WallpaperFitModeDto.ts")]
pub enum WallpaperFitModeDto {
    Fill,
    Fit,
    Stretch,
    Center,
    Tile,
    Span,
}

impl From<FitMode> for WallpaperFitModeDto {
    fn from(fit: FitMode) -> Self {
        match fit {
            FitMode::Fill => Self::Fill,
            FitMode::Fit => Self::Fit,
            FitMode::Stretch => Self::Stretch,
            FitMode::Center => Self::Center,
            FitMode::Tile => Self::Tile,
            FitMode::Span => Self::Span,
        }
    }
}

impl From<WallpaperFitModeDto> for FitMode {
    fn from(fit: WallpaperFitModeDto) -> Self {
        match fit {
            WallpaperFitModeDto::Fill => Self::Fill,
            WallpaperFitModeDto::Fit => Self::Fit,
            WallpaperFitModeDto::Stretch => Self::Stretch,
            WallpaperFitModeDto::Center => Self::Center,
            WallpaperFitModeDto::Tile => Self::Tile,
            WallpaperFitModeDto::Span => Self::Span,
        }
    }
}

/// The primary monitor in physical pixels.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/WallpaperMonitorDto.ts")]
pub struct WallpaperMonitorDto {
    pub width: u32,
    pub height: u32,
}

impl From<Monitor> for WallpaperMonitorDto {
    fn from(monitor: Monitor) -> Self {
        Self {
            width: monitor.width,
            height: monitor.height,
        }
    }
}

/// The wallpaper this app applied, while it is still on the desktop.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/CurrentWallpaperDto.ts")]
pub struct CurrentWallpaperDto {
    /// The stored copy; passing it to `wallpaper_set_from_file` goes back to this photo.
    pub path: String,
    /// Name of the file the user picked.
    pub file_name: String,
    /// RFC 3339.
    pub applied_at: String,
    pub width: u32,
    pub height: u32,
    /// How many phone photos it is made of; `null` for a file picked on this PC.
    pub collage_count: Option<u32>,
    /// A small `data:image/jpeg` URL; `null` when the preview file is gone.
    pub preview: Option<String>,
}

impl From<CurrentWallpaper> for CurrentWallpaperDto {
    fn from(current: CurrentWallpaper) -> Self {
        Self {
            path: current.path.to_string_lossy().into_owned(),
            file_name: current.file_name,
            applied_at: current
                .applied_at
                .to_rfc3339_opts(SecondsFormat::Secs, true),
            width: current.width,
            height: current.height,
            collage_count: current.collage.map(|count| count as u32),
            preview: current.preview,
        }
    }
}

#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/WallpaperStatusDto.ts")]
pub struct WallpaperStatusDto {
    pub supported: bool,
    /// An administrator policy fixes the wallpaper.
    pub policy_locked: bool,
    pub current: Option<CurrentWallpaperDto>,
    pub has_backup: bool,
    /// When the wallpaper from before this app was backed up, RFC 3339.
    pub backup_at: Option<String>,
    pub fit_mode: WallpaperFitModeDto,
    pub storage_dir: String,
    pub monitor: WallpaperMonitorDto,
}

impl From<Status> for WallpaperStatusDto {
    fn from(status: Status) -> Self {
        Self {
            supported: status.supported,
            policy_locked: status.policy_locked,
            current: status.current.map(Into::into),
            has_backup: status.backup_taken_at.is_some(),
            backup_at: status
                .backup_taken_at
                .map(|at| at.to_rfc3339_opts(SecondsFormat::Secs, true)),
            fit_mode: status.fit.into(),
            storage_dir: status.storage_dir.to_string_lossy().into_owned(),
            monitor: status.monitor.into(),
        }
    }
}

pub(crate) fn storage_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_local_data_dir()
        .map(|dir| dir.join(acc_wallpaper::STORAGE_DIR))
        .map_err(|err| err.to_string())
}

/// Runs `action` on the wallpaper kept in `dir`, one call at a time. Blocking.
pub fn with_service<T>(
    dir: PathBuf,
    action: impl FnOnce(&WallpaperService<SystemDesktop>) -> T,
) -> T {
    static ONE_AT_A_TIME: Mutex<()> = Mutex::new(());
    // Nothing is kept in memory, so a panic in an earlier call leaves nothing half-changed here.
    let _guard = ONE_AT_A_TIME.lock().unwrap_or_else(PoisonError::into_inner);
    let desktop = SystemDesktop::new(&dir);
    action(&WallpaperService::new(dir, desktop))
}

/// Runs `action` and reads the new status off the main thread: decoding a photo and the Windows
/// broadcast take a while.
async fn run<F>(app: AppHandle, action: F) -> Result<WallpaperStatusDto, String>
where
    F: FnOnce(&WallpaperService<SystemDesktop>) -> Result<(), WallpaperError> + Send + 'static,
{
    let dir = storage_dir(&app)?;
    tauri::async_runtime::spawn_blocking(oplog::with_current_span(move || {
        with_service(dir, |service| {
            action(service).map_err(|err| {
                tracing::warn!(error = %err, "wallpaper: change failed");
                err.to_string()
            })?;
            Ok(service.status().into())
        })
    }))
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
pub async fn wallpaper_get_status(app: AppHandle) -> Result<WallpaperStatusDto, String> {
    run(app, |_| Ok(())).await
}

#[tauri::command]
pub async fn wallpaper_set_from_file(
    app: AppHandle,
    path: String,
    fit: WallpaperFitModeDto,
) -> Result<WallpaperStatusDto, String> {
    let state = app.state::<AppState>();
    oplog::track(
        &state,
        OpActor::Desktop,
        wallpaper_set_from_file_inner(app.clone(), path, fit),
        |r| OpEntry::bare(OpAction::WallpaperSetFromFile, &[]).outcome(oplog::plain(r)),
    )
    .await
}

/// [`wallpaper_set_from_file`]'s body, without the history entry.
async fn wallpaper_set_from_file_inner(
    app: AppHandle,
    path: String,
    fit: WallpaperFitModeDto,
) -> Result<WallpaperStatusDto, String> {
    run(app, move |service| {
        service.set_from_file(path.as_ref(), fit.into(), Local::now())
    })
    .await
}

#[tauri::command]
pub async fn wallpaper_set_fit_mode(
    app: AppHandle,
    fit: WallpaperFitModeDto,
) -> Result<WallpaperStatusDto, String> {
    let state = app.state::<AppState>();
    oplog::track(
        &state,
        OpActor::Desktop,
        wallpaper_set_fit_mode_inner(app.clone(), fit),
        |r| OpEntry::bare(OpAction::WallpaperSetFitMode, &[]).outcome(oplog::plain(r)),
    )
    .await
}

/// [`wallpaper_set_fit_mode`]'s body, without the history entry.
async fn wallpaper_set_fit_mode_inner(
    app: AppHandle,
    fit: WallpaperFitModeDto,
) -> Result<WallpaperStatusDto, String> {
    run(app, move |service| service.set_fit_mode(fit.into())).await
}

#[tauri::command]
pub async fn wallpaper_restore_previous(app: AppHandle) -> Result<WallpaperStatusDto, String> {
    let state = app.state::<AppState>();
    oplog::track(
        &state,
        OpActor::Desktop,
        wallpaper_restore_previous_inner(app.clone()),
        |r| OpEntry::bare(OpAction::WallpaperRestorePrevious, &[]).outcome(oplog::plain(r)),
    )
    .await
}

/// [`wallpaper_restore_previous`]'s body, without the history entry.
async fn wallpaper_restore_previous_inner(app: AppHandle) -> Result<WallpaperStatusDto, String> {
    run(app, |service| service.restore_previous()).await
}

#[tauri::command]
pub fn wallpaper_open_folder(app: AppHandle) -> Result<(), String> {
    let dir = storage_dir(&app)?;
    std::fs::create_dir_all(&dir).map_err(|err| err.to_string())?;
    super::settings::open_path(&app, &dir)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fit_modes_round_trip_through_the_dto() {
        for fit in [
            FitMode::Fill,
            FitMode::Fit,
            FitMode::Stretch,
            FitMode::Center,
            FitMode::Tile,
            FitMode::Span,
        ] {
            assert_eq!(FitMode::from(WallpaperFitModeDto::from(fit)), fit);
        }
    }

    #[test]
    fn status_json_has_the_shape_the_card_reads() {
        let dir = tempfile::tempdir().unwrap();
        let service =
            WallpaperService::new(dir.path().join("wallpaper"), SystemDesktop::new(dir.path()));
        let status = WallpaperStatusDto::from(Status {
            policy_locked: false,
            monitor: Monitor {
                width: 2560,
                height: 1440,
            },
            current: None,
            ..service.status()
        });
        let json = serde_json::to_value(status).unwrap();
        assert_eq!(json["fitMode"], "fill");
        assert_eq!(json["hasBackup"], false);
        assert_eq!(json["backupAt"], serde_json::Value::Null);
        assert_eq!(
            json["monitor"],
            serde_json::json!({ "width": 2560, "height": 1440 })
        );
    }
}
