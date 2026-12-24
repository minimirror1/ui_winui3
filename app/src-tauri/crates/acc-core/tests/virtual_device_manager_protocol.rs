//! Port of `AnimatronicsControlCenter.Tests/VirtualDeviceManagerProtocolTests.cs`, plus the
//! handlers that suite never reaches.
//!
//! The three `SaveFileResponseProjection.Evaluate` cases that share the MSTest class live in
//! `acc-protocol`'s `tests/save_file_response_projection.rs` — the projection ported there.

use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;

use acc_core::VirtualDeviceManager;
use acc_protocol::deserializer::{
    parse_error_response, parse_get_file_response, parse_get_files_response,
    parse_get_motors_response, parse_motor_state_response, parse_save_file_response,
    parse_verify_file_response, try_parse_pong_response, try_parse_response_header,
};
use acc_protocol::serializer;
use acc_protocol::{
    BinaryCommand, BinaryErrorCode, BinaryMotionAction, BinaryPingState, BinaryPowerAction,
    PongStatus, PowerStatus, ResponseStatus, BROADCAST_ID, RESPONSE_HEADER_SIZE,
};

const DEVICE: u8 = 2;

/// A manager whose clock the test can move, mirroring the C# captured-local `nowProvider`.
fn manager_at(unix_seconds: i64) -> (VirtualDeviceManager, Arc<AtomicI64>) {
    let clock = Arc::new(AtomicI64::new(unix_seconds));
    let handle = Arc::clone(&clock);
    let manager = VirtualDeviceManager::with_clock(Box::new(move || clock.load(Ordering::Relaxed)));
    (manager, handle)
}

/// Asserts the response is an OK answer to `command` and returns its payload.
fn ok_payload(response: Option<Vec<u8>>, command: BinaryCommand) -> Vec<u8> {
    let frame = response.expect("device answered");
    let header = try_parse_response_header(&frame).expect("response header");
    assert_eq!(Some(command), header.command());
    assert_eq!(Some(ResponseStatus::Ok), header.status());
    assert_eq!(
        usize::from(header.payload_len),
        frame.len() - RESPONSE_HEADER_SIZE
    );
    frame[RESPONSE_HEADER_SIZE..].to_vec()
}

/// Asserts the response is an error answer echoing `command` and returns `(code, message)`.
///
fn error_payload(response: Option<Vec<u8>>, command: u8) -> (u8, String) {
    let frame = response.expect("device answered");
    let header = try_parse_response_header(&frame).expect("response header");
    assert_eq!(command, header.cmd);
    assert_eq!(Some(ResponseStatus::Error), header.status());
    parse_error_response(&frame[RESPONSE_HEADER_SIZE..])
}

fn ping(manager: &mut VirtualDeviceManager, device: u8) -> PongStatus {
    let payload = ok_payload(
        manager.process_binary_command(&serializer::encode_ping(0, device)),
        BinaryCommand::Pong,
    );
    try_parse_pong_response(&payload).expect("pong payload")
}

// ── PING / PONG ──────────────────────────────────────────────────────

#[test]
fn device_one_ping_toggles_server_test_state_every_ten_seconds() {
    // 2026-05-11T10:00:00+09:00, the instant the C# test parses.
    let (mut manager, clock) = manager_at(1_778_461_200);

    let initial = ping(&mut manager, 1);
    clock.fetch_add(10, Ordering::Relaxed);
    let toggled = ping(&mut manager, 1);

    assert_eq!(Some(BinaryPingState::Playing), initial.ping_state());
    assert_eq!(PowerStatus::On, initial.power_status);
    assert_eq!(Some(BinaryPingState::Stopped), toggled.ping_state());
    assert_eq!(PowerStatus::Off, toggled.power_status);
}

#[test]
fn device_two_ping_keeps_default_stopped_off_state() {
    let (mut manager, _clock) = manager_at(1_778_461_200);

    let status = ping(&mut manager, DEVICE);

    assert_eq!(Some(BinaryPingState::Stopped), status.ping_state());
    assert_eq!(PowerStatus::Off, status.power_status);
    assert!(!status.has_error);
}

#[test]
fn ping_returns_pong_with_power_and_error_status_bytes() {
    let mut manager = VirtualDeviceManager::new();

    let payload = ok_payload(
        manager.process_binary_command(&serializer::encode_ping(0, DEVICE)),
        BinaryCommand::Pong,
    );

    assert_eq!(12, payload.len());
}

#[test]
fn device_one_state_is_recomputed_and_never_served_from_the_stored_status() {
    // POWER_CTRL writes device 1's status, but `GetPingStatus` recomputes it from the clock,
    // so the write is dead. Pinned because the dashboard's "server test" device depends on it.
    let (mut manager, _clock) = manager_at(1_778_461_200);

    manager.process_binary_command(&serializer::encode_power_ctrl(0, 1, BinaryPowerAction::Off));
    let status = ping(&mut manager, 1);

    assert_eq!(PowerStatus::On, status.power_status);
}

// ── 프레임 수용 범위 ──────────────────────────────────────────────────

#[test]
fn broadcast_requests_are_answered_with_silence() {
    let mut manager = VirtualDeviceManager::new();

    assert!(manager
        .process_binary_command(&serializer::encode_ping(0, BROADCAST_ID))
        .is_none());
}

#[test]
fn frames_shorter_than_a_request_header_are_ignored() {
    let mut manager = VirtualDeviceManager::new();

    assert!(manager.process_binary_command(&[0, 2, 0x01, 0]).is_none());
}

#[test]
fn a_command_the_fixture_does_not_implement_is_refused_as_unsupported() {
    let mut manager = VirtualDeviceManager::new();

    // An undefined byte, and an opcode the protocol defines but this fixture lacks.
    for cmd in [
        0x7F,
        BinaryCommand::GetVersion.as_u8(),
        BinaryCommand::Reboot.as_u8(),
    ] {
        let frame = manager
            .process_binary_command(&[0, DEVICE, cmd, 0, 0])
            .expect("a refusal is an answer");
        assert_eq!(vec![DEVICE, 0, 0xFD, 0x01, 0x01, 0x00, cmd], frame);
    }
}

#[test]
fn a_declared_payload_longer_than_the_frame_is_clamped_not_rejected() {
    let mut manager = VirtualDeviceManager::new();
    // MOTION_CTRL claiming five payload bytes but carrying one: the action still applies.
    let request = [
        0,
        DEVICE,
        BinaryCommand::MotionCtrl.as_u8(),
        5,
        0,
        BinaryMotionAction::Play.as_u8(),
    ];

    ok_payload(
        manager.process_binary_command(&request),
        BinaryCommand::MotionCtrl,
    );

    assert_eq!(
        Some(BinaryPingState::Playing),
        ping(&mut manager, DEVICE).ping_state()
    );
}

// ── MOTION_CTRL / POWER_CTRL / ERROR_CLEAR ───────────────────────────

#[test]
fn motion_ctrl_play_seek_and_stop_move_the_reported_position() {
    let mut manager = VirtualDeviceManager::new();

    manager.process_binary_command(&serializer::encode_motion_ctrl(
        0,
        DEVICE,
        BinaryMotionAction::Play,
        None,
    ));
    manager.process_binary_command(&serializer::encode_motion_ctrl(
        0,
        DEVICE,
        BinaryMotionAction::Seek,
        Some(2.5),
    ));
    let seeked = ping(&mut manager, DEVICE);

    manager.process_binary_command(&serializer::encode_motion_ctrl(
        0,
        DEVICE,
        BinaryMotionAction::Stop,
        None,
    ));
    let stopped = ping(&mut manager, DEVICE);

    assert_eq!(Some(BinaryPingState::Playing), seeked.ping_state());
    assert_eq!(2500, seeked.current_ms);
    assert_eq!(Some(BinaryPingState::Stopped), stopped.ping_state());
    assert_eq!(0, stopped.current_ms);
}

#[test]
fn motion_ctrl_pause_stops_without_rewinding() {
    let mut manager = VirtualDeviceManager::new();

    manager.process_binary_command(&serializer::encode_motion_ctrl(
        0,
        DEVICE,
        BinaryMotionAction::Seek,
        Some(4.0),
    ));
    manager.process_binary_command(&serializer::encode_motion_ctrl(
        0,
        DEVICE,
        BinaryMotionAction::Pause,
        None,
    ));
    let status = ping(&mut manager, DEVICE);

    assert_eq!(Some(BinaryPingState::Stopped), status.ping_state());
    assert_eq!(4000, status.current_ms);
}

#[test]
fn motion_ctrl_without_a_payload_is_an_invalid_param() {
    let mut manager = VirtualDeviceManager::new();

    let (code, message) = error_payload(
        manager.process_binary_command(&[0, DEVICE, BinaryCommand::MotionCtrl.as_u8(), 0, 0]),
        BinaryCommand::MotionCtrl.as_u8(),
    );

    assert_eq!(BinaryErrorCode::InvalidParam.as_u8(), code);
    assert_eq!("MOTION_CTRL: payload too short", message);
}

#[test]
fn power_ctrl_on_updates_pong_power_status() {
    let mut manager = VirtualDeviceManager::new();

    let payload = ok_payload(
        manager.process_binary_command(&serializer::encode_power_ctrl(
            0,
            DEVICE,
            BinaryPowerAction::On,
        )),
        BinaryCommand::PowerCtrl,
    );
    let status = ping(&mut manager, DEVICE);

    assert_eq!(vec![BinaryPowerAction::On.as_u8(), 0x01], payload);
    assert_eq!(PowerStatus::On, status.power_status);
}

#[test]
fn power_ctrl_reboot_leaves_the_device_on() {
    let mut manager = VirtualDeviceManager::new();

    let payload = ok_payload(
        manager.process_binary_command(&serializer::encode_power_ctrl(
            0,
            DEVICE,
            BinaryPowerAction::Reboot,
        )),
        BinaryCommand::PowerCtrl,
    );
    let status = ping(&mut manager, DEVICE);

    assert_eq!(vec![BinaryPowerAction::Reboot.as_u8(), 0x01], payload);
    assert_eq!(PowerStatus::On, status.power_status);
}

#[test]
fn power_ctrl_off_stops_the_motion_and_drops_the_rail() {
    let mut manager = VirtualDeviceManager::new();

    manager.process_binary_command(&serializer::encode_motion_ctrl(
        0,
        DEVICE,
        BinaryMotionAction::Seek,
        Some(3.0),
    ));
    manager.process_binary_command(&serializer::encode_power_ctrl(
        0,
        DEVICE,
        BinaryPowerAction::Off,
    ));
    let status = ping(&mut manager, DEVICE);

    assert_eq!(Some(BinaryPingState::Stopped), status.ping_state());
    assert_eq!(0, status.current_ms);
    assert_eq!(PowerStatus::Off, status.power_status);
}

#[test]
fn power_ctrl_rejects_an_undefined_action() {
    let mut manager = VirtualDeviceManager::new();

    let (code, message) = error_payload(
        manager.process_binary_command(&[0, DEVICE, BinaryCommand::PowerCtrl.as_u8(), 1, 0, 0x09]),
        BinaryCommand::PowerCtrl.as_u8(),
    );

    assert_eq!(BinaryErrorCode::InvalidParam.as_u8(), code);
    assert_eq!("POWER_CTRL: invalid action 0x09", message);
}

#[test]
fn error_clear_returns_an_empty_accepted_response() {
    let mut manager = VirtualDeviceManager::new();

    let payload = ok_payload(
        manager.process_binary_command(&serializer::encode_error_clear(0, DEVICE)),
        BinaryCommand::ErrorClear,
    );
    let status = ping(&mut manager, DEVICE);

    assert!(payload.is_empty());
    assert!(!status.has_error);
}

// ── 모터 ─────────────────────────────────────────────────────────────

#[test]
fn get_motors_reports_the_three_seed_motors() {
    let mut manager = VirtualDeviceManager::new();

    let payload = ok_payload(
        manager.process_binary_command(&serializer::encode_get_motors(0, DEVICE)),
        BinaryCommand::GetMotors,
    );
    let motors = parse_get_motors_response(&payload);

    assert_eq!(3, motors.len());
    assert_eq!(Some("RC".to_owned()), motors[0].motor_type);
    assert_eq!(Some(2048.0), motors[0].position);
    assert_eq!(Some(0.5), motors[0].velocity);
    assert_eq!(Some("Error".to_owned()), motors[1].status);
    // Signed angle bounds survive the ×10 fixed-point round trip.
    assert_eq!(Some(-90.0), motors[2].min_angle);
    assert_eq!(Some(4095.0), motors[2].max_raw);
}

#[test]
fn move_updates_the_position_get_motors_reports() {
    let mut manager = VirtualDeviceManager::new();

    let moved = ok_payload(
        manager.process_binary_command(&serializer::encode_move(0, DEVICE, 1, 1234.0)),
        BinaryCommand::Move,
    );
    let payload = ok_payload(
        manager.process_binary_command(&serializer::encode_get_motors(0, DEVICE)),
        BinaryCommand::GetMotors,
    );

    assert_eq!(vec![DEVICE, 1], moved);
    assert_eq!(
        Some(1234.0),
        parse_get_motors_response(&payload)[0].position
    );
}

#[test]
fn move_to_an_unknown_motor_is_accepted_and_ignored() {
    let mut manager = VirtualDeviceManager::new();

    let payload = ok_payload(
        manager.process_binary_command(&serializer::encode_move(0, DEVICE, 99, 10.0)),
        BinaryCommand::Move,
    );

    assert_eq!(vec![DEVICE, 99], payload);
}

#[test]
fn move_without_a_position_is_an_invalid_param() {
    let mut manager = VirtualDeviceManager::new();

    let (code, message) = error_payload(
        manager.process_binary_command(&[0, DEVICE, BinaryCommand::Move.as_u8(), 1, 0, 1]),
        BinaryCommand::Move.as_u8(),
    );

    assert_eq!(BinaryErrorCode::InvalidParam.as_u8(), code);
    assert_eq!("MOVE: payload too short", message);
}

#[test]
fn get_motor_state_alternates_between_a_partial_and_a_full_report() {
    let mut manager = VirtualDeviceManager::new();

    let first = parse_motor_state_response(&ok_payload(
        manager.process_binary_command(&serializer::encode_get_motor_state(0, DEVICE)),
        BinaryCommand::GetMotorState,
    ));
    let second = parse_motor_state_response(&ok_payload(
        manager.process_binary_command(&serializer::encode_get_motor_state(0, DEVICE)),
        BinaryCommand::GetMotorState,
    ));

    // Tick 1 reports motors 1 and 3 only; tick 2 reports all three. The host-side merge has
    // to survive both, which is the whole reason the simulation does this.
    assert_eq!(vec![1, 3], first.iter().map(|m| m.id).collect::<Vec<_>>());
    assert_eq!(
        vec![1, 2, 3],
        second.iter().map(|m| m.id).collect::<Vec<_>>()
    );
    // Tick 1 adds 1×32, tick 2 adds 2×32, from the 2048 seed.
    assert_eq!(Some(2048.0 + 32.0 + 64.0), second[0].position);
}

#[test]
fn get_motor_state_wraps_a_motor_back_to_its_minimum_raw() {
    let mut manager = VirtualDeviceManager::new();
    // Motor 1's max_raw is 3072; park it one step below so the next tick overshoots.
    manager.process_binary_command(&serializer::encode_move(0, DEVICE, 1, 3060.0));

    let report = parse_motor_state_response(&ok_payload(
        manager.process_binary_command(&serializer::encode_get_motor_state(0, DEVICE)),
        BinaryCommand::GetMotorState,
    ));

    assert_eq!(Some(0.0), report[0].position);
}

// ── 파일 ─────────────────────────────────────────────────────────────

#[test]
fn get_files_lists_each_directory_before_its_children() {
    let mut manager = VirtualDeviceManager::new();

    let payload = ok_payload(
        manager.process_binary_command(&serializer::encode_get_files(0, DEVICE)),
        BinaryCommand::GetFiles,
    );
    let entries = parse_get_files_response(&payload);

    assert_eq!(-1, entries[0].parent_index);
    assert!(entries[0].is_directory);
    assert_eq!("Error", entries[0].name);
    assert_eq!("Error/err_lv.ini", entries[1].path);
    assert_eq!(0, entries[1].parent_index);
    assert_eq!(20, entries[1].size);

    // Every non-root entry points at a directory that was already listed.
    for (index, entry) in entries.iter().enumerate() {
        if entry.parent_index < 0 {
            continue;
        }
        let parent = usize::try_from(entry.parent_index).expect("non-negative");
        assert!(parent < index, "{} precedes its parent", entry.path);
        assert!(entries[parent].is_directory);
    }

    // `Midi/motor` and `Midi/page` are nested two deep.
    let nested = entries
        .iter()
        .find(|entry| entry.path == "Midi/motor/placeholder.txt")
        .expect("nested file listed");
    assert_eq!("placeholder.txt", nested.name);
    assert!(entries[usize::try_from(nested.parent_index).expect("non-negative")].is_directory);
}

#[test]
fn each_device_gets_its_own_file_system_stamped_with_its_id() {
    let mut manager = VirtualDeviceManager::new();

    let four = parse_get_file_response(&ok_payload(
        manager.process_binary_command(&serializer::encode_get_file(0, 4, "Setting/DI_ID.TXT")),
        BinaryCommand::GetFile,
    ));
    let five = parse_get_file_response(&ok_payload(
        manager.process_binary_command(&serializer::encode_get_file(0, 5, "Setting/DI_ID.TXT")),
        BinaryCommand::GetFile,
    ));

    assert_eq!("DeviceID=4", four.content);
    assert_eq!("DeviceID=5", five.content);
}

#[test]
fn get_file_reports_file_not_found_for_an_unknown_path() {
    let mut manager = VirtualDeviceManager::new();

    let (code, message) = error_payload(
        manager.process_binary_command(&serializer::encode_get_file(0, DEVICE, "Nope/MISSING.TXT")),
        BinaryCommand::GetFile.as_u8(),
    );

    assert_eq!(BinaryErrorCode::FileNotFound.as_u8(), code);
    assert_eq!("File not found", message);
}

#[test]
fn save_response_returns_the_path_confirmation_payload() {
    let mut manager = VirtualDeviceManager::new();

    let payload = ok_payload(
        manager.process_binary_command(&serializer::encode_save_file(
            0,
            1,
            "Setting/MT_RP.TXT",
            "Value=2222",
        )),
        BinaryCommand::SaveFile,
    );

    assert_eq!("Setting/MT_RP.TXT", parse_save_file_response(&payload));
}

#[test]
fn a_saved_file_is_read_back_and_a_new_path_is_added_to_the_listing() {
    let mut manager = VirtualDeviceManager::new();

    manager.process_binary_command(&serializer::encode_save_file(
        0,
        DEVICE,
        "Setting/NEW.TXT",
        "Value=1",
    ));
    let read_back = parse_get_file_response(&ok_payload(
        manager.process_binary_command(&serializer::encode_get_file(0, DEVICE, "Setting/NEW.TXT")),
        BinaryCommand::GetFile,
    ));
    let entries = parse_get_files_response(&ok_payload(
        manager.process_binary_command(&serializer::encode_get_files(0, DEVICE)),
        BinaryCommand::GetFiles,
    ));

    assert_eq!("Value=1", read_back.content);
    assert!(entries.iter().any(|entry| entry.path == "Setting/NEW.TXT"));
}

#[test]
fn save_file_rejects_a_truncated_payload() {
    let mut manager = VirtualDeviceManager::new();
    // path_len claims four bytes but no content length follows.
    let request = [
        0,
        DEVICE,
        BinaryCommand::SaveFile.as_u8(),
        6,
        0,
        4,
        0,
        b'a',
        b'/',
        b'b',
        b'c',
    ];

    let (code, message) = error_payload(
        manager.process_binary_command(&request),
        BinaryCommand::SaveFile.as_u8(),
    );

    assert_eq!(BinaryErrorCode::InvalidParam.as_u8(), code);
    assert_eq!("SAVE_FILE: invalid payload", message);
}

#[test]
fn verify_file_ignores_line_ending_differences() {
    let mut manager = VirtualDeviceManager::new();
    manager.process_binary_command(&serializer::encode_save_file(
        0,
        DEVICE,
        "Setting/CRLF.TXT",
        "a\nb\nc",
    ));

    let matching = ok_payload(
        manager.process_binary_command(&serializer::encode_verify_file(
            0,
            DEVICE,
            "Setting/CRLF.TXT",
            "a\r\nb\rc",
        )),
        BinaryCommand::VerifyFile,
    );
    let differing = ok_payload(
        manager.process_binary_command(&serializer::encode_verify_file(
            0,
            DEVICE,
            "Setting/CRLF.TXT",
            "a\nb\nd",
        )),
        BinaryCommand::VerifyFile,
    );

    assert!(parse_verify_file_response(&matching));
    assert!(!parse_verify_file_response(&differing));
}

#[test]
fn verify_file_reports_file_not_found_for_an_unknown_path() {
    let mut manager = VirtualDeviceManager::new();

    let (code, _) = error_payload(
        manager.process_binary_command(&serializer::encode_verify_file(
            0,
            DEVICE,
            "Nope/MISSING.TXT",
            "",
        )),
        BinaryCommand::VerifyFile.as_u8(),
    );

    assert_eq!(BinaryErrorCode::FileNotFound.as_u8(), code);
}
