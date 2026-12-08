//! One-shot copy of the three settings files out of the WinUI locations.
//!
//! New code — WinUI never needed this, because it only ever had one settings directory. The
//! Tauri bundle has a different one (see [`crate::paths`]), so on first run the three JSON files
//! have to be carried over or the operator silently loses their COM port, theme, language,
//! timezone, scan range and backend configuration. `migration-plan.md` Phase 8 and risk R4 are
//! about exactly this.
//!
//! The API key is *not* part of this. `keyring` with the `windows-native` feature reads the same
//! Windows Credential Manager that WinUI's `PasswordVault` wrote to, under the same service and
//! account, so [`crate::secret::KeyringApiKeyStore`] should find an existing key with no
//! migration at all. That is the one claim here that still needs verifying on a real Windows
//! box — see README.md.
//!
//! **Nothing is ever overwritten.** A file already present in the target root is left exactly
//! as it is, which makes the migration idempotent, makes re-running it harmless, and means no
//! backup copy is needed: the only writes are to paths that did not exist.
//!
//! Both roots are arguments, so this is testable without Windows:
//!
//! ```ignore
//! let target = SettingsPaths::new(app.path().app_local_data_dir()?);
//! let report = migrate_settings(&target, &legacy_roots_in(&local_app_data_dir));
//! ```

use std::fs;
use std::path::{Path, PathBuf};

use crate::paths::{SettingsPaths, MIGRATED_FILE_NAMES};

/// The MSIX package identity from `Package.appxmanifest`. The packaged app's local folder is
/// `%LOCALAPPDATA%\Packages\{identity}_{publisher hash}\LocalState`, and the publisher hash
/// depends on the signing certificate, so the directory has to be found by prefix.
pub const MSIX_PACKAGE_IDENTITY_NAME: &str = "AnimatronicsControlCenter";

/// What `BackendSettingsPathProvider` fell back to for unpackaged builds:
/// `%LOCALAPPDATA%\AnimatronicsControlCenter`.
pub const UNPACKAGED_DIRECTORY_NAME: &str = "AnimatronicsControlCenter";

/// What happened to one file.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum MigrationOutcome {
    /// Copied over from `from`.
    Copied {
        /// The legacy file it came from.
        from: PathBuf,
    },
    /// The target root already had it, so it was left alone.
    AlreadyPresent,
    /// No legacy root had it. Normal for a fresh install, and for
    /// `operating-hours-cache.json` on any PC that never synced a store.
    NotFound,
    /// A legacy copy existed but could not be read or written.
    Failed {
        /// The legacy file that could not be copied.
        from: PathBuf,
        /// The OS error, rendered.
        error: String,
    },
}

/// Per-file results, in [`MIGRATED_FILE_NAMES`] order, for the "settings were imported" notice.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MigrationReport {
    /// One entry per file name, same order every run.
    pub files: Vec<(&'static str, MigrationOutcome)>,
}

impl MigrationReport {
    /// Whether anything was actually brought over — the condition for telling the operator.
    pub fn copied_any(&self) -> bool {
        self.files
            .iter()
            .any(|(_, outcome)| matches!(outcome, MigrationOutcome::Copied { .. }))
    }

    /// Files whose legacy copy was found but could not be copied.
    pub fn failures(&self) -> Vec<(&'static str, &str)> {
        self.files
            .iter()
            .filter_map(|(name, outcome)| match outcome {
                MigrationOutcome::Failed { error, .. } => Some((*name, error.as_str())),
                _ => None,
            })
            .collect()
    }
}

/// Copies every file in [`MIGRATED_FILE_NAMES`] that `target` does not already have, taking the
/// first legacy root that has it.
///
/// Never fails as a whole: one unreadable file is reported as
/// [`MigrationOutcome::Failed`] and the rest are still attempted.
pub fn migrate_settings(target: &SettingsPaths, legacy_roots: &[PathBuf]) -> MigrationReport {
    migrate_files(target, legacy_roots, &MIGRATED_FILE_NAMES)
}

/// [`migrate_settings`] for a chosen subset of files. The app only copies
/// `operating-hours-cache.json` this way at startup: the two settings files go through the
/// opt-in, previewed import in [`crate::legacy_import`] instead, so declining it really leaves
/// them behind.
pub fn migrate_files(
    target: &SettingsPaths,
    legacy_roots: &[PathBuf],
    file_names: &[&'static str],
) -> MigrationReport {
    let files = file_names
        .iter()
        .map(|name| (*name, migrate_one(target.root(), name, legacy_roots)))
        .collect();

    MigrationReport { files }
}

/// The directories WinUI could have written into, most specific first.
///
/// `local_app_data` is `%LOCALAPPDATA%`. Packaged (MSIX) installs come first because a PC that
/// ran both builds has the packaged one as the newer source of truth; an unreadable
/// `Packages` directory simply yields no packaged candidates.
pub fn legacy_roots_in(local_app_data: &Path) -> Vec<PathBuf> {
    let mut roots = msix_local_state_roots(&local_app_data.join("Packages"));
    roots.push(local_app_data.join(UNPACKAGED_DIRECTORY_NAME));
    roots
}

/// `Packages/AnimatronicsControlCenter_*/LocalState`, sorted by directory name so the result
/// does not depend on filesystem enumeration order.
fn msix_local_state_roots(packages: &Path) -> Vec<PathBuf> {
    let prefix = format!("{MSIX_PACKAGE_IDENTITY_NAME}_");
    let Ok(entries) = fs::read_dir(packages) else {
        return Vec::new();
    };

    let mut names: Vec<String> = entries
        .filter_map(Result::ok)
        .filter_map(|entry| entry.file_name().into_string().ok())
        .filter(|name| name.starts_with(&prefix))
        .collect();
    names.sort();

    names
        .into_iter()
        .map(|name| packages.join(name).join("LocalState"))
        .collect()
}

/// Copies `file_name` into `target_root` from the first legacy root that has it.
fn migrate_one(target_root: &Path, file_name: &str, legacy_roots: &[PathBuf]) -> MigrationOutcome {
    let destination = target_root.join(file_name);
    if destination.exists() {
        return MigrationOutcome::AlreadyPresent;
    }

    let Some(source) = legacy_roots
        .iter()
        .map(|root| root.join(file_name))
        .find(|candidate| candidate.is_file())
    else {
        return MigrationOutcome::NotFound;
    };

    if let Err(error) = fs::create_dir_all(target_root) {
        return MigrationOutcome::Failed {
            from: source,
            error: error.to_string(),
        };
    }

    match fs::copy(&source, &destination) {
        Ok(_) => MigrationOutcome::Copied { from: source },
        Err(error) => MigrationOutcome::Failed {
            from: source,
            error: error.to_string(),
        },
    }
}
