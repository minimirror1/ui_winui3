//! Where the three settings files live.
//!
//! Port of `legacy-winui/.../Infrastructure/BackendSettingsPathProvider.cs` and the
//! `GetAppSettingsFilePath` / `OperatingHoursCache.GetFilePath` helpers that derive the two
//! sibling files from it.
//!
//! The C# provider resolves its own directory at construction: `ApplicationData.Current
//! .LocalFolder.Path` when the app runs packaged (MSIX), else
//! `%LOCALAPPDATA%\AnimatronicsControlCenter`. That makes it untestable except through a fake,
//! which is why `IBackendSettingsPathProvider` exists at all. Here the root is simply a
//! constructor argument, so tests pass a temp directory and the host passes Tauri's
//! `app_local_data_dir()`:
//!
//! ```ignore
//! let paths = SettingsPaths::new(app.path().app_local_data_dir()?);
//! ```
//!
//! **The directory changes between the two apps.** WinUI packaged builds wrote under
//! `%LOCALAPPDATA%\Packages\AnimatronicsControlCenter_<publisher hash>\LocalState`, and the
//! Tauri bundle will not. [`crate::migrate`] is what bridges the two.

use std::path::{Path, PathBuf};

/// `SettingsService.AppSettingsFileName`.
pub const APP_SETTINGS_FILE_NAME: &str = "app-settings.json";

/// The file `BackendSettingsPathProvider` names.
pub const BACKEND_SETTINGS_FILE_NAME: &str = "backend-settings.json";

/// `OperatingHoursCache.FileName`.
pub const OPERATING_HOURS_CACHE_FILE_NAME: &str = "operating-hours-cache.json";

/// The operator's expected-device list (`docs/scan-saved-devices-plan.md` §2). Not in
/// [`MIGRATED_FILE_NAMES`] — WinUI never had this file.
pub const SAVED_DEVICES_FILE_NAME: &str = "saved-devices.json";

/// Each device's cumulative PING counts ([`crate::ping_stats`]).
pub const PING_STATS_FILE_NAME: &str = "ping-stats.json";

/// The operator's date overrides, their per-device jobs and line views ([`crate::date_override`]).
pub const DATE_OVERRIDES_FILE_NAME: &str = "date-overrides.json";

/// Each device's weekly baseline — what an ended date override is restored to.
pub const WEEKLY_BASELINE_FILE_NAME: &str = "weekly-baseline.json";

/// Append-only record of every date-override send and check, one JSON object per line.
pub const DATE_OVERRIDE_AUDIT_FILE_NAME: &str = "date-override-audit.jsonl";

/// Every file [`crate::migrate`] carries over, in the order it reports them.
pub const MIGRATED_FILE_NAMES: [&str; 3] = [
    APP_SETTINGS_FILE_NAME,
    BACKEND_SETTINGS_FILE_NAME,
    OPERATING_HOURS_CACHE_FILE_NAME,
];

/// The settings directory and the three files inside it (`IBackendSettingsPathProvider`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SettingsPaths {
    root: PathBuf,
}

impl SettingsPaths {
    /// Puts the three files directly under `root`.
    pub fn new(root: impl Into<PathBuf>) -> Self {
        Self { root: root.into() }
    }

    /// The directory holding all three files.
    pub fn root(&self) -> &Path {
        &self.root
    }

    /// `SettingsService.AppSettingsFilePath`.
    pub fn app_settings_file(&self) -> PathBuf {
        self.root.join(APP_SETTINGS_FILE_NAME)
    }

    /// `IBackendSettingsPathProvider.BackendSettingsFilePath`.
    pub fn backend_settings_file(&self) -> PathBuf {
        self.root.join(BACKEND_SETTINGS_FILE_NAME)
    }

    /// Where `OperatingHoursCache` keeps its copy of the schedule.
    pub fn operating_hours_cache_file(&self) -> PathBuf {
        self.root.join(OPERATING_HOURS_CACHE_FILE_NAME)
    }

    /// Where [`crate::saved_devices`] keeps the operator's expected-device list.
    pub fn saved_devices_file(&self) -> PathBuf {
        self.root.join(SAVED_DEVICES_FILE_NAME)
    }

    /// Where [`crate::ping_stats`] keeps the cumulative PING counts.
    pub fn ping_stats_file(&self) -> PathBuf {
        self.root.join(PING_STATS_FILE_NAME)
    }

    /// The once-only record of the legacy settings import ([`crate::legacy_import`]).
    pub fn legacy_import_state_file(&self) -> PathBuf {
        self.root.join(crate::legacy_import::STATE_FILE_NAME)
    }
}
