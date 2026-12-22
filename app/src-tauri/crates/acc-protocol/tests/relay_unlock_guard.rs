//! **안전 로직 전용 회귀 테스트** (`docs/migration-plan.md` R3, `docs/architecture.md` §10-4).
//!
//! 전원 릴레이가 "슬라이드 해제 + 15초 유효창" 없이는 움직이지 않는다는 것을 백엔드 판정부
//! 수준에서 못 박는다. 프런트엔드의 `CanExecute` 가드(`PowerTab`)가 깨져도 이 판정이 남아
//! `device_power_ctrl` 이 장치에 POWER_CTRL 을 보내지 않는다.

use acc_protocol::relay::{RelayUnlockGuard, RELAY_AUTO_LOCK_SECONDS, RELAY_NOT_UNLOCKED};

const DEVICE_ID: i32 = 3;
const LOCK_MS: u64 = RELAY_AUTO_LOCK_SECONDS as u64 * 1_000;

#[test]
fn a_fresh_guard_refuses_power_control() {
    let guard = RelayUnlockGuard::new();

    assert_eq!(
        Err(RELAY_NOT_UNLOCKED.to_owned()),
        guard.authorize(DEVICE_ID, 0),
        "해제한 적 없는 장치는 전원 제어를 거부한다"
    );
    assert!(!guard.is_unlocked(DEVICE_ID, 0));
    assert_eq!(0, guard.seconds_remaining(DEVICE_ID, 0));
}

#[test]
fn unlocking_authorizes_for_fifteen_seconds() {
    let mut guard = RelayUnlockGuard::new();

    assert_eq!(RELAY_AUTO_LOCK_SECONDS, guard.unlock(DEVICE_ID, 1_000));

    assert!(guard.authorize(DEVICE_ID, 1_000).is_ok());
    assert!(
        guard.authorize(DEVICE_ID, 1_000 + LOCK_MS - 1).is_ok(),
        "유효창의 마지막 순간까지는 허가된다"
    );
}

#[test]
fn the_window_expires_without_anyone_calling_lock() {
    let mut guard = RelayUnlockGuard::new();
    guard.unlock(DEVICE_ID, 0);

    assert_eq!(
        Err(RELAY_NOT_UNLOCKED.to_owned()),
        guard.authorize(DEVICE_ID, LOCK_MS),
        "15초가 지나면 아무도 재잠금을 호출하지 않아도 거부된다 — \
         프런트엔드 타이머가 죽어도(탭 전환, 창 최소화) 자동 재잠금이 유지된다"
    );
    assert!(!guard.is_unlocked(DEVICE_ID, LOCK_MS));
    assert_eq!(0, guard.seconds_remaining(DEVICE_ID, LOCK_MS));
}

#[test]
fn explicit_lock_closes_the_window_immediately() {
    let mut guard = RelayUnlockGuard::new();
    guard.unlock(DEVICE_ID, 0);

    guard.lock(DEVICE_ID);

    assert_eq!(
        Err(RELAY_NOT_UNLOCKED.to_owned()),
        guard.authorize(DEVICE_ID, 1),
        "`LockRelay` — 장치 변경/탭 이탈은 남은 시간을 기다리지 않고 바로 잠근다"
    );
}

#[test]
fn a_successful_command_refreshes_the_window() {
    let mut guard = RelayUnlockGuard::new();
    guard.unlock(DEVICE_ID, 0);

    // 14초째에 전원 조작이 통과했다 — `StartRelayAutoLockTimer` 가 다시 돌아 15초가 된다.
    assert!(guard.authorize(DEVICE_ID, 14_000).is_ok());
    assert_eq!(RELAY_AUTO_LOCK_SECONDS, guard.unlock(DEVICE_ID, 14_000));

    assert!(
        guard.authorize(DEVICE_ID, 16_000).is_ok(),
        "원래 유효창(15초)은 지났지만 조작으로 갱신된 창 안이다"
    );
    assert_eq!(
        Err(RELAY_NOT_UNLOCKED.to_owned()),
        guard.authorize(DEVICE_ID, 14_000 + LOCK_MS),
        "갱신된 창도 15초가 지나면 닫힌다"
    );
}

#[test]
fn extend_does_not_reopen_an_explicitly_locked_relay() {
    let mut guard = RelayUnlockGuard::new();
    guard.unlock(DEVICE_ID, 0);

    // 명령이 도는 동안 직접 잠갔다 — 성공 뒤의 연장이 다시 열면 안 된다.
    guard.lock(DEVICE_ID);
    guard.extend(DEVICE_ID, 1_000);

    assert_eq!(
        Err(RELAY_NOT_UNLOCKED.to_owned()),
        guard.authorize(DEVICE_ID, 1_000)
    );
    assert_eq!(0, guard.seconds_remaining(DEVICE_ID, 1_000));
}

#[test]
fn extend_renews_a_window_that_expired_during_the_command() {
    let mut guard = RelayUnlockGuard::new();
    guard.unlock(DEVICE_ID, 0);

    guard.extend(DEVICE_ID, LOCK_MS + 1_000);

    assert!(guard.authorize(DEVICE_ID, LOCK_MS + 1_000).is_ok());
    assert_eq!(
        RELAY_AUTO_LOCK_SECONDS,
        guard.seconds_remaining(DEVICE_ID, LOCK_MS + 1_000)
    );
}

#[test]
fn unlocking_one_device_does_not_unlock_another() {
    let mut guard = RelayUnlockGuard::new();
    guard.unlock(DEVICE_ID, 0);

    assert_eq!(
        Err(RELAY_NOT_UNLOCKED.to_owned()),
        guard.authorize(DEVICE_ID + 1, 0),
        "해제는 장치 하나에만 적용된다"
    );
    assert!(guard.authorize(DEVICE_ID, 0).is_ok());
}

#[test]
fn seconds_remaining_counts_down_like_the_one_second_ticker() {
    let mut guard = RelayUnlockGuard::new();
    guard.unlock(DEVICE_ID, 0);

    assert_eq!(15, guard.seconds_remaining(DEVICE_ID, 0));
    assert_eq!(15, guard.seconds_remaining(DEVICE_ID, 500));
    assert_eq!(14, guard.seconds_remaining(DEVICE_ID, 1_000));
    assert_eq!(1, guard.seconds_remaining(DEVICE_ID, 14_000));
    assert_eq!(0, guard.seconds_remaining(DEVICE_ID, 15_000));
    assert_eq!(
        0,
        guard.seconds_remaining(DEVICE_ID, 60_000),
        "만료 후에도 음수로 내려가지 않는다"
    );
}

/// 읽기 전용 질의 `any_unlocked` — 앱 업데이터가 "릴레이 유효창이 살아 있는 동안은 재시작하지
/// 않는다" 를 판단하는 데만 쓴다. 판정(`authorize`)과는 무관해야 한다.
#[test]
fn any_unlocked_tracks_live_windows_across_devices_without_changing_them() {
    let mut guard = RelayUnlockGuard::new();
    assert!(!guard.any_unlocked(0), "해제한 장치가 없으면 거짓");

    guard.unlock(1, 0);
    guard.unlock(2, 10_000);
    assert!(guard.any_unlocked(0));
    assert!(guard.any_unlocked(LOCK_MS - 1));
    assert!(
        guard.any_unlocked(LOCK_MS),
        "먼저 만료돼도 다른 장치의 유효창이 남아 있으면 참"
    );
    assert!(guard.any_unlocked(10_000 + LOCK_MS - 1));
    assert!(!guard.any_unlocked(10_000 + LOCK_MS), "모두 만료되면 거짓");

    guard.unlock(3, 50_000);
    guard.lock(3);
    assert!(!guard.any_unlocked(50_000), "명시적 잠금은 즉시 반영된다");

    // 질의가 상태를 바꾸지 않는다.
    assert!(guard.authorize(2, 10_000).is_ok());
}
