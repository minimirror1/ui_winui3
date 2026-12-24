//! `XBeeService` against in-memory links and a manual clock: fragment pacing, the DONE wait,
//! RX routing, both NACK paths and the cleanup tick, with no radio and no real sleeping.

mod support;

use std::sync::Arc;

use acc_core::traffic::{TrafficDirection, TrafficTap};
use acc_link::fragment::{
    done, DONE_TIMEOUT_MS, FRAGMENT_TIMEOUT_MS, MAX_MESSAGE_SIZE, MAX_NACK_ROUNDS,
    SESSION_TIMEOUT_MS,
};
use acc_link::{DropReason, NackMessage};
use acc_xbee::frame::BROADCAST_ADDRESS_64;
use acc_xbee::service::ServiceEvent;
use acc_xbee::{Clock, XBeeService};

use support::{
    done_frame, fragments_of, nack_frame, rx_packet_frame, ManualClock, ScriptedLink, PEER_ADDRESS,
};

/// `GetSessionTimeoutMs(Ping)`, the budget `SerialService` hands most sends.
const BUDGET_MS: u64 = 2_000;

/// `done_timeout_ms(PING)`: longer than [`BUDGET_MS`], so these sends are bounded by the caller's
/// budget alone.
const NON_MOTION_DONE_MS: u64 = SESSION_TIMEOUT_MS;

type TestService = XBeeService<ScriptedLink, ManualClock>;

fn service(clock: &ManualClock, reads: impl IntoIterator<Item = (u64, Vec<u8>)>) -> TestService {
    XBeeService::new(ScriptedLink::new(clock.clone(), reads), clock.clone())
}

/// Pump `passes` times and collect everything reported.
fn pump_all(service: &mut TestService, passes: usize) -> Vec<ServiceEvent> {
    let mut events = Vec::new();
    for _ in 0..passes {
        events.extend(service.pump().expect("no serial error"));
    }
    events
}

/// The RF payloads the host transmitted, decoded as NACKs where they are NACKs.
fn nacks_on_air(service: &TestService) -> Vec<NackMessage> {
    service
        .link()
        .on_air()
        .iter()
        .filter_map(|rf| NackMessage::from_bytes(rf))
        .collect()
}

#[test]
fn a_single_fragment_message_is_acknowledged_by_done() {
    let clock = ManualClock::new();
    let mut service = service(&clock, [(0, done_frame(1))]);

    let acknowledged = service
        .send_message(b"PING", BROADCAST_ADDRESS_64, BUDGET_MS, NON_MOTION_DONE_MS)
        .expect("no serial error");

    assert!(acknowledged);
    assert_eq!(service.total_fragments_sent(), 1);
    assert_eq!(
        service.link().on_air(),
        vec![fragments_of(b"PING")[0].clone()]
    );
    assert_eq!(
        service.session_counts(),
        (0, 0),
        "the TX session is completed either way"
    );
}

#[test]
fn with_comraw_tap_records_fragment_tx_and_peer_rx() {
    let clock = ManualClock::new();
    let tap = Arc::new(TrafficTap::new(acc_core::traffic::DEFAULT_CAPACITY));
    let mut service =
        service(&clock, [(0, done_frame(1))]).with_comraw_tap(Arc::clone(&tap));

    let acknowledged = service
        .send_message(b"PING", BROADCAST_ADDRESS_64, BUDGET_MS, NON_MOTION_DONE_MS)
        .expect("no serial error");

    assert!(acknowledged);
    let counts = tap.counts();
    assert_eq!(counts.tx, 1, "the single fragment's TX Request");
    assert_eq!(counts.rx, 1, "the peer's DONE frame");
    assert_eq!(
        tap.snapshot()[0].direction,
        TrafficDirection::Tx,
        "the fragment goes out before the DONE arrives"
    );
}

#[test]
fn fragments_are_paced_by_the_send_plan_delay() {
    let clock = ManualClock::new();
    // 100 B at a 30 B MTU is 4 fragments, which `inter_fragment_delay_ms` spaces 10 ms apart.
    let message = vec![0xA5u8; 100];
    let mut service = service(&clock, [(0, done_frame(1))]);

    assert!(service
        .send_message(&message, BROADCAST_ADDRESS_64, BUDGET_MS, NON_MOTION_DONE_MS)
        .expect("no serial error"));

    let times: Vec<u64> = service
        .link()
        .writes()
        .iter()
        .map(|write| write.at_ms)
        .collect();
    assert_eq!(
        times,
        [0, 10, 20, 30],
        "10 ms between fragments, none after the last"
    );
    assert_eq!(service.link().on_air(), fragments_of(&message));
}

#[test]
fn a_message_over_the_ceiling_is_rejected_without_touching_the_port() {
    let clock = ManualClock::new();
    let mut service = service(&clock, []);

    let acknowledged = service
        .send_message(
            &vec![0u8; MAX_MESSAGE_SIZE + 1],
            BROADCAST_ADDRESS_64,
            BUDGET_MS,
            NON_MOTION_DONE_MS,
        )
        .expect("no serial error");

    assert!(
        !acknowledged,
        "C# logs 'Message too large' and returns false"
    );
    assert!(service.link().writes().is_empty());
    assert_eq!(service.total_fragments_sent(), 0);
}

#[test]
fn a_send_with_no_done_gives_up_at_the_caller_budget() {
    let clock = ManualClock::new();
    let mut service = service(&clock, []);

    let acknowledged = service
        .send_message(b"PING", BROADCAST_ADDRESS_64, BUDGET_MS, NON_MOTION_DONE_MS)
        .expect("no serial error");

    assert!(!acknowledged);
    assert!(
        clock.now_ms() >= BUDGET_MS,
        "the whole budget was spent waiting"
    );
    assert_eq!(
        service.session_counts(),
        (0, 0),
        "the C# `finally` cleans up"
    );
}

/// The motion half of the test above: the same silence, but bounded by the two-interval DONE
/// deadline instead of the caller's budget, so the stop-and-wait above hears about it in about a
/// second rather than after the 30 s session budget.
#[test]
fn a_motion_send_with_no_done_gives_up_two_fragment_intervals_after_the_last_fragment() {
    let clock = ManualClock::new();
    let mut service = service(&clock, []);

    let acknowledged = service
        .send_message(
            b"READ_FILE_CHUNK",
            BROADCAST_ADDRESS_64,
            SESSION_TIMEOUT_MS,
            DONE_TIMEOUT_MS,
        )
        .expect("no serial error");

    assert!(!acknowledged);
    assert!(
        clock.now_ms() > DONE_TIMEOUT_MS,
        "the DONE deadline is what fired (gave up at {} ms)",
        clock.now_ms()
    );
    assert!(
        clock.now_ms() < DONE_TIMEOUT_MS + 2 * FRAGMENT_TIMEOUT_MS,
        "and it fired at the deadline, not at the 30 s budget (gave up at {} ms)",
        clock.now_ms()
    );
    assert_eq!(service.session_counts(), (0, 0));
}

/// Strictly `>`, the way `Src/fragment_tx.c` compares: a DONE that lands *on* the two-interval
/// deadline is still in time. The companion give-up above only proves the wait ends; this is
/// what pins which side of 1000 ms it ends on.
#[test]
fn a_done_landing_exactly_on_the_two_interval_deadline_is_still_accepted() {
    let clock = ManualClock::new();
    let mut service = service(&clock, [(DONE_TIMEOUT_MS, done_frame(1))]);

    let acknowledged = service
        .send_message(
            b"READ_FILE_CHUNK",
            BROADCAST_ADDRESS_64,
            SESSION_TIMEOUT_MS,
            DONE_TIMEOUT_MS,
        )
        .expect("no serial error");

    assert!(acknowledged, "still waiting at exactly {DONE_TIMEOUT_MS} ms");
    assert_eq!(clock.now_ms(), DONE_TIMEOUT_MS);
}

/// `session->last_send_tick = now` on a repair: a NACK round means the sender has just finished
/// sending again, so its two intervals of silence start over. Without the restart the DONE below
/// — which arrives a full interval after the retransmission — would miss the deadline.
#[test]
fn a_nack_retransmission_restarts_the_done_clock() {
    let clock = ManualClock::new();
    let message = vec![0x22u8; 100];
    let nack_at = DONE_TIMEOUT_MS - FRAGMENT_TIMEOUT_MS / 2;
    let mut service = service(
        &clock,
        [
            (nack_at, nack_frame(1, &[2])),
            (nack_at + DONE_TIMEOUT_MS, done_frame(1)),
        ],
    );

    let acknowledged = service
        .send_message(
            &message,
            BROADCAST_ADDRESS_64,
            SESSION_TIMEOUT_MS,
            DONE_TIMEOUT_MS,
        )
        .expect("no serial error");

    assert!(
        acknowledged,
        "the repair restarted the clock, so the DONE at {} ms was still in time",
        nack_at + DONE_TIMEOUT_MS
    );
    assert_eq!(service.retransmitted_fragments(), 1);
    assert!(
        clock.now_ms() > DONE_TIMEOUT_MS,
        "and it arrived past the deadline the original send would have had"
    );
}

/// The mirror: no repair, so the clock is never restarted and the same late DONE is too late.
#[test]
fn without_a_retransmission_the_same_late_done_misses_the_deadline() {
    let clock = ManualClock::new();
    let message = vec![0x22u8; 100];
    let nack_at = DONE_TIMEOUT_MS - FRAGMENT_TIMEOUT_MS / 2;
    let mut service = service(&clock, [(nack_at + DONE_TIMEOUT_MS, done_frame(1))]);

    let acknowledged = service
        .send_message(
            &message,
            BROADCAST_ADDRESS_64,
            SESSION_TIMEOUT_MS,
            DONE_TIMEOUT_MS,
        )
        .expect("no serial error");

    assert!(!acknowledged);
}

#[test]
fn an_incoming_message_is_reassembled_acknowledged_and_reported() {
    let clock = ManualClock::new();
    let message = vec![0x5Au8; 100];
    let reads = fragments_of(&message)
        .into_iter()
        .map(|fragment| (0u64, rx_packet_frame(&fragment, PEER_ADDRESS)));
    let mut service = service(&clock, reads);

    let events = pump_all(&mut service, 6);

    let progress = events
        .iter()
        .filter(|event| matches!(event, ServiceEvent::FragmentActivity { .. }))
        .count();
    assert_eq!(progress, 4, "one `OnFragmentProgress` per stored fragment");

    let received: Vec<&ServiceEvent> = events
        .iter()
        .filter(|event| matches!(event, ServiceEvent::MessageReceived { .. }))
        .collect();
    let [ServiceEvent::MessageReceived {
        data,
        source_address,
    }] = received.as_slice()
    else {
        panic!("expected exactly one reassembled message, got {events:?}");
    };
    assert_eq!(*data, message);
    assert_eq!(*source_address, PEER_ADDRESS);

    assert_eq!(service.messages_completed(), 1);
    assert_eq!(
        service.link().on_air(),
        vec![done::to_bytes(1)],
        "a DONE goes back before the message is reported"
    );
    assert_eq!(service.session_counts(), (0, 0));
}

/// Only the direct cable forgets what it delivered when it sends the next request
/// (`virtual_xbee.rs`). Over radio a replay stays one.
#[test]
fn a_radios_message_replayed_after_the_next_request_is_still_dropped() {
    let clock = ManualClock::new();
    let message = vec![0x5Au8; 70];
    let answer = |request_id| {
        fragments_of(&message)
            .iter()
            .map(|fragment| (0u64, rx_packet_frame(fragment, PEER_ADDRESS)))
            .chain([(0, done_frame(request_id))])
            .collect::<Vec<_>>()
    };
    let link = ScriptedLink::replying(clock.clone(), [answer(1), answer(2)]);
    let mut service = XBeeService::new(link, clock.clone());

    let mut events = Vec::new();
    for _ in 0..2 {
        assert!(service
            .send_message(b"PING", BROADCAST_ADDRESS_64, BUDGET_MS, NON_MOTION_DONE_MS)
            .expect("no serial error"));
        events.extend(pump_all(&mut service, 6));
    }

    let delivered = events
        .iter()
        .filter(|event| matches!(event, ServiceEvent::MessageReceived { .. }))
        .count();
    assert_eq!(delivered, 1);
    assert_eq!(service.messages_completed(), 1);
    assert_eq!(service.session_counts(), (0, 0));
}

#[test]
fn two_peers_using_the_same_msg_id_are_reassembled_and_acknowledged_separately() {
    const OTHER_PEER: u64 = 0x0013_A200_41B2_0001;
    let clock = ManualClock::new();
    let (mine, theirs) = (vec![0x11u8; 70], vec![0x22u8; 70]);
    let (a, b) = (fragments_of(&mine), fragments_of(&theirs));
    assert_eq!(a.len(), 3);
    // A0, B1, A1, B0, B2, A2: each peer's fragments are interleaved with the other's.
    let reads = [
        (&a[0], PEER_ADDRESS),
        (&b[1], OTHER_PEER),
        (&a[1], PEER_ADDRESS),
        (&b[0], OTHER_PEER),
        (&b[2], OTHER_PEER),
        (&a[2], PEER_ADDRESS),
    ]
    .map(|(fragment, source)| (0u64, rx_packet_frame(fragment, source)));
    let mut service = service(&clock, reads);

    let events = pump_all(&mut service, 8);

    let received: Vec<(u64, &Vec<u8>)> = events
        .iter()
        .filter_map(|event| match event {
            ServiceEvent::MessageReceived {
                data,
                source_address,
            } => Some((*source_address, data)),
            _ => None,
        })
        .collect();
    assert_eq!(received, vec![(OTHER_PEER, &theirs), (PEER_ADDRESS, &mine)]);
    assert_eq!(
        service.link().on_air_addressed(),
        vec![
            (OTHER_PEER, done::to_bytes(1)),
            (PEER_ADDRESS, done::to_bytes(1))
        ],
        "each DONE goes to the peer whose message completed, and nothing is NACKed"
    );
    assert_eq!(service.session_counts(), (0, 0));
}

#[test]
fn a_nack_retransmits_only_the_missing_fragments() {
    let clock = ManualClock::new();
    let message = vec![0x11u8; 100];
    let fragments = fragments_of(&message);
    let mut service = service(&clock, [(0, nack_frame(1, &[1, 3])), (0, done_frame(1))]);

    assert!(service
        .send_message(&message, BROADCAST_ADDRESS_64, BUDGET_MS, NON_MOTION_DONE_MS)
        .expect("no serial error"));

    assert_eq!(service.retransmitted_fragments(), 2);
    assert_eq!(service.total_fragments_sent(), 6);
    assert_eq!(
        service.link().on_air()[4..],
        [fragments[1].clone(), fragments[3].clone()]
    );
}

#[test]
fn a_nack_for_an_unknown_message_is_ignored() {
    let clock = ManualClock::new();
    let mut service = service(&clock, [(0, nack_frame(0x4242, &[0]))]);

    let events = pump_all(&mut service, 3);

    assert!(events.is_empty(), "C# logs and ignores it: {events:?}");
    assert!(service.link().writes().is_empty());
}

#[test]
fn too_many_nack_rounds_abandons_the_send_without_waiting_for_the_budget() {
    let clock = ManualClock::new();
    let rounds = usize::try_from(MAX_NACK_ROUNDS).expect("10 fits") + 1;
    let reads = (0..rounds).map(|_| (0u64, nack_frame(1, &[0])));
    let mut service = service(&clock, reads);

    let acknowledged = service
        .send_message(b"PING", BROADCAST_ADDRESS_64, BUDGET_MS, NON_MOTION_DONE_MS)
        .expect("no serial error");

    assert!(
        !acknowledged,
        "the 11th round completes the session with false"
    );
    assert_eq!(service.retransmitted_fragments(), MAX_NACK_ROUNDS);
    assert!(
        clock.now_ms() < BUDGET_MS,
        "C# resolves the wait as soon as the session is completed, not at the deadline"
    );
}

#[test]
fn a_hole_behind_the_last_fragment_is_nacked_immediately() {
    let clock = ManualClock::new();
    // 70 B at a 30 B MTU is 3 fragments; fragment 1 never arrives.
    let fragments = fragments_of(&[0x33u8; 70]);
    let mut service = service(
        &clock,
        [
            (0, rx_packet_frame(&fragments[0], PEER_ADDRESS)),
            (0, rx_packet_frame(&fragments[2], PEER_ADDRESS)),
        ],
    );

    pump_all(&mut service, 3);

    assert_eq!(
        service.nacks_sent(),
        1,
        "no waiting for the activity timeout"
    );
    assert_eq!(
        nacks_on_air(&service),
        [NackMessage {
            msg_id: 1,
            missing_indices: vec![1],
        }]
    );
}

#[test]
fn an_rx_session_that_goes_quiet_is_nacked_by_the_cleanup_tick() {
    let clock = ManualClock::new();
    let fragments = fragments_of(&[0x44u8; 70]);
    let mut service = service(&clock, [(0, rx_packet_frame(&fragments[0], PEER_ADDRESS))]);

    // Each idle pump burns one 100 ms read timeout, so this covers the 500 ms fragment
    // timeout and the 500 ms cleanup cadence.
    pump_all(&mut service, 15);

    assert!(service.nacks_sent() >= 1);
    assert_eq!(
        nacks_on_air(&service)[0],
        NackMessage {
            msg_id: 1,
            missing_indices: vec![1, 2],
        }
    );
}

#[test]
fn an_rx_session_is_given_up_on_after_the_last_nack_round() {
    let clock = ManualClock::new();
    let fragments = fragments_of(&[0x55u8; 70]);
    let mut service = service(&clock, [(0, rx_packet_frame(&fragments[0], PEER_ADDRESS))]);

    // `handle_activity_timeout` restarts the activity clock, so a NACK round costs one full
    // 500 ms fragment timeout plus the 500 ms cleanup cadence — the 11th gives up.
    let events = pump_all(&mut service, 130);

    assert_eq!(service.nacks_sent(), MAX_NACK_ROUNDS);
    assert!(
        events.iter().any(|event| matches!(
            event,
            ServiceEvent::Dropped(DropReason::MaxNackRoundsExceeded { msg_id: 1 })
        )),
        "expected the session to be dropped: {events:?}"
    );
    assert_eq!(service.session_counts(), (0, 0));
}

#[test]
fn disconnect_marks_the_service_down_and_abandons_every_session() {
    let clock = ManualClock::new();
    let fragments = fragments_of(&[0x66u8; 70]);
    let mut service = service(&clock, [(0, rx_packet_frame(&fragments[0], PEER_ADDRESS))]);
    pump_all(&mut service, 2);
    assert_eq!(service.session_counts(), (0, 1));

    service.disconnect();

    assert!(!service.is_connected());
    assert_eq!(service.session_counts(), (0, 0));
}

#[test]
fn reset_stats_zeroes_both_halves() {
    let clock = ManualClock::new();
    let message = vec![0x77u8; 100];
    let reads = fragments_of(&message)
        .into_iter()
        .map(|fragment| (0u64, rx_packet_frame(&fragment, PEER_ADDRESS)))
        .chain([(0, done_frame(1))]);
    let mut service = service(&clock, reads);
    assert!(service
        .send_message(&message, BROADCAST_ADDRESS_64, BUDGET_MS, NON_MOTION_DONE_MS)
        .expect("no serial error"));
    assert!(service.total_fragments_sent() > 0);
    assert!(service.total_fragments_received() > 0);

    service.reset_stats();

    assert_eq!(service.total_fragments_sent(), 0);
    assert_eq!(service.retransmitted_fragments(), 0);
    assert_eq!(service.total_fragments_received(), 0);
    assert_eq!(service.messages_completed(), 0);
    assert_eq!(service.nacks_sent(), 0);
    assert_eq!(service.crc_failures(), 0);
}
