//! `Infrastructure/SerialService.cs` — the binary-protocol service the application layer calls.
//!
//! Every method branches on virtual mode first: with it on, requests go to an in-process
//! [`VirtualDeviceManager`] and come straight back; with it off, they are broadcast through
//! [`XBeeService`] and the matching response is awaited under the
//! [`DeviceCommandGate`] with the [`SlidingDeadline`] that fragment traffic pushes back.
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

use acc_core::status;
use acc_core::traffic::{TrafficDirection, TrafficTap};
use acc_core::{Device, VirtualDeviceManager};
use acc_protocol::deserializer::{
    parse_get_motors_response, parse_motor_state_response, try_parse_pong_response,
    try_parse_response_header,
};
use acc_protocol::motors::{apply_patches, MotorState, MotorStatePatch};
use acc_protocol::serializer::{
    encode_error_clear, encode_get_files, encode_get_motor_state, encode_get_motors,
    encode_motion_ctrl, encode_ping, encode_ping_with_time, encode_power_ctrl,
};
use acc_protocol::{
    BinaryCommand, BinaryMotionAction, BinaryPowerAction, PingTimePayload, ResponseStatus, HOST_ID,
    RESPONSE_HEADER_SIZE,
};

use crate::blocking::run_blocking;
use crate::clock::Clock;
use crate::correlation::{
    command_from_packet, done_timeout_ms, session_timeout_ms, ResponseKey, SlidingDeadline,
};
use crate::error::SerialError;
use crate::frame::BROADCAST_ADDRESS_64;
use crate::gate::DeviceCommandGate;
use crate::port::SerialLink;
use crate::service::{ServiceEvent, XBeeService};
use crate::ResponseCorrelator;

/// `ISettingsService.ResponseTimeoutSeconds`'s default of 2.0 s, in milliseconds.
pub const DEFAULT_RESPONSE_TIMEOUT_MS: u64 = 2_000;

/// `await Task.Delay(20)` before the virtual device answers a query, so the UI sees the same
/// "a round trip takes a moment" behaviour it does on a real radio.
pub const VIRTUAL_RESPONSE_DELAY_MS: u64 = 20;

/// The `ISettingsService` fields `SerialService` actually reads.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SerialConfig {
    /// `IsVirtualModeEnabled` — answer from [`VirtualDeviceManager`] instead of the radio.
    pub virtual_mode: bool,
    /// `ResponseTimeoutSeconds`, in milliseconds. This is the window the sliding deadline
    /// restarts on every fragment, not a cap on the whole exchange.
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
    /// `ISerialTrafficTap` — `None` when the caller has not wired one up, the way a unit test
    /// builds a service with nothing recording. Every outbound/inbound protocol frame is fed
    /// through it when present; see [`SerialService::with_traffic_tap`].
    traffic_tap: Option<Arc<TrafficTap>>,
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
            xbee,
            clock,
            virtual_devices: VirtualDeviceManager::new(),
            gate: Arc::new(DeviceCommandGate::new()),
            correlator: ResponseCorrelator::new(),
            ping_time,
            virtual_connected: false,
            traffic_tap: None,
        }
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
    pub async fn send_binary_command(
        &mut self,
        device_id: u8,
        packet: &[u8],
    ) -> Result<(), SerialError> {
        if !self.is_connected() {
            return Ok(());
        }

        let _permit = self.gate.acquire(device_id).await;
        run_blocking(|| {
            self.record_tx(packet);

            if self.config.virtual_mode {
                // C# discards the response the simulator produces, exactly as a broadcast with
                // no listener would.
                self.virtual_devices.process_binary_command(packet);
                return Ok(());
            }

            let cmd = command_from_packet(packet);
            self.xbee.send_message(
                packet,
                BROADCAST_ADDRESS_64,
                session_timeout_ms(cmd),
                done_timeout_ms(cmd),
            )?;
            Ok(())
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
    /// Draining the service's pending events before sending would not do: a stale frame can
    /// still be sitting in the OS serial buffer, unread.
    pub async fn send_binary_query_accepting(
        &mut self,
        device_id: u8,
        cmd: BinaryCommand,
        packet: &[u8],
        accept: impl Fn(&[u8]) -> bool,
    ) -> Result<Option<Vec<u8>>, SerialError> {
        if !self.is_connected() {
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
    ) -> Result<(), SerialError> {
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
    ) -> Result<(), SerialError> {
        let packet = encode_power_ctrl(HOST_ID, device_id, action);
        self.send_binary_command(device_id, &packet).await
    }

    /// `ClearErrorAsync` — encode and fire an ERROR_CLEAR command (no payload).
    pub async fn error_clear(&mut self, device_id: u8) -> Result<(), SerialError> {
        let packet = encode_error_clear(HOST_ID, device_id);
        self.send_binary_command(device_id, &packet).await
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
        self.record_tx(packet);

        if self.config.virtual_mode {
            self.clock.sleep_ms(VIRTUAL_RESPONSE_DELAY_MS);
            let response = self.virtual_devices.process_binary_command(packet);
            if let Some(data) = &response {
                self.record_rx(data);
            }
            return Ok(response.map(|data| ReceivedResponse {
                data,
                source_address: 0,
            }));
        }

        let key = ResponseKey::for_request(device_id, cmd.as_u8());
        self.correlator.register(key);

        // `using var sendCts = new CancellationTokenSource(GetSessionTimeoutMs(cmd))`, plus the
        // DONE bound the send gives up on when nothing of it reached the device at all.
        let sent = self.xbee.send_message(
            packet,
            BROADCAST_ADDRESS_64,
            session_timeout_ms(cmd.as_u8()),
            done_timeout_ms(cmd.as_u8()),
        );
        match sent {
            Ok(true) => {}
            Ok(false) => {
                self.correlator.cancel(key);
                return Ok(None);
            }
            // C# wraps the whole body in `catch { TryRemove(...); return null; }`; the error is
            // kept here because a failed write is worth reporting, not just a missing response.
            Err(err) => {
                self.correlator.cancel(key);
                return Err(err);
            }
        }

        self.await_response(key, accept)
    }

    /// The `timeoutCts` wait, with `OnFragmentActivity` re-arming it.
    fn await_response(
        &mut self,
        key: ResponseKey,
        accept: &dyn Fn(&[u8]) -> bool,
    ) -> Result<Option<ReceivedResponse>, SerialError> {
        let mut deadline =
            SlidingDeadline::new(self.clock.now_ms(), self.config.response_timeout_ms);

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
                        }
                    }
                    _ => {}
                }
            }
        }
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
