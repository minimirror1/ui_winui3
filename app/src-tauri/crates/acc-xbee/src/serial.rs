//! `Infrastructure/SerialService.cs` — the binary-protocol service the application layer calls.
//!
//! Every method branches on virtual mode first: with it on, requests go to an in-process
//! [`VirtualDeviceManager`] and come straight back; with it off, they are broadcast through
//! [`XBeeService`] and the matching response is awaited under the
//! [`DeviceCommandGate`] with the [`SlidingDeadline`] that fragment traffic pushes back. Only the
//! motion file writes go to the device's own radio first, once its address is known
//! ([`prefers_unicast`]).
//!
//! Two shapes differ from the C#:
//!
//! * **The critical section is synchronous.** C# fills a `TaskCompletionSource` from a
//!   background read thread; here the response arrives by pumping the port, so the gate is taken
//!   asynchronously and the wait that follows blocks. Each method therefore runs that section
//!   through [`run_blocking`], which keeps it off a Tokio async worker, so callers can `.await`
//!   a `SerialService` from an ordinary async task.
//! * **Settings are a struct, not a service.** Only two of `ISettingsService`'s fields reach this
//!   file, and the PING time payload — which needs the timezone catalog and the SNTP-corrected
//!   clock on top of two more settings fields — is injected as a [`PingTimeSource`] instead. See
//!   `README.md`.

use std::sync::Arc;
use std::time::Instant;

use acc_core::status;
use acc_core::traffic::{TrafficDirection, TrafficTap};
use acc_core::{Device, VirtualDeviceManager};
use acc_protocol::compliance::ProbeOutcome;
use acc_protocol::deserializer::{
    parse_error_response, parse_get_motors_response, parse_motor_state_response,
    parse_unsupported_response, try_parse_pong_response, try_parse_response_header,
};
use acc_protocol::firmware::try_ok_payload;
use acc_protocol::motors::{apply_patches, MotorState, MotorStatePatch};
use acc_protocol::serializer::{
    encode_error_clear, encode_get_files, encode_get_motor_state, encode_get_motors,
    encode_motion_ctrl, encode_ping, encode_ping_with_time, encode_power_ctrl,
    encode_reboot,
};
use acc_protocol::{
    parse_unicast_device_id, BinaryCommand, BinaryErrorCode, BinaryMotionAction,
    BinaryPowerAction, PingTimePayload, ResponseStatus, BROADCAST_ID, HOST_ID,
    RESPONSE_HEADER_SIZE,
};

use crate::blocking::run_blocking;
use crate::clock::Clock;
use crate::comm_log::{
    emit_exchange, emit_unsupported, is_file_chunk_family, CommScope, Outcome,
};
use crate::correlation::{
    command_from_packet, done_timeout_ms, prefers_unicast, session_timeout_ms, ResponseKey,
    SlidingDeadline,
};
use crate::error::SerialError;
use crate::frame::BROADCAST_ADDRESS_64;
use crate::gate::DeviceCommandGate;
use crate::port::SerialLink;
use crate::progress::ProgressObserver;
use crate::push_profile::ExchangeTuning;
use crate::service::{Reply, ServiceEvent, XBeeService};
use crate::ResponseCorrelator;

/// `ISettingsService.ResponseTimeoutSeconds`'s default of 2.0 s, in milliseconds.
pub const DEFAULT_RESPONSE_TIMEOUT_MS: u64 = 2_000;

/// `await Task.Delay(20)` before the virtual device answers a query, so the UI sees the same
/// "a round trip takes a moment" behaviour it does on a real radio.
pub const VIRTUAL_RESPONSE_DELAY_MS: u64 = 20;

/// How a device answered CMD_REBOOT ([`SerialService::reboot_mcu`]).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RebootReply {
    /// ACK: the device resets next. It says nothing about the device coming back.
    Accepted,
    /// Nothing came back. The device may or may not have rebooted.
    NoResponse,
    /// The device does not implement the command; carries the sentence to show.
    Unsupported(String),
    /// The device refused it, or the target is not a single device; carries the reason.
    Refused(String),
}

/// Whether an error response says the device does not know the command: `CMD_UNSUPPORTED`, or
/// `ERR_UNKNOWN_CMD` from firmware older than it.
#[must_use]
pub fn refuses_opcode(response: &[u8]) -> bool {
    parse_unsupported_response(response).is_some()
        || response.get(RESPONSE_HEADER_SIZE..).is_some_and(|payload| {
            parse_error_response(payload).0 == BinaryErrorCode::UnknownCmd.as_u8()
        })
}

/// The `ISettingsService` fields `SerialService` actually reads.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SerialConfig {
    /// `IsVirtualModeEnabled` — answer from [`VirtualDeviceManager`] instead of the radio.
    pub virtual_mode: bool,
    /// `ResponseTimeoutSeconds`, in milliseconds. This is the window the sliding deadline
    /// restarts on every fragment, not a cap on the whole exchange; the wait's hard cap is
    /// derived from it (see `await_response`).
    pub response_timeout_ms: u64,
}

impl Default for SerialConfig {
    fn default() -> Self {
        Self {
            virtual_mode: false,
            response_timeout_ms: DEFAULT_RESPONSE_TIMEOUT_MS,
        }
    }
}

/// Supplies PING's optional 12-byte local-time payload.
///
/// C# builds it from the settings' country code and IANA timezone against the SNTP-corrected
/// clock (`PingTimePayloadFactory.Create`). Both halves live in `acc-core`
/// (`timezone::create_ping_time_payload`, `time_sync::NetworkTimeService`), but they read app
/// state this crate has no handle on, so the payload is injected the way `acc-core` injects its
/// own clock — the app layer supplies the real closure (`commands::device::ping_time_source`),
/// and a test supplies a fixed one. `None` sends a payload-less PING.
pub type PingTimeSource = Box<dyn Fn() -> Option<PingTimePayload> + Send + Sync>;

/// `SerialService.ReceivedBinaryResponse`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ReceivedResponse {
    /// The whole response frame, header included.
    pub data: Vec<u8>,
    /// 64-bit address that answered; 0 in virtual mode, as in C#.
    pub source_address: u64,
}

/// The binary-protocol service (`SerialService`).
pub struct SerialService<L: SerialLink, C: Clock> {
    config: SerialConfig,
    tuning: ExchangeTuning,
    xbee: XBeeService<L, C>,
    clock: C,
    virtual_devices: VirtualDeviceManager,
    /// `DeviceCommandGate` — shared rather than owned, because C# registers `ISerialService` as
    /// a singleton while the Tauri layer builds a fresh service per command. One
    /// `Arc<DeviceCommandGate>` handed to every such service is what makes "one command in
    /// flight per device" hold across them; see [`SerialService::with_shared_gate`].
    gate: Arc<DeviceCommandGate>,
    correlator: ResponseCorrelator,
    ping_time: PingTimeSource,
    virtual_connected: bool,
    /// See [`SerialService::last_reply_at`].
    last_reply: Option<Instant>,
    /// `ISerialTrafficTap` — `None` when the caller has not wired one up, the way a unit test
    /// builds a service with nothing recording. Every outbound/inbound protocol frame is fed
    /// through it when present; see [`SerialService::with_traffic_tap`].
    traffic_tap: Option<Arc<TrafficTap>>,
    /// Who is asking, for the communication log (`acc::comm`): it decides how loudly a failed
    /// PING is reported. `Manual` unless a caller says otherwise; see [`SerialService::scoped`].
    scope: CommScope,
}

/// RAII handle from [`SerialService::scoped`]: derefs to the service, and puts the previous
/// [`CommScope`] back when dropped.
///
/// The Tauri layer keeps one long-lived service behind a lock and lends it to every command and
/// both polling loops, so a scope set for one caller must not leak to the next. Holding the guard
/// is what keeps that true — the service cannot be used except through it until it is dropped.
pub struct ScopeGuard<'a, L: SerialLink, C: Clock> {
    service: &'a mut SerialService<L, C>,
    previous: CommScope,
}

impl<L: SerialLink, C: Clock> std::ops::Deref for ScopeGuard<'_, L, C> {
    type Target = SerialService<L, C>;

    fn deref(&self) -> &Self::Target {
        self.service
    }
}

impl<L: SerialLink, C: Clock> std::ops::DerefMut for ScopeGuard<'_, L, C> {
    fn deref_mut(&mut self) -> &mut Self::Target {
        self.service
    }
}

impl<L: SerialLink, C: Clock> Drop for ScopeGuard<'_, L, C> {
    fn drop(&mut self) {
        self.service.scope = self.previous;
    }
}

impl<L: SerialLink, C: Clock + Clone> SerialService<L, C> {
    /// Build the service over an open link.
    ///
    /// The clock is cloned so the service and the [`XBeeService`] it owns measure the same
    /// timeline — the sliding response deadline and the fragment session ages have to agree.
    pub fn new(config: SerialConfig, link: L, clock: C, ping_time: PingTimeSource) -> Self {
        let xbee = XBeeService::new(link, clock.clone());
        Self {
            config,
            tuning: ExchangeTuning::default(),
            xbee,
            clock,
            virtual_devices: VirtualDeviceManager::new(),
            gate: Arc::new(DeviceCommandGate::new()),
            correlator: ResponseCorrelator::new(),
            ping_time,
            virtual_connected: false,
            last_reply: None,
            traffic_tap: None,
            scope: CommScope::Manual,
        }
    }

    /// Starts the service in another communication-log scope. For a service built for one
    /// purpose; to change the scope for a while, use [`SerialService::scoped`].
    #[must_use]
    pub fn with_scope(mut self, scope: CommScope) -> Self {
        self.scope = scope;
        self
    }

    /// The scope frames are logged under right now.
    #[must_use]
    pub fn scope(&self) -> CommScope {
        self.scope
    }

    /// Runs the following calls under `scope` until the guard is dropped, then restores the
    /// previous one. Use it for the scan loop (`Scan`), the re-ping after a command (`Reping`)
    /// and the pollers (`StatusPoll`, `MotorPoll`); everything else is `Manual`.
    #[must_use = "the scope is restored as soon as the guard is dropped"]
    pub fn scoped(&mut self, scope: CommScope) -> ScopeGuard<'_, L, C> {
        let previous = std::mem::replace(&mut self.scope, scope);
        ScopeGuard {
            service: self,
            previous,
        }
    }

    /// One `acc::comm` line for an exchange that started at `started_ms`.
    fn log_exchange(
        &self,
        device_id: u8,
        cmd: u8,
        outcome: Outcome,
        started_ms: u64,
        error: Option<&str>,
    ) {
        let ms = self.clock.now_ms().saturating_sub(started_ms);
        emit_exchange(device_id, cmd, outcome, self.scope, ms, error);
    }

    /// The line for a request that was never sent because nothing is connected.
    fn log_not_connected(&self, device_id: u8, cmd: u8) {
        emit_exchange(device_id, cmd, Outcome::NotConnected, self.scope, 0, None);
    }

    /// `_settingsService.ResponseTimeoutSeconds`, pushed in rather than read live.
    ///
    /// C# reads `ISettingsService.ResponseTimeoutSeconds` fresh on every `SendBinaryQueryAsync`
    /// (`SerialService.cs:163`); here one service is built per *connection*, not per command
    /// (Phase 27), so there is nothing to read live from. The app layer calls this before every
    /// command instead (`commands::device::live_service`), which gets the same effect: a change
    /// on the Settings page takes hold on the very next query.
    pub fn set_response_timeout_ms(&mut self, response_timeout_ms: u64) {
        self.config.response_timeout_ms = response_timeout_ms;
    }

    /// Makes every following exchange more patient, until the next call. A motion push sets its
    /// [`PushProfile`](crate::PushProfile)'s for itself; like the response timeout, the app layer
    /// puts the default back on every borrow, so it cannot outlive the push.
    pub fn set_exchange_tuning(&mut self, tuning: ExchangeTuning) {
        self.tuning = tuning;
        self.xbee
            .set_min_fragment_spacing_ms(tuning.min_fragment_spacing_ms);
    }

    /// Attaches the shared serial-traffic tap (`AppState.traffic.serial`) so this service's
    /// protocol I/O feeds the same monitor the diagnostics IPC drains, instead of only the demo
    /// generator. Optional and chainable off [`SerialService::new`]; a service built without it
    /// records nothing, matching every existing call site.
    #[must_use]
    pub fn with_traffic_tap(mut self, tap: Arc<TrafficTap>) -> Self {
        self.traffic_tap = Some(tap);
        self
    }

    /// Attaches the shared raw-COM-bytes tap (`AppState.traffic.comraw`) so this service's
    /// underlying XBee transport feeds the ComRaw monitor with the escaped API Mode 2 wire
    /// bytes — distinct from [`SerialService::with_traffic_tap`]'s decoded protocol packets.
    /// Optional and chainable off [`SerialService::new`]; forwards into the owned
    /// [`XBeeService`], see [`XBeeService::with_comraw_tap`].
    #[must_use]
    pub fn with_comraw_tap(mut self, tap: Arc<TrafficTap>) -> Self {
        self.xbee = self.xbee.with_comraw_tap(tap);
        self
    }

    /// Has `observer` told how far each long exchange over the link has got; see
    /// [`crate::progress`]. Optional and chainable off [`SerialService::new`].
    #[must_use]
    pub fn with_progress_observer(mut self, observer: ProgressObserver) -> Self {
        self.xbee.progress.set_observer(observer);
        self
    }

    /// Whether a query is worth a progress report: one somebody asked for, not a poll, and not a
    /// chunk of a motion transfer, which reports the whole file's progress itself.
    fn reports_progress(&self, cmd: u8) -> bool {
        matches!(self.scope, CommScope::Manual | CommScope::Verify)
            && !is_file_chunk_family(BinaryCommand::from_u8(cmd))
    }

    /// Replaces this service's private [`DeviceCommandGate`] with a shared one, so every service
    /// built from the same gate serialises commands per device id between them — the exclusion
    /// C#'s singleton `SerialService` gets for free, which a per-call service otherwise loses.
    ///
    /// Optional and chainable off [`SerialService::new`]; a service built without it gets its own
    /// empty gate, which only serialises its own calls (Phase 25).
    #[must_use]
    pub fn with_shared_gate(mut self, gate: Arc<DeviceCommandGate>) -> Self {
        self.gate = gate;
        self
    }

    /// `_trafficTap.RecordTxBytes(packet)`.
    fn record_tx(&self, packet: &[u8]) {
        if let Some(tap) = &self.traffic_tap {
            tap.record_bytes(TrafficDirection::Tx, packet);
        }
    }

    /// `_trafficTap.RecordRxBytes(data)`.
    fn record_rx(&self, data: &[u8]) {
        if let Some(tap) = &self.traffic_tap {
            tap.record_bytes(TrafficDirection::Rx, data);
        }
    }

    /// `IsConnected` — the virtual flag in virtual mode, the radio otherwise.
    #[must_use]
    pub fn is_connected(&self) -> bool {
        if self.config.virtual_mode {
            self.virtual_connected
        } else {
            self.xbee.is_connected()
        }
    }

    /// `ConnectAsync`. Opening the port happens when the [`SerialLink`] is built, so what is
    /// left is the virtual flag or the radio's `ClearBuffers` + `ResetParser` + `SH`/`SL` read.
    pub fn connect(&mut self) -> Result<(), SerialError> {
        if self.config.virtual_mode {
            self.virtual_connected = true;
            return Ok(());
        }

        self.xbee.initialize()?;
        Ok(())
    }

    /// [`XBeeService::local_radio_lost`], for a status sweep begun at `since` that no device
    /// answered. Virtual mode has no radio to ask.
    pub async fn local_radio_lost(&mut self, since: Instant) -> Result<bool, SerialError> {
        if self.config.virtual_mode || !self.is_connected() {
            return Ok(false);
        }
        run_blocking(|| self.xbee.local_radio_lost(since))
    }

    /// `Disconnect`.
    pub fn disconnect(&mut self) {
        self.virtual_connected = false;
        if self.xbee.is_connected() {
            self.xbee.disconnect();
        }
    }

    /// The owned radio service, for its statistics and — in tests — the frames it wrote.
    pub fn xbee(&self) -> &XBeeService<L, C> {
        &self.xbee
    }

    /// Mutable access, so a caller can [`XBeeService::pump`] between commands and pick up
    /// unsolicited messages.
    pub fn xbee_mut(&mut self) -> &mut XBeeService<L, C> {
        &mut self.xbee
    }

    /// The per-device gate, for its
    /// [`tracked_devices`](DeviceCommandGate::tracked_devices) count. Shared with every other
    /// service built from the same [`SerialService::with_shared_gate`] handle.
    pub fn gate(&self) -> &DeviceCommandGate {
        &self.gate
    }

    /// `SendBinaryCommandAsync` — fire a pre-built packet and do not wait for a response.
    ///
    /// `Ok` says whether the frame was delivered: the radio confirmed it (always, in virtual
    /// mode). `false` when it did not, or nothing is connected.
    pub async fn send_binary_command(
        &mut self,
        device_id: u8,
        packet: &[u8],
    ) -> Result<bool, SerialError> {
        if !self.is_connected() {
            self.log_not_connected(device_id, command_from_packet(packet));
            return Ok(false);
        }

        let _permit = self.gate.acquire(device_id).await;
        run_blocking(|| {
            self.record_tx(packet);
            let cmd = command_from_packet(packet);
            let started = self.clock.now_ms();

            if self.config.virtual_mode {
                // C# discards the response the simulator produces, exactly as a broadcast with
                // no listener would.
                self.virtual_devices.process_binary_command(packet);
                self.log_exchange(device_id, cmd, Outcome::Virtual, started, None);
                return Ok(true);
            }

            let sent = self.xbee.send_message(
                packet,
                BROADCAST_ADDRESS_64,
                session_timeout_ms(cmd),
                done_timeout_ms(cmd),
            );
            // The device answers this too; see `ResponseCorrelator::expect_unawaited`.
            self.correlator.expect_unawaited(
                ResponseKey::for_request(device_id, cmd),
                self.clock.now_ms(),
            );
            match &sent {
                Ok(true) => self.log_exchange(device_id, cmd, Outcome::Ok, started, None),
                Ok(false) => {
                    self.log_exchange(device_id, cmd, Outcome::NotDelivered, started, None)
                }
                Err(err) => {
                    let text = err.to_string();
                    self.log_exchange(device_id, cmd, Outcome::PortError, started, Some(&text));
                }
            }
            sent
        })
    }

    /// `SendBinaryQueryAsync(deviceId, cmd, packet)` — send and return the response frame.
    pub async fn send_binary_query(
        &mut self,
        device_id: u8,
        cmd: BinaryCommand,
        packet: &[u8],
    ) -> Result<Option<Vec<u8>>, SerialError> {
        Ok(self
            .send_binary_query_with_source(device_id, cmd, packet)
            .await?
            .map(|response| response.data))
    }

    /// [`SerialService::send_binary_query`] with a say in *which* answer counts.
    ///
    /// The correlator keys on `(device, command)` alone, which is all C# ever had. Once a caller
    /// may re-send the identical frame — the motion stop-and-wait of `docs/link-recovery.md` §3 —
    /// a late answer to the *previous* attempt carries that same key and would be handed to the
    /// query now waiting. `accept` is the caller's chance to recognise one: a frame it rejects is
    /// discarded and the wait continues inside the same response window, instead of being
    /// returned as this query's answer. Accepting everything is exactly
    /// [`SerialService::send_binary_query`].
    ///
    /// Dropping what had already arrived before sending would not do: a stale frame can still
    /// arrive after the send. `accept` may be asked about the same frame more than once.
    pub async fn send_binary_query_accepting(
        &mut self,
        device_id: u8,
        cmd: BinaryCommand,
        packet: &[u8],
        accept: impl Fn(&[u8]) -> bool,
    ) -> Result<Option<Vec<u8>>, SerialError> {
        if !self.is_connected() {
            self.log_not_connected(device_id, cmd.as_u8());
            return Ok(None);
        }

        let _permit = self.gate.acquire(device_id).await;
        Ok(self
            .query_locked_accepting(device_id, cmd, packet, &accept)?
            .map(|response| response.data))
    }

    /// `SendBinaryQueryWithSourceAsync` — the response plus the address it came from.
    pub async fn send_binary_query_with_source(
        &mut self,
        device_id: u8,
        cmd: BinaryCommand,
        packet: &[u8],
    ) -> Result<Option<ReceivedResponse>, SerialError> {
        if !self.is_connected() {
            self.log_not_connected(device_id, cmd.as_u8());
            return Ok(None);
        }

        let _permit = self.gate.acquire(device_id).await;
        self.query_locked(device_id, cmd, packet)
    }

    /// `PingDeviceAsync` — PING one device and project its PONG onto a [`Device`].
    ///
    /// `None` is every C# `return null`: not connected, no response, or a response that is not a
    /// successful PONG. A failed port write is the one case that comes back as `Err` instead —
    /// C#'s blanket `catch (Exception)` folded it into `null`.
    pub async fn ping_device(&mut self, device_id: u8) -> Result<Option<Device>, SerialError> {
        if !self.is_connected() {
            self.log_not_connected(device_id, BinaryCommand::Ping.as_u8());
            return Ok(None);
        }

        let Some(packet) = self.build_request_packet(device_id, BinaryCommand::Ping) else {
            return Ok(None);
        };

        let response = {
            let _permit = self.gate.acquire(device_id).await;
            self.query_locked(device_id, BinaryCommand::Ping, &packet)?
        };

        Ok(response
            .and_then(|response| device_from_pong(device_id, &response, self.config.virtual_mode)))
    }

    /// PINGs `BROADCAST_ID` and returns whichever board answered, under its own id.
    ///
    /// Only for a direct cable, where exactly one board can hear it: over radio every device would
    /// answer at once.
    pub async fn discover_device(&mut self) -> Result<Option<Device>, SerialError> {
        if !self.is_connected() {
            self.log_not_connected(BROADCAST_ID, BinaryCommand::Ping.as_u8());
            return Ok(None);
        }

        let packet = self.build_ping_packet(BROADCAST_ID);
        let response = {
            let _permit = self.gate.acquire(BROADCAST_ID).await;
            self.query_locked(BROADCAST_ID, BinaryCommand::Ping, &packet)?
        };

        Ok(response.and_then(|response| {
            let header = try_parse_response_header(&response.data)?;
            let device_id = parse_unicast_device_id(i32::from(header.src_id)).ok()?;
            device_from_pong(device_id, &response, self.config.virtual_mode)
        }))
    }

    /// When a request was last answered over the link. A direct cable stays open with the board
    /// off, so this, not [`SerialService::is_connected`], says whether the board is there.
    #[must_use]
    pub fn last_reply_at(&self) -> Option<Instant> {
        self.last_reply
    }

    /// `ScanDevicesAsync` — PING `start_id..=end_id` in order and keep whoever answered.
    pub async fn scan_devices(
        &mut self,
        start_id: u8,
        end_id: u8,
    ) -> Result<Vec<Device>, SerialError> {
        let mut found = Vec::new();
        if !self.is_connected() {
            return Ok(found);
        }

        for device_id in start_id..=end_id {
            if let Some(device) = self.ping_device(device_id).await? {
                found.push(device);
            }
        }

        Ok(found)
    }

    /// `LoadMotorsForDeviceAsync`'s query half — GET_MOTORS as a full motor-state snapshot.
    ///
    /// Unlike [`SerialService::get_motor_state`], GET_MOTORS returns every motor's full fields,
    /// so there is nothing to merge onto — a fresh `Vec` is `apply_patches`'d once.
    pub async fn get_motors(&mut self, device_id: u8) -> Result<Vec<MotorState>, SerialError> {
        let patches = self
            .query_motor_patches(device_id, BinaryCommand::GetMotors)
            .await?;
        let mut motors = Vec::new();
        apply_patches(&mut motors, &patches);
        Ok(motors)
    }

    /// `RefreshMotorStateForDeviceAsync`'s query half — GET_MOTOR_STATE as raw patches.
    ///
    /// The response only carries `id`/`position`/`velocity`/`status`, so unlike
    /// [`SerialService::get_motors`] this hands the patches back for the caller to
    /// `apply_patches` onto whatever snapshot it already holds.
    pub async fn get_motor_state(
        &mut self,
        device_id: u8,
    ) -> Result<Vec<MotorStatePatch>, SerialError> {
        self.query_motor_patches(device_id, BinaryCommand::GetMotorState)
            .await
    }

    async fn query_motor_patches(
        &mut self,
        device_id: u8,
        cmd: BinaryCommand,
    ) -> Result<Vec<MotorStatePatch>, SerialError> {
        let Some(packet) = self.build_request_packet(device_id, cmd) else {
            return Ok(Vec::new());
        };

        let response = self.send_binary_query(device_id, cmd, &packet).await?;
        // An empty list would read as "no motors"; the refusal is the answer to report.
        if let Some(refused_cmd) = response.as_deref().and_then(parse_unsupported_response) {
            return Err(SerialError::Unsupported(refused_cmd));
        }
        let Some(payload) = response.and_then(|data| ok_payload(&data, cmd)) else {
            return Ok(Vec::new());
        };

        Ok(match cmd {
            BinaryCommand::GetMotors => parse_get_motors_response(&payload),
            _ => parse_motor_state_response(&payload),
        })
    }

    /// `PlayMotionAsync`/`StopMotionAsync`/`PauseMotionAsync`/`RepeatPlayMotionAsync`/
    /// `SeekMotionAsync` — encode and fire a MOTION_CTRL command. Fire-and-forget like C#: the
    /// caller re-pings for the resulting state rather than parsing a MOTION_CTRL response.
    pub async fn motion_ctrl(
        &mut self,
        device_id: u8,
        action: BinaryMotionAction,
        time_seconds: Option<f64>,
    ) -> Result<bool, SerialError> {
        let packet = encode_motion_ctrl(HOST_ID, device_id, action, time_seconds);
        self.send_binary_command(device_id, &packet).await
    }

    /// `SetPowerOnAsync`/`SetPowerOffAsync` — encode and fire a POWER_CTRL command.
    ///
    /// Fire-and-forget like C#: the caller re-pings for the resulting `PowerStatus` rather than
    /// parsing a POWER_CTRL response. **Whether this may be called at all is not decided here** —
    /// `acc_protocol::relay::RelayUnlockGuard` decides that, before anything reaches this method.
    pub async fn power_ctrl(
        &mut self,
        device_id: u8,
        action: BinaryPowerAction,
    ) -> Result<bool, SerialError> {
        let packet = encode_power_ctrl(HOST_ID, device_id, action);
        self.send_binary_command(device_id, &packet).await
    }

    /// `ClearErrorAsync` — encode and fire an ERROR_CLEAR command (no payload).
    pub async fn error_clear(&mut self, device_id: u8) -> Result<bool, SerialError> {
        let packet = encode_error_clear(HOST_ID, device_id);
        self.send_binary_command(device_id, &packet).await
    }

    /// CMD_REBOOT (`0x08`) — reset the device's MCU. Not `power_ctrl(Reboot)`, which cycles the
    /// power relay. Like that method, whether it may be called is decided by the caller.
    ///
    /// Sent once and never again: when only the ACK was lost, a second request would reset the
    /// board twice. So [`RebootReply::NoResponse`] means "unknown", not "did not reboot".
    pub async fn reboot_mcu(&mut self, device_id: u8) -> Result<RebootReply, SerialError> {
        let packet = match encode_reboot(HOST_ID, device_id) {
            Ok(packet) => packet,
            Err(err) => return Ok(RebootReply::Refused(err.to_string())),
        };
        let response = self
            .send_binary_query_with_source(device_id, BinaryCommand::Reboot, &packet)
            .await?;
        let Some(response) = response else {
            return Ok(RebootReply::NoResponse);
        };

        Ok(match try_ok_payload(Some(&response.data)) {
            Ok(_) => {
                self.xbee.forget_peer(response.source_address);
                RebootReply::Accepted
            }
            Err(detail) if refuses_opcode(&response.data) => RebootReply::Unsupported(detail),
            Err(detail) => RebootReply::Refused(detail),
        })
    }

    /// One exchange for the firmware compliance test, told apart to the end: a reply (any frame,
    /// a `CMD_ERROR` included, whatever the command), silence after delivery, not delivered, or a
    /// port failure. Sent once, never retried.
    ///
    /// Takes the request frame as built, so the opcode may be one nothing defines. Unlike
    /// [`SerialService::send_binary_query`] this does not go through the correlator's
    /// pending set, so normal matching (`PING` never taking a `CMD_ERROR`) is left as it is.
    pub async fn probe(&mut self, device_id: u8, packet: &[u8]) -> ProbeOutcome {
        if !self.is_connected() {
            self.log_not_connected(device_id, command_from_packet(packet));
            return ProbeOutcome::NotConnected;
        }

        let _permit = self.gate.acquire(device_id).await;
        run_blocking(|| {
            let cmd = command_from_packet(packet);
            self.record_tx(packet);
            let started = self.clock.now_ms();
            let outcome = if self.config.virtual_mode {
                self.clock.sleep_ms(VIRTUAL_RESPONSE_DELAY_MS);
                match self.virtual_devices.process_binary_command(packet) {
                    Some(data) => {
                        self.record_rx(&data);
                        ProbeOutcome::Reply(data)
                    }
                    None => ProbeOutcome::NoAnswer,
                }
            } else {
                // Chunks included: no motion transfer reports for these.
                self.xbee.progress.begin(device_id, cmd);
                let outcome = self
                    .probe_link(device_id, cmd, packet)
                    .unwrap_or_else(|err| ProbeOutcome::PortError(err.to_string()));
                // A refusal is an answer too; the test judges it.
                self.xbee
                    .progress
                    .end(matches!(outcome, ProbeOutcome::Reply(_)));
                outcome
            };
            self.log_probe(device_id, cmd, &outcome, started);
            outcome
        })
    }

    /// [`SerialService::probe`] over the port.
    fn probe_link(
        &mut self,
        device_id: u8,
        cmd: u8,
        packet: &[u8],
    ) -> Result<ProbeOutcome, SerialError> {
        self.discard_stale_responses()?;
        let unicast = prefers_unicast(cmd)
            .then(|| self.xbee.unicast_address(device_id))
            .flatten();
        let key = ResponseKey::for_request(device_id, cmd);
        let answers = |data: &[u8]| answers_probe(key, data);
        let delivered = self.xbee.send_request(
            packet,
            unicast.unwrap_or(BROADCAST_ADDRESS_64),
            session_timeout_ms(cmd),
            done_timeout_ms(cmd).max(self.tuning.min_done_timeout_ms),
            Reply {
                opens: &answers,
                answers: &answers,
            },
        )?;
        let reply = if delivered {
            self.await_probe_reply(key)?
        } else {
            None
        };
        if reply.is_none() {
            // As in `exchange_locked`.
            if unicast.is_some() && self.xbee.unicast_address(device_id).is_some() {
                self.xbee.suspect_address(device_id);
            } else {
                self.xbee.broadcast_unanswered(device_id);
            }
        }
        Ok(match reply {
            Some(data) => ProbeOutcome::Reply(data),
            None if delivered => ProbeOutcome::NoAnswer,
            None => ProbeOutcome::NotDelivered,
        })
    }

    /// The wait of [`SerialService::await_response`], for the first frame that answers `key`.
    fn await_probe_reply(&mut self, key: ResponseKey) -> Result<Option<Vec<u8>>, SerialError> {
        let response_timeout_ms = self.response_timeout_ms();
        let mut deadline = SlidingDeadline::with_hard_cap(
            self.clock.now_ms(),
            response_timeout_ms,
            session_timeout_ms(key.cmd).saturating_add(response_timeout_ms),
        );
        while !deadline.is_expired(self.clock.now_ms()) {
            for event in self.xbee.pump()? {
                match event {
                    ServiceEvent::FragmentActivity { .. } => {
                        deadline.on_fragment_activity(self.clock.now_ms());
                        self.xbee
                            .note_reply_progress(&|data: &[u8]| answers_probe(key, data));
                    }
                    ServiceEvent::MessageReceived { data, .. } => {
                        if try_parse_response_header(&data).is_some() {
                            self.record_rx(&data);
                        }
                        // The reply a command sent without waiting is still owed comes first.
                        if self.correlator.settle_unawaited(&data) {
                            continue;
                        }
                        if answers_probe(key, &data) {
                            self.last_reply = Some(Instant::now());
                            return Ok(Some(data));
                        }
                        log_unmatched_refusal(&data);
                    }
                    _ => {}
                }
            }
        }
        Ok(None)
    }

    fn log_probe(&self, device_id: u8, cmd: u8, outcome: &ProbeOutcome, started_ms: u64) {
        let (outcome, error) = match outcome {
            ProbeOutcome::Reply(data) => (response_outcome(data, self.config.virtual_mode), None),
            ProbeOutcome::NoAnswer => (Outcome::NoResponse, None),
            ProbeOutcome::NotDelivered => (Outcome::NotDelivered, None),
            ProbeOutcome::NotConnected => (Outcome::NotConnected, None),
            ProbeOutcome::PortError(error) => (Outcome::PortError, Some(error.as_str())),
        };
        self.log_exchange(device_id, cmd, outcome, started_ms, error);
    }

    /// `BuildRequestPacket` — the four commands that need no caller-supplied payload.
    ///
    /// `None` where C# throws `ArgumentException`: any other command must be encoded by the
    /// caller and passed to [`SerialService::send_binary_query`] or
    /// [`SerialService::send_binary_command`].
    #[must_use]
    pub fn build_request_packet(&self, device_id: u8, cmd: BinaryCommand) -> Option<Vec<u8>> {
        match cmd {
            BinaryCommand::Ping => Some(self.build_ping_packet(device_id)),
            BinaryCommand::GetMotors => Some(encode_get_motors(HOST_ID, device_id)),
            BinaryCommand::GetMotorState => Some(encode_get_motor_state(HOST_ID, device_id)),
            BinaryCommand::GetFiles => Some(encode_get_files(HOST_ID, device_id)),
            _ => None,
        }
    }

    /// `BuildTimedPingRequestPacket`.
    ///
    /// A payload the encoder rejects (only an unusable country code can do that) falls back to a
    /// payload-less PING; C# would throw, and `PingDeviceAsync` catches every exception.
    fn build_ping_packet(&self, device_id: u8) -> Vec<u8> {
        match (self.ping_time)() {
            Some(payload) => encode_ping_with_time(HOST_ID, device_id, &payload)
                .unwrap_or_else(|_| encode_ping(HOST_ID, device_id)),
            None => encode_ping(HOST_ID, device_id),
        }
    }

    /// The body of `SendBinaryQueryWithSourceAsync` that runs with the device's gate held,
    /// accepting whatever answer the correlator matches.
    fn query_locked(
        &mut self,
        device_id: u8,
        cmd: BinaryCommand,
        packet: &[u8],
    ) -> Result<Option<ReceivedResponse>, SerialError> {
        self.query_locked_accepting(device_id, cmd, packet, &|_| true)
    }

    /// [`SerialService::query_locked`] with the caller's acceptance predicate.
    ///
    /// The one place every query's blocking section (fragment pacing, the DONE wait, the
    /// response pump, the virtual device's simulated delay) is handed to [`run_blocking`].
    fn query_locked_accepting(
        &mut self,
        device_id: u8,
        cmd: BinaryCommand,
        packet: &[u8],
        accept: &dyn Fn(&[u8]) -> bool,
    ) -> Result<Option<ReceivedResponse>, SerialError> {
        run_blocking(|| self.exchange_locked(device_id, cmd, packet, accept))
    }

    /// The blocking body of [`SerialService::query_locked_accepting`].
    fn exchange_locked(
        &mut self,
        device_id: u8,
        cmd: BinaryCommand,
        packet: &[u8],
        accept: &dyn Fn(&[u8]) -> bool,
    ) -> Result<Option<ReceivedResponse>, SerialError> {
        if self.config.virtual_mode {
            self.record_tx(packet);
            let started = self.clock.now_ms();
            self.clock.sleep_ms(VIRTUAL_RESPONSE_DELAY_MS);
            let response = self.virtual_devices.process_binary_command(packet);
            if let Some(data) = &response {
                self.record_rx(data);
            }
            let result = Ok(response.map(|data| ReceivedResponse {
                data,
                source_address: 0,
            }));
            self.log_response(device_id, cmd, &result, started);
            return result;
        }

        let unicast = prefers_unicast(cmd.as_u8())
            .then(|| self.xbee.unicast_address(device_id))
            .flatten();
        let dest_address64 = unicast.unwrap_or(BROADCAST_ADDRESS_64);
        if self.reports_progress(cmd.as_u8()) {
            self.xbee.progress.begin(device_id, cmd.as_u8());
        }
        let result = self.exchange_with(dest_address64, device_id, cmd, packet, accept);
        self.xbee.progress.end(matches!(
            &result,
            Ok(Some(response)) if response_outcome(&response.data, false).is_success()
        ));
        let response = result?;
        if response.is_none() {
            // The address may be of a radio the device no longer has. A unicast nobody answers makes
            // the caller's next attempt a broadcast. That broadcast is not sent here: a Stop waits
            // for the port, and gets it between two attempts.
            if unicast.is_some() && self.xbee.unicast_address(device_id).is_some() {
                self.xbee.suspect_address(device_id);
            } else {
                self.xbee.broadcast_unanswered(device_id);
            }
        }
        Ok(response)
    }

    /// Sends one request to `dest_address64` and waits for its response.
    fn exchange_with(
        &mut self,
        dest_address64: u64,
        device_id: u8,
        cmd: BinaryCommand,
        packet: &[u8],
        accept: &dyn Fn(&[u8]) -> bool,
    ) -> Result<Option<ReceivedResponse>, SerialError> {
        self.record_tx(packet);
        let started = self.clock.now_ms();
        let key = ResponseKey::for_request(device_id, cmd.as_u8());
        self.correlator.register(key);

        // `using var sendCts = new CancellationTokenSource(GetSessionTimeoutMs(cmd))`, plus the
        // DONE bound the send gives up on when nothing of it reached the device at all. A response
        // ends the wait as well, matched the way `await_response` will match it.
        let sent = self.discard_stale_responses().and_then(|()| {
            let correlator = &self.correlator;
            let opens = |data: &[u8]| correlator.clone().take_match(data) == Some(key);
            let answers = |data: &[u8]| opens(data) && accept(data);
            self.xbee.send_request(
                packet,
                dest_address64,
                session_timeout_ms(cmd.as_u8()),
                done_timeout_ms(cmd.as_u8()).max(self.tuning.min_done_timeout_ms),
                Reply {
                    opens: &opens,
                    answers: &answers,
                },
            )
        });
        match sent {
            Ok(true) => {}
            Ok(false) => {
                self.correlator.cancel(key);
                self.log_exchange(device_id, cmd.as_u8(), Outcome::NotDelivered, started, None);
                return Ok(None);
            }
            // C# wraps the whole body in `catch { TryRemove(...); return null; }`; the error is
            // kept here because a failed write is worth reporting, not just a missing response.
            Err(err) => {
                self.correlator.cancel(key);
                let text = err.to_string();
                self.log_exchange(
                    device_id,
                    cmd.as_u8(),
                    Outcome::PortError,
                    started,
                    Some(&text),
                );
                return Err(err);
            }
        }

        // `await_response` ends every way a query can end after the send (answer, silence,
        // port error), so its result is the one place the exchange is logged from.
        let result = self.await_response(key, accept);
        self.log_response(device_id, cmd, &result, started);
        result
    }

    /// Drops whatever answered before this request was sent: a late response to an earlier query,
    /// or a fire-and-forget command's. It would otherwise be taken for this request's. The traffic
    /// monitor still records it.
    fn discard_stale_responses(&mut self) -> Result<(), SerialError> {
        for data in self.xbee.discard_stale_messages()? {
            if try_parse_response_header(&data).is_some() {
                self.record_rx(&data);
            }
            log_unmatched_refusal(&data);
            self.correlator.settle_unawaited(&data);
        }
        // Only here, so that what is still expected as a request goes out stays expected however
        // long that request takes.
        let window_ms = self.response_timeout_ms();
        self.correlator
            .forget_unawaited(self.clock.now_ms().saturating_sub(window_ms));
        Ok(())
    }

    /// The response window in force: the configured one, or a push's longer one.
    fn response_timeout_ms(&self) -> u64 {
        self.config
            .response_timeout_ms
            .max(self.tuning.min_response_timeout_ms)
    }

    /// Logs the end of a query from what [`SerialService::exchange_locked`] is about to return.
    fn log_response(
        &self,
        device_id: u8,
        cmd: BinaryCommand,
        result: &Result<Option<ReceivedResponse>, SerialError>,
        started_ms: u64,
    ) {
        let (outcome, error) = match result {
            Ok(Some(response)) => (
                response_outcome(&response.data, self.config.virtual_mode),
                None,
            ),
            Ok(None) => (Outcome::NoResponse, None),
            Err(err) => (Outcome::PortError, Some(err.to_string())),
        };
        self.log_exchange(
            device_id,
            cmd.as_u8(),
            outcome,
            started_ms,
            error.as_deref(),
        );
    }

    /// The `timeoutCts` wait, with `OnFragmentActivity` re-arming it up to a hard deadline.
    ///
    /// `FragmentActivity` carries no sender, so fragments from any radio on the PAN re-arm the
    /// wait, and without a cap it could hold the port for ever. The cap is
    /// `session_timeout_ms(cmd) + response_timeout_ms`: one response timeout for the first
    /// fragment to show up, then the longest a fragment session may take. A response is a single
    /// message and `acc-link` drops an RX session older than `SESSION_TIMEOUT_MS`, so one
    /// reassembly cannot take longer than that. `PING` gets the short session timeout, as its
    /// PONG is a single fragment. Adding the response timeout keeps the cap above any configured
    /// one.
    fn await_response(
        &mut self,
        key: ResponseKey,
        accept: &dyn Fn(&[u8]) -> bool,
    ) -> Result<Option<ReceivedResponse>, SerialError> {
        let response_timeout_ms = self.response_timeout_ms();
        let mut deadline = SlidingDeadline::with_hard_cap(
            self.clock.now_ms(),
            response_timeout_ms,
            session_timeout_ms(key.cmd).saturating_add(response_timeout_ms),
        );

        loop {
            if deadline.is_expired(self.clock.now_ms()) {
                self.correlator.cancel(key);
                return Ok(None);
            }

            for event in self.xbee.pump()? {
                match event {
                    // `_xbeeService.OnFragmentActivity += ResetTimeout` → `CancelAfter(timeout)`.
                    ServiceEvent::FragmentActivity { .. } => {
                        deadline.on_fragment_activity(self.clock.now_ms());
                        let correlator = &self.correlator;
                        self.xbee.note_reply_progress(&|data: &[u8]| {
                            correlator.clone().take_match(data) == Some(key)
                        });
                    }
                    ServiceEvent::MessageReceived {
                        data,
                        source_address,
                    } => {
                        // `HandleBinaryReceived`: parse the header, fold PONG back to PING, and
                        // see whether anything is waiting for it. Only one key can be pending
                        // while the gate is held, so a match is always this call's.
                        //
                        // C# records RX before the pending-response lookup, for every frame whose
                        // header parses — matched or not — so the tap mirrors what
                        // `HandleBinaryReceived` sees, not just this call's own answer.
                        if try_parse_response_header(&data).is_some() {
                            self.record_rx(&data);
                        }
                        let matched = self.correlator.take_match(&data);
                        if matched == Some(key) {
                            if accept(&data) {
                                self.last_reply = Some(Instant::now());
                                return Ok(Some(ReceivedResponse {
                                    data,
                                    source_address,
                                }));
                            }
                            // Not this query's answer after all: `take_match` has already
                            // consumed the waiter, so put it back and keep waiting out the same
                            // window. The frame is dropped, not failed on and not counted as a
                            // response.
                            self.correlator.register(key);
                        } else {
                            log_unmatched_refusal(&data);
                        }
                    }
                    _ => {}
                }
            }
        }
    }
}

/// Whether `data` is the device's answer to the probe `key`: its own reply, a `CMD_UNSUPPORTED`
/// naming its opcode, or a `CMD_ERROR`, which names none.
fn answers_probe(key: ResponseKey, data: &[u8]) -> bool {
    let Some(header) = try_parse_response_header(data) else {
        return false;
    };
    header.src_id == key.device_id
        && match parse_unsupported_response(data) {
            Some(refused_cmd) => refused_cmd == key.cmd,
            None => {
                header.cmd == BinaryCommand::Error.as_u8()
                    || ResponseKey::for_response(&header) == key
            }
        }
}

/// Logs a `CMD_UNSUPPORTED` frame that answered no query — a refused fire-and-forget command, or a
/// refusal that came back after its query gave up. Any other unmatched frame is dropped as before.
fn log_unmatched_refusal(data: &[u8]) {
    if let (Some(header), Some(refused_cmd)) = (
        try_parse_response_header(data),
        parse_unsupported_response(data),
    ) {
        emit_unsupported(header.src_id, refused_cmd);
    }
}

/// How a response frame counts in the communication log: its status byte decides, except that a
/// `CMD_UNSUPPORTED` frame is always [`Outcome::UnsupportedCmd`].
///
/// A header that does not parse cannot happen on the radio path (the correlator matched on it)
/// and would be a bug in the virtual device; it is reported as status `0xFF` rather than as a
/// success.
fn response_outcome(response: &[u8], is_virtual: bool) -> Outcome {
    if parse_unsupported_response(response).is_some() {
        return Outcome::UnsupportedCmd;
    }
    match try_parse_response_header(response) {
        Some(header) if header.status == ResponseStatus::Ok.as_u8() => {
            if is_virtual {
                Outcome::Virtual
            } else {
                Outcome::Ok
            }
        }
        Some(header) => Outcome::ErrorStatus(header.status),
        None => Outcome::ErrorStatus(0xFF),
    }
}

/// `CreateDeviceFromPong`.
fn device_from_pong(
    device_id: u8,
    response: &ReceivedResponse,
    is_virtual: bool,
) -> Option<Device> {
    let header = try_parse_response_header(&response.data)?;
    if header.cmd != BinaryCommand::Pong.as_u8() || header.status != ResponseStatus::Ok.as_u8() {
        return None;
    }

    let end = RESPONSE_HEADER_SIZE.checked_add(usize::from(header.payload_len))?;
    if response.data.len() < end {
        return None;
    }

    let status = try_parse_pong_response(&response.data[RESPONSE_HEADER_SIZE..end])?;
    let mut device = Device::new(i32::from(device_id));
    status::apply(&mut device, &status, response.source_address, is_virtual);
    Some(device)
}

/// `TryGetOkPayload` — the payload of a successful response to `expected`.
///
/// `None` when the frame does not parse, answers a different command, reports an error status,
/// or is shorter than its own declared payload length.
#[must_use]
pub fn ok_payload(response: &[u8], expected: BinaryCommand) -> Option<Vec<u8>> {
    let header = try_parse_response_header(response)?;
    if header.cmd != expected.as_u8() || header.status != ResponseStatus::Ok.as_u8() {
        return None;
    }

    let end = RESPONSE_HEADER_SIZE.checked_add(usize::from(header.payload_len))?;
    if response.len() < end {
        return None;
    }

    Some(response[RESPONSE_HEADER_SIZE..end].to_vec())
}
