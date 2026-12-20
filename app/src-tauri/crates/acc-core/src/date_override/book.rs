//! The date-override book: the registered overrides, every device's weekly baseline, what each
//! device was last seen to hold, and the jobs that close the gap.
//!
//! It decides and remembers; it never touches the link. The worker feeds it `MT_SC.TXT` reads
//! ([`OverrideBook::on_read`]), asks what is left to do ([`OverrideBook::plan`]) and runs the jobs.
//!
//! **Baseline protection.** A restore writes the weekly baseline, so a baseline polluted by an
//! override value would make the exception permanent:
//!
//! * a line an override owns, or whose override value has not been restored yet, is never captured
//!   from a device;
//! * only a manual weekly send replaces a known baseline — not a server load, not a file saved from
//!   the Files tab;
//! * while any line of a device's baseline is unknown, nothing is written to that device.

use std::collections::{BTreeMap, BTreeSet};
use std::path::PathBuf;

use acc_protocol::operating_hours::ORDERED_DAYS;
use acc_protocol::{UNICAST_MAX, UNICAST_MIN};
use chrono::{DateTime, Duration, NaiveDate, Utc};
use serde::Serialize;

use super::audit::{record, AuditEvent, AuditLog, Moment};
use super::cycle::{next_backoff_min, JobCycle};
use super::desired::{desired_lines, effective_date, Desired, DATE_BOUNDARY_MINUTES};
use super::model::*;
use super::store::{self, BaselineFile, OverridesFile, FORMAT_VERSION};
use super::triggers::{
    ReconcileRequest, Trigger, Triggers, DEVICE_EVENT_DELAY_SECONDS, MANUAL_SEND_DELAY_SECONDS,
};
use crate::paths::{
    SettingsPaths, DATE_OVERRIDES_FILE_NAME, DATE_OVERRIDE_AUDIT_FILE_NAME,
    WEEKLY_BASELINE_FILE_NAME,
};
use crate::settings::write_json_atomic;

/// A read older than this is taken again before it is trusted.
const VERIFIED_MAX_AGE_HOURS: i64 = 24;
/// A read this recent is as good as the look before a first send.
const RECENT_READ_SECONDS: i64 = 120;
/// A converged device that drops out and comes back is not read again within this time.
const ONLINE_RECHECK_MINUTES: i64 = 15;

/// Where the three files are.
#[derive(Debug, Clone)]
pub struct OverridePaths {
    pub overrides: PathBuf,
    pub baseline: PathBuf,
    pub audit: PathBuf,
}

impl From<&SettingsPaths> for OverridePaths {
    fn from(paths: &SettingsPaths) -> Self {
        Self {
            overrides: paths.root().join(DATE_OVERRIDES_FILE_NAME),
            baseline: paths.root().join(WEEKLY_BASELINE_FILE_NAME),
            audit: paths.root().join(DATE_OVERRIDE_AUDIT_FILE_NAME),
        }
    }
}

/// Why an edit was refused; nothing changed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "code", rename_all = "camelCase")]
pub enum MutationError {
    NotFound,
    /// Not `open < close <= 23:59`.
    InvalidHours,
    /// The range ends before it starts.
    InvalidDates,
    /// The scope names no device.
    NoDevices,
    /// Another enabled override already covers one of the dates on one of the devices.
    Overlap {
        title: String,
    },
    /// The file could not be written.
    Storage {
        message: String,
    },
}

/// What [`OverrideBook::plan`] decided for one device.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Planned {
    /// No override has anything to do with it right now.
    Idle,
    /// Some line's weekly baseline is unknown: nothing is written.
    Held,
    /// It already holds the desired week.
    Converged,
    /// A job is waiting in the queue.
    Queued,
}

#[derive(Debug, Clone, Default)]
struct DeviceRecord {
    /// The last week read from `MT_SC.TXT` (or confirmed by a job).
    verified: Option<Week>,
    verified_at: Option<DateTime<Utc>>,
    /// Something may have changed the device since `verified`.
    stale: bool,
    applied: [Option<AppliedOverride>; 7],
    /// For a device without a job: when to try again to learn its baseline.
    next_check_at: Option<DateTime<Utc>>,
    backoff_min: u16,
}

impl DeviceRecord {
    fn fresh(&self, now: DateTime<Utc>, max_age: Duration) -> Option<&Week> {
        let recent = self.verified_at.is_some_and(|at| now - at < max_age);
        self.verified.as_ref().filter(|_| recent && !self.stale)
    }
}

/// What a device needs, worked out from the current date, overrides, baseline and last read.
enum Assessment {
    Idle,
    Held,
    Converged(Box<Desired>),
    Write(Box<Write>),
}

struct Write {
    desired: Desired,
    target: Week,
    /// Lines that are not known to be right yet.
    changes: Vec<usize>,
    override_ids: Vec<String>,
    /// The first line an override owns / that goes back to the baseline.
    apply_date: Option<NaiveDate>,
    restore_date: Option<NaiveDate>,
    priority: u8,
}

#[derive(Debug, Default)]
struct StartupReport {
    restores: Vec<ToastItem>,
    applies: Vec<ToastItem>,
}

pub struct OverrideBook {
    paths: OverridePaths,
    audit: AuditLog,
    overrides: Vec<DateOverride>,
    baselines: BTreeMap<u8, DeviceBaseline>,
    devices: BTreeMap<u8, DeviceRecord>,
    jobs: BTreeMap<u8, DeviceJob>,
    triggers: Triggers,
    last_reconcile_at: Option<DateTime<Utc>>,
    startup: StartupReport,
    toasts: Vec<DateOverrideToast>,
    storage_warning: Option<String>,
}

impl OverrideBook {
    /// Loads both files. A job that was cut off mid-way goes back to the queue; it reads first.
    pub fn load(paths: OverridePaths, audit: AuditLog) -> Self {
        let mut storage_warning = None;
        let file: OverridesFile =
            store::load(&paths.overrides, &mut storage_warning).unwrap_or_default();
        let baseline: BaselineFile =
            store::load(&paths.baseline, &mut storage_warning).unwrap_or_default();

        let mut jobs: BTreeMap<u8, DeviceJob> = BTreeMap::new();
        for mut job in file.jobs {
            if !matches!(job.state, JobState::Verified | JobState::Failed) {
                job.state = JobState::Pending;
                job.next_attempt_at = None;
            }
            jobs.insert(job.device_id, job);
        }

        Self {
            paths,
            audit,
            overrides: file.overrides,
            baselines: baseline.devices,
            devices: records_from(&file.line_view),
            jobs,
            triggers: Triggers::default(),
            last_reconcile_at: None,
            startup: StartupReport::default(),
            toasts: Vec::new(),
            storage_warning,
        }
    }

    // ── the operator's edits ────────────────────────────────────────────

    /// Adds an override, or replaces the one `input.id` names.
    pub fn upsert(
        &mut self,
        input: DateOverrideInput,
        at: &Moment,
        actor: &str,
    ) -> Result<String, MutationError> {
        let line = input.kind.line();
        if !line.is_sendable() {
            return Err(MutationError::InvalidHours);
        }
        if input.date_to < input.date_from {
            return Err(MutationError::InvalidDates);
        }
        if matches!(&input.scope, Scope::Include { device_ids } if device_ids.is_empty()) {
            return Err(MutationError::NoDevices);
        }
        let before = match &input.id {
            Some(id) => Some(self.find(id).ok_or(MutationError::NotFound)?.clone()),
            None => None,
        };
        let updated = DateOverride {
            id: before
                .as_ref()
                .map_or_else(|| self.new_id(at.now), |old| old.id.clone()),
            title: input.title.trim().to_owned(),
            kind: input.kind,
            date_from: input.date_from,
            date_to: input.date_to,
            scope: input.scope,
            conflict_exclusions: before
                .as_ref()
                .map(|old| old.conflict_exclusions.clone())
                .unwrap_or_default(),
            enabled: input.enabled,
            created_at: before.as_ref().map_or(at.now, |old| old.created_at),
            updated_at: at.now,
            actor: actor.to_owned(),
        };
        self.refuse_overlap(&updated)?;

        let id = updated.id.clone();
        self.edit(at, |overrides| {
            match overrides.iter_mut().find(|o| o.id == updated.id) {
                Some(slot) => *slot = updated.clone(),
                None => overrides.push(updated.clone()),
            }
        })?;
        let event = if before.is_some() {
            "override.updated"
        } else {
            "override.created"
        };
        self.record_edit(event, &id, before.as_ref(), Some(&updated), at, actor);
        Ok(id)
    }

    /// Removes an override. Devices it reached keep their [`AppliedOverride`] and are restored.
    pub fn delete(&mut self, id: &str, at: &Moment, actor: &str) -> Result<(), MutationError> {
        let before = self.find(id).ok_or(MutationError::NotFound)?.clone();
        self.edit(at, |overrides| overrides.retain(|o| o.id != id))?;
        self.record_edit("override.deleted", id, Some(&before), None, at, actor);
        Ok(())
    }

    pub fn set_enabled(
        &mut self,
        id: &str,
        enabled: bool,
        at: &Moment,
        actor: &str,
    ) -> Result<(), MutationError> {
        let before = self.find(id).ok_or(MutationError::NotFound)?.clone();
        let updated = DateOverride {
            enabled,
            updated_at: at.now,
            actor: actor.to_owned(),
            ..before.clone()
        };
        self.refuse_overlap(&updated)?;
        self.edit(at, |overrides| replace(overrides, &updated))?;
        self.record_edit(
            "override.enabled",
            id,
            Some(&before),
            Some(&updated),
            at,
            actor,
        );
        Ok(())
    }

    /// Puts a device back into an override a manual weekly send took it out of.
    pub fn reinclude_device(
        &mut self,
        id: &str,
        device_id: u8,
        at: &Moment,
        actor: &str,
    ) -> Result<(), MutationError> {
        let before = self.find(id).ok_or(MutationError::NotFound)?.clone();
        let mut updated = before.clone();
        updated
            .conflict_exclusions
            .retain(|exclusion| exclusion.device_id != device_id);
        self.refuse_overlap(&updated)?;
        self.edit(at, |overrides| replace(overrides, &updated))?;
        self.record_edit(
            "override.updated",
            id,
            Some(&before),
            Some(&updated),
            at,
            actor,
        );
        Ok(())
    }

    /// Queues every failed job again, with the back-off reset. Verified devices are left alone.
    pub fn retry_failed(&mut self, at: &Moment, actor: &str) -> Vec<u8> {
        let failed: Vec<u8> = self
            .jobs
            .values()
            .filter(|job| job.state == JobState::Failed)
            .map(|job| job.device_id)
            .collect();
        for device_id in &failed {
            self.retry_device(*device_id, at, actor);
        }
        failed
    }

    /// Queues one device's unfinished job again. `false`: it has none.
    pub fn retry_device(&mut self, device_id: u8, at: &Moment, actor: &str) -> bool {
        let Some(job) = self.jobs.get_mut(&device_id) else {
            return false;
        };
        if job.state != JobState::Failed {
            return false;
        }
        job.reason = JobReason::ManualRetry {
            override_ids: job.reason.override_ids().to_vec(),
            actor: actor.to_owned(),
        };
        job.state = JobState::Pending;
        job.next_attempt_at = None;
        job.reconcile_backoff_min = 0;
        job.updated_at = at.now;
        let event = AuditEvent::new("job.created")
            .device(device_id)
            .reason(&job.reason)
            .field("target", job.target);
        record(&self.audit, at, actor, event);
        self.save_quietly(at);
        true
    }

    /// The operator's answer to "this device has active overrides" after a manual weekly send.
    /// `weekly` is the server's week — the sent one may have had override values merged in.
    pub fn resolve_conflict(
        &mut self,
        choice: ConflictChoice,
        device_ids: &[u8],
        override_ids: &[String],
        weekly: Option<&Week>,
        at: &Moment,
        actor: &str,
    ) -> Result<(), MutationError> {
        if weekly.is_some_and(|week| week.iter().any(|line| !line.is_sendable())) {
            return Err(MutationError::InvalidHours);
        }
        if choice == ConflictChoice::OverwriteExclude {
            self.edit(at, |overrides| {
                for found in overrides
                    .iter_mut()
                    .filter(|o| override_ids.contains(&o.id))
                {
                    for device_id in device_ids {
                        if found.applies_to(*device_id) {
                            found.conflict_exclusions.push(ConflictExclusion {
                                device_id: *device_id,
                                at: at.now,
                                actor: actor.to_owned(),
                            });
                        }
                    }
                }
            })?;
        }
        if let Some(week) = weekly {
            for device_id in device_ids {
                self.set_baseline_lines(
                    *device_id,
                    BaselineSource::ManualSend,
                    at,
                    actor,
                    |_| true,
                    week,
                );
            }
        }
        let event = AuditEvent::new("conflict.resolved")
            .overrides(override_ids.iter().cloned())
            .field("choice", choice)
            .field("device_ids", device_ids);
        record(&self.audit, at, actor, event);
        self.save_quietly(at);
        Ok(())
    }

    // ── what happened elsewhere in the app ──────────────────────────────

    /// The operator sent `week` to the device and it answered OK: that is the weekly baseline now.
    ///
    /// A line that is under an override *and* carries exactly its value is left as it was: the page
    /// merges override values into what it sends when the operator keeps the overrides, and those
    /// must not become the baseline. [`OverrideBook::resolve_conflict`] then brings the real week.
    pub fn note_manual_send(&mut self, device_id: u8, week: &Week, at: &Moment, actor: &str) {
        let desired = self.desired(device_id, self.today(at));
        let is_merged = |index: usize| {
            matches!(desired.source[index], DesiredSource::Override { .. })
                && desired.lines[index].is_some_and(|line| line.same_schedule(week[index]))
        };
        self.set_baseline_lines(
            device_id,
            BaselineSource::ManualSend,
            at,
            actor,
            |index| !is_merged(index),
            week,
        );
        self.devices.entry(device_id).or_default().stale = true;
        self.request_device(device_id, at, MANUAL_SEND_DELAY_SECONDS);
        self.save_quietly(at);
    }

    /// `MT_SC.TXT` was saved from the Files tab. The baseline does not change; the next pass puts
    /// the desired week back if the device is under an override.
    pub fn note_external_write(&mut self, device_id: u8, at: &Moment, actor: &str) {
        self.devices.entry(device_id).or_default().stale = true;
        let desired = self.desired(device_id, self.today(at));
        let override_ids: Vec<String> = override_ids_in(&desired);
        if !override_ids.is_empty() {
            self.toasts.push(DateOverrideToast {
                kind: ToastKind::ExternalMtScWrite,
                variant: ToastVariant::Warning,
                items: Vec::new(),
                devices: Vec::new(),
                total: 1,
                set_ok: 0,
                read_ok: 0,
                failed: 0,
            });
        }
        let event = AuditEvent::new("mt_sc.external_write")
            .device(device_id)
            .overrides(override_ids);
        record(&self.audit, at, actor, event);
        self.request_device(device_id, at, DEVICE_EVENT_DELAY_SECONDS);
    }

    /// A device answered after not answering: it may have been restarted or swapped. Its back-off
    /// starts over. A radio link that flaps does not cause a read each time.
    pub fn note_device_online(&mut self, device_id: u8, at: &Moment) {
        let unfinished = match self.jobs.get_mut(&device_id) {
            Some(job) if job.state != JobState::Verified => {
                job.reconcile_backoff_min = 0;
                true
            }
            _ => false,
        };
        let record = self.devices.entry(device_id).or_default();
        record.backoff_min = 0;
        let seen_lately = record
            .fresh(at.now, Duration::minutes(ONLINE_RECHECK_MINUTES))
            .is_some();
        if unfinished || !seen_lately {
            record.stale = true;
            self.request_device(device_id, at, DEVICE_EVENT_DELAY_SECONDS);
        }
    }

    // ── scheduling ──────────────────────────────────────────────────────

    pub fn worker_started(&mut self, now: DateTime<Utc>) {
        self.triggers.worker_started(now);
    }

    /// Asks for a pass over every device in `delay_seconds`.
    pub fn request(&mut self, trigger: Trigger, at: &Moment, delay_seconds: i64) {
        let request = ReconcileRequest {
            trigger,
            device: None,
        };
        self.triggers
            .request(request, at.now + Duration::seconds(delay_seconds));
    }

    /// The pass that is due now, if any.
    pub fn due(
        &mut self,
        at: &Moment,
        clock_ready: bool,
        connected: bool,
        known: &[u8],
    ) -> Option<ReconcileRequest> {
        let today = self.today(at);
        self.triggers
            .due(at.now, today, clock_ready, connected)
            .or_else(|| {
                let device = self.candidates(known).into_iter().find(|device_id| {
                    self.recheck_at(*device_id)
                        .is_some_and(|due| connected && due <= at.now)
                })?;
                Some(ReconcileRequest {
                    trigger: Trigger::Periodic,
                    device: Some(device),
                })
            })
    }

    /// When [`OverrideBook::due`] can next have something besides the turn of the date.
    pub fn next_wake(&self, known: &[u8]) -> Option<DateTime<Utc>> {
        let candidates = self.candidates(known);
        let rechecks = candidates
            .iter()
            .filter_map(|device_id| self.recheck_at(*device_id));
        rechecks.chain(self.triggers.next_at()).min()
    }

    /// This PC's devices, plus one that left the saved list while it still holds an override value.
    fn candidates(&self, known: &[u8]) -> BTreeSet<u8> {
        let owed = self
            .devices
            .iter()
            .filter(|(_, record)| record.applied.iter().any(Option::is_some))
            .map(|(device_id, _)| *device_id);
        known.iter().copied().chain(owed).collect()
    }

    fn recheck_at(&self, device_id: u8) -> Option<DateTime<Utc>> {
        match self.jobs.get(&device_id) {
            Some(job) if job.state == JobState::Failed => job.next_attempt_at,
            _ => self.devices.get(&device_id)?.next_check_at,
        }
    }

    // ── one pass ────────────────────────────────────────────────────────

    /// The devices a pass looks at: those an override touches now, those still waiting for a
    /// restore or a retry, and those whose weekly baseline is not known yet.
    pub fn begin_pass(&mut self, request: ReconcileRequest, known: &[u8], at: &Moment) -> Vec<u8> {
        self.last_reconcile_at = Some(at.now);
        let today = self.today(at);
        self.candidates(known)
            .into_iter()
            .filter(|device_id| request.device.is_none_or(|only| only == *device_id))
            .filter(|device_id| {
                self.is_involved(*device_id, today)
                    || !self.has_baseline(*device_id)
                    || self.recheck_at(*device_id).is_some()
                    || self
                        .jobs
                        .get(device_id)
                        .is_some_and(|job| job.state == JobState::Pending)
            })
            .collect()
    }

    /// Whether the pass must read the device before deciding: nothing recent is known, ACC was off,
    /// the operator asked, or an earlier send may have reached it unseen.
    pub fn needs_read(&self, device_id: u8, trigger: Trigger, at: &Moment) -> bool {
        let unsettled = self
            .jobs
            .get(&device_id)
            .is_some_and(|job| job.state != JobState::Verified);
        let fresh = self.devices.get(&device_id).is_some_and(|record| {
            record
                .fresh(at.now, Duration::hours(VERIFIED_MAX_AGE_HOURS))
                .is_some()
        });
        matches!(trigger, Trigger::Startup | Trigger::Manual)
            || unsettled
            || !fresh
            || !self.has_baseline(device_id)
    }

    /// Takes in an `MT_SC.TXT` read, and the weekly baseline it reveals.
    pub fn on_read(&mut self, device_id: u8, read: &ReadOutcome, at: &Moment) {
        let Ok(Some(week)) = read else {
            self.devices.entry(device_id).or_default().stale = true;
            return;
        };
        let record = self.devices.entry(device_id).or_default();
        record.verified = Some(*week);
        record.verified_at = Some(at.now);
        record.stale = false;

        // B1: a line that is, or was, under an override does not show the weekly schedule.
        let desired = self.desired(device_id, self.today(at));
        let applied = self.devices[&device_id].applied.clone();
        let known = self.baseline_lines(device_id);
        self.set_baseline_lines(
            device_id,
            BaselineSource::MtScCapture,
            at,
            "scheduler",
            |index| {
                known[index].is_none()
                    && desired.source[index] == DesiredSource::Baseline
                    && applied[index].is_none()
                    && week[index].is_sendable()
            },
            week,
        );
    }

    /// Decides what the device needs and queues a job for it. `server_week` (the cached server
    /// schedule) stands in for baseline lines the device itself could not reveal.
    pub fn plan(
        &mut self,
        device_id: u8,
        trigger: Trigger,
        server_week: Option<&Week>,
        at: &Moment,
    ) -> Planned {
        let today = self.today(at);
        let read_now = self.devices.get(&device_id).is_some_and(|record| {
            record
                .fresh(at.now, Duration::seconds(RECENT_READ_SECONDS))
                .is_some()
        });
        if let Some(week) = server_week.filter(|_| read_now && self.is_involved(device_id, today)) {
            let known = self.baseline_lines(device_id);
            self.set_baseline_lines(
                device_id,
                BaselineSource::ServerCache,
                at,
                "scheduler",
                |index| known[index].is_none() && week[index].is_sendable(),
                week,
            );
        }

        let planned = match self.assess(device_id, at) {
            Assessment::Idle => {
                self.settle(device_id, None, at);
                if self.has_baseline(device_id) {
                    self.clear_recheck(device_id);
                } else {
                    self.schedule_recheck(device_id, at);
                }
                Planned::Idle
            }
            Assessment::Held => {
                self.jobs.remove(&device_id);
                self.schedule_recheck(device_id, at);
                Planned::Held
            }
            Assessment::Converged(desired) => {
                self.settle(device_id, Some(&desired), at);
                self.clear_recheck(device_id);
                Planned::Converged
            }
            Assessment::Write(write) => {
                self.clear_recheck(device_id);
                if trigger == Trigger::Startup {
                    self.note_startup(device_id, &write, today, at);
                }
                self.queue(device_id, &write, trigger, at);
                Planned::Queued
            }
        };
        self.save_quietly(at);
        planned
    }

    /// `reconcile.run`, once the pass has looked at every device.
    pub fn end_pass(&self, request: ReconcileRequest, checked: usize, jobs: usize, at: &Moment) {
        let actor = if request.trigger == Trigger::Startup {
            "startup"
        } else {
            "scheduler"
        };
        let mut event = AuditEvent::new("reconcile.run")
            .field("trigger", request.trigger.code())
            .field("devices_checked", checked)
            .field("jobs_created", jobs);
        if let Some(device_id) = request.device {
            event = event.device(device_id);
        }
        record(&self.audit, at, actor, event);
    }

    // ── jobs ────────────────────────────────────────────────────────────

    /// The next device in the queue: overdue restores, today, tomorrow, the rest; then by id.
    pub fn next_job(&self) -> Option<u8> {
        self.jobs
            .values()
            .filter(|job| job.state == JobState::Pending)
            .min_by_key(|job| (job.priority, job.device_id))
            .map(|job| job.device_id)
    }

    /// Starts the device's queued job against what it needs *now* — an override may have been
    /// edited since it was queued. `None` when there is nothing left to do.
    pub fn begin_job(&mut self, device_id: u8, at: &Moment) -> Option<(DeviceJob, JobCycle)> {
        let mut job = self
            .jobs
            .get(&device_id)
            .filter(|job| job.state == JobState::Pending)?
            .clone();
        match self.assess(device_id, at) {
            Assessment::Write(write) => {
                if write.target != job.target {
                    self.queue(device_id, &write, Trigger::Event, at);
                    job = self.jobs[&device_id].clone();
                }
            }
            Assessment::Converged(desired) => {
                self.settle(device_id, Some(&desired), at);
                self.save_quietly(at);
                return None;
            }
            Assessment::Idle | Assessment::Held => {
                self.jobs.remove(&device_id);
                self.save_quietly(at);
                return None;
            }
        }
        let just_read = self.devices.get(&device_id).is_some_and(|record| {
            record
                .fresh(at.now, Duration::seconds(RECENT_READ_SECONDS))
                .is_some()
        });
        let precheck = job.last_set.is_some() || !just_read;
        let cycle = JobCycle::start(&mut job, precheck, at.now);
        Some((job, cycle))
    }

    /// Whether the week a running job is about to send is still the one the device should hold.
    pub fn is_current(&self, job: &DeviceJob, at: &Moment) -> bool {
        self.desired(job.device_id, self.today(at))
            .writable(&self.baseline_lines(job.device_id))
            == Some(job.target)
    }

    /// Call right before SET_OPERATE_TIME goes out: from here on the device may hold override
    /// values, and that must survive a crash so they are restored.
    pub fn note_sending(&mut self, job: &DeviceJob, at: &Moment) {
        let desired = self.desired(job.device_id, self.today(at));
        self.mark_applied(job.device_id, &desired);
        self.devices.entry(job.device_id).or_default().stale = true;
        self.update_job(job, at);
    }

    /// Stores the running job's progress; a verified one settles the device.
    pub fn update_job(&mut self, job: &DeviceJob, at: &Moment) {
        let device_id = job.device_id;
        self.jobs.insert(device_id, job.clone());
        if job.state == JobState::Verified {
            let record = self.devices.entry(device_id).or_default();
            record.verified = Some(job.target);
            record.verified_at = Some(at.now);
            record.stale = false;
            if self.is_current(job, at) {
                let desired = self.desired(device_id, self.today(at));
                self.settle(device_id, Some(&desired), at);
            }
        }
        self.save_quietly(at);
    }

    /// Finished toasts, each handed out once.
    pub fn take_toasts(&mut self) -> Vec<DateOverrideToast> {
        std::mem::take(&mut self.toasts)
    }

    /// The startup report, once the jobs the startup pass queued have run.
    pub fn finish_startup(&mut self) {
        let report = std::mem::take(&mut self.startup);
        for (kind, items) in [
            (ToastKind::StartupRestore, report.restores),
            (ToastKind::StartupApply, report.applies),
        ] {
            if !items.is_empty() {
                let toast = self.result_toast(kind, items);
                self.toasts.push(toast);
            }
        }
    }

    // ── reading ─────────────────────────────────────────────────────────

    pub fn today(&self, at: &Moment) -> NaiveDate {
        effective_date(at.now, &at.time_zone_id)
    }

    pub fn snapshot(
        &self,
        known: &[u8],
        at: &Moment,
        worker_running: bool,
    ) -> DateOverrideSnapshot {
        let today = self.today(at);
        let known: BTreeSet<u8> = known.iter().copied().collect();
        let held = known
            .iter()
            .filter(|device_id| {
                self.is_involved(**device_id, today) && !self.has_baseline(**device_id)
            })
            .map(|device_id| HeldDevice {
                device_id: *device_id,
                days: self
                    .baseline_lines(*device_id)
                    .iter()
                    .zip(ORDERED_DAYS)
                    .filter(|(line, _)| line.is_none())
                    .map(|(_, day)| day.to_owned())
                    .collect(),
            })
            .collect();
        DateOverrideSnapshot {
            overrides: self.overrides.clone(),
            jobs: self.jobs.values().cloned().collect(),
            line_view: known
                .iter()
                .flat_map(|device_id| self.line_view(*device_id, today))
                .collect(),
            baselines: self
                .baselines
                .iter()
                .map(|(device_id, baseline)| BaselineView {
                    device_id: *device_id,
                    baseline: baseline.clone(),
                })
                .collect(),
            held,
            next_recheck_at: known
                .iter()
                .filter_map(|device_id| self.recheck_at(*device_id))
                .min(),
            devices: known.into_iter().collect(),
            today,
            time_zone_id: at.time_zone_id.clone(),
            last_reconcile_at: self.last_reconcile_at,
            worker_running,
            storage_warning: self.storage_warning.clone(),
        }
    }

    // ── internals ───────────────────────────────────────────────────────

    fn find(&self, id: &str) -> Option<&DateOverride> {
        self.overrides.iter().find(|o| o.id == id)
    }

    /// Time-ordered and unique on this PC, which is the only place it is used.
    fn new_id(&self, now: DateTime<Utc>) -> String {
        (0u32..)
            .map(|suffix| format!("{:012x}-{suffix:02x}", now.timestamp_millis()))
            .find(|id| self.find(id).is_none())
            .expect("a free suffix")
    }

    fn refuse_overlap(&self, candidate: &DateOverride) -> Result<(), MutationError> {
        if !candidate.enabled {
            return Ok(());
        }
        let shares_a_device = |other: &DateOverride| {
            (UNICAST_MIN..=UNICAST_MAX).any(|id| candidate.applies_to(id) && other.applies_to(id))
        };
        match self.overrides.iter().find(|other| {
            other.id != candidate.id
                && other.enabled
                && other.date_from <= candidate.date_to
                && candidate.date_from <= other.date_to
                && shares_a_device(other)
        }) {
            Some(other) => Err(MutationError::Overlap {
                title: other.title.clone(),
            }),
            None => Ok(()),
        }
    }

    /// Changes the overrides and saves; a save that fails leaves them as they were.
    fn edit(
        &mut self,
        at: &Moment,
        change: impl FnOnce(&mut Vec<DateOverride>),
    ) -> Result<(), MutationError> {
        let before = self.overrides.clone();
        change(&mut self.overrides);
        self.save(at).map_err(|error| {
            self.overrides = before;
            MutationError::Storage { message: error }
        })
    }

    fn record_edit(
        &self,
        event: &'static str,
        id: &str,
        before: Option<&DateOverride>,
        after: Option<&DateOverride>,
        at: &Moment,
        actor: &str,
    ) {
        let event = AuditEvent::new(event)
            .overrides([id.to_owned()])
            .field("before", before)
            .field("after", after);
        record(&self.audit, at, actor, event);
    }

    fn request_device(&mut self, device_id: u8, at: &Moment, delay_seconds: i64) {
        let request = ReconcileRequest {
            trigger: Trigger::Event,
            device: Some(device_id),
        };
        self.triggers
            .request(request, at.now + Duration::seconds(delay_seconds));
    }

    fn baseline_lines(&self, device_id: u8) -> PartialWeek {
        self.baselines
            .get(&device_id)
            .map_or([None; 7], |baseline| baseline.lines)
    }

    fn has_baseline(&self, device_id: u8) -> bool {
        self.baselines
            .get(&device_id)
            .is_some_and(DeviceBaseline::is_complete)
    }

    /// Writes the lines `wanted` picks from `week`; records and audits only when there are any.
    fn set_baseline_lines(
        &mut self,
        device_id: u8,
        source: BaselineSource,
        at: &Moment,
        actor: &str,
        wanted: impl Fn(usize) -> bool,
        week: &Week,
    ) {
        let lines: Vec<usize> = (0..7).filter(|index| wanted(*index)).collect();
        if lines.is_empty() {
            return;
        }
        let baseline = self.baselines.entry(device_id).or_default();
        for index in lines {
            baseline.set(index, week[index], source, at.now);
        }
        let event = AuditEvent::new("baseline.updated")
            .device(device_id)
            .field("source", source)
            .field("lines", baseline.lines);
        record(&self.audit, at, actor, event);
    }

    fn desired(&self, device_id: u8, today: NaiveDate) -> Desired {
        desired_lines(
            device_id,
            today,
            &self.overrides,
            &self.baseline_lines(device_id),
        )
    }

    /// An override owns a line now, or one that did has not been restored yet.
    fn is_involved(&self, device_id: u8, today: NaiveDate) -> bool {
        let owes_restore = self
            .devices
            .get(&device_id)
            .is_some_and(|record| record.applied.iter().any(Option::is_some));
        owes_restore || self.desired(device_id, today).has_override()
    }

    fn assess(&self, device_id: u8, at: &Moment) -> Assessment {
        let today = self.today(at);
        if !self.is_involved(device_id, today) {
            return Assessment::Idle;
        }
        let desired = self.desired(device_id, today);
        let Some(target) = desired.writable(&self.baseline_lines(device_id)) else {
            return Assessment::Held;
        };
        let record = self.devices.get(&device_id);
        let seen =
            record.and_then(|record| record.fresh(at.now, Duration::hours(VERIFIED_MAX_AGE_HOURS)));
        let changes: Vec<usize> = (0..7)
            .filter(|index| !seen.is_some_and(|week| week[*index].same_schedule(target[*index])))
            .collect();
        if changes.is_empty() {
            return Assessment::Converged(Box::new(desired));
        }

        let mut write = Write {
            target,
            override_ids: Vec::new(),
            apply_date: None,
            restore_date: None,
            priority: 3,
            changes,
            desired,
        };
        for index in &write.changes {
            let applied = record.and_then(|record| record.applied[*index].as_ref());
            let (id, priority) = match (&write.desired.source[*index], applied) {
                (DesiredSource::Override { id, date }, _) => {
                    write.apply_date = write.apply_date.min(Some(*date)).or(Some(*date));
                    let days_ahead = (*date - today).num_days();
                    (id.clone(), u8::try_from(days_ahead + 1).unwrap_or(3).min(3))
                }
                (DesiredSource::Baseline, Some(applied)) => {
                    write.restore_date = write.restore_date.or(Some(applied.date));
                    (applied.override_id.clone(), 0)
                }
                (DesiredSource::Baseline, None) => continue,
            };
            write.priority = write.priority.min(priority);
            if !write.override_ids.contains(&id) {
                write.override_ids.push(id);
            }
        }
        if write.override_ids.is_empty() {
            // Only weekly lines are off. While an override owns a line, the device's whole week is
            // ours to keep; otherwise it is not this feature's business.
            write.override_ids = override_ids_in(&write.desired);
            if write.override_ids.is_empty() {
                return Assessment::Idle;
            }
        }
        Assessment::Write(Box::new(write))
    }

    fn queue(&mut self, device_id: u8, write: &Write, trigger: Trigger, at: &Moment) {
        if let Some(job) = self.jobs.get_mut(&device_id) {
            if job.target == write.target && job.state != JobState::Verified {
                job.state = JobState::Pending;
                job.next_attempt_at = None;
                job.updated_at = at.now;
                return;
            }
        }
        let override_ids = write.override_ids.clone();
        let reason = match (trigger, write.apply_date, write.restore_date) {
            (Trigger::Startup, _, _) => JobReason::Catchup { override_ids },
            (_, Some(date), _) => JobReason::Apply { override_ids, date },
            (_, None, Some(date)) => JobReason::Restore { override_ids, date },
            (_, None, None) => JobReason::Reconcile { override_ids },
        };
        let event = AuditEvent::new("job.created")
            .device(device_id)
            .reason(&reason)
            .field("target", write.target)
            .field("desired_source", &write.desired.source);
        record(&self.audit, at, "scheduler", event);
        self.jobs.insert(
            device_id,
            DeviceJob {
                device_id,
                target: write.target,
                reason,
                state: JobState::Pending,
                attempt: 0,
                next_attempt_at: None,
                reconcile_backoff_min: 0,
                last_set: None,
                last_readback: None,
                priority: write.priority,
                created_at: at.now,
                updated_at: at.now,
            },
        );
    }

    /// The device holds what it should. An unfinished job is closed without another send, override
    /// lines are remembered for their restore, and restored ones are ticked off. `desired: None` =
    /// no override has anything to do with the device any more.
    fn settle(&mut self, device_id: u8, desired: Option<&Desired>, at: &Moment) {
        let Some(desired) = desired else {
            if self
                .jobs
                .get(&device_id)
                .is_some_and(|job| job.state != JobState::Verified)
            {
                self.jobs.remove(&device_id);
            }
            if let Some(record) = self.devices.get_mut(&device_id) {
                record.applied = Default::default();
            }
            return;
        };
        if let Some(job) = self.jobs.get_mut(&device_id) {
            if job.state != JobState::Verified {
                job.state = JobState::Verified;
                job.next_attempt_at = None;
                job.reconcile_backoff_min = 0;
                job.updated_at = at.now;
                job.last_readback = Some(ReadbackOutcome {
                    ok: true,
                    matched: Some(true),
                    mismatch_days: Vec::new(),
                    message: "OK".to_owned(),
                    at: at.now,
                });
                let event = AuditEvent::new("job.converged_by_readback")
                    .device(device_id)
                    .reason(&job.reason);
                record(&self.audit, at, "scheduler", event);
            }
        }
        self.mark_applied(device_id, desired);

        let sources = self
            .baselines
            .get(&device_id)
            .map_or([BaselineSource::Unknown; 7], |baseline| baseline.source);
        let Some(device) = self.devices.get_mut(&device_id) else {
            return;
        };
        let mut from_cache = Vec::new();
        for index in 0..7 {
            if desired.source[index] != DesiredSource::Baseline {
                continue;
            }
            if let Some(restored) = device.applied[index].take() {
                if sources[index] == BaselineSource::ServerCache {
                    from_cache.push(ToastItem {
                        override_id: restored.override_id,
                        title: restored.title,
                        date: restored.date,
                        day: ORDERED_DAYS[index].to_owned(),
                        value: desired.lines[index],
                        device_ids: vec![device_id],
                    });
                }
            }
        }
        if !from_cache.is_empty() {
            let toast = self.result_toast(ToastKind::RestoredFromServerCache, from_cache);
            self.toasts.push(DateOverrideToast {
                variant: ToastVariant::Warning,
                ..toast
            });
        }
    }

    fn mark_applied(&mut self, device_id: u8, desired: &Desired) {
        let applied: [Option<AppliedOverride>; 7] = std::array::from_fn(|index| {
            let DesiredSource::Override { id, date } = &desired.source[index] else {
                return None;
            };
            let found = self.find(id)?;
            Some(AppliedOverride {
                override_id: id.clone(),
                title: found.title.clone(),
                date: *date,
                value: found.kind.line(),
            })
        });
        let record = self.devices.entry(device_id).or_default();
        for (slot, applied) in record.applied.iter_mut().zip(applied) {
            if applied.is_some() {
                *slot = applied;
            }
        }
    }

    fn schedule_recheck(&mut self, device_id: u8, at: &Moment) {
        let record = self.devices.entry(device_id).or_default();
        record.backoff_min = next_backoff_min(record.backoff_min);
        record.next_check_at = Some(at.now + Duration::minutes(i64::from(record.backoff_min)));
    }

    fn clear_recheck(&mut self, device_id: u8) {
        if let Some(record) = self.devices.get_mut(&device_id) {
            record.next_check_at = None;
            record.backoff_min = 0;
        }
    }

    /// What the startup toast will say: overrides that ended while ACC was off, and today's.
    fn note_startup(&mut self, device_id: u8, write: &Write, today: NaiveDate, at: &Moment) {
        let applied = self
            .devices
            .get(&device_id)
            .map(|record| record.applied.clone())
            .unwrap_or_default();
        for index in &write.changes {
            let item = |override_id: &str, title: &str, date: NaiveDate| ToastItem {
                override_id: override_id.to_owned(),
                title: title.to_owned(),
                date,
                day: ORDERED_DAYS[*index].to_owned(),
                value: Some(write.target[*index]),
                device_ids: vec![device_id],
            };
            match (&write.desired.source[*index], &applied[*index]) {
                (DesiredSource::Override { id, date }, _) if *date == today => {
                    let title = self.find(id).map_or("", |found| found.title.as_str());
                    let item = item(id, title, *date);
                    add_item(&mut self.startup.applies, item);
                }
                (DesiredSource::Baseline, Some(ended)) if ended.date < today => {
                    let item = item(&ended.override_id, &ended.title, ended.date);
                    add_item(&mut self.startup.restores, item);
                    let due_at = format!(
                        "{}T00:{DATE_BOUNDARY_MINUTES:02}:00",
                        ended.date + Duration::days(1)
                    );
                    let event = AuditEvent::new("restore.overdue")
                        .device(device_id)
                        .overrides([ended.override_id.clone()])
                        .field("due_at", due_at);
                    record(&self.audit, at, "startup", event);
                }
                _ => {}
            }
        }
    }

    /// A toast about the devices in `items`, with where each one's job stands.
    fn result_toast(&self, kind: ToastKind, items: Vec<ToastItem>) -> DateOverrideToast {
        let ids: BTreeSet<u8> = items
            .iter()
            .flat_map(|item| item.device_ids.iter().copied())
            .collect();
        let devices: Vec<ToastDevice> = ids
            .into_iter()
            .filter_map(|device_id| self.jobs.get(&device_id))
            .map(|job| {
                let read_ok = job.state == JobState::Verified;
                ToastDevice {
                    device_id: job.device_id,
                    // A device that holds the target has received it, whether its answer came or not.
                    set_ok: read_ok || job.last_set.as_ref().is_some_and(|set| set.ok),
                    read_ok,
                    state: job.state,
                    next_attempt_at: job.next_attempt_at,
                }
            })
            .collect();
        let count = |wanted: fn(&ToastDevice) -> bool| {
            devices.iter().filter(|device| wanted(device)).count() as u32
        };
        let (total, read_ok) = (devices.len() as u32, count(|device| device.read_ok));
        let failed = count(|device| device.state == JobState::Failed);
        DateOverrideToast {
            kind,
            variant: if read_ok == total {
                ToastVariant::Success
            } else if failed == total {
                ToastVariant::Error
            } else {
                ToastVariant::Warning
            },
            total,
            set_ok: count(|device| device.set_ok),
            read_ok,
            failed,
            items,
            devices,
        }
    }

    fn line_view(&self, device_id: u8, today: NaiveDate) -> Vec<DeviceLineView> {
        let desired = self.desired(device_id, today);
        let record = self.devices.get(&device_id);
        let verified = record.and_then(|record| record.verified);
        let stale = record.is_none_or(|record| record.stale);
        (0..7)
            .map(|index| {
                let seen = verified.map(|week| week[index]);
                DeviceLineView {
                    device_id,
                    day: ORDERED_DAYS[index].to_owned(),
                    desired: desired.lines[index],
                    desired_source: desired.source[index].clone(),
                    verified: seen,
                    verified_at: record.and_then(|record| record.verified_at),
                    converged: !stale
                        && seen
                            .zip(desired.lines[index])
                            .is_some_and(|(seen, wanted)| seen.same_schedule(wanted)),
                    applied: record.and_then(|record| record.applied[index].clone()),
                }
            })
            .collect()
    }

    fn save(&self, at: &Moment) -> Result<(), String> {
        let today = self.today(at);
        let file = OverridesFile {
            version: FORMAT_VERSION,
            overrides: self.overrides.clone(),
            jobs: self.jobs.values().cloned().collect(),
            line_view: self
                .devices
                .keys()
                .flat_map(|device_id| self.line_view(*device_id, today))
                .collect(),
            updated_at: at.now,
        };
        write_json_atomic(&self.paths.overrides, &file).map_err(|error| error.to_string())?;
        let baseline = BaselineFile {
            version: FORMAT_VERSION,
            devices: self.baselines.clone(),
        };
        write_json_atomic(&self.paths.baseline, &baseline).map_err(|error| error.to_string())
    }

    /// For progress nobody is waiting on: a failed save must not stop a device from closing on the
    /// day it was told to.
    fn save_quietly(&self, at: &Moment) {
        if let Err(error) = self.save(at) {
            tracing::warn!(%error, "date overrides: save failed");
        }
    }
}

fn replace(overrides: &mut [DateOverride], updated: &DateOverride) {
    if let Some(slot) = overrides.iter_mut().find(|o| o.id == updated.id) {
        *slot = updated.clone();
    }
}

fn override_ids_in(desired: &Desired) -> Vec<String> {
    let mut ids: Vec<String> = Vec::new();
    for source in &desired.source {
        if let DesiredSource::Override { id, .. } = source {
            if !ids.contains(id) {
                ids.push(id.clone());
            }
        }
    }
    ids
}

/// Merges the same line change on another device into one toast item.
fn add_item(items: &mut Vec<ToastItem>, new: ToastItem) {
    match items.iter_mut().find(|item| {
        item.override_id == new.override_id && item.date == new.date && item.value == new.value
    }) {
        Some(item) => item.device_ids.extend(new.device_ids),
        None => items.push(new),
    }
}

/// What the saved line views say about each device. A device is only as known as its whole week.
fn records_from(views: &[DeviceLineView]) -> BTreeMap<u8, DeviceRecord> {
    let mut records: BTreeMap<u8, DeviceRecord> = BTreeMap::new();
    let mut seen: BTreeMap<u8, PartialWeek> = BTreeMap::new();
    for view in views {
        let Some(index) = ORDERED_DAYS.iter().position(|day| *day == view.day) else {
            continue;
        };
        let record = records.entry(view.device_id).or_default();
        record.verified_at = view.verified_at;
        record.applied[index] = view.applied.clone();
        seen.entry(view.device_id).or_default()[index] = view.verified;
    }
    for (device_id, record) in &mut records {
        record.verified = complete(&seen[device_id]);
    }
    records
}
