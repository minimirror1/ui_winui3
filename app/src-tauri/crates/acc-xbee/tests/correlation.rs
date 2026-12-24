//! Response correlation and the two timeouts from `SerialService`.

use acc_link::fragment::{DONE_TIMEOUT_MS, FRAGMENT_TIMEOUT_MS, SESSION_TIMEOUT_MS};
use acc_protocol::serializer::encode_unsupported_response;
use acc_protocol::{BinaryCommand, BinaryErrorCode, ResponseHeader, ResponseStatus};
use acc_xbee::correlation::{
    command_from_packet, done_timeout_ms, session_timeout_ms, QUERY_DONE_TIMEOUT_MS,
    SHORT_SESSION_TIMEOUT_MS,
};
use acc_xbee::{ResponseCorrelator, ResponseKey, SlidingDeadline};

/// `[SrcId][TarId][Cmd][Status][PayloadLen LE]`.
fn response(src_id: u8, cmd: BinaryCommand) -> Vec<u8> {
    vec![src_id, 0x00, cmd.as_u8(), 0x00, 0x00, 0x00]
}

/// A refusal as the firmware builds it: `CMD_ERROR` as the command byte — not the opcode it was
/// asked with — `BIN_STATUS_ERROR`, and `error_code(1) + msg_len(1)` as the payload. VD's
/// `DeviceSim::error` sends exactly this, with an empty message.
fn error_response(src_id: u8, code: BinaryErrorCode) -> Vec<u8> {
    vec![
        src_id,
        0x00,
        BinaryCommand::Error.as_u8(),
        ResponseStatus::Error.as_u8(),
        0x02,
        0x00,
        code.as_u8(),
        0x00,
    ]
}

#[test]
fn a_pong_answers_the_ping_that_asked() {
    let mut correlator = ResponseCorrelator::new();
    let key = ResponseKey::for_request(3, BinaryCommand::Ping.as_u8());
    assert!(correlator.register(key));

    let matched = correlator.take_match(&response(3, BinaryCommand::Pong));

    assert_eq!(matched, Some(key), "PONG must fold back to PING");
    assert!(!correlator.is_pending(key), "matching consumes the waiter");
    assert_eq!(correlator.pending_count(), 0);
}

#[test]
fn the_key_is_device_id_plus_command() {
    let header = ResponseHeader {
        src_id: 9,
        tar_id: 0,
        cmd: BinaryCommand::GetMotors.as_u8(),
        status: 0,
        payload_len: 0,
    };

    assert_eq!(
        ResponseKey::for_response(&header),
        ResponseKey::for_request(9, BinaryCommand::GetMotors.as_u8())
    );
}

#[test]
fn a_response_from_another_device_does_not_match() {
    let mut correlator = ResponseCorrelator::new();
    correlator.register(ResponseKey::for_request(3, BinaryCommand::GetFiles.as_u8()));

    assert_eq!(
        correlator.take_match(&response(4, BinaryCommand::GetFiles)),
        None
    );
    assert_eq!(
        correlator.take_match(&response(3, BinaryCommand::GetFile)),
        None
    );
    assert_eq!(correlator.pending_count(), 1, "the waiter is untouched");
}

#[test]
fn unsolicited_and_truncated_messages_are_dropped() {
    let mut correlator = ResponseCorrelator::new();

    assert_eq!(
        correlator.take_match(&response(1, BinaryCommand::Pong)),
        None
    );
    // Shorter than the 6-byte response header.
    assert_eq!(correlator.take_match(&[0x01, 0x00, 0x02]), None);
}

// ── a `CMD_ERROR` refusal of a motion command (`0x24`-`0x29`) ─────────────────────

#[test]
fn a_cmd_error_frame_answers_the_read_file_chunk_that_asked() {
    // A 0x24 for a file that is not on the card: the device answers ERR_FILE_NOT_FOUND under
    // `CMD_ERROR`, and that has to complete the waiter rather than look like silence.
    let mut correlator = ResponseCorrelator::new();
    let key = ResponseKey::for_request(1, BinaryCommand::ReadFileChunk.as_u8());
    assert!(correlator.register(key));

    let matched = correlator.take_match(&error_response(1, BinaryErrorCode::FileNotFound));

    assert_eq!(
        matched,
        Some(key),
        "CMD_ERROR must fold onto the pending 0x24"
    );
    assert!(!correlator.is_pending(key), "matching consumes the waiter");
    assert_eq!(correlator.pending_count(), 0);
}

#[test]
fn a_cmd_error_frame_answers_the_write_file_begin_that_asked() {
    // BEGIN of an oversized file, or of a second path while a session is open.
    let mut correlator = ResponseCorrelator::new();
    let key = ResponseKey::for_request(1, BinaryCommand::WriteFileBegin.as_u8());
    assert!(correlator.register(key));

    assert_eq!(
        correlator.take_match(&error_response(1, BinaryErrorCode::InvalidParam)),
        Some(key)
    );
    assert_eq!(correlator.pending_count(), 0);

    assert!(correlator.register(key));
    assert_eq!(
        correlator.take_match(&error_response(1, BinaryErrorCode::TxBusy)),
        Some(key)
    );
    assert_eq!(correlator.pending_count(), 0);
}

#[test]
fn a_cmd_error_frame_answers_whichever_query_is_waiting() {
    let mut correlator = ResponseCorrelator::new();
    for cmd in [
        BinaryCommand::GetMotors,
        BinaryCommand::GetMotorState,
        BinaryCommand::GetFiles,
        BinaryCommand::GetFile,
        BinaryCommand::SaveFile,
        BinaryCommand::VerifyFile,
        BinaryCommand::SetOperateTime,
        BinaryCommand::GetOperateTime,
    ] {
        let key = ResponseKey::for_request(1, cmd.as_u8());
        assert!(correlator.register(key));

        assert_eq!(
            correlator.take_match(&error_response(1, BinaryErrorCode::InvalidParam)),
            Some(key),
            "{cmd} is refused under CMD_ERROR too"
        );
        assert_eq!(correlator.pending_count(), 0);
    }
}

#[test]
fn a_cmd_error_frame_does_not_answer_a_ping() {
    let mut correlator = ResponseCorrelator::new();
    let key = ResponseKey::for_request(1, BinaryCommand::Ping.as_u8());
    assert!(correlator.register(key));

    assert_eq!(
        correlator.take_match(&error_response(1, BinaryErrorCode::InvalidParam)),
        None
    );
    assert!(correlator.is_pending(key), "the PONG may still come");
}

/// The command nobody waits for, sent at `0` to device 1.
fn unawaited_play(correlator: &mut ResponseCorrelator) {
    correlator.expect_unawaited(
        ResponseKey::for_request(1, BinaryCommand::MotionCtrl.as_u8()),
        0,
    );
}

/// A GET_FILES waiter on device 1.
fn waiting_files(correlator: &mut ResponseCorrelator) -> ResponseKey {
    let key = ResponseKey::for_request(1, BinaryCommand::GetFiles.as_u8());
    assert!(correlator.register(key));
    key
}

#[test]
fn an_unawaited_commands_refusal_is_not_the_next_querys_answer() {
    let mut correlator = ResponseCorrelator::new();
    unawaited_play(&mut correlator);
    let key = waiting_files(&mut correlator);
    let refusal = error_response(1, BinaryErrorCode::Unknown);

    assert_eq!(correlator.take_match(&refusal), None, "the play's");
    assert!(correlator.is_pending(key));
    assert_eq!(
        correlator.take_match(&refusal),
        Some(key),
        "the query's own"
    );
}

#[test]
fn an_unawaited_commands_reply_leaves_the_next_refusal_to_the_query() {
    for reply in [
        response(1, BinaryCommand::MotionCtrl),
        encode_unsupported_response(1, 0, BinaryCommand::MotionCtrl.as_u8()),
    ] {
        let mut correlator = ResponseCorrelator::new();
        unawaited_play(&mut correlator);
        let key = waiting_files(&mut correlator);

        assert_eq!(correlator.take_match(&reply), None);
        assert_eq!(
            correlator.take_match(&error_response(1, BinaryErrorCode::Unknown)),
            Some(key)
        );
    }
}

#[test]
fn another_devices_unawaited_command_does_not_absorb_a_refusal() {
    let mut correlator = ResponseCorrelator::new();
    correlator.expect_unawaited(
        ResponseKey::for_request(2, BinaryCommand::MotionCtrl.as_u8()),
        0,
    );
    let key = waiting_files(&mut correlator);

    assert_eq!(
        correlator.take_match(&error_response(1, BinaryErrorCode::Unknown)),
        Some(key)
    );
}

#[test]
fn a_forgotten_unawaited_command_no_longer_absorbs_a_refusal() {
    let mut correlator = ResponseCorrelator::new();
    unawaited_play(&mut correlator);
    correlator.forget_unawaited(1);
    let key = waiting_files(&mut correlator);

    assert_eq!(
        correlator.take_match(&error_response(1, BinaryErrorCode::Unknown)),
        Some(key)
    );
}

#[test]
fn a_cmd_error_frame_from_another_device_does_not_answer_the_motion_waiter() {
    let mut correlator = ResponseCorrelator::new();
    let key = ResponseKey::for_request(1, BinaryCommand::ReadFileChunk.as_u8());
    assert!(correlator.register(key));

    assert_eq!(
        correlator.take_match(&error_response(2, BinaryErrorCode::FileNotFound)),
        None
    );
    assert!(correlator.is_pending(key), "the waiter is untouched");
    assert_eq!(correlator.pending_count(), 1);
}

#[test]
fn a_successful_answer_to_another_command_still_does_not_match_a_motion_waiter() {
    // The fold is for `CMD_ERROR` only: an OK frame whose command byte is not the request's is
    // dropped exactly as before.
    let mut correlator = ResponseCorrelator::new();
    let key = ResponseKey::for_request(1, BinaryCommand::ReadFileChunk.as_u8());
    assert!(correlator.register(key));

    assert_eq!(
        correlator.take_match(&response(1, BinaryCommand::GetFiles)),
        None
    );
    assert!(correlator.is_pending(key), "the waiter is untouched");
}

#[test]
fn a_real_read_file_chunk_answer_still_matches() {
    let mut correlator = ResponseCorrelator::new();
    let key = ResponseKey::for_request(1, BinaryCommand::ReadFileChunk.as_u8());
    assert!(correlator.register(key));

    assert_eq!(
        correlator.take_match(&response(1, BinaryCommand::ReadFileChunk)),
        Some(key)
    );
    assert_eq!(correlator.pending_count(), 0);
}

#[test]
fn a_cmd_error_frame_consumes_one_motion_waiter_and_nothing_else() {
    // The gate allows only one request per device at a time, so this should not arise; if it
    // ever does, the lowest motion opcode is taken and no other waiter is disturbed.
    let mut correlator = ResponseCorrelator::new();
    let read = ResponseKey::for_request(1, BinaryCommand::ReadFileChunk.as_u8());
    let commit = ResponseKey::for_request(1, BinaryCommand::WriteFileCommit.as_u8());
    let other_device = ResponseKey::for_request(2, BinaryCommand::WriteFileBegin.as_u8());
    let ping = ResponseKey::for_request(1, BinaryCommand::Ping.as_u8());
    for key in [read, commit, other_device, ping] {
        assert!(correlator.register(key));
    }

    assert_eq!(
        correlator.take_match(&error_response(1, BinaryErrorCode::InvalidParam)),
        Some(read)
    );
    assert!(correlator.is_pending(commit));
    assert!(correlator.is_pending(other_device));
    assert!(correlator.is_pending(ping));
    assert_eq!(correlator.pending_count(), 3);
}

// ── a `CMD_ERROR` refusal of `CMD_GET_VERSION` (`0x07`) ───────────────────────────

#[test]
fn a_cmd_error_frame_answers_the_get_version_that_asked() {
    // A board that predates `0x07` answers `ERR_UNKNOWN_CMD` under `CMD_ERROR`. Dropping that
    // frame would make an old board look like a silent one for a whole response timeout, and the
    // version fields would sit on "—" until it expired instead of immediately.
    let mut correlator = ResponseCorrelator::new();
    let key = ResponseKey::for_request(1, BinaryCommand::GetVersion.as_u8());
    assert!(correlator.register(key));

    let matched = correlator.take_match(&error_response(1, BinaryErrorCode::UnknownCmd));

    assert_eq!(
        matched,
        Some(key),
        "CMD_ERROR must fold onto the pending 0x07"
    );
    assert!(!correlator.is_pending(key), "matching consumes the waiter");
    assert_eq!(correlator.pending_count(), 0);
}

#[test]
fn a_cmd_error_frame_from_another_device_does_not_answer_the_get_version_waiter() {
    let mut correlator = ResponseCorrelator::new();
    let key = ResponseKey::for_request(1, BinaryCommand::GetVersion.as_u8());
    assert!(correlator.register(key));

    assert_eq!(
        correlator.take_match(&error_response(2, BinaryErrorCode::UnknownCmd)),
        None
    );
    assert!(correlator.is_pending(key), "the waiter is untouched");
    assert_eq!(correlator.pending_count(), 1);
}

#[test]
fn a_real_get_version_answer_still_matches() {
    let mut correlator = ResponseCorrelator::new();
    let key = ResponseKey::for_request(1, BinaryCommand::GetVersion.as_u8());
    assert!(correlator.register(key));

    assert_eq!(
        correlator.take_match(&response(1, BinaryCommand::GetVersion)),
        Some(key)
    );
    assert_eq!(correlator.pending_count(), 0);
}

#[test]
fn a_cmd_error_frame_consumes_one_waiter_when_get_version_and_a_motion_opcode_both_wait() {
    // Same rule as the motion-only case above: the gate allows one request per device, so this
    // should not arise; if it does, the lowest command byte is taken and nothing else is touched.
    let mut correlator = ResponseCorrelator::new();
    let version = ResponseKey::for_request(1, BinaryCommand::GetVersion.as_u8());
    let read = ResponseKey::for_request(1, BinaryCommand::ReadFileChunk.as_u8());
    for key in [version, read] {
        assert!(correlator.register(key));
    }

    assert_eq!(
        correlator.take_match(&error_response(1, BinaryErrorCode::UnknownCmd)),
        Some(version)
    );
    assert!(correlator.is_pending(read));
    assert_eq!(correlator.pending_count(), 1);
}

#[test]
fn get_version_keeps_the_ordinary_query_send_and_done_bounds() {
    // Folding `CMD_ERROR` is the *only* thing `0x07` was given. It does not retry on silence, so
    // it must not inherit the motion opcodes' two-interval DONE give-up.
    assert_eq!(
        done_timeout_ms(BinaryCommand::GetVersion.as_u8()),
        QUERY_DONE_TIMEOUT_MS
    );
    assert_eq!(
        session_timeout_ms(BinaryCommand::GetVersion.as_u8()),
        SESSION_TIMEOUT_MS
    );
}

// ── `CMD_UNSUPPORTED` (`0xFD`): names the opcode, so it answers any command ────────

#[test]
fn an_unsupported_frame_completes_the_waiter_for_the_opcode_it_names() {
    // Every byte, so `PING` (whose answer is normally `PONG`), the commands `CMD_ERROR` never
    // completes and opcodes this build does not define are all covered.
    for cmd in 0..=u8::MAX {
        let mut correlator = ResponseCorrelator::new();
        let key = ResponseKey::for_request(3, cmd);
        assert!(correlator.register(key));

        assert_eq!(
            correlator.take_match(&encode_unsupported_response(3, 0, cmd)),
            Some(key),
            "0x{cmd:02X}"
        );
        assert_eq!(correlator.pending_count(), 0);
    }
}

#[test]
fn an_unsupported_frame_leaves_every_other_waiter_alone() {
    let mut correlator = ResponseCorrelator::new();
    let files = ResponseKey::for_request(1, BinaryCommand::GetFiles.as_u8());
    let chunk = ResponseKey::for_request(1, BinaryCommand::ReadFileChunk.as_u8());
    for key in [files, chunk] {
        assert!(correlator.register(key));
    }

    // Another opcode, and another device.
    let motion = BinaryCommand::MotionCtrl.as_u8();
    assert_eq!(
        correlator.take_match(&encode_unsupported_response(1, 0, motion)),
        None
    );
    assert_eq!(
        correlator.take_match(&encode_unsupported_response(2, 0, files.cmd)),
        None
    );
    assert_eq!(correlator.pending_count(), 2);

    assert_eq!(
        correlator.take_match(&encode_unsupported_response(1, 0, files.cmd)),
        Some(files)
    );
    assert!(correlator.is_pending(chunk));
}

#[test]
fn registering_the_same_key_twice_reports_the_collision() {
    let mut correlator = ResponseCorrelator::new();
    let key = ResponseKey::for_request(1, BinaryCommand::Ping.as_u8());

    assert!(correlator.register(key));
    assert!(
        !correlator.register(key),
        "C# overwrites the entry, abandoning the first waiter"
    );
    assert_eq!(correlator.pending_count(), 1);

    assert!(correlator.cancel(key));
    assert!(!correlator.cancel(key));
}

#[test]
fn ping_gets_the_short_session_timeout() {
    assert_eq!(SHORT_SESSION_TIMEOUT_MS, 2_000);
    assert_eq!(
        session_timeout_ms(BinaryCommand::Ping.as_u8()),
        SHORT_SESSION_TIMEOUT_MS
    );

    // Everything else, including the commands C#'s unused `LongTimeoutCommands` set lists.
    for cmd in [
        BinaryCommand::Move,
        BinaryCommand::SaveFile,
        BinaryCommand::GetFile,
        BinaryCommand::GetOperateTime,
    ] {
        assert_eq!(session_timeout_ms(cmd.as_u8()), SESSION_TIMEOUT_MS);
    }
    assert_eq!(SESSION_TIMEOUT_MS, 30_000);
}

#[test]
fn the_six_motion_file_opcodes_get_the_two_interval_done_bound() {
    assert_eq!(DONE_TIMEOUT_MS, 2 * FRAGMENT_TIMEOUT_MS);

    for cmd in [
        BinaryCommand::ReadFileChunk,
        BinaryCommand::FileCrc32,
        BinaryCommand::WriteFileBegin,
        BinaryCommand::WriteFileChunk,
        BinaryCommand::WriteFileCommit,
        BinaryCommand::WriteFileResume,
    ] {
        assert_eq!(done_timeout_ms(cmd.as_u8()), DONE_TIMEOUT_MS);
    }
}

#[test]
fn fire_and_forget_commands_get_the_two_interval_done_bound() {
    for cmd in [
        BinaryCommand::MotionCtrl,
        BinaryCommand::PowerCtrl,
        BinaryCommand::ErrorClear,
        BinaryCommand::Move,
    ] {
        assert_eq!(done_timeout_ms(cmd.as_u8()), DONE_TIMEOUT_MS, "{cmd}");
    }
}

#[test]
fn queries_and_saves_get_the_query_done_bound_and_ping_keeps_its_own() {
    // `PING`'s own 2 s send budget still caps its DONE wait below either value.
    assert_eq!(QUERY_DONE_TIMEOUT_MS, 3_000);
    assert_eq!(done_timeout_ms(BinaryCommand::Ping.as_u8()), SESSION_TIMEOUT_MS);
    assert_eq!(
        session_timeout_ms(BinaryCommand::Ping.as_u8()),
        SHORT_SESSION_TIMEOUT_MS
    );

    for cmd in [
        BinaryCommand::SaveFile,
        BinaryCommand::GetFiles,
        BinaryCommand::GetFile,
        BinaryCommand::VerifyFile,
        BinaryCommand::GetMotors,
        BinaryCommand::SetOperateTime,
        BinaryCommand::GetOperateTime,
        BinaryCommand::GetMotorState,
        BinaryCommand::GetVersion,
        BinaryCommand::Reboot,
    ] {
        assert_eq!(done_timeout_ms(cmd.as_u8()), QUERY_DONE_TIMEOUT_MS, "{cmd}");
    }

    // The bytes either side of the motion range are not motion opcodes.
    assert_eq!(done_timeout_ms(0x24 - 1), QUERY_DONE_TIMEOUT_MS);
    assert_eq!(done_timeout_ms(0x29 + 1), QUERY_DONE_TIMEOUT_MS);
}

#[test]
fn command_from_packet_reads_byte_two() {
    let packet = [0x00, 0x05, BinaryCommand::GetMotorState.as_u8(), 0x00];
    assert_eq!(
        command_from_packet(&packet),
        BinaryCommand::GetMotorState.as_u8()
    );

    // Too short to have a command byte.
    assert_eq!(
        command_from_packet(&[0x00, 0x05]),
        BinaryCommand::Error.as_u8()
    );
    assert_eq!(command_from_packet(&[]), BinaryCommand::Error.as_u8());
}

#[test]
fn fragment_activity_pushes_the_response_deadline_out() {
    let timeout = 5_000;
    let mut deadline = SlidingDeadline::new(1_000, timeout);
    assert_eq!(deadline.deadline_ms(), 6_000);
    assert_eq!(deadline.timeout_ms(), timeout);
    assert!(!deadline.is_expired(5_999));

    // A fragment arrives at 5_900: the wait gets another full timeout.
    deadline.on_fragment_activity(5_900);
    assert_eq!(deadline.deadline_ms(), 10_900);
    assert!(!deadline.is_expired(6_000));

    // Cancellation fires at the deadline, not after it.
    assert!(deadline.is_expired(10_900));
    assert!(deadline.is_expired(10_901));
}

#[test]
fn a_silent_transfer_still_expires() {
    let mut deadline = SlidingDeadline::new(0, 3_000);
    for _ in 0..3 {
        // No activity reported, so the deadline never moves.
        assert_eq!(deadline.deadline_ms(), 3_000);
    }
    assert!(deadline.is_expired(3_000));

    deadline.on_fragment_activity(2_999);
    assert!(!deadline.is_expired(3_000));
}

#[test]
fn fragment_activity_never_pushes_the_deadline_past_its_hard_cap() {
    let mut deadline = SlidingDeadline::with_hard_cap(1_000, 2_000, 5_000);
    assert_eq!(deadline.deadline_ms(), 3_000);
    assert_eq!(deadline.timeout_ms(), 2_000);

    // Below the cap it slides as usual.
    deadline.on_fragment_activity(2_500);
    assert_eq!(deadline.deadline_ms(), 4_500);

    // From here every push would pass 1_000 + 5_000.
    for now in [4_400, 5_900, 9_000] {
        deadline.on_fragment_activity(now);
        assert_eq!(deadline.deadline_ms(), 6_000);
    }
    assert!(!deadline.is_expired(5_999));
    assert!(deadline.is_expired(6_000));
}

#[test]
fn a_hard_cap_shorter_than_the_timeout_applies_from_the_start() {
    let deadline = SlidingDeadline::with_hard_cap(1_000, 5_000, 2_000);
    assert_eq!(deadline.deadline_ms(), 3_000);
}

#[test]
fn a_ping_to_the_broadcast_id_accepts_the_boards_own_id() {
    let mut correlator = ResponseCorrelator::new();
    let any = ResponseKey::for_request(0xFF, BinaryCommand::Ping.as_u8());
    correlator.register(any);

    // Neither the host's id nor another command is that board's answer.
    assert_eq!(correlator.take_match(&response(0, BinaryCommand::Pong)), None);
    assert_eq!(correlator.take_match(&response(7, BinaryCommand::GetMotors)), None);
    assert_eq!(correlator.take_match(&response(7, BinaryCommand::Pong)), Some(any));
    assert_eq!(correlator.pending_count(), 0);
}

#[test]
fn a_ping_to_one_device_does_not_accept_another() {
    let mut correlator = ResponseCorrelator::new();
    let key = ResponseKey::for_request(3, BinaryCommand::Ping.as_u8());
    correlator.register(key);

    assert_eq!(correlator.take_match(&response(7, BinaryCommand::Pong)), None);
    assert!(correlator.is_pending(key));
}
