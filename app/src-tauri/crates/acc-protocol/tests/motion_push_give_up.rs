//! Audit B4: what a push that gave up may report once its abort `CMD_WRITE_FILE_COMMIT` has gone
//! out (`docs/motion-file-transfer.md` §3.5, §8.5, §9.5).
//!
//! The abort is an ordinary COMMIT, so when the device already holds every byte (the last chunk
//! arrived and only its ACKs were lost, or a zero-length file) it **stores** the file. The push
//! must then never say "not stored", and may only say "stored" when the device itself answered
//! `match = 1` with the host's CRC32.

use acc_protocol::deserializer::WriteFileCommit;
use acc_protocol::motion::{
    push_give_up_verdict, AbortCommitAnswer, PushGaveUpOn, PushGiveUpVerdict,
};
use acc_protocol::proto::{BinaryCommand, ResponseStatus, RESPONSE_HEADER_SIZE};

const PATH: &str = "Motion/a.bin";
const HOST_CRC: u32 = 0xCBF4_3926;
const OTHER_CRC: u32 = 0x1234_5678;

use PushGiveUpVerdict::{NotStored, StoredVerified, Unconfirmed};

fn answered(path: &str, matched: bool, device_crc32: u32) -> AbortCommitAnswer {
    AbortCommitAnswer::Answered(WriteFileCommit {
        path: path.to_owned(),
        matched,
        device_crc32,
    })
}

const MID_CHUNK: PushGaveUpOn = PushGaveUpOn::Chunk {
    is_last_chunk: false,
};
const LAST_CHUNK: PushGaveUpOn = PushGaveUpOn::Chunk {
    is_last_chunk: true,
};
const BEGIN_NON_EMPTY: PushGaveUpOn = PushGaveUpOn::Begin { total_bytes: 4_096 };
const BEGIN_EMPTY: PushGaveUpOn = PushGaveUpOn::Begin { total_bytes: 0 };

fn verdict(gave_up_on: PushGaveUpOn, abort: &AbortCommitAnswer) -> PushGiveUpVerdict {
    push_give_up_verdict(gave_up_on, abort, PATH, HOST_CRC)
}

// ── the full matrix: phase × last-chunk/zero-length × abort answer ─────────

#[test]
fn a_mid_file_chunk_give_up_is_not_stored_unless_the_device_claims_a_match() {
    assert_eq!(NotStored, verdict(MID_CHUNK, &AbortCommitAnswer::NoAnswer));
    assert_eq!(NotStored, verdict(MID_CHUNK, &AbortCommitAnswer::Unusable));
    assert_eq!(
        NotStored,
        verdict(MID_CHUNK, &answered(PATH, false, OTHER_CRC))
    );
    assert_eq!(
        StoredVerified {
            device_crc32: HOST_CRC
        },
        verdict(MID_CHUNK, &answered(PATH, true, HOST_CRC))
    );
    assert_eq!(
        Unconfirmed,
        verdict(MID_CHUNK, &answered(PATH, true, OTHER_CRC))
    );
}

#[test]
fn a_last_chunk_give_up_is_never_reported_as_not_stored() {
    assert_eq!(
        Unconfirmed,
        verdict(LAST_CHUNK, &AbortCommitAnswer::NoAnswer)
    );
    assert_eq!(
        Unconfirmed,
        verdict(LAST_CHUNK, &AbortCommitAnswer::Unusable)
    );
    assert_eq!(
        Unconfirmed,
        verdict(LAST_CHUNK, &answered(PATH, false, OTHER_CRC))
    );
    assert_eq!(
        Unconfirmed,
        verdict(LAST_CHUNK, &answered(PATH, true, OTHER_CRC))
    );
}

#[test]
fn a_last_chunk_give_up_is_stored_verified_when_the_abort_commit_matches_the_host_crc() {
    assert_eq!(
        StoredVerified {
            device_crc32: HOST_CRC
        },
        verdict(LAST_CHUNK, &answered(PATH, true, HOST_CRC))
    );
}

#[test]
fn a_begin_give_up_of_a_non_empty_file_is_not_stored_unless_the_device_claims_a_match() {
    assert_eq!(
        NotStored,
        verdict(BEGIN_NON_EMPTY, &AbortCommitAnswer::NoAnswer)
    );
    assert_eq!(
        NotStored,
        verdict(BEGIN_NON_EMPTY, &AbortCommitAnswer::Unusable)
    );
    assert_eq!(
        NotStored,
        verdict(BEGIN_NON_EMPTY, &answered(PATH, false, OTHER_CRC))
    );
    assert_eq!(
        StoredVerified {
            device_crc32: HOST_CRC
        },
        verdict(BEGIN_NON_EMPTY, &answered(PATH, true, HOST_CRC))
    );
    assert_eq!(
        Unconfirmed,
        verdict(BEGIN_NON_EMPTY, &answered(PATH, true, OTHER_CRC))
    );
}

#[test]
fn a_zero_length_begin_give_up_may_have_been_stored_by_the_abort() {
    // CRC32 of nothing is what BEGIN declared, so the abort COMMIT over an empty buffer matches.
    let empty_crc = acc_protocol::crc32::crc32_iso_hdlc(&[]);
    let verdict =
        |abort: &AbortCommitAnswer| push_give_up_verdict(BEGIN_EMPTY, abort, PATH, empty_crc);

    assert_eq!(Unconfirmed, verdict(&AbortCommitAnswer::NoAnswer));
    assert_eq!(Unconfirmed, verdict(&AbortCommitAnswer::Unusable));
    assert_eq!(Unconfirmed, verdict(&answered(PATH, false, OTHER_CRC)));
    assert_eq!(Unconfirmed, verdict(&answered(PATH, true, OTHER_CRC)));
    assert_eq!(
        StoredVerified {
            device_crc32: empty_crc
        },
        verdict(&answered(PATH, true, empty_crc))
    );
}

#[test]
fn an_abort_answer_for_a_different_path_is_never_verified() {
    for gave_up_on in [MID_CHUNK, LAST_CHUNK, BEGIN_NON_EMPTY, BEGIN_EMPTY] {
        let got = verdict(gave_up_on, &answered("Motion/other.bin", true, HOST_CRC));
        assert!(
            !matches!(got, StoredVerified { .. }),
            "{gave_up_on:?}: another path's match must not verify this push"
        );
    }
}

#[test]
fn only_a_match_with_the_host_crc_is_ever_stored_verified() {
    let answers = [
        AbortCommitAnswer::NoAnswer,
        AbortCommitAnswer::Unusable,
        answered(PATH, false, HOST_CRC),
        answered(PATH, false, OTHER_CRC),
        answered(PATH, true, OTHER_CRC),
    ];
    for gave_up_on in [MID_CHUNK, LAST_CHUNK, BEGIN_NON_EMPTY, BEGIN_EMPTY] {
        for abort in &answers {
            assert!(
                !matches!(verdict(gave_up_on, abort), StoredVerified { .. }),
                "{gave_up_on:?} / {abort:?} must not be reported as stored"
            );
        }
    }
}

// ── reading the abort COMMIT's response frame ──────────────────────────────

fn build_response(status: ResponseStatus, payload: &[u8]) -> Vec<u8> {
    let length = (payload.len() as u16).to_le_bytes();
    let mut packet = Vec::with_capacity(RESPONSE_HEADER_SIZE + payload.len());
    packet.extend_from_slice(&[
        1,
        0,
        BinaryCommand::WriteFileCommit.as_u8(),
        status.as_u8(),
        length[0],
        length[1],
    ]);
    packet.extend_from_slice(payload);
    packet
}

fn commit_payload(path: &str, matched: bool, device_crc32: u32) -> Vec<u8> {
    let mut payload = Vec::new();
    payload.extend_from_slice(&(path.len() as u16).to_le_bytes());
    payload.extend_from_slice(path.as_bytes());
    payload.push(u8::from(matched));
    payload.extend_from_slice(&device_crc32.to_le_bytes());
    payload
}

#[test]
fn an_ok_commit_frame_reads_as_answered() {
    let frame = build_response(ResponseStatus::Ok, &commit_payload(PATH, true, HOST_CRC));
    assert_eq!(
        answered(PATH, true, HOST_CRC),
        AbortCommitAnswer::from_frame(&frame)
    );

    let frame = build_response(ResponseStatus::Ok, &commit_payload(PATH, false, OTHER_CRC));
    assert_eq!(
        answered(PATH, false, OTHER_CRC),
        AbortCommitAnswer::from_frame(&frame)
    );
}

#[test]
fn an_error_frame_reads_as_unusable_and_is_never_verified() {
    // ERR_INVALID_PARAM (0x03): no session for that path.
    let frame = build_response(ResponseStatus::Error, &[0x03]);
    let abort = AbortCommitAnswer::from_frame(&frame);

    assert_eq!(AbortCommitAnswer::Unusable, abort);
    assert_eq!(Unconfirmed, verdict(LAST_CHUNK, &abort));
}

#[test]
fn a_malformed_commit_payload_reads_as_unusable() {
    let mut payload = commit_payload(PATH, true, HOST_CRC);
    payload.pop();
    let frame = build_response(ResponseStatus::Ok, &payload);
    assert_eq!(
        AbortCommitAnswer::Unusable,
        AbortCommitAnswer::from_frame(&frame)
    );

    assert_eq!(
        AbortCommitAnswer::Unusable,
        AbortCommitAnswer::from_frame(&[0x01, 0x00])
    );
}

// ── source guard: the app crate (unbuildable here, no GTK) wires the verdict in ──

fn push_command_source() -> String {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .ancestors()
        .nth(2)
        .expect("acc-protocol sits at src-tauri/crates/acc-protocol")
        .join("src/commands/motion_files.rs");
    let text = std::fs::read_to_string(&path).expect("motion_files.rs is readable");
    // The command is a thin wrapper that logs the transfer's summary line; the protocol steps
    // (and the give-up arms pinned below) are in `push_motion_file`, which it calls.
    assert!(text.contains("pub async fn device_push_motion_file("));
    let start = text
        .find("async fn push_motion_file(")
        .expect("push_motion_file exists");
    let end = start
        + text[start..]
            .find("\n}\n")
            .expect("push_motion_file has a closing brace");
    text[start..end].to_owned()
}

/// The text of the `Err(QueryFail::GaveUp) => { ... }` arm that follows `anchor`.
fn give_up_arm_after<'a>(body: &'a str, anchor: &str) -> &'a str {
    let from = body
        .find(anchor)
        .unwrap_or_else(|| panic!("`{anchor}` is in the push body"));
    let arm_start = from
        + body[from..]
            .find("Err(QueryFail::GaveUp) => {")
            .expect("a give-up arm follows");
    let arm_end = arm_start
        + body[arm_start..]
            .find("Err(QueryFail::Detail")
            .expect("the Detail arm follows the give-up arm");
    &body[arm_start..arm_end]
}

#[test]
fn the_chunk_give_up_arm_reads_the_abort_answer_instead_of_saying_not_stored() {
    let body = push_command_source();
    let arm = give_up_arm_after(&body, "BinaryCommand::WriteFileChunk,");

    assert!(
        !arm.contains("push_give_up_detail(PushPhase::Chunk)"),
        "the chunk give-up must not unconditionally report \"not stored\":\n{arm}"
    );
    assert!(
        arm.contains("let abort = abort_push("),
        "the abort answer must be kept:\n{arm}"
    );
    assert!(
        arm.contains("push_give_up_verdict("),
        "the verdict must decide:\n{arm}"
    );
    assert!(
        arm.contains("is_last_chunk"),
        "the last chunk must be told apart:\n{arm}"
    );
}

#[test]
fn the_begin_give_up_arm_reads_the_abort_answer_too() {
    let body = push_command_source();
    let arm = give_up_arm_after(&body, "BinaryCommand::WriteFileBegin,");

    assert!(
        !arm.contains("push_give_up_detail(PushPhase::Begin)"),
        "a zero-length BEGIN give-up may have been stored by the abort:\n{arm}"
    );
    assert!(
        arm.contains("let abort = abort_push("),
        "the abort answer must be kept:\n{arm}"
    );
    assert!(
        arm.contains("push_give_up_verdict("),
        "the verdict must decide:\n{arm}"
    );
    assert!(
        arm.contains("total_bytes"),
        "the zero-length case must be told apart:\n{arm}"
    );
}
