//! End-to-end loopback between two link endpoints over a lossy, corrupting link.
//!
//! The C# code had no test for this path at all; these drive the full
//! transmitter → receiver → NACK → retransmit → DONE cycle with the clock as a parameter, so
//! the recovery paths run without waiting on a real 500 ms timeout.

use acc_link::fragment::{FragmentType, FRAGMENT_TIMEOUT_MS, SESSION_TIMEOUT_MS};
use acc_link::session::{Millis, SessionTimeout};
use acc_link::{FragmentReceiver, FragmentTransmitter, NackOutcome, RxEvent, SessionManager};

const SENDER: u64 = 0x0013_A200_0000_000A;
const RECEIVER: u64 = 0x0013_A200_0000_000B;

/// One endpoint: its sessions plus both halves of the link layer.
struct Node {
    sessions: SessionManager,
    tx: FragmentTransmitter,
    rx: FragmentReceiver,
}

impl Node {
    fn new() -> Self {
        Self {
            sessions: SessionManager::new(),
            tx: FragmentTransmitter::new(),
            rx: FragmentReceiver::new(),
        }
    }
}

/// What a delivery produced on either side of the link.
#[derive(Default)]
struct Outcome {
    messages: Vec<Vec<u8>>,
    retransmits: Vec<Vec<u8>>,
    done: Vec<bool>,
    nack_frames: Vec<Vec<u8>>,
}

/// Route the receiver's events: surface completed messages, and carry NACK/DONE frames back to
/// the sender so its transmitter can act on them.
fn pump(sender: &mut Node, events: Vec<RxEvent>, now: Millis, out: &mut Outcome) {
    for event in events {
        match event {
            RxEvent::MessageReceived { data, .. } => out.messages.push(data),
            RxEvent::SendNack { frame, .. } | RxEvent::SendDone { frame, .. } => {
                if frame[1] == FragmentType::Nack as u8 {
                    out.nack_frames.push(frame.clone());
                }
                let replies =
                    sender
                        .rx
                        .process_rf_data(&mut sender.sessions, &frame, RECEIVER, now);
                for reply in replies {
                    match reply {
                        RxEvent::NackReceived { nack, .. } => {
                            if let NackOutcome::Retransmit { frames, .. } =
                                sender.tx.handle_nack(&mut sender.sessions, &nack)
                            {
                                out.retransmits.extend(frames);
                            }
                        }
                        RxEvent::DoneReceived { msg_id, .. } => {
                            if let Some(success) =
                                sender.tx.handle_done(&mut sender.sessions, msg_id)
                            {
                                out.done.push(success);
                            }
                        }
                        other => panic!("unexpected frame back at the sender: {other:?}"),
                    }
                }
            }
            RxEvent::FragmentProgress { .. } | RxEvent::Dropped(_) => {}
            other => panic!("unexpected receiver event: {other:?}"),
        }
    }
}

fn message(len: usize) -> Vec<u8> {
    (0..len).map(|i| (i % 251) as u8).collect()
}

#[test]
fn a_two_kibibyte_message_round_trips_over_a_clean_link() {
    let data = message(2048);
    let mut sender = Node::new();
    let mut receiver = Node::new();

    let plan = sender
        .tx
        .begin_send(&mut sender.sessions, &data, 0)
        .expect("2KB is within the limit");
    assert_eq!(plan.fragments.len(), 69);

    let mut out = Outcome::default();
    let mut now = 0;
    for frame in &plan.fragments {
        let events = receiver
            .rx
            .process_rf_data(&mut receiver.sessions, frame, SENDER, now);
        pump(&mut sender, events, now, &mut out);
        now += plan.inter_fragment_delay_ms;
    }

    assert_eq!(out.messages, vec![data]);
    assert_eq!(out.done, vec![true], "the sender's session resolved true");
    assert_eq!(out.retransmits.len(), 0, "a clean link needs no NACK");
    assert_eq!(receiver.rx.messages_completed(), 1);
    assert_eq!(sender.sessions.session_counts(), (0, 0));
    assert_eq!(receiver.sessions.session_counts(), (0, 0));
}

#[test]
fn holes_behind_the_last_fragment_are_recovered_in_one_nack_round() {
    let data = message(95);
    let mut sender = Node::new();
    let mut receiver = Node::new();

    let plan = sender
        .tx
        .begin_send(&mut sender.sessions, &data, 0)
        .expect("95 bytes is within the limit");
    assert_eq!(plan.fragments.len(), 4);

    // Fragments 1 and 2 never arrive; 3 is the last one, so it triggers the NACK immediately.
    let mut out = Outcome::default();
    for idx in [0usize, 3] {
        let events =
            receiver
                .rx
                .process_rf_data(&mut receiver.sessions, &plan.fragments[idx], SENDER, 10);
        pump(&mut sender, events, 10, &mut out);
    }

    assert!(out.messages.is_empty(), "still incomplete");
    assert_eq!(out.retransmits.len(), 2, "NACK asked for fragments 1 and 2");

    for frame in std::mem::take(&mut out.retransmits) {
        let events = receiver
            .rx
            .process_rf_data(&mut receiver.sessions, &frame, SENDER, 20);
        pump(&mut sender, events, 20, &mut out);
    }

    assert_eq!(out.messages, vec![data]);
    assert_eq!(out.done, vec![true]);
    assert_eq!(receiver.rx.nacks_sent(), 1);
    assert_eq!(sender.tx.retransmitted_fragments(), 2);
}

#[test]
fn a_lost_last_fragment_is_recovered_by_the_cleanup_tick() {
    let data = message(95);
    let mut sender = Node::new();
    let mut receiver = Node::new();

    let plan = sender
        .tx
        .begin_send(&mut sender.sessions, &data, 0)
        .expect("95 bytes is within the limit");

    // Everything but the last fragment arrives, so nothing triggers an immediate NACK.
    let mut out = Outcome::default();
    for frame in &plan.fragments[..3] {
        let events = receiver
            .rx
            .process_rf_data(&mut receiver.sessions, frame, SENDER, 0);
        pump(&mut sender, events, 0, &mut out);
    }
    assert_eq!(receiver.rx.nacks_sent(), 0);

    // The receiver's cleanup tick notices the silence and the receiver NACKs.
    let now = FRAGMENT_TIMEOUT_MS + 1;
    let timeouts = receiver.sessions.cleanup_expired_sessions(now);
    assert_eq!(
        timeouts,
        vec![SessionTimeout::RxActivityExpired {
            msg_id: plan.msg_id,
            source_address: SENDER,
        }]
    );

    let events =
        receiver
            .rx
            .handle_activity_timeout(&mut receiver.sessions, plan.msg_id, SENDER, now);
    pump(&mut sender, events, now, &mut out);
    assert_eq!(out.retransmits.len(), 1, "only fragment 3 is missing");

    for frame in std::mem::take(&mut out.retransmits) {
        let events = receiver
            .rx
            .process_rf_data(&mut receiver.sessions, &frame, SENDER, now + 10);
        pump(&mut sender, events, now + 10, &mut out);
    }

    assert_eq!(out.messages, vec![data]);
    assert_eq!(out.done, vec![true]);
}

#[test]
fn a_fragment_corrupted_on_the_air_is_retransmitted() {
    let data = message(95);
    let mut sender = Node::new();
    let mut receiver = Node::new();

    let plan = sender
        .tx
        .begin_send(&mut sender.sessions, &data, 0)
        .expect("95 bytes is within the limit");

    let mut out = Outcome::default();
    for (idx, frame) in plan.fragments.iter().enumerate() {
        let mut on_air = frame.clone();
        if idx == 1 {
            on_air[20] ^= 0x80; // single bit flip inside the payload
        }
        let events = receiver
            .rx
            .process_rf_data(&mut receiver.sessions, &on_air, SENDER, 0);
        pump(&mut sender, events, 0, &mut out);
    }

    assert_eq!(receiver.rx.crc_failures(), 1);
    assert_eq!(
        out.retransmits.len(),
        1,
        "the last fragment's NACK asked for index 1"
    );

    for frame in std::mem::take(&mut out.retransmits) {
        let events = receiver
            .rx
            .process_rf_data(&mut receiver.sessions, &frame, SENDER, 10);
        pump(&mut sender, events, 10, &mut out);
    }

    assert_eq!(
        out.messages,
        vec![data],
        "the bit flip never reached the payload"
    );
    assert_eq!(out.done, vec![true]);
}

#[test]
fn duplicates_and_a_replay_of_a_completed_message_deliver_once() {
    let data = message(60);
    let mut sender = Node::new();
    let mut receiver = Node::new();

    let plan = sender
        .tx
        .begin_send(&mut sender.sessions, &data, 0)
        .expect("60 bytes is within the limit");

    // Fragment 0 twice, then fragment 1: the duplicate is ignored and the message lands once.
    let mut out = Outcome::default();
    for idx in [0usize, 0, 1] {
        let events =
            receiver
                .rx
                .process_rf_data(&mut receiver.sessions, &plan.fragments[idx], SENDER, 0);
        pump(&mut sender, events, 0, &mut out);
    }

    assert_eq!(out.messages, vec![data.clone()]);
    assert_eq!(out.done, vec![true]);
    assert_eq!(
        receiver.rx.total_fragments_received(),
        3,
        "the duplicate still counts"
    );

    // A late duplicate and then a full replay of the completed msg_id: the receiver remembers
    // it, answers each frame with DONE again and delivers nothing more.
    let mut dones = 0;
    for frame in std::iter::once(&plan.fragments[1]).chain(&plan.fragments) {
        let events = receiver
            .rx
            .process_rf_data(&mut receiver.sessions, frame, SENDER, 100);
        dones += events
            .iter()
            .filter(|e| matches!(e, RxEvent::SendDone { .. }))
            .count();
        pump(&mut sender, events, 100, &mut out);
    }
    assert_eq!(out.messages, vec![data]);
    assert_eq!(dones, 1 + plan.fragments.len());
    assert_eq!(receiver.rx.duplicates_suppressed(), 3);
    assert_eq!(
        out.done,
        vec![true],
        "the extra DONEs find no TX session, so the sender is unaffected"
    );
}

#[test]
fn a_sender_that_missed_done_is_released_by_a_re_sent_done() {
    let data = message(60);
    let mut sender = Node::new();
    let mut receiver = Node::new();
    let plan = sender
        .tx
        .begin_send(&mut sender.sessions, &data, 0)
        .expect("60 bytes is within the limit");

    // The message lands but its DONE is lost on the air.
    let mut messages = 0;
    for frame in &plan.fragments {
        let events = receiver
            .rx
            .process_rf_data(&mut receiver.sessions, frame, SENDER, 0);
        messages += events
            .iter()
            .filter(|e| matches!(e, RxEvent::MessageReceived { .. }))
            .count();
    }
    assert_eq!(messages, 1);
    assert_eq!(sender.sessions.session_counts(), (1, 0));

    // The sender's last fragment shows up again (a retransmission or a radio-level retry): the
    // receiver answers with DONE, which completes the sender's TX session.
    let mut out = Outcome::default();
    let events = receiver.rx.process_rf_data(
        &mut receiver.sessions,
        plan.fragments.last().unwrap(),
        SENDER,
        50,
    );
    pump(&mut sender, events, 50, &mut out);
    assert!(out.messages.is_empty());
    assert_eq!(out.done, vec![true]);
    assert_eq!(sender.sessions.session_counts(), (0, 0));
}

#[test]
fn a_send_nobody_answers_expires_after_the_session_timeout() {
    let mut sender = Node::new();
    let plan = sender
        .tx
        .begin_send(&mut sender.sessions, &message(60), 0)
        .expect("60 bytes is within the limit");

    assert!(sender
        .sessions
        .cleanup_expired_sessions(SESSION_TIMEOUT_MS)
        .is_empty());
    assert_eq!(
        sender
            .sessions
            .cleanup_expired_sessions(SESSION_TIMEOUT_MS + 1),
        vec![SessionTimeout::TxSessionExpired {
            msg_id: plan.msg_id
        }]
    );
    assert_eq!(
        sender.tx.handle_done(&mut sender.sessions, plan.msg_id),
        None,
        "a late DONE cannot revive an expired session"
    );
}

#[test]
fn a_receive_nobody_finishes_expires_after_the_session_timeout() {
    let mut sender = Node::new();
    let mut receiver = Node::new();
    let plan = sender
        .tx
        .begin_send(&mut sender.sessions, &message(60), 0)
        .expect("60 bytes is within the limit");

    receiver
        .rx
        .process_rf_data(&mut receiver.sessions, &plan.fragments[0], SENDER, 0);
    assert_eq!(receiver.sessions.session_counts(), (0, 1));

    assert_eq!(
        receiver
            .sessions
            .cleanup_expired_sessions(SESSION_TIMEOUT_MS + 1),
        vec![SessionTimeout::RxSessionExpired {
            msg_id: plan.msg_id,
            source_address: SENDER,
        }]
    );
    assert_eq!(receiver.sessions.session_counts(), (0, 0));
}

#[test]
fn both_directions_share_one_endpoint_without_colliding() {
    // Message ids are per-sender, so the two directions both start at 1.
    let outbound = message(60);
    let inbound = message(31);
    let mut left = Node::new();
    let mut right = Node::new();

    let to_right = left
        .tx
        .begin_send(&mut left.sessions, &outbound, 0)
        .expect("60 bytes is within the limit");
    let to_left = right
        .tx
        .begin_send(&mut right.sessions, &inbound, 0)
        .expect("31 bytes is within the limit");
    assert_eq!(to_right.msg_id, to_left.msg_id, "1 in both directions");

    let mut at_right = Outcome::default();
    let mut at_left = Outcome::default();
    for frame in &to_right.fragments {
        let events = right
            .rx
            .process_rf_data(&mut right.sessions, frame, SENDER, 0);
        pump(&mut left, events, 0, &mut at_right);
    }
    for frame in &to_left.fragments {
        let events = left
            .rx
            .process_rf_data(&mut left.sessions, frame, RECEIVER, 0);
        pump(&mut right, events, 0, &mut at_left);
    }

    assert_eq!(at_right.messages, vec![outbound]);
    assert_eq!(at_left.messages, vec![inbound]);
    assert_eq!(at_right.done, vec![true]);
    assert_eq!(at_left.done, vec![true]);
    assert_eq!(left.sessions.session_counts(), (0, 0));
    assert_eq!(right.sessions.session_counts(), (0, 0));
}

/// DigiMesh with encryption carries at most `NP = 49` bytes per transmission (the bound
/// `MAX_PAYLOAD_SIZE` and `MAX_CONFIGURABLE_PAYLOAD_SIZE` are derived from). A NACK listing every
/// hole of a badly hit message used to be `7 + 2n` bytes, so 22+ holes made the XBee refuse the
/// frame; NACKs are fire-and-forget, so the sender never heard of the holes and the message died.
#[test]
fn a_burst_of_lost_fragments_is_recovered_with_radio_sized_nacks() {
    const RADIO_PAYLOAD_LIMIT: usize = 49;

    let data = message(1500);
    let mut sender = Node::new();
    let mut receiver = Node::new();

    let plan = sender
        .tx
        .begin_send(&mut sender.sessions, &data, 0)
        .expect("1500 bytes is within the limit");
    assert_eq!(plan.fragments.len(), 50);

    // Only the last fragment survives the burst: 49 holes, NACKed immediately.
    let mut out = Outcome::default();
    let events = receiver.rx.process_rf_data(
        &mut receiver.sessions,
        &plan.fragments[49],
        SENDER,
        0,
    );
    pump(&mut sender, events, 0, &mut out);

    // Each NACK's retransmissions arrive cleanly; whatever is still missing afterwards is
    // NACKed by the receiver's activity timeout, as the cleanup tick would trigger it.
    let mut now = 0;
    while out.messages.is_empty() {
        assert!(
            out.nack_frames.len() <= 10,
            "recovery must finish within the NACK round cap"
        );
        let retransmits = std::mem::take(&mut out.retransmits);
        assert!(!retransmits.is_empty(), "every NACK must be answered");
        for frame in retransmits {
            now += 10;
            let events = receiver
                .rx
                .process_rf_data(&mut receiver.sessions, &frame, SENDER, now);
            pump(&mut sender, events, now, &mut out);
        }
        if out.messages.is_empty() {
            now += FRAGMENT_TIMEOUT_MS + 1;
            let events = receiver.rx.handle_activity_timeout(
                &mut receiver.sessions,
                plan.msg_id,
                SENDER,
                now,
            );
            pump(&mut sender, events, now, &mut out);
        }
    }

    for frame in &out.nack_frames {
        assert!(
            frame.len() <= RADIO_PAYLOAD_LIMIT,
            "a {}-byte NACK does not fit the radio",
            frame.len()
        );
    }
    let requested: Vec<Vec<u16>> = out
        .nack_frames
        .iter()
        .map(|frame| {
            acc_link::NackMessage::from_bytes(frame)
                .expect("every NACK on the air parses")
                .missing_indices
        })
        .collect();
    assert_eq!(
        requested,
        vec![
            (0..21).collect::<Vec<u16>>(),
            (21..42).collect(),
            (42..49).collect()
        ],
        "lowest holes first, at most 21 per NACK, nothing asked twice"
    );
    assert_eq!(out.messages, vec![data]);
    assert_eq!(out.done, vec![true]);
    assert_eq!(receiver.rx.nacks_sent(), 3);
    assert_eq!(sender.tx.retransmitted_fragments(), 49);
    assert_eq!(sender.sessions.session_counts(), (0, 0));
    assert_eq!(receiver.sessions.session_counts(), (0, 0));
}
