//! TX/RX session bookkeeping.
//!
//! Port of `Core/Link/SessionManager.cs`. Two deliberate changes keep the crate I/O-free:
//!
//! * `DateTime.UtcNow` becomes a [`Millis`] argument, so tests advance time without sleeping.
//! * The 500 ms `System.Threading.Timer` and its two events become
//!   [`SessionManager::cleanup_expired_sessions`], which the caller ticks and which returns the
//!   timeouts that fired instead of invoking them.
//!
//! One addition C# lacks: a bounded memory of completed `(source_address, msg_id)` pairs, so a
//! late duplicate or a replayed fragment set is not reassembled and delivered a second time.
//! Entries live [`COMPLETED_TTL_MS`], at most [`COMPLETED_CAPACITY`] at once (oldest evicted).
//! Each keeps the message's [`Fingerprint`] so a different message reusing the id is told apart.

use std::collections::{BTreeMap, HashMap, VecDeque};

use crate::fragment::{FRAGMENT_TIMEOUT_MS, SESSION_TIMEOUT_MS};

/// Monotonic milliseconds. Only differences matter, so any steady clock works.
pub type Millis = u64;

/// How often C# runs its cleanup timer; callers should tick at the same cadence.
pub const CLEANUP_INTERVAL_MS: u64 = 500;

/// How long a completed `(source_address, msg_id)` is remembered: as long as the sender keeps
/// the TX session that could still be retransmitting it.
pub const COMPLETED_TTL_MS: u64 = SESSION_TIMEOUT_MS;

/// Most completed messages remembered at once; the oldest is evicted to make room.
pub const COMPLETED_CAPACITY: usize = 256;

/// Reboot rule, part 1: the remembered id must be one a freshly booted sender starts with. The
/// protocol has no boot/epoch signal; [`SessionManager::next_msg_id`] (ACC, and VD through this
/// crate) starts every process at 1, so a reboot shows up as ids 1, 2, 3… again.
pub const REBOOT_LOW_MSG_ID: u16 = 4;

/// Reboot rule, part 2: the source's newest completed id must be more than this far *ahead* of
/// the remembered id (counted backwards modulo the 1..=65535 id space, so 65535 → 1 is a step of
/// one, not a jump). A replay of a recent or slightly older message stays suppressed.
pub const REBOOT_MIN_BACKWARD_JUMP: u16 = 16;

/// Reboot rule, part 3: nothing from the source completed for at least this long. Restarting the
/// MCU and the radio takes seconds; a duplicate on the air or a sender that missed DONE arrives
/// within [`crate::fragment::DONE_TIMEOUT_MS`] of the completion.
pub const REBOOT_MIN_SILENCE_MS: u64 = 2_000;

/// Sender-side session (`TxSession`).
#[derive(Debug, Clone)]
pub struct TxSession {
    /// Message id these fragments carry.
    pub msg_id: u16,
    /// Message before fragmentation.
    pub original_data: Vec<u8>,
    /// Encoded frames, indexed by fragment index.
    pub fragments: Vec<Vec<u8>>,
    /// When the session was created.
    pub start_time: Millis,
    /// NACK rounds served so far.
    pub nack_rounds: u32,
}

/// Receiver-side session (`RxSession`), keyed by `(source_address, msg_id)`: every sender
/// numbers its own messages, so the same id from two peers is two different messages.
#[derive(Debug, Clone)]
pub struct RxSession {
    /// Message id being reassembled.
    pub msg_id: u16,
    /// `total_len` from the first fragment seen.
    pub total_len: u32,
    /// `frag_cnt` from the first fragment seen.
    pub frag_cnt: u16,
    /// Stored payloads, indexed by fragment index.
    pub fragment_payloads: Vec<Option<Vec<u8>>>,
    /// Which indices have arrived.
    pub received_bitmap: Vec<bool>,
    /// Last time a new fragment was stored.
    pub last_activity_time: Millis,
    /// When the session was created.
    pub start_time: Millis,
    /// NACK rounds sent so far.
    pub nacks_sent: u32,
    /// 64-bit address the fragments come from; half of the session key.
    pub source_address: u64,
}

/// What a completed message's fragment 0 looked like: its shape and payload. A replay or late
/// duplicate is byte-identical, so a fragment 0 under the same `(source_address, msg_id)` that
/// does not match is provably another message. Payloads are at most 255 bytes, so 256 entries
/// stay under 70 KiB even at the largest payload (ACC's MTU caps it at 34).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Fingerprint {
    /// `total_len` of the message.
    pub total_len: u32,
    /// `frag_cnt` of the message.
    pub frag_cnt: u16,
    /// Fragment 0's payload.
    pub first_payload: Vec<u8>,
}

/// A timeout that fired during [`SessionManager::cleanup_expired_sessions`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SessionTimeout {
    /// `OnRxSessionTimeout` — the session outlived [`SESSION_TIMEOUT_MS`] and was removed.
    RxSessionExpired {
        /// Message id that was dropped.
        msg_id: u16,
        /// Address the dropped message was coming from.
        source_address: u64,
    },
    /// `OnRxActivityTimeout` — no new fragment for [`FRAGMENT_TIMEOUT_MS`] and still incomplete.
    /// The session stays alive; the receiver decides whether to NACK.
    RxActivityExpired {
        /// Message id that went quiet.
        msg_id: u16,
        /// Address to send the NACK to.
        source_address: u64,
    },
    /// A TX session outlived [`SESSION_TIMEOUT_MS`] and was completed with `false`.
    TxSessionExpired {
        /// Message id that was abandoned.
        msg_id: u16,
    },
}

/// Owns the live TX and RX sessions and hands out message ids.
#[derive(Debug)]
pub struct SessionManager {
    tx_sessions: BTreeMap<u16, TxSession>,
    rx_sessions: BTreeMap<(u64, u16), RxSession>,
    next_msg_id: u16,
    /// Completion time and fingerprint per `(source_address, msg_id)`; the latest one when a
    /// key recurs.
    completed: HashMap<(u64, u16), (Millis, Fingerprint)>,
    /// Completion order, oldest first. Every `completed` entry has a matching element here;
    /// an element whose time no longer matches the map is a superseded leftover.
    completed_order: VecDeque<((u64, u16), Millis)>,
}

impl Default for SessionManager {
    fn default() -> Self {
        Self::new()
    }
}

impl SessionManager {
    /// Empty manager whose first message id is 1.
    #[must_use]
    pub fn new() -> Self {
        Self {
            tx_sessions: BTreeMap::new(),
            rx_sessions: BTreeMap::new(),
            next_msg_id: 1,
            completed: HashMap::new(),
            completed_order: VecDeque::new(),
        }
    }

    /// `GetNextMsgId` — 1..=65535, skipping 0 on wrap.
    pub fn next_msg_id(&mut self) -> u16 {
        let id = self.next_msg_id;
        self.next_msg_id = self.next_msg_id.wrapping_add(1);
        if self.next_msg_id == 0 {
            self.next_msg_id = 1;
        }
        id
    }

    /// `CreateTxSession`. Replaces any session with the same id, as the C# indexer does.
    pub fn create_tx_session(
        &mut self,
        msg_id: u16,
        data: Vec<u8>,
        fragments: Vec<Vec<u8>>,
        now: Millis,
    ) -> &mut TxSession {
        self.tx_sessions.insert(
            msg_id,
            TxSession {
                msg_id,
                original_data: data,
                fragments,
                start_time: now,
                nack_rounds: 0,
            },
        );
        self.tx_sessions
            .get_mut(&msg_id)
            .expect("just inserted this session")
    }

    /// `GetTxSession`.
    #[must_use]
    pub fn tx_session(&self, msg_id: u16) -> Option<&TxSession> {
        self.tx_sessions.get(&msg_id)
    }

    /// Mutable `GetTxSession`.
    pub fn tx_session_mut(&mut self, msg_id: u16) -> Option<&mut TxSession> {
        self.tx_sessions.get_mut(&msg_id)
    }

    /// `CompleteTxSession` — removes the session and reports the result its awaiter would see.
    ///
    /// `None` means there was nothing to complete, which is also what makes the C# `finally`
    /// block's `CompleteTxSession(msgId, false)` harmless after a DONE already succeeded:
    /// `TrySetResult` is a no-op once the session is gone.
    pub fn complete_tx_session(&mut self, msg_id: u16, success: bool) -> Option<bool> {
        self.tx_sessions.remove(&msg_id).map(|_| success)
    }

    /// `GetOrCreateRxSession` — `total_len`/`frag_cnt` come from whichever fragment of this
    /// `(source_address, msg_id)` arrives first and are never revised here, as in C#. Unlike
    /// C#, which keys on `msg_id` alone, a second source never joins another source's session,
    /// and the receiver replaces a session outright when a fragment 0 with another shape arrives
    /// (see [`crate::FragmentReceiver::stale_sessions_dropped`]).
    pub fn get_or_create_rx_session(
        &mut self,
        msg_id: u16,
        total_len: u32,
        frag_cnt: u16,
        source_address: u64,
        now: Millis,
    ) -> &mut RxSession {
        self.rx_sessions
            .entry((source_address, msg_id))
            .or_insert_with(|| RxSession {
                msg_id,
                total_len,
                frag_cnt,
                fragment_payloads: vec![None; usize::from(frag_cnt)],
                received_bitmap: vec![false; usize::from(frag_cnt)],
                last_activity_time: now,
                start_time: now,
                nacks_sent: 0,
                source_address,
            })
    }

    /// `GetRxSession`.
    #[must_use]
    pub fn rx_session(&self, msg_id: u16, source_address: u64) -> Option<&RxSession> {
        self.rx_sessions.get(&(source_address, msg_id))
    }

    /// Every live RX session, in ascending `(source_address, msg_id)` order.
    pub fn rx_sessions(&self) -> impl Iterator<Item = &RxSession> {
        self.rx_sessions.values()
    }

    /// Mutable `GetRxSession`.
    pub fn rx_session_mut(&mut self, msg_id: u16, source_address: u64) -> Option<&mut RxSession> {
        self.rx_sessions.get_mut(&(source_address, msg_id))
    }

    /// `RemoveRxSession`; `true` when a session was actually removed.
    pub fn remove_rx_session(&mut self, msg_id: u16, source_address: u64) -> bool {
        self.rx_sessions.remove(&(source_address, msg_id)).is_some()
    }

    /// `UpdateRxActivity`.
    pub fn update_rx_activity(&mut self, msg_id: u16, source_address: u64, now: Millis) {
        if let Some(session) = self.rx_sessions.get_mut(&(source_address, msg_id)) {
            session.last_activity_time = now;
        }
    }

    /// `GetMissingFragments` — ascending indices, empty for an unknown session.
    #[must_use]
    pub fn missing_fragments(&self, msg_id: u16, source_address: u64) -> Vec<u16> {
        let Some(session) = self.rx_sessions.get(&(source_address, msg_id)) else {
            return Vec::new();
        };
        session
            .received_bitmap
            .iter()
            .enumerate()
            .filter(|(_, received)| !**received)
            .map(|(idx, _)| idx as u16)
            .collect()
    }

    /// `IsRxComplete`. A session with `frag_cnt == 0` has an empty bitmap and so counts as
    /// complete, which is what the C# `foreach` does too.
    #[must_use]
    pub fn is_rx_complete(&self, msg_id: u16, source_address: u64) -> bool {
        self.rx_sessions
            .get(&(source_address, msg_id))
            .is_some_and(|session| session.received_bitmap.iter().all(|received| *received))
    }

    /// `ReassembleMessage` — concatenate payloads into a `total_len` buffer.
    ///
    /// `None` for an unknown or incomplete session. Payloads summing to more than `total_len`
    /// also return `None`, where C# throws out of `Array.Copy`; summing to less leaves the tail
    /// zero-filled, as the C# `new byte[TotalLen]` does.
    #[must_use]
    pub fn reassemble_message(&self, msg_id: u16, source_address: u64) -> Option<Vec<u8>> {
        let session = self.rx_sessions.get(&(source_address, msg_id))?;
        if !self.is_rx_complete(msg_id, source_address) {
            return None;
        }

        let mut result = vec![0u8; session.total_len as usize];
        let mut offset = 0usize;
        for payload in &session.fragment_payloads[..usize::from(session.frag_cnt)] {
            let payload = payload.as_ref()?;
            let end = offset.checked_add(payload.len())?;
            if end > result.len() {
                return None;
            }
            result[offset..end].copy_from_slice(payload);
            offset = end;
        }

        Some(result)
    }

    /// `CleanupExpiredSessions` — the timer callback, as a function returning what fired.
    ///
    /// RX sessions are checked before TX sessions, RX in ascending `(source_address, msg_id)`
    /// order and TX in ascending message-id order; C# iterates a `ConcurrentDictionary`
    /// snapshot, whose order is unspecified.
    pub fn cleanup_expired_sessions(&mut self, now: Millis) -> Vec<SessionTimeout> {
        let mut timeouts = Vec::new();

        let rx_keys: Vec<(u64, u16)> = self.rx_sessions.keys().copied().collect();
        for (source_address, msg_id) in rx_keys {
            let Some(session) = self.rx_sessions.get(&(source_address, msg_id)) else {
                continue;
            };
            let age = now.saturating_sub(session.start_time);
            let inactive = now.saturating_sub(session.last_activity_time);

            if age > SESSION_TIMEOUT_MS {
                if self.remove_rx_session(msg_id, source_address) {
                    timeouts.push(SessionTimeout::RxSessionExpired {
                        msg_id,
                        source_address,
                    });
                }
            } else if inactive > FRAGMENT_TIMEOUT_MS && !self.is_rx_complete(msg_id, source_address)
            {
                timeouts.push(SessionTimeout::RxActivityExpired {
                    msg_id,
                    source_address,
                });
            }
        }

        self.prune_completed(now);

        let tx_keys: Vec<u16> = self.tx_sessions.keys().copied().collect();
        for msg_id in tx_keys {
            let Some(session) = self.tx_sessions.get(&msg_id) else {
                continue;
            };
            if now.saturating_sub(session.start_time) > SESSION_TIMEOUT_MS {
                self.complete_tx_session(msg_id, false);
                timeouts.push(SessionTimeout::TxSessionExpired { msg_id });
            }
        }

        timeouts
    }

    /// `ClearAllSessions` — completes every TX session with `false` and drops every RX session,
    /// along with the memory of completed messages.
    pub fn clear_all_sessions(&mut self) {
        self.tx_sessions.clear();
        self.rx_sessions.clear();
        self.completed.clear();
        self.completed_order.clear();
    }

    /// Remember that `(source_address, msg_id)` was just delivered, and what it looked like.
    pub fn mark_rx_completed(
        &mut self,
        msg_id: u16,
        source_address: u64,
        fingerprint: Fingerprint,
        now: Millis,
    ) {
        self.prune_completed(now);
        while self.completed_order.len() >= COMPLETED_CAPACITY {
            self.pop_oldest_completed();
        }
        let key = (source_address, msg_id);
        self.completed.insert(key, (now, fingerprint));
        self.completed_order.push_back((key, now));
    }

    /// Whether `(source_address, msg_id)` completed within the last [`COMPLETED_TTL_MS`].
    #[must_use]
    pub fn is_recently_completed(&self, msg_id: u16, source_address: u64, now: Millis) -> bool {
        self.completed
            .get(&(source_address, msg_id))
            .is_some_and(|(at, _)| now.saturating_sub(*at) <= COMPLETED_TTL_MS)
    }

    /// The fingerprint of `(source_address, msg_id)` while it is remembered.
    #[must_use]
    pub fn completed_fingerprint(
        &self,
        msg_id: u16,
        source_address: u64,
        now: Millis,
    ) -> Option<&Fingerprint> {
        self.completed
            .get(&(source_address, msg_id))
            .filter(|(at, _)| now.saturating_sub(*at) <= COMPLETED_TTL_MS)
            .map(|(_, fingerprint)| fingerprint)
    }

    /// Forget one remembered completion (a different message now uses its id).
    pub fn forget_completed(&mut self, msg_id: u16, source_address: u64) {
        let key = (source_address, msg_id);
        self.completed.remove(&key);
        self.completed_order.retain(|(k, _)| *k != key);
    }

    /// Whether a new message `msg_id` from `source_address`, which is still in completed memory,
    /// is evidently the first message of a sender that rebooted and restarted its ids. All three
    /// must hold: `msg_id <= REBOOT_LOW_MSG_ID`, the source's newest completed id is more than
    /// [`REBOOT_MIN_BACKWARD_JUMP`] ahead of it, and that newest completion is at least
    /// [`REBOOT_MIN_SILENCE_MS`] old. Conservative on purpose: a reboot after only a few messages
    /// is not detected here, but no plain replay of a recent message is ever let through. Its
    /// reused ids are still delivered when their fragment 0 differs from the remembered
    /// [`Fingerprint`] (see the receiver).
    #[must_use]
    pub fn looks_like_reboot(&self, msg_id: u16, source_address: u64, now: Millis) -> bool {
        if msg_id == 0 || msg_id > REBOOT_LOW_MSG_ID {
            return false;
        }
        let Some(((_, newest), at)) = self
            .completed_order
            .iter()
            .rev()
            .find(|((source, _), _)| *source == source_address)
        else {
            return false;
        };
        // Ids live in 1..=65535; step back from `newest` to `msg_id` in that ring.
        let back = (u32::from(*newest) + 65_535 - u32::from(msg_id)) % 65_535;
        back > u32::from(REBOOT_MIN_BACKWARD_JUMP)
            && now.saturating_sub(*at) >= REBOOT_MIN_SILENCE_MS
    }

    /// Forget every remembered completion from `source_address` (it rebooted).
    pub fn forget_completed_from(&mut self, source_address: u64) {
        self.completed
            .retain(|(source, _), _| *source != source_address);
        self.completed_order
            .retain(|((source, _), _)| *source != source_address);
    }

    /// Drop every open RX session from `source_address` (it rebooted, so they can only ever
    /// collect fragments of its new messages); returns how many were dropped. C# has no such step.
    pub fn drop_rx_sessions_from(&mut self, source_address: u64) -> usize {
        let before = self.rx_sessions.len();
        self.rx_sessions
            .retain(|(source, _), _| *source != source_address);
        before - self.rx_sessions.len()
    }

    /// Completed messages currently remembered.
    #[must_use]
    pub fn completed_count(&self) -> usize {
        self.completed.len()
    }

    /// Drop remembered completions older than [`COMPLETED_TTL_MS`].
    fn prune_completed(&mut self, now: Millis) {
        while self
            .completed_order
            .front()
            .is_some_and(|(_, at)| now.saturating_sub(*at) > COMPLETED_TTL_MS)
        {
            self.pop_oldest_completed();
        }
    }

    fn pop_oldest_completed(&mut self) {
        if let Some((key, at)) = self.completed_order.pop_front() {
            if self.completed.get(&key).map(|(t, _)| *t) == Some(at) {
                self.completed.remove(&key);
            }
        }
    }

    /// `GetSessionCounts` — `(tx, rx)`.
    #[must_use]
    pub fn session_counts(&self) -> (usize, usize) {
        (self.tx_sessions.len(), self.rx_sessions.len())
    }
}
