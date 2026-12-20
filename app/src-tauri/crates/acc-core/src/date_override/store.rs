//! `date-overrides.json` and `weekly-baseline.json`.

use std::collections::BTreeMap;
use std::fs;
use std::path::Path;

use chrono::{DateTime, Utc};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};

use super::model::{DateOverride, DeviceBaseline, DeviceJob, DeviceLineView};
use crate::settings::corrupt_backup_path;

pub(super) const FORMAT_VERSION: u32 = 1;

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct OverridesFile {
    pub version: u32,
    pub overrides: Vec<DateOverride>,
    #[serde(default)]
    pub jobs: Vec<DeviceJob>,
    #[serde(default)]
    pub line_view: Vec<DeviceLineView>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct BaselineFile {
    pub version: u32,
    pub devices: BTreeMap<u8, DeviceBaseline>,
}

/// The file's content; `None` when it does not exist or cannot be used. An unusable file moves to
/// `<file>.corrupt` and is named in `warning`, rather than being overwritten by the next save.
pub(super) fn load<T: DeserializeOwned>(path: &Path, warning: &mut Option<String>) -> Option<T> {
    let problem = match fs::read_to_string(path) {
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return None,
        Err(error) => error.to_string(),
        Ok(json) => match serde_json::from_str::<serde_json::Value>(&json) {
            Ok(value) if value["version"].as_u64().unwrap_or(0) > u64::from(FORMAT_VERSION) => {
                "written by a newer version".to_owned()
            }
            Ok(value) => match serde_json::from_value(value) {
                Ok(content) => return Some(content),
                Err(error) => error.to_string(),
            },
            Err(error) => error.to_string(),
        },
    };
    tracing::warn!(path = %path.display(), problem, "date override file set aside");
    let _ = fs::rename(path, corrupt_backup_path(path));
    let name = path.file_name().unwrap_or_default().to_string_lossy();
    *warning = Some(format!("{name}: {problem}"));
    None
}
