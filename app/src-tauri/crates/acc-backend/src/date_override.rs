//! The date-override worker: applies and restores the overrides the operator registered
//! (「날짜별 예외」), whether or not a window is open.
//!
//! `acc_core::date_override` decides what each device should hold; this drives it against the link.
//! One worker, one device at a time, and every command borrows the serial port on its own, so the
//! operator's commands go in between. It stands aside while the operator's own schedule send or a
//! file transfer is running, and stops for a minute after "stop all".
//!
//! **This is the only code path that writes operating hours without a click**, and it only ever
//! acts on a registered override: [`DateOverrideService::drain_queue`] is the one caller of
//! [`DateOverrideService::run_device_job`], which is the one caller of
//! [`DateOverrideHost::send_week`], and every send has an audit entry before it, after its answer
//! and after the read-back. `tests/no_auto_operating_hours_send.rs` pins those names.
//!
//! It lives here and not in the app crate so the whole loop is tested without a COM port; the app
//! side is the [`DateOverrideHost`] adapter in `commands/date_override/`.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, MutexGuard};
use std::time::Duration;

use acc_core::date_override::audit::{self, AuditEvent, AuditLog, Moment};
use acc_core::date_override::{
    device_schedule, DateOverrideSnapshot, DateOverrideToast, DeviceJob, JobState, OverrideBook,
    OverridePaths, Planned, ReadOutcome, ReconcileRequest, SetOutcome, Step, Trigger, Week,
};
use acc_protocol::mt_sc::{ScheduleFile, ScheduleReadError};
use acc_protocol::operating_hours::OperatingHoursSchedule;
use tokio::sync::Notify;
use tokio::time::Instant;

use crate::http::BoxFuture;
use crate::services::CancellationToken;

/// How often the worker looks at the clock when nothing wakes it: the date may have turned.
const TICK: Duration = Duration::from_secs(60);
/// Left free on the radio between two devices.
const DEVICE_GAP: Duration = Duration::from_millis(300);
/// How often a busy port is looked at again.
const BUSY_POLL: Duration = Duration::from_millis(500);
/// How long nothing is sent after "stop all".
const STOP_HOLD: Duration = Duration::from_secs(60);

const SCHEDULER: &str = "scheduler";

/// What the worker needs from the app.
pub trait DateOverrideHost: Send + Sync {
    /// The SNTP-corrected time and the store's time zone.
    fn moment(&self) -> Moment;
    /// SNTP has answered since launch.
    fn clock_ready(&self) -> bool;
    fn connected(&self) -> bool;
    /// This PC's devices: the saved list and the ones connected now.
    fn known_devices(&self) -> Vec<u8>;
    /// The last schedule loaded from the server, if it belongs to this store.
    fn server_week(&self) -> Option<Week>;
    /// The operator's schedule send or a file transfer is using the port.
    fn bus_busy(&self) -> bool;
    /// GetFile `Setting/MT_SC.TXT`.
    fn read_schedule(
        &self,
        device_id: u8,
    ) -> BoxFuture<'_, Result<ScheduleFile, ScheduleReadError>>;
    /// SET_OPERATE_TIME.
    fn send_week(
        &self,
        device_id: u8,
        schedule: OperatingHoursSchedule,
    ) -> BoxFuture<'_, SetOutcome>;
    fn emit_state(&self, snapshot: DateOverrideSnapshot);
    fn emit_toast(&self, toast: DateOverrideToast);
}

/// The book, and the worker's side of it. One per app.
pub struct DateOverrideService {
    book: Mutex<OverrideBook>,
    audit: AuditLog,
    wake: Notify,
    held_until: Mutex<Option<Instant>>,
    running: AtomicBool,
    /// A restart must not overlap the worker it replaces.
    single_worker: tokio::sync::Mutex<()>,
}

impl DateOverrideService {
    pub fn load(paths: OverridePaths) -> Self {
        let audit = AuditLog::new(&paths.audit);
        Self {
            book: Mutex::new(OverrideBook::load(paths, audit.clone())),
            audit,
            wake: Notify::new(),
            held_until: Mutex::new(None),
            running: AtomicBool::new(false),
            single_worker: tokio::sync::Mutex::new(()),
        }
    }

    /// The book, for an edit or a hook. Follow with [`DateOverrideService::request_reconcile`] or
    /// [`DateOverrideService::wake`] so the worker sees it.
    pub fn book(&self) -> MutexGuard<'_, OverrideBook> {
        self.book.lock().unwrap_or_else(|err| err.into_inner())
    }

    pub fn audit(&self) -> &AuditLog {
        &self.audit
    }

    pub fn snapshot(&self, known: &[u8], at: &Moment) -> DateOverrideSnapshot {
        let running = self.running.load(Ordering::SeqCst);
        self.book().snapshot(known, at, running)
    }

    /// Asks for a pass over every device in `delay_seconds`; asking again restarts the delay.
    pub fn request_reconcile(&self, trigger: Trigger, at: &Moment, delay_seconds: i64) {
        self.book().request(trigger, at, delay_seconds);
        self.wake();
    }

    pub fn wake(&self) {
        self.wake.notify_one();
    }

    /// "Stop all": the running job goes back to the queue after the command on the wire, and
    /// nothing more is sent for a minute.
    pub fn hold(&self) {
        *self.held_until.lock().unwrap_or_else(|e| e.into_inner()) =
            Some(Instant::now() + STOP_HOLD);
    }

    fn held_for(&self) -> Duration {
        let until = *self.held_until.lock().unwrap_or_else(|e| e.into_inner());
        until.map_or(Duration::ZERO, |until| {
            until.saturating_duration_since(Instant::now())
        })
    }

    /// Runs until `cancel`.
    pub async fn run(&self, host: &dyn DateOverrideHost, cancel: CancellationToken) {
        let Some(_single) = cancel.run_until_cancelled(self.single_worker.lock()).await else {
            return;
        };
        let now = host.moment().now;
        self.audit.prune(now);
        self.book().worker_started(now);
        self.running.store(true, Ordering::SeqCst);
        self.emit(host);

        while !cancel.is_cancelled() {
            if self.held_for().is_zero() {
                self.drain_queue(host, &cancel).await;
            }
            let woken = tokio::time::timeout(self.until_next(host), self.wake.notified());
            let _ = cancel.run_until_cancelled(woken).await;
        }

        self.running.store(false, Ordering::SeqCst);
        self.emit(host);
    }

    fn until_next(&self, host: &dyn DateOverrideHost) -> Duration {
        let held = self.held_for();
        if !held.is_zero() {
            return held;
        }
        if !host.connected() {
            return TICK;
        }
        let next = self.book().next_wake(&host.known_devices());
        next.map_or(TICK, |next| {
            let wait = (next - host.moment().now).to_std().unwrap_or_default();
            wait.clamp(Duration::from_secs(1), TICK)
        })
    }

    /// Runs the passes that are due and then the queue, one device at a time. An edit made
    /// meanwhile is looked at before the next device. The only caller of `run_device_job`.
    async fn drain_queue(&self, host: &dyn DateOverrideHost, cancel: &CancellationToken) {
        loop {
            while let Some(request) = self.due(host) {
                self.reconcile(host, request, cancel).await;
            }
            let next = self.book().next_job();
            let Some(device_id) = next else {
                break;
            };
            if !self.may_proceed(host, cancel).await {
                return;
            }
            self.run_device_job(host, device_id, cancel).await;
            pause(DEVICE_GAP, cancel).await;
        }
        self.book().finish_startup();
        self.emit(host);
    }

    fn due(&self, host: &dyn DateOverrideHost) -> Option<ReconcileRequest> {
        if !self.held_for().is_zero() {
            return None;
        }
        let known = host.known_devices();
        let (ready, connected) = (host.clock_ready(), host.connected());
        self.book().due(&host.moment(), ready, connected, &known)
    }

    /// One pass: reads the devices that need it and queues a job for each that is off.
    async fn reconcile(
        &self,
        host: &dyn DateOverrideHost,
        request: ReconcileRequest,
        cancel: &CancellationToken,
    ) {
        let devices = self
            .book()
            .begin_pass(request, &host.known_devices(), &host.moment());
        let server_week = host.server_week();
        let mut queued = 0;
        for device_id in &devices {
            if !self.may_proceed(host, cancel).await {
                // Interrupted: look at everything again once it may go on.
                self.book().request(Trigger::Event, &host.moment(), 0);
                return;
            }
            let must_read = self
                .book()
                .needs_read(*device_id, request.trigger, &host.moment());
            if must_read {
                let read = read_outcome(&host.read_schedule(*device_id).await);
                self.book().on_read(*device_id, &read, &host.moment());
                pause(DEVICE_GAP, cancel).await;
            }
            let planned = self.book().plan(
                *device_id,
                request.trigger,
                server_week.as_ref(),
                &host.moment(),
            );
            queued += usize::from(planned == Planned::Queued);
        }
        self.book()
            .end_pass(request, devices.len(), queued, &host.moment());
        self.emit(host);
    }

    /// One device's job: send and verify, with its retries. The only caller of
    /// [`DateOverrideHost::send_week`].
    async fn run_device_job(
        &self,
        host: &dyn DateOverrideHost,
        device_id: u8,
        cancel: &CancellationToken,
    ) {
        let begun = self.book().begin_job(device_id, &host.moment());
        let Some((mut job, mut cycle)) = begun else {
            self.emit(host);
            return;
        };
        loop {
            self.book().update_job(&job, &host.moment());
            self.emit(host);
            let step = cycle.step();
            if step == Step::Finished {
                break;
            }
            let mut go_on = self.may_proceed(host, cancel).await;
            if step == Step::Send {
                // The override may have been edited, or its date may have passed, since the last
                // attempt.
                go_on = go_on && self.book().is_current(&job, &host.moment());
            }
            if !go_on {
                cycle.abort(&mut job, host.moment().now);
                continue;
            }
            match step {
                Step::Send => {
                    let sent = host.moment();
                    let set = match device_schedule(&job.target) {
                        Ok(schedule) => {
                            let event = job_event("job.set_sent", &job)
                                .field("target", job.target)
                                .field("checksum_expected", schedule.checksum);
                            audit::record(&self.audit, &sent, SCHEDULER, event);
                            self.book().note_sending(&job, &sent);
                            host.send_week(device_id, schedule).await
                        }
                        Err(message) => SetOutcome {
                            ok: false,
                            checksum: 0,
                            message,
                            rtt_ms: 0,
                            at: sent.now,
                        },
                    };
                    let event = job_event("job.set_response", &job)
                        .field("ok", set.ok)
                        .field("checksum", set.checksum)
                        .field("message", &set.message)
                        .field("rtt_ms", set.rtt_ms);
                    let at = host.moment();
                    audit::record(&self.audit, &at, SCHEDULER, event);
                    cycle.on_set(&mut job, set, jitter(&at));
                    self.record_progress(&job, false, &at);
                }
                Step::Read => {
                    let read = host.read_schedule(device_id).await;
                    let at = host.moment();
                    let outcome =
                        cycle.on_read(&mut job, &read_outcome(&read), at.now, jitter(&at));
                    let (received_bytes, is_truncated) = match &read {
                        Ok(file) => (file.received_bytes, false),
                        Err(error) => (error.received_bytes, error.is_truncated),
                    };
                    let event = job_event("job.readback", &job)
                        .field("ok", outcome.ok)
                        .field("matched", outcome.matched)
                        .field("received_bytes", received_bytes)
                        .field("is_truncated", is_truncated)
                        .field("mismatch_days", outcome.mismatch_days)
                        .field("detail", outcome.message);
                    audit::record(&self.audit, &at, SCHEDULER, event);
                    self.record_progress(&job, cycle.converged_by_readback(), &at);
                }
                Step::Wait(wait) => {
                    pause(wait, cancel).await;
                    cycle.waited(&mut job);
                }
                Step::Finished => {}
            }
        }
    }

    fn record_progress(&self, job: &DeviceJob, converged_by_readback: bool, at: &Moment) {
        let event = match job.state {
            JobState::Verified if converged_by_readback => "job.converged_by_readback",
            JobState::Verified => "job.verified",
            JobState::Retrying => "job.retry_scheduled",
            JobState::Failed => "job.failed",
            _ => return,
        };
        let mut event = job_event(event, job);
        if let Some(next) = job.next_attempt_at {
            event = event
                .field("next_attempt_at", next)
                .field("backoff_ms", (next - at.now).num_milliseconds());
        }
        audit::record(&self.audit, at, SCHEDULER, event);
    }

    /// Waits for the port to be free. `false`: shutting down, stopped or disconnected.
    async fn may_proceed(&self, host: &dyn DateOverrideHost, cancel: &CancellationToken) -> bool {
        loop {
            if cancel.is_cancelled() || !self.held_for().is_zero() || !host.connected() {
                return false;
            }
            if !host.bus_busy() {
                return true;
            }
            pause(BUSY_POLL, cancel).await;
        }
    }

    fn emit(&self, host: &dyn DateOverrideHost) {
        let toasts = self.book().take_toasts();
        host.emit_state(self.snapshot(&host.known_devices(), &host.moment()));
        for toast in toasts {
            host.emit_toast(toast);
        }
    }
}

async fn pause(duration: Duration, cancel: &CancellationToken) {
    let _ = cancel
        .run_until_cancelled(tokio::time::sleep(duration))
        .await;
}

fn read_outcome(read: &Result<ScheduleFile, ScheduleReadError>) -> ReadOutcome {
    match read {
        Ok(file) => Ok(file.week.map(|week| week.map(Into::into))),
        Err(error) => Err(error.clone().into()),
    }
}

fn job_event(name: &'static str, job: &DeviceJob) -> AuditEvent {
    AuditEvent::new(name)
        .device(job.device_id)
        .reason(&job.reason)
        .field("attempt", job.attempt)
}

/// −1.0..=1.0, so devices that failed together are not retried in lockstep.
fn jitter(at: &Moment) -> f64 {
    f64::from(at.now.timestamp_subsec_micros() % 2_001) / 1_000.0 - 1.0
}
