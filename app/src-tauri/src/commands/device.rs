//! `device_ping` / `device_scan` — port of the PING/scan half of `ISerialService` as the
//! dashboard and `ScanDialog` call it (`DashboardViewModel.ScanAsync`,
//! `ScanDialogViewModel.StartScanAsync`).
//!
//! Every device command here borrows the **one live** `acc_xbee::SerialService` that
//! `serial_connect` opened and `AppState::live_serial` holds — C#'s singleton `ISerialService`
//! (`AddSingleton<ISerialService, SerialService>()`), see [`live_service`]. Until Phase 27 each
//! call built its own service over a freshly opened `SerialPortLink`, which re-ran the `SH`/`SL`
//! handshake per command, threw away the radio's parser state, and on Windows raced COM
//! exclusivity with the polling loops.
//!
//! [`new_service`] is the construction half `serial_connect` hands to
//! `acc_xbee::SerialSession::connect_with`; it injects everything that must be shared rather
//! than per-service — the device command gate, the two traffic taps and the PING time source,
//! all from `AppState`.

use crate::oplog::{self, OpActor, OpAction, OpEntry, OpOutcome};
use std::ops::{Deref, DerefMut};
use std::sync::{Arc, Mutex};
use std::time::Instant;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, State};
use tokio::sync::{watch, MutexGuard};
use ts_rs::TS;

use acc_lan_web::host::{Actor, HostEvent, MotionAction, PcCommand};

use acc_core::device::{
    apply_backend_names, carry_motion_data_counts, Device as CoreDevice, DeviceCardStatus,
    MotionState,
};
use acc_core::ping_stats::PingStats;
use acc_core::saved_devices;
use acc_core::settings::AppSettings;
use acc_core::timezone;
use acc_core::LinkKind;
use acc_protocol::deserializer::parse_get_version_response;
use acc_protocol::firmware;
use acc_protocol::motors::MotorState as CoreMotorState;
use acc_protocol::{
    motors,
    serializer::{encode_get_version, encode_move},
    BinaryCommand, BinaryMotionAction, BROADCAST_ID, HOST_ID,
};
use acc_xbee::comm_log::CommScope;
use acc_xbee::port::{SerialLink, SerialPortLink};
use acc_xbee::serial::PingTimeSource;
use acc_xbee::{
    ExchangeTuning, SerialConfig, SerialError, SerialService, SerialSession, VirtualXBeeLink,
};

pub(crate) use crate::commands::app_clock::AppClock;
use crate::commands::serial::note_link_error;
use crate::commands::serial_progress;
use crate::commands::unicast_target;
use crate::events::{DEVICE_SCAN_LOG, DEVICE_SCAN_PROGRESS, DEVICE_STATUS_CHANGED};
use crate::state::AppState;

/// The byte pipe a device command drives: either nothing (virtual mode never touches it) or a
/// real, already-open port. Lets one `SerialService<_, _>` type serve both modes — which is
/// what lets `AppState::live_serial` hold a single concrete session type for both.
pub(crate) enum AnyLink {
    Virtual,
    Real(SerialPortLink),
    /// A USB-UART cable to one board, with ACC standing in for the board's XBee.
    Direct(VirtualXBeeLink<SerialPortLink>),
    /// Tests only: a scripted radio, for a device that answers and then falls silent.
    #[cfg(test)]
    Scripted(Box<dyn SerialLink + Send>),
}

impl SerialLink for AnyLink {
    fn write_frame(&mut self, data: &[u8]) -> Result<(), SerialError> {
        match self {
            Self::Virtual => Ok(()),
            Self::Real(link) => link.write_frame(data),
            Self::Direct(link) => link.write_frame(data),
            #[cfg(test)]
            Self::Scripted(link) => link.write_frame(data),
        }
    }

    fn read_chunk(&mut self, buf: &mut [u8]) -> Result<usize, SerialError> {
        match self {
            Self::Virtual => Ok(0),
            Self::Real(link) => link.read_chunk(buf),
            Self::Direct(link) => link.read_chunk(buf),
            #[cfg(test)]
            Self::Scripted(link) => link.read_chunk(buf),
        }
    }

    fn bytes_available(&mut self) -> Result<usize, SerialError> {
        match self {
            Self::Virtual => Ok(0),
            Self::Real(link) => link.bytes_available(),
            Self::Direct(link) => link.bytes_available(),
            #[cfg(test)]
            Self::Scripted(link) => link.bytes_available(),
        }
    }

    fn clear_buffers(&mut self) -> Result<(), SerialError> {
        match self {
            Self::Virtual => Ok(()),
            Self::Real(link) => link.clear_buffers(),
            Self::Direct(link) => link.clear_buffers(),
            #[cfg(test)]
            Self::Scripted(link) => link.clear_buffers(),
        }
    }
}

impl AnyLink {
    pub(crate) fn is_direct(&self) -> bool {
        matches!(self, Self::Direct(_))
    }
}

/// Dashboard card projection of `Device` — `card_status`/`motion_progress` travel pre-computed
/// since both are plain derived getters on the Rust type (see `acc_core::device::Device`).
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/DeviceDto.ts")]
pub struct DeviceDto {
    pub id: i32,
    pub name: String,
    pub is_connected: bool,
    pub status_message: String,
    pub motion_total_time_ms: i32,
    pub motion_current_time_ms: i32,
    pub motion_state: String,
    pub card_status: String,
    pub motion_progress: f64,
    pub power_status: String,
    pub has_error: bool,
    pub motor_count: i32,
    /// `DeviceDetailViewModel.SelectedDeviceAddress` — `"0x{Address64:X16}"`, or `"—"` while the
    /// address is still unknown (0, the value `Device::new` starts at).
    pub address_hex: String,
    /// Motion files on the device; `null` until a file listing has answered, so `0` means the
    /// device really has none.
    pub motion_data_count: Option<i32>,
    /// `MotionCreatedAtDisplay`'s source value; `null` renders as "Unavailable" on the frontend,
    /// same as `MotionTotalTime == TimeSpan.Zero` does for the total-duration field.
    pub motion_created_at: Option<String>,
    /// Status-poll PINGs sent and answered since the last reset (`acc_core::ping_stats`).
    #[ts(type = "number")]
    pub ping_total: u64,
    #[ts(type = "number")]
    pub ping_ok: u64,
    /// Unanswered status PINGs in a row; at `ping_miss_threshold` the device is disconnected.
    pub consecutive_ping_misses: u32,
    pub ping_miss_threshold: i32,
}

/// [`DeviceDto::new`] with `device`'s PING counts and the current threshold. Takes the settings
/// lock, so the caller must not hold it.
pub(crate) fn device_dto(state: &AppState, device: &CoreDevice) -> DeviceDto {
    let threshold = state
        .settings
        .lock()
        .expect("settings mutex poisoned")
        .ping_miss_threshold;
    DeviceDto::new(device, state.ping_stats.get(device.id), threshold)
}

impl DeviceDto {
    fn new(device: &CoreDevice, ping: PingStats, ping_miss_threshold: i32) -> Self {
        Self {
            id: device.id,
            name: device.name.clone(),
            is_connected: device.is_connected,
            status_message: device.status_message.clone(),
            motion_total_time_ms: i32::try_from(device.motion_total_time.as_millis())
                .unwrap_or(i32::MAX),
            motion_current_time_ms: i32::try_from(device.motion_current_time.as_millis())
                .unwrap_or(i32::MAX),
            motion_state: motion_state_str(device.motion_state).to_owned(),
            card_status: card_status_str(device.card_status()).to_owned(),
            motion_progress: device.motion_progress(),
            power_status: device.power_status.as_str().to_owned(),
            has_error: device.has_error,
            motor_count: i32::try_from(device.motors.len()).unwrap_or(i32::MAX),
            address_hex: address_hex(device.address64),
            motion_data_count: device.motion_data_count,
            motion_created_at: device.motion_created_at.map(|at| at.to_rfc3339()),
            ping_total: ping.ping_total,
            ping_ok: ping.ping_ok,
            consecutive_ping_misses: ping.consecutive_ping_misses,
            ping_miss_threshold,
        }
    }
}

fn address_hex(address64: u64) -> String {
    if address64 == 0 {
        "—".to_owned()
    } else {
        format!("0x{address64:016X}")
    }
}

/// Motor grid projection of `acc_protocol::motors::MotorState` — the display-only fields
/// (`isError`, `displayId`, `anglePosition`, `positionDisplay`) travel pre-computed since they
/// are plain derived getters on the C# `MotorState` the grid binds to.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/MotorDto.ts")]
pub struct MotorDto {
    pub id: i32,
    pub group_id: i32,
    pub sub_id: i32,
    pub display_id: String,
    pub motor_type: String,
    pub status: String,
    pub is_error: bool,
    pub position: f64,
    pub velocity: f64,
    pub min_angle: f64,
    pub max_angle: f64,
    pub min_raw: f64,
    pub max_raw: f64,
    pub angle_position: f64,
    pub position_display: String,
}

impl From<&CoreMotorState> for MotorDto {
    fn from(motor: &CoreMotorState) -> Self {
        Self {
            id: motor.id,
            group_id: motor.group_id,
            sub_id: motor.sub_id,
            display_id: motor.display_id(),
            motor_type: motor.motor_type.clone(),
            status: motor.status.clone(),
            is_error: motor.is_error(),
            position: motor.position,
            velocity: motor.velocity,
            min_angle: motor.min_angle,
            max_angle: motor.max_angle,
            min_raw: motor.min_raw,
            max_raw: motor.max_raw,
            angle_position: motor.angle_position(),
            position_display: motor.position_display(),
        }
    }
}

impl From<&MotorDto> for CoreMotorState {
    fn from(dto: &MotorDto) -> Self {
        Self {
            id: dto.id,
            group_id: dto.group_id,
            sub_id: dto.sub_id,
            motor_type: dto.motor_type.clone(),
            status: dto.status.clone(),
            position: dto.position,
            velocity: dto.velocity,
            min_angle: dto.min_angle,
            max_angle: dto.max_angle,
            min_raw: dto.min_raw,
            max_raw: dto.max_raw,
        }
    }
}

fn motion_state_str(state: MotionState) -> &'static str {
    match state {
        MotionState::Idle => "Idle",
        MotionState::Playing => "Playing",
        MotionState::Paused => "Paused",
        MotionState::Stopped => "Stopped",
    }
}

fn card_status_str(status: DeviceCardStatus) -> &'static str {
    match status {
        DeviceCardStatus::Idle => "Idle",
        DeviceCardStatus::Ready => "Ready",
        DeviceCardStatus::Playing => "Playing",
        DeviceCardStatus::Fault => "Fault",
    }
}

/// What `device_get_version` reports: the device's two four-part versions and its kind, or why
/// there are none.
///
/// The three are `null` together whenever the query did not produce a version — no answer, a
/// refusal, a payload that is not 9 bytes — and `error` then carries the sentence to show. **A
/// version is never invented**: a board that does not know `CMD_GET_VERSION` has to read as
/// "unknown", not as `0.0.0.0`. See `docs/device-version.md` §4.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/DeviceVersionDto.ts")]
pub struct DeviceVersionDto {
    pub firmware_version: Option<String>,
    pub protocol_version: Option<String>,
    /// The raw kind byte: `1` a real STM32 board, `2` a VD virtual device. Any other value is a
    /// kind this build does not know, shown as such.
    pub device_kind: Option<u8>,
    pub error: Option<String>,
}

/// `ScanDialogViewModel.Progress` — one event per id scanned, in range order.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/ScanProgressPayload.ts")]
pub struct ScanProgressPayload {
    pub scanned: i32,
    pub total: i32,
    pub progress: f64,
}

/// `device_scan`'s answer: the devices found, and whether the scan was cancelled
/// (`device_scan_cancel`) before the end of its range. A cancelled scan's `devices` are the ones
/// found so far; the dashboard roster is left as it was (see `device_scan`).
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/DeviceScanResultDto.ts")]
pub struct DeviceScanResultDto {
    pub devices: Vec<DeviceDto>,
    pub cancelled: bool,
}

/// One line of the scan dialog's log. `probing` goes out before the PING, one of the other three
/// after it. `message` is the device name for `found`, the error text for `error`, empty
/// otherwise; the frontend localizes the sentence itself from `phase`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export, export_to = "../../src/ipc/ScanLogPhase.ts")]
pub enum ScanLogPhase {
    Probing,
    Found,
    Timeout,
    Error,
}

#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/ScanLogPayload.ts")]
pub struct ScanLogPayload {
    pub id: i32,
    pub phase: ScanLogPhase,
    pub message: String,
    /// Wall time the PING took, 0 for `probing`. `u32` so ts-rs maps it to `number`.
    pub elapsed_ms: u32,
}

fn scan_log(app: &AppHandle, id: i32, phase: ScanLogPhase, message: impl Into<String>, elapsed_ms: u32) {
    let _ = app.emit(
        DEVICE_SCAN_LOG,
        ScanLogPayload {
            id,
            phase,
            message: message.into(),
            elapsed_ms,
        },
    );
}

/// `PingTimePayloadFactory`'s two `AppSettings` inputs, read out from under the settings lock.
///
/// Snapshotted rather than read in place because the other half of the payload is
/// `AppState::time`'s SNTP-corrected "now", and `NetworkTimeService` takes its own lock — so the
/// settings lock is always released before that call rather than held across it.
pub(crate) struct PingTimeInputs {
    /// `AppSettings::ping_country_code`.
    pub country_code: String,
    /// `AppSettings::ping_time_zone_id`.
    pub time_zone_id: String,
}

pub(crate) fn ping_time_inputs(settings: &Mutex<AppSettings>) -> PingTimeInputs {
    let settings = settings.lock().expect("settings mutex poisoned");
    PingTimeInputs {
        country_code: settings.ping_country_code.clone(),
        time_zone_id: settings.ping_time_zone_id.clone(),
    }
}

/// `AppSettings::response_timeout_seconds`, in milliseconds, with the C# default as a fallback.
///
/// `SerialService.cs:163` does `TimeSpan.FromSeconds(_settingsService.ResponseTimeoutSeconds)`
/// with no guard at all, so a zero or negative value would hang or fire instantly there too — it
/// just can never arise, because every C# writer of the setting validates it first. A hand-edited
/// `app-settings.json` can still hold `0` or a negative number, and `AppSettings::apply` does not
/// guard against that, so this falls back to [`acc_xbee::serial::DEFAULT_RESPONSE_TIMEOUT_MS`]
/// rather than build a `SerialConfig` that can never get a response.
pub(crate) fn response_timeout_ms(settings: &Mutex<AppSettings>) -> u64 {
    let seconds = settings
        .lock()
        .expect("settings mutex poisoned")
        .response_timeout_seconds;
    if seconds.is_finite() && seconds > 0.0 {
        (seconds * 1000.0).round() as u64
    } else {
        acc_xbee::serial::DEFAULT_RESPONSE_TIMEOUT_MS
    }
}

/// `PingTimePayloadFactory.Create(settings.PingCountryCode, settings.PingTimeZoneId, utcNow)` as
/// the [`PingTimeSource`] `SerialService` calls for every PING it builds.
///
/// The closure owns handles to the settings and the time service rather than a snapshot of their
/// values, so each PING carries the *current* country/timezone and a freshly corrected clock
/// reading — the Settings page can change either between two PINGs (Phase 25, parity GAP G2;
/// before it, both branches of the then-`build_service` passed `Box::new(|| None)` and PING
/// never carried a time payload at all). That matters more now than it did in Phase 25: one
/// service is built per *connection*, not per command, so a snapshot would be frozen for the
/// whole session.
fn ping_time_source(state: &AppState) -> PingTimeSource {
    let settings = Arc::clone(&state.settings);
    let time = Arc::clone(&state.time);

    Box::new(move || {
        let inputs = ping_time_inputs(&settings);
        Some(timezone::create_ping_time_payload(
            &inputs.country_code,
            Some(&inputs.time_zone_id),
            time.utc_now(),
        ))
    })
}

/// What a command issued with no live connection reports. Unchanged from the probe-era
/// `build_service` so the Connection section's error text does not move.
pub(crate) const NOT_CONNECTED: &str = "Not connected to a serial port";

/// A virtual-mode service: no port, no ComRaw tap.
///
/// `IsVirtualModeEnabled` short-circuits the whole hardware half of `ConnectCoreAsync`, so this
/// branch cannot fail. The ComRaw tap is deliberately left off — virtual mode never puts a byte
/// on a wire, so feeding the raw-bytes monitor from a link that writes and reads nothing would
/// just be noise (Phase 24).
fn virtual_service(state: &AppState) -> SerialService<AnyLink, AppClock> {
    SerialService::new(
        SerialConfig {
            virtual_mode: true,
            response_timeout_ms: response_timeout_ms(&state.settings),
        },
        AnyLink::Virtual,
        AppClock::new(),
        ping_time_source(state),
    )
    .with_shared_gate(Arc::clone(&state.command_gate))
    .with_traffic_tap(state.traffic.serial.clone())
}

/// Builds — but does not `connect()` — the service `serial_connect` hands to
/// `acc_xbee::SerialSession::connect_with`, which runs the connect step itself.
///
/// `port`/`baud_rate` are the Connection section's request and are untouched in virtual mode.
/// Everything that must be *shared* rather than rebuilt comes off `AppState` here:
///
/// * `AppState::command_gate` — the `DeviceCommandGate`, so "one command in flight per device"
///   holds between callers (Phase 25, GAP G1). Still shared rather than owned even though there
///   is now one service: a reconnect builds a new service and the gate must survive it.
/// * `AppState::traffic.{serial,comraw}` — the Serial Monitor's decoded protocol traffic
///   (Phase 23) and, on the real branch only, the escaped API Mode 2 wire bytes (Phase 24). On a
///   direct cable the adapter records those, as only it sees what is on the cable.
/// * `AppState::{settings, time}` — via [`ping_time_source`], on both branches (Phase 25, G2).
pub(crate) fn new_service(
    state: &AppState,
    virtual_mode: bool,
    link_kind: LinkKind,
    port: &str,
    baud_rate: u32,
) -> Result<SerialService<AnyLink, AppClock>, SerialError> {
    if virtual_mode {
        return Ok(virtual_service(state));
    }

    let port = SerialPortLink::open(port, baud_rate)?;
    let link = match link_kind {
        LinkKind::Xbee => AnyLink::Real(port),
        LinkKind::Direct => AnyLink::Direct(
            VirtualXBeeLink::new(port).with_wire_tap(state.traffic.comraw.clone()),
        ),
    };
    let service = SerialService::new(
        SerialConfig {
            virtual_mode: false,
            response_timeout_ms: response_timeout_ms(&state.settings),
        },
        link,
        AppClock::new(),
        ping_time_source(state),
    )
    .with_shared_gate(Arc::clone(&state.command_gate))
    .with_traffic_tap(state.traffic.serial.clone());
    let service = match state.app_handle.get() {
        Some(app) => service.with_progress_observer(serial_progress::observer(app.clone())),
        None => service,
    };
    Ok(match link_kind {
        LinkKind::Xbee => service.with_comraw_tap(state.traffic.comraw.clone()),
        LinkKind::Direct => service,
    })
}

/// Counts the urgent commands — 전체 정지, motion control, power — that are waiting for the port or
/// using it. Background work stays out of the port's queue while there is one
/// ([`background_service`]).
#[derive(Default)]
pub(crate) struct UrgentCommands(watch::Sender<usize>);

impl UrgentCommands {
    /// Counts one command until the guard is dropped, however the command ends.
    #[must_use]
    pub(crate) fn begin(&self) -> UrgentCommand<'_> {
        self.0.send_modify(|count| *count += 1);
        UrgentCommand(&self.0)
    }

    pub(crate) fn pending(&self) -> bool {
        *self.0.borrow() > 0
    }

    async fn idle(&self) {
        // Fails only once the sender is gone, and `self` holds it.
        let _ = self.0.subscribe().wait_for(|count| *count == 0).await;
    }
}

/// One counted urgent command ([`UrgentCommands::begin`]).
pub(crate) struct UrgentCommand<'a>(&'a watch::Sender<usize>);

impl Drop for UrgentCommand<'_> {
    fn drop(&mut self) {
        self.0.send_modify(|count| *count -= 1);
    }
}

/// [`live_service`] for work nobody is waiting on: the status and motor polls and the date-override
/// worker. It stays out of the port's queue while an urgent command is pending, and one that was
/// already queued when the command arrived gives its turn back unused. So an urgent command waits
/// at most for the one background exchange already on the wire.
pub(crate) async fn background_service(state: &AppState) -> Result<LiveService<'_>, String> {
    loop {
        state.urgent.idle().await;
        let service = live_service(state).await?;
        if !state.urgent.pending() {
            return Ok(service);
        }
    }
}

/// Borrows the one live `SerialService` for the duration of a command — the singleton
/// `ISerialService` every C# call site resolves from DI.
///
/// **This takes `AppState::live_serial`, the outermost lock in the app** (see its field doc).
/// Hold the returned guard only for as long as the device I/O lasts: while it is alive every
/// other IPC command and both polling loops wait. That is the physical truth of one COM port,
/// not a policy choice — the probe-era alternative was each caller opening its own handle.
///
/// Virtual mode materialises a session on first use rather than failing, which is exactly what
/// the probe-era `build_service` did (its virtual branch never looked at `connected` either):
/// the Settings page can enable virtual mode and the dashboard works without pressing Connect.
/// Real mode has nothing to borrow until `serial_connect` has opened a port.
pub(crate) async fn live_service(state: &AppState) -> Result<LiveService<'_>, String> {
    let mut session = state.live_serial.lock().await;

    if session.service().is_none() {
        let virtual_mode = {
            let serial = state.serial.lock().expect("serial mutex poisoned");
            serial.virtual_mode
        };
        if !virtual_mode {
            return Err(NOT_CONNECTED.to_owned());
        }

        session
            .connect_with(|| Ok(virtual_service(state)))
            .map_err(|err| err.to_string())?;
    }

    // `SerialService.cs:163` reads `ResponseTimeoutSeconds` on every query; the Settings page
    // can change it between two commands, so the held service is re-tuned on every borrow.
    let timeout_ms = response_timeout_ms(&state.settings);
    if let Some(service) = session.service_mut() {
        service.set_response_timeout_ms(timeout_ms);
        // A motion push that has ended leaves its own settings behind.
        service.set_exchange_tuning(ExchangeTuning::default());
    }

    Ok(LiveService(session))
}

/// The borrow [`live_service`] hands out. Derefs to the held `SerialService`, so a call site
/// reads exactly as it did when `build_service` returned an owned one — the difference is that
/// dropping this releases the port to the next caller.
pub(crate) struct LiveService<'a>(MutexGuard<'a, SerialSession<AnyLink, AppClock>>);

impl Deref for LiveService<'_> {
    type Target = SerialService<AnyLink, AppClock>;

    fn deref(&self) -> &Self::Target {
        self.0
            .service()
            .expect("live_service only hands out a session that holds a service")
    }
}

impl DerefMut for LiveService<'_> {
    fn deref_mut(&mut self) -> &mut Self::Target {
        self.0
            .service_mut()
            .expect("live_service only hands out a session that holds a service")
    }
}

impl LiveService<'_> {
    /// `false` once [`LiveService::disconnect`] has run; the service must not be used after that.
    pub(crate) fn is_open(&self) -> bool {
        self.0.service().is_some()
    }

    /// `SerialSession::disconnect` through the guard this already holds, for a caller that just
    /// learned the link is gone (`commands::serial::handle_link_lost`). Locking `live_serial`
    /// again here — the way `serial_disconnect` does when it has no guard yet — would deadlock:
    /// this guard already holds it and `tokio::sync::Mutex` is not reentrant.
    pub(crate) fn disconnect(&mut self) {
        self.0.disconnect();
    }
}

/// `SerialService.PingDeviceAsync` as a command — `ScanDialogViewModel.StartScanAsync`'s inner
/// loop calls the same operation per id; this is also what a future single-device refresh uses.
#[tauri::command]
pub async fn device_ping(
    app: AppHandle,
    state: State<'_, AppState>,
    device_id: i32,
) -> Result<Option<DeviceDto>, String> {
    let device = ping(&state, device_id).await?;
    emit_if_rostered(&app, &state, device.as_ref());
    Ok(device)
}

/// [`device_ping`]'s body, shared with the LAN web's 점검.
pub(crate) async fn ping(state: &AppState, device_id: i32) -> Result<Option<DeviceDto>, String> {
    let device_id = unicast_target(device_id)?;
    let mut service = live_service(state).await?;

    let device = service
        .ping_device(device_id)
        .await
        .map_err(|err| note_link_error(state, &mut service, &err))?;

    Ok(device.map(|device| apply_manual_reply(state, device)))
}

/// A manual PING's or error clear's reply. A rostered device takes it like a command's re-ping;
/// any other id is only counted in the PING statistics.
pub(crate) fn apply_manual_reply(state: &AppState, device: acc_core::Device) -> DeviceDto {
    if rostered(state, device.id) {
        return apply_ping_reply(state, device);
    }
    state.ping_stats.answered(device.id);
    device_dto(state, &device)
}

/// Tells the PC window about a manual reply, unless the device is outside the roster.
pub(crate) fn emit_if_rostered(app: &AppHandle, state: &AppState, device: Option<&DeviceDto>) {
    if let Some(device) = device.filter(|device| rostered(state, device.id)) {
        let _ = app.emit(DEVICE_STATUS_CHANGED, device);
    }
}

fn rostered(state: &AppState, device_id: i32) -> bool {
    state.device_roster.snapshot().iter().any(|d| d.id == device_id)
}

/// 집계 초기화 — zeroes the cumulative PING counts of one device (`None`: every device), writes
/// `ping-stats.json` at once and pushes the new figures to the window and the phones. The run of
/// misses stays, so a silent device is not shown as connected.
#[tauri::command]
pub fn device_reset_ping_stats(
    app: AppHandle,
    state: State<'_, AppState>,
    device_id: Option<i32>,
) -> Result<(), String> {
    state.ping_stats.reset(device_id);
    let saved = state.ping_stats.flush();

    for device in state.device_roster.snapshot() {
        if device_id.is_none_or(|id| id == device.id) {
            let dto = device_dto(&state, &device);
            crate::lan_web::device_changed(&state, dto.clone());
            let _ = app.emit(DEVICE_STATUS_CHANGED, dto);
        }
    }

    saved.map(|_| ()).map_err(|err| err.to_string())
}

/// `device_ping`, but on `Some` also adopts the device into the Rust roster (`DeviceRoster::upsert`)
/// and restarts status polling — the missing-device retry's `ping` dependency
/// (`docs/scan-saved-devices-plan.md` §10 F5), so a card the retry recovers gets live status
/// updates instead of waiting for the next full `device_scan`.
#[tauri::command]
pub async fn device_roster_adopt(
    app: AppHandle,
    state: State<'_, AppState>,
    device_id: i32,
) -> Result<Option<DeviceDto>, String> {
    oplog::track(
        &state,
        OpActor::Desktop,
        device_roster_adopt_inner(app.clone(), state.clone(), device_id),
        |r| OpEntry::bare(OpAction::RosterAdopt, &oplog::target(device_id)).outcome(oplog::outcome(r, |found| {
            oplog::failed_if(found.is_none(), "no_response", "The device did not answer.")
        })),
    )
    .await
}

/// [`device_roster_adopt`]'s body, without the history entry.
async fn device_roster_adopt_inner(
    app: AppHandle,
    state: State<'_, AppState>,
    device_id: i32,
) -> Result<Option<DeviceDto>, String> {
    let device_id = unicast_target(device_id)?;
    let mut service = live_service(&state).await?;

    let device = service
        .ping_device(device_id)
        .await
        .map_err(|err| note_link_error(&state, &mut service, &err))?;

    let adopted = device.map(|found| adopt_reply(&state, found));
    if adopted.is_some() {
        // Released before restarting polling, same as `device_scan` — the first tick should not
        // wait on this command's return.
        drop(service);
        crate::polling::ensure_status_polling(&app);
    }

    Ok(adopted)
}

/// Takes the reply of a device being adopted. A rostered device keeps its name and motors; a new
/// one joins the roster under its backend object name, as a scanned one does.
fn adopt_reply(state: &AppState, mut device: acc_core::Device) -> DeviceDto {
    if rostered(state, device.id) {
        return apply_ping_reply(state, device);
    }
    state.ping_stats.answered(device.id);
    {
        let backend_settings = state
            .backend_settings
            .lock()
            .expect("backend settings mutex poisoned");
        apply_backend_names(
            std::slice::from_mut(&mut device),
            &backend_settings.device_object_mappings,
            &backend_settings.server_objects,
        );
    }
    state.device_roster.upsert(device.clone());
    crate::lan_web::roster_changed(state);
    device_dto(state, &device)
}

/// `ScanDialogViewModel.StartScanAsync` — sequential ping over `start_id..=end_id`, emitting
/// [`DEVICE_SCAN_PROGRESS`] after every id so the dialog's progress bar tracks it live. Unlike
/// `SerialService::scan_devices`, the loop lives here so progress can be reported per step.
///
/// Cancellable (`device_scan_cancel`, q10-c7-5): the flag is checked before every ping, so a
/// cancel takes effect within one response timeout and releases the port. A cancelled scan only
/// saw part of its range, so it does **not** replace the dashboard roster or restart status
/// polling — the previous roster (and its polling) stays — and it answers the devices found so far
/// with `cancelled: true`. A Stop or power command cancels it the same way.
#[tauri::command]
pub async fn device_scan(
    app: AppHandle,
    state: State<'_, AppState>,
    start_id: i32,
    end_id: i32,
) -> Result<DeviceScanResultDto, String> {
    oplog::track(
        &state,
        OpActor::Desktop,
        device_scan_inner(app.clone(), state.clone(), start_id, end_id),
        |r| {
            let finished = r.as_ref().ok().filter(|scan| !scan.cancelled);
            OpEntry::scan(
                oplog::byte(start_id),
                oplog::byte(end_id),
                finished.map(|scan| u32::try_from(scan.devices.len()).unwrap_or(u32::MAX)),
            )
            .outcome(match r {
                Ok(scan) if scan.cancelled => OpOutcome::Cancelled,
                other => oplog::plain(other),
            })
        },
    )
    .await
}

/// [`device_scan`]'s body, without the history entry.
async fn device_scan_inner(
    app: AppHandle,
    state: State<'_, AppState>,
    start_id: i32,
    end_id: i32,
) -> Result<DeviceScanResultDto, String> {
    let result = scan(&app, &state, start_id, end_id).await;
    crate::lan_web::pc_admin(&state, "scan", None, result.is_ok());
    result
}

/// [`device_scan`]'s body. The LAN web's 장치 찾기 runs it too; either way every progress step
/// also goes to the phones.
pub(crate) async fn scan(
    app: &AppHandle,
    state: &AppState,
    start_id: i32,
    end_id: i32,
) -> Result<DeviceScanResultDto, String> {
    // Both ends must address one device (1..=254) — rejected, not clamped, so a range that
    // reaches 255 never pings the broadcast address and the caller sees why. Validated
    // independently of each other: `StartScanAsync`'s `total = EndId - StartId + 1;
    // if (total <= 0) return;` scans nothing for a reversed range, and `end < start` makes
    // `(start..=end)` empty below, so the loop body — including the `total` division — never
    // runs.
    let start = unicast_target(start_id)?;
    let end = unicast_target(end_id)?;
    let total = i32::from(end) - i32::from(start) + 1;

    // Installed before waiting for the port, so a cancel pressed while this scan is still queued
    // behind another command is not lost (`acc_core::scan_cancel`).
    let scan_run = state.scan_cancel.begin();
    // Read before waiting too: a Stop that comes in meanwhile is queued behind this scan.
    let stops = state.lan_commands.stops();
    let mut service = live_service(state).await?;

    let scan_started = Instant::now();
    let mut found = Vec::new();
    let mut cancelled = false;
    let mut ids_scanned = 0_usize;

    // A direct cable has one board on it, which says its own id: no need to try them all. If it
    // does not, the range is scanned as over radio.
    let stopped = scan_run.is_cancelled() || state.lan_commands.stops() != stops;
    if !stopped {
        let started = Instant::now();
        let discovered = discover_cabled_board(&mut service)
            .await
            .map_err(|err| {
                scan_log(app, i32::from(BROADCAST_ID), ScanLogPhase::Error, err.to_string(), 0);
                note_link_error(state, &mut service, &err)
            })?;
        if let Some(device) = discovered {
            let elapsed_ms = u32::try_from(started.elapsed().as_millis()).unwrap_or(u32::MAX);
            scan_log(app, device.id, ScanLogPhase::Found, device.name.clone(), elapsed_ms);
            state.ping_stats.answered(device.id);
            found.push(device);
            let _ = app.emit(
                DEVICE_SCAN_PROGRESS,
                ScanProgressPayload {
                    scanned: total,
                    total,
                    progress: 100.0,
                },
            );
            crate::lan_web::progress(state, "scan", total, total);
        }
    }

    // Nothing is left to probe once the cabled board has said who it is.
    let targets = found.is_empty().then_some(start..=end);
    for (step, target) in targets.into_iter().flatten().enumerate() {
        if scan_run.is_cancelled() || state.lan_commands.stops() != stops {
            cancelled = true;
            break;
        }
        let id = i32::from(target);
        scan_log(app, id, ScanLogPhase::Probing, "", 0);
        let started = Instant::now();
        // `Scan` scope: most ids are legitimately empty, so a missed PING is not a warning; the
        // one summary line below stands in for the per-id lines.
        let pinged = service.scoped(CommScope::Scan).ping_device(target).await;
        let elapsed_ms = u32::try_from(started.elapsed().as_millis()).unwrap_or(u32::MAX);
        let device = match pinged {
            Ok(device) => device,
            Err(err) => {
                scan_log(app, id, ScanLogPhase::Error, err.to_string(), elapsed_ms);
                tracing::warn!(
                    target: "acc::comm",
                    start,
                    end,
                    scanned = ids_scanned,
                    found = found.len(),
                    ms = elapsed_ms_of(scan_started),
                    error = %err,
                    "scan failed"
                );
                return Err(note_link_error(state, &mut service, &err));
            }
        };
        match &device {
            Some(found_device) => {
                scan_log(app, id, ScanLogPhase::Found, found_device.name.clone(), elapsed_ms)
            }
            None => scan_log(app, id, ScanLogPhase::Timeout, "", elapsed_ms),
        }
        if let Some(device) = device {
            state.ping_stats.answered(device.id);
            found.push(device);
        }

        ids_scanned = step + 1;
        let scanned = step as i32 + 1;
        let _ = app.emit(
            DEVICE_SCAN_PROGRESS,
            ScanProgressPayload {
                scanned,
                total,
                progress: (f64::from(scanned) / f64::from(total)) * 100.0,
            },
        );
        crate::lan_web::progress(state, "scan", scanned, total);
    }

    tracing::info!(
        target: "acc::comm",
        start,
        end,
        scanned = ids_scanned,
        found = found.len(),
        cancelled,
        ms = elapsed_ms_of(scan_started),
        "scan finished"
    );

    // 스캔이 끝났으면 포트를 바로 놓아 준다 — 바로 아래 `ensure_status_polling` 이 띄우는
    // 상태 폴링 루프의 첫 틱이 이 커맨드가 반환될 때까지 기다리지 않도록.
    drop(service);
    drop(scan_run);

    // `ApplyDeviceNames`, run on the found list before `ReplaceDashboardDevices` passes it on —
    // a backend object mapping overrides whatever name the scan itself produced.
    {
        let backend_settings = state
            .backend_settings
            .lock()
            .expect("backend settings mutex poisoned");
        apply_backend_names(
            &mut found,
            &backend_settings.device_object_mappings,
            &backend_settings.server_objects,
        );
    }

    let previous = state.device_roster.snapshot();
    carry_motion_data_counts(&mut found, &previous);
    let devices: Vec<DeviceDto> = found.iter().map(|d| device_dto(state, d)).collect();
    if cancelled {
        // Part of the range only: keep the previous roster and its polling as they are.
        return Ok(DeviceScanResultDto {
            devices,
            cancelled: true,
        });
    }

    // `ReplaceDashboardDevices` -> `_backendDashboardSyncService.ReplaceDevices(Devices)` +
    // `EnsureStatusPolling` (Phase 15): the Phase 10 dashboard sync loop uploads this list, and
    // the device-status polling loop (re)starts against it.
    // Saved devices that did not answer are rostered too, so polling notices when they are
    // switched on. The reply's `devices` stays found-only: the dashboard's missing-device compare
    // depends on that.
    let mut roster = match saved_devices::load(&state.saved_devices_file) {
        Ok(Some(list)) => saved_devices::with_missing_saved(found, &list.devices, start..=end),
        Ok(None) => found,
        Err(error) => {
            tracing::warn!(%error, "scan: saved device list not read, rostering found devices only");
            found
        }
    };
    carry_motion_data_counts(&mut roster, &previous);
    state.device_roster.replace(roster);
    crate::lan_web::roster_changed(state);
    crate::polling::ensure_status_polling(app);
    crate::commands::date_override::request_reconcile(state);

    Ok(DeviceScanResultDto {
        devices,
        cancelled: false,
    })
}

/// The board on a direct cable, found by one PING to `BROADCAST_ID`. `None` over radio, where
/// nothing is sent, and when the board does not answer.
pub(crate) async fn discover_cabled_board(
    service: &mut SerialService<AnyLink, AppClock>,
) -> Result<Option<CoreDevice>, SerialError> {
    if !service.xbee().link().is_direct() {
        return Ok(None);
    }
    service.scoped(CommScope::Scan).discover_device().await
}

/// Milliseconds since `since`, for the log lines.
fn elapsed_ms_of(since: Instant) -> u64 {
    u64::try_from(since.elapsed().as_millis()).unwrap_or(u64::MAX)
}

/// Asks the running `device_scan` to stop before its next ping, and reports whether one was
/// running. Touches only `AppState::scan_cancel` — never `live_serial`, which the scan holds for
/// its whole run — and cannot fail: `false` (nothing running) is a normal answer, since the scan
/// may have finished between the last progress event and the click.
#[tauri::command]
pub fn device_scan_cancel(state: State<AppState>) -> bool {
    oplog::track_sync(
        &state,
        OpActor::Desktop,
        || device_scan_cancel_inner(state.clone()),
        |_| OpEntry::bare(OpAction::ScanCancel, &[]),
    )
}

/// [`device_scan_cancel`]'s body, without the history entry.
fn device_scan_cancel_inner(state: State<AppState>) -> bool {
    state.scan_cancel.request_cancel()
}

/// `LoadMotorsForDeviceAsync` — GET_MOTORS as a full motor-state snapshot for the Overview tab's
/// grid, loaded once when the device is selected (and again on "Refresh").
#[tauri::command]
pub async fn device_get_motors(
    state: State<'_, AppState>,
    device_id: i32,
) -> Result<Vec<MotorDto>, String> {
    motors(&state, device_id).await
}

/// [`device_get_motors`]'s body, shared with the LAN web's 점검.
pub(crate) async fn motors(state: &AppState, device_id: i32) -> Result<Vec<MotorDto>, String> {
    let device_id = unicast_target(device_id)?;
    let mut service = live_service(state).await?;

    let motors = service
        .get_motors(device_id)
        .await
        .map_err(|err| note_link_error(state, &mut service, &err))?;

    Ok(motors.iter().map(MotorDto::from).collect())
}

/// `RefreshMotorStateForDeviceAsync` — GET_MOTOR_STATE, merged onto the `motors` snapshot the
/// caller already holds (as `MotorStateMerger.Apply(device.Motors, patches)` merges onto the
/// view model's own `Motors` collection). The motor polling loop calls this every tick.
#[tauri::command]
pub async fn device_get_motor_state(
    state: State<'_, AppState>,
    device_id: i32,
    motors: Vec<MotorDto>,
) -> Result<Vec<MotorDto>, String> {
    let device_id = unicast_target(device_id)?;
    let mut service = live_service(&state).await?;

    let mut current: Vec<CoreMotorState> = motors.iter().map(CoreMotorState::from).collect();
    let patches = service
        .get_motor_state(device_id)
        .await
        .map_err(|err| note_link_error(&state, &mut service, &err))?;
    motors::apply_patches(&mut current, &patches);

    Ok(current.iter().map(MotorDto::from).collect())
}

/// `CMD_GET_VERSION` (`0x07`) — the device's firmware version, the version of the communication
/// library it runs, and whether it is a real board or a virtual device.
///
/// Built, sent and parsed here with `acc_protocol`'s encoder/decoder over
/// `SerialService::send_binary_query`, the same shape `commands/ops.rs` uses for
/// GET_OPERATE_TIME — no dedicated `acc_xbee::SerialService` method, and no retry policy of its
/// own: this is one ordinary query with the ordinary response timeout. A board without the opcode
/// refuses it, and the correlator hands that refusal to this waiter (`acc_xbee::correlation`), so
/// it arrives instead of a timeout.
#[tauri::command]
pub async fn device_get_version(
    state: State<'_, AppState>,
    device_id: i32,
) -> Result<DeviceVersionDto, String> {
    version(&state, device_id).await
}

/// [`device_get_version`]'s body, shared with the LAN web's 점검.
pub(crate) async fn version(state: &AppState, device_id: i32) -> Result<DeviceVersionDto, String> {
    let device_id = unicast_target(device_id)?;
    let mut service = live_service(state).await?;

    let packet = encode_get_version(HOST_ID, device_id);
    let outcome = service
        .send_binary_query(device_id, BinaryCommand::GetVersion, &packet)
        .await
        .map_err(|err| note_link_error(state, &mut service, &err))
        .and_then(|response| firmware::try_ok_payload(response.as_deref()))
        .and_then(|payload| {
            parse_get_version_response(&payload).map_err(|err| err.to_string())
        });

    Ok(match outcome {
        Ok(version) => DeviceVersionDto {
            firmware_version: Some(version.firmware.to_string()),
            protocol_version: Some(version.protocol.to_string()),
            device_kind: Some(version.device_kind.as_u8()),
            error: None,
        },
        Err(message) => DeviceVersionDto {
            firmware_version: None,
            protocol_version: None,
            device_kind: None,
            error: Some(message),
        },
    })
}

/// `PlayMotionAsync`/`StopMotionAsync`/`PauseMotionAsync`/`RepeatPlayMotionAsync`/
/// `SeekMotionAsync` — fire MOTION_CTRL, then re-ping so the caller gets the resulting state in
/// one round trip instead of the two separate calls the view model makes.
#[tauri::command]
pub async fn device_motion_ctrl(
    state: State<'_, AppState>,
    device_id: i32,
    action: String,
    time_seconds: Option<f64>,
) -> Result<Option<DeviceDto>, String> {
    // A dropped command (전체 정지 is running, or a newer one came in) answers the current state.
    let current = || {
        state.device_roster.snapshot().iter().find(|d| d.id == device_id).map(|d| device_dto(&state, d))
    };
    let Ok((number, queue)) = state.lan_commands.enqueue(device_id, &Actor::Pc, action == "Stop")
    else {
        return Ok(current());
    };
    let _turn = queue.lock().await;
    if state.lan_commands.still_latest(device_id, number).is_err() {
        return Ok(current());
    }
    // The history entry is made here, around the one call that touches the device: a command that
    // was dropped above did nothing and is not an operation.
    let result = oplog::track(
        &state,
        OpActor::Desktop,
        async {
            motion_control(&state, device_id, &action, time_seconds)
                .await
                .map(|(_, device)| device)
        },
        |r| {
            oplog::motion_entry(&action, &oplog::target(device_id))
                .map(|entry| entry.outcome(oplog::plain(r)))
        },
    )
    .await;
    let web_action = match action.as_str() {
        "Play" => "play",
        "Pause" => "pause",
        "Stop" => "stop",
        "RepeatPlay" => "repeat",
        "Seek" => "seek",
        _ => "",
    };
    if let Some(action) = MotionAction::parse(web_action, time_seconds) {
        if result.is_ok() {
            if let Some(loser) = state.lan_commands.ran(device_id, &Actor::Pc) {
                let _ = state.lan_events.send(HostEvent::Superseded {
                    actor: Actor::Pc, device_id, action, loser: loser.session_key().to_owned(),
                });
            }
        }
        let _ = state.lan_events.send(HostEvent::Pc(PcCommand::Motion {
            device_id, action, ok: result.is_ok(),
        }));
    }
    result
}

/// Answers whether MOTION_CTRL was delivered, and the re-pinged device if it replied.
pub(crate) async fn motion_control(
    state: &AppState,
    device_id: i32,
    action: &str,
    time_seconds: Option<f64>,
) -> Result<(bool, Option<DeviceDto>), String> {
    let device_id = unicast_target(device_id)?;
    let action = parse_motion_action(action)?;
    if action == BinaryMotionAction::Stop {
        // "전체 정지" is one Stop per device. Ahead of the port lock, so the date-override worker
        // lets go after the command it has on the wire.
        state.date_overrides.hold();
    }
    let _urgent = state.urgent.begin();
    let mut service = live_service(state).await?;

    let delivered = service
        .motion_ctrl(device_id, action, time_seconds)
        .await
        .map_err(|err| note_link_error(state, &mut service, &err))?;

    let pinged = service
        .scoped(CommScope::Reping)
        .ping_device(device_id)
        .await;
    let device = pinged.map_err(|err| note_link_error(state, &mut service, &err))?;

    Ok((delivered, device.map(|device| apply_ping_reply(state, device))))
}

/// 전체 정지's first half for one device: the Stop alone, under a borrow of its own. Answers whether
/// it was delivered.
pub(crate) async fn send_stop(state: &AppState, device_id: i32) -> Result<bool, String> {
    let device_id = unicast_target(device_id)?;
    state.date_overrides.hold();
    let mut service = live_service(state).await?;

    service
        .motion_ctrl(device_id, BinaryMotionAction::Stop, None)
        .await
        .map_err(|err| note_link_error(state, &mut service, &err))
}

/// 전체 정지's second half for one device: what it reports after its Stop.
pub(crate) async fn check_stopped(
    state: &AppState,
    device_id: i32,
) -> Result<Option<DeviceDto>, String> {
    let device_id = unicast_target(device_id)?;
    // So the date-override worker's minute runs from the end of 전체 정지, not from its last Stop.
    state.date_overrides.hold();
    let mut service = live_service(state).await?;

    let pinged = service
        .scoped(CommScope::Reping)
        .ping_device(device_id)
        .await;
    let device = pinged.map_err(|err| note_link_error(state, &mut service, &err))?;

    Ok(device.map(|device| apply_ping_reply(state, device)))
}

/// Applies a command's re-ping reply: PING statistics, the roster, the phones, and the
/// date-override worker when the device has just come back.
pub(crate) fn apply_ping_reply(state: &AppState, device: acc_core::Device) -> DeviceDto {
    state.ping_stats.answered(device.id);
    let mut came_online = false;
    state.device_roster.update(device.id, |slot| {
        came_online = !slot.is_connected && device.is_connected;
        slot.apply_status_from(&device);
    });
    if came_online {
        if let Ok(id) = acc_protocol::parse_unicast_device_id(device.id) {
            crate::commands::date_override::note_device_online(state, id);
        }
    }
    let merged = state.device_roster.snapshot().into_iter()
        .find(|d| d.id == device.id).unwrap_or(device);
    let dto = device_dto(state, &merged);
    crate::lan_web::device_changed(state, dto.clone());
    dto
}

/// `MoveMotorAsync` — MOVE, fire-and-forget like `SendBinaryCommandAsync`: no response to wait
/// for, and no re-ping, since the motor-status polling loop (Phase 15) picks up the result.
#[tauri::command]
pub async fn device_move_motor(
    state: State<'_, AppState>,
    device_id: i32,
    motor_id: i32,
    position: f64,
) -> Result<(), String> {
    oplog::track(
        &state,
        OpActor::Desktop,
        device_move_motor_inner(state.clone(), device_id, motor_id, position),
        |r| OpEntry::motor_move(oplog::byte(device_id), oplog::byte(motor_id), position).outcome(oplog::plain(r)),
    )
    .await
}

/// [`device_move_motor`]'s body, without the history entry.
async fn device_move_motor_inner(
    state: State<'_, AppState>,
    device_id: i32,
    motor_id: i32,
    position: f64,
) -> Result<(), String> {
    let device_id = unicast_target(device_id)?;
    let mut service = live_service(&state).await?;

    let motor_id = motor_id.clamp(0, i32::from(u8::MAX)) as u8;
    let packet = encode_move(HOST_ID, device_id, motor_id, position);

    service
        .send_binary_command(device_id, &packet)
        .await
        .map(|_| ())
        .map_err(|err| note_link_error(&state, &mut service, &err))
}

/// `BinaryMotionAction`'s names as the frontend sends them — PascalCase strings, matching
/// `motion_state_str`/`card_status_str` elsewhere in this file.
fn parse_motion_action(action: &str) -> Result<BinaryMotionAction, String> {
    match action {
        "Play" => Ok(BinaryMotionAction::Play),
        "Stop" => Ok(BinaryMotionAction::Stop),
        "Pause" => Ok(BinaryMotionAction::Pause),
        "Seek" => Ok(BinaryMotionAction::Seek),
        "RepeatPlay" => Ok(BinaryMotionAction::RepeatPlay),
        other => Err(format!("Unknown motion action: {other}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use acc_core::settings::BackendServerObjectMappingSource;

    /// The only part of `ScanLogPayload` the frontend depends on — `scanLogFormat.ts` switches on
    /// this string to pick the log line's i18n key.
    #[test]
    fn scan_log_phase_serializes_lowercase() {
        assert_eq!(
            serde_json::to_string(&ScanLogPhase::Timeout).unwrap(),
            "\"timeout\""
        );
    }

    /// Device 1 in the roster, known by name and not yet connected.
    fn named_roster(state: &AppState) {
        state.device_roster.replace(vec![CoreDevice {
            name: "Head".to_owned(),
            ..CoreDevice::new(1)
        }]);
    }

    #[test]
    fn adopting_a_known_device_keeps_its_name_and_motors() {
        let dir = tempfile::tempdir().unwrap();
        let state = AppState::new(dir.path().into());
        let motors = vec![CoreMotorState {
            id: 7,
            ..CoreMotorState::default()
        }];
        state.device_roster.replace(vec![CoreDevice {
            name: "Head".to_owned(),
            motors: motors.clone(),
            ..CoreDevice::new(1)
        }]);

        let dto = adopt_reply(
            &state,
            CoreDevice {
                is_connected: true,
                ..CoreDevice::new(1)
            },
        );

        assert_eq!((dto.name.as_str(), dto.motor_count), ("Head", 1));
        assert!(dto.is_connected);
        let roster = state.device_roster.snapshot();
        assert_eq!(roster.len(), 1);
        assert_eq!(roster[0].name, "Head");
        assert_eq!(roster[0].motors, motors);
        assert!(roster[0].is_connected);
    }

    #[test]
    fn adopting_a_new_mapped_device_applies_its_object_name() {
        let dir = tempfile::tempdir().unwrap();
        let state = AppState::new(dir.path().into());
        {
            let mut settings = state.backend_settings.lock().unwrap();
            settings
                .device_object_mappings
                .insert(2, "obj-1".to_owned());
            settings.server_objects = vec![BackendServerObjectMappingSource::new(
                "obj-1",
                Some("Left Arm".to_owned()),
            )];
        }

        assert_eq!(adopt_reply(&state, CoreDevice::new(2)).name, "Left Arm");
        // No mapping: the reply's own (empty) name stays, as after a scan.
        assert_eq!(adopt_reply(&state, CoreDevice::new(3)).name, "");

        let names: Vec<String> = state
            .device_roster
            .snapshot()
            .into_iter()
            .map(|d| d.name)
            .collect();
        assert_eq!(names, ["Left Arm", ""]);
    }

    #[tokio::test]
    async fn a_manual_ping_updates_the_roster_and_the_phones() {
        let dir = tempfile::tempdir().unwrap();
        let state = AppState::new(dir.path().into());
        state.serial.lock().unwrap().virtual_mode = true;
        named_roster(&state);
        let mut events = state.lan_events.subscribe();

        let reply = ping(&state, 1).await.unwrap().unwrap();
        assert_eq!(reply.name, "Head");
        assert!(state.device_roster.snapshot()[0].is_connected);
        assert!(matches!(events.try_recv(), Ok(HostEvent::Device(_))));

        // An id outside the roster is answered, but not adopted or broadcast.
        assert!(ping(&state, 2).await.unwrap().is_some());
        assert_eq!(state.device_roster.len(), 1);
        assert!(events.try_recv().is_err());
    }

    #[tokio::test]
    async fn an_unanswered_manual_ping_leaves_the_roster_alone() {
        let dir = tempfile::tempdir().unwrap();
        let state = AppState::new(dir.path().into());
        // A real-mode service on the link that reads nothing: a device that stays silent.
        let silent = SerialService::new(
            SerialConfig {
                virtual_mode: false,
                response_timeout_ms: response_timeout_ms(&state.settings),
            },
            AnyLink::Virtual,
            AppClock::new(),
            ping_time_source(&state),
        );
        state
            .live_serial
            .lock()
            .await
            .connect_with(|| Ok(silent))
            .unwrap();
        state.device_roster.replace(vec![CoreDevice {
            is_connected: true,
            ..CoreDevice::new(1)
        }]);
        let mut events = state.lan_events.subscribe();

        assert!(ping(&state, 1).await.unwrap().is_none());
        assert!(state.device_roster.snapshot()[0].is_connected);
        assert!(events.try_recv().is_err());
    }
}
