//! Fragmentation, MTU clamping and NACK rounds, sender side.

use acc_link::fragment::{FragmentHeader, MAX_MESSAGE_SIZE, MAX_NACK_ROUNDS};
use acc_link::transmitter::{
    inter_fragment_delay_ms, MAX_CONFIGURABLE_PAYLOAD_SIZE, MIN_PAYLOAD_SIZE,
    RETRANSMIT_PAUSE_EVERY, RETRANSMIT_PAUSE_MS,
};
use acc_link::{FragmentTransmitter, LinkError, NackMessage, NackOutcome, SessionManager};

#[test]
fn single_fragment_golden_bytes() {
    const GOLDEN: [u8; 18] = [
        0x01, 0x01, 0x00, 0x01, 0x00, 0x00, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x03, 0x41, 0x42,
        0x43, 0x0C, 0xEC,
    ];

    let mut sessions = SessionManager::new();
    let mut tx = FragmentTransmitter::new();
    let plan = tx
        .begin_send(&mut sessions, b"ABC", 0)
        .expect("3 bytes fits");

    assert_eq!(plan.msg_id, 1);
    assert_eq!(plan.fragments, vec![GOLDEN.to_vec()]);
    assert_eq!(plan.inter_fragment_delay_ms, 10);
    assert_eq!(tx.total_fragments_sent(), 1);
}

#[test]
fn two_fragment_golden_bytes() {
    const F0: [u8; 45] = [
        0x01, 0x01, 0x00, 0x01, 0x00, 0x00, 0x00, 0x23, 0x00, 0x00, 0x00, 0x02, 0x1E, 0x00, 0x01,
        0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08, 0x09, 0x0A, 0x0B, 0x0C, 0x0D, 0x0E, 0x0F, 0x10,
        0x11, 0x12, 0x13, 0x14, 0x15, 0x16, 0x17, 0x18, 0x19, 0x1A, 0x1B, 0x1C, 0x1D, 0xD5, 0xF2,
    ];
    const F1: [u8; 20] = [
        0x01, 0x01, 0x00, 0x01, 0x00, 0x00, 0x00, 0x23, 0x00, 0x01, 0x00, 0x02, 0x05, 0x1E, 0x1F,
        0x20, 0x21, 0x22, 0xA2, 0x4F,
    ];

    let data: Vec<u8> = (0u8..35).collect();
    let mut sessions = SessionManager::new();
    let mut tx = FragmentTransmitter::new();
    let plan = tx
        .begin_send(&mut sessions, &data, 0)
        .expect("35 bytes fits");

    assert_eq!(plan.fragments, vec![F0.to_vec(), F1.to_vec()]);
}

#[test]
fn an_empty_message_still_produces_one_fragment() {
    const GOLDEN: [u8; 15] = [
        0x01, 0x01, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x01, 0x00, 0x32, 0x6E,
    ];

    let mut sessions = SessionManager::new();
    let mut tx = FragmentTransmitter::new();
    let plan = tx
        .begin_send(&mut sessions, b"", 0)
        .expect("empty is allowed");

    assert_eq!(plan.fragments, vec![GOLDEN.to_vec()]);
}

#[test]
fn every_fragment_header_is_consistent_for_a_large_message() {
    let data: Vec<u8> = (0..2048).map(|i| (i % 251) as u8).collect();
    let mut sessions = SessionManager::new();
    let mut tx = FragmentTransmitter::new();
    let plan = tx.begin_send(&mut sessions, &data, 0).expect("2KB fits");

    assert_eq!(plan.fragments.len(), 2048_usize.div_ceil(30));
    assert_eq!(
        plan.inter_fragment_delay_ms, 30,
        "69 fragments is the slowest tier"
    );

    let mut rebuilt = Vec::new();
    for (idx, frame) in plan.fragments.iter().enumerate() {
        let header = FragmentHeader::read_from(frame).expect("header present");
        assert_eq!(header.msg_id, plan.msg_id);
        assert_eq!(header.total_len, 2048);
        assert_eq!(header.frag_idx, idx as u16);
        assert_eq!(header.frag_cnt, plan.fragments.len() as u16);
        assert_eq!(frame.len(), header.total_size());
        assert!(acc_link::crc16::verify(frame));
        rebuilt.extend_from_slice(&frame[13..frame.len() - 2]);
    }
    assert_eq!(rebuilt, data);
}

#[test]
fn delay_tiers_match_the_csharp_switch() {
    assert_eq!(inter_fragment_delay_ms(1), 10);
    assert_eq!(inter_fragment_delay_ms(10), 10);
    assert_eq!(inter_fragment_delay_ms(11), 15);
    assert_eq!(inter_fragment_delay_ms(30), 15);
    assert_eq!(inter_fragment_delay_ms(31), 20);
    assert_eq!(inter_fragment_delay_ms(50), 20);
    assert_eq!(inter_fragment_delay_ms(51), 30);
}

#[test]
fn payload_size_is_clamped_to_the_digimesh_window() {
    let mut tx = FragmentTransmitter::new();
    assert_eq!(tx.payload_size(), 30);

    tx.set_payload_size(0);
    assert_eq!(tx.payload_size(), MIN_PAYLOAD_SIZE);

    tx.set_payload_size(1_000);
    assert_eq!(tx.payload_size(), MAX_CONFIGURABLE_PAYLOAD_SIZE);

    tx.set_payload_size(34);
    assert_eq!(tx.payload_size(), 34);
}

#[test]
fn a_smaller_mtu_produces_more_fragments() {
    let mut sessions = SessionManager::new();
    let mut tx = FragmentTransmitter::new();
    tx.set_payload_size(10);

    let plan = tx
        .begin_send(&mut sessions, &[7u8; 25], 0)
        .expect("25 bytes fits");
    assert_eq!(plan.fragments.len(), 3);
    assert_eq!(plan.fragments[0].len(), 13 + 10 + 2);
    assert_eq!(plan.fragments[2].len(), 13 + 5 + 2);
}

#[test]
fn a_message_over_ten_kibibytes_is_refused() {
    let mut sessions = SessionManager::new();
    let mut tx = FragmentTransmitter::new();

    let too_big = vec![0u8; MAX_MESSAGE_SIZE + 1];
    assert_eq!(
        tx.begin_send(&mut sessions, &too_big, 0),
        Err(LinkError::MessageTooLarge {
            len: MAX_MESSAGE_SIZE + 1,
            max: MAX_MESSAGE_SIZE,
        })
    );
    assert_eq!(
        sessions.session_counts(),
        (0, 0),
        "no session is registered"
    );

    let exactly_max = vec![0u8; MAX_MESSAGE_SIZE];
    assert!(tx.begin_send(&mut sessions, &exactly_max, 0).is_ok());
}

#[test]
fn nack_retransmits_only_the_requested_indices() {
    let mut sessions = SessionManager::new();
    let mut tx = FragmentTransmitter::new();
    let plan = tx
        .begin_send(&mut sessions, &[1u8; 90], 0)
        .expect("90 bytes fits");
    assert_eq!(plan.fragments.len(), 3);

    let outcome = tx.handle_nack(
        &mut sessions,
        &NackMessage {
            msg_id: plan.msg_id,
            // Index 9 does not exist; C# skips it silently.
            missing_indices: vec![2, 0, 9],
        },
    );

    assert_eq!(
        outcome,
        NackOutcome::Retransmit {
            round: 1,
            frames: vec![plan.fragments[2].clone(), plan.fragments[0].clone()],
        },
        "frames come back in the NACK's order, out-of-range indices dropped"
    );
    assert_eq!(tx.retransmitted_fragments(), 2);
    assert_eq!(tx.total_fragments_sent(), 5, "3 initial + 2 retransmitted");
    assert_eq!(RETRANSMIT_PAUSE_EVERY, 5);
    assert_eq!(RETRANSMIT_PAUSE_MS, 20);
}

/// A receiver with more holes than one NACK can list asks in instalments; each NACK is its own
/// round and resends exactly what it lists, never the earlier instalments again.
#[test]
fn successive_partial_nacks_each_retransmit_only_their_own_indices() {
    let mut sessions = SessionManager::new();
    let mut tx = FragmentTransmitter::new();
    let plan = tx
        .begin_send(&mut sessions, &[3u8; 1500], 0)
        .expect("1500 bytes fits");
    assert_eq!(plan.fragments.len(), 50);

    let instalments: [Vec<u16>; 3] = [(0..21).collect(), (21..42).collect(), (42..49).collect()];
    for (round, indices) in (1..).zip(&instalments) {
        let outcome = tx.handle_nack(
            &mut sessions,
            &NackMessage {
                msg_id: plan.msg_id,
                missing_indices: indices.clone(),
            },
        );
        assert_eq!(
            outcome,
            NackOutcome::Retransmit {
                round,
                frames: indices
                    .iter()
                    .map(|&idx| plan.fragments[usize::from(idx)].clone())
                    .collect(),
            }
        );
    }

    assert_eq!(tx.retransmitted_fragments(), 49);
    assert_eq!(sessions.session_counts(), (1, 0), "still waiting for DONE");
    assert_eq!(tx.handle_done(&mut sessions, plan.msg_id), Some(true));
}

#[test]
fn nack_for_an_unknown_message_is_ignored() {
    let mut sessions = SessionManager::new();
    let mut tx = FragmentTransmitter::new();

    assert_eq!(
        tx.handle_nack(
            &mut sessions,
            &NackMessage {
                msg_id: 777,
                missing_indices: vec![0],
            }
        ),
        NackOutcome::UnknownSession
    );
    assert_eq!(tx.total_fragments_sent(), 0);
}

#[test]
fn the_eleventh_nack_round_abandons_the_session() {
    let mut sessions = SessionManager::new();
    let mut tx = FragmentTransmitter::new();
    let plan = tx
        .begin_send(&mut sessions, b"hello", 0)
        .expect("5 bytes fits");
    let nack = NackMessage {
        msg_id: plan.msg_id,
        missing_indices: vec![0],
    };

    for round in 1..=MAX_NACK_ROUNDS {
        assert_eq!(
            tx.handle_nack(&mut sessions, &nack),
            NackOutcome::Retransmit {
                round,
                frames: vec![plan.fragments[0].clone()],
            }
        );
    }

    assert_eq!(
        tx.handle_nack(&mut sessions, &nack),
        NackOutcome::MaxRoundsExceeded
    );
    assert_eq!(sessions.session_counts(), (0, 0), "the session is gone");
    assert_eq!(
        tx.handle_nack(&mut sessions, &nack),
        NackOutcome::UnknownSession,
        "and stays gone"
    );
}

#[test]
fn done_completes_the_session_exactly_once() {
    let mut sessions = SessionManager::new();
    let mut tx = FragmentTransmitter::new();
    let plan = tx
        .begin_send(&mut sessions, b"hi", 0)
        .expect("2 bytes fits");

    assert_eq!(tx.handle_done(&mut sessions, plan.msg_id), Some(true));
    assert_eq!(
        tx.handle_done(&mut sessions, plan.msg_id),
        None,
        "the awaiter has already been resolved"
    );
}

#[test]
fn reset_stats_zeroes_the_counters() {
    let mut sessions = SessionManager::new();
    let mut tx = FragmentTransmitter::new();
    tx.begin_send(&mut sessions, &[0u8; 60], 0)
        .expect("60 bytes fits");
    assert_eq!(tx.total_fragments_sent(), 2);

    tx.reset_stats();
    assert_eq!(tx.total_fragments_sent(), 0);
    assert_eq!(tx.retransmitted_fragments(), 0);
    assert_eq!(tx.dropped_fragments(), 0);
}
