//! Server-vs-device schedule compare (`OperatingHoursSyncViewModel.ComputeIsDiff` +
//! `BuildCompareResult`), as pure logic so it is testable without a device.
//!
//! Besides the per-day fields, the device's UTC offset is compared with the offset a send would
//! write now: a device still on last season's offset (DST) opens an hour off even though every
//! day reads the same, so that is a diff too.
//!
//! Rows follow the server list. Day codes are matched after trim + upper-case. A device day the
//! server does not name is ignored; on a repeated device day code the first one (wire order) is
//! compared and later copies are ignored.

use super::{normalize_day, OperatingHoursDay, OperatingHoursDeviceSchedule};

/// Open/closed flag differs.
pub const DIFF_FIELD_CLOSED: &str = "closed";
/// Open time differs.
pub const DIFF_FIELD_OPEN: &str = "open";
/// Close time differs.
pub const DIFF_FIELD_CLOSE: &str = "close";
/// The device reported no entry for this server day.
pub const DIFF_FIELD_MISSING: &str = "missing";

/// Overall outcome of a successful device read.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CompareStatus {
    Match,
    Diff,
}

/// One server day against the device's entry for it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CompareDay {
    /// The server's day code, unchanged.
    pub day_of_week: String,
    /// `false` when the device had no entry for this day; device fields are then `0`/`false`.
    pub has_device_data: bool,
    pub server_open_minutes: u16,
    pub server_close_minutes: u16,
    pub server_is_closed: bool,
    pub device_open_minutes: u16,
    pub device_close_minutes: u16,
    pub device_is_closed: bool,
    pub is_diff: bool,
    /// `DIFF_FIELD_*` tokens.
    pub diff_fields: Vec<&'static str>,
}

/// A whole device compare.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CompareResult {
    pub status: CompareStatus,
    pub days: Vec<CompareDay>,
    pub device_timezone_offset_minutes: i32,
    pub expected_timezone_offset_minutes: i32,
    pub timezone_offset_mismatch: bool,
}

/// Compares `server_days` with what the device reported; `expected_offset_minutes` is the UTC
/// offset a send would write right now.
pub fn compare_device_schedule(
    server_days: &[OperatingHoursDay],
    device: &OperatingHoursDeviceSchedule,
    expected_offset_minutes: i32,
) -> CompareResult {
    let (day_status, days) = compare_device_days(server_days, &device.days);
    let timezone_offset_mismatch = device.timezone_offset_minutes != expected_offset_minutes;

    CompareResult {
        status: if timezone_offset_mismatch {
            CompareStatus::Diff
        } else {
            day_status
        },
        days,
        device_timezone_offset_minutes: device.timezone_offset_minutes,
        expected_timezone_offset_minutes: expected_offset_minutes,
        timezone_offset_mismatch,
    }
}

/// The per-day half of [`compare_device_schedule`], for a device schedule that carries no UTC
/// offset — one read from `Setting/MT_SC.TXT` ([`crate::mt_sc`]).
pub fn compare_device_days(
    server_days: &[OperatingHoursDay],
    device_days: &[OperatingHoursDay],
) -> (CompareStatus, Vec<CompareDay>) {
    let days: Vec<CompareDay> = server_days
        .iter()
        .map(|server| {
            let key = normalize_day(&server.day_of_week);
            let device_day = device_days
                .iter()
                .find(|day| normalize_day(&day.day_of_week) == key);
            let diff_fields = device_day.map_or_else(
                || vec![DIFF_FIELD_MISSING],
                |device_day| day_diff_fields(server, device_day),
            );

            CompareDay {
                day_of_week: server.day_of_week.clone(),
                has_device_data: device_day.is_some(),
                server_open_minutes: server.open_minutes,
                server_close_minutes: server.close_minutes,
                server_is_closed: server.is_closed(),
                device_open_minutes: device_day.map_or(0, |day| day.open_minutes),
                device_close_minutes: device_day.map_or(0, |day| day.close_minutes),
                device_is_closed: device_day.is_some_and(OperatingHoursDay::is_closed),
                is_diff: !diff_fields.is_empty(),
                diff_fields,
            }
        })
        .collect();

    let status = if days.iter().any(|day| day.is_diff) {
        CompareStatus::Diff
    } else {
        CompareStatus::Match
    };
    (status, days)
}

/// One minute-based comparison (`docs/migration-status.md` row 231). A closed-flag mismatch is
/// `["closed"]` alone — the times behind a closed day mean nothing.
fn day_diff_fields(server: &OperatingHoursDay, device: &OperatingHoursDay) -> Vec<&'static str> {
    let mut fields = Vec::new();
    let server_closed = server.is_closed();
    let device_closed = device.is_closed();

    if server_closed != device_closed {
        fields.push(DIFF_FIELD_CLOSED);
    } else if !server_closed {
        if server.open_minutes != device.open_minutes {
            fields.push(DIFF_FIELD_OPEN);
        }
        if server.close_minutes != device.close_minutes {
            fields.push(DIFF_FIELD_CLOSE);
        }
    }

    fields
}
