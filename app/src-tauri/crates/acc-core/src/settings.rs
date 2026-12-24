//! `app-settings.json` and `backend-settings.json`.
//!
//! Port of `legacy-winui/.../Infrastructure/SettingsService.cs` and the property contract in
//! `Core/Interfaces/ISettingsService.cs`. The C# service is one flat object with 27 properties
//! that happens to persist into two files; the split here follows the files, because that is
//! what has to stay byte-compatible.
//!
//! Each file has two types: the public live model ([`AppSettings`], [`BackendSettings`]) with
//! the defaults a fresh install starts from, and a private `…File` DTO that mirrors the C#
//! `record` field-for-field. The DTO is where the JSON names live, and it is also where the
//! "absent means fall back" rules are applied, because in C# those rules key off
//! `default(T)` — a missing `lastBaudRate` and a literal `"lastBaudRate": 0` are the same
//! thing, and both mean 115200.
//!
//! The API key is absent from both models on purpose: it lives in [`crate::secret`], so it is
//! structurally impossible to write it into either file. The bearer token is in
//! [`BackendSettings`] (the app edits it with the other backend fields) but is persisted to the
//! same encrypted store under [`BEARER_TOKEN_SECRET`]; the DTO always writes it as `""`.
//!
//! A full load, as `SettingsService.Load` does it:
//!
//! ```ignore
//! let paths = SettingsPaths::new(app.path().app_local_data_dir()?);
//! let (app_settings, app_recovery) = AppSettings::load_reporting(&paths.app_settings_file());
//! let (backend, backend_recovery) = BackendSettings::load_reporting(&paths.backend_settings_file());
//! let api_key = key_store.load()?;
//! ```
//!
//! Both files are written atomically (`<file>.tmp` + rename), so a power cut mid-save leaves the
//! previous file in place. A file that exists but cannot be read or parsed is moved aside to
//! `<file>.corrupt` by `load_reporting`, which reports it as a [`SettingsRecovery`] so the shell
//! can tell the operator their settings were reset instead of failing silently.

use std::collections::BTreeMap;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};

use crate::link_kind::LinkKind;
use crate::secret::{ApiKeyError, ApiKeyStore, KeyringApiKeyStore, BEARER_TOKEN_SECRET};
use crate::timezone;

/// `SettingsService.ThemeDefault` — also what any unrecognised theme normalises to.
pub const THEME_DEFAULT: &str = "Default";

/// `SettingsService.ThemeLight`.
pub const THEME_LIGHT: &str = "Light";

/// `SettingsService.ThemeDark`.
pub const THEME_DARK: &str = "Dark";

/// `SettingsService.MinScanId`.
pub const MIN_SCAN_ID: i32 = 1;

/// `SettingsService.MaxScanId`.
pub const MAX_SCAN_ID: i32 = 254;

/// Status-poll PINGs that must go unanswered in a row before a device shows as disconnected.
pub const DEFAULT_PING_MISS_THRESHOLD: i32 = 3;

/// The upper bound of [`AppSettings::ping_miss_threshold`] (the lower one is 1).
pub const MAX_PING_MISS_THRESHOLD: i32 = 20;

/// Why a settings file could not be written.
///
/// `SettingsService.SaveAppSettings` / `SaveBackendSettings` wrap everything in `catch {}`, so
/// in WinUI a failed save is silent. `migration-status.md` §4 lists surfacing it as an intended
/// behaviour change, which is why saving returns a `Result` here.
#[derive(Debug, thiserror::Error)]
pub enum SettingsError {
    /// The settings directory could not be created.
    #[error("failed to create settings directory {path}: {source}")]
    CreateDirectory {
        /// The directory that could not be created.
        path: PathBuf,
        /// The underlying OS error.
        #[source]
        source: std::io::Error,
    },
    /// The file could not be written.
    #[error("failed to write {path}: {source}")]
    Write {
        /// The file that could not be written.
        path: PathBuf,
        /// The underlying OS error.
        #[source]
        source: std::io::Error,
    },
    /// The settings could not be turned into JSON.
    #[error("failed to serialize settings: {0}")]
    Serialize(#[from] serde_json::Error),
    /// The bearer token could not be stored in (or deleted from) the secret store. Nothing was
    /// written to the settings file: the token is never written there in clear text instead.
    #[error("failed to write the backend bearer token to the secret store: {0}")]
    Secret(#[source] ApiKeyError),
}

/// Why [`AppSettings::load_reporting`] / [`BackendSettings::load_reporting`] fell back to the
/// defaults for a file that exists.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SettingsRecoveryReason {
    /// The file was read but is not valid JSON for its shape (e.g. truncated by a power cut).
    Corrupt,
    /// The file exists but could not be read (permissions, a sharing lock, ...).
    Unreadable,
}

/// A settings file that existed but could not be used, so the app started from the defaults.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SettingsRecovery {
    /// The settings file that was reset.
    pub file: PathBuf,
    /// Where the original was moved to (`<file>.corrupt`), or `None` if it could not be moved —
    /// in which case it is still at [`SettingsRecovery::file`].
    pub backup_path: Option<PathBuf>,
    /// Why the file could not be used.
    pub reason: SettingsRecoveryReason,
}

// ── app-settings.json ──────────────────────────────────────────────────

/// The `app-settings.json` half of `ISettingsService`.
#[derive(Debug, Clone, PartialEq)]
pub struct AppSettings {
    /// `LastComPort`.
    pub last_com_port: String,
    /// `LastBaudRate`.
    pub last_baud_rate: i32,
    /// What was on [`AppSettings::last_com_port`] (no WinUI equivalent). Auto-connect and
    /// reconnect reopen the port as this kind.
    pub last_link_kind: LinkKind,
    /// `Theme` — one of [`THEME_DEFAULT`], [`THEME_LIGHT`], [`THEME_DARK`].
    ///
    /// The C# property normalises in its *setter*, so an unknown theme can never be held even
    /// in memory. A plain field cannot do that, so normalisation moved to the file boundary:
    /// [`normalize_theme`] runs on every load and every save, and the frontend picker only
    /// offers the three values. The file can still never hold anything else.
    pub theme: String,
    /// `IsVirtualModeEnabled`.
    pub is_virtual_mode_enabled: bool,
    /// `IsLastPortAutoConnectEnabled`. Defaults to `true` — a deliberate divergence from
    /// WinUI's `false`, requested by the operator ("기본설정 켜짐").
    pub is_last_port_auto_connect_enabled: bool,
    /// `Language`.
    pub language: String,
    /// `ResponseTimeoutSeconds`.
    pub response_timeout_seconds: f64,
    /// `IsPeriodicPingEnabled`.
    pub is_periodic_ping_enabled: bool,
    /// `PingIntervalSeconds`.
    pub ping_interval_seconds: f64,
    /// Consecutive unanswered status PINGs before a device shows as disconnected (no WinUI
    /// equivalent, which disconnected on the first). Kept within 1..=[`MAX_PING_MISS_THRESHOLD`]
    /// by [`clamp_ping_miss_threshold`].
    pub ping_miss_threshold: i32,
    /// `PingCountryCode`.
    pub ping_country_code: String,
    /// `PingUtcOffsetMinutes` — kept only so legacy files can still be migrated; the live
    /// offset comes from [`AppSettings::ping_time_zone_id`] via [`crate::timezone`].
    pub ping_utc_offset_minutes: i32,
    /// `PingTimeZoneId`, an IANA zone id.
    pub ping_time_zone_id: String,
    /// `ScanStartId`. Held as typed; [`AppSettings::normalized_scan_range`] is what gets saved.
    pub scan_start_id: i32,
    /// `ScanEndId`.
    pub scan_end_id: i32,
    /// "Launch at Windows startup" (no WinUI equivalent): `None` until decided — the first
    /// launch turns it on — then the user's choice. See [`crate::startup`].
    pub launch_at_startup: Option<bool>,
}

impl Default for AppSettings {
    /// The C# property initialisers, value for value.
    fn default() -> Self {
        Self {
            last_com_port: "COM1".to_owned(),
            last_baud_rate: 115_200,
            last_link_kind: LinkKind::Xbee,
            theme: THEME_DEFAULT.to_owned(),
            is_virtual_mode_enabled: false,
            is_last_port_auto_connect_enabled: true,
            language: "ko-KR".to_owned(),
            response_timeout_seconds: 2.0,
            is_periodic_ping_enabled: true,
            ping_interval_seconds: 5.0,
            ping_miss_threshold: DEFAULT_PING_MISS_THRESHOLD,
            ping_country_code: "KR".to_owned(),
            ping_utc_offset_minutes: 540,
            ping_time_zone_id: timezone::DEFAULT_TIME_ZONE_ID.to_owned(),
            scan_start_id: 1,
            scan_end_id: 10,
            launch_at_startup: None,
        }
    }
}

impl AppSettings {
    /// `SettingsService.LoadAppSettings` — a missing, unreadable or corrupt file yields the
    /// defaults, exactly as the C# `catch { return false; }` does.
    pub fn load(path: &Path) -> Self {
        let mut settings = Self::default();
        let Ok(json) = fs::read_to_string(path) else {
            return settings;
        };
        let Ok(file) = serde_json::from_str::<AppSettingsFile>(&json) else {
            return settings;
        };

        settings.apply(file);
        settings
    }

    /// [`AppSettings::load`], but a file that exists and cannot be read or parsed is moved to
    /// `<file>.corrupt` and reported, rather than silently replaced by the defaults on the next
    /// save. A missing file is a first run: defaults and no report.
    pub fn load_reporting(path: &Path) -> (Self, Option<SettingsRecovery>) {
        let mut settings = Self::default();
        match read_json_file::<AppSettingsFile>(path) {
            Ok(Some(file)) => {
                settings.apply(file);
                (settings, None)
            }
            Ok(None) => (settings, None),
            Err(failure) => (settings, Some(recover(path, failure))),
        }
    }

    /// `SettingsService.SaveAppSettings`, creating the directory first. Atomic: a crash
    /// mid-write leaves the previous file intact.
    pub fn save(&self, path: &Path) -> Result<(), SettingsError> {
        write_json_atomic(path, &AppSettingsFile::from(self))
    }

    /// `(NormalizeScanStartId, NormalizeScanEndId)` — both ids clamped into
    /// [`MIN_SCAN_ID`]..=[`MAX_SCAN_ID`] and swapped if they are the wrong way round.
    ///
    /// A `0` id means "not set" and falls back to 1 / 10, which is how the C# helper reads a
    /// field missing from the JSON.
    pub fn normalized_scan_range(&self) -> (i32, i32) {
        let start = clamp_scan_id(self.scan_start_id, 1);
        let end = clamp_scan_id(self.scan_end_id, 10);
        (start.min(end), start.max(end))
    }

    /// Writes a loaded file over the defaults, in the C# assignment order — the ping timezone
    /// migration reads the country code and offset assigned just above it.
    fn apply(&mut self, file: AppSettingsFile) {
        if let Some(value) = file.last_com_port {
            self.last_com_port = value;
        }
        if file.last_baud_rate != 0 {
            self.last_baud_rate = file.last_baud_rate;
        }
        self.last_link_kind = LinkKind::from_stored(file.last_link_kind.as_deref());
        self.theme = normalize_theme(file.theme.as_deref()).to_owned();
        self.is_virtual_mode_enabled = file.is_virtual_mode_enabled;
        self.is_last_port_auto_connect_enabled = file.is_last_port_auto_connect_enabled;
        if let Some(value) = file.language {
            self.language = value;
        }
        if file.response_timeout_seconds != 0.0 {
            self.response_timeout_seconds = file.response_timeout_seconds;
        }
        self.is_periodic_ping_enabled = file.is_periodic_ping_enabled;
        if file.ping_interval_seconds >= 0.1 {
            self.ping_interval_seconds = file.ping_interval_seconds;
        }
        // Absent (or 0) keeps the default.
        if file.ping_miss_threshold != 0 {
            self.ping_miss_threshold = clamp_ping_miss_threshold(file.ping_miss_threshold);
        }
        if let Some(value) = file.ping_country_code {
            self.ping_country_code = value;
        }
        // No zero guard in C#: a file without `pingUtcOffsetMinutes` really does land on 0,
        // not on 540. The migration below then finds no matching zone and falls back to Seoul.
        self.ping_utc_offset_minutes = file.ping_utc_offset_minutes;
        self.ping_time_zone_id = match file.ping_time_zone_id {
            Some(id) if !id.trim().is_empty() => id,
            _ => self.migrate_legacy_ping_time_zone_id(),
        };

        self.scan_start_id = file.scan_start_id;
        self.scan_end_id = file.scan_end_id;
        let (start, end) = self.normalized_scan_range();
        self.scan_start_id = start;
        self.scan_end_id = end;
        self.launch_at_startup = file.launch_at_startup;
    }

    /// `MigrateLegacyPingTimeZoneId` — a file written before `pingTimeZoneId` existed only had
    /// a country code and a fixed offset; map that pair onto a zone id.
    fn migrate_legacy_ping_time_zone_id(&self) -> String {
        timezone::find_by_legacy_offset_or_default(
            &self.ping_country_code,
            self.ping_utc_offset_minutes,
        )
        .time_zone_id
        .to_owned()
    }
}

/// `SettingsService.AppSettingsFile` — field order is the JSON key order.
///
/// `Default` is `default(T)` field for field, which is what System.Text.Json passes to the
/// record's constructor for a key the JSON does not contain.
#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct AppSettingsFile {
    last_com_port: Option<String>,
    last_baud_rate: i32,
    theme: Option<String>,
    is_virtual_mode_enabled: bool,
    /// The one key whose absence does not mean `default(T)`: a file without it gets the
    /// port's `true` default (see [`AppSettings::is_last_port_auto_connect_enabled`]).
    #[serde(default = "default_true")]
    is_last_port_auto_connect_enabled: bool,
    language: Option<String>,
    response_timeout_seconds: f64,
    is_periodic_ping_enabled: bool,
    ping_interval_seconds: f64,
    ping_miss_threshold: i32,
    ping_country_code: Option<String>,
    ping_utc_offset_minutes: i32,
    scan_start_id: i32,
    scan_end_id: i32,
    ping_time_zone_id: Option<String>,
    /// Not in the C# record. Left out of the file while undecided, so a file this app never
    /// asked about keeps the WinUI shape.
    #[serde(skip_serializing_if = "Option::is_none")]
    launch_at_startup: Option<bool>,
    /// Not in the C# record. Written only for a direct cable, so an XBee user's file keeps the
    /// WinUI shape.
    #[serde(skip_serializing_if = "Option::is_none")]
    last_link_kind: Option<String>,
}

fn default_true() -> bool {
    true
}

impl From<&AppSettings> for AppSettingsFile {
    fn from(settings: &AppSettings) -> Self {
        let (scan_start_id, scan_end_id) = settings.normalized_scan_range();
        Self {
            last_com_port: Some(settings.last_com_port.clone()),
            last_baud_rate: settings.last_baud_rate,
            theme: Some(normalize_theme(Some(&settings.theme)).to_owned()),
            is_virtual_mode_enabled: settings.is_virtual_mode_enabled,
            is_last_port_auto_connect_enabled: settings.is_last_port_auto_connect_enabled,
            language: Some(settings.language.clone()),
            response_timeout_seconds: settings.response_timeout_seconds,
            is_periodic_ping_enabled: settings.is_periodic_ping_enabled,
            ping_interval_seconds: settings.ping_interval_seconds,
            ping_miss_threshold: clamp_ping_miss_threshold(settings.ping_miss_threshold),
            ping_country_code: Some(settings.ping_country_code.clone()),
            ping_utc_offset_minutes: settings.ping_utc_offset_minutes,
            scan_start_id,
            scan_end_id,
            ping_time_zone_id: Some(settings.ping_time_zone_id.clone()),
            launch_at_startup: settings.launch_at_startup,
            last_link_kind: (settings.last_link_kind == LinkKind::Direct)
                .then(|| LinkKind::Direct.as_str().to_owned()),
        }
    }
}

// ── backend-settings.json ──────────────────────────────────────────────

/// `BackendServerObjectMappingSource` — one entry of the cached server object catalog.
///
/// `acc-backend::snapshot` declares an identical type for the comparison screen. It cannot be
/// reused here (that crate depends on this one), and the two should collapse onto this one when
/// Phase 9 wires the settings screen; see README.md.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackendServerObjectMappingSource {
    /// Backend object id.
    pub object_id: String,
    /// Backend object name, when the server sent one.
    pub object_name: Option<String>,
}

impl BackendServerObjectMappingSource {
    /// Builds an entry.
    pub fn new(object_id: impl Into<String>, object_name: Option<String>) -> Self {
        Self {
            object_id: object_id.into(),
            object_name,
        }
    }
}

/// The `backend-settings.json` half of `ISettingsService`.
///
/// `BackendApiKey` is *not* here — see [`crate::secret`].
#[derive(Debug, Clone, PartialEq)]
pub struct BackendSettings {
    /// `IsBackendSyncEnabled`.
    pub is_sync_enabled: bool,
    /// `BackendBaseUrl`.
    pub base_url: String,
    /// `BackendBearerToken`. Held in clear text in memory only: [`BackendSettings::save`] puts it
    /// in the secret store under [`BEARER_TOKEN_SECRET`] (WinUI kept it in the JSON file; a file
    /// still carrying it is migrated on load).
    pub bearer_token: String,
    /// `BackendStoreId`.
    pub store_id: String,
    /// `BackendStoreName`.
    pub store_name: String,
    /// `BackendStoreCountryCode`.
    pub store_country_code: String,
    /// `BackendPcId`.
    pub pc_id: String,
    /// `BackendPcName`.
    pub pc_name: String,
    /// `BackendSoftwareVersion`. Kept in the file and the DTO for compatibility, but **not what
    /// the PC reports**: the server is told the running build's version
    /// ([`reported_sw_version`]), because this field is user-editable and defaults to the legacy
    /// `1.1.1.0`, which made every PC look like the same build.
    pub software_version: String,
    /// `BackendDeviceObjectMappings` — local device id → backend object id.
    pub device_object_mappings: BTreeMap<i32, String>,
    /// `BackendServerObjects` — the cached object catalog the mapping editor offers.
    pub server_objects: Vec<BackendServerObjectMappingSource>,
    /// `BackendSyncIntervalSeconds`.
    pub sync_interval_seconds: i32,
}

impl Default for BackendSettings {
    /// The C# property initialisers, value for value.
    fn default() -> Self {
        Self {
            is_sync_enabled: true,
            base_url: "https://robot-monitor-api.innergm.com".to_owned(),
            bearer_token: String::new(),
            store_id: String::new(),
            store_name: String::new(),
            store_country_code: String::new(),
            pc_id: String::new(),
            pc_name: "pc_name_001".to_owned(),
            software_version: "1.1.1.0".to_owned(),
            device_object_mappings: BTreeMap::new(),
            server_objects: Vec::new(),
            sync_interval_seconds: 5,
        }
    }
}

impl BackendSettings {
    /// `SettingsService.LoadBackendSettings` — a missing, unreadable or corrupt file yields the
    /// defaults. The bearer token comes from the secret store next to `path`
    /// ([`BackendSettings::bearer_token_store`]); see [`BackendSettings::load_with`].
    pub fn load(path: &Path) -> Self {
        Self::load_with(path, &Self::bearer_token_store(path))
    }

    /// [`BackendSettings::load`] with an explicit bearer token store.
    ///
    /// A file that still holds a clear-text `backendBearerToken` (WinUI, or a build before audit
    /// I7) is migrated: the token is saved to `store` and, only once that succeeded, the file is
    /// rewritten without it. If the store refuses it, the file is left untouched (so the token is
    /// not lost), the token is still used for this session, and a warning is logged; the next
    /// load retries. A store that cannot be read yields an empty token and a warning.
    pub fn load_with(path: &Path, store: &dyn ApiKeyStore) -> Self {
        let file = fs::read_to_string(path)
            .ok()
            .and_then(|json| serde_json::from_str::<BackendSettingsFile>(&json).ok());
        Self::from_file(path, file, store)
    }

    /// [`BackendSettings::load`] with the corrupt-file handling of [`AppSettings::load_reporting`].
    pub fn load_reporting(path: &Path) -> (Self, Option<SettingsRecovery>) {
        Self::load_reporting_with(path, &Self::bearer_token_store(path))
    }

    /// [`BackendSettings::load_reporting`] with an explicit bearer token store, as
    /// [`BackendSettings::load_with`].
    pub fn load_reporting_with(
        path: &Path,
        store: &dyn ApiKeyStore,
    ) -> (Self, Option<SettingsRecovery>) {
        match read_json_file::<BackendSettingsFile>(path) {
            Ok(file) => (Self::from_file(path, file, store), None),
            Err(failure) => {
                let recovery = recover(path, failure);
                (Self::from_file(path, None, store), Some(recovery))
            }
        }
    }

    /// `SettingsService.SaveBackendSettings`, creating the directory first. Atomic, as
    /// [`AppSettings::save`]. The bearer token goes to the secret store next to `path`; see
    /// [`BackendSettings::save_with`].
    pub fn save(&self, path: &Path) -> Result<(), SettingsError> {
        self.save_with(path, &Self::bearer_token_store(path))
    }

    /// [`BackendSettings::save`] with an explicit bearer token store.
    ///
    /// The token is stored first (a blank one deletes the stored secret) and the JSON — which
    /// always carries `"backendBearerToken": ""` — only afterwards. If the store fails, nothing is
    /// written and [`SettingsError::Secret`] is returned: there is no clear-text fallback, and a
    /// legacy file whose migration failed keeps its token. If the store succeeds but the JSON
    /// write fails, the store already holds the new token while the file keeps the old fields.
    pub fn save_with(&self, path: &Path, store: &dyn ApiKeyStore) -> Result<(), SettingsError> {
        store
            .save(&self.bearer_token)
            .map_err(SettingsError::Secret)?;
        write_json_atomic(path, &BackendSettingsFile::from(self))
    }

    /// The platform secret store for the bearer token of the settings file at `path`: the
    /// Windows Credential Manager, or the encrypted file store under `path`'s directory (the data
    /// root, where the API key's store lives too).
    pub fn bearer_token_store(path: &Path) -> KeyringApiKeyStore {
        KeyringApiKeyStore::for_secret(
            BEARER_TOKEN_SECRET,
            path.parent().unwrap_or_else(|| Path::new("")),
        )
    }

    /// The defaults with `file` applied, and the bearer token resolved: a legacy clear-text
    /// token from the file (migrated), else the one in `store`.
    fn from_file(path: &Path, file: Option<BackendSettingsFile>, store: &dyn ApiKeyStore) -> Self {
        let mut settings = Self::default();
        let mut legacy_token = None;
        if let Some(mut file) = file {
            legacy_token = file
                .backend_bearer_token
                .take()
                .filter(|token| !token.trim().is_empty());
            settings.apply(file);
        }

        settings.bearer_token = match legacy_token {
            Some(token) => {
                settings.migrate_legacy_bearer_token(path, &token, store);
                token
            }
            None => store.load().unwrap_or_else(|error| {
                tracing::warn!(
                    error = %error,
                    "settings: backend bearer token could not be read from the secret store"
                );
                String::new()
            }),
        };
        settings
    }

    /// Moves a clear-text token from the file into `store`, then rewrites the file without it.
    /// The file is touched only after the store accepted the token.
    fn migrate_legacy_bearer_token(&self, path: &Path, token: &str, store: &dyn ApiKeyStore) {
        if let Err(error) = store.save(token) {
            tracing::warn!(
                path = %path.display(),
                error = %error,
                "settings: legacy backend bearer token could not be moved to the secret store; \
                 the settings file keeps it until the next attempt"
            );
            return;
        }
        if let Err(error) = write_json_atomic(path, &BackendSettingsFile::from(self)) {
            tracing::warn!(
                path = %path.display(),
                error = %error,
                "settings: legacy backend bearer token is in the secret store, but the settings \
                 file could not be rewritten without it"
            );
        }
    }

    /// Writes a loaded file over the defaults, in the C# assignment order.
    fn apply(&mut self, file: BackendSettingsFile) {
        // Two fields have no "absent" guard in C#, so a file that predates them switches sync
        // *off* and drops the interval to 0 rather than keeping the defaults. Reproduced.
        self.is_sync_enabled = file.is_backend_sync_enabled;
        keep_default(&mut self.base_url, file.backend_base_url);
        // `bearer_token` is resolved by `from_file`: legacy file value or the secret store.
        keep_default(&mut self.store_id, file.backend_store_id);
        keep_default(&mut self.store_name, file.backend_store_name);
        keep_default(
            &mut self.store_country_code,
            file.backend_store_country_code,
        );
        keep_default(&mut self.pc_id, file.backend_pc_id);
        keep_default(&mut self.pc_name, file.backend_pc_name);
        keep_default(&mut self.software_version, file.backend_software_version);
        self.device_object_mappings = file.backend_device_object_mappings.unwrap_or_default();
        self.server_objects = file.backend_server_objects.unwrap_or_default();
        self.sync_interval_seconds = file.backend_sync_interval_seconds;
    }
}

/// `SettingsService.BackendSettingsFile` — field order is the JSON key order.
#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct BackendSettingsFile {
    is_backend_sync_enabled: bool,
    backend_base_url: Option<String>,
    backend_bearer_token: Option<String>,
    backend_store_id: Option<String>,
    backend_store_name: Option<String>,
    backend_store_country_code: Option<String>,
    backend_pc_id: Option<String>,
    backend_pc_name: Option<String>,
    backend_software_version: Option<String>,
    backend_device_object_mappings: Option<BTreeMap<i32, String>>,
    backend_server_objects: Option<Vec<BackendServerObjectMappingSource>>,
    backend_sync_interval_seconds: i32,
}

impl From<&BackendSettings> for BackendSettingsFile {
    fn from(settings: &BackendSettings) -> Self {
        Self {
            is_backend_sync_enabled: settings.is_sync_enabled,
            backend_base_url: Some(settings.base_url.clone()),
            // Never the token: it lives in the secret store. The key stays (empty) so the file
            // keeps the WinUI shape.
            backend_bearer_token: Some(String::new()),
            backend_store_id: Some(settings.store_id.clone()),
            backend_store_name: Some(settings.store_name.clone()),
            backend_store_country_code: Some(settings.store_country_code.clone()),
            backend_pc_id: Some(settings.pc_id.clone()),
            backend_pc_name: Some(settings.pc_name.clone()),
            backend_software_version: Some(settings.software_version.clone()),
            backend_device_object_mappings: Some(settings.device_object_mappings.clone()),
            backend_server_objects: Some(settings.server_objects.clone()),
            backend_sync_interval_seconds: settings.sync_interval_seconds,
        }
    }
}

// ── shared helpers ─────────────────────────────────────────────────────

/// A settings model that persists to one JSON file — what [`update_and_save`] needs to save a
/// candidate copy.
pub trait PersistedSettings: Clone {
    /// Writes `self` to `path` ([`AppSettings::save`] / [`BackendSettings::save`]).
    fn save_to(&self, path: &Path) -> Result<(), SettingsError>;
}

impl PersistedSettings for AppSettings {
    fn save_to(&self, path: &Path) -> Result<(), SettingsError> {
        self.save(path)
    }
}

impl PersistedSettings for BackendSettings {
    fn save_to(&self, path: &Path) -> Result<(), SettingsError> {
        self.save(path)
    }
}

/// Why [`update_and_save`] left the settings untouched.
#[derive(Debug, thiserror::Error)]
pub enum UpdateError<E> {
    /// The change itself was refused (e.g. an invalid patch field).
    #[error("{0}")]
    Apply(E),
    /// The changed copy could not be written.
    #[error("{0}")]
    Save(SettingsError),
}

/// Applies `apply` to a **copy** of `settings`, saves the copy to `path`, and only then commits it
/// to `settings`. Either step failing leaves `settings` exactly as it was, so the in-memory model
/// never drifts from disk — otherwise a change whose save failed would be written silently by the
/// next unrelated successful save.
pub fn update_and_save<S, E>(
    settings: &mut S,
    path: &Path,
    apply: impl FnOnce(&mut S) -> Result<(), E>,
) -> Result<(), UpdateError<E>>
where
    S: PersistedSettings,
{
    let mut candidate = settings.clone();
    apply(&mut candidate).map_err(UpdateError::Apply)?;
    candidate.save_to(path).map_err(UpdateError::Save)?;
    *settings = candidate;
    Ok(())
}

/// `JsonSerializer.Serialize(…, new(JsonSerializerDefaults.Web) { WriteIndented = true })`
/// followed by `Directory.CreateDirectory` + `File.WriteAllText` (camelCase keys, two-space
/// indent, no trailing newline), but via `<path>.tmp` + `fs::rename` so a crash mid-write never
/// leaves a half-written file where a valid one was. `rename` replaces an existing target on both
/// Windows (`MOVEFILE_REPLACE_EXISTING`) and POSIX. Every JSON file this crate writes goes
/// through here.
pub(crate) fn write_json_atomic<T: Serialize>(path: &Path, value: &T) -> Result<(), SettingsError> {
    if let Some(directory) = path.parent() {
        fs::create_dir_all(directory).map_err(|source| SettingsError::CreateDirectory {
            path: directory.to_path_buf(),
            source,
        })?;
    }

    let tmp_path = path.with_extension("json.tmp");
    let json = serde_json::to_string_pretty(value)?;
    if let Err(source) = fs::write(&tmp_path, json) {
        return Err(SettingsError::Write {
            path: tmp_path,
            source,
        });
    }

    fs::rename(&tmp_path, path).map_err(|source| {
        let _ = fs::remove_file(&tmp_path);
        SettingsError::Write {
            path: path.to_path_buf(),
            source,
        }
    })
}

/// Why a settings file that exists could not be turned into its DTO.
enum ReadFailure {
    Unreadable(io::Error),
    Corrupt(serde_json::Error),
}

/// `Ok(None)` for a missing file, `Ok(Some)` for a parsed one.
fn read_json_file<T: DeserializeOwned>(path: &Path) -> Result<Option<T>, ReadFailure> {
    let json = match fs::read_to_string(path) {
        Ok(json) => json,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(ReadFailure::Unreadable(error)),
    };
    serde_json::from_str(&json)
        .map(Some)
        .map_err(ReadFailure::Corrupt)
}

/// `<file name>.corrupt` next to `path`.
pub fn corrupt_backup_path(path: &Path) -> PathBuf {
    let mut name = path.file_name().unwrap_or_default().to_os_string();
    name.push(".corrupt");
    path.with_file_name(name)
}

/// Moves an unusable settings file to [`corrupt_backup_path`] (replacing an older backup) and
/// logs it. A rename, not a copy: it needs no read access, so it also works for an unreadable
/// file, and the defaults the app now runs on can never be saved over the original.
///
/// The log carries the path and the error *kind* only — a serde message can quote file content,
/// and a legacy backend-settings.json can still hold the bearer token.
fn recover(path: &Path, failure: ReadFailure) -> SettingsRecovery {
    let (reason, error_kind) = match &failure {
        ReadFailure::Corrupt(error) => (SettingsRecoveryReason::Corrupt, format!("{:?}", error.classify())),
        ReadFailure::Unreadable(error) => (SettingsRecoveryReason::Unreadable, format!("{:?}", error.kind())),
    };
    let backup = corrupt_backup_path(path);
    let backup_path = match fs::rename(path, &backup) {
        Ok(()) => {
            tracing::warn!(
                path = %path.display(),
                backup = %backup.display(),
                error_kind,
                "settings: unusable file moved aside, starting from defaults"
            );
            Some(backup)
        }
        Err(rename_error) => {
            tracing::warn!(
                path = %path.display(),
                error_kind,
                backup_error_kind = ?rename_error.kind(),
                "settings: unusable file could not be moved aside, starting from defaults"
            );
            None
        }
    };
    SettingsRecovery {
        file: path.to_path_buf(),
        backup_path,
        reason,
    }
}

/// C# `target = loaded ?? target` — a key the file does not carry leaves the default in place.
fn keep_default(target: &mut String, loaded: Option<String>) {
    if let Some(value) = loaded {
        *target = value;
    }
}

/// `SettingsService.NormalizeTheme` — Light or Dark case-insensitively, anything else Default.
pub fn normalize_theme(theme: Option<&str>) -> &'static str {
    match theme {
        Some(value) if value.eq_ignore_ascii_case(THEME_LIGHT) => THEME_LIGHT,
        Some(value) if value.eq_ignore_ascii_case(THEME_DARK) => THEME_DARK,
        _ => THEME_DEFAULT,
    }
}

/// The `sw_version` this PC reports to the server (heartbeat, registration) and compares against
/// it: the version of the build that is running, `build_version` (Tauri's `package_info().version`).
///
/// `configured` ([`BackendSettings::software_version`]) is only the fallback for a blank build
/// version, which a real build never has; it is never preferred over a real one.
pub fn reported_sw_version(build_version: &str, configured: &str) -> String {
    let build = build_version.trim();
    if build.is_empty() {
        configured.to_owned()
    } else {
        build.to_owned()
    }
}

/// [`AppSettings::ping_miss_threshold`] forced into 1..=[`MAX_PING_MISS_THRESHOLD`].
pub fn clamp_ping_miss_threshold(value: i32) -> i32 {
    value.clamp(1, MAX_PING_MISS_THRESHOLD)
}

/// `SettingsService.ClampScanId`.
fn clamp_scan_id(value: i32, fallback: i32) -> i32 {
    let id = if value == 0 { fallback } else { value };
    id.clamp(MIN_SCAN_ID, MAX_SCAN_ID)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_reported_sw_version_is_the_build_not_the_editable_setting() {
        let configured = BackendSettings::default().software_version;
        assert_eq!(configured, "1.1.1.0", "the legacy default this replaces");
        assert_eq!(reported_sw_version("1.1.19", &configured), "1.1.19");
        assert_eq!(reported_sw_version("1.1.19", "9.9.9.9"), "1.1.19");
        assert_eq!(reported_sw_version(" 1.1.19 \n", ""), "1.1.19");
    }

    #[test]
    fn a_blank_build_version_falls_back_to_the_configured_value() {
        assert_eq!(reported_sw_version("", "1.1.1.0"), "1.1.1.0");
        assert_eq!(reported_sw_version("  ", "2.0.0.0"), "2.0.0.0");
    }

    /// A path whose parent is a regular file, so `create_dir_all` (and so every save) fails.
    fn unwritable_path(directory: &tempfile::TempDir) -> PathBuf {
        let blocker = directory.path().join("blocker");
        fs::write(&blocker, b"not a directory").expect("a blocker file");
        blocker.join("app-settings.json")
    }

    #[test]
    fn update_and_save_commits_and_persists_on_success() {
        let directory = tempfile::tempdir().expect("a temp directory");
        let path = directory.path().join("app-settings.json");
        let mut settings = AppSettings::default();

        update_and_save(&mut settings, &path, |s| {
            s.theme = "Dark".to_owned();
            Ok::<_, std::convert::Infallible>(())
        })
        .expect("a save");

        assert_eq!(settings.theme, "Dark");
        assert_eq!(AppSettings::load(&path).theme, "Dark");
    }

    #[test]
    fn update_and_save_leaves_the_original_untouched_when_the_save_fails() {
        let directory = tempfile::tempdir().expect("a temp directory");
        let path = unwritable_path(&directory);
        let mut settings = AppSettings::default();
        let before = settings.clone();

        let err = update_and_save(&mut settings, &path, |s| {
            s.theme = "Dark".to_owned();
            s.is_virtual_mode_enabled = !s.is_virtual_mode_enabled;
            Ok::<_, std::convert::Infallible>(())
        })
        .unwrap_err();

        assert!(matches!(err, UpdateError::Save(_)), "{err:?}");
        assert_eq!(settings, before);
    }

    #[test]
    fn update_and_save_leaves_the_original_untouched_and_skips_the_save_when_apply_fails() {
        let directory = tempfile::tempdir().expect("a temp directory");
        let path = directory.path().join("app-settings.json");
        let mut settings = AppSettings::default();
        let before = settings.clone();

        let err = update_and_save(&mut settings, &path, |s| {
            // Half-applied before refusing, the way a field-by-field patch can be.
            s.language = "en".to_owned();
            Err("refused")
        })
        .unwrap_err();

        assert_eq!(err.to_string(), "refused");
        assert_eq!(settings, before);
        assert!(!path.exists(), "a refused change must not be written");
    }

    #[test]
    fn a_failed_update_is_not_persisted_by_the_next_successful_one() {
        let directory = tempfile::tempdir().expect("a temp directory");
        let good = directory.path().join("app-settings.json");
        let bad = unwritable_path(&directory);
        let mut settings = AppSettings::default();

        let _ = update_and_save(&mut settings, &bad, |s| {
            s.theme = "Dark".to_owned();
            Ok::<_, std::convert::Infallible>(())
        });
        update_and_save(&mut settings, &good, |s| {
            s.language = "en".to_owned();
            Ok::<_, std::convert::Infallible>(())
        })
        .expect("a save");

        let on_disk = AppSettings::load(&good);
        assert_eq!(on_disk.language, "en");
        assert_eq!(on_disk.theme, AppSettings::default().theme);
    }

    #[test]
    fn update_and_save_works_for_backend_settings_too() {
        let directory = tempfile::tempdir().expect("a temp directory");
        let bad = unwritable_path(&directory);
        let mut settings = BackendSettings::default();
        let before = settings.clone();

        let replacement = BackendSettings {
            store_id: "S1".to_owned(),
            ..BackendSettings::default()
        };
        assert!(update_and_save(&mut settings, &bad, |s| {
            *s = replacement.clone();
            Ok::<_, std::convert::Infallible>(())
        })
        .is_err());
        assert_eq!(settings, before);

        let good = directory.path().join("backend-settings.json");
        update_and_save(&mut settings, &good, |s| {
            *s = replacement;
            Ok::<_, std::convert::Infallible>(())
        })
        .expect("a save");
        assert_eq!(settings.store_id, "S1");
        assert_eq!(BackendSettings::load(&good).store_id, "S1");
    }

    #[test]
    fn write_json_atomic_creates_parent_and_file() {
        let directory = tempfile::tempdir().expect("a temp directory");
        let path = directory.path().join("nested/saved-devices.json");

        write_json_atomic(&path, &serde_json::json!({ "a": 1 })).expect("a write");

        assert!(path.is_file());
        assert!(!path.with_extension("json.tmp").exists());
        let json = fs::read_to_string(&path).expect("the written file");
        assert!(json.contains("\"a\": 1"));
    }

    #[test]
    fn launch_at_startup_round_trips_and_is_absent_while_undecided() {
        let directory = tempfile::tempdir().expect("a temp directory");
        let path = directory.path().join("app-settings.json");

        AppSettings::default().save(&path).expect("a save");
        assert!(!fs::read_to_string(&path).unwrap().contains("launchAtStartup"));
        assert_eq!(AppSettings::load(&path).launch_at_startup, None);

        for choice in [true, false] {
            let settings = AppSettings {
                launch_at_startup: Some(choice),
                ..AppSettings::default()
            };
            settings.save(&path).expect("a save");
            assert!(fs::read_to_string(&path)
                .unwrap()
                .contains(&format!("\"launchAtStartup\": {choice}")));
            assert_eq!(AppSettings::load(&path).launch_at_startup, Some(choice));
        }
    }

    #[test]
    fn ping_miss_threshold_persists_and_is_clamped() {
        let directory = tempfile::tempdir().expect("a temp directory");
        let path = directory.path().join("app-settings.json");
        assert_eq!(AppSettings::load(&path).ping_miss_threshold, 3);

        for (stored, loaded) in [(1, 1), (7, 7), (20, 20), (21, 20), (-4, 1), (0, 3)] {
            fs::write(&path, format!(r#"{{ "pingMissThreshold": {stored} }}"#)).unwrap();
            assert_eq!(
                AppSettings::load(&path).ping_miss_threshold,
                loaded,
                "{stored}"
            );
        }

        let settings = AppSettings {
            ping_miss_threshold: 99,
            ..AppSettings::default()
        };
        settings.save(&path).expect("a save");
        assert!(fs::read_to_string(&path)
            .unwrap()
            .contains("\"pingMissThreshold\": 20"));
    }

    #[test]
    fn a_file_from_before_launch_at_startup_still_loads_as_undecided() {
        let directory = tempfile::tempdir().expect("a temp directory");
        let path = directory.path().join("app-settings.json");
        fs::write(&path, r#"{ "theme": "Dark", "lastBaudRate": 9600 }"#).unwrap();

        let (settings, recovery) = AppSettings::load_reporting(&path);

        assert!(recovery.is_none());
        assert_eq!(settings.theme, "Dark");
        assert_eq!(settings.launch_at_startup, None);
    }
}
