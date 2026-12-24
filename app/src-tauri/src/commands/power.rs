//! 전원 탭의 커맨드 — `DeviceDetailViewModel` 의 릴레이/에러 절반
//! (`OnRelayUnlocked`, `LockRelay`, `SetPowerOnAsync`, `SetPowerOffAsync`, `ClearErrorAsync`).
//!
//! **안전 로직 — 회귀 금지** (`docs/migration-plan.md` R3, `docs/architecture.md` §10-4).
//! 릴레이는 장치 전원을 직접 끊는다. 해제 여부 판정은 [`device_power_ctrl`] 안에서,
//! [`acc_protocol::relay::RelayUnlockGuard`] 로 한다:
//!
//! * 슬라이드 해제([`device_relay_unlock`])가 기록되지 않은 장치에는 POWER_CTRL 을 **보내지
//!   않는다**. C# 은 `IsRelayUnlocked` 라는 뷰모델 플래그와 `CanExecute` 만으로 막았으므로,
//!   그 플래그를 잘못 들고 있는 UI 하나로 릴레이가 움직일 수 있었다.
//! * 해제에는 15초 유효창이 붙고, 조작이 성공할 때마다 다시 15초가 된다
//!   (`StartRelayAutoLockTimer`). 유효창은 아무도 재잠금을 호출하지 않아도 스스로 닫히므로,
//!   프런트엔드의 1초 티커가 멈추더라도(탭 전환, 창 최소화) 자동 재잠금은 유지된다.
//! * 유효창은 벽시계가 아니라 [`crate::state::AppState::monotonic_now_ms`] 로 잰다 — 시간대
//!   변경이나 시간 동기화 보정으로 해제 상태가 늘어나지 않게.
//!
//! "릴레이가 이미 ON 인데 다시 ON" 류의 상태 가드(`CanSetPowerOn`/`CanSetPowerOff`)는 C# 과
//! 같이 프런트엔드(`PowerTab`)에 남겨 둔다 — 그쪽은 오조작 방지(버튼 비활성화)이고, 여기서
//! 다시 판정하려면 명령마다 선행 PING 이 한 번 더 필요해 조작 지연이 늘어난다.
//!
//! [`device_error_clear`] 에는 해제가 필요 없다 — `CanClearError` 는 `HasDeviceError` 뿐이고,
//! 에러 클리어는 전원을 건드리지 않는다.
//!
//! [`device_reboot_mcu`] 는 릴레이가 아니라 장치의 MCU(제어기 보드)를 다시 시작한다(CMD_REBOOT
//! `0x08`). 같은 해제 유효창을 쓰되, 한 번의 해제로 한 번만 보낼 수 있다.

use std::time::Duration;

use crate::oplog::{self, OpActor, OpEntry};
use serde::Serialize;
use tauri::{AppHandle, Emitter, State};
use ts_rs::TS;

use acc_protocol::relay::RelayUnlockGuard;
use acc_protocol::BinaryPowerAction;
use acc_xbee::comm_log::CommScope;
use acc_xbee::serial::RebootReply;

use crate::commands::device::{
    apply_manual_reply, device_dto, emit_if_rostered, live_service, DeviceDto,
};
use crate::commands::serial::note_link_error;
use crate::commands::unicast_target;
use crate::events::DEVICE_REBOOT_ACCEPTED;
use crate::state::AppState;

/// How long [`device_reboot_mcu`] looks for the device after its ACK.
const REBOOT_WATCH: Duration = Duration::from_secs(30);
/// Before the first PING and between two. The first one also gives the device time to go down: a
/// PONG from before the reset would pass for its return.
const REBOOT_PING_INTERVAL: Duration = Duration::from_secs(1);

/// `IsRelayUnlocked` + `RelayAutoLockSecondsRemaining` — 백엔드가 들고 있는 해제 유효창을
/// 그대로 비춘 것. 프런트엔드의 카운트다운은 이 값에서 출발한다.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/RelayLockDto.ts")]
pub struct RelayLockDto {
    pub is_unlocked: bool,
    /// 남은 초. 잠겨 있으면 0.
    pub seconds_remaining: i32,
}

/// `SetPowerOnAsync`/`SetPowerOffAsync` 의 결과 — 재핑한 장치와, 갱신된 해제 유효창.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/PowerCtrlDto.ts")]
pub struct PowerCtrlDto {
    /// 전원 제어가 통과했는가. `false` 면 장치에 아무것도 보내지 않았다.
    pub success: bool,
    /// 거부 사유(`acc_protocol::relay::RELAY_NOT_UNLOCKED`); 성공이면 빈 문자열.
    pub error_detail: String,
    /// 명령 뒤 재핑한 상태. 거부됐거나 장치가 답하지 않으면 `null`.
    pub device: Option<DeviceDto>,
    pub relay: RelayLockDto,
}

/// `OnRelayUnlocked` — 슬라이드 해제 완료. 15초 유효창을 열고 그 상태를 돌려준다.
#[tauri::command]
pub fn device_relay_unlock(state: State<AppState>, device_id: i32) -> RelayLockDto {
    oplog::track_sync(
        &state,
        OpActor::Desktop,
        || device_relay_unlock_inner(state.clone(), device_id),
        |_| OpEntry::relay(oplog::byte(device_id), true),
    )
}

/// [`device_relay_unlock`]'s body, without the history entry.
fn device_relay_unlock_inner(state: State<AppState>, device_id: i32) -> RelayLockDto {
    relay_unlock(&state, device_id)
}

/// [`device_relay_unlock`]'s body — the LAN web's 관리자 화면 opens the same window.
pub(crate) fn relay_unlock(state: &AppState, device_id: i32) -> RelayLockDto {
    let now_ms = state.monotonic_now_ms();
    let mut guard = relay_guard(state);
    guard.unlock(device_id, now_ms);
    lock_state(&guard, device_id, now_ms)
}

/// `LockRelay` — 자동 잠금 도달, 장치 변경, 전원 탭 이탈. 남은 시간을 기다리지 않고 닫는다.
#[tauri::command]
pub fn device_relay_lock(state: State<AppState>, device_id: i32) -> RelayLockDto {
    oplog::track_sync(
        &state,
        OpActor::Desktop,
        || device_relay_lock_inner(state.clone(), device_id),
        |_| OpEntry::relay(oplog::byte(device_id), false),
    )
}

/// [`device_relay_lock`]'s body, without the history entry.
fn device_relay_lock_inner(state: State<AppState>, device_id: i32) -> RelayLockDto {
    relay_lock(&state, device_id)
}

pub(crate) fn relay_lock(state: &AppState, device_id: i32) -> RelayLockDto {
    let now_ms = state.monotonic_now_ms();
    let mut guard = relay_guard(state);
    guard.lock(device_id);
    lock_state(&guard, device_id, now_ms)
}

/// The window as it stands, without changing it.
pub(crate) fn relay_state(state: &AppState, device_id: i32) -> RelayLockDto {
    lock_state(&relay_guard(state), device_id, state.monotonic_now_ms())
}

/// `SetPowerOnAsync`/`SetPowerOffAsync` — 해제 판정, POWER_CTRL 전송, 재핑, 유효창 갱신.
///
/// 판정을 통과하지 못하면 장치에 아무것도 보내지 않고 `success: false` 로 돌아온다.
#[tauri::command]
pub async fn device_power_ctrl(
    state: State<'_, AppState>,
    device_id: i32,
    action: String,
) -> Result<PowerCtrlDto, String> {
    let requested = parse_power_action(&action).ok();
    oplog::track(
        &state,
        OpActor::Desktop,
        device_power_ctrl_inner(state.clone(), device_id, action),
        |r| {
            requested.map(|requested| {
                OpEntry::power(oplog::byte(device_id), matches!(requested, BinaryPowerAction::On)).outcome(
                    oplog::outcome(r, |dto| oplog::failed_if(!dto.success, "relay_locked", &dto.error_detail)),
                )
            })
        },
    )
    .await
}

/// [`device_power_ctrl`]'s body, without the history entry.
async fn device_power_ctrl_inner(
    state: State<'_, AppState>,
    device_id: i32,
    action: String,
) -> Result<PowerCtrlDto, String> {
    let result = power_ctrl(&state, device_id, &action).await;
    if let Ok(outcome) = &result {
        if outcome.success {
            crate::lan_web::pc_admin(&state, &format!("power{action}"), Some(device_id), true);
        }
    }
    result
}

/// [`device_power_ctrl`]'s body: the PC's 전원 탭 and the LAN web's power hold share it, unlock
/// rule included.
pub(crate) async fn power_ctrl(
    state: &AppState,
    device_id: i32,
    action: &str,
) -> Result<PowerCtrlDto, String> {
    let action = parse_power_action(action)?;
    let target = unicast_target(device_id)?;

    // 해제 판정은 장치에 아무것도 보내기 전에. `MutexGuard` 는 `Send` 가 아니므로 `.await`
    // 앞에서 반드시 풀려야 한다 — 그래서 결과만 꺼내고 가드는 이 블록에서 버린다.
    let now_ms = state.monotonic_now_ms();
    let refused = {
        let guard = relay_guard(state);
        match guard.authorize(device_id, now_ms) {
            Ok(()) => None,
            Err(detail) => Some(PowerCtrlDto {
                success: false,
                error_detail: detail,
                device: None,
                relay: lock_state(&guard, device_id, now_ms),
            }),
        }
    };
    if let Some(refused) = refused {
        return Ok(refused);
    }

    // A scan or motion transfer holding the port gives it up (`CommandBus::stops`).
    state.lan_commands.raise_stops();
    let _urgent = state.urgent.begin();
    let mut service = live_service(state).await?;

    service
        .power_ctrl(target, action)
        .await
        .map_err(|err| note_link_error(state, &mut service, &err))?;

    let pinged = service
        .scoped(CommScope::Reping)
        .ping_device(target)
        .await;
    let device = pinged.map_err(|err| note_link_error(state, &mut service, &err))?;

    // `StartRelayAutoLockTimer()` — 조작이 끝나면 유효창이 다시 15초가 된다. 그 사이 직접 잠갔으면 그대로 둔다.
    if let Some(device) = &device {
        state.ping_stats.answered(device.id);
        state
            .device_roster
            .update(device.id, |slot| slot.apply_status_from(device));
        if let Some(merged) = state.device_roster.snapshot().iter().find(|d| d.id == device.id) {
            crate::lan_web::device_changed(state, device_dto(state, merged));
        }
    }

    let now_ms = state.monotonic_now_ms();
    let mut guard = relay_guard(state);
    guard.extend(device_id, now_ms);

    Ok(PowerCtrlDto {
        success: true,
        error_detail: String::new(),
        device: device.as_ref().map(|d| device_dto(state, d)),
        relay: lock_state(&guard, device_id, now_ms),
    })
}

/// `ClearErrorAsync` — ERROR_CLEAR 전송 뒤 재핑. 해제 유효창과 무관하다(전원을 건드리지 않는다).
#[tauri::command]
pub async fn device_error_clear(
    app: AppHandle,
    state: State<'_, AppState>,
    device_id: i32,
) -> Result<Option<DeviceDto>, String> {
    let device = oplog::track(
        &state,
        OpActor::Desktop,
        device_error_clear_inner(&state, device_id),
        |r| OpEntry::error_clear(oplog::byte(device_id)).outcome(oplog::plain(r)),
    )
    .await?;
    emit_if_rostered(&app, &state, device.as_ref());
    Ok(device)
}

/// [`device_error_clear`]'s body, without the history entry.
async fn device_error_clear_inner(
    state: &AppState,
    device_id: i32,
) -> Result<Option<DeviceDto>, String> {
    let target = unicast_target(device_id)?;
    let mut service = live_service(state).await?;

    service
        .error_clear(target)
        .await
        .map_err(|err| note_link_error(state, &mut service, &err))?;

    let pinged = service
        .scoped(CommScope::Reping)
        .ping_device(target)
        .await;
    let device = pinged.map_err(|err| note_link_error(state, &mut service, &err))?;

    Ok(device.map(|device| apply_manual_reply(state, device)))
}

/// How a CMD_REBOOT ended. None of these says the reset itself happened: the protocol reports an
/// ACK before it and a PONG after it, nothing in between.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/McuRebootOutcome.ts")]
pub enum McuRebootOutcome {
    /// ACKed, and the device answers PING again.
    Returned,
    /// ACKed, but no PONG within [`REBOOT_WATCH`].
    NotReturned,
    /// Sent once and nothing came back: the device may or may not have rebooted.
    NoResponse,
    /// The device does not implement the command.
    Unsupported,
    /// The device answered with an error.
    Refused,
    /// The unlock window was closed; nothing was sent.
    Locked,
}

impl McuRebootOutcome {
    /// The operation history's `error_code`; `None` when the device came back.
    const fn error_code(self) -> Option<&'static str> {
        match self {
            Self::Returned => None,
            Self::NotReturned => Some("not_returned"),
            Self::NoResponse => Some("no_response"),
            Self::Unsupported => Some("unsupported"),
            Self::Refused => Some("refused"),
            Self::Locked => Some("relay_locked"),
        }
    }
}

/// [`device_reboot_mcu`]'s answer.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/McuRebootDto.ts")]
pub struct McuRebootDto {
    pub outcome: McuRebootOutcome,
    /// Why, in the device's or the serial link's own words; empty when there is nothing to add.
    pub error_detail: String,
    /// The device as it answered after the reboot; only with `returned`.
    pub device: Option<DeviceDto>,
    pub relay: RelayLockDto,
}

/// CMD_REBOOT (`0x08`) — restart the device's MCU, then wait for it to answer PING again.
///
/// The request goes out once. [`DEVICE_REBOOT_ACCEPTED`] tells the window about the ACK, up to 30
/// seconds before this returns.
#[tauri::command]
pub async fn device_reboot_mcu(
    app: AppHandle,
    state: State<'_, AppState>,
    device_id: i32,
) -> Result<McuRebootDto, String> {
    let accepted = || {
        let _ = app.emit(DEVICE_REBOOT_ACCEPTED, device_id);
    };
    let result = oplog::track(
        &state,
        OpActor::Desktop,
        reboot_mcu(&state, device_id, REBOOT_WATCH, accepted),
        |r| {
            OpEntry::device_reboot(oplog::byte(device_id)).outcome(oplog::outcome(r, |dto| {
                let code = dto.outcome.error_code();
                oplog::failed_if(code.is_some(), code.unwrap_or_default(), &dto.error_detail)
            }))
        },
    )
    .await?;
    emit_if_rostered(&app, &state, result.device.as_ref());
    Ok(result)
}

/// [`device_reboot_mcu`]'s body, without the history entry. `accepted` runs once, on the ACK.
async fn reboot_mcu(
    state: &AppState,
    device_id: i32,
    watch: Duration,
    accepted: impl FnOnce(),
) -> Result<McuRebootDto, String> {
    let target = unicast_target(device_id)?;
    let ended = |outcome, error_detail, device| McuRebootDto {
        outcome,
        error_detail,
        device,
        relay: relay_state(state, device_id),
    };

    // 판정과 재잠금을 한 번에: 포트를 기다리는 사이 다시 눌러도 두 번째 요청은 나가지 않는다.
    let refused = {
        let mut guard = relay_guard(state);
        let authorized = guard.authorize(device_id, state.monotonic_now_ms());
        guard.lock(device_id);
        authorized.err()
    };
    if let Some(detail) = refused {
        return Ok(ended(McuRebootOutcome::Locked, detail, None));
    }

    let reply = {
        state.lan_commands.raise_stops();
        let _urgent = state.urgent.begin();
        let mut service = live_service(state).await?;
        service
            .reboot_mcu(target)
            .await
            .map_err(|err| note_link_error(state, &mut service, &err))?
    };
    match reply {
        RebootReply::Accepted => {}
        RebootReply::NoResponse => {
            return Ok(ended(McuRebootOutcome::NoResponse, String::new(), None))
        }
        RebootReply::Unsupported(detail) => {
            return Ok(ended(McuRebootOutcome::Unsupported, detail, None))
        }
        RebootReply::Refused(detail) => {
            return Ok(ended(McuRebootOutcome::Refused, detail, None))
        }
    }
    accepted();

    Ok(match wait_for_return(state, target, watch).await {
        Ok(device) => ended(McuRebootOutcome::Returned, String::new(), Some(device)),
        Err(detail) => ended(McuRebootOutcome::NotReturned, detail, None),
    })
}

/// PINGs a rebooting device until it answers or `watch` is over. The port is free between two
/// PINGs, so the other devices' commands and polls go on.
///
/// The reboot is already accepted, so a dead link does not end the wait: it may be reconnected in
/// time. `Err` carries the last such error, or nothing for plain silence.
async fn wait_for_return(
    state: &AppState,
    target: u8,
    watch: Duration,
) -> Result<DeviceDto, String> {
    let deadline = tokio::time::Instant::now() + watch;
    let mut last_error = String::new();
    loop {
        tokio::time::sleep(REBOOT_PING_INTERVAL).await;
        let pinged = match live_service(state).await {
            Ok(mut service) => {
                let pinged = service
                    .scoped(CommScope::Reping)
                    .ping_device(target)
                    .await;
                pinged.map_err(|err| note_link_error(state, &mut service, &err))
            }
            Err(err) => Err(err),
        };
        match pinged {
            Ok(Some(device)) => {
                let device = apply_manual_reply(state, device);
                // The roster may never have shown it offline, and its RAM is gone either way.
                crate::commands::date_override::note_device_online(state, target);
                return Ok(device);
            }
            Ok(None) => last_error.clear(),
            Err(err) => last_error = err,
        }
        if tokio::time::Instant::now() >= deadline {
            return Err(last_error);
        }
    }
}

fn lock_state(guard: &RelayUnlockGuard, device_id: i32, now_ms: u64) -> RelayLockDto {
    RelayLockDto {
        is_unlocked: guard.is_unlocked(device_id, now_ms),
        seconds_remaining: i32::try_from(guard.seconds_remaining(device_id, now_ms)).unwrap_or(0),
    }
}

fn relay_guard(state: &AppState) -> std::sync::MutexGuard<'_, RelayUnlockGuard> {
    state
        .relay_unlock_guard
        .lock()
        .expect("relay unlock guard mutex poisoned")
}

/// `BinaryPowerAction` 의 이름을 프런트엔드가 보내는 대로 — `parse_motion_action` 과 같은
/// PascalCase 규칙이다. `Reboot` 는 현행 UI 에 버튼이 없어 받지 않는다.
fn parse_power_action(action: &str) -> Result<BinaryPowerAction, String> {
    match action {
        "On" => Ok(BinaryPowerAction::On),
        "Off" => Ok(BinaryPowerAction::Off),
        other => Err(format!("Unknown power action: {other}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn an_error_clear_returns_the_merged_roster_device() {
        let dir = tempfile::tempdir().unwrap();
        let state = AppState::new(dir.path().into());
        state.serial.lock().unwrap().virtual_mode = true;
        state.device_roster.replace(vec![acc_core::Device {
            name: "Head".to_owned(),
            ..acc_core::Device::new(1)
        }]);

        let reply = device_error_clear_inner(&state, 1).await.unwrap().unwrap();
        assert_eq!(reply.name, "Head");
        assert!(state.device_roster.snapshot()[0].is_connected);
    }

    fn virtual_state(dir: &tempfile::TempDir) -> AppState {
        let state = AppState::new(dir.path().into());
        state.serial.lock().unwrap().virtual_mode = true;
        state
    }

    #[tokio::test]
    async fn a_locked_mcu_reboot_sends_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let state = virtual_state(&dir);

        let result = reboot_mcu(&state, 1, Duration::ZERO, || panic!("nothing was sent"))
            .await
            .unwrap();

        assert_eq!(result.outcome, McuRebootOutcome::Locked);
        assert_eq!(result.error_detail, acc_protocol::relay::RELAY_NOT_UNLOCKED);
        assert_eq!(state.lan_commands.stops(), 0);
        assert!(state.traffic.serial.snapshot().is_empty());

        // Broadcast and the host are no device, unlocked or not.
        for id in [0, 255] {
            relay_unlock(&state, id);
            assert!(reboot_mcu(&state, id, Duration::ZERO, || ()).await.is_err());
        }
        assert!(state.traffic.serial.snapshot().is_empty());
    }

    /// The in-process fixture does not implement the opcode, which is what a board without it says.
    #[tokio::test]
    async fn an_unsupported_mcu_reboot_uses_up_the_unlock() {
        let dir = tempfile::tempdir().unwrap();
        let state = virtual_state(&dir);
        relay_unlock(&state, 1);
        relay_unlock(&state, 2);

        let result = reboot_mcu(&state, 1, Duration::ZERO, || panic!("it was refused"))
            .await
            .unwrap();

        assert_eq!(result.outcome, McuRebootOutcome::Unsupported);
        assert_eq!(result.error_detail, "Unsupported CMD 0x08 (Reboot).");
        assert!(result.device.is_none() && !result.relay.is_unlocked);
        assert!(relay_state(&state, 2).is_unlocked, "the lock is per device");

        let again = reboot_mcu(&state, 1, Duration::ZERO, || ()).await.unwrap();
        assert_eq!(again.outcome, McuRebootOutcome::Locked);
    }

    /// Two clicks while another command holds the port: one unlock is one request.
    #[tokio::test]
    async fn a_second_mcu_reboot_queued_behind_the_first_is_locked() {
        let dir = tempfile::tempdir().unwrap();
        let state = virtual_state(&dir);
        relay_unlock(&state, 1);

        let port = live_service(&state).await.unwrap();
        let (first, second, ()) = tokio::join!(
            reboot_mcu(&state, 1, Duration::ZERO, || ()),
            reboot_mcu(&state, 1, Duration::ZERO, || ()),
            async { drop(port) },
        );

        assert_eq!(first.unwrap().outcome, McuRebootOutcome::Unsupported);
        assert_eq!(second.unwrap().outcome, McuRebootOutcome::Locked);
    }

    #[tokio::test(start_paused = true)]
    async fn the_return_watch_ends_with_the_pong_or_with_the_last_link_error() {
        let dir = tempfile::tempdir().unwrap();
        let state = virtual_state(&dir);
        state.device_roster.replace(vec![acc_core::Device::new(1)]);
        let device = wait_for_return(&state, 1, REBOOT_WATCH).await.unwrap();
        assert!(device.is_connected && state.device_roster.snapshot()[0].is_connected);

        let unplugged = tempfile::tempdir().unwrap();
        let unplugged = AppState::new(unplugged.path().into());
        let started = tokio::time::Instant::now();
        let error = wait_for_return(&unplugged, 1, REBOOT_WATCH).await.unwrap_err();
        assert!(!error.is_empty());
        assert_eq!(started.elapsed(), REBOOT_WATCH);
    }

    #[test]
    fn every_mcu_reboot_outcome_but_the_return_has_a_history_code() {
        use McuRebootOutcome::*;
        assert_eq!(Returned.error_code(), None);
        let codes: std::collections::BTreeSet<_> =
            [NotReturned, NoResponse, Unsupported, Refused, Locked]
                .iter()
                .map(|outcome| outcome.error_code().expect("not a success"))
                .collect();
        assert_eq!(codes.len(), 5);
        assert_eq!(serde_json::to_string(&NotReturned).unwrap(), "\"notReturned\"");
    }

    /// The count has to move while the command is still queued: whatever holds the port reads it.
    #[tokio::test]
    async fn a_power_command_counts_as_a_stop_while_it_waits_for_the_port() {
        let dir = tempfile::tempdir().unwrap();
        let state = AppState::new(dir.path().into());
        state.serial.lock().unwrap().virtual_mode = true;

        // A locked relay sends nothing, so it interrupts nothing.
        assert!(!power_ctrl(&state, 1, "Off").await.unwrap().success);
        assert_eq!(state.lan_commands.stops(), 0);

        for (count, action) in [(1, "Off"), (2, "On")] {
            relay_unlock(&state, 1);
            let port = live_service(&state).await.unwrap();
            let power = power_ctrl(&state, 1, action);
            let check = async {
                assert_eq!(state.lan_commands.stops(), count);
                drop(port);
            };
            let (result, ()) = tokio::join!(power, check);
            assert!(result.unwrap().success);
        }
    }
}
