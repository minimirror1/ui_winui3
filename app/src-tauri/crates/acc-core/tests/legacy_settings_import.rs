//! The one-time import of the legacy WinUI3 (MSIX) app's settings (`acc_core::legacy_import`):
//! discovery, tolerant parsing, the mapping table, the overwrite rule, applying, the once-only
//! record and the removal helpers. Every value here is fake; the bearer token is the clearly fake
//! [`FAKE_TOKEN`], and the secret tests assert it never shows up in any printed or serialized form.

use std::fs;
use std::path::Path;
use std::thread::sleep;
use std::time::Duration;

use acc_core::legacy_import::removal::{self, RemovalOutcome};
use acc_core::legacy_import::{
    apply_to_app, apply_to_backend, build_plan, decide_startup, discover, parse_legacy_json,
    read_legacy, record_import, record_removal, removal_allowed, startup_status, Discovery,
    ImportAnswer, ImportPlan, LegacyData, LegacyField, LegacyFile, LegacyImportState, PlanAction,
    RemovalAnswer, SkipReason, StartupPrompt,
};
use acc_core::settings::{AppSettings, BackendSettings};
use tempfile::TempDir;

/// TEST-ONLY fake bearer token. Not a credential.
const FAKE_TOKEN: &str = "FAKE-TEST-TOKEN-not-a-real-secret";

const AT: &str = "2026-12-08T00:00:00Z";

/// A legacy `app-settings.json` as `SettingsService.SaveAppSettings` writes it, with the UTF-8
/// BOM and CRLF line endings Windows tools add.
fn legacy_app_json() -> String {
    let body = r#"{
  "lastComPort": "COM7",
  "lastBaudRate": 57600,
  "theme": "dark",
  "isVirtualModeEnabled": false,
  "isLastPortAutoConnectEnabled": true,
  "language": "en-US",
  "responseTimeoutSeconds": 3.5,
  "isPeriodicPingEnabled": false,
  "pingIntervalSeconds": 10,
  "pingCountryCode": "us",
  "pingUtcOffsetMinutes": -300,
  "scanStartId": 20,
  "scanEndId": 5,
  "pingTimeZoneId": "america/chicago",
  "someFutureKey": { "ignored": true }
}"#;
    format!("\u{feff}{}", body.replace('\n', "\r\n"))
}

fn legacy_backend_json() -> String {
    format!(
        r#"{{
  "IsBackendSyncEnabled": false,
  "backendBaseUrl": "https://legacy.example.invalid/api",
  "backendBearerToken": "{FAKE_TOKEN}",
  "backendStoreId": "store-001",
  "backendStoreName": "Fake Store",
  "backendStoreCountryCode": "kr",
  "backendPcId": "pc-001",
  "backendPcName": "front-desk",
  "backendSoftwareVersion": "1.1.17.1",
  "backendDeviceObjectMappings": {{ "1": "obj-a", "2": "obj-b" }},
  "backendServerObjects": [ {{ "objectId": "obj-a", "objectName": "Dino" }}, {{ "ObjectId": "obj-b", "objectName": null }} ],
  "backendSyncIntervalSeconds": 15
}}"#
    )
    .replace('\n', "\r\n")
}

fn data(app: &str, backend: &str) -> LegacyData {
    LegacyData {
        app: parse_legacy_json(app.as_bytes()),
        backend: parse_legacy_json(backend.as_bytes()),
        has_settings_dat: false,
    }
}

fn full_plan() -> ImportPlan {
    build_plan(
        &data(&legacy_app_json(), &legacy_backend_json()),
        &AppSettings::default(),
        &BackendSettings::default(),
        false,
    )
}

fn action(plan: &ImportPlan, field: LegacyField) -> PlanAction {
    plan.entries
        .iter()
        .find(|entry| entry.field == field)
        .unwrap_or_else(|| panic!("{field:?} has a row"))
        .action
}

// ── discovery ──────────────────────────────────────────────────────────

fn package_dir(local: &Path, suffix: &str) -> std::path::PathBuf {
    local
        .join("Packages")
        .join(format!("AnimatronicsControlCenter_{suffix}"))
}

#[test]
fn nothing_under_local_app_data_is_nothing_found() {
    let local = TempDir::new().unwrap();
    assert_eq!(discover(local.path()), Discovery::NothingFound);
}

#[test]
fn the_msix_local_state_is_found() {
    let local = TempDir::new().unwrap();
    let state = package_dir(local.path(), "abc123").join("LocalState");
    fs::create_dir_all(&state).unwrap();
    fs::write(state.join("app-settings.json"), legacy_app_json()).unwrap();

    let Discovery::Found(source) = discover(local.path()) else {
        panic!("expected a legacy folder");
    };
    assert_eq!(source.root, state);
    assert_eq!(source.candidates, 1);
    assert!(!source.has_settings_dat);
}

#[test]
fn the_unpackaged_folder_is_found_too() {
    let local = TempDir::new().unwrap();
    let root = local.path().join("AnimatronicsControlCenter");
    fs::create_dir_all(&root).unwrap();
    fs::write(root.join("backend-settings.json"), legacy_backend_json()).unwrap();

    let Discovery::Found(source) = discover(local.path()) else {
        panic!("expected a legacy folder");
    };
    assert_eq!(source.root, root);
}

#[test]
fn of_several_folders_the_most_recently_written_wins() {
    let local = TempDir::new().unwrap();
    let older = package_dir(local.path(), "older").join("LocalState");
    let newer = package_dir(local.path(), "aaa-newer").join("LocalState");
    fs::create_dir_all(&older).unwrap();
    fs::create_dir_all(&newer).unwrap();
    fs::write(older.join("app-settings.json"), "{}").unwrap();
    sleep(Duration::from_millis(1100));
    fs::write(newer.join("app-settings.json"), "{}").unwrap();

    let Discovery::Found(source) = discover(local.path()) else {
        panic!("expected a legacy folder");
    };
    assert_eq!(source.root, newer, "newer by mtime, though first by name");
    assert_eq!(source.candidates, 2);
}

#[test]
fn only_settings_dat_is_old_format_only() {
    let local = TempDir::new().unwrap();
    let settings = package_dir(local.path(), "abc").join("Settings");
    fs::create_dir_all(&settings).unwrap();
    fs::write(settings.join("settings.dat"), b"regf").unwrap();

    assert_eq!(discover(local.path()), Discovery::OldFormatOnly);
}

#[test]
fn backend_json_with_settings_dat_skips_app_rows_as_old_format() {
    let local = TempDir::new().unwrap();
    let package = package_dir(local.path(), "abc");
    fs::create_dir_all(package.join("Settings")).unwrap();
    fs::create_dir_all(package.join("LocalState")).unwrap();
    fs::write(package.join("Settings").join("settings.dat"), b"regf").unwrap();
    fs::write(
        package.join("LocalState").join("backend-settings.json"),
        legacy_backend_json(),
    )
    .unwrap();

    let Discovery::Found(source) = discover(local.path()) else {
        panic!("expected a legacy folder");
    };
    assert!(source.has_settings_dat);
    let plan = build_plan(
        &read_legacy(&source),
        &AppSettings::default(),
        &BackendSettings::default(),
        false,
    );
    assert_eq!(
        action(&plan, LegacyField::ComPort),
        PlanAction::Skip(SkipReason::OldFormat)
    );
    assert_eq!(action(&plan, LegacyField::StoreId), PlanAction::Import);
}

// ── parsing ────────────────────────────────────────────────────────────

#[test]
fn bom_crlf_and_any_key_case_parse() {
    let LegacyFile::Parsed(map) = parse_legacy_json(legacy_app_json().as_bytes()) else {
        panic!("parsed");
    };
    assert_eq!(
        map.get("lastcomport").and_then(|v| v.as_str()),
        Some("COM7")
    );
    let LegacyFile::Parsed(map) = parse_legacy_json(legacy_backend_json().as_bytes()) else {
        panic!("parsed");
    };
    assert!(
        map.contains_key("isbackendsyncenabled"),
        "PascalCase key folded"
    );
}

#[test]
fn garbage_is_unreadable_and_skips_its_rows_only() {
    assert_eq!(parse_legacy_json(b"{ truncated"), LegacyFile::Unreadable);
    assert_eq!(parse_legacy_json(b"[1,2]"), LegacyFile::Unreadable);

    let plan = build_plan(
        &data("{ truncated", &legacy_backend_json()),
        &AppSettings::default(),
        &BackendSettings::default(),
        false,
    );
    assert_eq!(
        action(&plan, LegacyField::Theme),
        PlanAction::Skip(SkipReason::UnreadableFile)
    );
    assert_eq!(action(&plan, LegacyField::PcId), PlanAction::Import);
}

// ── the mapping table ──────────────────────────────────────────────────

#[test]
fn the_mapping_table_onto_default_settings() {
    use LegacyField as F;
    let plan = full_plan();
    let expected = [
        (F::ComPort, PlanAction::Import),
        (F::BaudRate, PlanAction::Import),
        (F::Theme, PlanAction::Import),
        (F::VirtualMode, PlanAction::Same),
        (F::AutoConnect, PlanAction::Same),
        (F::Language, PlanAction::Import),
        (F::ResponseTimeout, PlanAction::Import),
        (F::PeriodicPing, PlanAction::Import),
        (F::PingInterval, PlanAction::Import),
        (F::PingCountry, PlanAction::Import),
        (F::PingTimeZone, PlanAction::Import),
        (F::PingUtcOffset, PlanAction::Skip(SkipReason::NoEquivalent)),
        (F::ScanRange, PlanAction::Import),
        (F::BackendSync, PlanAction::Import),
        (F::BaseUrl, PlanAction::Import),
        (F::BearerToken, PlanAction::Import),
        (F::ApiKey, PlanAction::Skip(SkipReason::SecretStore)),
        (F::StoreId, PlanAction::Import),
        (F::StoreName, PlanAction::Import),
        (F::StoreCountry, PlanAction::Import),
        (F::PcId, PlanAction::Import),
        (F::PcName, PlanAction::Import),
        (
            F::SoftwareVersion,
            PlanAction::Skip(SkipReason::NoEquivalent),
        ),
        (F::DeviceObjectMappings, PlanAction::Import),
        (F::ServerObjects, PlanAction::Import),
        (F::SyncInterval, PlanAction::Import),
    ];
    assert_eq!(plan.entries.len(), LegacyField::ALL.len());
    for (field, want) in expected {
        assert_eq!(action(&plan, field), want, "{field:?}");
    }
}

#[test]
fn applying_writes_normalized_values() {
    let plan = full_plan();
    let mut app = AppSettings::default();
    let mut backend = BackendSettings::default();

    assert!(apply_to_app(&plan, &mut app));
    assert!(apply_to_backend(&plan, &mut backend));

    assert_eq!(app.last_com_port, "COM7");
    assert_eq!(app.last_baud_rate, 57_600);
    assert_eq!(app.theme, "Dark");
    assert_eq!(app.language, "en-US");
    assert_eq!(app.response_timeout_seconds, 3.5);
    assert!(!app.is_periodic_ping_enabled);
    assert_eq!(app.ping_interval_seconds, 10.0);
    assert_eq!(app.ping_country_code, "US");
    assert_eq!(app.ping_time_zone_id, "America/Chicago");
    assert_eq!(
        (app.scan_start_id, app.scan_end_id),
        (5, 20),
        "swapped into order"
    );
    assert_eq!(app.launch_at_startup, None, "not a legacy setting");

    assert!(!backend.is_sync_enabled);
    assert_eq!(backend.base_url, "https://legacy.example.invalid/api");
    assert_eq!(backend.bearer_token, FAKE_TOKEN);
    assert_eq!(backend.store_id, "store-001");
    assert_eq!(backend.store_name, "Fake Store");
    assert_eq!(backend.store_country_code, "KR");
    assert_eq!(backend.pc_id, "pc-001");
    assert_eq!(backend.pc_name, "front-desk");
    assert_eq!(backend.software_version, "1.1.1.0", "not imported");
    assert_eq!(
        backend.device_object_mappings.get(&2).map(String::as_str),
        Some("obj-b")
    );
    assert_eq!(backend.server_objects.len(), 2);
    assert_eq!(backend.server_objects[1].object_id, "obj-b");
    assert_eq!(backend.sync_interval_seconds, 15);
}

#[test]
fn a_file_without_ping_time_zone_id_is_migrated_from_country_and_offset() {
    let plan = build_plan(
        &data(
            r#"{"pingCountryCode":"US","pingUtcOffsetMinutes":-480}"#,
            "{}",
        ),
        &AppSettings::default(),
        &BackendSettings::default(),
        false,
    );
    let mut app = AppSettings::default();
    apply_to_app(&plan, &mut app);
    assert_eq!(app.ping_time_zone_id, "America/Los_Angeles");
}

// ── the overwrite rule ─────────────────────────────────────────────────

#[test]
fn user_values_in_the_new_app_are_kept() {
    let app = AppSettings {
        last_com_port: "COM3".to_owned(),
        theme: "Light".to_owned(),
        ..AppSettings::default()
    };
    let backend = BackendSettings {
        store_id: "mine".to_owned(),
        bearer_token: "FAKE-OTHER-TEST-TOKEN".to_owned(),
        ..BackendSettings::default()
    };
    let plan = build_plan(
        &data(&legacy_app_json(), &legacy_backend_json()),
        &app,
        &backend,
        true,
    );

    assert_eq!(action(&plan, LegacyField::ComPort), PlanAction::Keep);
    assert_eq!(action(&plan, LegacyField::Theme), PlanAction::Keep);
    assert_eq!(action(&plan, LegacyField::StoreId), PlanAction::Keep);
    assert_eq!(action(&plan, LegacyField::BearerToken), PlanAction::Keep);
    assert_eq!(
        action(&plan, LegacyField::ApiKey),
        PlanAction::Keep,
        "a key is already stored"
    );

    let (mut app2, mut backend2) = (app.clone(), backend.clone());
    apply_to_app(&plan, &mut app2);
    apply_to_backend(&plan, &mut backend2);
    assert_eq!(app2.last_com_port, "COM3");
    assert_eq!(app2.theme, "Light");
    assert_eq!(backend2.store_id, "mine");
    assert_eq!(backend2.bearer_token, "FAKE-OTHER-TEST-TOKEN");
}

#[test]
fn a_legacy_default_never_undoes_a_new_default() {
    // WinUI's auto-connect default was off; the new app's is on. An untouched legacy `false`
    // must not switch it off.
    let plan = build_plan(
        &data(r#"{"isLastPortAutoConnectEnabled": false}"#, "{}"),
        &AppSettings::default(),
        &BackendSettings::default(),
        false,
    );
    assert_eq!(
        action(&plan, LegacyField::AutoConnect),
        PlanAction::Skip(SkipReason::LegacyDefault)
    );
}

#[test]
fn importing_twice_finds_everything_the_same() {
    let plan = full_plan();
    let mut app = AppSettings::default();
    let mut backend = BackendSettings::default();
    apply_to_app(&plan, &mut app);
    apply_to_backend(&plan, &mut backend);

    let again = build_plan(
        &data(&legacy_app_json(), &legacy_backend_json()),
        &app,
        &backend,
        false,
    );
    assert_eq!(again.counts().imported, 0);
    assert!(!again.touches_app() && !again.touches_backend());
    assert!(!apply_to_app(&again, &mut app));
}

// ── invalid values ─────────────────────────────────────────────────────

#[test]
fn invalid_values_are_skipped_with_a_reason() {
    use LegacyField as F;
    let app = r#"{
      "lastComPort": "", "lastBaudRate": 12345, "theme": "Neon", "language": "fr-FR",
      "responseTimeoutSeconds": 999, "pingIntervalSeconds": "fast", "pingCountryCode": "ZZ",
      "pingTimeZoneId": "Not/AZone", "scanStartId": 0, "scanEndId": 300, "isVirtualModeEnabled": "yes"
    }"#;
    let backend = r#"{
      "backendBaseUrl": "ftp://nope", "backendStoreCountryCode": "XX",
      "backendDeviceObjectMappings": { "0": "host", "3": "obj" },
      "backendServerObjects": [ { "objectName": "no id" } ],
      "backendSyncIntervalSeconds": 0, "backendBearerToken": 42
    }"#;
    let plan = build_plan(
        &data(app, backend),
        &AppSettings::default(),
        &BackendSettings::default(),
        false,
    );
    for field in [
        F::ComPort,
        F::BaudRate,
        F::Theme,
        F::Language,
        F::ResponseTimeout,
        F::PingInterval,
        F::PingCountry,
        F::PingTimeZone,
        F::ScanRange,
        F::VirtualMode,
        F::BaseUrl,
        F::StoreCountry,
        F::DeviceObjectMappings,
        F::ServerObjects,
        F::SyncInterval,
        F::BearerToken,
    ] {
        assert_eq!(
            action(&plan, field),
            PlanAction::Skip(SkipReason::Invalid),
            "{field:?}"
        );
    }
    assert!(!plan.touches_app() && !plan.touches_backend());
}

#[test]
fn absent_and_unset_values_are_missing() {
    let plan = build_plan(
        &data(
            r#"{"lastBaudRate": 0, "responseTimeoutSeconds": 0, "pingIntervalSeconds": 0.05}"#,
            "{}",
        ),
        &AppSettings::default(),
        &BackendSettings::default(),
        false,
    );
    for field in [
        LegacyField::BaudRate,
        LegacyField::ResponseTimeout,
        LegacyField::PingInterval,
        LegacyField::Theme,
    ] {
        assert_eq!(
            action(&plan, field),
            PlanAction::Skip(SkipReason::Missing),
            "{field:?}"
        );
    }
}

#[test]
fn http_urls_are_accepted_as_the_new_app_does() {
    let plan = build_plan(
        &data("{}", r#"{"backendBaseUrl": " http://10.0.0.5:8080 "}"#),
        &AppSettings::default(),
        &BackendSettings::default(),
        false,
    );
    let mut backend = BackendSettings::default();
    apply_to_backend(&plan, &mut backend);
    assert_eq!(backend.base_url, "http://10.0.0.5:8080");
}

// ── secrets ────────────────────────────────────────────────────────────

#[test]
fn the_token_never_appears_in_debug_or_display_values() {
    let legacy = data(&legacy_app_json(), &legacy_backend_json());
    let plan = build_plan(
        &legacy,
        &AppSettings::default(),
        &BackendSettings::default(),
        false,
    );

    assert!(!format!("{plan:?}").contains(FAKE_TOKEN), "plan Debug");
    assert!(
        !format!("{plan:#?}").contains(FAKE_TOKEN),
        "plan pretty Debug"
    );
    assert!(
        !format!("{legacy:?}").contains(FAKE_TOKEN),
        "legacy data Debug"
    );

    let token_row = plan
        .entries
        .iter()
        .find(|entry| entry.field == LegacyField::BearerToken)
        .unwrap();
    let shown = token_row.display();
    assert!(shown.secret);
    assert_eq!(shown.text, None);
    for entry in &plan.entries {
        let shown = entry.display();
        assert!(
            !format!("{shown:?}").contains(FAKE_TOKEN),
            "{:?}",
            entry.field
        );
    }

    // Applying puts it where it belongs; the persisted JSON never carries it (it goes to the
    // secret store).
    let mut backend = BackendSettings::default();
    apply_to_backend(&plan, &mut backend);
    let directory = TempDir::new().unwrap();
    let path = directory.path().join("backend-settings.json");
    let store = acc_core::MemoryApiKeyStore::default();
    backend.save_with(&path, &store).unwrap();
    assert!(!fs::read_to_string(&path).unwrap().contains(FAKE_TOKEN));
}

#[test]
fn a_malformed_token_is_not_echoed() {
    let plan = build_plan(
        &data(
            "{}",
            r#"{"backendBearerToken": ["FAKE-TEST-TOKEN-in-an-array"]}"#,
        ),
        &AppSettings::default(),
        &BackendSettings::default(),
        false,
    );
    let row = plan
        .entries
        .iter()
        .find(|e| e.field == LegacyField::BearerToken)
        .unwrap();
    assert_eq!(row.action, PlanAction::Skip(SkipReason::Invalid));
    assert!(!format!("{plan:?}").contains("FAKE-TEST-TOKEN-in-an-array"));
}

#[test]
fn the_state_file_never_holds_settings_values() {
    let directory = TempDir::new().unwrap();
    let path = directory.path().join("legacy-import-state.json");
    let mut state = LegacyImportState::default();
    record_import(&mut state, ImportAnswer::Imported, AT);
    state.save(&path).unwrap();
    let json = fs::read_to_string(&path).unwrap();
    assert!(!json.contains(FAKE_TOKEN));
    assert!(json.contains("\"legacy_import\""));
    assert!(json.contains("\"imported\""));
    assert_eq!(LegacyImportState::load(&path), state);
}

// ── the once-only state machine ────────────────────────────────────────

#[test]
fn nothing_found_is_recorded_and_never_asked() {
    let mut state = LegacyImportState::default();
    let (prompt, changed) = decide_startup(&mut state, || false, || unreachable!(), AT);
    assert_eq!(prompt, StartupPrompt::None);
    assert!(changed);
    assert_eq!(state.legacy_import.answer, Some(ImportAnswer::NothingFound));
    assert!(!state.legacy_import.asked);

    // Legacy data appearing later does not bring the question back.
    let (prompt, changed) = decide_startup(&mut state, || true, || Some(true), AT);
    assert_eq!(prompt, StartupPrompt::None);
    assert!(!changed);
}

#[test]
fn the_import_question_is_asked_until_answered_then_never() {
    let mut state = LegacyImportState::default();
    assert_eq!(
        decide_startup(&mut state, || true, || None, AT),
        (StartupPrompt::Import, false)
    );
    // The app quit before an answer: asked again.
    assert_eq!(
        decide_startup(&mut state, || true, || None, AT).0,
        StartupPrompt::Import
    );

    assert!(record_import(&mut state, ImportAnswer::Declined, AT));
    assert!(state.legacy_import.asked);
    assert_eq!(
        decide_startup(&mut state, || true, || Some(true), AT).0,
        StartupPrompt::None
    );
}

#[test]
fn esc_is_a_decline_and_never_undoes_an_import() {
    // The dialog's Esc/X handler records the same `Declined`.
    let mut state = LegacyImportState::default();
    record_import(&mut state, ImportAnswer::Imported, AT);
    assert!(!record_import(&mut state, ImportAnswer::Declined, AT));
    assert_eq!(state.legacy_import.answer, Some(ImportAnswer::Imported));
}

#[test]
fn removal_is_offered_only_after_an_import_while_installed() {
    let mut declined = LegacyImportState::default();
    record_import(&mut declined, ImportAnswer::Declined, AT);
    assert_eq!(
        decide_startup(&mut declined, || true, || Some(true), AT).0,
        StartupPrompt::None
    );
    assert!(!removal_allowed(&declined));

    let mut imported = LegacyImportState::default();
    record_import(&mut imported, ImportAnswer::Imported, AT);
    assert!(removal_allowed(&imported));
    assert_eq!(
        decide_startup(&mut imported, || true, || Some(true), AT),
        (StartupPrompt::Removal, false)
    );
    // Could not tell: nothing shown, nothing recorded.
    assert_eq!(
        decide_startup(&mut imported, || true, || None, AT),
        (StartupPrompt::None, false)
    );
    // Already gone: recorded, never offered.
    assert_eq!(
        decide_startup(&mut imported, || true, || Some(false), AT),
        (StartupPrompt::None, true)
    );
    assert_eq!(
        imported.legacy_removal.answer,
        Some(RemovalAnswer::NotInstalled)
    );
    assert_eq!(
        decide_startup(&mut imported, || true, || Some(true), AT).0,
        StartupPrompt::None
    );
}

#[test]
fn a_failed_removal_is_retryable_now_but_not_asked_again() {
    let mut state = LegacyImportState::default();
    record_import(&mut state, ImportAnswer::Imported, AT);
    record_removal(&mut state, RemovalAnswer::Failed, AT);

    assert!(removal_allowed(&state), "retry in the same dialog");
    // Closing after the failure keeps `failed`.
    assert!(!record_removal(&mut state, RemovalAnswer::Declined, AT));
    assert_eq!(state.legacy_removal.answer, Some(RemovalAnswer::Failed));
    // Next launch: not offered.
    assert_eq!(
        decide_startup(&mut state, || true, || Some(true), AT).0,
        StartupPrompt::None
    );

    // A retry that succeeds is recorded.
    assert!(record_removal(&mut state, RemovalAnswer::Removed, AT));
    assert!(!removal_allowed(&state));
}

#[test]
fn a_declined_removal_is_never_offered_again() {
    let mut state = LegacyImportState::default();
    record_import(&mut state, ImportAnswer::Imported, AT);
    record_removal(&mut state, RemovalAnswer::Declined, AT);
    assert!(!removal_allowed(&state));
    assert_eq!(
        decide_startup(&mut state, || true, || Some(true), AT).0,
        StartupPrompt::None
    );
}

#[test]
fn startup_status_reads_and_writes_the_record_file() {
    let local = TempDir::new().unwrap();
    let data_dir = TempDir::new().unwrap();
    let state_file = data_dir.path().join("legacy-import-state.json");

    let status = startup_status(&state_file, local.path(), || unreachable!(), AT).unwrap();
    assert_eq!(status.prompt, StartupPrompt::None);
    assert_eq!(
        LegacyImportState::load(&state_file).legacy_import.answer,
        Some(ImportAnswer::NothingFound)
    );

    // A fresh record with legacy data present: the import question, with its folder.
    fs::remove_file(&state_file).unwrap();
    let root = local.path().join("AnimatronicsControlCenter");
    fs::create_dir_all(&root).unwrap();
    fs::write(root.join("app-settings.json"), legacy_app_json()).unwrap();
    let status = startup_status(&state_file, local.path(), || unreachable!(), AT).unwrap();
    assert_eq!(status.prompt, StartupPrompt::Import);
    assert_eq!(status.source.map(|s| s.root), Some(root));
    assert!(!state_file.exists(), "nothing recorded until answered");
}

#[test]
fn a_corrupt_record_starts_fresh() {
    let directory = TempDir::new().unwrap();
    let path = directory.path().join("legacy-import-state.json");
    fs::write(&path, "{ nope").unwrap();
    assert_eq!(LegacyImportState::load(&path), LegacyImportState::default());
}

// ── removal helpers ────────────────────────────────────────────────────

#[test]
fn the_scripts_target_only_the_legacy_package_for_this_user() {
    for script in [removal::query_script(), removal::remove_script()] {
        assert!(script.contains("Get-AppxPackage -Name 'AnimatronicsControlCenter'"));
        assert!(script.contains("$_.Publisher -eq 'CN=Development'"));
        assert!(!script.contains("-AllUsers"), "current user only");
        assert!(script.contains("$ProgressPreference = 'SilentlyContinue'"));
    }
    assert!(removal::remove_script().contains("Remove-AppxPackage -Package $x.PackageFullName"));
    let args = removal::arguments("x");
    assert_eq!(args, ["-NoProfile", "-NonInteractive", "-Command", "x"]);
}

#[test]
fn powershell_is_taken_from_system_root_when_known() {
    let root = std::path::PathBuf::from("root");
    let path = removal::powershell_path(Some(root.clone()));
    assert_eq!(
        path,
        root.join("System32")
            .join("WindowsPowerShell")
            .join("v1.0")
            .join("powershell.exe")
    );
    assert_eq!(
        removal::powershell_path(None),
        std::path::PathBuf::from("powershell.exe")
    );
}

#[test]
fn removal_results_are_read_from_exit_code_and_output() {
    assert_eq!(
        removal::interpret_removal(Some(0), b"removed\r\n", b""),
        RemovalOutcome::Removed
    );
    assert_eq!(
        removal::interpret_removal(Some(0), b"absent\r\n", b""),
        RemovalOutcome::NotInstalled
    );
    assert_eq!(
        removal::interpret_removal(Some(1), b"", "패키지가 사용 중이에요\r\n".as_bytes()),
        RemovalOutcome::Failed("패키지가 사용 중이에요".to_owned())
    );
    assert_eq!(
        removal::interpret_removal(Some(5), b"", b""),
        RemovalOutcome::Failed("powershell exit code 5".to_owned())
    );
    let long = "e".repeat(2000);
    let RemovalOutcome::Failed(detail) = removal::interpret_removal(Some(1), b"", long.as_bytes())
    else {
        panic!("failed");
    };
    assert_eq!(detail.chars().count(), 500);
}

#[cfg(not(windows))]
#[test]
fn off_windows_the_package_state_is_unknown_and_removal_fails_cleanly() {
    assert_eq!(removal::package_installed(), None);
    assert!(matches!(
        removal::remove_package(),
        RemovalOutcome::Failed(_)
    ));
}

#[test]
fn every_field_has_a_unique_id() {
    let mut ids: Vec<&str> = LegacyField::ALL.iter().map(|field| field.id()).collect();
    ids.sort_unstable();
    ids.dedup();
    assert_eq!(ids.len(), LegacyField::ALL.len());
}
