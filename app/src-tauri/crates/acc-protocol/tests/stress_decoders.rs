//! Seeded fuzz of every response decoder and the packet decoder: arbitrary and truncated input
//! must never panic. Deterministic splitmix64 seed.

use acc_protocol::deserializer::*;
use acc_protocol::packet_decoder::decode;
use acc_protocol::serializer::{encode_get_files, encode_ping, encode_save_file};
use acc_protocol::write_resume::*;

struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }
    fn bytes(&mut self, n: usize) -> Vec<u8> {
        (0..n).map(|_| self.next() as u8).collect()
    }
}

fn hammer(p: &[u8]) {
    let _ = try_parse_response_header(p);
    let _ = try_parse_request_header(p);
    let _ = try_parse_pong_response(p);
    let _ = parse_pong_response(p);
    let _ = parse_get_version_response(p);
    let _ = parse_motor_state_response(p);
    let _ = parse_get_motors_response(p);
    let _ = parse_get_files_response(p);
    let _ = parse_get_file_response(p);
    let _ = parse_save_file_response(p);
    let _ = parse_verify_file_response(p);
    let _ = parse_read_file_chunk_response(p);
    let _ = parse_file_crc32_response(p);
    let _ = parse_write_file_begin_response(p);
    let _ = parse_write_file_chunk_response(p);
    let _ = parse_write_file_commit_response(p);
    let _ = parse_write_file_resume_response(p);
    let _ = parse_write_file_resume_request(p);
    let _ = parse_set_operate_time_response(p);
    let _ = parse_move_response(p);
    let _ = parse_motion_ctrl_response(p);
    let _ = parse_error_response(p);
    let _ = decode(p);
}

#[test]
fn random_bytes_never_panic_any_decoder() {
    let mut rng = Rng(0xACC0_1001);
    for _ in 0..20_000 {
        let n = (rng.next() % 300) as usize;
        hammer(&rng.bytes(n));
    }
}

/// Valid requests, truncated at every length and with one byte flipped.
#[test]
fn truncated_and_bit_flipped_frames_never_panic() {
    let mut rng = Rng(0xACC0_1002);
    let content: String = (0..200)
        .map(|i| char::from(b'a' + (i % 26) as u8))
        .collect();
    let seeds = [
        encode_ping(0, 1),
        encode_get_files(0, 1),
        encode_save_file(0, 1, "Media/MT_1.CSV", &content),
        encode_write_file_resume(
            0,
            1,
            "Motion/a.bin",
            FileIdentity { total_size: 9, crc32: 7 },
            WriteResumeAction::Resume { resume_offset: 4, prefix_crc32: 5 },
        ),
    ];
    for frame in &seeds {
        for cut in 0..=frame.len() {
            hammer(&frame[..cut]);
            hammer(&frame[cut..]);
        }
        for _ in 0..500 {
            let mut f = frame.clone();
            let i = (rng.next() as usize) % f.len();
            f[i] ^= 1 << (rng.next() % 8);
            hammer(&f);
        }
    }
}
