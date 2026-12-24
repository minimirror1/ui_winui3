//! What a push does about the bytes the device already holds (`CMD_WRITE_FILE_RESUME`, `0x29`): the
//! decision, and the types that carry the question to the user and the answer back. The exchange with
//! the device is in `motion_files.rs`; the rules are `docs/motion-file-transfer.md` §11.
//!
//! A push never picks up or throws away a partial on its own. Without a [`MotionPushStart`] it stops
//! and reports a [`MotionPushChoiceDto`]. The same push, sent again with the user's answer, asks the
//! device anew and goes ahead only if the answer still fits what the device holds.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use acc_protocol::crc32::crc32_iso_hdlc;
use acc_protocol::write_resume::{FileIdentity, WriteFileResumeStatus, WriteResumeState};

/// The user's answer to a [`MotionPushChoiceDto`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, TS)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
#[ts(export, export_to = "../../src/ipc/MotionPushStart.ts")]
pub enum MotionPushStart {
    /// Continue after the bytes the device holds of this file.
    Resume,
    /// Send the whole file. Deletes the partial the user was shown, and no other: the two fields are
    /// the ones of that [`MotionPushChoiceDto`].
    StartOver {
        held_total_bytes: u32,
        held_crc32: u32,
    },
}

/// Why a push has to ask first.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/MotionPushChoiceState.ts")]
pub enum MotionPushChoiceState {
    /// The device holds the first `held_bytes` of this very file.
    Resumable,
    /// The device has this very file already.
    AlreadyStored,
    /// The device holds part of another file, or of another version of this one.
    OtherPartial,
    /// The same, and it was still receiving it a moment ago.
    OtherPartialActive,
    /// The device says it holds part of this file, but those bytes are not this file's.
    Mismatch,
    /// Only after [`MotionPushStart::Resume`]: there is nothing left to resume.
    NothingHeld,
}

/// The question a push without an answer to it ends in. Nothing on the device has changed.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/MotionPushChoiceDto.ts")]
pub struct MotionPushChoiceDto {
    pub state: MotionPushChoiceState,
    /// Bytes the device holds.
    pub held_bytes: u32,
    /// Size of the file being sent.
    pub total_bytes: u32,
    /// Size of the file the held bytes are the start of; with `held_crc32`, which partial it is.
    pub held_total_bytes: u32,
    /// CRC32 of that whole file.
    pub held_crc32: u32,
}

/// The next step after a query.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum PushPlan {
    /// `CMD_WRITE_FILE_BEGIN`: from byte 0, and nothing of value is lost.
    Begin,
    /// Delete this partial, then `CMD_WRITE_FILE_BEGIN`.
    DiscardThenBegin(FileIdentity),
    /// Open the session at `offset`, where the host's CRC32 is `prefix_crc32`.
    Resume { offset: u32, prefix_crc32: u32 },
    /// Send nothing more until the user has decided.
    Ask(MotionPushChoiceState),
}

/// Whether the bytes the device holds are the start of `bytes`.
pub(super) fn prefix_matches(held: &WriteFileResumeStatus, bytes: &[u8]) -> bool {
    bytes
        .get(..held.resume_offset as usize)
        .is_some_and(|prefix| crc32_iso_hdlc(prefix) == held.prefix_crc32)
}

/// What to do with `bytes`, given what the device `held` a moment ago and what the user said.
pub(super) fn plan(
    held: &WriteFileResumeStatus,
    bytes: &[u8],
    start: Option<MotionPushStart>,
) -> PushPlan {
    use MotionPushChoiceState as Ask;

    let resume = start == Some(MotionPushStart::Resume);
    // Sending from 0 was agreed to, and so was losing what is held.
    let replace = matches!(
        start,
        Some(MotionPushStart::StartOver { held_total_bytes, held_crc32 })
            if held.held == FileIdentity { total_size: held_total_bytes, crc32: held_crc32 }
    );

    match held.state {
        WriteResumeState::NothingHeld if resume => PushPlan::Ask(Ask::NothingHeld),
        WriteResumeState::NothingHeld => PushPlan::Begin,
        WriteResumeState::AlreadyStored if matches!(start, Some(MotionPushStart::StartOver { .. })) && !held.holds_partial() => {
            PushPlan::Begin
        }
        _ if replace => PushPlan::DiscardThenBegin(held.held),
        WriteResumeState::AlreadyStored => PushPlan::Ask(Ask::AlreadyStored),
        WriteResumeState::DifferentPartialSuspended => PushPlan::Ask(Ask::OtherPartial),
        WriteResumeState::DifferentPartialActive => PushPlan::Ask(Ask::OtherPartialActive),
        WriteResumeState::Resumable if held.resume_offset == 0 => {
            if resume {
                PushPlan::Ask(Ask::NothingHeld)
            } else {
                PushPlan::Begin
            }
        }
        WriteResumeState::Resumable if !prefix_matches(held, bytes) => {
            PushPlan::Ask(Ask::Mismatch)
        }
        WriteResumeState::Resumable if resume => PushPlan::Resume {
            offset: held.resume_offset,
            prefix_crc32: held.prefix_crc32,
        },
        WriteResumeState::Resumable => PushPlan::Ask(Ask::Resumable),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use acc_protocol::write_resume::WriteResumeOp;

    const BYTES: &[u8] = b"0123456789";
    const OTHER: FileIdentity = FileIdentity {
        total_size: 77,
        crc32: 0xBEEF,
    };

    fn this_file() -> FileIdentity {
        FileIdentity {
            total_size: BYTES.len() as u32,
            crc32: crc32_iso_hdlc(BYTES),
        }
    }

    fn held(state: WriteResumeState, bytes: &[u8], file: FileIdentity) -> WriteFileResumeStatus {
        WriteFileResumeStatus {
            op: WriteResumeOp::Query,
            path: "Motion/a.bin".to_owned(),
            state,
            resume_offset: bytes.len() as u32,
            prefix_crc32: if bytes.is_empty() { 0 } else { crc32_iso_hdlc(bytes) },
            held: file,
        }
    }

    fn start_over(file: FileIdentity) -> Option<MotionPushStart> {
        Some(MotionPushStart::StartOver {
            held_total_bytes: file.total_size,
            held_crc32: file.crc32,
        })
    }

    const RESUME: Option<MotionPushStart> = Some(MotionPushStart::Resume);

    #[test]
    fn nothing_is_resumed_or_replaced_without_an_answer() {
        use MotionPushChoiceState as Ask;
        for (status, asked) in [
            (held(WriteResumeState::Resumable, &BYTES[..4], this_file()), Ask::Resumable),
            (held(WriteResumeState::Resumable, BYTES, this_file()), Ask::Resumable),
            (held(WriteResumeState::Resumable, b"9999", this_file()), Ask::Mismatch),
            (held(WriteResumeState::Resumable, &[0; 11], this_file()), Ask::Mismatch),
            (held(WriteResumeState::AlreadyStored, b"", FileIdentity::default()), Ask::AlreadyStored),
            (held(WriteResumeState::AlreadyStored, b"xy", OTHER), Ask::AlreadyStored),
            (held(WriteResumeState::DifferentPartialSuspended, b"xy", OTHER), Ask::OtherPartial),
            (held(WriteResumeState::DifferentPartialActive, b"xy", OTHER), Ask::OtherPartialActive),
        ] {
            assert_eq!(PushPlan::Ask(asked), plan(&status, BYTES, None), "{status:?}");
        }
    }

    #[test]
    fn a_device_with_nothing_of_this_file_is_not_worth_a_question() {
        let nothing = held(WriteResumeState::NothingHeld, b"", FileIdentity::default());
        assert_eq!(PushPlan::Begin, plan(&nothing, BYTES, None));
        let zero_bytes = held(WriteResumeState::Resumable, b"", this_file());
        assert_eq!(PushPlan::Begin, plan(&zero_bytes, BYTES, None));
        // But "continue" was said about bytes that are gone now.
        for status in [nothing, zero_bytes] {
            let asked = PushPlan::Ask(MotionPushChoiceState::NothingHeld);
            assert_eq!(asked, plan(&status, BYTES, RESUME));
        }
    }

    #[test]
    fn resume_goes_on_only_after_the_same_bytes() {
        let good = held(WriteResumeState::Resumable, &BYTES[..4], this_file());
        assert_eq!(
            PushPlan::Resume {
                offset: 4,
                prefix_crc32: crc32_iso_hdlc(&BYTES[..4]),
            },
            plan(&good, BYTES, RESUME)
        );
        for (status, asked) in [
            (
                held(WriteResumeState::Resumable, b"9999", this_file()),
                MotionPushChoiceState::Mismatch,
            ),
            (
                held(WriteResumeState::DifferentPartialSuspended, b"xy", OTHER),
                MotionPushChoiceState::OtherPartial,
            ),
            (
                held(WriteResumeState::AlreadyStored, b"", FileIdentity::default()),
                MotionPushChoiceState::AlreadyStored,
            ),
        ] {
            assert_eq!(PushPlan::Ask(asked), plan(&status, BYTES, RESUME));
        }
    }

    #[test]
    fn starting_over_deletes_the_partial_that_was_shown_and_no_other() {
        for status in [
            held(WriteResumeState::Resumable, &BYTES[..4], this_file()),
            held(WriteResumeState::Resumable, b"9999", this_file()),
            held(WriteResumeState::DifferentPartialSuspended, b"xy", OTHER),
            held(WriteResumeState::DifferentPartialActive, b"xy", OTHER),
            held(WriteResumeState::AlreadyStored, b"xy", OTHER),
        ] {
            assert_eq!(
                PushPlan::DiscardThenBegin(status.held),
                plan(&status, BYTES, start_over(status.held))
            );
            let another = FileIdentity { crc32: 1, ..OTHER };
            assert!(
                matches!(plan(&status, BYTES, start_over(another)), PushPlan::Ask(_)),
                "{status:?}"
            );
        }
        for state in [WriteResumeState::NothingHeld, WriteResumeState::AlreadyStored] {
            let status = held(state, b"", FileIdentity::default());
            assert_eq!(PushPlan::Begin, plan(&status, BYTES, start_over(OTHER)));
        }
    }

    #[test]
    fn the_answer_has_the_shape_the_page_sends() {
        let parse = serde_json::from_str::<MotionPushStart>;
        assert_eq!(MotionPushStart::Resume, parse(r#"{"kind":"resume"}"#).unwrap());
        assert_eq!(
            start_over(OTHER).unwrap(),
            parse(r#"{"kind":"startOver","heldTotalBytes":77,"heldCrc32":48879}"#).unwrap()
        );
        assert!(parse(r#"{"kind":"startOver"}"#).is_err());
    }
}
