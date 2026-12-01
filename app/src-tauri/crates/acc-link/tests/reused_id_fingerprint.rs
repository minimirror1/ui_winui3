//! A remembered `(source, msg_id)` is only a duplicate when its fragment 0 is byte-identical to
//! the completed message's: a fragment 0 with another shape or payload is provably a different
//! message (a device that rebooted too early for the reboot rule), so it is delivered. Byte-
//! identical replays stay suppressed, and fragments that cannot be checked are never stored.

use acc_link::fragment::{FragmentHeader, FragmentType, MAX_PAYLOAD_SIZE, VERSION};
use acc_link::session::{Millis, REBOOT_MIN_SILENCE_MS};
use acc_link::{crc16, FragmentReceiver, RxEvent, SessionManager};

const A: u64 = 0x0013_A200_0000_0F01;

/// Past the reboot rule's silence, so only "too few messages" keeps it from firing.
const QUIET: Millis = REBOOT_MIN_SILENCE_MS + 500;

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
    fn feed(&mut self, frame: &[u8], now: Millis) -> Vec<RxEvent> {
        self.rx.process_rf_data(&mut self.sessions, frame, A, now)
    }

    /// Feeds every frame; returns the messages delivered.
    fn deliver(&mut self, frames: &[Vec<u8>], now: Millis) -> Vec<Vec<u8>> {
        frames
            .iter()
            .flat_map(|f| self.feed(f, now))
            .filter_map(|e| match e {
                RxEvent::MessageReceived { data, .. } => Some(data),
                _ => None,
            })
            .collect()
    }
}

fn is_done(events: &[RxEvent], id: u16) -> bool {
    events
        .iter()
        .any(|e| matches!(e, RxEvent::SendDone { msg_id, .. } if *msg_id == id))
}

/// A device that sent 4 messages, went quiet and restarted its ids at 1: every new message is
/// delivered although its id is still remembered and the reboot rule cannot fire.
#[test]
fn a_reboot_after_a_few_messages_delivers_the_reused_ids() {
    let mut r = Rx::default();
    for id in 1..=4u16 {
        let old = message(id as u8, 10);
        assert_eq!(r.deliver(&frames(id, &old), 0), vec![old]);
    }
    for id in 1..=6u16 {
        let new = message(0x80 + id as u8, 10);
        assert_eq!(r.deliver(&frames(id, &new), QUIET), vec![new], "id {id}");
    }
    assert_eq!(r.rx.duplicates_suppressed(), 0);
    assert_eq!(r.rx.reboots_detected(), 0);
}

/// Another length alone (same first bytes) is enough to tell the messages apart.
#[test]
fn a_different_shape_under_a_remembered_id_is_delivered() {
    let mut r = Rx::default();
    let old = message(1, 10);
    let new = message(1, 11);
    assert_eq!(r.deliver(&frames(1, &old), 0), vec![old]);
    assert_eq!(r.deliver(&frames(1, &new), QUIET), vec![new]);
}

/// Byte-identical replays stay suppressed: right away, after a reboot-length silence, and the
/// fingerprint survives a replay (a second replay is suppressed too).
#[test]
fn byte_identical_replays_stay_suppressed_including_after_silence() {
    let mut r = Rx::default();
    let data = message(3, 3 * MAX_PAYLOAD_SIZE - 5);
    let set = frames(1, &data);
    assert_eq!(set.len(), 3);
    assert_eq!(r.deliver(&set, 0), vec![data]);
    for now in [10, QUIET, 2 * QUIET] {
        assert!(r.deliver(&set, now).is_empty(), "now {now}");
    }
    assert_eq!(r.rx.duplicates_suppressed(), 9);
    let events = r.feed(&set[0], 3 * QUIET);
    assert!(is_done(&events, 1), "a replayed fragment 0 is re-acknowledged");
    assert_eq!(r.rx.messages_completed(), 1);
}

/// Documented limit: a new message whose content (hence fragment 0) equals the remembered one is
/// indistinguishable from a replay and is still acknowledged without delivery.
#[test]
fn an_identical_new_message_under_a_remembered_id_is_still_swallowed() {
    let mut r = Rx::default();
    let data = message(4, 10);
    assert_eq!(r.deliver(&frames(1, &data), 0), vec![data.clone()]);
    assert!(r.deliver(&frames(1, &data), QUIET).is_empty());
    assert_eq!(r.rx.duplicates_suppressed(), 1);
}

/// Documented limit: the fingerprint covers fragment 0 (shape + payload) only, so a multi-
/// fragment message differing only after fragment 0 still looks like a replay.
#[test]
fn a_difference_only_after_fragment_0_is_still_swallowed() {
    let mut r = Rx::default();
    let old = message(5, 2 * MAX_PAYLOAD_SIZE);
    let mut new = old.clone();
    *new.last_mut().unwrap() ^= 0xFF;
    assert_eq!(r.deliver(&frames(1, &old), 0), vec![old]);
    assert!(r.deliver(&frames(1, &new), QUIET).is_empty());
}

/// A later fragment of the new message arriving before its fragment 0 cannot be checked, so it
/// is answered as a duplicate and not stored; once fragment 0 opens the new session, nothing of
/// the old message leaks into it and the retransmitted rest completes the new message intact.
#[test]
fn a_later_fragment_first_is_not_stored_and_never_mixes_into_the_new_message() {
    let mut r = Rx::default();
    let old = message(6, 2 * MAX_PAYLOAD_SIZE);
    let new = message(0x90, 2 * MAX_PAYLOAD_SIZE);
    let old_set = frames(1, &old);
    let new_set = frames(1, &new);
    assert_eq!(r.deliver(&old_set, 0), vec![old.clone()]);

    let events = r.feed(&new_set[1], QUIET);
    assert!(is_done(&events, 1), "unverifiable: treated as a duplicate");
    assert_eq!(r.sessions.session_counts(), (0, 0), "and not stored");

    assert!(r.deliver(&new_set[..1], QUIET + 10).is_empty());
    assert_eq!(r.sessions.session_counts(), (0, 1), "fragment 0 opened a session");
    assert_eq!(r.deliver(&new_set[1..], QUIET + 20), vec![new.clone()]);

    // The old message is no longer remembered, the new one is: its replay is suppressed.
    assert!(r.deliver(&new_set, QUIET + 30).is_empty());
}

/// A replayed later fragment of the old message alone, after the device rebooted, is still
/// suppressed (no session, no delivery) and does not disturb the remembered fingerprint.
#[test]
fn a_replayed_later_fragment_alone_stays_suppressed() {
    let mut r = Rx::default();
    let data = message(7, 2 * MAX_PAYLOAD_SIZE);
    let set = frames(1, &data);
    assert_eq!(r.deliver(&set, 0), vec![data]);
    assert!(r.deliver(&set[1..], QUIET).is_empty());
    assert!(r.deliver(&set[..1], QUIET).is_empty());
    assert_eq!(r.sessions.session_counts(), (0, 0));
    assert_eq!(r.rx.duplicates_suppressed(), 2);
}
