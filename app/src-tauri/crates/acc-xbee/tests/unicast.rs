//! Unicast motion writes: paced by the module's TX Status, with a broadcast whenever the unicast does
//! not get through.

mod support;

use std::sync::{Arc, Mutex, MutexGuard};

use acc_link::fragment::DONE_TIMEOUT_MS;
use acc_link::{FragmentHeader, FragmentReceiver, FragmentType, RxEvent, SessionManager};
use acc_protocol::serializer::{
    encode_get_files, encode_read_file_chunk, encode_write_file_begin, encode_write_file_chunk,
    encode_write_file_commit,
};
use acc_protocol::{BinaryCommand, HOST_ID};
use acc_xbee::builder::build_frame;
use acc_xbee::frame::{frame_type, BROADCAST_ADDRESS_64};
use acc_xbee::parser::{FrameParser, ParseEvent};
use acc_xbee::port::{SerialLink, READ_TIMEOUT_MS};
use acc_xbee::service::TX_STATUS_WAIT_MS;
use acc_xbee::{Clock, ExchangeTuning, SerialConfig, SerialError, SerialService};

use support::ManualClock;

const DEVICE_ID: u8 = 2;
const OTHER_ID: u8 = 1;
const PATH: &str = "Motion/a.bin";
const ADDRESS: u64 = 0x0013_A200_0000_0002;
const OTHER_ADDRESS: u64 = 0x0013_A200_0000_0001;
/// The radio device 2 had before.
const OLD_ADDRESS: u64 = 0x0013_A200_0000_0099;

const DELIVERED: u8 = 0x00;
const NO_ACK: u8 = 0x21;
const NO_ROUTE: u8 = 0x25;
/// What a unicast fragment takes on the simulated air.
const AIR_MS: u64 = 21;

/// A device with its radio.
struct Board {
    id: u8,
    address: u64,
    receiver: FragmentReceiver,
    sessions: SessionManager,
    answers: u16,
}

impl Board {
    fn new(id: u8, address: u64) -> Self {
        Self {
            id,
            address,
            receiver: FragmentReceiver::new(),
            sessions: SessionManager::new(),
            answers: 0,
        }
    }
}

/// A fragment of a request, as the host handed it to its module.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Sent {
    at_ms: u64,
    dest: u64,
    index: u16,
}

/// When the module reports on the n-th unicast fragment and with which delivery status; `None` is
/// never. Only a fragment reported as delivered is.
type Report = Box<dyn Fn(usize) -> Option<(u64, u8)> + Send>;

/// The host's module and the boards around it.
struct Air {
    clock: ManualClock,
    boards: Vec<Board>,
    report: Report,
    /// Fragments that reach the board's module and not the board, by their position in `sent`.
    lost: Vec<usize>,
    unicasts: usize,
    sent: Vec<Sent>,
    /// `(when, bytes)` for the host, in order of time.
    incoming: Vec<(u64, Vec<u8>)>,
}

impl Air {
    fn new(clock: &ManualClock) -> Self {
        Self {
            clock: clock.clone(),
            boards: vec![Board::new(DEVICE_ID, ADDRESS)],
            report: Box::new(|_| Some((AIR_MS, DELIVERED))),
            lost: Vec::new(),
            unicasts: 0,
            sent: Vec::new(),
            incoming: Vec::new(),
        }
    }

    fn reporting(
        mut self,
        report: impl Fn(usize) -> Option<(u64, u8)> + Send + 'static,
    ) -> Self {
        self.report = Box::new(report);
        self
    }

    fn arrive(&mut self, at_ms: u64, bytes: Vec<u8>) {
        let after = self.incoming.partition_point(|(at, _)| *at <= at_ms);
        self.incoming.insert(after, (at_ms, bytes));
    }

    /// Every board at `dest` hears `rf_data`, and what it says is back 5 ms after the air is free.
    fn deliver(&mut self, dest: u64, rf_data: &[u8]) {
        let now = self.clock.now_ms();
        let back_ms = now + AIR_MS + 5;
        let mut said = Vec::new();
        for board in &mut self.boards {
            if dest != BROADCAST_ADDRESS_64 && dest != board.address {
                continue;
            }
            for event in board.receiver.process_rf_data(&mut board.sessions, rf_data, 1, now) {
                match event {
                    RxEvent::SendDone { frame, .. } | RxEvent::SendNack { frame, .. } => {
                        said.push(support::rx_packet_frame(&frame, board.address));
                    }
                    RxEvent::MessageReceived { data, .. } if data[1] == board.id => {
                        board.answers += 1;
                        let answer = [board.id, HOST_ID, data[2], 0, 0, 0];
                        let fragments = support::fragments_with_msg_id(&answer, board.answers);
                        said.push(support::rx_packet_frame(&fragments[0], board.address));
                    }
                    _ => {}
                }
            }
        }
        for frame in said {
            self.arrive(back_ms, frame);
        }
    }
}

/// The cable to an [`Air`] the test keeps hold of.
struct Cable(Arc<Mutex<Air>>);

impl Air {
    fn write(&mut self, data: &[u8]) {
        for event in FrameParser::new().process_bytes(data) {
            let ParseEvent::Frame(frame) = event else {
                continue;
            };
            assert_eq!(frame.frame_type, frame_type::TX_REQUEST);
            let frame_id = frame.data[0];
            assert_ne!(frame_id, 0, "frame id 0 asks for no TX Status");
            let dest = u64::from_be_bytes(frame.data[1..9].try_into().unwrap());
            let rf_data = &frame.data[13..];
            if rf_data[1] != FragmentType::Data as u8 {
                continue;
            }
            let at_ms = self.clock.now_ms();
            let index = FragmentHeader::read_from(rf_data).expect("a header").frag_idx;
            let lost = self.lost.contains(&self.sent.len());
            self.sent.push(Sent { at_ms, dest, index });
            let mut delivered = true;
            if dest != BROADCAST_ADDRESS_64 {
                let report = (self.report)(self.unicasts);
                self.unicasts += 1;
                delivered = report.is_none_or(|(_, status)| status == DELIVERED);
                if let Some((delay_ms, status)) = report {
                    let status = build_frame(&[0x8B, frame_id, 0xFF, 0xFE, 0, status, 0]);
                    self.arrive(at_ms + delay_ms, status);
                }
            }
            if delivered && !lost {
                self.deliver(dest, rf_data);
            }
        }
    }

    fn read(&mut self, buf: &mut [u8]) -> usize {
        let now = self.clock.now_ms();
        let until = now + READ_TIMEOUT_MS;
        match self.incoming.first() {
            Some((at, _)) if *at <= until => {
                let (at, bytes) = self.incoming.remove(0);
                self.clock.advance(at.saturating_sub(now));
                buf[..bytes.len()].copy_from_slice(&bytes);
                bytes.len()
            }
            _ => {
                self.clock.advance(READ_TIMEOUT_MS);
                0
            }
        }
    }
}

impl SerialLink for Cable {
    fn write_frame(&mut self, data: &[u8]) -> Result<(), SerialError> {
        self.0.lock().unwrap().write(data);
        Ok(())
    }

    fn read_chunk(&mut self, buf: &mut [u8]) -> Result<usize, SerialError> {
        Ok(self.0.lock().unwrap().read(buf))
    }

    fn bytes_available(&mut self) -> Result<usize, SerialError> {
        let air = self.0.lock().unwrap();
        let now = air.clock.now_ms();
        Ok(air.incoming.iter().filter(|(at, _)| *at <= now).map(|(_, bytes)| bytes.len()).sum())
    }

    fn clear_buffers(&mut self) -> Result<(), SerialError> {
        Ok(())
    }
}

struct Host {
    clock: ManualClock,
    air: Arc<Mutex<Air>>,
    service: SerialService<Cable, ManualClock>,
}

impl Host {
    /// A host that has never heard from the device.
    fn new(clock: ManualClock, air: Air) -> Self {
        let air = Arc::new(Mutex::new(air));
        let service = SerialService::new(
            SerialConfig::default(),
            Cable(Arc::clone(&air)),
            clock.clone(),
            Box::new(|| None),
        );
        Self { clock, air, service }
    }

    /// A host to which device 2 last answered from `address`.
    fn knowing(address: u64, clock: ManualClock, mut air: Air) -> Self {
        let answer = [DEVICE_ID, HOST_ID, BinaryCommand::GetFiles.as_u8(), 0, 0, 0];
        let fragments = support::fragments_with_msg_id(&answer, 999);
        air.arrive(0, support::rx_packet_frame(&fragments[0], address));
        let mut host = Self::new(clock, air);
        host.service.xbee_mut().discard_stale_messages().expect("no serial error");
        assert_eq!(host.address(), Some(address));
        host
    }

    fn air(&self) -> MutexGuard<'_, Air> {
        self.air.lock().unwrap()
    }

    fn address(&self) -> Option<u64> {
        self.service.xbee().unicast_address(DEVICE_ID)
    }

    /// Fragments sent since the last call.
    fn take_sent(&mut self) -> Vec<Sent> {
        std::mem::take(&mut self.air().sent)
    }

    /// Whether the device answered, and how long that took.
    async fn ask(&mut self, cmd: BinaryCommand, packet: &[u8]) -> (bool, u64) {
        let start = self.clock.now_ms();
        let answer = self
            .service
            .send_binary_query(DEVICE_ID, cmd, packet)
            .await
            .expect("no serial error");
        (answer.is_some(), self.clock.now_ms() - start)
    }

    /// A chunk of `fragments` fragments.
    async fn chunk(&mut self, fragments: usize) -> (bool, u64) {
        let data = vec![7; fragments * 30 - (HEADER + 2 + PATH.len() + 6)];
        let packet = encode_write_file_chunk(HOST_ID, DEVICE_ID, PATH, 0, &data);
        self.ask(BinaryCommand::WriteFileChunk, &packet).await
    }
}

/// Bytes of a request before its payload.
const HEADER: usize = 5;

fn dests(sent: &[Sent]) -> Vec<u64> {
    sent.iter().map(|sent| sent.dest).collect()
}

fn gaps(sent: &[Sent]) -> Vec<u64> {
    sent.windows(2).map(|pair| pair[1].at_ms - pair[0].at_ms).collect()
}

// ── who gets a unicast ──────────────────────────────────────────────────

#[tokio::test]
async fn the_first_request_is_broadcast_and_teaches_the_address_for_the_rest() {
    let clock = ManualClock::new();
    let mut host = Host::new(clock.clone(), Air::new(&clock));
    assert_eq!(host.address(), None);

    let begin = encode_write_file_begin(HOST_ID, DEVICE_ID, PATH, 9, 0);
    assert!(host.ask(BinaryCommand::WriteFileBegin, &begin).await.0);
    assert_eq!(dests(&host.take_sent()), [BROADCAST_ADDRESS_64]);

    assert!(host.chunk(5).await.0);
    let commit = encode_write_file_commit(HOST_ID, DEVICE_ID, PATH);
    assert!(host.ask(BinaryCommand::WriteFileCommit, &commit).await.0);
    assert_eq!(dests(&host.take_sent()), [ADDRESS; 6]);
}

#[tokio::test]
async fn everything_but_the_motion_writes_stays_a_broadcast() {
    let clock = ManualClock::new();
    let mut host = Host::knowing(ADDRESS, clock.clone(), Air::new(&clock));
    let files = encode_get_files(HOST_ID, DEVICE_ID);
    assert!(host.ask(BinaryCommand::GetFiles, &files).await.0);
    let read = encode_read_file_chunk(HOST_ID, DEVICE_ID, PATH, 0, 100);
    assert!(host.ask(BinaryCommand::ReadFileChunk, &read).await.0);
    assert_eq!(dests(&host.take_sent()), [BROADCAST_ADDRESS_64; 2]);
}

// ── pacing ──────────────────────────────────────────────────────────────

#[tokio::test]
async fn each_fragment_follows_the_status_of_the_one_before() {
    // The module takes 21 ms for a fragment, except for the third.
    let clock = ManualClock::new();
    let air = Air::new(&clock)
        .reporting(|n| Some((if n == 2 { 90 } else { AIR_MS }, DELIVERED)));
    let mut host = Host::knowing(ADDRESS, clock, air);
    // A level's spacing floor is for blind sending.
    host.service.set_exchange_tuning(ExchangeTuning {
        min_fragment_spacing_ms: 60,
        ..ExchangeTuning::default()
    });

    assert!(host.chunk(6).await.0);
    let sent = host.take_sent();
    assert_eq!(dests(&sent), [ADDRESS; 6]);
    assert_eq!(gaps(&sent), [21, 21, 90, 21, 21]);
}

#[tokio::test]
async fn a_status_that_is_there_at_once_does_not_flood_the_board() {
    let clock = ManualClock::new();
    let air = Air::new(&clock).reporting(|_| Some((0, DELIVERED)));
    let mut host = Host::knowing(ADDRESS, clock, air);
    assert!(host.chunk(4).await.0);
    assert_eq!(gaps(&host.take_sent()), [10, 10, 10]);
}

#[tokio::test]
async fn a_broadcast_keeps_its_fixed_pauses() {
    let clock = ManualClock::new();
    let mut host = Host::new(clock.clone(), Air::new(&clock));
    assert!(host.chunk(12).await.0);
    let sent = host.take_sent();
    assert_eq!(dests(&sent), [BROADCAST_ADDRESS_64; 12]);
    assert_eq!(gaps(&sent), [15; 11]);
}

/// 60 fragments: 30 ms apart, but for the few that waited in vain. Later messages do not try again.
#[tokio::test]
async fn a_module_that_never_reports_costs_three_waits_and_no_more() {
    let clock = ManualClock::new();
    let mut host = Host::knowing(ADDRESS, clock.clone(), Air::new(&clock).reporting(|_| None));
    let wait = TX_STATUS_WAIT_MS;
    for waits in [3, 0, 0] {
        assert!(host.chunk(60).await.0);
        let sent = host.take_sent();
        assert_eq!(dests(&sent), [ADDRESS; 60]);
        let mut expected = vec![30; 59];
        expected[..waits].fill(wait);
        assert_eq!(gaps(&sent), expected);
    }
}

/// The first report seen puts the message after it back on credit.
#[tokio::test]
async fn a_module_that_starts_to_report_is_paced_by_it_again() {
    let clock = ManualClock::new();
    let air = Air::new(&clock).reporting(|n| (n >= 20).then_some((AIR_MS, DELIVERED)));
    let mut host = Host::knowing(ADDRESS, clock, air);
    for expected in [[200, 200, 200, 10], [10; 4], [10; 4], [10; 4], [10; 4], [21; 4]] {
        assert!(host.chunk(5).await.0);
        assert_eq!(gaps(&host.take_sent()), expected);
    }
}

/// Every status is 250 ms late, so each comes while a later fragment's is awaited.
#[tokio::test]
async fn late_statuses_are_not_taken_for_the_next_fragments() {
    let clock = ManualClock::new();
    let air = Air::new(&clock).reporting(|_| Some((TX_STATUS_WAIT_MS + 50, DELIVERED)));
    let mut host = Host::knowing(ADDRESS, clock, air);
    let (answered, _) = host.chunk(6).await;
    assert!(answered);
    // The second one's own status turns up in a read that began in time, and still counts as late.
    assert_eq!(gaps(&host.take_sent()), [200, 250, 200, 10, 10]);
}

#[tokio::test]
async fn repairs_go_out_on_credit_too() {
    let clock = ManualClock::new();
    let mut air = Air::new(&clock);
    air.lost = vec![1, 2, 3];
    let mut host = Host::knowing(ADDRESS, clock, air);
    assert!(host.chunk(6).await.0);
    let sent = host.take_sent();
    let indices: Vec<u16> = sent.iter().map(|sent| sent.index).collect();
    assert_eq!(indices, [0, 1, 2, 3, 4, 5, 1, 2, 3]);
    assert_eq!(dests(&sent), [ADDRESS; 9]);
    assert_eq!(gaps(&sent[6..]), [21, 21]);
}

// ── a unicast that does not get through ─────────────────────────────────

/// The module reports the fourth fragment undelivered: it and the rest are broadcast, and the
/// answer to that makes the address good again.
#[tokio::test]
async fn an_undelivered_fragment_and_the_rest_are_broadcast() {
    let clock = ManualClock::new();
    let air = Air::new(&clock)
        .reporting(|n| Some((AIR_MS, if n == 3 { NO_ACK } else { DELIVERED })));
    let mut host = Host::knowing(ADDRESS, clock, air);

    assert!(host.chunk(6).await.0);
    let sent = host.take_sent();
    let expected = [
        (ADDRESS, 0),
        (ADDRESS, 1),
        (ADDRESS, 2),
        (ADDRESS, 3),
        (BROADCAST_ADDRESS_64, 3),
        (BROADCAST_ADDRESS_64, 4),
        (BROADCAST_ADDRESS_64, 5),
    ];
    let got: Vec<_> = sent.iter().map(|sent| (sent.dest, sent.index)).collect();
    assert_eq!(got, expected);

    assert_eq!(host.address(), Some(ADDRESS));
    assert!(host.chunk(6).await.0);
    assert_eq!(dests(&host.take_sent()), [ADDRESS; 6]);
}

/// The failure of a fragment whose own wait had ended goes back to that fragment.
#[tokio::test]
async fn a_late_failure_is_repaired_from_the_fragment_it_is_about() {
    let clock = ManualClock::new();
    let air = Air::new(&clock).reporting(|n| match n {
        1 => Some((TX_STATUS_WAIT_MS + 10, NO_ACK)),
        _ => Some((AIR_MS, DELIVERED)),
    });
    let mut host = Host::knowing(ADDRESS, clock, air);
    assert!(host.chunk(5).await.0);
    let got: Vec<_> = host.take_sent().iter().map(|sent| (sent.dest, sent.index)).collect();
    let unicast = [0, 1, 2].map(|index| (ADDRESS, index));
    let broadcast = [1, 2, 3, 4].map(|index| (BROADCAST_ADDRESS_64, index));
    assert_eq!(got, [&unicast[..], &broadcast[..]].concat());
}

/// ...and when it was the last fragment, the message is broadcast without waiting for the DONE.
#[tokio::test]
async fn a_failure_reported_after_the_last_fragment_is_acted_on_at_once() {
    let clock = ManualClock::new();
    let air = Air::new(&clock).reporting(|_| Some((TX_STATUS_WAIT_MS + 60, NO_ROUTE)));
    let mut host = Host::knowing(OLD_ADDRESS, clock, air);
    let commit = encode_write_file_commit(HOST_ID, DEVICE_ID, PATH);
    let (answered, took_ms) = host.ask(BinaryCommand::WriteFileCommit, &commit).await;
    assert!(answered);
    assert!(took_ms < DONE_TIMEOUT_MS / 2, "{took_ms} ms");
    assert_eq!(dests(&host.take_sent()), [OLD_ADDRESS, BROADCAST_ADDRESS_64]);
}

/// The device got another radio: nobody at the old address, and the module says so.
#[tokio::test]
async fn a_replaced_radio_is_found_by_the_broadcast_and_unicast_to_from_then_on() {
    let clock = ManualClock::new();
    let air = Air::new(&clock)
        .reporting(|n| Some(if n == 0 { (150, NO_ROUTE) } else { (AIR_MS, DELIVERED) }));
    let mut host = Host::knowing(OLD_ADDRESS, clock, air);

    let (answered, took_ms) = host.chunk(6).await;
    assert!(answered);
    assert!(took_ms < 150 + 300, "{took_ms} ms");
    let sent = host.take_sent();
    assert_eq!(sent[0].dest, OLD_ADDRESS);
    assert_eq!(dests(&sent[1..]), [BROADCAST_ADDRESS_64; 6]);

    assert_eq!(host.address(), Some(ADDRESS));
    assert!(host.chunk(6).await.0);
    assert_eq!(dests(&host.take_sent()), [ADDRESS; 6]);
}

/// Two devices swapped their radios: the unicast is delivered and DONE, by the wrong device. The
/// caller gets the port back before the broadcast, as a Stop may be waiting for it.
#[tokio::test]
async fn swapped_radios_are_found_by_the_next_attempt() {
    let clock = ManualClock::new();
    let mut air = Air::new(&clock);
    air.boards.push(Board::new(OTHER_ID, OTHER_ADDRESS));
    let mut host = Host::knowing(OTHER_ADDRESS, clock, air);

    let (answered, took_ms) = host.chunk(6).await;
    assert!(!answered);
    assert!(took_ms < 2_500, "one response timeout: {took_ms} ms");
    assert_eq!(dests(&host.take_sent()), [OTHER_ADDRESS; 6]);

    assert!(host.chunk(6).await.0);
    assert_eq!(dests(&host.take_sent()), [BROADCAST_ADDRESS_64; 6]);

    assert!(host.chunk(6).await.0);
    assert_eq!(dests(&host.take_sent()), [ADDRESS; 6]);
}

/// A device whose radio is heard but whose response is not: every other attempt is a broadcast, and
/// after three unicasts in vain all are.
#[tokio::test]
async fn unanswered_attempts_alternate_until_unicasts_pause() {
    let clock = ManualClock::new();
    let mut air = Air::new(&clock);
    // Another device has the radio: its DONE is heard, and the target is off.
    air.boards = vec![Board::new(OTHER_ID, OTHER_ADDRESS)];
    let mut host = Host::knowing(OTHER_ADDRESS, clock, air);
    let commit = encode_write_file_commit(HOST_ID, DEVICE_ID, PATH);
    let mut went = Vec::new();
    for _ in 0..7 {
        assert!(!host.ask(BinaryCommand::WriteFileCommit, &commit).await.0);
        went.extend(dests(&host.take_sent()));
    }
    let (unicast, broadcast) = (OTHER_ADDRESS, BROADCAST_ADDRESS_64);
    assert_eq!(went, [unicast, broadcast, unicast, broadcast, unicast, broadcast, broadcast]);
}

/// Nothing at all answers: one unicast, then broadcasts, and a radio that is never heard of is not
/// allowed to stand in the way of its successor's NACKs.
#[tokio::test]
async fn an_address_nothing_is_heard_from_is_forgotten() {
    let clock = ManualClock::new();
    let mut air = Air::new(&clock).reporting(|_| None);
    air.boards.clear();
    let mut host = Host::knowing(OLD_ADDRESS, clock.clone(), air);
    let commit = encode_write_file_commit(HOST_ID, DEVICE_ID, PATH);
    for dest in [OLD_ADDRESS, BROADCAST_ADDRESS_64, BROADCAST_ADDRESS_64] {
        assert!(!host.ask(BinaryCommand::WriteFileCommit, &commit).await.0);
        assert_eq!(dests(&host.take_sent()), [dest]);
        assert_eq!(host.address(), None);
    }

    // The device is back on a new radio, and a hole in its first message is repaired.
    host.air().boards = vec![Board::new(DEVICE_ID, ADDRESS)];
    host.air().lost = vec![2];
    assert!(host.chunk(6).await.0);
    let sent = host.take_sent();
    assert_eq!(dests(&sent[..6]), [BROADCAST_ADDRESS_64; 6]);
    assert_eq!((sent[6].dest, sent[6].index), (ADDRESS, 2));
}

/// Where broadcasts arrive and unicasts never do, not every request pays for finding that out.
#[tokio::test]
async fn after_three_failures_unicasts_pause_for_a_minute() {
    let clock = ManualClock::new();
    let air = Air::new(&clock).reporting(|_| Some((AIR_MS, NO_ACK)));
    let mut host = Host::knowing(ADDRESS, clock.clone(), air);
    let commit = encode_write_file_commit(HOST_ID, DEVICE_ID, PATH);
    let mut tried = Vec::new();
    for _ in 0..6 {
        assert!(host.ask(BinaryCommand::WriteFileCommit, &commit).await.0);
        tried.push(host.take_sent()[0].dest == ADDRESS);
    }
    assert_eq!(tried, [true, true, true, false, false, false]);
    clock.advance(60_000);
    assert!(host.ask(BinaryCommand::WriteFileCommit, &commit).await.0);
    assert_eq!(host.take_sent()[0].dest, ADDRESS);
}
