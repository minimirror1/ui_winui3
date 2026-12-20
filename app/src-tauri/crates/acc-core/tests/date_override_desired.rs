//! The rolling seven-day window (proposal §4.4) as a pure function.

use acc_core::date_override::desired::{desired_lines, effective_date, nearest_date_with_weekday};
use acc_core::date_override::{
    ConflictExclusion, DateOverride, DesiredSource, LineValue, OverrideKind, PartialWeek, Scope,
};
use chrono::{DateTime, Datelike, Duration, NaiveDate, TimeZone, Utc};

const WEEKLY: LineValue = LineValue::open(630, 1320);
const BASELINE: PartialWeek = [Some(WEEKLY); 7];
const DEVICE: u8 = 1;
const FRI: usize = 4;

fn date(year: i32, month: u32, day: u32) -> NaiveDate {
    NaiveDate::from_ymd_opt(year, month, day).unwrap()
}

fn stamp(hour: u32) -> DateTime<Utc> {
    Utc.with_ymd_and_hms(2026, 12, 1, hour, 0, 0).unwrap()
}

fn closed(id: &str, from: NaiveDate, to: NaiveDate) -> DateOverride {
    DateOverride {
        id: id.to_owned(),
        title: id.to_owned(),
        kind: OverrideKind::Closed,
        date_from: from,
        date_to: to,
        scope: Scope::All,
        conflict_exclusions: Vec::new(),
        enabled: true,
        created_at: stamp(0),
        updated_at: stamp(0),
        actor: "operator".to_owned(),
    }
}

/// Which override owns each line on `today`, Monday first; "" = the weekly baseline.
fn owners(today: NaiveDate, overrides: &[DateOverride]) -> [String; 7] {
    let desired = desired_lines(DEVICE, today, overrides, &BASELINE);
    std::array::from_fn(|index| match &desired.source[index] {
        DesiredSource::Override { id, date } => {
            assert_eq!(*date, nearest_date_with_weekday(today, index));
            assert_eq!(desired.lines[index], Some(LineValue::CLOSED));
            id.clone()
        }
        DesiredSource::Baseline => {
            assert_eq!(desired.lines[index], Some(WEEKLY));
            String::new()
        }
    })
}

#[test]
fn one_date_owns_its_line_from_six_days_before_until_the_day_itself() {
    let christmas = date(2026, 12, 25); // a Friday
    let overrides = [closed("xmas", christmas, christmas)];
    for offset in -10i64..=10 {
        let today = christmas + Duration::days(offset);
        let mut expected = <[String; 7]>::default();
        if (-6..=0).contains(&offset) {
            expected[FRI] = "xmas".to_owned();
        }
        assert_eq!(owners(today, &overrides), expected, "D{offset:+}");
    }
}

#[test]
fn back_to_back_weeks_hand_the_line_over_without_a_restore() {
    let overrides = [
        closed("xmas", date(2026, 12, 25), date(2026, 12, 25)),
        closed("new-year", date(2027, 1, 1), date(2027, 1, 1)),
    ];
    assert_eq!(owners(date(2026, 12, 25), &overrides)[FRI], "xmas");
    assert_eq!(owners(date(2026, 12, 26), &overrides)[FRI], "new-year");
    assert_eq!(owners(date(2027, 1, 1), &overrides)[FRI], "new-year");
    assert_eq!(owners(date(2027, 1, 2), &overrides)[FRI], "");
}

#[test]
fn a_nine_day_range_fills_the_week_and_empties_it_day_by_day() {
    let first = date(2026, 12, 25);
    let last = date(2027, 1, 2);
    let overrides = [closed("break", first, last)];
    for offset in -8i64..=10 {
        let today = first + Duration::days(offset);
        let expected = (0..7)
            .map(|ahead| today + Duration::days(ahead))
            .filter(|day| (first..=last).contains(day))
            .count();
        let owned = owners(today, &overrides);
        let count = owned.iter().filter(|id| !id.is_empty()).count();
        assert_eq!(count, expected, "{today}");
    }
    let today = date(2026, 12, 31); // Thursday: the 31st, the 1st and the 2nd are left
    let owned = owners(today, &overrides);
    let index = today.weekday().num_days_from_monday() as usize;
    assert_eq!(index, 3);
    assert_eq!(owned, ["", "", "", "break", "break", "break", ""]);
}

#[test]
fn scope_exclusions_and_the_switch_are_honoured() {
    let day = date(2026, 12, 25);
    let base = closed("x", day, day);
    let included = |o: DateOverride| !owners(day, &[o])[FRI].is_empty();
    assert!(included(base.clone()));
    let scoped = |scope| DateOverride {
        scope,
        ..base.clone()
    };
    let ids = |device_ids: &[u8]| device_ids.to_vec();
    assert!(included(scoped(Scope::Include {
        device_ids: ids(&[1])
    })));
    assert!(!included(scoped(Scope::Include {
        device_ids: ids(&[2])
    })));
    assert!(!included(scoped(Scope::Exclude {
        device_ids: ids(&[1])
    })));
    assert!(included(scoped(Scope::Exclude {
        device_ids: ids(&[2])
    })));
    assert!(!included(DateOverride {
        enabled: false,
        ..base.clone()
    }));
    let exclusion = |device_id| ConflictExclusion {
        device_id,
        at: stamp(1),
        actor: "operator".to_owned(),
    };
    assert!(!included(DateOverride {
        conflict_exclusions: vec![exclusion(1)],
        ..base.clone()
    }));
    assert!(included(DateOverride {
        conflict_exclusions: vec![exclusion(2)],
        ..base
    }));
}

#[test]
fn of_two_overrides_on_one_date_the_last_edited_wins() {
    let day = date(2026, 12, 25);
    let newer = DateOverride {
        updated_at: stamp(5),
        ..closed("newer", day, day)
    };
    let older = closed("older", day, day);
    assert_eq!(owners(day, &[newer.clone(), older.clone()])[FRI], "newer");
    assert_eq!(owners(day, &[older, newer])[FRI], "newer");
}

/// §6.6: without a baseline there is nothing to restore to, so there is nothing to write either.
#[test]
fn the_scheduler_never_writes_when_the_baseline_is_unknown() {
    let day = date(2026, 12, 25);
    let overrides = [closed("xmas", day, day)];
    for unknown in 0..7 {
        let mut baseline = BASELINE;
        baseline[unknown] = None;
        let desired = desired_lines(DEVICE, day, &overrides, &baseline);
        assert_eq!(desired.writable(&baseline), None, "line {unknown}");
        if unknown != FRI {
            assert_eq!(desired.lines[unknown], None);
        }
    }
    let desired = desired_lines(DEVICE, day, &overrides, &BASELINE);
    assert!(desired.writable(&BASELINE).is_some());
}

#[test]
fn the_day_turns_at_five_past_midnight_in_the_stores_zone() {
    let utc = |h, m| Utc.with_ymd_and_hms(2026, 12, 20, h, m, 0).unwrap();
    // Seoul is UTC+9, New York UTC-5.
    assert_eq!(effective_date(utc(15, 4), "Asia/Seoul"), date(2026, 12, 20));
    assert_eq!(effective_date(utc(15, 5), "Asia/Seoul"), date(2026, 12, 21));
    assert_eq!(
        effective_date(utc(5, 4), "America/New_York"),
        date(2026, 12, 19)
    );
    assert_eq!(
        effective_date(utc(5, 5), "America/New_York"),
        date(2026, 12, 20)
    );
}
