//! The date-override data model. The serde shape is both the file format and the IPC payload —
//! `app/src/ipc/dateOverride.ts` mirrors it by hand, so change the two together.

use acc_protocol::mt_sc::{self, ScheduleReadError};
use acc_protocol::operating_hours::{OperatingHoursDay, OperatingHoursSchedule, ORDERED_DAYS};
use chrono::{DateTime, NaiveDate, Utc};
use serde::{Deserialize, Serialize};

/// One weekday line. `closed` is authoritative; the times then mean nothing.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LineValue {
    pub closed: bool,
    pub open_minutes: u16,
    pub close_minutes: u16,
}

impl LineValue {
    pub const CLOSED: Self = Self {
        closed: true,
        open_minutes: 0,
        close_minutes: 0,
    };

    pub const fn open(open_minutes: u16, close_minutes: u16) -> Self {
        Self {
            closed: false,
            open_minutes,
            close_minutes,
        }
    }

    /// Same schedule, the way `MT_SC.TXT` is compared (`mt_sc::LineValue::same_schedule`).
    pub fn same_schedule(self, other: Self) -> bool {
        mt_sc::LineValue::from(self).same_schedule(other.into())
    }

    /// Whether SET_OPERATE_TIME may carry it.
    pub fn is_sendable(self) -> bool {
        mt_sc::LineValue::from(self).is_sendable()
    }
}

impl From<mt_sc::LineValue> for LineValue {
    fn from(line: mt_sc::LineValue) -> Self {
        Self {
            closed: line.closed,
            open_minutes: line.open_minutes,
            close_minutes: line.close_minutes,
        }
    }
}

impl From<LineValue> for mt_sc::LineValue {
    fn from(line: LineValue) -> Self {
        Self {
            closed: line.closed,
            open_minutes: line.open_minutes,
            close_minutes: line.close_minutes,
        }
    }
}

/// Monday..Sunday.
pub type Week = [LineValue; 7];

/// Monday..Sunday with gaps: a line whose weekly baseline is not known.
pub type PartialWeek = [Option<LineValue>; 7];

/// `None` unless every line is known.
pub fn complete(week: &PartialWeek) -> Option<Week> {
    let mut out = [LineValue::CLOSED; 7];
    for (slot, line) in out.iter_mut().zip(week) {
        *slot = (*line)?;
    }
    Some(out)
}

/// A schedule's seven days as Monday..Sunday; `None` when one is missing or has no valid times.
pub fn week_from_days(days: &[OperatingHoursDay]) -> Option<Week> {
    let mut out = [LineValue::CLOSED; 7];
    for (slot, code) in out.iter_mut().zip(ORDERED_DAYS) {
        let day = days.iter().find(|day| day.day_of_week == code)?;
        if !day.is_closed() {
            *slot = LineValue::open(day.open_minutes, day.close_minutes);
        }
    }
    Some(out)
}

/// Day codes on which the two weeks differ.
pub fn mismatched_days(a: &Week, b: &Week) -> Vec<&'static str> {
    mt_sc::mismatched_days(&a.map(Into::into), &b.map(Into::into))
}

/// The SET_OPERATE_TIME schedule for `week`, with the null-metadata checksum a device echoes (the
/// same one `commands::ops` sends). Refuses a line SET_OPERATE_TIME cannot carry.
pub fn device_schedule(week: &Week) -> Result<OperatingHoursSchedule, String> {
    let mut days = Vec::with_capacity(week.len());
    for (index, line) in week.iter().enumerate() {
        let line = mt_sc::LineValue::from(*line);
        match line.to_day(index).filter(|_| line.is_sendable()) {
            Some(day) => days.push(day),
            None => {
                return Err(format!(
                    "The {} line is not a valid window.",
                    ORDERED_DAYS[index]
                ))
            }
        }
    }
    Ok(OperatingHoursSchedule {
        store_id: String::new(),
        store_name: None,
        timezone: None,
        modified_at: None,
        checksum: OperatingHoursSchedule::compute_checksum(None, None, &days),
        days,
    })
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum OverrideKind {
    Closed,
    Hours {
        open_minutes: u16,
        close_minutes: u16,
    },
}

impl OverrideKind {
    /// What the override writes on its weekday's line.
    pub const fn line(self) -> LineValue {
        match self {
            Self::Closed => LineValue::CLOSED,
            Self::Hours {
                open_minutes,
                close_minutes,
            } => LineValue::open(open_minutes, close_minutes),
        }
    }
}

/// Which of this PC's devices an override covers. `All` follows the saved list, so a device added
/// later is covered too.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Scope {
    All,
    Include { device_ids: Vec<u8> },
    Exclude { device_ids: Vec<u8> },
}

impl Scope {
    pub fn includes(&self, device_id: u8) -> bool {
        match self {
            Self::All => true,
            Self::Include { device_ids } => device_ids.contains(&device_id),
            Self::Exclude { device_ids } => !device_ids.contains(&device_id),
        }
    }
}

/// A device taken out of an override because the operator sent it the weekly schedule on purpose.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConflictExclusion {
    pub device_id: u8,
    pub at: DateTime<Utc>,
    pub actor: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DateOverride {
    pub id: String,
    pub title: String,
    pub kind: OverrideKind,
    /// Store-local dates, both inclusive.
    pub date_from: NaiveDate,
    pub date_to: NaiveDate,
    pub scope: Scope,
    #[serde(default)]
    pub conflict_exclusions: Vec<ConflictExclusion>,
    pub enabled: bool,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
    pub actor: String,
}

impl DateOverride {
    pub fn covers(&self, date: NaiveDate) -> bool {
        (self.date_from..=self.date_to).contains(&date)
    }

    /// In scope and not excluded by a manual weekly send.
    pub fn applies_to(&self, device_id: u8) -> bool {
        self.scope.includes(device_id)
            && !self
                .conflict_exclusions
                .iter()
                .any(|exclusion| exclusion.device_id == device_id)
    }
}

/// What the add/edit dialog submits. `id` is `None` for a new override.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DateOverrideInput {
    pub id: Option<String>,
    pub title: String,
    pub kind: OverrideKind,
    pub date_from: NaiveDate,
    pub date_to: NaiveDate,
    pub scope: Scope,
    pub enabled: bool,
}

/// Where a desired line comes from.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum DesiredSource {
    Baseline,
    Override { id: String, date: NaiveDate },
}

/// The override value this PC last wrote (or may have written) on a line and has not restored yet.
/// It outlives the override itself, so deleting one still restores the devices it reached.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppliedOverride {
    pub override_id: String,
    pub title: String,
    pub date: NaiveDate,
    pub value: LineValue,
}

/// One device × weekday: what it should hold and what it was last seen to hold.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceLineView {
    pub device_id: u8,
    /// `"MON"`..`"SUN"`.
    pub day: String,
    /// `None`: the weekly baseline of this line is unknown, so nothing is written.
    pub desired: Option<LineValue>,
    pub desired_source: DesiredSource,
    /// From the last `MT_SC.TXT` read.
    pub verified: Option<LineValue>,
    pub verified_at: Option<DateTime<Utc>>,
    pub converged: bool,
    #[serde(default)]
    pub applied: Option<AppliedOverride>,
}

/// Why a job writes to a device. Every variant names the overrides behind it: a background write
/// always goes back to something the operator registered.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum JobReason {
    Apply {
        override_ids: Vec<String>,
        date: NaiveDate,
    },
    Restore {
        override_ids: Vec<String>,
        date: NaiveDate,
    },
    Catchup {
        override_ids: Vec<String>,
    },
    ManualRetry {
        override_ids: Vec<String>,
        actor: String,
    },
    Reconcile {
        override_ids: Vec<String>,
    },
}

impl JobReason {
    pub fn override_ids(&self) -> &[String] {
        match self {
            Self::Apply { override_ids, .. }
            | Self::Restore { override_ids, .. }
            | Self::Catchup { override_ids }
            | Self::ManualRetry { override_ids, .. }
            | Self::Reconcile { override_ids } => override_ids,
        }
    }

    /// The audit log's `reason`.
    pub const fn code(&self) -> &'static str {
        match self {
            Self::Apply { .. } => "apply",
            Self::Restore { .. } => "restore",
            Self::Catchup { .. } => "catchup",
            Self::ManualRetry { .. } => "manualRetry",
            Self::Reconcile { .. } => "reconcile",
        }
    }
}

/// Where a job is. "Applied, restore still to come" is not a job state: a converged
/// [`DeviceLineView`] whose source is an override says it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum JobState {
    Pending,
    Sending,
    SentAwaitingVerify,
    Verifying,
    Verified,
    Retrying,
    Failed,
}

/// Step 1 — the SET_OPERATE_TIME answer.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SetOutcome {
    pub ok: bool,
    pub checksum: u32,
    pub message: String,
    pub rtt_ms: u32,
    pub at: DateTime<Utc>,
}

/// Step 2 — the `MT_SC.TXT` re-read. `matched` is `None` when the read itself failed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadbackOutcome {
    pub ok: bool,
    pub matched: Option<bool>,
    pub mismatch_days: Vec<String>,
    pub message: String,
    pub at: DateTime<Utc>,
}

/// One device's write. SET_OPERATE_TIME always carries all seven lines, so there is one job per
/// device, never one per override.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceJob {
    pub device_id: u8,
    pub target: Week,
    pub reason: JobReason,
    pub state: JobState,
    /// 1..=[`MAX_ATTEMPTS`](super::cycle::MAX_ATTEMPTS).
    pub attempt: u8,
    pub next_attempt_at: Option<DateTime<Utc>>,
    /// Minutes the last exhausted cycle waits for the next one: 0 (none yet), 15, 30, 60.
    pub reconcile_backoff_min: u16,
    pub last_set: Option<SetOutcome>,
    pub last_readback: Option<ReadbackOutcome>,
    /// Queue order: 0 = overdue restore, 1 = today, 2 = tomorrow, then the rest.
    #[serde(default)]
    pub priority: u8,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum BaselineSource {
    /// The operator sent this weekly schedule to the device.
    ManualSend,
    /// Read from the device's `MT_SC.TXT` while no override owned the line.
    MtScCapture,
    /// `operating-hours-cache.json` — may never have reached this device.
    ServerCache,
    #[default]
    Unknown,
}

/// One device's weekly schedule as it should be without overrides.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceBaseline {
    pub lines: PartialWeek,
    pub source: [BaselineSource; 7],
    pub captured_at: [Option<DateTime<Utc>>; 7],
}

impl DeviceBaseline {
    pub(crate) fn set(
        &mut self,
        index: usize,
        line: LineValue,
        source: BaselineSource,
        at: DateTime<Utc>,
    ) {
        self.lines[index] = Some(line);
        self.source[index] = source;
        self.captured_at[index] = Some(at);
    }

    pub fn is_complete(&self) -> bool {
        self.lines.iter().all(Option::is_some)
    }
}

/// The operator's answer when a manual weekly send meets active overrides.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ConflictChoice {
    /// The overrides stay; only the weekly baseline becomes the sent schedule.
    KeepOverrides,
    /// The devices leave the overrides and keep the sent schedule.
    OverwriteExclude,
}

/// What an `MT_SC.TXT` read told the job. `week: None` = the file is empty.
pub type ReadOutcome = Result<Option<Week>, ReadFailure>;

/// Why a read says nothing about the stored schedule.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ReadFailure {
    pub message: String,
}

impl From<ScheduleReadError> for ReadFailure {
    fn from(error: ScheduleReadError) -> Self {
        Self {
            message: error.message,
        }
    }
}

/// A device that should carry an override but is not written to: some line's weekly baseline is
/// unknown, so the override could never be undone.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HeldDevice {
    pub device_id: u8,
    /// Days without a baseline.
    pub days: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BaselineView {
    pub device_id: u8,
    #[serde(flatten)]
    pub baseline: DeviceBaseline,
}

/// Everything the date-override screens draw: `date_override_list`'s answer and the
/// `date-override://state` payload.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DateOverrideSnapshot {
    pub overrides: Vec<DateOverride>,
    pub jobs: Vec<DeviceJob>,
    pub line_view: Vec<DeviceLineView>,
    pub baselines: Vec<BaselineView>,
    pub held: Vec<HeldDevice>,
    /// This PC's devices: the saved list and the ones connected now.
    pub devices: Vec<u8>,
    /// The store's date as the scheduler counts it — it turns at 00:05, not at midnight.
    pub today: NaiveDate,
    pub time_zone_id: String,
    pub last_reconcile_at: Option<DateTime<Utc>>,
    pub next_recheck_at: Option<DateTime<Utc>>,
    /// `false` while background tasks are off: nothing is applied or restored.
    pub worker_running: bool,
    /// A date-override file that could not be read was set aside as `<file>.corrupt`.
    pub storage_warning: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ToastKind {
    /// Overrides that ended while ACC was off were restored.
    StartupRestore,
    /// Today's override was applied late, at startup.
    StartupApply,
    /// `MT_SC.TXT` was saved from the Files tab on a device under an override.
    ExternalMtScWrite,
    /// A restore had only the cached server schedule to go by.
    RestoredFromServerCache,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ToastVariant {
    Success,
    Warning,
    Error,
}

/// One line change a toast is about.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ToastItem {
    pub override_id: String,
    pub title: String,
    pub date: NaiveDate,
    pub day: String,
    /// What the line was set to: the baseline for a restore, the override value for an apply.
    pub value: Option<LineValue>,
    pub device_ids: Vec<u8>,
}

/// One device's two-step result.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ToastDevice {
    pub device_id: u8,
    pub set_ok: bool,
    pub read_ok: bool,
    pub state: JobState,
    pub next_attempt_at: Option<DateTime<Utc>>,
}

/// The `date-override://toast` payload.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DateOverrideToast {
    pub kind: ToastKind,
    pub variant: ToastVariant,
    pub items: Vec<ToastItem>,
    pub devices: Vec<ToastDevice>,
    pub total: u32,
    pub set_ok: u32,
    pub read_ok: u32,
    pub failed: u32,
}
