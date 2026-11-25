# Parity Checklist — WinUI 3 → Tauri 2 기능/로직 패리티

관련 문서: [migration-plan.md](./migration-plan.md) · [migration-status.md](./migration-status.md) ·
[architecture.md](./architecture.md) · [release-process.md](./release-process.md)

migration-plan [Phase 13 — 패리티 검증 및 전환](./migration-plan.md) 의 산출물이다.
[§2.4 검증 전략](./migration-plan.md) 의 네 가지 중 **(2) 기능 패리티 체크리스트** 와
**(3) 안전 로직 회귀 테스트** 를 이 문서가 담당한다.

---

## 0. 범위

### 대상

- **로직 / 기능 패리티만** 본다. 같은 입력에 같은 판정·같은 바이트·같은 상태 전이가 나오는지.
- 자동화 가능한 것은 테스트로 고정한다(아래 §1, §2 의 "검증" 열).
- 자동화 불가능한 것은 **어떤 환경에서 무엇을 어떻게 확인해야 하는지** 를 적는다(§3).

### 비대상

- **UI 디자인 / 픽셀 비교는 하지 않는다.** 여백, 폰트, 색, 애니메이션, 컨트롤 모양이
  WinUI 와 다른 것은 결함이 아니다. 사용자 지시에 따른 명시적 비범위다.
- WinUI 에서 **동작하지 않던 것**(핸들러 미연결 버튼, `Visibility="Collapsed"` 자리표시자,
  하드코딩 자리표시자)을 Tauri 에서 동작하게 만드는 것 —
  [migration-status §11 BLOCKED](./migration-status.md) 의 제품 결정 사항이다.
  이 체크리스트는 "현행과 같은지" 만 본다.

### 상태 값

| 값 | 의미 |
|---|---|
| `COVERED` | 이 호스트(Linux, 장치 없음)의 자동 테스트가 동작을 고정한다 |
| `PARTIAL` | 순수 로직은 테스트로 고정됐으나, 그것을 **집행하는 배선**이 이 호스트에서 검증 불가 |
| `GAP` | 패리티 갭이 **확인**됐다. 현행과 동작이 다르다 → §4 |
| `HOST-DEFERRED` | Windows / 실장치 / 현장 PC 가 있어야 확인 가능 → §3 |

### 게이트 실행

```bash
# 프런트엔드 (app/)
pnpm typecheck && pnpm lint && pnpm test          # vitest 305

# Rust 크레이트 (app/src-tauri/)
cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee        # 542
cargo clippy -p acc-core -p acc-backend -p acc-xbee --all-targets -- -D warnings
```

이 중 하나라도 깨지면 **릴리즈를 막는다**(migration-plan §2.4-3).
`cargo test -p animatronics-control-center`(앱 크레이트)는 이 호스트에서
`glib-2.0`/`pkg-config` 부재로 **빌드되지 않는다** — Phase 9a 이후 모든 phase 와 동일한 제약이고,
§1 의 `PARTIAL` 행이 모두 이것 때문이다.

---

## 1. 안전 로직 회귀 스위트 — `architecture.md` §10 (15개 항목)

[architecture.md §10](./architecture.md) 의 "보존이 필수인 동작" 15개를 테스트 경로에 1:1 로 맵핑했다.
**실패 시 릴리즈 차단**(migration-plan §2.4-3).

| # | 동작 | 테스트 경로 | 건수 | 상태 |
|---|---|---|---|---|
| 1 | 파일 잘림 시 저장 차단 | `acc-protocol/tests/firmware_file_safety.rs` (`get_file_blocks_saving_when_the_device_cut_the_content_short`, `get_file_uses_the_wire_content_length_not_the_re_encoded_one` 등) · `acc-protocol/tests/firmware_file_truncation.rs` · `app/src/stores/deviceDetailStore.files.test.ts` (`truncation blocks saving` 4건) | 22+14+4 | `COVERED` |
| 2 | 파일 읽기 실패 시에도 저장 차단 | `acc-protocol/tests/firmware_file_safety.rs` (`get_file_blocks_saving_when_there_was_no_response`, `..._on_an_error_status`, `..._frame_is_shorter_than_its_own_header_says`, `a_truncated_read_hands_out_no_token_for_the_guard_to_honour`) · `deviceDetailStore.files.test.ts` (`a failed read blocks saving` 4건) | 4+4 | `COVERED` |
| 3 | 응답 대기 중 선택 변경 시 다른 파일 상태 오염 금지 | `deviceDetailStore.files.test.ts` (`a selection change is not clobbered by an in-flight request` 4건, 그중 `never writes the selected file with another file's content`) · `firmware_file_safety.rs` (`guard_refuses_another_path_with_the_same_token`, `guard_invalidates_the_old_token_when_the_same_path_is_read_again`) | 4+2 | `COVERED` |
| 4 | 릴레이 안전 잠금 (슬라이드-투-언락 + 15초 자동 재잠금 + `CanExecute` 가드) | `acc-protocol/tests/relay_unlock_guard.rs` (전 7건) · `app/src/stores/deviceDetailStore.power.test.ts` (13건) · `app/src/components/SlideToUnlock.test.tsx` (14건 — 제스처/안전 10 + Phase 38 테마 토큰 2 + Phase 40 글리프 2) · `PowerTab/PowerTab.test.tsx` | 7+13+14 | `COVERED` |
| 5 | 장치 ID 단위 명령 직렬화 | `acc-xbee/tests/gate.rs` (4건 — 게이트 자체) · **신규** `acc-xbee/tests/serial_service.rs` (`a_shared_gate_is_one_gate_for_every_service_built_from_it`, `a_shared_gate_blocks_a_second_service_on_the_same_device` — 서비스 간 공유) · `build_service` 가 `AppState::command_gate` 를 꽂는 배선은 앱 크레이트 → §4-1 | 4+2 | `PARTIAL` |
| 6 | Fragment 활동 시 응답 타임아웃 연장 | `acc-xbee/tests/serial_service.rs` (`fragment_activity_keeps_extending_the_response_timeout`, `a_gap_longer_than_the_response_timeout_gives_up`, `a_lost_response_fragment_is_recovered_by_a_nack`) | 3 | `COVERED` |
| 7 | PING 페이로드 시간 = SNTP 보정 UTC + IANA 오프셋(DST) | `acc-core/tests/ping_time_settings.rs` (16) · `ping_time_zone_settings.rs` (8) · `network_time_service.rs` (12) · `acc-xbee/tests/serial_service.rs` (`ping_carries_the_injected_time_payload`, **신규** `every_ping_rebuilds_its_time_payload_from_the_source`) · `build_service` 가 실제 클로저를 꽂는 배선은 앱 크레이트 → §4-2 | 16+8+12+2 | `PARTIAL` |
| 8 | 운영시간 체크섬 검증 (FNV-1a 32bit) | `acc-protocol/tests/operating_hours_protocol.rs` (`compute_checksum_is_stable_and_order_independent`, `..._changes_when_a_window_changes`, `..._treats_a_blank_modified_at_as_absent`, `parse_set_operate_time_response_returns_checksum` 포함 14건) | 14 | `COVERED` |
| 9 | 운영시간 서버 실패 시 로컬 캐시 폴백 + "캐시에서 로드됨" 표시 | `acc-core/tests/operating_hours_cache.rs` (8) · `app/src/stores/operatingHoursStore.test.ts` (`loadFromServer surfaces the cache-fallback flag` 등 2건) · **신규** `app/src/routes/operating-hours/ServerPane.test.tsx` (4) — 폴백 분기 `load_cache_or_failure` 자체는 앱 크레이트 | 8+2+4 | `PARTIAL` |
| 10 | API 키 미설정 시 백엔드 백그라운드 서비스 미시작 | `acc-backend/tests/service_supervisor.rs` (`backend_tasks_allowed_needs_both_the_boot_gate_and_a_key`, `start_without_an_api_key_starts_nothing`, `start_with_the_boot_gate_shut_starts_nothing` 포함 9건) · `app/src/shell/useBackendServices.test.tsx` (5) | 9+5 | `COVERED` |
| 11 | 스캔 범위 정규화 (1~254 클램프 + start ≤ end 스왑) | `acc-core/tests/backend_settings_source.rs` (`app_settings_save_and_load_normalizes_scan_range`, `app_settings_scan_range_clamps_out_of_range_ids`, **신규** `a_normalized_scan_range_never_reaches_the_broadcast_id`) | 3 | `COVERED` |
| 12 | 가상 모드에서 하드웨어 없이 전체 동작 (가상 파일시스템 포함) | `acc-core/tests/virtual_device_manager_protocol.rs` (30, 파일시스템 8건 포함) · `virtual_device_manager_operating_hours.rs` (5) · `acc-xbee/tests/serial_service.rs` 가상 분기 9건 | 30+5+9 | `COVERED` |
| 13 | 패킷 목록 트리밍 시 화면 깜빡임 금지 | `acc-core/tests/traffic_tap.rs` (링버퍼 12건) · `app/src/stores/serialMonitorStore.test.ts` (배칭/상한 7건 + **신규** `hands the surviving rows back as the same objects when it trims`) | 12+8 | `COVERED` |
| 14 | 파일 경로/내용 길이 제한 (path ≤127B, content ≤2047B, 프레임 ≤4096B) | `acc-protocol/tests/firmware_protocol_limit.rs` (`validate_file_request_rejects_*`, `..._counts_utf8_bytes_not_characters` 포함 8건) · `firmware_file_truncation.rs` (`firmware_content_limit_leaves_room_within_device_frame_ceiling`, `..._matches_the_firmware_buffer_contract`) · `acc-link/tests/transmitter.rs` (`MessageTooLarge`) · `acc-xbee/tests/service.rs` (`a_message_over_the_ceiling_is_rejected_without_touching_the_port`) | 8+2+2+1 | `COVERED` |
| 15 | 브로드캐스트 `tar_id=0xFF` 는 응답 없음 | `acc-core/tests/virtual_device_manager_protocol.rs` (`broadcast_requests_are_answered_with_silence`) · **신규** `backend_settings_source.rs::a_normalized_scan_range_never_reaches_the_broadcast_id` (저장된 스캔 범위가 브로드캐스트 슬롯에 닿지 않음) · 실장치 침묵 확인은 §3 | 2 | `COVERED` |

**집계**: 15개 중 `COVERED` 12, `PARTIAL` 3 (#5, #7, #9), `GAP` 0.
#5·#7 은 Phase 25 에서 `GAP` → `PARTIAL` 로 올라갔다 (§4).

### 13번에 대한 메모

WinUI 의 "개별 제거, 전체 재구성 금지" 주석(`SerialMonitorViewModel.cs:435-492`)은
`ObservableCollection` 을 손으로 유지하던 구조 때문이었다. Tauri 쪽은 탭별로 평범한 배열 하나이고
필터는 selector, 리스트는 가상화돼 있어 그 구조적 원인이 없다
(`app/src/stores/serialMonitorStore.ts` 상단 주석). 그래서 회귀 가드를 **"트리밍이 살아남은 행을
같은 객체로 돌려준다"** 로 옮겼다 — 누군가 배열을 `map` 으로 복제하도록 바꾸면 그 테스트가 막는다.

---

## 2. 화면 / 기능 패리티 체크리스트

[migration-status §6 화면 이식](./migration-status.md) 의 각 행에 **합격 기준** 과 **검증 방법** 을 붙였다.
"WinUI 참조" 는 비교 기준 코드, "Tauri 위치" 는 이식 결과다.

### 2.1 대시보드

| 항목 | WinUI 참조 | Tauri 위치 | 검증 | 합격 기준 | 상태 |
|---|---|---|---|---|---|
| 장치 카드 그리드 | `DashboardPage.xaml(.cs)`, `DashboardViewModel.cs` | `routes/dashboard/{DashboardPage,DeviceCard}.tsx`, `stores/deviceStore.ts` | Vitest 4건 + Phase 28 3건 + Phase 31 2건 + Phase 32 1건 | 스캔 결과 장치 수·ID·상태 도트 색 분류가 같다. **Phase 28 에서 닫힘**: 좌측 악센트 바/상태 도트/진행률 채움이 `deviceCardStatusBrush` 를 쓴다 — 이전에는 로컬 `CARD_STATUS_COLOR` 가 `DeviceCardStatusToBrushConverter` 와 Playing↔Ready 색이 바뀌어 있었다(이 행이 그 당시 `COVERED` 로 표기돼 있었던 것 자체가 Phase 19 가 기록한 미배선 갭이었다). **Phase 31**: Com/Relay 도트가 `boolToColorBrush`/`powerStatusBrush` 를 쓴다(이전엔 `bg-green-500`/보더 토큰) — Play 도트는 `MotionStateToBrush` 바인딩인데도 범위 밖이라 남겨둠. **Phase 32 에서 닫힘**: Play 도트도 `motionStateBrush` 를 쓴다(이전엔 `active={isPlaying}` → `bg-green-500`/보더 토큰) | `COVERED` |
| Play/Stop 버튼 | `// TODO: connect play/stop command`(WinUI 자체도 미구현) | `deviceStore.ts::playMotion`/`stopMotion` → `device_motion_ctrl` | Vitest `DeviceCard.test.tsx` + `deviceStore.test.ts` | **Phase 68 에서 (b) 구현으로 변경**: 클릭이 `buttonLabel`("Stop"/"Play")에 따라 MOTION_CTRL Play/Stop 을 쏘고, 재핑된 `DeviceDto` 로 스토어가 갱신된다(§11-1 standing ask — 제품 쪽에서 호스트 가능한 로직 갭을 implement 로 명시 선택, WinUI 는 여전히 TODO 라 **의도적 이탈**). 실패/`null` 은 조용히 무시(이미 토스트됨), 그리드에 없는 id 는 no-op. **라벨은 Phase 28 에서 `motionStateButtonLabel` 로 교정** — Playing 만 "Stop", Paused 는 "Play"(이전엔 Paused 도 Stop) | `COVERED` |
| 시간 동기화 배지 | `DashboardViewModel.cs:56-90` | `routes/dashboard/{TimeSyncBadge,useTimeSyncEvents}.tsx`, `stores/timeSyncStore.ts` | Vitest 11건(`timeSyncStore.test.ts` 5 + `TimeSyncBadge.test.tsx` 4 + `useTimeSyncEvents.test.ts` 2) | 1초 티커 동작 + 🟢/🟡 전환. **Phase 26 에서 닫힘**: `stores/timeSyncStore.ts::hydrate()` 가 기동 시 `get_time_sync_status` 를 읽고, `useTimeSyncEvents.ts` 가 `time://sync-status`(`time_sync_now`/1시간 SNTP 루프 공통 emit)를 구독해 같은 스토어에 반영한다 — Mock 으로 synced/미동기화/호출 실패 세 경로를 모두 검증. 인터넷/백엔드가 없으면 정직하게 🟡 로 남는다(가짜 🟢 없음) | `COVERED` |
| 장치 스캔 다이얼로그 | `ScanDialog.xaml`, `ScanDialogViewModel.cs` | `routes/dashboard/ScanDialog.tsx` | Vitest 4건 | 시작/끝 ID 가 설정에서 시딩, 진행률 증가, **취소 없음**(§11-9 기본안) | `COVERED` |
| 장치 상태 주기 폴링 | `DashboardViewModel.cs:182-297` | `routes/dashboard/useDeviceStatusEvents.ts` + `stores/deviceStore.ts::applyDeviceStatus` + `acc-xbee::status_poll` / `polling::ensure_status_polling` | cargo `status_policy` 7 + `status_poll` 6 + Vitest(`deviceStore` 2 + `useDeviceStatusEvents` 2) | **Phase 15 에서 닫힘**: 정책 함수뿐 아니라 `acc-xbee::status_poll` 구동 루프 + `device_scan` → `ensure_status_polling` 배선이 들어왔다(migration-status §6/§7 `TESTING`). 루프는 fake-sink cargo 테스트로 고정. 앱 크레이트 end-to-end(`device://status-changed` 실기기 emit)는 이 호스트에서 미검증 | `PARTIAL` |

### 2.2 장치 상세

| 항목 | WinUI 참조 | Tauri 위치 | 검증 | 합격 기준 | 상태 |
|---|---|---|---|---|---|
| 헤더 / 상태 도트 | `DeviceDetailPage.xaml:77-181` | `routes/device-detail/DeviceHeader.tsx` | Vitest 3건 + Phase 28 1건 + Phase 31 2건 + Phase 32 1건 | PONG 투영 필드가 같은 라벨에 뜬다. **Phase 28 에서 닫힘**: 모션 필 도트가 `motionStateBrush` 를 쓴다 — 이전에는 로컬 `MOTION_STATE_COLOR` 가 Playing\|Paused 를 `green-500`(초록) 로 칠했는데, `MotionStateToBrushConverter` 는 accent(`#60CDFF`, 파랑) 다. 색 자체가 달랐던 진짜 불일치였다. **Phase 31**: 좌측 악센트 바/Com 도트가 `boolToColorBrush`, Relay 도트가 `powerStatusDangerBrush` 를 쓴다 — `DeviceDetailPage.xaml:160` 이 `PowerStatusToDangerBrushConverter` 에 바인딩하므로 `DeviceCard.tsx` 의 Relay(`powerStatusBrush`)와는 다른 변환기다. **Phase 32 에서 닫힘**: Play 도트도 모션 필이 쓰던 `motionStateBrush` 를 재사용한다(이전엔 `active={isPlaying}` → `bg-green-500`/보더 토큰). **Phase 49**: `DeviceDetailPage.tsx` 의 `loadError` 에러 문단(DeviceHeader 바로 아래, `DeviceDetailPage.xaml:176-182` `LastLoadError` 대응)이 `text-red-500` → `text-[var(--conn-critical)]` — Phase 35 토큰 재사용, 새 토큰 없음 | `COVERED` |
| 모션 제어 | `DeviceDetailViewModel.cs:298-344` | `MotionControlCard.tsx` | Vitest 3건 + `virtual_device_manager_protocol.rs` 4건 | PLAY/PAUSE/STOP/SEEK 가 같은 MOTION_CTRL 바이트를 내고 위치 보고가 같이 움직인다 | `COVERED` |
| 모터 그리드 + 폴링 | `DeviceDetailViewModel.cs:212-296` | `MotorGrid.tsx`, `useMotorPolling.ts` | Vitest 5건 + Phase 31 1건 + `acc-protocol/tests/motor_state.rs` | 부분 패치 머지 결과가 같다. **Phase 31**: 에러 스트라이프/"Error" 배지 배경이 `motorErrorBrush` 를 쓴다(non-error=transparent) — "OK" 배지는 정적 테마 바인딩이라 당시 안 건드림. **Phase 34**: "OK" 배지도 `--conn-success-bg`/`--conn-success-fg`(`SystemFillColorSuccessBackgroundBrush`/`SystemFillColorSuccessBrush` 토큰) 로 닫음 | `COVERED` |
| 파일 정보 카드 | `DeviceDetailPage.xaml:297-339` | `FileInfoCard.tsx` | Vitest (`DeviceDetailPage.test.tsx`) | Data Points 집계가 `count_motion_data_files` 와 일치 | `COVERED` |
| 전원 릴레이 + 슬라이드-투-언락 | `DeviceDetailViewModel.cs:780-844`, `SlideToUnlockControl.xaml.cs` | `PowerTab/PowerTab.tsx`, `components/SlideToUnlock.tsx` | §1-4 + Phase 31 3건 + Phase 35 2건 + Phase 36 1건 + Phase 37 1건 + Phase 38 2건 + Phase 40 2건 | §1-4 와 동일. **Phase 31**: 히어로 LED/큰 텍스트가 `powerStatusDangerBrush`, 보조 상태 셀이 `powerStatusBrush`, 상단 배지 텍스트/아이콘 박스 보더가 `boolToRelayLockBrush` 를 쓴다. **Phase 35 에서 닫힘**: 아이콘 Foreground/큰 잠금 제목(`relayLockIconBrush`/`relayLockTitleBrush`, `--relay-primary-text`/`--relay-secondary-text`/`--relay-unlocked-text`)과 에러 상태 원 Fill(`deviceErrorEllipseBrush`, `--conn-success-fg`/`--conn-critical`) — 전부 페이지-로컬/Fluent `ThemeResource` 라 정적 바인딩이었던 자리. **Phase 36 에서 닫힘**: Power ON/OFF 버튼 배경/글자/테두리(`RelayPowerOn/OffButton*Brush`, `--relay-power-on/off-bg/fg/border` 6개 토큰, 인라인 `style`) — 기존 `border-red-*`/`text-red-*`/`border-emerald-*`/`text-emerald-*` Tailwind 클래스를 대체. **Phase 37 에서 닫힘**: 같은 두 버튼의 PointerOver/Pressed hover/pressed 브러시(`--relay-power-{off,on}-{hover,pressed}-{bg,fg,border}` 12개 토큰, `.relay-power-off-btn`/`.relay-power-on-btn` 의 `:hover`/`:active` `!important` 규칙) — `pnpm` 권한 거부로 Claude 세션은 미실측, 오케스트레이터 실측 대기(`docs/migration-status.md` "Phase 37 verification"). **Phase 38 에서 닫힘**: `SlideToUnlock` 의 트랙(잠김/해제)·힌트·썸·셔머 중간색이 `SlideToUnlockControl.xaml` ThemeDictionaries 정확한 헥스(`--slide-lock-*`/`--slide-unlock-*` 9개 토큰)를 쓴다 — 기존 `emerald`/`muted` Tailwind 근사치를 대체; 썸은 XAML 과 같이 잠김/해제 양쪽 다 `--slide-lock-thumb-bg/fg` 를 쓴다(해제 전용 썸 색 없음) — 오케스트레이터 실측(2026-10-02 ~11:37 KST): vitest **494**/82, cargo **584**, clippy clean (`docs/migration-status.md` "Phase 38 verification"). **Phase 40 에서 닫힘**: SlideToUnlock 썸 + PowerTab 안전 아이콘의 이모지 `🔒`/`🔓` 가 `.xaml.cs`/`DeviceDetailPage.xaml:649-656` 과 같은 Segoe Fluent Icons 코드포인트(잠김 U+E72E/해제 U+E73E, 신규 `components/SegoeFluentIcon.tsx` 공유)로 바뀐다 — `PARTIAL` 성격의 시각 메모: Segoe Fluent Icons/Segoe MDL2 Assets 폰트가 없는 Linux/CI 에서는 PUA 코드포인트가 빈칸/tofu 로 보일 수 있고, 이는 의도된 정직한 성능저하다(프로프라이어터리 폰트 파일은 레포에 넣지 않음) — `pnpm` 권한 거부로 Claude 세션은 미실측, 오케스트레이터 실측 대기(`docs/migration-status.md` "Phase 40 verification"). **Phase 49**: `powerStatusMessage` 에러 문단이 `text-red-500` → `text-[var(--conn-critical)]` — Power ON/OFF 주변엔 대응 Critical TextBlock 이 없어(React 단독 어포던스) `LastLoadError` 계열 브러시로 간주, 기존 토큰 재사용(새 토큰 없음) — `pnpm` 권한 거부로 Claude 세션은 미실측, 오케스트레이터 실측(2026-10-02 ~14:35 KST): vitest **507**/83, cargo **584**, clippy clean (`docs/migration-status.md` "Phase 49 verification"). **Phase 53**: RelayWarning 경고 배너(`border-amber-300 bg-amber-50 … dark:border-amber-500/50 dark:bg-amber-500/10`)가 새 토큰 `--conn-caution-fg`/`--conn-caution-bg`(`SystemFillColorCautionBrush`/`SystemFillColorCautionBackgroundBrush`, `DeviceDetailPage.xaml:818`/`:820`)로 바뀐다 — 본문 텍스트(`:831`)는 `TextFillColorPrimaryBrush` 그대로 두고 배경/테두리만 caution 색을 쓴다 — 오케스트레이터 실측(2026-10-02 ~15:22 KST): vitest **512**/84, cargo **584**, clippy clean (`docs/migration-status.md` "Phase 53 verification") | `COVERED` |
| 계측 4칸 | `DeviceDetailPage.xaml:577-627` | `PowerTab/Metrics.tsx` | Vitest 자리표시자 | **`—` 하드코딩 유지**(§11-3 기본안) | `COVERED` |
| 파일 트리 | `DeviceDetailPage.xaml:850-883` | `FilesTab/{FileTree,fileTree}.ts(x)` | Vitest 8건 | 디렉터리 우선 정렬·경로 구분자 처리가 `get_files` 리스팅 순서와 같다 | `COVERED` |
| 파일 편집/저장/검증 | `DeviceDetailViewModel.cs:346-492` | `FilesTab/{FilesTab,FileEditor}.tsx` | §1-1,2,3,14 + Phase 54 1건 | 안전 로직 3종 + CRLF 정규화 + 길이 제한. **Phase 54**: 저장-차단 배너(`border-amber-500/50 bg-amber-500/10` + AlertTriangle `text-amber-500`)가 Phase 53 이 만든 `--conn-caution-fg`/`--conn-caution-bg`(`DeviceDetailPage.xaml:896-901` `InfoBar Severity="Warning"` 대응, 페이지-로컬 ThemeResource 없이 Severity 가 Fluent Caution 팔레트로 직접 매핑)로 바뀐다 — 새 토큰 없이 재사용, 메시지 텍스트 색은 그대로 둔다 — `pnpm` 권한 거부로 Claude 세션은 미실측, 오케스트레이터 실측 대기(`docs/migration-status.md` "Phase 54 verification") | `COVERED` |
| 터미널/로그 탭 | `DeviceDetailPage.xaml:925-935` (`Collapsed`) | 미이식 | 육안 | **탭이 없다**(§11-2 기본안) | `COVERED` |

### 2.3 설정

| 항목 | WinUI 참조 | Tauri 위치 | 검증 | 합격 기준 | 상태 |
|---|---|---|---|---|---|
| 연결 섹션 | `SettingsPage.xaml:32-128` | `routes/settings/ConnectionSection.tsx` | Vitest 2건 + 실기 | 포트 목록·연결/해제·가상 모드 토글. **Phase 27**: `serial_connect` 가 포트를 쥐고 모든 호출부가 그 하나를 빌려 쓴다(상시 연결 유지 — §4-1 참고). 소유권 의미는 `acc-xbee/tests/serial_session.rs` 6건이 고정한다. **포트 열거/실제 왕복은 여전히 실기 필요**. **Phase 47**: 상태 줄에 lucide `Plug`/`Unplug` + `boolToColorBrush`(`--conn-connected` #4CC980 / `--conn-disconnected` #808080) 크롬 칩 배선 — `BoolToColorBrushConverter` 패리티. ConnectionPopover(`--conn-success-fg`, Phase 45)와 달리 원본 호출부라 `--conn-connected` 유지. **Phase 48**: 에러 문단 `text-red-500` → `text-[var(--conn-critical)]`(Phase 35 토큰, 새 토큰 없음) — `SettingsPage.xaml` 에는 대응 Critical TextBlock 없음(React 단독 어포던스) | `HOST-DEFERRED` |
| 통신/Ping 섹션 | `SettingsPage.xaml:130-251` | `CommunicationSection.tsx` | Vitest 7건 + `ping_payload_preview` | 페이로드 미리보기 hex 12바이트가 WinUI `BuildPingPayloadPreview` 와 같다 | `COVERED` |
| 시간 동기화 카드 | `SettingsViewModel.cs:159-238` | `TimeSyncCard.tsx` | Vitest 4건 + `network_time_service.rs` 12건 | SNTP 서버 순차 폴백·보정값 부호·실패 시 PC 시계 유지 | `COVERED` |
| 앱 섹션(테마/언어) | `SettingsPage.xaml:253-291` | `AppSection.tsx` | Vitest 3건 + `i18n.test.tsx` | ko/en 전환, 테마 3값 정규화. `i18n.test.tsx` 는 전환만 확인하고 **키 집합 동수는 테스트가 없다** — Phase 13 에서 수동 확인만 했다(`en.json`/`ko.json` 각 343키, 양방향 결손 0) | `COVERED` |
| 파일/폴더 열기 | `SettingsPage.xaml.cs:45-92` | `routes/settings/index.tsx` 헤더 | 수동(Windows) | 설정 파일/폴더가 실제로 열린다 | `HOST-DEFERRED` |
| 저장 실패 알림 | 무음 `catch {}` | `ipc/settings.ts` → `invokeWithToast` (Phase 14a/18) | Vitest `ipc/invoke.test.ts` + `ipc/settings.toast.test.ts` | **§11-11 (a) 적용됨** — 저장/형제 뮤테이션 실패 시 토스트(의도적 개선; WinUI 무음과 다름). 부팅·순수 읽기는 무음 허용목록 유지 | `COVERED` |
| XBee 전용 연결 표면 | `SettingsViewModel.cs:83-100` (XAML 바인딩 없음) | 미이식 | 육안 | **UI 에 없다**(§11-5 기본안) | `COVERED` |
| 스캔 범위 정규화 | `SettingsService.cs:253-263` | `acc-core::AppSettings::normalized_scan_range` | §1-11 | §1-11 | `COVERED` |

> **메모**: `ScanDialog` 의 시작/끝 ID 입력은 WinUI 쪽 `NumberBox` 에도 `Minimum`/`Maximum` 이
> 없고 `ScanDialogViewModel` 도 클램프하지 않는다. 1~254 클램프는 **설정 영속화 경로**에만 있다.
> Tauri 의 `device_scan` 이 `clamp(1, 255)` 하는 것은 그 현행 동작과 같은 범위다 — 의도된 패리티다.

### 2.4 백엔드

| 항목 | WinUI 참조 | Tauri 위치 | 검증 | 합격 기준 | 상태 |
|---|---|---|---|---|---|
| 서버 선택 캐스케이드 | `BackendSettingsViewModel.cs:174-268` | `backend-settings/ServerPanel.tsx` | Vitest 5건 | Store→PC→Object 선택 시 하위 초기화 순서가 같다 | `COVERED` |
| 접속 정보 / API 키 | `BackendSettingsPage.xaml:127-171` | `ConnectionSection.tsx` | Vitest 2건 + `backend_api_key_store.rs` 7건 | 키는 **존재 여부만** 노출(§11-12 권장안 적용 — 의도된 차이) | `COVERED` |
| 로컬 설정 / 비교 | `BackendSettingsViewModel.cs:94-141` | `LocalPanel.tsx` | Vitest 2건 + `settings_comparison.rs` | 비교 결과 행 집합이 같다. **Phase 50**: SwVersion/StoreCountryCode/PcId 필드 메시지 + 비교 목록 mismatch 항목이 `text-red-500` → `text-[var(--conn-critical)]`(`BackendSettingsPage.xaml:251-252`/`283-289` 의 `*ComparisonMessage` 와 직접 대응, 새 토큰 없음); match 항목은 muted 유지 | `COVERED` |
| 오브제 매핑 표시/편집 | `BackendObjectMappingDialog.xaml` | `MappingList.tsx`, `MappingDialog.tsx` | Vitest 2+5+6+9건 | `localObjectId==0` 휴리스틱 동일. **Phase 50**: `MappingDialog.tsx` 의 `validationError` 문단이 `text-red-500` → `text-[var(--conn-critical)]`(`BackendObjectMappingDialog.xaml:74` `ValidationMessage` 와 직접 대응, 새 토큰 없음) | `COVERED` |
| 등록 위저드 (3단계) | `BackendRegistrationViewModel.cs` (513줄) | `RegistrationWizard/` | Vitest 4+8+5건 | 단계 검증 규칙·`invariantFloat` 포맷·**부분 실패 롤백 없음**(§11-10 기본안). **Phase 50**: `statusMessage` 에러 문단이 `text-red-500` → `text-[var(--conn-critical)]` — `BackendRegistrationDialog.xaml:182-184` 의 `StatusMessage` 는 `Foreground` 없이 기본색이라(정직한 공백) Fluent-critical 일관성을 위한 재토큰화, 새 토큰 없음 | `COVERED` |
| API 키 시작 프롬프트 | `App.xaml.cs:39-63` | `shell/useBackendApiKeyBoot.ts` | Vitest 4건 | 키 없으면 프롬프트 + 백엔드 태스크 미기동(§1-10). **Phase 50**: `ApiKeyPromptDialog.tsx` 저장 실패 `error` 문단이 `text-red-500` → `text-[var(--conn-critical)]` — `BackendApiKeyPromptDialog.xaml` 에는 대응 Critical TextBlock 없음(React 단독 어포던스), 기존 토큰 재사용 | `COVERED` |
| 서버 모니터 | `ServerMonitorPage.xaml` | `routes/server-monitor/` | Vitest 5+6건 + `traffic_state.rs` | 100건 링버퍼·카운터·내보내기 포맷 | `COVERED` |
| REST / SSE 실서버 왕복 | `Backend*Service.cs` | `acc-backend` | 실서버 | 실제 백엔드에 붙여 Store/PC/Object CRUD + SSE 재연결 | `HOST-DEFERRED` |

### 2.5 시리얼 모니터

| 항목 | WinUI 참조 | Tauri 위치 | 검증 | 합격 기준 | 상태 |
|---|---|---|---|---|---|
| Serial 탭 | `SerialMonitorPage.xaml:81-127` | `routes/serial-monitor/{SerialMonitorPage,TrafficList,TrafficRow}.tsx` | Vitest 5+2+16건 | 10,000행 상한·오래된 것부터 폐기·75ms 배칭(§1-13) | `COVERED` |
| Packets 탭 | `SerialMonitorPage.xaml:129-212` | `PacketsTab.tsx`, `PacketRow.tsx` | Vitest 5건 + `binary_packet_decoder.rs` | 디코딩 요약 문자열·6개 필터·파싱 오류 집계가 같다. 필터 값은 **언어 비의존**(R8, 의도된 개선). 파싱 오류 빨강(⚠/요약/상세)은 WinUI 에 없는 React 전용 어포던스 — Phase 46 에서 `--conn-critical` 로 테마 토큰화 | `COVERED` |
| COM Raw 탭 | `SerialMonitorPage.xaml:214-275` | 탭 분기 | Vitest + `acc-core/tests/traffic_tap.rs` | 기본 OFF·capture 게이트 | `COVERED` |
| 툴바/검색/내보내기 | `SerialMonitorViewModel.cs:494-651` | `{Toolbar,StatusBar,export}.ts(x)` | Vitest `serialTraffic.test.ts` 6건 | 내보내기 텍스트 포맷이 바이트 단위로 같다. **Phase 44**: StatusBar LIVE 배지 글자/점이 하드코딩 `hsl(142_71%_45%)` 대신 `--conn-success-fg`(`SystemFillColorSuccessBrush`) | `COVERED` |
| 별도 창 | `SerialMonitorWindow.xaml` | 단일 창 라우트 | 육안 | **창이 아니라 라우트**(§11-7 기본안 R9 — 의도된 차이) | `COVERED` |
| 상태바 "연결됨" | 하드코딩(바인딩 없음) | **이식하지 않음**(정적 점 삭제) | 육안 | §11-8 미결정 — 현행 WinUI 도 가짜 "연결됨". 실제 연결 반영은 (a), 계속 생략은 현 상태와 동치 | `COVERED` |
| 전송 계층 로그 회수 | 구독자 없음(유실) | `tracing` → 파일 | 수동: CRC 실패 유발 | Phase 11 verification 참고. **의도된 개선** | `COVERED` |

### 2.6 운영시간 / 릴리즈 노트

| 항목 | WinUI 참조 | Tauri 위치 | 검증 | 합격 기준 | 상태 |
|---|---|---|---|---|---|
| 서버 패널 | `OperatingHoursSyncViewModel.cs:305-341` | `routes/operating-hours/ServerPane.tsx` | Vitest `ServerPane.test.tsx` 46건 + `ApplyToDaysForm.test.tsx` 56건 + `DayTimeline.test.tsx` 7건 + `diff.test.ts` 15건 | 7일 편집·휴무 0/0 전송·캐시 폴백 표시(§1-9). **추가(WinUI 에는 없음)**: 표 위 `ApplyToDaysForm` — 시간(오픈/마감, 또는 휴무)을 먼저 입력하고 요일을 골라 "선택한 요일에 적용"을 누르면 고른 요일의 행에만 쓴다(`setServerDays`). 화면의 표만 바꿀 뿐 서버 저장도 장치 전송도 하지 않으며 전송 게이트(`selectCanSendToDevices`)는 그대로다. **Phase 42**: 패널 상단 보더가 `--ops-server-panel-border` 토큰(`OpsServerPanelBorderBrush` — 라이트/다크 동일 `#22c55e`). **Phase 43**: SERVER·UI 캡션 칩 + Load 버튼 Foreground 가 `--ops-server-accent` 토큰(`OpsServerAccentBrush` — 라이트 `#16a34a`/다크 `#4ade80`, 이전엔 두 표면 모두 React 에 없던 패리티 갭). **Phase 52**: 같은 캡션 칩의 배경이 `--ops-server-chip-bg` 토큰(`OperatingHoursSyncPage.xaml:139` 정적 `Border Background` 리터럴 — ThemeResource 아님, 라이트/다크 동일 `#223a2b`). **Phase 59**: Load 버튼 `Background` 가 `--ops-server-load-bg`(`OperatingHoursSyncPage.xaml:166` 정적 `#173922`, 라이트/다크 동일) — Phase 43 border+foreground 유지, Push fill 없음. **sched-audit G3(S6, 의도적 이탈)**: 카드당 주 버튼 1개 — Push=default, Load=평범한 outline(`--ops-server-load-bg` 토큰 삭제). **Phase 61**: Load/Push 선두 `SegoeFluentIcon` E896/E898 (13px). **운영시간 v2(T-3 R1–R7, 의도적 이탈)**: WinUI 의 카드 2개 나란히(`OperatingHoursSyncPage.xaml:117-645`) → **카드 하나·두 열**(같은 요일이 같은 높이, 열 머리 2px 녹/청 선이 패널 보더 토큰을 이어받음). 매장 ID 는 별도 행이 아니라 메타줄(매장명 · ID · 시간대 · 수정일 · 상태 칩). Push 버튼 = 하단 sticky 동작 바. **추가(WinUI 에는 없음)**: 요일별 수정 표시(`N개 요일 수정됨` + 행 막대), 되돌리기(Ctrl+Z, 연속 편집 묶음, 최대 50단계)·모두 되돌리기·행 메뉴 `이 요일 되돌리기`, 미저장 편집 시 불러오기 덮어쓰기 확인, 설정 탭/사이드바/도움말 링크 이탈 확인(제목 표시줄·창 닫기는 미가드), Push 성공 후 `서버에 저장됨 · HH:mm` 칩, 일괄 패널을 표 위로(접기, `acc:opsBulkOpen`, 기본 펼침)·빠른 선택(평일/주말/매일)·행 메뉴 `이 시간으로 여러 요일 설정`, 주간 타임라인(편집 열 ≥40rem), 오버나이트(마감<오픈) **비차단** 경고 | `PARTIAL` |
| 장치 패널 | `OperatingHoursSyncViewModel.cs:343-436` | `DevicePane.tsx` | Vitest `DevicePane.test.tsx` 115건 + `operating_hours_protocol.rs` 14건 | 43B 고정 페이로드·체크섬(§1-8)·diff 판정. **Phase 33**: 상태 배지가 `opsDeviceStatusBadgeBrush` 불투명 토큰 + 흰 글자(`OpsDeviceStatusBadgeToBrushConverter` 패리티). **Phase 42**: 패널 상단 보더가 `--ops-device-panel-border` 토큰(`OpsDevicePanelBorderBrush` — 라이트 `#60a5fa`/다크 `#3b82f6`, 이전엔 다크에서도 `#60a5fa` 였던 패리티 갭 수정). **Phase 43**: DEVICE 캡션 칩 + Send-one 버튼 Foreground 가 `--ops-device-accent` 토큰(`OpsDeviceAccentBrush` — 라이트 `#2563eb`/다크 `#60a5fa`, 이전엔 두 표면 모두 React 에 없던 패리티 갭). **Phase 52**: 같은 캡션 칩의 배경이 `--ops-device-chip-bg` 토큰(`OperatingHoursSyncPage.xaml:373` 정적 `Border Background` 리터럴 — ThemeResource 아님, 라이트/다크 동일 `#1d3149`). **Phase 57**: Compare-all `--ops-warning`. **Phase 60**: Send-one/Send-all `--ops-device-send-*-bg`. **sched-audit G3(S6/S7, 의도적 이탈)**: Send-one=default, Send-all·Compare 2개=중립 outline(`--ops-device-send-*-bg`/`--ops-warning` 토큰 삭제); 상태 배지 글자는 `opsDeviceStatusBadgeTextBrush`(ok/diff/err `--ops-status-badge-fg` 검정, idle `--foreground`) — 흰 글자는 대비 1.7:1. **Phase 61**: Send/Compare 선두 `SegoeFluentIcon` E898/E8F1/E8AB. **운영시간 v2(T-3, 의도적 이탈)**: 요일 라벨 열 제거(편집 열과 행 공유, 오픈/마감/상태 3칸), 행 전체 하이라이트(`OpsDiffHighlightConverter`) 유지 + **필드 단위** `≠` 강조와 상태 칸 `… 다름`, diff 판정이 편집 즉시 재계산(WinUI `RefreshDeviceDiffs` 는 로드/저장 때만), 범위·다시 읽기는 도구줄, 전송·비교 4버튼은 하단 sticky 바, **전체 전송 확인창**(범위·대수·7일 요약·미저장 포함 안내; WinUI 는 즉시 실행), 실패 장치 ID 칩(누르면 그 장치 선택+읽기), 최근 전체 비교 현황 줄 + `결과 다시 보기`, 전체 비교 진행 막대 indeterminate(WinUI `BatchProgressValue` 는 비교에서 갱신 안 됨), 단건 전송 결과 현지화(`#NNN에 보냈습니다`/`…보내지 못했습니다`, 원문은 title) | `COVERED` |
| 비교 다이얼로그 | `OperatingHoursCompareDialog.xaml` | `CompareDialog.tsx` | Vitest 6건 | 단건/일괄 모드 결과 집합이 같다. **Phase 33**: 상태 칩이 `opsCompareStatusBrush` 불투명 토큰 + 흰 글자(`OpsCompareStatusToBrushConverter` 패리티). **Phase 39**: 요약 통계 일치/불일치/응답없음 카운트 숫자도 같은 `opsCompareStatusBrush`(XAML 요약 `Foreground` 리터럴과 동일 토큰) — 더 이상 `text-[#16a34a]`/`text-[#b45309]`/`text-[#b91c1c]` 근사치가 아니다. **운영시간 v2(추가)**: 닫은 뒤에도 장치 열의 `결과 다시 보기`로 재오픈 가능. 대화상자 내용은 무변경 | `COVERED` |
| 한국어 하드코딩 추출 | VM/XAML 전반 | `i18n/*.json` | `i18n.test.tsx` | 문구가 같다(**의도된 개선**: 하드코딩 → i18n) | `COVERED` |
| 헤더 뒤로 버튼 | 핸들러 미연결 — **동작 안 함** | 미이식 | Vitest(`OperatingHoursPage.test.tsx`) | **버튼이 없다**(§11-4 결정 대기, 현행도 동작 안 함) | `COVERED` |
| 자동 동기화 (매시 정각) | `OperatingHoursAutoSyncService.cs`, `AutoSyncBadge`(60초 카운트다운) | 미이식 — **의도적 제거** | cargo `acc-backend/tests/no_auto_operating_hours_send.rs` 9건 + Vitest `test/no-auto-operating-hours-send.test.ts`·`OperatingHoursPage.test.tsx` | WinUI 는 시작 직후와 매시 정각에 서버 스케줄을 스캔 범위 전체 장치에 SET_OPERATE_TIME 으로 썼고, 불러오기 성공 뒤 "자동 동기화까지 N초" 배지를 띄웠다. Tauri 는 **둘 다 없다**(**의도된 차이** — 무인 쓰기가 현장에서 설정한 스케줄을 덮어쓸 수 있다). 운영시간은 운영시간 화면의 "이 장치에 보내기"/"전체 전송"을 눌렀을 때만 장치에 간다. 인터넷 시간 동기화(SNTP, 1시간 주기)는 별개 작업이라 그대로다 | `COVERED` |
| 릴리즈 노트 | `ReleaseNotesViewModel.cs`, `ReleaseNotesCatalog.cs` | `routes/release-notes/`, `src/data/release-notes.ts` | Vitest 5+8건 | 버전별 항목이 같고 최신 버전이 `tauri.conf.json` 과 일치 | `COVERED` |

### 2.7 셸 / 배경 / 패키징

| 항목 | WinUI 참조 | Tauri 위치 | 검증 | 합격 기준 | 상태 |
|---|---|---|---|---|---|
| 앱 시작 7단계 | `App.xaml.cs:27-63` | `lib.rs` setup + `background.rs` | `service_supervisor.rs` 9건 + Vitest 5건 | 순서 동일, API 키 게이트(§1-10) | `COVERED` |
| 앱 종료 정리 | `MainWindow.xaml.cs:358-371` | `background::stop_backend_services` | `service_supervisor.rs` 4건 | 모든 태스크 취소, 멱등 | `COVERED` |
| SNTP 주기(1h) / 대시보드(5s) / SSE(5s 재연결) | `App.xaml.cs:33` 외 | `background.rs`, `acc-backend::{dashboard_sync,sse}` | cargo 8+29건 | 주기·재연결 백오프가 같다 | `COVERED` |
| 설정 1회 이관 (레거시 → Tauri) | `SettingsService` 경로 | `acc-core::migrate` | `settings_migration.rs` 14건 | 실제 레거시 설정이 있는 PC 에서 1회 이관 (**R4**) | `HOST-DEFERRED` |
| 패키징 NSIS/MSI + 서명 + 업데이터 | MSIX | `tauri.conf.json` | `release-config.test.ts` 12건 | 설치→실행→업데이트 왕복 (Phase 12 이연) | `HOST-DEFERRED` |

---

## 3. 이 호스트에서 확인할 수 없는 것 (어떻게 확인하는가)

| # | 항목 | 필요 환경 | 절차 |
|---|---|---|---|
| D1 | **프로토콜 골든 캡처 비교** | 실장치 + COM 포트 + 현행 WinUI 앱 | ① WinUI 앱의 시리얼 모니터에서 PING / GET_FILE / SAVE_FILE / SET_OPERATE_TIME / POWER_CTRL 왕복을 캡처해 hex 로 내보낸다. ② `app/src-tauri/crates/acc-protocol/tests/golden/<command>.txt` 로 저장(한 줄 = 한 프레임, `TX `/`RX ` 접두). ③ 같은 입력으로 `acc_protocol::packet_decoder` 디코딩 결과를, 송신은 `serializer::encode_*` 출력을 대조하는 테스트를 추가한다. **골든 파일 없이 기대값을 짜내지 않는다** — 그러면 테스트가 구현을 베낀 것이 된다 |
| D2 | 실장치 COM 스모크 (PING/스캔/파일/릴레이/운영시간) | 실장치 + Windows | 가상 모드 OFF → 포트 연결 → §2 의 각 행을 WinUI 와 **같은 장치에** 번갈아 붙여 비교 (migration-plan §2.4-2) |
| D3 | §1-15 실장치 침묵 확인 | 실장치 2대 이상 | `tar_id=0xFF` 프레임 송신 후 응답 프레임이 0건인지 시리얼 모니터로 확인 |
| D4 | 설정 이관 실기 검증 (**R4**) | 현행 설정이 있는 현장 PC | 레거시 `app-settings.json`/`backend-settings.json`/Credential Manager 키가 있는 상태에서 Tauri 앱 첫 실행 → 값·API 키가 그대로 읽히는지 |
| D5 | Windows Credential Manager 실기 | Windows | WinUI `PasswordVault` 로 저장한 키를 `keyring` 이 읽는지 (Phase 8 이연) |
| D6 | 시리얼 포트 열거 / 파일·폴더 열기 | Windows | `list_serial_ports` 가 장치명을 포함해 열거하는지, `settings_open_*` 가 실제로 열리는지 |
| D7 | NSIS/MSI 설치 → 업데이트 왕복 + 서명 검증 | Windows + 인증서 + 배포 호스트 | [release-process.md §3.4–3.6](./release-process.md) |
| D8 | 업데이터 pubkey / endpoint 제품값 | 제품 결정 | [release-process.md §2.2–2.3](./release-process.md) |
| D9 | ARM64 지원 여부 (§11-13) | 제품 결정 | [release-process.md §7](./release-process.md) |
| D10 | **현장 파일럿 2주 무사고** | 현장 PC | D1–D7 통과 후 시작. 기간 중 WinUI 버전을 롤백 경로로 유지(§5) |
| D11 | `legacy-winui/` 동결 선언 | D10 완료 | 파일럿 완료 전에는 **선언하지 않는다** |

§11 BLOCKED 15개 제품 결정은 [migration-status §11](./migration-status.md) 에 그대로 남아 있다.
이 체크리스트는 그중 어느 것도 결정하지 않는다.

---

## 4. 확인된 패리티 갭

Phase 13 감사에서 **새로 확인한** 두 건이다. 둘 다 순수 로직은 이미 이식·테스트돼 있었고,
그것을 호출하는 **앱 크레이트 배선이 빠져 있었다**. **Phase 25 에서 둘 다 배선했다** →
`GAP` → `PARTIAL`. `PARTIAL` 로 남는 이유는 단 하나다: 앱 크레이트가 이 호스트에서
빌드되지 않아(§0 "게이트 실행") 서비스 구성/대여 코드(Phase 25 의 `build_service`, Phase 27
이후의 `new_service`/`live_service`) 자체는 코드 리뷰로만 확인됐다.
배선이 의존하는 계약은 전부 호스트에서 돌아가는 크레이트 테스트로 고정했다.

### 4-1. §10-5 — 장치 ID 단위 명령 게이트가 커맨드 간에 작동하지 않는다 → Phase 25 배선

- **현행(WinUI)**: `SerialService` 가 DI 싱글턴이고 `DeviceCommandGate` 를 하나 들고 있다.
  같은 장치로 가는 두 명령은 전역적으로 직렬화된다.
- **Phase 13 당시 Tauri**: `DeviceCommandGate` 는 `SerialService` 가 **직접 소유한** 필드였고,
  `build_service()` 는 커맨드 호출마다 새 `SerialService` 를 만들었다 (호출 지점 18곳).
  새 서비스 = 빈 게이트 → 동시에 들어온 두 IPC 호출이 같은 장치에 겹쳐 나갈 수 있었다.
  실장치 모드에서 `SerialPortLink::open` 이 같은 COM 포트를 두 번 열지 못해 **우연히** 두 번째
  호출이 막히기도 했지만, 그것은 게이트가 아니라 OS 의 포트 배타 접근이고 에러 경로가 다르다.
- **Phase 25 해소**: 게이트 소유권을 `Arc<DeviceCommandGate>` 로 바꾸고
  (`crates/acc-xbee/src/serial.rs`, `SerialService::with_shared_gate`),
  `AppState::command_gate` 에서 한 번만 만들어
  (`app/src-tauri/src/state.rs`) `build_service` 가 만드는 **모든** 서비스에 꽂는다
  (`app/src-tauri/src/commands/device.rs`). 서비스는 여전히 호출마다 새로 만들지만
  장치별 세마포어 맵은 하나다.
- **호스트에서 고정한 것**: `acc-xbee/tests/serial_service.rs` 2건 —
  `a_shared_gate_is_one_gate_for_every_service_built_from_it` (한 서비스가 만든 세마포어를
  다른 서비스가 본다 / 공유하지 않은 서비스는 빈 맵을 유지한다),
  `a_shared_gate_blocks_a_second_service_on_the_same_device` (퍼밋이 잡혀 있는 동안 공유
  서비스의 같은 장치 명령은 진입하지 못하고, 다른 장치 ID 와 **사설 게이트 서비스**(옛 모양)는
  막히지 않는다 — 옛 버그를 그대로 문서화).
- **Phase 27 — 상시 연결 유지도 닫혔다**: ~~`serial_connect` 는 "탐색 전용"~~ → 이제
  `AppState::live_serial`(`tokio::sync::Mutex<acc_xbee::SerialSession<AnyLink, SystemClock>>`) 가
  연결된 `SerialService` **하나**를 쥐고, `commands::device::live_service(&AppState).await` 가
  IPC 커맨드 20곳·상태/모터 폴링·SSE 전원 싱크에 그것을 빌려 준다. 이것은 게이트 패리티의
  전제가 **아니었다**(게이트는 포트와 무관하게 동작한다) — 그래서 Phase 25 와 분리해 처리한
  것이고, 게이트는 Phase 27 이후에도 `AppState` 소유로 남는다: **재연결이 서비스를 새로
  만들기 때문에** 게이트가 서비스보다 오래 살아야 장치별 세마포어 맵이 하나로 유지된다.
  호스트 고정: `acc-xbee/tests/serial_session.rs` 6건(열림 1회 / 재사용 / 해제 / 교체 전 해제 /
  실패 시 빈 세션) — `docs/migration-status.md` "Phase 27 verification" 참고.
- **남은 것**: 앱 크레이트 배선의 컴파일·런타임 검증뿐이다 (`live_service` 호출 20곳,
  `serial_connect`/`serial_disconnect`/`set_virtual_mode` 의 세션 소유/해제). 이 호스트에서
  앱 크레이트가 빌드되지 않으므로(§0) 코드 리뷰로만 확인했다 → `PARTIAL` 유지, §3 D1(Windows
  빌드)에서 확인한다.

### 4-2. §10-7 — PING 페이로드에 시간이 실리지 않는다 → Phase 25 배선

- **현행(WinUI)**: `SerialService.BuildTimedPingRequestPacket` 이
  `PingTimePayloadFactory.Create(PingCountryCode, PingTimeZoneId, _networkTimeService.UtcNow)` 로
  12바이트 시간 페이로드를 만들어 **모든** PING 에 싣는다 (`SerialService.cs:355-365`,
  조건 분기 없음). 장치가 이것으로 시계를 맞춘다.
- **Phase 13 당시 Tauri**: 주입 지점(`PingTimeSource`), 페이로드 생성 함수
  (`acc_core::timezone::create_ping_time_payload`), SNTP 보정 시계
  (`acc_core::time_sync::NetworkTimeService::utc_now`) 가 전부 이식·테스트돼 있었는데
  `build_service()` 가 **두 분기 모두 `Box::new(|| None)` 을 넘겼다** → PING 은 항상
  페이로드 없이 나갔다.
- **Phase 25 해소**: `commands::device::ping_time_source(&AppState)` 가
  `Arc<Mutex<AppSettings>>` + `Arc<NetworkTimeService>` 핸들을 쥔 클로저를 만들어
  가상/실장치 **두 분기 모두**에 꽂는다. 값을 미리 스냅샷하지 않고 **PING 마다 다시 읽는다** —
  설정 화면이 국가 코드/타임존을 바꿀 수 있고 "지금" 은 어차피 움직이기 때문이다.
  잠금 순서도 고정했다: 설정 락 안에서 두 문자열만 복사한 뒤
  (`ping_time_inputs`) 락을 놓고 `utc_now()` 를 부른다.
- **호스트에서 고정한 것**: 페이로드 자체는 이미 `acc-core` 36건이 고정하고 있고,
  `acc-xbee/tests/serial_service.rs` 에 `every_ping_rebuilds_its_time_payload_from_the_source`
  (소스를 PING 마다 다시 읽는다 — 한 번 캡처해 두면 깨진다) 를 추가했다.
  `ping_without_a_time_source_is_payload_less` 는 **주입이 없을 때** 의 동작으로 남겨 뒀다
  (테스트 전용 경로이며, 더 이상 앱의 동작이 아니다).
- **남은 것**: `ping_time_source` / `build_service` 배선의 컴파일·런타임 검증 (앱 크레이트).
  대시보드 시간 동기화 배지(§2.1)는 이것과 **별개**였다 — 페이로드 주입(G2)과 배지 신호는
  서로 다른 배선이다. **Phase 26 에서 배지 쪽도 닫혔다**: `stores/timeSyncStore.ts` 가 기동 시
  `get_time_sync_status` 를 읽고, 신규 `useTimeSyncEvents.ts` 가 `time://sync-status`
  (`time_sync_now`/1시간 루프 공통 emit)를 구독해 반영한다 — §2.1 참고.
- **덧붙여 고친 것**: `commands/ops.rs::current_utc_offset_minutes` 의 "PING 페이로드가 이미
  쓰는 것과 같은 조합" 이라는 주석은 Phase 13 시점에 거짓이었다. 이제 참이고, 두 경로가
  같은 `ping_time_inputs` 스냅샷을 쓰도록 바꿨다.

---

## 5. 전환 (cutover) / 롤백

### 5.1 전환 전제조건 (전부 충족돼야 전환)

1. §0 의 네 게이트 통과 (vitest / cargo test / clippy / typecheck+lint).
2. §1 의 15개 항목에 `GAP` 이 없다 — Phase 25 에서 §4-1·§4-2 를 배선해 **충족**.
   남은 `PARTIAL` 3건(#5·#7·#9)은 앱 크레이트가 이 호스트에서 빌드되지 않는 제약이고,
   §3 D1(Windows 빌드)에서 확인한다.
3. §3 의 D1–D7 완료.
4. §11 BLOCKED 중 전환에 영향 있는 항목 결정: #13(ARM64), #2·#5(이식 제외 확정),
   #11·#12(알림/키 노출 방침).
5. §3 D10 파일럿 2주 무사고.

> 현재 시점에서 **전환 가능 상태가 아니다.** 1·2번은 통과, 3·4·5번은 미착수.

### 5.2 기본 자세 — "WinUI 를 계속 쓴다"

파일럿이 끝날 때까지 현장 PC 의 **기본 앱은 WinUI(MSIX)** 다. Tauri 는 같은 PC 에
**병행 설치**해서 같은 장치에 번갈아 붙여 비교한다(migration-plan §2.4-2).
두 앱은 설정 파일 경로가 다르므로 공존이 안전하다 — 단, **같은 COM 포트를 동시에 열 수 없으므로**
한쪽을 연결 해제한 뒤 다른 쪽을 붙인다.

### 5.3 Tauri 롤백 절차

전환 후 문제가 생겼을 때. 되돌릴 수 없는 단계가 없도록 순서를 정했다.

| 순 | 조치 | 비고 |
|---|---|---|
| 1 | Tauri 앱 종료 — 트레이/백그라운드 태스크까지 (`stop_backend_services` 가 종료 이벤트에서 돈다) | COM 포트를 놔줘야 WinUI 가 연결할 수 있다 |
| 2 | 배포 호스트의 업데이터 JSON 에서 문제 버전을 **내린다** (`latest.json` 을 직전 버전으로 되돌림) | 다른 PC 가 자동 업데이트로 같은 버전을 받는 것을 먼저 막는다. [release-process.md §3.5](./release-process.md) |
| 3 | WinUI(MSIX) 앱 실행 — 제거 없이 그대로 남아 있다 | 설정/API 키는 WinUI 쪽 저장소에 그대로 있다 |
| 4 | 운영시간이 장치에 잘못 써졌는지 확인 | WinUI 운영시간 화면에서 서버 → 장치 재전송. 체크섬(§1-8)으로 확인 |
| 5 | 릴레이 상태 확인 | 각 장치 전원 탭에서 실제 릴레이 상태와 표시가 맞는지 |
| 6 | Tauri 앱 제거 (선택) | 설정 파일은 남겨 둔다 — 원인 분석에 쓴다 |
| 7 | 로그 수집 | Tauri 쪽 `tracing` 파일 로그(Phase 11) + 시리얼 모니터 내보내기. WinUI 는 파일 로그가 없다 |

**장치에 남는 영구 변화**는 두 가지뿐이다: ① `SET_OPERATE_TIME` 으로 쓴 운영시간,
② `POWER_CTRL` 로 바꾼 릴레이 상태. 둘 다 위 4·5 단계로 되돌릴 수 있다.
파일 저장(`SAVE_FILE`)은 사용자가 명시적으로 한 경우에만 일어난다.

### 5.4 롤백이 **불가능해지는** 지점

- `legacy-winui/` 동결 선언(§3 D11) 이후에도 **코드는 남는다** — 빌드 가능 상태를 유지한다.
  진짜 돌아올 수 없게 되는 것은 WinUI MSIX 를 현장 PC 에서 **제거**하고 인증서를 폐기한 뒤다.
  그 시점은 파일럿 2주 + 추가 안정화 기간 뒤로 둔다. 이 문서는 그 날짜를 정하지 않는다.

### 5.5 Windows 쪽 이연 항목이 롤백에 미치는 영향

- **업데이터 미검증(D7)**: 자동 업데이트가 실패하면 수동 재설치로 떨어진다.
  롤백 2단계가 "JSON 을 되돌린다" 인 이유다 — 클라이언트 쪽 되돌리기 수단이 아직 없다.
- **서명 미검증(D7)**: 서명이 거부되면 설치 자체가 안 되므로 롤백이 필요 없다(전환 전에 막힌다).
- **파일럿 미완(D10)**: 그래서 §5.2 의 "기본 앱은 WinUI" 가 현재 유효한 유일한 전환 상태다.
