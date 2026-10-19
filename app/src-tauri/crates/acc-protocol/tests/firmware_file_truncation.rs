//! Port of `AnimatronicsControlCenter.Tests/FirmwareFileTruncationTests.cs`.
//!
//! The ViewModel/XAML source-scanning tests in that class are not ported: they assert on C#
//! source text of `DeviceDetailViewModel`/`DeviceDetailPage.xaml`, which has no counterpart here.
//! The behaviour they guard (save blocked whenever content is truncated or unreadable) belongs to
//! the Tauri command + React layer and is tracked for Phase 6 in `docs/migration-status.md`.

use acc_protocol::deserializer;
use acc_protocol::firmware;
use acc_protocol::proto::{
    APP_CONTENT_MAX_LEN, APP_PATH_MAX_LEN, DEVICE_FRAME_MAX_BYTES, MAX_CONTENT_UTF8_BYTES,
    MAX_PATH_UTF8_BYTES, REQUEST_HEADER_SIZE, RESPONSE_HEADER_SIZE,
};

fn build_get_file_payload(path: &str, content: &[u8]) -> Vec<u8> {
    let path_bytes = path.as_bytes();
    let mut payload = Vec::with_capacity(2 + path_bytes.len() + 2 + content.len());
    payload.extend_from_slice(&(path_bytes.len() as u16).to_le_bytes());
    payload.extend_from_slice(path_bytes);
    payload.extend_from_slice(&(content.len() as u16).to_le_bytes());
    payload.extend_from_slice(content);
    payload
}

// ── 절단 판정 ─────────────────────────────────────────────────────────

#[test]
fn inspect_when_received_bytes_fall_short_of_device_size_reports_truncation() {
    let result = firmware::inspect_truncation(1024, 511);

    assert!(result.is_truncated);
    assert_eq!(1024, result.device_file_size);
    assert_eq!(511, result.received_bytes);
    assert_ne!("", result.warning_message);
}

#[test]
fn inspect_when_received_bytes_match_device_size_reports_intact() {
    let result = firmware::inspect_truncation(511, 511);

    assert!(!result.is_truncated);
    assert_eq!("", result.warning_message);
}

#[test]
fn inspect_when_device_size_is_unknown_reports_intact() {
    // size==0 은 "빈 파일"과 "크기 미보고"를 구분할 수 없으므로 판정하지 않는다.
    for (device_file_size, received_bytes) in [(0i64, 0i64), (0, 120), (-1, 120)] {
        let result = firmware::inspect_truncation(device_file_size, received_bytes);
        assert!(
            !result.is_truncated,
            "size={device_file_size} received={received_bytes}"
        );
    }
}

#[test]
fn inspect_when_received_exceeds_device_size_reports_intact() {
    let result = firmware::inspect_truncation(100, 120);

    assert!(!result.is_truncated);
}

#[test]
fn inspect_warning_states_observed_sizes_only() {
    let result = firmware::inspect_truncation(1024, 511);

    assert!(result.warning_message.contains("1024"));
    assert!(result.warning_message.contains("511"));

    // 앱 쪽 한계 상수를 인용하면 안 된다. 펌웨어보다 앱이 먼저 업데이트된 상태에서는 그 값이
    // 눈앞의 장치가 자른 지점과 달라서, 막아놓고 "한계에 못 미치는데요" 라고 말하는
    // 자기모순 메시지가 된다.
    assert!(
        !result
            .warning_message
            .contains(&MAX_CONTENT_UTF8_BYTES.to_string()),
        "경고 메시지는 관측값만 말해야 하고 앱 쪽 한계 상수를 인용하면 안 된다."
    );
}

#[test]
fn inspect_warning_stays_truthful_when_app_limit_exceeds_device_behaviour() {
    // 앱만 2048 로 올라가고 장치는 아직 512 펌웨어인 전환 구간.
    // 파일(1120B)은 앱 한계(2047B)보다 작지만 장치는 511B 에서 잘랐다.
    let result = firmware::inspect_truncation(1120, 511);

    assert!(result.is_truncated);
    const {
        assert!(
            1120 < MAX_CONTENT_UTF8_BYTES,
            "이 테스트의 전제: 파일이 앱 한계보다 작아야 모순 상황이 성립한다."
        );
    }
    assert!(result.warning_message.contains("1120"));
    assert!(result.warning_message.contains("511"));
}

// ── 와이어 content 길이 파싱 ──────────────────────────────────────────

#[test]
fn parse_get_file_response_reports_wire_content_length() {
    let content = b"AC2,1.1,CW,8000\r\n";
    let payload = build_get_file_payload("Setting/MT_ST.TXT", content);

    let response = deserializer::parse_get_file_response(&payload);

    assert_eq!("Setting/MT_ST.TXT", response.path);
    assert_eq!("AC2,1.1,CW,8000\r\n", response.content);
    assert_eq!(content.len(), response.content_byte_length);
}

#[test]
fn parse_get_file_response_reports_wire_length_when_truncation_splits_multi_byte_character() {
    // 장치가 3바이트 한글 문자 중간에서 잘라 보낸 경우.
    let full = "가나다".as_bytes(); // 9 bytes
    let cut = &full[..7]; // 3번째 글자가 1바이트만 도착
    let payload = build_get_file_payload("Setting/MT_ST.TXT", cut);

    let response = deserializer::parse_get_file_response(&payload);

    assert_eq!(
        7, response.content_byte_length,
        "와이어에 실린 바이트 수를 그대로 보고해야 한다."
    );
    assert_ne!(
        7,
        response.content.len(),
        "재인코딩 길이는 U+FFFD 때문에 커진다 — 절단 판정에 쓰면 안 된다."
    );
}

#[test]
fn truncation_check_with_wire_length_detects_multi_byte_split_that_reencoding_would_miss() {
    let full = "가나다".as_bytes(); // 장치 파일 크기 9바이트
    let cut = &full[..7];
    let payload = build_get_file_payload("Setting/MT_ST.TXT", cut);

    let response = deserializer::parse_get_file_response(&payload);

    assert!(
        firmware::inspect_truncation(full.len() as i64, response.content_byte_length as i64)
            .is_truncated,
        "와이어 길이로는 절단을 잡아야 한다."
    );
    assert!(
        !firmware::inspect_truncation(full.len() as i64, response.content.len() as i64)
            .is_truncated,
        "재인코딩 길이로는 절단을 놓친다 — 이 회귀를 막기 위한 대조군."
    );
}

#[test]
fn parse_get_file_response_reports_zero_length_when_payload_is_incomplete() {
    let payload = build_get_file_payload("Setting/MT_ST.TXT", b"ABCDEF");
    let cropped = &payload[..payload.len() - 3]; // 선언된 content_len 보다 실제 바이트가 모자람

    let response = deserializer::parse_get_file_response(cropped);

    assert_eq!(0, response.content_byte_length);
}

#[test]
fn parse_get_file_response_matches_frame_capped_at_firmware_limit() {
    let content = "A".repeat(MAX_CONTENT_UTF8_BYTES);
    let payload = build_get_file_payload("Setting/MT_ST.TXT", content.as_bytes());

    let response = deserializer::parse_get_file_response(&payload);

    assert_eq!(MAX_CONTENT_UTF8_BYTES, response.content_byte_length);
    assert!(
        firmware::inspect_truncation(
            MAX_CONTENT_UTF8_BYTES as i64 + 1,
            response.content_byte_length as i64
        )
        .is_truncated,
        "한계까지 가득 찬 응답은 파일이 그보다 크면 여전히 절단이다."
    );
}

#[test]
fn parse_get_file_response_matches_observed_truncated_device_frame() {
    // 2026-09-23 실측: 장치가 Setting/MT_ST.TXT 를 511바이트(구 APP_CONTENT_MAX_LEN 512 - NUL)로
    // 잘라 보냈고 status 는 OK 였다. 버퍼를 키운 뒤에도 같은 형태의 프레임을 읽어낼 수 있어야 한다.
    let content = "A".repeat(511);
    let payload = build_get_file_payload("Setting/MT_ST.TXT", content.as_bytes());

    let response = deserializer::parse_get_file_response(&payload);

    assert_eq!("Setting/MT_ST.TXT", response.path);
    assert_eq!(511, response.content_byte_length);
    assert!(firmware::inspect_truncation(1120, 511).is_truncated);
}

#[test]
fn firmware_content_limit_leaves_room_within_device_frame_ceiling() {
    // 최악 경로 길이로 꽉 채운 GET_FILE 응답이 펌웨어의 4096 프레임 한계를 넘으면 안 된다.
    // APP_CONTENT_MAX_LEN 을 더 올릴 때 이 테스트가 먼저 막는다.
    let frame_limit = DEVICE_FRAME_MAX_BYTES;
    let worst_case_response =
        RESPONSE_HEADER_SIZE + 2 + MAX_PATH_UTF8_BYTES + 2 + MAX_CONTENT_UTF8_BYTES;
    let worst_case_request =
        REQUEST_HEADER_SIZE + 2 + MAX_PATH_UTF8_BYTES + 2 + MAX_CONTENT_UTF8_BYTES;

    assert!(
        worst_case_response <= frame_limit,
        "GET_FILE 응답 최악값 {worst_case_response}B 가 프레임 한계 {frame_limit}B 를 넘습니다."
    );
    assert!(
        worst_case_request <= frame_limit,
        "SAVE_FILE 요청 최악값 {worst_case_request}B 가 프레임 한계 {frame_limit}B 를 넘습니다."
    );
}

#[test]
fn firmware_content_limit_matches_firmware_buffer_contract() {
    // 펌웨어의 APP_CONTENT_MAX_LEN 과 같은 값이어야 한다. 한쪽만 바뀌면 저장이 조용히
    // 거부되거나 잘린다.
    assert_eq!(2048, APP_CONTENT_MAX_LEN);
    assert_eq!(2047, MAX_CONTENT_UTF8_BYTES);
    assert_eq!(128, APP_PATH_MAX_LEN);
    assert_eq!(127, MAX_PATH_UTF8_BYTES);
}
