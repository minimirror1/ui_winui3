//! What `COMPLETED_CAPACITY` eviction can and cannot do (bf3). With many busy sources the 256
//! entries are evicted before `COMPLETED_TTL_MS`; these tests pin exactly which late copies can
//! still be delivered twice after eviction, and what the sender must still be doing for it.
//! Deterministic: every call takes an explicit `now`. The reasoning (rates, timelines) is in the
//! README under "Capacity eviction".

use acc_link::fragment::{FragmentHeader, FragmentType, VERSION};
use acc_link::session::{Millis, COMPLETED_CAPACITY};
use acc_link::{
    crc16, FragmentReceiver, FragmentTransmitter, NackOutcome, RxEvent, SessionManager,
    SessionTimeout,
};

const X: u64 = 0x0013_A200_0000_0E01;
const SOURCES: u64 = 24;

/// Smallest API frame carrying a one-fragment message to the host: 0x7E + length (2) + 0x90
/// header (12) + 13-byte fragment header + 2-byte CRC + checksum = 31 bytes, 10 bits each on
/// the 115200-baud UART. No completion can arrive faster than one of these per 2.69 ms.
const LINE_RATE_FRAME_US: u64 = 31 * 10 * 1_000_000 / 115_200;

fn single(msg_id: u16, data: &[u8]) -> Vec<u8> {
    let header = FragmentHeader {
        version: VERSION,
        frame_type: FragmentType::Data as u8,
        msg_id,
        frag_idx: 0,
        frag_cnt: 1,
        payload_len: data.len() as u8,
        total_len: data.len() as u32,
    };
    let mut frame = header.to_bytes().to_vec();
    frame.extend_from_slice(data);
    crc16::append(&mut frame);
    frame
}

fn delivered(events: &[RxEvent]) -> usize {
    events
        .iter()
        .filter(|e| matches!(e, RxEvent::MessageReceived { .. }))
        .count()
}

struct Host {
    sessions: SessionManager,
    rx: FragmentReceiver,
    flooded: usize,
}

impl Host {
    fn new() -> Self {
        Self {
            sessions: SessionManager::new(),
            rx: FragmentReceiver::new(),
            flooded: 0,
        }
    }

    fn feed(&mut self, frame: &[u8], src: u64, now: Millis) -> Vec<RxEvent> {
        self.rx.process_rf_data(&mut self.sessions, frame, src, now)
    }

    /// `n` one-fragment completions from `SOURCES` other devices, back to back at the UART line
    /// rate starting at `start_us`; returns the time after the last one, in microseconds.
    fn flood(&mut self, n: usize, start_us: u64) -> u64 {
        let mut t = start_us;
        for k in self.flooded..self.flooded + n {
            let src = 0x0013_A200_0000_1000 + (k as u64 % SOURCES);
            let id = (k as u64 / SOURCES) as u16 + 1;
            t += LINE_RATE_FRAME_US;
            let ev = self.feed(&single(id, &[k as u8, (k >> 8) as u8]), src, t / 1_000);
            assert_eq!(delivered(&ev), 1);
        }
        self.flooded += n;
        t
    }
}

#[test]
fn the_cap_needs_at_least_688_ms_of_line_rate_traffic_to_evict() {
    assert_eq!(COMPLETED_CAPACITY, 256);
    assert_eq!(LINE_RATE_FRAME_US, 2_690);
    assert_eq!(COMPLETED_CAPACITY as u64 * LINE_RATE_FRAME_US / 1_000, 688);
}

/// A radio-level late copy of a one-fragment message (the only kind a single frame can rebuild)
/// is suppressed while fewer than 256 completions from other sources landed after it, and is
/// delivered again once 256 did. At line rate that takes 688 ms; a late copy is only ever a
/// MAC/mesh retry of a frame already on the air.
#[test]
fn a_late_single_fragment_copy_is_redelivered_only_after_256_other_completions() {
    let mut host = Host::new();
    let frame = single(7, b"status");
    assert_eq!(delivered(&host.feed(&frame, X, 0)), 1);

    let t = host.flood(COMPLETED_CAPACITY - 1, 0);
    assert_eq!(delivered(&host.feed(&frame, X, t / 1_000)), 0);
    assert_eq!(host.rx.duplicates_suppressed(), 1);

    let t = host.flood(1, t);
    assert!(t / 1_000 >= 688, "{t} us");
    assert_eq!(delivered(&host.feed(&frame, X, t / 1_000)), 1);
}

/// The sender-missed-DONE path for a multi-fragment message after eviction. The retransmit that
/// was asked for before completion arrives late, once X's entry is evicted: it only carries the
/// holes, so it opens a partial session and the host NACKs the rest. Whether that becomes a
/// double delivery depends entirely on the sender: firmware/VD drop the TX session
/// `DONE_TIMEOUT_MS` (1 s) after their last send and ignore the NACK, so nothing is delivered;
/// a sender still holding the TX session (ACC's own transmitter keeps it 30 s, but ACC is never
/// the device-side sender) resends and the message is rebuilt a second time.
#[test]
fn a_late_retransmit_after_eviction_needs_a_live_tx_session_to_redeliver() {
    for sender_still_holds_session in [false, true] {
        let mut host = Host::new();
        let mut dev_sessions = SessionManager::new();
        let mut dev = FragmentTransmitter::new();
        let data: Vec<u8> = (0..80u8).collect();
        let plan = dev.begin_send(&mut dev_sessions, &data, 0).unwrap();
        assert_eq!(plan.fragments.len(), 3);

        // Fragment 1 lost; the last fragment triggers NACK [1] at once.
        host.feed(&plan.fragments[0], X, 0);
        let ev = host.feed(&plan.fragments[2], X, 20);
        let nack = ev
            .iter()
            .find_map(|e| match e {
                RxEvent::SendNack { frame, .. } => acc_link::NackMessage::from_bytes(frame),
                _ => None,
            })
            .expect("NACK on last fragment");
        assert_eq!(nack.missing_indices, vec![1]);
        let NackOutcome::Retransmit { frames: first, .. } =
            dev.handle_nack(&mut dev_sessions, &nack)
        else {
            panic!("retransmit")
        };
        // The answer is slow, so the activity timeout NACKs [1] again and the device answers twice.
        let NackOutcome::Retransmit { frames: second, .. } =
            dev.handle_nack(&mut dev_sessions, &nack)
        else {
            panic!("retransmit")
        };
        assert_eq!(delivered(&host.feed(&first[0], X, 600)), 1);

        // DONE is lost. 256 completions from 24 other devices evict X's entry, then the second
        // copy of fragment 1 lands: a new partial session, and 500 ms of silence later the
        // activity timeout NACKs [0, 2].
        let t = host.flood(COMPLETED_CAPACITY, 600_000);
        let late = t / 1_000;
        assert_eq!(delivered(&host.feed(&second[0], X, late)), 0);
        let now = late + 501;
        let mut ev = Vec::new();
        for timeout in host.sessions.cleanup_expired_sessions(now) {
            if let SessionTimeout::RxActivityExpired {
                msg_id,
                source_address,
            } = timeout
            {
                ev.extend(host.rx.handle_activity_timeout(
                    &mut host.sessions,
                    msg_id,
                    source_address,
                    now,
                ));
            }
        }
        let nack = ev
            .iter()
            .find_map(|e| match e {
                RxEvent::SendNack { frame, .. } => acc_link::NackMessage::from_bytes(frame),
                _ => None,
            })
            .expect("partial session NACKs the rest");
        assert_eq!(nack.missing_indices, vec![0, 2]);

        if !sender_still_holds_session {
            // Firmware/VD: no DONE within DONE_TIMEOUT_MS of the last send → session failed.
            dev_sessions.complete_tx_session(plan.msg_id, false);
        }
        match dev.handle_nack(&mut dev_sessions, &nack) {
            NackOutcome::UnknownSession => assert!(!sender_still_holds_session),
            NackOutcome::Retransmit { frames, .. } => {
                assert!(sender_still_holds_session);
                let n: usize = frames
                    .iter()
                    .map(|f| delivered(&host.feed(f, X, now)))
                    .sum();
                assert_eq!(n, 1, "the evicted message is rebuilt a second time");
            }
            other => panic!("{other:?}"),
        }
    }
}
