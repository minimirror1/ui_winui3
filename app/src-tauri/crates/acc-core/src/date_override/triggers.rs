//! When to look at the devices again: startup, the turn of the date, a retry that came due, and
//! requests from the operator's edits, reconnects and devices coming back.

use chrono::{DateTime, Duration, NaiveDate, Utc};

/// After an edit, so a burst of changes is one pass.
pub const EDIT_DEBOUNCE_SECONDS: i64 = 2;
/// After a manual weekly send, so the operator's conflict answer arrives first.
pub const MANUAL_SEND_DELAY_SECONDS: i64 = 5;
/// After a device answers again, or its `MT_SC.TXT` was saved by hand.
pub const DEVICE_EVENT_DELAY_SECONDS: i64 = 30;
/// Startup waits this long for the first SNTP answer before trusting the PC clock.
pub const CLOCK_WAIT_SECONDS: i64 = 60;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Trigger {
    Startup,
    DateBoundary,
    /// A failed job or an unreadable device whose back-off ran out.
    Periodic,
    /// An edit, a reconnect, a device that came back, a changed device list or time zone.
    Event,
    /// 「지금 다시 확인」.
    Manual,
}

impl Trigger {
    /// The audit log's `trigger`.
    pub const fn code(self) -> &'static str {
        match self {
            Self::Startup => "startup",
            Self::DateBoundary => "date_boundary",
            Self::Periodic => "periodic",
            Self::Event => "event",
            Self::Manual => "manual",
        }
    }
}

/// One pass to run. `device: None` = every device.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ReconcileRequest {
    pub trigger: Trigger,
    pub device: Option<u8>,
}

#[derive(Debug, Default)]
pub(super) struct Triggers {
    pending: Vec<(DateTime<Utc>, ReconcileRequest)>,
    worker_started_at: Option<DateTime<Utc>>,
    startup_done: bool,
    last_date: Option<NaiveDate>,
    was_connected: bool,
}

impl Triggers {
    /// Queues a pass. Asking again for the same target restarts its delay (a debounce); a whole
    /// pass replaces the single-device ones.
    pub fn request(&mut self, request: ReconcileRequest, at: DateTime<Utc>) {
        self.pending
            .retain(|(_, other)| request.device.is_some() && other.device != request.device);
        self.pending.push((at, request));
    }

    /// The worker (re)started; the startup pass still runs only once per launch.
    pub fn worker_started(&mut self, now: DateTime<Utc>) {
        self.worker_started_at = Some(now);
        self.was_connected = false;
    }

    /// The next pass that is due, if any. `clock_ready`: SNTP has answered.
    pub fn due(
        &mut self,
        now: DateTime<Utc>,
        today: NaiveDate,
        clock_ready: bool,
        connected: bool,
    ) -> Option<ReconcileRequest> {
        if !connected {
            self.was_connected = false;
            return None;
        }
        let whole = |trigger| ReconcileRequest {
            trigger,
            device: None,
        };
        if !self.startup_done {
            let waited = self
                .worker_started_at
                .is_some_and(|started| now - started >= Duration::seconds(CLOCK_WAIT_SECONDS));
            if !clock_ready && !waited {
                return None;
            }
            self.startup_done = true;
            self.was_connected = true;
            self.last_date = Some(today);
            self.pending.clear();
            return Some(whole(Trigger::Startup));
        }
        if self.last_date != Some(today) {
            self.last_date = Some(today);
            self.was_connected = true;
            return Some(whole(Trigger::DateBoundary));
        }
        if !self.was_connected {
            self.was_connected = true;
            return Some(whole(Trigger::Event));
        }
        let index = self.pending.iter().position(|(at, _)| *at <= now)?;
        Some(self.pending.remove(index).1)
    }

    /// When the next queued request comes due.
    pub fn next_at(&self) -> Option<DateTime<Utc>> {
        self.pending.iter().map(|(at, _)| *at).min()
    }
}
