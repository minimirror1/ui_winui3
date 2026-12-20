//! The date-override book: validation, the rolling window end to end, baseline protection, the
//! queue and what survives a restart — without a link.

use std::path::Path;

use acc_core::date_override::audit::Moment;
use acc_core::date_override::{
    AuditLog, BaselineSource, ConflictChoice, DateOverrideInput, JobReason, JobState, LineValue,
    MutationError, OverrideBook, OverrideKind, OverridePaths, Planned, ReconcileRequest, Scope,
    SetOutcome, Step, ToastKind, ToastVariant, Trigger, Week,
};
use chrono::{Duration, NaiveDate};
use tempfile::TempDir;

const WEEKLY: LineValue = LineValue::open(630, 1320);
const OTHER: LineValue = LineValue::open(660, 1260);
const WEEK: Week = [WEEKLY; 7];
const SUN: usize = 6;
const DEVICE: u8 = 3;

/// Seoul local time (UTC+9) on 2026-12-`day`; the 20th is a Sunday.
fn at(day: u32, hour: u32, minute: u32) -> Moment {
    let local = NaiveDate::from_ymd_opt(2026, 12, day)
        .unwrap()
        .and_hms_opt(hour, minute, 0)
        .unwrap();
    Moment {
        now: local.and_utc() - Duration::hours(9),
        time_zone_id: "Asia/Seoul".to_owned(),
    }
}

fn date(day: u32) -> NaiveDate {
    NaiveDate::from_ymd_opt(2026, 12, day).unwrap()
}

fn open_book(dir: &Path) -> OverrideBook {
    OverrideBook::load(paths(dir), AuditLog::new(paths(dir).audit))
}

fn paths(dir: &Path) -> OverridePaths {
    OverridePaths {
        overrides: dir.join("date-overrides.json"),
        baseline: dir.join("weekly-baseline.json"),
        audit: dir.join("date-override-audit.jsonl"),
    }
}

fn events(dir: &Path) -> Vec<String> {
    let mut events: Vec<String> = AuditLog::new(paths(dir).audit)
        .recent(500)
        .iter()
        .map(|entry| entry["event"].as_str().unwrap().to_owned())
        .collect();
    events.reverse();
    events
}

fn closed(from: u32, to: u32, scope: Scope) -> DateOverrideInput {
    DateOverrideInput {
        id: None,
        title: "휴무".to_owned(),
        kind: OverrideKind::Closed,
        date_from: date(from),
        date_to: date(to),
        scope,
        enabled: true,
    }
}

fn only(device_ids: &[u8]) -> Scope {
    Scope::Include {
        device_ids: device_ids.to_vec(),
    }
}

/// One pass over `DEVICE`, which holds `week`; `None` = it cannot be read.
fn pass(book: &mut OverrideBook, trigger: Trigger, week: Option<Week>, at: &Moment) -> Planned {
    let request = ReconcileRequest {
        trigger,
        device: None,
    };
    if !book.begin_pass(request, &[DEVICE], at).contains(&DEVICE) {
        return Planned::Idle;
    }
    if book.needs_read(DEVICE, trigger, at) {
        let read = week
            .map(Some)
            .ok_or_else(|| acc_core::date_override::ReadFailure {
                message: "No response from device.".to_owned(),
            });
        book.on_read(DEVICE, &read, at);
    }
    book.plan(DEVICE, trigger, None, at)
}

fn set_outcome(ok: bool, at: &Moment) -> SetOutcome {
    SetOutcome {
        ok,
        checksum: 0,
        message: String::new(),
        rtt_ms: 10,
        at: at.now,
    }
}

/// Runs the queued job against a device that takes the write (or never answers).
fn run_job(book: &mut OverrideBook, device: &mut Week, reachable: bool, at: &Moment) -> JobState {
    let device_id = book.next_job().expect("a queued job");
    let Some((mut job, mut cycle)) = book.begin_job(device_id, at) else {
        return JobState::Verified;
    };
    loop {
        match cycle.step() {
            Step::Read => {
                let read = if reachable {
                    Ok(Some(*device))
                } else {
                    Err(acc_core::date_override::ReadFailure {
                        message: "No response from device.".to_owned(),
                    })
                };
                cycle.on_read(&mut job, &read, at.now, 0.0);
            }
            Step::Send => {
                book.note_sending(&job, at);
                if reachable {
                    *device = job.target;
                }
                cycle.on_set(&mut job, set_outcome(reachable, at), 0.0);
            }
            Step::Wait(_) => cycle.waited(&mut job),
            Step::Finished => break,
        }
        book.update_job(&job, at);
    }
    job.state
}

fn with(week: Week, index: usize, line: LineValue) -> Week {
    let mut week = week;
    week[index] = line;
    week
}

// ── the operator's edits ────────────────────────────────────────────────

#[test]
fn an_edit_that_cannot_be_carried_out_is_refused() {
    let dir = TempDir::new().unwrap();
    let mut book = open_book(dir.path());
    let now = at(16, 10, 0);
    let hours = |open_minutes, close_minutes| DateOverrideInput {
        kind: OverrideKind::Hours {
            open_minutes,
            close_minutes,
        },
        ..closed(20, 20, Scope::All)
    };
    for (input, error) in [
        (hours(1320, 600), MutationError::InvalidHours),
        (hours(600, 600), MutationError::InvalidHours),
        (hours(600, 1440), MutationError::InvalidHours),
        (closed(21, 20, Scope::All), MutationError::InvalidDates),
        (closed(20, 20, only(&[])), MutationError::NoDevices),
        (
            DateOverrideInput {
                id: Some("missing".to_owned()),
                ..closed(20, 20, Scope::All)
            },
            MutationError::NotFound,
        ),
    ] {
        assert_eq!(book.upsert(input, &now, "operator"), Err(error));
    }
    assert!(book.snapshot(&[], &now, true).overrides.is_empty());
    assert!(events(dir.path()).is_empty());
}

#[test]
fn two_overrides_may_share_a_date_but_not_on_the_same_device() {
    let dir = TempDir::new().unwrap();
    let mut book = open_book(dir.path());
    let now = at(16, 10, 0);
    let first = book
        .upsert(closed(20, 22, only(&[1, 2])), &now, "op")
        .unwrap();

    let overlap = Err(MutationError::Overlap {
        title: "휴무".to_owned(),
    });
    assert_eq!(
        book.upsert(closed(22, 25, only(&[2, 3])), &now, "op"),
        overlap
    );
    assert_eq!(book.upsert(closed(22, 25, Scope::All), &now, "op"), overlap);
    let other = book.upsert(closed(22, 25, only(&[3])), &now, "op").unwrap();
    assert_ne!(first, other, "ids made in the same millisecond differ");
    book.upsert(closed(23, 25, only(&[1, 2])), &now, "op")
        .unwrap();

    // Disabled ones do not count — until they are enabled.
    let off = DateOverrideInput {
        enabled: false,
        ..closed(20, 20, Scope::All)
    };
    let off = book.upsert(off, &now, "op").unwrap();
    assert_eq!(
        book.set_enabled(&off, true, &now, "op"),
        overlap.map(|_| ())
    );

    // Editing an override does not collide with itself.
    let edit = DateOverrideInput {
        id: Some(first.clone()),
        ..closed(20, 21, only(&[1, 2]))
    };
    assert_eq!(book.upsert(edit, &at(16, 11, 0), "op"), Ok(first.clone()));
    let snapshot = book.snapshot(&[], &now, true);
    let edited = snapshot.overrides.iter().find(|o| o.id == first).unwrap();
    assert_eq!(edited.created_at, now.now);
    assert_eq!(edited.updated_at, at(16, 11, 0).now);
}

#[test]
fn an_edit_that_cannot_be_saved_changes_nothing() {
    let dir = TempDir::new().unwrap();
    let mut book = open_book(dir.path());
    std::fs::create_dir(paths(dir.path()).overrides).unwrap();
    let result = book.upsert(closed(20, 20, Scope::All), &at(16, 10, 0), "op");
    assert!(
        matches!(result, Err(MutationError::Storage { .. })),
        "{result:?}"
    );
    assert!(book
        .snapshot(&[], &at(16, 10, 0), true)
        .overrides
        .is_empty());
}

// ── apply and restore ───────────────────────────────────────────────────

#[test]
fn an_override_is_applied_in_its_window_and_restored_after_its_date() {
    let dir = TempDir::new().unwrap();
    let mut book = open_book(dir.path());
    let mut device = WEEK;

    // Sunday the 20th, registered on Sunday the 13th: that Sunday line still belongs to the 13th.
    book.upsert(closed(20, 20, Scope::All), &at(13, 10, 0), "op")
        .unwrap();
    assert_eq!(
        pass(&mut book, Trigger::Event, Some(device), &at(13, 10, 0)),
        Planned::Idle
    );
    assert_eq!(
        pass(
            &mut book,
            Trigger::DateBoundary,
            Some(device),
            &at(14, 0, 4)
        ),
        Planned::Idle
    );

    // D-6 at 00:05.
    let monday = at(14, 0, 5);
    assert_eq!(
        pass(&mut book, Trigger::DateBoundary, Some(device), &monday),
        Planned::Queued
    );
    assert_eq!(
        run_job(&mut book, &mut device, true, &monday),
        JobState::Verified
    );
    assert_eq!(device, with(WEEK, SUN, LineValue::CLOSED));
    let job = book.snapshot(&[DEVICE], &monday, true).jobs.remove(0);
    assert!(matches!(job.reason, JobReason::Apply { date: d, .. } if d == date(20)));

    // Nothing to send while it holds.
    let same = pass(&mut book, Trigger::Manual, Some(device), &at(20, 12, 0));
    assert_eq!(same, Planned::Converged);
    assert_eq!(
        pass(
            &mut book,
            Trigger::DateBoundary,
            Some(device),
            &at(21, 0, 4)
        ),
        Planned::Converged
    );

    // D+1 at 00:05.
    let after = at(21, 0, 5);
    assert_eq!(
        pass(&mut book, Trigger::DateBoundary, Some(device), &after),
        Planned::Queued
    );
    assert_eq!(
        run_job(&mut book, &mut device, true, &after),
        JobState::Verified
    );
    assert_eq!(device, WEEK);
    let job = book.snapshot(&[DEVICE], &after, true).jobs.remove(0);
    assert!(matches!(job.reason, JobReason::Restore { date: d, .. } if d == date(20)));
    assert_eq!(job.priority, 0);
    assert_eq!(
        pass(&mut book, Trigger::Manual, Some(device), &after),
        Planned::Idle
    );
}

#[test]
fn deleting_disabling_or_narrowing_an_applied_override_restores_the_device() {
    for how in ["delete", "disable", "narrow"] {
        let dir = TempDir::new().unwrap();
        let mut book = open_book(dir.path());
        let mut device = WEEK;
        let now = at(20, 10, 0);
        pass(&mut book, Trigger::Event, Some(device), &now);
        let id = book.upsert(closed(20, 20, Scope::All), &now, "op").unwrap();
        pass(&mut book, Trigger::Event, Some(device), &now);
        run_job(&mut book, &mut device, true, &now);
        assert!(device[SUN].closed, "{how}");

        match how {
            "delete" => book.delete(&id, &now, "op").unwrap(),
            "disable" => book.set_enabled(&id, false, &now, "op").unwrap(),
            _ => {
                let input = DateOverrideInput {
                    id: Some(id),
                    ..closed(20, 20, only(&[9]))
                };
                book.upsert(input, &now, "op").unwrap();
            }
        }
        // The marker that a restore is owed survives a restart.
        let mut book = open_book(dir.path());
        assert_eq!(
            pass(&mut book, Trigger::Event, Some(device), &now),
            Planned::Queued,
            "{how}"
        );
        run_job(&mut book, &mut device, true, &now);
        assert_eq!(device, WEEK, "{how}");
    }
}

#[test]
fn a_device_no_override_touches_is_never_written() {
    let dir = TempDir::new().unwrap();
    let mut book = open_book(dir.path());
    let now = at(20, 10, 0);
    book.upsert(closed(20, 20, only(&[9])), &now, "op").unwrap();
    assert_eq!(
        pass(&mut book, Trigger::Startup, Some(WEEK), &now),
        Planned::Idle
    );
    // Not even when it no longer holds the weekly schedule it was first seen with.
    let drifted = with(WEEK, 0, OTHER);
    assert_eq!(
        pass(&mut book, Trigger::Manual, Some(drifted), &now),
        Planned::Idle
    );
    assert_eq!(book.next_job(), None);
}

#[test]
fn a_device_removed_from_the_list_is_still_restored() {
    let dir = TempDir::new().unwrap();
    let mut book = open_book(dir.path());
    let mut device = WEEK;
    let now = at(20, 10, 0);
    pass(&mut book, Trigger::Event, Some(device), &now);
    book.upsert(closed(20, 20, Scope::All), &now, "op").unwrap();
    pass(&mut book, Trigger::Event, Some(device), &now);
    run_job(&mut book, &mut device, true, &now);

    let request = ReconcileRequest {
        trigger: Trigger::DateBoundary,
        device: None,
    };
    assert_eq!(book.begin_pass(request, &[], &at(21, 0, 5)), vec![DEVICE]);
}

// ── baseline protection (B1–B5) ─────────────────────────────────────────

fn baseline(book: &OverrideBook) -> ([Option<LineValue>; 7], [BaselineSource; 7]) {
    let views = book.snapshot(&[DEVICE], &at(20, 10, 0), true).baselines;
    views
        .first()
        .map_or(([None; 7], [BaselineSource::Unknown; 7]), |view| {
            (view.baseline.lines, view.baseline.source)
        })
}

#[test]
fn an_unknown_baseline_holds_the_device_until_a_weekly_send() {
    let dir = TempDir::new().unwrap();
    let mut book = open_book(dir.path());
    let now = at(20, 10, 0);
    book.upsert(closed(20, 20, Scope::All), &now, "op").unwrap();

    // B1: the Sunday line is the override's, so what it shows is not trusted as the baseline — the
    // other six are.
    assert_eq!(
        pass(&mut book, Trigger::Event, Some(WEEK), &now),
        Planned::Held
    );
    let (lines, source) = baseline(&book);
    assert_eq!(lines[SUN], None);
    assert_eq!(lines[..SUN], [Some(WEEKLY); 6]);
    assert_eq!(source[0], BaselineSource::MtScCapture);
    assert_eq!(book.next_job(), None, "B3: nothing is written");
    let snapshot = book.snapshot(&[DEVICE], &now, true);
    assert_eq!(snapshot.held[0].days, ["SUN"]);
    assert_eq!(
        snapshot.next_recheck_at,
        Some(now.now + Duration::minutes(15))
    );

    // B2-①: a manual weekly send says what to go back to.
    let sent = with(WEEK, SUN, OTHER);
    book.note_manual_send(DEVICE, &sent, &now, "op");
    assert_eq!(baseline(&book).0, sent.map(Some));
    assert_eq!(
        pass(&mut book, Trigger::Event, Some(sent), &now),
        Planned::Queued
    );
}

#[test]
fn the_server_cache_fills_only_what_the_device_could_not_reveal() {
    let dir = TempDir::new().unwrap();
    let mut book = open_book(dir.path());
    let now = at(20, 10, 0);
    let server: Week = [OTHER; 7];
    book.upsert(closed(20, 20, Scope::All), &now, "op").unwrap();
    book.begin_pass(
        ReconcileRequest {
            trigger: Trigger::Event,
            device: None,
        },
        &[DEVICE],
        &now,
    );
    book.on_read(DEVICE, &Ok(Some(WEEK)), &now);
    assert_eq!(
        book.plan(DEVICE, Trigger::Event, Some(&server), &now),
        Planned::Queued
    );
    let (lines, source) = baseline(&book);
    assert_eq!(lines, with(WEEK, SUN, OTHER).map(Some));
    assert_eq!(source[SUN], BaselineSource::ServerCache);

    // Restoring from it is announced: that week may never have been on the device.
    let mut device = WEEK;
    run_job(&mut book, &mut device, true, &now);
    let after = at(21, 0, 5);
    pass(&mut book, Trigger::DateBoundary, Some(device), &after);
    run_job(&mut book, &mut device, true, &after);
    assert_eq!(device[SUN], OTHER);
    let toasts = book.take_toasts();
    assert_eq!(toasts.len(), 1);
    assert_eq!(toasts[0].kind, ToastKind::RestoredFromServerCache);
    assert!(book.take_toasts().is_empty());
}

#[test]
fn an_override_value_never_becomes_the_baseline() {
    let dir = TempDir::new().unwrap();
    let mut book = open_book(dir.path());
    let mut device = WEEK;
    let now = at(20, 10, 0);
    pass(&mut book, Trigger::Event, Some(device), &now);
    book.upsert(closed(20, 20, Scope::All), &now, "op").unwrap();
    pass(&mut book, Trigger::Event, Some(device), &now);
    run_job(&mut book, &mut device, true, &now);

    // The baseline file is lost while the override value is on the device. The date has passed, so
    // no override owns the line any more — but it was never restored.
    std::fs::remove_file(paths(dir.path()).baseline).unwrap();
    let mut book = open_book(dir.path());
    let after = at(22, 10, 0);
    assert_eq!(
        pass(&mut book, Trigger::Startup, Some(device), &after),
        Planned::Held
    );
    assert_eq!(baseline(&book).0[SUN], None);
}

#[test]
fn a_merged_send_does_not_put_the_override_into_the_baseline() {
    let dir = TempDir::new().unwrap();
    let mut book = open_book(dir.path());
    let now = at(20, 10, 0);
    pass(&mut book, Trigger::Event, Some(WEEK), &now);
    let id = book.upsert(closed(20, 20, Scope::All), &now, "op").unwrap();

    // "Keep the overrides": the page sends the server week with the override's line merged in.
    let merged = with([OTHER; 7], SUN, LineValue::CLOSED);
    book.note_manual_send(DEVICE, &merged, &now, "op");
    assert_eq!(baseline(&book).0, with([OTHER; 7], SUN, WEEKLY).map(Some));
    book.resolve_conflict(
        ConflictChoice::KeepOverrides,
        &[DEVICE],
        std::slice::from_ref(&id),
        Some(&[OTHER; 7]),
        &now,
        "op",
    )
    .unwrap();
    assert_eq!(baseline(&book).0, [Some(OTHER); 7]);
    // The device already holds the merged week: no second send.
    assert_eq!(
        pass(&mut book, Trigger::Event, Some(merged), &now),
        Planned::Converged
    );
}

#[test]
fn overwriting_takes_the_device_out_of_the_override_until_it_is_put_back() {
    let dir = TempDir::new().unwrap();
    let mut book = open_book(dir.path());
    let mut device = WEEK;
    let now = at(20, 10, 0);
    pass(&mut book, Trigger::Event, Some(device), &now);
    let id = book.upsert(closed(20, 20, Scope::All), &now, "op").unwrap();
    pass(&mut book, Trigger::Event, Some(device), &now);
    run_job(&mut book, &mut device, true, &now);

    device = [OTHER; 7];
    book.note_manual_send(DEVICE, &device, &now, "op");
    let ids = [id.clone()];
    let choice = ConflictChoice::OverwriteExclude;
    book.resolve_conflict(choice, &[DEVICE], &ids, Some(&device), &now, "op")
        .unwrap();
    let excluded = &book.snapshot(&[DEVICE], &now, true).overrides[0].conflict_exclusions;
    assert_eq!(excluded.len(), 1);
    pass(&mut book, Trigger::Event, Some(device), &now);
    assert_eq!(book.next_job(), None, "not written over again");

    book.reinclude_device(&id, DEVICE, &now, "op").unwrap();
    assert_eq!(
        pass(&mut book, Trigger::Event, Some(device), &now),
        Planned::Queued
    );
    run_job(&mut book, &mut device, true, &now);
    assert_eq!(device, with([OTHER; 7], SUN, LineValue::CLOSED));
}

#[test]
fn a_file_saved_by_hand_is_put_back_and_leaves_the_baseline_alone() {
    let dir = TempDir::new().unwrap();
    let mut book = open_book(dir.path());
    let mut device = WEEK;
    let now = at(20, 10, 0);
    pass(&mut book, Trigger::Event, Some(device), &now);
    book.upsert(closed(20, 20, only(&[DEVICE])), &now, "op")
        .unwrap();
    pass(&mut book, Trigger::Event, Some(device), &now);
    run_job(&mut book, &mut device, true, &now);

    device = [OTHER; 7];
    book.note_external_write(DEVICE, &now, "op");
    assert_eq!(book.take_toasts()[0].kind, ToastKind::ExternalMtScWrite);
    assert_eq!(
        pass(&mut book, Trigger::Event, Some(device), &now),
        Planned::Queued
    );
    assert_eq!(baseline(&book).0, WEEK.map(Some));
    run_job(&mut book, &mut device, true, &now);
    assert_eq!(device, with(WEEK, SUN, LineValue::CLOSED));

    // A device without an override keeps what was saved, quietly.
    book.note_external_write(9, &now, "op");
    assert!(book.take_toasts().is_empty());
}

// ── failures, retries, restarts ─────────────────────────────────────────

#[test]
fn a_device_that_never_answers_backs_off_and_resets_when_it_comes_back() {
    let dir = TempDir::new().unwrap();
    let mut book = open_book(dir.path());
    let mut device = WEEK;
    let mut now = at(20, 10, 0);
    pass(&mut book, Trigger::Event, Some(device), &now);
    book.upsert(closed(20, 20, Scope::All), &now, "op").unwrap();
    pass(&mut book, Trigger::Event, Some(device), &now);

    for minutes in [15, 30, 60, 60] {
        assert_eq!(
            run_job(&mut book, &mut device, false, &now),
            JobState::Failed
        );
        let next = book.next_wake(&[DEVICE]).unwrap();
        assert_eq!(next, now.now + Duration::minutes(minutes));
        assert_eq!(book.next_job(), None, "not before its time");
        now.now = next;
        let request = ReconcileRequest {
            trigger: Trigger::Periodic,
            device: Some(DEVICE),
        };
        book.worker_started(now.now - Duration::minutes(5));
        // The startup pass and the reconnect pass of a fresh worker come first.
        let found = (0..3).any(|_| book.due(&now, true, true, &[DEVICE]) == Some(request));
        assert!(found, "comes due by itself");
        assert_eq!(
            pass(&mut book, Trigger::Periodic, None, &now),
            Planned::Queued
        );
    }
    run_job(&mut book, &mut device, false, &now);
    book.note_device_online(DEVICE, &now);
    let job = &book.snapshot(&[DEVICE], &now, true).jobs[0];
    assert_eq!(job.reconcile_backoff_min, 0);
    assert_eq!(
        pass(&mut book, Trigger::Event, Some(device), &now),
        Planned::Queued
    );
    assert_eq!(
        run_job(&mut book, &mut device, true, &now),
        JobState::Verified
    );
}

#[test]
fn a_write_whose_answer_was_lost_is_found_by_the_next_read() {
    let dir = TempDir::new().unwrap();
    let mut book = open_book(dir.path());
    let mut device = WEEK;
    let now = at(20, 10, 0);
    pass(&mut book, Trigger::Event, Some(device), &now);
    book.upsert(closed(20, 20, Scope::All), &now, "op").unwrap();
    pass(&mut book, Trigger::Event, Some(device), &now);
    run_job(&mut book, &mut device, false, &now);

    device = with(WEEK, SUN, LineValue::CLOSED);
    assert_eq!(
        pass(&mut book, Trigger::Periodic, Some(device), &now),
        Planned::Converged
    );
    assert_eq!(
        book.snapshot(&[DEVICE], &now, true).jobs[0].state,
        JobState::Verified
    );
    assert!(events(dir.path()).contains(&"job.converged_by_readback".to_owned()));
}

#[test]
fn only_failed_devices_are_sent_again() {
    let dir = TempDir::new().unwrap();
    let mut book = open_book(dir.path());
    let mut device = WEEK;
    let now = at(20, 10, 0);
    pass(&mut book, Trigger::Event, Some(device), &now);
    book.upsert(closed(20, 20, Scope::All), &now, "op").unwrap();
    pass(&mut book, Trigger::Event, Some(device), &now);
    run_job(&mut book, &mut device, false, &now);

    assert_eq!(book.retry_failed(&now, "operator:me"), [DEVICE]);
    let job = &book.snapshot(&[DEVICE], &now, true).jobs[0];
    assert!(
        matches!(&job.reason, JobReason::ManualRetry { override_ids, actor }
        if override_ids.len() == 1 && actor == "operator:me")
    );
    assert_eq!(
        run_job(&mut book, &mut device, true, &now),
        JobState::Verified
    );
    assert!(book.retry_failed(&now, "op").is_empty());
    assert!(!book.retry_device(DEVICE, &now, "op"));
}

#[test]
fn a_queued_job_follows_the_latest_edit() {
    let dir = TempDir::new().unwrap();
    let mut book = open_book(dir.path());
    let now = at(20, 10, 0);
    pass(&mut book, Trigger::Event, Some(WEEK), &now);
    let id = book.upsert(closed(20, 20, Scope::All), &now, "op").unwrap();
    pass(&mut book, Trigger::Event, Some(WEEK), &now);

    let hours = DateOverrideInput {
        id: Some(id.clone()),
        kind: OverrideKind::Hours {
            open_minutes: 720,
            close_minutes: 1080,
        },
        ..closed(20, 20, Scope::All)
    };
    book.upsert(hours, &now, "op").unwrap();
    let (job, _) = book.begin_job(DEVICE, &now).unwrap();
    assert_eq!(job.target[SUN], LineValue::open(720, 1080));
    assert!(book.is_current(&job, &now));

    book.delete(&id, &now, "op").unwrap();
    assert!(!book.is_current(&job, &now));
    assert!(
        book.begin_job(DEVICE, &now).is_none(),
        "nothing was sent, nothing to restore"
    );
    assert_eq!(book.next_job(), None);
}

#[test]
fn startup_restores_what_ended_while_acc_was_off_and_reports_it() {
    let dir = TempDir::new().unwrap();
    let mut book = open_book(dir.path());
    let mut device = WEEK;
    let before = at(18, 10, 0);
    pass(&mut book, Trigger::Event, Some(device), &before);
    book.upsert(closed(19, 19, Scope::All), &before, "op")
        .unwrap();
    book.upsert(closed(22, 22, Scope::All), &before, "op")
        .unwrap();
    book.upsert(closed(23, 23, Scope::All), &before, "op")
        .unwrap();
    pass(&mut book, Trigger::Event, Some(device), &before);
    run_job(&mut book, &mut device, true, &before);
    device[1] = WEEKLY; // the 22nd never made it

    let mut book = open_book(dir.path());
    let now = at(22, 9, 0);
    assert_eq!(
        pass(&mut book, Trigger::Startup, Some(device), &now),
        Planned::Queued
    );
    let job = &book.snapshot(&[DEVICE], &now, true).jobs[0];
    assert!(matches!(job.reason, JobReason::Catchup { .. }));
    assert_eq!(job.priority, 0);
    assert_eq!(
        run_job(&mut book, &mut device, true, &now),
        JobState::Verified
    );
    book.finish_startup();

    let toasts = book.take_toasts();
    assert_eq!(
        toasts.iter().map(|toast| toast.kind).collect::<Vec<_>>(),
        [ToastKind::StartupRestore, ToastKind::StartupApply]
    );
    let restore = &toasts[0];
    assert_eq!(restore.variant, ToastVariant::Success);
    assert_eq!((restore.total, restore.set_ok, restore.read_ok), (1, 1, 1));
    assert_eq!(restore.items[0].date, date(19));
    assert_eq!(restore.items[0].day, "SAT");
    assert_eq!(restore.items[0].value, Some(WEEKLY));
    assert_eq!(restore.items[0].device_ids, [DEVICE]);
    assert_eq!(toasts[1].items[0].date, date(22));
    assert!(events(dir.path()).contains(&"restore.overdue".to_owned()));
}

#[test]
fn a_job_cut_off_by_a_crash_goes_back_to_the_queue_and_reads_first() {
    let dir = TempDir::new().unwrap();
    let mut book = open_book(dir.path());
    let now = at(20, 10, 0);
    pass(&mut book, Trigger::Event, Some(WEEK), &now);
    book.upsert(closed(20, 20, Scope::All), &now, "op").unwrap();
    pass(&mut book, Trigger::Event, Some(WEEK), &now);
    let (job, _) = book.begin_job(DEVICE, &now).unwrap();
    book.note_sending(&job, &now);

    let mut book = open_book(dir.path());
    let snapshot = book.snapshot(&[DEVICE], &now, true);
    assert_eq!(snapshot.jobs[0].state, JobState::Pending);
    assert!(
        snapshot.line_view[SUN].applied.is_some(),
        "it may hold the override value"
    );
    assert!(book.needs_read(DEVICE, Trigger::Event, &now));
    let (_, cycle) = book.begin_job(DEVICE, &at(20, 12, 0)).unwrap();
    assert_eq!(cycle.step(), Step::Read);
}

#[test]
fn the_queue_puts_overdue_restores_first_then_today_then_tomorrow() {
    let dir = TempDir::new().unwrap();
    let mut book = open_book(dir.path());
    let before = at(19, 10, 0);
    let plan = |book: &mut OverrideBook, device_id: u8, at: &Moment, week: Week| {
        book.on_read(device_id, &Ok(Some(week)), at);
        book.plan(device_id, Trigger::Event, None, at)
    };
    for device_id in 1..=4 {
        plan(&mut book, device_id, &before, WEEK);
    }
    book.upsert(closed(19, 19, only(&[4])), &before, "op")
        .unwrap();
    plan(&mut book, 4, &before, WEEK);
    let mut device = WEEK;
    run_job(&mut book, &mut device, true, &before);

    let now = at(20, 10, 0);
    book.upsert(closed(23, 23, only(&[1])), &now, "op").unwrap();
    book.upsert(closed(21, 21, only(&[2])), &now, "op").unwrap();
    book.upsert(closed(20, 20, only(&[3])), &now, "op").unwrap();
    for device_id in 1..=3 {
        assert_eq!(plan(&mut book, device_id, &now, WEEK), Planned::Queued);
    }
    plan(&mut book, 4, &now, device);
    let mut order = Vec::new();
    while let Some(device_id) = book.next_job() {
        order.push(device_id);
        run_job(&mut book, &mut device, true, &now);
    }
    assert_eq!(order, [4, 3, 2, 1]);
}

#[test]
fn a_damaged_file_is_set_aside_and_named() {
    let dir = TempDir::new().unwrap();
    std::fs::write(paths(dir.path()).overrides, "{ nope").unwrap();
    std::fs::write(paths(dir.path()).baseline, r#"{"version":99,"devices":{}}"#).unwrap();
    let book = open_book(dir.path());
    let warning = book.snapshot(&[], &at(20, 10, 0), false).storage_warning;
    assert!(warning.unwrap().starts_with("weekly-baseline.json"));
    assert!(dir.path().join("date-overrides.json.corrupt").exists());
    assert!(dir.path().join("weekly-baseline.json.corrupt").exists());
}

// ── when a pass runs ────────────────────────────────────────────────────

#[test]
fn passes_wait_for_the_link_and_the_clock_then_follow_the_date() {
    let dir = TempDir::new().unwrap();
    let mut book = open_book(dir.path());
    let start = at(20, 23, 0);
    let later = |seconds: i64| Moment {
        now: start.now + Duration::seconds(seconds),
        ..start.clone()
    };
    let due = |book: &mut OverrideBook, at: &Moment, clock, connected| {
        book.due(at, clock, connected, &[])
            .map(|request| request.trigger)
    };
    book.worker_started(start.now);
    assert_eq!(
        due(&mut book, &later(59), false, true),
        None,
        "SNTP has not answered"
    );
    assert_eq!(
        due(&mut book, &later(70), false, false),
        None,
        "no serial port"
    );
    assert_eq!(
        due(&mut book, &later(80), false, true),
        Some(Trigger::Startup)
    );
    assert_eq!(due(&mut book, &later(80), true, true), None);

    // A burst of edits is one pass, after the last of them.
    book.request(Trigger::Event, &later(100), 2);
    book.request(Trigger::Event, &later(101), 2);
    assert_eq!(due(&mut book, &later(102), true, true), None);
    assert_eq!(
        due(&mut book, &later(103), true, true),
        Some(Trigger::Event)
    );
    assert_eq!(due(&mut book, &later(200), true, true), None);

    // A reconnect is a pass; midnight is not one, 00:05 is.
    assert_eq!(due(&mut book, &later(210), true, false), None);
    assert_eq!(
        due(&mut book, &later(220), true, true),
        Some(Trigger::Event)
    );
    assert_eq!(due(&mut book, &at(21, 0, 4), true, true), None);
    assert_eq!(
        due(&mut book, &at(21, 0, 5), true, true),
        Some(Trigger::DateBoundary)
    );

    // A worker that is stopped and started again does not repeat the startup pass.
    book.worker_started(at(21, 1, 0).now);
    assert_eq!(
        due(&mut book, &at(21, 1, 0), true, true),
        Some(Trigger::Event)
    );
}

#[test]
fn a_device_whose_baseline_arrived_meanwhile_does_not_keep_coming_due() {
    let dir = TempDir::new().unwrap();
    let mut book = open_book(dir.path());
    let now = at(20, 10, 0);
    book.worker_started(now.now);
    assert!(book.due(&now, true, true, &[DEVICE]).is_some());
    assert_eq!(pass(&mut book, Trigger::Startup, None, &now), Planned::Idle);
    book.note_manual_send(DEVICE, &WEEK, &now, "op");

    let later = at(20, 10, 30);
    let mut passes = 0;
    while let Some(request) = book.due(&later, true, true, &[DEVICE]) {
        pass(&mut book, request.trigger, Some(WEEK), &later);
        passes += 1;
        assert!(passes < 5, "keeps coming due");
    }
}

/// `app/src/ipc/dateOverride.ts` mirrors these names by hand.
#[test]
fn the_ipc_shape_is_camel_case_with_tagged_variants() {
    let dir = TempDir::new().unwrap();
    let mut book = open_book(dir.path());
    let now = at(20, 10, 0);
    let input: DateOverrideInput = serde_json::from_value(serde_json::json!({
        "id": null,
        "title": " Market ",
        "kind": { "type": "hours", "openMinutes": 720, "closeMinutes": 1080 },
        "dateFrom": "2026-12-20",
        "dateTo": "2026-12-20",
        "scope": { "type": "include", "deviceIds": [3] },
        "enabled": true,
    }))
    .unwrap();
    pass(&mut book, Trigger::Event, Some(WEEK), &now);
    book.upsert(input.clone(), &now, "op").unwrap();
    pass(&mut book, Trigger::Event, Some(WEEK), &now);

    let json = serde_json::to_value(book.snapshot(&[DEVICE], &now, true)).unwrap();
    let keys = |value: &serde_json::Value| -> Vec<String> {
        value.as_object().unwrap().keys().cloned().collect()
    };
    assert_eq!(
        keys(&json),
        [
            "baselines",
            "devices",
            "held",
            "jobs",
            "lastReconcileAt",
            "lineView",
            "nextRecheckAt",
            "overrides",
            "storageWarning",
            "timeZoneId",
            "today",
            "workerRunning",
        ]
    );
    assert_eq!(json["today"], "2026-12-20");
    assert_eq!(json["overrides"][0]["title"], "Market");
    assert_eq!(json["overrides"][0]["scope"]["deviceIds"][0], 3);
    assert_eq!(json["jobs"][0]["state"], "pending");
    assert_eq!(json["jobs"][0]["reason"]["type"], "apply");
    assert_eq!(
        json["jobs"][0]["reason"]["overrideIds"][0],
        json["overrides"][0]["id"]
    );
    assert_eq!(json["lineView"][SUN]["desiredSource"]["type"], "override");
    assert_eq!(json["lineView"][SUN]["desired"]["openMinutes"], 720);
    assert_eq!(
        keys(&json["baselines"][0]),
        ["capturedAt", "deviceId", "lines", "source"]
    );
    let overlap = book.upsert(input, &now, "op").unwrap_err();
    assert_eq!(
        serde_json::to_value(overlap).unwrap(),
        serde_json::json!({ "code": "overlap", "title": "Market" })
    );
}
