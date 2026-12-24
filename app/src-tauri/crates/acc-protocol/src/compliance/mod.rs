//! The firmware compliance test (펌웨어 구현도 자동검사): the command catalogue, what each probe
//! sends, how an answer is read, and when a probe may be repeated. [`judge`] turns answers into
//! verdicts. Pure: no I/O. The runner is the app crate's `commands/compliance.rs`.
//!
//! **Safety.** A command that changes state is probed with a payload of the wrong length only
//! ([`wrong_length_payload`]): the reference STM32 library (v1.1.17.0), VD and ACC's in-process
//! fixture all refuse it before anything runs. The one exception is the fixture's ERROR_CLEAR,
//! which ignores its payload and clears the (virtual) error flag.

pub mod judge;

use crate::deserializer::{
    parse_error_response, parse_unsupported_response, try_parse_response_header,
};
use crate::{BinaryCommand, BinaryErrorCode, ResponseStatus, HOST_ID, RESPONSE_HEADER_SIZE};

/// The verdict of one command.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Verdict {
    /// A cross-check passed and no mock pattern showed.
    RealConfirmed,
    /// A known fixture value or a contradiction.
    MockSuspected,
    /// Valid and plausible, and nothing more can be said.
    RespondsUnverified,
    /// The command is handled, but the application behind it fails.
    AppNotImplemented,
    /// Only the wrong-length probe was run: the handler exists.
    HandlerPresentOnly,
    /// The device says it does not know the command.
    Missing,
    /// Wrong length, layout or echoed field.
    SpecMismatch,
    /// The request arrived and nothing came back, on a link that answers PING.
    DeliveredNoAnswer,
    /// The link failed; no verdict.
    LinkProblem,
    /// Unsafe, or a prerequisite is missing.
    NotTested,
    /// The run was cancelled before this command was finished.
    Cancelled,
}

/// How much a verdict can be relied on.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Confidence {
    /// Little room for another explanation.
    High,
    /// One piece of evidence.
    Medium,
    /// Plausible only.
    Low,
    /// No verdict about the command.
    None,
}

/// What sending a command's real request would do.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Safety {
    /// Reads only; sent as it is.
    ReadOnly,
    /// Changes stored data or a flag.
    Writes,
    /// Moves a motor, switches power or restarts the board. Never executed.
    Dangerous,
}

/// Every request the protocol defines, in the order the report lists them.
pub const CATALOGUE: [(BinaryCommand, Safety); 21] = [
    (BinaryCommand::Ping, Safety::ReadOnly),
    (BinaryCommand::Move, Safety::Dangerous),
    (BinaryCommand::MotionCtrl, Safety::Dangerous),
    (BinaryCommand::PowerCtrl, Safety::Dangerous),
    (BinaryCommand::ErrorClear, Safety::Writes),
    (BinaryCommand::GetVersion, Safety::ReadOnly),
    (BinaryCommand::Reboot, Safety::Dangerous),
    (BinaryCommand::GetMotors, Safety::ReadOnly),
    (BinaryCommand::GetMotorState, Safety::ReadOnly),
    (BinaryCommand::GetFiles, Safety::ReadOnly),
    (BinaryCommand::GetFile, Safety::ReadOnly),
    (BinaryCommand::SaveFile, Safety::Writes),
    (BinaryCommand::VerifyFile, Safety::ReadOnly),
    (BinaryCommand::ReadFileChunk, Safety::ReadOnly),
    (BinaryCommand::FileCrc32, Safety::ReadOnly),
    (BinaryCommand::WriteFileBegin, Safety::Writes),
    (BinaryCommand::WriteFileChunk, Safety::Writes),
    (BinaryCommand::WriteFileCommit, Safety::Writes),
    (BinaryCommand::WriteFileResume, Safety::Writes),
    (BinaryCommand::SetOperateTime, Safety::Writes),
    (BinaryCommand::GetOperateTime, Safety::ReadOnly),
];

/// An opcode nothing defines, sent once to learn how this device says "unknown".
pub const UNDEFINED_OPCODE: u8 = 0x7E;

/// The most a repeatable probe is sent.
pub const MAX_ATTEMPTS: usize = 3;

/// A payload of a length the command's handler refuses, or `None` for a command probed by sending
/// its real (read-only) request. The read commands that take a path have one too, for a device with
/// no file to read.
#[must_use]
pub const fn wrong_length_payload(command: BinaryCommand) -> Option<&'static [u8]> {
    match command {
        // Any byte at all is wrong for these two. REBOOT must never be sent empty.
        BinaryCommand::ErrorClear | BinaryCommand::Reboot => Some(&[0]),
        BinaryCommand::Move
        | BinaryCommand::MotionCtrl
        | BinaryCommand::PowerCtrl
        | BinaryCommand::GetFile
        | BinaryCommand::SaveFile
        | BinaryCommand::VerifyFile
        | BinaryCommand::ReadFileChunk
        | BinaryCommand::FileCrc32
        | BinaryCommand::WriteFileBegin
        | BinaryCommand::WriteFileChunk
        | BinaryCommand::WriteFileCommit
        | BinaryCommand::WriteFileResume
        | BinaryCommand::SetOperateTime => Some(&[]),
        _ => None,
    }
}

/// A request frame for any opcode and payload, from the host to `device_id`.
#[must_use]
pub fn request(device_id: u8, opcode: u8, payload: &[u8]) -> Vec<u8> {
    let length = (payload.len() as u16).to_le_bytes();
    let mut frame = vec![HOST_ID, device_id, opcode, length[0], length[1]];
    frame.extend_from_slice(payload);
    frame
}

/// What one exchange came to, before anything is read out of the reply.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ProbeOutcome {
    /// A response frame from the device, header included.
    Reply(Vec<u8>),
    /// The request was delivered and nothing came back in time.
    NoAnswer,
    /// The radio or cable never confirmed the request.
    NotDelivered,
    /// There is no open connection.
    NotConnected,
    /// The port failed.
    PortError(String),
}

/// A [`ProbeOutcome`] read against the opcode that was asked.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Answer {
    /// An OK response to this command, with its payload.
    Ok(Vec<u8>),
    /// `CMD_UNSUPPORTED` (0xFD), naming the refused opcode.
    Unsupported { refused: u8 },
    /// `CMD_ERROR` (0xFF) with its error code: the reference library and VD.
    CmdError { code: u8 },
    /// The command's own byte with an error status: ACC's fixture.
    ErrorStatus { code: u8 },
    /// A frame that does not parse, or answers something else.
    Malformed,
    /// See [`ProbeOutcome::NoAnswer`].
    NoAnswer,
    /// See [`ProbeOutcome::NotDelivered`].
    NotDelivered,
    /// See [`ProbeOutcome::NotConnected`].
    NotConnected,
    /// See [`ProbeOutcome::PortError`].
    PortError(String),
}

impl Answer {
    /// Reads `outcome` as the answer to a request for `opcode`.
    #[must_use]
    pub fn classify(opcode: u8, outcome: &ProbeOutcome) -> Self {
        let frame = match outcome {
            ProbeOutcome::Reply(frame) => frame,
            ProbeOutcome::NoAnswer => return Self::NoAnswer,
            ProbeOutcome::NotDelivered => return Self::NotDelivered,
            ProbeOutcome::NotConnected => return Self::NotConnected,
            ProbeOutcome::PortError(error) => return Self::PortError(error.clone()),
        };
        let Some(header) = try_parse_response_header(frame) else {
            return Self::Malformed;
        };
        let payload = &frame[RESPONSE_HEADER_SIZE..];
        if payload.len() != usize::from(header.payload_len) {
            return Self::Malformed;
        }
        if let Some(refused) = parse_unsupported_response(frame) {
            return if refused == opcode {
                Self::Unsupported { refused }
            } else {
                Self::Malformed
            };
        }

        let replies_to = if header.cmd == BinaryCommand::Pong.as_u8() {
            BinaryCommand::Ping.as_u8()
        } else {
            header.cmd
        };
        let code = parse_error_response(payload).0;
        if header.cmd == BinaryCommand::Error.as_u8() {
            Self::CmdError { code }
        } else if replies_to != opcode {
            Self::Malformed
        } else if header.status == ResponseStatus::Ok.as_u8() {
            Self::Ok(payload.to_vec())
        } else {
            Self::ErrorStatus { code }
        }
    }

    /// The error code of either kind of error answer.
    #[must_use]
    pub const fn error_code(&self) -> Option<u8> {
        match self {
            Self::CmdError { code } | Self::ErrorStatus { code } => Some(*code),
            _ => None,
        }
    }

    /// Whether the device says it does not know the command.
    #[must_use]
    pub fn is_missing(&self) -> bool {
        matches!(self, Self::Unsupported { .. })
            || self.error_code() == Some(BinaryErrorCode::UnknownCmd.as_u8())
    }

    /// Whether nothing came back.
    #[must_use]
    pub const fn is_silent(&self) -> bool {
        matches!(self, Self::NoAnswer | Self::NotDelivered)
    }

    /// The stable code the report carries.
    #[must_use]
    pub const fn code(&self) -> &'static str {
        match self {
            Self::Ok(_) => "ok",
            Self::Unsupported { .. } => "unsupported",
            Self::CmdError { .. } => "cmd_error",
            Self::ErrorStatus { .. } => "error_status",
            Self::Malformed => "malformed",
            Self::NoAnswer => "no_answer",
            Self::NotDelivered => "not_delivered",
            Self::NotConnected => "not_connected",
            Self::PortError(_) => "port_error",
        }
    }
}

/// Whether the attempts so far settle a repeatable probe: the index of the answer that stands, or
/// `None` to send it again. Silence is retried, and "unknown command" counts only when the device
/// says so twice, since a `CMD_ERROR` does not name the request it refuses.
#[must_use]
pub fn settle(answers: &[Answer]) -> Option<usize> {
    let last = answers.len().checked_sub(1)?;
    let missing = answers.iter().filter(|answer| answer.is_missing()).count();
    let answer = &answers[last];
    if answer.is_missing() {
        if missing >= 2 {
            return Some(last);
        }
        // One "unknown" among silence proves nothing: the silence stands.
        return (answers.len() >= MAX_ATTEMPTS)
            .then(|| answers.iter().position(Answer::is_silent).unwrap_or(last));
    }
    if answer.is_silent() {
        return (answers.len() >= MAX_ATTEMPTS).then_some(last);
    }
    Some(last)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::serializer::encode_unsupported_response;

    fn frame(cmd: u8, status: u8, payload: &[u8]) -> Vec<u8> {
        let mut frame = vec![7, 0, cmd, status, payload.len() as u8, 0];
        frame.extend_from_slice(payload);
        frame
    }

    #[test]
    fn the_catalogue_is_every_request_opcode() {
        let listed: Vec<u8> = CATALOGUE.iter().map(|(c, _)| c.as_u8()).collect();
        let requests: Vec<u8> = (0..=u8::MAX)
            .filter_map(BinaryCommand::from_u8)
            .filter(|c| {
                !matches!(
                    c,
                    BinaryCommand::Pong | BinaryCommand::Unsupported | BinaryCommand::Error
                )
            })
            .map(BinaryCommand::as_u8)
            .collect();
        assert_eq!(listed, requests);
        assert!(BinaryCommand::from_u8(UNDEFINED_OPCODE).is_none());
    }

    #[test]
    fn every_command_that_changes_state_has_a_wrong_length_probe() {
        for (command, safety) in CATALOGUE {
            if safety != Safety::ReadOnly {
                assert!(wrong_length_payload(command).is_some(), "{command}");
            }
        }
        // The lengths the three targets accept are all excluded.
        assert_eq!(wrong_length_payload(BinaryCommand::Reboot), Some(&[0][..]));
        assert_eq!(
            wrong_length_payload(BinaryCommand::ErrorClear),
            Some(&[0][..])
        );
        for command in [
            BinaryCommand::Move,
            BinaryCommand::MotionCtrl,
            BinaryCommand::PowerCtrl,
        ] {
            assert_eq!(wrong_length_payload(command), Some(&[][..]));
        }
    }

    #[test]
    fn each_kind_of_reply_is_told_apart() {
        let read = |opcode, bytes: Vec<u8>| Answer::classify(opcode, &ProbeOutcome::Reply(bytes));
        assert_eq!(read(0x10, frame(0x10, 0, &[0])), Answer::Ok(vec![0]));
        assert_eq!(read(0x01, frame(0x02, 0, &[1])), Answer::Ok(vec![1]));
        assert_eq!(
            read(0x10, frame(0xFF, 1, &[2, 0])),
            Answer::CmdError { code: 2 }
        );
        assert_eq!(
            read(0x10, frame(0x10, 1, &[3, 0])),
            Answer::ErrorStatus { code: 3 }
        );
        assert_eq!(
            read(0x10, encode_unsupported_response(7, 0, 0x10)),
            Answer::Unsupported { refused: 0x10 }
        );
        assert_eq!(
            read(0x10, encode_unsupported_response(7, 0, 0x11)),
            Answer::Malformed
        );
        assert_eq!(read(0x10, frame(0x11, 0, &[])), Answer::Malformed);
        assert_eq!(read(0x10, vec![7, 0, 0x10, 0, 9, 0, 1]), Answer::Malformed);
        assert!(read(0x10, frame(0xFF, 1, &[2, 0])).is_missing());
        assert!(!read(0x10, frame(0xFF, 1, &[1, 0])).is_missing());
    }

    #[test]
    fn silence_is_retried_and_missing_needs_two_replies() {
        let gone = || Answer::Unsupported { refused: 7 };
        let ok = || Answer::Ok(vec![]);
        assert_eq!(settle(&[]), None);
        assert_eq!(settle(&[ok()]), Some(0));
        assert_eq!(settle(&[Answer::NoAnswer]), None);
        assert_eq!(settle(&[Answer::NoAnswer, ok()]), Some(1));
        assert_eq!(
            settle(&[Answer::NoAnswer, Answer::NoAnswer, Answer::NoAnswer]),
            Some(2)
        );
        assert_eq!(settle(&[gone()]), None);
        assert_eq!(settle(&[gone(), gone()]), Some(1));
        assert_eq!(settle(&[gone(), ok()]), Some(1));
        assert_eq!(settle(&[gone(), Answer::NoAnswer, gone()]), Some(2));
        assert_eq!(
            settle(&[gone(), Answer::NoAnswer, Answer::NoAnswer]),
            Some(2)
        );
        assert_eq!(
            settle(&[Answer::NoAnswer, Answer::NoAnswer, gone()]),
            Some(0)
        );
        assert_eq!(settle(&[Answer::PortError("x".into())]), Some(0));
    }
}
