//! The date-override worker against scripted devices, in paused time: what is sent, in which order,
//! and when it keeps quiet.

use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering::SeqCst};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use acc_backend::date_override::{DateOverrideHost, DateOverrideService};
use acc_backend::http::BoxFuture;
use acc_backend::services::CancellationToken;
use acc_core::date_override::audit::Moment;
use acc_core::date_override::{
    DateOverrideInput, DateOverrideSnapshot, DateOverrideToast, JobState, LineValue, OverrideKind,
    OverridePaths, Scope, SetOutcome, ToastKind, ToastVariant, Trigger, Week,
};
use acc_protocol::mt_sc::{ScheduleFile, ScheduleReadError};
use acc_protocol::operating_hours::OperatingHoursSchedule;
use chrono::{DateTime, NaiveDate, TimeZone, Utc};
use tokio::time::Instant;

const WEEK: Week = [LineValue::open(630, 1320); 7];
const SUN: usize = 6;

/// A fresh directory under the target's temp dir, removed when dropped.
struct Dir(PathBuf);

impl Dir {
    fn new() -> Self {
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let name = format!(
            "do-worker-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, SeqCst)
        );
        let path = std::env::temp_dir().join(name);
        std::fs::create_dir_all(&path).unwrap();
        Self(path)
    }

    fn paths(&self) -> OverridePaths {
        OverridePaths {
            overrides: self.0.join("date-overrides.json"),
            baseline: self.0.join("weekly-baseline.json"),
            audit: self.0.join("audit.jsonl"),
        }
    }
}

impl Drop for Dir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

#[derive(Clone, Copy, PartialEq)]
enum Link {
    Works,
    /// Nothing arrives.
    Dead,
    /// The write arrives, its answer does not.
    AnswerLost,
}

struct Device {
    week: Week,
    link: Link,
}

struct Host {
    started: Instant,
    base: Mutex<DateTime<Utc>>,
    devices: Mutex<BTreeMap<u8, Device>>,
    connected: AtomicBool,
    clock_ready: AtomicBool,
    busy: AtomicBool,
    /// `(seconds since the start, "R3" / "S3")`.
    log: Mutex<Vec<(f64, String)>>,
    toasts: Mutex<Vec<DateOverrideToast>>,
    last_state: Mutex<Option<DateOverrideSnapshot>>,
}

impl Host {
    /// Sunday 2026-12-20, 10:00 in Seoul.
    fn new(ids: &[u8]) -> Arc<Self> {
        Arc::new(Self {
            started: Instant::now(),
            base: Mutex::new(Utc.with_ymd_and_hms(2026, 12, 20, 1, 0, 0).unwrap()),
            devices: Mutex::new(
                ids.iter()
                    .map(|id| {
                        (
                            *id,
                            Device {
                                week: WEEK,
                                link: Link::Works,
                            },
                        )
                    })
                    .collect(),
            ),
            connected: AtomicBool::new(true),
            clock_ready: AtomicBool::new(true),
            busy: AtomicBool::new(false),
            log: Mutex::default(),
            toasts: Mutex::default(),
            last_state: Mutex::default(),
        })
    }

    fn set_link(&self, id: u8, link: Link) {
        self.devices.lock().unwrap().get_mut(&id).unwrap().link = link;
    }

    fn week(&self, id: u8) -> Week {
        self.devices.lock().unwrap()[&id].week
    }

    fn note(&self, what: String) {
        let at = self.started.elapsed().as_secs_f64();
        self.log.lock().unwrap().push((at, what));
    }

    fn sends(&self) -> Vec<String> {
        let log = self.log.lock().unwrap();
        log.iter()
            .map(|(_, what)| what.clone())
            .filter(|what| what.starts_with('S'))
            .collect()
    }

    fn state_of(&self, id: u8) -> JobState {
        let state = self.last_state.lock().unwrap();
        let jobs = &state.as_ref().unwrap().jobs;
        jobs.iter().find(|job| job.device_id == id).unwrap().state
    }
}

impl DateOverrideHost for Host {
    fn moment(&self) -> Moment {
        Moment {
            now: *self.base.lock().unwrap()
                + chrono::Duration::from_std(self.started.elapsed()).unwrap(),
            time_zone_id: "Asia/Seoul".to_owned(),
        }
    }
    fn clock_ready(&self) -> bool {
        self.clock_ready.load(SeqCst)
    }
    fn connected(&self) -> bool {
        self.connected.load(SeqCst)
    }
    fn known_devices(&self) -> Vec<u8> {
        self.devices.lock().unwrap().keys().copied().collect()
    }
    fn server_week(&self) -> Option<Week> {
        None
    }
    fn bus_busy(&self) -> bool {
        self.busy.load(SeqCst)
    }
    fn read_schedule(&self, id: u8) -> BoxFuture<'_, Result<ScheduleFile, ScheduleReadError>> {
        Box::pin(async move {
            self.note(format!("R{id}"));
            let (week, link) = {
                let devices = self.devices.lock().unwrap();
                (devices[&id].week, devices[&id].link)
            };
            if link != Link::Works {
                tokio::time::sleep(Duration::from_secs(2)).await;
                return Err(ScheduleReadError::transport("No response from device."));
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
            Ok(ScheduleFile {
                week: Some(week.map(Into::into)),
                received_bytes: 100,
            })
        })
    }
    fn send_week(&self, id: u8, schedule: OperatingHoursSchedule) -> BoxFuture<'_, SetOutcome> {
        Box::pin(async move {
            self.note(format!("S{id}"));
            let link = {
                let mut devices = self.devices.lock().unwrap();
                let device = devices.get_mut(&id).unwrap();
                if device.link != Link::Dead {
                    for (line, day) in device.week.iter_mut().zip(&schedule.days) {
                        *line = if day.is_closed() {
                            LineValue::CLOSED
                        } else {
                            LineValue::open(day.open_minutes, day.close_minutes)
                        };
                    }
                }
                device.link
            };
            let ok = link == Link::Works;
            tokio::time::sleep(Duration::from_millis(if ok { 50 } else { 2_000 })).await;
            SetOutcome {
                ok,
                checksum: schedule.checksum,
                message: if ok { "OK" } else { "No response from device." }.to_owned(),
                rtt_ms: 50,
                at: self.moment().now,
            }
        })
    }
    fn emit_state(&self, snapshot: DateOverrideSnapshot) {
        *self.last_state.lock().unwrap() = Some(snapshot);
    }
    fn emit_toast(&self, toast: DateOverrideToast) {
        self.toasts.lock().unwrap().push(toast);
    }
}

fn closed_on(day: u32) -> DateOverrideInput {
    let date = NaiveDate::from_ymd_opt(2026, 12, day).unwrap();
    DateOverrideInput {
        id: None,
        title: "closed".to_owned(),
        kind: OverrideKind::Closed,
        date_from: date,
        date_to: date,
        scope: Scope::All,
        enabled: true,
    }
}

struct Worker {
    service: Arc<DateOverrideService>,
    host: Arc<Host>,
    cancel: CancellationToken,
    task: tokio::task::JoinHandle<()>,
}

impl Worker {
    fn start(dir: &Dir, host: &Arc<Host>) -> Self {
        let service = Arc::new(DateOverrideService::load(dir.paths()));
        let cancel = CancellationToken::new();
        let task = tokio::spawn({
            let (service, host, cancel) = (service.clone(), host.clone(), cancel.clone());
            async move { service.run(&*host, cancel).await }
        });
        Self {
            service,
            host: host.clone(),
            cancel,
            task,
        }
    }

    /// Registers an override the way the command does.
    fn add(&self, input: DateOverrideInput) -> String {
        let at = self.host.moment();
        let id = self.service.book().upsert(input, &at, "operator").unwrap();
        self.service.request_reconcile(Trigger::Event, &at, 2);
        id
    }

    async fn stop(self) {
        self.cancel.cancel();
        self.task.await.unwrap();
    }
}

async fn after(seconds: u64) {
    tokio::time::sleep(Duration::from_secs(seconds)).await;
}

fn closed_sunday() -> Week {
    let mut week = WEEK;
    week[SUN] = LineValue::CLOSED;
    week
}

#[tokio::test(start_paused = true)]
async fn a_registered_override_is_sent_verified_and_restored_by_itself() {
    let dir = Dir::new();
    let host = Host::new(&[1, 2]);
    let worker = Worker::start(&dir, &host);
    after(5).await;
    assert!(host.sends().is_empty(), "nothing registered, nothing sent");

    worker.add(closed_on(20));
    after(10).await;
    assert_eq!(host.sends(), ["S1", "S2"]);
    assert_eq!(host.week(1), closed_sunday());
    assert_eq!(host.state_of(2), JobState::Verified);

    // Each device: send, then read back, with a gap before the next.
    let log = host.log.lock().unwrap().clone();
    let first = log.iter().position(|(_, what)| what == "S1").unwrap();
    let order: Vec<&str> = log[first..].iter().map(|(_, what)| what.as_str()).collect();
    assert_eq!(order, ["S1", "R1", "S2", "R2"]);
    assert!(log[first + 2].0 - log[first + 1].0 >= 0.3);

    // 14 h 5 min later it is 00:05 on the 21st in Seoul.
    after(14 * 3600 + 4 * 60 - 60).await;
    assert_eq!(host.sends().len(), 2, "still the 20th");
    after(180).await;
    assert_eq!(host.sends(), ["S1", "S2", "S1", "S2"]);
    assert_eq!(host.week(1), WEEK);
    after(24 * 3600).await;
    assert_eq!(host.sends().len(), 4, "quiet once everything is right");
    worker.stop().await;
}

#[tokio::test(start_paused = true)]
async fn every_send_is_audited_before_after_and_after_the_read_back() {
    let dir = Dir::new();
    let host = Host::new(&[1]);
    let worker = Worker::start(&dir, &host);
    after(5).await;
    worker.add(closed_on(20));
    after(10).await;
    let entries = worker.service.audit().recent(100);
    let events: Vec<&str> = entries
        .iter()
        .rev()
        .filter_map(|entry| entry["event"].as_str())
        .filter(|event| event.starts_with("job."))
        .collect();
    assert_eq!(
        events,
        [
            "job.created",
            "job.set_sent",
            "job.set_response",
            "job.readback",
            "job.verified"
        ]
    );
    for entry in entries
        .iter()
        .filter(|e| e["event"].as_str().unwrap().starts_with("job."))
    {
        assert_eq!(
            entry["override_ids"].as_array().unwrap().len(),
            1,
            "{entry}"
        );
    }
    worker.stop().await;
}

#[tokio::test(start_paused = true)]
async fn a_lost_answer_is_settled_by_reading_and_a_dead_device_backs_off() {
    let dir = Dir::new();
    let host = Host::new(&[1, 2]);
    let worker = Worker::start(&dir, &host);
    after(5).await;
    host.set_link(1, Link::AnswerLost);
    host.set_link(2, Link::Dead);
    worker.add(closed_on(20));
    tokio::time::sleep(Duration::from_millis(5_500)).await;
    host.set_link(1, Link::Works); // its write arrived; only the answer was lost
    after(60).await;
    assert_eq!(host.sends(), ["S1", "S2", "S2", "S2"]);
    assert_eq!(host.state_of(1), JobState::Verified);
    assert_eq!(host.state_of(2), JobState::Failed);

    // 15 minutes later, by itself — and only the failed one.
    host.set_link(2, Link::Works);
    after(13 * 60).await;
    assert_eq!(host.sends().len(), 4);
    after(3 * 60).await;
    assert_eq!(host.sends()[4..], ["S2"]);
    assert_eq!(host.state_of(2), JobState::Verified);
    worker.stop().await;
}

#[tokio::test(start_paused = true)]
async fn it_stands_aside_for_the_operators_batch_and_after_stop_all() {
    let dir = Dir::new();
    let host = Host::new(&[1]);
    let worker = Worker::start(&dir, &host);
    after(5).await;

    host.busy.store(true, SeqCst);
    worker.add(closed_on(20));
    let before = host.log.lock().unwrap().len();
    after(120).await;
    assert_eq!(host.log.lock().unwrap().len(), before, "not even a read");
    host.busy.store(false, SeqCst);
    host.set_link(1, Link::Dead);
    after(3).await;

    // Stopped while the first attempt is out.
    worker.service.hold();
    after(12).await;
    let sent = host.sends().len();
    assert_eq!(sent, 1);
    assert_eq!(host.state_of(1), JobState::Pending, "kept, not failed");
    host.set_link(1, Link::Works);
    after(40).await;
    assert_eq!(host.sends().len(), sent);
    after(20).await;
    assert_eq!(host.state_of(1), JobState::Verified);
    worker.stop().await;
}

#[tokio::test(start_paused = true)]
async fn it_waits_for_the_clock_and_the_link_then_reports_what_startup_did() {
    let dir = Dir::new();
    let host = Host::new(&[1, 2]);
    let worker = Worker::start(&dir, &host);
    after(5).await;
    worker.add(closed_on(20));
    after(10).await;
    worker.stop().await;
    assert!(
        !host
            .last_state
            .lock()
            .unwrap()
            .as_ref()
            .unwrap()
            .worker_running
    );

    // ACC is off until Tuesday; one device does not answer then.
    *host.base.lock().unwrap() += chrono::Duration::days(2);
    host.clock_ready.store(false, SeqCst);
    host.connected.store(false, SeqCst);
    host.set_link(2, Link::Dead);
    let sent = host.sends().len();
    let worker = Worker::start(&dir, &host);
    after(30).await;
    host.connected.store(true, SeqCst);
    worker.service.wake();
    after(20).await;
    assert_eq!(host.sends().len(), sent, "SNTP has not answered");
    host.clock_ready.store(true, SeqCst);
    worker.service.wake();
    after(45).await;

    assert_eq!(host.week(1), WEEK);
    let toasts = host.toasts.lock().unwrap().clone();
    assert_eq!(toasts.len(), 1, "{toasts:?}");
    assert_eq!(toasts[0].kind, ToastKind::StartupRestore);
    assert_eq!(toasts[0].variant, ToastVariant::Warning);
    assert_eq!(
        (toasts[0].total, toasts[0].read_ok, toasts[0].failed),
        (2, 1, 1)
    );
    assert_eq!(toasts[0].items[0].device_ids, [1, 2]);
    worker.stop().await;
}

#[tokio::test(start_paused = true)]
async fn an_edit_made_during_the_queue_is_seen_before_the_next_device() {
    let dir = Dir::new();
    let host = Host::new(&[1, 2, 3]);
    let worker = Worker::start(&dir, &host);
    after(5).await;
    host.set_link(1, Link::Dead);
    let id = worker.add(closed_on(20));
    after(8).await; // device 1 is being retried
    let at = host.moment();
    worker.service.book().delete(&id, &at, "operator").unwrap();
    worker.service.request_reconcile(Trigger::Event, &at, 2);
    after(60).await;
    let sends = host.sends();
    assert!(
        !sends.contains(&"S2".to_owned()) && !sends.contains(&"S3".to_owned()),
        "{sends:?}"
    );
    worker.stop().await;
}

#[tokio::test(start_paused = true)]
async fn a_restart_never_runs_two_workers() {
    let dir = Dir::new();
    let host = Host::new(&[1]);
    let first = Worker::start(&dir, &host);
    after(1).await;
    let second = CancellationToken::new();
    let task = tokio::spawn({
        let (service, host, cancel) = (first.service.clone(), host.clone(), second.clone());
        async move { service.run(&*host, cancel).await }
    });
    after(5).await;
    assert!(!task.is_finished());
    let running = || {
        host.last_state
            .lock()
            .unwrap()
            .as_ref()
            .unwrap()
            .worker_running
    };
    first.stop().await;
    after(1).await;
    assert!(running());
    second.cancel();
    task.await.unwrap();
    assert!(!running());
}
