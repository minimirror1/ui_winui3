//! Port of `legacy-winui/.../AnimatronicsControlCenter.Tests/BackendSettingsSourceTests.cs`.
//!
//! One MSTest case is not portable: `BackendApiKeyStore_MissingCredentialUsesExceptionFreeLookup`
//! greps `BackendApiKeyStore.cs` for `RetrieveAll()`, i.e. it pins a WinRT API choice that has no
//! counterpart here. `tests/backend_api_key_store.rs` pins the behaviour it was protecting (a
//! missing credential reads as `""` rather than throwing) directly instead.

use std::collections::BTreeMap;
use std::fs;
use std::path::PathBuf;

use acc_core::paths::SettingsPaths;
use acc_core::secret::{ApiKeyStore, MemoryApiKeyStore};
use acc_core::settings::{
    normalize_theme, BackendServerObjectMappingSource, MAX_SCAN_ID, MIN_SCAN_ID, THEME_DEFAULT,
};
use acc_core::{AppSettings, BackendSettings};
use acc_protocol::BROADCAST_ID;
use tempfile::TempDir;

/// `CreateTempSettingsPath` — a fresh, empty settings directory.
fn temp_paths() -> (TempDir, SettingsPaths) {
    let directory = TempDir::new().expect("a temp directory");
    let paths = SettingsPaths::new(directory.path());
    (directory, paths)
}

fn write_app_settings(paths: &SettingsPaths, json: &str) {
    fs::create_dir_all(paths.root()).expect("the settings directory");
    fs::write(paths.app_settings_file(), json).expect("the app settings file");
}

// ── backend-settings.json ──────────────────────────────────────────────

#[test]
fn backend_settings_loads_defaults_when_file_is_missing() {
    let (_directory, paths) = temp_paths();

    let settings = BackendSettings::load(&paths.backend_settings_file());

    assert!(settings.is_sync_enabled);
    assert_eq!(settings.base_url, "https://robot-monitor-api.innergm.com");
    assert_eq!(settings.pc_name, "pc_name_001");
    assert_eq!(settings.software_version, "1.1.1.0");
    assert_eq!(settings.device_object_mappings.len(), 0);
    assert_eq!(settings.sync_interval_seconds, 5);
}

#[test]
fn backend_settings_save_and_load_round_trips_values() {
    let (_directory, paths) = temp_paths();
    let first = BackendSettings {
        is_sync_enabled: false,
        base_url: "https://example.invalid".to_owned(),
        store_id: "store-1".to_owned(),
        pc_id: "pc-1".to_owned(),
        pc_name: "Main PC".to_owned(),
        software_version: "1.2.3.4".to_owned(),
        device_object_mappings: BTreeMap::from([(2, "obj-1".to_owned())]),
        ..BackendSettings::default()
    };

    first.save(&paths.backend_settings_file()).expect("a write");
    let second = BackendSettings::load(&paths.backend_settings_file());

    assert!(!second.is_sync_enabled);
    assert_eq!(second.base_url, "https://example.invalid");
    assert_eq!(second.store_id, "store-1");
    assert_eq!(second.pc_id, "pc-1");
    assert_eq!(second.pc_name, "Main PC");
    assert_eq!(second.software_version, "1.2.3.4");
    assert_eq!(second.device_object_mappings[&2], "obj-1");
}

#[test]
fn backend_settings_save_and_load_round_trips_server_object_catalog() {
    let (_directory, paths) = temp_paths();
    let first = BackendSettings {
        server_objects: vec![
            BackendServerObjectMappingSource::new("obj-1", Some("Robot A".to_owned())),
            BackendServerObjectMappingSource::new("obj-2", Some("Robot B".to_owned())),
        ],
        ..BackendSettings::default()
    };

    first.save(&paths.backend_settings_file()).expect("a write");
    let second = BackendSettings::load(&paths.backend_settings_file());

    assert_eq!(second.server_objects.len(), 2);
    assert_eq!(second.server_objects[0].object_id, "obj-1");
    assert_eq!(
        second.server_objects[0].object_name.as_deref(),
        Some("Robot A")
    );
    assert_eq!(second.server_objects[1].object_id, "obj-2");
    assert_eq!(
        second.server_objects[1].object_name.as_deref(),
        Some("Robot B")
    );
}

/// `BackendSettings_Save_DoesNotWriteApiKeyToJson`. In C# the key is a property of the same
/// service and the test guards against it leaking into the file; here `BackendSettings` has no
/// such field at all, so this guards the DTO against one being added.
#[test]
fn backend_settings_save_does_not_write_an_api_key_to_json() {
    let (_directory, paths) = temp_paths();
    let settings = BackendSettings {
        bearer_token: "bearer-token-is-not-in-the-json".to_owned(),
        ..BackendSettings::default()
    };

    settings
        .save(&paths.backend_settings_file())
        .expect("a write");

    let json = fs::read_to_string(paths.backend_settings_file()).expect("the written file");
    assert!(!json.to_lowercase().contains("apikey"), "{json}");
    // Audit I7: the bearer token goes to the secret store too (tests/backend_bearer_token_store.rs).
    assert!(!json.contains("bearer-token-is-not-in-the-json"), "{json}");
}

/// `BackendSettings_SaveAndLoad_UsesCredentialStoreForApiKey`, with the credential store the
/// separate component it is here.
#[test]
fn api_key_round_trips_through_the_credential_store_not_the_json() {
    let (_directory, paths) = temp_paths();
    let key_store = MemoryApiKeyStore::new();

    BackendSettings::default()
        .save(&paths.backend_settings_file())
        .expect("a write");
    key_store.save("api-key-1").expect("a credential write");

    assert_eq!(key_store.load().expect("a credential read"), "api-key-1");
    let json = fs::read_to_string(paths.backend_settings_file()).expect("the written file");
    assert!(!json.contains("api-key-1"), "{json}");
}

#[test]
fn backend_settings_invalid_json_falls_back_to_defaults() {
    let (_directory, paths) = temp_paths();
    fs::create_dir_all(paths.root()).expect("the settings directory");
    fs::write(paths.backend_settings_file(), "{bad json").expect("the corrupt file");

    let settings = BackendSettings::load(&paths.backend_settings_file());

    assert!(settings.is_sync_enabled);
    assert_eq!(settings.pc_name, "pc_name_001");
    assert_eq!(settings.software_version, "1.1.1.0");
}

/// Two backend fields have no "absent" guard in `LoadBackendSettings`, so a file written before
/// they existed turns sync off and zeroes the interval. Pinned because it looks like a bug.
#[test]
fn backend_settings_without_sync_keys_read_as_disabled_and_zero_interval() {
    let (_directory, paths) = temp_paths();
    fs::create_dir_all(paths.root()).expect("the settings directory");
    fs::write(
        paths.backend_settings_file(),
        r#"{ "backendBaseUrl": "https://example.invalid" }"#,
    )
    .expect("the partial file");

    let settings = BackendSettings::load(&paths.backend_settings_file());

    assert!(!settings.is_sync_enabled);
    assert_eq!(settings.sync_interval_seconds, 0);
    assert_eq!(settings.base_url, "https://example.invalid");
    assert_eq!(settings.pc_name, "pc_name_001");
}

/// The JSON keys are the contract with the installed WinUI app; spell them out once.
#[test]
fn backend_settings_json_uses_the_winui_key_names() {
    let (_directory, paths) = temp_paths();
    BackendSettings::default()
        .save(&paths.backend_settings_file())
        .expect("a write");

    let json = fs::read_to_string(paths.backend_settings_file()).expect("the written file");
    for key in [
        "isBackendSyncEnabled",
        "backendBaseUrl",
        "backendBearerToken",
        "backendStoreId",
        "backendStoreName",
        "backendStoreCountryCode",
        "backendPcId",
        "backendPcName",
        "backendSoftwareVersion",
        "backendDeviceObjectMappings",
        "backendServerObjects",
        "backendSyncIntervalSeconds",
    ] {
        assert!(
            json.contains(&format!("\"{key}\"")),
            "{key} missing from {json}"
        );
    }
}

// ── app-settings.json ──────────────────────────────────────────────────

#[test]
fn app_settings_save_and_load_uses_a_separate_file_beside_backend_settings() {
    let (_directory, paths) = temp_paths();
    let first = AppSettings {
        last_com_port: "COM9".to_owned(),
        theme: "Dark".to_owned(),
        last_baud_rate: 57_600,
        is_virtual_mode_enabled: true,
        is_last_port_auto_connect_enabled: true,
        language: "en-US".to_owned(),
        response_timeout_seconds: 3.5,
        is_periodic_ping_enabled: false,
        ping_interval_seconds: 12.5,
        ping_country_code: "US".to_owned(),
        ping_utc_offset_minutes: -300,
        scan_start_id: 3,
        scan_end_id: 12,
        ..AppSettings::default()
    };

    first.save(&paths.app_settings_file()).expect("a write");

    assert_eq!(
        paths.app_settings_file(),
        PathBuf::from(paths.root()).join("app-settings.json")
    );
    assert!(paths.app_settings_file().is_file());
    assert_ne!(paths.app_settings_file(), paths.backend_settings_file());

    let second = AppSettings::load(&paths.app_settings_file());

    assert_eq!(second.last_com_port, "COM9");
    assert_eq!(second.last_baud_rate, 57_600);
    assert_eq!(second.theme, "Dark");
    assert!(second.is_virtual_mode_enabled);
    assert!(second.is_last_port_auto_connect_enabled);
    assert_eq!(second.language, "en-US");
    assert_eq!(second.response_timeout_seconds, 3.5);
    assert!(!second.is_periodic_ping_enabled);
    assert_eq!(second.ping_interval_seconds, 12.5);
    assert_eq!(second.ping_country_code, "US");
    assert_eq!(second.ping_utc_offset_minutes, -300);
    assert_eq!(second.scan_start_id, 3);
    assert_eq!(second.scan_end_id, 12);
}

#[test]
fn app_settings_loads_defaults_when_file_is_missing() {
    let (_directory, paths) = temp_paths();

    let settings = AppSettings::load(&paths.app_settings_file());

    assert_eq!(settings, AppSettings::default());
    assert_eq!(settings.last_com_port, "COM1");
    assert_eq!(settings.last_baud_rate, 115_200);
    assert_eq!(settings.theme, THEME_DEFAULT);
    assert!(!settings.is_virtual_mode_enabled);
    assert!(settings.is_last_port_auto_connect_enabled);
    assert_eq!(settings.language, "ko-KR");
    assert_eq!(settings.response_timeout_seconds, 2.0);
    assert!(settings.is_periodic_ping_enabled);
    assert_eq!(settings.ping_interval_seconds, 5.0);
    assert_eq!(settings.ping_country_code, "KR");
    assert_eq!(settings.ping_utc_offset_minutes, 540);
    assert_eq!(settings.ping_time_zone_id, "Asia/Seoul");
    assert_eq!(settings.scan_start_id, 1);
    assert_eq!(settings.scan_end_id, 10);
}

#[test]
fn app_settings_loads_default_theme_when_theme_is_missing() {
    let (_directory, paths) = temp_paths();
    write_app_settings(
        &paths,
        r#"{
          "lastComPort": "COM3",
          "lastBaudRate": 115200,
          "isVirtualModeEnabled": false,
          "isLastPortAutoConnectEnabled": false,
          "language": "ko-KR",
          "responseTimeoutSeconds": 2,
          "isPeriodicPingEnabled": true,
          "pingIntervalSeconds": 5,
          "pingCountryCode": "KR",
          "pingUtcOffsetMinutes": 540,
          "scanStartId": 1,
          "scanEndId": 10
        }"#,
    );

    assert_eq!(
        AppSettings::load(&paths.app_settings_file()).theme,
        THEME_DEFAULT
    );
}

#[test]
fn app_settings_loads_default_theme_when_theme_is_unknown() {
    let (_directory, paths) = temp_paths();
    write_app_settings(&paths, r#"{ "theme": "Blue", "lastComPort": "COM3" }"#);

    assert_eq!(
        AppSettings::load(&paths.app_settings_file()).theme,
        THEME_DEFAULT
    );
}

#[test]
fn app_settings_save_and_load_round_trips_light_theme() {
    let (_directory, paths) = temp_paths();
    let first = AppSettings {
        theme: "Light".to_owned(),
        ..AppSettings::default()
    };

    first.save(&paths.app_settings_file()).expect("a write");

    assert_eq!(AppSettings::load(&paths.app_settings_file()).theme, "Light");
}

/// `NormalizeTheme` is case-insensitive and runs on the way out too, so an unknown theme held
/// in memory still cannot reach the file — the one place WinUI's normalising setter differs.
#[test]
fn an_unknown_theme_is_normalized_on_the_way_into_the_file() {
    assert_eq!(normalize_theme(Some("dark")), "Dark");
    assert_eq!(normalize_theme(Some("LIGHT")), "Light");
    assert_eq!(normalize_theme(Some("Blue")), THEME_DEFAULT);
    assert_eq!(normalize_theme(Some("")), THEME_DEFAULT);
    assert_eq!(normalize_theme(None), THEME_DEFAULT);

    let (_directory, paths) = temp_paths();
    let settings = AppSettings {
        theme: "Blue".to_owned(),
        ..AppSettings::default()
    };

    settings.save(&paths.app_settings_file()).expect("a write");

    let json = fs::read_to_string(paths.app_settings_file()).expect("the written file");
    assert!(!json.contains("Blue"), "{json}");
    assert_eq!(
        AppSettings::load(&paths.app_settings_file()).theme,
        THEME_DEFAULT
    );
}

#[test]
fn app_settings_save_and_load_normalizes_scan_range() {
    let (_directory, paths) = temp_paths();
    let first = AppSettings {
        scan_start_id: 20,
        scan_end_id: 5,
        ..AppSettings::default()
    };

    first.save(&paths.app_settings_file()).expect("a write");
    let second = AppSettings::load(&paths.app_settings_file());

    assert_eq!(second.scan_start_id, 5);
    assert_eq!(second.scan_end_id, 20);
}

/// `ClampScanId`: 0 means "unset" and falls back to 1 / 10, and both ends clamp to 1..=254.
#[test]
fn app_settings_scan_range_clamps_out_of_range_ids() {
    let out_of_range = AppSettings {
        scan_start_id: -4,
        scan_end_id: 900,
        ..AppSettings::default()
    };
    assert_eq!(out_of_range.normalized_scan_range(), (1, 254));

    let unset = AppSettings {
        scan_start_id: 0,
        scan_end_id: 0,
        ..AppSettings::default()
    };
    assert_eq!(unset.normalized_scan_range(), (1, 10));

    let unset_end = AppSettings {
        scan_start_id: 40,
        scan_end_id: 0,
        ..AppSettings::default()
    };
    assert_eq!(unset_end.normalized_scan_range(), (10, 40));
}

/// `architecture.md` §10-11 and §10-15 together: the upper clamp is 254 and `0xFF` is the
/// broadcast `tar_id` no device answers, so a persisted scan range can never put the sweep on a
/// slot that is guaranteed to be silent. Raising `MAX_SCAN_ID` to 255 would compile, pass every
/// other scan test, and quietly cost every scan one wasted round trip — this is what catches it.
#[test]
fn a_normalized_scan_range_never_reaches_the_broadcast_id() {
    assert_eq!(0xFF, BROADCAST_ID);
    assert!(
        MAX_SCAN_ID < i32::from(BROADCAST_ID),
        "scan ids must stop below the broadcast id"
    );

    for raw in [i32::MIN, -4, -1, 0, 1, 253, 254, 255, 256, 900, i32::MAX] {
        let (start, end) = AppSettings {
            scan_start_id: raw,
            scan_end_id: raw,
            ..AppSettings::default()
        }
        .normalized_scan_range();

        assert!(
            (MIN_SCAN_ID..=MAX_SCAN_ID).contains(&start)
                && (MIN_SCAN_ID..=MAX_SCAN_ID).contains(&end),
            "{raw} normalized to {start}..={end}, outside {MIN_SCAN_ID}..={MAX_SCAN_ID}"
        );
        assert!(
            end < i32::from(BROADCAST_ID),
            "{raw} normalized to an end of {end}, which would ping the broadcast id"
        );
    }
}

/// `LoadAppSettings` treats `0` the way it treats a missing key, because in C# they are the same
/// value. `pingIntervalSeconds` uses a `< 0.1` floor rather than `== 0`.
#[test]
fn app_settings_zero_valued_numbers_keep_the_defaults() {
    let (_directory, paths) = temp_paths();
    write_app_settings(
        &paths,
        r#"{ "lastBaudRate": 0, "responseTimeoutSeconds": 0, "pingIntervalSeconds": 0.05 }"#,
    );

    let settings = AppSettings::load(&paths.app_settings_file());

    assert_eq!(settings.last_baud_rate, 115_200);
    assert_eq!(settings.response_timeout_seconds, 2.0);
    assert_eq!(settings.ping_interval_seconds, 5.0);
}

/// Diverges from WinUI on purpose (operator request "기본설정 켜짐"): last-port auto-connect is on
/// by default, including for a file written before the key existed, while an explicit choice in
/// the file is always kept.
#[test]
fn app_settings_last_port_auto_connect_defaults_on_but_keeps_an_explicit_value() {
    assert!(AppSettings::default().is_last_port_auto_connect_enabled);

    let (_directory, paths) = temp_paths();
    write_app_settings(&paths, r#"{ "lastComPort": "COM3" }"#);
    assert!(AppSettings::load(&paths.app_settings_file()).is_last_port_auto_connect_enabled);

    write_app_settings(
        &paths,
        r#"{ "lastComPort": "COM3", "isLastPortAutoConnectEnabled": false }"#,
    );
    assert!(!AppSettings::load(&paths.app_settings_file()).is_last_port_auto_connect_enabled);

    write_app_settings(
        &paths,
        r#"{ "lastComPort": "COM3", "isLastPortAutoConnectEnabled": true }"#,
    );
    assert!(AppSettings::load(&paths.app_settings_file()).is_last_port_auto_connect_enabled);

    write_app_settings(&paths, "{bad json");
    assert!(AppSettings::load(&paths.app_settings_file()).is_last_port_auto_connect_enabled);
}

/// Turning the toggle off must survive a save/load round trip, and the key is still written as
/// a plain bool.
#[test]
fn app_settings_last_port_auto_connect_off_round_trips() {
    let (_directory, paths) = temp_paths();
    AppSettings {
        is_last_port_auto_connect_enabled: false,
        ..AppSettings::default()
    }
    .save(&paths.app_settings_file())
    .expect("a write");

    let json = fs::read_to_string(paths.app_settings_file()).expect("the written file");
    let value: serde_json::Value = serde_json::from_str(&json).expect("valid json");
    assert_eq!(
        value["isLastPortAutoConnectEnabled"],
        serde_json::Value::Bool(false)
    );
    assert!(!AppSettings::load(&paths.app_settings_file()).is_last_port_auto_connect_enabled);
}

#[test]
fn app_settings_invalid_json_falls_back_to_defaults() {
    let (_directory, paths) = temp_paths();
    write_app_settings(&paths, "{bad json");

    assert_eq!(
        AppSettings::load(&paths.app_settings_file()),
        AppSettings::default()
    );
}

#[test]
fn app_settings_json_uses_the_winui_key_names() {
    let (_directory, paths) = temp_paths();
    AppSettings::default()
        .save(&paths.app_settings_file())
        .expect("a write");

    let json = fs::read_to_string(paths.app_settings_file()).expect("the written file");
    for key in [
        "lastComPort",
        "lastBaudRate",
        "theme",
        "isVirtualModeEnabled",
        "isLastPortAutoConnectEnabled",
        "language",
        "responseTimeoutSeconds",
        "isPeriodicPingEnabled",
        "pingIntervalSeconds",
        "pingCountryCode",
        "pingUtcOffsetMinutes",
        "scanStartId",
        "scanEndId",
        "pingTimeZoneId",
    ] {
        assert!(
            json.contains(&format!("\"{key}\"")),
            "{key} missing from {json}"
        );
    }
}

/// System.Text.Json ignores keys it does not know and does not write them back, so the port
/// does the same: an unknown key survives neither a load nor a save.
#[test]
fn unknown_json_keys_are_ignored_and_not_preserved() {
    let (_directory, paths) = temp_paths();
    write_app_settings(
        &paths,
        r#"{ "lastComPort": "COM7", "somethingNewer": "kept by neither app" }"#,
    );

    let settings = AppSettings::load(&paths.app_settings_file());
    assert_eq!(settings.last_com_port, "COM7");

    settings.save(&paths.app_settings_file()).expect("a write");
    let json = fs::read_to_string(paths.app_settings_file()).expect("the written file");
    assert!(!json.contains("somethingNewer"), "{json}");
}

/// `Directory.CreateDirectory(directory)` before writing — the settings root may not exist yet.
#[test]
fn saving_creates_the_settings_directory() {
    let directory = TempDir::new().expect("a temp directory");
    let paths = SettingsPaths::new(directory.path().join("nested").join("local-data"));

    AppSettings::default()
        .save(&paths.app_settings_file())
        .expect("a write");
    BackendSettings::default()
        .save(&paths.backend_settings_file())
        .expect("a write");

    assert!(paths.app_settings_file().is_file());
    assert!(paths.backend_settings_file().is_file());
}
