//! Port of `legacy-winui/.../AnimatronicsControlCenter.Tests/PingTimeSettingsTests.cs`.
//!
//! `Options_AllHaveResolvableTimeZoneIds` becomes
//! [`every_option_resolves_to_its_own_zone`]: .NET resolves zone ids against the OS tz database,
//! so the C# case guards against a typo that only shows up at runtime on some machines;
//! `chrono-tz` compiles the database in, so the equivalent risk is a typo that silently resolves
//! to the Seoul fallback.

use acc_core::timezone::{self, PingTimeZoneOption};
use acc_protocol::LocalTimestamp;
use chrono::{DateTime, TimeZone, Utc};

fn utc(year: i32, month: u32, day: u32, hour: u32, minute: u32, second: u32) -> DateTime<Utc> {
    Utc.with_ymd_and_hms(year, month, day, hour, minute, second)
        .single()
        .expect("an unambiguous UTC instant")
}

fn option(time_zone_id: &str) -> &'static PingTimeZoneOption {
    timezone::all()
        .iter()
        .find(|option| option.time_zone_id == time_zone_id)
        .expect("a catalog entry")
}

#[test]
fn time_zones_include_multiple_us_offsets() {
    let us_options = timezone::options_for_country("US");

    assert!(us_options.len() >= 4);
    assert!(us_options
        .iter()
        .any(|option| option.base_utc_offset_minutes() == -300));
    assert!(us_options
        .iter()
        .any(|option| option.base_utc_offset_minutes() == -480));
}

#[test]
fn create_payload_uses_selected_offset_and_uppercase_country() {
    let utc_now = utc(2026, 4, 24, 6, 30, 45);

    let payload = timezone::create_ping_time_payload_with_offset("kr", 540, utc_now);

    assert_eq!(payload.country_code, "KR");
    assert_eq!(
        payload.timestamp,
        LocalTimestamp {
            year: 2026,
            month: 4,
            day: 24,
            hour: 15,
            minute: 30,
            second: 45,
            utc_offset_minutes: 540,
        }
    );
}

#[test]
fn format_preview_includes_country_timestamp_and_offset() {
    let utc_now = utc(2026, 4, 24, 6, 30, 45);

    let preview = timezone::format_preview_with_offset("KR", 540, utc_now);

    assert!(preview.contains("KR"), "{preview}");
    assert!(preview.contains("2026-04-24 15:30:45"), "{preview}");
    assert!(preview.contains("UTC+09:00"), "{preview}");
}

// ── IANA zone ids, DST applied automatically ───────────────────────────

#[test]
fn every_option_resolves_to_its_own_zone() {
    for option in timezone::all() {
        assert_eq!(
            option.tz().name(),
            option.time_zone_id,
            "{} fell back to the default zone",
            option.time_zone_id
        );
    }
    assert_eq!(timezone::all().len(), 10);
}

#[test]
fn get_utc_offset_minutes_us_eastern_applies_daylight_saving_time() {
    let eastern = option("America/New_York");

    assert_eq!(
        eastern.utc_offset_minutes_at(utc(2026, 7, 15, 12, 0, 0)),
        -240,
        "US Eastern in July must be UTC-04:00 (DST)."
    );
    assert_eq!(
        eastern.utc_offset_minutes_at(utc(2026, 1, 15, 12, 0, 0)),
        -300,
        "US Eastern in January must be UTC-05:00 (standard)."
    );
}

#[test]
fn get_utc_offset_minutes_korea_has_no_daylight_saving_time() {
    let korea = option("Asia/Seoul");

    assert_eq!(korea.utc_offset_minutes_at(utc(2026, 7, 15, 12, 0, 0)), 540);
    assert_eq!(korea.utc_offset_minutes_at(utc(2026, 1, 15, 12, 0, 0)), 540);
}

#[test]
fn create_payload_with_time_zone_id_applies_dst_offset_at_given_instant() {
    let summer_utc = utc(2026, 7, 15, 6, 30, 45);

    let payload = timezone::create_ping_time_payload("us", Some("America/New_York"), summer_utc);

    assert_eq!(payload.country_code, "US");
    assert_eq!(
        payload.timestamp,
        LocalTimestamp {
            year: 2026,
            month: 7,
            day: 15,
            hour: 2,
            minute: 30,
            second: 45,
            utc_offset_minutes: -240,
        }
    );
}

#[test]
fn create_payload_with_time_zone_id_unknown_id_falls_back_to_seoul() {
    let utc_now = utc(2026, 4, 24, 6, 30, 45);

    let payload = timezone::create_ping_time_payload("KR", Some("Not/AZone"), utc_now);

    assert_eq!(payload.timestamp.utc_offset_minutes, 540);
}

#[test]
fn find_by_legacy_offset_maps_old_settings_to_time_zone_id() {
    assert_eq!(
        timezone::find_by_legacy_offset_or_default("US", -300).time_zone_id,
        "America/New_York"
    );
    assert_eq!(
        timezone::find_by_legacy_offset_or_default("US", -480).time_zone_id,
        "America/Los_Angeles"
    );
    assert_eq!(
        timezone::find_by_legacy_offset_or_default("ZZ", 123).time_zone_id,
        "Asia/Seoul",
        "Unknown legacy settings fall back to KR."
    );
}

#[test]
fn find_by_time_zone_id_or_default_returns_matching_option_or_seoul() {
    assert_eq!(
        timezone::find_by_time_zone_id_or_default(Some("America/Chicago")).time_zone_id,
        "America/Chicago"
    );
    assert_eq!(
        timezone::find_by_time_zone_id_or_default(Some("Not/AZone")).time_zone_id,
        "Asia/Seoul"
    );
    assert_eq!(
        timezone::find_by_time_zone_id_or_default(None).time_zone_id,
        "Asia/Seoul"
    );
}

#[test]
fn normalize_country_code_keeps_two_ascii_letters_and_defaults_the_rest() {
    assert_eq!(timezone::normalize_country_code_or_default("us"), "US");
    assert_eq!(timezone::normalize_country_code_or_default("DE"), "DE");
    assert_eq!(timezone::normalize_country_code_or_default(""), "KR");
    assert_eq!(timezone::normalize_country_code_or_default("USA"), "KR");
    assert_eq!(timezone::normalize_country_code_or_default("K1"), "KR");
}

#[test]
fn format_offset_pads_hours_and_minutes_and_keeps_the_sign() {
    assert_eq!(timezone::format_offset(540), "UTC+09:00");
    assert_eq!(timezone::format_offset(0), "UTC+00:00");
    assert_eq!(timezone::format_offset(-240), "UTC-04:00");
    assert_eq!(timezone::format_offset(-330), "UTC-05:30");
}

/// `PingTimeZoneOption.Label` — what the picker shows, DST included.
#[test]
fn label_reads_country_name_and_current_offset() {
    assert_eq!(
        option("America/New_York").label_at(utc(2026, 7, 15, 12, 0, 0)),
        "US Eastern UTC-04:00"
    );
    assert_eq!(
        option("Asia/Seoul").label_at(utc(2026, 7, 15, 12, 0, 0)),
        "KR Korea UTC+09:00"
    );
}

/// `GetOptionsForCountry` normalises first, so an unusable code lists the Korean zones.
#[test]
fn options_for_country_normalizes_the_code_before_filtering() {
    assert_eq!(timezone::options_for_country("us").len(), 4);
    assert_eq!(timezone::options_for_country("JP").len(), 1);

    let fallback = timezone::options_for_country("nonsense");
    assert_eq!(fallback.len(), 1);
    assert_eq!(fallback[0].time_zone_id, "Asia/Seoul");
}

// ── settings-screen "now" previews (Phase 9g) ──────────────────────────

/// `format_preview_now` is `format_preview` pinned to `Utc::now()` — same shape, just no
/// instant to inject.
#[test]
fn format_preview_now_reads_like_format_preview() {
    let preview = timezone::format_preview_now("KR", Some("Asia/Seoul"));

    assert!(preview.starts_with("KR "), "{preview}");
    assert!(preview.ends_with("UTC+09:00"), "{preview}");
}

/// `SettingsViewModel.FormatPingPayloadPreview`, minus the 5-byte request header: 12 bytes
/// (format tag + country + timestamp + offset), each two upper-case hex digits.
#[test]
fn format_payload_hex_preview_is_twelve_space_separated_hex_bytes() {
    let hex = timezone::format_payload_hex_preview("KR", Some("Asia/Seoul"));
    let bytes: Vec<&str> = hex.split(' ').collect();

    assert_eq!(bytes.len(), 12, "{hex}");
    for byte in bytes {
        assert_eq!(byte.len(), 2, "{hex}");
        assert!(
            byte.chars()
                .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_lowercase()),
            "{hex}"
        );
    }
}

// Store regions outside the ten-zone catalog (T-11 follow-up): any IANA id chrono-tz knows
// resolves to itself, so `Asia/Singapore` is not silently read as Seoul.

#[test]
fn normalize_time_zone_id_accepts_any_iana_zone_in_canonical_spelling() {
    assert_eq!(
        timezone::normalize_time_zone_id("Asia/Singapore"),
        "Asia/Singapore"
    );
    assert_eq!(
        timezone::normalize_time_zone_id("asia/singapore"),
        "Asia/Singapore"
    );
    assert_eq!(
        timezone::normalize_time_zone_id(" America/Chicago "),
        "America/Chicago"
    );
}

#[test]
fn normalize_time_zone_id_falls_back_to_seoul_for_unknown_or_blank_ids() {
    assert_eq!(timezone::normalize_time_zone_id("Not/AZone"), "Asia/Seoul");
    assert_eq!(timezone::normalize_time_zone_id(""), "Asia/Seoul");
    assert_eq!(timezone::normalize_time_zone_id("   "), "Asia/Seoul");
}

#[test]
fn create_payload_with_non_catalog_time_zone_id_uses_that_zones_offset() {
    let utc_now = utc(2026, 4, 24, 6, 30, 45);

    let payload = timezone::create_ping_time_payload("SG", Some("Asia/Singapore"), utc_now);

    assert_eq!(payload.country_code, "SG");
    assert_eq!(
        payload.timestamp,
        LocalTimestamp {
            year: 2026,
            month: 4,
            day: 24,
            hour: 14,
            minute: 30,
            second: 45,
            utc_offset_minutes: 480,
        }
    );
    assert_eq!(
        timezone::zone_offset_minutes(Some("Asia/Singapore"), utc_now),
        480
    );
    assert_eq!(
        timezone::zone_offset_minutes(Some("asia/singapore"), utc_now),
        480
    );
    assert_eq!(timezone::zone_offset_minutes(Some("Not/AZone"), utc_now), 540);
}
