//! `XBeeTransport` against an in-memory link, so nothing here opens `/dev/tty*`.

use std::cell::Cell;
use std::collections::VecDeque;
use std::sync::Arc;
use std::time::Duration;

use acc_core::traffic::{to_hex_display, TrafficDirection, TrafficTap};
use acc_xbee::builder::build_frame;
use acc_xbee::device::DeviceEvent;
use acc_xbee::frame::BROADCAST_ADDRESS_64;
use acc_xbee::port::SerialLink;
use acc_xbee::{Clock, SerialError, SystemClock, XBeeTransport};

/// A link that replays canned chunks and records what was written. Empty reads sleep a
/// millisecond, the way a real port's 100 ms read timeout paces a polling loop.
#[derive(Debug, Default)]
struct FakeLink {
    writes: Vec<Vec<u8>>,
    reads: VecDeque<Vec<u8>>,
    cleared: usize,
}

impl FakeLink {
    fn with_reads(reads: impl IntoIterator<Item = Vec<u8>>) -> Self {
        Self {
            reads: reads.into_iter().collect(),
            ..Self::default()
        }
    }
}

impl SerialLink for FakeLink {
    fn write_frame(&mut self, data: &[u8]) -> Result<(), SerialError> {
        self.writes.push(data.to_vec());
        Ok(())
    }

    fn read_chunk(&mut self, buf: &mut [u8]) -> Result<usize, SerialError> {
        match self.reads.pop_front() {
            Some(chunk) => {
                let len = chunk.len().min(buf.len());
                buf[..len].copy_from_slice(&chunk[..len]);
                Ok(len)
            }
            None => {
                std::thread::sleep(Duration::from_millis(1));
                Ok(0)
            }
        }
    }

    fn clear_buffers(&mut self) -> Result<(), SerialError> {
        self.cleared += 1;
        Ok(())
    }
}

/// A clock that only moves when it is slept on, which `send_data` does for 1 ms after an empty read.
#[derive(Default)]
struct ManualClock(Cell<u64>);

impl Clock for ManualClock {
    fn now_ms(&self) -> u64 {
        self.0.get()
    }

    fn sleep_ms(&self, duration_ms: u64) {
        self.0.set(self.0.get() + duration_ms);
    }
}

/// Reads that find nothing, which take `ms` on a [`ManualClock`].
fn silence(ms: usize) -> impl Iterator<Item = Vec<u8>> {
    std::iter::repeat_n(Vec::new(), ms)
}

fn tx_status(frame_id: u8) -> Vec<u8> {
    build_frame(&[0x8B, frame_id, 0xFF, 0xFE, 0x00, 0x00, 0x00])
}

fn at_response(frame_id: u8, command: [u8; 2], status: u8, data: &[u8]) -> Vec<u8> {
    let mut frame_data = vec![0x88, frame_id, command[0], command[1], status];
    frame_data.extend_from_slice(data);
    build_frame(&frame_data)
}

fn rx_packet(payload: &[u8]) -> Vec<u8> {
    let mut frame_data = vec![
        0x90, 0x00, 0x13, 0xA2, 0x00, 0x41, 0xB2, 0xC3, 0xD4, 0xFF, 0xFE, 0x01,
    ];
    frame_data.extend_from_slice(payload);
    build_frame(&frame_data)
}

#[test]
fn send_data_no_wait_writes_one_escaped_frame() {
    let mut transport = XBeeTransport::new(FakeLink::default());
    let frame_id = transport
        .send_data_no_wait(BROADCAST_ADDRESS_64, b"Hi")
        .expect("write");

    assert_eq!(frame_id, 1);
    // Same golden bytes as `frame_builder::broadcast_tx_request_golden_bytes`.
    assert_eq!(
        transport.link().writes,
        [vec![
            0x7E, 0x00, 0x10, 0x10, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0xFF, 0xFF, 0xFF,
            0xFE, 0x00, 0x00, 0x48, 0x69, 0x42
        ]]
    );
}

#[test]
fn send_data_waits_for_the_matching_tx_status() {
    let link = FakeLink::with_reads([tx_status(1)]);
    let mut transport = XBeeTransport::new(link);

    let status = transport
        .send_data(BROADCAST_ADDRESS_64, b"payload", 500, &SystemClock::new())
        .expect("no serial error")
        .expect("a status before the timeout");

    assert_eq!(status.frame_id, 1);
    assert_eq!(status.delivery_status, 0x00);
}

#[test]
fn rf_data_arriving_during_a_wait_is_kept_for_the_next_poll() {
    let link = FakeLink::with_reads([rx_packet(b"async"), tx_status(1)]);
    let mut transport = XBeeTransport::new(link);

    assert!(transport
        .send_data(BROADCAST_ADDRESS_64, b"payload", 500, &SystemClock::new())
        .expect("no serial error")
        .is_some());

    let events = transport.poll().expect("no serial error");
    let [DeviceEvent::RxPacket(rx)] = events.as_slice() else {
        panic!("expected the queued RX packet, got {events:?}");
    };
    assert_eq!(rx.rf_data, b"async");
}

#[test]
fn send_data_times_out_without_a_status() {
    let mut transport = XBeeTransport::new(FakeLink::default());

    let status = transport
        .send_data(BROADCAST_ADDRESS_64, b"payload", 30, &SystemClock::new())
        .expect("no serial error");

    assert!(status.is_none(), "C# returns null on timeout");
}

/// The first frame's status comes while the second one's is awaited.
#[test]
fn a_late_success_does_not_stand_in_for_the_next_frames_status() {
    let link = FakeLink::with_reads(silence(10).chain([tx_status(1)]).chain(silence(9)).chain([
        tx_status(2),
        tx_status(3),
    ]));
    let (mut transport, clock) = (XBeeTransport::new(link), ManualClock::default());
    let mut send = || {
        transport
            .send_data(BROADCAST_ADDRESS_64, b"payload", 10, &clock)
            .expect("no serial error")
            .map(|status| status.frame_id)
    };

    assert_eq!(send(), None);
    assert_eq!(send(), None, "frame 2 is still unaccounted for");
    assert_eq!(send(), Some(3));
}

#[test]
fn a_late_failure_is_reported_at_once_until_it_is_forgotten() {
    let failed = build_frame(&[0x8B, 1, 0xFF, 0xFE, 0x0A, 0x21, 0x00]);
    for (forget, expected) in [(false, 1), (true, 2)] {
        let link =
            FakeLink::with_reads(silence(10).chain([failed.clone(), tx_status(2)]));
        let (mut transport, clock) = (XBeeTransport::new(link), ManualClock::default());
        let send = |transport: &mut XBeeTransport<FakeLink>| {
            transport
                .send_data(BROADCAST_ADDRESS_64, b"payload", 10, &clock)
                .expect("no serial error")
        };
        assert_eq!(send(&mut transport), None);
        if forget {
            transport.forget_tx_statuses();
        }
        let status = send(&mut transport).expect("a status");
        assert_eq!((status.frame_id, status.is_success()), (expected, forget));
    }
}

/// The wait is over when the injected clock says so, even on a link that never blocks.
#[test]
fn the_wait_for_a_status_runs_on_the_injected_clock() {
    let clock = ManualClock::default();
    let mut transport = XBeeTransport::new(FakeLink::default());
    let status = transport.send_data(BROADCAST_ADDRESS_64, b"payload", 200, &clock);
    assert_eq!(status.expect("no serial error"), None);
    assert_eq!(clock.now_ms(), 200);
}

#[test]
fn queued_events_are_handed_out_without_reading_the_port() {
    let link = FakeLink::with_reads([rx_packet(b"async"), tx_status(1), rx_packet(b"later")]);
    let mut transport = XBeeTransport::new(link);
    transport
        .send_data(BROADCAST_ADDRESS_64, b"payload", 500, &SystemClock::new())
        .expect("no serial error")
        .expect("a status");

    assert_eq!(transport.poll().expect("no serial error").len(), 1);
    assert_eq!(transport.link().reads.len(), 1, "the later packet is still in the port");
}

#[test]
fn a_response_to_another_at_command_is_not_taken_even_with_the_same_frame_id() {
    let link = FakeLink::with_reads([at_response(1, *b"SL", 0, &[0x41, 0xB2, 0xC3, 0xD4])]);
    let mut transport = XBeeTransport::new(link);

    let response = transport
        .send_at_command(*b"SH", None, Duration::from_millis(30))
        .expect("no serial error");

    assert!(response.is_none());
}

#[test]
fn read_address64_combines_sh_and_sl() {
    let link = FakeLink::with_reads([
        at_response(1, *b"SH", 0, &[0x00, 0x13, 0xA2, 0x00]),
        at_response(2, *b"SL", 0, &[0x41, 0xB2, 0xC3, 0xD4]),
    ]);
    let mut transport = XBeeTransport::new(link);

    let address = transport
        .read_address64(Duration::from_millis(500))
        .expect("no serial error");

    assert_eq!(address, 0x0013_A200_41B2_C3D4);
    assert_eq!(transport.address64(), address);

    // `SH` then `SL`, each as an AT Command (0x08) frame.
    let writes = &transport.link().writes;
    assert_eq!(writes.len(), 2);
    assert_eq!(writes[0], [0x7E, 0x00, 0x04, 0x08, 0x01, 0x53, 0x48, 0x5B]);
    assert_eq!(writes[1][3..7], [0x08, 0x02, 0x53, 0x4C]);
}

#[test]
fn read_address64_gives_up_without_asking_for_sl() {
    // `SH` answered with an error status: C# logs "Failed to read SH" and returns 0.
    let link = FakeLink::with_reads([at_response(1, *b"SH", 1, &[])]);
    let mut transport = XBeeTransport::new(link);

    let address = transport
        .read_address64(Duration::from_millis(100))
        .expect("no serial error");

    assert_eq!(address, 0);
    assert_eq!(transport.address64(), 0);
    assert_eq!(transport.link().writes.len(), 1, "SL is never sent");
}

#[test]
fn no_comraw_tap_attached_does_not_panic() {
    let link = FakeLink::with_reads([rx_packet(b"hi"), tx_status(1)]);
    let mut transport = XBeeTransport::new(link);

    transport
        .send_data(BROADCAST_ADDRESS_64, b"payload", 500, &SystemClock::new())
        .expect("no serial error");
    transport.poll().expect("no serial error");
}

#[test]
fn comraw_tap_records_tx_and_rx_when_capture_enabled() {
    let tap = Arc::new(TrafficTap::new(acc_core::traffic::DEFAULT_CAPACITY));
    let link = FakeLink::with_reads([rx_packet(b"async"), tx_status(1)]);
    let mut transport = XBeeTransport::new(link).with_comraw_tap(Arc::clone(&tap));

    transport
        .send_data(BROADCAST_ADDRESS_64, b"payload", 500, &SystemClock::new())
        .expect("no serial error")
        .expect("a status before the timeout");

    let counts = tap.counts();
    assert_eq!(counts.tx, 1, "one TX Request went out");
    assert_eq!(counts.rx, 2, "the queued RX packet and the TX Status both arrived");

    let entries = tap.snapshot();
    let tx_entry = &entries[0];
    assert_eq!(tx_entry.direction, TrafficDirection::Tx);

    // Same escaped bytes `transport.link().writes` records, formatted the shared way — no
    // second formatter invented for ComRaw.
    let written = &transport.link().writes[0];
    assert_eq!(tx_entry.line, to_hex_display(written));
}

#[test]
fn comraw_tap_default_capture_off_records_nothing() {
    // `ComRawTrafficTap.IsCaptureEnabled` defaults to `false` on `AppState.traffic.comraw`.
    let tap = Arc::new(TrafficTap::with_capture(
        acc_core::traffic::DEFAULT_CAPACITY,
        false,
    ));
    let link = FakeLink::with_reads([rx_packet(b"async"), tx_status(1)]);
    let mut transport = XBeeTransport::new(link).with_comraw_tap(Arc::clone(&tap));

    transport
        .send_data(BROADCAST_ADDRESS_64, b"payload", 500, &SystemClock::new())
        .expect("no serial error")
        .expect("a status before the timeout");

    let counts = tap.counts();
    assert_eq!(counts.tx, 0);
    assert_eq!(counts.rx, 0);
    assert!(tap.snapshot().is_empty());
}

#[test]
fn comraw_tap_records_send_data_no_wait_and_poll() {
    let tap = Arc::new(TrafficTap::new(acc_core::traffic::DEFAULT_CAPACITY));
    let link = FakeLink::with_reads([rx_packet(b"hello")]);
    let mut transport = XBeeTransport::new(link).with_comraw_tap(Arc::clone(&tap));

    transport
        .send_data_no_wait(BROADCAST_ADDRESS_64, b"Hi")
        .expect("write");
    let events = transport.poll().expect("no serial error");
    assert_eq!(events.len(), 1, "one RX packet parsed off the chunk");

    let counts = tap.counts();
    assert_eq!(counts.tx, 1);
    assert_eq!(counts.rx, 1);
}

#[test]
fn reset_drops_queued_events() {
    let link = FakeLink::with_reads([rx_packet(b"stale"), tx_status(1)]);
    let mut transport = XBeeTransport::new(link);
    transport
        .send_data(BROADCAST_ADDRESS_64, b"payload", 500, &SystemClock::new())
        .expect("no serial error")
        .expect("a status");

    transport.reset();

    assert!(transport.poll().expect("no serial error").is_empty());
}
