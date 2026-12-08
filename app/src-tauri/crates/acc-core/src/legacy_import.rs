//! One-time, opt-in import of the legacy WinUI3 (MSIX) app's settings, and the one-time offer to
//! remove that app afterwards.
//!
//! The legacy app (`legacy-winui/`, package identity `AnimatronicsControlCenter`, publisher
//! `CN=Development`) kept its settings in two JSON files in `ApplicationData.Current.LocalFolder`
//! (`%LOCALAPPDATA%\Packages\AnimatronicsControlCenter_<hash>\LocalState`), or in
//! `%LOCALAPPDATA%\AnimatronicsControlCenter` when it ran unpackaged — see [`discover`]. Both files
//! are `System.Text.Json` with `JsonSerializerDefaults.Web`: camelCase names, read
//! case-insensitively, so [`read_legacy`] parses them into a case-folded map instead of a strict
//! struct, and one bad value only skips its own row.
//!
//! The flow, all of it testable off Windows:
//!
//! 1. [`startup_status`] decides what the shell shows once per launch, from the once-only record
//!    ([`LegacyImportState`], `legacy-import-state.json` in the app data folder) and what is on
//!    disk. Nothing found the first time → `nothing_found` is recorded and nothing is ever shown.
//! 2. [`build_plan`] maps every legacy value onto the new settings and decides, per row, whether
//!    it is imported, the current value is kept, both are already the same, or it is skipped (with
//!    the reason). Import only fills values that are still at the new app's default: the settings
//!    models have no per-field "saved by the user" mark, so "equal to the default" is "unset".
//! 3. [`apply_to_app`] / [`apply_to_backend`] write the `Import` rows onto the live settings.
//! 4. [`record_import`] / [`record_removal`] remember the answers, so each question is asked once.
//!
//! Secrets: the bearer token is carried as [`Secret`], whose `Debug` prints a mask and which has
//! no `Display` or `Serialize`; [`ValueDisplay`] (what the UI gets) only says *that* a secret is
//! there. The API key lived in the package-scoped `PasswordVault` and is never read: its row says
//! "re-enter" (or "kept" when this app already has one). `Settings\settings.dat` (the pre-JSON
//! `LocalSettings` hive) is not parsed either.
//!
//! Removal goes through `powershell.exe` (`Get-AppxPackage … | Remove-AppxPackage`, current user,
//! no admin): the [`removal`] module builds the script and reads its result; only the process
//! spawn is Windows-only.

use std::collections::BTreeMap;
use std::fmt;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::time::SystemTime;

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::country;
use crate::migrate::{MSIX_PACKAGE_IDENTITY_NAME, UNPACKAGED_DIRECTORY_NAME};
use crate::paths::{APP_SETTINGS_FILE_NAME, BACKEND_SETTINGS_FILE_NAME};
use crate::settings::{
    write_json_atomic, AppSettings, BackendServerObjectMappingSource, BackendSettings,
    SettingsError, MAX_SCAN_ID, MIN_SCAN_ID, THEME_DARK, THEME_DEFAULT, THEME_LIGHT,
};
use crate::timezone;

/// `Package.appxmanifest` `Identity Publisher` of the legacy app. Removal only touches a package
/// with this publisher and [`MSIX_PACKAGE_IDENTITY_NAME`].
pub const LEGACY_PUBLISHER: &str = "CN=Development";

/// The once-only record, next to `app-settings.json` in the app data folder (never the install
/// folder).
pub const STATE_FILE_NAME: &str = "legacy-import-state.json";

/// The baud rates the connection screen offers (`app/src/lib/baudRates.ts`).
const BAUD_RATES: [i32; 6] = [9_600, 14_400, 19_200, 38_400, 57_600, 115_200];

/// Longest text value taken over (port, store/PC names and ids). Longer is treated as invalid.
const MAX_TEXT_LEN: usize = 200;

/// Longest text shown for a value in the preview.
const MAX_DISPLAY_LEN: usize = 80;

// ── discovery ──────────────────────────────────────────────────────────

/// The legacy folder chosen for the import.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LegacySource {
    /// `…\LocalState` (MSIX) or `%LOCALAPPDATA%\AnimatronicsControlCenter` (unpackaged).
    pub root: PathBuf,
    /// `Settings\settings.dat` exists for this package: the pre-JSON store, which is not read.
    pub has_settings_dat: bool,
    /// How many legacy folders had a settings file. More than one: the most recently written
    /// one was chosen.
    pub candidates: usize,
}

impl LegacySource {
    /// `app-settings.json` in [`LegacySource::root`].
    pub fn app_settings_file(&self) -> PathBuf {
        self.root.join(APP_SETTINGS_FILE_NAME)
    }

    /// `backend-settings.json` in [`LegacySource::root`].
    pub fn backend_settings_file(&self) -> PathBuf {
        self.root.join(BACKEND_SETTINGS_FILE_NAME)
    }
}

/// What [`discover`] found.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Discovery {
    /// At least one legacy settings file.
    Found(LegacySource),
    /// Only the old `settings.dat` hive, which is not read: nothing to import.
    OldFormatOnly,
    /// No legacy data at all.
    NothingFound,
}

/// One folder the legacy app may have written to.
struct Candidate {
    root: PathBuf,
    settings_dat: Option<PathBuf>,
}

/// Looks for the legacy settings under `local_app_data` (`%LOCALAPPDATA%`): every
/// `Packages\AnimatronicsControlCenter_*\LocalState` and `AnimatronicsControlCenter`. Of the
/// folders holding `app-settings.json` or `backend-settings.json`, the one with the most recently
/// modified file wins (ties: the last in name order, so the result does not depend on directory
/// enumeration order).
pub fn discover(local_app_data: &Path) -> Discovery {
    let candidates = candidates_in(local_app_data);
    let mut with_files: Vec<(SystemTime, &Candidate)> = candidates
        .iter()
        .filter_map(|candidate| newest_settings_file(&candidate.root).map(|at| (at, candidate)))
        .collect();
    let count = with_files.len();
    with_files.sort_by_key(|(at, _)| *at);

    match with_files.pop() {
        Some((_, chosen)) => Discovery::Found(LegacySource {
            root: chosen.root.clone(),
            has_settings_dat: chosen.settings_dat.as_deref().is_some_and(Path::is_file),
            candidates: count,
        }),
        None if candidates
            .iter()
            .any(|candidate| candidate.settings_dat.as_deref().is_some_and(Path::is_file)) =>
        {
            Discovery::OldFormatOnly
        }
        None => Discovery::NothingFound,
    }
}

fn candidates_in(local_app_data: &Path) -> Vec<Candidate> {
    let packages = local_app_data.join("Packages");
    let prefix = format!("{MSIX_PACKAGE_IDENTITY_NAME}_");
    let mut names: Vec<String> = fs::read_dir(&packages)
        .map(|entries| {
            entries
                .filter_map(Result::ok)
                .filter_map(|entry| entry.file_name().into_string().ok())
                .filter(|name| name.starts_with(&prefix))
                .collect()
        })
        .unwrap_or_default();
    names.sort();

    let mut candidates: Vec<Candidate> = names
        .into_iter()
        .map(|name| {
            let package = packages.join(name);
            Candidate {
                root: package.join("LocalState"),
                settings_dat: Some(package.join("Settings").join("settings.dat")),
            }
        })
        .collect();
    candidates.push(Candidate {
        root: local_app_data.join(UNPACKAGED_DIRECTORY_NAME),
        settings_dat: None,
    });
    candidates
}

/// The modification time of the newer of the two settings files in `root`, if either exists.
fn newest_settings_file(root: &Path) -> Option<SystemTime> {
    [APP_SETTINGS_FILE_NAME, BACKEND_SETTINGS_FILE_NAME]
        .iter()
        .map(|name| root.join(name))
        .filter(|path| path.is_file())
        .map(|path| {
            fs::metadata(&path)
                .and_then(|meta| meta.modified())
                .unwrap_or(SystemTime::UNIX_EPOCH)
        })
        .max()
}

// ── parsing ────────────────────────────────────────────────────────────

/// One legacy file as read.
#[derive(Clone, PartialEq)]
pub enum LegacyFile {
    /// Not there.
    Absent,
    /// There, but not readable or not a JSON object.
    Unreadable,
    /// Its top-level members, names folded to ASCII lower case (the legacy reader is
    /// case-insensitive).
    Parsed(Map<String, Value>),
}

/// Never prints values: `backend-settings.json` can hold the bearer token.
impl fmt::Debug for LegacyFile {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Absent => f.write_str("Absent"),
            Self::Unreadable => f.write_str("Unreadable"),
            Self::Parsed(map) => write!(f, "Parsed({} members)", map.len()),
        }
    }
}

/// Both legacy files.
#[derive(Debug, Clone, PartialEq)]
pub struct LegacyData {
    /// `app-settings.json`.
    pub app: LegacyFile,
    /// `backend-settings.json`.
    pub backend: LegacyFile,
    /// See [`LegacySource::has_settings_dat`].
    pub has_settings_dat: bool,
}

/// Reads both files of `source`.
pub fn read_legacy(source: &LegacySource) -> LegacyData {
    LegacyData {
        app: read_legacy_file(&source.app_settings_file()),
        backend: read_legacy_file(&source.backend_settings_file()),
        has_settings_dat: source.has_settings_dat,
    }
}

/// Reads one legacy JSON file. A UTF-8 BOM is skipped (CRLF needs nothing: it is JSON whitespace).
pub fn read_legacy_file(path: &Path) -> LegacyFile {
    match fs::read(path) {
        Ok(bytes) => parse_legacy_json(&bytes),
        Err(error) if error.kind() == io::ErrorKind::NotFound => LegacyFile::Absent,
        Err(_) => LegacyFile::Unreadable,
    }
}

/// [`read_legacy_file`] for bytes already in memory.
pub fn parse_legacy_json(bytes: &[u8]) -> LegacyFile {
    let bytes = bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(bytes);
    match serde_json::from_slice::<Value>(bytes) {
        Ok(Value::Object(map)) => LegacyFile::Parsed(
            map.into_iter()
                .map(|(key, value)| (key.to_ascii_lowercase(), value))
                .collect(),
        ),
        _ => LegacyFile::Unreadable,
    }
}

// ── values ─────────────────────────────────────────────────────────────

/// A secret value (the bearer token). Never printed: `Debug` is a mask, and there is no
/// `Display`, `Serialize` or accessor outside this crate.
#[derive(Clone, PartialEq, Eq)]
pub struct Secret(String);

impl fmt::Debug for Secret {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("Secret(••••)")
    }
}

/// A legacy value, validated and normalised to the new app's form.
#[derive(Debug, Clone, PartialEq)]
pub enum LegacyValue {
    /// A text setting.
    Text(String),
    /// An on/off setting.
    Bool(bool),
    /// Seconds, rounded to 0.1.
    Seconds(f64),
    /// A whole number.
    Integer(i32),
    /// `(start, end)`, normalised (`start <= end`).
    ScanRange(i32, i32),
    /// Local device id → backend object id.
    Mappings(BTreeMap<i32, String>),
    /// The cached server object catalog.
    Objects(Vec<BackendServerObjectMappingSource>),
    /// The bearer token.
    Secret(Secret),
    /// A value that was in the file but is not valid; the text is for the preview only (never
    /// for a secret field).
    Raw(String),
}

/// What the preview shows for a value. Carries no secret: [`ValueDisplay::secret`] only says one
/// is there.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ValueDisplay {
    /// Text to show as is.
    pub text: Option<String>,
    /// An on/off value (the UI words it).
    pub flag: Option<bool>,
    /// A number of entries (mappings, server objects).
    pub count: Option<u32>,
    /// A secret is there; show a mask.
    pub secret: bool,
}

impl LegacyValue {
    /// The preview form of this value.
    pub fn display(&self) -> ValueDisplay {
        let text = |value: String| ValueDisplay {
            text: Some(truncate(value)),
            ..ValueDisplay::default()
        };
        let count = |n: usize| ValueDisplay {
            count: Some(u32::try_from(n).unwrap_or(u32::MAX)),
            ..ValueDisplay::default()
        };
        match self {
            Self::Text(value) | Self::Raw(value) => text(value.clone()),
            Self::Bool(value) => ValueDisplay {
                flag: Some(*value),
                ..ValueDisplay::default()
            },
            Self::Seconds(value) => text(format!("{value}")),
            Self::Integer(value) => text(value.to_string()),
            Self::ScanRange(start, end) => text(format!("{start}–{end}")),
            Self::Mappings(map) => count(map.len()),
            Self::Objects(objects) => count(objects.len()),
            Self::Secret(secret) => ValueDisplay {
                secret: !secret.0.is_empty(),
                ..ValueDisplay::default()
            },
        }
    }
}

fn truncate(value: String) -> String {
    if value.chars().count() <= MAX_DISPLAY_LEN {
        return value;
    }
    let mut cut: String = value.chars().take(MAX_DISPLAY_LEN).collect();
    cut.push('…');
    cut
}

// ── the plan ───────────────────────────────────────────────────────────

/// One row of the import: a legacy setting and where it would go.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LegacyField {
    /// `lastComPort` → `AppSettings::last_com_port`.
    ComPort,
    /// `lastBaudRate` → `AppSettings::last_baud_rate`.
    BaudRate,
    /// `theme` → `AppSettings::theme`.
    Theme,
    /// `isVirtualModeEnabled` → `AppSettings::is_virtual_mode_enabled`.
    VirtualMode,
    /// `isLastPortAutoConnectEnabled` → `AppSettings::is_last_port_auto_connect_enabled`.
    AutoConnect,
    /// `language` → `AppSettings::language`.
    Language,
    /// `responseTimeoutSeconds` → `AppSettings::response_timeout_seconds`.
    ResponseTimeout,
    /// `isPeriodicPingEnabled` → `AppSettings::is_periodic_ping_enabled`.
    PeriodicPing,
    /// `pingIntervalSeconds` → `AppSettings::ping_interval_seconds`.
    PingInterval,
    /// `pingCountryCode` → `AppSettings::ping_country_code`.
    PingCountry,
    /// `pingTimeZoneId` → `AppSettings::ping_time_zone_id` (derived from country + offset when
    /// the file predates it, as the legacy loader did).
    PingTimeZone,
    /// `pingUtcOffsetMinutes` — not imported: the time zone covers it.
    PingUtcOffset,
    /// `scanStartId` + `scanEndId` → `AppSettings::scan_start_id` / `scan_end_id`.
    ScanRange,
    /// `isBackendSyncEnabled` → `BackendSettings::is_sync_enabled`.
    BackendSync,
    /// `backendBaseUrl` → `BackendSettings::base_url`.
    BaseUrl,
    /// `backendBearerToken` → `BackendSettings::bearer_token` (secret).
    BearerToken,
    /// The X-API-Key in the legacy `PasswordVault` — never read.
    ApiKey,
    /// `backendStoreId` → `BackendSettings::store_id`.
    StoreId,
    /// `backendStoreName` → `BackendSettings::store_name`.
    StoreName,
    /// `backendStoreCountryCode` → `BackendSettings::store_country_code`.
    StoreCountry,
    /// `backendPcId` → `BackendSettings::pc_id`.
    PcId,
    /// `backendPcName` → `BackendSettings::pc_name`.
    PcName,
    /// `backendSoftwareVersion` — not imported: the build version is reported now.
    SoftwareVersion,
    /// `backendDeviceObjectMappings` → `BackendSettings::device_object_mappings`.
    DeviceObjectMappings,
    /// `backendServerObjects` → `BackendSettings::server_objects`.
    ServerObjects,
    /// `backendSyncIntervalSeconds` → `BackendSettings::sync_interval_seconds`.
    SyncInterval,
}

impl LegacyField {
    /// Every row, in preview order.
    pub const ALL: [Self; 26] = [
        Self::ComPort,
        Self::BaudRate,
        Self::Theme,
        Self::VirtualMode,
        Self::AutoConnect,
        Self::Language,
        Self::ResponseTimeout,
        Self::PeriodicPing,
        Self::PingInterval,
        Self::PingCountry,
        Self::PingTimeZone,
        Self::PingUtcOffset,
        Self::ScanRange,
        Self::BackendSync,
        Self::BaseUrl,
        Self::BearerToken,
        Self::ApiKey,
        Self::StoreId,
        Self::StoreName,
        Self::StoreCountry,
        Self::PcId,
        Self::PcName,
        Self::SoftwareVersion,
        Self::DeviceObjectMappings,
        Self::ServerObjects,
        Self::SyncInterval,
    ];

    /// The stable id the UI keys its label on (`LegacyImport_Field_<id>`).
    pub fn id(self) -> &'static str {
        match self {
            Self::ComPort => "comPort",
            Self::BaudRate => "baudRate",
            Self::Theme => "theme",
            Self::VirtualMode => "virtualMode",
            Self::AutoConnect => "autoConnect",
            Self::Language => "language",
            Self::ResponseTimeout => "responseTimeout",
            Self::PeriodicPing => "periodicPing",
            Self::PingInterval => "pingInterval",
            Self::PingCountry => "pingCountry",
            Self::PingTimeZone => "pingTimeZone",
            Self::PingUtcOffset => "pingUtcOffset",
            Self::ScanRange => "scanRange",
            Self::BackendSync => "backendSync",
            Self::BaseUrl => "baseUrl",
            Self::BearerToken => "bearerToken",
            Self::ApiKey => "apiKey",
            Self::StoreId => "storeId",
            Self::StoreName => "storeName",
            Self::StoreCountry => "storeCountry",
            Self::PcId => "pcId",
            Self::PcName => "pcName",
            Self::SoftwareVersion => "softwareVersion",
            Self::DeviceObjectMappings => "deviceObjectMappings",
            Self::ServerObjects => "serverObjects",
            Self::SyncInterval => "syncInterval",
        }
    }

    /// Which legacy file the row comes from; `None` for the API key (credential vault).
    fn file(self) -> Option<SourceFile> {
        match self {
            Self::ComPort
            | Self::BaudRate
            | Self::Theme
            | Self::VirtualMode
            | Self::AutoConnect
            | Self::Language
            | Self::ResponseTimeout
            | Self::PeriodicPing
            | Self::PingInterval
            | Self::PingCountry
            | Self::PingTimeZone
            | Self::PingUtcOffset
            | Self::ScanRange => Some(SourceFile::App),
            Self::ApiKey => None,
            _ => Some(SourceFile::Backend),
        }
    }

    /// Whether the value is a secret (never displayed).
    pub fn is_secret(self) -> bool {
        matches!(self, Self::BearerToken | Self::ApiKey)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum SourceFile {
    App,
    Backend,
}

/// Why a row is not imported.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SkipReason {
    /// The legacy file has no value for it.
    Missing,
    /// The legacy value is out of range or malformed.
    Invalid,
    /// The legacy value is the legacy app's own default, i.e. never chosen there.
    LegacyDefault,
    /// The new app has no equivalent setting.
    NoEquivalent,
    /// Kept in the legacy app's credential vault, which is not read: re-enter it.
    SecretStore,
    /// The legacy file could not be read.
    UnreadableFile,
    /// Only the old `settings.dat` format holds it, which is not read.
    OldFormat,
}

impl SkipReason {
    /// The stable id the UI keys its text on.
    pub fn id(self) -> &'static str {
        match self {
            Self::Missing => "missing",
            Self::Invalid => "invalid",
            Self::LegacyDefault => "legacyDefault",
            Self::NoEquivalent => "noEquivalent",
            Self::SecretStore => "secretStore",
            Self::UnreadableFile => "unreadableFile",
            Self::OldFormat => "oldFormat",
        }
    }
}

/// What happens to a row.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PlanAction {
    /// The legacy value replaces the new app's default.
    Import,
    /// The new app already has a different value the user set: kept.
    Keep,
    /// Both apps already hold the same value.
    Same,
    /// Not imported.
    Skip(SkipReason),
}

impl PlanAction {
    /// `import` / `keep` / `same` / `skip`.
    pub fn id(self) -> &'static str {
        match self {
            Self::Import => "import",
            Self::Keep => "keep",
            Self::Same => "same",
            Self::Skip(_) => "skip",
        }
    }

    /// The skip reason, if this is a skip.
    pub fn reason(self) -> Option<SkipReason> {
        match self {
            Self::Skip(reason) => Some(reason),
            _ => None,
        }
    }
}

/// One row of an [`ImportPlan`].
#[derive(Debug, Clone, PartialEq)]
pub struct PlanEntry {
    /// The setting.
    pub field: LegacyField,
    /// The legacy value (validated for `Import`/`Keep`/`Same`, [`LegacyValue::Raw`] for an
    /// invalid one), `None` when there is nothing to show.
    pub value: Option<LegacyValue>,
    /// What happens to it.
    pub action: PlanAction,
}

impl PlanEntry {
    /// The preview form of [`PlanEntry::value`].
    pub fn display(&self) -> ValueDisplay {
        self.value
            .as_ref()
            .map(LegacyValue::display)
            .unwrap_or_default()
    }
}

/// Every row of an import, in [`LegacyField::ALL`] order.
#[derive(Debug, Clone, PartialEq)]
pub struct ImportPlan {
    /// The rows.
    pub entries: Vec<PlanEntry>,
}

/// Row counts of a plan, for the summary.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct PlanCounts {
    /// Rows imported.
    pub imported: u32,
    /// Rows where the current value was kept.
    pub kept: u32,
    /// Rows already the same.
    pub same: u32,
    /// Rows skipped.
    pub skipped: u32,
}

impl ImportPlan {
    /// The row counts.
    pub fn counts(&self) -> PlanCounts {
        let mut counts = PlanCounts::default();
        for entry in &self.entries {
            match entry.action {
                PlanAction::Import => counts.imported += 1,
                PlanAction::Keep => counts.kept += 1,
                PlanAction::Same => counts.same += 1,
                PlanAction::Skip(_) => counts.skipped += 1,
            }
        }
        counts
    }

    /// The skipped rows.
    pub fn skipped(&self) -> impl Iterator<Item = &PlanEntry> {
        self.entries
            .iter()
            .filter(|entry| matches!(entry.action, PlanAction::Skip(_)))
    }

    /// Whether `field` is imported.
    pub fn imports(&self, field: LegacyField) -> bool {
        self.entries
            .iter()
            .any(|entry| entry.field == field && entry.action == PlanAction::Import)
    }

    /// Whether any `app-settings.json` value is imported.
    pub fn touches_app(&self) -> bool {
        self.imported(SourceFile::App).next().is_some()
    }

    /// Whether any `backend-settings.json` value is imported.
    pub fn touches_backend(&self) -> bool {
        self.imported(SourceFile::Backend).next().is_some()
    }

    fn imported(&self, file: SourceFile) -> impl Iterator<Item = (LegacyField, &LegacyValue)> {
        self.entries
            .iter()
            .filter_map(move |entry| match (&entry.action, &entry.value) {
                (PlanAction::Import, Some(value)) if entry.field.file() == Some(file) => {
                    Some((entry.field, value))
                }
                _ => None,
            })
    }
}

/// A legacy value after validation.
enum Parsed<T> {
    Missing,
    Invalid(String),
    Valid(T),
}

/// The overwrite rule. `current == new_default` is the "never set" signal (there is no other).
fn decide<T: PartialEq>(
    legacy: &T,
    current: &T,
    new_default: &T,
    legacy_default: &T,
) -> PlanAction {
    if legacy == current {
        PlanAction::Same
    } else if current != new_default {
        PlanAction::Keep
    } else if legacy == legacy_default {
        PlanAction::Skip(SkipReason::LegacyDefault)
    } else {
        PlanAction::Import
    }
}

/// The legacy app's property initialisers (`SettingsService.cs`, WinUI 1.1.17) — where they differ
/// from the new defaults, a legacy value equal to them was never chosen there.
fn legacy_app_defaults() -> AppSettings {
    AppSettings {
        is_last_port_auto_connect_enabled: false,
        ..AppSettings::default()
    }
}

/// Builds the plan: every legacy value validated, then put through the overwrite rule against
/// `app` / `backend` (the current settings). `has_api_key`: this app already has an X-API-Key.
pub fn build_plan(
    legacy: &LegacyData,
    app: &AppSettings,
    backend: &BackendSettings,
    has_api_key: bool,
) -> ImportPlan {
    let new_app = AppSettings::default();
    let old_app = legacy_app_defaults();
    let new_backend = BackendSettings::default();
    // The legacy backend defaults are the same values (`BackendSettings::default` ports them).
    let old_backend = BackendSettings::default();

    let entries = LegacyField::ALL
        .iter()
        .map(|&field| {
            let map = match field.file() {
                None => {
                    let action = if has_api_key {
                        PlanAction::Keep
                    } else {
                        PlanAction::Skip(SkipReason::SecretStore)
                    };
                    return PlanEntry {
                        field,
                        value: None,
                        action,
                    };
                }
                Some(file) => {
                    let source = match file {
                        SourceFile::App => &legacy.app,
                        SourceFile::Backend => &legacy.backend,
                    };
                    match source {
                        LegacyFile::Parsed(map) => map,
                        LegacyFile::Unreadable => {
                            return skip(field, SkipReason::UnreadableFile);
                        }
                        LegacyFile::Absent
                            if file == SourceFile::App && legacy.has_settings_dat =>
                        {
                            return skip(field, SkipReason::OldFormat);
                        }
                        LegacyFile::Absent => return skip(field, SkipReason::Missing),
                    }
                }
            };
            plan_field(
                field,
                map,
                app,
                backend,
                (&new_app, &old_app),
                (&new_backend, &old_backend),
            )
        })
        .collect();

    ImportPlan { entries }
}

fn skip(field: LegacyField, reason: SkipReason) -> PlanEntry {
    PlanEntry {
        field,
        value: None,
        action: PlanAction::Skip(reason),
    }
}

/// One row: parse, validate, then [`decide`].
fn plan_field(
    field: LegacyField,
    map: &Map<String, Value>,
    app: &AppSettings,
    backend: &BackendSettings,
    (new_app, old_app): (&AppSettings, &AppSettings),
    (new_backend, old_backend): (&BackendSettings, &BackendSettings),
) -> PlanEntry {
    use LegacyField as F;

    // `row(parsed, |settings| -> current value, wrap)` for the simple one-field rows.
    macro_rules! row {
        ($parsed:expr, $settings:ident, $new:expr, $old:expr, $get:expr, $wrap:expr) => {{
            match $parsed {
                Parsed::Missing => skip(field, SkipReason::Missing),
                Parsed::Invalid(raw) => invalid(field, raw),
                Parsed::Valid(value) => {
                    let get = $get;
                    let action = decide(&value, &get($settings), &get($new), &get($old));
                    PlanEntry {
                        field,
                        value: Some($wrap(value)),
                        action,
                    }
                }
            }
        }};
    }

    match field {
        F::ComPort => row!(
            text(map, "lastcomport", |port| !port.trim().is_empty())
                .map(|port| port.trim().to_owned()),
            app,
            new_app,
            old_app,
            |s: &AppSettings| s.last_com_port.clone(),
            LegacyValue::Text
        ),
        F::BaudRate => row!(
            // `0` is how the legacy loader reads "not set" (it falls back to 115200).
            match integer(map, "lastbaudrate") {
                Parsed::Valid(0) => Parsed::Missing,
                Parsed::Valid(rate) if !BAUD_RATES.contains(&rate) =>
                    Parsed::Invalid(rate.to_string()),
                other => other,
            },
            app,
            new_app,
            old_app,
            |s: &AppSettings| s.last_baud_rate,
            LegacyValue::Integer
        ),
        F::Theme => row!(
            text(map, "theme", |_| true).and_then(|theme| {
                [THEME_DEFAULT, THEME_LIGHT, THEME_DARK]
                    .into_iter()
                    .find(|known| known.eq_ignore_ascii_case(theme.trim()))
                    .map(str::to_owned)
                    .ok_or(theme)
            }),
            app,
            new_app,
            old_app,
            |s: &AppSettings| s.theme.clone(),
            LegacyValue::Text
        ),
        F::VirtualMode => row!(
            boolean(map, "isvirtualmodeenabled"),
            app,
            new_app,
            old_app,
            |s: &AppSettings| s.is_virtual_mode_enabled,
            LegacyValue::Bool
        ),
        F::AutoConnect => row!(
            boolean(map, "islastportautoconnectenabled"),
            app,
            new_app,
            old_app,
            |s: &AppSettings| s.is_last_port_auto_connect_enabled,
            LegacyValue::Bool
        ),
        F::Language => row!(
            text(map, "language", |_| true).and_then(|language| {
                normalize_language(&language)
                    .map(str::to_owned)
                    .ok_or(language)
            }),
            app,
            new_app,
            old_app,
            |s: &AppSettings| s.language.clone(),
            LegacyValue::Text
        ),
        F::ResponseTimeout => row!(
            // `0` reads as "not set" in the legacy loader.
            seconds(map, "responsetimeoutseconds", |value| value == 0.0),
            app,
            new_app,
            old_app,
            |s: &AppSettings| s.response_timeout_seconds,
            LegacyValue::Seconds
        ),
        F::PeriodicPing => row!(
            boolean(map, "isperiodicpingenabled"),
            app,
            new_app,
            old_app,
            |s: &AppSettings| s.is_periodic_ping_enabled,
            LegacyValue::Bool
        ),
        F::PingInterval => row!(
            // Below 0.1 reads as "not set" in the legacy loader.
            seconds(map, "pingintervalseconds", |value| value < 0.1),
            app,
            new_app,
            old_app,
            |s: &AppSettings| s.ping_interval_seconds,
            LegacyValue::Seconds
        ),
        F::PingCountry => row!(
            ping_country(map),
            app,
            new_app,
            old_app,
            |s: &AppSettings| s.ping_country_code.clone(),
            LegacyValue::Text
        ),
        F::PingTimeZone => row!(
            ping_time_zone(map),
            app,
            new_app,
            old_app,
            |s: &AppSettings| s.ping_time_zone_id.clone(),
            LegacyValue::Text
        ),
        F::PingUtcOffset => no_equivalent(field, map.get("pingutcoffsetminutes")),
        F::ScanRange => match scan_range(map) {
            Parsed::Missing => skip(field, SkipReason::Missing),
            Parsed::Invalid(raw) => invalid(field, raw),
            Parsed::Valid(range) => {
                let action = decide(
                    &range,
                    &app.normalized_scan_range(),
                    &new_app.normalized_scan_range(),
                    &old_app.normalized_scan_range(),
                );
                PlanEntry {
                    field,
                    value: Some(LegacyValue::ScanRange(range.0, range.1)),
                    action,
                }
            }
        },
        F::BackendSync => row!(
            boolean(map, "isbackendsyncenabled"),
            backend,
            new_backend,
            old_backend,
            |s: &BackendSettings| s.is_sync_enabled,
            LegacyValue::Bool
        ),
        F::BaseUrl => row!(
            match text(map, "backendbaseurl", |_| true) {
                Parsed::Valid(url) if url.trim().is_empty() => Parsed::Missing,
                Parsed::Valid(url) if is_http_url(url.trim()) =>
                    Parsed::Valid(url.trim().to_owned()),
                Parsed::Valid(url) => Parsed::Invalid(url),
                other => other,
            },
            backend,
            new_backend,
            old_backend,
            |s: &BackendSettings| s.base_url.clone(),
            LegacyValue::Text
        ),
        F::BearerToken => match text(map, "backendbearertoken", |_| true) {
            Parsed::Missing => skip(field, SkipReason::Missing),
            // Never echoed, not even when malformed.
            Parsed::Invalid(_) => skip(field, SkipReason::Invalid),
            Parsed::Valid(token) => {
                let token = token.trim().to_owned();
                let action = decide(
                    &token,
                    &backend.bearer_token,
                    &new_backend.bearer_token,
                    &old_backend.bearer_token,
                );
                PlanEntry {
                    field,
                    value: Some(LegacyValue::Secret(Secret(token))),
                    action,
                }
            }
        },
        F::ApiKey => unreachable!("handled by build_plan"),
        F::StoreId => row!(
            text(map, "backendstoreid", |_| true),
            backend,
            new_backend,
            old_backend,
            |s: &BackendSettings| s.store_id.clone(),
            LegacyValue::Text
        ),
        F::StoreName => row!(
            text(map, "backendstorename", |_| true),
            backend,
            new_backend,
            old_backend,
            |s: &BackendSettings| s.store_name.clone(),
            LegacyValue::Text
        ),
        F::StoreCountry => row!(
            match text(map, "backendstorecountrycode", |_| true) {
                Parsed::Valid(code) if code.trim().is_empty() => Parsed::Valid(String::new()),
                Parsed::Valid(code) => match country::parse_country_code(&code) {
                    Ok(canonical) => Parsed::Valid(canonical.to_owned()),
                    Err(_) => Parsed::Invalid(code),
                },
                other => other,
            },
            backend,
            new_backend,
            old_backend,
            |s: &BackendSettings| s.store_country_code.clone(),
            LegacyValue::Text
        ),
        F::PcId => row!(
            text(map, "backendpcid", |_| true),
            backend,
            new_backend,
            old_backend,
            |s: &BackendSettings| s.pc_id.clone(),
            LegacyValue::Text
        ),
        F::PcName => row!(
            text(map, "backendpcname", |_| true),
            backend,
            new_backend,
            old_backend,
            |s: &BackendSettings| s.pc_name.clone(),
            LegacyValue::Text
        ),
        F::SoftwareVersion => no_equivalent(field, map.get("backendsoftwareversion")),
        F::DeviceObjectMappings => row!(
            mappings(map),
            backend,
            new_backend,
            old_backend,
            |s: &BackendSettings| s.device_object_mappings.clone(),
            LegacyValue::Mappings
        ),
        F::ServerObjects => row!(
            server_objects(map),
            backend,
            new_backend,
            old_backend,
            |s: &BackendSettings| s.server_objects.clone(),
            LegacyValue::Objects
        ),
        F::SyncInterval => row!(
            match integer(map, "backendsyncintervalseconds") {
                Parsed::Valid(seconds) if !(1..=3600).contains(&seconds) =>
                    Parsed::Invalid(seconds.to_string()),
                other => other,
            },
            backend,
            new_backend,
            old_backend,
            |s: &BackendSettings| s.sync_interval_seconds,
            LegacyValue::Integer
        ),
    }
}

fn invalid(field: LegacyField, raw: String) -> PlanEntry {
    PlanEntry {
        field,
        value: (!field.is_secret()).then_some(LegacyValue::Raw(raw)),
        action: PlanAction::Skip(SkipReason::Invalid),
    }
}

fn no_equivalent(field: LegacyField, value: Option<&Value>) -> PlanEntry {
    PlanEntry {
        field,
        value: value
            .filter(|value| !value.is_null())
            .map(|value| LegacyValue::Raw(raw_text(value))),
        action: PlanAction::Skip(SkipReason::NoEquivalent),
    }
}

impl<T> Parsed<T> {
    fn map<U>(self, f: impl FnOnce(T) -> U) -> Parsed<U> {
        match self {
            Self::Missing => Parsed::Missing,
            Self::Invalid(raw) => Parsed::Invalid(raw),
            Self::Valid(value) => Parsed::Valid(f(value)),
        }
    }

    /// `Err(raw)` turns a valid value invalid.
    fn and_then<U>(self, f: impl FnOnce(T) -> Result<U, String>) -> Parsed<U> {
        match self {
            Self::Missing => Parsed::Missing,
            Self::Invalid(raw) => Parsed::Invalid(raw),
            Self::Valid(value) => match f(value) {
                Ok(value) => Parsed::Valid(value),
                Err(raw) => Parsed::Invalid(raw),
            },
        }
    }
}

/// A JSON value as preview text (strings without quotes).
fn raw_text(value: &Value) -> String {
    match value {
        Value::String(text) => text.clone(),
        other => other.to_string(),
    }
}

/// `key` (already lower case) as a string; `null` or absent is missing. Strings longer than
/// [`MAX_TEXT_LEN`] or containing control characters, or failing `valid`, are invalid.
fn text(map: &Map<String, Value>, key: &str, valid: impl Fn(&str) -> bool) -> Parsed<String> {
    match map.get(key) {
        None | Some(Value::Null) => Parsed::Missing,
        Some(Value::String(value))
            if value.chars().count() <= MAX_TEXT_LEN
                && !value.chars().any(char::is_control)
                && valid(value) =>
        {
            Parsed::Valid(value.clone())
        }
        Some(other) => Parsed::Invalid(raw_text(other)),
    }
}

fn boolean(map: &Map<String, Value>, key: &str) -> Parsed<bool> {
    match map.get(key) {
        None | Some(Value::Null) => Parsed::Missing,
        Some(Value::Bool(value)) => Parsed::Valid(*value),
        Some(other) => Parsed::Invalid(raw_text(other)),
    }
}

fn integer(map: &Map<String, Value>, key: &str) -> Parsed<i32> {
    match map.get(key) {
        None | Some(Value::Null) => Parsed::Missing,
        Some(Value::Number(number)) => match number.as_i64().and_then(|n| i32::try_from(n).ok()) {
            Some(value) => Parsed::Valid(value),
            None => Parsed::Invalid(number.to_string()),
        },
        Some(other) => Parsed::Invalid(raw_text(other)),
    }
}

/// Seconds rounded to 0.1 and within the new app's 0.1–60 s range; `unset` is the legacy
/// loader's "fall back to the default" test.
fn seconds(map: &Map<String, Value>, key: &str, unset: impl Fn(f64) -> bool) -> Parsed<f64> {
    match map.get(key) {
        None | Some(Value::Null) => Parsed::Missing,
        Some(Value::Number(number)) => match number.as_f64() {
            Some(value) if unset(value) => Parsed::Missing,
            Some(value) => {
                let rounded = (value * 10.0).round() / 10.0;
                if (0.1..=60.0).contains(&rounded) {
                    Parsed::Valid(rounded)
                } else {
                    Parsed::Invalid(number.to_string())
                }
            }
            None => Parsed::Invalid(number.to_string()),
        },
        Some(other) => Parsed::Invalid(raw_text(other)),
    }
}

/// `ko-KR` / `en-US` / `zh-CN` (any case, or the bare language) → the locale `app-settings.json`
/// stores.
fn normalize_language(language: &str) -> Option<&'static str> {
    let primary = language.trim().split(['-', '_']).next().unwrap_or_default();
    match primary.to_ascii_lowercase().as_str() {
        "ko" => Some("ko-KR"),
        "en" => Some("en-US"),
        "zh" => Some("zh-CN"),
        _ => None,
    }
}

fn ping_country(map: &Map<String, Value>) -> Parsed<String> {
    text(map, "pingcountrycode", |_| true).and_then(|code| {
        country::parse_country_code(&code)
            .map(str::to_owned)
            .map_err(|_| code)
    })
}

/// `pingTimeZoneId` when present (any IANA zone, canonical spelling); otherwise the legacy
/// loader's migration from country code + fixed offset.
fn ping_time_zone(map: &Map<String, Value>) -> Parsed<String> {
    match text(map, "pingtimezoneid", |_| true) {
        Parsed::Valid(id) if !id.trim().is_empty() => {
            let resolved = timezone::resolve_time_zone(Some(&id)).name();
            if resolved.eq_ignore_ascii_case(id.trim()) {
                Parsed::Valid(resolved.to_owned())
            } else {
                Parsed::Invalid(id)
            }
        }
        Parsed::Invalid(raw) => Parsed::Invalid(raw),
        _ => match (ping_country(map), integer(map, "pingutcoffsetminutes")) {
            (Parsed::Valid(country), Parsed::Valid(offset)) => Parsed::Valid(
                timezone::find_by_legacy_offset_or_default(&country, offset)
                    .time_zone_id
                    .to_owned(),
            ),
            _ => Parsed::Missing,
        },
    }
}

/// `scanStartId` + `scanEndId`, each 1–254 (`0` falls back to 1 / 10 as in the legacy loader),
/// swapped into order.
fn scan_range(map: &Map<String, Value>) -> Parsed<(i32, i32)> {
    let id = |key: &str, fallback: i32| match integer(map, key) {
        Parsed::Valid(0) => Parsed::Valid(fallback),
        Parsed::Valid(id) if !(MIN_SCAN_ID..=MAX_SCAN_ID).contains(&id) => {
            Parsed::Invalid(id.to_string())
        }
        other => other,
    };
    match (id("scanstartid", 1), id("scanendid", 10)) {
        (Parsed::Valid(start), Parsed::Valid(end)) => {
            Parsed::Valid((start.min(end), start.max(end)))
        }
        (Parsed::Invalid(raw), _) | (_, Parsed::Invalid(raw)) => Parsed::Invalid(raw),
        _ => Parsed::Missing,
    }
}

/// `{"1": "object-id", …}`: every key a unicast device id (1–254), every value a non-blank id.
fn mappings(map: &Map<String, Value>) -> Parsed<BTreeMap<i32, String>> {
    let Some(value) = map
        .get("backenddeviceobjectmappings")
        .filter(|v| !v.is_null())
    else {
        return Parsed::Missing;
    };
    let Value::Object(entries) = value else {
        return Parsed::Invalid(raw_text(value));
    };
    let mut out = BTreeMap::new();
    for (key, object_id) in entries {
        let device_id = key
            .trim()
            .parse::<i32>()
            .ok()
            .filter(|id| (1..=254).contains(id));
        match (device_id, object_id) {
            (Some(device_id), Value::String(object_id))
                if !object_id.trim().is_empty() && object_id.chars().count() <= MAX_TEXT_LEN =>
            {
                out.insert(device_id, object_id.clone());
            }
            _ => return Parsed::Invalid(entries.len().to_string()),
        }
    }
    Parsed::Valid(out)
}

/// `[{"objectId": "…", "objectName": "…"|null}, …]`, names matched case-insensitively.
fn server_objects(map: &Map<String, Value>) -> Parsed<Vec<BackendServerObjectMappingSource>> {
    let Some(value) = map.get("backendserverobjects").filter(|v| !v.is_null()) else {
        return Parsed::Missing;
    };
    let Value::Array(items) = value else {
        return Parsed::Invalid(raw_text(value));
    };
    let mut out = Vec::with_capacity(items.len());
    for item in items {
        let Value::Object(object) = item else {
            return Parsed::Invalid(items.len().to_string());
        };
        let member = |name: &str| {
            object
                .iter()
                .find(|(key, _)| key.eq_ignore_ascii_case(name))
                .map(|(_, value)| value)
        };
        let object_id = match member("objectId") {
            Some(Value::String(id))
                if !id.trim().is_empty() && id.chars().count() <= MAX_TEXT_LEN =>
            {
                id.clone()
            }
            _ => return Parsed::Invalid(items.len().to_string()),
        };
        let object_name = match member("objectName") {
            None | Some(Value::Null) => None,
            Some(Value::String(name)) => Some(name.clone()),
            Some(_) => return Parsed::Invalid(items.len().to_string()),
        };
        out.push(BackendServerObjectMappingSource::new(
            object_id,
            object_name,
        ));
    }
    Parsed::Valid(out)
}

/// `http://` or `https://` (any case) followed by a host, no whitespace. The new app accepts both
/// schemes (`ServerWizard/constants.ts`).
fn is_http_url(url: &str) -> bool {
    let lower = url.to_ascii_lowercase();
    let Some(rest) = lower
        .strip_prefix("https://")
        .or_else(|| lower.strip_prefix("http://"))
    else {
        return false;
    };
    let host = rest.split(['/', '?', '#']).next().unwrap_or_default();
    !host.is_empty() && !url.chars().any(char::is_whitespace)
}

// ── applying ───────────────────────────────────────────────────────────

/// Writes the plan's imported `app-settings.json` values onto `settings`. Returns whether
/// anything was written.
pub fn apply_to_app(plan: &ImportPlan, settings: &mut AppSettings) -> bool {
    let mut changed = false;
    for (field, value) in plan.imported(SourceFile::App) {
        changed = true;
        match (field, value) {
            (LegacyField::ComPort, LegacyValue::Text(v)) => settings.last_com_port = v.clone(),
            (LegacyField::BaudRate, LegacyValue::Integer(v)) => settings.last_baud_rate = *v,
            (LegacyField::Theme, LegacyValue::Text(v)) => settings.theme = v.clone(),
            (LegacyField::VirtualMode, LegacyValue::Bool(v)) => {
                settings.is_virtual_mode_enabled = *v
            }
            (LegacyField::AutoConnect, LegacyValue::Bool(v)) => {
                settings.is_last_port_auto_connect_enabled = *v;
            }
            (LegacyField::Language, LegacyValue::Text(v)) => settings.language = v.clone(),
            (LegacyField::ResponseTimeout, LegacyValue::Seconds(v)) => {
                settings.response_timeout_seconds = *v;
            }
            (LegacyField::PeriodicPing, LegacyValue::Bool(v)) => {
                settings.is_periodic_ping_enabled = *v
            }
            (LegacyField::PingInterval, LegacyValue::Seconds(v)) => {
                settings.ping_interval_seconds = *v
            }
            (LegacyField::PingCountry, LegacyValue::Text(v)) => {
                settings.ping_country_code = v.clone()
            }
            (LegacyField::PingTimeZone, LegacyValue::Text(v)) => {
                settings.ping_time_zone_id = v.clone()
            }
            (LegacyField::ScanRange, LegacyValue::ScanRange(start, end)) => {
                settings.scan_start_id = *start;
                settings.scan_end_id = *end;
            }
            // `plan_field` pairs every field with its own value kind.
            _ => {}
        }
    }
    changed
}

/// Writes the plan's imported `backend-settings.json` values (including the bearer token) onto
/// `settings`. Returns whether anything was written.
pub fn apply_to_backend(plan: &ImportPlan, settings: &mut BackendSettings) -> bool {
    let mut changed = false;
    for (field, value) in plan.imported(SourceFile::Backend) {
        changed = true;
        match (field, value) {
            (LegacyField::BackendSync, LegacyValue::Bool(v)) => settings.is_sync_enabled = *v,
            (LegacyField::BaseUrl, LegacyValue::Text(v)) => settings.base_url = v.clone(),
            (LegacyField::BearerToken, LegacyValue::Secret(v)) => {
                settings.bearer_token = v.0.clone()
            }
            (LegacyField::StoreId, LegacyValue::Text(v)) => settings.store_id = v.clone(),
            (LegacyField::StoreName, LegacyValue::Text(v)) => settings.store_name = v.clone(),
            (LegacyField::StoreCountry, LegacyValue::Text(v)) => {
                settings.store_country_code = v.clone()
            }
            (LegacyField::PcId, LegacyValue::Text(v)) => settings.pc_id = v.clone(),
            (LegacyField::PcName, LegacyValue::Text(v)) => settings.pc_name = v.clone(),
            (LegacyField::DeviceObjectMappings, LegacyValue::Mappings(v)) => {
                settings.device_object_mappings = v.clone();
            }
            (LegacyField::ServerObjects, LegacyValue::Objects(v)) => {
                settings.server_objects = v.clone()
            }
            (LegacyField::SyncInterval, LegacyValue::Integer(v)) => {
                settings.sync_interval_seconds = *v
            }
            // `plan_field` pairs every field with its own value kind.
            _ => {}
        }
    }
    changed
}

// ── the once-only record ───────────────────────────────────────────────

/// The answer to the import question.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ImportAnswer {
    /// Imported.
    Imported,
    /// "가져오지 않기", or the dialog was closed.
    Declined,
    /// No legacy data at the first check: never asked.
    NothingFound,
}

/// The answer to the removal question.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RemovalAnswer {
    /// The legacy package was removed.
    Removed,
    /// "그대로 두기", or the dialog was closed.
    Declined,
    /// Removal failed (the last attempt). Not asked again.
    Failed,
    /// The package was no longer installed when it would have been offered: never asked.
    NotInstalled,
}

/// One question of the record.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(bound(deserialize = "A: Deserialize<'de>"))]
pub struct Question<A> {
    /// The user saw the question.
    #[serde(default)]
    pub asked: bool,
    /// The outcome; `None` while undecided. A decided question is never shown again.
    #[serde(default)]
    pub answer: Option<A>,
    /// When the answer was recorded (RFC 3339, UTC).
    #[serde(default)]
    pub at: Option<String>,
}

impl<A> Default for Question<A> {
    fn default() -> Self {
        Self {
            asked: false,
            answer: None,
            at: None,
        }
    }
}

/// `legacy-import-state.json`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct LegacyImportState {
    /// The import question.
    #[serde(default)]
    pub legacy_import: Question<ImportAnswer>,
    /// The removal question.
    #[serde(default)]
    pub legacy_removal: Question<RemovalAnswer>,
}

impl LegacyImportState {
    /// Reads the record; a missing file is a fresh record. A file that cannot be read or parsed
    /// is also treated as fresh (logged): asking once more beats never asking.
    pub fn load(path: &Path) -> Self {
        match fs::read(path) {
            Ok(bytes) => serde_json::from_slice(&bytes).unwrap_or_else(|error| {
                tracing::warn!(path = %path.display(), error_kind = ?error.classify(), "legacy import: state file unreadable, starting fresh");
                Self::default()
            }),
            Err(error) if error.kind() == io::ErrorKind::NotFound => Self::default(),
            Err(error) => {
                tracing::warn!(path = %path.display(), error_kind = ?error.kind(), "legacy import: state file unreadable, starting fresh");
                Self::default()
            }
        }
    }

    /// Writes the record atomically.
    pub fn save(&self, path: &Path) -> Result<(), SettingsError> {
        write_json_atomic(path, self)
    }
}

/// What the shell shows at startup.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StartupPrompt {
    /// Nothing.
    None,
    /// The import question.
    Import,
    /// The removal offer (after an import, while the package is installed).
    Removal,
}

/// The startup decision, without I/O: `legacy_found` and `package_installed` are only called
/// when needed (`package_installed` returns `None` when it could not be determined — then nothing
/// is shown and nothing is recorded, so the next launch checks again). Returns the prompt and
/// whether `state` changed (and should be saved).
pub fn decide_startup(
    state: &mut LegacyImportState,
    legacy_found: impl FnOnce() -> bool,
    package_installed: impl FnOnce() -> Option<bool>,
    at: &str,
) -> (StartupPrompt, bool) {
    if state.legacy_import.answer.is_none() {
        if legacy_found() {
            return (StartupPrompt::Import, false);
        }
        state.legacy_import = decided(false, ImportAnswer::NothingFound, at);
        return (StartupPrompt::None, true);
    }
    if state.legacy_import.answer == Some(ImportAnswer::Imported)
        && state.legacy_removal.answer.is_none()
    {
        return match package_installed() {
            Some(true) => (StartupPrompt::Removal, false),
            Some(false) => {
                state.legacy_removal = decided(false, RemovalAnswer::NotInstalled, at);
                (StartupPrompt::None, true)
            }
            None => (StartupPrompt::None, false),
        };
    }
    (StartupPrompt::None, false)
}

/// Records the import answer. `Imported` always wins; `Declined` (the button, Esc, or the close
/// button) only fills an undecided question, so it can never undo an import.
pub fn record_import(state: &mut LegacyImportState, answer: ImportAnswer, at: &str) -> bool {
    if answer != ImportAnswer::Imported && state.legacy_import.answer.is_some() {
        return false;
    }
    state.legacy_import = decided(true, answer, at);
    true
}

/// Records the removal answer. `Removed` / `Failed` come from an attempt and always win;
/// `Declined` only fills an undecided question — closing the dialog after a failed attempt keeps
/// `Failed`.
pub fn record_removal(state: &mut LegacyImportState, answer: RemovalAnswer, at: &str) -> bool {
    if matches!(
        answer,
        RemovalAnswer::Declined | RemovalAnswer::NotInstalled
    ) && state.legacy_removal.answer.is_some()
    {
        return false;
    }
    state.legacy_removal = decided(true, answer, at);
    true
}

/// Whether a removal may run: only after an import, and not once removed or declined. A failed
/// attempt may be retried (in the same dialog — it is not offered again at the next launch).
pub fn removal_allowed(state: &LegacyImportState) -> bool {
    state.legacy_import.answer == Some(ImportAnswer::Imported)
        && !matches!(
            state.legacy_removal.answer,
            Some(RemovalAnswer::Removed | RemovalAnswer::Declined)
        )
}

fn decided<A>(asked: bool, answer: A, at: &str) -> Question<A> {
    Question {
        asked,
        answer: Some(answer),
        at: Some(at.to_owned()),
    }
}

/// Now, as the record stores it.
pub fn now_rfc3339() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true)
}

/// What [`startup_status`] found.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StartupStatus {
    /// What to show.
    pub prompt: StartupPrompt,
    /// The legacy folder, when the import question is shown.
    pub source: Option<LegacySource>,
}

/// [`decide_startup`] over the real record at `state_file` and the legacy folders under
/// `local_app_data`, saving the record when it changed. `package_installed` is only called while
/// the removal question is open.
pub fn startup_status(
    state_file: &Path,
    local_app_data: &Path,
    package_installed: impl FnOnce() -> Option<bool>,
    at: &str,
) -> Result<StartupStatus, SettingsError> {
    let mut state = LegacyImportState::load(state_file);
    let mut source = None;
    let (prompt, changed) = decide_startup(
        &mut state,
        || match discover(local_app_data) {
            Discovery::Found(found) => {
                source = Some(found);
                true
            }
            Discovery::OldFormatOnly | Discovery::NothingFound => false,
        },
        package_installed,
        at,
    );
    if changed {
        state.save(state_file)?;
    }
    Ok(StartupStatus { prompt, source })
}

// ── removal ────────────────────────────────────────────────────────────

/// Removing the legacy MSIX package for the current user through `powershell.exe`.
///
/// No `windows` crate: the scripts are plain `Get-AppxPackage` / `Remove-AppxPackage`, filtered on
/// both the identity name and [`LEGACY_PUBLISHER`]. Progress output is silenced (it would arrive
/// as CLIXML on a redirected stderr) and the console encoding is UTF-8, so a localized error
/// message survives. Only [`run`] is Windows-specific.
pub mod removal {
    use std::io;
    use std::path::PathBuf;
    use std::process::Output;

    use super::{LEGACY_PUBLISHER, MSIX_PACKAGE_IDENTITY_NAME};

    /// Longest error text passed on to the UI.
    const MAX_DETAIL_LEN: usize = 500;

    /// What one removal attempt did.
    #[derive(Debug, Clone, PartialEq, Eq)]
    pub enum RemovalOutcome {
        /// The package was removed.
        Removed,
        /// There was no such package for this user.
        NotInstalled,
        /// It failed; the text is PowerShell's error message (or the exit code).
        Failed(String),
    }

    fn preamble() -> String {
        "$ErrorActionPreference = 'Stop'; $ProgressPreference = 'SilentlyContinue'; \
         [Console]::OutputEncoding = [System.Text.Encoding]::UTF8; "
            .to_owned()
    }

    fn packages() -> String {
        format!(
            "$p = @(Get-AppxPackage -Name '{MSIX_PACKAGE_IDENTITY_NAME}' | \
             Where-Object {{ $_.Publisher -eq '{LEGACY_PUBLISHER}' }}); "
        )
    }

    fn guarded(body: &str) -> String {
        format!(
            "{}try {{ {}{body} }} catch {{ [Console]::Error.WriteLine($_.Exception.Message); exit 1 }}",
            preamble(),
            packages()
        )
    }

    /// Prints `installed` or `absent`.
    pub fn query_script() -> String {
        guarded("if ($p.Count -gt 0) { 'installed' } else { 'absent' }")
    }

    /// Removes every matching package, then prints `removed` (or `absent` when there was none).
    pub fn remove_script() -> String {
        guarded(
            "foreach ($x in $p) { Remove-AppxPackage -Package $x.PackageFullName -ErrorAction Stop }; \
             if ($p.Count -gt 0) { 'removed' } else { 'absent' }",
        )
    }

    /// The arguments for `powershell.exe`: no profile, never prompts.
    pub fn arguments(script: &str) -> Vec<String> {
        ["-NoProfile", "-NonInteractive", "-Command", script]
            .iter()
            .map(|arg| (*arg).to_owned())
            .collect()
    }

    /// Windows PowerShell by absolute path under `system_root` (`%SystemRoot%`), so a
    /// `powershell.exe` earlier on `PATH` is never picked up; bare `powershell.exe` without one.
    pub fn powershell_path(system_root: Option<PathBuf>) -> PathBuf {
        match system_root {
            Some(root) => root
                .join("System32")
                .join("WindowsPowerShell")
                .join("v1.0")
                .join("powershell.exe"),
            None => PathBuf::from("powershell.exe"),
        }
    }

    /// The query's result: `Some(installed)`, or `None` when PowerShell failed.
    pub fn interpret_query(output: &io::Result<Output>) -> Option<bool> {
        let output = output
            .as_ref()
            .ok()
            .filter(|output| output.status.success())?;
        match String::from_utf8_lossy(&output.stdout).trim() {
            "installed" => Some(true),
            "absent" => Some(false),
            _ => None,
        }
    }

    /// The removal's result from the exit code and the two streams.
    pub fn interpret_removal(code: Option<i32>, stdout: &[u8], stderr: &[u8]) -> RemovalOutcome {
        let stdout = String::from_utf8_lossy(stdout);
        if code == Some(0) {
            match stdout.trim() {
                "removed" => return RemovalOutcome::Removed,
                "absent" => return RemovalOutcome::NotInstalled,
                _ => {}
            }
        }
        let stderr = String::from_utf8_lossy(stderr);
        let message = stderr.trim();
        let detail = if message.is_empty() {
            match code {
                Some(code) => format!("powershell exit code {code}"),
                None => "powershell ended without an exit code".to_owned(),
            }
        } else {
            message.to_owned()
        };
        RemovalOutcome::Failed(detail.chars().take(MAX_DETAIL_LEN).collect())
    }

    /// Whether the legacy package is installed for this user; `None` when it cannot be told
    /// (not Windows, or PowerShell failed).
    pub fn package_installed() -> Option<bool> {
        interpret_query(&run(&query_script()))
    }

    /// Removes the legacy package for this user.
    pub fn remove_package() -> RemovalOutcome {
        match run(&remove_script()) {
            Ok(output) => interpret_removal(output.status.code(), &output.stdout, &output.stderr),
            Err(error) => RemovalOutcome::Failed(error.to_string()),
        }
    }

    /// Runs `script` in a hidden `powershell.exe` and collects its output.
    #[cfg(windows)]
    pub fn run(script: &str) -> io::Result<Output> {
        use std::os::windows::process::CommandExt;

        /// `CREATE_NO_WINDOW`: no console window flashes up.
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;

        std::process::Command::new(powershell_path(
            std::env::var_os("SystemRoot").map(PathBuf::from),
        ))
        .args(arguments(script))
        .stdin(std::process::Stdio::null())
        .creation_flags(CREATE_NO_WINDOW)
        .output()
    }

    /// No MSIX packages off Windows.
    #[cfg(not(windows))]
    pub fn run(_script: &str) -> io::Result<Output> {
        Err(io::Error::from(io::ErrorKind::Unsupported))
    }
}
