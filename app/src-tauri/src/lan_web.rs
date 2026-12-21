//! The LAN server owns no WebView dependency: commands reach the same live Rust services.
use crate::{commands::device::DeviceDto, state::AppState};
use acc_lan_web::{
    host::*,
    service::{Service, Status},
    Role, Settings,
};
use std::{path::Path, sync::Arc};
use tauri::{AppHandle, Emitter, Listener, Manager, State};

pub struct LanWeb(pub Arc<Service>);
struct AppHost(AppHandle);

pub(crate) fn device_view(state: &AppState, d: DeviceDto) -> DeviceView {
    let saved_name = acc_core::saved_devices::load(&state.saved_devices_file)
        .ok()
        .flatten()
        .and_then(|list| list.devices.into_iter().find(|s| s.id == d.id))
        .map(|d| d.name);
    DeviceView {
        id: d.id,
        name: d.name,
        saved_name,
        is_connected: d.is_connected,
        motion_state: d.motion_state,
        card_status: d.card_status,
        has_error: d.has_error,
        power_status: d.power_status,
        motion_current_time_ms: d.motion_current_time_ms.into(),
        motion_total_time_ms: d.motion_total_time_ms.into(),
        motion_progress: d.motion_progress,
        motion_data_count: d.motion_data_count,
        status_message: d.status_message,
        last_response_at: None,
    }
}
pub(crate) fn connection(state: &AppState) -> ConnectionView {
    let serial = state.serial.lock().unwrap();
    ConnectionView {
        connected: serial.connected || serial.virtual_mode,
        virtual_mode: serial.virtual_mode,
    }
}
pub(crate) fn connection_changed(state: &AppState) {
    let _ = state
        .lan_events
        .send(HostEvent::Connection(connection(state)));
}
pub(crate) fn device_changed(state: &AppState, device: DeviceDto) {
    let _ = state
        .lan_events
        .send(HostEvent::Device(device_view(state, device)));
}
pub(crate) fn roster_changed(state: &AppState) {
    let devices = state
        .device_roster
        .snapshot()
        .iter()
        .map(|d| device_view(state, DeviceDto::from(d)))
        .collect();
    let _ = state.lan_events.send(HostEvent::Devices(devices));
}
impl Host for AppHost {
    fn pc_name(&self) -> String {
        acc_core::host::computer_name()
    }
    fn app_version(&self) -> String {
        self.0.package_info().version.to_string()
    }
    fn state(&self) -> StateSnapshot {
        let state = self.0.state::<AppState>();
        StateSnapshot {
            connection: connection(&state),
            devices: state
                .device_roster
                .snapshot()
                .iter()
                .map(|d| device_view(&state, DeviceDto::from(d)))
                .collect(),
        }
    }
    fn command_bus(&self) -> Arc<acc_lan_web::server::CommandBus> {
        self.0.state::<AppState>().lan_commands.clone()
    }
    fn subscribe(&self) -> tokio::sync::broadcast::Receiver<HostEvent> {
        self.0.state::<AppState>().lan_events.subscribe()
    }
    fn motion(
        &self,
        id: i32,
        action: MotionAction,
        actor: Actor,
    ) -> BoxFuture<'_, Result<Option<DeviceView>, CommandError>> {
        Box::pin(async move {
            let state = self.0.state::<AppState>();
            if !connection(&state).connected {
                return Err(CommandError::NotConnected);
            }
            let (name, seconds) = match action {
                MotionAction::Play => ("Play", None),
                MotionAction::Pause => ("Pause", None),
                MotionAction::Stop => ("Stop", None),
                MotionAction::Repeat => ("RepeatPlay", None),
                MotionAction::Seek { seconds } => ("Seek", Some(seconds)),
            };
            let result = crate::commands::device::motion_control(&state, id, name, seconds).await;
            let _ = self.0.emit("lan-web://command", serde_json::json!({"actor": actor, "deviceId": id, "action": action.name(), "ok": result.is_ok()}));
            if let Ok(Some(device)) = &result {
                let _ = self.0.emit(crate::events::DEVICE_STATUS_CHANGED, device);
            }
            result
                .map(|d| d.map(|d| device_view(&state, d)))
                .map_err(CommandError::Device)
        })
    }
    fn stop_all(&self, actor: Actor) -> BoxFuture<'_, Result<StopAllOutcome, CommandError>> {
        Box::pin(async move {
            let state = self.0.state::<AppState>();
            let result = stop_all(&state, actor.clone()).await;
            emit_roster(&self.0, &state);
            let _ = self.0.emit(
                "lan-web://command",
                serde_json::json!({"actor": actor, "action": "stopAll", "ok": result.is_ok()}),
            );
            result
        })
    }
    fn motion_files(&self, id: i32) -> BoxFuture<'_, Result<Vec<MotionFileView>, CommandError>> {
        Box::pin(async move {
            let state = self.0.state::<AppState>();
            if !connection(&state).connected {
                return Err(CommandError::NotConnected);
            }
            if !state.device_roster.snapshot().iter().any(|d| d.id == id) {
                return Err(CommandError::NotFound);
            }
            let result = crate::commands::motion_files::device_list_motion_files(state, id)
                .await
                .map_err(CommandError::Device)?;
            if !result.success {
                return Err(CommandError::Device(result.error_detail));
            }
            Ok(result
                .files
                .into_iter()
                .map(|f| MotionFileView {
                    name: f.name,
                    path: f.path,
                    size: f.size.into(),
                })
                .collect())
        })
    }
}
fn emit_roster(app: &AppHandle, state: &AppState) {
    for device in state.device_roster.snapshot() {
        let _ = app.emit(
            crate::events::DEVICE_STATUS_CHANGED,
            DeviceDto::from(&device),
        );
    }
}
pub(crate) async fn stop_all(
    state: &AppState,
    actor: Actor,
) -> Result<StopAllOutcome, CommandError> {
    if !connection(state).connected {
        return Err(CommandError::NotConnected);
    }
    state.date_overrides.hold();
    let tickets: Vec<_> = state
        .device_roster
        .snapshot()
        .iter()
        .map(|device| (device.id, state.lan_commands.enqueue(device.id, &actor)))
        .collect();
    let _guard = state.lan_stop_all.lock().await;
    let mut result = StopAllOutcome::default();
    for (id, (number, queue)) in tickets {
        let _turn = queue.lock().await;
        if state.lan_commands.still_latest(id, number).is_err() {
            result.failed.push(id);
            continue;
        }
        match crate::commands::device::motion_control(state, id, "Stop", None).await {
            Ok(Some(_)) => result.succeeded.push(id),
            _ => result.failed.push(id),
        }
    }
    Ok(result)
}
#[tauri::command]
pub async fn device_stop_all(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<StopAllOutcome, String> {
    let result = stop_all(&state, Actor::Pc)
        .await
        .map_err(|e| e.to_string())?;
    emit_roster(&app, &state);
    let _ = state
        .lan_events
        .send(HostEvent::Pc(PcCommand::StopAll(result.clone())));
    Ok(result)
}
impl LanWeb {
    pub fn new(app: &AppHandle, dir: &Path) -> Self {
        // Native listeners receive the same Rust emissions as the desktop, without a WebView relay.
        for topic in [
            crate::events::DATE_OVERRIDE_STATE,
            crate::events::OPS_BATCH_PROGRESS,
            crate::events::MOTION_TRANSFER_PROGRESS,
            crate::events::WALLPAPER_APPLIED,
        ] {
            let events = app.state::<AppState>().lan_events.clone();
            app.listen(topic, move |_| {
                let _ = events.send(HostEvent::Activity(topic.into()));
            });
        }
        let service = Arc::new(Service::new(
            &dir.join(acc_lan_web::DIR_NAME),
            Arc::new(AppHost(app.clone())),
            Arc::new(acc_winperm::os()),
        ));
        service.start_network_watcher();
        Self(service)
    }
}
#[tauri::command]
pub fn lan_web_status(web: State<LanWeb>) -> serde_json::Value {
    let settings = web.0.settings();
    let status = web.0.status();
    let port = status.port.unwrap_or(80);
    let suffix = if port == 80 {
        String::new()
    } else {
        format!(":{port}")
    };
    let primary = format!("http://acc-{:02}.local{suffix}", settings.pc_number);
    let ip = status.addresses.first().cloned().unwrap_or_default();
    let ip_qr = if ip.is_empty() {
        None
    } else {
        Service::qr_svg(&ip)
    };
    serde_json::json!({"status": status, "settings": settings, "auth": {"staff": web.0.accounts.secret_info(Role::Staff), "admin": web.0.accounts.secret_info(Role::Admin)}, "adapters": web.0.adapters(), "firewall": web.0.firewall(), "peers": web.0.peers(), "lockouts": web.0.accounts.lockouts(), "audit": web.0.accounts.audit_tail(50), "urls": {"primary": primary, "ip": ip}, "qr": {"primarySvg": Service::qr_svg(&primary), "ipSvg": ip_qr}, "wallpaperQr": "independent"})
}
#[tauri::command]
pub async fn lan_web_set_enabled(web: State<'_, LanWeb>, enabled: bool) -> Result<Status, String> {
    let mut settings = web.0.settings();
    settings.enabled = enabled;
    web.0.configure(settings).await
}
#[tauri::command]
pub async fn lan_web_configure(
    web: State<'_, LanWeb>,
    settings: Settings,
) -> Result<Status, String> {
    // Do not briefly withdraw/rebind the current server when a newly chosen PC number already
    // loses the deterministic discovery tie-break. Startup performs the same probe after its
    // browse window, because no PC tab action exists then.
    if settings.pc_number != web.0.settings().pc_number {
        let (free, conflict, _) = web.0.probe_pc_number(settings.pc_number);
        if !free {
            return Err(format!("PC number is already in use by {}", conflict.map(|peer| peer.ip.to_string()).unwrap_or_default()));
        }
    }
    web.0.configure(settings).await
}
#[tauri::command]
pub async fn lan_web_set_password(
    web: State<'_, LanWeb>,
    role: Role,
    secret: String,
) -> Result<serde_json::Value, String> {
    let accounts = web.0.accounts.clone();
    tauri::async_runtime::spawn_blocking(move || {
        accounts
            .set_password(role, &secret)
            .map(|outcome| serde_json::json!({"hints": outcome.hints}))
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub fn lan_web_sessions(web: State<LanWeb>) -> Vec<acc_lan_web::Session> {
    web.0.accounts.sessions()
}
#[tauri::command]
pub fn lan_web_end_session(web: State<LanWeb>, id: Option<String>) {
    if let Some(id) = id {
        web.0.accounts.end_session(&id, Some("pc"));
    } else {
        web.0
            .accounts
            .end_all_sessions(acc_lan_web::accounts::close::SESSION_ENDED);
    }
}
#[tauri::command]
pub async fn lan_web_firewall(
    web: State<'_, LanWeb>,
    allow: bool,
) -> Result<acc_winperm::Firewall, String> {
    let service = web.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        if allow {
            service.allow_firewall()
        } else {
            Ok(service.firewall())
        }
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub fn lan_web_probe_pc_number(web: State<LanWeb>, number: u8) -> serde_json::Value {
    let (free, conflict, suggested) = web.0.probe_pc_number(number);
    serde_json::json!({"free": free, "conflict": conflict, "suggested": suggested})
}
#[tauri::command]
pub fn lan_web_clear_lockout(web: State<LanWeb>, ip: std::net::IpAddr, role: Role) -> bool {
    web.0.accounts.clear_lockout(ip, role)
}
#[tauri::command]
pub fn lan_web_audit(web: State<LanWeb>) -> Vec<acc_lan_web::AuditEntry> {
    web.0.accounts.audit_tail(50)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn stop_all_requires_a_receiver_and_virtual_mode_reuses_live_services() {
        let dir = tempfile::tempdir().unwrap();
        let state = AppState::new(dir.path().into());
        state.serial.lock().unwrap().virtual_mode = false;
        assert_eq!(
            stop_all(&state, Actor::Pc).await,
            Err(CommandError::NotConnected)
        );
        state.serial.lock().unwrap().virtual_mode = true;
        // An invalid id fails without preventing later valid devices from receiving Stop.
        state.device_roster.replace(vec![
            acc_core::Device::new(1),
            acc_core::Device::new(255),
            acc_core::Device::new(2),
        ]);
        let mut events = state.lan_events.subscribe();
        let outcome = stop_all(&state, Actor::Pc).await.unwrap();
        assert_eq!(outcome.succeeded, [1, 2]);
        assert_eq!(outcome.failed, [255]);
        assert!(matches!(events.try_recv(), Ok(HostEvent::Device(_))));
    }
}
