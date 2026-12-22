//! `saved-devices.json` — the operator's expected-device list
//! (`docs/scan-saved-devices-plan.md` §2).
//!
//! Mirrors [`crate::ops_cache`] in shape; unlike it, corruption is reported, not swallowed,
//! because the operator must know their list could not be read — the frontend store keeps the
//! error and shows the editor empty rather than silently acting on an empty list.

use std::fs;
use std::ops::RangeInclusive;
use std::path::{Path, PathBuf};

use chrono::{DateTime, SecondsFormat, Utc};
use serde::{Deserialize, Serialize};

use acc_protocol::message_code::MessageCode;

use crate::device::Device;
use crate::settings::{write_json_atomic, SettingsError};

/// The only format version this app writes or accepts without error.
pub const SAVED_DEVICES_FORMAT_VERSION: u32 = 1;
/// Same bound as `device_scan` accepts — the unicast ids, `acc_protocol::UNICAST_MIN`.
pub const MIN_DEVICE_ID: i32 = acc_protocol::UNICAST_MIN as i32;
/// Same bound as `device_scan` accepts — `acc_protocol::UNICAST_MAX`; 255 is broadcast.
pub const MAX_DEVICE_ID: i32 = acc_protocol::UNICAST_MAX as i32;

/// One entry of the saved list.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedDevice {
    pub id: i32,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
}

/// The whole file, as read from or written to disk.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedDeviceList {
    pub version: u32,
    pub saved_at: String,
    pub devices: Vec<SavedDevice>,
}

/// Why the saved device list could not be read, written or accepted.
#[derive(Debug, thiserror::Error)]
pub enum SavedDevicesError {
    /// The file exists but could not be read (permissions, I/O failure — not "missing").
    #[error("saved device list could not be read: {path}")]
    Read {
        path: PathBuf,
        #[source]
        source: std::io::Error,
    },
    /// The file exists but its content is not a valid `SavedDeviceList` (bad JSON, or a valid
    /// shape that fails [`validate`] — e.g. a hand-edited duplicate id).
    #[error("saved device list is corrupt: {reason}")]
    Corrupt { path: PathBuf, reason: String },
    /// The file was written by a newer app than this one.
    #[error("saved device list version {found} is newer than this app supports ({supported})")]
    UnsupportedVersion { found: u32, supported: u32 },
    /// Rejected by [`validate`] before ever touching disk (the editor's `saveEdited`/`saveFromScan`).
    #[error("invalid saved device list: {0}")]
    Invalid(String),
    #[error(transparent)]
    Write(#[from] SettingsError),
}

impl SavedDevicesError {
    /// The `Err(String)` the `saved_devices_*` commands reject with: `[<code>] <English text>`
    /// ([`MessageCode::error`]), which `app/src/ipc/backendErrors.ts` turns into a ko/en sentence
    /// while keeping this text as the folded-away detail. `Write` stays the settings layer's own
    /// English text (`failed to write …`), which that file already classifies.
    #[must_use]
    pub fn ui_message(&self) -> String {
        match self {
            Self::Read { source, .. } => MessageCode::SavedDevicesReadFailed
                .error(format_args!("The saved device list file could not be read: {source}")),
            Self::Corrupt { reason, .. } => MessageCode::SavedDevicesCorrupt
                .error(format_args!("The saved device list file is corrupt: {reason}")),
            Self::UnsupportedVersion { found, .. } => MessageCode::SavedDevicesNewerVersion
                .error(format_args!(
                    "The saved device list file version {found} is newer than this app."
                )),
            Self::Invalid(reason) => MessageCode::SavedDevicesInvalid
                .error(format_args!("The saved device list is invalid: {reason}")),
            Self::Write(source) => source.to_string(),
        }
    }
}

/// `Ok(None)` when the file does not exist; `Err(Corrupt | UnsupportedVersion)` when it exists but
/// cannot be used. Never returns defaults for a bad file (unlike `AppSettings::load`) — the
/// operator must know their list could not be read.
pub fn load(path: &Path) -> Result<Option<SavedDeviceList>, SavedDevicesError> {
    let json = match fs::read_to_string(path) {
        Ok(json) => json,
        Err(source) if source.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(source) => {
            return Err(SavedDevicesError::Read {
                path: path.to_owned(),
                source,
            })
        }
    };

    let list: SavedDeviceList = serde_json::from_str(&json).map_err(|err| SavedDevicesError::Corrupt {
        path: path.to_owned(),
        reason: err.to_string(),
    })?;

    if list.version > SAVED_DEVICES_FORMAT_VERSION {
        return Err(SavedDevicesError::UnsupportedVersion {
            found: list.version,
            supported: SAVED_DEVICES_FORMAT_VERSION,
        });
    }

    // Older versions accepted id 255 (broadcast); drop such entries so the rest of the list
    // still loads after upgrading. `validate` (and so `save`) stays strict.
    let (devices, dropped): (Vec<SavedDevice>, Vec<SavedDevice>) = list
        .devices
        .into_iter()
        .partition(|device| (MIN_DEVICE_ID..=MAX_DEVICE_ID).contains(&device.id));
    if !dropped.is_empty() {
        tracing::warn!(
            path = %path.display(),
            ids = ?dropped.iter().map(|device| device.id).collect::<Vec<_>>(),
            "dropping saved devices with out-of-range ids"
        );
    }

    let devices = validate(devices).map_err(|err| match err {
        SavedDevicesError::Invalid(reason) => SavedDevicesError::Corrupt {
            path: path.to_owned(),
            reason,
        },
        other => other,
    })?;

    Ok(Some(SavedDeviceList {
        version: list.version,
        saved_at: list.saved_at,
        devices,
    }))
}

/// Validates + normalizes `devices` (sort by id, trim names, apply the "Device {id}" fallback),
/// stamps `version` and `saved_at` (from `now`), writes atomically, returns what was written.
pub fn save(
    path: &Path,
    devices: Vec<SavedDevice>,
    now: DateTime<Utc>,
) -> Result<SavedDeviceList, SavedDevicesError> {
    let devices = validate(devices)?;
    let list = SavedDeviceList {
        version: SAVED_DEVICES_FORMAT_VERSION,
        saved_at: now.to_rfc3339_opts(SecondsFormat::Secs, true),
        devices,
    };
    write_json_atomic(path, &list)?;
    Ok(list)
}

/// Removes the file. A missing file is `Ok(())`.
pub fn clear(path: &Path) -> Result<(), SavedDevicesError> {
    match fs::remove_file(path) {
        Ok(()) => Ok(()),
        Err(source) if source.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(source) => Err(SavedDevicesError::Write(SettingsError::Write {
            path: path.to_owned(),
            source,
        })),
    }
}

/// Pure: duplicate / out-of-range ids → `Invalid`; otherwise returns the normalized (trimmed
/// names, "Device {id}" fallback for an empty name), sorted-by-id list.
pub fn validate(devices: Vec<SavedDevice>) -> Result<Vec<SavedDevice>, SavedDevicesError> {
    let out_of_range: Vec<i32> = devices
        .iter()
        .map(|device| device.id)
        .filter(|id| !(MIN_DEVICE_ID..=MAX_DEVICE_ID).contains(id))
        .collect();
    if !out_of_range.is_empty() {
        return Err(SavedDevicesError::Invalid(format!(
            "device id(s) out of range {MIN_DEVICE_ID}-{MAX_DEVICE_ID}: {out_of_range:?}"
        )));
    }

    let mut seen = std::collections::HashSet::new();
    let duplicates: Vec<i32> = devices
        .iter()
        .map(|device| device.id)
        .filter(|id| !seen.insert(*id))
        .collect();
    if !duplicates.is_empty() {
        return Err(SavedDevicesError::Invalid(format!(
            "duplicate device id(s): {duplicates:?}"
        )));
    }

    let mut normalized: Vec<SavedDevice> = devices
        .into_iter()
        .map(|device| {
            let trimmed = device.name.trim();
            let name = if trimmed.is_empty() {
                format!("Device {}", device.id)
            } else {
                trimmed.to_owned()
            };
            SavedDevice { name, ..device }
        })
        .collect();
    normalized.sort_by_key(|device| device.id);
    Ok(normalized)
}

/// The roster a finished scan leaves behind: `found`, plus every saved device inside `range` that
/// did not answer, as Disconnected under its saved name, so status polling keeps asking for it.
/// Sorted by id.
pub fn with_missing_saved(
    mut found: Vec<Device>,
    saved: &[SavedDevice],
    range: RangeInclusive<u8>,
) -> Vec<Device> {
    for entry in saved {
        let in_range = u8::try_from(entry.id).is_ok_and(|id| range.contains(&id));
        if in_range && !found.iter().any(|device| device.id == entry.id) {
            let mut device = Device::new(entry.id);
            device.name.clone_from(&entry.name);
            device.apply_disconnected_status();
            found.push(device);
        }
    }
    found.sort_by_key(|device| device.id);
    found
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::TimeZone;

    fn temp_file() -> (tempfile::TempDir, PathBuf) {
        let dir = tempfile::tempdir().expect("a temp directory");
        let path = dir.path().join("saved-devices.json");
        (dir, path)
    }

    fn now() -> DateTime<Utc> {
        Utc.with_ymd_and_hms(2026, 10, 9, 3, 12, 45).unwrap()
    }

    fn device(id: i32, name: &str) -> SavedDevice {
        SavedDevice {
            id,
            name: name.to_owned(),
            note: None,
        }
    }

    fn saved_ids(devices: &[Device]) -> Vec<i32> {
        devices.iter().map(|device| device.id).collect()
    }

    fn found_device(id: i32) -> Device {
        let mut device = Device::new(id);
        device.name = format!("Found {id}");
        device.is_connected = true;
        device
    }

    #[test]
    fn missing_saved_devices_in_range_join_as_disconnected() {
        let saved = [device(1, "Left Arm"), device(2, "Head"), device(3, "Tail")];

        let roster = with_missing_saved(vec![found_device(2)], &saved, 1..=3);

        assert_eq!(saved_ids(&roster), vec![1, 2, 3]);
        for (missing, name) in [(&roster[0], "Left Arm"), (&roster[2], "Tail")] {
            assert_eq!(missing.name, name);
            assert!(!missing.is_connected);
            assert_eq!(missing.status_message, "Disconnected");
        }
    }

    #[test]
    fn saved_devices_outside_the_range_are_left_out() {
        let saved = [device(1, "A"), device(2, "B"), device(5, "C"), device(6, "D")];

        let roster = with_missing_saved(Vec::new(), &saved, 2..=5);

        assert_eq!(saved_ids(&roster), vec![2, 5]);
    }

    #[test]
    fn a_found_device_is_not_overwritten() {
        let found = found_device(4);

        let roster = with_missing_saved(vec![found.clone()], &[device(4, "Saved name")], 1..=10);

        assert_eq!(roster, vec![found]);
    }

    #[test]
    fn load_missing_file_is_none() {
        let (_dir, path) = temp_file();
        assert!(load(&path).expect("no error for a missing file").is_none());
    }

    #[test]
    fn save_then_load_round_trips_sorted_with_version_and_saved_at() {
        let (_dir, path) = temp_file();
        let devices = vec![device(3, "Left Arm"), device(1, "Device 1")];

        let saved = save(&path, devices, now()).expect("a write");
        assert_eq!(saved.version, SAVED_DEVICES_FORMAT_VERSION);
        assert_eq!(saved.saved_at, "2026-10-09T03:12:45Z");
        assert_eq!(saved.devices.iter().map(|d| d.id).collect::<Vec<_>>(), vec![1, 3]);

        let loaded = load(&path).expect("a read").expect("the file exists");
        assert_eq!(loaded, saved);
    }

    #[test]
    fn save_omits_note_key_when_none() {
        let (_dir, path) = temp_file();

        save(&path, vec![device(1, "Device 1")], now()).expect("a write");

        let json = fs::read_to_string(&path).expect("the written file");
        assert!(!json.contains("note"), "{json}");
    }

    #[test]
    fn save_leaves_no_tmp_file_behind() {
        let (_dir, path) = temp_file();

        save(&path, vec![device(1, "Device 1")], now()).expect("a write");

        assert!(!path.with_extension("json.tmp").exists());
    }

    #[test]
    fn save_replaces_existing_file_atomically() {
        let (_dir, path) = temp_file();

        save(&path, vec![device(1, "A")], now()).expect("the first write");
        let second = save(&path, vec![device(2, "B")], now()).expect("the second write");

        let loaded = load(&path).expect("a read").expect("the file exists");
        assert_eq!(loaded, second);
        assert_eq!(loaded.devices.iter().map(|d| d.id).collect::<Vec<_>>(), vec![2]);
    }

    #[test]
    fn load_corrupt_json_is_corrupt_error() {
        let (_dir, path) = temp_file();
        fs::write(&path, "{not json").expect("the corrupt file");

        match load(&path) {
            Err(SavedDevicesError::Corrupt { .. }) => {}
            other => panic!("expected Corrupt, got {other:?}"),
        }
    }

    #[test]
    fn load_newer_version_is_unsupported_version_error() {
        let (_dir, path) = temp_file();
        fs::write(
            &path,
            r#"{"version": 2, "savedAt": "2026-10-09T03:12:45Z", "devices": []}"#,
        )
        .expect("the newer-version file");

        match load(&path) {
            Err(SavedDevicesError::UnsupportedVersion { found, supported }) => {
                assert_eq!(found, 2);
                assert_eq!(supported, SAVED_DEVICES_FORMAT_VERSION);
            }
            other => panic!("expected UnsupportedVersion, got {other:?}"),
        }
    }

    #[test]
    fn validate_rejects_duplicate_ids() {
        let result = validate(vec![device(1, "A"), device(1, "B")]);
        match result {
            Err(SavedDevicesError::Invalid(message)) => assert!(message.contains('1')),
            other => panic!("expected Invalid, got {other:?}"),
        }
    }

    #[test]
    fn validate_rejects_id_zero_and_256() {
        let result = validate(vec![device(0, "A"), device(256, "B")]);
        match result {
            Err(SavedDevicesError::Invalid(message)) => {
                assert!(message.contains('0'));
                assert!(message.contains("256"));
            }
            other => panic!("expected Invalid, got {other:?}"),
        }
    }

    /// q10-c3-5: 255 is the broadcast address, not a device — a saved entry for it could never
    /// be scanned or adopted, so it is refused like 0.
    #[test]
    fn validate_rejects_broadcast_id_255_and_keeps_254() {
        match validate(vec![device(255, "A")]) {
            Err(SavedDevicesError::Invalid(message)) => {
                assert!(message.contains("1-254"), "{message}")
            }
            other => panic!("expected Invalid, got {other:?}"),
        }
        assert!(validate(vec![device(254, "B")]).is_ok());
    }

    fn write_ids(path: &Path, ids: &[i32]) {
        let devices: Vec<String> = ids
            .iter()
            .map(|id| format!(r#"{{"id": {id}, "name": "D{id}"}}"#))
            .collect();
        fs::write(
            path,
            format!(
                r#"{{"version": 1, "savedAt": "2026-10-09T03:12:45Z", "devices": [{}]}}"#,
                devices.join(", ")
            ),
        )
        .expect("the saved-devices file");
    }

    /// q10-c3-5b: a list saved by an older version may hold id 255 — load drops it, keeps the rest.
    #[test]
    fn load_drops_legacy_out_of_range_ids_and_keeps_the_rest() {
        let (_dir, path) = temp_file();
        write_ids(&path, &[3, 255, 7]);

        let loaded = load(&path).expect("a read").expect("the file exists");
        assert_eq!(loaded.devices.iter().map(|d| d.id).collect::<Vec<_>>(), vec![3, 7]);
    }

    #[test]
    fn load_with_only_id_255_is_an_empty_list_not_corrupt() {
        let (_dir, path) = temp_file();
        write_ids(&path, &[255]);

        let loaded = load(&path).expect("not corrupt").expect("the file exists");
        assert!(loaded.devices.is_empty());
    }

    #[test]
    fn load_duplicate_ids_is_still_corrupt() {
        let (_dir, path) = temp_file();
        write_ids(&path, &[4, 255, 4]);

        match load(&path) {
            Err(SavedDevicesError::Corrupt { reason, .. }) => {
                assert!(reason.contains("duplicate"), "{reason}")
            }
            other => panic!("expected Corrupt, got {other:?}"),
        }
    }

    #[test]
    fn validate_fills_empty_name_with_device_id() {
        let result = validate(vec![device(5, "   ")]).expect("a valid list");
        assert_eq!(result[0].name, "Device 5");
    }

    #[test]
    fn clear_removes_file_and_is_idempotent() {
        let (_dir, path) = temp_file();
        save(&path, vec![device(1, "A")], now()).expect("a write");
        assert!(path.is_file());

        clear(&path).expect("the first clear");
        assert!(!path.exists());

        clear(&path).expect("clearing an already-missing file is Ok");
    }

    #[test]
    fn ui_message_prefixes_each_error_with_its_message_code() {
        let read = SavedDevicesError::Read {
            path: PathBuf::from("saved-devices.json"),
            source: std::io::Error::new(std::io::ErrorKind::PermissionDenied, "denied"),
        };
        assert_eq!(
            read.ui_message(),
            "[savedDevices.readFailed] The saved device list file could not be read: denied"
        );

        let corrupt = SavedDevicesError::Corrupt {
            path: PathBuf::from("saved-devices.json"),
            reason: "expected value at line 1 column 1".to_owned(),
        };
        assert_eq!(
            corrupt.ui_message(),
            "[savedDevices.corrupt] The saved device list file is corrupt: expected value at line 1 column 1"
        );

        // `backendErrors.test.ts` parses `found` out of exactly this sentence.
        let newer = SavedDevicesError::UnsupportedVersion {
            found: 3,
            supported: SAVED_DEVICES_FORMAT_VERSION,
        };
        assert_eq!(
            newer.ui_message(),
            "[savedDevices.newerVersion] The saved device list file version 3 is newer than this app."
        );

        let invalid = validate(vec![device(4, "a"), device(4, "b")]).expect_err("duplicate ids");
        assert_eq!(
            invalid.ui_message(),
            "[savedDevices.invalid] The saved device list is invalid: duplicate device id(s): [4]"
        );
    }
}
