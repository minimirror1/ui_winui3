//! Integration coverage for the chunked motion-file-transfer opcodes (`0x24`-`0x28`).
//!
//! Mirrors the style of `tests/verify_file_protocol.rs`: hand-built byte vectors on both the
//! encode and decode sides, so a change to field order or width shows up as a byte diff rather
//! than a round-trip-only pass. See `docs/motion-file-transfer.md`.

use acc_protocol::crc32::crc32_iso_hdlc;
use acc_protocol::deserializer::{
    parse_file_crc32_response, parse_read_file_chunk_response, parse_write_file_begin_response,
    parse_write_file_chunk_response, parse_write_file_commit_response, FileCrc32, ReadFileChunk,
    WriteFileChunkAck, WriteFileCommit,
};
use acc_protocol::motion::{max_write_chunk_len, MAX_READ_CHUNK_BYTES};
use acc_protocol::proto::{
    BinaryCommand, DEVICE_FRAME_MAX_BYTES, HOST_ID, REQUEST_HEADER_SIZE, RESPONSE_HEADER_SIZE,
};
use acc_protocol::serializer::{
    encode_file_crc32, encode_read_file_chunk, encode_write_file_begin, encode_write_file_chunk,
    encode_write_file_commit,
};

fn request_payload(packet: &[u8]) -> &[u8] {
    let declared = usize::from(u16::from_le_bytes([packet[3], packet[4]]));
    assert_eq!(
        declared,
        packet.len() - REQUEST_HEADER_SIZE,
        "header length must match the real payload"
    );
    &packet[REQUEST_HEADER_SIZE..]
}

// ── 1. 요청 인코딩 바이트 단위 검증 ───────────────────────────────────────

#[test]
fn encode_read_file_chunk_lays_out_every_field() {
    let packet = encode_read_file_chunk(HOST_ID, 1, "Motion/a.bin", 0x0000_1000, 64);

    assert_eq!(HOST_ID, packet[0]);
    assert_eq!(1, packet[1]);
    assert_eq!(BinaryCommand::ReadFileChunk.as_u8(), packet[2]);

    let payload = request_payload(&packet);
    let path = b"Motion/a.bin";
    assert_eq!(
        path.len() as u16,
        u16::from_le_bytes([payload[0], payload[1]])
    );
    assert_eq!(path.as_slice(), &payload[2..2 + path.len()]);

    let offset_at = 2 + path.len();
    assert_eq!(
        0x0000_1000u32,
        u32::from_le_bytes(payload[offset_at..offset_at + 4].try_into().unwrap())
    );

    let max_len_at = offset_at + 4;
    assert_eq!(
        64u16,
        u16::from_le_bytes([payload[max_len_at], payload[max_len_at + 1]])
    );
    assert_eq!(payload.len(), max_len_at + 2);
}

#[test]
fn encode_file_crc32_lays_out_every_field() {
    let packet = encode_file_crc32(HOST_ID, 1, "Motion/a.bin");

    assert_eq!(BinaryCommand::FileCrc32.as_u8(), packet[2]);
    let payload = request_payload(&packet);
    let path = b"Motion/a.bin";
    assert_eq!(
        path.len() as u16,
        u16::from_le_bytes([payload[0], payload[1]])
    );
    assert_eq!(path.as_slice(), &payload[2..]);
}

#[test]
fn encode_write_file_begin_lays_out_every_field() {
    let packet = encode_write_file_begin(HOST_ID, 1, "Motion/a.bin", 0x0010_0000, 0xDEAD_BEEF);

    assert_eq!(BinaryCommand::WriteFileBegin.as_u8(), packet[2]);
    let payload = request_payload(&packet);
    let path = b"Motion/a.bin";
    assert_eq!(
        path.len() as u16,
        u16::from_le_bytes([payload[0], payload[1]])
    );
    assert_eq!(path.as_slice(), &payload[2..2 + path.len()]);

    let total_size_at = 2 + path.len();
    assert_eq!(
        0x0010_0000u32,
        u32::from_le_bytes(
            payload[total_size_at..total_size_at + 4]
                .try_into()
                .unwrap()
        )
    );

    let crc_at = total_size_at + 4;
    assert_eq!(
        0xDEAD_BEEFu32,
        u32::from_le_bytes(payload[crc_at..crc_at + 4].try_into().unwrap())
    );
    assert_eq!(payload.len(), crc_at + 4);
}

#[test]
fn encode_write_file_chunk_lays_out_every_field() {
    let data = [0xAA, 0xBB, 0xCC];
    let packet = encode_write_file_chunk(HOST_ID, 1, "Motion/a.bin", 128, &data);

    assert_eq!(BinaryCommand::WriteFileChunk.as_u8(), packet[2]);
    let payload = request_payload(&packet);
    let path = b"Motion/a.bin";
    assert_eq!(
        path.len() as u16,
        u16::from_le_bytes([payload[0], payload[1]])
    );
    assert_eq!(path.as_slice(), &payload[2..2 + path.len()]);

    let offset_at = 2 + path.len();
    assert_eq!(
        128u32,
        u32::from_le_bytes(payload[offset_at..offset_at + 4].try_into().unwrap())
    );

    let data_len_at = offset_at + 4;
    assert_eq!(
        data.len() as u16,
        u16::from_le_bytes([payload[data_len_at], payload[data_len_at + 1]])
    );

    let data_at = data_len_at + 2;
    assert_eq!(data.as_slice(), &payload[data_at..data_at + data.len()]);
    assert_eq!(payload.len(), data_at + data.len());
}

#[test]
fn encode_write_file_commit_lays_out_every_field() {
    let packet = encode_write_file_commit(HOST_ID, 1, "Motion/a.bin");

    assert_eq!(BinaryCommand::WriteFileCommit.as_u8(), packet[2]);
    let payload = request_payload(&packet);
    let path = b"Motion/a.bin";
    assert_eq!(
        path.len() as u16,
        u16::from_le_bytes([payload[0], payload[1]])
    );
    assert_eq!(path.as_slice(), &payload[2..]);
}

// ── 2. 응답 round trip ─────────────────────────────────────────────────

fn build_read_chunk_response_payload(offset: u32, data: &[u8], flags: u8) -> Vec<u8> {
    let mut payload = Vec::with_capacity(4 + 2 + data.len() + 1);
    payload.extend_from_slice(&offset.to_le_bytes());
    payload.extend_from_slice(&(data.len() as u16).to_le_bytes());
    payload.extend_from_slice(data);
    payload.push(flags);
    payload
}

#[test]
fn read_file_chunk_response_round_trips() {
    let payload = build_read_chunk_response_payload(4096, &[1, 2, 3, 4], 0x01);

    let parsed = parse_read_file_chunk_response(&payload).expect("well-formed payload");
    assert_eq!(
        ReadFileChunk {
            offset: 4096,
            data: vec![1, 2, 3, 4],
            end_of_file: true,
        },
        parsed
    );
}

fn build_path_crc_response_payload(path: &str, crc32: u32) -> Vec<u8> {
    let path_bytes = path.as_bytes();
    let mut payload = Vec::with_capacity(2 + path_bytes.len() + 4);
    payload.extend_from_slice(&(path_bytes.len() as u16).to_le_bytes());
    payload.extend_from_slice(path_bytes);
    payload.extend_from_slice(&crc32.to_le_bytes());
    payload
}

#[test]
fn file_crc32_response_round_trips() {
    let payload = build_path_crc_response_payload("Motion/a.bin", 0xCBF4_3926);

    let parsed = parse_file_crc32_response(&payload).expect("well-formed payload");
    assert_eq!(
        FileCrc32 {
            path: "Motion/a.bin".to_owned(),
            crc32: 0xCBF4_3926,
        },
        parsed
    );
}

fn build_path_only_response_payload(path: &str) -> Vec<u8> {
    let path_bytes = path.as_bytes();
    let mut payload = Vec::with_capacity(2 + path_bytes.len());
    payload.extend_from_slice(&(path_bytes.len() as u16).to_le_bytes());
    payload.extend_from_slice(path_bytes);
    payload
}

#[test]
fn write_file_begin_response_round_trips() {
    let payload = build_path_only_response_payload("Motion/a.bin");

    let parsed = parse_write_file_begin_response(&payload).expect("well-formed payload");
    assert_eq!("Motion/a.bin", parsed);
}

fn build_path_offset_response_payload(path: &str, offset: u32) -> Vec<u8> {
    let path_bytes = path.as_bytes();
    let mut payload = Vec::with_capacity(2 + path_bytes.len() + 4);
    payload.extend_from_slice(&(path_bytes.len() as u16).to_le_bytes());
    payload.extend_from_slice(path_bytes);
    payload.extend_from_slice(&offset.to_le_bytes());
    payload
}

#[test]
fn write_file_chunk_response_round_trips() {
    let payload = build_path_offset_response_payload("Motion/a.bin", 512);

    let parsed = parse_write_file_chunk_response(&payload).expect("well-formed payload");
    assert_eq!(
        WriteFileChunkAck {
            path: "Motion/a.bin".to_owned(),
            offset: 512,
        },
        parsed
    );
}

fn build_commit_response_payload(path: &str, matched: bool, device_crc32: u32) -> Vec<u8> {
    let path_bytes = path.as_bytes();
    let mut payload = Vec::with_capacity(2 + path_bytes.len() + 1 + 4);
    payload.extend_from_slice(&(path_bytes.len() as u16).to_le_bytes());
    payload.extend_from_slice(path_bytes);
    payload.push(u8::from(matched));
    payload.extend_from_slice(&device_crc32.to_le_bytes());
    payload
}

#[test]
fn write_file_commit_response_round_trips() {
    let payload = build_commit_response_payload("Motion/a.bin", true, 0xCBF4_3926);

    let parsed = parse_write_file_commit_response(&payload).expect("well-formed payload");
    assert_eq!(
        WriteFileCommit {
            path: "Motion/a.bin".to_owned(),
            matched: true,
            device_crc32: 0xCBF4_3926,
        },
        parsed
    );
}

// ── 3. 내부 NUL 바이트 ──────────────────────────────────────────────────

#[test]
fn write_file_chunk_request_carries_an_interior_nul_verbatim() {
    let data = [0xDE, 0x00, 0xAD, 0x00, 0xBE, 0xEF];
    let packet = encode_write_file_chunk(HOST_ID, 1, "Motion/a.bin", 0, &data);
    let payload = request_payload(&packet);
    let data_at = payload.len() - data.len();

    assert_eq!(data.as_slice(), &payload[data_at..]);
}

#[test]
fn read_file_chunk_response_carries_an_interior_nul_verbatim() {
    let data = [0xDE, 0x00, 0xAD, 0x00, 0xBE, 0xEF];
    let payload = build_read_chunk_response_payload(0, &data, 0x00);

    let parsed = parse_read_file_chunk_response(&payload).expect("well-formed payload");
    assert_eq!(data.len(), parsed.data.len());
    assert_eq!(data.as_slice(), parsed.data.as_slice());
}

// ── 4. max_len clamp ────────────────────────────────────────────────────

#[test]
fn encode_read_file_chunk_clamps_an_oversized_max_len() {
    let packet = encode_read_file_chunk(HOST_ID, 1, "Motion/a.bin", 0, u16::MAX);
    let payload = request_payload(&packet);
    let max_len_at = payload.len() - 2;

    assert_eq!(
        MAX_READ_CHUNK_BYTES as u16,
        u16::from_le_bytes([payload[max_len_at], payload[max_len_at + 1]])
    );
}

#[test]
fn encode_read_file_chunk_passes_a_smaller_max_len_through_unchanged() {
    let packet = encode_read_file_chunk(HOST_ID, 1, "Motion/a.bin", 0, 32);
    let payload = request_payload(&packet);
    let max_len_at = payload.len() - 2;

    assert_eq!(
        32u16,
        u16::from_le_bytes([payload[max_len_at], payload[max_len_at + 1]])
    );
}

// ── 5. EOF flag ─────────────────────────────────────────────────────────

#[test]
fn flags_bit0_set_decodes_to_end_of_file() {
    let payload = build_read_chunk_response_payload(0, &[1], 0x01);
    assert!(parse_read_file_chunk_response(&payload).unwrap().end_of_file);
}

#[test]
fn flags_bit0_clear_decodes_to_not_end_of_file() {
    let payload = build_read_chunk_response_payload(0, &[1], 0x00);
    assert!(!parse_read_file_chunk_response(&payload).unwrap().end_of_file);
}

// ── 6. 엄격성 ────────────────────────────────────────────────────────────

#[test]
fn read_file_chunk_response_rejects_one_byte_short_or_long() {
    let base = build_read_chunk_response_payload(0, &[1, 2, 3], 0x00);

    assert!(parse_read_file_chunk_response(&base[..base.len() - 1]).is_none());
    let mut too_long = base.clone();
    too_long.push(0x00);
    assert!(parse_read_file_chunk_response(&too_long).is_none());
}

#[test]
fn read_file_chunk_response_rejects_a_data_len_that_overruns_the_buffer() {
    // data_len 은 10 이라고 선언하지만 실제로는 3 바이트만 왔다 — 잘린 프레임을 흉내낸다.
    let mut payload = 0u32.to_le_bytes().to_vec();
    payload.extend_from_slice(&10u16.to_le_bytes());
    payload.extend_from_slice(&[1, 2, 3]);
    payload.push(0x00);

    assert!(parse_read_file_chunk_response(&payload).is_none());
}

#[test]
fn file_crc32_response_rejects_one_byte_short_or_long() {
    let base = build_path_crc_response_payload("Motion/a.bin", 0x1234_5678);

    assert!(parse_file_crc32_response(&base[..base.len() - 1]).is_none());
    let mut too_long = base.clone();
    too_long.push(0x00);
    assert!(parse_file_crc32_response(&too_long).is_none());
}

#[test]
fn write_file_begin_response_rejects_one_byte_short_or_long() {
    let base = build_path_only_response_payload("Motion/a.bin");

    assert!(parse_write_file_begin_response(&base[..base.len() - 1]).is_none());
    let mut too_long = base.clone();
    too_long.push(0x00);
    assert!(parse_write_file_begin_response(&too_long).is_none());
}

#[test]
fn write_file_chunk_response_rejects_one_byte_short_or_long() {
    let base = build_path_offset_response_payload("Motion/a.bin", 128);

    assert!(parse_write_file_chunk_response(&base[..base.len() - 1]).is_none());
    let mut too_long = base.clone();
    too_long.push(0x00);
    assert!(parse_write_file_chunk_response(&too_long).is_none());
}

#[test]
fn write_file_commit_response_rejects_one_byte_short_or_long() {
    let base = build_commit_response_payload("Motion/a.bin", true, 0x1234_5678);

    assert!(parse_write_file_commit_response(&base[..base.len() - 1]).is_none());
    let mut too_long = base.clone();
    too_long.push(0x00);
    assert!(parse_write_file_commit_response(&too_long).is_none());
}

// ── 7. 프레임 상한 산술 ──────────────────────────────────────────────────

#[test]
fn max_read_chunk_bytes_plus_response_header_is_exactly_the_frame_limit() {
    let data = vec![0u8; MAX_READ_CHUNK_BYTES];
    let payload = build_read_chunk_response_payload(0, &data, 0x01);

    assert_eq!(DEVICE_FRAME_MAX_BYTES, RESPONSE_HEADER_SIZE + payload.len());
}

#[test]
fn max_write_chunk_len_plus_request_header_is_exactly_the_frame_limit_for_a_127_byte_path() {
    let path: String = "a".repeat(127);
    let data = vec![0u8; max_write_chunk_len(path.len())];
    let packet = encode_write_file_chunk(HOST_ID, 1, &path, 0, &data);

    assert_eq!(DEVICE_FRAME_MAX_BYTES, packet.len());
}

// ── 8. CRC32 ───────────────────────────────────────────────────────────

#[test]
fn crc32_check_vector() {
    assert_eq!(0xCBF4_3926, crc32_iso_hdlc(b"123456789"));
}

#[test]
fn write_file_commit_response_carries_the_device_crc32_through() {
    let payload = build_commit_response_payload(
        "Motion/a.bin",
        true,
        crc32_iso_hdlc(b"123456789"),
    );

    let parsed = parse_write_file_commit_response(&payload).expect("well-formed payload");
    assert_eq!(0xCBF4_3926, parsed.device_crc32);
    assert!(parsed.matched);
}

// ── 9. opcode 가드 ──────────────────────────────────────────────────────

#[test]
fn the_motion_opcodes_are_0x24_through_0x29_and_round_trip_through_from_u8() {
    let expected = [
        (0x24u8, BinaryCommand::ReadFileChunk),
        (0x25u8, BinaryCommand::FileCrc32),
        (0x26u8, BinaryCommand::WriteFileBegin),
        (0x27u8, BinaryCommand::WriteFileChunk),
        (0x28u8, BinaryCommand::WriteFileCommit),
        (0x29u8, BinaryCommand::WriteFileResume),
    ];

    for (byte, command) in expected {
        assert_eq!(byte, command.as_u8());
        assert_eq!(Some(command), BinaryCommand::from_u8(byte));
    }
}
