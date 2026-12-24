//! `Infrastructure/XBeeService.cs` — the wiring that turns a radio into a message pipe.
//!
//! C# builds an `XBeeDevice`, a `SessionManager`, a `FragmentReceiver` and a
//! `FragmentTransmitter`, then connects them with seven event subscriptions: RF data to the
//! receiver, NACK/DONE from the receiver to the transmitter, complete messages and fragment
//! progress out to the application. [`XBeeService`] owns the same four objects and performs the
//! same routing inside [`XBeeService::pump`], returning [`ServiceEvent`]s instead of raising
//! events.
//!
//! The two things `acc-link` deliberately left to this layer land here as well: the `SendPlan`
//! pacing (`Task.Delay` between fragments, `Thread.Sleep` every five retransmissions) and the
//! wait for DONE, both measured on an injected [`Clock`].

use std::collections::{HashMap, VecDeque};
use std::sync::Arc;
use std::time::{Duration, Instant};

use acc_core::traffic::TrafficTap;
use acc_link::receiver::DropReason;
use acc_link::session::{Millis, CLEANUP_INTERVAL_MS};
use acc_link::transmitter::{SendPlan, RETRANSMIT_PAUSE_EVERY, RETRANSMIT_PAUSE_MS};
use acc_link::{
    FragmentReceiver, FragmentTransmitter, NackMessage, NackOutcome, RxEvent, SessionManager,
    SessionTimeout,
};
use acc_protocol::deserializer::{try_parse_request_header, try_parse_response_header};
use acc_protocol::parse_unicast_device_id;

use crate::clock::{Clock, SystemClock};
use crate::device::DeviceEvent;
use crate::error::SerialError;
use crate::parser::ParseError;
use crate::port::{SerialLink, SerialPortLink};
use crate::transport::{XBeeTransport, AT_COMMAND_TIMEOUT_MS};

/// What a [`XBeeService::pump`] pass observed, in the order C# raises the matching events.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ServiceEvent {
    /// `OnMessageReceived` — a reassembled message for the layer above. The DONE frame has
    /// already gone out by the time this is reported.
    MessageReceived {
        /// Reassembled bytes.
        data: Vec<u8>,
        /// 64-bit address the message came from.
        source_address: u64,
    },
    /// `OnFragmentProgress` → `OnFragmentActivity`: a new fragment was stored, which is the
    /// signal that pushes [`crate::SlidingDeadline`] back.
    FragmentActivity {
        /// Message being reassembled.
        msg_id: u16,
        /// Index just stored.
        frag_idx: u16,
        /// Fragment count for the message.
        frag_cnt: u16,
    },
    /// `HandleDone` completed a live TX session: the peer has the whole message.
    TxAcknowledged {
        /// Message the peer acknowledged.
        msg_id: u16,
    },
    /// A TX session was given up on — [`MAX_NACK_ROUNDS`](acc_link::fragment::MAX_NACK_ROUNDS)
    /// exceeded, or the session outlived
    /// [`SESSION_TIMEOUT_MS`](acc_link::fragment::SESSION_TIMEOUT_MS). Both complete the session
    /// with `false` in C#, which makes `SendMessageAsync` return immediately.
    TxAbandoned {
        /// Message that will never be acknowledged.
        msg_id: u16,
    },
    /// An incomplete RX session outlived
    /// [`SESSION_TIMEOUT_MS`](acc_link::fragment::SESSION_TIMEOUT_MS) and was dropped.
    RxExpired {
        /// Message that will never be reassembled.
        msg_id: u16,
        /// 64-bit address the message was coming from; RX sessions are per source.
        source_address: u64,
    },
    /// A frame or session was discarded. These are the `OnLog` lines WinUI never subscribed to.
    Dropped(DropReason),
    /// An API-layer parse failure, from [`DeviceEvent::ParseError`].
    ParseError(ParseError),
}

/// Upper bound on the reads [`XBeeService::discard_stale_messages`] makes, so that a radio that
/// never goes quiet cannot hold up the next request. Far more than a port buffers.
const STALE_READ_PASSES: usize = 64;

/// How [`XBeeService::send_request`] recognises the response to what it is sending.
///
/// The peer's DONE can be lost while its response gets through, and the response is just as good
/// a proof that the request arrived.
#[derive(Clone, Copy)]
pub struct Reply<'a> {
    /// Whether a response that begins with these bytes is addressed to this request. Given the
    /// first fragment of a response that is still being reassembled.
    pub opens: &'a dyn Fn(&[u8]) -> bool,
    /// Whether a whole reassembled message is the response.
    pub answers: &'a dyn Fn(&[u8]) -> bool,
}

/// XBee DigiMesh communication with Fragment Protocol support (`XBeeService`).
pub struct XBeeService<L: SerialLink, C: Clock = SystemClock> {
    transport: XBeeTransport<L>,
    sessions: SessionManager,
    receiver: FragmentReceiver,
    transmitter: FragmentTransmitter,
    clock: C,
    /// Events produced while [`XBeeService::send_message`] was waiting for its DONE, handed to
    /// the next [`XBeeService::pump`] rather than dropped. A message still here when the next
    /// request starts is removed by [`XBeeService::discard_stale_messages`].
    pending: VecDeque<ServiceEvent>,
    /// `(msg_id, when)` of the last data fragment this service put on the air for a TX session —
    /// `session->last_send_tick` in `Src/fragment_tx.c`. It is set when a send plan finishes
    /// writing and reset by every NACK-driven retransmission, and it is what
    /// [`XBeeService::wait_for_done`] measures its DONE deadline from.
    last_tx_fragment: Option<(u16, Millis)>,
    /// The radio each device id last answered from. Requests are broadcast, so this is what
    /// tells the target's DONE and NACK from another radio's.
    device_addresses: HashMap<u8, u64>,
    /// `tar_id` of the request whose TX session is live.
    tx_target: Option<u8>,
    /// Floor under the pause between two fragments; 0 leaves the C# pacing alone. See
    /// [`ExchangeTuning`](crate::ExchangeTuning).
    min_fragment_spacing_ms: u64,
    /// When the local radio last failed to answer [`XBeeService::local_radio_lost`].
    missed_probe: Option<Instant>,
    last_cleanup_ms: Millis,
    connected: bool,
}

impl<C: Clock> XBeeService<SerialPortLink, C> {
    /// `ConnectAsync` — open the port, then clear its buffers and read `SH`/`SL`.
    ///
    /// `baud_rate` defaults to [`DEFAULT_BAUD_RATE`](crate::port::DEFAULT_BAUD_RATE) in C#;
    /// pass it explicitly here.
    pub fn connect(port_name: &str, baud_rate: u32, clock: C) -> Result<Self, SerialError> {
        let link = SerialPortLink::open(port_name, baud_rate)?;
        let mut service = Self::new(link, clock);
        service.initialize()?;
        Ok(service)
    }
}

impl<L: SerialLink, C: Clock> XBeeService<L, C> {
    /// Wrap an already-open link. The port is open, so the service starts connected; see
    /// `README.md` for why opening moved out of this type.
    pub fn new(link: L, clock: C) -> Self {
        let last_cleanup_ms = clock.now_ms();
        Self {
            transport: XBeeTransport::new(link),
            sessions: SessionManager::new(),
            receiver: FragmentReceiver::new(),
            transmitter: FragmentTransmitter::new(),
            clock,
            pending: VecDeque::new(),
            last_tx_fragment: None,
            device_addresses: HashMap::new(),
            tx_target: None,
            min_fragment_spacing_ms: 0,
            missed_probe: None,
            last_cleanup_ms,
            connected: true,
        }
    }

    /// Attaches the shared raw-COM-bytes tap (`AppState.traffic.comraw`) to this service's
    /// transport. Optional and chainable off [`XBeeService::new`]; see
    /// [`XBeeTransport::with_comraw_tap`].
    #[must_use]
    pub fn with_comraw_tap(mut self, tap: Arc<TrafficTap>) -> Self {
        self.transport = self.transport.with_comraw_tap(tap);
        self
    }

    /// The rest of `XBeeDevice.ConnectAsync`: discard whatever the port buffered, drop any
    /// partial frame, and read the module's own address.
    ///
    /// Returns the address, which is 0 when `SH`/`SL` could not be read — the "check `AP=2`"
    /// case C# reports by logging and carrying on. It is read a second time before that, and
    /// still not a failure: the radio may only be failing the AT reads.
    pub fn initialize(&mut self) -> Result<u64, SerialError> {
        self.transport.clear_buffers()?;
        self.transport.reset();
        self.sessions.clear_all_sessions();
        self.connected = true;
        self.missed_probe = None;
        let timeout = Duration::from_millis(AT_COMMAND_TIMEOUT_MS);
        let mut address = self.transport.read_address64(timeout)?;
        if address == 0 {
            address = self.transport.read_address64(timeout)?;
        }
        if address == 0 {
            tracing::warn!(
                target: "acc::comm",
                "local XBee did not report its address; check the port, the baud rate and AP=2"
            );
        }
        Ok(address)
    }

    /// For a caller whose requests since `since` no device answered: whether the local radio
    /// itself has stopped answering. Devices being off cannot cause that, as the radio reports a
    /// TX Status for every request it puts on the air and answers its own AT commands.
    ///
    /// When nothing at all has come from the radio since `since`, it is asked for `SH`. `true`
    /// on the second such silence with nothing heard between the two.
    pub fn local_radio_lost(&mut self, since: Instant) -> Result<bool, SerialError> {
        if !self.transport.heard_since(since) {
            let timeout = Duration::from_millis(AT_COMMAND_TIMEOUT_MS);
            self.transport.send_at_command(*b"SH", None, timeout)?;
            // Route what else arrived during the wait now: left in the transport, it would get
            // past `discard_stale_messages` and could pass for the next request's response.
            if self.transport.has_queued_events() {
                let mut events = Vec::new();
                self.pump_once(&mut events)?;
                self.pending.extend(events);
            }
        }
        if self.transport.heard_since(since) {
            return Ok(false);
        }

        let again = self
            .missed_probe
            .is_some_and(|at| !self.transport.heard_since(at));
        self.missed_probe = Some(Instant::now());
        tracing::warn!(target: "acc::comm", again, "local XBee did not answer");
        Ok(again)
    }

    /// Never put two fragments of a request on the air closer together than this, resent ones
    /// included. 0 restores the fixed pacing.
    pub fn set_min_fragment_spacing_ms(&mut self, spacing_ms: u64) {
        self.min_fragment_spacing_ms = spacing_ms;
    }

    /// `IsConnected`.
    #[must_use]
    pub fn is_connected(&self) -> bool {
        self.connected
    }

    /// `Address64` — 0 until [`XBeeService::initialize`] has read the registers.
    #[must_use]
    pub fn address64(&self) -> u64 {
        self.transport.address64()
    }

    /// The link, for its port name or — in tests — the frames written to it.
    pub fn link(&self) -> &L {
        self.transport.link()
    }

    /// `Disconnect` — mark the service down and abandon every session. The link is dropped when
    /// the service is.
    pub fn disconnect(&mut self) {
        self.connected = false;
        self.sessions.clear_all_sessions();
        self.transport.reset();
        self.pending.clear();
    }

    /// Forget the link state held for `source_address`: that radio's device said it is about to
    /// reboot, so its message ids start over and its half-received messages never finish.
    ///
    /// `acc-link` infers a reboot from an id that jumps back, but not one shortly after another,
    /// when the ids have hardly advanced.
    pub fn forget_peer(&mut self, source_address: u64) {
        self.sessions.forget_completed_from(source_address);
        self.sessions.drop_rx_sessions_from(source_address);
    }

    /// `SendMessageAsync` — fragment `data`, pace the fragments onto the air, then wait for the
    /// peer's DONE.
    ///
    /// `timeout_ms` is the caller's budget, which C# passes in as a `CancellationToken` built
    /// from [`session_timeout_ms`](crate::correlation::session_timeout_ms). `done_timeout_ms` is
    /// the second bound on the DONE wait, measured from the **last fragment sent** rather than
    /// from the start of the send: C# used a fresh
    /// [`SESSION_TIMEOUT_MS`](acc_link::fragment::SESSION_TIMEOUT_MS) token for it, where
    /// [`done_timeout_ms`](crate::correlation::done_timeout_ms) gives queries and saves
    /// [`QUERY_DONE_TIMEOUT_MS`](crate::correlation::QUERY_DONE_TIMEOUT_MS), and the motion file
    /// opcodes and the fire-and-forget commands the firmware's two-interval give-up
    /// (`docs/link-recovery.md` §3). `Ok(false)` is every C#
    /// `return false`: a message over the 10 KiB ceiling, the budget running out mid-send, no DONE
    /// before either deadline, and a session abandoned after too many NACK rounds.
    pub fn send_message(
        &mut self,
        data: &[u8],
        dest_address64: u64,
        timeout_ms: u64,
        done_timeout_ms: u64,
    ) -> Result<bool, SerialError> {
        let no_reply = Reply {
            opens: &|_| false,
            answers: &|_| false,
        };
        self.send_request(data, dest_address64, timeout_ms, done_timeout_ms, no_reply)
    }

    /// [`XBeeService::send_message`] for a request that is answered: the response counts as
    /// delivery too, so a lost DONE does not throw it away.
    ///
    /// The DONE wait ends as soon as a message `reply` answers with has been reassembled. When the
    /// DONE deadline passes while a response `reply` opens with is still being reassembled, that
    /// also counts, and the caller waits for the rest. Either way the message itself is left for
    /// the next [`XBeeService::pump`].
    ///
    /// `data` goes out as given, to `dest_address64`, but DONE and NACK are accepted by its
    /// `tar_id`: once a response has shown which radio that device is, another radio's are
    /// ignored. Until then, and for a protocol broadcast, every radio's count.
    pub fn send_request(
        &mut self,
        data: &[u8],
        dest_address64: u64,
        timeout_ms: u64,
        done_timeout_ms: u64,
        reply: Reply<'_>,
    ) -> Result<bool, SerialError> {
        let start = self.clock.now_ms();
        // C# logs "Message too large" and returns false; `begin_send` is the only failure.
        let Ok(plan) = self.transmitter.begin_send(&mut self.sessions, data, start) else {
            return Ok(false);
        };

        self.tx_target = try_parse_request_header(data).map(|header| header.tar_id);
        let msg_id = plan.msg_id;
        let deadline = start.saturating_add(timeout_ms);
        let acknowledged = self.send_plan(&plan, dest_address64, deadline, done_timeout_ms, reply);

        // The C# `finally`: harmless once a DONE has already removed the session.
        self.sessions.complete_tx_session(msg_id, false);
        self.last_tx_fragment = None;
        self.tx_target = None;
        acknowledged
    }

    /// One pass of the C# read thread plus its 500 ms cleanup timer: read the port, route
    /// whatever arrived, and expire stale sessions.
    ///
    /// The read blocks for at most [`READ_TIMEOUT_MS`](crate::port::READ_TIMEOUT_MS), so this is
    /// the call a caller loops on.
    pub fn pump(&mut self) -> Result<Vec<ServiceEvent>, SerialError> {
        let mut events: Vec<ServiceEvent> = self.pending.drain(..).collect();
        self.pump_once(&mut events)?;
        Ok(events)
    }

    /// Read what has already arrived at the port, without waiting for more, then remove every
    /// reassembled message nobody has taken and return them. Other events stay queued.
    ///
    /// For a caller about to send a request: none of these can be its response, though one can
    /// look like it, as the protocol has no request id.
    pub fn discard_stale_messages(&mut self) -> Result<Vec<Vec<u8>>, SerialError> {
        let mut events = Vec::new();
        for _ in 0..STALE_READ_PASSES {
            if self.transport.bytes_available()? == 0 {
                break;
            }
            self.pump_once(&mut events)?;
        }
        self.pending.extend(events);

        let mut stale = Vec::new();
        self.pending.retain(|event| match event {
            ServiceEvent::MessageReceived { data, .. } => {
                stale.push(data.clone());
                false
            }
            _ => true,
        });
        Ok(stale)
    }

    /// `ResetStats`.
    pub fn reset_stats(&mut self) {
        self.receiver.reset_stats();
        self.transmitter.reset_stats();
    }

    /// `GetSessionCounts` — `(tx, rx)`.
    #[must_use]
    pub fn session_counts(&self) -> (usize, usize) {
        self.sessions.session_counts()
    }

    /// `TotalFragmentsSent`.
    #[must_use]
    pub fn total_fragments_sent(&self) -> u32 {
        self.transmitter.total_fragments_sent()
    }

    /// `RetransmittedFragments`.
    #[must_use]
    pub fn retransmitted_fragments(&self) -> u32 {
        self.transmitter.retransmitted_fragments()
    }

    /// `TotalFragmentsReceived`.
    #[must_use]
    pub fn total_fragments_received(&self) -> u32 {
        self.receiver.total_fragments_received()
    }

    /// `NacksSent`.
    #[must_use]
    pub fn nacks_sent(&self) -> u32 {
        self.receiver.nacks_sent()
    }

    /// `CrcFailures`.
    #[must_use]
    pub fn crc_failures(&self) -> u32 {
        self.receiver.crc_failures()
    }

    /// `MessagesCompleted`.
    #[must_use]
    pub fn messages_completed(&self) -> u32 {
        self.receiver.messages_completed()
    }

    /// The `for` loop over `fragments` plus the DONE wait that follows it.
    fn send_plan(
        &mut self,
        plan: &SendPlan,
        dest_address64: u64,
        deadline: Millis,
        done_timeout_ms: u64,
        reply: Reply<'_>,
    ) -> Result<bool, SerialError> {
        let last = plan.fragments.len().saturating_sub(1);
        let spacing_ms = plan.inter_fragment_delay_ms.max(self.min_fragment_spacing_ms);
        for (index, fragment) in plan.fragments.iter().enumerate() {
            // C# checks `ct.IsCancellationRequested` before each fragment.
            if self.clock.now_ms() >= deadline {
                return Ok(false);
            }

            self.transport.send_data_no_wait(dest_address64, fragment)?;

            if index < last {
                self.clock.sleep_ms(spacing_ms);
            }
        }

        // `session->last_send_tick`: the DONE deadline counts silence from here, not from the
        // start of a send that may have taken seconds to pace out.
        self.last_tx_fragment = Some((plan.msg_id, self.clock.now_ms()));

        self.wait_for_done(plan.msg_id, deadline, done_timeout_ms, reply)
    }

    /// `await session.Completion.Task.WaitAsync(linked.Token)`, where `linked` is the caller's
    /// token and a fresh `done_timeout_ms` token.
    ///
    /// Two deadlines bound the wait and they are read differently on purpose. The caller's
    /// `deadline` is C#'s `CancellationTokenSource`, which fires *at* its instant. The DONE
    /// deadline is `Src/fragment_tx.c`'s `now - last_send_tick > FRAG_TIMEOUT_MS * 2`, which is
    /// strictly `>`: a DONE landing exactly on it is still in time. It is re-read every pass
    /// because a NACK-driven retransmission restarts it.
    fn wait_for_done(
        &mut self,
        msg_id: u16,
        deadline: Millis,
        done_timeout_ms: u64,
        reply: Reply<'_>,
    ) -> Result<bool, SerialError> {
        // Responses already half received belong to an earlier request.
        let earlier: Vec<(u64, u16)> = self
            .sessions
            .rx_sessions()
            .map(|session| (session.source_address, session.msg_id))
            .collect();

        loop {
            let now = self.clock.now_ms();
            if now >= deadline {
                return Ok(false);
            }
            if self.done_deadline_passed(msg_id, done_timeout_ms, now) {
                if self.reply_in_progress(&earlier, reply) {
                    return Ok(true);
                }
                tracing::warn!(msg_id, done_timeout_ms, "link: no DONE, giving up on the send");
                return Ok(false);
            }

            let mut events = Vec::new();
            self.pump_once(&mut events)?;

            let mut result = None;
            let mut answered = false;
            for event in events {
                match event {
                    // `TrySetResult(true)` on our session.
                    ServiceEvent::TxAcknowledged { msg_id: id } if id == msg_id => {
                        result = Some(true);
                    }
                    // `CompleteTxSession(msgId, false)` resolves the wait early.
                    ServiceEvent::TxAbandoned { msg_id: id } if id == msg_id => {
                        result = Some(false);
                    }
                    other => {
                        if let ServiceEvent::MessageReceived { data, .. } = &other {
                            answered |= (reply.answers)(data);
                        }
                        self.pending.push_back(other);
                    }
                }
            }

            if answered {
                return Ok(true);
            }

            if let Some(result) = result {
                return Ok(result);
            }
        }
    }

    /// Whether a response `reply` opens with is being reassembled, in a session that is not one
    /// of `earlier`.
    fn reply_in_progress(&self, earlier: &[(u64, u16)], reply: Reply<'_>) -> bool {
        self.sessions.rx_sessions().any(|session| {
            !earlier.contains(&(session.source_address, session.msg_id))
                && session
                    .fragment_payloads
                    .first()
                    .and_then(Option::as_deref)
                    .is_some_and(reply.opens)
        })
    }

    /// Whether `done_timeout_ms` has elapsed since this session's last fragment went out.
    ///
    /// `false` while no fragment of `msg_id` has been recorded, which is the same "not armed
    /// yet" state `VirtualRadio` keeps as `done_deadline_ms: None`.
    fn done_deadline_passed(&self, msg_id: u16, done_timeout_ms: u64, now: Millis) -> bool {
        self.last_tx_fragment.is_some_and(|(id, sent_at)| {
            id == msg_id && now > sent_at.saturating_add(done_timeout_ms)
        })
    }

    /// `SerialPortWrapper.OnDataReceived` → `XBeeDevice.HandleFrame` → the four subscriptions,
    /// then the cleanup timer tick.
    fn pump_once(&mut self, events: &mut Vec<ServiceEvent>) -> Result<(), SerialError> {
        for event in self.transport.poll()? {
            match event {
                DeviceEvent::RxPacket(rx) => {
                    let now = self.clock.now_ms();
                    let rx_events = self.receiver.process_rf_data(
                        &mut self.sessions,
                        &rx.rf_data,
                        rx.source_address64,
                        now,
                    );
                    self.route_rx_events(rx_events, events)?;
                }
                DeviceEvent::ParseError(err) => {
                    tracing::warn!(?err, "link: frame parse error");
                    events.push(ServiceEvent::ParseError(err));
                }
                // Nothing here awaits a TX Status or an AT response: the AT reads in
                // `initialize` and `local_radio_lost` wait inside the transport. So there is
                // none to correlate — the C# dictionary lookup misses in exactly the same way.
                DeviceEvent::TxStatus(_) | DeviceEvent::AtResponse(_) => {}
            }
        }

        self.tick_cleanup(events)
    }

    /// The receiver → transmitter / transport / application routing, in `RxEvent` order.
    fn route_rx_events(
        &mut self,
        rx_events: Vec<RxEvent>,
        events: &mut Vec<ServiceEvent>,
    ) -> Result<(), SerialError> {
        for rx_event in rx_events {
            match rx_event {
                // The firmware sends DONE before it looks at `tar_id`, so radios the request
                // was not for answer it too. Theirs must neither end the send, spend its NACK
                // rounds nor draw the retransmissions.
                RxEvent::DoneReceived {
                    msg_id,
                    source_address,
                }
                | RxEvent::NackReceived {
                    nack: NackMessage { msg_id, .. },
                    source_address,
                } if self.is_another_radio(source_address) => {
                    tracing::debug!(
                        msg_id,
                        source = format_args!("{source_address:016X}"),
                        "link: DONE/NACK from another radio ignored"
                    );
                }
                RxEvent::NackReceived {
                    nack,
                    source_address,
                } => match self.transmitter.handle_nack(&mut self.sessions, &nack) {
                    NackOutcome::Retransmit { frames, .. } => {
                        self.retransmit(&frames, source_address)?;
                        // `session->last_send_tick = now`: the board has just finished sending
                        // again, so the DONE deadline starts over — the same reset
                        // `VirtualRadio::route_rx_events` performs on its side.
                        self.last_tx_fragment = Some((nack.msg_id, self.clock.now_ms()));
                    }
                    NackOutcome::MaxRoundsExceeded => {
                        tracing::warn!(
                            msg_id = nack.msg_id,
                            "link: NACK rounds exceeded, abandoning tx session"
                        );
                        events.push(ServiceEvent::TxAbandoned {
                            msg_id: nack.msg_id,
                        });
                    }
                    // "NACK for unknown msg_id" — C# logs and ignores it.
                    NackOutcome::UnknownSession => {}
                },
                RxEvent::DoneReceived { msg_id, .. } => {
                    if self
                        .transmitter
                        .handle_done(&mut self.sessions, msg_id)
                        .is_some()
                    {
                        events.push(ServiceEvent::TxAcknowledged { msg_id });
                    }
                }
                RxEvent::FragmentProgress {
                    msg_id,
                    frag_idx,
                    frag_cnt,
                } => events.push(ServiceEvent::FragmentActivity {
                    msg_id,
                    frag_idx,
                    frag_cnt,
                }),
                RxEvent::SendNack {
                    dest_address,
                    frame,
                    ..
                }
                | RxEvent::SendDone {
                    dest_address,
                    frame,
                    ..
                } => {
                    self.transport.send_data_no_wait(dest_address, &frame)?;
                }
                RxEvent::MessageReceived {
                    data,
                    source_address,
                } => {
                    self.learn_address(&data, source_address);
                    events.push(ServiceEvent::MessageReceived {
                        data,
                        source_address,
                    });
                }
                RxEvent::Dropped(reason) => {
                    // `OnLog` lines WinUI never subscribed to — CRC failures, malformed
                    // NACK/DONE frames, unknown versions, and the rest of `DropReason`.
                    tracing::warn!(?reason, "link: frame dropped");
                    events.push(ServiceEvent::Dropped(reason));
                }
            }
        }

        Ok(())
    }

    /// Whether the live request's target is known to be a radio other than `source_address`.
    fn is_another_radio(&self, source_address: u64) -> bool {
        self.tx_target
            .and_then(|target| self.device_addresses.get(&target))
            .is_some_and(|&address| address != source_address)
    }

    /// A response names its sender in `src_id`. Every one is learned from, as a swapped radio
    /// changes the address. Only unicast ids are kept: a broadcast target is never pinned to one
    /// radio.
    fn learn_address(&mut self, message: &[u8], source_address: u64) {
        let Some(header) = try_parse_response_header(message) else {
            return;
        };
        if let Ok(device_id) = parse_unicast_device_id(i32::from(header.src_id)) {
            self.device_addresses.insert(device_id, source_address);
        }
    }

    /// `HandleNack`'s retransmission loop, including its `Thread.Sleep(20)` every five frames. A
    /// spacing floor replaces that burst: the radio that lost these frames gets them no faster
    /// than the first time.
    fn retransmit(&mut self, frames: &[Vec<u8>], dest_address64: u64) -> Result<(), SerialError> {
        for (sent, frame) in frames.iter().enumerate() {
            self.transport.send_data_no_wait(dest_address64, frame)?;
            if self.min_fragment_spacing_ms > 0 {
                if sent + 1 < frames.len() {
                    self.clock.sleep_ms(self.min_fragment_spacing_ms);
                }
            } else if (sent + 1) % RETRANSMIT_PAUSE_EVERY == 0 {
                self.clock.sleep_ms(RETRANSMIT_PAUSE_MS);
            }
        }

        Ok(())
    }

    /// `SessionManager`'s 500 ms `Timer` callback, rate-limited to that cadence.
    fn tick_cleanup(&mut self, events: &mut Vec<ServiceEvent>) -> Result<(), SerialError> {
        let now = self.clock.now_ms();
        if now.saturating_sub(self.last_cleanup_ms) < CLEANUP_INTERVAL_MS {
            return Ok(());
        }
        self.last_cleanup_ms = now;

        for timeout in self.sessions.cleanup_expired_sessions(now) {
            match timeout {
                SessionTimeout::RxSessionExpired {
                    msg_id,
                    source_address,
                } => {
                    tracing::warn!(
                        msg_id,
                        source = format_args!("{source_address:016X}"),
                        "link: rx session timed out"
                    );
                    events.push(ServiceEvent::RxExpired {
                        msg_id,
                        source_address,
                    });
                }
                SessionTimeout::RxActivityExpired {
                    msg_id,
                    source_address,
                } => {
                    let rx_events = self.receiver.handle_activity_timeout(
                        &mut self.sessions,
                        msg_id,
                        source_address,
                        now,
                    );
                    self.route_rx_events(rx_events, events)?;
                }
                SessionTimeout::TxSessionExpired { msg_id } => {
                    tracing::warn!(msg_id, "link: tx session timed out");
                    events.push(ServiceEvent::TxAbandoned { msg_id });
                }
            }
        }

        Ok(())
    }
}
