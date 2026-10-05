//! Response correlation and the two timeouts from `SerialService`.

use acc_link::fragment::{DONE_TIMEOUT_MS, FRAGMENT_TIMEOUT_MS, SESSION_TIMEOUT_MS};
use acc_protocol::{BinaryCommand, ResponseHeader};
use acc_xbee::correlation::{
    command_from_packet, done_timeout_ms, session_timeout_ms, SHORT_SESSION_TIMEOUT_MS,
};
use acc_xbee::{ResponseCorrelator, ResponseKey, SlidingDeadline};

/// `[SrcId][TarId][Cmd][Status][PayloadLen LE]`.
fn response(src_id: u8, cmd: BinaryCommand) -> Vec<u8> {
    vec![src_id, 0x00, cmd.as_u8(), 0x00, 0x00, 0x00]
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
fn only_the_five_motion_opcodes_get_the_two_interval_done_bound() {
    assert_eq!(DONE_TIMEOUT_MS, 2 * FRAGMENT_TIMEOUT_MS);

    for cmd in [
        BinaryCommand::ReadFileChunk,
        BinaryCommand::FileCrc32,
        BinaryCommand::WriteFileBegin,
        BinaryCommand::WriteFileChunk,
        BinaryCommand::WriteFileCommit,
    ] {
        assert_eq!(done_timeout_ms(cmd.as_u8()), DONE_TIMEOUT_MS);
    }
}

#[test]
fn ping_and_every_non_motion_command_keep_their_existing_done_bound() {
    // `PING`'s own 2 s send budget still caps its DONE wait below either value; what matters
    // here is that nothing outside `0x24`-`0x28` was given the shorter give-up.
    assert_eq!(done_timeout_ms(BinaryCommand::Ping.as_u8()), SESSION_TIMEOUT_MS);
    assert_eq!(
        session_timeout_ms(BinaryCommand::Ping.as_u8()),
        SHORT_SESSION_TIMEOUT_MS
    );

    for cmd in [
        BinaryCommand::MotionCtrl,
        BinaryCommand::SaveFile,
        BinaryCommand::GetFiles,
        BinaryCommand::GetFile,
        BinaryCommand::VerifyFile,
        BinaryCommand::GetMotors,
        BinaryCommand::GetOperateTime,
    ] {
        assert_eq!(
            done_timeout_ms(cmd.as_u8()),
            SESSION_TIMEOUT_MS,
            "{cmd} must be bit-identical to what it was"
        );
    }

    // An undefined byte is not a motion opcode either.
    assert_eq!(done_timeout_ms(0x24 - 1), SESSION_TIMEOUT_MS);
    assert_eq!(done_timeout_ms(0x28 + 1), SESSION_TIMEOUT_MS);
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
