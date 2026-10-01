//! Fragmentation and NACK-driven retransmission, sender side.
//!
//! Port of `Core/Link/FragmentTransmitter.cs` with the transport removed: instead of calling
//! `IXBeeTransport.SendDataNoWait` and awaiting a `TaskCompletionSource`, each entry point
//! returns the frames to put on the air plus the pacing C# applied with `Task.Delay` /
//! `Thread.Sleep`. Waiting for DONE belongs to the caller; the session's result is whatever
//! [`SessionManager::complete_tx_session`] reports.

use crate::crc16;
use crate::error::LinkError;
use crate::fragment::{
    FragmentHeader, FragmentType, CRC_SIZE, HEADER_SIZE, MAX_MESSAGE_SIZE, MAX_NACK_ROUNDS,
    MAX_PAYLOAD_SIZE, VERSION,
};
use crate::session::{Millis, SessionManager};

/// Smallest configurable MTU (`Math.Clamp` lower bound).
pub const MIN_PAYLOAD_SIZE: usize = 10;

/// Largest configurable MTU: DigiMesh `NP=49` minus header and CRC.
pub const MAX_CONFIGURABLE_PAYLOAD_SIZE: usize = 34;

/// Retransmissions between the pauses C# takes with `Thread.Sleep`.
pub const RETRANSMIT_PAUSE_EVERY: usize = 5;

/// Length of that pause.
pub const RETRANSMIT_PAUSE_MS: u64 = 20;

/// Frames for one message, with the spacing the caller must keep between them.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SendPlan {
    /// Message id assigned to this send.
    pub msg_id: u16,
    /// Encoded frames in index order.
    pub fragments: Vec<Vec<u8>>,
    /// Delay to insert between consecutive frames, but not after the last one.
    pub inter_fragment_delay_ms: u64,
}

/// What a NACK asks the transmitter to do.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum NackOutcome {
    /// No TX session for that message id — C# logs "NACK for unknown msg_id" and ignores it.
    UnknownSession,
    /// The session passed [`MAX_NACK_ROUNDS`] and was completed with `false`.
    MaxRoundsExceeded,
    /// Put these frames back on the air, pausing [`RETRANSMIT_PAUSE_MS`] after every
    /// [`RETRANSMIT_PAUSE_EVERY`] of them.
    Retransmit {
        /// Round number this NACK started, counting from 1.
        round: u32,
        /// Frames to resend; indices outside the session are skipped, as in C#.
        frames: Vec<Vec<u8>>,
    },
}

/// `FragmentTransmitter.SendMessageAsync`'s fragment spacing, chosen from the fragment count to
/// keep the XBee's serial buffer from overflowing.
#[must_use]
pub fn inter_fragment_delay_ms(frag_count: usize) -> u64 {
    match frag_count {
        0..=10 => 10,
        11..=30 => 15,
        31..=50 => 20,
        _ => 30,
    }
}

/// Splits messages into fragments and answers NACK/DONE frames.
#[derive(Debug, Clone)]
pub struct FragmentTransmitter {
    payload_size: usize,
    total_fragments_sent: u32,
    retransmitted_fragments: u32,
    dropped_fragments: u32,
}

impl Default for FragmentTransmitter {
    fn default() -> Self {
        Self::new()
    }
}

impl FragmentTransmitter {
    /// Transmitter at the default MTU with zeroed statistics.
    #[must_use]
    pub fn new() -> Self {
        Self {
            payload_size: MAX_PAYLOAD_SIZE,
            total_fragments_sent: 0,
            retransmitted_fragments: 0,
            dropped_fragments: 0,
        }
    }

    /// Current MTU.
    #[must_use]
    pub fn payload_size(&self) -> usize {
        self.payload_size
    }

    /// `PayloadSize` setter — clamped to
    /// `MIN_PAYLOAD_SIZE..=MAX_CONFIGURABLE_PAYLOAD_SIZE`.
    pub fn set_payload_size(&mut self, value: usize) {
        self.payload_size = value.clamp(MIN_PAYLOAD_SIZE, MAX_CONFIGURABLE_PAYLOAD_SIZE);
    }

    /// Frames handed out so far, first transmissions and retransmissions together.
    #[must_use]
    pub fn total_fragments_sent(&self) -> u32 {
        self.total_fragments_sent
    }

    /// Frames handed out again in answer to a NACK.
    #[must_use]
    pub fn retransmitted_fragments(&self) -> u32 {
        self.retransmitted_fragments
    }

    /// `DroppedFragments`. C# declares and resets this counter but never increments it; kept so
    /// the statistics surface matches.
    #[must_use]
    pub fn dropped_fragments(&self) -> u32 {
        self.dropped_fragments
    }

    /// `ResetStats`.
    pub fn reset_stats(&mut self) {
        self.total_fragments_sent = 0;
        self.retransmitted_fragments = 0;
        self.dropped_fragments = 0;
    }

    /// `SendMessageAsync`'s preparation half: assign a message id, fragment `data`, register the
    /// TX session, and return the frames to send.
    ///
    /// The caller sends them, then waits up to
    /// [`SESSION_TIMEOUT_MS`](crate::fragment::SESSION_TIMEOUT_MS) for
    /// [`FragmentTransmitter::handle_done`].
    pub fn begin_send(
        &mut self,
        sessions: &mut SessionManager,
        data: &[u8],
        now: Millis,
    ) -> Result<SendPlan, LinkError> {
        if data.len() > MAX_MESSAGE_SIZE {
            return Err(LinkError::MessageTooLarge {
                len: data.len(),
                max: MAX_MESSAGE_SIZE,
            });
        }

        let msg_id = sessions.next_msg_id();
        let fragments = self.create_fragments(msg_id, data);
        sessions.create_tx_session(msg_id, data.to_vec(), fragments.clone(), now);

        self.total_fragments_sent += fragments.len() as u32;

        Ok(SendPlan {
            msg_id,
            inter_fragment_delay_ms: inter_fragment_delay_ms(fragments.len()),
            fragments,
        })
    }

    /// `HandleNack` — bump the round counter and collect the frames to resend.
    pub fn handle_nack(
        &mut self,
        sessions: &mut SessionManager,
        nack: &crate::fragment::NackMessage,
    ) -> NackOutcome {
        let Some(session) = sessions.tx_session_mut(nack.msg_id) else {
            return NackOutcome::UnknownSession;
        };

        session.nack_rounds += 1;
        let round = session.nack_rounds;
        if round > MAX_NACK_ROUNDS {
            sessions.complete_tx_session(nack.msg_id, false);
            return NackOutcome::MaxRoundsExceeded;
        }

        let frames: Vec<Vec<u8>> = nack
            .missing_indices
            .iter()
            .filter_map(|&idx| session.fragments.get(usize::from(idx)).cloned())
            .collect();

        self.total_fragments_sent += frames.len() as u32;
        self.retransmitted_fragments += frames.len() as u32;

        NackOutcome::Retransmit { round, frames }
    }

    /// `HandleDone` — complete the TX session successfully. `None` when it had already finished.
    pub fn handle_done(&mut self, sessions: &mut SessionManager, msg_id: u16) -> Option<bool> {
        sessions.complete_tx_session(msg_id, true)
    }

    /// `CreateFragments`. An empty message still produces one zero-payload fragment.
    fn create_fragments(&self, msg_id: u16, data: &[u8]) -> Vec<Vec<u8>> {
        let payload_size = self.payload_size;
        let frag_count = data.len().div_ceil(payload_size).max(1);

        let mut fragments = Vec::with_capacity(frag_count);
        let mut offset = 0usize;

        for idx in 0..frag_count {
            let payload_len = payload_size.min(data.len() - offset);
            let header = FragmentHeader {
                version: VERSION,
                frame_type: FragmentType::Data as u8,
                msg_id,
                total_len: data.len() as u32,
                frag_idx: idx as u16,
                frag_cnt: frag_count as u16,
                payload_len: payload_len as u8,
            };

            let mut fragment = Vec::with_capacity(HEADER_SIZE + payload_len + CRC_SIZE);
            fragment.extend_from_slice(&header.to_bytes());
            fragment.extend_from_slice(&data[offset..offset + payload_len]);
            crc16::append(&mut fragment);

            offset += payload_len;
            fragments.push(fragment);
        }

        fragments
    }
}
