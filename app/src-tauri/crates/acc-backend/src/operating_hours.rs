//! `OperatingHoursSchedule.FromStoreDetail` / `OperatingHoursDay.FromBackend` — deliberately left
//! out of `acc-protocol` (see its `operating_hours` module doc) because they parse
//! [`BackendStoreDetailResponse`], the DTO this crate owns.
//!
//! Port of `legacy-winui/.../Core/OperatingHours/OperatingHoursSchedule.cs`'s `FromStoreDetail`
//! static method, plus the day-list -> `operate_times` direction `OperatingHoursSource.SaveAsync`
//! builds before `UpdateStoreAsync`.
//!
//! **R6 — checksum asymmetry, do not "fix".** [`schedule_from_store_detail`] computes the
//! checksum from the **real** `timezone`/`modified_at` the server sent (`ComputeChecksum(detail
//! .Timezone, detail.ModifiedAt, days)` in C#). The device-push path
//! (`OperatingHoursSyncViewModel.BuildScheduleFromServerDays`, ported in
//! `commands/ops.rs`) always passes `None`/`None` for those two fields, so the two checksums for
//! the same `days` differ whenever the store has a timezone or a modified-at stamp. Device
//! verification intentionally uses the null-metadata checksum; see `docs/migration-plan.md` R6
//! and the pin test below.

use std::collections::HashMap;

use acc_protocol::operating_hours::{OperatingHoursDay, OperatingHoursSchedule, ORDERED_DAYS};

use crate::dto::{BackendStoreDetailResponse, BackendStoreOperateTime};

/// `OperatingHoursSchedule.FromStoreDetail`.
///
/// Groups `operate_times` by day code (trimmed, upper-cased); the first row per day wins ties,
/// matching C#'s `GroupBy(...).First()`. A day absent from the list becomes
/// [`OperatingHoursDay::closed`]. `Err` (naming the day) only when a present day's `"HH:mm"` string
/// is not a time of day 00:00–23:59 — an overnight window still parses, and the send paths refuse it
/// through `acc_protocol::operating_hours::validate_days`.
/// (C# throws `FormatException` there, which `OperatingHoursSource.LoadAsync`'s `catch` turns
/// into a cache-fallback load — the command layer should do the same with this `Err`).
pub fn schedule_from_store_detail(
    detail: &BackendStoreDetailResponse,
) -> Result<OperatingHoursSchedule, String> {
    let mut by_day: HashMap<String, &BackendStoreOperateTime> = HashMap::new();
    if let Some(rows) = &detail.operate_times {
        for row in rows {
            by_day.entry(normalize_day(&row.day_of_week)).or_insert(row);
        }
    }

    let mut days = Vec::with_capacity(ORDERED_DAYS.len());
    for day in ORDERED_DAYS {
        let built = match by_day.get(day) {
            Some(row) => {
                let in_day = |message: String| format!("{day}: {message}");
                OperatingHoursDay::new(
                    day,
                    parse_minutes(&row.open_time).map_err(in_day)?,
                    parse_minutes(&row.close_time).map_err(in_day)?,
                )
            }
            None => OperatingHoursDay::closed(day),
        };
        days.push(built);
    }

    let checksum = OperatingHoursSchedule::compute_checksum(
        detail.timezone.as_deref(),
        detail.modified_at.as_deref(),
        &days,
    );

    Ok(OperatingHoursSchedule {
        store_id: detail.store_id.clone(),
        store_name: detail.store_name.clone(),
        timezone: detail.timezone.clone(),
        modified_at: detail.modified_at.clone(),
        days,
        checksum,
    })
}

/// `OperatingHoursSource.SaveAsync`'s `schedule.Days.Select(day => new BackendStoreOperateTime(
/// day.DayOfWeek, FormatMinutes(day.OpenMinutes), FormatMinutes(day.CloseMinutes)))`. A closed day
/// (`0`/`0`) round-trips as `"00:00"`/`"00:00"`, same as C#'s `FormatMinutes(0)`.
pub fn operate_times_from_days(days: &[OperatingHoursDay]) -> Vec<BackendStoreOperateTime> {
    days.iter()
        .map(|day| BackendStoreOperateTime {
            day_of_week: day.day_of_week.clone(),
            open_time: format_minutes(day.open_minutes),
            close_time: format_minutes(day.close_minutes),
        })
        .collect()
}

/// `OperatingHoursDay.FromBackend`'s `TimeSpan.TryParseExact(value, @"hh\:mm", ...)` — exactly two
/// ASCII digits of hours (`00`–`23`), a colon, exactly two ASCII digits of minutes (`00`–`59`).
/// No sign, no spaces, no `24:00`.
fn parse_minutes(value: &str) -> Result<u16, String> {
    let invalid =
        || format!("Invalid operating-hours time \"{value}\" (expected HH:mm, 00:00-23:59)");
    let bytes = value.as_bytes();
    let [h1, h0, b':', m1, m0] = *bytes else {
        return Err(invalid());
    };
    if ![h1, h0, m1, m0].iter().all(u8::is_ascii_digit) {
        return Err(invalid());
    }
    let hours = u16::from(h1 - b'0') * 10 + u16::from(h0 - b'0');
    let minutes = u16::from(m1 - b'0') * 10 + u16::from(m0 - b'0');
    if hours >= 24 || minutes >= 60 {
        return Err(invalid());
    }
    Ok(hours * 60 + minutes)
}

/// `FormatMinutes` — `TimeSpan.FromMinutes(minutes).ToString(@"hh\:mm")`.
fn format_minutes(minutes: u16) -> String {
    format!("{:02}:{:02}", minutes / 60, minutes % 60)
}

/// `NormalizeDay` — `Trim().ToUpperInvariant()`.
fn normalize_day(day_of_week: &str) -> String {
    day_of_week.trim().to_uppercase()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn detail_with(
        operate_times: Option<Vec<BackendStoreOperateTime>>,
        timezone: Option<&str>,
        modified_at: Option<&str>,
    ) -> BackendStoreDetailResponse {
        BackendStoreDetailResponse {
            store_id: "store-1".to_owned(),
            store_name: Some("Store One".to_owned()),
            country_code: Some("KR".to_owned()),
            pcs: Vec::new(),
            address: None,
            latitude: None,
            longitude: None,
            timezone: timezone.map(str::to_owned),
            operate_times,
            created_at: None,
            modified_at: modified_at.map(str::to_owned),
        }
    }

    fn row(day: &str, open: &str, close: &str) -> BackendStoreOperateTime {
        BackendStoreOperateTime {
            day_of_week: day.to_owned(),
            open_time: open.to_owned(),
            close_time: close.to_owned(),
        }
    }

    #[test]
    fn maps_every_present_day_and_closes_missing_days() {
        let detail = detail_with(
            Some(vec![
                row("MON", "09:00", "22:00"),
                row("tue", "08:30", "21:15"),
            ]),
            Some("Asia/Seoul"),
            Some("2024-01-01T00:00:00Z"),
        );

        let schedule = schedule_from_store_detail(&detail).expect("valid detail parses");

        assert_eq!(schedule.store_id, "store-1");
        assert_eq!(schedule.store_name.as_deref(), Some("Store One"));
        assert_eq!(schedule.days.len(), 7);
        assert_eq!(schedule.days[0].day_of_week, "MON");
        assert_eq!(schedule.days[0].open_minutes, 540);
        assert_eq!(schedule.days[0].close_minutes, 1320);
        // Case-insensitive day match.
        assert_eq!(schedule.days[1].day_of_week, "TUE");
        assert_eq!(schedule.days[1].open_minutes, 510);
        assert_eq!(schedule.days[1].close_minutes, 1275);
        // Every other day defaults to closed.
        for day in &schedule.days[2..] {
            assert!(day.is_closed());
        }
    }

    #[test]
    fn duplicate_rows_for_the_same_day_keep_the_first() {
        let detail = detail_with(
            Some(vec![
                row("MON", "09:00", "22:00"),
                row("MON", "00:00", "23:00"),
            ]),
            None,
            None,
        );

        let schedule = schedule_from_store_detail(&detail).expect("valid detail parses");

        assert_eq!(schedule.days[0].open_minutes, 540);
        assert_eq!(schedule.days[0].close_minutes, 1320);
    }

    #[test]
    fn no_operate_times_closes_every_day() {
        let detail = detail_with(None, None, None);
        let schedule = schedule_from_store_detail(&detail).expect("empty list still parses");
        assert!(schedule.days.iter().all(OperatingHoursDay::is_closed));
    }

    #[test]
    fn malformed_time_is_rejected() {
        let detail = detail_with(Some(vec![row("MON", "9:00", "22:00")]), None, None);
        assert!(schedule_from_store_detail(&detail).is_err());
    }

    #[test]
    fn parse_minutes_accepts_only_00_00_through_23_59() {
        for (value, minutes) in [("00:00", 0), ("23:59", 1439), ("09:30", 570)] {
            assert_eq!(parse_minutes(value), Ok(minutes), "{value}");
        }
        for value in [
            "24:00",
            "99:59",
            "+9:00",
            "9:00",
            "09:60",
            "0a:00",
            " 9:00",
            "09:00 ",
            "٠٩:٠٠",
            "09-00",
            "",
            "0900",
            "-1:00",
        ] {
            let error = parse_minutes(value).expect_err(value);
            assert!(error.contains("00:00-23:59"), "{value}: {error}");
        }
    }

    /// A server value of 24:00 or later goes down the load's parse-error path, naming the day.
    #[test]
    fn an_hour_of_24_or_more_from_the_server_is_rejected_with_the_day() {
        let detail = detail_with(Some(vec![row("TUE", "09:00", "24:00")]), None, None);
        let error = schedule_from_store_detail(&detail).unwrap_err();
        assert!(error.starts_with("TUE: "), "{error}");
        assert!(error.contains("\"24:00\""), "{error}");
    }

    /// Overnight data already stored on the server still loads (the screen marks it invalid and
    /// blocks sending); only values that are not a time of day at all fail the parse.
    #[test]
    fn stored_overnight_hours_still_load() {
        let detail = detail_with(Some(vec![row("MON", "22:00", "02:00")]), None, None);
        let schedule = schedule_from_store_detail(&detail).expect("overnight parses");
        assert_eq!(schedule.days[0].open_minutes, 1320);
        assert_eq!(schedule.days[0].close_minutes, 120);
    }

    #[test]
    fn operate_times_from_days_round_trips_through_hh_mm() {
        let days = vec![
            OperatingHoursDay::new("MON", 540, 1320),
            OperatingHoursDay::closed("TUE"),
        ];
        let times = operate_times_from_days(&days);
        assert_eq!(times[0].open_time, "09:00");
        assert_eq!(times[0].close_time, "22:00");
        assert_eq!(times[1].open_time, "00:00");
        assert_eq!(times[1].close_time, "00:00");
    }

    /// R6 pin: the real-metadata checksum `schedule_from_store_detail` computes must differ from
    /// the null-metadata checksum the device-push path computes for the identical `days`, as long
    /// as the store has a timezone or a modified-at stamp. If this test ever fails because the two
    /// became equal, something "fixed" the asymmetry — see the module doc and `docs/migration-plan
    /// .md` R6 before touching either call site.
    #[test]
    fn r6_checksum_asymmetry_is_preserved() {
        let detail = detail_with(
            Some(vec![row("MON", "09:00", "22:00")]),
            Some("Asia/Seoul"),
            Some("2024-01-01T00:00:00Z"),
        );
        let schedule = schedule_from_store_detail(&detail).expect("valid detail parses");

        let device_push_checksum =
            OperatingHoursSchedule::compute_checksum(None, None, &schedule.days);

        assert_ne!(
            schedule.checksum, device_push_checksum,
            "FromStoreDetail and the null-metadata device-push checksum must stay different (R6)"
        );
    }

    /// Same asymmetry, degenerate case: with no timezone/modified-at at all the two paths happen
    /// to agree, which is expected (both hash the same `"|DAY:..."` string) and not a regression.
    #[test]
    fn r6_asymmetry_collapses_when_store_has_no_metadata() {
        let detail = detail_with(Some(vec![row("MON", "09:00", "22:00")]), None, None);
        let schedule = schedule_from_store_detail(&detail).expect("valid detail parses");

        let device_push_checksum =
            OperatingHoursSchedule::compute_checksum(None, None, &schedule.days);

        assert_eq!(schedule.checksum, device_push_checksum);
    }
}
