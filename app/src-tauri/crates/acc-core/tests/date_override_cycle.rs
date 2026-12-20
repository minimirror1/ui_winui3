//! The two-step send-and-verify cycle, against a scripted device.

use std::collections::VecDeque;

use acc_core::date_override::{
    device_schedule, week_from_days, DeviceJob, JobCycle, JobReason, JobState, LineValue,
    ReadFailure, SetOutcome, Step, Week,
};
use chrono::{DateTime, Duration, TimeZone, Utc};

const TARGET: Week = [LineValue::CLOSED; 7];
const OLD: Week = [LineValue::open(600, 1200); 7];

fn now() -> DateTime<Utc> {
    Utc.with_ymd_and_hms(2026, 12, 20, 1, 0, 0).unwrap()
}

fn job() -> DeviceJob {
    DeviceJob {
        device_id: 1,
        target: TARGET,
        reason: JobReason::Reconcile {
            override_ids: vec!["x".to_owned()],
        },
        state: JobState::Pending,
        attempt: 0,
        next_attempt_at: None,
        reconcile_backoff_min: 0,
        last_set: None,
        last_readback: None,
        priority: 1,
        created_at: now(),
        updated_at: now(),
    }
}

#[derive(Clone, Copy)]
enum Read {
    Holds(Week),
    Fails,
    Empty,
}

/// Plays `sets` and `reads` in order; returns what was done: `S`end, `R`ead, or a wait in ms.
fn run(
    job: &mut DeviceJob,
    precheck: bool,
    sets: &[bool],
    reads: &[Read],
) -> (Vec<String>, JobCycle) {
    let mut sets: VecDeque<bool> = sets.iter().copied().collect();
    let mut reads: VecDeque<Read> = reads.iter().copied().collect();
    let mut cycle = JobCycle::start(job, precheck, now());
    let mut done = Vec::new();
    loop {
        match cycle.step() {
            Step::Send => {
                done.push("S".to_owned());
                let set = SetOutcome {
                    ok: sets.pop_front().expect("an unscripted send"),
                    checksum: 1,
                    message: String::new(),
                    rtt_ms: 1,
                    at: now(),
                };
                cycle.on_set(job, set, 0.0);
            }
            Step::Read => {
                done.push("R".to_owned());
                let read = match reads.pop_front().expect("an unscripted read") {
                    Read::Holds(week) => Ok(Some(week)),
                    Read::Empty => Ok(None),
                    Read::Fails => Err(ReadFailure {
                        message: "No response from device.".to_owned(),
                    }),
                };
                cycle.on_read(job, &read, now(), 0.0);
            }
            Step::Wait(wait) => {
                done.push(wait.as_millis().to_string());
                cycle.waited(job);
            }
            Step::Finished => break,
        }
    }
    assert!(sets.is_empty() && reads.is_empty(), "left over");
    (done, cycle)
}

#[test]
fn send_then_read_back_verifies() {
    let mut job = job();
    let (done, cycle) = run(&mut job, false, &[true], &[Read::Holds(TARGET)]);
    assert_eq!(done, ["S", "R"]);
    assert_eq!(job.state, JobState::Verified);
    assert!(!cycle.converged_by_readback());
    assert_eq!(job.last_readback.unwrap().matched, Some(true));
}

/// Covers a timeout and a checksum mismatch alike: both are a failed step 1.
#[test]
fn three_unanswered_sends_fail_the_job() {
    let mut job = job();
    let reads = [Read::Fails, Read::Holds(OLD)];
    let (done, _) = run(&mut job, false, &[false; 3], &reads);
    assert_eq!(done, ["S", "3000", "R", "S", "8000", "R", "S"]);
    assert_eq!(job.state, JobState::Failed);
    assert_eq!(job.attempt, 3);
    assert_eq!(job.reconcile_backoff_min, 15);
    assert_eq!(job.next_attempt_at, Some(now() + Duration::minutes(15)));

    // The next cycle waits longer.
    let reads = [Read::Fails, Read::Fails, Read::Fails];
    run(&mut job, true, &[false; 3], &reads);
    assert_eq!(job.reconcile_backoff_min, 30);
}

#[test]
fn a_lost_answer_is_not_sent_again_when_the_device_already_took_it() {
    let mut job = job();
    let (done, cycle) = run(&mut job, false, &[false], &[Read::Holds(TARGET)]);
    assert_eq!(done, ["S", "3000", "R"]);
    assert_eq!(job.state, JobState::Verified);
    assert!(cycle.converged_by_readback());
}

#[test]
fn a_failed_read_back_is_read_again_before_anything_is_rewritten() {
    let mut job1 = job();
    let reads = [Read::Fails, Read::Empty, Read::Holds(TARGET)];
    let (done, _) = run(&mut job1, false, &[true], &reads);
    assert_eq!(done, ["S", "R", "2000", "R", "5000", "R"]);
    assert_eq!(job1.state, JobState::Verified);

    // Still unreadable: a whole new attempt.
    let mut job2 = job();
    let reads = [
        Read::Fails,
        Read::Fails,
        Read::Fails,
        Read::Fails,
        Read::Holds(TARGET),
    ];
    let (done, _) = run(&mut job2, false, &[true, true], &reads);
    assert_eq!(
        done,
        ["S", "R", "2000", "R", "5000", "R", "3000", "R", "S", "R"]
    );
    assert_eq!(job2.state, JobState::Verified);
}

#[test]
fn a_device_that_holds_something_else_is_written_again() {
    let mut job = job();
    let reads = [Read::Holds(OLD); 5];
    let (done, _) = run(&mut job, false, &[true; 3], &reads);
    assert_eq!(
        done,
        ["S", "R", "3000", "R", "S", "R", "8000", "R", "S", "R"]
    );
    assert_eq!(job.state, JobState::Failed);
    assert_eq!(job.last_readback.unwrap().mismatch_days.len(), 7);
}

#[test]
fn stopping_hands_the_job_back_to_the_queue() {
    let mut job = job();
    let mut cycle = JobCycle::start(&mut job, false, now());
    assert_eq!(job.state, JobState::Sending);
    cycle.abort(&mut job, now());
    assert_eq!(cycle.step(), Step::Finished);
    assert_eq!(job.state, JobState::Pending);
}

#[test]
fn only_a_week_the_command_can_carry_becomes_a_schedule() {
    let mut week = OLD;
    week[6] = LineValue::CLOSED;
    let schedule = device_schedule(&week).unwrap();
    assert_eq!(week_from_days(&schedule.days), Some(week));
    assert_eq!(week_from_days(&schedule.days[..6]), None);
    week[2] = LineValue::open(1200, 600);
    assert!(device_schedule(&week).unwrap_err().contains("WED"));
}
