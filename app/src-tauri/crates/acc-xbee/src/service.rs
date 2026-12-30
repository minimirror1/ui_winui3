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
//!
//! # Unicasts are paced by the radio, not by the clock
//!
//! A message sent to one radio's address goes out *on credit*: the next fragment is written when the
//! module's TX Status says it is done with this one ([`XBeeService::send_on_credit`]). A broadcast
//! keeps the fixed pauses: its status says nothing about who heard it. When a status reports that a
//! unicast was not delivered, the rest of the message is broadcast. A failed or unanswered unicast is
//! followed by a broadcast before the address is used again ([`XBeeService::unicast_address`]).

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
use crate::frame::BROADCAST_ADDRESS_64;
use crate::parser::ParseError;
use crate::port::{SerialLink, SerialPortLink};
use crate::progress::{ProgressDirection, ProgressReporter};
use crate::transport::{XBeeTransport, AT_COMMAND_TIMEOUT_MS};
use crate::virtual_xbee::BOARD64;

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

/// How long a fragment sent on credit waits for its TX Status. A module that has a route reports
/// within some tens of milliseconds, MAC retries included.
pub const TX_STATUS_WAIT_MS: u64 = 200;

/// Fragments in a row without a TX Status in time after which the fixed pauses take over, for good if
/// the module never reports: a status that does come lets the next message try once more.
const MAX_MISSED_STATUSES: u32 = 3;

/// Least time from one fragment on credit to the next: the closest spacing a board has ever been
/// sent, whatever the module reports.
const MIN_CREDIT_PERIOD_MS: u64 = 10;

/// Failed unicasts to a device, without an answered one between, after which it gets none for
/// [`UNICAST_PAUSE_MS`]. Each may have cost a DONE or response timeout.
const MAX_UNICAST_FAILURES: u32 = 3;
const UNICAST_PAUSE_MS: u64 = 60_000;

/// The radio a device was last heard from.
#[derive(Debug, Clone, Copy)]
struct Peer {
    address: u64,
    /// A unicast to it failed, and no response has come since.
    suspect: bool,
    /// See [`MAX_UNICAST_FAILURES`].
    failures: u32,
    paused_until: Millis,
    /// Whether anything at all has come from `address` since the last unicast to it was started.
    heard: bool,
}

impl Peer {
    fn new(address: u64) -> Self {
        Self {
            address,
            suspect: false,
            failures: 0,
            paused_until: 0,
            heard: true,
        }
    }
}

/// What became of a fragment sent on credit.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Credit {
    /// The other radio acknowledged it.
    Delivered,
    /// The module gave up on it, or on one before it.
    Failed,
    /// The module has not said, or was not asked.
    Unknown,
}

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
    /// The radio each device id last answered from. It tells the target's DONE and NACK from
    /// another radio's, and is where a unicast goes.
    peers: HashMap<u8, Peer>,
    /// `tar_id` of the request whose TX session is live.
    tx_target: Option<u8>,
    /// Whether that session's fragments go to one radio, on credit.
    tx_on_credit: bool,
    /// A TX Status reported one of its fragments undelivered after the wait for it was over.
    tx_undelivered: bool,
    /// Fragments on credit since the module last reported on one in time. See
    /// [`MAX_MISSED_STATUSES`].
    missed_statuses: u32,
    /// Floor under the pause between two fragments; 0 leaves the C# pacing alone. See
    /// [`ExchangeTuning`](crate::ExchangeTuning).
    min_fragment_spacing_ms: u64,
    /// When the local radio last failed to answer [`XBeeService::local_radio_lost`].
    missed_probe: Option<Instant>,
    last_cleanup_ms: Millis,
    connected: bool,
    /// Told of every fragment of the exchange [`SerialService`](crate::SerialService) has it watch.
    pub(crate) progress: ProgressReporter,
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
            peers: HashMap::new(),
            tx_target: None,
            tx_on_credit: false,
            tx_undelivered: false,
            missed_statuses: 0,
            min_fragment_spacing_ms: 0,
            missed_probe: None,
            last_cleanup_ms,
            connected: true,
            progress: ProgressReporter::default(),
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

    /// Where a unicast to `device_id` goes, if one may be tried: its radio is known from a response,
    /// the last unicast to it did not fail, and not too many have before.
    #[must_use]
    pub fn unicast_address(&self, device_id: u8) -> Option<u64> {
        self.peers
            .get(&device_id)
            .filter(|peer| !peer.suspect && self.clock.now_ms() >= peer.paused_until)
            .map(|peer| peer.address)
    }

    /// A unicast to `device_id` did not get through, or got no answer: the next request to it is a
    /// broadcast, whose response shows which radio it has now. The address is still trusted to tell its DONE and
    /// NACK from another radio's.
    pub fn suspect_address(&mut self, device_id: u8) {
        let now = self.clock.now_ms();
        let Some(peer) = self.peers.get_mut(&device_id) else {
            return;
        };
        peer.suspect = true;
        peer.failures += 1;
        if peer.failures >= MAX_UNICAST_FAILURES {
            peer.failures = 0;
            peer.paused_until = now.saturating_add(UNICAST_PAUSE_MS);
        }
        tracing::warn!(
            device_id,
            address = format_args!("{:016X}", peer.address),
            "link: unicast failed, broadcasting"
        );
    }

    /// A broadcast to `device_id` was not answered. That is no better than an unanswered unicast, so
    /// the next attempt may be one again. But a radio not heard at all since the last unicast to it
    /// is forgotten: were the device on another one now, that one's NACKs would be ignored and
    /// nothing it misses repaired.
    pub fn broadcast_unanswered(&mut self, device_id: u8) {
        let Some(peer) = self.peers.get_mut(&device_id) else {
            return;
        };
        peer.suspect = false;
        if !peer.heard {
            self.peers.remove(&device_id);
            tracing::warn!(device_id, "link: radio address forgotten");
        }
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
    ///
    /// Unless `dest_address64` is the broadcast address the message goes out on credit, and falls
    /// back to broadcasting when the module cannot deliver it; see the module doc.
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
        self.tx_on_credit = dest_address64 != BROADCAST_ADDRESS_64;
        self.tx_undelivered = false;
        let target = self.tx_target.filter(|_| self.tx_on_credit);
        if let Some(peer) = target.and_then(|target| self.peers.get_mut(&target)) {
            peer.heard = false;
        }
        // A reset board numbers its messages from 1 again, often repeating ids and bytes, which
        // over a direct cable must not pass for replays: the firmware never sends a whole message
        // twice, so only NACKed fragments can come late, and those never make up all of one. What
        // had already arrived was read against the old memory (`discard_stale_messages`). No
        // radio has this address, so radios keep theirs.
        self.sessions.forget_completed_from(BOARD64);

        let msg_id = plan.msg_id;
        let deadline = start.saturating_add(timeout_ms);
        let acknowledged = self.send_plan(&plan, dest_address64, deadline, done_timeout_ms, reply);

        // The C# `finally`: harmless once a DONE has already removed the session.
        self.sessions.complete_tx_session(msg_id, false);
        self.last_tx_fragment = None;
        self.tx_target = None;
        self.tx_on_credit = false;
        self.transport.forget_tx_statuses();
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
            if !self.transport.has_queued_events() && self.transport.bytes_available()? == 0 {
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
        // Fragments, from the first one, that the module has reported delivered.
        let mut delivered = 0;
        let mut index = 0;
        while let Some(fragment) = plan.fragments.get(index) {
            // C# checks `ct.IsCancellationRequested` before each fragment.
            if self.clock.now_ms() >= deadline {
                return Ok(false);
            }

            let pause_ms = if index < last { spacing_ms } else { 0 };
            if self.tx_on_credit {
                match self.send_on_credit(dest_address64, fragment, pause_ms)? {
                    Credit::Delivered if delivered == index => delivered += 1,
                    Credit::Failed => {
                        self.broadcast_from_here();
                        index = delivered;
                        continue;
                    }
                    Credit::Delivered | Credit::Unknown => {}
                }
            } else {
                self.transport.send_data_no_wait(BROADCAST_ADDRESS_64, fragment)?;
                self.clock.sleep_ms(pause_ms);
            }
            index += 1;
            let now = self.clock.now_ms();
            self.progress
                .moved(ProgressDirection::Tx, index, plan.fragments.len(), now);
        }

        // `session->last_send_tick`: the DONE deadline counts silence from here, not from the
        // start of a send that may have taken seconds to pace out.
        self.last_tx_fragment = Some((plan.msg_id, self.clock.now_ms()));

        let done = self.wait_for_done(plan.msg_id, deadline, done_timeout_ms, reply)?;
        if !done && self.tx_undelivered {
            // Reported after the last fragment: broadcast the whole message after all.
            self.broadcast_from_here();
            return self.send_plan(plan, BROADCAST_ADDRESS_64, deadline, done_timeout_ms, reply);
        }
        Ok(done)
    }

    /// The live message was not delivered as unicasts: the rest of it is broadcast.
    fn broadcast_from_here(&mut self) {
        self.tx_on_credit = false;
        self.tx_undelivered = false;
        if let Some(target) = self.tx_target {
            self.suspect_address(target);
        }
    }

    /// Send a fragment to one radio and wait until the module is done with it, which is when it has
    /// room for the next one.
    ///
    /// A module that does not say is given [`TX_STATUS_WAIT_MS`], and after
    /// [`MAX_MISSED_STATUSES`] of those `blind_pause_ms` instead, so the message goes on either way.
    /// The spacing floor of a push level does not apply: it is there to not overrun the module.
    fn send_on_credit(
        &mut self,
        address64: u64,
        fragment: &[u8],
        blind_pause_ms: u64,
    ) -> Result<Credit, SerialError> {
        if self.missed_statuses >= MAX_MISSED_STATUSES {
            self.transport.send_data_unawaited(address64, fragment)?;
            self.clock.sleep_ms(blind_pause_ms);
            return Ok(Credit::Unknown);
        }

        let written = self.clock.now_ms();
        let status =
            self.transport
                .send_data(address64, fragment, TX_STATUS_WAIT_MS, &self.clock)?;
        let elapsed = self.clock.now_ms().saturating_sub(written);
        // One that came in during the last read, after the time was up, is as good as none: a module
        // that is always this late would pace a long message past its session timeout.
        if status.is_some() && elapsed <= TX_STATUS_WAIT_MS {
            self.missed_statuses = 0;
        } else {
            self.missed_statuses += 1;
            tracing::debug!(missed = self.missed_statuses, elapsed, "link: no TX Status in time");
        }
        let Some(status) = status else {
            return Ok(Credit::Unknown);
        };
        if !status.is_success() {
            tracing::warn!(
                delivery_status = status.delivery_status,
                retries = status.transmit_retry_count,
                "link: fragment not delivered"
            );
            return Ok(Credit::Failed);
        }
        self.clock
            .sleep_ms(MIN_CREDIT_PERIOD_MS.saturating_sub(elapsed));
        Ok(Credit::Delivered)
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
            // A response whose DONE was lost is reassembled in here.
            if events
                .iter()
                .any(|event| matches!(event, ServiceEvent::FragmentActivity { .. }))
            {
                self.note_reply_progress(reply.opens);
            }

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

            if self.tx_undelivered {
                return Ok(false);
            }
        }
    }

    /// Reports how much of the response has arrived, if the watched exchange's is being reassembled.
    /// `opens` is [`Reply::opens`]: fragments of other messages on the PAN are not counted.
    pub(crate) fn note_reply_progress(&mut self, opens: &dyn Fn(&[u8]) -> bool) {
        if !self.progress.is_watching() {
            return;
        }
        let response = self
            .sessions
            .rx_sessions()
            .filter(|session| {
                session
                    .fragment_payloads
                    .first()
                    .and_then(Option::as_deref)
                    .is_some_and(opens)
            })
            .max_by_key(|session| session.last_activity_time);
        if let Some(session) = response {
            let done = session.fragment_payloads.iter().flatten().count();
            let total = session.fragment_payloads.len();
            let now = self.clock.now_ms();
            self.progress.moved(ProgressDirection::Rx, done, total, now);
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
                    for peer in self.peers.values_mut() {
                        peer.heard |= peer.address == rx.source_address64;
                    }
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
                // Of a fragment nobody waits for any more. A failure is still news, and so is that
                // the module reports at all.
                DeviceEvent::TxStatus(status) => {
                    self.missed_statuses = self.missed_statuses.min(MAX_MISSED_STATUSES - 1);
                    self.tx_undelivered |= self.tx_on_credit && !status.is_success();
                }
                // Nothing here awaits an AT response: the reads in `initialize` and
                // `local_radio_lost` wait inside the transport.
                DeviceEvent::AtResponse(_) => {}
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
            .and_then(|target| self.peers.get(&target))
            .is_some_and(|peer| peer.address != source_address)
    }

    /// A response names its sender in `src_id`. Every one is learned from, as a swapped radio
    /// changes the address. Only unicast ids are kept: a broadcast target is never pinned to one
    /// radio. It is also what makes a suspect address good for unicasts again.
    fn learn_address(&mut self, message: &[u8], source_address: u64) {
        let Some(header) = try_parse_response_header(message) else {
            return;
        };
        if let Ok(device_id) = parse_unicast_device_id(i32::from(header.src_id)) {
            let now = self.clock.now_ms();
            let peer = self.peers.entry(device_id).or_insert_with(|| Peer::new(source_address));
            if peer.address != source_address {
                *peer = Peer::new(source_address);
            }
            // The response to a broadcast that had to stand in for a unicast, or that was sent
            // because too many had failed, does not show that unicasts work.
            if !peer.suspect && now >= peer.paused_until {
                peer.failures = 0;
            }
            peer.suspect = false;
        }
    }

    /// `HandleNack`'s retransmission loop, including its `Thread.Sleep(20)` every five frames. A
    /// spacing floor replaces that burst: the radio that lost these frames gets them no faster
    /// than the first time.
    ///
    /// For a message on credit so are these. One that is not delivered is left to the device's next
    /// NACK: the address is good, as this one came from it.
    fn retransmit(&mut self, frames: &[Vec<u8>], dest_address64: u64) -> Result<(), SerialError> {
        if self.tx_on_credit {
            let blind_pause_ms = self.min_fragment_spacing_ms.max(MIN_CREDIT_PERIOD_MS);
            for frame in frames {
                self.send_on_credit(dest_address64, frame, blind_pause_ms)?;
            }
            self.transport.forget_tx_statuses();
            return Ok(());
        }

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
