//! Which week a device should hold right now — a pure function of the date, the overrides and the
//! device's weekly baseline.
//!
//! **The rolling window is one rule:** the line of weekday *w* carries the value of the *nearest*
//! date with that weekday, today included. A date D therefore owns its line from D-6 (the day after
//! the previous *w* passed) through D, and D+1 hands the line to D+7 — to another override, or back
//! to the baseline. Applying, restoring, back-to-back overrides and ranges longer than a week all
//! fall out of it.

use chrono::{DateTime, Datelike, Duration, NaiveDate, NaiveDateTime, Utc};

use super::model::{complete, DateOverride, DesiredSource, PartialWeek, Week};
use crate::timezone::resolve_time_zone;

/// How long after local midnight the scheduler's day turns. Devices keep their own clock (set by
/// PING), so a line is not handed over while a device may still be on the previous day.
pub const DATE_BOUNDARY_MINUTES: i64 = 5;

/// Store-local wall time of `now`.
pub fn local_time(now: DateTime<Utc>, time_zone_id: &str) -> NaiveDateTime {
    now.with_timezone(&resolve_time_zone(Some(time_zone_id)))
        .naive_local()
}

/// The store's date as the scheduler counts it: it turns at 00:05 local. Between 00:00 and 00:05
/// that is still yesterday, which keeps yesterday's line in place; today's line is already owned by
/// today either way.
pub fn effective_date(now: DateTime<Utc>, time_zone_id: &str) -> NaiveDate {
    (local_time(now, time_zone_id) - Duration::minutes(DATE_BOUNDARY_MINUTES)).date()
}

/// `today` or the first later date that falls on weekday `index` (0 = Monday).
pub fn nearest_date_with_weekday(today: NaiveDate, index: usize) -> NaiveDate {
    let today_index = i64::from(today.weekday().num_days_from_monday());
    today + Duration::days((index as i64 - today_index).rem_euclid(7))
}

/// The enabled override that owns `date` on this device. Saving refuses overlaps; should a damaged
/// file hold one anyway, the most recently updated wins.
pub fn override_for(
    overrides: &[DateOverride],
    device_id: u8,
    date: NaiveDate,
) -> Option<&DateOverride> {
    overrides
        .iter()
        .filter(|o| o.enabled && o.covers(date) && o.applies_to(device_id))
        .max_by_key(|o| o.updated_at)
}

/// A device's desired week and where each line comes from.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Desired {
    /// `None`: no override owns the line and its baseline is unknown.
    pub lines: PartialWeek,
    pub source: [DesiredSource; 7],
}

impl Desired {
    /// Whether an override owns any line.
    pub fn has_override(&self) -> bool {
        self.source
            .iter()
            .any(|source| matches!(source, DesiredSource::Override { .. }))
    }

    /// The week that may be written, or `None` to hold off: while any line of `baseline` is unknown
    /// — an override's own line included — the write could not be undone.
    pub fn writable(&self, baseline: &PartialWeek) -> Option<Week> {
        complete(baseline)?;
        complete(&self.lines)
    }
}

pub fn desired_lines(
    device_id: u8,
    today: NaiveDate,
    overrides: &[DateOverride],
    baseline: &PartialWeek,
) -> Desired {
    let mut desired = Desired {
        lines: *baseline,
        source: std::array::from_fn(|_| DesiredSource::Baseline),
    };
    for index in 0..7 {
        let date = nearest_date_with_weekday(today, index);
        if let Some(found) = override_for(overrides, device_id, date) {
            desired.lines[index] = Some(found.kind.line());
            desired.source[index] = DesiredSource::Override {
                id: found.id.clone(),
                date,
            };
        }
    }
    desired
}
