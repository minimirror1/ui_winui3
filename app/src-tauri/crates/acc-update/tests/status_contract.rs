//! The JSON the frontend reads. `tests/fixtures/updater-status.golden.json` is the contract: this
//! test proves Rust produces exactly that shape, and `app/src/ipc/updater.test.ts` proves the
//! TypeScript mirror has exactly those keys. Change the fixture and both sides must follow.

use acc_update::config::NotConfiguredReason;
use acc_update::safe_mode::SafeModeReason;
use acc_update::scheduler::BusyReason;
use acc_update::status::{
    AvailableKind, AvailableUpdate, DownloadProgress, ErrorStage, UpdateError, UpdateState,
    UpdaterStatus,
};
use chrono::DateTime;

const GOLDEN: &str = include_str!("fixtures/updater-status.golden.json");

fn full_status() -> UpdaterStatus {
    UpdaterStatus {
        state: UpdateState::Downloading,
        current_version: "1.1.19".into(),
        channel: "stable".into(),
        last_check_at: DateTime::parse_from_rfc3339("2026-11-10T01:02:03Z")
            .ok()
            .map(Into::into),
        available: Some(AvailableUpdate {
            version: "1.1.20".into(),
            notes: Some("Release notes".into()),
            force: false,
            kind: AvailableKind::Update,
            pub_date: DateTime::parse_from_rfc3339("2026-11-09T00:00:00Z")
                .ok()
                .map(Into::into),
        }),
        progress: Some(DownloadProgress {
            downloaded: 1_048_576,
            total: Some(4_194_304),
        }),
        error: Some(
            UpdateError::new(ErrorStage::Tls, "certificate expired")
                .with_endpoint("https://updates.example.com/acc/stable/latest.json")
                .with_elapsed_ms(123),
        ),
        required: true,
        not_configured_reason: Some(NotConfiguredReason::EmptyPubkey),
        safe_mode: Some(SafeModeReason::CrashLoop),
        waiting_for: vec![BusyReason::MotionTransfer, BusyReason::RelayUnlock],
        launch_failure: Some("panic at lib.rs:1:1: boom".into()),
    }
}

#[test]
fn rust_serializes_exactly_the_golden_shape() {
    let golden: serde_json::Value = serde_json::from_str(GOLDEN).unwrap();
    assert_eq!(serde_json::to_value(full_status()).unwrap(), golden);
}

#[test]
fn the_golden_shape_deserializes_back_to_the_same_status() {
    let parsed: UpdaterStatus = serde_json::from_str(GOLDEN).unwrap();
    assert_eq!(parsed, full_status());
}

#[test]
fn absent_values_serialize_as_null_not_missing_so_the_typescript_keys_are_stable() {
    let json = serde_json::to_value(UpdaterStatus::new("1.1.19", "stable")).unwrap();
    let golden: serde_json::Value = serde_json::from_str(GOLDEN).unwrap();
    let mut keys: Vec<_> = json.as_object().unwrap().keys().cloned().collect();
    let mut golden_keys: Vec<_> = golden.as_object().unwrap().keys().cloned().collect();
    keys.sort();
    golden_keys.sort();
    assert_eq!(keys, golden_keys);
    assert!(json["available"].is_null() && json["progress"].is_null() && json["error"].is_null());
    assert_eq!(json["waitingFor"], serde_json::json!([]));
}
