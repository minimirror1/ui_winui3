//! `saved_devices_load`/`saved_devices_save`/`saved_devices_clear` — thin wrappers around
//! `acc_core::saved_devices` for the dashboard's saved-device-list editor
//! (`docs/scan-saved-devices-plan.md` §2.6).
//!
//! The list is **not** cached in [`AppState`] — the file is the source of truth and is read on
//! demand; the frontend store (`stores/savedDevicesStore.ts`) caches it for rendering.

use crate::oplog::{self, OpActor, OpAction, OpEntry};
use std::path::Path;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, State};
use ts_rs::TS;

use acc_core::saved_devices::{self, SavedDevice, SavedDeviceList, SavedDevicesError};

use crate::commands::date_override;
use crate::commands::settings::open_path;
use crate::state::AppState;

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/SavedDeviceDto.ts")]
pub struct SavedDeviceDto {
    pub id: i32,
    pub name: String,
    pub note: Option<String>,
}

impl From<&SavedDevice> for SavedDeviceDto {
    fn from(device: &SavedDevice) -> Self {
        Self {
            id: device.id,
            name: device.name.clone(),
            note: device.note.clone(),
        }
    }
}

impl From<SavedDeviceDto> for SavedDevice {
    fn from(dto: SavedDeviceDto) -> Self {
        Self {
            id: dto.id,
            name: dto.name,
            note: dto.note,
        }
    }
}

#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/SavedDeviceListDto.ts")]
pub struct SavedDeviceListDto {
    pub version: u32,
    pub saved_at: String,
    pub devices: Vec<SavedDeviceDto>,
}

impl From<SavedDeviceList> for SavedDeviceListDto {
    fn from(list: SavedDeviceList) -> Self {
        Self {
            version: list.version,
            saved_at: list.saved_at,
            devices: list.devices.iter().map(SavedDeviceDto::from).collect(),
        }
    }
}

/// `SavedDevicesError` as `[<code>] <English text>` — `SavedDevicesError::ui_message`; the UI
/// translates the code (`app/src/ipc/backendErrors.ts`).
fn map_error(error: SavedDevicesError) -> String {
    error.ui_message()
}

/// `Ok(None)` = no file yet. `Err(msg)` = file exists but is unusable (§2.5).
#[tauri::command]
pub fn saved_devices_load(state: State<AppState>) -> Result<Option<SavedDeviceListDto>, String> {
    saved_devices::load(&state.saved_devices_file)
        .map(|list| list.map(SavedDeviceListDto::from))
        .map_err(map_error)
}

/// The history action of a write: `origin: "undo"` is the 되돌리기 toast putting the previous list
/// back, whichever command that takes.
fn history_action(origin: Option<&str>, otherwise: OpAction) -> OpAction {
    if origin == Some("undo") {
        OpAction::SavedDevicesUndo
    } else {
        otherwise
    }
}

/// Validates, normalizes, stamps `savedAt`, writes atomically. Returns the stored list.
#[tauri::command]
pub fn saved_devices_save(
    state: State<AppState>,
    devices: Vec<SavedDeviceDto>,
    origin: Option<String>,
) -> Result<SavedDeviceListDto, String> {
    let ids = oplog::targets(&devices.iter().map(|device| device.id).collect::<Vec<_>>());
    let action = history_action(origin.as_deref(), OpAction::SavedDevicesSave);
    oplog::track_sync(
        &state,
        OpActor::Desktop,
        || saved_devices_save_inner(state.clone(), devices),
        |r| OpEntry::bare(action, &ids).outcome(oplog::plain(r)),
    )
}

/// [`saved_devices_save`]'s body, without the history entry.
fn saved_devices_save_inner(
    state: State<AppState>,
    devices: Vec<SavedDeviceDto>,
) -> Result<SavedDeviceListDto, String> {
    let devices = devices.into_iter().map(SavedDevice::from).collect();
    let saved = saved_devices::save(&state.saved_devices_file, devices, chrono::Utc::now())
        .map(SavedDeviceListDto::from)
        .map_err(map_error)?;
    date_override::request_reconcile(&state);
    Ok(saved)
}

/// Deletes the file. Idempotent.
#[tauri::command]
pub fn saved_devices_clear(
    state: State<AppState>,
    origin: Option<String>,
) -> Result<(), String> {
    let action = history_action(origin.as_deref(), OpAction::SavedDevicesClear);
    oplog::track_sync(
        &state,
        OpActor::Desktop,
        || saved_devices_clear_inner(state.clone()),
        |r| OpEntry::bare(action, &[]).outcome(oplog::plain(r)),
    )
}

/// [`saved_devices_clear`]'s body, without the history entry.
fn saved_devices_clear_inner(state: State<AppState>) -> Result<(), String> {
    saved_devices::clear(&state.saved_devices_file).map_err(map_error)
}

/// Creates an empty, valid v1 file at `path` if one does not already exist — the
/// `settings_open_file`-equivalent half of [`saved_devices_open_file`] that needs no `AppHandle`
/// and so is testable without a running Tauri app (`docs/scan-saved-devices-plan.md` §10 F4).
fn create_if_absent(path: &Path) -> Result<(), SavedDevicesError> {
    if path.exists() {
        return Ok(());
    }
    saved_devices::save(path, Vec::new(), chrono::Utc::now()).map(|_| ())
}

/// `OnOpenAppSettingsFileClicked`'s sibling for the saved-device list — mirrors
/// `settings_open_file`: creates an empty v1 file first if absent, then hands the path to the OS
/// default handler.
#[tauri::command]
pub fn saved_devices_open_file(app: AppHandle, state: State<AppState>) -> Result<(), String> {
    create_if_absent(&state.saved_devices_file).map_err(map_error)?;

    open_path(&app, &state.saved_devices_file)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// §3.3's mapping table — every variant maps to a distinct Korean sentence.
    #[test]
    fn error_messages_are_korean_and_distinct() {
        let messages = [
            map_error(SavedDevicesError::Read {
                path: "x".into(),
                source: std::io::Error::other("denied"),
            }),
            map_error(SavedDevicesError::Corrupt {
                path: "x".into(),
                reason: "bad json".to_owned(),
            }),
            map_error(SavedDevicesError::UnsupportedVersion {
                found: 2,
                supported: 1,
            }),
            map_error(SavedDevicesError::Invalid("duplicate id 1".to_owned())),
        ];

        for message in &messages {
            assert!(message.chars().any(|ch| ('\u{AC00}'..='\u{D7A3}').contains(&ch)), "{message}");
        }

        let unique: std::collections::HashSet<_> = messages.iter().collect();
        assert_eq!(unique.len(), messages.len(), "{messages:?}");
    }

    #[test]
    fn an_undo_is_recorded_as_undo_whichever_command_carries_it() {
        for otherwise in [OpAction::SavedDevicesSave, OpAction::SavedDevicesClear] {
            assert_eq!(history_action(Some("undo"), otherwise), OpAction::SavedDevicesUndo);
            assert_eq!(history_action(None, otherwise), otherwise);
            assert_eq!(history_action(Some("other"), otherwise), otherwise);
        }
    }

    #[test]
    fn create_if_absent_writes_an_empty_v1_file_when_missing() {
        let dir = tempfile::tempdir().expect("a temp dir");
        let path = dir.path().join("saved-devices.json");

        create_if_absent(&path).expect("a write");

        let loaded = saved_devices::load(&path)
            .expect("a read")
            .expect("the file exists");
        assert_eq!(loaded.version, acc_core::saved_devices::SAVED_DEVICES_FORMAT_VERSION);
        assert!(loaded.devices.is_empty());
    }

    #[test]
    fn create_if_absent_leaves_an_existing_file_untouched() {
        let dir = tempfile::tempdir().expect("a temp dir");
        let path = dir.path().join("saved-devices.json");
        let existing = vec![SavedDevice {
            id: 1,
            name: "A".to_owned(),
            note: None,
        }];
        saved_devices::save(&path, existing, chrono::Utc::now()).expect("the first write");

        create_if_absent(&path).expect("a no-op");

        let loaded = saved_devices::load(&path)
            .expect("a read")
            .expect("the file exists");
        assert_eq!(loaded.devices.len(), 1);
    }
}
