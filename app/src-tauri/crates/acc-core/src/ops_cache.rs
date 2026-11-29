//! `operating-hours-cache.json` — the last schedule fetched from the backend.
//!
//! Port of `legacy-winui/.../Infrastructure/OperatingHoursCache.cs`. The cache lets the
//! operating-hours screen and the device sync compare against something when the backend is
//! unreachable; it is never the source of truth.
//!
//! The schedule itself is [`acc_protocol::operating_hours::OperatingHoursSchedule`], which
//! carries no `serde` derives (that crate has no serialization dependency), so the JSON shape
//! lives in a DTO here. The shape matches the C# file exactly, including the absence of the
//! computed `isClosed` flag — `OperatingHoursDay.IsClosed` is `[JsonIgnore]`.

use std::fs;
use std::path::Path;

use acc_protocol::operating_hours::{is_complete_week, OperatingHoursDay, OperatingHoursSchedule};
use serde::{Deserialize, Serialize};

use crate::settings::{write_json_atomic, SettingsError};

/// `OperatingHoursCache.SaveAsync`, creating the directory first. Atomic (`<file>.tmp` + rename).
///
/// C# lets write failures propagate to the caller and this does the same, where the two
/// settings files only started reporting theirs in the port.
pub fn save(path: &Path, schedule: &OperatingHoursSchedule) -> Result<(), SettingsError> {
    write_json_atomic(path, &ScheduleFile::from(schedule))
}

/// [`save`], also recording the store id from the backend settings that the schedule was
/// requested with, so [`load_for_store`] can tell whose schedule the single cache file holds.
///
/// The marker is the *configured* id, not `schedule.store_id`: the server may answer with its own
/// canonical id, whose format is not guaranteed to match what the settings hold. The extra key is
/// ignored by the WinUI app (System.Text.Json skips unknown properties by default).
pub fn save_for_store(
    path: &Path,
    configured_store_id: &str,
    schedule: &OperatingHoursSchedule,
) -> Result<(), SettingsError> {
    let file = ScheduleFile {
        configured_store_id: Some(configured_store_id.to_owned()),
        ..ScheduleFile::from(schedule)
    };
    write_json_atomic(path, &file)
}

/// `OperatingHoursCache.LoadAsync` — `None` for a missing, unreadable or corrupt file, and for one
/// that does not hold all seven days.
///
/// The Operating Hours screen shows a cached schedule as a usable one when the server cannot be
/// reached, so a short list is treated as corrupt: it would otherwise reach the editor with its
/// missing days filled in as 09:00–22:00, ready to be sent to a device.
pub fn load(path: &Path) -> Option<OperatingHoursSchedule> {
    complete_week(read_file(path)?)
}

/// [`load`], but only when the cache provably belongs to `configured_store_id`.
///
/// The cache is one file shared by every store, so after the settings switch to another store a
/// fallback to it would otherwise offer the previous store's hours as this store's, ready to be
/// sent to its devices. A file written by [`save_for_store`] matches on its marker alone; an older
/// file without one (or one the WinUI app wrote) matches only when its `storeId` equals the
/// configured id. Anything else is `None`.
pub fn load_for_store(path: &Path, configured_store_id: &str) -> Option<OperatingHoursSchedule> {
    let file = read_file(path)?;
    let owner = file
        .configured_store_id
        .as_deref()
        .unwrap_or(&file.store_id);
    if owner != configured_store_id {
        return None;
    }
    complete_week(file)
}

fn read_file(path: &Path) -> Option<ScheduleFile> {
    let json = fs::read_to_string(path).ok()?;
    serde_json::from_str(&json).ok()
}

fn complete_week(file: ScheduleFile) -> Option<OperatingHoursSchedule> {
    let schedule = OperatingHoursSchedule::from(file);
    is_complete_week(&schedule.days).then_some(schedule)
}

/// `OperatingHoursSchedule` as System.Text.Json writes it, with camelCase keys.
#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ScheduleFile {
    /// The backend-settings store id the schedule was fetched for; absent in files written before
    /// it existed and in files the WinUI app writes.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    configured_store_id: Option<String>,
    store_id: String,
    store_name: Option<String>,
    timezone: Option<String>,
    modified_at: Option<String>,
    days: Vec<DayFile>,
    checksum: u32,
}

/// `OperatingHoursDay`; `IsClosed` is `[JsonIgnore]` and so has no key here.
#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DayFile {
    day_of_week: String,
    open_minutes: u16,
    close_minutes: u16,
}

impl From<&OperatingHoursSchedule> for ScheduleFile {
    fn from(schedule: &OperatingHoursSchedule) -> Self {
        Self {
            configured_store_id: None,
            store_id: schedule.store_id.clone(),
            store_name: schedule.store_name.clone(),
            timezone: schedule.timezone.clone(),
            modified_at: schedule.modified_at.clone(),
            days: schedule
                .days
                .iter()
                .map(|day| DayFile {
                    day_of_week: day.day_of_week.clone(),
                    open_minutes: day.open_minutes,
                    close_minutes: day.close_minutes,
                })
                .collect(),
            checksum: schedule.checksum,
        }
    }
}

impl From<ScheduleFile> for OperatingHoursSchedule {
    fn from(file: ScheduleFile) -> Self {
        Self {
            store_id: file.store_id,
            store_name: file.store_name,
            timezone: file.timezone,
            modified_at: file.modified_at,
            days: file
                .days
                .into_iter()
                .map(|day| {
                    OperatingHoursDay::new(day.day_of_week, day.open_minutes, day.close_minutes)
                })
                .collect(),
            checksum: file.checksum,
        }
    }
}
