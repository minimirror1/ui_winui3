//! Completed-message memory: a late duplicate or a replayed fragment set for a message that was
//! already delivered is answered with DONE again but never delivered a second time.
//! Deterministic: every call takes an explicit `now`.

use acc_link::fragment::{done, FragmentHeader, FragmentType, SESSION_TIMEOUT_MS, VERSION};
use acc_link::session::{Millis, COMPLETED_CAPACITY, COMPLETED_TTL_MS};
use acc_link::{crc16, FragmentReceiver, RxEvent, SessionManager};

const A: u64 = 0x0013_A200_0000_00A1;
const B: u64 = 0x0013_A200_0000_00B2;
const PAYLOAD: usize = 10;

/// Encoded fragments for `data` under an explicit `msg_id`, `PAYLOAD` bytes each.
fn frames(msg_id: u16, data: &[u8]) -> Vec<Vec<u8>> {
    let chunks: Vec<&[u8]> = if data.is_empty() {
        vec![&[]]
    } else {
        data.chunks(PAYLOAD).collect()
    };
    let frag_cnt = chunks.len() as u16;
    chunks
        .iter()
        .enumerate()
        .map(|(idx, chunk)| {
            let header = FragmentHeader {
                version: VERSION,
                frame_type: FragmentType::Data as u8,
                msg_id,
                frag_idx: idx as u16,
                frag_cnt,
                payload_len: chunk.len() as u8,
                total_len: data.len() as u32,
            };
            let mut frame = header.to_bytes().to_vec();
            frame.extend_from_slice(chunk);
            crc16::append(&mut frame);
            frame
        })
        .collect()
}

fn message(seed: u8, len: usize) -> Vec<u8> {
    (0..len).map(|i| seed.wrapping_add(i as u8)).collect()
}

struct Rx {
    sessions: SessionManager,
    rx: FragmentReceiver,
}

impl Rx {
    fn new() -> Self {
        Self {
            sessions: SessionManager::new(),
            rx: FragmentReceiver::new(),
        }
    }

    fn feed(&mut self, frame: &[u8], src: u64, now: Millis) -> Vec<RxEvent> {
        self.rx.process_rf_data(&mut self.sessions, frame, src, now)
    }

    /// Feed every frame and return what was delivered plus every event.
    fn feed_all(&mut self, frames: &[Vec<u8>], src: u64, now: Millis) -> Vec<RxEvent> {
        frames
            .iter()
            .flat_map(|f| self.feed(f, src, now))
            .collect()
    }
}

fn delivered(events: &[RxEvent]) -> Vec<Vec<u8>> {
    events
        .iter()
        .filter_map(|e| match e {
            RxEvent::MessageReceived { data, .. } => Some(data.clone()),
            _ => None,
        })
        .collect()
}

fn redone(src: u64, msg_id: u16) -> RxEvent {
    RxEvent::SendDone {
        dest_address: src,
        msg_id,
        frame: done::to_bytes(msg_id),
    }
}

#[test]
fn the_window_is_the_session_timeout() {
    assert_eq!(COMPLETED_TTL_MS, SESSION_TIMEOUT_MS);
    assert_eq!(COMPLETED_CAPACITY, 256);
}

#[test]
fn a_late_duplicate_fragment_is_re_acknowledged_not_re_delivered() {
    let data = message(1, 25);
    let set = frames(7, &data);
    let mut r = Rx::new();
    assert_eq!(delivered(&r.feed_all(&set, A, 0)), vec![data]);

    for (idx, frame) in set.iter().enumerate() {
        assert_eq!(
            r.feed(frame, A, 100 + idx as u64),
            vec![redone(A, 7)],
            "fragment {idx}: only a fresh DONE, no progress, no delivery"
        );
    }
    assert_eq!(r.sessions.session_counts(), (0, 0), "no session reopened");
    assert_eq!(r.rx.messages_completed(), 1);
    assert_eq!(r.rx.duplicates_suppressed(), 3);
}

#[test]
fn a_full_replay_inside_the_window_is_suppressed() {
    let data = message(2, 40);
    let set = frames(9, &data);
    let mut r = Rx::new();
    assert_eq!(delivered(&r.feed_all(&set, A, 1_000)).len(), 1);

    // Last instant of the window, and the cleanup tick right before it keeps the entry.
    let edge = 1_000 + COMPLETED_TTL_MS;
    assert!(r.sessions.cleanup_expired_sessions(edge).is_empty());
    let events = r.feed_all(&set, A, edge);
    assert!(delivered(&events).is_empty());
    assert_eq!(events, vec![redone(A, 9); set.len()]);
    assert_eq!(r.sessions.session_counts(), (0, 0));
}

#[test]
fn the_same_msg_id_from_another_source_is_a_different_message() {
    let a = message(3, 20);
    let b = message(4, 20);
    let mut r = Rx::new();
    assert_eq!(delivered(&r.feed_all(&frames(5, &a), A, 0)), vec![a]);
    assert_eq!(delivered(&r.feed_all(&frames(5, &b), B, 10)), vec![b]);
    assert_eq!(r.rx.duplicates_suppressed(), 0);
}

#[test]
fn after_the_window_a_reused_msg_id_is_delivered_again() {
    let first = message(5, 30);
    let second = message(6, 12);
    let mut r = Rx::new();
    assert_eq!(delivered(&r.feed_all(&frames(42, &first), A, 0)).len(), 1);

    // Expired lazily on lookup, with no cleanup tick in between.
    let later = COMPLETED_TTL_MS + 1;
    assert_eq!(
        delivered(&r.feed_all(&frames(42, &second), A, later)),
        vec![second.clone()]
    );
    // ...and that delivery is itself remembered.
    assert!(delivered(&r.feed_all(&frames(42, &second), A, later + 5)).is_empty());

    // Expired by the cleanup tick.
    let mut r = Rx::new();
    r.feed_all(&frames(42, &first), A, 0);
    assert_eq!(r.sessions.completed_count(), 1);
    r.sessions.cleanup_expired_sessions(COMPLETED_TTL_MS + 1);
    assert_eq!(r.sessions.completed_count(), 0);
    assert_eq!(
        delivered(&r.feed_all(&frames(42, &first), A, COMPLETED_TTL_MS + 2)),
        vec![first]
    );
}

#[test]
fn msg_id_wrap_around_keeps_ids_apart() {
    let mut r = Rx::new();
    let msgs: Vec<(u16, Vec<u8>)> = [65_534u16, 65_535, 1, 2]
        .iter()
        .enumerate()
        .map(|(i, id)| (*id, message(10 + i as u8, 15)))
        .collect();
    for (id, data) in &msgs {
        assert_eq!(
            delivered(&r.feed_all(&frames(*id, data), A, 0)),
            vec![data.clone()],
            "msg {id}"
        );
    }
    for (id, data) in &msgs {
        assert!(delivered(&r.feed_all(&frames(*id, data), A, 50)).is_empty());
    }
    assert_eq!(r.rx.messages_completed(), 4);
}

#[test]
fn the_memory_is_capped_and_evicts_the_oldest() {
    let mut r = Rx::new();
    let extra = 44u16;
    let total = COMPLETED_CAPACITY as u16 + extra;
    for id in 1..=total {
        r.feed_all(&frames(id, &[id as u8]), A, 0);
    }
    assert_eq!(r.sessions.completed_count(), COMPLETED_CAPACITY);

    // The newest are still remembered...
    assert!(delivered(&r.feed_all(&frames(total, &[total as u8]), A, 1)).is_empty());
    // ...the oldest were evicted and so would deliver again.
    assert_eq!(
        delivered(&r.feed_all(&frames(1, &[1]), A, 1)),
        vec![vec![1u8]]
    );
    assert_eq!(r.sessions.completed_count(), COMPLETED_CAPACITY);
}

#[test]
fn twenty_thousand_completions_stay_bounded() {
    let mut r = Rx::new();
    for i in 0..20_000u32 {
        let id = (i % 65_535) as u16 + 1;
        let src = if i % 2 == 0 { A } else { B };
        let events = r.feed_all(&frames(id, &i.to_le_bytes()), src, u64::from(i));
        assert_eq!(delivered(&events).len(), 1, "completion {i}");
        if i % 50 == 0 {
            r.sessions.cleanup_expired_sessions(u64::from(i));
        }
        assert!(r.sessions.completed_count() <= COMPLETED_CAPACITY);
    }
    r.sessions
        .cleanup_expired_sessions(20_000 + COMPLETED_TTL_MS + 1);
    assert_eq!(r.sessions.completed_count(), 0);
}

#[test]
fn clear_all_sessions_forgets_completed_messages() {
    let data = message(7, 8);
    let mut r = Rx::new();
    r.feed_all(&frames(3, &data), A, 0);
    r.sessions.clear_all_sessions();
    assert_eq!(r.sessions.completed_count(), 0);
    assert_eq!(delivered(&r.feed_all(&frames(3, &data), A, 1)), vec![data]);
}

#[test]
fn reset_stats_clears_the_duplicate_counter() {
    let data = message(8, 8);
    let mut r = Rx::new();
    r.feed_all(&frames(3, &data), A, 0);
    r.feed_all(&frames(3, &data), A, 1);
    assert_eq!(r.rx.duplicates_suppressed(), 1);
    r.rx.reset_stats();
    assert_eq!(r.rx.duplicates_suppressed(), 0);
}
