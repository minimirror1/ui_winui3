//! Audit I8 — the server-vs-device operating-hours compare must not call a device "match" when
//! its UTC offset differs (DST) or when it has no entry for a server day.

use acc_protocol::operating_hours::compare::{
    compare_device_schedule, CompareStatus, DIFF_FIELD_CLOSE, DIFF_FIELD_CLOSED,
    DIFF_FIELD_MISSING, DIFF_FIELD_OPEN,
};
use acc_protocol::operating_hours::{
    OperatingHoursDay, OperatingHoursDeviceSchedule, ORDERED_DAYS,
};

const KST: i32 = 9 * 60;

fn week(open: u16, close: u16) -> Vec<OperatingHoursDay> {
    ORDERED_DAYS
        .iter()
        .map(|code| OperatingHoursDay::new(*code, open, close))
        .collect()
}

fn device(offset: i32, days: Vec<OperatingHoursDay>) -> OperatingHoursDeviceSchedule {
    OperatingHoursDeviceSchedule {
        timezone_offset_minutes: offset,
        checksum: 0,
        days,
    }
}

#[test]
fn identical_days_and_offset_match() {
    let server = week(540, 1320);
    let result = compare_device_schedule(&server, &device(KST, week(540, 1320)), KST);

    assert_eq!(result.status, CompareStatus::Match);
    assert!(!result.timezone_offset_mismatch);
    assert_eq!(result.device_timezone_offset_minutes, KST);
    assert_eq!(result.expected_timezone_offset_minutes, KST);
    assert_eq!(result.days.len(), 7);
    assert!(result
        .days
        .iter()
        .all(|day| day.has_device_data && !day.is_diff));
}

#[test]
fn dst_offset_mismatch_with_identical_days_is_diff() {
    // Device still on standard time (UTC-5) while the expected offset is DST (UTC-4).
    let server = week(540, 1320);
    let result = compare_device_schedule(&server, &device(-300, week(540, 1320)), -240);

    assert_eq!(result.status, CompareStatus::Diff);
    assert!(result.timezone_offset_mismatch);
    assert_eq!(result.device_timezone_offset_minutes, -300);
    assert_eq!(result.expected_timezone_offset_minutes, -240);
    assert!(
        result.days.iter().all(|day| !day.is_diff),
        "days themselves are equal"
    );
}

#[test]
fn missing_device_day_is_a_diff_not_a_match() {
    let server = week(540, 1320);
    let mut device_days = week(540, 1320);
    device_days.retain(|day| day.day_of_week != "WED");

    let result = compare_device_schedule(&server, &device(KST, device_days), KST);

    assert_eq!(result.status, CompareStatus::Diff);
    let wed = result
        .days
        .iter()
        .find(|day| day.day_of_week == "WED")
        .unwrap();
    assert!(!wed.has_device_data);
    assert!(wed.is_diff);
    assert_eq!(wed.diff_fields, vec![DIFF_FIELD_MISSING]);
    assert_eq!(
        (
            wed.device_open_minutes,
            wed.device_close_minutes,
            wed.device_is_closed
        ),
        (0, 0, false)
    );
    assert_eq!(result.days.iter().filter(|day| day.is_diff).count(), 1);
}

#[test]
fn empty_device_week_marks_every_server_day_missing() {
    let result = compare_device_schedule(&week(540, 1320), &device(KST, Vec::new()), KST);
    assert_eq!(result.status, CompareStatus::Diff);
    assert!(result
        .days
        .iter()
        .all(|day| day.diff_fields == vec![DIFF_FIELD_MISSING]));
}

#[test]
fn closed_vs_open_reports_closed_alone() {
    let server = vec![OperatingHoursDay::closed("MON")];
    let result = compare_device_schedule(
        &server,
        &device(KST, vec![OperatingHoursDay::new("MON", 540, 1320)]),
        KST,
    );
    assert_eq!(result.status, CompareStatus::Diff);
    assert_eq!(result.days[0].diff_fields, vec![DIFF_FIELD_CLOSED]);
    assert!(result.days[0].server_is_closed);
    assert!(!result.days[0].device_is_closed);

    let reversed = compare_device_schedule(
        &[OperatingHoursDay::new("MON", 540, 1320)],
        &device(KST, vec![OperatingHoursDay::closed("MON")]),
        KST,
    );
    assert_eq!(reversed.days[0].diff_fields, vec![DIFF_FIELD_CLOSED]);
}

#[test]
fn both_closed_match_regardless_of_anything_else() {
    let result = compare_device_schedule(
        &[OperatingHoursDay::closed("SUN")],
        &device(KST, vec![OperatingHoursDay::closed("SUN")]),
        KST,
    );
    assert_eq!(result.status, CompareStatus::Match);
}

#[test]
fn boundary_times_and_one_minute_differences() {
    // 00:00–23:59 equal on both sides matches.
    let full = compare_device_schedule(
        &[OperatingHoursDay::new("MON", 0, 1439)],
        &device(KST, vec![OperatingHoursDay::new("MON", 0, 1439)]),
        KST,
    );
    assert_eq!(full.status, CompareStatus::Match);

    // 00:00 vs 00:01 open → "open"; 23:59 vs 23:58 close → "close".
    let off_by_one = compare_device_schedule(
        &[
            OperatingHoursDay::new("MON", 0, 1439),
            OperatingHoursDay::new("TUE", 600, 1439),
        ],
        &device(
            KST,
            vec![
                OperatingHoursDay::new("MON", 1, 1439),
                OperatingHoursDay::new("TUE", 600, 1438),
            ],
        ),
        KST,
    );
    assert_eq!(off_by_one.status, CompareStatus::Diff);
    assert_eq!(off_by_one.days[0].diff_fields, vec![DIFF_FIELD_OPEN]);
    assert_eq!(off_by_one.days[1].diff_fields, vec![DIFF_FIELD_CLOSE]);

    // Both ends off → both tokens, in open-then-close order.
    let both = compare_device_schedule(
        &[OperatingHoursDay::new("MON", 540, 1320)],
        &device(KST, vec![OperatingHoursDay::new("MON", 541, 1321)]),
        KST,
    );
    assert_eq!(
        both.days[0].diff_fields,
        vec![DIFF_FIELD_OPEN, DIFF_FIELD_CLOSE]
    );
}

#[test]
fn diff_field_tokens_keep_their_frontend_names() {
    assert_eq!(DIFF_FIELD_CLOSED, "closed");
    assert_eq!(DIFF_FIELD_OPEN, "open");
    assert_eq!(DIFF_FIELD_CLOSE, "close");
    assert_eq!(DIFF_FIELD_MISSING, "missing");
}

/// Decision: rows follow the server list. A device day the server does not name produces no row
/// and does not flip the status (the device always reports a full week; the server list is what
/// the operator is checking against).
#[test]
fn extra_device_days_are_ignored() {
    let result = compare_device_schedule(
        &[OperatingHoursDay::new("MON", 540, 1320)],
        &device(KST, week(540, 1320)),
        KST,
    );
    assert_eq!(result.status, CompareStatus::Match);
    assert_eq!(result.days.len(), 1);
}

/// Decision: on a repeated device day code the first occurrence (wire order) is compared; later
/// copies are ignored, same as extra days.
#[test]
fn duplicate_device_day_uses_first_occurrence() {
    let server = [OperatingHoursDay::new("MON", 540, 1320)];
    let first_matches = compare_device_schedule(
        &server,
        &device(
            KST,
            vec![
                OperatingHoursDay::new("MON", 540, 1320),
                OperatingHoursDay::new("MON", 600, 1200),
            ],
        ),
        KST,
    );
    assert_eq!(first_matches.status, CompareStatus::Match);

    let first_differs = compare_device_schedule(
        &server,
        &device(
            KST,
            vec![
                OperatingHoursDay::new("MON", 600, 1200),
                OperatingHoursDay::new("MON", 540, 1320),
            ],
        ),
        KST,
    );
    assert_eq!(first_differs.status, CompareStatus::Diff);
    assert_eq!(first_differs.days[0].device_open_minutes, 600);
}

/// Day codes are matched after trim + upper-case, the same normalization the checksum uses.
#[test]
fn day_codes_match_case_and_whitespace_insensitively() {
    let result = compare_device_schedule(
        &[OperatingHoursDay::new(" mon", 540, 1320)],
        &device(KST, vec![OperatingHoursDay::new("MON", 540, 1320)]),
        KST,
    );
    assert_eq!(result.status, CompareStatus::Match);
    assert_eq!(
        result.days[0].day_of_week, " mon",
        "server code is echoed unchanged"
    );
}

#[test]
fn offset_mismatch_and_day_diff_are_both_reported() {
    let server = week(540, 1320);
    let mut device_days = week(540, 1320);
    device_days[0].open_minutes = 600;
    let result = compare_device_schedule(&server, &device(480, device_days), KST);
    assert_eq!(result.status, CompareStatus::Diff);
    assert!(result.timezone_offset_mismatch);
    assert_eq!(result.days[0].diff_fields, vec![DIFF_FIELD_OPEN]);
}
