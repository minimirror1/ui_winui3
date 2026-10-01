//! **안전 로직 — 회귀 금지.** `FirmwareFileTruncationTests` 가 C# 소스 텍스트를 훑어서 지키던
//! 세 가지("잘림 차단 / 읽기 실패 차단 / 선택 변경 경합 방지")를 실제 동작으로 고정한다.
//!
//! 잘림 판정 자체는 `firmware_file_truncation.rs` 가, VERIFY_FILE 응답 투영은
//! `verify_file_protocol.rs` 가 맡는다. 여기서는 GET_FILE 응답 → "저장 가능/차단" 판정과,
//! 그 판정을 UI 가 우회할 수 없게 만드는 [`FileSaveGuard`] 를 본다.
//!
//! 경합 방지의 프런트엔드 절반(응답이 늦게 도착했을 때 새로 고른 파일을 덮어쓰지 않는지)은
//! `src/stores/deviceDetailStore.test.ts` 가 본다. 백엔드 절반은 여기 — 토큰이 (장치, 경로)
//! 단위라서 A 를 읽고 받은 토큰으로는 B 를 저장할 수 없다.

use acc_protocol::deserializer;
use acc_protocol::firmware::{self, FileSaveGuard};
use acc_protocol::proto::{BinaryCommand, BinaryErrorCode, ResponseStatus, RESPONSE_HEADER_SIZE};

const PATH: &str = "Setting/MT_ST.TXT";

fn build_get_file_payload(path: &str, content: &[u8]) -> Vec<u8> {
    let path_bytes = path.as_bytes();
    let mut payload = Vec::with_capacity(2 + path_bytes.len() + 2 + content.len());
    payload.extend_from_slice(&(path_bytes.len() as u16).to_le_bytes());
    payload.extend_from_slice(path_bytes);
    payload.extend_from_slice(&(content.len() as u16).to_le_bytes());
    payload.extend_from_slice(content);
    payload
}

fn build_response(cmd: BinaryCommand, status: ResponseStatus, payload: &[u8]) -> Vec<u8> {
    let length = (payload.len() as u16).to_le_bytes();
    let mut packet = Vec::with_capacity(RESPONSE_HEADER_SIZE + payload.len());
    packet.extend_from_slice(&[1, 0, cmd.as_u8(), status.as_u8(), length[0], length[1]]);
    packet.extend_from_slice(payload);
    packet
}

fn get_file_response(path: &str, content: &[u8]) -> Vec<u8> {
    build_response(
        BinaryCommand::GetFile,
        ResponseStatus::Ok,
        &build_get_file_payload(path, content),
    )
}

// ── GET_FILE 응답 판정 ────────────────────────────────────────────────

#[test]
fn get_file_allows_saving_when_the_whole_file_arrived() {
    let content = b"Value=1100\r\n";
    let packet = get_file_response(PATH, content);

    let result = firmware::evaluate_get_file_response(Some(&packet), PATH, content.len() as i64);

    assert!(result.success);
    assert_eq!("Value=1100\r\n", result.content);
    assert!(!result.is_truncated);
    assert!(!result.is_save_blocked);
    assert_eq!("", result.save_block_warning);
    assert_eq!(format!("Loaded file: {PATH}"), result.status_message);
    assert_eq!("", result.error_detail);
}

#[test]
fn get_file_blocks_saving_when_the_device_cut_the_content_short() {
    // 장치는 잘린 내용에도 BIN_STATUS_OK 를 붙여 보낸다.
    let packet = get_file_response(PATH, &vec![b'A'; 511]);

    let result = firmware::evaluate_get_file_response(Some(&packet), PATH, 1120);

    assert!(result.success, "응답 자체는 읽혔다.");
    assert!(result.is_truncated);
    assert!(
        result.is_save_blocked,
        "잘린 내용으로 저장하면 뒷부분이 사라진다."
    );
    assert!(result.save_block_warning.contains("1120"));
    assert!(result.save_block_warning.contains("511"));
    assert_eq!(511, result.received_bytes);
    assert_eq!(1120, result.device_file_size);
}

#[test]
fn get_file_still_shows_the_content_it_received_while_blocking_the_save() {
    // 사용자는 뭐가 왔는지 볼 수 있어야 한다 — 막는 것은 쓰기뿐이다.
    let packet = get_file_response(PATH, b"Value=11");

    let result = firmware::evaluate_get_file_response(Some(&packet), PATH, 1120);

    assert_eq!("Value=11", result.content);
    assert!(result.is_save_blocked);
}

#[test]
fn get_file_uses_the_wire_content_length_not_the_re_encoded_one() {
    // **대조군.** 멀티바이트 문자 중간에서 잘린 경우, 디코딩된 문자열을 다시 UTF-8 로 인코딩한
    // 길이는 U+FFFD 치환 때문에 늘어나 절단을 놓친다. 판정 입력이 와이어 `content_len` 에서
    // 재인코딩 길이로 바뀌면 이 테스트가 실패한다.
    let full = "가나다".as_bytes(); // 9바이트
    let cut = &full[..7]; // 세 번째 글자가 1바이트만 도착
    let packet = get_file_response(PATH, cut);

    let result = firmware::evaluate_get_file_response(Some(&packet), PATH, full.len() as i64);

    assert_eq!(7, result.received_bytes, "와이어 content_len 을 써야 한다.");
    assert!(result.is_truncated);
    assert!(result.is_save_blocked);

    let re_encoded = result.content.len() as i64;
    assert!(
        re_encoded >= full.len() as i64,
        "재인코딩 길이({re_encoded})는 원본 크기 이상이 되어 절단을 놓친다 — 이 전제가 \
         깨지면 대조군이 의미를 잃는다."
    );
}

#[test]
fn get_file_blocks_saving_when_there_was_no_response() {
    let result = firmware::evaluate_get_file_response(None, PATH, 1120);

    assert!(!result.success);
    assert!(
        result.is_save_blocked,
        "내용을 읽지 못했으면 장치의 원본이 무엇인지 알 수 없다."
    );
    assert_eq!(
        firmware::READ_FAILURE_SAVE_BLOCK_WARNING,
        result.save_block_warning
    );
    assert_eq!("", result.content, "이전 파일의 내용이 남아서는 안 된다.");
    assert_eq!("No response from device.", result.error_detail);
    assert_eq!(
        "Failed to load file content: No response from device.",
        result.status_message
    );
}

#[test]
fn get_file_blocks_saving_on_an_error_status() {
    let packet = build_response(
        BinaryCommand::GetFile,
        ResponseStatus::Error,
        &[BinaryErrorCode::FileNotFound.as_u8()],
    );

    let result = firmware::evaluate_get_file_response(Some(&packet), PATH, 1120);

    assert!(!result.success);
    assert!(result.is_save_blocked);
    assert_ne!("", result.error_detail);
}

#[test]
fn get_file_blocks_saving_when_the_frame_is_shorter_than_its_own_header_says() {
    let mut packet = get_file_response(PATH, b"Value=1100");
    packet.truncate(packet.len() - 4);

    let result = firmware::evaluate_get_file_response(Some(&packet), PATH, 1120);

    assert!(!result.success);
    assert!(result.is_save_blocked);
    assert_eq!("Incomplete response payload.", result.error_detail);
}

#[test]
fn get_file_does_not_judge_content_by_the_path_the_device_echoed() {
    // 상관 키와 장치 단위 게이트가 이미 응답을 묶어 준다. 경로 echo 를 내용 판정에 쓰면
    // 펌웨어가 경로를 정규화해 돌려주는 순간 정상 파일이 읽히지 않는다 (C# 과 같은 선택).
    let packet = get_file_response("setting/mt_st.txt", b"Value=1100\r\n");

    let result = firmware::evaluate_get_file_response(Some(&packet), PATH, 12);

    assert!(result.success);
    assert!(!result.is_save_blocked);
    assert_eq!("setting/mt_st.txt", result.path);
}

#[test]
fn get_file_leaves_an_unsized_listing_entry_unjudged() {
    // GET_FILES 가 크기를 0 으로 보고하면 "빈 파일" 과 구분할 수 없어 판정하지 않는다.
    let packet = get_file_response(PATH, b"Value=1100");

    let result = firmware::evaluate_get_file_response(Some(&packet), PATH, 0);

    assert!(!result.is_truncated);
    assert!(!result.is_save_blocked);
}

// ── 저장 허가 토큰 ────────────────────────────────────────────────────

#[test]
fn guard_authorizes_a_path_that_was_read_intact() {
    let mut guard = FileSaveGuard::new();
    let token = guard.issue(3, PATH);

    assert_eq!(Ok(()), guard.authorize(3, PATH, &token));
}

#[test]
fn guard_refuses_a_path_that_was_never_read() {
    let guard = FileSaveGuard::new();

    assert_eq!(
        Err(firmware::SAVE_NOT_AUTHORIZED.to_owned()),
        guard.authorize(3, PATH, "whatever")
    );
}

#[test]
fn guard_refuses_a_token_that_does_not_match() {
    let mut guard = FileSaveGuard::new();
    let token = guard.issue(3, PATH);

    assert!(guard.authorize(3, PATH, &format!("{token}x")).is_err());
    assert!(guard.authorize(3, PATH, "").is_err());
}

#[test]
fn guard_refuses_another_path_with_the_same_token() {
    // 경합 방지의 백엔드 절반: A 를 읽고 받은 토큰으로 B 를 저장할 수 없다. 프런트엔드가
    // 응답을 기다리는 동안 선택이 바뀐 것을 놓쳐도, 저장은 여기서 막힌다.
    let mut guard = FileSaveGuard::new();
    let token = guard.issue(3, "Setting/MT_RP.TXT");

    assert!(guard.authorize(3, "Setting/MT_ST.TXT", &token).is_err());
}

#[test]
fn guard_refuses_another_device_with_the_same_token() {
    let mut guard = FileSaveGuard::new();
    let token = guard.issue(3, PATH);

    assert!(guard.authorize(4, PATH, &token).is_err());
}

#[test]
fn guard_revokes_the_previous_token_when_a_re_read_comes_back_truncated() {
    // 한 번 온전히 읽은 뒤 다시 읽을 때 잘려서 온 상황. 예전 토큰이 살아 있으면 잘린 내용으로
    // 저장할 수 있게 된다.
    let mut guard = FileSaveGuard::new();
    let intact = guard.issue(3, PATH);

    guard.revoke(3, PATH);

    assert!(guard.authorize(3, PATH, &intact).is_err());
}

#[test]
fn guard_invalidates_the_old_token_when_the_same_path_is_read_again() {
    let mut guard = FileSaveGuard::new();
    let first = guard.issue(3, PATH);
    let second = guard.issue(3, PATH);

    assert_ne!(first, second);
    assert!(
        guard.authorize(3, PATH, &first).is_err(),
        "저장은 가장 최근에 읽어낸 내용을 근거로만 허가된다."
    );
    assert_eq!(Ok(()), guard.authorize(3, PATH, &second));
}

#[test]
fn guard_drops_every_token_for_a_device_when_its_listing_is_reloaded() {
    // 목록을 다시 받으면 파일 크기가 바뀌었을 수 있고, 그 크기가 절단 판정의 기준이다.
    let mut guard = FileSaveGuard::new();
    let device3 = guard.issue(3, PATH);
    let device4 = guard.issue(4, PATH);

    guard.revoke_device(3);

    assert!(guard.authorize(3, PATH, &device3).is_err());
    assert_eq!(
        Ok(()),
        guard.authorize(4, PATH, &device4),
        "다른 장치의 허가는 건드리지 않는다."
    );
}

#[test]
fn a_truncated_read_hands_out_no_token_for_the_guard_to_honour() {
    // 두 조각이 맞물리는 지점: `device_get_file` 은 `is_save_blocked` 인 응답에 토큰을 발급하지
    // 않고 기존 토큰을 무효화한다. 커맨드가 하는 그 순서를 여기서 재현한다.
    let packet = get_file_response(PATH, &vec![b'A'; 511]);
    let mut guard = FileSaveGuard::new();
    let stale = guard.issue(3, PATH);

    let result = firmware::evaluate_get_file_response(Some(&packet), PATH, 1120);
    if result.is_save_blocked {
        guard.revoke(3, PATH);
    } else {
        guard.issue(3, PATH);
    }

    assert!(guard.authorize(3, PATH, &stale).is_err());
}

// ── 모션 파일 요약 ────────────────────────────────────────────────────

#[test]
fn count_motion_data_files_counts_media_mt_csv_only() {
    let count = firmware::count_motion_data_files([
        "Media/MT_2.CSV",
        "Media/MT_ALL.CSV",
        "Media/OTHER.CSV",  // MT_ 로 시작하지 않음
        "Media/MT_2.TXT",   // .CSV 가 아님
        "Setting/MT_3.CSV", // Media/ 아래가 아님
        "",
        "   ",
    ]);

    assert_eq!(2, count);
}

#[test]
fn count_motion_data_files_ignores_case_and_backslashes() {
    let count = firmware::count_motion_data_files(["media\\mt_7.csv", "MEDIA/MT_8.Csv"]);

    assert_eq!(2, count);
}

#[test]
fn count_motion_data_files_matches_the_virtual_device_listing() {
    // 가상 장치의 기본 파일 목록에는 Media/MT_*.CSV 가 6개 있다 — 파일 정보 카드의
    // "데이터 포인트" 가 가상 모드에서 그 값을 보여야 한다.
    let paths = [
        "Media/MT_2.CSV",
        "Media/MT_3.CSV",
        "Media/MT_4.CSV",
        "Media/MT_5.CSV",
        "Media/MT_6.CSV",
        "Media/MT_ALL.CSV",
    ];

    assert_eq!(6, firmware::count_motion_data_files(paths));
}

#[test]
fn count_motion_data_files_skips_directory_entries_the_caller_filtered_out() {
    // 호출자가 `is_directory` 를 걸러서 넘기는 계약을 문서화한다 — "Media" 디렉터리 항목이
    // 들어와도 MT_*.CSV 가 아니므로 세어지지 않는다.
    let entries = [
        deserializer::FileEntry {
            is_directory: true,
            parent_index: -1,
            size: 0,
            name: "Media".to_owned(),
            path: "Media".to_owned(),
        },
        deserializer::FileEntry {
            is_directory: false,
            parent_index: 0,
            size: 24,
            name: "MT_2.CSV".to_owned(),
            path: "Media/MT_2.CSV".to_owned(),
        },
    ];

    let count = firmware::count_motion_data_files(
        entries
            .iter()
            .filter(|entry| !entry.is_directory)
            .map(|entry| entry.path.as_str()),
    );

    assert_eq!(1, count);
}
