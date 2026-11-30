//! Bounded, seeded stress tests for the fragment link: lossy/reordered/duplicated delivery with
//! NACK recovery and exactly-once delivery, two interleaved sources, msg_id wrap-around, and CRC-valid junk headers.
//! Deterministic: a fixed splitmix64 seed per test, so any failure replays exactly.

use acc_link::fragment::{
    FragmentHeader, FragmentType, CRC_SIZE, HEADER_SIZE, MAX_MESSAGE_SIZE, MAX_NACK_INDICES,
    SESSION_TIMEOUT_MS, VERSION,
};
use acc_link::{
    crc16, FragmentReceiver, FragmentTransmitter, NackOutcome, RxEvent, SessionManager,
};

struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }
    fn below(&mut self, n: usize) -> usize {
        (self.next() % n as u64) as usize
    }
    fn bytes(&mut self, n: usize) -> Vec<u8> {
        (0..n).map(|_| self.next() as u8).collect()
    }
    fn blob(&mut self, max: usize) -> Vec<u8> {
        let n = self.below(max);
        self.bytes(n)
    }
    fn shuffle<T>(&mut self, v: &mut [T]) {
        for i in (1..v.len()).rev() {
            v.swap(i, self.below(i + 1));
        }
    }
}

const A: u64 = 0x0013_A200_0000_0001;
const B: u64 = 0x0013_A200_0000_0002;

fn delivered(events: &[RxEvent]) -> Vec<(u64, Vec<u8>)> {
    events
        .iter()
        .filter_map(|e| match e {
            RxEvent::MessageReceived {
                data,
                source_address,
            } => Some((*source_address, data.clone())),
            _ => None,
        })
        .collect()
}

/// Random message, random payload size, frames lost/duplicated/reordered; the receiver NACKs on
/// activity timeout and the transmitter retransmits until the message lands exactly once.
#[test]
fn lossy_reordered_delivery_recovers_via_nack() {
    let mut rng = Rng(0xACC0_0001);
    for iter in 0..300 {
        let len = match rng.below(4) {
            0 => rng.below(40),
            1 => rng.below(1_000),
            _ => rng.below(4_097),
        };
        let data = rng.bytes(len);
        let mut tx_sessions = SessionManager::new();
        let mut tx = FragmentTransmitter::new();
        tx.set_payload_size(10 + rng.below(25));
        let plan = tx.begin_send(&mut tx_sessions, &data, 0).unwrap();

        let mut rx_sessions = SessionManager::new();
        let mut rx = FragmentReceiver::new();
        let mut now = 0u64;
        let mut got = Vec::new();
        let mut acked = 0;

        let mut air: Vec<Vec<u8>> = Vec::new();
        for f in &plan.fragments {
            if rng.below(5) != 0 {
                air.push(f.clone());
            }
            if rng.below(8) == 0 {
                air.push(f.clone());
            }
        }
        if air.is_empty() {
            // With nothing on the air no RX session exists to NACK; that is the host's
            // response timeout, not the link's job. Let one fragment through.
            air.push(plan.fragments[rng.below(plan.fragments.len())].clone());
        }
        let mut rounds = 0;
        loop {
            rng.shuffle(&mut air);
            for frame in std::mem::take(&mut air) {
                let events = rx.process_rf_data(&mut rx_sessions, &frame, A, now);
                for e in &events {
                    if let RxEvent::SendNack { missing, .. } = e {
                        assert!(missing.len() <= MAX_NACK_INDICES);
                        assert!(missing.windows(2).all(|w| w[0] < w[1]), "lowest-first");
                    }
                    if let RxEvent::SendDone { msg_id, .. } = e {
                        // The first DONE completes the TX session; re-sent ones find none.
                        if tx.handle_done(&mut tx_sessions, *msg_id) == Some(true) {
                            acked += 1;
                        }
                    }
                }
                // Frames still in flight after completion are delivered to the receiver too:
                // its completed-message memory must keep delivery exactly-once.
                got.extend(delivered(&events));
            }
            if !got.is_empty() {
                // Then replay the whole set once more, as a confused radio might.
                for f in &plan.fragments {
                    let events = rx.process_rf_data(&mut rx_sessions, f, A, now);
                    assert!(
                        events
                            .iter()
                            .all(|e| matches!(e, RxEvent::SendDone { .. })),
                        "iter {iter}: a replay only re-acknowledges"
                    );
                }
                break;
            }
            rounds += 1;
            assert!(rounds < 10, "iter {iter}: no completion within NACK rounds");
            now += 600;
            let timeouts = rx_sessions.cleanup_expired_sessions(now);
            let mut nack = None;
            for t in timeouts {
                if let acc_link::SessionTimeout::RxActivityExpired {
                    msg_id,
                    source_address,
                } = t
                {
                    for e in
                        rx.handle_activity_timeout(&mut rx_sessions, msg_id, source_address, now)
                    {
                        if let RxEvent::SendNack { frame, .. } = e {
                            nack = Some(frame);
                        }
                    }
                }
            }
            let nack = nack.expect("an incomplete session must NACK");
            let parsed = acc_link::NackMessage::from_bytes(&nack).unwrap();
            match tx.handle_nack(&mut tx_sessions, &parsed) {
                // Retransmissions are lossless so every round makes progress.
                NackOutcome::Retransmit { frames, .. } => air.extend(frames),
                other => panic!("iter {iter}: unexpected {other:?}"),
            }
        }
        assert_eq!(got, vec![(A, data)], "iter {iter}: exactly once");
        assert_eq!(acked, 1, "iter {iter}");
        assert_eq!(rx_sessions.session_counts(), (0, 0));
        assert_eq!(rx_sessions.completed_count(), 1);
        assert_eq!(tx_sessions.session_counts(), (0, 0));
    }
}

/// Two sources sharing msg_ids, fragments interleaved randomly: each reassembles its own bytes.
#[test]
fn two_sources_interleaved_with_same_msg_ids() {
    let mut rng = Rng(0xACC0_0002);
    for iter in 0..200 {
        let a = rng.blob(600);
        let b = rng.blob(600);
        let frames = |d: &[u8]| {
            let mut s = SessionManager::new();
            FragmentTransmitter::new()
                .begin_send(&mut s, d, 0)
                .unwrap()
                .fragments
        };
        let mut air: Vec<(u64, Vec<u8>)> = frames(&a)
            .into_iter()
            .map(|f| (A, f))
            .chain(frames(&b).into_iter().map(|f| (B, f)))
            .collect();
        rng.shuffle(&mut air);
        let mut sessions = SessionManager::new();
        let mut rx = FragmentReceiver::new();
        let mut got = Vec::new();
        for (src, f) in &air {
            got.extend(delivered(&rx.process_rf_data(&mut sessions, f, *src, 0)));
        }
        got.sort();
        let mut want = vec![(A, a), (B, b)];
        want.sort();
        assert_eq!(got, want, "iter {iter}");
        assert_eq!(sessions.session_counts(), (0, 0));
    }
}

/// msg_id runs 1..=65535 then skips 0; messages either side of the wrap still reassemble.
#[test]
fn msg_id_wraps_without_zero_and_still_delivers() {
    let mut tx_sessions = SessionManager::new();
    for _ in 0..65_534 {
        tx_sessions.next_msg_id();
    }
    let mut tx = FragmentTransmitter::new();
    let mut rx_sessions = SessionManager::new();
    let mut rx = FragmentReceiver::new();
    let mut rng = Rng(0xACC0_0003);
    let mut ids = Vec::new();
    for _ in 0..4 {
        let data = rng.blob(200);
        let plan = tx.begin_send(&mut tx_sessions, &data, 0).unwrap();
        ids.push(plan.msg_id);
        let mut got = Vec::new();
        for f in &plan.fragments {
            got.extend(delivered(&rx.process_rf_data(&mut rx_sessions, f, A, 0)));
        }
        assert_eq!(got, vec![(A, data)]);
    }
    assert_eq!(ids, vec![65_535, 1, 2, 3]);
}

/// Garbage and CRC-valid junk headers: no panic, no session for impossible geometry, and every
/// session that did open is evicted by the session timeout.
#[test]
fn junk_frames_never_panic_and_sessions_expire() {
    let mut rng = Rng(0xACC0_0004);
    let mut sessions = SessionManager::new();
    let mut rx = FragmentReceiver::new();
    let mut opened_max = 0;
    for i in 0..20_000u64 {
        let frame = match rng.below(3) {
            0 => rng.blob(80),
            1 => {
                // Random bytes behind a valid type byte and CRC.
                let n = rng.below(60) + 2;
                let mut f = rng.bytes(n);
                f[1] = [1u8, 2, 3][rng.below(3)];
                crc16::append(&mut f);
                f
            }
            _ => {
                let header = FragmentHeader {
                    version: if rng.below(10) == 0 { 2 } else { VERSION },
                    frame_type: FragmentType::Data as u8,
                    msg_id: rng.next() as u16,
                    frag_idx: rng.next() as u16 % 64,
                    frag_cnt: rng.next() as u16 % 64,
                    payload_len: rng.next() as u8,
                    total_len: rng.next() as u32 % (2 * MAX_MESSAGE_SIZE as u32),
                };
                let mut f = header.to_bytes().to_vec();
                let n = rng.below(40);
                f.extend(rng.bytes(n));
                crc16::append(&mut f);
                assert!(f.len() >= HEADER_SIZE + CRC_SIZE);
                f
            }
        };
        let src = if rng.below(2) == 0 { A } else { B };
        let _ = rx.process_rf_data(&mut sessions, &frame, src, i / 100);
        opened_max = opened_max.max(sessions.session_counts().1);
        assert!(sessions.completed_count() <= acc_link::session::COMPLETED_CAPACITY);
    }
    assert!(
        opened_max > 0,
        "the junk generator should open some sessions"
    );
    // Every opened session is older than SESSION_TIMEOUT_MS at this point and must go.
    let late = 20_000 / 100 + SESSION_TIMEOUT_MS + 1;
    sessions.cleanup_expired_sessions(late);
    assert_eq!(sessions.session_counts(), (0, 0));
    assert_eq!(sessions.completed_count(), 0);
}

/// A NACK naming arbitrary indices (out of range, duplicated) only resends real fragments.
#[test]
fn random_nack_indices_are_bounded_by_the_session() {
    let mut rng = Rng(0xACC0_0005);
    for _ in 0..500 {
        let data = rng.blob(2_000);
        let mut s = SessionManager::new();
        let mut tx = FragmentTransmitter::new();
        let plan = tx.begin_send(&mut s, &data, 0).unwrap();
        let idx: Vec<u16> = (0..rng.below(300))
            .map(|_| rng.next() as u16 % 200)
            .collect();
        let nack = acc_link::NackMessage {
            msg_id: plan.msg_id,
            missing_indices: idx.clone(),
        };
        let wire = nack.to_bytes();
        let parsed = acc_link::NackMessage::from_bytes(&wire).unwrap();
        assert_eq!(parsed.missing_indices, idx[..idx.len().min(255)]);
        if let NackOutcome::Retransmit { frames, .. } = tx.handle_nack(&mut s, &parsed) {
            let valid = parsed
                .missing_indices
                .iter()
                .filter(|&&i| usize::from(i) < plan.fragments.len())
                .count();
            assert_eq!(frames.len(), valid);
        } else {
            panic!("first NACK must retransmit");
        }
    }
}

#[test]
fn oversized_messages_are_rejected_without_a_session() {
    let mut s = SessionManager::new();
    let mut tx = FragmentTransmitter::new();
    for extra in [1usize, 2, 1_000] {
        let data = vec![0u8; MAX_MESSAGE_SIZE + extra];
        assert!(tx.begin_send(&mut s, &data, 0).is_err());
    }
    assert_eq!(s.session_counts(), (0, 0));
    assert!(tx
        .begin_send(&mut s, &vec![0u8; MAX_MESSAGE_SIZE], 0)
        .is_ok());
}
