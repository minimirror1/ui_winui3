//! Commands from phones (spec §7.7): one at a time per device, the newest one wins, and a repeated
//! `cmdId` gets the first answer instead of a second run.
//!
//! - A command that is still waiting for its device when a newer one arrives is dropped and
//!   answered `superseded` (nothing goes to the device).
//! - When two different senders hit one device within [`CONFLICT_WINDOW`], everyone gets a
//!   `superseded` event naming the earlier sender, whose phone then says who overrode it.
//! - 전체 정지 runs one at a time and supersedes every device command still waiting. While it runs,
//!   any command but Stop for its devices is answered `superseded` too, so its Stop always goes out.
//!
//! Commands run on their own task: a phone that drops the connection does not cancel a stop.

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use hyper::StatusCode;
use serde_json::{json, Value};
use tokio::sync::OnceCell;

use super::Shared;
use crate::audit::AuditEntry;
use crate::host::{Actor, CommandError, MotionAction};
use crate::Session;

/// How long a `cmdId` is remembered per session.
pub const DEDUP_WINDOW: Duration = Duration::from_secs(60);
/// Two senders on one device this close together is a conflict worth telling about.
pub const CONFLICT_WINDOW: Duration = Duration::from_secs(2);

/// A finished command's HTTP answer.
pub type Answer = (StatusCode, Value);

#[derive(Default)]
struct DeviceSlot {
    /// Number of the newest command for this device.
    latest: u64,
    latest_actor: Option<Actor>,
    lock: Arc<tokio::sync::Mutex<()>>,
    /// The last command that reached the device.
    last_run: Option<(Actor, Instant)>,
    /// How many 전체 정지 runs hold this device, and who asked for the newest one.
    stopping: usize,
    stopped_by: Option<Actor>,
}

type CachedAnswers = HashMap<(String, String), (Instant, Arc<OnceCell<Answer>>)>;

#[derive(Default)]
pub struct CommandBus {
    devices: Mutex<HashMap<i32, DeviceSlot>>,
    answers: Mutex<CachedAnswers>,
    /// See [`CommandBus::stops`].
    stops: AtomicU64,
}

/// A 전체 정지 in progress: its devices take no command but Stop until this is dropped.
pub struct StopAllHold<'a> {
    bus: &'a CommandBus,
    /// Each device with its command lock.
    pub devices: Vec<(i32, Arc<tokio::sync::Mutex<()>>)>,
}

impl Drop for StopAllHold<'_> {
    fn drop(&mut self) {
        let mut devices = lock(&self.bus.devices);
        for (id, _) in &self.devices {
            if let Some(slot) = devices.get_mut(id) {
                slot.stopping -= 1;
            }
        }
    }
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

pub fn valid_cmd_id(id: &str) -> bool {
    (1..=64).contains(&id.len())
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

pub fn actor_of(session: &Session) -> Actor {
    Actor::Web {
        role: session.role,
        label: session.label.clone(),
        session_id: session.id.clone(),
    }
}

pub(super) fn command_error(error: &CommandError) -> Answer {
    match error {
        CommandError::NotConnected => (
            StatusCode::SERVICE_UNAVAILABLE,
            json!({"error": "notConnected"}),
        ),
        CommandError::NotFound => (StatusCode::NOT_FOUND, json!({"error": "notFound"})),
        CommandError::Device(detail) => (
            StatusCode::BAD_GATEWAY,
            json!({"error": "deviceError", "detail": detail}),
        ),
    }
}

impl CommandBus {
    /// The answer for `(session, cmd_id)`: computed once by `run`, on its own task.
    pub async fn once<F>(&self, session: &Session, cmd_id: &str, run: F) -> Answer
    where
        F: std::future::Future<Output = Answer> + Send + 'static,
    {
        let cell = {
            let mut answers = lock(&self.answers);
            answers.retain(|_, (at, _)| at.elapsed() < DEDUP_WINDOW);
            answers
                .entry((session.id.clone(), cmd_id.to_owned()))
                .or_insert_with(|| (Instant::now(), Arc::new(OnceCell::new())))
                .1
                .clone()
        };
        let task = tokio::spawn(async move { cell.get_or_init(|| run).await.clone() });
        task.await.unwrap_or_else(|_| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                json!({"error": "deviceError"}),
            )
        })
    }

    /// How many Stop and power commands have come in. A job that holds the port for long reads
    /// this before it waits for the port, and gives up once the number moves.
    pub fn stops(&self) -> u64 {
        self.stops.load(Ordering::Relaxed)
    }

    /// Counts one of them. [`CommandBus::enqueue`] and [`CommandBus::hold_for_stop_all`] do it
    /// themselves; a power command calls this before it waits for the port.
    pub fn raise_stops(&self) {
        self.stops.fetch_add(1, Ordering::Relaxed);
    }

    /// A ticket for one command. `Err(stopper)` when 전체 정지 holds the device and the command is
    /// not a Stop: it must not run.
    pub fn enqueue(
        &self,
        device_id: i32,
        actor: &Actor,
        is_stop: bool,
    ) -> Result<(u64, Arc<tokio::sync::Mutex<()>>), Actor> {
        // Here, not after the ticket's lock: a Stop queued behind a Play never gets further.
        if is_stop {
            self.raise_stops();
        }
        let mut devices = lock(&self.devices);
        let slot = devices.entry(device_id).or_default();
        if slot.stopping > 0 && !is_stop {
            return Err(slot.stopped_by.clone().unwrap_or(Actor::Pc));
        }
        slot.latest += 1;
        slot.latest_actor = Some(actor.clone());
        Ok((slot.latest, slot.lock.clone()))
    }

    /// Starts a 전체 정지: supersedes the commands still waiting and refuses new ones (see
    /// [`CommandBus::enqueue`]) until the hold is dropped.
    pub fn hold_for_stop_all(
        &self,
        device_ids: impl IntoIterator<Item = i32>,
        actor: &Actor,
    ) -> StopAllHold<'_> {
        self.raise_stops();
        let mut slots = lock(&self.devices);
        let devices = device_ids
            .into_iter()
            .map(|id| {
                let slot = slots.entry(id).or_default();
                slot.latest += 1;
                slot.latest_actor = Some(actor.clone());
                slot.stopping += 1;
                slot.stopped_by = Some(actor.clone());
                (id, slot.lock.clone())
            })
            .collect();
        StopAllHold { bus: self, devices }
    }

    /// `Err(winner)` when a newer command came in while this one waited.
    pub fn still_latest(&self, device_id: i32, number: u64) -> Result<(), Actor> {
        let devices = lock(&self.devices);
        match devices.get(&device_id) {
            Some(slot) if slot.latest != number => {
                Err(slot.latest_actor.clone().unwrap_or(Actor::Pc))
            }
            _ => Ok(()),
        }
    }

    /// Records that `actor` just ran a command on the device; returns the earlier, different
    /// sender when that was within [`CONFLICT_WINDOW`].
    pub fn ran(&self, device_id: i32, actor: &Actor) -> Option<Actor> {
        let mut devices = lock(&self.devices);
        let slot = devices.entry(device_id).or_default();
        let loser = slot
            .last_run
            .take()
            .filter(|(before, at)| {
                before.session_key() != actor.session_key() && at.elapsed() < CONFLICT_WINDOW
            })
            .map(|(before, _)| before);
        slot.last_run = Some((actor.clone(), Instant::now()));
        loser
    }
}

/// `POST /api/devices/{id}/motion`, after the dedup check.
pub async fn motion(
    shared: Arc<Shared>,
    session: Session,
    device_id: i32,
    action: MotionAction,
) -> Answer {
    if shared.hub.device(device_id).is_none() {
        return (StatusCode::NOT_FOUND, json!({"error": "notFound"}));
    }
    let actor = actor_of(&session);
    let bus = &shared.bus;
    let superseded = |winner: Actor| {
        (
            StatusCode::OK,
            json!({"outcome": {
                "kind": "motion", "deviceId": device_id, "action": action.name(),
                "superseded": true, "by": winner, "device": shared.hub.device(device_id),
            }}),
        )
    };
    let (number, device_lock) = match bus.enqueue(device_id, &actor, action == MotionAction::Stop) {
        Ok(ticket) => ticket,
        Err(stopper) => return superseded(stopper),
    };
    let _turn = device_lock.lock().await;
    if let Err(winner) = bus.still_latest(device_id, number) {
        return superseded(winner);
    }
    let result = shared.host.motion(device_id, action, actor.clone()).await;
    shared.accounts.audit(
        AuditEntry::new("motion_cmd")
            .session(&session)
            .detail(json!({"deviceId": device_id, "action": action.name(), "ok": result.is_ok()})),
    );
    let mut payload = json!({"deviceId": device_id, "action": action.name(), "ok": result.is_ok()});
    if let Err(error) = &result {
        payload["error"] = json!(command_error(error).1["error"]);
    }
    shared.hub.event("command", &actor, payload);
    if result.is_ok() {
        if let Some(loser) = bus.ran(device_id, &actor) {
            shared.hub.event(
                "superseded",
                &actor,
                json!({"deviceId": device_id, "action": action.name(), "loserSessionId": loser.session_key()}),
            );
        }
    }
    match result {
        Ok(device) => {
            let device = device.map(|mut device| {
                if device.is_connected {
                    device.last_response_at = Some(shared.clock.now());
                }
                device
            });
            (
                StatusCode::OK,
                json!({"outcome": {
                    "kind": "motion", "deviceId": device_id, "action": action.name(),
                    "superseded": false, "device": device,
                }}),
            )
        }
        Err(error) => command_error(&error),
    }
}

/// `POST /api/stop-all`, after the dedup check.
pub async fn stop_all(shared: Arc<Shared>, session: Session) -> Answer {
    let actor = actor_of(&session);
    let result = shared.host.stop_all(actor.clone()).await;
    match result {
        Ok(outcome) => {
            shared.accounts.audit(
                AuditEntry::new("stop_all").session(&session).detail(
                    json!({"succeeded": outcome.succeeded.len(), "failed": outcome.failed}),
                ),
            );
            shared.hub.event("stopAll", &actor, json!(outcome));
            (
                StatusCode::OK,
                json!({"outcome": {"kind": "stopAll", "succeeded": outcome.succeeded, "failed": outcome.failed}}),
            )
        }
        Err(error) => {
            shared.accounts.audit(
                AuditEntry::new("stop_all")
                    .session(&session)
                    .detail(json!({"error": error.to_string()})),
            );
            command_error(&error)
        }
    }
}
