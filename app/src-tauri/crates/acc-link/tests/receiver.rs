//! Fragment reception: CRC failures, duplicates, reassembly and NACK generation.

use acc_link::fragment::{done, FragmentType, MAX_NACK_ROUNDS};
use acc_link::receiver::DropReason;
use acc_link::{FragmentReceiver, FragmentTransmitter, NackMessage, RxEvent, SessionManager};

const PEER: u64 = 0x0013_A200_4001_1223;

/// Fragments for `data` without registering a TX session, so the receiver can be driven alone.
fn frames(data: &[u8], payload_size: usize) -> Vec<Vec<u8>> {
    let mut sessions = SessionManager::new();
    let mut tx = FragmentTransmitter::new();
    tx.set_payload_size(payload_size);
    tx.begin_send(&mut sessions, data, 0)
        .expect("test messages are within the size limit")
        .fragments
}

#[test]
fn a_single_fragment_message_completes_and_acknowledges() {
    let frames = frames(b"ABC", 30);
    let mut sessions = SessionManager::new();
    let mut rx = FragmentReceiver::new();

    let events = rx.process_rf_data(&mut sessions, &frames[0], PEER, 0);

    assert_eq!(
        events,
        vec![
            RxEvent::FragmentProgress {
                msg_id: 1,
                frag_idx: 0,
                frag_cnt: 1,
            },
            RxEvent::SendDone {
                dest_address: PEER,
                msg_id: 1,
                frame: done::to_bytes(1),
            },
            RxEvent::MessageReceived {
                data: b"ABC".to_vec(),
                source_address: PEER,
            },
        ]
    );
    assert_eq!(rx.messages_completed(), 1);
    assert_eq!(rx.total_fragments_received(), 1);
    assert_eq!(
        sessions.session_counts(),
        (0, 0),
        "the session is cleaned up"
    );
}

#[test]
fn fragments_reassemble_in_any_arrival_order() {
    let data: Vec<u8> = (0u8..95).collect();
    let frames = frames(&data, 30);
    assert_eq!(frames.len(), 4);

    let mut sessions = SessionManager::new();
    let mut rx = FragmentReceiver::new();

    // Deliver the last fragment first; the hole-triggered NACK path fires, then the rest arrive.
    let events = rx.process_rf_data(&mut sessions, &frames[3], PEER, 0);
    assert!(
        matches!(events[1], RxEvent::SendNack { ref missing, .. } if *missing == vec![0, 1, 2]),
        "last fragment with holes behind it NACKs immediately: {events:?}"
    );

    rx.process_rf_data(&mut sessions, &frames[2], PEER, 10);
    rx.process_rf_data(&mut sessions, &frames[0], PEER, 20);
    let events = rx.process_rf_data(&mut sessions, &frames[1], PEER, 30);

    assert_eq!(
        events.last(),
        Some(&RxEvent::MessageReceived {
            data,
            source_address: PEER,
        })
    );
}

#[test]
fn a_duplicate_fragment_counts_but_changes_nothing() {
    let frames = frames(&[7u8; 60], 30);
    let mut sessions = SessionManager::new();
    let mut rx = FragmentReceiver::new();

    rx.process_rf_data(&mut sessions, &frames[0], PEER, 0);
    let events = rx.process_rf_data(&mut sessions, &frames[0], PEER, 10);

    assert!(events.is_empty(), "no progress, no NACK: {events:?}");
    assert_eq!(
        rx.total_fragments_received(),
        2,
        "C# counts after the CRC check"
    );
    assert_eq!(sessions.missing_fragments(1), vec![1]);
}

#[test]
fn a_corrupted_fragment_is_dropped_without_a_session() {
    let mut frames = frames(b"hello", 30);
    frames[0][14] ^= 0xFF;

    let mut sessions = SessionManager::new();
    let mut rx = FragmentReceiver::new();
    let events = rx.process_rf_data(&mut sessions, &frames[0], PEER, 0);

    assert_eq!(events, vec![RxEvent::Dropped(DropReason::CrcFailure)]);
    assert_eq!(rx.crc_failures(), 1);
    assert_eq!(rx.total_fragments_received(), 0);
    assert_eq!(sessions.session_counts(), (0, 0));
}

#[test]
fn short_frames_are_rejected_before_anything_else() {
    let mut sessions = SessionManager::new();
    let mut rx = FragmentReceiver::new();

    assert_eq!(
        rx.process_rf_data(&mut sessions, &[0x01], PEER, 0),
        vec![RxEvent::Dropped(DropReason::RfDataTooShort)]
    );
    assert_eq!(
        rx.process_rf_data(&mut sessions, &[0x01, FragmentType::Data as u8], PEER, 0),
        vec![RxEvent::Dropped(DropReason::FragmentTooShort)],
        "a data fragment needs header + CRC"
    );
    assert_eq!(
        rx.process_rf_data(&mut sessions, &[0x01, 0x7F], PEER, 0),
        vec![RxEvent::Dropped(DropReason::UnknownFrameType(0x7F))]
    );
}

#[test]
fn a_foreign_protocol_version_is_dropped_after_the_crc() {
    let mut frames = frames(b"hello", 30);
    frames[0][0] = 0x02;
    let crc = acc_link::crc16::compute(&frames[0][..frames[0].len() - 2]);
    let len = frames[0].len();
    frames[0][len - 2..].copy_from_slice(&crc.to_be_bytes());

    let mut sessions = SessionManager::new();
    let mut rx = FragmentReceiver::new();

    assert_eq!(
        rx.process_rf_data(&mut sessions, &frames[0], PEER, 0),
        vec![RxEvent::Dropped(DropReason::UnknownVersion(0x02))]
    );
    assert_eq!(
        rx.total_fragments_received(),
        1,
        "counted before the version check"
    );
}

#[test]
fn a_payload_len_past_the_end_of_the_frame_is_dropped() {
    // C# reaches `Array.Copy` with these numbers and throws; the port drops the fragment.
    let mut frame = frames(b"hello", 30).remove(0);
    frame[12] = 40;
    let crc = acc_link::crc16::compute(&frame[..frame.len() - 2]);
    let len = frame.len();
    frame[len - 2..].copy_from_slice(&crc.to_be_bytes());

    let mut sessions = SessionManager::new();
    let mut rx = FragmentReceiver::new();

    assert_eq!(
        rx.process_rf_data(&mut sessions, &frame, PEER, 0),
        vec![RxEvent::Dropped(DropReason::PayloadLenOverrun {
            declared: 40,
            available: 5,
        })]
    );
}

#[test]
fn a_nack_frame_is_forwarded_to_the_transmitter() {
    let nack = NackMessage {
        msg_id: 12,
        missing_indices: vec![1, 4],
    };
    let mut sessions = SessionManager::new();
    let mut rx = FragmentReceiver::new();

    assert_eq!(
        rx.process_rf_data(&mut sessions, &nack.to_bytes(), PEER, 0),
        vec![RxEvent::NackReceived {
            nack,
            source_address: PEER,
        }]
    );
}

#[test]
fn a_done_frame_is_forwarded_to_the_transmitter() {
    let mut sessions = SessionManager::new();
    let mut rx = FragmentReceiver::new();

    assert_eq!(
        rx.process_rf_data(&mut sessions, &done::to_bytes(99), PEER, 0),
        vec![RxEvent::DoneReceived { msg_id: 99 }]
    );
}

#[test]
fn malformed_nack_and_done_frames_are_dropped() {
    let mut sessions = SessionManager::new();
    let mut rx = FragmentReceiver::new();

    let mut nack = NackMessage {
        msg_id: 1,
        missing_indices: vec![0],
    }
    .to_bytes();
    *nack.last_mut().expect("non-empty") ^= 0xFF;
    assert_eq!(
        rx.process_rf_data(&mut sessions, &nack, PEER, 0),
        vec![RxEvent::Dropped(DropReason::MalformedNack)]
    );

    let mut frame = done::to_bytes(1);
    frame[5] ^= 0xFF;
    assert_eq!(
        rx.process_rf_data(&mut sessions, &frame, PEER, 0),
        vec![RxEvent::Dropped(DropReason::MalformedDone)]
    );
}

#[test]
fn an_activity_timeout_nacks_and_slides_the_window() {
    let frames = frames(&[0u8; 60], 30);
    let mut sessions = SessionManager::new();
    let mut rx = FragmentReceiver::new();
    rx.process_rf_data(&mut sessions, &frames[0], PEER, 0);

    let events = rx.handle_activity_timeout(&mut sessions, 1, PEER, 501);
    let nack = NackMessage {
        msg_id: 1,
        missing_indices: vec![1],
    };
    assert_eq!(
        events,
        vec![RxEvent::SendNack {
            dest_address: PEER,
            msg_id: 1,
            missing: vec![1],
            frame: nack.to_bytes(),
        }]
    );
    assert_eq!(
        sessions
            .rx_session(1)
            .expect("still open")
            .last_activity_time,
        501,
        "reset so the next cleanup tick does not fire immediately"
    );
}

#[test]
fn an_activity_timeout_on_a_complete_session_does_nothing() {
    let frames = frames(b"ABC", 30);
    let mut sessions = SessionManager::new();
    let mut rx = FragmentReceiver::new();
    rx.process_rf_data(&mut sessions, &frames[0], PEER, 0);

    // The session was removed on completion, so there is nothing left to NACK.
    assert!(rx
        .handle_activity_timeout(&mut sessions, 1, PEER, 501)
        .is_empty());
}

#[test]
fn the_eleventh_rx_nack_round_drops_the_session() {
    let frames = frames(&[0u8; 60], 30);
    let mut sessions = SessionManager::new();
    let mut rx = FragmentReceiver::new();
    rx.process_rf_data(&mut sessions, &frames[0], PEER, 0);

    for round in 1..=MAX_NACK_ROUNDS {
        let events = rx.handle_activity_timeout(&mut sessions, 1, PEER, u64::from(round) * 501);
        assert_eq!(events.len(), 1, "round {round} sends a NACK");
    }
    assert_eq!(rx.nacks_sent(), MAX_NACK_ROUNDS);

    assert_eq!(
        rx.handle_activity_timeout(&mut sessions, 1, PEER, 10_000),
        vec![RxEvent::Dropped(DropReason::MaxNackRoundsExceeded {
            msg_id: 1
        })]
    );
    assert_eq!(sessions.session_counts(), (0, 0));
    assert_eq!(
        rx.nacks_sent(),
        MAX_NACK_ROUNDS,
        "the dropped round is not counted"
    );
}

#[test]
fn reset_stats_zeroes_the_counters() {
    let frames = frames(b"ABC", 30);
    let mut sessions = SessionManager::new();
    let mut rx = FragmentReceiver::new();
    rx.process_rf_data(&mut sessions, &frames[0], PEER, 0);
    assert_eq!(rx.messages_completed(), 1);

    rx.reset_stats();
    assert_eq!(rx.total_fragments_received(), 0);
    assert_eq!(rx.crc_failures(), 0);
    assert_eq!(rx.nacks_sent(), 0);
    assert_eq!(rx.messages_completed(), 0);
}
