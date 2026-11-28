//! Port of `legacy-winui/.../AnimatronicsControlCenter.Tests/PingTimeZoneSettingsTests.cs` —
//! how `pingTimeZoneId` is defaulted, round-tripped, and back-filled from a file written before
//! the key existed.

use std::fs;

use acc_core::paths::SettingsPaths;
use acc_core::AppSettings;
use tempfile::TempDir;

fn temp_paths() -> (TempDir, SettingsPaths) {
    let directory = TempDir::new().expect("a temp directory");
    let paths = SettingsPaths::new(directory.path());
    (directory, paths)
}

fn load_app_settings_from(json: &str) -> AppSettings {
    let (directory, paths) = temp_paths();
    fs::write(paths.app_settings_file(), json).expect("the app settings file");
    let settings = AppSettings::load(&paths.app_settings_file());
    drop(directory);
    settings
}

#[test]
fn ping_time_zone_id_defaults_to_seoul() {
    assert_eq!(AppSettings::default().ping_time_zone_id, "Asia/Seoul");
}

#[test]
fn ping_time_zone_id_save_and_load_round_trips() {
    let (_directory, paths) = temp_paths();
    let first = AppSettings {
        ping_country_code: "US".to_owned(),
        ping_time_zone_id: "America/Denver".to_owned(),
        ..AppSettings::default()
    };

    first.save(&paths.app_settings_file()).expect("a write");
    let second = AppSettings::load(&paths.app_settings_file());

    assert_eq!(second.ping_time_zone_id, "America/Denver");
}

#[test]
fn ping_time_zone_id_migrates_from_legacy_offset_when_missing() {
    let settings = load_app_settings_from(
        r#"{
          "lastComPort": "COM3",
          "lastBaudRate": 115200,
          "theme": "Default",
          "isVirtualModeEnabled": false,
          "isLastPortAutoConnectEnabled": false,
          "language": "ko-KR",
          "responseTimeoutSeconds": 2,
          "isPeriodicPingEnabled": true,
          "pingIntervalSeconds": 5,
          "pingCountryCode": "US",
          "pingUtcOffsetMinutes": -300,
          "scanStartId": 1,
          "scanEndId": 10
        }"#,
    );

    assert_eq!(
        settings.ping_time_zone_id, "America/New_York",
        "Legacy US -300 settings must migrate to the Eastern timezone id."
    );
}

#[test]
fn ping_time_zone_id_unknown_legacy_offset_falls_back_to_seoul() {
    let settings = load_app_settings_from(
        r#"{
          "pingCountryCode": "ZZ",
          "pingUtcOffsetMinutes": 123,
          "scanStartId": 1,
          "scanEndId": 10
        }"#,
    );

    assert_eq!(settings.ping_time_zone_id, "Asia/Seoul");
}

#[test]
fn ping_time_zone_id_stored_value_wins_over_legacy_offset() {
    let settings = load_app_settings_from(
        r#"{
          "pingCountryCode": "US",
          "pingUtcOffsetMinutes": -300,
          "pingTimeZoneId": "America/Chicago",
          "scanStartId": 1,
          "scanEndId": 10
        }"#,
    );

    assert_eq!(settings.ping_time_zone_id, "America/Chicago");
}

/// A blank id is treated as absent, not as a zone that fails to resolve, so it migrates too.
#[test]
fn ping_time_zone_id_blank_value_migrates_like_a_missing_one() {
    let settings = load_app_settings_from(
        r#"{
          "pingCountryCode": "US",
          "pingUtcOffsetMinutes": -480,
          "pingTimeZoneId": "   "
        }"#,
    );

    assert_eq!(settings.ping_time_zone_id, "America/Los_Angeles");
}

/// The migration reads the country code and offset the *same load* just applied, which is why
/// a file carrying only the offset still resolves against its own country code.
#[test]
fn ping_time_zone_migration_uses_the_values_from_the_same_file() {
    let settings =
        load_app_settings_from(r#"{ "pingCountryCode": "GB", "pingUtcOffsetMinutes": 0 }"#);

    assert_eq!(settings.ping_country_code, "GB");
    assert_eq!(settings.ping_time_zone_id, "Europe/London");
}

/// `PingUtcOffsetMinutes` has no "absent means default" guard in C#, so a file without it lands
/// on 0 — and 0 matches no Korean zone, which is how the Seoul fallback gets used.
#[test]
fn a_file_without_an_offset_reads_as_zero_and_falls_back_to_seoul() {
    let settings = load_app_settings_from(r#"{ "pingCountryCode": "KR" }"#);

    assert_eq!(settings.ping_utc_offset_minutes, 0);
    assert_eq!(settings.ping_time_zone_id, "Asia/Seoul");
}

#[test]
fn ping_time_zone_id_outside_the_catalog_survives_a_save_and_load() {
    let (_directory, paths) = temp_paths();
    let first = AppSettings {
        ping_country_code: "SG".to_owned(),
        ping_time_zone_id: "Asia/Singapore".to_owned(),
        ..AppSettings::default()
    };

    first.save(&paths.app_settings_file()).expect("a write");
    let second = AppSettings::load(&paths.app_settings_file());

    assert_eq!(second.ping_country_code, "SG");
    assert_eq!(second.ping_time_zone_id, "Asia/Singapore");
}
