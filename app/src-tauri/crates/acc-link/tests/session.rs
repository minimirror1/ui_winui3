//! Session bookkeeping and the timeouts the C# cleanup timer raised.
//!
//! Time is a parameter, so every timeout here is exercised without sleeping.

use acc_link::fragment::{FRAGMENT_TIMEOUT_MS, SESSION_TIMEOUT_MS};
use acc_link::session::{SessionManager, SessionTimeout};

#[test]
fn msg_ids_start_at_one_and_skip_zero_on_wrap() {
    let mut sessions = SessionManager::new();
    assert_eq!(sessions.next_msg_id(), 1);
    assert_eq!(sessions.next_msg_id(), 2);

    // Burn through to the wrap: ids 3..=65535 then back to 1, never 0.
    for expected in 3..=u16::MAX {
        assert_eq!(sessions.next_msg_id(), expected);
    }
    assert_eq!(sessions.next_msg_id(), 1, "0 is reserved");
}

#[test]
fn tx_session_completes_once() {
    let mut sessions = SessionManager::new();
    sessions.create_tx_session(5, vec![1, 2, 3], vec![vec![0xAA]], 0);
    assert_eq!(sessions.session_counts(), (1, 0));

    assert_eq!(sessions.complete_tx_session(5, true), Some(true));
    // The C# `finally` block's second completion finds nothing, so `TrySetResult` is a no-op.
    assert_eq!(sessions.complete_tx_session(5, false), None);
    assert_eq!(sessions.session_counts(), (0, 0));
}

#[test]
fn rx_session_keeps_the_first_fragments_metadata() {
    let mut sessions = SessionManager::new();
    sessions.get_or_create_rx_session(1, 100, 4, 0xAABB, 0);
    // A later fragment claiming different sizing must not resize the session.
    let session = sessions.get_or_create_rx_session(1, 999, 40, 0xAABB, 50);

    assert_eq!(session.total_len, 100);
    assert_eq!(session.frag_cnt, 4);
    assert_eq!(session.source_address, 0xAABB);
    assert_eq!(session.received_bitmap.len(), 4);
    assert_eq!(session.start_time, 0);
}

#[test]
fn rx_sessions_are_keyed_by_source_and_msg_id() {
    let mut sessions = SessionManager::new();
    sessions.get_or_create_rx_session(1, 100, 4, 0xAABB, 0);
    let other = sessions.get_or_create_rx_session(1, 30, 1, 0xCCDD, 50);
    assert_eq!(
        (other.total_len, other.frag_cnt, other.start_time),
        (30, 1, 50)
    );
    assert_eq!(sessions.session_counts(), (0, 2));

    assert_eq!(sessions.missing_fragments(1, 0xAABB), vec![0, 1, 2, 3]);
    assert_eq!(sessions.missing_fragments(1, 0xCCDD), vec![0]);
    assert!(sessions.rx_session(1, 0xEEFF).is_none());

    assert!(sessions.remove_rx_session(1, 0xCCDD));
    assert!(!sessions.remove_rx_session(1, 0xCCDD));
    assert_eq!(
        sessions.rx_session(1, 0xAABB).map(|s| s.frag_cnt),
        Some(4),
        "removing one source's session leaves the other"
    );
}

#[test]
fn missing_fragments_and_completion() {
    let mut sessions = SessionManager::new();
    {
        let session = sessions.get_or_create_rx_session(1, 6, 3, 0, 0);
        session.received_bitmap[1] = true;
    }

    assert_eq!(sessions.missing_fragments(1, 0), vec![0, 2]);
    assert!(!sessions.is_rx_complete(1, 0));

    assert!(
        sessions.missing_fragments(42, 0).is_empty(),
        "unknown session"
    );
    assert!(!sessions.is_rx_complete(42, 0));
}

#[test]
fn reassembly_concatenates_payloads_in_index_order() {
    let mut sessions = SessionManager::new();
    {
        let session = sessions.get_or_create_rx_session(1, 7, 3, 0, 0);
        session.fragment_payloads[0] = Some(vec![1, 2, 3]);
        session.fragment_payloads[1] = Some(vec![4, 5, 6]);
        session.fragment_payloads[2] = Some(vec![7]);
        session.received_bitmap.fill(true);
    }

    assert_eq!(
        sessions.reassemble_message(1, 0),
        Some(vec![1, 2, 3, 4, 5, 6, 7])
    );
    assert_eq!(sessions.reassemble_message(2, 0), None, "unknown session");
}

#[test]
fn reassembly_refuses_an_incomplete_or_overlong_session() {
    let mut sessions = SessionManager::new();
    {
        let session = sessions.get_or_create_rx_session(1, 6, 2, 0, 0);
        session.fragment_payloads[0] = Some(vec![1, 2, 3]);
        session.received_bitmap[0] = true;
    }
    assert_eq!(
        sessions.reassemble_message(1, 0),
        None,
        "fragment 1 still missing"
    );

    {
        // Payloads summing past `total_len` throw out of `Array.Copy` in C#.
        let session = sessions.rx_session_mut(1, 0).expect("session exists");
        session.fragment_payloads[1] = Some(vec![4, 5, 6, 7]);
        session.received_bitmap[1] = true;
    }
    assert_eq!(sessions.reassemble_message(1, 0), None);
}

#[test]
fn reassembly_zero_fills_a_short_total_len() {
    // `new byte[TotalLen]` is zeroed and never shrunk, so a short payload leaves a zero tail.
    let mut sessions = SessionManager::new();
    {
        let session = sessions.get_or_create_rx_session(1, 5, 1, 0, 0);
        session.fragment_payloads[0] = Some(vec![9, 9]);
        session.received_bitmap[0] = true;
    }

    assert_eq!(sessions.reassemble_message(1, 0), Some(vec![9, 9, 0, 0, 0]));
}

#[test]
fn cleanup_reports_activity_timeout_then_session_timeout() {
    let mut sessions = SessionManager::new();
    sessions.get_or_create_rx_session(1, 60, 2, 0xBEEF, 0);

    assert!(
        sessions
            .cleanup_expired_sessions(FRAGMENT_TIMEOUT_MS)
            .is_empty(),
        "the timeout is exclusive: 500ms of silence is not yet late"
    );

    assert_eq!(
        sessions.cleanup_expired_sessions(FRAGMENT_TIMEOUT_MS + 1),
        vec![SessionTimeout::RxActivityExpired {
            msg_id: 1,
            source_address: 0xBEEF,
        }],
        "activity timeout leaves the session alive"
    );
    assert_eq!(sessions.session_counts(), (0, 1));

    assert_eq!(
        sessions.cleanup_expired_sessions(SESSION_TIMEOUT_MS + 1),
        vec![SessionTimeout::RxSessionExpired {
            msg_id: 1,
            source_address: 0xBEEF,
        }]
    );
    assert_eq!(sessions.session_counts(), (0, 0));
}

#[test]
fn cleanup_skips_a_complete_rx_session() {
    let mut sessions = SessionManager::new();
    {
        let session = sessions.get_or_create_rx_session(1, 2, 1, 0, 0);
        session.received_bitmap[0] = true;
    }

    assert!(sessions
        .cleanup_expired_sessions(FRAGMENT_TIMEOUT_MS + 1)
        .is_empty());
}

#[test]
fn cleanup_abandons_a_stale_tx_session() {
    let mut sessions = SessionManager::new();
    sessions.create_tx_session(3, vec![0], vec![vec![0]], 0);

    assert!(sessions
        .cleanup_expired_sessions(SESSION_TIMEOUT_MS)
        .is_empty());
    assert_eq!(
        sessions.cleanup_expired_sessions(SESSION_TIMEOUT_MS + 1),
        vec![SessionTimeout::TxSessionExpired { msg_id: 3 }]
    );
    assert_eq!(
        sessions.complete_tx_session(3, true),
        None,
        "already removed"
    );
}

#[test]
fn activity_timeout_tracks_the_last_stored_fragment() {
    let mut sessions = SessionManager::new();
    sessions.get_or_create_rx_session(1, 60, 2, 0, 0);
    sessions.update_rx_activity(1, 0, 400);

    assert!(
        sessions.cleanup_expired_sessions(900).is_empty(),
        "sliding window moved"
    );
    assert_eq!(sessions.cleanup_expired_sessions(901).len(), 1);
}

#[test]
fn clear_all_sessions_empties_both_maps() {
    let mut sessions = SessionManager::new();
    sessions.create_tx_session(1, vec![0], vec![vec![0]], 0);
    sessions.get_or_create_rx_session(2, 10, 1, 0, 0);
    assert_eq!(sessions.session_counts(), (1, 1));

    sessions.clear_all_sessions();
    assert_eq!(sessions.session_counts(), (0, 0));
}
