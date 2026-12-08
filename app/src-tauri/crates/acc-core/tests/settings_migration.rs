//! The settings path layout and the one-shot copy out of the WinUI locations.
//!
//! `BackendSettingsPathProviderTests` has nothing portable in it — it reads
//! `BackendSettingsPathProvider.cs` as text and asserts the string
//! `"ApplicationData.Current.LocalFolder.Path"` appears in it. The property that mattered (the
//! three files sit together in one injectable directory, and never beside the executable) is
//! asserted here against the real type.
//!
//! The migration itself is new code with no C# counterpart; see `crate::migrate`.

use std::fs;
use std::path::Path;

use acc_core::migrate::{self, MigrationOutcome};
use acc_core::paths::{SettingsPaths, MIGRATED_FILE_NAMES};
use tempfile::TempDir;

/// Lays out a `%LOCALAPPDATA%` with the given files already in a legacy root.
fn write_legacy(root: &Path, files: &[(&str, &str)]) {
    fs::create_dir_all(root).expect("the legacy root");
    for (name, contents) in files {
        fs::write(root.join(name), contents).expect("a legacy file");
    }
}

fn outcome<'a>(report: &'a migrate::MigrationReport, file_name: &str) -> &'a MigrationOutcome {
    report
        .files
        .iter()
        .find(|(name, _)| *name == file_name)
        .map(|(_, outcome)| outcome)
        .expect("an entry for every migrated file")
}

// ── paths ──────────────────────────────────────────────────────────────

#[test]
fn the_three_settings_files_share_one_injectable_directory() {
    let paths = SettingsPaths::new("/tmp/local-data");

    assert_eq!(paths.root(), Path::new("/tmp/local-data"));
    assert_eq!(
        paths.app_settings_file(),
        Path::new("/tmp/local-data/app-settings.json")
    );
    assert_eq!(
        paths.backend_settings_file(),
        Path::new("/tmp/local-data/backend-settings.json")
    );
    assert_eq!(
        paths.operating_hours_cache_file(),
        Path::new("/tmp/local-data/operating-hours-cache.json")
    );
}

#[test]
fn the_migrated_file_names_are_the_three_settings_files() {
    assert_eq!(
        MIGRATED_FILE_NAMES,
        [
            "app-settings.json",
            "backend-settings.json",
            "operating-hours-cache.json",
        ]
    );
}

// ── legacy root discovery ──────────────────────────────────────────────

/// `%LOCALAPPDATA%\Packages\AnimatronicsControlCenter_<hash>\LocalState` first (the packaged
/// build), then `%LOCALAPPDATA%\AnimatronicsControlCenter` (the unpackaged fallback).
#[test]
fn legacy_roots_list_msix_local_state_before_the_unpackaged_directory() {
    let directory = TempDir::new().expect("a temp directory");
    let local_app_data = directory.path();
    fs::create_dir_all(
        local_app_data
            .join("Packages")
            .join("AnimatronicsControlCenter_8wekyb3d8bbwe")
            .join("LocalState"),
    )
    .expect("the packaged local state");
    fs::create_dir_all(local_app_data.join("Packages").join("SomeOtherApp_1234"))
        .expect("an unrelated package");

    let roots = migrate::legacy_roots_in(local_app_data);

    assert_eq!(
        roots,
        vec![
            local_app_data
                .join("Packages")
                .join("AnimatronicsControlCenter_8wekyb3d8bbwe")
                .join("LocalState"),
            local_app_data.join("AnimatronicsControlCenter"),
        ]
    );
}

/// Two packaged installs (dev-signed and release-signed) differ only by publisher hash, so the
/// order has to come from the name rather than from directory enumeration.
#[test]
fn several_msix_installs_are_listed_in_name_order() {
    let directory = TempDir::new().expect("a temp directory");
    let packages = directory.path().join("Packages");
    for hash in ["zzz9999999999", "aaa0000000000"] {
        fs::create_dir_all(packages.join(format!("AnimatronicsControlCenter_{hash}")))
            .expect("a packaged install");
    }

    let roots = migrate::legacy_roots_in(directory.path());

    assert_eq!(roots.len(), 3);
    assert!(roots[0].ends_with("AnimatronicsControlCenter_aaa0000000000/LocalState"));
    assert!(roots[1].ends_with("AnimatronicsControlCenter_zzz9999999999/LocalState"));
}

/// A PC that never ran the packaged build has no `Packages` directory to read.
#[test]
fn a_missing_packages_directory_yields_only_the_unpackaged_root() {
    let directory = TempDir::new().expect("a temp directory");

    let roots = migrate::legacy_roots_in(directory.path());

    assert_eq!(
        roots,
        vec![directory.path().join("AnimatronicsControlCenter")]
    );
}

// ── migration ──────────────────────────────────────────────────────────

#[test]
fn every_legacy_file_is_copied_into_an_empty_target() {
    let directory = TempDir::new().expect("a temp directory");
    let legacy = directory.path().join("legacy");
    let target = SettingsPaths::new(directory.path().join("app-local-data"));
    write_legacy(
        &legacy,
        &[
            ("app-settings.json", r#"{"lastComPort":"COM7"}"#),
            ("backend-settings.json", r#"{"backendStoreId":"store-9"}"#),
            ("operating-hours-cache.json", r#"{"storeId":"store-9"}"#),
        ],
    );

    let report = migrate::migrate_settings(&target, std::slice::from_ref(&legacy));

    assert!(report.copied_any());
    assert!(report.failures().is_empty());
    for name in MIGRATED_FILE_NAMES {
        assert_eq!(
            outcome(&report, name),
            &MigrationOutcome::Copied {
                from: legacy.join(name)
            }
        );
    }
    assert_eq!(
        fs::read_to_string(target.app_settings_file()).expect("the copy"),
        r#"{"lastComPort":"COM7"}"#
    );
}

/// The whole point of the copy: the settings the operator configured in WinUI still load.
#[test]
fn migrated_settings_load_with_the_values_winui_wrote() {
    let directory = TempDir::new().expect("a temp directory");
    let legacy = directory.path().join("legacy");
    let target = SettingsPaths::new(directory.path().join("app-local-data"));
    write_legacy(
        &legacy,
        &[(
            "app-settings.json",
            r#"{"lastComPort":"COM7","lastBaudRate":9600,"theme":"Dark","pingCountryCode":"US","pingUtcOffsetMinutes":-480}"#,
        )],
    );

    migrate::migrate_settings(&target, &[legacy]);
    let settings = acc_core::AppSettings::load(&target.app_settings_file());

    assert_eq!(settings.last_com_port, "COM7");
    assert_eq!(settings.last_baud_rate, 9600);
    assert_eq!(settings.theme, "Dark");
    assert_eq!(settings.ping_time_zone_id, "America/Los_Angeles");
}

#[test]
fn a_file_already_in_the_target_is_never_overwritten() {
    let directory = TempDir::new().expect("a temp directory");
    let legacy = directory.path().join("legacy");
    let target = SettingsPaths::new(directory.path().join("app-local-data"));
    write_legacy(&legacy, &[("app-settings.json", "legacy contents")]);
    fs::create_dir_all(target.root()).expect("the target root");
    fs::write(target.app_settings_file(), "newer contents").expect("the existing file");

    let report = migrate::migrate_settings(&target, &[legacy]);

    assert_eq!(
        outcome(&report, "app-settings.json"),
        &MigrationOutcome::AlreadyPresent
    );
    assert!(!report.copied_any());
    assert_eq!(
        fs::read_to_string(target.app_settings_file()).expect("the untouched file"),
        "newer contents"
    );
}

#[test]
fn migrating_twice_changes_nothing_the_second_time() {
    let directory = TempDir::new().expect("a temp directory");
    let legacy = directory.path().join("legacy");
    let target = SettingsPaths::new(directory.path().join("app-local-data"));
    write_legacy(&legacy, &[("backend-settings.json", "legacy contents")]);

    let first = migrate::migrate_settings(&target, std::slice::from_ref(&legacy));
    fs::write(target.backend_settings_file(), "edited since").expect("a local edit");
    let second = migrate::migrate_settings(&target, &[legacy]);

    assert!(first.copied_any());
    assert!(!second.copied_any());
    assert_eq!(
        fs::read_to_string(target.backend_settings_file()).expect("the untouched file"),
        "edited since"
    );
}

/// Legacy roots are searched in order, so a packaged install wins over the unpackaged one.
#[test]
fn the_first_legacy_root_holding_a_file_wins() {
    let directory = TempDir::new().expect("a temp directory");
    let packaged = directory.path().join("packaged");
    let unpackaged = directory.path().join("unpackaged");
    let target = SettingsPaths::new(directory.path().join("app-local-data"));
    write_legacy(
        &packaged,
        &[("app-settings.json", "from the packaged build")],
    );
    write_legacy(
        &unpackaged,
        &[
            ("app-settings.json", "from the unpackaged build"),
            ("backend-settings.json", "only here"),
        ],
    );

    let report = migrate::migrate_settings(&target, &[packaged.clone(), unpackaged.clone()]);

    assert_eq!(
        outcome(&report, "app-settings.json"),
        &MigrationOutcome::Copied {
            from: packaged.join("app-settings.json")
        }
    );
    assert_eq!(
        outcome(&report, "backend-settings.json"),
        &MigrationOutcome::Copied {
            from: unpackaged.join("backend-settings.json")
        }
    );
    assert_eq!(
        fs::read_to_string(target.app_settings_file()).expect("the copy"),
        "from the packaged build"
    );
}

/// A fresh install has nothing to migrate, and that is not an error. Neither is a PC that
/// configured the backend but never synced a store, so has no operating-hours cache.
#[test]
fn files_no_legacy_root_has_are_reported_as_not_found() {
    let directory = TempDir::new().expect("a temp directory");
    let legacy = directory.path().join("legacy");
    let target = SettingsPaths::new(directory.path().join("app-local-data"));
    write_legacy(&legacy, &[("app-settings.json", "legacy contents")]);

    let report = migrate::migrate_settings(&target, &[legacy]);

    assert_eq!(
        outcome(&report, "operating-hours-cache.json"),
        &MigrationOutcome::NotFound
    );
    assert!(report.failures().is_empty());
    assert!(!target.operating_hours_cache_file().exists());
}

#[test]
fn a_run_with_no_legacy_roots_at_all_reports_every_file_as_not_found() {
    let directory = TempDir::new().expect("a temp directory");
    let target = SettingsPaths::new(directory.path().join("app-local-data"));

    let report = migrate::migrate_settings(&target, &[]);

    assert!(!report.copied_any());
    assert!(report.failures().is_empty());
    for name in MIGRATED_FILE_NAMES {
        assert_eq!(outcome(&report, name), &MigrationOutcome::NotFound);
    }
    assert!(
        !target.root().exists(),
        "nothing to copy means nothing to create"
    );
}

/// A directory named like one of the files is not a file, so it is skipped rather than reported
/// as a failure. `fs::copy` on a directory would be the failure path.
#[test]
fn a_legacy_directory_shadowing_a_file_name_is_skipped() {
    let directory = TempDir::new().expect("a temp directory");
    let legacy = directory.path().join("legacy");
    let target = SettingsPaths::new(directory.path().join("app-local-data"));
    fs::create_dir_all(legacy.join("app-settings.json")).expect("the shadowing directory");

    let report = migrate::migrate_settings(&target, &[legacy]);

    assert_eq!(
        outcome(&report, "app-settings.json"),
        &MigrationOutcome::NotFound
    );
}

/// One unreadable file does not stop the others, and it is named in the report so the shell can
/// tell the operator which setting to re-enter.
#[test]
fn one_unreadable_file_is_reported_without_blocking_the_rest() {
    let directory = TempDir::new().expect("a temp directory");
    let legacy = directory.path().join("legacy");
    let target = SettingsPaths::new(directory.path().join("app-local-data"));
    write_legacy(
        &legacy,
        &[
            ("app-settings.json", "legacy contents"),
            ("backend-settings.json", "legacy contents"),
        ],
    );
    // Make the target a file, so creating it as a directory fails for every copy.
    fs::write(target.root(), "not a directory").expect("the blocking file");

    let report = migrate::migrate_settings(&target, &[legacy]);

    assert!(!report.copied_any());
    let failures = report.failures();
    assert_eq!(failures.len(), 2);
    assert!(failures
        .iter()
        .any(|(name, _)| *name == "app-settings.json"));
    assert!(failures
        .iter()
        .any(|(name, _)| *name == "backend-settings.json"));
}

/// The startup copy is limited to the operating-hours cache: the two settings files are left for
/// the opt-in import (`acc_core::legacy_import`), so declining it really leaves them behind.
#[test]
fn migrate_files_copies_only_the_named_files() {
    let directory = TempDir::new().expect("a temp directory");
    let legacy = directory.path().join("legacy");
    let target = SettingsPaths::new(directory.path().join("app-local-data"));
    write_legacy(
        &legacy,
        &[
            ("app-settings.json", "{}"),
            ("backend-settings.json", "{}"),
            ("operating-hours-cache.json", "{}"),
        ],
    );

    let report = migrate::migrate_files(
        &target,
        &[legacy],
        &[acc_core::paths::OPERATING_HOURS_CACHE_FILE_NAME],
    );

    assert_eq!(report.files.len(), 1);
    assert!(report.copied_any());
    assert!(target.operating_hours_cache_file().is_file());
    assert!(!target.app_settings_file().exists());
    assert!(!target.backend_settings_file().exists());
}
