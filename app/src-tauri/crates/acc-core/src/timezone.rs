//! The ping-time timezone catalog and the PING time payload factory.
//!
//! Port of `legacy-winui/.../Core/Protocol/PingTimeSettings.cs` — `PingTimeZoneOption`,
//! `PingTimeZoneCatalog` and `PingTimePayloadFactory`. `acc-protocol` deliberately stopped at
//! [`LocalTimestamp`]: turning an IANA zone id into civil fields needs a calendar, and that
//! dependency (`chrono-tz`) belongs here.
//!
//! The ten zones are the same ten, in the same order, as the C# `Options` array; the frontend
//! picker reads [`all`] and the order is what it shows.

use acc_protocol::{LocalTimestamp, PingTimePayload};
use chrono::{DateTime, Datelike, FixedOffset, Offset, TimeZone, Timelike, Utc};
use chrono_tz::{OffsetComponents, Tz};

/// `PingTimeZoneCatalog.DefaultTimeZoneId`.
pub const DEFAULT_TIME_ZONE_ID: &str = "Asia/Seoul";

/// `NormalizeCountryCodeOrDefault`'s fallback, and the country of [`DEFAULT_TIME_ZONE_ID`].
pub const DEFAULT_COUNTRY_CODE: &str = "KR";

/// One selectable zone (`PingTimeZoneOption`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PingTimeZoneOption {
    /// Two-letter country code, upper case.
    pub country_code: &'static str,
    /// Zone name as shown in the picker, e.g. `"Eastern"`.
    pub display_name: &'static str,
    /// IANA zone id, e.g. `"America/New_York"`.
    pub time_zone_id: &'static str,
}

/// `PingTimeZoneCatalog.Options` — the C# list, in its original order.
static OPTIONS: [PingTimeZoneOption; 10] = [
    PingTimeZoneOption::new("KR", "Korea", "Asia/Seoul"),
    PingTimeZoneOption::new("US", "Eastern", "America/New_York"),
    PingTimeZoneOption::new("US", "Central", "America/Chicago"),
    PingTimeZoneOption::new("US", "Mountain", "America/Denver"),
    PingTimeZoneOption::new("US", "Pacific", "America/Los_Angeles"),
    PingTimeZoneOption::new("JP", "Japan", "Asia/Tokyo"),
    PingTimeZoneOption::new("CN", "China", "Asia/Shanghai"),
    PingTimeZoneOption::new("GB", "United Kingdom", "Europe/London"),
    PingTimeZoneOption::new("DE", "Germany", "Europe/Berlin"),
    PingTimeZoneOption::new("FR", "France", "Europe/Paris"),
];

impl PingTimeZoneOption {
    const fn new(
        country_code: &'static str,
        display_name: &'static str,
        time_zone_id: &'static str,
    ) -> Self {
        Self {
            country_code,
            display_name,
            time_zone_id,
        }
    }

    /// The resolved zone; unknown ids fall back to [`DEFAULT_TIME_ZONE_ID`], as in C#.
    pub fn tz(&self) -> Tz {
        resolve_time_zone(Some(self.time_zone_id))
    }

    /// `PingTimeZoneOption.UtcOffsetMinutes` — the *standard* (non-DST) offset, which is what
    /// legacy settings stored and what [`find_by_legacy_offset_or_default`] matches on.
    ///
    /// .NET reads `TimeZoneInfo.BaseUtcOffset`, a property of the zone's current rule.
    /// `base_utc_offset` is the same notion and strips DST, so sampling it at `Utc::now()`
    /// gives a value that does not depend on the time of year.
    pub fn base_utc_offset_minutes(&self) -> i32 {
        let now = Utc::now();
        let components = self.tz().offset_from_utc_datetime(&now.naive_utc());
        (components.base_utc_offset().num_seconds() / 60) as i32
    }

    /// `PingTimeZoneOption.GetUtcOffsetMinutes(utcNow)` — the real offset at `utc_now`, DST
    /// included.
    pub fn utc_offset_minutes_at(&self, utc_now: DateTime<Utc>) -> i32 {
        let offset = self
            .tz()
            .offset_from_utc_datetime(&utc_now.naive_utc())
            .fix();
        offset.local_minus_utc() / 60
    }

    /// `PingTimeZoneOption.OffsetText` at `utc_now`.
    ///
    /// The C# property hard-codes `DateTimeOffset.UtcNow`; the instant is a parameter here so
    /// the value is testable.
    pub fn offset_text_at(&self, utc_now: DateTime<Utc>) -> String {
        format_offset(self.utc_offset_minutes_at(utc_now))
    }

    /// `PingTimeZoneOption.Label` at `utc_now` — `"US Eastern UTC-04:00"`.
    pub fn label_at(&self, utc_now: DateTime<Utc>) -> String {
        format!(
            "{} {} {}",
            self.country_code.to_uppercase(),
            self.display_name,
            self.offset_text_at(utc_now)
        )
    }
}

/// `PingTimeZoneCatalog.All`.
pub fn all() -> &'static [PingTimeZoneOption] {
    &OPTIONS
}

/// `PingTimeZoneCatalog.ResolveTimeZone` — any IANA id chrono-tz knows (not just the ten
/// catalog zones), matched case-insensitively like Windows' `FindSystemTimeZoneById`; unknown or
/// blank ids fall back to Seoul.
pub fn resolve_time_zone(time_zone_id: Option<&str>) -> Tz {
    let id = time_zone_id.unwrap_or_default().trim();
    if !id.is_empty() {
        if let Ok(tz) = id.parse::<Tz>() {
            return tz;
        }
        if let Some(tz) = chrono_tz::TZ_VARIANTS
            .iter()
            .find(|tz| tz.name().eq_ignore_ascii_case(id))
        {
            return *tz;
        }
    }

    DEFAULT_TIME_ZONE_ID
        .parse::<Tz>()
        .expect("Asia/Seoul is a chrono-tz zone")
}

/// The value `settings_patch` stores for `pingTimeZoneId`: the canonical chrono-tz spelling of
/// any IANA id it knows (`"asia/singapore"` → `"Asia/Singapore"`), else Seoul. Unlike
/// [`find_by_time_zone_id_or_default`] this does not limit the choice to the ten catalog zones,
/// so a store region such as `Asia/Singapore` survives the save.
pub fn normalize_time_zone_id(time_zone_id: &str) -> String {
    resolve_time_zone(Some(time_zone_id)).name().to_owned()
}

/// `PingTimeZoneCatalog.GetOptionsForCountry` — case-insensitive, blank/invalid codes read as KR.
pub fn options_for_country(country_code: &str) -> Vec<&'static PingTimeZoneOption> {
    let normalized = normalize_country_code_or_default(country_code);
    OPTIONS
        .iter()
        .filter(|option| option.country_code.eq_ignore_ascii_case(&normalized))
        .collect()
}

/// `PingTimeZoneCatalog.FindByLegacyOffsetOrDefault` — maps a pre-timezone-id setting (country
/// code plus a fixed offset) onto a zone. No match falls back to Seoul.
pub fn find_by_legacy_offset_or_default(
    country_code: &str,
    utc_offset_minutes: i32,
) -> &'static PingTimeZoneOption {
    let normalized = normalize_country_code_or_default(country_code);
    OPTIONS
        .iter()
        .find(|option| {
            option.country_code.eq_ignore_ascii_case(&normalized)
                && option.base_utc_offset_minutes() == utc_offset_minutes
        })
        .unwrap_or_else(|| default_option())
}

/// `PingTimeZoneCatalog.FindByTimeZoneIdOrDefault`.
pub fn find_by_time_zone_id_or_default(time_zone_id: Option<&str>) -> &'static PingTimeZoneOption {
    let id = time_zone_id.unwrap_or_default();
    OPTIONS
        .iter()
        .find(|option| option.time_zone_id.eq_ignore_ascii_case(id))
        .unwrap_or_else(|| default_option())
}

/// `PingTimeZoneCatalog.NormalizeCountryCodeOrDefault` — two ASCII letters upper-cased, else KR.
pub fn normalize_country_code_or_default(country_code: &str) -> String {
    let bytes = country_code.as_bytes();
    if bytes.len() == 2 && bytes[0].is_ascii_alphabetic() && bytes[1].is_ascii_alphabetic() {
        return country_code.to_uppercase();
    }

    DEFAULT_COUNTRY_CODE.to_owned()
}

/// `Options.First(option => option.TimeZoneId == DefaultTimeZoneId)`.
fn default_option() -> &'static PingTimeZoneOption {
    OPTIONS
        .iter()
        .find(|option| option.time_zone_id == DEFAULT_TIME_ZONE_ID)
        .expect("the catalog always contains the default zone")
}

/// `PingTimePayloadFactory.Create(countryCode, timeZoneId, utcNow)` — resolves the zone at
/// `utc_now`, so DST is applied automatically.
pub fn create_ping_time_payload(
    country_code: &str,
    time_zone_id: Option<&str>,
    utc_now: DateTime<Utc>,
) -> PingTimePayload {
    let offset_minutes = zone_offset_minutes(time_zone_id, utc_now);
    create_ping_time_payload_with_offset(country_code, offset_minutes, utc_now)
}

/// `PingTimePayloadFactory.Create(countryCode, utcOffsetMinutes, utcNow)`.
///
/// An offset `chrono` cannot represent (beyond ±24h — only reachable from a hand-edited
/// settings file, since `PingUtcOffsetMinutes` is loaded unvalidated) is read as UTC. C# would
/// have thrown on it.
pub fn create_ping_time_payload_with_offset(
    country_code: &str,
    utc_offset_minutes: i32,
    utc_now: DateTime<Utc>,
) -> PingTimePayload {
    let offset = FixedOffset::east_opt(utc_offset_minutes * 60).unwrap_or_else(|| Utc.fix());
    let local = utc_now.with_timezone(&offset);

    PingTimePayload::new(
        normalize_country_code_or_default(country_code),
        LocalTimestamp {
            year: local.year(),
            month: local.month(),
            day: local.day(),
            hour: local.hour(),
            minute: local.minute(),
            second: local.second(),
            utc_offset_minutes: offset.local_minus_utc() / 60,
        },
    )
}

/// `PingTimePayloadFactory.FormatPreview(countryCode, timeZoneId, utcNow)`.
pub fn format_preview(
    country_code: &str,
    time_zone_id: Option<&str>,
    utc_now: DateTime<Utc>,
) -> String {
    format_preview_with_offset(
        country_code,
        zone_offset_minutes(time_zone_id, utc_now),
        utc_now,
    )
}

/// [`format_preview`] at [`Utc::now()`] — the settings screen's live preview, which has no
/// `utc_now` of its own to inject the way `acc-core`'s tests do.
pub fn format_preview_now(country_code: &str, time_zone_id: Option<&str>) -> String {
    format_preview(country_code, time_zone_id, Utc::now())
}

/// `SettingsViewModel.FormatPingPayloadPreview`, payload bytes only (no 5-byte request header),
/// as a space-separated upper-case hex string — `"01 4B 52 ..."`. Empty if the country code or
/// timestamp cannot fit the wire format (only reachable with a hand-edited settings file, since
/// the UI only ever offers catalog values).
pub fn format_payload_hex_preview(country_code: &str, time_zone_id: Option<&str>) -> String {
    let payload = create_ping_time_payload(country_code, time_zone_id, Utc::now());
    let Ok(packet) =
        acc_protocol::serializer::encode_ping_with_time(acc_protocol::HOST_ID, 1, &payload)
    else {
        return String::new();
    };

    packet[acc_protocol::REQUEST_HEADER_SIZE..]
        .iter()
        .map(|byte| format!("{byte:02X}"))
        .collect::<Vec<_>>()
        .join(" ")
}

/// `PingTimePayloadFactory.FormatPreview(countryCode, utcOffsetMinutes, utcNow)` —
/// `"KR 2026-04-24 15:30:45 UTC+09:00"`.
pub fn format_preview_with_offset(
    country_code: &str,
    utc_offset_minutes: i32,
    utc_now: DateTime<Utc>,
) -> String {
    let payload = create_ping_time_payload_with_offset(country_code, utc_offset_minutes, utc_now);
    let stamp = payload.timestamp;
    format!(
        "{} {:04}-{:02}-{:02} {:02}:{:02}:{:02} {}",
        payload.country_code,
        stamp.year,
        stamp.month,
        stamp.day,
        stamp.hour,
        stamp.minute,
        stamp.second,
        format_offset(utc_offset_minutes)
    )
}

/// `PingTimePayloadFactory.FormatOffset` — `"UTC+09:00"`, `"UTC-04:00"`.
pub fn format_offset(utc_offset_minutes: i32) -> String {
    let sign = if utc_offset_minutes < 0 { '-' } else { '+' };
    let absolute = utc_offset_minutes.abs();
    format!("UTC{sign}{:02}:{:02}", absolute / 60, absolute % 60)
}

/// The DST-applied offset of `time_zone_id` at `utc_now` — any IANA id [`resolve_time_zone`]
/// accepts, unknown ids read as Seoul. Shared by the PING payload and the operating-hours send.
pub fn zone_offset_minutes(time_zone_id: Option<&str>, utc_now: DateTime<Utc>) -> i32 {
    resolve_time_zone(time_zone_id)
        .offset_from_utc_datetime(&utc_now.naive_utc())
        .fix()
        .local_minus_utc()
        / 60
}
