//! Two peers reassembling at once. Every sender numbers its own messages from 1, so the same
//! `msg_id` arriving from two source addresses is normal and must never share an RX session.

use acc_link::fragment::{done, NackMessage, FRAGMENT_TIMEOUT_MS, SESSION_TIMEOUT_MS};
use acc_link::session::SessionTimeout;
use acc_link::{FragmentReceiver, FragmentTransmitter, RxEvent, SessionManager};

const A: u64 = 0x0013_A200_4001_1223;
const B: u64 = 0x0013_A200_4002_3344;

/// Fragments for `data` as a fresh sender would number them: always `msg_id` 1.
fn frames(data: &[u8]) -> Vec<Vec<u8>> {
    let mut sessions = SessionManager::new();
    let mut tx = FragmentTransmitter::new();
    tx.set_payload_size(30);
    let plan = tx
        .begin_send(&mut sessions, data, 0)
        .expect("test messages are within the size limit");
    assert_eq!(plan.msg_id, 1);
    plan.fragments
}

fn received(events: &[RxEvent]) -> Vec<(u64, Vec<u8>)> {
    events
        .iter()
        .filter_map(|event| match event {
            RxEvent::MessageReceived {
                data,
                source_address,
            } => Some((*source_address, data.clone())),
            _ => None,
        })
        .collect()
}

fn done_to(events: &[RxEvent]) -> Vec<u64> {
    events
        .iter()
        .filter_map(|event| match event {
            RxEvent::SendDone {
                dest_address,
                msg_id,
                frame,
            } => {
                assert_eq!(*frame, done::to_bytes(*msg_id));
                Some(*dest_address)
            }
            _ => None,
        })
        .collect()
}

fn nacks(events: &[RxEvent]) -> Vec<(u64, Vec<u16>)> {
    events
        .iter()
        .filter_map(|event| match event {
            RxEvent::SendNack {
                dest_address,
                msg_id,
                missing,
                frame,
            } => {
                let nack = NackMessage {
                    msg_id: *msg_id,
                    missing_indices: missing.clone(),
                };
                assert_eq!(*frame, nack.to_bytes());
                Some((*dest_address, missing.clone()))
            }
            _ => None,
        })
        .collect()
}

#[test]
fn interleaved_messages_with_the_same_msg_id_reassemble_per_source() {
    let a_data = vec![0xAA; 60];
    let b_data = vec![0xBB; 60];
    let (a, b) = (frames(&a_data), frames(&b_data));
    let mut sessions = SessionManager::new();
    let mut rx = FragmentReceiver::new();

    // The audit's case: A's fragment 0 followed by B's fragment 1 must not complete anything.
    let mut events = rx.process_rf_data(&mut sessions, &a[0], A, 0);
    events.extend(rx.process_rf_data(&mut sessions, &b[1], B, 10));
    assert!(
        received(&events).is_empty(),
        "nothing is complete yet: {events:?}"
    );
    assert_eq!(sessions.session_counts(), (0, 2));

    let b_done = rx.process_rf_data(&mut sessions, &b[0], B, 20);
    assert_eq!(received(&b_done), vec![(B, b_data)]);
    assert_eq!(done_to(&b_done), vec![B]);

    let a_done = rx.process_rf_data(&mut sessions, &a[1], A, 30);
    assert_eq!(received(&a_done), vec![(A, a_data)]);
    assert_eq!(done_to(&a_done), vec![A]);

    assert_eq!(sessions.session_counts(), (0, 0));
    assert_eq!(rx.messages_completed(), 2);
}

#[test]
fn a_short_message_from_one_source_mid_reassembly_of_another_is_delivered() {
    let a_data: Vec<u8> = (0u8..90).collect();
    let a = frames(&a_data);
    let b = frames(b"hi");
    let mut sessions = SessionManager::new();
    let mut rx = FragmentReceiver::new();

    rx.process_rf_data(&mut sessions, &a[0], A, 0);
    let b_events = rx.process_rf_data(&mut sessions, &b[0], B, 10);
    assert_eq!(received(&b_events), vec![(B, b"hi".to_vec())]);
    assert_eq!(done_to(&b_events), vec![B]);

    rx.process_rf_data(&mut sessions, &a[1], A, 20);
    let a_events = rx.process_rf_data(&mut sessions, &a[2], A, 30);
    assert_eq!(received(&a_events), vec![(A, a_data)]);
    assert_eq!(done_to(&a_events), vec![A]);
}

#[test]
fn a_nack_lists_only_the_holes_of_its_own_source() {
    let a_data: Vec<u8> = (0u8..120).collect();
    let b_data: Vec<u8> = (100u8..220).collect();
    let (a, b) = (frames(&a_data), frames(&b_data));
    assert_eq!(a.len(), 4);
    let mut sessions = SessionManager::new();
    let mut rx = FragmentReceiver::new();

    rx.process_rf_data(&mut sessions, &a[0], A, 0);
    rx.process_rf_data(&mut sessions, &b[1], B, 10);
    rx.process_rf_data(&mut sessions, &b[2], B, 20);
    let events = rx.process_rf_data(&mut sessions, &a[3], A, 30);
    assert_eq!(nacks(&events), vec![(A, vec![1, 2])]);
    assert!(received(&events).is_empty());

    let events = rx.handle_activity_timeout(&mut sessions, 1, B, 600);
    assert_eq!(nacks(&events), vec![(B, vec![0, 3])]);

    rx.process_rf_data(&mut sessions, &a[1], A, 700);
    let events = rx.process_rf_data(&mut sessions, &a[2], A, 710);
    assert_eq!(received(&events), vec![(A, a_data)]);
    rx.process_rf_data(&mut sessions, &b[0], B, 720);
    let events = rx.process_rf_data(&mut sessions, &b[3], B, 730);
    assert_eq!(received(&events), vec![(B, b_data)]);
}

#[test]
fn one_sources_timeouts_leave_the_other_session_alone() {
    let a = frames(&[0xAA; 60]);
    let b_data = vec![0xBB; 60];
    let b = frames(&b_data);
    let mut sessions = SessionManager::new();
    let mut rx = FragmentReceiver::new();

    rx.process_rf_data(&mut sessions, &a[0], A, 0);
    rx.process_rf_data(&mut sessions, &b[0], B, 400);
    assert_eq!(sessions.session_counts(), (0, 2));

    // Only A has been quiet for longer than the fragment timeout.
    let now = FRAGMENT_TIMEOUT_MS + 100;
    let timeouts = sessions.cleanup_expired_sessions(now);
    assert_eq!(
        timeouts,
        vec![SessionTimeout::RxActivityExpired {
            msg_id: 1,
            source_address: A,
        }]
    );
    let events = rx.handle_activity_timeout(&mut sessions, 1, A, now);
    assert_eq!(nacks(&events), vec![(A, vec![1])]);

    // A's session ages out first; B's, opened 400 ms later, survives the same tick.
    let now = SESSION_TIMEOUT_MS + 1;
    let timeouts = sessions.cleanup_expired_sessions(now);
    assert_eq!(
        timeouts,
        vec![
            SessionTimeout::RxSessionExpired {
                msg_id: 1,
                source_address: A,
            },
            SessionTimeout::RxActivityExpired {
                msg_id: 1,
                source_address: B,
            },
        ]
    );
    assert_eq!(sessions.session_counts(), (0, 1));
    assert!(sessions.rx_session(1, A).is_none());
    assert_eq!(sessions.rx_session(1, B).map(|s| s.source_address), Some(B));

    let events = rx.process_rf_data(&mut sessions, &b[1], B, now + 10);
    assert_eq!(received(&events), vec![(B, b_data)]);
    assert_eq!(done_to(&events), vec![B]);
}

#[test]
fn a_late_fragment_from_another_source_does_not_resurrect_a_completed_message() {
    let a_data = vec![0xAA; 60];
    let b_data = vec![0xBB; 60];
    let (a, b) = (frames(&a_data), frames(&b_data));
    let mut sessions = SessionManager::new();
    let mut rx = FragmentReceiver::new();

    rx.process_rf_data(&mut sessions, &a[0], A, 0);
    let events = rx.process_rf_data(&mut sessions, &a[1], A, 10);
    assert_eq!(received(&events), vec![(A, a_data)]);
    assert_eq!(sessions.session_counts(), (0, 0));

    // B's last fragment opens B's own session and NACKs B for B's hole; A is not involved.
    let events = rx.process_rf_data(&mut sessions, &b[1], B, 20);
    assert!(received(&events).is_empty(), "{events:?}");
    assert!(done_to(&events).is_empty(), "{events:?}");
    assert_eq!(nacks(&events), vec![(B, vec![0])]);
    assert!(sessions.rx_session(1, A).is_none());

    let events = rx.process_rf_data(&mut sessions, &b[0], B, 30);
    assert_eq!(received(&events), vec![(B, b_data)]);
    assert_eq!(done_to(&events), vec![B]);
    assert_eq!(rx.messages_completed(), 2);
}
