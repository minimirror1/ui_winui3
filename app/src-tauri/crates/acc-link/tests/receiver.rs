//! Fragment reception: CRC failures, duplicates, reassembly and NACK generation.

use acc_link::crc16;
use acc_link::fragment::{
    done, FragmentHeader, FragmentType, MAX_MESSAGE_SIZE, MAX_NACK_INDICES, MAX_NACK_ROUNDS,
    MAX_PAYLOAD_SIZE, VERSION,
};
use acc_link::receiver::DropReason;
use acc_link::transmitter::{MAX_CONFIGURABLE_PAYLOAD_SIZE, MIN_PAYLOAD_SIZE};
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
    assert_eq!(sessions.missing_fragments(1, PEER), vec![1]);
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
        vec![RxEvent::DoneReceived {
            msg_id: 99,
            source_address: PEER,
        }]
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
            .rx_session(1, PEER)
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

/// More holes than fit one NACK: each round asks for the lowest `MAX_NACK_INDICES` still missing
/// in a radio-sized frame, and the rounds are still capped at `MAX_NACK_ROUNDS`.
#[test]
fn a_nack_lists_at_most_the_lowest_max_nack_indices_holes_per_round() {
    let frames = frames(&[0u8; 1500], 30);
    assert_eq!(frames.len(), 50);
    let mut sessions = SessionManager::new();
    let mut rx = FragmentReceiver::new();

    let events = rx.process_rf_data(&mut sessions, &frames[49], PEER, 0);
    let Some(RxEvent::SendNack { missing, frame, .. }) = events.last() else {
        panic!("the last fragment with holes behind it NACKs at once: {events:?}");
    };
    assert_eq!(*missing, (0..21).collect::<Vec<u16>>());
    assert_eq!(missing.len(), MAX_NACK_INDICES);
    assert_eq!(frame.len(), 49, "exactly fills NP = 49");
    assert_eq!(
        NackMessage::from_bytes(frame).map(|nack| nack.missing_indices),
        Some(missing.clone())
    );

    // Nothing was answered, so later rounds ask for the same lowest holes again ...
    for round in 2..=MAX_NACK_ROUNDS {
        let events = rx.handle_activity_timeout(&mut sessions, 1, PEER, u64::from(round) * 501);
        let [RxEvent::SendNack { missing, .. }] = events.as_slice() else {
            panic!("round {round} sends one NACK: {events:?}");
        };
        assert_eq!(*missing, (0..21).collect::<Vec<u16>>());
    }
    // ... and the round cap still ends the session.
    assert_eq!(
        rx.handle_activity_timeout(&mut sessions, 1, PEER, 10_000),
        vec![RxEvent::Dropped(DropReason::MaxNackRoundsExceeded {
            msg_id: 1
        })]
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

/// A CRC-valid data fragment with an arbitrary header, for headers no transmitter would write.
fn raw_fragment(
    msg_id: u16,
    total_len: u32,
    frag_idx: u16,
    frag_cnt: u16,
    payload: &[u8],
) -> Vec<u8> {
    let header = FragmentHeader {
        version: VERSION,
        frame_type: FragmentType::Data as u8,
        msg_id,
        total_len,
        frag_idx,
        frag_cnt,
        payload_len: payload.len() as u8,
    };
    let mut frame = header.to_bytes().to_vec();
    frame.extend_from_slice(payload);
    crc16::append(&mut frame);
    frame
}

#[test]
fn a_zero_fragment_count_is_dropped_without_a_message_or_done() {
    let mut sessions = SessionManager::new();
    let mut rx = FragmentReceiver::new();

    let events = rx.process_rf_data(
        &mut sessions,
        &raw_fragment(7, 1_000_000, 0, 0, b"abc"),
        PEER,
        0,
    );

    assert_eq!(
        events,
        vec![RxEvent::Dropped(DropReason::ZeroFragmentCount {
            msg_id: 7
        })]
    );
    assert_eq!(sessions.session_counts(), (0, 0), "no session is created");
    assert_eq!(rx.messages_completed(), 0);
}

#[test]
fn a_total_len_over_the_message_limit_is_dropped_before_allocating() {
    let mut sessions = SessionManager::new();
    let mut rx = FragmentReceiver::new();

    // Before the clamp this single fragment completed and handed up a 50 MB zero buffer.
    let events = rx.process_rf_data(
        &mut sessions,
        &raw_fragment(8, 50_000_000, 0, 1, b"abc"),
        PEER,
        0,
    );

    assert_eq!(
        events,
        vec![RxEvent::Dropped(DropReason::MessageTooLarge {
            msg_id: 8,
            total_len: 50_000_000,
        })]
    );
    assert_eq!(sessions.session_counts(), (0, 0), "no session is created");
}

#[test]
fn one_byte_over_the_message_limit_is_dropped_even_with_a_plausible_fragment_count() {
    let total_len = (MAX_MESSAGE_SIZE + 1) as u32;
    let frag_cnt = (MAX_MESSAGE_SIZE + 1).div_ceil(MAX_PAYLOAD_SIZE) as u16;
    let mut sessions = SessionManager::new();
    let mut rx = FragmentReceiver::new();

    let events = rx.process_rf_data(
        &mut sessions,
        &raw_fragment(9, total_len, 0, frag_cnt, &[0u8; MAX_PAYLOAD_SIZE]),
        PEER,
        0,
    );

    assert_eq!(
        events,
        vec![RxEvent::Dropped(DropReason::MessageTooLarge {
            msg_id: 9,
            total_len
        })]
    );
    assert_eq!(sessions.session_counts(), (0, 0));
}

#[test]
fn a_header_no_fragment_geometry_can_fill_is_dropped() {
    // Two fragments carry at most 2 * 255 bytes (`payload_len` is a u8), so 1,000 cannot be met;
    // five fragments cannot each carry a byte of a 3-byte message.
    for (total_len, frag_cnt) in [(1_000u32, 2u16), (3, 5), (0, 2)] {
        let mut sessions = SessionManager::new();
        let mut rx = FragmentReceiver::new();

        let events = rx.process_rf_data(
            &mut sessions,
            &raw_fragment(10, total_len, 0, frag_cnt, b"a"),
            PEER,
            0,
        );

        assert_eq!(
            events,
            vec![RxEvent::Dropped(DropReason::InconsistentFragmentGeometry {
                msg_id: 10,
                total_len,
                frag_cnt,
            })],
            "total_len={total_len} frag_cnt={frag_cnt}"
        );
        assert_eq!(sessions.session_counts(), (0, 0));
    }
}

#[test]
fn a_message_of_exactly_the_limit_still_reassembles_at_every_payload_size() {
    let data: Vec<u8> = (0..MAX_MESSAGE_SIZE).map(|i| (i % 251) as u8).collect();
    for payload_size in [
        MIN_PAYLOAD_SIZE,
        MAX_PAYLOAD_SIZE,
        MAX_CONFIGURABLE_PAYLOAD_SIZE,
    ] {
        let frames = frames(&data, payload_size);
        let mut sessions = SessionManager::new();
        let mut rx = FragmentReceiver::new();

        let mut events = Vec::new();
        for frame in &frames {
            events.extend(rx.process_rf_data(&mut sessions, frame, PEER, 0));
        }

        assert!(
            !events.iter().any(|e| matches!(e, RxEvent::Dropped(_))),
            "payload {payload_size}: nothing dropped"
        );
        assert_eq!(
            events.last(),
            Some(&RxEvent::MessageReceived {
                data: data.clone(),
                source_address: PEER,
            }),
            "payload {payload_size}"
        );
    }
}

#[test]
fn an_empty_message_is_one_fragment_of_zero_bytes_and_still_delivers() {
    let frames = frames(&[], 30);
    assert_eq!(frames.len(), 1);
    let header = FragmentHeader::read_from(&frames[0]).expect("header");
    assert_eq!((header.total_len, header.frag_cnt), (0, 1));

    let mut sessions = SessionManager::new();
    let mut rx = FragmentReceiver::new();
    let events = rx.process_rf_data(&mut sessions, &frames[0], PEER, 0);

    assert_eq!(
        events.last(),
        Some(&RxEvent::MessageReceived {
            data: Vec::new(),
            source_address: PEER,
        })
    );
}
