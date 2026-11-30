//! Reboot detection on top of the completed-message memory: a device that restarts its message
//! ids at 1 gets its first post-reboot message delivered, while replays stay suppressed.
//! Deterministic: every call takes an explicit `now`.

use acc_link::fragment::{FragmentHeader, FragmentType, VERSION};
use acc_link::session::{
    Millis, REBOOT_LOW_MSG_ID, REBOOT_MIN_BACKWARD_JUMP, REBOOT_MIN_SILENCE_MS,
};
use acc_link::{crc16, FragmentReceiver, RxEvent, SessionManager};

const A: u64 = 0x0013_A200_0000_00A1;
const B: u64 = 0x0013_A200_0000_00B2;

/// One single-fragment message carrying `data` under `msg_id`.
fn frame(msg_id: u16, data: &[u8]) -> Vec<u8> {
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

#[derive(Default)]
struct Rx {
    sessions: SessionManager,
    rx: FragmentReceiver,
}

impl Rx {
    /// Feeds one message; returns how many `MessageReceived` it produced.
    fn send(&mut self, src: u64, msg_id: u16, data: &[u8], now: Millis) -> usize {
        self.rx
            .process_rf_data(&mut self.sessions, &frame(msg_id, data), src, now)
            .iter()
            .filter(|e| matches!(e, RxEvent::MessageReceived { .. }))
            .count()
    }

    /// Delivers `ids` from `src` 10 ms apart starting at `t`; returns the time of the last one.
    fn run(&mut self, src: u64, ids: impl IntoIterator<Item = u16>, t: Millis) -> Millis {
        let mut now = t;
        for id in ids {
            assert_eq!(self.send(src, id, &id.to_le_bytes(), now), 1, "id {id}");
            now += 10;
        }
        now - 10
    }
}

/// Ids a session that ran long enough to be "well past" a fresh boot ends on.
const PAST_BOOT: u16 = REBOOT_LOW_MSG_ID + REBOOT_MIN_BACKWARD_JUMP + 1;

#[test]
fn a_rebooted_device_gets_its_first_message_delivered() {
    let mut r = Rx::default();
    let last = r.run(A, 1..=PAST_BOOT, 0);
    let after = last + REBOOT_MIN_SILENCE_MS;

    assert_eq!(r.send(A, 1, b"after boot", after), 1);
    assert_eq!(r.rx.reboots_detected(), 1);
    // Its next ids are new messages too, and the fresh msg 1 is remembered again.
    assert_eq!(r.send(A, 2, b"second", after + 10), 1);
    assert_eq!(r.send(A, 1, b"after boot", after + 20), 0);
    assert_eq!(r.rx.reboots_detected(), 1);
}

#[test]
fn a_replay_of_the_most_recent_message_stays_suppressed() {
    let mut r = Rx::default();
    let last = r.run(A, 1..=PAST_BOOT, 0);
    assert_eq!(
        r.send(A, PAST_BOOT, &PAST_BOOT.to_le_bytes(), last + 5_000),
        0
    );
    assert_eq!(r.rx.reboots_detected(), 0);
}

#[test]
fn a_replay_of_msg_1_right_after_it_completed_stays_suppressed() {
    let mut r = Rx::default();
    r.run(A, [1], 0);
    assert_eq!(
        r.send(A, 1, &1u16.to_le_bytes(), 3),
        0,
        "no silence, no jump"
    );
    assert_eq!(
        r.send(A, 1, &1u16.to_le_bytes(), 10_000),
        0,
        "silence, but no jump"
    );
    assert_eq!(r.rx.reboots_detected(), 0);
}

#[test]
fn a_low_id_replay_without_silence_or_with_a_small_jump_stays_suppressed() {
    let mut r = Rx::default();
    let last = r.run(A, 1..=PAST_BOOT, 0);
    // Big jump back, but the source was talking a moment ago.
    assert_eq!(
        r.send(A, 1, &1u16.to_le_bytes(), last + REBOOT_MIN_SILENCE_MS - 1),
        0
    );

    let mut r = Rx::default();
    let last = r.run(A, 1..=REBOOT_MIN_BACKWARD_JUMP, 0);
    // Silence, but msg 1 is not far enough behind the newest id.
    assert_eq!(r.send(A, 1, &1u16.to_le_bytes(), last + 10_000), 0);

    let mut r = Rx::default();
    let last = r.run(A, 1..=PAST_BOOT + 5, 0);
    // Silence and a big jump, but the id is not one a fresh boot starts with.
    let high = REBOOT_LOW_MSG_ID + 1;
    assert_eq!(r.send(A, high, &high.to_le_bytes(), last + 10_000), 0);
    assert_eq!(r.rx.reboots_detected(), 0);
}

#[test]
fn another_sources_memory_is_unaffected() {
    let mut r = Rx::default();
    r.run(B, [1, 2], 0);
    let last = r.run(A, 1..=PAST_BOOT, 100);
    let after = last + REBOOT_MIN_SILENCE_MS;

    assert_eq!(r.send(A, 1, b"after boot", after), 1);
    assert_eq!(r.rx.reboots_detected(), 1);
    assert_eq!(r.send(B, 1, &1u16.to_le_bytes(), after + 10), 0);
    assert_eq!(r.send(B, 2, &2u16.to_le_bytes(), after + 20), 0);
}

#[test]
fn wrapping_from_65535_to_1_is_not_a_reboot() {
    let mut r = Rx::default();
    // A long-running sender wraps: 65535 is followed by 1 (0 is never used).
    let ids: Vec<u16> = (65_535 - PAST_BOOT..=65_535).chain(1..=3).collect();
    let last = r.run(A, ids, 0);
    // Replays of the just-wrapped low ids, after silence: they are only 0–2 behind the newest.
    for id in 1..=3u16 {
        assert_eq!(
            r.send(A, id, &id.to_le_bytes(), last + 10_000),
            0,
            "id {id}"
        );
    }
    assert_eq!(r.rx.reboots_detected(), 0);
}
