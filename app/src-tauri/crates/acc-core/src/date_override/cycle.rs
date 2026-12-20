//! The two-step send-and-verify state machine of one device's job.
//!
//! [`JobCycle`] says what to do next ([`Step`]); the caller does it and reports back. Sending,
//! reading, waiting and auditing stay outside, so every path is testable without a link.
//!
//! * Step 1 is SET_OPERATE_TIME and its checksum echo, step 2 re-reading `MT_SC.TXT`.
//! * A failed step 1 or a mismatch in step 2 costs an attempt; there are [`MAX_ATTEMPTS`].
//! * **A lost answer is not a lost write.** Every resend is preceded by a read, and a device that
//!   already holds the target is done without sending it again.
//! * A failed *read* after a good step 1 is read again twice before it costs an attempt, so the
//!   device does not rewrite its flash for nothing.

use std::time::Duration;

use chrono::{DateTime, Utc};

use super::model::{
    mismatched_days, DeviceJob, JobState, ReadOutcome, ReadbackOutcome, SetOutcome,
};

/// Full send-and-verify attempts per cycle: one, plus two automatic retries.
pub const MAX_ATTEMPTS: u8 = 3;
/// Before the second and the third attempt, ±25 %.
const RETRY_BACKOFF_MS: [u64; 2] = [3_000, 8_000];
/// Before each re-read after a failed read-back.
const REREAD_BACKOFF_MS: [u64; 2] = [2_000, 5_000];

/// What the caller does next.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Step {
    /// Read `MT_SC.TXT`, then [`JobCycle::on_read`].
    Read,
    /// Send SET_OPERATE_TIME, then [`JobCycle::on_set`].
    Send,
    /// Wait, then [`JobCycle::waited`].
    Wait(Duration),
    /// The job is `Verified`, `Failed` or — after [`JobCycle::abort`] — `Pending` again.
    Finished,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Phase {
    /// Look before (re)sending.
    Precheck,
    Send,
    Verify {
        rereads: usize,
    },
    WaitRetry(Duration),
    WaitReread {
        rereads: usize,
    },
    Finished,
}

#[derive(Debug, Clone)]
pub struct JobCycle {
    phase: Phase,
    converged_by_readback: bool,
}

impl JobCycle {
    /// Starts at attempt 1. `precheck` when the device may already hold the target — an earlier
    /// send went unanswered or was interrupted, or the last read is old.
    pub fn start(job: &mut DeviceJob, precheck: bool, now: DateTime<Utc>) -> Self {
        job.attempt = 1;
        job.next_attempt_at = None;
        job.updated_at = now;
        job.state = if precheck {
            JobState::Verifying
        } else {
            JobState::Sending
        };
        Self {
            phase: if precheck {
                Phase::Precheck
            } else {
                Phase::Send
            },
            converged_by_readback: false,
        }
    }

    pub fn step(&self) -> Step {
        match self.phase {
            Phase::Precheck | Phase::Verify { .. } => Step::Read,
            Phase::Send => Step::Send,
            Phase::WaitRetry(wait) => Step::Wait(wait),
            Phase::WaitReread { rereads } => {
                Step::Wait(Duration::from_millis(REREAD_BACKOFF_MS[rereads]))
            }
            Phase::Finished => Step::Finished,
        }
    }

    /// The job ended `Verified` on a read alone: an earlier send had reached the device after all.
    pub fn converged_by_readback(&self) -> bool {
        self.converged_by_readback
    }

    /// Step 1's answer. `jitter` is −1.0..=1.0.
    pub fn on_set(&mut self, job: &mut DeviceJob, set: SetOutcome, jitter: f64) {
        let (ok, at) = (set.ok, set.at);
        job.last_set = Some(set);
        job.last_readback = None;
        job.updated_at = at;
        if ok {
            job.state = JobState::SentAwaitingVerify;
            self.phase = Phase::Verify { rereads: 0 };
        } else {
            self.attempt_failed(job, at, jitter);
        }
    }

    /// A read's answer — the look before a send, or step 2.
    pub fn on_read(
        &mut self,
        job: &mut DeviceJob,
        read: &ReadOutcome,
        at: DateTime<Utc>,
        jitter: f64,
    ) -> ReadbackOutcome {
        let outcome = readback(job, read, at);
        job.updated_at = at;

        if let Phase::Precheck = self.phase {
            if outcome.matched == Some(true) {
                self.converged_by_readback = true;
                self.verified(job, outcome.clone());
            } else {
                // Not there yet, or unreadable: sending is the only way forward.
                job.state = JobState::Sending;
                self.phase = Phase::Send;
            }
            return outcome;
        }

        let Phase::Verify { rereads } = self.phase else {
            return outcome;
        };
        match outcome.matched {
            Some(true) => self.verified(job, outcome.clone()),
            None if rereads < REREAD_BACKOFF_MS.len() => {
                job.last_readback = Some(outcome.clone());
                job.state = JobState::Verifying;
                self.phase = Phase::WaitReread { rereads };
            }
            _ => {
                job.last_readback = Some(outcome.clone());
                self.attempt_failed(job, at, jitter);
            }
        }
        outcome
    }

    /// A [`Step::Wait`] is over.
    pub fn waited(&mut self, job: &mut DeviceJob) {
        match self.phase {
            Phase::WaitRetry(_) => {
                job.attempt += 1;
                job.next_attempt_at = None;
                job.state = JobState::Verifying;
                self.phase = Phase::Precheck;
            }
            Phase::WaitReread { rereads } => {
                self.phase = Phase::Verify {
                    rereads: rereads + 1,
                };
            }
            _ => {}
        }
    }

    /// Stops here and hands the job back to the queue: emergency stop, lost connection, shutdown,
    /// or a target that changed. Nothing is lost — the next run reads first.
    pub fn abort(&mut self, job: &mut DeviceJob, at: DateTime<Utc>) {
        self.phase = Phase::Finished;
        job.state = JobState::Pending;
        job.next_attempt_at = None;
        job.updated_at = at;
    }

    fn verified(&mut self, job: &mut DeviceJob, outcome: ReadbackOutcome) {
        self.phase = Phase::Finished;
        job.state = JobState::Verified;
        job.last_readback = Some(outcome);
        job.next_attempt_at = None;
        job.reconcile_backoff_min = 0;
    }

    fn attempt_failed(&mut self, job: &mut DeviceJob, at: DateTime<Utc>, jitter: f64) {
        if job.attempt >= MAX_ATTEMPTS {
            self.phase = Phase::Finished;
            job.state = JobState::Failed;
            job.reconcile_backoff_min = next_backoff_min(job.reconcile_backoff_min);
            job.next_attempt_at =
                Some(at + chrono::Duration::minutes(i64::from(job.reconcile_backoff_min)));
            return;
        }
        let base = RETRY_BACKOFF_MS[usize::from(job.attempt) - 1] as f64;
        let wait_ms = (base * (1.0 + 0.25 * jitter.clamp(-1.0, 1.0))).round() as u64;
        job.state = JobState::Retrying;
        job.next_attempt_at = Some(at + chrono::Duration::milliseconds(wait_ms as i64));
        self.phase = Phase::WaitRetry(Duration::from_millis(wait_ms));
    }
}

/// 15 → 30 → 60 minutes between exhausted cycles; a device that is switched off must not keep the
/// bus busy.
pub fn next_backoff_min(current: u16) -> u16 {
    match current {
        0 => 15,
        15 => 30,
        _ => 60,
    }
}

fn readback(job: &DeviceJob, read: &ReadOutcome, at: DateTime<Utc>) -> ReadbackOutcome {
    let failed = |message: String| ReadbackOutcome {
        ok: false,
        matched: None,
        mismatch_days: Vec::new(),
        message,
        at,
    };
    match read {
        Err(error) => failed(error.message.clone()),
        Ok(None) => failed("MT_SC.TXT is empty.".to_owned()),
        Ok(Some(week)) => {
            let days = mismatched_days(&job.target, week);
            ReadbackOutcome {
                ok: true,
                matched: Some(days.is_empty()),
                message: if days.is_empty() {
                    "OK".to_owned()
                } else {
                    format!("Mismatch: {}.", days.join(", "))
                },
                mismatch_days: days.into_iter().map(str::to_owned).collect(),
                at,
            }
        }
    }
}
