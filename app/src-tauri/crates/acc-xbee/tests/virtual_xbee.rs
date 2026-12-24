//! The direct cable: `VirtualXBeeLink` against an in-memory wire, then under the whole service
//! against a fake board, in memory and over a real PTY.

#[path = "support/fake_board.rs"]
mod fake_board;

use std::collections::VecDeque;
use std::io;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use acc_core::traffic::{TrafficDirection, TrafficTap};
use acc_link::{FragmentTransmitter, SessionManager};
use acc_protocol::{BinaryCommand, BinaryMotionAction};
use acc_xbee::builder::build_frame;
use acc_xbee::frame::{frame_type, FramePayload, BROADCAST_ADDRESS_64};
use acc_xbee::parser::{FrameParser, ParseEvent};
use acc_xbee::port::SerialLink;
use acc_xbee::service::ServiceEvent;
use acc_xbee::virtual_xbee::RESYNC_BYTES;
use acc_xbee::{
    is_link_lost, SerialConfig, SerialError, SerialService, SystemClock, VirtualXBeeLink,
    XBeeService, BOARD64, HOST64,
};
use fake_board::{tx_request, FakeBoard};

/// Every byte API Mode 2 escapes.
const SPECIAL: [u8; 4] = [0x7E, 0x7D, 0x11, 0x13];

/// The cable as the adapter sees it.
#[derive(Default)]
struct Wire {
    /// Chunks the next reads return, one each.
    incoming: VecDeque<Vec<u8>>,
    /// One entry per write.
    written: Vec<Vec<u8>>,
    unplugged: bool,
    cleared: usize,
    board: Option<FakeBoard>,
}

#[derive(Clone, Default)]
struct Cable(Arc<Mutex<Wire>>);

impl Cable {
    fn with_board(id: u8) -> Self {
        let cable = Self::default();
        cable.wire().board = Some(FakeBoard::new(id));
        cable
    }

    fn wire(&self) -> std::sync::MutexGuard<'_, Wire> {
        self.0.lock().unwrap()
    }

    fn arrives(&self, bytes: &[u8]) {
        self.wire().incoming.push_back(bytes.to_vec());
    }
}

fn gone() -> io::Error {
    io::Error::other("peer gone")
}

impl SerialLink for Cable {
    fn write_frame(&mut self, data: &[u8]) -> Result<(), SerialError> {
        let mut wire = self.wire();
        if wire.unplugged {
            return Err(SerialError::Write(gone()));
        }
        wire.written.push(data.to_vec());
        let reply = wire.board.as_mut().map(|board| board.feed(data));
        if let Some(reply) = reply.filter(|reply| !reply.is_empty()) {
            wire.incoming.push_back(reply);
        }
        Ok(())
    }

    fn read_chunk(&mut self, buf: &mut [u8]) -> Result<usize, SerialError> {
        let mut wire = self.wire();
        if wire.unplugged {
            return Err(SerialError::Read(gone()));
        }
        let Some(mut chunk) = wire.incoming.pop_front() else {
            drop(wire);
            std::thread::sleep(Duration::from_millis(1));
            return Ok(0);
        };
        let count = buf.len().min(chunk.len());
        buf[..count].copy_from_slice(&chunk[..count]);
        if count < chunk.len() {
            wire.incoming.push_front(chunk.split_off(count));
        }
        Ok(count)
    }

    fn bytes_available(&mut self) -> Result<usize, SerialError> {
        Ok(self.wire().incoming.iter().map(Vec::len).sum())
    }

    fn clear_buffers(&mut self) -> Result<(), SerialError> {
        let mut wire = self.wire();
        wire.incoming.clear();
        wire.cleared += 1;
        Ok(())
    }
}

/// The frames in `bytes` as `(type, data after the type)`; any parse error fails the test.
fn frames(bytes: &[u8]) -> Vec<(u8, Vec<u8>)> {
    FrameParser::new()
        .process_bytes(bytes)
        .into_iter()
        .map(|event| match event {
            ParseEvent::Frame(frame) => (frame.frame_type, frame.data),
            ParseEvent::Error(err) => panic!("bad frame: {err:?}"),
        })
        .collect()
}

/// Everything the adapter has for ACC, read `chunk` bytes at a time until a read finds nothing.
fn drain(link: &mut VirtualXBeeLink<Cable>, chunk: usize) -> Vec<u8> {
    let mut out = Vec::new();
    let mut buf = vec![0u8; chunk];
    loop {
        let count = link.read_chunk(&mut buf).expect("a read");
        if count == 0 && link.bytes_available().expect("a count") == 0 {
            return out;
        }
        out.extend_from_slice(&buf[..count]);
    }
}

fn link_over(cable: &Cable) -> VirtualXBeeLink<Cable> {
    VirtualXBeeLink::new(cable.clone())
}

/// What ACC writes: a TX Request for the board.
fn acc_tx(frame_id: u8, dest: u64, rf_data: &[u8]) -> Vec<u8> {
    tx_request(frame_id, dest, rf_data)
}

fn acc_at(frame_id: u8, command: &[u8; 2]) -> Vec<u8> {
    build_frame(&[frame_type::AT_COMMAND, frame_id, command[0], command[1]])
}

fn data_of_rx_packet(data: &[u8]) -> (u64, &[u8]) {
    let source = u64::from_be_bytes(data[..8].try_into().unwrap());
    assert_eq!(data[8..10], [0xFF, 0xFE]);
    (source, &data[11..])
}

/// No unescaped special byte after the start delimiter.
fn assert_escaped(frame: &[u8]) {
    assert_eq!(frame[0], 0x7E);
    assert!(
        !frame[1..]
            .iter()
            .any(|byte| [0x7E, 0x11, 0x13].contains(byte)),
        "{frame:02X?}"
    );
}

#[test]
fn the_virtual_addresses_need_no_escaping_and_are_not_digis() {
    for address in [HOST64, BOARD64] {
        let bytes = address.to_be_bytes();
        assert!(
            !bytes.iter().any(|byte| SPECIAL.contains(byte)),
            "{address:016X}"
        );
        assert_ne!(bytes[..4], [0x00, 0x13, 0xA2, 0x00]);
        assert_ne!(address, 0);
        assert_ne!(address, BROADCAST_ADDRESS_64);
    }
    assert_ne!(HOST64, BOARD64);
}

#[test]
fn a_request_reaches_the_board_as_an_rx_packet_and_is_then_reported_sent() {
    let cable = Cable::default();
    let mut link = link_over(&cable);
    let rf: Vec<u8> = SPECIAL.to_vec();

    link.write_frame(&acc_tx(7, BOARD64, &rf)).unwrap();

    let written = cable.wire().written.clone();
    assert_eq!(written.len(), 1);
    assert_escaped(&written[0]);
    let [(kind, data)] = &frames(&written[0])[..] else {
        panic!("one frame");
    };
    assert_eq!(*kind, frame_type::RX_PACKET);
    assert_eq!(data_of_rx_packet(data), (HOST64, &rf[..]));
    assert_eq!(data[10], 0x01, "a unicast");
    assert_eq!(
        frames(&drain(&mut link, 64)),
        [(frame_type::TX_STATUS, vec![7, 0xFF, 0xFE, 0, 0, 0])]
    );

    link.write_frame(&acc_tx(0, BROADCAST_ADDRESS_64, &rf))
        .unwrap();
    assert_eq!(
        frames(&cable.wire().written[1])[0].1[10],
        0x02,
        "a broadcast"
    );
    assert!(
        drain(&mut link, 64).is_empty(),
        "frame id 0 asks for no status"
    );
}

#[test]
fn special_bytes_are_escaped_in_every_field() {
    let cable = Cable::default();
    let mut link = link_over(&cable);

    // Frame id, both ways. 0x7D, 0x7E, 0x11, 0x13 all come back intact.
    for frame_id in SPECIAL {
        link.write_frame(&acc_tx(frame_id, BOARD64, b"x")).unwrap();
        let status = drain(&mut link, 64);
        assert_escaped(&status);
        assert_eq!(frames(&status)[0].1[0], frame_id);

        link.write_frame(&acc_at(frame_id, b"SH")).unwrap();
        let response = drain(&mut link, 64);
        assert_escaped(&response);
        assert_eq!(frames(&response)[0].1[0], frame_id);
    }

    // Length byte: a 0x90 of 0x11 and of 0x13 bytes of frame data (12 + rf), and RF data.
    for length in [0x11, 0x13, 0x7D, 0x7E] {
        let rf = vec![0x7E; length - 12];
        link.write_frame(&acc_tx(0, BOARD64, &rf)).unwrap();
        let down = cable.wire().written.last().unwrap().clone();
        assert_escaped(&down);
        assert_eq!(frames(&down)[0].1.len() + 1, length);

        cable.arrives(&tx_request(0, HOST64, &rf));
        let up = drain(&mut link, 1024);
        assert_escaped(&up);
        assert_eq!(data_of_rx_packet(&frames(&up)[0].1), (BOARD64, &rf[..]));
    }

    // Checksum byte: every value, so each special one occurs, in both directions.
    for byte in 0..=255u8 {
        link.write_frame(&acc_tx(0, BOARD64, &[byte])).unwrap();
        let down = cable.wire().written.last().unwrap().clone();
        assert_escaped(&down);
        assert_eq!(data_of_rx_packet(&frames(&down)[0].1).1, [byte]);

        cable.arrives(&tx_request(0, HOST64, &[byte]));
        let up = drain(&mut link, 1024);
        assert_escaped(&up);
        assert_eq!(data_of_rx_packet(&frames(&up)[0].1).1, [byte]);
    }
}

#[test]
fn a_board_frame_split_at_any_byte_arrives_whole() {
    let rf: Vec<u8> = SPECIAL
        .iter()
        .chain(b"payload")
        .copied()
        .chain(SPECIAL)
        .collect();
    let wire = tx_request(0, HOST64, &rf);
    assert!(wire.contains(&0x7D), "the frame has escape pairs to split");

    for split in 1..wire.len() {
        let cable = Cable::default();
        let mut link = link_over(&cable);
        cable.arrives(&wire[..split]);
        cable.arrives(&wire[split..]);
        let up = drain(&mut link, 1024);
        assert_eq!(
            data_of_rx_packet(&frames(&up)[0].1),
            (BOARD64, &rf[..]),
            "split at {split}"
        );
    }

    // One byte per read, out through a one-byte buffer, two frames in order.
    let cable = Cable::default();
    let mut link = link_over(&cable);
    for byte in wire.iter().chain(&tx_request(0, HOST64, b"second")) {
        cable.arrives(&[*byte]);
    }
    let mut up = Vec::new();
    let mut buf = [0u8; 1];
    while !cable.wire().incoming.is_empty() || link.bytes_available().unwrap() > 0 {
        let count = link.read_chunk(&mut buf).unwrap();
        up.extend_from_slice(&buf[..count]);
    }
    let packets = frames(&up);
    assert_eq!(packets.len(), 2);
    assert_eq!(data_of_rx_packet(&packets[0].1).1, &rf[..]);
    assert_eq!(data_of_rx_packet(&packets[1].1).1, b"second");
}

#[test]
fn queued_answers_keep_their_order_and_come_before_the_port() {
    let cable = Cable::default();
    let mut link = link_over(&cable);
    cable.arrives(&tx_request(0, HOST64, b"board"));

    link.write_frame(&acc_tx(1, BOARD64, b"a")).unwrap();
    link.write_frame(&acc_at(2, b"SL")).unwrap();
    link.write_frame(&acc_tx(3, BOARD64, b"b")).unwrap();

    let kinds: Vec<(u8, u8)> = frames(&drain(&mut link, 3))
        .iter()
        .map(|(kind, data)| (*kind, data[0]))
        .collect();
    assert_eq!(
        kinds,
        [
            (frame_type::TX_STATUS, 1),
            (frame_type::AT_COMMAND_RESPONSE, 2),
            (frame_type::TX_STATUS, 3),
            // Byte 0 of a 0x90 is the top of the source address.
            (frame_type::RX_PACKET, BOARD64.to_be_bytes()[0]),
        ]
    );
}

#[test]
fn at_commands_are_answered_here_and_never_reach_the_board() {
    let cable = Cable::default();
    let mut service = XBeeService::new(link_over(&cable), SystemClock::new());

    assert_eq!(service.initialize().unwrap(), HOST64);

    // Only the resync went down the cable.
    assert_eq!(cable.wire().written, [vec![0u8; RESYNC_BYTES]]);

    let mut link = link_over(&cable);
    link.write_frame(&acc_at(9, b"ZZ")).unwrap();
    assert_eq!(
        frames(&drain(&mut link, 64)),
        [(frame_type::AT_COMMAND_RESPONSE, vec![9, b'Z', b'Z', 2])]
    );
    link.write_frame(&acc_at(0, b"SH")).unwrap();
    assert!(
        drain(&mut link, 64).is_empty(),
        "frame id 0 asks for no response"
    );
}

#[test]
fn a_board_that_asks_its_xbee_something_is_answered() {
    let cable = Cable::default();
    let mut link = link_over(&cable);
    cable.arrives(&acc_at(4, b"SL"));
    cable.arrives(&tx_request(5, HOST64, b"data"));

    let up = frames(&drain(&mut link, 1024));

    // ACC sees the data alone.
    assert_eq!(up.len(), 1);
    assert_eq!(data_of_rx_packet(&up[0].1), (BOARD64, &b"data"[..]));
    let written = cable.wire().written.clone();
    let down: Vec<_> = written.iter().flat_map(|frame| frames(frame)).collect();
    let mut at = vec![4, b'S', b'L', 0];
    at.extend_from_slice(&BOARD64.to_be_bytes()[4..]);
    assert_eq!(
        down,
        [
            (frame_type::AT_COMMAND_RESPONSE, at),
            (frame_type::TX_STATUS, vec![5, 0xFF, 0xFE, 0, 0, 0]),
        ]
    );
}

#[test]
fn an_echo_of_what_was_written_is_not_the_board() {
    let cable = Cable::default();
    let mut link = link_over(&cable);
    link.write_frame(&acc_tx(0, BOARD64, b"looped")).unwrap();
    let echo = cable.wire().written[0].clone();
    cable.arrives(&echo);

    assert!(drain(&mut link, 1024).is_empty());
}

#[test]
fn clearing_drops_what_is_half_done_and_resynchronises_the_board() {
    let cable = Cable::default();
    let mut link = link_over(&cable);
    let cut = tx_request(0, HOST64, b"cut short");
    cable.arrives(&cut[..10]);
    link.write_frame(&acc_tx(1, BOARD64, b"q")).unwrap();
    assert!(!drain(&mut link, 1024).is_empty());
    link.write_frame(&acc_tx(2, BOARD64, b"q")).unwrap();

    link.clear_buffers().unwrap();

    assert!(
        drain(&mut link, 1024).is_empty(),
        "the queued status is gone"
    );
    assert_eq!(cable.wire().cleared, 1);
    assert_eq!(
        cable.wire().written.last().unwrap(),
        &vec![0u8; RESYNC_BYTES]
    );
    // The half frame is forgotten: its tail is noise, and the next frame is whole.
    cable.arrives(&cut[10..]);
    cable.arrives(&tx_request(0, HOST64, b"next"));
    let up = frames(&drain(&mut link, 1024));
    assert_eq!(up.len(), 1);
    assert_eq!(data_of_rx_packet(&up[0].1).1, b"next");

    // The zeros leave a board parser that was inside the longest frame ready for the next one.
    let mut board = FrameParser::new();
    board.process_bytes(&[0x7E, 0x01, 0x00, 0x90]);
    board.process_bytes(&[0u8; RESYNC_BYTES]);
    let after = board.process_bytes(&build_frame(&[frame_type::RX_PACKET; 20]));
    assert!(after.iter().any(|event| matches!(
        event,
        ParseEvent::Frame(frame) if frame.frame_type == frame_type::RX_PACKET
            && matches!(frame.payload, FramePayload::RxPacket(_))
    )));
}

#[test]
fn unplugging_is_a_lost_link_and_reports_nothing_as_sent() {
    let cable = Cable::default();
    let mut link = link_over(&cable);
    cable.wire().unplugged = true;

    let write = link.write_frame(&acc_tx(1, BOARD64, b"x")).unwrap_err();
    assert!(is_link_lost(&write), "{write}");
    assert_eq!(
        link.bytes_available().unwrap(),
        0,
        "no status for a failed write"
    );
    let read = link.read_chunk(&mut [0u8; 64]).unwrap_err();
    assert!(is_link_lost(&read), "{read}");
}

#[test]
fn the_wire_tap_records_the_bytes_on_the_cable() {
    let cable = Cable::default();
    let tap = Arc::new(TrafficTap::with_capture(16, true));
    let mut link = link_over(&cable).with_wire_tap(tap.clone());
    let up = tx_request(0, HOST64, b"up");
    cable.arrives(&up);
    link.write_frame(&acc_tx(1, BOARD64, b"down")).unwrap();
    drain(&mut link, 1024);
    drain(&mut link, 1024);

    let entries = tap.snapshot();
    let of = |direction| {
        entries
            .iter()
            .filter(|entry| entry.direction == direction)
            .map(|entry| entry.line.clone())
            .collect::<Vec<_>>()
    };
    let hex = |bytes: &[u8]| {
        bytes
            .iter()
            .map(|byte| format!("{byte:02X}"))
            .collect::<Vec<_>>()
            .join(" ")
    };
    assert_eq!(of(TrafficDirection::Tx), [hex(&cable.wire().written[0])]);
    assert_eq!(of(TrafficDirection::Rx), [hex(&up)]);
}

// ── the whole service over the adapter ─────────────────────────────────

fn service<L: SerialLink>(link: L) -> SerialService<VirtualXBeeLink<L>, SystemClock> {
    let mut service = SerialService::new(
        SerialConfig {
            virtual_mode: false,
            response_timeout_ms: 500,
        },
        VirtualXBeeLink::new(link),
        SystemClock::new(),
        Box::new(|| None),
    );
    service.connect().expect("a connect");
    service
}

/// Discovery, then ordinary traffic to the id it found: single and multi fragment replies, a
/// fire-and-forget command, and another id that nothing answers.
async fn talk_to_the_board<L: SerialLink>(
    service: &mut SerialService<VirtualXBeeLink<L>, SystemClock>,
) {
    assert!(service.last_reply_at().is_none());

    let board = service
        .discover_device()
        .await
        .unwrap()
        .expect("the board answers 0xFF");
    assert_eq!(board.id, 12);
    assert_eq!(board.address64, BOARD64);
    assert!(service.last_reply_at().is_some());
    assert_eq!(service.xbee().unicast_address(12), Some(BOARD64));

    assert!(service.ping_device(12).await.unwrap().is_some());
    assert!(!service.get_motors(12).await.unwrap().is_empty());
    assert!(service
        .motion_ctrl(12, BinaryMotionAction::Play, None)
        .await
        .unwrap());
    assert!(service.ping_device(13).await.unwrap().is_none());
}

#[tokio::test(flavor = "multi_thread")]
async fn the_service_finds_and_drives_the_board_through_the_adapter() {
    let cable = Cable::with_board(12);
    let mut service = service(cable.clone());

    talk_to_the_board(&mut service).await;

    let wire = cable.wire();
    let board = wire.board.as_ref().unwrap();
    assert!(board.sources.iter().all(|&source| source == HOST64));
    assert_eq!(board.requests[0], (0xFF, BinaryCommand::Ping.as_u8()));
}

#[tokio::test(flavor = "multi_thread")]
async fn a_silent_board_answers_nothing_while_the_port_stays_up() {
    let cable = Cable::default();
    let mut service = service(cable.clone());
    let since = Instant::now();

    assert!(service.discover_device().await.unwrap().is_none());
    assert!(service.ping_device(1).await.unwrap().is_none());

    assert!(service.last_reply_at().is_none());
    assert!(service.is_connected());
    // The adapter still answers AT, so the XBee-only "local radio lost" never fires.
    assert!(!service.local_radio_lost(since).await.unwrap());
    assert!(!service.local_radio_lost(Instant::now()).await.unwrap());

    // Powered up again, it is found on the same open port.
    cable.wire().board = Some(FakeBoard::new(3));
    assert_eq!(service.discover_device().await.unwrap().unwrap().id, 3);
}

// ── what is remembered of the board's replies ──────────────────────────

/// A reset board numbers its messages from 1 again, and its PONG is the same bytes as before.
#[tokio::test(flavor = "multi_thread")]
async fn a_reset_board_is_heard_on_the_first_ping() {
    let cable = Cable::with_board(12);
    let mut service = service(cable.clone());

    // Few messages and many: the reused ids are recent ones, or far behind.
    for earlier in [1, 4, 40] {
        cable.wire().board = Some(FakeBoard::new(12));
        for _ in 0..earlier {
            assert!(service.ping_device(12).await.unwrap().is_some());
        }
        cable.wire().board = Some(FakeBoard::new(12));

        let answered = service.ping_device(12).await.unwrap().is_some();
        assert!(answered, "reset after {earlier} messages");
    }
}

/// The fragments of the board's first message.
fn board_message(data: &[u8]) -> Vec<Vec<u8>> {
    FragmentTransmitter::new()
        .begin_send(&mut SessionManager::new(), data, 0)
        .expect("a test message fits")
        .fragments
}

fn board_says(cable: &Cable, fragments: &[Vec<u8>]) {
    for fragment in fragments {
        cable.arrives(&tx_request(0, HOST64, fragment));
    }
}

type CabledXbee = XBeeService<VirtualXBeeLink<Cable>, SystemClock>;

/// Reads everything the board has sent and counts the messages delivered.
fn delivered(service: &mut CabledXbee) -> usize {
    let mut count = 0;
    loop {
        let events = service.pump().expect("the port works");
        count += events
            .iter()
            .filter(|event| matches!(event, ServiceEvent::MessageReceived { .. }))
            .count();
        if service.link().inner().wire().incoming.is_empty() {
            return count;
        }
    }
}

/// A request nothing answers.
fn request(service: &mut CabledXbee) {
    let sent = service.send_message(b"PING", BROADCAST_ADDRESS_64, 20, 10);
    assert!(!sent.expect("the port works"), "no DONE");
}

#[test]
fn a_late_retransmission_on_the_cable_is_not_delivered_twice() {
    let cable = Cable::default();
    let mut service = XBeeService::new(link_over(&cable), SystemClock::new());
    let reply = board_message(&[0x5A; 70]);
    board_says(&cable, &reply);
    assert_eq!(delivered(&mut service), 1);

    // Sent again for a NACK, and read before the next request: a duplicate.
    board_says(&cable, &reply[1..]);
    assert_eq!(delivered(&mut service), 0);
    assert_eq!(service.session_counts(), (0, 0));

    // Still on its way when the next request has gone out: part of a message, never all of it.
    request(&mut service);
    board_says(&cable, &reply[1..]);
    assert_eq!(delivered(&mut service), 0);
}

#[test]
fn a_request_on_the_cable_keeps_a_half_received_reply() {
    let cable = Cable::default();
    let mut service = XBeeService::new(link_over(&cable), SystemClock::new());
    let reply = board_message(&[0x5A; 70]);
    board_says(&cable, &reply[..1]);
    assert_eq!(delivered(&mut service), 0);

    request(&mut service);
    board_says(&cable, &reply[1..]);

    assert_eq!(delivered(&mut service), 1);
}

#[tokio::test(flavor = "multi_thread")]
async fn unplugging_during_a_request_is_an_error_not_a_silent_board() {
    let cable = Cable::with_board(12);
    let mut service = service(cable.clone());
    cable.wire().unplugged = true;

    let err = service.ping_device(12).await.unwrap_err();

    assert!(is_link_lost(&err), "{err}");
}

#[cfg(unix)]
#[tokio::test(flavor = "multi_thread")]
async fn the_board_is_found_and_driven_over_a_real_pty() {
    use std::io::{Read, Write};
    use std::sync::atomic::{AtomicBool, Ordering};

    use acc_xbee::port::{SerialPortLink, DEFAULT_BAUD_RATE};
    use serialport::{SerialPort, TTYPort};

    let (mut master, slave) = TTYPort::pair().expect("a pty pair");
    let path = slave.name().expect("the slave has a path");
    master.set_timeout(Duration::from_millis(5)).unwrap();
    let stop = Arc::new(AtomicBool::new(false));
    let board = std::thread::spawn({
        let stop = stop.clone();
        move || {
            let mut board = FakeBoard::new(12);
            let mut buf = [0u8; 256];
            while !stop.load(Ordering::Relaxed) {
                if let Ok(count) = master.read(&mut buf) {
                    let reply = board.feed(&buf[..count]);
                    master.write_all(&reply).expect("the board writes");
                }
            }
            board.sources
        }
    });
    // Release the pair's own handle on the slave: `open` takes it exclusively.
    drop(slave);

    let mut service =
        service(SerialPortLink::open(&path, DEFAULT_BAUD_RATE).expect("the slave opens"));
    talk_to_the_board(&mut service).await;

    stop.store(true, Ordering::Relaxed);
    let sources = board.join().expect("the board thread");
    assert!(!sources.is_empty() && sources.iter().all(|&source| source == HOST64));
}
