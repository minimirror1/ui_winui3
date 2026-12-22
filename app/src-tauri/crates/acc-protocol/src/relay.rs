//! 릴레이 안전 잠금의 판정부 — `DeviceDetailViewModel.cs:780-833` 의
//! `IsRelayUnlocked` / `StartRelayAutoLockTimer` / `CanSetPowerOn`·`CanSetPowerOff` 중
//! "해제되어 있고 유효시간이 남았는가" 를 프런트엔드 밖으로 끄집어낸 것.
//!
//! **안전 로직 — 회귀 금지** (`docs/migration-plan.md` R3). 회귀하면 오조작으로 실장치의
//! 전원이 끊긴다. C# 은 이 판정을 전부 뷰모델 플래그(`IsRelayUnlocked`)와 `CanExecute` 로만
//! 했기 때문에, 그 플래그를 틀리게 들고 있는 UI 는 그대로 POWER_CTRL 을 보낼 수 있었다.
//! 여기에 같은 판정을 한 번 더 두고 `device_power_ctrl` 이 이것을 통과하지 못하면 장치에
//! 아무것도 보내지 않게 하면(`commands/power.rs`), UI 상태만으로는 우회할 수 없다 —
//! [`crate::firmware::FileSaveGuard`] 가 저장에 대해 하는 것과 같은 구조다.
//!
//! 시계를 들고 있지 않다(이 크레이트는 I/O 를 하지 않는다). 호출자가 단조 증가하는
//! `now_ms` 를 넘기고, 그 덕에 유효창 만료를 실제 시간을 기다리지 않고 시험할 수 있다.

use std::collections::HashMap;

/// `DeviceDetailViewModel.RelayAutoLockSeconds` — 해제 후(그리고 조작마다 다시) 15초.
pub const RELAY_AUTO_LOCK_SECONDS: u32 = 15;

const RELAY_AUTO_LOCK_MS: u64 = RELAY_AUTO_LOCK_SECONDS as u64 * 1_000;

/// [`RelayUnlockGuard::authorize`] 가 거부할 때의 사유. 잠겨 있을 때와 유효시간이 지났을 때를
/// 구분하지 않는다 — 어느 쪽이든 사용자가 해야 할 일은 같다(다시 밀어서 해제).
///
/// 영어, 로그·호환용이다. UI 는 `PowerCtrlDto.success == false`(거부 경로는 이것 하나뿐)로
/// `DeviceDetail_Power_Refused` 를 ko/en 으로 보여 주고, 이 문장은 "자세히" 에만 접어 둔다.
pub const RELAY_NOT_UNLOCKED: &str =
    "Power control refused: the relay is not unlocked. Unlock it with the slider and act within 15 seconds.";

/// 장치별 "해제 유효창". 비어 있으면 잠긴 상태다.
#[derive(Debug, Default)]
pub struct RelayUnlockGuard {
    /// `device_id` → 유효창이 끝나는 `now_ms` 시점.
    deadlines: HashMap<i32, u64>,
}

impl RelayUnlockGuard {
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// 슬라이드 해제가 끝났을 때 — `now_ms` 부터 15초짜리 유효창을 새로 연다.
    ///
    /// 남은 초를 돌려주므로 프런트엔드의 카운트다운이 서버 쪽 유효창과 같은 값에서 시작한다.
    pub fn unlock(&mut self, device_id: i32, now_ms: u64) -> u32 {
        self.deadlines
            .insert(device_id, now_ms.saturating_add(RELAY_AUTO_LOCK_MS));
        RELAY_AUTO_LOCK_SECONDS
    }

    /// **조작이 성공할 때마다** — 유효창을 `now_ms` 부터 다시 15초로 늘린다
    /// (`StartRelayAutoLockTimer`). 명령이 도는 동안 [`Self::lock`] 으로 잠갔으면 항목이 없으므로
    /// 다시 열지 않는다. 명령 도중 시간이 만료된 유효창은 항목이 남아 있어 연장된다.
    pub fn extend(&mut self, device_id: i32, now_ms: u64) {
        if let Some(deadline) = self.deadlines.get_mut(&device_id) {
            *deadline = now_ms.saturating_add(RELAY_AUTO_LOCK_MS);
        }
    }

    /// `LockRelay` — 명시적 재잠금(자동 잠금 도달, 장치 변경, 전원 탭 이탈).
    pub fn lock(&mut self, device_id: i32) {
        self.deadlines.remove(&device_id);
    }

    /// 전원 제어를 허가할지 판정한다. `Err` 면 호출자는 장치에 아무것도 보내지 않아야 한다.
    pub fn authorize(&self, device_id: i32, now_ms: u64) -> Result<(), String> {
        if self.is_unlocked(device_id, now_ms) {
            Ok(())
        } else {
            Err(RELAY_NOT_UNLOCKED.to_owned())
        }
    }

    /// 유효창이 아직 살아 있는가. 만료된 유효창은 잠긴 것과 구분되지 않는다.
    #[must_use]
    pub fn is_unlocked(&self, device_id: i32, now_ms: u64) -> bool {
        self.deadlines
            .get(&device_id)
            .is_some_and(|deadline| *deadline > now_ms)
    }

    /// 어느 장치든 유효창이 아직 살아 있는가. 읽기 전용 질의 — 앱 업데이터가 "릴레이를 쥐고 있는
    /// 중에는 재시작하지 않는다" 를 판단할 때만 쓴다. 해제/잠금 판정(`authorize`)에는 관여하지 않는다.
    #[must_use]
    pub fn any_unlocked(&self, now_ms: u64) -> bool {
        self.deadlines.values().any(|deadline| *deadline > now_ms)
    }

    /// `RelayAutoLockSecondsRemaining` — 잠겨 있거나 만료됐으면 0.
    ///
    /// 올림이다: 해제 직후(남은 15.0초)와 0.5초 뒤(14.5초)가 모두 15 로 보여서, 1초 티커로
    /// 15→14→…→0 을 세는 C# 카운트다운과 같은 값을 지난다.
    #[must_use]
    pub fn seconds_remaining(&self, device_id: i32, now_ms: u64) -> u32 {
        let Some(deadline) = self.deadlines.get(&device_id) else {
            return 0;
        };
        let remaining_ms = deadline.saturating_sub(now_ms);
        u32::try_from(remaining_ms.div_ceil(1_000)).unwrap_or(RELAY_AUTO_LOCK_SECONDS)
    }
}
