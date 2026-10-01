//! Port of `AnimatronicsControlCenter.Tests/MotorStateTests.cs` and
//! `MotorStateMergerTests.cs`.

use acc_protocol::deserializer;
use acc_protocol::motors::{self, MotorState, MotorStatePatch};

fn motor_with_range() -> MotorState {
    MotorState {
        min_angle: 0.0,
        max_angle: 180.0,
        min_raw: 0.0,
        max_raw: 3072.0,
        ..MotorState::default()
    }
}

// ── raw ↔ 각도 변환 ───────────────────────────────────────────────────

#[test]
fn angle_position_maps_raw_position_into_configured_angle_range() {
    let motor = MotorState {
        position: 2048.0,
        ..motor_with_range()
    };

    assert!((motor.angle_position() - 120.0).abs() < 0.1);
}

#[test]
fn setting_angle_position_updates_raw_position_using_configured_ranges() {
    let mut motor = motor_with_range();

    motor.set_angle_position(120.0);

    assert!((motor.position - 2048.0).abs() < 0.1);
}

#[test]
fn position_display_shows_angle_and_raw_data_together() {
    let motor = MotorState {
        position: 2048.0,
        ..motor_with_range()
    };

    assert_eq!("120.0\u{00B0}(2048)", motor.position_display());
}

#[test]
fn angle_conversion_clamps_to_the_configured_bounds() {
    let mut motor = motor_with_range();

    assert!((motor.raw_to_angle(-500.0) - 0.0).abs() < 0.1);
    assert!((motor.raw_to_angle(9999.0) - 180.0).abs() < 0.1);

    motor.set_angle_position(-30.0);
    assert!((motor.position - 0.0).abs() < 0.1);

    motor.set_angle_position(400.0);
    assert!((motor.position - 3072.0).abs() < 0.1);
}

#[test]
fn angle_conversion_passes_values_through_without_a_usable_range() {
    let motor = MotorState {
        min_angle: 0.0,
        max_angle: 0.0,
        min_raw: 0.0,
        max_raw: 0.0,
        position: 1234.0,
        ..MotorState::default()
    };

    assert!((motor.angle_position() - 1234.0).abs() < 0.1);
    assert!((motor.angle_to_raw(55.0) - 55.0).abs() < 0.1);
}

#[test]
fn position_display_keeps_one_decimal_for_fractional_raw_values() {
    let motor = MotorState {
        position: 2048.5,
        ..motor_with_range()
    };

    assert_eq!("120.0\u{00B0}(2048.5)", motor.position_display());
}

#[test]
fn display_id_and_error_flag_follow_the_winui_shape() {
    let motor = MotorState {
        group_id: 1,
        sub_id: 4,
        status: "Overload".to_owned(),
        ..MotorState::default()
    };

    assert_eq!("1-4", motor.display_id());
    assert!(motor.is_error());
    assert!(!MotorState::default().is_error());
}

// ── 상태 병합 ─────────────────────────────────────────────────────────

#[test]
fn apply_preserves_motor_ranges_when_partial_state_only_updates_raw_position() {
    let mut motors = vec![MotorState {
        id: 1,
        position: 1024.0,
        ..motor_with_range()
    }];

    let patches = [MotorStatePatch {
        id: 1,
        position: Some(2048.0),
        ..MotorStatePatch::default()
    }];

    motors::apply_patches(&mut motors, &patches);

    assert!((motors[0].position - 2048.0).abs() < 0.1);
    assert!((motors[0].min_angle - 0.0).abs() < 0.1);
    assert!((motors[0].max_angle - 180.0).abs() < 0.1);
    assert!((motors[0].min_raw - 0.0).abs() < 0.1);
    assert!((motors[0].max_raw - 3072.0).abs() < 0.1);
}

#[test]
fn apply_appends_a_motor_that_was_not_in_the_collection() {
    let mut motors: Vec<MotorState> = Vec::new();

    motors::apply_patches(
        &mut motors,
        &[MotorStatePatch {
            id: 7,
            status: Some("Overload".to_owned()),
            ..MotorStatePatch::default()
        }],
    );

    assert_eq!(1, motors.len());
    assert_eq!(7, motors[0].id);
    assert_eq!("Overload", motors[0].status);
    // 나머지 필드는 WinUI 의 필드 초기값을 그대로 물려받는다.
    assert_eq!("Null", motors[0].motor_type);
    assert!((motors[0].max_angle - 180.0).abs() < 0.1);
}

#[test]
fn apply_does_not_reorder_or_duplicate_existing_motors() {
    let mut motors = vec![
        MotorState {
            id: 2,
            ..MotorState::default()
        },
        MotorState {
            id: 1,
            ..MotorState::default()
        },
    ];

    motors::apply_patches(
        &mut motors,
        &[
            MotorStatePatch {
                id: 1,
                position: Some(10.0),
                ..MotorStatePatch::default()
            },
            MotorStatePatch {
                id: 2,
                position: Some(20.0),
                ..MotorStatePatch::default()
            },
        ],
    );

    assert_eq!(2, motors.len());
    assert_eq!(2, motors[0].id);
    assert!((motors[0].position - 20.0).abs() < 0.1);
    assert_eq!(1, motors[1].id);
    assert!((motors[1].position - 10.0).abs() < 0.1);
}

#[test]
fn apply_merges_a_get_motor_state_response_onto_a_get_motors_snapshot() {
    // 실제 폴링 경로: GET_MOTORS 로 범위를 받고, 이후에는 6바이트 부분 응답만 흘러든다.
    let snapshot_payload = [
        0x01, //
        0x01, 0x02, 0x03, 0x05, 0x00, //
        0x00, 0x08, // position 2048
        0x64, 0x00, // velocity 1.0
        0x00, 0x00, // min angle 0.0
        0x08, 0x07, // max angle 180.0
        0x00, 0x00, // min raw 0
        0x00, 0x0C, // max raw 3072
    ];
    let partial_payload = [
        0x01, //
        0x01, 0x00, 0x04, 0x00, 0x00, 0x01, // id 1, pos 1024, vel 0, status Error
    ];

    let mut motors: Vec<MotorState> = Vec::new();
    motors::apply_patches(
        &mut motors,
        &deserializer::parse_get_motors_response(&snapshot_payload),
    );
    motors::apply_patches(
        &mut motors,
        &deserializer::parse_motor_state_response(&partial_payload),
    );

    assert_eq!(1, motors.len());
    assert!((motors[0].position - 1024.0).abs() < 0.1);
    assert_eq!("Error", motors[0].status);
    // 부분 응답에 없던 값은 살아 있어야 한다.
    assert_eq!("DXL", motors[0].motor_type);
    assert!((motors[0].max_raw - 3072.0).abs() < 0.1);
    assert!((motors[0].max_angle - 180.0).abs() < 0.1);
    assert_eq!("2-3", motors[0].display_id());
}
