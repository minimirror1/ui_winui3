//! Fragment reception, reassembly and NACK generation.
//!
//! Port of `Core/Link/FragmentReceiver.cs` with the transport and the six C# events replaced by
//! an ordered [`RxEvent`] list: [`FragmentReceiver::process_rf_data`] returns the frames to put
//! on the air and the notifications to raise, in the order C# performs them.

use crate::crc16;
use crate::fragment::{
    done, FragmentHeader, FragmentType, NackMessage, CRC_SIZE, HEADER_SIZE, MAX_MESSAGE_SIZE,
    MAX_NACK_INDICES, MAX_NACK_ROUNDS, VERSION,
};
use crate::session::{Fingerprint, Millis, SessionManager};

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
    /// The first fragment of a message claims `frag_cnt == 0`. C# treats the empty bitmap as
    /// complete and delivers a `total_len` zero buffer; no session is opened instead.
    ZeroFragmentCount {
        /// Message id from the header.
        msg_id: u16,
    },
    /// The first fragment of a message claims `total_len > MAX_MESSAGE_SIZE`, which the
    /// transmitter never sends. Dropped before anything is allocated.
    MessageTooLarge {
        /// Message id from the header.
        msg_id: u16,
        /// `total_len` from the header.
        total_len: u32,
    },
    /// The first fragment of a message claims a `total_len` that `frag_cnt` fragments can never
    /// carry: more than `frag_cnt * 255` bytes (`payload_len` is a `u8`), or more fragments than
    /// bytes (a non-empty message never has an empty fragment; an empty one is a single fragment).
    InconsistentFragmentGeometry {
        /// Message id from the header.
        msg_id: u16,
        /// `total_len` from the header.
        total_len: u32,
        /// `frag_cnt` from the header.
        frag_cnt: u16,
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

/// Why the first fragment of a message must not open an RX session, if it must not.
///
/// The bounds are what a real sender can produce: the transmitter refuses messages over
/// [`MAX_MESSAGE_SIZE`] (the firmware's own cap is 4096), an empty message is one fragment, and a
/// fragment carries at most `u8::MAX` payload bytes and, unless the message is empty, at least one.
fn reject_new_session(header: &FragmentHeader) -> Option<DropReason> {
    let msg_id = header.msg_id;
    let total_len = header.total_len;
    let frag_cnt = header.frag_cnt;
    if frag_cnt == 0 {
        return Some(DropReason::ZeroFragmentCount { msg_id });
    }
    if total_len as usize > MAX_MESSAGE_SIZE {
        return Some(DropReason::MessageTooLarge { msg_id, total_len });
    }
    let most_bytes = u32::from(frag_cnt) * u32::from(u8::MAX);
    let most_fragments = total_len.max(1);
    if total_len > most_bytes || u32::from(frag_cnt) > most_fragments {
        return Some(DropReason::InconsistentFragmentGeometry {
            msg_id,
            total_len,
            frag_cnt,
        });
    }
    None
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
        /// Address it came from. The C# event does not carry it.
        source_address: u64,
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
        /// Indices requested: the lowest [`MAX_NACK_INDICES`] still missing.
        missing: Vec<u16>,
        /// Encoded NACK frame.
        frame: Vec<u8>,
    },
    /// Send `frame` to acknowledge a fully received message. Followed immediately by
    /// [`RxEvent::MessageReceived`] when the message has just completed; on its own when a
    /// fragment of an already delivered message arrives again (the sender may have missed the
    /// first DONE).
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
    duplicates_suppressed: u32,
    reboots_detected: u32,
    stale_sessions_dropped: u32,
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

    /// Fragments of an already completed message that were answered with DONE again instead
    /// of being reassembled.
    #[must_use]
    pub fn duplicates_suppressed(&self) -> u32 {
        self.duplicates_suppressed
    }

    /// Times a source's completed memory was forgotten because it evidently rebooted
    /// ([`SessionManager::looks_like_reboot`]).
    #[must_use]
    pub fn reboots_detected(&self) -> u32 {
        self.reboots_detected
    }

    /// Half-received RX sessions abandoned because they could only collect fragments of a
    /// different message: their source rebooted, or a fragment 0 with another shape arrived.
    #[must_use]
    pub fn stale_sessions_dropped(&self) -> u32 {
        self.stale_sessions_dropped
    }

    /// `ResetStats`.
    pub fn reset_stats(&mut self) {
        self.total_fragments_received = 0;
        self.crc_failures = 0;
        self.nacks_sent = 0;
        self.messages_completed = 0;
        self.duplicates_suppressed = 0;
        self.reboots_detected = 0;
        self.stale_sessions_dropped = 0;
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
                Some(msg_id) => vec![RxEvent::DoneReceived {
                    msg_id,
                    source_address,
                }],
                None => vec![RxEvent::Dropped(DropReason::MalformedDone)],
            },
            None => vec![RxEvent::Dropped(DropReason::UnknownFrameType(data[1]))],
        }
    }

    /// `HandleActivityTimeout` — answer a
    /// [`SessionTimeout::RxActivityExpired`](crate::session::SessionTimeout::RxActivityExpired)
    /// by NACKing whatever is still missing, then reset the activity clock so the next tick does
    /// not fire immediately. `dest_address` is the timeout's `source_address`: it both selects
    /// the session and is where the NACK goes.
    pub fn handle_activity_timeout(
        &mut self,
        sessions: &mut SessionManager,
        msg_id: u16,
        dest_address: u64,
        now: Millis,
    ) -> Vec<RxEvent> {
        let mut events = Vec::new();
        if !sessions.is_rx_complete(msg_id, dest_address) {
            self.send_nack(sessions, msg_id, dest_address, &mut events);
            if let Some(session) = sessions.rx_session_mut(msg_id, dest_address) {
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

        // A fragment of a message this source already delivered within the window: a late
        // duplicate or a replay. Acknowledge again so a sender that missed the first DONE stops,
        // but never reassemble or deliver it twice. Exception: the first fragment of a low id
        // from a source that went quiet far ahead of it is a rebooted sender starting over, so
        // its memory is forgotten and the fragment opens a new session. Its half-received
        // pre-reboot sessions are dropped too: the rebooted sender will reuse those ids for new
        // messages, which must not be spliced onto the old fragments (C# keeps them for
        // SESSION_TIMEOUT_MS). This fragment's own key has no session (`remembered` requires
        // that), so it still opens a fresh one below. TX sessions toward the source are left
        // alone: they are keyed by our own ids and time out on their own.
        let remembered = sessions.rx_session(header.msg_id, source_address).is_none()
            && sessions.is_recently_completed(header.msg_id, source_address, now);
        let rebooted = remembered
            && header.frag_idx == 0
            && sessions.looks_like_reboot(header.msg_id, source_address, now);
        if rebooted {
            sessions.forget_completed_from(source_address);
            let dropped = sessions.drop_rx_sessions_from(source_address);
            self.stale_sessions_dropped += dropped as u32;
            self.reboots_detected += 1;
        }
        // Otherwise a fragment 0 that is well-formed but not byte-identical to the remembered
        // message's (shape or payload differ) is provably a different message reusing the id,
        // e.g. a sender that rebooted after too few messages for the rule above. Only that
        // entry is forgotten and the fragment opens a new session. Later fragments cannot be
        // checked this way, so before their fragment 0 they stay duplicates and are not stored:
        // nothing of the old message can end up in the new one.
        let reused = remembered
            && !rebooted
            && header.frag_idx == 0
            && reject_new_session(&header).is_none()
            && data
                .get(HEADER_SIZE..HEADER_SIZE + usize::from(header.payload_len))
                .is_some_and(|payload| {
                    sessions
                        .completed_fingerprint(header.msg_id, source_address, now)
                        .is_some_and(|f| {
                            f.total_len != header.total_len
                                || f.frag_cnt != header.frag_cnt
                                || f.first_payload != payload
                        })
                });
        if reused {
            sessions.forget_completed(header.msg_id, source_address);
        }
        if remembered && !rebooted && !reused {
            self.duplicates_suppressed += 1;
            events.push(RxEvent::SendDone {
                dest_address: source_address,
                msg_id: header.msg_id,
                frame: done::to_bytes(header.msg_id),
            });
            return events;
        }

        // A fragment 0 whose total_len or frag_cnt differs from the open session's starts a
        // different message under the same id (e.g. the sender restarted it), so the stale
        // session is abandoned and this fragment opens a new one. C# never revises the shape
        // and would splice the two. A same-shape fragment 0 is a retransmit and keeps progress;
        // a same-shape new message under a reused id is only caught by the reboot rule above.
        if header.frag_idx == 0
            && sessions
                .rx_session(header.msg_id, source_address)
                .is_some_and(|s| s.total_len != header.total_len || s.frag_cnt != header.frag_cnt)
        {
            sessions.remove_rx_session(header.msg_id, source_address);
            self.stale_sessions_dropped += 1;
        }

        // The header is untrusted wire input and the first fragment fixes the session's shape,
        // so vet it before a session (and later a `total_len` buffer) exists. Fragments for an
        // existing session are still matched against the stored, already vetted values.
        if sessions.rx_session(header.msg_id, source_address).is_none() {
            if let Some(reason) = reject_new_session(&header) {
                events.push(RxEvent::Dropped(reason));
                return events;
            }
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
            sessions.update_rx_activity(header.msg_id, source_address, now);

            events.push(RxEvent::FragmentProgress {
                msg_id: header.msg_id,
                frag_idx: header.frag_idx,
                frag_cnt: header.frag_cnt,
            });
        }

        if sessions.is_rx_complete(header.msg_id, source_address) {
            self.complete_message(sessions, header.msg_id, source_address, now, &mut events);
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
        now: Millis,
        events: &mut Vec<RxEvent>,
    ) {
        let fingerprint = sessions
            .rx_session(msg_id, source_address)
            .map(|s| Fingerprint {
                total_len: s.total_len,
                frag_cnt: s.frag_cnt,
                first_payload: s.fragment_payloads.first().cloned().flatten().unwrap_or_default(),
            });
        let (Some(data), Some(fingerprint)) = (
            sessions.reassemble_message(msg_id, source_address),
            fingerprint,
        ) else {
            events.push(RxEvent::Dropped(DropReason::ReassemblyFailed { msg_id }));
            return;
        };

        self.messages_completed += 1;

        events.push(RxEvent::SendDone {
            dest_address: source_address,
            msg_id,
            frame: done::to_bytes(msg_id),
        });

        sessions.remove_rx_session(msg_id, source_address);
        sessions.mark_rx_completed(msg_id, source_address, fingerprint, now);

        events.push(RxEvent::MessageReceived {
            data,
            source_address,
        });
    }

    /// `SendNack`, limited to the lowest [`MAX_NACK_INDICES`] holes so the frame fits the radio;
    /// the rest are asked for by later rounds, each of which counts toward [`MAX_NACK_ROUNDS`].
    fn send_nack(
        &mut self,
        sessions: &mut SessionManager,
        msg_id: u16,
        dest_address: u64,
        events: &mut Vec<RxEvent>,
    ) {
        let mut missing = sessions.missing_fragments(msg_id, dest_address);
        missing.truncate(MAX_NACK_INDICES);
        if missing.is_empty() {
            return;
        }

        let Some(session) = sessions.rx_session_mut(msg_id, dest_address) else {
            return;
        };

        session.nacks_sent += 1;
        if session.nacks_sent > MAX_NACK_ROUNDS {
            sessions.remove_rx_session(msg_id, dest_address);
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
