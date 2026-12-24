//! `XBeeDevice` plus a port: the part of `Core/Transport/XBeeDevice.cs` that needs I/O.
//!
//! C# runs a background read thread and awaits a `TaskCompletionSource` per frame id; this
//! port keeps the same correlation but waits by pumping the port itself, so a test can drive it
//! with an in-memory [`SerialLink`]. Events that arrive while waiting are queued rather than
//! dropped, and the next [`XBeeTransport::poll`] returns them.

use std::collections::VecDeque;
use std::sync::Arc;
use std::time::{Duration, Instant};

use acc_core::traffic::{TrafficDirection, TrafficTap};

use crate::clock::Clock;
use crate::device::{at_register_u32, DeviceEvent, XBeeDevice};
use crate::error::SerialError;
use crate::frame::{AtCommandResponseFrame, TxStatusFrame};
use crate::port::{SerialLink, READ_CHUNK_SIZE};

/// `SendAtCommandAsync`'s default `timeoutMs`.
pub const AT_COMMAND_TIMEOUT_MS: u64 = 2_000;

/// A device bound to a port.
pub struct XBeeTransport<L: SerialLink> {
    link: L,
    device: XBeeDevice,
    queued: VecDeque<DeviceEvent>,
    read_buffer: Vec<u8>,
    address64: u64,
    /// `IComRawTrafficTap` — the raw API Mode 2 wire bytes, as opposed to
    /// [`crate::serial::SerialService`]'s decoded-protocol tap. `None` when the caller has not
    /// wired one up; see [`XBeeTransport::with_comraw_tap`].
    comraw_tap: Option<Arc<TrafficTap>>,
}

impl<L: SerialLink> XBeeTransport<L> {
    /// Wrap an open link.
    pub fn new(link: L) -> Self {
        Self {
            link,
            device: XBeeDevice::new(),
            queued: VecDeque::new(),
            read_buffer: vec![0u8; READ_CHUNK_SIZE],
            address64: 0,
            comraw_tap: None,
        }
    }

    /// Attaches the shared raw-COM-bytes tap (`AppState.traffic.comraw`) so every API Mode 2
    /// frame this transport writes or reads feeds the ComRaw monitor, instead of nothing at all.
    /// Optional and chainable off [`XBeeTransport::new`]; a transport built without it records
    /// nothing, matching every existing call site.
    #[must_use]
    pub fn with_comraw_tap(mut self, tap: Arc<TrafficTap>) -> Self {
        self.comraw_tap = Some(tap);
        self
    }

    /// The underlying link, for its port name or — in tests — its recorded traffic.
    pub fn link(&self) -> &L {
        &self.link
    }

    /// `_comRawTrafficTap.RecordTxBytes(frame)` — the escaped API Mode 2 bytes about to hit the
    /// wire, recorded before [`SerialLink::write_frame`].
    fn record_tx(&self, frame: &[u8]) {
        if let Some(tap) = &self.comraw_tap {
            tap.record_bytes(TrafficDirection::Tx, frame);
        }
    }

    /// `_comRawTrafficTap.RecordRxBytes(data)` — a non-empty chunk just read off the port,
    /// recorded before [`XBeeDevice::handle_bytes`] parses it.
    fn record_rx(&self, data: &[u8]) {
        if let Some(tap) = &self.comraw_tap {
            tap.record_bytes(TrafficDirection::Rx, data);
        }
    }

    /// `XBeeDevice.Address64`. Zero until [`XBeeTransport::read_address64`] succeeds.
    #[must_use]
    pub fn address64(&self) -> u64 {
        self.address64
    }

    /// `SendDataNoWait`. Returns the frame id that went on the wire.
    ///
    /// Note that C# logs a warning when `dest_address64` is 0; that log had no subscriber, so
    /// it is not ported.
    pub fn send_data_no_wait(
        &mut self,
        dest_address64: u64,
        data: &[u8],
    ) -> Result<u8, SerialError> {
        let built = self.device.send_data_no_wait(dest_address64, data);
        self.record_tx(&built.bytes);
        self.link.write_frame(&built.bytes)?;
        Ok(built.frame_id)
    }

    /// [`XBeeTransport::send_data_no_wait`], except that the TX Status is still expected, until
    /// [`XBeeTransport::forget_tx_statuses`], and [`XBeeTransport::poll`] returns it.
    pub fn send_data_unawaited(
        &mut self,
        dest_address64: u64,
        data: &[u8],
    ) -> Result<(), SerialError> {
        let built = self.device.begin_send_data(dest_address64, data);
        self.write(&built.bytes)
    }

    /// `SendDataAsync` — write a TX Request and pump the port until its TX Status arrives.
    /// `Ok(None)` is the C# timeout result.
    ///
    /// Unlike C#, a status that misses the timeout is still expected afterwards, until
    /// [`XBeeTransport::forget_tx_statuses`]. If it reports a failure, the send it arrives during
    /// returns it at once, under the frame id it came with; a late success says nothing about the
    /// frame being waited for and is left for the next [`XBeeTransport::poll`].
    pub fn send_data<C: Clock>(
        &mut self,
        dest_address64: u64,
        data: &[u8],
        timeout_ms: u64,
        clock: &C,
    ) -> Result<Option<TxStatusFrame>, SerialError> {
        let built = self.device.begin_send_data(dest_address64, data);
        let frame_id = built.frame_id;
        self.write(&built.bytes)?;

        let deadline = clock.now_ms().saturating_add(timeout_ms);
        loop {
            let before = clock.now_ms();
            if before >= deadline {
                return Ok(None);
            }
            let status = self.read_until(|event| match event {
                DeviceEvent::TxStatus(status)
                    if status.frame_id == frame_id || !status.is_success() =>
                {
                    Some(*status)
                }
                _ => None,
            })?;
            if status.is_some() {
                return Ok(status);
            }
            // The read normally waits for bytes. A link that does not must not stop the clock.
            if clock.now_ms() == before {
                clock.sleep_ms(1);
            }
        }
    }

    /// Stop expecting the TX Status of every frame sent so far.
    pub fn forget_tx_statuses(&mut self) {
        self.device.forget_tx_statuses();
    }

    /// `SendAtCommandAsync` — write an AT Command and pump the port until its response arrives.
    pub fn send_at_command(
        &mut self,
        command: [u8; 2],
        parameter: Option<&[u8]>,
        timeout: Duration,
    ) -> Result<Option<AtCommandResponseFrame>, SerialError> {
        let built = self.device.begin_at_command(command, parameter);
        let frame_id = built.frame_id;

        let result = self.write_then_wait(&built.bytes, timeout, |event| match event {
            // Frame ids wrap, so a response to a much earlier command can carry this one.
            DeviceEvent::AtResponse(response)
                if response.frame_id == frame_id && response.command == command =>
            {
                Some(response.clone())
            }
            _ => None,
        });

        self.device.forget_at_response(frame_id);
        result
    }

    /// [`XBeeDevice::heard_since`].
    #[must_use]
    pub fn heard_since(&self, since: Instant) -> bool {
        self.device.heard_since(since)
    }

    /// Whether events set aside by a wait are still to be handed out by
    /// [`XBeeTransport::poll`].
    #[must_use]
    pub fn has_queued_events(&self) -> bool {
        !self.queued.is_empty()
    }

    /// `ReadAddress64Async` — `SH << 32 | SL`.
    ///
    /// Returns 0 and leaves [`XBeeTransport::address64`] at 0 when either register cannot be
    /// read, which is the failure C# reports by logging "Check AP=2 setting". `SL` is not sent
    /// when `SH` fails.
    pub fn read_address64(&mut self, timeout: Duration) -> Result<u64, SerialError> {
        self.address64 = 0;

        let Some(high) = self
            .send_at_command(*b"SH", None, timeout)?
            .as_ref()
            .and_then(at_register_u32)
        else {
            return Ok(0);
        };

        let Some(low) = self
            .send_at_command(*b"SL", None, timeout)?
            .as_ref()
            .and_then(at_register_u32)
        else {
            return Ok(0);
        };

        self.address64 = (u64::from(high) << 32) | u64::from(low);
        Ok(self.address64)
    }

    /// One pass of `SerialPortWrapper.ReadLoop`: anything queued by an earlier wait, or else
    /// one read from the port, parsed. The read blocks for at most
    /// [`READ_TIMEOUT_MS`](crate::port::READ_TIMEOUT_MS), which queued events do not wait for.
    pub fn poll(&mut self) -> Result<Vec<DeviceEvent>, SerialError> {
        if self.queued.is_empty() {
            self.read()
        } else {
            Ok(self.queued.drain(..).collect())
        }
    }

    /// [`SerialLink::bytes_available`].
    pub fn bytes_available(&mut self) -> Result<usize, SerialError> {
        self.link.bytes_available()
    }

    /// `ClearBuffers`.
    pub fn clear_buffers(&mut self) -> Result<(), SerialError> {
        self.link.clear_buffers()
    }

    /// `ResetParser` — also drops events queued but not yet polled.
    pub fn reset(&mut self) {
        self.device.reset();
        self.queued.clear();
    }

    fn write_then_wait<T, F>(
        &mut self,
        frame: &[u8],
        timeout: Duration,
        mut matcher: F,
    ) -> Result<Option<T>, SerialError>
    where
        F: FnMut(&DeviceEvent) -> Option<T>,
    {
        self.write(frame)?;

        let deadline = Instant::now() + timeout;
        while Instant::now() < deadline {
            let matched = self.read_until(&mut matcher)?;
            if matched.is_some() {
                return Ok(matched);
            }
        }

        Ok(None)
    }

    fn write(&mut self, frame: &[u8]) -> Result<(), SerialError> {
        self.record_tx(frame);
        self.link.write_frame(frame)
    }

    /// Read once from the port and parse it.
    fn read(&mut self) -> Result<Vec<DeviceEvent>, SerialError> {
        let read = self.link.read_chunk(&mut self.read_buffer)?;
        if read == 0 {
            return Ok(Vec::new());
        }
        self.record_rx(&self.read_buffer[..read]);
        Ok(self.device.handle_bytes(&self.read_buffer[..read]))
    }

    /// Read once, take the first event `matcher` accepts and queue the others.
    fn read_until<T, F>(&mut self, mut matcher: F) -> Result<Option<T>, SerialError>
    where
        F: FnMut(&DeviceEvent) -> Option<T>,
    {
        let mut matched = None;
        for event in self.read()? {
            if matched.is_none() {
                matched = matcher(&event);
                if matched.is_some() {
                    continue;
                }
            }
            self.queued.push_back(event);
        }
        Ok(matched)
    }
}
