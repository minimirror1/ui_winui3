//! The server's copy of the app state, and the numbered stream of messages every WebSocket reads
//! (spec §7.6): snapshots, deltas (device updates coalesced to ≤ 4 Hz) and events. The last
//! [`RING`] messages are kept, so a phone that reconnects gets only what it missed.

use std::collections::{BTreeSet, VecDeque};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use serde_json::{json, Value};
use tokio::sync::{broadcast, oneshot};

use crate::clock::Clock;
use crate::host::{Actor, ConnectionView, DeviceView, Host, HostEvent, PcCommand, StateSnapshot};

/// Messages kept for replay.
pub const RING: usize = 500;
/// A WebSocket that falls this far behind is closed (1008) and reconnects with `since`.
pub const CLIENT_QUEUE: usize = 256;
/// Device updates are sent at most this often.
pub const COALESCE: Duration = Duration::from_millis(250);

/// One numbered message, already serialized.
#[derive(Debug)]
pub struct Message {
    pub seq: u64,
    pub text: String,
}

struct State {
    seq: u64,
    ring: VecDeque<Arc<Message>>,
    snapshot: StateSnapshot,
    /// Devices changed since the last delta.
    pending: BTreeSet<i32>,
}

pub struct Hub {
    state: Mutex<State>,
    sender: broadcast::Sender<Arc<Message>>,
    /// New on every server start; a phone that saw another one needs a snapshot.
    start_id: String,
    clock: Arc<dyn Clock>,
}

/// What a new WebSocket sends first, and where it continues.
pub struct Attached {
    pub catch_up: CatchUp,
    pub receiver: broadcast::Receiver<Arc<Message>>,
}

pub enum CatchUp {
    Replay(Vec<Arc<Message>>),
    Snapshot { seq: u64, state: StateSnapshot },
}

impl Hub {
    pub fn new(initial: StateSnapshot, clock: Arc<dyn Clock>) -> Self {
        let mut id = [0u8; 8];
        let _ = getrandom::fill(&mut id);
        let mut hub = Self {
            state: Mutex::new(State {
                seq: 0,
                ring: VecDeque::with_capacity(RING),
                snapshot: StateSnapshot::default(),
                pending: BTreeSet::new(),
            }),
            sender: broadcast::channel(CLIENT_QUEUE).0,
            start_id: id.iter().map(|b| format!("{b:02x}")).collect(),
            clock,
        };
        let now = hub.clock.now();
        let state = hub.state.get_mut().unwrap_or_else(PoisonError::into_inner);
        state.snapshot = initial;
        for device in &mut state.snapshot.devices {
            if device.is_connected {
                device.last_response_at = Some(now);
            }
        }
        hub
    }

    pub fn start_id(&self) -> &str {
        &self.start_id
    }

    fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// The state now and the number of the last message it already includes.
    pub fn snapshot(&self) -> (u64, StateSnapshot) {
        let state = self.lock();
        (state.seq, state.snapshot.clone())
    }

    pub fn device(&self, id: i32) -> Option<DeviceView> {
        self.lock()
            .snapshot
            .devices
            .iter()
            .find(|device| device.id == id)
            .cloned()
    }

    /// Replay after `since` when the phone saw this server start and the ring still reaches back
    /// that far; a snapshot otherwise. Atomic with subscribing, so nothing falls in between.
    pub fn attach(&self, since: Option<u64>, start_id: Option<&str>) -> Attached {
        let state = self.lock();
        let receiver = self.sender.subscribe();
        let replay = since
            .filter(|_| start_id == Some(self.start_id.as_str()))
            .filter(|since| *since <= state.seq)
            .filter(|since| {
                // Every message after `since` must still be in the ring.
                *since == state.seq || state.ring.front().is_some_and(|m| m.seq <= since + 1)
            });
        let catch_up = match replay {
            Some(since) => CatchUp::Replay(
                state
                    .ring
                    .iter()
                    .filter(|message| message.seq > since)
                    .cloned()
                    .collect(),
            ),
            None => CatchUp::Snapshot {
                seq: state.seq,
                state: state.snapshot.clone(),
            },
        };
        Attached { catch_up, receiver }
    }

    pub fn apply(&self, event: HostEvent) {
        let now = self.clock.now();
        let mut state = self.lock();
        match event {
            HostEvent::Device(mut device) => {
                let id = device.id;
                let Some(slot) = state.snapshot.devices.iter_mut().find(|d| d.id == id) else {
                    // Not on the roster (a ping of an unknown id): the roster event adds it.
                    return;
                };
                device.last_response_at = if device.is_connected {
                    Some(now)
                } else {
                    slot.last_response_at
                };
                if *slot != device {
                    *slot = device;
                    state.pending.insert(id);
                }
            }
            HostEvent::Devices(mut devices) => {
                for device in &mut devices {
                    let before = state
                        .snapshot
                        .devices
                        .iter()
                        .find(|d| d.id == device.id)
                        .and_then(|d| d.last_response_at);
                    device.last_response_at = if device.is_connected {
                        Some(now)
                    } else {
                        before
                    };
                }
                state.snapshot.devices = devices;
                state.pending.clear();
                let value = serde_json::to_value(&state.snapshot.devices).unwrap_or(Value::Null);
                self.push(&mut state, |seq| {
                    json!({"t": "delta", "seq": seq, "changes": [{"path": "devices", "value": value}]})
                });
            }
            HostEvent::Connection(connection) => {
                if state.snapshot.connection == connection {
                    return;
                }
                state.snapshot.connection = connection;
                self.flush_locked(&mut state);
                self.push(&mut state, |seq| connection_delta(seq, connection));
            }
            HostEvent::Activity(topic) => {
                drop(state);
                self.event("statusChanged", &Actor::Pc, json!({"topic": topic}));
            }
            HostEvent::Superseded {
                actor,
                device_id,
                action,
                loser,
            } => {
                drop(state);
                self.event("superseded", &actor, json!({"deviceId": device_id, "action": action.name(), "loserSessionId": loser}));
            }
            HostEvent::Progress { kind, done, total } => {
                drop(state);
                self.event(
                    "progress",
                    &Actor::Pc,
                    json!({"kind": kind, "done": done, "total": total}),
                );
            }
            HostEvent::Transfer {
                device_id,
                path,
                done,
                total,
            } => {
                drop(state);
                self.event(
                    "transfer",
                    &Actor::Pc,
                    json!({"deviceId": device_id, "path": path, "done": done, "total": total}),
                );
            }
            HostEvent::Pc(command) => {
                drop(state);
                match command {
                    PcCommand::Motion {
                        device_id,
                        action,
                        ok,
                    } => self.event(
                        "command",
                        &Actor::Pc,
                        json!({"deviceId": device_id, "action": action.name(), "ok": ok}),
                    ),
                    PcCommand::StopAll(outcome) => {
                        self.event("stopAll", &Actor::Pc, json!(outcome));
                    }
                    PcCommand::Admin {
                        action,
                        device_id,
                        ok,
                    } => self.event(
                        "admin",
                        &Actor::Pc,
                        json!({"action": action, "deviceId": device_id, "ok": ok}),
                    ),
                }
            }
        }
    }

    /// Sends the coalesced device updates, if any.
    pub fn flush(&self) {
        let mut state = self.lock();
        self.flush_locked(&mut state);
    }

    /// An event for every screen. Pending device updates go first, so the order stays true.
    pub fn event(&self, kind: &str, actor: &Actor, payload: Value) {
        let mut state = self.lock();
        self.flush_locked(&mut state);
        let actor = serde_json::to_value(actor).unwrap_or(Value::Null);
        self.push(&mut state, |seq| {
            json!({"t": "event", "seq": seq, "kind": kind, "actor": actor, "payload": payload})
        });
    }

    fn flush_locked(&self, state: &mut State) {
        if state.pending.is_empty() {
            return;
        }
        let pending = std::mem::take(&mut state.pending);
        let changes: Vec<Value> = state
            .snapshot
            .devices
            .iter()
            .filter(|device| pending.contains(&device.id))
            .map(|device| json!({"path": format!("devices.{}", device.id), "value": device}))
            .collect();
        if changes.is_empty() {
            return;
        }
        self.push(
            state,
            |seq| json!({"t": "delta", "seq": seq, "changes": changes}),
        );
    }

    fn push(&self, state: &mut State, build: impl FnOnce(u64) -> Value) {
        state.seq += 1;
        let message = Arc::new(Message {
            seq: state.seq,
            text: build(state.seq).to_string(),
        });
        if state.ring.len() == RING {
            state.ring.pop_front();
        }
        state.ring.push_back(message.clone());
        // No receivers is fine: nobody is connected.
        let _ = self.sender.send(message);
    }

    /// Feeds the hub from the host until `stop`: events as they come, device updates every
    /// [`COALESCE`]. A lagging host stream resynchronises from [`Host::state`].
    pub async fn pump(self: Arc<Self>, host: Arc<dyn Host>, mut stop: oneshot::Receiver<()>) {
        let mut events = host.subscribe();
        // The roster may have changed between `Hub::new` and `subscribe`.
        let current = host.state();
        self.apply(HostEvent::Connection(current.connection));
        self.apply(HostEvent::Devices(current.devices));
        let mut tick = tokio::time::interval(COALESCE);
        tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        loop {
            tokio::select! {
                event = events.recv() => match event {
                    Ok(event) => self.apply(event),
                    Err(broadcast::error::RecvError::Lagged(_)) => {
                        let current = host.state();
                        self.apply(HostEvent::Connection(current.connection));
                        self.apply(HostEvent::Devices(current.devices));
                    }
                    Err(broadcast::error::RecvError::Closed) => break,
                },
                _ = tick.tick() => self.flush(),
                _ = &mut stop => break,
            }
        }
        self.flush();
    }
}

fn connection_delta(seq: u64, connection: ConnectionView) -> Value {
    json!({"t": "delta", "seq": seq, "changes": [{"path": "connection", "value": connection}]})
}
