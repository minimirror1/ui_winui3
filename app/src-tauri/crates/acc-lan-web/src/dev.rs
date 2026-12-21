//! Simulated devices for the standalone development harness and integration tests.
use crate::host::*;
use std::sync::Mutex;
use tokio::sync::broadcast;

pub struct SimHost {
    state: Mutex<StateSnapshot>,
    events: broadcast::Sender<HostEvent>,
    bus: std::sync::Arc<crate::server::CommandBus>,
    stop: tokio::sync::Mutex<()>,
}
impl Default for SimHost {
    fn default() -> Self {
        Self {
            state: Mutex::new(StateSnapshot {
                connection: ConnectionView {
                    connected: true,
                    virtual_mode: true,
                },
                devices: (1..=3)
                    .map(|id| DeviceView {
                        id,
                        name: format!("Device {id}"),
                        saved_name: None,
                        is_connected: id != 3,
                        motion_state: if id == 1 { "Playing" } else { "Paused" }.into(),
                        card_status: "Ready".into(),
                        has_error: false,
                        power_status: "ON".into(),
                        motion_current_time_ms: 42000,
                        motion_total_time_ms: 190000,
                        motion_progress: 42.0 / 190.0,
                        motion_data_count: 1,
                        status_message: String::new(),
                        last_response_at: None,
                    })
                    .collect(),
            }),
            events: broadcast::channel(256).0,
            bus: Default::default(),
            stop: Default::default(),
        }
    }
}
impl Host for SimHost {
    fn pc_name(&self) -> String {
        "ACC2 development".into()
    }
    fn app_version(&self) -> String {
        env!("CARGO_PKG_VERSION").into()
    }
    fn state(&self) -> StateSnapshot {
        self.state.lock().unwrap().clone()
    }
    fn command_bus(&self) -> std::sync::Arc<crate::server::CommandBus> {
        self.bus.clone()
    }
    fn subscribe(&self) -> broadcast::Receiver<HostEvent> {
        self.events.subscribe()
    }
    fn motion(
        &self,
        id: i32,
        action: MotionAction,
        _actor: Actor,
    ) -> BoxFuture<'_, Result<Option<DeviceView>, CommandError>> {
        Box::pin(async move {
            let mut state = self.state.lock().unwrap();
            let d = state
                .devices
                .iter_mut()
                .find(|d| d.id == id)
                .ok_or(CommandError::NotFound)?;
            if !d.is_connected {
                return Err(CommandError::Device("offline".into()));
            }
            match action {
                MotionAction::Play | MotionAction::Repeat => d.motion_state = "Playing".into(),
                MotionAction::Pause => d.motion_state = "Paused".into(),
                MotionAction::Stop => {
                    d.motion_state = "Stopped".into();
                    d.motion_current_time_ms = 0;
                }
                MotionAction::Seek { seconds } => {
                    d.motion_current_time_ms = (seconds * 1000.0) as i64
                }
            }
            d.motion_progress =
                (d.motion_current_time_ms as f64 / d.motion_total_time_ms as f64).clamp(0.0, 1.0);
            let d = d.clone();
            let _ = self.events.send(HostEvent::Device(d.clone()));
            Ok(Some(d))
        })
    }
    fn stop_all(&self, actor: Actor) -> BoxFuture<'_, Result<StopAllOutcome, CommandError>> {
        Box::pin(async move {
            let tickets: Vec<_> = self
                .state()
                .devices
                .iter()
                .map(|d| (d.id, self.bus.enqueue(d.id, &actor)))
                .collect();
            let _stop = self.stop.lock().await;
            let mut outcome = StopAllOutcome::default();
            for (id, (number, queue)) in tickets {
                let _turn = queue.lock().await;
                if self.bus.still_latest(id, number).is_err() {
                    outcome.failed.push(id);
                    continue;
                }
                if self
                    .motion(id, MotionAction::Stop, actor.clone())
                    .await
                    .is_ok()
                {
                    outcome.succeeded.push(id);
                } else {
                    outcome.failed.push(id);
                }
            }
            Ok(outcome)
        })
    }
    fn motion_files(&self, id: i32) -> BoxFuture<'_, Result<Vec<MotionFileView>, CommandError>> {
        Box::pin(async move {
            if !self.state().devices.iter().any(|d| d.id == id) {
                return Err(CommandError::NotFound);
            }
            Ok(vec![MotionFileView {
                name: "demo.bin".into(),
                path: "Motion/demo.bin".into(),
                size: 1024,
            }])
        })
    }
}
