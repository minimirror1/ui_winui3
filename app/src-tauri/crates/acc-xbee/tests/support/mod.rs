#![allow(dead_code)]
//! Fixtures shared by `service.rs` and `serial_service.rs`: a clock that only moves when asked,
//! an in-memory link that replays a script, and a link that behaves like a radio with a virtual
//! device behind it.
//!
//! Nothing here sleeps, so a 30-second session timeout costs microseconds.

use std::collections::VecDeque;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;

use acc_core::VirtualDeviceManager;
use acc_link::fragment::done;
use acc_link::{
    FragmentHeader, FragmentReceiver, FragmentTransmitter, FragmentType, NackOutcome, RxEvent,
    SendPlan, SessionManager,
};
use acc_xbee::builder::build_frame;
use acc_xbee::frame::{frame_type, FramePayload};
use acc_xbee::parser::{FrameParser, ParseEvent};
use acc_xbee::port::{SerialLink, READ_TIMEOUT_MS};
use acc_xbee::{Clock, SerialError};

/// `[FrameId][64-bit Dest][16-bit Dest][Radius][Options]` — the TX Request header the radio
/// strips before putting the rest on the air.
const TX_REQUEST_HEADER_SIZE: usize = 13;

/// The 64-bit address the simulated peer answers from.
pub const PEER_ADDRESS: u64 = 0x0013_A200_41B2_C3D4;

/// A clock that advances only on [`Clock::sleep_ms`] and on a port read that times out.
///
/// Sharing one of these between a link and a service is what makes the port's 100 ms read
/// timeout move time forward, so every deadline in the stack is eventually reached without a
/// real sleep.
#[derive(Debug, Clone, Default)]
pub struct ManualClock(Arc<AtomicU64>);

impl ManualClock {
    #[must_use]
    pub fn new() -> Self {
        Self(Arc::new(AtomicU64::new(0)))
    }

    pub fn advance(&self, duration_ms: u64) {
        self.0.fetch_add(duration_ms, Ordering::SeqCst);
    }
}

impl Clock for ManualClock {
    fn now_ms(&self) -> u64 {
        self.0.load(Ordering::SeqCst)
    }

    fn sleep_ms(&self, duration_ms: u64) {
        self.advance(duration_ms);
    }
}

/// One frame the host wrote, with the time it went out — which is how the fragment pacing is
/// asserted.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TimedWrite {
    /// [`ManualClock`] reading when `frame` was written.
    pub at_ms: u64,
    /// The escaped API frame.
    pub frame: Vec<u8>,
}

/// A link that hands out canned chunks at scheduled times.
#[derive(Debug)]
pub struct ScriptedLink {
    clock: ManualClock,
    writes: Vec<TimedWrite>,
    reads: VecDeque<(u64, Vec<u8>)>,
    /// Chunks the port already holds, which [`SerialLink::bytes_available`] reports.
    buffered: VecDeque<Vec<u8>>,
    /// What each request the host sends brings back, as `(delay_ms, bytes)`.
    replies: VecDeque<Vec<(u64, Vec<u8>)>>,
}

impl ScriptedLink {
    /// A link that will never answer: every read times out.
    #[must_use]
    pub fn silent(clock: ManualClock) -> Self {
        Self::new(clock, [])
    }

    /// `reads` is `(available_at_ms, bytes)`; a chunk is handed over by the first read at or
    /// after its time. Because an empty read advances the clock by a full
    /// [`READ_TIMEOUT_MS`], arrival times are quantised to that step.
    #[must_use]
    pub fn new(clock: ManualClock, reads: impl IntoIterator<Item = (u64, Vec<u8>)>) -> Self {
        Self {
            clock,
            writes: Vec::new(),
            reads: reads.into_iter().collect(),
            replies: VecDeque::new(),
            buffered: VecDeque::new(),
        }
    }

    /// Start with `chunks` already sitting in the port's buffer, unread.
    #[must_use]
    pub fn already_received(mut self, chunks: impl IntoIterator<Item = Vec<u8>>) -> Self {
        self.buffered = chunks.into_iter().collect();
        self
    }

    /// A link that answers the n-th request with `replies[n]`, each chunk `delay_ms` after the
    /// request's first fragment was written, and then stays silent.
    #[must_use]
    pub fn replying(
        clock: ManualClock,
        replies: impl IntoIterator<Item = Vec<(u64, Vec<u8>)>>,
    ) -> Self {
        let mut link = Self::silent(clock);
        link.replies = replies.into_iter().collect();
        link
    }

    #[must_use]
    pub fn writes(&self) -> &[TimedWrite] {
        &self.writes
    }

    /// The RF payloads the radio would have transmitted, in write order.
    #[must_use]
    pub fn on_air(&self) -> Vec<Vec<u8>> {
        self.writes
            .iter()
            .filter_map(|write| rf_data_from_tx_request(&write.frame))
            .collect()
    }

    /// [`Self::on_air`] with each payload's 64-bit destination.
    #[must_use]
    pub fn on_air_addressed(&self) -> Vec<(u64, Vec<u8>)> {
        self.writes
            .iter()
            .filter_map(|write| {
                let rf = rf_data_from_tx_request(&write.frame)?;
                Some((dest64_from_tx_request(&write.frame)?, rf))
            })
            .collect()
    }
}

impl SerialLink for ScriptedLink {
    fn write_frame(&mut self, data: &[u8]) -> Result<(), SerialError> {
        self.writes.push(TimedWrite {
            at_ms: self.clock.now_ms(),
            frame: data.to_vec(),
        });
        if rf_data_from_tx_request(data).is_some_and(|rf| is_first_data_fragment(&rf)) {
            let now = self.clock.now_ms();
            for (delay_ms, chunk) in self.replies.pop_front().unwrap_or_default() {
                self.reads.push_back((now + delay_ms, chunk));
            }
        }
        Ok(())
    }

    fn read_chunk(&mut self, buf: &mut [u8]) -> Result<usize, SerialError> {
        if let Some(chunk) = self.buffered.pop_front() {
            let len = chunk.len().min(buf.len());
            buf[..len].copy_from_slice(&chunk[..len]);
            return Ok(len);
        }

        let now = self.clock.now_ms();
        if self.reads.front().is_some_and(|(at, _)| *at <= now) {
            let (_, chunk) = self.reads.pop_front().expect("checked above");
            let len = chunk.len().min(buf.len());
            buf[..len].copy_from_slice(&chunk[..len]);
            return Ok(len);
        }

        // An empty read means the port's read timeout elapsed.
        self.clock.advance(READ_TIMEOUT_MS);
        Ok(0)
    }

    fn bytes_available(&mut self) -> Result<usize, SerialError> {
        Ok(self.buffered.front().map_or(0, Vec::len))
    }

    fn clear_buffers(&mut self) -> Result<(), SerialError> {
        Ok(())
    }
}

/// A link with a device behind it: fragments the host sends are reassembled, answered by a
/// [`VirtualDeviceManager`], and fragmented back.
///
/// This is the closest thing to a radio that runs without one — it exercises escaping,
/// fragmentation, NACK/DONE and the binary protocol in both directions.
pub struct PeerLink {
    clock: ManualClock,
    parser: FrameParser,
    receiver: FragmentReceiver,
    transmitter: FragmentTransmitter,
    sessions: SessionManager,
    device: VirtualDeviceManager,
    /// `(available_at_ms, escaped RX Packet frame)`.
    outbound: VecDeque<(u64, Vec<u8>)>,
    /// Gap inserted between consecutive response fragments, so a slow transfer can be
    /// simulated. 0 delivers the whole response as fast as the host reads it.
    fragment_gap_ms: u64,
    /// Fragment indices to swallow once, per response, forcing the NACK path.
    drop_indices: Vec<u16>,
}

impl PeerLink {
    #[must_use]
    pub fn new(clock: ManualClock) -> Self {
        Self {
            clock,
            parser: FrameParser::new(),
            receiver: FragmentReceiver::new(),
            transmitter: FragmentTransmitter::new(),
            sessions: SessionManager::new(),
            device: VirtualDeviceManager::with_clock(Box::new(|| 0)),
            outbound: VecDeque::new(),
            fragment_gap_ms: 0,
            drop_indices: Vec::new(),
        }
    }

    /// Space response fragments `gap_ms` apart.
    #[must_use]
    pub fn with_fragment_gap(mut self, gap_ms: u64) -> Self {
        self.fragment_gap_ms = gap_ms;
        self
    }

    /// Swallow these response-fragment indices the first time they are sent.
    #[must_use]
    pub fn dropping(mut self, indices: impl IntoIterator<Item = u16>) -> Self {
        self.drop_indices = indices.into_iter().collect();
        self
    }

    fn enqueue(&mut self, frame: Vec<u8>, available_at_ms: u64) {
        self.outbound
            .push_back((available_at_ms, rx_packet_frame(&frame, PEER_ADDRESS)));
    }

    /// `FragmentTransmitter.SendMessageAsync` on the device side, minus the DONE wait.
    fn send_response(&mut self, response: &[u8]) {
        let now = self.clock.now_ms();
        let plan: SendPlan = self
            .transmitter
            .begin_send(&mut self.sessions, response, now)
            .expect("virtual responses are far below the 10 KiB ceiling");

        for (index, fragment) in plan.fragments.iter().enumerate() {
            let idx = index as u16;
            if let Some(position) = self.drop_indices.iter().position(|dropped| *dropped == idx) {
                self.drop_indices.remove(position);
                continue;
            }
            let at = now + self.fragment_gap_ms * (index as u64 + 1);
            self.enqueue(fragment.clone(), at);
        }
    }

    fn handle_rf_data(&mut self, rf_data: &[u8]) {
        let now = self.clock.now_ms();
        let events = self
            .receiver
            .process_rf_data(&mut self.sessions, rf_data, PEER_ADDRESS, now);

        for event in events {
            match event {
                RxEvent::SendDone { frame, .. } | RxEvent::SendNack { frame, .. } => {
                    self.enqueue(frame, now);
                }
                RxEvent::MessageReceived { data, .. } => {
                    if let Some(response) = self.device.process_binary_command(&data) {
                        self.send_response(&response);
                    }
                }
                RxEvent::DoneReceived { msg_id, .. } => {
                    self.transmitter.handle_done(&mut self.sessions, msg_id);
                }
                RxEvent::NackReceived { nack, .. } => {
                    if let NackOutcome::Retransmit { frames, .. } =
                        self.transmitter.handle_nack(&mut self.sessions, &nack)
                    {
                        for frame in frames {
                            self.enqueue(frame, now);
                        }
                    }
                }
                RxEvent::FragmentProgress { .. } | RxEvent::Dropped(_) => {}
            }
        }
    }

    /// Answer `SH` / `SL` out of [`PEER_ADDRESS`] so `initialize` has registers to read.
    ///
    /// `body` is the frame data without its type byte: `[frame_id, cmd0, cmd1, ..]`.
    fn handle_at_command(&mut self, body: &[u8]) {
        if body.len() < 3 {
            return;
        }

        let register = match &body[1..3] {
            b"SH" => (PEER_ADDRESS >> 32) as u32,
            b"SL" => PEER_ADDRESS as u32,
            _ => return,
        };

        let mut response = vec![
            frame_type::AT_COMMAND_RESPONSE,
            body[0],
            body[1],
            body[2],
            0x00,
        ];
        response.extend_from_slice(&register.to_be_bytes());
        let now = self.clock.now_ms();
        self.outbound.push_back((now, build_frame(&response)));
    }
}

impl SerialLink for PeerLink {
    fn write_frame(&mut self, data: &[u8]) -> Result<(), SerialError> {
        for event in self.parser.process_bytes(data) {
            let ParseEvent::Frame(parsed) = event else {
                continue;
            };
            match parsed.frame_type {
                frame_type::TX_REQUEST if parsed.data.len() > TX_REQUEST_HEADER_SIZE => {
                    let rf_data = parsed.data[TX_REQUEST_HEADER_SIZE..].to_vec();
                    self.handle_rf_data(&rf_data);
                }
                frame_type::AT_COMMAND => self.handle_at_command(&parsed.data),
                _ => {}
            }
        }

        Ok(())
    }

    fn read_chunk(&mut self, buf: &mut [u8]) -> Result<usize, SerialError> {
        let now = self.clock.now_ms();
        if self.outbound.front().is_some_and(|(at, _)| *at <= now) {
            let (_, chunk) = self.outbound.pop_front().expect("checked above");
            let len = chunk.len().min(buf.len());
            buf[..len].copy_from_slice(&chunk[..len]);
            return Ok(len);
        }

        self.clock.advance(READ_TIMEOUT_MS);
        Ok(0)
    }

    fn clear_buffers(&mut self) -> Result<(), SerialError> {
        Ok(())
    }
}

/// Whether `rf_data` opens a message — a DONE or NACK the host writes does not.
fn is_first_data_fragment(rf_data: &[u8]) -> bool {
    FragmentHeader::read_from(rf_data)
        .is_some_and(|header| rf_data[1] == FragmentType::Data as u8 && header.frag_idx == 0)
}

/// What the local radio puts on the air from a TX Request frame; `None` for any other frame.
#[must_use]
pub fn rf_data_from_tx_request(frame: &[u8]) -> Option<Vec<u8>> {
    let mut parser = FrameParser::new();
    for event in parser.process_bytes(frame) {
        if let ParseEvent::Frame(parsed) = event {
            if parsed.frame_type == frame_type::TX_REQUEST
                && parsed.payload == FramePayload::None
                && parsed.data.len() > TX_REQUEST_HEADER_SIZE
            {
                return Some(parsed.data[TX_REQUEST_HEADER_SIZE..].to_vec());
            }
        }
    }

    None
}

/// The 64-bit destination of a TX Request frame; `None` for any other frame.
#[must_use]
pub fn dest64_from_tx_request(frame: &[u8]) -> Option<u64> {
    let mut parser = FrameParser::new();
    for event in parser.process_bytes(frame) {
        if let ParseEvent::Frame(parsed) = event {
            if parsed.frame_type == frame_type::TX_REQUEST
                && parsed.data.len() > TX_REQUEST_HEADER_SIZE
            {
                let dest: [u8; 8] = parsed.data[1..9].try_into().ok()?;
                return Some(u64::from_be_bytes(dest));
            }
        }
    }

    None
}

/// What the local radio hands up when RF data arrives: a 0x90 RX Packet, escaped.
#[must_use]
pub fn rx_packet_frame(rf_data: &[u8], source: u64) -> Vec<u8> {
    let mut frame_data = vec![frame_type::RX_PACKET];
    frame_data.extend_from_slice(&source.to_be_bytes());
    frame_data.extend_from_slice(&0xFFFEu16.to_be_bytes());
    frame_data.push(0x01);
    frame_data.extend_from_slice(rf_data);
    build_frame(&frame_data)
}

/// Fragment `message` the way a peer's transmitter would, with `msg_id` 1.
#[must_use]
pub fn fragments_of(message: &[u8]) -> Vec<Vec<u8>> {
    fragments_with_msg_id(message, 1)
}

/// [`fragments_of`] as the peer's `msg_id`-th message. A peer numbers its messages, and the
/// receiver treats a second message under a recently completed id as a replay.
#[must_use]
pub fn fragments_with_msg_id(message: &[u8], msg_id: u16) -> Vec<Vec<u8>> {
    let mut sessions = SessionManager::new();
    for _ in 1..msg_id {
        sessions.next_msg_id();
    }
    let mut transmitter = FragmentTransmitter::new();
    transmitter
        .begin_send(&mut sessions, message, 0)
        .expect("test messages are below the 10 KiB ceiling")
        .fragments
}

/// A peer's DONE for `msg_id`, already wrapped as an RX Packet.
#[must_use]
pub fn done_frame(msg_id: u16) -> Vec<u8> {
    rx_packet_frame(&done::to_bytes(msg_id), PEER_ADDRESS)
}

/// A peer's NACK for `msg_id`, already wrapped as an RX Packet.
#[must_use]
pub fn nack_frame(msg_id: u16, missing: &[u16]) -> Vec<u8> {
    let nack = acc_link::NackMessage {
        msg_id,
        missing_indices: missing.to_vec(),
    };
    rx_packet_frame(&nack.to_bytes(), PEER_ADDRESS)
}
