//! Port of `legacy-winui/.../AnimatronicsControlCenter.Tests/OperatingHoursCacheTests.cs`.

use std::fs;

use acc_core::ops_cache;
use acc_core::paths::SettingsPaths;
use acc_protocol::operating_hours::{OperatingHoursDay, OperatingHoursSchedule};
use tempfile::TempDir;

fn temp_paths() -> (TempDir, SettingsPaths) {
    let directory = TempDir::new().expect("a temp directory");
    let paths = SettingsPaths::new(directory.path().join("local-data"));
    (directory, paths)
}

/// `OperatingHoursCacheTests.TestSchedule` — weekdays 09:00–18:00, closed at the weekend.
fn test_schedule() -> OperatingHoursSchedule {
    let days = vec![
        OperatingHoursDay::new("MON", 540, 1080),
        OperatingHoursDay::new("TUE", 540, 1080),
        OperatingHoursDay::new("WED", 540, 1080),
        OperatingHoursDay::new("THU", 540, 1080),
        OperatingHoursDay::new("FRI", 540, 1080),
        OperatingHoursDay::new("SAT", 0, 0),
        OperatingHoursDay::new("SUN", 0, 0),
    ];
    let checksum = OperatingHoursSchedule::compute_checksum(
        Some("Asia/Seoul"),
        Some("2026-02-26T01:49:43.727Z"),
        &days,
    );

    OperatingHoursSchedule {
        store_id: "store-1".to_owned(),
        store_name: Some("Seoul Store".to_owned()),
        timezone: Some("Asia/Seoul".to_owned()),
        modified_at: Some("2026-02-26T01:49:43.727Z".to_owned()),
        days,
        checksum,
    }
}

#[test]
fn save_writes_operating_hours_cache_next_to_backend_settings() {
    let (_directory, paths) = temp_paths();

    ops_cache::save(&paths.operating_hours_cache_file(), &test_schedule()).expect("a write");

    assert!(paths.operating_hours_cache_file().is_file());
    assert_eq!(
        paths.operating_hours_cache_file().parent(),
        paths.backend_settings_file().parent()
    );
}

#[test]
fn save_does_not_write_the_computed_closed_flag() {
    let (_directory, paths) = temp_paths();

    ops_cache::save(&paths.operating_hours_cache_file(), &test_schedule()).expect("a write");

    let json = fs::read_to_string(paths.operating_hours_cache_file()).expect("the written file");
    assert!(!json.contains("isClosed"), "{json}");
    assert!(!json.contains("IsClosed"), "{json}");
}

#[test]
fn load_returns_the_saved_schedule() {
    let (_directory, paths) = temp_paths();
    let schedule = test_schedule();

    ops_cache::save(&paths.operating_hours_cache_file(), &schedule).expect("a write");
    let loaded = ops_cache::load(&paths.operating_hours_cache_file()).expect("a schedule");

    assert_eq!(loaded, schedule);
    assert_eq!(loaded.store_id, "store-1");
    assert_eq!(loaded.checksum, schedule.checksum);
    assert_eq!(loaded.days.len(), 7);
}

#[test]
fn load_missing_or_corrupt_file_returns_none() {
    let (_directory, paths) = temp_paths();

    assert!(ops_cache::load(&paths.operating_hours_cache_file()).is_none());

    fs::create_dir_all(paths.root()).expect("the settings directory");
    fs::write(paths.operating_hours_cache_file(), "{bad json").expect("the corrupt file");

    assert!(ops_cache::load(&paths.operating_hours_cache_file()).is_none());
}

/// The JSON keys are the contract with the installed WinUI app, and a schedule written by one
/// app has to load in the other.
#[test]
fn the_cache_file_uses_the_winui_key_names() {
    let (_directory, paths) = temp_paths();

    ops_cache::save(&paths.operating_hours_cache_file(), &test_schedule()).expect("a write");

    let json = fs::read_to_string(paths.operating_hours_cache_file()).expect("the written file");
    for key in [
        "storeId",
        "storeName",
        "timezone",
        "modifiedAt",
        "days",
        "dayOfWeek",
        "openMinutes",
        "closeMinutes",
        "checksum",
    ] {
        assert!(
            json.contains(&format!("\"{key}\"")),
            "{key} missing from {json}"
        );
    }
}

/// A schedule the WinUI app wrote has to load here, byte for byte as System.Text.Json emitted it.
#[test]
fn a_winui_written_cache_file_loads() {
    let (_directory, paths) = temp_paths();
    fs::create_dir_all(paths.root()).expect("the settings directory");
    fs::write(
        paths.operating_hours_cache_file(),
        r#"{
  "storeId": "store-1",
  "storeName": "Seoul Store",
  "timezone": "Asia/Seoul",
  "modifiedAt": "2026-02-26T01:49:43.727Z",
  "days": [
    { "dayOfWeek": "MON", "openMinutes": 540, "closeMinutes": 1080 },
    { "dayOfWeek": "TUE", "openMinutes": 540, "closeMinutes": 1080 },
    { "dayOfWeek": "WED", "openMinutes": 540, "closeMinutes": 1080 },
    { "dayOfWeek": "THU", "openMinutes": 540, "closeMinutes": 1080 },
    { "dayOfWeek": "FRI", "openMinutes": 540, "closeMinutes": 1080 },
    { "dayOfWeek": "SAT", "openMinutes": 0, "closeMinutes": 0 },
    { "dayOfWeek": "SUN", "openMinutes": 0, "closeMinutes": 0 }
  ],
  "checksum": 2916145287
}"#,
    )
    .expect("the WinUI-shaped file");

    let loaded = ops_cache::load(&paths.operating_hours_cache_file()).expect("a schedule");

    assert_eq!(loaded.days, test_schedule().days);
    assert_eq!(loaded.store_name.as_deref(), Some("Seoul Store"));
    assert_eq!(loaded.checksum, test_schedule().checksum);
    assert!(loaded.days[5].is_closed());
}

/// `storeName` / `timezone` / `modifiedAt` are `string?` in C#, so a null has to survive.
#[test]
fn null_optional_fields_round_trip() {
    let (_directory, paths) = temp_paths();
    let schedule = OperatingHoursSchedule {
        store_name: None,
        timezone: None,
        modified_at: None,
        ..test_schedule()
    };

    ops_cache::save(&paths.operating_hours_cache_file(), &schedule).expect("a write");
    let loaded = ops_cache::load(&paths.operating_hours_cache_file()).expect("a schedule");

    assert_eq!(loaded, schedule);
}

/// Saving creates the settings directory, as `Directory.CreateDirectory` does in C#.
#[test]
fn saving_creates_the_settings_directory() {
    let (_directory, paths) = temp_paths();
    assert!(!paths.root().exists());

    ops_cache::save(&paths.operating_hours_cache_file(), &test_schedule()).expect("a write");

    assert!(paths.root().is_dir());
}

/// A cache that does not hold all seven days is as good as corrupt: the screen would fill the
/// missing days in as 09:00–22:00 and offer the result for sending to a device.
#[test]
fn load_rejects_a_cache_that_is_not_a_full_week() {
    let (_directory, paths) = temp_paths();
    let file = paths.operating_hours_cache_file();

    let short: Vec<OperatingHoursDay> = test_schedule().days.into_iter().take(5).collect();
    for days in [Vec::new(), short] {
        let schedule = OperatingHoursSchedule {
            days,
            ..test_schedule()
        };
        ops_cache::save(&file, &schedule).expect("a write");

        assert!(
            ops_cache::load(&file).is_none(),
            "a cache with {} days loaded",
            schedule.days.len()
        );
    }

    ops_cache::save(&file, &test_schedule()).expect("a write");
    assert!(ops_cache::load(&file).is_some());
}

/// Audit B3: the cache is one file for every store, so after the settings switch from store A to
/// store B a failed load must not offer A's hours as B's.
#[test]
fn load_for_store_ignores_a_cache_saved_for_another_store() {
    let (_directory, paths) = temp_paths();
    let file = paths.operating_hours_cache_file();

    ops_cache::save_for_store(&file, "store-A", &test_schedule()).expect("a write");

    assert!(ops_cache::load_for_store(&file, "store-B").is_none());
    assert_eq!(
        ops_cache::load_for_store(&file, "store-A"),
        Some(test_schedule())
    );
}

/// The marker is the configured id, so a server that answers with its own canonical id (here
/// `store-1`) still matches the store the settings asked for — and only that one.
#[test]
fn load_for_store_matches_the_configured_id_not_the_server_id() {
    let (_directory, paths) = temp_paths();
    let file = paths.operating_hours_cache_file();

    ops_cache::save_for_store(&file, "configured-7", &test_schedule()).expect("a write");

    assert!(ops_cache::load_for_store(&file, "configured-7").is_some());
    assert!(ops_cache::load_for_store(&file, "store-1").is_none());
}

/// A file from before the marker (or from the WinUI app) is used only when its own `storeId`
/// proves it belongs to the configured store.
#[test]
fn load_for_store_accepts_a_legacy_file_only_for_its_own_store_id() {
    let (_directory, paths) = temp_paths();
    let file = paths.operating_hours_cache_file();

    ops_cache::save(&file, &test_schedule()).expect("a write");
    let json = fs::read_to_string(&file).expect("the written file");
    assert!(!json.contains("configuredStoreId"), "{json}");

    assert_eq!(
        ops_cache::load_for_store(&file, "store-1"),
        Some(test_schedule())
    );
    assert!(ops_cache::load_for_store(&file, "store-2").is_none());
}

#[test]
fn load_for_store_still_rejects_missing_corrupt_and_short_caches() {
    let (_directory, paths) = temp_paths();
    let file = paths.operating_hours_cache_file();

    assert!(ops_cache::load_for_store(&file, "store-A").is_none());

    fs::create_dir_all(paths.root()).expect("the settings directory");
    fs::write(&file, "{bad json").expect("the corrupt file");
    assert!(ops_cache::load_for_store(&file, "store-A").is_none());

    let short = OperatingHoursSchedule {
        days: test_schedule().days.into_iter().take(5).collect(),
        ..test_schedule()
    };
    ops_cache::save_for_store(&file, "store-A", &short).expect("a write");
    assert!(ops_cache::load_for_store(&file, "store-A").is_none());
}

/// The marker is an extra key; the C#-shaped keys and the plain `load` keep working.
#[test]
fn a_marked_cache_still_loads_through_the_plain_loader() {
    let (_directory, paths) = temp_paths();
    let file = paths.operating_hours_cache_file();

    ops_cache::save_for_store(&file, "store-A", &test_schedule()).expect("a write");

    let json = fs::read_to_string(&file).expect("the written file");
    assert!(
        json.contains("\"configuredStoreId\": \"store-A\""),
        "{json}"
    );
    assert_eq!(ops_cache::load(&file), Some(test_schedule()));
}

/// Audit I1 — both writers replace the cache via tmp + rename. A hard link to the old file keeps
/// the old bytes only if the write never truncated that inode in place.
#[test]
fn save_and_save_for_store_replace_the_file_atomically() {
    let (_directory, paths) = temp_paths();
    let file = paths.operating_hours_cache_file();
    fs::create_dir_all(paths.root()).expect("the settings directory");

    type Writer = fn(&std::path::Path) -> Result<(), acc_core::SettingsError>;
    let writers: [Writer; 2] = [
        |file| ops_cache::save(file, &test_schedule()),
        |file| ops_cache::save_for_store(file, "store-1", &test_schedule()),
    ];
    for (index, write) in writers.iter().enumerate() {
        fs::write(&file, "OLD").expect("the old cache");
        let link = paths.root().join(format!("hard-link-{index}"));
        fs::hard_link(&file, &link).expect("a hard link");

        write(&file).expect("a write");

        assert_eq!(fs::read_to_string(&link).expect("the link"), "OLD", "writer {index}");
        assert_eq!(ops_cache::load(&file), Some(test_schedule()), "writer {index}");
        assert!(!file.with_extension("json.tmp").exists(), "writer {index}: no stray .tmp");
    }
}
