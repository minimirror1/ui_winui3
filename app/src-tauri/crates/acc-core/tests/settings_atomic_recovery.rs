//! Audit I1 — settings are written atomically, and a settings file that exists but cannot be used
//! is moved to `<file>.corrupt` and reported instead of being silently replaced by the defaults.
//!
//! Atomicity is observed through a hard link: an in-place write (`fs::write`) truncates the shared
//! inode, so the link sees the new bytes; tmp + rename swaps the directory entry, so the link keeps
//! the old bytes untouched — which is what a power cut mid-write would otherwise destroy.

use std::fs;
use std::path::Path;

use acc_core::paths::SettingsPaths;
use acc_core::settings::{corrupt_backup_path, SettingsRecoveryReason};
use acc_core::{AppSettings, BackendSettings};
use tempfile::TempDir;

fn temp_paths() -> (TempDir, SettingsPaths) {
    let directory = TempDir::new().expect("a temp directory");
    let paths = SettingsPaths::new(directory.path().join("local-data"));
    fs::create_dir_all(paths.root()).expect("the data directory");
    (directory, paths)
}

fn tmp_of(path: &Path) -> std::path::PathBuf {
    path.with_extension("json.tmp")
}

/// Saves `save` over an existing file that also has a hard link, and returns the link's content.
fn link_content_after_save(path: &Path, save: impl FnOnce()) -> String {
    fs::write(path, "OLD").expect("the old file");
    let link = path.with_file_name("hard-link-to-old");
    fs::hard_link(path, &link).expect("a hard link");
    save();
    fs::read_to_string(&link).expect("the link")
}

#[test]
fn app_settings_save_replaces_the_file_instead_of_rewriting_it_in_place() {
    let (_dir, paths) = temp_paths();
    let file = paths.app_settings_file();
    let settings = AppSettings {
        last_com_port: "COM9".to_owned(),
        ..AppSettings::default()
    };

    let old_through_link = link_content_after_save(&file, || settings.save(&file).expect("a save"));

    assert_eq!(old_through_link, "OLD", "the old inode must never be truncated");
    assert_eq!(AppSettings::load(&file).last_com_port, "COM9");
    assert!(!tmp_of(&file).exists(), "no stray .tmp left");
}

#[test]
fn backend_settings_save_replaces_the_file_instead_of_rewriting_it_in_place() {
    let (_dir, paths) = temp_paths();
    let file = paths.backend_settings_file();
    let settings = BackendSettings {
        store_id: "store-7".to_owned(),
        ..BackendSettings::default()
    };

    let old_through_link = link_content_after_save(&file, || settings.save(&file).expect("a save"));

    assert_eq!(old_through_link, "OLD");
    assert_eq!(BackendSettings::load(&file).store_id, "store-7");
    assert!(!tmp_of(&file).exists(), "no stray .tmp left");
}

#[test]
fn a_failed_save_leaves_the_previous_file_intact() {
    let (_dir, paths) = temp_paths();
    let file = paths.app_settings_file();
    let previous = AppSettings {
        last_com_port: "COM3".to_owned(),
        ..AppSettings::default()
    };
    previous.save(&file).expect("the first save");
    let before = fs::read(&file).expect("the saved file");
    // A directory where the temp file must go makes the write fail before the rename.
    fs::create_dir(tmp_of(&file)).expect("a blocking directory");

    let result = AppSettings {
        last_com_port: "COM4".to_owned(),
        ..AppSettings::default()
    }
    .save(&file);

    assert!(result.is_err(), "the write cannot succeed");
    assert_eq!(fs::read(&file).expect("the file"), before, "the old file is untouched");
}

#[test]
fn corrupt_app_settings_fall_back_to_defaults_and_are_backed_up_and_reported() {
    let (_dir, paths) = temp_paths();
    let file = paths.app_settings_file();
    let original = b"{\"lastComPort\": \"COM5\", \"lastBaud"; // truncated mid-write
    fs::write(&file, original).expect("the corrupt file");

    let (settings, recovery) = AppSettings::load_reporting(&file);

    assert_eq!(settings, AppSettings::default());
    let recovery = recovery.expect("the reset is reported");
    let backup = corrupt_backup_path(&file);
    assert_eq!(backup.file_name().unwrap(), "app-settings.json.corrupt");
    assert_eq!(recovery.file, file);
    assert_eq!(recovery.backup_path.as_deref(), Some(backup.as_path()));
    assert_eq!(recovery.reason, SettingsRecoveryReason::Corrupt);
    assert_eq!(fs::read(&backup).expect("the backup"), original, "the original bytes");
}

#[test]
fn corrupt_backend_settings_are_backed_up_with_the_original_bytes() {
    let (_dir, paths) = temp_paths();
    let file = paths.backend_settings_file();
    fs::write(&file, "").expect("an empty (truncated) file");

    let (settings, recovery) = BackendSettings::load_reporting(&file);

    assert_eq!(settings, BackendSettings::default());
    let recovery = recovery.expect("the reset is reported");
    assert_eq!(recovery.reason, SettingsRecoveryReason::Corrupt);
    let backup = recovery.backup_path.expect("a backup");
    assert_eq!(backup.file_name().unwrap(), "backend-settings.json.corrupt");
    assert_eq!(fs::read(&backup).expect("the backup"), b"");
}

#[test]
fn a_second_corruption_replaces_the_older_backup() {
    let (_dir, paths) = temp_paths();
    let file = paths.app_settings_file();
    fs::write(&file, "first garbage").expect("the first corrupt file");
    let (_, first) = AppSettings::load_reporting(&file);
    assert!(first.is_some());

    fs::write(&file, "second garbage").expect("the second corrupt file");
    let (_, second) = AppSettings::load_reporting(&file);

    let backup = second.expect("reported again").backup_path.expect("a backup");
    assert_eq!(fs::read_to_string(&backup).expect("the backup"), "second garbage");
    let corrupt_files = fs::read_dir(paths.root())
        .expect("the data directory")
        .filter(|entry| {
            entry
                .as_ref()
                .unwrap()
                .file_name()
                .to_string_lossy()
                .contains("corrupt")
        })
        .count();
    assert_eq!(corrupt_files, 1, "only the latest backup is kept");
}

#[test]
fn a_missing_file_is_a_first_run_not_a_corruption() {
    let (_dir, paths) = temp_paths();

    let (app, app_recovery) = AppSettings::load_reporting(&paths.app_settings_file());
    let (backend, backend_recovery) = BackendSettings::load_reporting(&paths.backend_settings_file());

    assert_eq!(app, AppSettings::default());
    assert_eq!(backend, BackendSettings::default());
    assert_eq!(app_recovery, None);
    assert_eq!(backend_recovery, None);
    assert!(!corrupt_backup_path(&paths.app_settings_file()).exists());
}

#[test]
fn a_valid_file_loads_without_a_recovery_and_stays_in_place() {
    let (_dir, paths) = temp_paths();
    let file = paths.backend_settings_file();
    let saved = BackendSettings {
        pc_id: "pc-42".to_owned(),
        ..BackendSettings::default()
    };
    saved.save(&file).expect("a save");

    let (loaded, recovery) = BackendSettings::load_reporting(&file);

    assert_eq!(loaded, saved);
    assert_eq!(recovery, None);
    assert!(file.is_file());
    assert!(!corrupt_backup_path(&file).exists());
}

/// A path that exists but cannot be read as a file (a directory stands in for a locked or
/// permission-denied file, and works even when the tests run as root) is reported, not silently
/// defaulted, and is moved aside so a later save cannot overwrite it without a backup.
#[test]
fn an_unreadable_existing_file_is_reported_and_moved_aside() {
    let (_dir, paths) = temp_paths();
    let file = paths.app_settings_file();
    fs::create_dir(&file).expect("an unreadable entry");
    fs::write(file.join("marker"), "kept").expect("its content");

    let (settings, recovery) = AppSettings::load_reporting(&file);

    assert_eq!(settings, AppSettings::default());
    let recovery = recovery.expect("the reset is reported");
    assert_eq!(recovery.reason, SettingsRecoveryReason::Unreadable);
    let backup = recovery.backup_path.expect("moved aside");
    assert_eq!(fs::read_to_string(backup.join("marker")).expect("kept"), "kept");
    assert!(!file.exists());
}
