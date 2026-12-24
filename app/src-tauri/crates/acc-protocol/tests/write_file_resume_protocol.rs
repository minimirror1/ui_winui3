//! `CMD_WRITE_FILE_RESUME` (`0x29`), byte by byte: `docs/protocols/binary-protocol-spec.md` §4.13.

use acc_protocol::packet_decoder;
use acc_protocol::write_resume::{
    encode_write_file_resume, encode_write_file_resume_response, parse_write_file_resume_request,
    parse_write_file_resume_response, FileIdentity, WriteFileResumeRequest, WriteFileResumeStatus,
    WriteResumeAction, WriteResumeOp, WriteResumeRequestError, WriteResumeState,
};
use acc_protocol::{HOST_ID, REQUEST_HEADER_SIZE};

const PATH: &str = "Motion/a";
const FILE: FileIdentity = FileIdentity {
    total_size: 0x0102_0304,
    crc32: 0xA1B2_C3D4,
};
const RESUME: WriteResumeAction = WriteResumeAction::Resume {
    resume_offset: 0x0000_1000,
    prefix_crc32: 0x5566_7788,
};
const ACTIONS: [WriteResumeAction; 3] =
    [WriteResumeAction::Query, RESUME, WriteResumeAction::Discard];
const STATES: [WriteResumeState; 5] = [
    WriteResumeState::NothingHeld,
    WriteResumeState::Resumable,
    WriteResumeState::AlreadyStored,
    WriteResumeState::DifferentPartialSuspended,
    WriteResumeState::DifferentPartialActive,
];

fn request(action: WriteResumeAction) -> Vec<u8> {
    encode_write_file_resume(HOST_ID, 2, PATH, FILE, action)
}

fn status(state: WriteResumeState) -> WriteFileResumeStatus {
    WriteFileResumeStatus {
        op: WriteResumeOp::Resume,
        path: PATH.to_owned(),
        state,
        resume_offset: 0x0000_1000,
        prefix_crc32: 0x5566_7788,
        held: FILE,
    }
}

#[test]
fn a_query_and_a_discard_carry_the_identity_and_nothing_else() {
    #[rustfmt::skip]
    let expected = |op| vec![
        0x00, 0x02, 0x29, 19, 0,        // src, tar, cmd, payload length
        op,
        8, 0, b'M', b'o', b't', b'i', b'o', b'n', b'/', b'a',
        0x04, 0x03, 0x02, 0x01,         // total_size
        0xD4, 0xC3, 0xB2, 0xA1,         // expected_crc32
    ];
    assert_eq!(expected(0), request(WriteResumeAction::Query));
    assert_eq!(expected(2), request(WriteResumeAction::Discard));
}

#[test]
fn a_resume_adds_where_to_start_and_the_crc_of_what_is_before_it() {
    #[rustfmt::skip]
    let expected = vec![
        0x00, 0x02, 0x29, 27, 0,
        1,
        8, 0, b'M', b'o', b't', b'i', b'o', b'n', b'/', b'a',
        0x04, 0x03, 0x02, 0x01,
        0xD4, 0xC3, 0xB2, 0xA1,
        0x00, 0x10, 0x00, 0x00,         // resume_offset
        0x88, 0x77, 0x66, 0x55,         // prefix_crc32
    ];
    assert_eq!(expected, request(RESUME));
}

#[test]
fn the_response_layout_is_the_same_for_every_state() {
    for (byte, state) in (0_u8..).zip(STATES) {
        #[rustfmt::skip]
        let expected = vec![
            1,                          // op, echoed
            8, 0, b'M', b'o', b't', b'i', b'o', b'n', b'/', b'a',
            byte,
            0x00, 0x10, 0x00, 0x00,     // resume_offset
            0x88, 0x77, 0x66, 0x55,     // prefix_crc32
            0x04, 0x03, 0x02, 0x01,     // held_total_size
            0xD4, 0xC3, 0xB2, 0xA1,     // held_expected_crc32
        ];
        assert_eq!(expected, encode_write_file_resume_response(&status(state)));
    }
}

#[test]
fn every_op_and_every_state_round_trips() {
    for action in ACTIONS {
        assert_eq!(
            Ok(WriteFileResumeRequest {
                path: PATH.to_owned(),
                identity: FILE,
                action,
            }),
            parse_write_file_resume_request(&request(action)[REQUEST_HEADER_SIZE..])
        );
    }
    for state in STATES {
        for action in ACTIONS {
            let status = WriteFileResumeStatus {
                op: action.op(),
                ..status(state)
            };
            let payload = encode_write_file_resume_response(&status);
            assert_eq!(Some(status), parse_write_file_resume_response(&payload));
        }
    }
}

#[test]
fn a_length_that_is_not_exact_is_refused() {
    for action in ACTIONS {
        let packet = request(action);
        let payload = &packet[REQUEST_HEADER_SIZE..];
        for cut in 0..payload.len() {
            assert_eq!(
                Err(WriteResumeRequestError::Malformed),
                parse_write_file_resume_request(&payload[..cut]),
                "{action:?} cut to {cut}"
            );
        }
        assert_eq!(
            Err(WriteResumeRequestError::Malformed),
            parse_write_file_resume_request(&[payload, &[0]].concat())
        );
    }

    let payload = encode_write_file_resume_response(&status(WriteResumeState::Resumable));
    for cut in 0..payload.len() {
        assert_eq!(None, parse_write_file_resume_response(&payload[..cut]), "cut to {cut}");
    }
    assert_eq!(None, parse_write_file_resume_response(&[&payload[..], &[0]].concat()));
}

/// A resume without its resume point, or a query with one, is not read as the other op.
#[test]
fn the_length_belongs_to_the_op() {
    let mut query = request(WriteResumeAction::Query)[REQUEST_HEADER_SIZE..].to_vec();
    query[0] = 1;
    assert_eq!(Err(WriteResumeRequestError::Malformed), parse_write_file_resume_request(&query));

    for op in [0, 2] {
        let mut resume = request(RESUME)[REQUEST_HEADER_SIZE..].to_vec();
        resume[0] = op;
        assert_eq!(
            Err(WriteResumeRequestError::Malformed),
            parse_write_file_resume_request(&resume)
        );
    }
}

#[test]
fn an_unknown_op_or_state_is_never_guessed_at() {
    for op in 3..=u8::MAX {
        let mut payload = request(WriteResumeAction::Query)[REQUEST_HEADER_SIZE..].to_vec();
        payload[0] = op;
        assert_eq!(
            Err(WriteResumeRequestError::UnknownOp(op)),
            parse_write_file_resume_request(&payload)
        );
        let mut payload = encode_write_file_resume_response(&status(WriteResumeState::Resumable));
        payload[0] = op;
        assert_eq!(None, parse_write_file_resume_response(&payload));
    }
    for state in 5..=u8::MAX {
        let mut payload = encode_write_file_resume_response(&status(WriteResumeState::Resumable));
        payload[3 + PATH.len()] = state;
        assert_eq!(None, parse_write_file_resume_response(&payload));
        assert_eq!(None, WriteResumeState::from_u8(state));
    }
}

#[test]
fn the_packet_decoder_names_the_op_the_state_and_every_field() {
    let decoded = packet_decoder::decode(&request(RESUME));
    assert_eq!("WriteFileResume REQUEST (WRITE_FILE_RESUME REQUEST)", decoded.summary);
    for line in [
        "op=Resume(1)",
        "path=Motion/a",
        "total_size=16909060",
        "expected_crc32=0xA1B2C3D4",
        "resume_offset=4096",
        "prefix_crc32=0x55667788",
    ] {
        assert!(decoded.details.lines().any(|l| l == line), "{line}\n{}", decoded.details);
    }
    let query = packet_decoder::decode(&request(WriteResumeAction::Query)).details;
    assert!(query.contains("op=Query(0)") && !query.contains("resume_offset"), "{query}");

    let payload =
        encode_write_file_resume_response(&status(WriteResumeState::DifferentPartialActive));
    let mut frame = vec![2, HOST_ID, 0x29, 0, payload.len() as u8, 0];
    frame.extend_from_slice(&payload);
    let decoded = packet_decoder::decode(&frame);
    assert_eq!("WriteFileResume OK (WRITE_FILE_RESUME OK)", decoded.summary);
    for line in [
        "op=Resume(1)",
        "state=DifferentPartialActive(4)",
        "resume_offset=4096",
        "prefix_crc32=0x55667788",
        "held_total_size=16909060",
        "held_expected_crc32=0xA1B2C3D4",
    ] {
        assert!(decoded.details.lines().any(|l| l == line), "{line}\n{}", decoded.details);
    }

    let unknown = packet_decoder::decode(&[0, 2, 0x29, 1, 0, 9]).details;
    assert!(unknown.contains("payload_error=unknown WRITE_FILE_RESUME op 9"), "{unknown}");
    let short = packet_decoder::decode(&[2, 0, 0x29, 0, 1, 0, 9]).details;
    assert!(short.contains("payload_error=invalid WRITE_FILE_RESUME payload"), "{short}");
}
