//! Operating-hours values the SET_OPERATE_TIME / GET_OPERATE_TIME payloads carry.
//!
//! Port of the device-facing half of `legacy-winui/.../Core/OperatingHours/OperatingHoursSchedule.cs`.
//! `FromStoreDetail` / `OperatingHoursDay.FromBackend` are left out on purpose: they parse
//! backend DTOs (`BackendStoreDetailResponse`) and belong with `acc-backend`.

use crate::error::ProtocolError;

/// Monday-first day order. The checksum depends on it, so it is part of the wire contract.
pub const ORDERED_DAYS: [&str; 7] = ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"];

/// One day's opening window, in minutes from midnight.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OperatingHoursDay {
    /// Three-letter day code, e.g. `"MON"`.
    pub day_of_week: String,
    /// Opening time, minutes from midnight.
    pub open_minutes: u16,
    /// Closing time, minutes from midnight.
    pub close_minutes: u16,
}

impl OperatingHoursDay {
    /// Builds a day window.
    pub fn new(day_of_week: impl Into<String>, open_minutes: u16, close_minutes: u16) -> Self {
        Self {
            day_of_week: day_of_week.into(),
            open_minutes,
            close_minutes,
        }
    }

    /// `OperatingHoursDay.Closed` — midnight-to-midnight.
    pub fn closed(day_of_week: impl Into<String>) -> Self {
        Self::new(day_of_week, 0, 0)
    }

    /// `IsClosed` — the firmware reads 00:00–00:00 as "shut all day".
    pub const fn is_closed(&self) -> bool {
        self.open_minutes == 0 && self.close_minutes == 0
    }
}

/// A store schedule as held by the app, checksum included.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OperatingHoursSchedule {
    /// Backend store id.
    pub store_id: String,
    /// Backend store name, when the server sent one.
    pub store_name: Option<String>,
    /// IANA timezone id, when the server sent one.
    pub timezone: Option<String>,
    /// Server-side last-modified stamp, when the server sent one.
    pub modified_at: Option<String>,
    /// Seven days, Monday first.
    pub days: Vec<OperatingHoursDay>,
    /// FNV-1a 32 over the canonical text form; see [`OperatingHoursSchedule::compute_checksum`].
    pub checksum: u32,
}

impl OperatingHoursSchedule {
    /// `ComputeChecksum` — FNV-1a 32 over `"{timezone}|{modified_at}|DAY:open:close…"`.
    ///
    /// Days are sorted into [`ORDERED_DAYS`] order first (unknown codes sort ahead of Monday,
    /// matching `Array.IndexOf` returning -1), so the value does not depend on server ordering.
    pub fn compute_checksum(
        timezone: Option<&str>,
        modified_at: Option<&str>,
        days: &[OperatingHoursDay],
    ) -> u32 {
        let mut builder = String::new();
        builder.push_str(timezone.unwrap_or_default());
        builder.push('|');

        let modified = modified_at.unwrap_or_default();
        if !modified.trim().is_empty() {
            builder.push_str(modified);
        }

        let mut ordered: Vec<&OperatingHoursDay> = days.iter().collect();
        ordered.sort_by_key(|day| ordered_day_index(&day.day_of_week));

        for day in ordered {
            builder.push('|');
            builder.push_str(&normalize_day(&day.day_of_week));
            builder.push(':');
            builder.push_str(&day.open_minutes.to_string());
            builder.push(':');
            builder.push_str(&day.close_minutes.to_string());
        }

        fnv1a32(builder.as_bytes())
    }
}

/// Whether `days` names each day of the week exactly once, in any order.
///
/// SET_OPERATE_TIME always declares seven days, so a shorter list would go out with zero-filled
/// slots (day code 0) — a schedule nobody wrote — and a repeated or unknown code does not describe
/// a week at all. Code about to write a schedule to a device, or to treat a stored one as usable,
/// checks this first instead of letting the gap be filled in with a guess.
pub fn is_complete_week(days: &[OperatingHoursDay]) -> bool {
    days.len() == ORDERED_DAYS.len()
        && ORDERED_DAYS.iter().all(|code| {
            days.iter()
                .filter(|day| normalize_day(&day.day_of_week) == *code)
                .count()
                == 1
        })
}

/// What a device reports for GET_OPERATE_TIME.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OperatingHoursDeviceSchedule {
    /// Offset the device is running on, minutes east of UTC.
    pub timezone_offset_minutes: i32,
    /// Checksum the device stored when it last accepted a schedule.
    pub checksum: u32,
    /// Seven days, in the order the device sent them.
    pub days: Vec<OperatingHoursDay>,
}

/// `BinarySerializer.EncodeDayOfWeek`. Note the C# original does not trim.
pub(crate) fn encode_day_of_week(day_of_week: &str) -> Result<u8, ProtocolError> {
    match day_of_week.to_uppercase().as_str() {
        "MON" => Ok(1),
        "TUE" => Ok(2),
        "WED" => Ok(3),
        "THU" => Ok(4),
        "FRI" => Ok(5),
        "SAT" => Ok(6),
        "SUN" => Ok(7),
        _ => Err(ProtocolError::UnsupportedDayOfWeek(day_of_week.to_owned())),
    }
}

/// `BinaryDeserializer.DecodeDayOfWeek`.
pub(crate) fn decode_day_of_week(value: u8) -> Result<&'static str, ProtocolError> {
    match value {
        1 => Ok("MON"),
        2 => Ok("TUE"),
        3 => Ok("WED"),
        4 => Ok("THU"),
        5 => Ok("FRI"),
        6 => Ok("SAT"),
        7 => Ok("SUN"),
        _ => Err(ProtocolError::InvalidOperatingHoursDay(value)),
    }
}

/// `Array.IndexOf(OrderedDays, …)` — -1 for anything unrecognised.
fn ordered_day_index(day_of_week: &str) -> i32 {
    let normalized = normalize_day(day_of_week);
    ORDERED_DAYS
        .iter()
        .position(|day| *day == normalized)
        .map_or(-1, |index| index as i32)
}

/// `NormalizeDay` — `Trim().ToUpperInvariant()`.
fn normalize_day(day_of_week: &str) -> String {
    day_of_week.trim().to_uppercase()
}

/// FNV-1a 32, wrapping multiply as C# `uint` arithmetic does.
fn fnv1a32(data: &[u8]) -> u32 {
    const OFFSET_BASIS: u32 = 2_166_136_261;
    const PRIME: u32 = 16_777_619;

    let mut hash = OFFSET_BASIS;
    for value in data {
        hash ^= u32::from(*value);
        hash = hash.wrapping_mul(PRIME);
    }
    hash
}
