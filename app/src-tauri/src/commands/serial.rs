//! `list_serial_ports` / `serial_connect` / `serial_disconnect` / `serial_status`.
//!
//! Port of the connection half of `SettingsViewModel` (`RefreshPorts`, `ConnectCoreAsync`).
//!
//! **상시 연결 유지** (Phase 27): `serial_connect` opens the port and *keeps* it, in
//! `AppState::live_serial`, until `serial_disconnect` or the next connect — C#'s singleton
//! `ISerialService` holding its port from `ConnectAsync` to `Disconnect`. Until Phase 27 this
//! command only probed (open, then immediately drop) and every device command re-opened the
//! port for itself. Virtual mode still never touches hardware, matching `IsVirtualModeEnabled`
//! short-circuiting `ConnectCoreAsync`, but it does get a held service all the same — the
//! singleton exists in C# whether or not there is a radio behind it.
//!
//! Lock order here is `live_serial` → `settings` → `serial`; see `AppState::live_serial`.
//! `live_serial` stays held until `serial.connected` says what became of the session, so a link
//! loss or another connect cannot land in between. `settings` is released before `serial` is taken.

use crate::oplog::{self, OpActor, OpAction, OpEntry};
use std::collections::HashMap;
use std::convert::Infallible;

use serde::{Deserialize, Serialize};
use tauri::{Emitter, State};
use ts_rs::TS;

use acc_core::settings::update_and_save;
use acc_core::LinkKind;
use acc_xbee::port::{list_ports, port_descriptions};
use acc_xbee::{is_link_lost, SerialError};

use crate::commands::device::{new_service, LiveService};
use crate::events::{SERIAL_CONNECTION_CHANGED, SERIAL_LINK_LOST};
use crate::state::AppState;

#[derive(Debug, Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/SerialConnectRequest.ts")]
pub struct SerialConnectRequest {
    pub port: String,
    pub baud_rate: u32,
    pub virtual_mode: bool,
    #[serde(default)]
    #[ts(type = "\"xbee\" | \"direct\"")]
    pub link_kind: LinkKind,
}

#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/SerialConnectionStatus.ts")]
pub struct SerialConnectionStatus {
    pub connected: bool,
    pub port: Option<String>,
    pub baud_rate: Option<u32>,
    pub virtual_mode: bool,
    /// Always sent; optional in TypeScript, where absent reads as `"xbee"`.
    #[ts(optional, type = "\"xbee\" | \"direct\"")]
    pub link_kind: Option<LinkKind>,
    /// Whether the board on a direct cable answers; `null` until asked, and over radio.
    /// `connected` there only says that the port is open.
    #[ts(optional = nullable)]
    pub board_responding: Option<bool>,
}

/// `SettingsViewModel.RefreshPorts` → `SerialPort.GetPortNames()`.
#[tauri::command]
pub fn list_serial_ports() -> Vec<String> {
    list_ports()
}

/// The USB description of each port that has one, by port name, to tell cables apart.
#[tauri::command]
pub fn serial_port_descriptions() -> HashMap<String, String> {
    port_descriptions().into_iter().collect()
}

/// Whether a custom serial device path (e.g. `/dev/ttyUSB0`, a symlink like `/tmp/ttyVD-gui`)
/// exists on disk — `resolveAutoConnectPort`'s fallback for a `lastComPort` the OS never
/// enumerates. Always `false` on Windows, where a `lastComPort` is a COM port name and must
/// still come from [`list_serial_ports`], and for any path that is not absolute.
#[tauri::command]
pub fn serial_port_path_exists(path: String) -> bool {
    #[cfg(windows)]
    {
        let _ = path;
        false
    }

    #[cfg(not(windows))]
    {
        let candidate = std::path::Path::new(&path);
        candidate.is_absolute() && candidate.exists()
    }
}

/// `ConnectCoreAsync` — open the port and hold it.
///
/// `SerialSession::connect_with` drops whatever was held *before* building the new service, so
/// reconnecting to the same COM port does not have to beat its own handle to it — the same
/// reason C#'s `ConnectAsync` starts with `Disconnect()`.
#[tauri::command]
pub async fn serial_connect(
    state: State<'_, AppState>,
    request: SerialConnectRequest,
) -> Result<SerialConnectionStatus, String> {
    let log_port = request.port.clone();
    let (log_baud, log_virtual) = (request.baud_rate, request.virtual_mode);
    let log_link = request.link_kind;
    oplog::track(
        &state,
        OpActor::Desktop,
        serial_connect_inner(state.clone(), request),
        |r| {
            OpEntry::serial_connect(&log_port, log_baud, log_virtual, log_link)
                .outcome(oplog::plain(r))
        },
    )
    .await
}

/// [`serial_connect`]'s body, without the history entry.
async fn serial_connect_inner(
    state: State<'_, AppState>,
    request: SerialConnectRequest,
) -> Result<SerialConnectionStatus, String> {
    connect(&state, request).await
}

/// [`serial_connect`]'s body. The LAN web's 재연결 calls it with the port this PC last used; it
/// never picks a port of its own (COM selection is PC-only, spec §3).
pub(crate) async fn connect(
    state: &AppState,
    request: SerialConnectRequest,
) -> Result<SerialConnectionStatus, String> {
    // Safe mode opens no ports, auto-connect included.
    if crate::launch::safe_mode().is_some() {
        return Err(acc_protocol::message_code::MessageCode::SerialSafeMode
            .error("Safe mode does not open serial ports."));
    }
    let status = {
        let mut session = state.live_serial.lock().await;
        let opened = session.connect_with(|| {
            new_service(
                state,
                request.virtual_mode,
                request.link_kind,
                &request.port,
                request.baud_rate,
            )
        });

        if let Err(err) = opened {
            tracing::warn!(
                target: "acc::comm",
                port = %request.port,
                baud = request.baud_rate,
                virtual_mode = request.virtual_mode,
                link = request.link_kind.as_str(),
                error = %err,
                "serial connect failed"
            );
            // 이전 연결은 `connect_with` 가 이미 끊었다 — 플래그도 같이 내려서 상태가
            // "연결됨" 인데 쥐고 있는 포트는 없는 상황을 만들지 않는다.
            state
                .serial
                .lock()
                .expect("serial mutex poisoned")
                .disconnected();
            return Err(err.to_string());
        }

        // 포트는 이미 열려 있다. `session` 을 쥔 채로 저장해서, 실패하면 방금 연 세션을 그대로
        // 내리고 오류를 돌려준다 — 포트는 쥐고 있는데 상태는 "연결 끊김" 인 상황을 만들지 않는다.
        // 사본에 적어 저장하므로(`update_and_save`) 실패하면 메모리 설정도 옛 포트 그대로다.
        let saved = {
            let mut settings = state.settings.lock().expect("settings mutex poisoned");
            update_and_save(&mut *settings, &state.settings_file, |s| {
                s.last_com_port = request.port.clone();
                s.last_baud_rate = request.baud_rate as i32;
                s.last_link_kind = request.link_kind;
                Ok::<_, Infallible>(())
            })
            .map_err(|err| err.to_string())
        };
        if let Err(err) = saved {
            tracing::warn!(
                target: "acc::comm",
                port = %request.port,
                error = %err,
                "serial connect rolled back: settings could not be saved"
            );
            session.disconnect();
            state
                .serial
                .lock()
                .expect("serial mutex poisoned")
                .disconnected();
            return Err(err);
        }

        let mut serial = state.serial.lock().expect("serial mutex poisoned");
        serial.connected = true;
        serial.port = Some(request.port);
        serial.baud_rate = Some(request.baud_rate);
        serial.virtual_mode = request.virtual_mode;
        serial.link_kind = request.link_kind;
        serial.board_responding = None;
        status_from(&serial)
    };
    tracing::info!(
        target: "acc::comm",
        port = status.port.as_deref().unwrap_or(""),
        baud = request.baud_rate,
        virtual_mode = status.virtual_mode,
        link = request.link_kind.as_str(),
        "serial connected"
    );
    crate::commands::date_override::request_reconcile(state);

    crate::lan_web::connection_changed(state);
    Ok(status)
}

/// `Disconnect` — stand the held service down and close the port.
///
/// Every later command fails with `NOT_CONNECTED` until the next `serial_connect`, because
/// `live_service` has nothing to borrow. (Virtual mode is the documented exception: it
/// materialises a hardware-free session on demand, exactly as the probe-era code did.)
#[tauri::command]
pub async fn serial_disconnect(
    state: State<'_, AppState>,
) -> Result<SerialConnectionStatus, String> {
    oplog::track(
        &state,
        OpActor::Desktop,
        serial_disconnect_inner(state.clone()),
        |r| OpEntry::bare(OpAction::SerialDisconnect, &[]).outcome(oplog::plain(r)),
    )
    .await
}

/// [`serial_disconnect`]'s body, without the history entry.
async fn serial_disconnect_inner(
    state: State<'_, AppState>,
) -> Result<SerialConnectionStatus, String> {
    disconnect(&state).await
}

/// [`serial_disconnect`]'s body, shared with the LAN web's 연결 끊기.
pub(crate) async fn disconnect(state: &AppState) -> Result<SerialConnectionStatus, String> {
    let status = {
        let mut session = state.live_serial.lock().await;
        session.disconnect();
        let mut serial = state.serial.lock().expect("serial mutex poisoned");
        serial.disconnected();
        status_from(&serial)
    };
    tracing::info!(target: "acc::comm", "serial disconnected");
    crate::lan_web::connection_changed(state);
    Ok(status)
}

#[tauri::command]
pub fn serial_status(state: State<AppState>) -> SerialConnectionStatus {
    let serial = state.serial.lock().expect("serial mutex poisoned");
    status_from(&serial)
}

pub(crate) fn status_from(serial: &crate::state::SerialConnectionState) -> SerialConnectionStatus {
    SerialConnectionStatus {
        connected: serial.connected,
        port: serial.port.clone(),
        baud_rate: serial.baud_rate,
        virtual_mode: serial.virtual_mode,
        link_kind: Some(serial.link_kind),
        board_responding: serial.board_responding,
    }
}

/// For the error path of a command that used the port: a failed read or write means the peer is
/// gone, so the session is torn down as a status poll would. Returns the command's error message.
///
/// `service` is the guard the command already holds. Releasing it first and locking again could
/// close a newer session that a reconnect opened in between.
pub(crate) fn note_link_error(
    state: &AppState,
    service: &mut LiveService<'_>,
    err: &SerialError,
) -> String {
    if is_link_lost(err) && service.is_open() {
        handle_link_lost(state, service);
    }
    err.to_string()
}

/// The shared tail of `serial_disconnect` and a command or status-poll tick that just found the
/// peer gone (`note_link_error`, `polling::AppDeviceStatusPingSink::ping`, Issue #7): stand the
/// held session down, flip `serial.connected`, and tell the frontend —
/// `serial_disconnect`'s own `SerialConnectionStatus`
/// return value already does the first two for a user-initiated disconnect, but nothing was
/// emitting the event this frontend listener needs for the *unexpected* case, since the port
/// never told the Rust side the peer vanished.
///
/// Takes `service` — the guard [`live_service`](crate::commands::device::live_service) already
/// holds — and tears down through it rather than locking `AppState::live_serial` again, which
/// would deadlock (see [`LiveService::disconnect`]).
pub(crate) fn handle_link_lost(
    state: &AppState,
    service: &mut LiveService<'_>,
) -> SerialConnectionStatus {
    service.disconnect();
    tracing::warn!(target: "acc::comm", "serial link lost; session closed");

    let status = {
        let mut serial = state.serial.lock().expect("serial mutex poisoned");
        serial.disconnected();
        status_from(&serial)
    };

    crate::lan_web::connection_changed(state);
    if let Some(app) = state.app_handle.get() {
        let _ = app.emit(SERIAL_CONNECTION_CHANGED, status.clone());
        let _ = app.emit(SERIAL_LINK_LOST, ());
    }
    status
}

#[cfg(test)]
mod link_loss_tests {
    use super::*;
    use crate::commands::device::live_service;
    use acc_lan_web::host::HostEvent;

    /// A connected virtual-mode state.
    fn connected(dir: &tempfile::TempDir) -> AppState {
        let state = AppState::new(dir.path().into());
        let mut serial = state.serial.lock().unwrap();
        serial.virtual_mode = true;
        serial.connected = true;
        drop(serial);
        state
    }

    #[tokio::test]
    async fn a_link_error_closes_the_session_once() {
        let dir = tempfile::tempdir().unwrap();
        let state = connected(&dir);
        let mut service = live_service(&state).await.unwrap();
        let mut events = state.lan_events.subscribe();
        let lost = SerialError::Write(std::io::Error::other("peer gone"));

        note_link_error(&state, &mut service, &lost);
        assert!(!service.is_open());
        assert!(!state.serial.lock().unwrap().connected);
        assert!(matches!(events.try_recv(), Ok(HostEvent::Connection(_))));

        note_link_error(&state, &mut service, &lost);
        assert!(events.try_recv().is_err());
    }

    #[tokio::test]
    async fn an_open_error_is_not_a_link_loss() {
        let dir = tempfile::tempdir().unwrap();
        let state = connected(&dir);
        let mut service = live_service(&state).await.unwrap();
        let mut events = state.lan_events.subscribe();
        let refused = new_service(&state, false, LinkKind::Xbee, "no-such-port", 115_200)
            .err()
            .expect("the open fails");
        assert!(matches!(refused, SerialError::Open { .. }));

        note_link_error(&state, &mut service, &refused);
        assert!(service.is_open());
        assert!(state.serial.lock().unwrap().connected);
        assert!(events.try_recv().is_err());
    }
}

/// `serial.connected` is updated while `live_serial` is still held. Holding `serial` stops
/// `connect`/`disconnect` at that update, where the port must still be theirs.
#[cfg(test)]
mod lockstep_tests {
    use super::*;
    use crate::commands::device::live_service;
    use std::sync::Arc;
    use std::time::{Duration, Instant};

    const PORT: &str = "COM7";

    fn request() -> SerialConnectRequest {
        SerialConnectRequest {
            port: PORT.to_owned(),
            baud_rate: 115_200,
            virtual_mode: true,
            link_kind: LinkKind::Xbee,
        }
    }

    fn app_state(dir: &tempfile::TempDir) -> Arc<AppState> {
        Arc::new(AppState::new(dir.path().into()))
    }

    /// `(serial.connected, a session is held)`.
    async fn flag_and_session(state: &AppState) -> (bool, bool) {
        let open = state.live_serial.lock().await.service().is_some();
        (state.serial.lock().unwrap().connected, open)
    }

    /// Called with `serial` held: waits until the other task is done with the session, then says
    /// whether it still holds `live_serial`.
    fn keeps_the_port(state: &AppState, session_done: impl Fn() -> bool) -> bool {
        let deadline = Instant::now() + Duration::from_secs(5);
        while !session_done() {
            assert!(
                Instant::now() < deadline,
                "the task never got to the session"
            );
            std::thread::sleep(Duration::from_millis(5));
        }
        // Time for a task that lets the port go before the flag to have done so.
        std::thread::sleep(Duration::from_millis(100));
        state.live_serial.try_lock().is_err()
    }

    #[tokio::test]
    async fn connect_and_disconnect_move_the_flag_with_the_session() {
        let dir = tempfile::tempdir().unwrap();
        let state = app_state(&dir);

        let status = connect(&state, request()).await.unwrap();
        assert!(status.connected && status.virtual_mode);
        assert_eq!(status.port.as_deref(), Some(PORT));
        assert_eq!(status.baud_rate, Some(115_200));
        assert_eq!(flag_and_session(&state).await, (true, true));

        let status = disconnect(&state).await.unwrap();
        assert!(!status.connected);
        assert_eq!(flag_and_session(&state).await, (false, false));
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_link_loss_during_connect_waits_for_the_flag() {
        let dir = tempfile::tempdir().unwrap();
        let state = app_state(&dir);
        let flags = state.serial.lock().unwrap();
        let connecting = tokio::spawn({
            let state = Arc::clone(&state);
            async move { connect(&state, request()).await }
        });
        // The settings save is connect's last step before the flags.
        let kept = keeps_the_port(&state, || {
            state.settings.lock().unwrap().last_com_port == PORT
        });
        let losing = tokio::spawn({
            let state = Arc::clone(&state);
            async move {
                let mut service = live_service(&state).await.unwrap();
                handle_link_lost(&state, &mut service);
            }
        });
        drop(flags);
        connecting.await.unwrap().unwrap();
        losing.await.unwrap();

        assert!(kept, "connect released the port before setting the flag");
        assert_eq!(flag_and_session(&state).await, (false, false));
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_connect_during_disconnect_waits_for_the_flag() {
        let dir = tempfile::tempdir().unwrap();
        let state = app_state(&dir);
        connect(&state, request()).await.unwrap();
        let flags = state.serial.lock().unwrap();
        let disconnecting = tokio::spawn({
            let state = Arc::clone(&state);
            async move { disconnect(&state).await }
        });
        let kept = keeps_the_port(&state, || {
            state
                .live_serial
                .try_lock()
                .map_or(true, |session| session.service().is_none())
        });
        let connecting = tokio::spawn({
            let state = Arc::clone(&state);
            async move { connect(&state, request()).await }
        });
        drop(flags);
        disconnecting.await.unwrap().unwrap();
        connecting.await.unwrap().unwrap();

        assert!(
            kept,
            "disconnect released the port before clearing the flag"
        );
        assert_eq!(flag_and_session(&state).await, (true, true));
    }
}

#[cfg(all(test, not(windows)))]
mod tests {
    use super::*;

    #[test]
    fn true_for_an_absolute_path_that_exists() {
        let dir = tempfile::tempdir().expect("a temp dir");
        let path = dir.path().join("ttyVD-gui");
        std::fs::write(&path, b"").expect("a write");

        assert!(serial_port_path_exists(path.to_str().unwrap().to_owned()));
    }

    #[test]
    fn true_for_a_symlink_whose_target_exists() {
        let dir = tempfile::tempdir().expect("a temp dir");
        let target = dir.path().join("pty0");
        std::fs::write(&target, b"").expect("a write");
        let link = dir.path().join("ttyVD-gui");
        std::os::unix::fs::symlink(&target, &link).expect("a symlink");

        assert!(serial_port_path_exists(link.to_str().unwrap().to_owned()));
    }

    #[test]
    fn false_for_a_broken_symlink() {
        let dir = tempfile::tempdir().expect("a temp dir");
        let link = dir.path().join("ttyVD-gui");
        std::os::unix::fs::symlink(dir.path().join("gone"), &link).expect("a symlink");

        assert!(!serial_port_path_exists(link.to_str().unwrap().to_owned()));
    }

    #[test]
    fn false_for_an_absolute_path_that_does_not_exist() {
        assert!(!serial_port_path_exists("/tmp/does-not-exist-ttyVD".to_owned()));
    }

    #[test]
    fn false_for_a_relative_path_even_if_it_exists() {
        // `Cargo.toml` is relative to this crate's own root and always exists, but
        // `serial_port_path_exists` must reject it on the absoluteness check alone, before ever
        // touching the filesystem.
        assert!(!serial_port_path_exists("Cargo.toml".to_owned()));
    }

    #[test]
    fn false_for_empty_path() {
        assert!(!serial_port_path_exists(String::new()));
    }
}
