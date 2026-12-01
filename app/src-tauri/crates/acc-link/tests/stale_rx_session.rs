//! A half-received RX session must not swallow a different message that reuses its
//! `(source, msg_id)`: dropped when the source reboots, replaced when a fragment 0 with another
//! shape arrives. A same-shape fragment 0 is a plain retransmit and keeps the progress.

use acc_link::fragment::{FragmentHeader, FragmentType, MAX_PAYLOAD_SIZE, VERSION};
use acc_link::session::{
    Millis, REBOOT_LOW_MSG_ID, REBOOT_MIN_BACKWARD_JUMP, REBOOT_MIN_SILENCE_MS,
};
use acc_link::{crc16, FragmentReceiver, RxEvent, SessionManager};

const A: u64 = 0x0013_A200_0000_0A01;
const B: u64 = 0x0013_A200_0000_0B02;

/// Ids a source has to be past for a later id 1 to look like a reboot.
const PAST_BOOT: u16 = REBOOT_LOW_MSG_ID + REBOOT_MIN_BACKWARD_JUMP + 1;

/// Every fragment of `data` under `msg_id`, `MAX_PAYLOAD_SIZE` bytes each.
fn frames(msg_id: u16, data: &[u8]) -> Vec<Vec<u8>> {
    let chunks: Vec<&[u8]> = data.chunks(MAX_PAYLOAD_SIZE).collect();
    chunks
        .iter()
        .enumerate()
        .map(|(idx, chunk)| {
            let header = FragmentHeader {
                version: VERSION,
                frame_type: FragmentType::Data as u8,
                msg_id,
                frag_idx: idx as u16,
                frag_cnt: chunks.len() as u16,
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

fn message(tag: u8, len: usize) -> Vec<u8> {
    (0..len).map(|i| tag.wrapping_add(i as u8)).collect()
}

#[derive(Default)]
struct Rx {
    sessions: SessionManager,
    rx: FragmentReceiver,
}

impl Rx {
    /// Feeds one frame; returns the messages it completed.
    fn feed(&mut self, src: u64, frame: &[u8], now: Millis) -> Vec<Vec<u8>> {
        self.rx
            .process_rf_data(&mut self.sessions, frame, src, now)
            .into_iter()
            .filter_map(|e| match e {
                RxEvent::MessageReceived { data, .. } => Some(data),
                _ => None,
            })
            .collect()
    }

    /// Delivers single-fragment messages `ids` from `src`, 10 ms apart; returns the last time.
    fn run(&mut self, src: u64, ids: impl IntoIterator<Item = u16>, t: Millis) -> Millis {
        let mut now = t;
        for id in ids {
            let got = self.feed(src, &frames(id, &id.to_le_bytes())[0], now);
            assert_eq!(got.len(), 1, "id {id}");
            now += 10;
        }
        now - 10
    }
}

#[test]
fn a_reboot_drops_the_sources_open_rx_sessions_only() {
    let mut r = Rx::default();
    let last = r.run(A, 1..=PAST_BOOT, 0);
    let stale_id = PAST_BOOT + 1;
    // Both sources leave message `stale_id` half received (fragment 0 lost).
    let old = frames(stale_id, &message(0x10, 70));
    let other = frames(stale_id, &message(0x40, 70));
    assert!(r.feed(A, &old[1], last + 10).is_empty());
    assert!(r.feed(B, &other[1], last + 10).is_empty());
    assert!(r.sessions.rx_session(stale_id, A).is_some());

    // A reboots; its first message is detected as a restart and opens a fresh session.
    let after = last + 10 + REBOOT_MIN_SILENCE_MS;
    let first = message(0x70, 70);
    let first_frames = frames(1, &first);
    assert!(r.feed(A, &first_frames[0], after).is_empty());
    assert_eq!(r.rx.reboots_detected(), 1);
    assert!(
        r.sessions.rx_session(stale_id, A).is_none(),
        "A's stale session dropped"
    );
    assert!(
        r.sessions.rx_session(stale_id, B).is_some(),
        "B's session untouched"
    );
    assert_eq!(r.rx.stale_sessions_dropped(), 1);
    assert_eq!(
        r.feed(A, &first_frames[1], after + 10),
        Vec::<Vec<u8>>::new()
    );
    assert_eq!(r.feed(A, &first_frames[2], after + 20), vec![first]);

    // A same-shape message under the stale id is now delivered intact, not spliced.
    let fresh = message(0xA0, 70);
    let mut got = Vec::new();
    for (i, f) in frames(stale_id, &fresh).iter().enumerate() {
        got.extend(r.feed(A, f, after + 100 + i as u64));
    }
    assert_eq!(got, vec![fresh]);
    // B's old message still completes from its own fragments.
    let mut got = r.feed(B, &other[0], after + 200);
    got.extend(r.feed(B, &other[2], after + 210));
    assert_eq!(got, vec![message(0x40, 70)]);
    assert_eq!(r.rx.stale_sessions_dropped(), 1);
}

#[test]
fn a_fragment_0_with_another_shape_restarts_the_session() {
    // (old len, new len): fewer fragments, and the same count with another total_len.
    for (old_len, new_len) in [(70usize, 40usize), (70, 80)] {
        let mut r = Rx::default();
        let old = frames(5, &message(0x10, old_len));
        assert!(r.feed(A, &old[1], 0).is_empty());
        assert!(r.feed(A, &old[2], 10).is_empty());

        let new = message(0x80, new_len);
        let mut got = Vec::new();
        for (i, f) in frames(5, &new).iter().enumerate() {
            got.extend(r.feed(A, f, 1_000 + i as u64));
        }
        assert_eq!(got, vec![new], "{old_len} -> {new_len}");
        assert_eq!(r.rx.stale_sessions_dropped(), 1);
        assert_eq!(r.sessions.session_counts(), (0, 0));
    }
}

#[test]
fn a_same_shape_fragment_0_retransmit_keeps_progress() {
    let mut r = Rx::default();
    let data = message(0x20, 70);
    let f = frames(7, &data);
    assert!(r.feed(A, &f[0], 0).is_empty());
    assert!(r.feed(A, &f[1], 10).is_empty());
    assert!(r.feed(A, &f[0], 20).is_empty(), "retransmit of fragment 0");
    assert_eq!(r.sessions.missing_fragments(7, A), vec![2]);
    assert_eq!(r.feed(A, &f[2], 30), vec![data]);
    assert_eq!(r.rx.stale_sessions_dropped(), 0);
}

#[test]
fn only_fragment_0_can_restart_a_session() {
    let mut r = Rx::default();
    let data = message(0x30, 70);
    let f = frames(9, &data);
    assert!(r.feed(A, &f[0], 0).is_empty());
    // A later fragment claiming another shape is matched against the stored one, as before.
    let odd = frames(9, &message(0x90, 40));
    assert!(r.feed(A, &odd[1], 10).is_empty());
    assert_eq!(r.rx.stale_sessions_dropped(), 0);
    assert!(r.sessions.rx_session(9, A).is_some_and(|s| s.frag_cnt == 3));
}

#[test]
fn a_completed_id_stays_suppressed_for_replays_but_not_for_another_shape() {
    let mut r = Rx::default();
    let data = message(0x50, 70);
    let set = frames(3, &data);
    let mut got = Vec::new();
    for (i, f) in set.iter().enumerate() {
        got.extend(r.feed(A, f, i as u64));
    }
    assert_eq!(got, vec![data]);
    // A byte-identical replay is a duplicate.
    for f in &set {
        assert!(r.feed(A, f, 50).is_empty());
    }
    assert_eq!(r.rx.duplicates_suppressed(), 3);
    // Another shape under the same id cannot be a replay: it is a new message.
    let other = message(0x60, 40);
    let mut got = r.feed(A, &frames(3, &other)[0], 100);
    got.extend(r.feed(A, &frames(3, &other)[1], 110));
    assert_eq!(got, vec![other]);
    assert_eq!(r.rx.duplicates_suppressed(), 3);
    assert_eq!(r.rx.stale_sessions_dropped(), 0);
    assert_eq!(r.sessions.session_counts(), (0, 0));
}
