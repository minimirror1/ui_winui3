//! Fragment reception, reassembly and NACK generation.
//!
//! Port of `Core/Link/FragmentReceiver.cs` with the transport and the six C# events replaced by
//! an ordered [`RxEvent`] list: [`FragmentReceiver::process_rf_data`] returns the frames to put
//! on the air and the notifications to raise, in the order C# performs them.

use crate::crc16;
use crate::fragment::{
    done, FragmentHeader, FragmentType, NackMessage, CRC_SIZE, HEADER_SIZE, MAX_NACK_ROUNDS,
    VERSION,
};
use crate::session::{Millis, SessionManager};

/// Why a frame or a session was discarded.
///
/// These are the C# `OnLog` lines that no component subscribed to, so they were lost; returning
/// them keeps the diagnostics available to the transport layer.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DropReason {
    /// Fewer than two bytes, so there is not even a type byte.
    RfDataTooShort,
    /// Byte 1 is not a known [`FragmentType`]; the C# `switch` falls through silently.
    UnknownFrameType(u8),
    /// A NACK frame failed its own CRC or shape check.
    MalformedNack,
    /// A DONE frame failed its own CRC or shape check.
    MalformedDone,
    /// A data fragment shorter than header + CRC.
    FragmentTooShort,
    /// The frame's trailing CRC did not match.
    CrcFailure,
    /// Header version byte is not [`VERSION`].
    UnknownVersion(u8),
    /// `payload_len` claims more bytes than the frame carries. C# throws out of `Array.Copy`
    /// here; the fragment is dropped instead.
    PayloadLenOverrun {
        /// `payload_len` from the header.
        declared: u8,
        /// Bytes actually available between header and CRC.
        available: usize,
    },
    /// All fragments were present but `ReassembleMessage` still failed.
    ReassemblyFailed {
        /// Message id that could not be rebuilt.
        msg_id: u16,
    },
    /// The RX session passed [`MAX_NACK_ROUNDS`] and was dropped.
    MaxNackRoundsExceeded {
        /// Message id that was given up on.
        msg_id: u16,
    },
}

/// Something the caller must act on or forward.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RxEvent {
    /// `OnNackReceived` — hand this to [`crate::FragmentTransmitter::handle_nack`].
    NackReceived {
        /// Parsed NACK.
        nack: NackMessage,
        /// Address it came from, which is where retransmissions go.
        source_address: u64,
    },
    /// `OnDoneReceived` — hand this to [`crate::FragmentTransmitter::handle_done`].
    DoneReceived {
        /// Message id the peer finished receiving.
        msg_id: u16,
    },
    /// `OnFragmentProgress` — a new fragment was stored; extends the response timeout.
    FragmentProgress {
        /// Message id being reassembled.
        msg_id: u16,
        /// Index just stored.
        frag_idx: u16,
        /// Fragment count for the message.
        frag_cnt: u16,
    },
    /// Send `frame`, then treat it as `OnNackSent`.
    SendNack {
        /// Where to send it.
        dest_address: u64,
        /// Message the NACK is about.
        msg_id: u16,
        /// Indices still missing.
        missing: Vec<u16>,
        /// Encoded NACK frame.
        frame: Vec<u8>,
    },
    /// Send `frame` to acknowledge a fully received message. Always immediately followed by
    /// [`RxEvent::MessageReceived`].
    SendDone {
        /// Where to send it.
        dest_address: u64,
        /// Message that is complete.
        msg_id: u16,
        /// Encoded DONE frame.
        frame: Vec<u8>,
    },
    /// `OnMessageReceived` — a reassembled message for the layer above.
    MessageReceived {
        /// Reassembled bytes.
        data: Vec<u8>,
        /// Address the message came from.
        source_address: u64,
    },
    /// Nothing to send; a frame or session was discarded.
    Dropped(DropReason),
}

/// Reassembles incoming fragments and decides when to NACK.
#[derive(Debug, Clone, Default)]
pub struct FragmentReceiver {
    total_fragments_received: u32,
    crc_failures: u32,
    nacks_sent: u32,
    messages_completed: u32,
}

impl FragmentReceiver {
    /// Receiver with zeroed statistics.
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// Fragments that passed CRC, duplicates included.
    #[must_use]
    pub fn total_fragments_received(&self) -> u32 {
        self.total_fragments_received
    }

    /// Frames rejected by the CRC check.
    #[must_use]
    pub fn crc_failures(&self) -> u32 {
        self.crc_failures
    }

    /// NACK frames handed out.
    #[must_use]
    pub fn nacks_sent(&self) -> u32 {
        self.nacks_sent
    }

    /// Messages fully reassembled.
    #[must_use]
    pub fn messages_completed(&self) -> u32 {
        self.messages_completed
    }

    /// `ResetStats`.
    pub fn reset_stats(&mut self) {
        self.total_fragments_received = 0;
        self.crc_failures = 0;
        self.nacks_sent = 0;
        self.messages_completed = 0;
    }

    /// `ProcessRfData` — dispatch one RF payload on its type byte.
    pub fn process_rf_data(
        &mut self,
        sessions: &mut SessionManager,
        data: &[u8],
        source_address: u64,
        now: Millis,
    ) -> Vec<RxEvent> {
        if data.len() < 2 {
            return vec![RxEvent::Dropped(DropReason::RfDataTooShort)];
        }

        match FragmentType::from_u8(data[1]) {
            Some(FragmentType::Data) => {
                self.process_data_fragment(sessions, data, source_address, now)
            }
            Some(FragmentType::Nack) => match NackMessage::from_bytes(data) {
                Some(nack) => vec![RxEvent::NackReceived {
                    nack,
                    source_address,
                }],
                None => vec![RxEvent::Dropped(DropReason::MalformedNack)],
            },
            Some(FragmentType::Done) => match done::from_bytes(data) {
                Some(msg_id) => vec![RxEvent::DoneReceived { msg_id }],
                None => vec![RxEvent::Dropped(DropReason::MalformedDone)],
            },
            None => vec![RxEvent::Dropped(DropReason::UnknownFrameType(data[1]))],
        }
    }

    /// `HandleActivityTimeout` — answer a
    /// [`SessionTimeout::RxActivityExpired`](crate::session::SessionTimeout::RxActivityExpired)
    /// by NACKing whatever is still missing, then reset the activity clock so the next tick does
    /// not fire immediately.
    pub fn handle_activity_timeout(
        &mut self,
        sessions: &mut SessionManager,
        msg_id: u16,
        dest_address: u64,
        now: Millis,
    ) -> Vec<RxEvent> {
        let mut events = Vec::new();
        if !sessions.is_rx_complete(msg_id) {
            self.send_nack(sessions, msg_id, dest_address, &mut events);
            if let Some(session) = sessions.rx_session_mut(msg_id) {
                session.last_activity_time = now;
            }
        }
        events
    }

    /// `ProcessDataFragment`.
    fn process_data_fragment(
        &mut self,
        sessions: &mut SessionManager,
        data: &[u8],
        source_address: u64,
        now: Millis,
    ) -> Vec<RxEvent> {
        let mut events = Vec::new();

        if data.len() < HEADER_SIZE + CRC_SIZE {
            events.push(RxEvent::Dropped(DropReason::FragmentTooShort));
            return events;
        }

        if !crc16::verify(data) {
            self.crc_failures += 1;
            events.push(RxEvent::Dropped(DropReason::CrcFailure));
            return events;
        }

        // C# counts here, before the version check, so duplicates and rejected versions count.
        self.total_fragments_received += 1;

        let Some(header) = FragmentHeader::read_from(data) else {
            events.push(RxEvent::Dropped(DropReason::FragmentTooShort));
            return events;
        };

        if header.version != VERSION {
            events.push(RxEvent::Dropped(DropReason::UnknownVersion(header.version)));
            return events;
        }

        let session = sessions.get_or_create_rx_session(
            header.msg_id,
            header.total_len,
            header.frag_cnt,
            source_address,
            now,
        );

        let idx = usize::from(header.frag_idx);
        if header.frag_idx < session.frag_cnt && !session.received_bitmap[idx] {
            let payload_len = usize::from(header.payload_len);
            let available = data.len() - HEADER_SIZE - CRC_SIZE;
            if payload_len > available {
                events.push(RxEvent::Dropped(DropReason::PayloadLenOverrun {
                    declared: header.payload_len,
                    available,
                }));
                return events;
            }

            session.fragment_payloads[idx] =
                Some(data[HEADER_SIZE..HEADER_SIZE + payload_len].to_vec());
            session.received_bitmap[idx] = true;
            sessions.update_rx_activity(header.msg_id, now);

            events.push(RxEvent::FragmentProgress {
                msg_id: header.msg_id,
                frag_idx: header.frag_idx,
                frag_cnt: header.frag_cnt,
            });
        }

        if sessions.is_rx_complete(header.msg_id) {
            self.complete_message(sessions, header.msg_id, source_address, &mut events);
        } else if i32::from(header.frag_idx) == i32::from(header.frag_cnt) - 1 {
            // Last fragment arrived with holes behind it — NACK without waiting for the timeout.
            self.send_nack(sessions, header.msg_id, source_address, &mut events);
        }

        events
    }

    /// `CompleteMessage`.
    fn complete_message(
        &mut self,
        sessions: &mut SessionManager,
        msg_id: u16,
        source_address: u64,
        events: &mut Vec<RxEvent>,
    ) {
        let Some(data) = sessions.reassemble_message(msg_id) else {
            events.push(RxEvent::Dropped(DropReason::ReassemblyFailed { msg_id }));
            return;
        };

        self.messages_completed += 1;

        events.push(RxEvent::SendDone {
            dest_address: source_address,
            msg_id,
            frame: done::to_bytes(msg_id),
        });

        sessions.remove_rx_session(msg_id);

        events.push(RxEvent::MessageReceived {
            data,
            source_address,
        });
    }

    /// `SendNack`.
    fn send_nack(
        &mut self,
        sessions: &mut SessionManager,
        msg_id: u16,
        dest_address: u64,
        events: &mut Vec<RxEvent>,
    ) {
        let missing = sessions.missing_fragments(msg_id);
        if missing.is_empty() {
            return;
        }

        let Some(session) = sessions.rx_session_mut(msg_id) else {
            return;
        };

        session.nacks_sent += 1;
        if session.nacks_sent > MAX_NACK_ROUNDS {
            sessions.remove_rx_session(msg_id);
            events.push(RxEvent::Dropped(DropReason::MaxNackRoundsExceeded {
                msg_id,
            }));
            return;
        }

        let nack = NackMessage {
            msg_id,
            missing_indices: missing.clone(),
        };
        let frame = nack.to_bytes();
        self.nacks_sent += 1;

        events.push(RxEvent::SendNack {
            dest_address,
            msg_id,
            missing,
            frame,
        });
    }
}
