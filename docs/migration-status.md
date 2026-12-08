# Migration Status — 기능별 진행 현황

관련 문서: [migration-plan.md](./migration-plan.md) · [architecture.md](./architecture.md) ·
[xaml-inventory.md](./xaml-inventory.md) · [feature-inventory.md](./feature-inventory.md) ·
[parity-checklist.md](./parity-checklist.md)

## 상태 값

| 상태 | 의미 |
|---|---|
| `NOT_STARTED` | 분석은 끝났고 구현 착수 전 |
| `ANALYZING` | 분석 중 (Phase 1–3) |
| `IMPLEMENTING` | 구현 중 |
| `TESTING` | 구현 완료, 검증 중 |
| `DONE` | 패리티 검증까지 완료 |
| `BLOCKED` | 선행 조건 또는 결정 대기로 진행 불가 |

## 현재 시점 요약 (2026-10-01, Phase 1–3 완료)

- 분석 산출물 4개 문서 작성 완료 → 관련 행은 `DONE`.
- Phase 4(스캐폴드) 완료, Phase 5a(`acc-protocol` 이식) 검증 완료 → 프로토콜 행은 `DONE`
  (`cargo test` 120건 / `clippy -D warnings` PASS — 아래 "Phase 5a verification" 참고).
- Phase 5b(`acc-link` 이식) 검증 완료 → CRC16 / Fragment / 송신기 / 수신기 / 세션 행은 `DONE`
  (`cargo test` 61건 / `clippy -D warnings` PASS — 아래 "Phase 5b verification" 참고).
- Phase 5c(`acc-core` 가상 장치 + `Device` + PONG 투영 이식) 구현 완료 → 해당 3개 행은 `TESTING`
  (`cargo test` 43건 / `clippy -D warnings` PASS — 아래 "Phase 5c verification" 참고).
  `acc-core` 의 나머지(설정 / 타임존 / SNTP)는 Phase 8 에서 이식, 트래픽 탭은 `NOT_STARTED`.
- Phase 6a(`acc-xbee` API Mode 2 + 시리얼/게이트 이식) 구현 완료 → XBee 프레임 / XBee 장치 /
  시리얼 포트 I/O / 명령 게이트 / 응답 상관 5개 행은 `DONE`
  (`cargo test` 59건 / `clippy -D warnings` / `fmt --check` PASS — 아래 "Phase 6a verification" 참고).
- Phase 6b(`XBeeService` + `SerialService` 오케스트레이션 이식) 구현 완료 → XBee 서비스 /
  시리얼 서비스 2개 행은 `TESTING` (`cargo test -p acc-xbee` 89건 / `clippy -D warnings` /
  `fmt --check` PASS — 아래 "Phase 6b verification" 참고). 실장치 COM 스모크, 트래픽 탭,
  운영시간 호출, 시리얼 모니터 UI 연결은 계속 이연.
- Phase 7(`acc-backend` REST/SSE 클라이언트 + DTO 이식) 구현 완료 → 백엔드 DTO / HTTP 요청
  빌더 / Store·PC·Object CRUD / 로그 업로드 / Device→DTO 매핑 / SSE / object ID 해석 /
  설정 비교 / 트래픽 탭 12개 행은 `TESTING` (`cargo test -p acc-backend` 101건 /
  `clippy --all-targets -D warnings` / `fmt --check` PASS — 아래 "Phase 7 verification" 참고).
  실서버 스모크, 트래픽 UI 페이지, keyring/설정 영속화는 계속 이연.
- Phase 8(`acc-core` 설정 / 비밀값 / 타임존 / SNTP / 운영시간 캐시 / 1회 이관 이식) 구현 완료 →
  §4 의 8개 행은 `TESTING` (`cargo test -p acc-core` 134건(기존 43 + 신규 91) /
  `clippy --all-targets -D warnings` / `fmt --check` PASS — 아래 "Phase 8 verification" 참고).
  **Windows Credential Manager 실기 검증**(PasswordVault 로 저장한 키를 `keyring` 이 읽는지),
  Tauri 경로 주입, 프런트 스토어는 계속 이연. §4 의 "시간 표시 포맷터" 행은 TS 대상이라 Phase 9.
- Phase 9f(장치 상세 전원 탭 + 슬라이드-투-언락 + 릴레이 안전 잠금) 구현 완료 → §6 의 전원 릴레이 /
  계측 4칸 / 슬라이드-투-언락 3개 행은 `TESTING` (`pnpm typecheck`/`lint` PASS, `pnpm test` 141건
  PASS(신규 31건) / `cargo test -p acc-protocol` 156건(신규 7) / `-p acc-xbee` 101건(신규 2) /
  `clippy -p acc-core -p acc-xbee --all-targets -D warnings` PASS — 아래 "Phase 9f verification"
  참고). **R3 완화 적용**: 해제 상태 + 15초 유효창 판정이 Rust (`acc_protocol::relay`) 에 있고
  `device_power_ctrl` 이 그것을 통과하지 못하면 장치에 아무것도 보내지 않는다. 앱 크레이트
  컴파일 검증은 9a–9e 와 같은 이유로 계속 이연.
- Phase 9g(설정 화면 잔여분 — 통신/Ping, 시간 동기화 카드, 앱 섹션, 파일/폴더 열기) 구현 완료 →
  §6 의 해당 4개 행은 `TESTING` (`pnpm typecheck`/`lint` PASS, `pnpm test` 156건 PASS(기존 141 +
  신규 15: `ConnectionSection.test.tsx` 1(분리) / `CommunicationSection.test.tsx` 7 /
  `TimeSyncCard.test.tsx` 4 / `AppSection.test.tsx` 3) / `cargo test -p acc-core` 151건(기존 146 +
  신규 5: `ping_time_settings.rs` 2 / `network_time_service.rs` 3) /
  `clippy -p acc-core -p acc-xbee --all-targets -D warnings` PASS — 아래 "Phase 9g verification"
  참고). `routes/settings/index.tsx` 는 Connection/Communication/App 3개 섹션의 컴포저가 됐다.
  XBee 전용 연결 표면은 여전히 `BLOCKED`(건드리지 않음). 앱 크레이트 컴파일 검증은 9a–9f 와
  같은 이유로 계속 이연.
- Phase 9h(백엔드 설정 메인 패널 — 서버 선택 캐스케이드/접속 정보·API 키/로컬 설정·비교/오브제
  매핑 표시) 구현 완료 → §4.2 item 9 의 네 행은 `TESTING` (`pnpm typecheck`/`lint` PASS,
  `pnpm test` 178건 PASS(기존 156 + 신규 22) / `cargo test -p acc-backend -p acc-core
  -p acc-protocol -p acc-xbee` 회귀 없음(이번 작업은 네 크레이트의 기존 소스를 건드리지 않았다)
  / `clippy -p acc-core -p acc-backend -p acc-xbee --all-targets -D warnings` PASS — 아래
  "Phase 9h verification" 참고). 신규 `commands/backend.rs` 7개 커맨드 + `AppState.backend_settings`
  필드 + `acc-backend` 를 앱 크레이트 의존성에 추가. **범위를 메인 패널 4개로 제한** — 등록
  위저드(3단계) / 오브제 매핑 편집 다이얼로그 / API 키 시작 프롬프트 / 서버 모니터는 그대로
  `NOT_STARTED`. 앱 크레이트 컴파일 검증은 9a–9g 와 같은 이유로 계속 이연.
- Phase 9i(백엔드 등록 위저드 3단계 / 오브제 매핑 편집 다이얼로그 / API 키 시작 프롬프트)
  구현 완료 → §4.2 item 9 의 나머지 세 행은 `TESTING` (`pnpm typecheck`/`lint` PASS, `pnpm test`
  225건 PASS(기존 178 + 신규 47) / `cargo test -p acc-backend -p acc-core -p acc-protocol
  -p acc-xbee` 회귀 없음(이번 작업도 네 크레이트의 기존 소스를 건드리지 않았다) /
  `clippy -p acc-core -p acc-backend -p acc-xbee --all-targets -D warnings` PASS — 아래
  "Phase 9i verification" 참고). `commands/backend.rs` 에 신규 커맨드 6개
  (`backend_create_store`/`update_store`/`create_pc`/`update_pc`/`create_object`/`update_object`)
  추가. **서버 모니터는 그대로 `NOT_STARTED`**, Phase 10 의 백엔드 백그라운드 서비스 기동
  (`StartBackendServices` 등가)은 게이트(`backendTasksAllowed`)만 마련하고 실제 기동 로직은
  계속 이연. 앱 크레이트 컴파일 검증은 9a–9h 와 같은 이유로 계속 이연.
- Phase 10 (1차 슬라이스 — 백엔드 백그라운드 서비스 기동/정지) 구현 완료 → §7 의 앱 시작
  시퀀스 / 앱 종료 정리 / SNTP 주기 동기화 / 백엔드 대시보드 동기화 / SSE 구독 / 운영시간 자동
  동기화 6개 행은 `TESTING` (`pnpm typecheck`/`lint` PASS, `pnpm test` 284건 PASS(기존 279 +
  신규 5) / `cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee` 540건
  (기존 516 + 신규 24) / `clippy -p acc-core -p acc-backend -p acc-xbee --all-targets
  -D warnings` PASS — 아래 "Phase 10 verification" 참고). 신규 `acc-backend::{dashboard_sync,
  ops_autosync, services}` + 앱 크레이트 `src/background.rs` + 커맨드 1개
  (`backend_tasks_set_allowed`). **§10-10 ("API 키 없으면 백엔드 태스크 미기동") 은 Rust 쪽
  `backend_tasks_allowed(boot_gate, config)` 가 집행**한다. 장치 상태/모터 폴링 루프와
  운영시간 자동동기화 카운트다운 배지는 범위 밖으로 계속 `NOT_STARTED`.
- Phase 9c(시리얼 모니터 UI + 트래픽 탭 + 패킷 디코더 IPC) 구현 완료 → §6 의 시리얼 모니터 5개 행,
  §7 의 flush 행, §8 의 트래픽 탭 2개 행과 로그 내보내기 행은 `TESTING`
  (`pnpm typecheck`/`lint` PASS, `pnpm test` 57건 PASS(신규 37건) / `cargo test -p acc-core` 146건
  (신규 12건) / `cargo test -p animatronics-control-center` 12건 / `clippy --all-targets -D warnings`
  PASS — 아래 "Phase 9c verification" 참고). **실제 트래픽 소스는 계속 이연**(`SerialService` 탭
  이음매 없음) — 데모 생성기와 `traffic_record` 로 구동한다.
- Phase 13 (1차 슬라이스 — 패리티 검증, Linux 가능 범위) 완료 → §10 의 `안전 로직 회귀 스위트` /
  `화면별 패리티 체크리스트` / `전환·롤백 절차` 3개 행은 `TESTING`
  (`pnpm typecheck`/`lint` PASS, `pnpm test` 305건 PASS(기존 300 + 신규 5) /
  `cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee` 542건(기존 541 + 신규 1) /
  `clippy -p acc-core -p acc-backend -p acc-xbee --all-targets -D warnings` PASS — 아래
  "Phase 13 verification" 참고). 신규 [docs/parity-checklist.md](./parity-checklist.md):
  `architecture.md` §10 의 15개 항목 → 테스트 경로 매핑표(**`COVERED` 12 / `PARTIAL` 1 /
  `GAP` 2**) + 7개 영역 화면 패리티 체크리스트 + 전환/롤백 절차. **UI 디자인/픽셀 비교는 비범위.**
  전용 안전 스위트를 새로 만들지 않고 기존 스위트에 매핑하고 결손 3곳만 보강했다.
  **확인된 갭 2건**(§10-5 명령 게이트가 커맨드 간 미작동, §10-7 PING 시간 페이로드 미주입)은
  둘 다 앱 크레이트 배선 문제라 **문서화만** 했다 — 그 크레이트가 이 호스트에서 빌드되지 않는다.
  골든 캡처 / 설정 이관 실기 / 현장 파일럿 / `legacy-winui/` 동결은 전부 환경 부재로 미착수.
- Phase 14a(프런트엔드 polish — Linux-hostable) 완료 → §5/§6/§7 의 ConnectionPopover /
  AutosyncCountdownBadge / ErrorBoundary+toast / 설정 저장 실패 알림 행은 `TESTING`
  (`pnpm typecheck`/`lint` PASS, `pnpm test` **323건** PASS(기존 305 + 신규 18) —
  아래 "Phase 14a verification" 참고). Rust 미변경(Cargo 542 유지). 백엔드
  `ops://autosync-countdown` emitter 와 ConnectionPopover↔Settings 공유 store 는 이연.
- Phase 14b(`ops://autosync-countdown` emitter + ConnectionPopover↔Settings 공유 store) 완료 →
  Phase 14a 가 이연했던 두 갭을 모두 메웠다 — 아래 "Phase 14b verification" 참고. 자동동기화
  카운트다운 행은 §7, 연결 상태 버튼 행은 §6 업데이트. 앱 크레이트는 여전히 이 호스트에서
  빌드되지 않아 `ops_load_from_server` 의 `emit` 호출부 자체는 수동 테스트 불가.
- Phase 15(장치 상태 폴링 + 모터 상태 폴링) 구현·검증 완료 → §7 의 두 행을 `NOT_STARTED` 에서
  `TESTING` 으로, §6 의 "장치 상태 주기 폴링"(`NOT_STARTED`)/"모터 그리드 + 폴링"(`DONE` →
  `TESTING`, 구동 방식이 프런트 `setInterval` 에서 Rust 태스크로 바뀌었다) 두 행을 갱신 —
  아래 "Phase 15 verification" 참고. 루프/정책 로직은 신규 `acc_xbee::{polling, status_poll,
  motor_poll}` + `acc_core::Device::{apply_status_from, apply_disconnected_status}` 에 있고
  (fake sink 로 단위 테스트), 앱 크레이트는 `src/polling.rs` 라는 얇은 어댑터만 추가했다.
  오케스트레이터 검증: `cargo test` **564**, clippy clean, `pnpm` typecheck/lint/`test` **335**.
- Phase 16(모터별 `MoveMotorCommand`) 구현·검증 완료 → §6 의 "장치 상세 — 모터 그리드 + 폴링" 행
  비고에 배선 완료를 추가 — 아래 "Phase 16 verification" 참고. 신규 `app/src/lib/motor.ts`
  (`ConvertRawToAngle`/`ConvertAngleToRaw` 순수 이식, `acc_protocol::motors::MotorState` 와
  Vitest 패리티) + `commands/device.rs::device_move_motor`(MOVE 인코딩 +
  `send_binary_command`, 응답 대기/재핑 없음 — `SendBinaryCommandAsync` 그대로) +
  `deviceDetailStore.ts::moveMotor`(낙관적 `position`/`anglePosition` 갱신, 폴링이 있으면
  재동기화) + `MotorGrid.tsx` 슬라이더가 `readOnly` 표시 전용에서 드래그 프리뷰 +
  `pointerUp` 커밋으로 바뀌었다(`MotionControlCard` 의 seek 슬라이더와 동일 패턴).
  오케스트레이터 검증(2026-10-02 KST): `cargo test` **564**, clippy clean, `pnpm`
  typecheck/lint/`test` **343** (`motor.test.ts` 5 + `MotorGrid.test.tsx` 3).
- Phase 17(부팅 시 마지막 포트 자동연결 → 성공 시 범위 스캔) 구현·검증 완료 → §6 의 "설정 — 연결
  섹션" 행 비고에서 "마지막 포트 자동연결 → 성공 시 범위 스캔 흐름은 아직 미연결" 갭을
  닫았다 — 아래 "Phase 17 verification" 참고. 신규 `app/src/lib/autoConnect.ts`
  (`StartLastPortAutoConnectIfEnabled` 의 가드 체인 순수 이식) + `shell/useLastPortAutoConnect.ts`
  (부팅 1회: 설정 로드 → 포트 목록 조회 → 정책 통과 시 `connectionStore.connect` → 연결 성공
  시에만 `deviceStore.scan(scanStartId, scanEndId)`). 수동 Connect(ConnectionSection/
  ConnectionPopover)는 그대로 스캔하지 않는다. 오케스트레이터 검증(2026-10-02 ~06:01 KST):
  `cargo test` **564**, clippy clean, `pnpm` typecheck/lint/`test` **358**
  (`lib/autoConnect.test.ts` 8 + `shell/useLastPortAutoConnect.test.tsx` 7).
- Phase 18(사용자 액션/뮤테이션 IPC 토스트 확장) 구현·검증 완료 → §5 "에러 처리 중앙화"/§6 "설정 —
  저장 실패 알림" 두 행 비고를 갱신 — 아래 "Phase 18 verification" 참고. `ipc/invoke.ts` 자체는
  변경하지 않고 `ipc/{device,serial,operatingHours,backend,serverMonitor,settings}.ts` 의
  사용자 액션/뮤테이션 커맨드만 `invokeWithToast` 로 바꿨다(부팅/폴링/읽기 전용 커맨드는 의도적으로
  그대로 둔 무음 허용목록 — 아래 verification 에 전부 나열). Rust 미변경. 오케스트레이터
  검증(2026-10-02 ~06:24 KST): `cargo test` **564**, clippy clean, `pnpm` typecheck/lint/`test`
  **384** (Phase 17 358 + toast 테스트 26:
  `ipc/{device,serial,operatingHours,backend,serverMonitor,settings}.toast.test.ts`).
- Phase 19(값 변환기 17종 — `ConnectionConverters.cs` 포팅) 구현·검증 완료 →
  §5 "값 변환기 17종" 행 비고 갱신 — 아래 "Phase 19 verification" 참고. `SerialDirectionToBrushConverter`
  (Phase 9c, `lib/serialTraffic.ts`)는 그대로 두고, `ConnectionConverters.cs` 의 공개 `IValueConverter`
  18종 전부(작업 지시의 "16종"은 `BoolToVisibilityConverter`/`InverseBoolToVisibilityConverter` 를
  하나로 묶어 센 "17종"과도 다름 — 실제 공개 클래스는 18개, 아래 verification 에 전수 나열)를
  순수 함수로 이식: 브러시 반환 11종 → `lib/color.ts`(`var(--token)` 문자열 반환, 토큰은 `app.css`
  의 `--conn-*`/`--ops-*`), 라벨/아이콘/가시성 5종 → `lib/status.ts`, 숫자 포맷 2종 →
  `lib/format.ts`. `ThemeAwareBrushes.NeutralBrush` 는 `--conn-neutral`(라이트 `#6B7280` /
  다크 `rgba(255,255,255,0.3608)`, `.dark` 오버라이드)로. `BoolToVisibilityConverter`/
  `InverseBoolToVisibilityConverter` 는 WinUI `Visibility` 타입을 만들지 않고
  `visibleWhen`/`hiddenWhen` 불리언 헬퍼로 대체. 호출부 배선은 `IntToPaddedIdConverter` ↔
  `DeviceCard.tsx`/`DeviceHeader.tsx` 의 `padStart(2,"0")` 1건만 — 동작이 완전히 동일해 저위험
  리다이렉트였다. 나머지 알려진 중복(`DeviceCard.tsx` 의 `CARD_STATUS_COLOR`/재생시간 포맷,
  `DeviceHeader.tsx` 의 `MOTION_STATE_COLOR`, 운영시간 비교 배지의 하드코딩 색)은 **의도적으로
  그대로 뒀다** — 전자 둘은 C# 과 색이 실제로 다르고(`DeviceCard`: Playing/Ready 색이 서로
  바뀌어 있음; `formatDuration` 은 분을 패딩하지 않음), 후자(운영시간)는 이미 C# 과 동일한 헥스
  (`#4ade80`/`#fbbf24`/`#ef4444`)를 쓰고 있어 재배선이 순수 리팩터일 뿐이라 "고장 나지 않은 것은
  손대지 않는다" 원칙에 따라 남겼다 — 아래 verification 에 상세 기록. 오케스트레이터
  검증(2026-10-02 ~06:37 KST): `cargo test` **564**, clippy clean, `pnpm` typecheck/lint/`test`
  **446** (Phase 18 384 + 62: `lib/color.test.ts` 32 + `lib/status.test.ts` 12 +
  `lib/format.test.ts` 18; 파일 74→77).
- Phase 20(`positionDisplay` 낙관적 갱신) 구현·검증 완료 → §6 의 "장치 상세 — 모터 그리드 + 폴링" 행
  비고에 Phase 16 "남은 갭" 을 닫았다고 추가 — 아래 "Phase 20 verification" 참고. `lib/motor.ts`
  에 `formatPositionDisplay`(+ `formatOneDecimal`/`formatRawValue`/`roundHalfEven` 내부 헬퍼,
  `acc_protocol::motors::{position_display, format_one_decimal, format_raw_value}` 포팅) 를
  추가하고, `deviceDetailStore.ts::moveMotor` 의 낙관적 `set(...)` 에 `positionDisplay` 를
  같이 갱신하도록 배선했다(Rust/C# 미변경). 오케스트레이터 검증(2026-10-02 ~06:53 KST):
  `cargo test` **564**, clippy clean, `pnpm` typecheck/lint/`test` **451** (Phase 19 446 + 5:
  `lib/motor.test.ts` formatPositionDisplay 3 + `stores/deviceDetailStore.motors.test.ts` 2;
  파일 77→78).
- Phase 21(Rust panic hook) 구현 완료 → §5 "전역 에러 안전망"/§8 "전역 panic / 에러 수집" 행
  비고 갱신 — 아래 "Phase 21 verification" 참고. `src/panic_hook.rs` 신설 +
  `lib.rs::run()` 맨 앞(`tauri::Builder::default()` 보다도 먼저)에서 `panic_hook::install()`
  호출. 이번 세션은 `cargo`/`pnpm` 권한이 거부되어 **실행 검증 전부 불가** — 아래 verification
  참고, 실측 수치 없음(오케스트레이터 확인 대기).
- Phase 22(`window.onerror`/`unhandledrejection` 프런트 훅) 구현·검증 완료 → §5 "전역 에러
  안전망"/§8 "전역 panic / 에러 수집" 행 비고 갱신 — 아래 "Phase 22 verification" 참고.
  `shell/useGlobalErrorHooks.ts` 신설(`App.tsx` 에서 1회 호출) + Vitest 5건 +
  `i18n/{ko,en}.json` 에 `GlobalErrorHooks_Toast` 1키 + `ErrorBoundary.tsx` stale 주석 정정.
  오케스트레이터 실측(2026-10-02 ~07:23 KST): typecheck/lint PASS, vitest **456**, cargo
  **564**(TS 전용·Rust 무변경).
- Phase 23(`acc-xbee::SerialService` ↔ `SerialTrafficTap` 이음매) 구현 완료 → §5 "시리얼 트래픽
  인디케이터"/§8 "시리얼 트래픽 탭" 행 비고 갱신 — 아래 "Phase 23 verification" 참고.
  `SerialService` 에 `Option<Arc<acc_core::traffic::TrafficTap>>` 필드 + 체이닝 가능한
  `with_traffic_tap(tap)` 빌더를 추가하고, C# `SendBinaryCommandAsync`/
  `SendBinaryQueryWithSourceAsync`/`HandleBinaryReceived` 의 `RecordTxBytes`/`RecordRxBytes`
  호출 순서를 그대로 옮겼다(가상 TX → 가상 RX, 실장치 TX → `HandleBinaryReceived` 등가인
  `await_response` 의 매 수신 프레임). `commands/device.rs::build_service` 가
  `AppState.traffic.serial` 을 받아 매번 새로 짓는 서비스에 꽂아주고, 그 함수를 호출하는 6개
  지점(`polling.rs` 2곳, `background.rs`/`files.rs`/`power.rs`/`ops.rs`)도 전부 같은
  `Arc<TrafficTap>` 을 넘기도록 고쳤다 — G1(싱글턴)은 그대로 건드리지 않았다. Claude
  구현 세션은 `cargo`/`pnpm` 권한이 거부되어 자체 실행 검증을 못 했고, 오케스트레이터
  실측(2026-10-02 ~07:41 KST): cargo **570**(564+6; `serial_service.rs` 22→28), clippy
  hostable crates clean, pnpm typecheck/lint PASS, vitest **456**(TS 무변경) — 아래
  "Phase 23 verification" 참고.
- Phase 24(`ComRawTrafficTap` 이음매 — raw XBee COM 바이트) 구현 완료 → §8 "COM Raw 탭" 행,
  Phase 9c verification "남은 이연 2", Phase 23 "이식하지 않은 것 / 남은 이연" 의
  `ComRawTrafficTap` 항목 비고 갱신 — 아래 "Phase 24 verification" 참고. `acc_xbee::XBeeTransport`
  에 `Option<Arc<acc_core::traffic::TrafficTap>>` 필드 + 체이닝 가능한 `with_comraw_tap(tap)` 을
  추가해, C# `XBeeDevice.cs` 가 `RecordTxBytes`/`RecordRxBytes` 를 부르던 지점(TX: 매 API Mode 2
  프레임을 `SerialLink::write_frame` 에 넘기기 직전, RX: `SerialLink::read_chunk` 가 돌려준
  비어있지 않은 청크를 `XBeeDevice::handle_bytes` 로 넘기기 직전) 을 그대로 옮겼다. `XBeeService`/
  `SerialService` 양쪽에 동명 빌더를 체이닝으로 통과시키고, `commands/device.rs::build_service`
  의 **실장치 분기에만** `AppState.traffic.comraw` 를 꽂았다(가상모드는 바이트를 쓰거나 읽지
  않으므로 그대로 둠) — Phase 23 의 `SerialTrafficTap`(디코딩된 프로토콜 패킷) 배선은 건드리지
  않았다. 이번 세션도 `cargo`/`pnpm` 권한이 거부되어 자체 실행 검증을 못 했다 — 아래
  verification 참고. 오케스트레이터 실측(2026-10-02 ~07:57 KST): cargo **575**(570+5;
  `transport.rs` 7→11, `service.rs` 13→14), clippy hostable crates clean, pnpm typecheck/lint
  PASS, vitest **456**(TS 무변경).
- Phase 25(G1/G2 패리티 갭 해소 — `build_service` 게이트 공유 + 실제 `PingTimeSource`) 구현 완료 →
  `parity-checklist.md` §1-5 / §1-7 이 `GAP` → `PARTIAL`, §4-1 / §4-2 가 "Phase 25 배선" 으로,
  §5.1-2 전환 전제조건이 **충족** 으로 갱신됐다 — 아래 "Phase 25 verification" 참고.
  **G1**: `acc_xbee::SerialService` 의 `gate` 필드를 `Arc<DeviceCommandGate>` 로 바꾸고
  체이닝 빌더 `with_shared_gate(Arc<DeviceCommandGate>)` 를 추가, `AppState::command_gate` 에서
  한 번만 만든 게이트를 `build_service` 가 만드는 모든 서비스에 꽂는다 — 서비스는 여전히 호출마다
  새로 만들지만 장치별 세마포어 맵은 하나다(C# `AddSingleton<ISerialService>` 가 공짜로 주던 것).
  **G2**: `commands::device::ping_time_source(&AppState)` 가 `Arc<Mutex<AppSettings>>` +
  `Arc<NetworkTimeService>` 를 쥔 클로저를 만들어 가상/실장치 **두 분기 모두**에 꽂는다 —
  PING 마다 `ping_country_code`/`ping_time_zone_id` 를 다시 읽고(설정이 바뀔 수 있다) 설정 락을
  놓은 뒤 `utc_now()` 를 부른다. C# `BuildTimedPingRequestPacket` 과 같이 **조건 분기 없이 항상**
  시간 페이로드를 싣는다. `build_service` 시그니처는 `(&AppState)` 하나로 줄었고(탭 2개 +
  `SerialConnectionState` 인자가 사라졌다) 호출 지점 18곳을 전부 갱신했다. Phase 23/24 의
  탭 배선은 그대로다. **상시 연결 유지**(`serial_connect` 가 포트를 들고 있기)는 명시적 범위
  밖이고 게이트 패리티의 전제도 아니다 — 여전히 "탐색 전용" 이다.
  이번 세션도 `cargo`/`pnpm` 권한이 거부되어 자체 실행 검증을 못 했다 — 아래 verification 참고.
  오케스트레이터 실측(2026-10-02 ~08:18 KST): cargo **578**(575+3; `serial_service.rs` 신규 3건),
  clippy hostable crates clean, pnpm typecheck/lint PASS, vitest **456**(TS 무변경).
- Phase 26(대시보드 `TimeSyncBadge` 를 `get_time_sync_status` 에 배선) 구현 완료 → §6
  "대시보드 — 시간 동기화 배지" 행이 `DONE`(프런트엔드 배선 포함) 으로, `parity-checklist.md`
  §2.1 시간 동기화 배지 행이 `PARTIAL` → `COVERED` 로, §4-2 "남은 것" 의 배지 관련 문구가
  "닫힘" 으로 갱신됐다 — 프런트엔드 전용(Rust 무변경) 이라 아래 "Phase 26 verification" 참고.
  `stores/timeSyncStore.ts::hydrate()` 가 `get_app_settings` 외에 `get_time_sync_status` 도
  호출해(둘 다 무음 — 기존 "부팅/주기 읽기" 허용목록과 동일한 성격) 기동 시 상태를 채우고, 신규
  `routes/dashboard/useTimeSyncEvents.ts` 가 `time://sync-status`(`time_sync_now` 수동 동기화
  버튼과 1시간 SNTP 백그라운드 루프가 공통으로 emit)를 구독해 같은 스토어의 `status` 를
  갱신한다 — `TimeSyncCard.tsx` 는 **전혀 건드리지 않았다**: 커맨드가 이미 이벤트를 emit 하고
  있었으므로 배지가 구독하는 것만으로 두 호출부가 한 상태로 수렴한다. 배지는
  `status.isSynchronized` 로 🟢/🟡 를 고르고, 1초 티커는 `now.getTime() + correctionSeconds*1000`
  (미동기화 시 0이라 `now` 와 동일)으로 보정된 시각을 표시한다 — `TimeSyncCard.tsx` 의 기존
  보정 계산과 같은 식이다. 인터넷/백엔드가 없으면(이벤트도 안 오고 `get_time_sync_status` 도
  실패) 정직하게 🟡 "PC 시계" 로 남는다 — 가짜 🟢 없음. G1/G2(Phase 25)의 PING 시간 페이로드
  주입과는 **별개** 의 신호다. Claude 세션은 `pnpm` 권한 거부로 자체 검증 불가 → 오케스트레이터
  실측(2026-10-02 ~08:35 KST): typecheck/lint PASS, vitest **466**(456+10; 81 files), cargo
  **578**(무변동)/clippy hostable crates clean.
- Phase 27(**상시 연결 유지** — `serial_connect` 가 포트를 쥐고, 모든 호출부가 그 하나를
  빌려 쓴다) 구현 완료 → §4 "시리얼 서비스" / §6 "대시보드 — 장치 카드 그리드" / §6 "설정 —
  연결 섹션" 행과 `parity-checklist.md` §2 연결 섹션 행 · §4-1 "남은 것" 이 갱신됐다 —
  아래 "Phase 27 verification" 참고. 신규 `acc_xbee::session::SerialSession<L, C>` 가
  "연결된 `SerialService` 하나" 의 수명만 담당한다(열기/닫기/교체, I/O·락 없음).
  `AppState::live_serial: tokio::sync::Mutex<SerialSession<AnyLink, SystemClock>>` 가 그것을
  들고, `serial_connect` 가 `connect_with` 로 채우고 `serial_disconnect`/`set_virtual_mode` 가
  비운다. 예전 `build_service`(호출마다 `SerialPortLink::open` + `SH`/`SL` 재핸드셰이크)는
  `commands::device::live_service(&AppState).await` 로 바뀌었고 호출 지점 20곳을 전부
  갱신했다 — 실장치 모드에서 상태/모터 폴링과 IPC 커맨드가 **같은 열린 포트**를 차례로
  쓴다(Windows COM 배타성에서 두 번째 opener 가 실패하던 경로가 사라진다). 가상 모드는
  하드웨어를 열지 않고, 연결 전에 들어온 명령도 프로브 시절과 똑같이 세션을 지연 생성해
  응답한다. Phase 23/24 탭·Phase 25 공유 게이트/`PingTimeSource`·Phase 26 배지 배선은
  전부 그대로다. Claude 세션은 `cargo`/`pnpm` 권한 거부로 자체 검증 불가 → 오케스트레이터
  실측(2026-10-02 ~09:09 KST): cargo **584**(578+6; `serial_session.rs` 신규 6건)/clippy
  hostable crates clean, typecheck/lint PASS, vitest **466**(무변동; TS 무변경). 앱 크레이트
  컴파일은 이 Linux 호스트에서 여전히 PARTIAL(`gio-sys`/`pkg-config`) — 아래 verification.
- Phase 28(`DeviceCard`/`DeviceHeader` 상태 색 + Play/Stop 라벨 — Phase 19 가 **의도적으로
  보류**했던 갭 닫기) 구현 완료 → §6 "대시보드 — 장치 카드 그리드" / §6 "장치 상세 — 헤더 /
  상태 도트" 행과 `parity-checklist.md` 대시보드/헤더 행이 갱신됐다 — 아래 "Phase 28
  verification" 참고. `DeviceCard.tsx` 의 로컬 `CARD_STATUS_COLOR`(Playing/Ready 가 C# 과
  서로 바뀐 Tailwind 맵)와 `DeviceHeader.tsx` 의 `MOTION_STATE_COLOR` 를 삭제하고
  `lib/color.ts::deviceCardStatusBrush`/`motionStateBrush` 호출로 교체 — 카드 좌측 악센트
  바/상태 도트/진행률 채움과 헤더 모션 필 도트가 전부 `var(--conn-*)` 인라인
  `style={{ backgroundColor }}` 를 쓴다(Playing=`--conn-accent`, Ready=`--conn-success`,
  Fault=`--conn-fault`, else=`--conn-neutral`; 더는 바뀌어 있지 않음). `DeviceCard.tsx` 의
  Play/Stop **버튼 라벨**도 `isPlaying(Playing‖Paused)` 대신 `lib/status.ts::motionStateButtonLabel`
  로 바꿔 `MotionStateToButtonLabelConverter` 와 같이 **Playing 만** "Stop" 이고 Paused 는
  "Play" 다. Com/Relay/Play **표시 도트**(활동 표시)는 `isPlaying` 을 그대로 유지했다 — 그
  도트는 모션 활동 여부를 보여줄 뿐 버튼 라벨이 아니고, C# 도 그 둘을 다른 바인딩으로
  구분한다(코드에 분리 사유 주석). `formatDuration`(분 패딩 없음)과 운영시간 비교 배지
  헥스는 Phase 19 와 동일하게 범위 밖으로 남겨뒀다 — 아래 verification 의 "안 건드린 것"
  참고. Rust 는 **한 글자도 바뀌지 않았다**. Claude 세션은 `cargo`/`pnpm` 권한 거부로 자체
  검증 불가 → 오케스트레이터 실측(2026-10-02 ~09:23 KST): typecheck/lint PASS, vitest
  **470**(466+4; 81 files; 테스트 셀렉터 2건 오케스트레이터 보정 후), cargo **584**(무변동)/
  clippy hostable crates clean.
- Phase 29(`DeviceCard` 모션 시간 표시 — Phase 19/28 이 "안 배선함"으로 남겼던 마지막
  `formatDuration` 패리티 갭 닫기) 구현 완료 → §5 값 변환기 행 / §6 대시보드 행이 갱신됐다 —
  아래 "Phase 29 verification" 참고. `DeviceCard.tsx` 의 로컬 `formatDuration`(분 패딩 없음,
  `"1:05"`) 을 삭제하고 모션 현재/총 시간 두 호출부를 `lib/format.ts::timeSpanToShortString`
  로 교체 — `TimeSpanToShortStringConverter` 와 동일하게 분·초 모두 `D2` 패딩(`"01:05"`).
  운영시간 비교 배지 헥스는 Phase 19/28 과 동일하게 범위 밖으로 남겨뒀다. Rust 는 **한 글자도
  바뀌지 않았다**. Claude 세션은 `pnpm` 권한 거부로 자체 검증 불가 → 오케스트레이터 실측
  (2026-10-02 ~09:34 KST): typecheck/lint PASS, vitest **471**(470+1; 81 files), cargo
  **584**(무변동)/clippy hostable crates clean.
- Phase 30(`OpsDiffHighlight`/`OpsDiffDayTextBrush` 패리티 — Phase 19 가 "이미 C# 과 같은
  헥스라 재배선이 순수 리팩터"라고 보류했던 운영시간 비교 UI 호출부가, 실은 **알파 값이
  달랐던** 진짜 패리티 갭이었음을 재확인해 닫기) 구현 완료 → §5 값 변환기 행 / §6 "운영시간 —
  비교 다이얼로그" 행이 갱신됐다 — 아래 "Phase 30 verification" 참고.
  `CompareDialog.tsx`/`DevicePane.tsx` 의 날짜 행 `day.isDiff && "bg-[#fbbf24]/20"`(알파 20%)을
  `lib/color.ts::opsDiffHighlight` 인라인 `style={{ backgroundColor }}` 로 교체 —
  `OpsDiffHighlightConverter` 와 동일한 45/255(≈17.65%) 알파(`--ops-diff-highlight`). `CompareDialog.tsx`
  의 서버/장치 값 셀에는 처음으로 `lib/color.ts::opsDiffDayTextBrush` 를 꽂아
  `OpsDiffDayTextBrushConverter`(diff=`--ops-diff` 앰버 / else=`--ops-diff-muted`)를 배선했다 —
  XAML 이 `DiffTextBrush` 를 바인딩하지 않는 diff-필드 열과 `DevicePane.tsx` 의 날짜
  라벨/값 셀은 손대지 않았다(`OperatingHoursSyncPage.xaml` 은 그 행에 `DiffHighlight` 배경만
  바인딩한다). `STATUS_CLASS`/`BADGE_CLASS` 칩 색은 **그대로 남겨뒀다** — C# 은 그 칩을 불투명
  `Background` 로 그리고 Tailwind 쪽은 `/20` 투명 배경 + 어두운 텍스트로 각색한 것이라, 재배선이
  시각적 리디자인이 되므로 범위 밖. Rust 는 **한 글자도 바뀌지 않았다**. Claude 세션은
  `pnpm` 권한 거부로 자체 검증 불가 → 오케스트레이터 실측
  (2026-10-02 ~09:43 KST): typecheck/lint PASS, vitest **473**(471+2; 82 files), cargo
  **584**(무변동)/clippy hostable crates clean.
- Phase 31(장치 상세/대시보드 브러시 패리티 — `BoolToColorBrush`/`MotorErrorBrush`/
  `PowerStatusToBrush`/`PowerStatusToDangerBrush`/`BoolToRelayLockBrush` 가 아직
  `bg-green-500`/`bg-red-500`/`text-emerald-*` 로 남아 있던 호출부 마감) 구현 완료 → §5 값
  변환기 행 / §6 "대시보드 — 장치 카드 그리드"/"헤더 — 상태 도트"/"모터 그리드 + 폴링"/"전원
  릴레이" 4개 행이 갱신됐다 — 아래 "Phase 31 verification" 참고. `DeviceHeader.tsx`/
  `DeviceCard.tsx` 의 좌측 악센트 바 + Com 도트는 `boolToColorBrush`(연결 `--conn-connected`
  / 미연결 `--conn-disconnected`)로, `DeviceCard.tsx` 의 Relay 도트는 `powerStatusBrush` 로
  배선했다. **작업 지시서 표와 실제 XAML 이 갈린 지점 하나**: `DeviceHeader.tsx` 의 Relay
  도트(Com/Relay/Play 패널)는 작업 지시 표가 가정한 `PowerStatusToBrushConverter` 가 아니라
  `DeviceDetailPage.xaml:160` 이 실제로 바인딩하는 `PowerStatusToDangerBrushConverter` 를
  따랐다(`powerStatusDangerBrush`) — 헤더의 압축 표시는 "릴레이 ON = 전원이 살아있다"는 위험
  신호라 `DeviceCard.tsx` 의 Relay 도트와는 다른 변환기가 맞고, "C# 과 헥스를 맞춘다"는 이
  슬라이스의 목표에 작업 지시 표보다 실제 XAML 바인딩을 우선했다. `MotorGrid.tsx` 의 에러
  스트라이프(좌측 3px)와 "Error" 배지 배경은 `motorErrorBrush` 로 — non-error 는 트랜스패런트
  (`MotorErrorBrushConverter` 그대로), "OK" 배지는 그 변환기 바인딩이 아니라(`SystemFillColor
  SuccessBackgroundBrush` 정적 테마) 손대지 않았다. `PowerTab.tsx` 히어로 LED + 큰 ON/OFF
  텍스트는 `powerStatusDangerBrush`, 보조 "상태" 셀 텍스트는 `powerStatusBrush`(XAML 의 두
  변환기가 실제로 다르다), 상단 "● 제어 활성화" 배지 텍스트와 안전 아이콘 박스 `BorderBrush`
  는 `boolToRelayLockBrush` 로 배선했다 — 아이콘 자체 Foreground 와 큰 라벨("잠금 해제됨"/
  "안전 잠금") 텍스트는 XAML 이 정적 테마 리소스를 쓰므로 안 건드렸다. 이제 안 쓰이는
  `relayOn`/`isRelayOn` 파생값은 지웠다. Com/Relay/Play 패널의 **Play 도트**는 실제로
  `MotionStateToBrushConverter` 에 바인딩돼 있지만(XAML 확인), 이번 Phase 제목에 안 들어가는
  변환기라 그대로 남겨뒀다 — 다음 슬라이스 후보. Rust 는 **한 글자도 바뀌지 않았다**. Claude
  세션은 `pnpm`/`cargo` 권한 거부로 자체 검증 불가 → 오케스트레이터 실측(2026-10-02 ~10:02 KST): typecheck/lint PASS, vitest **481**(82 files; Phase 30 473 + 8;
  MotorGrid `transparent` 어서션은 jsdom `toHaveStyle` 미매칭이라 `.style.backgroundColor`
  직접 비교로 최소 보정), cargo **584**/clippy clean. DeviceHeader Relay →
  `powerStatusDangerBrush` 는 XAML-correct 로 **수락**.
- Phase 32(Com/Relay/Play 패널의 **Play 인디케이터 도트** 패리티 — Phase 31 이 "안 건드린 것"으로
  남긴 `MotionStateToBrushConverter` 호출부 마감) 구현 완료 → §6 "대시보드 — 장치 카드 그리드"/
  "헤더 — 상태 도트" 2개 행이 갱신됐다 — 아래 "Phase 32 verification" 참고.
  `DeviceCard.tsx`/`DeviceHeader.tsx` 의 Play 도트가 `active={isPlaying}`(`bg-green-500`/보더
  토큰)에서 `motionStateBrush(motionState)` 인라인 `style` 로 바뀌었다 — Playing‖Paused=
  `--conn-accent`(`#60CDFF`), else=`--conn-neutral`. `DeviceHeader.tsx` 는 모션 필 도트에 이미
  쓰던 `motionColor`(= `motionStateBrush(motionState)`) 를 그대로 재사용했다(새 호출 없음).
  이제 안 쓰이는 로컬 `isPlaying` 불리언을 두 파일에서 모두 지웠다 — Play/Stop **버튼** 라벨은
  `motionStateButtonLabel` 이라 이번 변경과 무관(안 건드림). `lib/color.ts` 는 한 글자도 안
  바뀌었다(`motionStateBrush` 는 Phase 19 에서 이미 포팅됨, Phase 28 이 모션 필/버튼 라벨에
  먼저 썼음). Rust 는 **한 글자도 바뀌지 않았다**(TS/TSX 전용 슬라이스). Claude 세션은
  `pnpm`/`cargo` 권한 거부로 자체 검증 불가 → 오케스트레이터 실측(2026-10-02 ~10:12 KST):
  typecheck/lint PASS, vitest **483**(82 files; Phase 31 481 + DeviceCard/DeviceHeader Play 도트
  2건), cargo **584**/clippy clean — 아래 "Phase 32 verification" 참고.
- Phase 33(운영시간 비교 UI **상태 칩** 패리티 — Phase 19/28/30 이 "이미 C# 과 같은 헥스라
  재배선이 순수 리팩터"라고 거듭 보류했던 `STATUS_CLASS`(CompareDialog)/`BADGE_CLASS`
  (DevicePane) 가, 실은 **채우기 모델이 달랐던** 진짜 패리티 갭이었음을 재확인해 닫기) 구현
  완료 → §5 값 변환기 행 / §6 "운영시간 — 장치 패널"/"비교 다이얼로그" 행이 갱신됐다 — 아래
  "Phase 33 verification" 참고. 색상 **헥스**는 이미 맞았지만, C# 은
  `OpsCompareStatusToBrushConverter`/`OpsDeviceStatusBadgeToBrushConverter` 로 칩 `Background`
  를 **불투명** 단색으로 칠하고 라벨은 `Foreground="White"` 인데, Tailwind 쪽은 `bg-[#…]/20`
  (알파 20%) + 어두운 텍스트로 각색돼 있었다 — Phase 19/28/30 의 "재배선은 순수 리팩터라 범위
  밖" 가정이 틀렸다. `CompareDialog.tsx` 의 상태 칩을 `lib/color.ts::opsCompareStatusBrush`
  인라인 `style={{ backgroundColor }}` + `text-white` 로, `DevicePane.tsx` 의 상태 배지를
  `opsDeviceStatusBadgeBrush` + `text-white` 로 교체하고 이제 안 쓰이는 `STATUS_CLASS`/
  `BADGE_CLASS`(및 그 유일한 호출부였던 `cn` import)를 지웠다. idle 배지는 XAML 그대로
  반투명 `--ops-idle`(알파 120/255) 배경에 흰 글자 유지(idle 도 `Foreground="White"`). 날짜 행
  하이라이트/`DiffTextBrush`(Phase 30), Play 도트(Phase 32)는 손대지 않았다. Rust 는 **한
  글자도 바뀌지 않았다**(TS/TSX 전용 슬라이스). Claude 세션은 `pnpm` 권한 거부로 자체 검증
  불가 → 오케스트레이터 실측(2026-10-02 ~10:24 KST): typecheck/lint PASS, vitest **488**(82
  files; Phase 32 483 + CompareDialog 칩 1건 + DevicePane `it.each` 4건), cargo **584**/clippy
  clean — 아래 "Phase 33 verification" 참고.
- Phase 34(MotorGrid **OK 배지** 패리티 — Phase 31 이 "`MotorErrorBrushConverter` 바인딩이
  아니라 정적 테마 리소스"라며 범위 밖으로 남긴 "OK" 배지를 닫기) 구현 완료 → §6 "장치 상세 —
  모터 그리드" 행이 갱신됐다 — 아래 "Phase 34 verification" 참고. WinUI 는 "OK" 배지에
  `SystemFillColorSuccessBackgroundBrush`(배경) + `SystemFillColorSuccessBrush`(글자) 테마
  리소스 쌍을 쓰는데, React 는 `bg-green-600` + `text-white` 였다. `app.css` 에
  `--conn-success-bg`/`--conn-success-fg`(라이트/다크 2쌍, Fluent 헥스) 신규 토큰을 추가하고
  — 기존 `--conn-success`(converter Ready/ON/unlocked 악센트, 다른 역할)는 그대로 둔 채 —
  `MotorGrid.tsx` 의 OK 배지를 그 토큰 인라인 `style` 로 교체했다. Error 배지/스트라이프는
  Phase 31 의 `motorErrorBrush` 그대로. 신규 테스트 파일/케이스를 추가하지 않고 기존
  `MotorGrid.test.tsx` 의 Phase 31 어서션(OK 배지 부분)만 토큰으로 갱신했다. Claude 세션은
  `pnpm` 권한 거부로 자체 검증 불가였으나, 오케스트레이터 실측(2026-10-02 ~10:46 KST):
  typecheck/lint PASS, vitest **488**/82, cargo **584**, clippy clean — 아래 "Phase 34
  verification" 참고.
- Phase 35(PowerTab **정적 테마** 잔여 3곳 닫기 — Phase 31/34 가 "컨버터가 아니라 페이지-로컬/
  Fluent `ThemeResource`"라며 범위 밖으로 남긴 잠금 아이콘 전경, 큰 잠금 제목, 에러 상태 원을
  닫는다) 구현 완료 → §6 "장치 상세 — 전원 릴레이" 행의 Phase 31 잔여 메모가 Phase 35 로
  좁혀졌다 — 아래 "Phase 35 verification" 참고. `app.css` 에 `--relay-primary-text`/
  `--relay-secondary-text`/`--relay-unlocked-text`/`--conn-critical` 신규 토큰(라이트/다크)을
  추가하고 — 기존 `--conn-success`/`--conn-success-bg`는 손대지 않은 채 에러 원의 "정상" 색만
  Phase 34 의 `--conn-success-fg` 를 재사용 — `lib/color.ts` 에 `relayLockIconBrush`/
  `relayLockTitleBrush`/`deviceErrorEllipseBrush` 헬퍼 3개를 추가해 `PowerTab.tsx` 의 잠금
  아이콘 Foreground, 큰 잠금 제목 Foreground, 에러 원 Fill 을 인라인 `style` 로 교체했다
  (`text-emerald-600`/`bg-emerald-500`/`bg-red-500` 제거). 테두리는 Phase 31 의
  `boolToRelayLockBrush` 그대로. Claude 세션은 `pnpm` 권한 거부로 자체 검증 불가였으나,
  오케스트레이터 실측(2026-10-02 ~11:02 KST): typecheck/lint PASS, vitest **490**/82,
  cargo **584**, clippy clean — 아래 "Phase 35 verification" 참고.
- Phase 36(PowerTab **Power ON/OFF 버튼** 테마 브러시 닫기 — Phase 35 가 "안 건드린 것"으로 명시
  범위 밖에 남긴 자리) 구현 완료 → §6 "장치 상세 — 전원 릴레이" 행의 Phase 35 잔여 메모가
  Phase 36 으로 좁혀졌다 — 아래 "Phase 36 verification" 참고. `app.css` 에
  `--relay-power-off-bg/fg/border`/`--relay-power-on-bg/fg/border` 6개 신규 토큰(라이트/다크,
  `RelayPowerOn/OffButton*Brush` 정확한 헥스)을 추가하고, `PowerTab.tsx` 의 Power OFF/ON 버튼
  Tailwind `border-red-*`/`text-red-*`/`hover:bg-red-*`(+ dark 변형) /
  `border-emerald-*`/`text-emerald-*`/`hover:bg-emerald-*`(+ dark 변형) 클래스를 지우고 인라인
  `style` 로 교체했다. Claude 세션은 `pnpm` 권한 거부로 자체 검증 불가였으나,
  오케스트레이터 실측(2026-10-02 ~11:16 KST): typecheck/lint PASS, vitest **491**/82,
  cargo **584**, clippy clean — 아래 "Phase 36 verification" 참고.
- Phase 37(PowerTab **Power ON/OFF 버튼 PointerOver/Pressed hover** 브러시 닫기 — Phase 36 이
  "idle 패리티만" 수용 기준으로 삼고 명시적으로 범위 밖에 남긴 자리) 구현 완료 → §6 "장치 상세 —
  전원 릴레이" 행의 Phase 36 잔여 메모가 닫혔다 — 아래 "Phase 37 verification" 참고. `app.css` 에
  hover/pressed 토큰 12개(`--relay-power-{off,on}-{hover,pressed}-{bg,fg,border}`, 라이트/다크,
  XAML `Button.Resources` PointerOver/Pressed 정확한 헥스)를 추가하고, `.relay-power-off-btn`/
  `.relay-power-on-btn` 클래스의 `:hover`/`:active` 규칙(`!important` — 인라인 idle `style` 과
  outline variant 의 `hover:bg-[hsl(var(--muted))]` 를 이겨야 함)을 신설해 두 버튼에 꽂았다. Phase
  36 idle 인라인 `style` 과 토큰 6개는 그대로. 오케스트레이터 실측(2026-10-02 ~11:24 KST):
  typecheck/lint PASS, vitest **492**/82, cargo **584**, clippy clean — 아래 "Phase 37
  verification" 참고.
- Phase 38(공유 `SlideToUnlock` 컨트롤의 Tailwind `emerald`/`muted` 근사치를 `SlideToUnlockControl.xaml`
  ThemeDictionaries 패리티로 닫기) 구현 완료 → §6 "슬라이드-투-언락 컨트롤" 행의 "Tailwind 근사치"
  메모가 닫혔다 — 아래 "Phase 38 verification" 참고. `app.css` 에 lock/unlock 트랙·힌트·썸·셔머
  토큰 9개(`--slide-lock-track-bg/border`, `--slide-lock-shimmer`, `--slide-lock-hint`,
  `--slide-lock-thumb-bg/fg`, `--slide-unlock-track-bg/border`, `--slide-unlock-hint`, 라이트/다크,
  XAML 정확한 헥스 — 다크 셔머/언락 트랙은 ARGB 알파라 `--ops-diff-highlight` 처럼 `rgba()` 로
  변환)를 추가하고, `SlideToUnlock.tsx` 의 `border-emerald-*`/`bg-emerald-*`/`text-emerald-*`(+
  다크 변형) 와 잠금 상태의 `border-[hsl(var(--border))] bg-[hsl(var(--muted))]` 를 지우고 인라인
  `style`/`via-[var(--slide-lock-shimmer)]` 로 교체했다. `.xaml.cs` 의 `ApplyUnlockedState` 는
  `ThumbBorder.Background`/`ThumbIcon.Foreground` 를 해제 상태에서 재할당하지 않으므로, 썸은
  잠김/해제 양쪽 다 `--slide-lock-thumb-bg/fg` 를 그대로 쓴다(해제 전용 썸 토큰 없음). 제스처/셔머
  타이밍/안전 로직은 전혀 건드리지 않았다. 오케스트레이터 실측(2026-10-02 ~11:37 KST):
  typecheck/lint PASS, vitest **494**/82, cargo **584**, clippy clean — 아래 "Phase 38
  verification" 참고.
- Phase 39(`CompareDialog` 요약 통계 그리드의 일치/불일치/응답없음 카운트 색을 잘못된 Tailwind
  임의 헥스에서 `OpsCompareStatusToBrushConverter` 패리티로 닫기) 구현·검증 완료 → §6 "운영시간 —
  비교 다이얼로그" 행이 갱신됐다 — 아래 "Phase 39 verification" 참고. `OperatingHoursCompareDialog.xaml`
  요약 그리드의 일치/불일치/응답없음 `TextBlock.Foreground` 가 각각 `#4ade80`/`#fbbf24`/`#ef4444`
  리터럴인데, 이는 Phase 33 이 이미 꽂은 `--ops-match`/`--ops-diff`/`--ops-error` 토큰과 정확히
  같은 값이다. `CompareDialog.tsx` 는 대신 Tailwind `text-[#16a34a]`(emerald-600)/
  `text-[#b45309]`(amber-700)/`text-[#b91c1c]`(red-700) 근사치를 쓰고 있었다 — 이미 import 되어
  있던 `opsCompareStatusBrush` 인라인 `style.color` 로 교체해 토큰 소스를 하나로 모았다. 칩(Phase
  33)·날짜 행 하이라이트/텍스트(Phase 30)·검사 장치 카운트·보조 라벨·비교 로직/스토어는 전혀
  건드리지 않았다. 오케스트레이터 실측(2026-10-02 ~11:57 KST): typecheck/lint PASS, vitest
  **495**/82, cargo **584**, clippy clean — 아래 "Phase 39 verification" 참고.
- Phase 40(`SlideToUnlock` 썸 + PowerTab 릴레이 잠금 아이콘의 이모지 `🔒`/`🔓` 를 Segoe Fluent
  Icons 글리프로 닫기 — Phase 38 이 색만 닫고 명시적으로 미뤄 둔 자리) 구현 완료 → §6 "슬라이드-투-
  언락 컨트롤" / "장치 상세 — 전원 릴레이" 행이 갱신됐다 — 아래 "Phase 40 verification" 참고.
  `SlideToUnlockControl.xaml.cs` `ApplyUnlockedState` 와 `DeviceDetailPage.xaml` 의 PowerTab
  `FontIcon`(두 곳 다 동일한 `FontFamily="Segoe Fluent Icons"` + `Glyph` 쌍)이 잠김 U+E72E /
  해제 U+E73E 를 쓰는데 React 는 이모지였다 — 신규 `components/SegoeFluentIcon.tsx`(코드포인트
  상수 `LOCK_GLYPH`/`UNLOCK_GLYPH` + 폰트 스택을 꽂는 작은 `<span>` 포트)로 `SlideToUnlock.tsx`
  썸과 `PowerTab.tsx` 아이콘 박스 둘 다 같은 글리프/폰트 스택을 재사용한다. 제스처/Phase 38 토큰/
  Power ON·OFF/자동 재잠금/Rust 는 전혀 건드리지 않았다. 오케스트레이터 실측(2026-10-02 ~12:19 KST):
  typecheck/lint PASS, vitest **497**/82, cargo **584**, clippy clean — 아래 "Phase 40 verification"
  참고.
- Phase 41(`DeviceCard.tsx`/`DeviceHeader.tsx` 로컬 `IndicatorRow` 의 죽은 `bg-green-500` Tailwind
  폴백 제거 — Phase 31/32 가 "나중에" 로 미뤄 둔 마지막 자리) 구현 완료 → §6 "대시보드 — 장치 카드
  그리드" / "장치 상세 — 헤더 / 상태 도트" 행이 갱신됐다 — 아래 "Phase 41 verification" 참고. 두
  `IndicatorRow` 모두 `color?: string` + `active?: boolean` 를 받아 `color` 가 없으면
  `active ? "bg-green-500" : "bg-[hsl(var(--border))]"` 로 떨어지는 분기가 있었는데, 현재 Com/
  Relay/Play 호출부는 전부 `color=` 만 넘기고 `active` 는 아무도 안 쓴다 — 죽은 경로이자 나중에
  `color` 를 빼먹으면 조용히 초록으로 돌아가는 함정이었다. 두 `IndicatorRow` 모두 `color` 를 필수
  `string` 으로 바꾸고 `active`/Tailwind 폴백 분기를 지웠다(활성 경로는 기존 그대로 인라인
  `style={{ backgroundColor: color }}`). `DeviceHeader.tsx` 는 `IndicatorRow` 안에서만 쓰던 `cn`
  import 도 같이 지웠다(`DeviceCard.tsx` 는 루트 `<div>` className 에 `cn` 을 계속 쓰므로 유지).
  브러시 선택(Com=`boolToColorBrush`, Relay=`powerStatusBrush`/`powerStatusDangerBrush`,
  Play=`motionStateBrush`)·레이아웃·Rust 는 전혀 건드리지 않았다. 오케스트레이터 실측
  (2026-10-02 ~12:28 KST): typecheck/lint PASS, vitest **497**/82, cargo **584**, clippy clean —
  아래 "Phase 41 verification" 참고.
- Phase 42(`ServerPane.tsx`/`DevicePane.tsx` 패널 상단 악센트 보더를 `OpsServerPanelBorderBrush`/
  `OpsDevicePanelBorderBrush` ThemeDictionaries 토큰으로 배선) 구현·검증 완료 → §6 "운영시간 — 서버
  패널"/"운영시간 — 장치 패널" 행이 갱신됐다 — 아래 "Phase 42 verification" 참고. React 는 두 pane
  루트 모두 `border-t-[#22c55e]`/`border-t-[#60a5fa]` 라이트 전용 Tailwind 하드코딩을 쓰고 있었는데,
  XAML 은 서버는 라이트·다크 동일 `#22c55e` 지만 장치는 라이트 `#60a5fa`/**다크 `#3b82f6`** 로 달라
  React 장치 패널이 다크 모드에서도 `#60a5fa` 를 칠하는 진짜 패리티 갭이었다. `app.css` 에
  `--ops-server-panel-border`/`--ops-device-panel-border` 토큰(`:root`/`.dark`)을 추가하고 두 pane
  의 `border-t-[...]` 클래스를 `border-t-[var(--ops-...-panel-border)]` 로 바꿨다(Phase 38
  `via-[var(--slide-lock-shimmer)]` 와 같은 Tailwind arbitrary-var 패턴). 레이아웃(`border-t-2`)·
  타이틀·버튼·day 에디터·배지·diff 하이라이트·Rust 는 전혀 건드리지 않았다. Claude 세션은 `pnpm`
  권한 거부로 자체 검증 불가 → 오케스트레이터 실측(2026-10-02 ~12:45 KST): typecheck/lint PASS,
  vitest **499**/82, cargo **584**, clippy clean — 아래 "Phase 42 verification" 참고.
- Phase 43(`ServerPane.tsx`/`DevicePane.tsx` SERVER/DEVICE 캡션 칩 + Load/Send-one 버튼 Foreground
  를 `OpsServerAccentBrush`/`OpsDeviceAccentBrush` ThemeDictionaries 토큰으로 배선) 구현 완료 → §6
  "운영시간 — 서버 패널"/"운영시간 — 장치 패널" 행이 갱신됐다 — 아래 "Phase 43 verification" 참고.
  오케스트레이터 인벤토리가 지적한 갭은 하드코딩 hex 잔여가 아니라 **누락된 XAML 악센트 표면** 이었다
  — React 두 pane 에는 SERVER/DEVICE 캡션 칩과 Load/Send-one 버튼 악센트 Foreground 자체가 없었다.
  `app.css` 에 `--ops-server-accent`(라이트 `#16a34a`/다크 `#4ade80`)/`--ops-device-accent`(라이트
  `#2563eb`/다크 `#60a5fa`) 토큰을 추가하고, 두 pane 헤더에 리터럴 `"SERVER · UI"`/`"DEVICE"` 캡션
  칩(XAML 정적 배경 `#223a2b`/`#1d3149` 그대로 복사, Foreground 만 토큰)을 넣었으며, Load(서버)/
  Send-one(장치) 버튼에 `text-[var(--ops-...-accent)]` + `border-[var(--ops-...-panel-border)]`
  클래스를 추가했다. Push/Send-all/Compare 버튼, day 에디터, 배지, diff 하이라이트, CompareDialog,
  Rust 는 건드리지 않았다. Claude 세션은 `pnpm` 권한 거부로 자체 검증 불가 → 오케스트레이터 실측
  (2026-10-02 ~13:05 KST): typecheck/lint PASS, vitest **503**/82 (Phase 42 499 + 캡션/버튼 악센트
  `it()` 4건; Load/Send-one 버튼 매처를 i18n 키 → 한국어 `getByRole` 로 소폭 수정), cargo **584**,
  clippy clean — 아래 "Phase 43 verification" 참고.
- Phase 44(`StatusBar.tsx` Serial 모니터 LIVE 배지를 `SystemFillColorSuccessBrush` 에 대응하는
  기존 `--conn-success-fg` 토큰으로 배선) 구현 완료 → §6 "시리얼 모니터 — 툴바/검색/내보내기" 행이
  갱신됐다 — 아래 "Phase 44 verification" 참고. React 는 LIVE 글자와 6px 점 둘 다
  `hsl(142_71%_45%)` 를 하드코딩했는데, XAML `SerialMonitorPage.xaml:324-328` 은 둘 다
  `{ThemeResource SystemFillColorSuccessBrush}` 다. 그 토큰은 Phase 34 가 MotorGrid OK 배지용으로
  이미 `app.css` 에 `--conn-success-fg`(라이트 `#0f7b0f`/다크 `#6ccb5f`)로 추가해 둔 것이라 새
  토큰 없이 두 클래스만 `text-[var(--conn-success-fg)]`/`bg-[var(--conn-success-fg)]` 로 바꿨다
  (Phase 38/42/43 과 같은 Tailwind arbitrary-var 패턴). 일시정지 배지(`--primary`)·카운터·레이아웃·
  RailIndicators/ConnectionPopover 의 같은 하드코딩 초록(범위 밖, 다음 후보)·Rust 는 건드리지 않았다.
  Claude 세션은 `pnpm` 권한 거부로 자체 검증 불가 → 아래 "Phase 44 verification" 참고(오케스트레이터
  실측 대기).
- Phase 45(`RailIndicators.tsx` 활성 점 + `ConnectionPopover.tsx` 연결 Plug 아이콘을 같은
  `--conn-success-fg` 토큰으로 배선) 구현 완료 → §5 "연결 상태 버튼 + 포트 Flyout"/"시리얼 트래픽
  인디케이터"/"서버 트래픽 인디케이터" 행이 갱신됐다 — 아래 "Phase 45 verification" 참고. 두 곳
  모두 하드코딩 `hsl(142_71%_45%)` 를 썼는데, WinUI 쪽은 Phase 44 의 `SystemFillColorSuccessBrush`
  같은 깨끗한 1:1 ThemeResource 가 아니다 — `SettingsViewModel.cs:70-72` 의 `ConnectionStatusBrush`
  는 연결됨 `#4CC980`/연결 끊김 회색을 **하드코딩 ARGB** 로 생성하고, `MainWindow.xaml.cs:21-25`
  의 트래픽 브러시도 RX 청록(`#33D1C4`)/TX 주황(`#FFA33A`)/서버 `#4CD964` 하드코딩 상수다. 그래도
  오케스트레이터 결정에 따라 새 토큰을 만들지 않고 Phase 34/44 가 쓰는 Fluent 성공 Foreground
  토큰으로 통일했다 — React 의 단순화된 2-점 레이아웃(원래 WinUI 멀티닷 RX/TX/Server 크롬 대신)과
  StatusBar(Phase 44 완료)는 건드리지 않았다. 오케스트레이터 실측(2026-10-02 ~13:38 KST):
  typecheck/lint PASS, vitest **504**/83, cargo **584**, clippy clean — 아래 "Phase 45 verification" 참고.
- Phase 46(`PacketRow.tsx` 경고 ⚠/요약 텍스트 + `PacketsTab.tsx` 상세 parseError 의 하드코딩
  `hsl(0_72%_51%)` 를 Phase 35 가 PowerTab 에러 원에 쓴 `--conn-critical` 토큰으로 배선) 구현 완료 →
  §6 "시리얼 모니터 — Packets 탭" 행이 갱신됐다 — 아래 "Phase 46 verification" 참고. WinUI
  `SerialMonitorPage.xaml:187-202` 의 Packets `ListView` 아이템/선택된 패킷 상세 `ParseError`
  TextBlock 은 **Critical 브러시를 전혀 쓰지 않는다**(기본 Foreground) — `HasParseError`
  (`SerialMonitorViewModel.cs:40`)는 필터/카운트에만 쓰인다. React 가 의도적으로 넣은 빨강
  어포던스(파싱 실패 행을 실제로 추적 가능하게)는 그대로 두고, 색 소스만 Phase 35 가 PowerTab
  에러 원에 쓴 `--conn-critical`(`SystemFillColorCriticalBrush`)로 통일했다 — 새 토큰을 만들지
  않았고 `--conn-danger`/`--conn-fault`/`--conn-motor-error`(역할이 다른 기존 토큰)도 재사용하지
  않았다. 오케스트레이터 실측(2026-10-02 ~13:56 KST): typecheck/lint PASS, vitest **504**/83, cargo
  **584**, clippy clean — 아래 "Phase 46 verification" 참고.
- Phase 47(설정 페이지 `ConnectionSection.tsx` 상태 줄에 플러그 아이콘 + `BoolToColorBrushConverter`
  (`#4CC980`/`#808080`) 크롬 배선) 구현 완료 → §6 "설정 — 연결 섹션" 행이 갱신됐다 — 아래
  "Phase 47 verification" 참고. Phase 19 가 이미 둔 `lib/color.ts::boolToColorBrush` 와
  `--conn-connected`/`--conn-disconnected` 토큰을, ConnectionPopover 가 이미 쓰는 lucide
  `Plug`/`Unplug` 아이콘과 함께 Settings 상태 줄에 처음으로 배선했다 — 새 토큰·새 색 헬퍼
  없음. 아이콘+상태 텍스트를 `bg-[hsl(var(--muted))]` 칩(WinUI
  `SystemControlBackgroundChromeMediumLowBrush` 근사)으로 감쌌다. Phase 45 가 셸
  ConnectionPopover 를 `--conn-success-fg` 로 통일한 것과 달리, Settings 는 원본
  `BoolToColorBrushConverter` 호출부이므로 `--conn-connected`(#4CC980)/`--conn-disconnected`
  (#808080)를 그대로 쓴다 — ConnectionPopover 는 건드리지 않았다. 에러 `text-red-500`·
  연결/해제 로직·Rust 는 무변경. 오케스트레이터 실측(2026-10-02 ~14:12 KST): typecheck/lint
  PASS, vitest **505**/83, cargo **584**, clippy clean — 아래 "Phase 47 verification" 참고.
- Phase 48(`ConnectionSection.tsx`/`ConnectionPopover.tsx` 에러 문단의 하드코딩 Tailwind
  `text-red-500` 를 Phase 35 `--conn-critical` 토큰으로 배선) 구현 완료 → §6 "설정 — 연결 섹션"
  행이 갱신됐다 — 아래 "Phase 48 verification" 참고. `SettingsPage.xaml:86-125` 에는 Critical
  브러시가 걸린 연결-에러 `TextBlock` 이 없다(`SettingsViewModel.cs` ~L545 의
  `// Ideally show error message` 주석만 있음) — 두 에러 `<p>` 는 WinUI 원본이 없는 React
  단독 어포던스이고, 가장 가까운 WinUI 에러 텍스트 브러시는 `DeviceDetailPage.xaml:176-182`/
  `BackendSettingsPage.xaml`/`BackendObjectMappingDialog.xaml` 이 쓰는
  `SystemControlErrorTextForegroundBrush` 다(같은 Critical 계열, 새 토큰은 만들지 않았다 —
  Phase 46 이 Packets 텍스트에 이미 쓴 `--conn-critical` 재사용). `DeviceDetailPage.tsx`
  `loadError`/`PowerTab.tsx` `powerStatusMessage`/backend-settings 다이얼로그들/`TitleBar.tsx`
  의 `text-red-500` 는 범위 밖으로 남겼다. 오케스트레이터 실측(2026-10-02 ~14:26 KST):
  typecheck/lint PASS, vitest **507**/83, cargo **584**, clippy clean — 아래 "Phase 48
  verification" 참고.
- Phase 49(`DeviceDetailPage.tsx` `loadError` / `PowerTab.tsx` `powerStatusMessage` 에러
  문단의 하드코딩 Tailwind `text-red-500` 를 Phase 35 `--conn-critical` 토큰으로 배선) 구현
  완료 → §6 "장치 상세 — 헤더 / 상태 도트" / "장치 상세 — 전원 릴레이" 행이 갱신됐다 — 아래
  "Phase 49 verification" 참고. `DeviceDetailPage.xaml:176-182` 의 `LastLoadError` 는
  `SystemControlErrorTextForegroundBrush` 로 직접 대응하는 WinUI 짝이 있지만, Power ON/OFF
  주변(`DeviceDetailPage.xaml` ≈L703-741)에는 `powerStatusMessage` 에 대응하는 Critical
  TextBlock 이 없다(React 단독 어포던스, Phase 46/48 과 같은 패턴) — 새 토큰은 만들지 않고
  기존 `--conn-critical` 을 재사용했다. backend-settings 다이얼로그들/`TitleBar.tsx` 의
  `text-red-500` 는 범위 밖으로 남겼다. 오케스트레이터 실측(2026-10-02 ~14:35 KST):
  typecheck/lint PASS, vitest **507**/83, cargo **584**, clippy clean — 아래 "Phase 49
  verification" 참고.
- Phase 50(backend-settings 패밀리 — `ApiKeyPromptDialog.tsx` `error` / `MappingDialog.tsx`
  `validationError` / `LocalPanel.tsx` 필드 메시지 3곳 + 비교 목록 mismatch 항목 /
  `RegistrationWizard/index.tsx` `statusMessage` 에러 문단의 하드코딩 Tailwind `text-red-500` 를
  Phase 35 `--conn-critical` 토큰으로 배선) 구현 완료 → §6 "백엔드 설정 — 로컬 설정 / 비교" /
  "백엔드 등록 위저드 (3단계)" / "오브제 매핑 편집 다이얼로그" / "API 키 시작 프롬프트" 행이
  갱신됐다 — 아래 "Phase 50 verification" 참고. `BackendSettingsPage.xaml:251-252`/`283-289`
  (SwVersion/StoreCountryCode/PcId 비교 메시지)와 `BackendObjectMappingDialog.xaml:74`
  (ValidationMessage) 는 `SystemControlErrorTextForegroundBrush` 로 직접 대응하는 WinUI 짝이
  있다. `BackendApiKeyPromptDialog.xaml` 의 저장 실패 에러와 `BackendRegistrationDialog.xaml:
  182-184` 의 `StatusMessage` 는 WinUI 쪽에 Critical/ErrorText 브러시가 없는 React 단독
  어포던스(전자)/브랜드 없는 기본색(후자)이라 새 토큰 없이 기존 `--conn-critical` 을
  재사용했다. `LocalPanel.tsx` 의 비교 목록은 WinUI 에 없는 React 전용 카드라 match 항목은
  muted 로 남기고 mismatch 항목만 critical 로 바꿔 필드 메시지 `<p>` 들과 색을 맞췄다.
  `TitleBar.tsx` 의 `hover:bg-red-500` 닫기 버튼(크롬, Fluent-critical 텍스트 아님)은 범위
  밖으로 남겼다. Claude 세션은 `pnpm`/`cargo` 실행이 권한 거부로 막혀 자체 검증을 못 했다 —
  측정치는 오케스트레이터 몫.
- Phase 51(`TitleBar.tsx` Close 버튼의 마지막 하드코딩 `hover:bg-red-500` 를 새 토큰
  `--titlebar-close-hover`(`#c42b1c`, 라이트/다크 동일)로 배선) 구현 완료 → §6 "커스텀
  타이틀바 + 버전 배지" 행이 갱신됐다 — 아래 "Phase 51 verification" 참고. Windows 캡션 Close
  PointerOver 는 OS 가 그리는 관례색이라 `MainWindow.xaml` 에는 대응 `Foreground`/`Background`
  ThemeResource 가 없다(정직한 공백) — 라이트 헥스가 Phase 35 `--conn-critical` 라이트와 같을
  뿐, 다크는 의도적으로 `--conn-critical` 다크(`#ff99a4`, 연한 핑크)를 따르지 않고 라이트와
  같은 `#c42b1c` 를 유지한다(Close 호버는 양 테마 모두 불투명 강한 빨강 + 흰 글리프). 이
  slice 이후 `rg 'text-red-500|bg-red-500|hover:bg-red' app/src -g '*.tsx' -g '*.ts'` 는
  프로덕션 히트 없이 테스트 파일의 부정 어서션만 남는다. Claude 세션은 `pnpm`/`cargo` 실행이
  권한 거부로 막혀 자체 검증을 못 했다 — 측정치는 오케스트레이터 몫.
- Phase 52(`ServerPane.tsx`/`DevicePane.tsx` SERVER/DEVICE 캡션 칩의 마지막 하드코딩
  `bg-[#223a2b]`/`bg-[#1d3149]` 를 새 토큰 `--ops-server-chip-bg`/`--ops-device-chip-bg`(동일
  헥스, 라이트/다크 공통)로 배선) 구현 완료 → §6 "운영시간 — 서버 패널"/"운영시간 — 장치 패널"
  행이 갱신됐다 — 아래 "Phase 52 verification" 참고. `OperatingHoursSyncPage.xaml:139`/`:373`
  의 `<Border Background="#223a2b"/"#1d3149">` 는 ThemeDictionary 키가 아니라 **정적 리터럴**이라
  대응하는 `OpsServerChipBackgroundBrush`/`OpsDeviceChipBackgroundBrush` ThemeResource 는 존재하지
  않는다(정직한 공백) — 그래서 두 토큰은 라이트/다크 동일 값이다. Phase 43 이 배선한 캡션 칩
  Foreground(`--ops-server-accent`/`--ops-device-accent`), 패널 보더, Load/Send-one 버튼은 건드리지
  않았다. 이 slice 이후 `rg 'bg-\[#223a2b\]|bg-\[#1d3149\]' app/src -g '*.tsx' -g '*.ts'` 는
  프로덕션 히트 없이 테스트 파일의 부정 어서션만 남는다. 오케스트레이터 실측(2026-10-02
  ~15:12 KST): typecheck/lint PASS, vitest **511**/84, cargo **584**, clippy clean.
- Phase 53(PowerTab RelayWarning 경고 배너의 마지막 하드코딩 Tailwind `amber-*`(+ `dark:` 오버라이드)
  를 새 토큰 `--conn-caution-fg`/`--conn-caution-bg`(Fluent `SystemFillColorCautionBrush`/
  `SystemFillColorCautionBackgroundBrush`)로 배선) 구현 완료 → §6 "장치 상세 — 전원 릴레이" 행이
  갱신됐다 — 아래 "Phase 53 verification" 참고. `DeviceDetailPage.xaml:818`(`Background`)/`:820`
  (`BorderBrush`) 이 대상이고, 본문 `TextBlock`(L831)은 `TextFillColorPrimaryBrush`(기본 전경)라
  건드리지 않았다 — React 는 이모지 `⚠` 와 본문을 같은 `<p>` 에 담아 배경/테두리만 caution 토큰을
  쓰고 글자색은 상속되는 기본값 그대로 둔다. FileEditor 의 `amber-*` 저장-차단 배너
  (`InfoBar Severity="Warning"`, 다른 컨트롤)와 TitleBar Minimize/Maximize 는 범위 밖으로 남겼다.
  이 slice 이후 `rg 'amber-' app/src/routes/device-detail/PowerTab -g '*.tsx' -g '!*.test.tsx'` 는
  히트 없음. 오케스트레이터 실측(2026-10-02 ~15:22 KST): typecheck/lint PASS, vitest **512**/84,
  cargo **584**, clippy clean.
- Phase 54(FileEditor 저장-차단 경고 배너의 마지막 하드코딩 Tailwind `amber-*`(border/bg +
  AlertTriangle 아이콘)를 Phase 53 이 만든 `--conn-caution-fg`/`--conn-caution-bg` 토큰 재사용으로
  배선) 구현 완료 → §6 "장치 상세 — 파일 편집/저장/검증" 행이 갱신됐다 — 아래 "Phase 54
  verification" 참고. `DeviceDetailPage.xaml:896-901` 의 `InfoBar Severity="Warning"` 이 대상이며,
  이 컨트롤은 페이지-로컬 전용 ThemeResource 없이 Severity 가 Fluent Caution 팔레트로 직접
  매핑되므로 Phase 53 이 이미 만든 토큰을 그대로 재사용하는 것이 의도된 포팅이다. 새 CSS 변수는
  추가하지 않았다. 제목/본문 텍스트 색, textarea, Verify/Save 버튼, FileTree 는 건드리지 않았다.
  이 slice 이후 `rg 'amber-' app/src -g '*.tsx' -g '!*.test.tsx'` 는 히트 없음 — 남은 프로덕션
  비-토큰 크롬은 TitleBar Minimize/Maximize `hover:bg-black/10` 뿐이다(범위 밖, 손대지 않음).
- Phase 55(TitleBar Minimize/Maximize 하드코딩 Tailwind `hover:bg-black/10` 를 새 토큰
  `--titlebar-caption-hover` 로 배선) 구현 완료 → §6 "커스텀 타이틀바 + 버전 배지" 행이
  갱신됐다 — 아래 "Phase 55 verification" 참고. `MainWindow.xaml`/`.xaml.cs` 는
  `ExtendsContentIntoTitleBar = true` + `SetTitleBar(AppTitleBar)` 로 Minimize/Maximize/Close 를
  OS 가 직접 그리므로 MainWindow 자체에는 캡션 PointerOver 용 ThemeResource 가 없다(Phase 51
  Close 때와 동일한 상황). 저장소에서 유일하게 non-Close 캡션 hover 를 커스터마이즈하는 WinUI
  경로는 분리창 `SerialMonitorWindow.xaml.cs:54` 의 `ButtonHoverBackgroundColor`
  (light `FromArgb(255, 225, 225, 225)` / dark `FromArgb(255, 60, 60, 60)`)뿐이라 그 헥스를 그대로
  인용해 `--titlebar-caption-hover`(light `#e1e1e1` / dark `#3c3c3c`)를 새로 만들었다. Close 는
  Phase 51 의 `--titlebar-close-hover` 그대로 두었다(건드리지 않음). 분리창
  `AppWindowTitleBar` 12색 전체 포트는 Windows 전용이라 여전히 미이식이다(범위 밖). 이 slice
  이후 `rg 'hover:bg-black' app/src -g '*.tsx' -g '!*.test.tsx'` 는 히트 없음.
- Phase 56(`AutosyncCountdownBadge` 가 쓰던 muted shadcn 핀 보더/전경(`border-[hsl(var(--border))]`
  / `text-[hsl(var(--muted-foreground))]`) 를 WinUI `AutoSyncBadge` 가 실제로 쓰는 세 토큰으로
  배선) 구현 완료 → §7 "자동동기화 카운트다운 (60초)" 행이 갱신됐다 — 아래 "Phase 56
  verification" 참고. `OperatingHoursSyncPage.xaml:88-106` 의 `AutoSyncBadge` Border 는
  `Background="{ThemeResource OpsAutoSyncBadgeBrush}"` / `BorderBrush="{ThemeResource
  OpsDevicePanelBorderBrush}"` / (아이콘+텍스트) `Foreground="{ThemeResource
  OpsDeviceAccentBrush}"` 를 쓴다. `OpsDevicePanelBorderBrush`/`OpsDeviceAccentBrush` 는 이미
  Phase 42/43 에서 `--ops-device-panel-border`/`--ops-device-accent` 로 포팅돼 있어 재사용했고,
  `OpsAutoSyncBadgeBrush` 만 새 토큰 `--ops-autosync-badge-bg`(light `#2563eb`
  `OperatingHoursSyncPage.xaml:25` / dark `#1f4f88` `:39`)로 추가했다. 카운트다운 리스너/타이머/
  null-until-event 로직, i18n 키, 이벤트 이름은 전혀 건드리지 않았다 — 크롬(클래스)만 바뀌었다.
  FontIcon(`E895`)은 슬라이스를 작게 유지하기 위해 들이지 않았다(범위 밖, 텍스트만). DevicePane
  "전체 비교" `OpsWarningBrush`, ops 페이지/패널 배경 브러시, RailIndicators 칩 pill,
  `AppWindowTitleBar` 는 범위 밖으로 손대지 않았다.
- Phase 57(DevicePane "전체 비교" 버튼의 평범한 `variant="outline"` 크롬을 WinUI
  `OpsWarningBrush` 로 배선) 구현 완료 → §6 "운영시간 — 장치 패널" 행이 갱신됐다 — 아래 "Phase
  57 verification" 참고. `OperatingHoursSyncPage.xaml:623-635` 의 Compare-all `<Button>` 은
  `BorderBrush="{ThemeResource OpsWarningBrush}"` / `Foreground="{ThemeResource
  OpsWarningBrush}"` 만 쓰고 `Background` 는 건드리지 않으므로 `variant="outline"` 은 그대로
  두고 보더+텍스트 색만 새 토큰 `--ops-warning`(light `#d97706`
  `OperatingHoursSyncPage.xaml:26` / dark `#f59e0b` `:40`)으로 배선했다. 바로 옆 Compare-one
  버튼(`:612-622`)은 `OpsWarningBrush` 바인딩이 없어 손대지 않았다. Fluent
  `SystemFillColorCautionBrush`(`--conn-caution-*`, Phase 53/54)와는 다른 브러시라 재사용하지
  않고 새 토큰을 만들었다. 로직(`compareAllDevices`/`busy`/i18n)은 전혀 건드리지 않았다 —
  크롬(클래스) 한 줄만 바뀌었다. Send-one/Send-all, ops 페이지/패널 배경 브러시,
  RailIndicators 칩 pill, `AppWindowTitleBar` 는 범위 밖으로 손대지 않았다.
- Phase 58(PowerTab 36×36 안전 아이콘 박스의 `Background` 를 WinUI
  `RelayControlIconBackgroundBrush` 로 배선) 구현 완료 → §6 "장치 상세 — 전원 릴레이" 행이
  갱신됐다 — 아래 "Phase 58 verification" 참고. `DeviceDetailPage.xaml:645-647` 의 아이콘 박스
  `<Border>` 는 `Background="{ThemeResource RelayControlIconBackgroundBrush}"`(light `#f8fafc`
  `:16` / dark `#242424` `:28`)를 쓰는데, React 는 `bg-[hsl(var(--muted))]`(shadcn `--muted`)를
  쓰고 있어 정직한 공백이었다 — 새 토큰 `--relay-icon-bg` 로 닫았다. 같은 박스의
  `BorderBrush`/아이콘 `Foreground`/제목 색(Phase 31/35/40)과 글리프, 다른 `bg-[hsl(var(--muted))]`
  표면(에러 상태 박스)은 전혀 건드리지 않았다.
- Phase 59(ServerPane Load 버튼의 `Background` 를 WinUI 정적 `#173922` 토큰으로 배선) 구현 완료 → §6
  "운영시간 — 서버 패널" 행이 갱신됐다 — 아래 "Phase 59 verification" 참고.
  `OperatingHoursSyncPage.xaml:166` 의 Load `<Button>` 은 `Background="#173922"`(정적 리터럴,
  ThemeResource 아님 — 라이트/다크 동일)를 쓰는데, React 는 Phase 43 이 배선한
  border+foreground(`--ops-server-panel-border`/`--ops-server-accent`)만 있고 fill 이 비어 있던
  정직한 공백이었다 — 새 토큰 `--ops-server-load-bg` 로 닫았다. Push 버튼(WinUI 에 커스텀
  Background 없음), DevicePane Send fills, 글리프는 전혀 건드리지 않았다.
- Phase 60(DevicePane Send-one/Send-all 버튼의 `Background` 를 WinUI 정적 `#1d4f86`/`#3b82f6`
  토큰으로 배선) 구현 완료 → §6 "운영시간 — 장치 패널" 행이 갱신됐다 — 아래 "Phase 60
  verification" 참고. `OperatingHoursSyncPage.xaml:576`/`:590` 의 Send-one/Send-all `<Button>`
  은 각각 `Background="#1d4f86"`/`Background="#3b82f6"`(정적 리터럴, ThemeResource 아님 —
  라이트/다크 동일)를 쓰는데, React 는 Phase 43 이 Send-one border+foreground
  (`--ops-device-panel-border`/`--ops-device-accent`)만 배선하고 fill 은 비어 있었고 Send-all
  은 평범한 `variant="outline"` 그대로였다 — 새 토큰 `--ops-device-send-one-bg`/
  `--ops-device-send-all-bg` 로 닫고 Send-all 에는 기존 `--ops-device-panel-border`
  (BorderBrush)도 추가했다. Compare-one/Compare-all, ServerPane Load/Push, 글리프, 스토어
  로직은 전혀 건드리지 않았다.
- Phase 61(운영시간 Autosync/Load/Push/Send/Compare 액션 `FontIcon` 글리프를 기존
  `SegoeFluentIcon` + 명명 PUA 상수로 배선) 구현·검증 완료 → §6 "운영시간 — 서버 패널"/
  "운영시간 — 장치 패널"/"자동동기화 카운트다운" 행이 갱신됐다 — 아래 "Phase 61 verification"
  참고. `OperatingHoursSyncPage.xaml:100`/`:170`/`:178`/`:580`/`:593`/`:617`/`:630` 의
  `FontIcon Glyph="&#xE895;"|E896|E898|E8F1|E8AB` 를 React 가 텍스트만 그리던 자리에
  `OPS_AUTOSYNC/LOAD/PUSH/SEND_ALL/COMPARE_GLYPH` + `SegoeFluentIcon`(11px/13px)로 닫았다.
  Push+Send-one 은 E898, Compare-one+Compare-all 은 E8AB 를 공유. 색/Background/Border/
  Foreground 토큰은 전혀 건드리지 않았다(Phase 42–60 유지). CompareDialog lucide chevron
  과 ops 페이지/패널 배경·RailIndicators pill·AppWindowTitleBar 는 계속 범위 밖.
- Phase 62(`MotionControlCard` Play/Stop/Pause 이모지를 기존 `SegoeFluentIcon` + 명명 PUA
  상수로 배선) 구현 완료 → §6 "장치 상세 — 모션 제어" 행이 갱신됐다 — 아래 "Phase 62
  verification" 참고. `DeviceDetailPage.xaml:253`/`:262`/`:271` 의
  `FontIcon Glyph="&#xE768;"|E71A|E769` 를 React 가 텍스트 글리프(`▶`/`■`/`❚❚`)로 그리던
  자리에 `MOTION_PLAY/STOP/PAUSE_GLYPH` + `SegoeFluentIcon`(20px/16px/16px)으로 닫았다.
  RepeatPlay(`↻`)는 WinUI 가 custom `Path`/`Viewbox` 라 FontIcon 이 아니므로 손대지 않았다.
  색/Background/Border/Foreground 토큰은 전혀 건드리지 않았다. PowerTab `⚡`/`⚠`/`!`,
  DeviceHeader `←`, MotorGrid 는 계속 범위 밖.
- Phase 63(PowerTab Relay 헤더/RelayWarning/에러 상태 이모지를 기존 `SegoeFluentIcon` + 명명
  PUA 상수로 배선) 구현 완료 → §6 "장치 상세 — 전원 릴레이" 행이 갱신됐다 — 아래 "Phase 63
  verification" 참고. `DeviceDetailPage.xaml:499`/`:791`/`:826` 의
  `FontIcon Glyph="&#xE945;"|E783|E7BA` 를 React 가 `⚡`/`!`/`⚠` 텍스트로 그리던 자리에
  `POWER_RELAY/ERROR/WARNING_GLYPH` + `SegoeFluentIcon`(16px/13px/14px)으로 닫았다. 색/
  클래스/aria-hidden 구조, LOCK/UNLOCK(Phase 40), DeviceHeader `←`, MotorGrid 는 계속
  범위 밖.
- Phase 64(`DeviceHeader` Back 이모지를 기존 `SegoeFluentIcon` + 명명 PUA 상수로 배선)
  구현 완료 → §6 "장치 상세 — 헤더 / 상태 도트" 행이 갱신됐다 — 아래 "Phase 64 verification"
  참고. `DeviceDetailPage.xaml:104` 의 `FontIcon Glyph="&#xE72B;"` 를 React 가 유니코드
  `←` 로 그리던 자리에 `BACK_GLYPH` + `SegoeFluentIcon`(14px)으로 닫았다. `aria-label="Back"`/
  버튼 클래스/클릭 핸들러, 색/Background/Border/Foreground 토큰, PowerTab/MotionControlCard/
  MotorGrid 는 전혀 건드리지 않았다.
- Phase 65(`MotorGrid` 모터-id 에 기존 `SegoeFluentIcon` + 명명 PUA 상수 추가 배선) 구현
  완료 → §6 "장치 상세 — 모터 그리드 + 폴링" 행이 갱신됐다 — 아래 "Phase 65 verification"
  참고. `DeviceDetailPage.xaml:428` 의 `FontIcon Glyph="&#xE966;"` 를 React 가 `displayId`
  텍스트만 보여주던 자리에 `MOTOR_ID_GLYPH` + `SegoeFluentIcon`(12px, muted)으로 추가했다.
  레이아웃/색/슬라이더/에러 스트라이프·배지, PowerTab/MotionControlCard/ops/DeviceHeader
  글리프는 전혀 건드리지 않았다.
- Phase 66(`MotionControlCard` RepeatPlay 텍스트 글리프를 custom `Path`/`Viewbox` SVG 로
  배선) 구현 완료 → §6 "장치 상세 — 모션 제어" 행이 갱신됐다 — 아래 "Phase 66 verification"
  참고. `DeviceDetailPage.xaml:280-292` 의 `RepeatPlayGeneratedIcon`(`Viewbox` 20×20, `Grid`
  22×22, Path 3개 `RepeatPlayTopArrowPath`/`RepeatPlayBottomArrowPath`/
  `RepeatPlayTrianglePath`, `Fill="{ThemeResource TextFillColorPrimaryBrush}"`)을 React 가
  유니코드 `↻` 로 그리던 자리에 Path `Data` 를 그대로 옮긴 인라인 `<svg>`(`RepeatPlayIcon`,
  viewBox `0 0 22 22`, 20×20, `fill="currentColor"`)로 교체했다 — `SegoeFluentIcon` 이 아니라
  WinUI 와 같은 custom `Path` 지오메트리다. `aria-label="Repeat Play"`/`title`/`onClick`/
  `ICON_BUTTON` 클래스, Play/Stop/Pause `SegoeFluentIcon`(Phase 62), 새 CSS 색 토큰은 전혀
  건드리지 않았다.
- Phase 67(Dashboard `DeviceCard` Play/Stop 버튼의 유니코드 `▶`/`■` 를 기존 `SegoeFluentIcon` +
  명명 PUA 상수로 배선) 구현 완료 → §6 "대시보드 — 장치 카드 그리드" 행이 갱신됐다 — 아래
  "Phase 67 verification" 참고. `DashboardPage.xaml:254-257` 의 `FontIcon
  Glyph="{x:Bind …, Converter=MotionStateToButtonIcon}"` + `MotionStateToButtonIconConverter`
  (`ConnectionConverters.cs:128-136`: Playing→``, else→``)를 React 가 버튼 텍스트에
  유니코드 `▶`/`■` 를 접두로 붙이던 자리에 선두 `SegoeFluentIcon`(`MOTION_PLAY_GLYPH`/
  `MOTION_PAUSE_GLYPH`, 12px) + 그대로인 `buttonLabel` 텍스트로 닫았다 — Phase 62 가 이미 만든
  상수를 재사용했을 뿐 새 글리프/토큰은 없다. Play/Stop 클릭 TODO, `stopPropagation`, Details
  버튼, 레이아웃/색/테두리/IndicatorRow/진행률 바는 전혀 건드리지 않았다.
- **Next (Phase 68 — launched 2026-10-02 ~18:35 KST)**: surgical chrome queue **EXHAUSTED** after
  Phase 67. Standing ask → logic/feature parity. Hostable slice chosen: **Dashboard `DeviceCard`
  Play/Stop real wiring** (§11-1 option (b); WinUI still has `// TODO`, but user prefers implement
  with mocks). Pattern: `deviceStore` → `deviceMotionCtrl(Play|Stop)` → `applyDeviceStatus`.
  Claude Sonnet High brief: `/workspace/claude-tasks/phase68-devicecard-playstop-wiring.md`.
  Skipped (not hostable / need product decision / Windows): terminal tab (§11-2), ops header back
  (§11-4), PasswordVault live, golden COM, field pilot, packaging/signing, ARM64, app-crate
  `gio-sys` compile. Do **not** invent fake chrome Phase 68.
- Phase 68(Dashboard `DeviceCard` Play/Stop → real `device_motion_ctrl` wiring, §11-1 option (b))
  구현 완료 → §6 "대시보드 — 장치 카드 그리드" 행과 §11-1 1번 행이 갱신됐다 — 아래 "Phase 68
  verification" 참고. `deviceStore.ts` 에 `playMotion`/`stopMotion` 을 추가해
  `deviceDetailStore.applyMotion` 과 같은 패턴(`deviceMotionCtrl(id, action)` → 성공 시
  `applyDeviceStatus(device)` 로 병합, 실패/`null` 은 조용히 무시, `ipc/invoke.ts` 가 이미
  토스트)으로 구현했고, `DeviceCard.tsx` 의 버튼 `onClick` 이 `buttonLabel`(`motionStateButtonLabel`)
  이 "Stop" 이면 `stopMotion`, 아니면 `playMotion` 을 호출한다 — WinUI 는 여전히 TODO 지만,
  사용자 standing ask 가 호스트 가능한 로직 갭을 implement 쪽으로 선택했다. Pause 호출/네비게이션/
  낙관적 motionState 추정은 추가하지 않았다(브리프 명시 제외).
- **Next (2026-10-02 ~20:35 KST)**: Phase 68 closed. Re-audited `parity-checklist.md` + §11 +
  PARTIAL rows for another **LOGIC/FEATURE** hostable slice under standing ask. **No honest (A)
  remains on this Linux box** — do **not** launch Phase 69 / do **not** invent chrome. Remaining:
  (B) §11 product BLOCKED needing user choice (#2 terminal tab default exclude, #3 metrics
  placeholders, #4 ops back button, #5 XBee-only UI, #6 USB device-name revive, #8 StatusBar real
  connect wiring vs dropped hardcoded dot, #9 scan cancel, #10 wizard rollback, #13 ARM64);
  (C) Windows/field — PasswordVault, golden COM, serial enum/open-path, NSIS/MSI+signing+updater,
  app-crate `gio-sys` compile, PARTIAL e2e (#5/#7/#9 gate·PING·ops-cache, status poll, autosync),
  field pilot. §11-1/#7/#11/#12 already resolved (Play/Stop Phase 68; single-window route; toast
  Phase 14a/18; API-key presence-only). Unblock (B) with explicit product picks; unblock (C) on a
  Windows host with COM/certs.
- `Frontend` / `Backend` 열은 **계획 경로**다(아직 존재하지 않음). `legacy-winui/` 접두는
  Phase 4-1 이동 후 경로이며, 현재 저장소에서는 `AnimatronicsControlCenter/...` 이다.
- `Test` 열은 이식 대상 기존 테스트 또는 신규 테스트 계획을 적었다.

---

## 1. 분석 / 기반 (Phase 1–4)

| 기능명 | 기존 구현 위치 | migration 대상 | Frontend | Backend | Test | 상태 | 비고 |
|---|---|---|---|---|---|---|---|
| 저장소 전수 분석 | 저장소 전체 | `docs/architecture.md` | — | — | — | `DONE` | 언어·프로젝트·XAML 17개·DI·네이티브 의존 전수 기록 |
| XAML 화면 인벤토리 | `UI/Views/*.xaml`, `MainWindow.xaml`, `App.xaml`, `UI/Controls/*.xaml` | `docs/xaml-inventory.md` | — | — | — | `DONE` | 17개 전부 + 인라인 다이얼로그 2개 |
| 기능/의존 관계 인벤토리 | `UI/ViewModels/*`, `Infrastructure/*`, `Core/*` | `docs/feature-inventory.md` | — | — | — | `DONE` | DI 수명, VM↔Service↔Model, 테스트 자산 분류 |
| 마이그레이션 계획 | — | `docs/migration-plan.md` | — | — | — | `DONE` | 13 Phase, 리스크 12종, 의존성 매핑 |
| 진행 현황 표 | — | `docs/migration-status.md` | — | — | — | `DONE` | 이 문서 |
| legacy-winui/ 이동 | `AnimatronicsControlCenter/`, `Verification/` | `legacy-winui/**` | — | — | 기존 332 테스트 재통과 | `IMPLEMENTING` | Phase 4-1. 파일시스템 `mv` 로 이동(이 세션은 `git mv`/`git add`/`git commit` 실행이 샌드박스 승인 정책에 막혀 플레인 `mv` 사용; 바이트 동일성은 rename 특성상 보장됨, `.cs`/`.xaml` 내용 미변경). `dotnet build`/`test` 332건 재통과는 Windows 호스트/CI에서 검증 필요(이 Linux 샌드박스에 `dotnet` 없음) |
| Tauri 2 프로젝트 스캐폴드 | — | `app/` | `app/src/**` | `app/src-tauri/**` | `pnpm vitest run`, `cargo test` | `IMPLEMENTING` | Phase 4-2~4-4. 디렉터리/설정/소스 스캐폴드 작성 완료. 이 세션은 `pnpm`/`cargo` 실행이 샌드박스 승인 정책에 막혀(webkit2gtk 누락 여부와 별개로) `pnpm install`, `pnpm typecheck/lint/test`, `pnpm tauri dev/build` 전부 미검증 — 사람 또는 CI에서 최초 실행 필요. 또한 `app/src-tauri/icons/*` 실제 아이콘 파일이 아직 없어 `tauri.conf.json` 의 `bundle.icon` 참조가 깨져 있음(별도 자산 작업 필요, Phase 4-2 산출물에 포함 안 됨) |
| Rust 워크스페이스 / 크레이트 5개 | — | `app/src-tauri/crates/*` | — | `acc-protocol`, `acc-link`, `acc-xbee`, `acc-backend`, `acc-core` | `cargo clippy -D warnings` | `IMPLEMENTING` | Phase 4-4. 5개 크레이트 Cargo.toml + lib.rs 스켈레톤(각 책임만 주석, 로직 없음) 작성 완료. `cargo check/test/clippy` 는 위와 같은 이유로 이 세션에서 미실행 |
| Rust↔TS 타입 생성 | — | `ts-rs` | `src/ipc/bindings.ts` | `src-tauri/src/commands/mod.rs` (`AppInfo`) | 타입 변경 시 typecheck 반영 확인 | `IMPLEMENTING` | `ts-rs` 로 결정. 샘플 DTO(`AppInfo`)에 `#[ts(export)]` 연결, `bindings.ts` 는 `cargo test` 를 실행 못해 수작업으로 동일 결과물을 작성해 둠 — 최초 `cargo test` 실행 시 실제 생성물과 일치하는지 확인 필요 |
| CI 파이프라인 | 없음 | GitHub Actions 2개 | `pnpm lint/typecheck/vitest` | `cargo fmt/clippy/test` | 자체 | `DONE` | `legacy.yml`(Windows runner), `app.yml`(ubuntu, pnpm + cargo) 작성 완료. 실제 그린 여부는 최초 push/PR 시 확인 |

---

## 2. 프로토콜 / 통신 코어 (Phase 5–7)

| 기능명 | 기존 구현 위치 | migration 대상 | Frontend | Backend | Test | 상태 | 비고 |
|---|---|---|---|---|---|---|---|
| 바이너리 프로토콜 정의(enum/헤더/상수) | `Core/Protocol/BinaryProtocol.cs` | `acc-protocol` | — | `crates/acc-protocol/src/proto.rs` | `tests/binary_protocol_compatibility.rs` | `DONE` | Phase 5a. cmd 15종(`SetOperateTime`/`GetOperateTime` 포함), 오류코드 8종, `DEVICE_FRAME_MAX_BYTES=4096`, path ≤127B / content ≤2047B. `wire_enum!` 가 `from_u8`(타입 변환) + `label`(C# `ToString()` 문자열, 미정의 바이트는 10진수)을 생성해 `(Enum)byte` 캐스트 동작을 유지 |
| 바이너리 인코더 | `Core/Protocol/BinarySerializer.cs` | `acc-protocol` | — | `serializer.rs` | `tests/binary_serializer.rs`, `tests/binary_protocol_compatibility.rs` | `DONE` | Phase 5a. LE, packed, velocity ×100 고정소수점. `Math.Round` 는 banker's rounding 이므로 `wire::round_half_even` 사용(`f64::round` 쓰면 `.5` 에서 raw 1스텝 어긋남) |
| 바이너리 디코더 | `Core/Protocol/BinaryDeserializer.cs` | `acc-protocol` | — | `deserializer.rs` | `tests/binary_deserializer.rs`, `tests/firmware_file_truncation.rs` | `DONE` | Phase 5a. `try_parse_response_header`, `parse_get_files_response`(ParentIndex 트리) 등. 잘린 프레임을 거부하지 않는 C# 관용성 유지 |
| 패킷 디코더(모니터용) | `Core/Protocol/BinaryPacketDecoder.cs` (560줄) | `acc-protocol` | 표시만 | `packet_decoder.rs` | `tests/binary_packet_decoder.rs` | `DONE` | Phase 5a. 시리얼 모니터 "Packets" 탭의 핵심. 파싱 오류 카운트 포함. detail 줄 구분자만 CRLF→LF 로 변경(프런트 전달용, README 에 기록) |
| 오류 코드 → 문구 | `Core/Protocol/BinaryProtocolErrorText.cs` | `acc-protocol` + i18n | `i18n` 키 | `error_text.rs` | `tests/firmware_protocol_limit.rs` | `DONE` | Phase 5a 에서는 Rust 에 유지 — 패킷 디코더가 `description=` 줄에 그대로 싣는다. i18n 키 추출은 Phase 6 UI 작업에서 재검토 |
| 펌웨어 파일 잘림 검사 | `Core/Protocol/FirmwareFileTruncationCheck.cs` | `acc-protocol` | 경고 표시 | `firmware.rs` | `tests/firmware_file_truncation.rs` | `TESTING` | **안전 로직 — 회귀 금지.** 판정 입력은 반드시 와이어 `content_len`(`GetFileResponse::content_byte_length`); 재인코딩 길이는 U+FFFD 때문에 커져서 절단을 놓친다(대조군 테스트 포함) |
| 펌웨어 요청 검증(경로/내용 길이) | `Core/Protocol/FirmwareFileRequestValidation.cs`, `FirmwareFileContentFormatting.cs` | `acc-protocol` | — | `firmware.rs` | `tests/firmware_protocol_limit.rs` | `DONE` | Phase 5a. CRLF→장치 형식 정규화 포함 |
| 저장 응답 투영 | `Core/Protocol/SaveFileResponseProjection.cs` | `acc-protocol` | 상태 문구 | `firmware.rs` | `tests/save_file_response_projection.rs` (신규) | `DONE` | Phase 5a. MSTest 전용 클래스가 없어 4가지 판정(무응답/헤더불량/오류상태/경로불일치)을 신규 테스트로 고정 |
| 운영시간 페이로드 인코딩/디코딩 | `Core/Protocol/BinarySerializer.cs`, `BinaryDeserializer.cs`, `Core/OperatingHours/OperatingHoursSchedule.cs` | `acc-protocol` | — | `operating_hours.rs` | `tests/operating_hours_protocol.rs` | `DONE` | Phase 5a. 43B 고정 페이로드 + FNV-1a 32 체크섬. `FromStoreDetail`/`FromBackend`(백엔드 DTO 파싱)는 `acc-backend` 로 이연 |
| 모터 상태 병합 | `Core/Motors/{MotorStatePatch,MotorStateMerger}.cs` | `acc-protocol` | — | `motors.rs` | `tests/motor_state.rs` | `DONE` | Phase 5a. "있으면 patch, 없으면 추가". `ObservableCollection` → `Vec<MotorState>` (변경 통지는 프런트로 이동). `maxRaw` 기본값 180 quirk 보존 |
| 모터 raw↔각도 변환 | `Core/Models/MotorState.cs:57-113` | `acc-protocol` + TS | `lib/motor.ts` (슬라이더 표시) | `motors.rs` | `tests/motor_state.rs` | `DONE` | Phase 5a. 양방향 + 클램프. 슬라이더 편집에 필수. `lib/motor.ts` 쪽은 Phase 6 |
| 장치 모델 | `Core/Models/Device.cs` | `acc-core` | `stores/deviceStore.ts` | `device.rs` | `tests/firmware_status_projection.rs` | `DONE` | Phase 5c. `Device` / `MotionState` / `DeviceCardStatus` + 파생값 `card_status()` · `motion_progress()`. `ObservableObject` 변경 통지는 프런트로 이동. `MotionCreatedAt` 은 `default(DateTime)` → `Option<DateTime<Utc>>` |
| PONG → Device 투영 | `Core/Models/FirmwareStatusProjection.cs` | `acc-core` | — | `status.rs` | `FirmwareStatusProjectionTests` 이식 (`tests/firmware_status_projection.rs`) | `DONE` | Phase 5c. 가상모드 접미사 "(Virtual)" 포함 — 미정의 state 바이트는 `"Unknown"`. MSTest 의 `TryParsePongResponse_*` 2건은 디코더 테스트라 `acc-protocol` 쪽에 유지 |
| CRC16 | `Core/Link/Crc16.cs` | `acc-link` | — | `crc16.rs` | `tests/crc16.rs` (신규) | `DONE` | Phase 5b. CRC-16/CCITT-FALSE(poly 0x1021 / init 0xFFFF / 무반사 / 무 XOR), 프레임 말미 빅엔디언. 표준 검사값 `"123456789"`→`0x29B1` + 전 바이트 1비트 플립 거부 고정 |
| Fragment 프로토콜 v1 | `Core/Link/FragmentProtocol.cs` | `acc-link` | — | `fragment.rs` | `tests/fragment_frames.rs` (신규 골든) | `DONE` | Phase 5b. 헤더 13B, payload ≤30B, msg ≤10KB, frag 500ms / 세션 30s / NACK 200ms / 10라운드 — 상수 전부 테스트로 고정. `(FragmentType)byte` 미정의값 보존(`frame_type: u8`). NACK count 바이트가 255 초과 시 래핑되는 C# 결함은 와이어 호환 때문에 보존(README 참고). `NACK_INTERVAL_MS` 는 C# 에서도 미사용 |
| Fragment 송신기 | `Core/Link/FragmentTransmitter.cs` | `acc-link` | — | `transmitter.rs` | `tests/transmitter.rs`, `tests/loopback.rs` (신규) | `DONE` | Phase 5b. NACK 재전송 + DONE 완료. 전송은 `SendPlan`(프레임 + 프레임 간 지연 10/15/20/30ms) 반환으로 대체 — 실제 송신/`Task.Delay`/DONE 대기는 `acc-xbee`. MTU `clamp(10,34)`, 빈 메시지도 1 프래그먼트, 11번째 NACK 라운드에서 세션 폐기 |
| Fragment 수신기 | `Core/Link/FragmentReceiver.cs` | `acc-link` | — | `receiver.rs` | `tests/receiver.rs`, `tests/loopback.rs` (신규) | `DONE` | Phase 5b. CRC 실패/중복/재조립 + NACK 생성. C# 이벤트 6종 → 순서 보존 `Vec<RxEvent>`; 구독자 없어 유실되던 `OnLog` 는 `RxEvent::Dropped(DropReason)` 으로 회수. `Array.Copy` 예외 2곳(payload_len 초과, payload 합 > total_len)은 drop/`None` 으로 대체 |
| Fragment 세션 관리 | `Core/Link/SessionManager.cs` | `acc-link` | — | `session.rs` | `tests/session.rs` (신규 타임아웃) | `DONE` | Phase 5b. `DateTime.UtcNow` → `Millis` 인자, 500ms `Timer` → `cleanup_expired_sessions(now)` 가 발생한 타임아웃을 반환(슬립 없는 테스트). `TaskCompletionSource<bool>` → `complete_tx_session` 반환값. msg_id 1..=65535 (0 회피) |
| XBee API 프레임 빌더/파서 | `Core/Transport/{ApiFrameBuilder,ApiFrameParser,ApiFrameTypes}.cs` | `acc-xbee` | — | `frame.rs`, `builder.rs`, `parser.rs` | `tests/mode2_escaping.rs`, `tests/frame_builder.rs`, `tests/frame_parser.rs` (신규 골든) | `DONE` | Phase 6a. **API Mode 2 (escaped)** 완비 — 0x7E/0x7D/0x11/0x13 → `0x7D` + XOR 0x20, 시작 구분자만 예외. 길이·체크섬은 **이스케이프 전** 프레임 데이터 기준. Digi 사용자 가이드 예제(`7E 00 02 23 11 CB` → `7E 00 02 23 7D 31 CB`)로 독립 검증. frame id 1..=255(0 회피), 길이 0/257 거부(최대 256), 짧은 body 는 에러 이벤트 + `FramePayload::None` 로 C# 동작 보존 |
| XBee 장치 (AT SH/SL, TX/RX/TxStatus) | `Core/Transport/XBeeDevice.cs` | `acc-xbee` | — | `device.rs`(순수), `transport.rs`(I/O) | `tests/device.rs`, `tests/transport.rs`(가짜 링크), `tests/link_roundtrip.rs` | `DONE` | Phase 6a. 브로드캐스트 `0x000000000000FFFF` + dest16 `0xFFFE`. AT SH/SL 결합(실패 시 0 반환, SH 실패면 SL 미전송), 0x91 → 0x90 정규화, 미요청 TxStatus/AT 응답 드롭. `SendDataNoWait` 의 frame id 0 을 빌더가 덮어쓰는 C# quirk 보존. 이벤트/TCS → `DeviceEvent` 값, 읽기 스레드 → `poll()`. **실장치 스모크는 이연** |
| 시리얼 포트 I/O | `Core/Transport/SerialPortWrapper.cs` | `acc-xbee` | — | `port.rs` (`serialport`, `SerialLink` 트레이트) | `tests/transport.rs`(인메모리 링크) + 실장치 스모크 이연 | `DONE` | Phase 6a. 115200 8N1 / ReadTimeout 100ms / 1024B 읽기 유지. **버퍼 16KB 와 WriteTimeout 2000ms 는 `serialport` 에 설정 API 가 없어 상수로만 문서화**(OS 기본 버퍼, 타임아웃은 읽기·쓰기 공용). Linux 는 `libudev` 기능 비활성(pkg-config/헤더 부재) → 포트 USB 메타데이터 없음, Windows 열거는 영향 없음. 테스트는 트레이트 뒤의 가짜 링크라 `/dev/tty*` 를 열지 않음 |
| 장치별 명령 직렬화 게이트 | `Infrastructure/DeviceCommandGate.cs` | `acc-xbee` | — | `gate.rs` (`Mutex<HashMap<u8, Arc<Semaphore>>>`) | `tests/gate.rs` (신규 동시성 4건) | `DONE` | Phase 6a. `SemaphoreSlim(1,1)` → tokio `Semaphore(1)`(FIFO). `DashMap` 대신 std `Mutex` + 기존 `tokio` 로 신규 lock 항목 없음. 동일 id 직렬화 / 다른 id 병행 / 도착 순서 / 패닉 시 해제(C# `finally` 대응) 고정. **누락 시 RF 충돌 / 응답 오배달** |
| 응답 상관 + 슬라이딩 타임아웃 | `Infrastructure/SerialService.cs:120-201` | `acc-xbee` | — | `correlation.rs` | `tests/correlation.rs` (신규 9건) | `DONE` | Phase 6a. 키 `(srcId, cmd)` 를 문자열 `"3:1"` 대신 `ResponseKey` 구조체로, `Pong→Ping` 되돌림, fragment 활동 시 `SlidingDeadline` 연장(마감은 `now >= deadline`). `session_timeout_ms` = Ping 2s / 그 외 30s — C# `LongTimeoutCommands` 가 읽히지 않는 사실까지 보존. `TaskCompletionSource` 는 대기자 소유로 남기고 여기서는 키 집합만 관리 — Phase 6b 의 `serial.rs` 가 그 대기자다 |
| XBee 서비스 (Fragment 라우팅 / 페이싱 / DONE 대기) | `Infrastructure/XBeeService.cs` | `acc-xbee` | — | `service.rs`, `clock.rs` | `tests/service.rs` (신규 13건) | `DONE` | Phase 6b. C# 이벤트 구독 7개 → `pump()` 한 함수의 라우팅(RF→수신기, NACK/DONE→송신기, SendNack/SendDone→전송, 완료 메시지→`ServiceEvent`). `SendPlan` 프레임 간 지연(10/15/20/30ms)과 NACK 재전송 5프레임마다 20ms 휴지를 주입된 `Clock` 으로 소비 — 테스트는 수동 시계라 무슬립. DONE 대기는 `min(호출자 예산, 30s)`, NACK 10라운드 초과 시 즉시 false(C# `CompleteTxSession(false)` 동작). `cleanup_expired_sessions` 는 500ms 간격으로 틱. `DispatcherQueue` UI 마샬링은 미이식(프런트로 이동) |
| 시리얼 서비스 (가상·실장치 분기 / PING / 스캔) | `Infrastructure/SerialService.cs` | `acc-xbee` | — | `serial.rs` | `tests/serial_service.rs` (신규 17건) | `DONE` | Phase 6b. 가상 모드는 `acc-core::VirtualDeviceManager` + 20ms 지연 + 주소 0, 실장치 모드는 게이트 → 상관 키 등록 → 브로드캐스트 전송 → 슬라이딩 마감 대기. **Fragment 활동 시 응답 타임아웃 연장**을 전용 테스트 2건(200ms 간격은 통과 / 500ms 간격은 None, 응답 타임아웃 300ms)으로 고정. `PingDeviceAsync` → `ping_device`(PONG→`Device` 투영), `ScanDevicesAsync` → `scan_devices`. `ISettingsService` 는 `SerialConfig` 2필드로 축소, PING 시간 페이로드는 `PingTimeSource` 주입(~~타임존 카탈로그/SNTP 미이식~~ → 카탈로그·SNTP 는 Phase 8 에서, **실제 소스 주입은 Phase 25**(G2)에서 완료. 게이트도 Phase 25 에서 `Arc<DeviceCommandGate>` 공유로 바뀌었다(G1)). **Phase 27 에서 `session.rs` 가 추가됐다** — `SerialSession<L, C>` 는 "연결된 `SerialService` 하나" 의 수명(열기/닫기/교체)만 담당하는 홀더로, C# `AddSingleton<ISerialService, SerialService>()` 에 해당한다. 임계구역이 동기라 Tauri 연결 시 전용 스레드 필요 — README 참고. 운영시간 2개 호출은 Phase 8 로 이연(`ok_payload` 공개) |
| 가상 장치 매니저 | `Infrastructure/VirtualDeviceManager.cs` (594줄) | `acc-core` | — | `virtual_device.rs`, `virtual_fs.rs` | `VirtualDeviceManagerProtocolTests`, `VirtualDeviceManagerOperatingHoursTests` 이식 + 신규 | `DONE` | Phase 5c. 명령 13종 전부(ping/move/motion/power/error_clear/모터 2종/파일 4종/운영시간 2종) + 브로드캐스트 무응답. `Func<DateTimeOffset>` → `UnixSecondsProvider`(unix 초). 파일시스템은 C# `Dictionary` 삽입순서 의존이라 `Vec` 로 유지, 크기는 UTF-16 단위. `acc-xbee` 불필요 |

---

## 3. 백엔드 연동 (Phase 7)

| 기능명 | 기존 구현 위치 | migration 대상 | Frontend | Backend | Test | 상태 | 비고 |
|---|---|---|---|---|---|---|---|
| 백엔드 DTO 19종 | `Core/Backend/BackendDtos.cs` | `acc-backend` | `ipc/bindings.ts` | `dto.rs` (`serde` snake_case) | `tests/dto_serialization.rs` | `DONE` | Phase 7. 실제 20종 전부 이식. `BackendStoreDetailResponse` 는 `StoreDetailRepr` 경유로 `store_id`(비어있지 않으면 우선) → `id` 순서를 C# `LegacyStoreId` init 접근자와 동일하게 재현하고, 직렬화는 `id` 만 내보낸다. `BackendErrorData` 만 camelCase. `null` 생략 안 함(`"power_consumption":null` 필수). `ts(export)` 는 Phase 9 |
| HTTP 요청 빌더 / 인증 헤더 | `Infrastructure/BackendHttpRequest.cs` | `acc-backend` | — | `http.rs` | `tests/http_request.rs` | `DONE` | Phase 7. `Bearer` + `X-API-Key` 각각 trim 후 비어있지 않을 때만 부착, base URL 결합은 정규화된 base 의 `TrimEnd('/')` + `path.TrimStart('/')`. `Uri.EscapeDataString` 은 RFC 3986(.NET Core 2.1+) 집합으로 구현 — `!*'()` 도 이스케이프 |
| Store 목록 / 상세 | `BackendServerCatalogClient.cs:25,63` | `acc-backend` | `ipc/backend.ts` | `catalog.rs` | `tests/catalog_client.rs` | `DONE` | Phase 7. `GET /v1/service/stores?country_code=`, `/{id}/detail`. MSTest 6건 전부 이식 + 빈 본문 / `null` 본문 / 잘못된 base URL 케이스 추가 |
| Store 생성 / 수정 | `BackendServerCatalogClient.cs:132,163` | `acc-backend` | 동일 | `catalog.rs` | 동일 | `DONE` | Phase 7. `POST`/`PUT /v1/service/stores`. MSTest 미커버 — 메서드·경로를 신규 테스트로 고정 |
| PC 생성 / 수정 | `BackendServerCatalogClient.cs:191,102` | `acc-backend` | 동일 | `catalog.rs` | 동일 | `DONE` | Phase 7 |
| Object 생성 / 수정 | `BackendServerCatalogClient.cs:224,258` | `acc-backend` | 동일 | `catalog.rs` | 동일 | `DONE` | Phase 7 |
| 장치 로그 업로드 | `Infrastructure/BackendMonitoringService.cs` | `acc-backend` | — | `monitoring.rs` | `tests/monitoring_service.rs` | `DONE` | Phase 7. `POST /v1/service/objects/{id}/logs`. 동기화 OFF / 매핑 없음 / 매핑 공백 3종 모두 요청 전에 반환 — `/power` 는 건드리지 않음 |
| Device → 로그 DTO 매핑 | `Core/Backend/BackendDeviceMapper.cs` | `acc-backend` | — | `mapper.rs` | `tests/device_mapper.rs` | `DONE` | Phase 7. `PowerConsumption` 항상 `null`(현행 유지). 오류 상태는 `Error`/`Overload`/`Disconnected` 3종만 — `MotorState.IsError` 보다 좁다. `Device.PowerStatus` 가 enum 이라 MSTest 의 `""`/`"UNKNOWN"` 행은 타입으로 대체 |
| 전원 명령 SSE 수신 | `Infrastructure/BackendPowerSseService.cs` (343줄) | `acc-backend` | 이벤트 표시 | `sse.rs` | `tests/power_sse.rs` | `DONE` | Phase 7. **이중 인코딩 JSON** 파싱, 5초 재연결(`with_reconnect_delay` 로 주입), `power_action`/`power_status` → `POWER_CTRL` 포워딩. `data:` 라인 파서와 페이로드 리더를 순수 함수로 분리해 청크 경계·`\r\n`·멀티라인까지 단위 테스트. `ISerialService` 대신 `PowerCommandSink` 트레이트(→ `acc-xbee` 의존 없음) |
| object ID 해석 | `Infrastructure/BackendObjectIdResolver.cs` | `acc-backend` | — | `resolver.rs` | `tests/object_id_resolver.rs` | `DONE` | Phase 7. 매핑 없거나 공백이면 `None` → 동기화 스킵. C# 인터페이스는 설정 목킹용이라 함수로 축소 |
| 서버/로컬 설정 비교 | `Core/Backend/{BackendSettingsComparison,BackendServerSnapshot}.cs` | `acc-backend` | `lib/compare.ts` 후보 | `compare.rs`, `snapshot.rs` | `tests/settings_comparison.rs`, `tests/server_snapshot.rs` | `DONE` | Phase 7. Rust 로 결정. 한국어 메시지 7종 원문 그대로 → **q10-c7-4**: 각 행·요약이 `MessageCode`(+params) 를 싣고 UI 가 ko/en 으로 번역, `message` 문자열은 영어(로그·호환용); 한글 문자열 리터럴 가드 `acc-protocol/tests/hangul_literal_guard.rs`. 매핑은 `BTreeMap` 이라 C# `OrderBy(Key)` 의 "첫 위반 장치" 순서가 자동으로 유지된다 |

---

## 4. 설정 / 저장소 / 시간 (Phase 8)

| 기능명 | 기존 구현 위치 | migration 대상 | Frontend | Backend | Test | 상태 | 비고 |
|---|---|---|---|---|---|---|---|
| 앱 설정 모델 + JSON 영속 | `Infrastructure/SettingsService.cs`, `Core/Interfaces/ISettingsService.cs` | `acc-core` | `stores/settingsStore.ts` | `settings.rs` | `tests/backend_settings_source.rs` (21건) | `DONE` | Phase 8. `app-settings.json` 14키 / `backend-settings.json` 12키 — camelCase 키·기본값 동일(**예외 1건**: `isLastPortAutoConnectEnabled` 기본값 WinUI `false` → ACC `true`, 사용자 요청 "기본설정 켜짐"(2026-11-27)에 따른 의도적 차이. 키가 없는 구 파일·손상/부재 파일도 `true`, 파일에 명시된 `false` 는 그대로 유지 — `#[serde(default = "default_true")]`, 테스트로 고정). `AppSettings`/`BackendSettings`(라이브) + 비공개 `…File`(DTO) 2단. **C# `default(T)` 의미 보존**: `lastBaudRate: 0` = 키 부재 = 115200, `pingIntervalSeconds` 는 `< 0.1` 하한. `isBackendSyncEnabled`/`backendSyncIntervalSeconds` 는 C# 에 가드가 없어 구 파일이 **sync off / 0** 으로 읽힘(테스트로 고정). API 키 필드 없음 → JSON 유출 구조적 불가. save 는 `Result`(알림용), load 는 C# 처럼 무음 폴백 |
| 설정 경로 제공자 | `Infrastructure/BackendSettingsPathProvider.cs` | `acc-core` | — | `paths.rs` | `tests/settings_migration.rs` 일부 | `DONE` | Phase 8. `SettingsPaths::new(root)` — 루트를 **주입**받아 3개 파일을 파생(C# 은 생성자에서 직접 해석). MSIX `LocalFolder` → Tauri `app_local_data_dir()`, **경로가 달라진다** → 이관 행 참고. 원본 MSTest 는 C# 소스 문자열 grep 이라 이식 불가 |
| 설정 데이터 1회 이관 | 없음 (신규) | `acc-core` | 이관 결과 알림 | `migrate.rs` | `tests/settings_migration.rs` (14건) + 실기 검증 | `DONE` | **R4 리스크.** `legacy_roots_in(%LOCALAPPDATA%)` → `Packages/AnimatronicsControlCenter_*/LocalState`(이름순) 그다음 `AnimatronicsControlCenter`. 대상에 **없는 파일만** 복사하므로 멱등·비파괴 — 덮어쓰기가 아예 없어 **백업 파일 불필요**. 파일별 `MigrationOutcome` 리포트(알림용), 1개 실패가 나머지를 막지 않음. API 키는 이관 대상 아님(keyring 이 같은 Credential Manager). **시작 시 자동 복사는 이제 `operating-hours-cache.json` 만** — 두 설정 파일은 앱 안 1회 가져오기(`legacy_import.rs`, `migration-plan.md` R4 후속) |
| API 키 보안 저장 | `Infrastructure/BackendApiKeyStore.cs` (PasswordVault) | `acc-core` (`keyring`) | 존재 여부만 | `secret.rs` | `tests/backend_api_key_store.rs` (7건, 메모리 구현) + **실기 검증 미완** | `DONE` | 서비스명 `AnimatronicsControlCenter.BackendApi` / 계정 `X-API-Key` 유지. `ApiKeyStore` 트레이트 + `KeyringApiKeyStore`(실물) + `MemoryApiKeyStore`(테스트). PasswordVault 호환성은 **Windows 실기 확인 필요**(`windows-native` 피처는 `cfg(windows)` 로만). **Linux/Unix(2026-11-28)**: 예전엔 `keyring` mock 이라 호출마다 키가 사라졌다 → `FileApiKeyStore`(`secret/file.rs`)로 `<app_local_data_dir>/.secrets/api-key.enc` 에 영속 — 디렉터리 0700·파일 0600(0600 임시파일→fsync→rename), XChaCha20-Poly1305 + HKDF-SHA256(설치별 랜덤 32B `install.key`, salt=`/etc/machine-id`). 실질 보호는 파일 권한이고 암호화는 백업·복사본에서의 평문 노출 방지 수준(같은 OS 사용자 코드는 못 막음). 복호화 실패는 고정 메시지 `Crypto` 오류, 재저장으로 복구. Secret Service 는 미사용(헤드리스에 없음, 순수 Rust 백엔드는 zbus 4 추가 필요, 잠긴 컬렉션의 unlock 프롬프트가 커맨드를 막을 수 있음). `acc-update` 스냅샷은 `.secrets` 제외. 테스트 `tests/file_api_key_store.rs`(12건, temp dir·명시적 머신 바인딩만) + `snapshot.rs` 2건. 빈 키는 credential 삭제. save/load 가 `Result` → 알림 가능(현행은 무음) |
| 스캔 범위 정규화 | `SettingsService.cs:253-263`, `SettingsViewModel.cs:588-609` | `acc-core` | 입력 클램프 | `settings.rs` | `tests/backend_settings_source.rs` 3건 | `DONE` | `AppSettings::normalized_scan_range()` — 1~254 클램프 + start ≤ end 스왑, `0` 은 미설정으로 1/10 폴백. C# 과 같이 **저장·로드 시점에만** 정규화(메모리 값은 입력 그대로). `SettingsViewModel` 쪽 입력 클램프는 Phase 9 |
| 타임존 카탈로그 (IANA 10종) | `Core/Protocol/PingTimeSettings.cs` | `acc-core` (`chrono-tz`) | 선택 UI | `timezone.rs` | `tests/ping_time_settings.rs` (14건), `tests/ping_time_zone_settings.rs` (8건) | `DONE` | C# 과 동일한 10종·동일 순서. DST 는 `chrono-tz` 로 자동 반영(`utc_offset_minutes_at`), 구 설정 매칭은 표준시(`base_utc_offset_minutes`). `PingTimePayloadFactory` 도 함께 이식 → `acc-xbee::serial::PingTimeSource` 에 그대로 주입 가능. 구 설정(국가+고정오프셋) → `pingTimeZoneId` 마이그레이션 포함 |
| SNTP 시간 동기화 | `Infrastructure/NetworkTimeService.cs`, `Core/Utilities/SntpPacket.cs` | `acc-core` | `stores/timeSyncStore.ts` | `time_sync.rs` | `tests/sntp_packet.rs` (10건), `tests/network_time_service.rs` (9건) | `DONE` | UDP 123, 3초 타임아웃, 서버 3개 순차. **PC 시계 미변경, 보정값만 보관.** 패킷은 순수 함수, 서비스는 전송(`SntpTransport`)·시계 주입 → 소켓 없이 테스트. `udp_transport`(std, 블로킹)만 테스트 없음. **`Start(TimeSpan)` 타이머는 Phase 10 행으로 이연**, `StatusChanged` 이벤트는 Tauri emit 으로 대체(호출자가 `status()` 조회) |
| 시간 표시 포맷터 | `Core/Protocol/TimeSyncDisplayFormatter.cs` | TS | `lib/time.ts` | — | `TimeSyncDisplayFormatterTests` → Vitest (5건) | `DONE` | Phase 9b. `acc-core::timezone`가 멈춘 지점(모듈 doc 참고)부터 TS로 직접 이식. 타임존 수학은 `Intl.DateTimeFormat`(IANA 인식, 신규 의존성 없음)로 계산 — DST 판정은 해당 연도 1월/7월 오프셋 중 작은 값을 표준시로 보고 비교(10개 카탈로그 전부 북반구라 성립) |
| 운영시간 로컬 캐시 | `Infrastructure/OperatingHoursCache.cs` | `acc-core` | — | `ops_cache.rs` | `tests/operating_hours_cache.rs` (8건) | `DONE` | `operating-hours-cache.json`. `acc_protocol::OperatingHoursSchedule` 에 serde 가 없어 `ops_cache` 가 JSON DTO 보유 — 키는 C# 과 동일하며 계산 필드 `isClosed`(`[JsonIgnore]`)는 부재까지 동일. WinUI 가 쓴 파일이 그대로 로드되는 케이스 포함 |

---

## 5. 셸 / 공통 UI (Phase 9)

| 기능명 | 기존 구현 위치 | migration 대상 | Frontend | Backend | Test | 상태 | 비고 |
|---|---|---|---|---|---|---|---|
| 메인 셸 / 내비게이션 | `MainWindow.xaml`, `MainWindow.xaml.cs:165-239` | react-router + 사이드바 | `shell/AppShell.tsx` | — | RTL 라우팅 테스트 | `DONE` | Phase 9a. `MainWindowLayoutTests` 는 이식 불가 → RTL 로 목적 재구성(`App.test.tsx`). Dashboard/Settings 메인 메뉴 + 푸터 아이콘(Serial/Server Monitor, Backend Settings, Operating Hours) |
| 커스텀 타이틀바 + 버전 배지 | `MainWindow.xaml:28-55`, `UI/Helpers/AppVersionProvider.cs` | `decorations:false` + 드래그 영역 | `shell/TitleBar.tsx` | `app_version` 커맨드 | `AppVersionTextTests` → Vitest(+`TitleBar.test.tsx`) | `DONE` | Phase 9a. 버전 못 읽을 때 `TitleBar_DevBuild` i18n 키("개발 빌드") 폴백. 배지 클릭 → 릴리즈 노트 라우트. 테마 선택기도 여기 동승(아래 테마 행 참고). **Phase 51**: Close 버튼 `hover:bg-red-500` → `hover:bg-[var(--titlebar-close-hover)]`(`#c42b1c`, 라이트/다크 동일) — Windows 캡션 Close PointerOver 는 OS 관례색이라 `MainWindow.xaml` 에 대응 브러시 없음(정직한 공백); 라이트 헥스는 `--conn-critical` 라이트와 같지만 다크는 의도적으로 따르지 않음 — 아래 "Phase 51 verification" 참고. **Phase 55**: Minimize/Maximize 버튼 `hover:bg-black/10` → `hover:bg-[var(--titlebar-caption-hover)]`(라이트 `#e1e1e1` / 다크 `#3c3c3c`) — MainWindow 도 마찬가지로 대응 ThemeResource 없음(정직한 공백); 헥스는 분리창 `SerialMonitorWindow.xaml.cs:54` `ButtonHoverBackgroundColor` 를 인용 — 아래 "Phase 55 verification" 참고 |
| 연결 상태 버튼 + 포트 Flyout | `MainWindow.xaml:76-164` | 커스텀 `Popover`(no Radix, `components/ui/dialog.tsx` 와 같은 컨벤션) | `shell/ConnectionPopover.tsx` + `shell/useSerialConnection.ts` + `stores/connectionStore.ts` | `list_serial_ports`, `serial_connect`, `serial_disconnect`, `serial_status` | RTL 6건(`ConnectionPopover.test.tsx`) + 5건(`connectionStore.test.ts`) | `TESTING` | Phase 14a + Phase 14b. 플러그 아이콘 2종은 `lucide-react`(`Plug`/`Unplug`)로 — 전용 SVG 를 새로 그리지 않았다. **범위를 줄였다**: 빠른 연결 표면이라 포트 + 가상 모드만 노출하고 보드레이트는 뺐다(여전히 Settings 페이지가 그 값의 주인). Phase 14b 에서 `architecture.md` §4.2 의 `stores/connectionStore.ts` 를 얇게 추가 — `shell/useSerialConnection.ts` 는 그 store 를 감싸는 훅이 됐고, `routes/settings/ConnectionSection.tsx` 도 `status`/`ports`/`connect`/`disconnect` 를 같은 store 에서 읽도록 최소로 고쳤다(보드레이트/자동연결/가상모드 토글은 그대로 로컬). 이제 Settings 페이지에서 연결하면 팝오버를 다시 열지 않아도 상태가 같다 — 아키텍처 문서가 지목했던 "Zustand store 분리" 갭 해소. **Phase 45**: 연결됨 `<Plug>` 아이콘의 하드코딩 `text-[hsl(142_71%_45%)]` 를 `text-[var(--conn-success-fg)]` 로 바꿨다 — WinUI `ConnectionStatusBrush`(`SettingsViewModel.cs:70-72`)는 `#4CC980` 하드코딩 ARGB 라 1:1 ThemeResource 대응은 아니지만, Phase 34/44 가 쓰는 Fluent 성공 토큰으로 통일. **Phase 48**: 에러 문단 `text-red-500` → `text-[var(--conn-critical)]`(Settings `ConnectionSection` 과 동일 토큰으로 통일) |
| 시리얼 트래픽 인디케이터 | `MainWindow.xaml:167-201`, `MainWindow.xaml.cs:268-314`, `Core/Utilities/SerialTrafficIndicatorState.cs` | 이벤트 + CSS | `shell/RailIndicators.tsx` | `acc-core/traffic.rs` | `SerialTrafficIndicatorStateTests` 이식 | `DONE` | Phase 9a. 16ms `DispatcherTimer` 제거 → `stores/trafficStore.ts` 가 이벤트당 300ms 활동창을 타임아웃 하나로 처리하고 CSS `transition-colors` 가 페이드. `serial://traffic` 리스너(`shell/useTrafficEvents.ts`)는 Phase 9c 의 `run_flush_loop` emitter 와 연결됐다 — **Phase 23 에서 `acc-xbee::SerialService` 에 탭 이음매가 생겨**, 가상모드 핑/스캔/장치 명령이 데모 생성기 없이도 이 인디케이터를 움직인다(실장치 경로는 여전히 실기 미검증). **Phase 45**: 활성 점의 하드코딩 `bg-[hsl(142_71%_45%)]` 를 `bg-[var(--conn-success-fg)]` 로 바꿨다 — WinUI `RxActiveTrafficBrush`/`TxActiveTrafficBrush`(`MainWindow.xaml.cs:21-25`, 청록/주황 멀티닷)는 이식 대상이 아니다(React 는 이미 Serial/Server 2-점으로 단순화, 파일 헤더 주석에 명시) |
| 서버 트래픽 인디케이터 | `MainWindow.xaml:203-242`, `MainWindow.xaml.cs:316-332` | 동일 | 동일 | `acc-backend/traffic.rs` | `tests/traffic_state.rs` | `DONE` | Phase 9a. 위와 동일한 `RailIndicators.tsx`/`trafficStore.ts`. `backend://traffic-changed` 리스너도 연결됨, emitter 는 동일하게 이연. **Phase 45**: 같은 `RailIndicators.tsx` 의 활성 점 토큰 교체 — WinUI `ServerOnlineBrush`(`#4CD964` 하드코딩)도 1:1 대응은 아니지만 같은 `--conn-success-fg` 로 통일 |
| 테마 (Default/Light/Dark) | `UI/Helpers/AppThemeHelper.cs`, 각 창 `ApplyTheme()`, `ThemeDictionaries` 5개 파일 | CSS 변수 + `dark:` | `app.css`, `shell/useApplyTheme.ts`, `stores/themeStore.ts` | `get_app_settings`/`set_theme` 커맨드 | `ThemeModeSupportTests` → Vitest(`useApplyTheme.test.tsx`) | `DONE` | Phase 9a. **재시작 요구 제거**(현행 대비 UX 개선) — `@custom-variant dark`로 `.dark` 클래스 토글, "Default" 는 `matchMedia` 구독으로 OS 변경에 실시간 반응. 토큰은 핵심 4종(`background`/`foreground`/`border`/`primary`+`muted`)만 우선 이식 — 레거시 브러시 ~60개 전부 토큰화는 후속 화면에서 |
| 지역화 (ko-KR / en-US) | `Infrastructure/LocalizationService.cs`, `Strings/*/Resources.resw` (129키), `UI/Helpers/LocalizedStrings.cs` | react-i18next | `i18n/{ko,en}.json`, `i18n/index.ts` | — | RTL 언어 전환(`i18n/i18n.test.tsx`) | `DONE` | Phase 9a. 129키 전부 이식(키 이름 그대로, `keySeparator`/`nsSeparator` 비활성화로 `.Text`/`.Header` 접미사 보존) + 신규 `TitleBar_DevBuild` 1키. 언어는 `localStorage` 로컬 전용(설정 영속은 미연결) — 하드코딩 한국어 추출(§R8)은 여전히 별도 작업 |
| 값 변환기 17종 | `UI/Converters/ConnectionConverters.cs`(16), `SerialDirectionToBrushConverter.cs`(1) | 순수 함수 + Tailwind | `lib/{format,status,color}.ts` | — | Vitest | `DONE` | 색 상수를 CSS 토큰으로. Phase 9c 에서 `SerialDirectionToBrushConverter` 1종 완료 → `lib/serialTraffic.ts` + `app.css` 의 `--serial-tx`/`--serial-rx`(TX 파랑 / RX 초록, 테마별 2쌍). `AppThemeHelper.IsLightTheme()` 분기는 `.dark` 클래스가 대신한다. **Phase 19 — `ConnectionConverters.cs` 의 공개 `IValueConverter` 18종 전부 이식 완료**(파일 doc-comment 기준 공개 클래스 수 — 작업 지시의 "16종"과 다름, 아래 verification 에 18개 전수 나열): 브러시 11종(`BoolToColorBrush`/`MotorErrorBrush`/`DeviceCardStatusToBrush`/`MotionStateToBrush`/`PowerStatusToBrush`/`PowerStatusToDangerBrush`/`BoolToRelayLockBrush`/`OpsDiffHighlight`/`OpsCompareStatusToBrush`/`OpsDiffDayTextBrush`/`OpsDeviceStatusBadgeToBrush`) → `lib/color.ts`(각 함수가 `var(--conn-*)`/`var(--ops-*)` 문자열 반환, 토큰은 `app.css` `:root`/`.dark`), 라벨/아이콘/가시성 5종(`DeviceCardStatusToLabel`/`MotionStateToButtonLabel`/`MotionStateToButtonIcon`/`BoolToVisibility`/`InverseBoolToVisibility`) → `lib/status.ts`(`visibleWhen`/`hiddenWhen` 불리언 헬퍼로, WinUI `Visibility` 타입 없음), 숫자 포맷 2종(`TimeSpanToShortString`/`IntToPaddedId`) → `lib/format.ts`. `ThemeAwareBrushes.NeutralBrush` → `--conn-neutral`(라이트 `#6B7280` / 다크 `rgba(255,255,255,0.3608)`, 알파 92/255). 호출부 배선은 `IntToPaddedIdConverter` ↔ `DeviceCard.tsx`/`DeviceHeader.tsx` 의 `padStart(2,"0")` 저위험 1건만(동작 100% 동일). 나머지 알려진 중복은 의도적으로 안 건드림 — `DeviceCard.tsx`/`DeviceHeader.tsx` 의 상태별 색과 `formatDuration` 은 C# 과 실제로 다르고(Playing/Ready 색이 서로 바뀌어 있음, 분 패딩 없음) 재배선이 시각적 변경이 되므로, 운영시간 비교 배지(`CompareDialog.tsx`/`DevicePane.tsx`)는 이미 C# 과 동일한 헥스를 쓰고 있어 재배선이 순수 리팩터일 뿐이라 둘 다 남겨뒀다(**→ 이 가정은 Phase 30/33 에서 둘 다 틀린 것으로 확인돼 닫혔다** — 날짜 행 알파 값은 Phase 30, 칩 채우기 모델(불투명 vs `/20` 알파 + 어두운 텍스트)은 Phase 33). Vitest: `lib/{color,status,format}.test.ts` 3개 파일, 표 기반 패리티 테스트 **62**건 실측 통과(오케스트레이터 2026-10-02 ~06:37 KST: typecheck/lint PASS, `pnpm test` **446**/77 files = Phase 18 384 + 62; cargo **564**/clippy clean — 아래 verification). **Phase 28 — 위 "안 건드림" 중 색/라벨 2건(DeviceCard/DeviceHeader 상태 색 교체, Playing-only Stop 라벨)을 닫았다**, 아래 "Phase 28 verification" 참고. **Phase 29 — `formatDuration` 분 패딩 갭도 닫았다**(`DeviceCard.tsx` 가 `timeSpanToShortString` 을 직접 쓴다), 아래 "Phase 29 verification" 참고. **Phase 30 — 운영시간 비교 배지의 "순수 리팩터" 가정이 틀렸음을 확인하고 닫았다**: 상태 칩 헥스는 실제로 C# 과 같지만, 날짜 행 하이라이트(`bg-[#fbbf24]/20` 알파 20%)는 `OpsDiffHighlightConverter` 의 45/255(≈17.65%)와 달랐고, `OpsDiffDayTextBrushConverter` 는 `CompareDialog.tsx` 호출부에 전혀 안 꽂혀 있었다 — `opsDiffHighlight`/`opsDiffDayTextBrush` 로 배선해 닫았다, 아래 "Phase 30 verification" 참고. **Phase 31 — `DeviceDetail`/`Dashboard` 의 나머지 호출부(`BoolToColorBrush`/`MotorErrorBrush`/`PowerStatusToBrush`/`PowerStatusToDangerBrush`/`BoolToRelayLockBrush`)를 닫았다** — `DeviceHeader.tsx`/`DeviceCard.tsx`/`MotorGrid.tsx`/`PowerTab.tsx` 호출부 배선, 아래 "Phase 31 verification" 참고. **Phase 32 — Phase 31 이 범위 밖으로 남긴 Com/Relay/Play 패널의 Play 인디케이터 도트(`MotionStateToBrush`)를 닫았다** — `DeviceCard.tsx`/`DeviceHeader.tsx` 의 Play 도트가 `active`+Tailwind 대신 `motionStateBrush` 를 쓴다, 아래 "Phase 32 verification" 참고. **Phase 33 — Phase 19/28/30 이 "순수 리팩터"라 범위 밖으로 남긴 운영시간 비교 UI 상태 칩(`OpsCompareStatusToBrush`/`OpsDeviceStatusBadgeToBrush`)을 닫았다** — `CompareDialog.tsx`/`DevicePane.tsx` 의 `STATUS_CLASS`/`BADGE_CLASS`(알파 `/20` 배경 + 어두운 텍스트) 대신 `opsCompareStatusBrush`/`opsDeviceStatusBadgeBrush` 인라인 `style` + `text-white` 를 쓴다, 아래 "Phase 33 verification" 참고 |
| 에러 처리 중앙화 | 없음 (화면별 문구 조립 + 다수 `catch {}`) | 중앙 토스트 매퍼 | `ipc/invoke.ts`, `components/Toaster.tsx`, `stores/toastStore.ts` | (기존 Tauri 커맨드 에러 그대로 — 신규 `AppError` 타입 없음) | Vitest 3건(`ipc/invoke.test.ts`) + 3건(`Toaster.test.tsx`) + Phase 18 신규 6개 파일(`ipc/{device,serial,operatingHours,backend,serverMonitor,settings}.toast.test.ts`) | `TESTING` | Phase 14a. **`thiserror`/`AppError` 는 만들지 않았다** — 백엔드 쪽 중앙 에러 타입 설계는 범위 밖이라 프런트 전용으로 좁혔다. `ipc/invoke.ts` 는 `@tauri-apps/api/core` 의 `invoke` 를 감싸 실패 시 `stores/toastStore.ts` 에 토스트를 쌓고 **다시 던진다**(현행의 무음 `catch {}` 는 이식하지 않음 — 의도된 동작 변경). 토스트 UI 는 새 의존성 없이 `components/ui/dialog.tsx` 와 같은 no-Radix 컨벤션으로 직접 작성(`sonner` 미설치). Phase 14a 는 `settings_patch` 하나만 연결했었다 — **Phase 18 에서 `ipc/*.ts` 의 사용자 액션/뮤테이션 커맨드 전반으로 확장**: `ipc/invoke.ts` 자체는 무변경, `ipc/{device,serial,operatingHours,backend,serverMonitor,settings}.ts` 의 함수별로 바꿨다. 토스트로 옮긴 것 — `device.ts`: `devicePing`(사용자가 장치를 열 때, 폴러 아님)/`deviceScan`(Start Scan 버튼)/`deviceMotionCtrl`/`deviceMoveMotor`/`deviceGetFiles`/`deviceGetFile`/`deviceSaveFile`/`deviceVerifyFile`/`deviceRelayUnlock`/`deviceRelayLock`/`devicePowerCtrl`/`deviceErrorClear`; `serial.ts`: `serialConnect`/`serialDisconnect`; `operatingHours.ts`: `opsPushToServer`/`opsSendToDevice`/`opsSendToDeviceRange`/`opsCompareDevice`/`opsCompareDeviceRange`; `backend.ts`: `backendSaveSettings`/`apiKeySet`/`backendCreateStore`/`backendUpdateStore`/`backendCreatePc`/`backendUpdatePc`/`backendCreateObject`/`backendUpdateObject`; `serverMonitor.ts`: `trafficBackendClearCounts`/`trafficBackendDemoRecord`; `settings.ts`: `setVirtualMode`/`setLastPortAutoConnect`/`timeSyncNow`/`settingsOpenFile`/`settingsOpenFolder`(`settingsPatch` 는 Phase 14a 부터 이미 토스트). **무음 허용목록(의도적으로 그대로 둠)** — 부팅/폴링/순수 읽기: `getAppSettings`/`setTheme`/`pingPayloadPreview`/`getTimeSyncStatus`, `listSerialPorts`/`serialStatus`, `deviceGetMotors`/`deviceGetMotorState`/`deviceMotorPollingEnsure`/`deviceMotorPollingStop`, `opsLoadFromServer`/`deviceGetOperatingHours`(작업 지시 열거에 없음 — 읽기 성격이 `backendGetStoreDetail` 류와 더 가깝다고 판단해 §6 행 비고에 없는 채로 유지), `backendGetSettings`/`backendGetStoreList`/`backendGetStoreDetail`/`backendCompare`/`apiKeyGetPresence`, `trafficBackendSnapshot`. **의도적 예외 1건** — `backendTasksSetAllowed` 는 작업 지시 예시에 "UI 토글 시 토스트" 로 나오지만, 유일한 호출부(`useBackendServices`)가 키가 이미 저장된 모든 부팅에서도 똑같이 실행돼 매 실행마다 토스트가 뜨게 되므로 무음으로 남겼다(`ipc/backend.ts` 주석에 사유 기록). 호출부의 기존 `.catch(() => {})`/빈 `catch` 는 UI 상태를 갱신하는 곳은 그대로 뒀고(버튼 재활성화/인라인 배너), 아무 것도 하지 않던 주석 몇 곳만 "토스트가 이미 떴다" 는 사실에 맞게 고쳤다(`deviceDetailStore.ts` 의 `applyMotion`/`moveMotor`, `ConnectionSection.tsx`/`ConnectionPopover.tsx` 의 가상모드/자동연결 토글, `routes/settings/index.tsx` 의 파일/폴더 열기, `TimeSyncCard.tsx`, `ScanDialog.tsx`) — catch 블록 자체는 지우지 않았다(언핸들드 리젝션 방지가 여전히 필요) |
| 전역 에러 안전망 | 없음 | ErrorBoundary + panic hook + window 훅 | `components/ErrorBoundary.tsx`(셸의 `<Outlet/>` 만 감쌈, `shell/AppShell.tsx`) + `shell/useGlobalErrorHooks.ts`(`App.tsx` 에서 1회 설치) | `src/panic_hook.rs` + `lib.rs::run()` | Vitest 3건(`ErrorBoundary.test.tsx`) + Vitest 5건(`shell/useGlobalErrorHooks.test.tsx`) + Rust `#[cfg(test)]` 1건(미실행) | `TESTING` | Phase 14a + Phase 21 + **Phase 22**. React `ErrorBoundary` 는 라우트 콘텐츠만 감싸 타이틀바/내비 레일은 크래시 후에도 살아남는다(렌더 경로 절반, 무변경). **Rust 절반 — Phase 21 구현 완료**: `panic_hook::install()` 이 `lib.rs::run()` 맨 앞, `tauri::Builder::default()` 보다도 먼저 호출되어 stderr + `tracing::error!` 두 곳에 패닉을 기록한다(`logging::init` 이전에 패닉이 나도 stderr 는 절대 비지 않는다) — 아래 "Phase 21 verification" 참고. **프런트 나머지 절반 — Phase 22 구현 완료**: `shell/useGlobalErrorHooks.ts` 가 `window` 의 `error`/`unhandledrejection` 리스너를 `App.tsx` 에서 1회 설치해, `ErrorBoundary` 가 못 잡는(렌더 바깥) 동기 스크립트 에러·처리 안 된 프라미스 거부를 `console.error` 로 기록하고 기존 `useToastStore` 로 짧은 토스트를 띄운다(2초 내 동일 메시지는 1개로 합쳐 루프 스팸을 막음) — 아래 "Phase 22 verification" 참고. 앱 크레이트 전체 컴파일은 이 호스트 제약으로 여전히 미검증이라 `DONE` 이 아니라 `TESTING` |

---

## 6. 화면 이식 (Phase 9)

| 기능명 | 기존 구현 위치 | migration 대상 | Frontend | Backend | Test | 상태 | 비고 |
|---|---|---|---|---|---|---|---|
| 대시보드 — 장치 카드 그리드 | `UI/Views/DashboardPage.xaml`, `.xaml.cs`, `UI/ViewModels/DashboardViewModel.cs` | React 라우트 | `routes/dashboard/{DashboardPage,DeviceCard}.tsx`, `stores/deviceStore.ts` | `device_ping`, `device_scan`, `device_motion_ctrl` (`commands/device.rs`) | RTL + Vitest (5건 + Phase 28 3건 + Phase 29 1건 + Phase 68 `deviceStore` 5건) | `DONE` | Phase 9b. hover VisualTree 코드 100줄 → `group-hover:`. ~~`device_ping`/`device_scan` 은 매 호출마다 `acc_xbee::SerialService` 를 새로 구성~~ → **Phase 27**: `commands::device::live_service(&AppState).await` 가 `AppState::live_serial` 이 쥔 **하나**의 연결을 빌려 준다 — `serial_connect` 가 연 포트를 IPC/폴링이 차례로 쓴다. 가상 모드는 하드웨어를 열지 않고, 연결 전에 들어온 명령은 세션을 지연 생성해 예전과 같이 응답한다. `DeviceDto`/`ScanProgressPayload` 는 `ts-rs` 로 `ipc/*.ts` 생성. **Phase 28**: 상태 색(좌측 바/도트/진행률)이 `CARD_STATUS_COLOR`(Playing↔Ready 가 바뀐 Tailwind 맵) 대신 `lib/color.ts::deviceCardStatusBrush` 를 쓴다 — Playing=`--conn-accent`, Ready=`--conn-success`. 버튼 라벨도 `lib/status.ts::motionStateButtonLabel` 로 바꿔 Playing 만 "Stop"(Paused 는 "Play"). Com/Relay/Play 표시 도트는 여전히 `isPlaying(Playing‖Paused)` — 버튼 라벨과 다른 바인딩이라 분리 유지. **Phase 29**: 모션 현재/총 시간이 로컬 `formatDuration`(분 패딩 없음) 대신 `lib/format.ts::timeSpanToShortString` 을 쓴다 — `65_000`ms → `"01:05"`. **Phase 31**: Com 도트가 `boolToColorBrush`, Relay 도트가 `powerStatusBrush` 를 쓴다(이전엔 둘 다 `bg-green-500`/보더 토큰) — Play 도트는 `MotionStateToBrushConverter` 바인딩인데도 이번 Phase 범위(네 변환기) 밖이라 그대로 남겼다. **Phase 32**: Play 도트도 `motionStateBrush(motionState)` 를 쓴다(이전엔 `active={isPlaying}` → `bg-green-500`/보더 토큰) — Playing‖Paused=`--conn-accent`, else=`--conn-neutral`, 이제 안 쓰이는 `isPlaying` 은 지웠다. **Phase 41**: 로컬 `IndicatorRow` 의 `color?: string`/`active?: boolean` + 죽은 `bg-green-500`/보더 폴백 분기를 지우고 `color` 를 필수 `string` 으로 바꿨다 — Com/Relay/Play 브러시 선택은 그대로. **Phase 67**: Play/Stop 버튼이 유니코드 `▶`/`■` 접두 대신 `DashboardPage.xaml:254-257` `FontIcon`+`MotionStateToButtonIconConverter` 패리티인 선두 `SegoeFluentIcon`(`MOTION_PLAY_GLYPH`/`MOTION_PAUSE_GLYPH`, 12px) + `buttonLabel` 텍스트를 쓴다. **Phase 68**: Play/Stop 버튼이 더는 TODO 가 아니다 — `deviceStore.ts::playMotion`/`stopMotion` 이 `deviceDetailStore.applyMotion` 과 같은 패턴으로 `device_motion_ctrl(id, "Play"|"Stop")` 을 호출하고, 성공 시 재핑된 `DeviceDto` 를 `applyDeviceStatus` 로 그리드에 병합한다(그리드에 더는 없는 id 면 no-op, 기존 테스트로 커버). `DeviceCard.tsx` 의 버튼 `onClick` 이 `buttonLabel`("Stop"/"Play")에 따라 둘 중 하나를 호출 — WinUI 는 여전히 TODO 지만 user standing ask(§11-1 option (b))로 의도적 이탈. 네비게이션/Pause 호출/낙관적 motionState 추정은 추가하지 않았다 |
| 대시보드 — 시간 동기화 배지 | `DashboardViewModel.cs:56-90` | 동일 | `routes/dashboard/{TimeSyncBadge,useTimeSyncEvents}.tsx`, `stores/timeSyncStore.ts` | `get_app_settings` 의 `pingTimeZoneId` (읽기 전용) · `get_time_sync_status` (무음, 기동 시) · `time://sync-status` 구독(`time_sync_now`/1시간 SNTP 루프 공통 emit) | Vitest 11건(`timeSyncStore.test.ts` 5 + `TimeSyncBadge.test.tsx` 4 + `useTimeSyncEvents.test.ts` 2) | `DONE` | Phase 9b, 프런트엔드 배선은 **Phase 26**. `stores/timeSyncStore.ts::hydrate()` 가 `get_app_settings` 와 `get_time_sync_status` 를 모두 읽어 기동 시 상태를 채우고, 신규 `routes/dashboard/useTimeSyncEvents.ts` 가 `time://sync-status`(Settings 의 `time_sync_now` 버튼과 1시간 백그라운드 루프가 공통으로 emit)를 구독해 같은 스토어의 `status` 를 갱신한다 — `TimeSyncCard.tsx` 는 무변경(커맨드가 이미 이벤트를 emit 중이었다). 배지는 `status.isSynchronized` 로 🟢/🟡 를 고르고, 1초 티커는 `now + correctionSeconds`(미동기화 시 0이라 `now` 와 동일)로 보정된 시각을 표시한다. 이벤트도 못 받고 `get_time_sync_status` 도 실패하면(백엔드 없음/웹 프리뷰) 정직하게 🟡 "PC 시계" 로 남는다 — 가짜 🟢 없음. G1/G2(Phase 25)의 PING 시간 페이로드 주입과는 **별개** 의, 그러나 이제 **닫힌** 갭 |
| 장치 스캔 다이얼로그 | `UI/Views/ScanDialog.xaml`, `UI/ViewModels/ScanDialogViewModel.cs` | shadcn 유사 `Dialog`(Radix 미사용, `switch.tsx`/`select.tsx` 와 동일 컨벤션) | `routes/dashboard/ScanDialog.tsx` | `device_scan` + `device://scan-progress` | RTL + Vitest (4건, `ScanDialogViewModelTests` 의도 포함) | `DONE` | Phase 9b. 현행에 **취소 없음** 유지 — Close 버튼은 스캔을 멈추지 않고 다이얼로그만 닫는다. 다이얼로그 생성 책임을 VM→`DashboardPage` 컴포넌트로 이동. 시작/끝 ID 는 `get_app_settings` 의 `scanStartId`/`scanEndId` 로 시딩 |
| 장치 상태 주기 폴링 | `DashboardViewModel.cs:182-297`, `Core/Utilities/DeviceStatusRefreshPolicy.cs` | Rust 태스크 | `routes/dashboard/useDeviceStatusEvents.ts` + `stores/deviceStore.ts::applyDeviceStatus` | `acc-xbee::status_poll` 폴링 루프 + `commands/device.rs::device_scan` → `polling::ensure_status_polling` | `DeviceStatusRefreshPolicyTests` → `acc-xbee::status_policy`(7건, 기존) + `acc-xbee::status_poll` 신규 fake-sink 테스트 6건 + Vitest(`deviceStore.test.ts` 2건, `useDeviceStatusEvents.test.ts` 2건) | `TESTING` | Phase 15. 정책(Phase 9b)을 실제로 구동하는 루프가 들어왔다 — 아래 "Phase 15 verification" 참고. `ping_device` 호출 + `ApplyDisconnectedStatus`/`ApplyDeviceStatus` 는 `acc_core::Device::{apply_disconnected_status, apply_status_from}` 로 이식, `device://status-changed` emit |
| 장치 상세 — 헤더 / 상태 도트 | `UI/Views/DeviceDetailPage.xaml:77-181` | React | `routes/device-detail/DeviceHeader.tsx` | `device_ping` (확장: `addressHex`/`motionDataCount`/`motionCreatedAt`) | RTL (Vitest, 3건 + Phase 28 1건) | `DONE` | `DeviceDetailPageXamlTests` 는 이식 불가. Com/Relay/Play 상태 도트는 대시보드 `IndicatorRow` 와 동일 패턴 재사용. **Phase 28**: 모션 필 도트가 로컬 `MOTION_STATE_COLOR`(Paused 도 Playing 과 동일한 `green-500`) 대신 `lib/color.ts::motionStateBrush` 를 쓴다 — Playing‖Paused=`--conn-accent`, else=`--conn-neutral`. **Phase 31**: 좌측 악센트 바 + Com 도트가 `boolToColorBrush`, Relay 도트가 `powerStatusDangerBrush` 를 쓴다 — Relay 는 `DeviceCard.tsx` 와 달리 `DeviceDetailPage.xaml:160` 이 `PowerStatusToDangerBrushConverter` 에 바인딩하므로 danger(빨강) 계열이 맞다(작업 지시 표는 `powerStatusBrush` 를 가정했으나 실제 XAML 과 달랐다). **Phase 32**: Play 도트도 모션 필이 이미 쓰던 `motionStateBrush(motionState)` 를 재사용한다(이전엔 `active={isPlaying}` → `bg-green-500`/보더 토큰), 이제 안 쓰이는 `isPlaying` 은 지웠다. **Phase 41**: 로컬 `IndicatorRow` 의 `color?: string`/`active?: boolean` + 죽은 `bg-green-500`/보더 폴백 분기를 지우고 `color` 를 필수 `string` 으로 바꿨다(안 쓰던 `cn` import 도 지웠다) — Com/Relay/Play 브러시 선택은 그대로. **Phase 49**: `DeviceDetailPage.tsx` 의 `loadError` 에러 `<p>`(DeviceHeader 바로 아래, WinUI `DeviceDetailPage.xaml:176-182` 의 `LastLoadError` 와 대응) 클래스를 `text-red-500` → `text-[var(--conn-critical)]` 로 바꿨다 — 자세한 내용은 "Phase 49 verification" 참고. **Phase 64**: Back 버튼의 유니코드 화살표 `←` 를 `DeviceDetailPage.xaml:104` 의 `FontIcon Glyph="&#xE72B;"`(14px)와 같은 Segoe Fluent 코드포인트(`BACK_GLYPH`, `components/SegoeFluentIcon.tsx` 공유)로 교체했다 — `aria-label="Back"`/버튼 클래스/클릭 핸들러는 그대로. 자세한 내용은 "Phase 64 verification" 참고 |
| 장치 상세 — 모션 제어 | `DeviceDetailPage.xaml:197-295`, `DeviceDetailViewModel.cs:298-344` | React | `routes/device-detail/MotionControlCard.tsx` | `device_motion_ctrl` (MOTION_CTRL 전송 + 재핑을 한 호출로 묶음) | Vitest (5건) | `DONE` | Seek 은 Radix 가 아닌 네이티브 `<input type=range>` 의 `onPointerUp` 에서 커밋(드래그 중에는 로컬 상태만 이동, `PointerCaptureLost` 와 동일 타이밍). **Phase 62**: Play/Stop/Pause 가 이모지(`▶`/`■`/`❚❚`) 대신 선두 `SegoeFluentIcon` E768/E71A/E769(`MOTION_PLAY/STOP/PAUSE_GLYPH`, 20px/16px/16px)을 쓴다 — `DeviceDetailPage.xaml:253`/`:262`/`:271` `FontIcon` 패리티; 버튼 크기/색/테두리는 그대로. **Phase 66**: RepeatPlay 아이콘이 텍스트 글리프(↻) 대신 `DeviceDetailPage.xaml:280-292` `RepeatPlayGeneratedIcon` 의 3개 `Path`(TopArrow/BottomArrow/Triangle) Data 를 1:1 포팅한 인라인 `<svg>`(`RepeatPlayIcon`, viewBox `0 0 22 22`, 20×20, `fill="currentColor"`)를 쓴다 — `aria-label`/`title`/`onClick`/버튼 클래스는 그대로. 자세한 내용은 "Phase 66 verification" 참고 |
| 장치 상세 — 모터 그리드 + 폴링 | `DeviceDetailPage.xaml:346-476`, `DeviceDetailViewModel.cs:212-296` | React + 가상화 불필요(≤수십) | `routes/device-detail/MotorGrid.tsx`, `routes/device-detail/useMotorPolling.ts` | `device_get_motors`(최초 1회) + `acc-xbee::motor_poll` 폴링 루프(`polling::device_motor_polling_ensure/_stop`, 패치 병합은 Rust `apply_patches`, `device://motor-state` emit) | Vitest(`useMotorPolling.test.ts` 8건) + `acc-xbee::motor_poll` 신규 fake-sink 테스트 6건 | `TESTING` | **Phase 15 — 구동 방식 변경.** 기존엔 프런트 `setInterval` 이 매 틱마다 `device_get_motor_state` 를 직접 호출했다(Phase 9d, §9 item 6 과 동일 패턴); 이제는 `useMotorPolling` 이 `device_motor_polling_ensure`/`_stop` 로 Rust 쪽 루프를 시작/정지만 하고, 결과는 `device://motor-state` 이벤트로 받아 적용한다(`applyMotorState`) — "개요 탭에서만 폴링"/언마운트 중단/간격 250~5000ms 는 그대로. 정지→재시작으로 인터벌 변경(`restartIfRunning: true`)을 흉내낸다(§9b의 `OnMotorPollingIntervalMsChanged` 와 동치, 재구현 아님). **Phase 16 — 모터별 `MoveMotorCommand` 배선 완료**: 슬라이더가 `readOnly` 표시 전용에서
드래그 프리뷰 + `pointerUp`(= `PointerCaptureLost`) 커밋으로 바뀌었다. `device_move_motor` 가
`encode_move` + `send_binary_command` 로 MOVE 를 fire-and-forget 전송(응답 대기/재핑 없음,
`MoveMotorAsync` 그대로). 각도↔raw 변환은 신규 `app/src/lib/motor.ts` 가
`acc_protocol::motors::MotorState` 의 순수 함수를 그대로 이식. **Phase 20 — `positionDisplay`
낙관적 갱신으로 Phase 16 "남은 갭" 을 닫음**: `lib/motor.ts::formatPositionDisplay` 가
`position_display`/`format_one_decimal`/`format_raw_value` 를 포팅, `moveMotor` 의 낙관적
`set(...)` 에서 `position`/`anglePosition` 과 함께 갱신. **Phase 31**: 에러 스트라이프(좌측
3px)와 "Error" 배지 배경이 `motorErrorBrush` 를 쓴다(non-error=트랜스패런트) — "OK" 배지는
`MotorErrorBrushConverter` 바인딩이 아니라(정적 `SystemFillColorSuccessBackgroundBrush`)
당시 손대지 않았다. **Phase 34**: "OK" 배지도 닫았다 — `bg-green-600`+`text-white` 대신
`--conn-success-bg`/`--conn-success-fg`(신규 `SystemFillColorSuccessBackgroundBrush`/
`SystemFillColorSuccessBrush` 테마 토큰) 인라인 `style`. **Phase 65**: 모터 타일의
`displayId` 앞에 `DeviceDetailPage.xaml:428` 의 `FontIcon Glyph="&#xE966;"`(12px)와 같은
Segoe Fluent 코드포인트(`MOTOR_ID_GLYPH`, `components/SegoeFluentIcon.tsx` 공유)를
추가했다 — 레이아웃/색/슬라이더/에러 스트라이프·배지는 그대로. 자세한 내용은
"Phase 65 verification" 참고 |
| 장치 상세 — 파일 정보 카드 | `DeviceDetailPage.xaml:297-339` | React | `routes/device-detail/FileInfoCard.tsx` | `device_ping` 의 `motionTotalTimeMs`/`motionDataCount`/`motionCreatedAt` | Vitest (`MotionControlCard`/`FileInfoCard` 는 `DeviceDetailPage` 통합 테스트로 커버) | `DONE` | 총 재생시간/생성일은 값이 없으면 `Unavailable`. Phase 9e 에서 데이터 포인트가 GET_FILES 기반 실제 값(`count_motion_data_files`)으로 채워졌다. 총 재생시간/생성일은 **여전히 항상 `Unavailable`** — `ApplyMotionFileSummary` 가 목록을 읽을 때마다 둘을 0/기본값으로 되돌리는 현행 동작을 그대로 이식했다 |
| 장치 상세 — 전원 릴레이 | `DeviceDetailPage.xaml:484-840`, `DeviceDetailViewModel.cs:780-844` | React | `PowerTab/PowerTab.tsx`, `stores/deviceDetailStore.ts` | `device_relay_unlock`, `device_relay_lock`, `device_power_ctrl`, `device_error_clear` (`commands/power.rs`) | Rust 7건(`relay_unlock_guard.rs`) + acc-xbee 2건 + Vitest 26건(`deviceDetailStore.power.test.ts` 13 / `PowerTab.test.tsx` 12 / 페이지 통합 1) | `TESTING` | Phase 9f. **안전 기능.** 슬라이드 해제 + 15초 자동 재잠금 + `CanExecute` 가드를 모두 이식했고, **해제 판정이 Rust 에 한 번 더 있다**(R3): `device_power_ctrl` 은 `acc_protocol::relay::RelayUnlockGuard` 의 "해제됨 + 유효시간(15초) 남음" 을 통과하지 못하면 장치에 POWER_CTRL 을 **보내지 않는다** — C# 은 `IsRelayUnlocked` 뷰모델 플래그와 `CanExecute` 뿐이어서 UI 상태 하나로 우회됐다. 유효창은 단조 시계(`AppState::monotonic_now_ms`)로 재고 아무도 재잠금을 호출하지 않아도 닫히므로, 프런트 1초 티커가 멈춰도(탭 전환/창 최소화) 자동 재잠금이 유지된다. 릴레이 상태 가드(`!IsRelayOn`/`IsRelayOn`)는 C# 과 같이 프런트에 둔다 — 백엔드에서 다시 판정하려면 명령마다 선행 PING 이 필요하다. `device_error_clear` 는 `CanClearError`(= `HasDeviceError`) 그대로, 해제를 요구하지 않는다. **Phase 31**: 히어로 LED + 큰 ON/OFF 텍스트가 `powerStatusDangerBrush`, 보조 "상태" 셀 텍스트가 `powerStatusBrush` 를 쓴다(XAML 의 두 변환기가 실제로 다르다), 상단 "제어 활성화" 배지 텍스트와 안전 아이콘 박스 `BorderBrush` 가 `boolToRelayLockBrush` 를 쓴다. **Phase 35**: 아이콘 Foreground(잠김=`--relay-secondary-text`/해제=`--relay-unlocked-text`), 큰 잠금 제목(잠김=`--relay-primary-text`/해제=`--relay-unlocked-text`), 에러 상태 원 Fill(정상=`--conn-success-fg` 재사용/에러=`--conn-critical`) 을 페이지-로컬/Fluent `ThemeResource` 패리티로 닫았다 — Phase 31/34 가 "정적 테마 리소스"라서 범위 밖으로 남긴 자리다. 이제 안 쓰이는 `relayOn`/`isRelayOn` 은 지웠다. **Phase 36**: Power OFF/ON 버튼 배경·글자·테두리(`--relay-power-off-bg/fg/border`/`--relay-power-on-bg/fg/border`)를 `RelayPowerOn/OffButton*Brush` 패리티로 닫았다 — Phase 35 가 "범위 밖"으로 남긴 마지막 PowerTab 정적 테마 자리다. **Phase 37**: 같은 두 버튼의 PointerOver/Pressed hover/pressed 브러시(`--relay-power-{off,on}-{hover,pressed}-{bg,fg,border}`)를 `.relay-power-off-btn`/`.relay-power-on-btn` 의 `:hover`/`:active` 규칙으로 닫았다 — Phase 36 이 idle 패리티만 수용 기준으로 남긴 마지막 PowerTab 정적 테마 자리다. **Phase 40**: 36×36 아이콘 박스의 이모지 `🔒`/`🔓` 를 `DeviceDetailPage.xaml:649-656` 과 같은 Segoe Fluent Icons 코드포인트(잠김 U+E72E/해제 U+E73E, `components/SegoeFluentIcon.tsx` 공유)로 교체했다 — Phase 35 의 색(테두리/아이콘 전경) 배선은 그대로 둔다. **Phase 49**: `powerStatusMessage` 에러 `<p>` 클래스를 `text-red-500` → `text-[var(--conn-critical)]` 로 바꿨다 — `DeviceDetailPage.xaml` ≈L703-741 의 Power ON/OFF 버튼 주변에는 Critical 브러시가 걸린 전용 TextBlock 이 없어(React 단독 어포던스) `LastLoadError` 가 쓰는 `SystemControlErrorTextForegroundBrush` 계열로 간주해 기존 `--conn-critical` 을 재사용했다 — 자세한 내용은 "Phase 49 verification" 참고. **Phase 53**: RelayWarning 경고 배너 `<p>` 클래스를 `border-amber-300 bg-amber-50 dark:border-amber-500/50 dark:bg-amber-500/10` → `border-[var(--conn-caution-fg)] bg-[var(--conn-caution-bg)]` 로 바꿨다 — `DeviceDetailPage.xaml:818`(`Background`)/`:820`(`BorderBrush`) 의 `SystemFillColorCautionBackgroundBrush`/`SystemFillColorCautionBrush` 패리티. 본문 텍스트는 XAML 의 `TextBlock Foreground="{ThemeResource TextFillColorPrimaryBrush}"`(L831, Caution 아님)를 따라 기본 전경색 그대로 둔다 — 자세한 내용은 "Phase 53 verification" 참고. **Phase 58**: 36×36 안전 아이콘 박스의 `Background` 가 `bg-[hsl(var(--muted))]`(shadcn) 대신 새 토큰 `--relay-icon-bg`(`RelayControlIconBackgroundBrush` — light `#f8fafc` `DeviceDetailPage.xaml:16` / dark `#242424` `:28`)를 쓴다 — BorderBrush/아이콘 Foreground/제목 색(Phase 31/35/40)과 글리프는 그대로 둔다. 자세한 내용은 "Phase 58 verification" 참고. **Phase 63**: Relay 헤더 이모지 `⚡`, 에러 상태 원 안의 `!`, RelayWarning 선두 `⚠` 를 `DeviceDetailPage.xaml:499`/`:791`/`:826` `FontIcon Glyph="&#xE945;"|E783|E7BA` 와 같은 Segoe Fluent 코드포인트(`POWER_RELAY_GLYPH`/`POWER_ERROR_GLYPH`/`POWER_WARNING_GLYPH`, 16px/13px/14px, `components/SegoeFluentIcon.tsx` 공유)로 교체했다 — 색/클래스/aria-hidden 구조, LOCK/UNLOCK(Phase 40), Phase 35/36/37/53/58 토큰은 전혀 건드리지 않았다. 자세한 내용은 "Phase 63 verification" 참고 |
| 장치 상세 — 계측 4칸 | `DeviceDetailPage.xaml:577-627` | React | `PowerTab/Metrics.tsx` | — | Vitest (`PowerTab.test.tsx` 의 자리표시자 1건) | `TESTING` | Phase 9f. **`—` 하드코딩 자리표시자 그대로.** 전압/전류/전력/사이클을 보고하는 커맨드가 프로토콜에 없다(`BinaryCommand` 에 해당 질의 없음) — 바인딩할 값 자체가 없으므로 값이 생길 때까지 자리표시자를 유지한다. 라벨만 i18n 4키로 옮겼다(XAML 은 한국어 하드코딩) |
| 슬라이드-투-언락 컨트롤 | `UI/Controls/SlideToUnlockControl.xaml`, `.xaml.cs` | React | `components/SlideToUnlock.tsx` | — | Vitest 14건(`SlideToUnlock.test.tsx`, pointer 이벤트 10 + Phase 38 토큰 2 + Phase 40 글리프 2) | `TESTING` | Phase 9f. 임계값(끝에서 6px), 미달 복귀, `PointerCaptureLost` 리셋, 셔머(Storyboard -180→460 / 2.4s → `app.css` 의 `@keyframes slide-unlock-shimmer`). 키보드/클릭 경로는 원본과 같이 **없다**(한 번의 키 입력으로 해제되면 제스처의 의미가 없다). **원본보다 강해진 2건**: ①트랙 폭이 6px 미만이면 해제 불가 — WinUI 는 `_maxThumbX` 를 4로 클램프해서 폭 0(레이아웃 전/접힘) 상태에서는 아무 릴리즈나 임계값 안에 들어왔다 ②해제 호출 뒤에도 썸은 시작점으로 복귀 — 끝에 고정되는 것은 `isUnlocked` 가 참일 때뿐이다. WinUI 처럼 썸을 끝에 세워 두면 백엔드가 해제를 거부한 경우(새로 생긴 경로) 끝에 선 썸을 한 번 누르고 떼는 것만으로 임계값을 통과한다. jsdom 에 `PointerEvent` 가 없어 `test/setup.ts` 에 `MouseEvent` 기반 폴리필을 추가했다. **Phase 38**: 트랙(잠김/해제)·힌트·썸·셔머 중간 색상(`--slide-lock-*`/`--slide-unlock-*` 9개 토큰)이 `emerald`/`muted` Tailwind 근사치 대신 XAML ThemeDictionaries 정확한 헥스를 쓴다 — 아래 "Phase 38 verification" 참고. **Phase 40**: `ThumbIcon` 의 이모지 `🔒`/`🔓` 를 `.xaml.cs` `ApplyUnlockedState` 와 같은 Segoe Fluent Icons 코드포인트(잠김 U+E72E/해제 U+E73E)로 교체했다 — 신규 `components/SegoeFluentIcon.tsx` 가 코드포인트 상수와 `"Segoe Fluent Icons", "Segoe MDL2 Assets"` 폰트 스택을 PowerTab 과 공유한다. 폰트가 없는 Linux/CI 에서는 PUA 코드포인트가 빈칸/tofu 로 보일 수 있다 — 의도된 정직한 성능저하이며 이모지로 되돌리지 않는다 |
| 장치 상세 — 파일 트리 | `DeviceDetailPage.xaml:850-883` | 자체(`react-arborist` 미도입 — 의존성 없이 50줄) | `FilesTab/{FileTree.tsx,fileTree.ts}` | `device_get_files` (`commands/files.rs`) | Vitest (8건, `fileTree.test.ts`) | `TESTING` | Phase 9e. `ParentIndex` 트리 복원 = `buildFileTree`. 범위를 벗어난 부모 인덱스는 C# 처럼 루트로 승격(목록이 항목 중간에서 잘려도 도착한 것은 다 보여준다), 순환 참조 항목은 어느 루트에서도 닿지 않아 그려지지 않는다 — WinUI `TreeView` 와 같고, 같은 이유로 무한 재귀가 불가능하다. **동작 차이 1건**: 디렉터리 클릭은 펼침만 하고 선택이 되지 않는다. C# `FileTreeView_ItemInvoked` 는 디렉터리도 선택해 디렉터리 경로로 GET_FILE 을 날렸고, 장치가 거부한 뒤 "읽기 실패 → 저장 차단" 상태를 남겼다 |
| 장치 상세 — 파일 편집/저장/검증 | `DeviceDetailPage.xaml:885-921`, `DeviceDetailViewModel.cs:346-492` | React | `FilesTab/{FilesTab,FileEditor}.tsx`, `stores/deviceDetailStore.ts` | `device_get_file`, `device_save_file`, `device_verify_file` (`commands/files.rs`) | Rust 29건(`firmware_file_safety.rs` 22 + `verify_file_protocol.rs` 응답 투영 7) + Vitest 32건(`deviceDetailStore.files.test.ts` 22 / `FilesTab.test.tsx` 10) | `TESTING` | Phase 9e. **안전 로직 3종 전부 백엔드 판정**: ①잘림 — 판정 입력은 와이어 `content_len` 이고 판정 자체가 `evaluate_get_file_response` 안에 있어 프런트엔드가 길이를 다시 잴 여지가 없다(재인코딩 길이 대조군 테스트 유지) ②읽기 실패 — `try_ok_payload` 가 `Err` 면 그 자체로 저장 차단 ③선택 변경 경합 — 프런트는 `selectedFile.path` 로 늦게 온 응답을 버리고 선택이 바뀌는 순간 내용·허가를 비운다. 그 위에 **R2 의 토큰 가드**(`FileSaveGuard`): `device_save_file` 은 "이 세션에서 온전히 읽힌 (장치, 경로)" 에만 발급되는 토큰 없이는 장치에 아무것도 보내지 않는다 — C# 은 `IsFileSaveBlocked` 뷰모델 플래그 하나로만 막아서, 응답 대기 중 선택을 바꾸면 새 파일이 이전 파일 내용으로 덮어써지는 구멍이 있었다. CRLF 정규화도 백엔드(`normalize_line_endings_for_device`) — `<textarea>` value 는 사양상 LF 로 정규화돼 올라온다. **Phase 54**: 저장-차단 경고 배너(`role="alert"`)의 `border-amber-500/50 bg-amber-500/10` + AlertTriangle `text-amber-500` 을 `border-[var(--conn-caution-fg)] bg-[var(--conn-caution-bg)]` / `text-[var(--conn-caution-fg)]` 로 바꿨다 — `DeviceDetailPage.xaml:896-901` 의 `InfoBar Severity="Warning"` 은 페이지-로컬 ThemeResource 없이 Severity 가 Fluent Caution 팔레트로 매핑되므로, Phase 53 이 PowerTab RelayWarning 용으로 만든 `--conn-caution-*` 를 그대로 재사용한다(새 토큰 없음). 제목/본문 `<p>` 색상은 그대로 둔다(WinUI InfoBar 도 메시지 텍스트는 기본/보조 전경을 쓴다) — 자세한 내용은 "Phase 54 verification" 참고 |
| 장치 상세 — 터미널/로그 탭 | `DeviceDetailPage.xaml:925-935` | — | — | — | — | `BLOCKED` | `Visibility="Collapsed"` 자리표시자. **삭제 여부 사용자 확인 필요** |
| 설정 — 연결 섹션 | `UI/Views/SettingsPage.xaml:32-128`, `SettingsViewModel.cs:469-547` | React | `routes/settings/ConnectionSection.tsx`, `lib/autoConnect.ts`, `shell/useLastPortAutoConnect.ts` | `list_serial_ports`, `serial_connect`, `serial_disconnect`, `serial_status`, `set_virtual_mode`, `set_last_port_auto_connect`, `get_app_settings`, `device_scan` | `SettingsPageReorganizationTests` → RTL 재구성(`routes/settings/ConnectionSection.test.tsx`) + Vitest(`lib/autoConnect.test.ts` 8, `shell/useLastPortAutoConnect.test.tsx` 7) | `TESTING` | Phase 9a. 포트 목록(`serialport::available_ports()`)/보드레이트/가상모드/자동연결 토글 + 연결·해제. ~~`serial_connect` 는 포트를 열어 확인 후 즉시 닫는 프로브만 수행~~ → **Phase 27 에서 "상시 연결 유지" 완료**: `serial_connect` 가 `AppState::live_serial`(`SerialSession`) 에 연결된 `SerialService` 를 넣어 두고, `serial_disconnect`/`set_virtual_mode`/재연결이 그것을 끊는다. DTO 모양(`connected`/`port`/`baudRate`/`virtualMode`)과 프런트엔드는 **무변경**이다 — `serial_connect`/`serial_disconnect`/`set_virtual_mode` 가 `async` 가 되면서 `serial_disconnect` 의 반환이 `Result` 로 바뀌었지만, 성공만 돌려주므로 `invoke` 계약은 같다. Phase 25 에서 G1(게이트 공유)/G2(PING 시간 소스)가 해소됐고, 남아 있던 "상시 연결 유지" 가 이것으로 닫혔다. Phase 9g 에서 `routes/settings/index.tsx` 가 섹션 컴포저가 되며 이 행이 예고했던 `ConnectionSection.tsx` 분리를 실행했다. **Phase 17 — 마지막 포트 자동연결 → 성공 시 범위 스캔 흐름 배선 완료**: 부팅 시 `useLastPortAutoConnect` 가 `get_app_settings` 로딩 후 `autoConnect.ts::resolveAutoConnectPort` 가드(토글 on, 가상모드 아님, `lastComPort` 비공백, 현재 포트 목록에 대소문자 무시로 존재)를 통과하면 `connectionStore.connect` 로 연결하고, **연결 성공 시에만** `deviceStore.scan(scanStartId, scanEndId)` 를 호출한다. 수동 Connect(`ConnectionSection`/`ConnectionPopover`)는 여전히 스캔하지 않는다 — `autoScanAfterConnect: false` 와 동치. 자동연결 가드 자체는 Phase 27 로 바뀌지 않았다(가상 모드면 자동연결하지 않는다) — 바뀐 것은 성공한 연결이 포트를 계속 쥔다는 점이다. **Phase 47 — 상태 줄 플러그 아이콘/크롬 칩 완료**: 상태 줄의 평범한 `<span>` 을 lucide `Plug`(연결됨)/`Unplug`(끊김) 아이콘 + `bg-[hsl(var(--muted))]` 칩으로 바꾸고, 아이콘 색을 Phase 19 `lib/color.ts::boolToColorBrush`(`--conn-connected` #4CC980 / `--conn-disconnected` #808080)로 배선했다 — WinUI `SettingsPage.xaml:86-125` 의 `ConnectedPlugIcon`/`DisconnectedPlugIcon` Viewbox + `BoolToColorBrushConverter` 패리티다. 상태 텍스트 자체는 WinUI Caption 처럼 기본 색 그대로 유지(변환기가 TextBlock 에는 안 걸림). ConnectionPopover(Phase 45, `--conn-success-fg`)는 셸 전용 결정이라 건드리지 않았다. **Phase 48 — 에러 문단 하드코딩 빨강 닫기**: 상태 줄 아래 `{error && <p>...}` 문단의 클래스를 `text-sm text-red-500` → `text-sm text-[var(--conn-critical)]` 로 바꿨다(Phase 35 `--conn-critical`, Phase 46 이 Packets 텍스트에 이미 쓴 동일 토큰 재사용 — 새 토큰 없음). `SettingsPage.xaml` 에는 Critical 브러시가 걸린 연결-에러 TextBlock 이 없어(React 단독 어포던스) 가장 가까운 WinUI 참조는 `DeviceDetailPage.xaml:176-182` 의 `SystemControlErrorTextForegroundBrush` 다 |
| 설정 — 통신/Ping 섹션 | `SettingsPage.xaml:130-251`, `SettingsViewModel.cs:116-153,371-467` | React | `routes/settings/CommunicationSection.tsx` | `settings_patch`, `ping_payload_preview` | Vitest 7건(`CommunicationSection.test.tsx`) | `TESTING` | Phase 9g. `responseTimeoutSeconds`/`pingIntervalSeconds` 는 `NumberBox` 와 동일하게 소수 1자리로 반올림 후 [0.1, 60] 클램프(`blur` 커밋), 스캔 범위는 [1,254] 클램프 + start/end 스왑 — 두 클램프 모두 프런트(즉시 피드백)와 `settings_patch`(저장 경계, `commands/settings.rs::clamp_seconds`) 양쪽에 있다. 시간대 선택은 국가 코드를 함께 갱신해 하나의 패치로 저장한다(반대로 국가 코드를 직접 타이핑해도 시간대는 자동으로 바뀌지 않음 — 레거시의 양방향 자동 매칭 중 이 방향만 생략, Select 가 시간대 선택의 주 경로). 페이로드 미리보기는 `acc_core::timezone::{format_preview_now, format_payload_hex_preview}` 가 "지금" 기준으로 매번 재계산(헤더 제외 12바이트 hex) |
| 설정 — 시간 동기화 카드 | `SettingsPage.xaml:228-249`, `SettingsViewModel.cs:159-238` | React | `routes/settings/TimeSyncCard.tsx` | `get_time_sync_status`, `time_sync_now` | Vitest 4건(`TimeSyncCard.test.tsx`) + Rust 3건(`network_time_service.rs` 신규) | `TESTING` | Phase 9g. 1초 티커는 "지금 시각" 줄만 다시 그리고(`useEffect` 클린업으로 언마운트 시 정지) 재동기화는 하지 않는다 — WinUI `StartTimeSyncTicker`/`StopTimeSyncTicker` 그대로. `time_sync_now` 는 `acc_core::time_sync::NetworkTimeService::synchronize`(실 UDP, 서버 3종 순차 시도, 서버당 3초 타임아웃)를 호출해 PC 시계는 그대로 두고 보정값만 갖는다 — 이 샌드박스처럼 인터넷이 없으면 전부 실패해 `isSynchronized: false` + `lastError` 로 **정직하게** 내려간다(성공 위장 없음). 상태는 `time://sync-status` 로도 emit 해 대시보드 배지가 나중에 구독할 수 있다 |
| 설정 — 앱 섹션(테마/언어/모니터) | `SettingsPage.xaml:253-291` | React | `routes/settings/AppSection.tsx` | `settings_patch`(언어만 — 테마는 기존 `set_theme`/`useThemeStore` 재사용) | RTL 3건(`AppSection.test.tsx`) | `TESTING` | Phase 9g. **테마 재시작 다이얼로그 제거**(의도된 동작 변경, §5). 테마는 Phase 9a 의 `useThemeStore`/`useApplyTheme` 를 그대로 재사용(새 IPC 없음). 언어는 여전히 `localStorage`(`i18n/index.ts`)가 부팅 시점의 1차 소스이고, 이 화면에서 바꾸면 `i18n.changeLanguage` 와 `settings_patch({ language })` 를 함께 호출해 `app-settings.json` 에도 반영한다(부팅 시 설정 파일을 읽는 것은 이후 단계). 시리얼 모니터 "열기" 는 `useNavigate("/serial-monitor")` — 레거시의 별도 창 대신 기존 라우트로 이동 |
| 설정 — 파일/폴더 열기 | `SettingsPage.xaml.cs:45-92` | `tauri-plugin-opener` | 버튼(`routes/settings/index.tsx` 헤더) | `settings_open_file`, `settings_open_folder` | 수동(샌드박스에 데스크톱 환경 없어 자동화 불가) | `TESTING` | Phase 9g. `notepad.exe`/`explorer.exe` 하드코딩 제거 — `tauri_plugin_opener::OpenerExt::open_path` 가 OS 기본 핸들러로 연다(플러그인은 9a 부터 이미 등록돼 있었음). 파일이 없으면 열기 전에 `AppSettings::save` 로 먼저 생성 — WinUI 와 동일 |
| 설정 — 저장 실패 알림 | `SettingsService.cs` 무음 `catch {}` | 토스트 | `ipc/settings.ts` 의 `settingsPatch` → `ipc/invoke.ts` | `settings_patch` (기존 커맨드, 변경 없음) | `ipc/invoke.test.ts` (일반 래퍼 3건) + `ipc/settings.toast.test.ts`(Phase 18, 5건) | `TESTING` | Phase 14a. **동작 변경 지점** — `settingsPatch`(`routes/settings/AppSection.tsx` 언어 변경, `CommunicationSection.tsx` 일괄) 만 `ipc/invoke.ts` 를 통하도록 바꿔, 저장 실패 시 토스트가 뜬다. 두 호출부의 `.catch(() => {})` 는 그대로 — 토스트가 이미 뜬 뒤 거기서 추가로 할 일이 없어서다. `get_app_settings`/`set_theme` 등 나머지 `ipc/settings.ts` 함수는 바꾸지 않았다(부팅 시 "백엔드 없음" 무음 폴백이 의도된 동작이라 토스트를 켜면 테스트/웹 프리뷰에서 매번 뜬다). **Phase 18 — 형제 뮤테이션도 토스트로 확장**: `setVirtualMode`/`setLastPortAutoConnect`(`ConnectionSection.tsx`/`ConnectionPopover.tsx` 토글)/`timeSyncNow`(`TimeSyncCard.tsx` 의 지금 동기화 버튼)/`settingsOpenFile`/`settingsOpenFolder`(`routes/settings/index.tsx` 헤더 버튼) 모두 `invokeWithToast` 로 바뀌었다. `getAppSettings`/`setTheme`/`pingPayloadPreview`/`getTimeSyncStatus` 는 여전히 무음 — 부팅/주기 읽기라는 판단은 그대로다 |
| 설정 — XBee 전용 연결 표면 | `SettingsViewModel.cs:83-100,555-576` | — | — | — | — | `BLOCKED` | **XAML 바인딩 없음**(미사용). 이식 제외 여부 사용자 확인 필요 |
| 백엔드 설정 — 서버 선택 캐스케이드 | `UI/Views/BackendSettingsPage.xaml:88-125`, `BackendSettingsViewModel.cs:174-268` | React | `routes/backend-settings/ServerPanel.tsx` | `backend_get_store_list/detail` | `BackendSettingsViewModelTests` → Vitest | `TESTING` | Phase 9h. 재진입 억제 플래그 → `useBackendSettingsStore` 의 명시적 `cascadeStatus` 상태 머신 + 세대 카운터로 재설계 — 아래 "Phase 9h verification" 참고 |
| 백엔드 설정 — 접속 정보 / API 키 | `BackendSettingsPage.xaml:127-171` | React | `routes/backend-settings/ConnectionSection.tsx` | `api_key_set`, `api_key_get_presence` | Vitest | `TESTING` | Phase 9h. **API 키 평문을 프런트로 내리지 않도록 정책 변경** — `api_key_get_presence` 는 불리언만, `api_key_set` 은 받기만 하고 절대 돌려주지 않는다 |
| 백엔드 설정 — 로컬 설정 / 비교 | `BackendSettingsPage.xaml:210-293`, `BackendSettingsViewModel.cs:94-141` | React | `routes/backend-settings/LocalPanel.tsx` | `backend_compare`, `backend_save_settings` | `BackendSettingsComparisonTests` 이식 | `TESTING` | Phase 9h. 저장 시 PC 메타데이터 PUT 동작 유지(`backend_save_settings` 가 Store ID/PC ID 가 모두 있을 때만 시도, 실패해도 로컬 저장은 유지). **Phase 50**: SwVersion/StoreCountryCode/PcId 필드 메시지 `<p>` 3곳 + 비교 목록 mismatch 항목 클래스를 `text-red-500` → `text-[var(--conn-critical)]` 로 바꿨다(match 항목은 muted 그대로) — `BackendSettingsPage.xaml:251-252`/`283-289` 의 `SwVersionComparisonMessage`/`StoreCountryCodeComparisonMessage`/`PcIdComparisonMessage` 가 쓰는 `SystemControlErrorTextForegroundBrush` 와 대응 — 아래 "Phase 50 verification" 참고 |
| 백엔드 설정 — 오브제 매핑 표시 | `BackendSettingsPage.xaml:295-352` | React | `routes/backend-settings/MappingList.tsx` | — | Vitest | `TESTING` | Phase 9h. `localObjectId==0` 휴리스틱을 `Array.find` 기반으로 재작성(동일 결과, C# `Dictionary.FirstOrDefault` 의 `(0,null)` 기본값 우회 불필요) 후 테스트로 고정 |
| 백엔드 등록 위저드 (3단계) | `UI/Views/BackendRegistrationDialog.xaml`, `BackendRegistrationViewModel.cs` (513줄) | shadcn `Dialog` | `routes/backend-settings/RegistrationWizard/` | `backend_create_store/update_store/create_pc/update_pc/create_object/update_object` | Vitest(`invariantFloat`/`validation`/`index.test.tsx`) | `TESTING` | Phase 9i. 위도/경도는 `parseInvariantFloat`(InvariantCulture 등가) 로 파싱. 부분 생성 시 롤백 없음(현행 유지 + 다이얼로그에 경고 문구). **Phase 50**: `statusMessage` 에러 `<p>` 클래스를 `text-red-500` → `text-[var(--conn-critical)]` 로 바꿨다 — `BackendRegistrationDialog.xaml:182-184` 의 `StatusMessage` TextBlock 은 `Foreground` 가 없어(정직한 WinUI 공백) React 단독으로 Fluent-critical 일관성을 맞춘 재토큰화다 — 아래 "Phase 50 verification" 참고 |
| 오브제 매핑 편집 다이얼로그 | `UI/Views/BackendObjectMappingDialog.xaml`, `BackendObjectMappingEditorViewModel.cs` | shadcn `Dialog` | `routes/backend-settings/MappingDialog.tsx` | `backend_save_settings`(재사용) | Vitest(`mappingEditor.test.ts`/`MappingDialog.test.tsx`) | `TESTING` | Phase 9i. 빈 Local ID = 매핑 삭제. 숫자/중복 검증 2종. 새 커맨드를 만들지 않고 9h 의 `backend_save_settings` 를 재사용(작업 지시가 허용). **Phase 50**: `validationError` `<p>` 클래스를 `text-red-500` → `text-[var(--conn-critical)]` 로 바꿨다 — `BackendObjectMappingDialog.xaml:74` 의 `ValidationMessage` TextBlock 이 쓰는 `SystemControlErrorTextForegroundBrush` 와 직접 대응 — 아래 "Phase 50 verification" 참고 |
| API 키 시작 프롬프트 | `UI/Views/BackendApiKeyPromptDialog.xaml`, `App.xaml.cs:39-63` | shadcn `Dialog` | `App.tsx` 부트 훅(`shell/useBackendApiKeyBoot.ts`) | `api_key_get_presence`, `api_key_set` | Vitest(`useBackendApiKeyBoot.test.tsx`/`ApiKeyPromptDialog.test.tsx`) | `TESTING` | Phase 9i. "나중에" 시 백엔드 태스크 미기동 동작 유지(`backendSettingsStore.backendTasksAllowed` 게이트). `XamlRoot` 대기 우회 코드 불필요. **Phase 50**: 저장 실패 `error` `<p>` 클래스를 `text-red-500` → `text-[var(--conn-critical)]` 로 바꿨다 — `BackendApiKeyPromptDialog.xaml` 에는 Critical/ErrorText 브러시가 걸린 에러 TextBlock 이 없어(React 단독 어포던스, Phase 46/48/49 와 같은 패턴) 기존 `--conn-critical` 을 재사용했다 — 아래 "Phase 50 verification" 참고 |
| 서버 모니터 | `UI/Views/ServerMonitorPage.xaml`, `ServerMonitorViewModel.cs` | React | `routes/server-monitor/` | `traffic_backend_snapshot/clear_counts/demo_record` + `backend://traffic-changed` | `ServerMonitorViewModelTests` → Vitest(20건), `ServerMonitorPageXamlTests` 이식 불가 | `TESTING` | Phase 9j. TSV 내보내기 포맷 유지(`lib/backendTraffic.ts::formatTrafficEntries`). 상태 패널/카운트 카드/트래픽 리스트(가상화) + 전체복사/선택복사/저장. 아래 "Phase 9j verification" 참고 |
| 시리얼 모니터 — Serial 탭 | `UI/Views/SerialMonitorPage.xaml:81-127` | 가상 리스트 | `routes/serial-monitor/{SerialMonitorPage,TrafficList,TrafficRow}.tsx` | `serial://traffic`, `traffic_serial_*` | `TrafficList.test.tsx`, `PacketRow.test.tsx`, `SerialMonitorPage.test.tsx` | `DONE` | Phase 9c. `@tanstack/react-virtual` 로 10,000행 가상화(5,000행에서 뷰포트+overscan 분만 마운트되는 것을 테스트로 고정). 배칭은 **두 단계** — Rust 가 75ms/500건으로 모아 emit 하고(`run_flush_loop`), 프런트가 다시 75ms/500건으로 store 에 밀어 넣는다(큐 상한 2,000). `ObservableCollection` 3종은 제거: 필터는 `select*` + `useMemo` 라 "트리밍 시 깜빡임" 회피 코드(`architecture.md` 파리티 규칙 13)가 불필요해졌다 |
| 시리얼 모니터 — Packets 탭 | `SerialMonitorPage.xaml:129-212` | 가상 리스트 + 상세 | `routes/serial-monitor/{PacketsTab,PacketRow}.tsx` | `decode_packet_hex` (`acc-protocol::packet_decoder`) | `ipc/diagnostics.test.ts`, `serialMonitorStore.test.ts`, `PacketRow.test.tsx` | `DONE` | Phase 9c. 필터 6종 전부. **R8 해소**: 필터 값이 `"all"`/`"tx"`/`"ok"` 열거형이고 한국어는 i18n 라벨로만 — 언어를 바꿔도 필터링이 변하지 않는다. 디코딩은 2단 분리 — 목록용 요약(command/ids/status/parseError)은 트래픽 배치에 실려 오고, `key=value` 상세 + hex 덤프는 **선택된 행만** `decode_packet_hex` 로 가져온다(10,000행 상세를 IPC 로 보내면 디코딩보다 직렬화가 비싸다). `ParseErrorCount` 는 증감 대신 파생값이라 트리밍으로 어긋나지 않는다. **Phase 46**: 경고
⚠·요약 텍스트(`PacketRow.tsx`)와 상세 parseError(`PacketsTab.tsx`)의 하드코딩
`hsl(0_72%_51%)` 를 Phase 35 의 `--conn-critical` 로 바꿨다 — WinUI 목록/상세는 Critical
브러시를 쓰지 않으므로(기본 Foreground) 1:1 재배선이 아니라 React 하드코딩 → Fluent 토큰
전환이다 |
| 시리얼 모니터 — COM Raw 탭 | `SerialMonitorPage.xaml:214-275` | 가상 리스트 | `routes/serial-monitor/SerialMonitorPage.tsx` (탭 분기) | `traffic_comraw_set_capture`, `traffic_comraw_snapshot` + `serial://comraw` | `tests/traffic_tap.rs`(이식 2건), `SerialMonitorPage.test.tsx` | `DONE` | Phase 9c. 기본 OFF 유지, 언마운트 시 `traffic_comraw_set_capture(false)`(= `SerialMonitorPage_Unloaded`). 별도 `ComRawTab.tsx` 는 만들지 않았다 — Serial 탭과 행 템플릿·가상 리스트가 같아 토글 바만 다르다 |
| 시리얼 모니터 — 툴바/검색/내보내기 | `SerialMonitorPage.xaml:17-76`, `SerialMonitorViewModel.cs:494-651` | React | `routes/serial-monitor/{Toolbar,StatusBar,export}.ts(x)` | `traffic_export_log` + `tauri-plugin-dialog`/`clipboard-manager` | `serialMonitorStore.test.ts`(검색 4건), `SerialMonitorPage.test.tsx` | `DONE` | Phase 9c. HWND 전달 없음. **Serial / COM Raw 포맷은 바이트 동일**(`>[HH:mm:ss.fff]line`). 파일 쓰기는 `fs` 플러그인 대신 `traffic_export_log` 커맨드 — 사용자가 고른 임의 경로까지 `fs` scope 를 열지 않기 위함. 상태바 2가지 이탈: "카운터 초기화" 를 우클릭 `ContextFlyout` → 보이는 버튼으로, 하드코딩 "연결됨" 점은 **이식하지 않음**(아무것에도 바인딩되지 않은 XAML 리터럴). **Phase 44**: LIVE 배지 글자/점이 하드코딩 `hsl(142_71%_45%)` 대신 `--conn-success-fg`(`SystemFillColorSuccessBrush`, Phase 34 가 MotorGrid 용으로 이미 추가) |
| 시리얼 모니터 창 (별도 윈도우) | `UI/Views/SerialMonitorWindow.xaml`, `.xaml.cs`, `UI/Helpers/SerialMonitorWindowHost.cs` | 단일 창 라우트 + `WebviewWindow` | `routes/serial-monitor/{index,window}.tsx` | — | 수동 | `DONE` | Phase 9c. **R9 완화**: 기본은 셸 안 `/serial-monitor` 라우트이고, 툴바의 "새 창으로 열기" 가 `/serial-monitor/window`(셸 없는 같은 페이지)를 레이블 `serial-monitor` 로 띄운다. `SerialMonitorWindowHost.Show()` 처럼 이미 열려 있으면 포커스만 준다. 두 webview 는 Zustand 를 공유하지 않지만 **Rust 링버퍼가 진실의 출처**라 스냅샷 + 이벤트로 각자 재구성한다. `capabilities/default.json` 에 창 레이블과 `core:webview:allow-create-webview-window` 추가. 미이식: `MicaBackdrop` + `AppWindowTitleBar` 색 12종(네이티브 데코레이션 사용) |
| 운영시간 — 서버 패널 | `UI/Views/OperatingHoursSyncPage.xaml:117-346`, `OperatingHoursSyncViewModel.cs:305-341` | React | `routes/operating-hours/ServerPane.tsx` | `ops_load_from_server`, `ops_push_to_server` | `OperatingHoursSourceTests`, `OperatingHoursSyncViewModelTests` 이식 | `TESTING` | `TimePicker` → `<input type="time">`. 캐시 폴백 배너 유지(`isFromCache`). **Phase 42**: 패널 상단 악센트 보더가 `border-t-[#22c55e]` 하드코딩 대신 `border-t-[var(--ops-server-panel-border)]`(`OpsServerPanelBorderBrush` — 라이트/다크 동일 `#22c55e`). **Phase 43**: `"SERVER · UI"` 캡션 칩 + Load 버튼 Foreground 가 `--ops-server-accent`(`OpsServerAccentBrush` — 라이트 `#16a34a`/다크 `#4ade80`). **Phase 52**: 같은 캡션 칩의 배경이 `bg-[#223a2b]` 하드코딩 대신 `bg-[var(--ops-server-chip-bg)]`(`OperatingHoursSyncPage.xaml:139` 정적 `Border Background` 리터럴 — ThemeResource 아님, 라이트/다크 동일 `#223a2b`). **Phase 59**: Load 버튼 `Background` 가 새 토큰 `--ops-server-load-bg`(`OperatingHoursSyncPage.xaml:166` 정적 `Background="#173922"` — ThemeResource 아님, 라이트/다크 동일)를 쓴다 — Phase 43 의 border+foreground는 그대로 두고 fill 만 추가. Push 버튼은 WinUI 에 커스텀 Background 가 없어 손대지 않았다 — 자세한 내용은 "Phase 59 verification" 참고. **Phase 61**: Load/Push 버튼이 선두 `SegoeFluentIcon` E896/E898(13px, `OPS_LOAD_GLYPH`/`OPS_PUSH_GLYPH`)을 쓴다 — `OperatingHoursSyncPage.xaml:170`/`:178` `FontIcon` 패리티; fill/border/foreground 클래스는 그대로 |
| 운영시간 — 장치 패널 | `OperatingHoursSyncPage.xaml:348-645`, `OperatingHoursSyncViewModel.cs:343-436` | React | `routes/operating-hours/DevicePane.tsx` | `ops_send_to_device/range`, `device_get_operating_hours` | `OperatingHoursDeviceSyncServiceTests` 이식 | `TESTING` | **체크섬 비대칭(R6) 유지**(`acc-backend` 핀 테스트 2건). diff 판정은 문자열 왕복 대신 분(minute) 기준(`computeIsDiff`/`day_diff_fields`). **Phase 30**: 날짜 행 배경이 `lib/color.ts::opsDiffHighlight`(45/255 알파) — XAML 이 그 행에 바인딩하는 건 `DiffHighlight` 뿐이라 텍스트 색은 안 건드림. **Phase 33**: 상태 배지가 `BADGE_CLASS`(알파 `/20` + 어두운 텍스트) 대신 `lib/color.ts::opsDeviceStatusBadgeBrush` 인라인 `style` + `text-white` 를 쓴다 — ok/diff/err 는 불투명 토큰, idle 은 XAML 과 동일하게 반투명 `--ops-idle` 유지. **Phase 42**: 패널 상단 악센트 보더가 `border-t-[#60a5fa]` 라이트 전용 하드코딩 대신 `border-t-[var(--ops-device-panel-border)]`(`OpsDevicePanelBorderBrush` — 라이트 `#60a5fa`/다크 `#3b82f6`, 실제 패리티 갭이었다). **Phase 43**: `"DEVICE"` 캡션 칩 + Send-one 버튼 Foreground 가 `--ops-device-accent`(`OpsDeviceAccentBrush` — 라이트 `#2563eb`/다크 `#60a5fa`). **Phase 52**: 같은 캡션 칩의 배경이 `bg-[#1d3149]` 하드코딩 대신 `bg-[var(--ops-device-chip-bg)]`(`OperatingHoursSyncPage.xaml:373` 정적 `Border Background` 리터럴 — ThemeResource 아님, 라이트/다크 동일 `#1d3149`). **Phase 57**: "전체 비교" 버튼의 평범한 `variant="outline"` 크롬이 새 토큰 `--ops-warning`(`OpsWarningBrush` — 라이트 `#d97706`/다크 `#f59e0b`)으로 보더+텍스트만 배선됐다(`Background` 는 그대로 outline) — `OperatingHoursSyncPage.xaml:623-635`, 바로 옆 Compare-one 버튼(`:612-622`)은 `OpsWarningBrush` 바인딩이 없어 건드리지 않았다. **Phase 60**: Send-one/Send-all 버튼의 `Background` 가 각각 새 토큰 `--ops-device-send-one-bg`(`#1d4f86`)/`--ops-device-send-all-bg`(`#3b82f6`)를 쓴다 — `OperatingHoursSyncPage.xaml:576`/`:590` 정적 리터럴, ThemeResource 아님, 라이트/다크 동일. Send-one 의 Phase 42/43 border+foreground 는 그대로 두고 fill 만 추가; Send-all 은 fill 과 함께 기존 `--ops-device-panel-border` BorderBrush 도 추가했다(`:591`) — 새 accent foreground 는 추가하지 않았다(WinUI 에 없음). **Phase 61**: Send-one/Send-all/Compare-one/Compare-all 버튼이 선두 `SegoeFluentIcon` E898/E8F1/E8AB/E8AB(13px, `OPS_PUSH_GLYPH`/`OPS_SEND_ALL_GLYPH`/`OPS_COMPARE_GLYPH`)을 쓴다 — `OperatingHoursSyncPage.xaml:580`/`:593`/`:617`/`:630`; Phase 57/60 크롬 클래스는 그대로 |
| 운영시간 — 비교 다이얼로그 | `UI/Views/OperatingHoursCompareDialog.xaml` | 수제 `Dialog` + 인라인 확장/축소(= `Accordion`, 전용 컴포넌트 없음) | `routes/operating-hours/CompareDialog.tsx` | `ops_compare_device/range` | Vitest | `TESTING` | chevron 글리프 비가시 리터럴 → `lucide-react`(`ChevronDown`/`ChevronRight`). **Phase 30**: 날짜 행 배경이 `lib/color.ts::opsDiffHighlight`(45/255 알파), 서버/장치 값 셀 텍스트가 `opsDiffDayTextBrush` 를 쓴다 — `DiffHighlight`/`DiffTextBrush` 패리티. **Phase 33**: 상태 칩이 `STATUS_CLASS`(알파 `/20` + 어두운 텍스트) 대신 `lib/color.ts::opsCompareStatusBrush` 인라인 `style` + `text-white` 를 쓴다 — `OpsCompareStatusToBrushConverter` 와 동일한 불투명 배경. **Phase 39**: 상단 요약 통계 그리드의 일치/불일치/응답없음 카운트 숫자가 `text-[#16a34a]`/`text-[#b45309]`/`text-[#b91c1c]` Tailwind 근사치 대신 같은 `opsCompareStatusBrush` 인라인 `style.color` 를 써서 XAML 요약 `Foreground` 리터럴(`#4ade80`/`#fbbf24`/`#ef4444`, Phase 33 칩과 동일 토큰)과 맞춘다 |
| 운영시간 — 한국어 하드코딩 추출 | `OperatingHoursSyncPage.xaml`, `OperatingHoursSyncViewModel.cs` 전반 | i18n | `i18n/*.json` | — | RTL | `TESTING` | 요일 라벨, 상태 문구, 버튼 라벨 전부. en/ko 키 집합 동일(59개 추가) |
| 운영시간 — 헤더 뒤로 버튼 | `OperatingHoursSyncPage.xaml:69-71` | — | — | — | — | `BLOCKED` | **현행에서 동작하지 않음**(핸들러 미연결). 버그 수정 여부 사용자 확인 필요 |
| 릴리즈 노트 창 | `UI/Views/ReleaseNotesWindow.xaml`, `ReleaseNotesViewModel.cs`, `Core/Utilities/ReleaseNotesCatalog.cs` | React 모달/라우트 | `routes/release-notes/`, `src/data/release-notes.ts` | `app_version` | `ReleaseNotesCatalogTests` → Vitest | `TESTING` | 카탈로그를 데이터 파일로 분리(버전/날짜/헤드라인/항목 14종 전부 이식). 글리프 16종 → `lucide-react` 키 매핑. **R9**: 별도 webview 대신 기존 셸 안 `/release-notes` 라우트. "최신==앱버전" 검사는 3자리 semver ↔ 4자리 카탈로그 버전 접두(`major.minor.patch`) 비교로 유지(`versionsMatch`) |

---

## 7. 백그라운드 / 스케줄러 (Phase 10)

| 기능명 | 기존 구현 위치 | migration 대상 | Frontend | Backend | Test | 상태 | 비고 |
|---|---|---|---|---|---|---|---|
| 앱 시작 시퀀스 7단계 | `App.xaml.cs:27-63` | Tauri `setup` + 프런트 부트 | `App.tsx`, `shell/useBackendServices.ts` | `lib.rs` setup + `background.rs` | `tests/service_supervisor.rs` (9건) + Vitest 5건 | `TESTING` | Phase 10. 순서 유지: 설정 로드 → SNTP(즉시+1h) → API 키 프롬프트(9i) → `backend_tasks_set_allowed(true)` → 2개 태스크(SSE · 대시보드 동기화). **§10-10 가드는 Rust 쪽**(`backend_tasks_allowed(boot_gate, config)`) — 프런트 게이트만으로는 기동 불가 |
| 앱 종료 정리 | `MainWindow.xaml.cs:358-371` | `WindowEvent::CloseRequested` + `RunEvent::ExitRequested` | — | `lib.rs` → `background::stop_backend_services` | `tests/service_supervisor.rs` 정지 4건 | `TESTING` | Phase 10. 토큰 1개로 2개 전부 정지 — WinUI 가 빠뜨린 대시보드 동기화 루프까지. 두 이벤트가 모두 떠도 안전(idempotent) |
| SNTP 주기 동기화 (1시간) | `App.xaml.cs:33`, `NetworkTimeService.Start` | Rust 태스크 | `time://sync-status` emit | `background::run_network_time_loop` | 없음 (앱 크레이트 — 아래 verification 참고) | `TESTING` | Phase 10. `tokio::time::interval(1h)` 의 첫 tick 이 즉시 → "즉시 1회 + 1시간". `synchronize` 는 블로킹이라 `spawn_blocking`. **API 키와 무관**하므로 게이트 없이 `setup` 에서 기동 |
| 백엔드 대시보드 동기화 (5초) | `Infrastructure/BackendDashboardSyncService.cs` | Rust 태스크 | — | `acc-backend::dashboard_sync` | `tests/dashboard_sync.rs` (8건, `BackendDashboardSyncServiceTests` 5건 이식 + 3건 추가) | `TESTING` | Phase 10. 루프 이식 완료 — `DeviceRoster`(=`ReplaceDevices`) 를 매 pass 스냅샷해 `POST .../logs` 만 보낸다(ping 안 함). 하한은 Phase 7 의 `effective_sync_interval_seconds`. 명부는 `device_scan` 이 채운다(`ReplaceDashboardDevices` 대응) — 상태 폴링 루프는 여전히 미구현이라 스캔 전에는 빈 상태 |
| SSE 구독 + 재연결 (5초) | `Infrastructure/BackendPowerSseService.cs` | Rust 태스크 (objectId 별) | — | `acc-backend::sse` + `background::SerialPowerSink` | `tests/power_sse.rs` + `tests/service_supervisor.rs` | `TESTING` | Phase 10. 루프는 Phase 7 에서 끝나 있었고, 이번에 시작/종료 시퀀스에 붙였다. `PowerCommandSink` 구현체가 `acc-xbee` 로 `POWER_CTRL` 을 보낸다 — **릴레이 해제 가드는 걸지 않는다**(§10-4 는 로컬 릴레이 UI 용, WinUI 도 SSE 경로에서는 `SendBinaryCommandAsync` 직행) |
| 운영시간 자동 동기화 (매시 정각) | `Infrastructure/OperatingHoursAutoSyncService.cs` | **제거 (이식 안 함)** | — | 삭제됨 (`acc-backend::ops_autosync`, `background.rs` 어댑터 2개, 스캔 범위 변경 시 재시작) | 삭제됨. 회귀 방지: `acc-backend/tests/no_auto_operating_hours_send.rs` | `DONE` | **의도적 비패리티.** WinUI 는 시작 직후 1회 + 매시 정각에 서버 스케줄을 스캔 범위 전체 장치에 SET_OPERATE_TIME 으로 썼다. 무인 쓰기는 현장에서 설정한 스케줄을 덮어쓸 수 있어 없앴다 — 운영시간은 운영시간 화면의 "이 장치에 보내기"/"전체 전송"을 눌렀을 때만 장치에 간다. SNTP 1시간 주기(`run_network_time_loop`)는 별개 작업이라 그대로. Phase 10 이식 기록은 아래 verification 절에 역사로 남겨 둔다 |
| 장치 상태 폴링 | `DashboardViewModel.cs:207-245` | Rust 태스크 | store 갱신(`useDeviceStatusEvents`) | `acc-xbee::status_poll` | `tests/status_poll.rs` (6건) | `TESTING` | Phase 15. `PingIntervalSeconds` 는 매 틱 live-read(C# 과 동일, 스냅샷 아님). 토글 OFF 는 루프가 다음 틱에서 스스로 정지(`LoopSupervisor::is_running` 이 자연 종료까지 반영하도록 수정) — 다시 켜려면 재스캔 필요, WinUI 의 `EnsureStatusPolling` 호출부가 `ReplaceDashboardDevices` 뿐인 것과 동일한 제약 |
| 모터 상태 폴링 | `DeviceDetailViewModel.cs:276-286` | Rust 태스크 | store 갱신(`useMotorPolling`) | `acc-xbee::motor_poll` | `tests/motor_poll.rs` (6건) | `TESTING` | Phase 15. 화면/탭 진입·이탈 = `device_motor_polling_ensure`/`_stop` 호출(React effect cleanup). 병합 대상(`device.Motors` 등가)은 Rust 가 들고 있지 않고 매 `ensure` 호출마다 프런트의 현재 모터 스냅샷으로 새로 시딩 — 그 외엔 상태 없음 |
| 트래픽 인디케이터 감쇠 (16ms×2) | `MainWindow.xaml.cs:67-76` | **제거** | CSS 트랜지션 | — | — | `TESTING` | **이미 Phase 9a 에서 구현 완료** — §5 "시리얼/서버 트래픽 인디케이터" 행과 동일 구현(`shell/RailIndicators.tsx` + `stores/trafficStore.ts`, 300ms 활동창 타임아웃 + `transition-colors`). Phase 14a 는 이 행의 상태만 정정했다(재구현 없음). **다만 전용 테스트가 없다** — `trafficStore.ts`/`RailIndicators.tsx` 를 직접 겨누는 Vitest 파일이 아직 없어 `DONE` 이 아니라 `TESTING` 으로 둔다 |
| 시리얼 모니터 flush (75ms) | `SerialMonitorViewModel.cs:174-177` | Rust emit 배칭 + 프런트 타이머 | `stores/serialMonitorStore.ts` | `acc-core::traffic` + `commands/diagnostics.rs` | `serialMonitorStore.test.ts` (배칭 7건) | `DONE` | Phase 9c. **R5 완화.** Rust `run_flush_loop` 가 `tokio::time::interval(75ms)` 로 탭을 drain 해 배치 1건씩 emit 하고, 프런트가 다시 75ms/500건으로 store 에 넣는다. 일시정지 중에는 프런트 큐에 쌓이고(상한 2,000, 오래된 것부터 버림) 재개 시 즉시 flush. 실측 성능 테스트는 실제 트래픽 소스가 붙은 뒤로 이연 |
| 1초 티커 3종 (배지/현재시각/릴레이) | `DashboardViewModel.cs:72-78`, `SettingsViewModel.cs:205-219`, `DeviceDetailViewModel.cs:793-809` | 프런트 `setInterval` | `routes/dashboard/TimeSyncBadge.tsx`, `routes/settings/TimeSyncCard.tsx`, `routes/device-detail/PowerTab/PowerTab.tsx` | — | Vitest | `TESTING` | **이미 Phase 9b/9f/9g 에서 구현 완료** — Phase 14a 는 상태만 정정했다(재구현 없음). 셋 다 언마운트 시 `clearInterval` 하는 `useEffect` 클린업이 있다. 테스트 깊이는 다르다: `TimeSyncCard.test.tsx`/`PowerTab.test.tsx` 는 `vi.useFakeTimers()` + `advanceTimersByTime` + `unmount()` 로 틱·정리를 직접 검증하지만, `TimeSyncBadge.test.tsx` 는 최초 렌더 텍스트만 보고 1초 틱 자체는 검증하지 않는다 — 그래서 `DONE` 이 아니라 `TESTING` 이다 |
| 자동동기화 카운트다운 (60초) | `OperatingHoursSyncPage.xaml.cs:33-55`, `OperatingHoursSyncViewModel.cs:306-324`, `OperatingHoursSyncPage.xaml:25,39,88-106`(`AutoSyncBadge`) | **제거 (이식 안 함)** | 삭제됨 (`AutosyncCountdownBadge.tsx`, `OperatingHours_AutosyncCountdown`, `--ops-autosync-badge-bg`) | 삭제됨 (`ops://autosync-countdown` emit, `AutosyncCountdownPayload`) | 삭제됨. 회귀 방지: Vitest `test/no-auto-operating-hours-send.test.ts`, `OperatingHoursPage.test.tsx` | `DONE` | 위 행(자동 동기화)과 함께 제거. 배지는 "곧 자동으로 장치에 보낸다"는 예고였으므로 보내는 쪽이 없어지면 거짓 안내가 된다. Phase 14a/14b/56/61 기록은 역사로 남겨 둔다 |

---

## 8. 로깅 / 진단 (Phase 11)

| 기능명 | 기존 구현 위치 | migration 대상 | Frontend | Backend | Test | 상태 | 비고 |
|---|---|---|---|---|---|---|---|
| 파일 로깅 | **없음** | `tracing` + `tracing-appender` | console 만 | `src/logging.rs` + `lib.rs` setup | 수동 + `acc-xbee/tests/logging.rs` 1건 | `TESTING` | Phase 11. 일자 롤링(`acc.<날짜>.log`, 14일) + `ACC_LOG` EnvFilter. 앱 크레이트 전체 빌드는 호스트 제약으로 미검증 — 아래 Phase 11 verification 참고 |
| 전송 계층 로그 회수 | `XBeeService.OnLog/OnError` 등 — **구독자 없음** | `tracing::{debug,warn,error}` | — | `acc-xbee` (`service.rs`/`port.rs`; `acc-link` 는 순수 데이터 유지) | `acc-xbee/tests/logging.rs` (CRC→로그파일) | `TESTING` | Phase 11. CRC 실패/NACK 초과/세션 타임아웃/파싱·포트 오류를 `tracing` 으로 회수. 라이브 하드웨어 로그는 시리얼 오케스트레이션 이후 |
| 시리얼 트래픽 탭 (10,000) | `Infrastructure/SerialTrafficTap.cs` | `acc-core` 링버퍼 | `stores/serialMonitorStore.ts` | `traffic.rs` | `tests/traffic_tap.rs` (12건) + `crates/acc-xbee/tests/serial_service.rs` 탭 이음매 6건(Phase 23; 22→28) | `DONE` | Phase 9c. TX/RX 카운터 별도, `clear` 는 카운터를 남기고 `clear_counts` 는 엔트리를 남긴다(C# 과 동일). `EntryRecorded` → `drain_pending(limit)`. **Phase 23 에서 탭 이음매가 생겼다** — `acc-xbee::SerialService` 가 `Option<Arc<TrafficTap>>` 를 들고 `RecordTxBytes`/`RecordRxBytes` 호출 지점을 그대로 포팅했고(`commands/device.rs::build_service` 가 `AppState.traffic.serial` 을 꽂아준다), `traffic_record` 커맨드와 데모 생성기는 여전히 공존한다(수동 주입/데모용으로 유지, 제거 대상 아님) |
| COM Raw 탭 (10,000, 기본 OFF) | `Infrastructure/ComRawTrafficTap.cs` | `acc-core` 링버퍼 | 동일 | `traffic.rs` | 동일 + `crates/acc-xbee/tests/transport.rs` 탭 이음매 4건 + `tests/service.rs` 1건(Phase 24) | `DONE` | Phase 9c. 같은 `TrafficTap` 타입의 capture 게이트 OFF 인스턴스 — C# 두 클래스의 차이는 전부 필드였다. 빈 바이트 프레임은 **양쪽 모두** 버린다(C# 은 Serial 쪽만 빈 줄을 기록했다). **Phase 24 에서 탭 이음매가 생겼다** — `acc-xbee::XBeeTransport` 가 `Option<Arc<TrafficTap>>` 를 들고 `SerialLink::write_frame` 직전(TX) / `SerialLink::read_chunk` 직후(RX) 의 이스케이프된 API Mode 2 원시 바이트를 기록한다(`XBeeService::with_comraw_tap` → `SerialService::with_comraw_tap` → `commands/device.rs::build_service` 실장치 분기가 `AppState.traffic.comraw` 를 꽂아준다). Phase 23 의 `SerialTrafficTap`(디코딩된 프로토콜 패킷)과는 별개 지점 |
| 백엔드 트래픽 탭 (100) | `Infrastructure/BackendTrafficTap.cs`, `Core/Utilities/BackendTrafficState.cs` | `acc-backend` | `backendStore` | `traffic.rs` | `tests/traffic_tap.rs`, `tests/traffic_state.rs` | `DONE` | Phase 7. `acc-core` 가 아니라 `acc-backend` 에 둠(기록하는 쪽이 전부 Phase 7 클라이언트). 링 100개 / 활동창 300ms / 온라인창 5분 / `clear_counts` 는 로그 유지. `TrafficChanged` 이벤트는 `change_count` 카운터로 대체 — 프런트 푸시는 Phase 9 |
| 로그 내보내기 (파일/클립보드) | `SerialMonitorViewModel.cs:540-651`, `ServerMonitorPage.xaml.cs:65-86` | Tauri 플러그인 | `routes/serial-monitor/export.ts` | `traffic_export_log` | `serialTraffic.test.ts` (포맷 6건) | `DONE` | Phase 9c — 시리얼 모니터 쪽만. 포맷 유지: `>[HH:mm:ss.fff]line`. **패킷 탭만 1줄 축소** — C# 은 패킷마다 `key=value` 상세 블록을 썼지만 그 블록은 선택 행 단위로 가져오므로, 행 요약 + 디코더 1줄 요약 + raw hex 를 쓴다. 서버 TSV 는 서버 모니터 단계 |
| 전역 panic / 에러 수집 | 없음 | panic hook + ErrorBoundary + window 훅 | `shell/useGlobalErrorHooks.ts`(`App.tsx` 에서 설치) | `src/panic_hook.rs` + `lib.rs::run()` | Vitest 5건(`shell/useGlobalErrorHooks.test.tsx`) + Rust `#[cfg(test)]` 1건(미실행) | `TESTING` | Phase 21 + **Phase 22**. **Rust 절반(Phase 21)**: `panic_hook::install()` 이 `std::panic::set_hook` 으로 패닉 payload + 위치 + (`RUST_BACKTRACE` 일 때만) 백트레이스를 stderr 와 `tracing::error!(target: "panic", ..)` 양쪽에 기록한다. 이전 hook 체이닝은 안 함(이 hook 이 유일하게, 가장 먼저 설치되는 hook 이라 체인할 대상이 없음). **프런트 절반(Phase 22)**: `shell/useGlobalErrorHooks.ts` 가 `window` 의 `error`/`unhandledrejection` 을 잡아 `console.error` 로 기록하고 `useToastStore` 로 토스트를 띄운다 — 더 이상 이연이 아니다. §5 "전역 에러 안전망" 행과 동일 사유(앱 크레이트 전체 컴파일 이 호스트 제약으로 미검증)로 `DONE` 이 아니라 `TESTING` |

---

## 9. 패키징 / 배포 / 업데이트 (Phase 12)

| 기능명 | 기존 구현 위치 | migration 대상 | Frontend | Backend | Test | 상태 | 비고 |
|---|---|---|---|---|---|---|---|
| 패키징 | MSIX (`Package.appxmanifest`, `EnableMsixTooling`) | NSIS + MSI | — | `tauri.conf.json` `bundle` | `src/test/release-config.test.ts` | `TESTING` | Phase 12. `targets: ["nsis","msi"]`(`"all"` 대체), `createUpdaterArtifacts: true`, `publisher`/`shortDescription` 는 레거시 manifest 승계, `nsis.installMode: "currentUser"` + 한국어/영어. **실제 번들 빌드는 이 Linux 호스트에서 불가** — Windows 필요 |
| 코드 서명 | `PackageCertificateThumbprint=B0D3…6ADB`, SHA256 타임스탬프 | Tauri 번들러 `certificateThumbprint` | — | `tauri.conf.json` | `src/test/release-config.test.ts` | `TESTING` | Phase 12. 레거시 thumbprint 그대로 + `digestAlgorithm: "sha256"`. 인증서가 이 호스트에 없으므로 `signtool` 서명/검증은 이연. 자체 서명 `.cer` 신뢰 절차는 NSIS/MSI 에서 **설치 차단이 아니라 SmartScreen 경고** 수준으로 완화 — `docs/release-process.md` §2.1 |
| 버전 단일 출처 | `Package.appxmanifest` `Version=1.1.17.1` | `tauri.conf.json` `version` | `getAppVersion()` | `package_info().version` | `src/test/release-config.test.ts`, `src/data/release-notes.test.ts` | `DONE` | Phase 12. `1.1.17.1` → **3자리 semver `1.1.17`** 로 승계(4번째 자리 신설 안 함). `package.json` ↔ `tauri.conf.json` 일치를 테스트가 강제. 카탈로그는 4자리 표기 유지 + `versionsMatch()` 가 3자리 접두사로 연결. 매핑은 `docs/release-process.md` §1 |
| 자동 업데이트 | **없음** (`GenerateAppInstallerFile=false`, `HoursBetweenUpdateChecks=0`) | `tauri-plugin-updater` | `ipc/updater.ts`, `UpdateCheckButton` | `plugins.updater` + `capabilities/default.json` | `UpdateCheckButton.test.tsx`, `release-config.test.ts` | `IMPLEMENTING` | Phase 12. **신규 기능.** 플러그인 설정 + 권한(`updater:default`) + 수동 확인 UI 까지 배선. `pubkey` 는 **빈 문자열(자리표시자)**, `endpoints` 는 `https://releases.invalid/...`(RFC 2606 예약 TLD — resolve 안 됨) → minisign 키쌍과 배포 호스트가 정해질 때까지 **실제로 동작하지 않는다**. 주기적 자동 확인·진행률 UI 도 아직 없음 |
| 배포 절차 문서 | `배포 게시 하기.png`, `Properties/PublishProfiles/FolderProfile.pubxml` (ARM64) | `docs/release-process.md` (신규) | — | — | — | `DONE` | Phase 12. 버전 올리기 → 릴리즈 노트 → Windows 빌드/서명 → 서명 검증 → `latest.json` 발행 → 설치·업데이트 왕복 체크리스트. 코드 서명 ↔ minisign 분리, 비밀값 보관 위치, Linux 호스트 이연 항목 명시. **ARM64 vs x64 는 결정하지 않고 둘 다 optional 로 문서화**(§11 BLOCKED #13) |
| 앱 재시작 | `AppInstance.Restart` | `tauri-plugin-process` `relaunch()` | `ipc/updater.ts` `relaunchApp()` | `capabilities/default.json` `process:allow-restart` | 수동 | `TESTING` | Phase 12. 업데이트 적용 경로(`installUpdate()`)가 `downloadAndInstall()` 후 `relaunch()` 를 부른다. **테마용 재시작은 되살리지 않았다**(§5.2 에서 요구 제거). 실제 재시작 확인은 번들 빌드 필요 |
| 아이콘 / 로고 자산 | `Assets/*.png` 5종 | Tauri 아이콘 세트 | — | `src-tauri/icons/` | `src/test/release-config.test.ts` | `TESTING` | Phase 12. `app/app-icon.png`(1024×1024) 소스 + `pnpm tauri icon` 로 전 세트 생성 — **Phase 4 이후 깨져 있던 `icons/icon.icns` / `128x128@2x.png` 참조가 해소**됐고 `icon.ico` 도 1종→6종 크기 내장으로 교체. `bundle.icon` 5개 경로 존재를 테스트가 검사. 레거시 `Assets/*.png` 는 전부 **단색 평면 자리표시자**(`#0078D7`, 최대 150×150)여서 가져올 원본이 없었다 → 실제 로고 교체는 TODO (`docs/release-process.md` §9) |

- **1.1.20 (2026-11-10)**: 버전 1.1.20 + 릴리즈 노트. `v1.1.20-rc.1` 태그로 서명 파이프라인(canary) 첫 dry run 예정 — 실제 실행 결과는 아직 없음.

---

## 10. 전환 / 검증 (Phase 13)

| 기능명 | 기존 구현 위치 | migration 대상 | Frontend | Backend | Test | 상태 | 비고 |
|---|---|---|---|---|---|---|---|
| 안전 로직 회귀 스위트 | `architecture.md §10` 15개 항목 | 기존 스위트에 매핑 + 결손 보강 | Vitest | `cargo test` | `docs/parity-checklist.md` §1 의 매핑표 | `TESTING` | Phase 13. 15개 항목 → 테스트 경로 1:1 매핑 완료. **`COVERED` 12 / `PARTIAL` 1(#9) / `GAP` 2(#5, #7)**. 전용 스위트를 새로 만들지 않고 기존 스위트(`firmware_file_safety`, `relay_unlock_guard`, `gate`, `serial_service`, `operating_hours_protocol`, `operating_hours_cache`, `service_supervisor`, `backend_settings_source`, `virtual_device_manager_*`, `traffic_tap` + Vitest 스토어/컴포넌트)에 매핑하고 결손 3건만 보강(신규 5건). 실패 시 릴리즈 차단 게이트로 사용. **`DONE` 아님** — §4 의 두 갭이 남아 있다 |
| 프로토콜 골든 캡처 비교 | 현행 앱 시리얼 모니터 로그 | `tests/golden/*.txt` | — | `cargo test` | 자체 | `NOT_STARTED` | 실장치 COM 캡처가 필요해 이 호스트에서 **불가**. 캡처·배치·대조 절차는 `docs/parity-checklist.md` §3 D1 에 적었다. 기대 바이트를 추정으로 만들지 않는다 |
| 화면별 패리티 체크리스트 | 이 문서 §6 | `docs/parity-checklist.md` (신규) | — | — | 육안 + 테스트 경로 | `TESTING` | Phase 13. 7개 영역(대시보드/장치 상세/설정/백엔드/시리얼 모니터/운영시간·릴리즈노트/셸·배경·패키징) 작성. 각 행에 WinUI 참조 · Tauri 위치 · 검증 방법 · 합격 기준 · 상태. **UI 픽셀/디자인 비교는 명시적 비범위** |
| 설정 이관 실기 검증 | — | — | — | `acc-core/migrate.rs` | 실기 | `NOT_STARTED` | **R4.** 현행 설정이 있는 PC 에서 확인 — `parity-checklist.md` §3 D4 |
| 현장 파일럿 | — | — | — | — | 2주 무사고 | `NOT_STARTED` | 전제조건(`parity-checklist.md` §5.1) 5개 중 1개만 충족 — 착수 불가 |
| `legacy-winui/` 동결 | — | `legacy-winui/README.md` | — | — | — | `NOT_STARTED` | 전환 완료 후. 파일럿 미완이라 **선언하지 않았고, 트리도 건드리지 않았다** |
| 전환 / 롤백 절차 | — | `docs/parity-checklist.md` §5 | — | — | — | `TESTING` | Phase 13. 전환 전제조건 5개 · "기본 앱은 WinUI" 병행 운영 방침 · Tauri 롤백 7단계 · 되돌릴 수 없어지는 지점. 장치에 남는 영구 변화는 운영시간/릴레이 2종뿐이고 둘 다 WinUI 로 복구 가능 |

---

## 11. 결정 대기 항목 (`BLOCKED`)

사용자 판단이 필요한 항목이다. 마이그레이션 진행 자체를 막지는 않지만,
해당 기능을 이식할 시점에는 결정이 필요하다.

| # | 항목 | 현행 상태 | 선택지 |
|---|---|---|---|
| 1 | 대시보드 Play/Stop 버튼 | ~~`// TODO: connect play/stop command` — 클릭해도 아무 일 없음~~ → **Phase 68 에서 (b) 구현**: standing ask(logic/feature parity)가 호스트 가능한 갭을 implement 쪽으로 명시 선택, `deviceStore.playMotion`/`stopMotion` → `device_motion_ctrl` → `applyDeviceStatus` | (a) 미구현 그대로 이식 (b) 구현 **[Phase 68 에서 선택]** |
| 2 | 장치 상세 터미널/로그 탭 | `Visibility="Collapsed"` 자리표시자 | (a) 이식하지 않음 **[기본]** (b) 이식 후 숨김 유지 |
| 3 | 전원 탭 계측 4칸(전압/전류/전력/사이클) | `—` 하드코딩 | (a) 자리표시자 그대로 **[기본]** (b) 백엔드 `power_consumption` 연동 |
| 4 | 운영시간 헤더 뒤로 버튼 | Click 핸들러 미연결 — **동작하지 않음** | (a) 동작하게 수정 (b) 현행 유지 |
| 5 | XBee 전용 연결 UI 표면 | VM 에만 존재, XAML 바인딩 없음 | (a) 이식 제외 **[기본]** (b) UI 노출 |
| 6 | `SerialPortDeviceInfoProvider` (레지스트리 장치명) | 구현·테스트 있으나 호출되지 않음 | (a) `serialport` USB 메타데이터로 **기능 부활** (b) 제외 |
| 7 | 시리얼 모니터 별도 창 | 별도 `Window` | (a) 단일 창 라우트 통합 **[기본, R9]** (b) `WebviewWindow` 유지 |
| 8 | 시리얼 모니터 상태바 "연결됨" | 실제 상태와 무관한 하드코딩 | (a) 실제 연결 상태 반영 (b) 현행 유지 |
| 9 | 스캔 취소 기능 | 없음 | (a) 추가 (b) 현행 유지 **[기본]** |
| 10 | 등록 위저드 부분 실패 롤백 | 롤백 없음 | (a) 현행 유지 + 경고 문구 **[기본]** (b) 롤백 구현 |
| 11 | 설정/API키 저장 실패 알림 | ~~무음 `catch {}`~~ → **Phase 14a/18 에서 (a)**: `settingsPatch` 및 형제 뮤테이션이 `invokeWithToast` | (a) 토스트 알림 추가 **[적용됨]** (b) 현행 유지 |
| 12 | API 키 평문 프런트 노출 | `BackendSettingsViewModel.BackendApiKey` 가 화면 바인딩 | (a) 존재 여부만 노출 **[기본, 권장]** (b) 현행 유지 |
| 13 | ARM64 지원 | 퍼블리시 프로필이 ARM64 | (a) x64 + ARM64 둘 다 (b) x64 만 |
| 14 | 미사용 레거시 파일 | `NdjsonLineFramer`, `FileContent`, `SerialMessage`, `IXBeeTransport` | (a) 이식 제외(파일은 `legacy-winui/` 에 보존) **[기본]** (b) 삭제 |
| 15 | `Verification/` 프로젝트 | `.sln` 미포함, 소스 복제본 보유 | (a) `legacy-winui/` 로 함께 이동 후 방치 **[기본]** (b) 정리 |

## Orchestrator verification (2026-10-01 KST)

- Frontend on Linux host: `pnpm typecheck` / `pnpm lint` / `pnpm test` **PASS** (smoke test 1).
- Rust pure crates: `cargo check -p acc-protocol -p acc-link` **PASS** (rustc 1.98.1 via rustup).
- Full `cargo check` for Tauri app binary **BLOCKED** on this Linux host (missing `pkg-config`, glib/webkit, openssl-dev). Windows CI / Windows host required for `tauri build` NSIS.
- Icons placeholder PNGs/ICO added under `app/src-tauri/icons/`.

## Phase 5a verification (acc-protocol)

- Port written and MSTest expectations translated; protocol rows above promoted to `DONE` after
  orchestrator verification (2026-10-01 KST).
- `cargo test -p acc-protocol` → **PASS** (120 tests across 10 files).
- `cargo clippy -p acc-protocol -- -D warnings` → **PASS**.
- `acc-protocol` depends on `thiserror = "2"` (2.0.21 already in `Cargo.lock`). `rstest`/`insta`
  deliberately avoided so offline lock resolution stays intact.

## Phase 5b verification (acc-link)

- Orchestrator re-verified 2026-10-01 KST: `cargo test -p acc-link` **61 PASS**, `clippy -D warnings` **PASS**. Rows promoted to `DONE`.

- Port written against `Core/Link/{Crc16,FragmentProtocol,FragmentTransmitter,FragmentReceiver,SessionManager}.cs`;
  link rows above promoted to `TESTING` pending orchestrator review (2026-10-01 KST).
- `cargo test -p acc-link` → **PASS** (61 tests across 5 files: `crc16` 4, `fragment_frames` 10,
  `session` 12, `transmitter` 13, `receiver` 14, `loopback` 8).
- `cargo clippy -p acc-link --all-targets -- -D warnings` → **PASS**.
- The MSTest suite has **no** Fragment/CRC/Session coverage at all, so every test here is new:
  standard CCITT-FALSE check values, golden frame bytes cross-checked against an independent
  reference implementation of the C# algorithm, and loopback runs covering loss, on-air bit flips,
  duplicates, both NACK paths (last-fragment hole and cleanup tick) and both session timeouts.
- `acc-link` depends only on `thiserror = "2"` (already in `Cargo.lock`); no new lock entries.
- Deliberate deviations and preserved C# quirks are listed in
  `app/src-tauri/crates/acc-link/README.md`.
- Deferred to Phase 6 (`acc-xbee`): driving the fragment pacing and the cleanup tick, routing
  `RxEvent`s between the two halves, the `SESSION_TIMEOUT_MS` send wait, duplicate-message
  suppression after `CompleteMessage`, and clamping the wire `total_len` before reassembly.

## Phase 5c verification

- Orchestrator re-verified 2026-10-01 KST: `cargo test -p acc-core` **43 PASS**, `clippy -D warnings` **PASS**. Promoted related rows to `DONE`. (acc-core: 가상 장치 + Device + PONG 투영)

- Port written against `Core/Models/{Device,FirmwareStatusProjection}.cs` 와
  `Infrastructure/VirtualDeviceManager.cs`; 위 3개 행은 orchestrator 검토 대기로 `TESTING`
  (2026-10-01 KST).
- `cargo test -p acc-core` → **PASS** (43 tests across 3 files: `virtual_device_manager_protocol`
  30, `firmware_status_projection` 8, `virtual_device_manager_operating_hours` 5).
- `cargo clippy -p acc-core --all-targets -- -D warnings` → **PASS**, `cargo fmt --check` → **PASS**.
- 이식한 MSTest 는 8건뿐이라(프로토콜 7 + 운영시간 1) 나머지는 신규다: GET_FILES 트리 순서/부모
  인덱스, GET_MOTORS 고정소수점 왕복, GET_MOTOR_STATE 홀짝 부분응답 + raw 랩어라운드, GET_FILE /
  SAVE_FILE / VERIFY_FILE 왕복과 오류 경로, 브로드캐스트·짧은 프레임 무응답, 미정의 cmd/action
  처리, 장치별 파일시스템·운영시간 분리.
- MSTest 클래스 중 `EvaluateSaveResponse_*` 3건과 `TryParsePongResponse_*` 2건은 각각
  `SaveFileResponseProjection` / `BinaryDeserializer` 테스트라 `acc-protocol` 스위트에 남겼다.
- 의존성은 기존 선언(`keyring` 3 / `chrono` 0.4 / `chrono-tz` 0.10)에 `acc-protocol` path dep 만
  추가 — `Cargo.lock` 신규 항목 없음. 오류 타입이 필요한 경로가 없어 `thiserror` 는 도입하지 않았다
  (`process_binary_command` 는 `Option<Vec<u8>>`, 장치 오류는 와이어 오류 프레임으로 표현).
- 보존한 .NET 동작과 의도적 차이는 `app/src-tauri/crates/acc-core/README.md` 에 정리.
- `acc-core` 잔여 이연 항목(Phase 8 이후): 설정 모델 + JSON 영속 / 설정 경로 제공자 / 설정 이관 /
  API 키 보안 저장(`keyring`) / IANA 타임존 카탈로그 / SNTP / 운영시간 캐시 + 자동 동기화 /
  트래픽 탭 3종. 이번 작업에 필요하지 않아 스텁도 만들지 않았다.

## Phase 6a verification

- Orchestrator re-verified 2026-10-01 KST: `cargo test -p acc-xbee` **59 PASS**, `clippy -D warnings` **PASS**. Related rows → `DONE`.

- Port written against `Core/Transport/{ApiFrameBuilder,ApiFrameParser,ApiFrameTypes,XBeeDevice,SerialPortWrapper}.cs`,
  `Infrastructure/DeviceCommandGate.cs`, `Infrastructure/SerialService.cs:120-201`; 위 5개 행은
  orchestrator 검토 대기로 `TESTING` (2026-10-01 KST).
- `cargo test -p acc-xbee` → **PASS** (59 tests across 8 files: `mode2_escaping` 7,
  `frame_builder` 7, `frame_parser` 14, `device` 7, `transport` 7, `gate` 4, `correlation` 9,
  `link_roundtrip` 4).
- `cargo clippy -p acc-xbee --all-targets -- -D warnings` → **PASS**, `cargo fmt --check` → **PASS**.
- MSTest 에는 ApiFrame / XBee / Gate / Serial 상관 테스트가 **전무**해서 59건 전부 신규다. API Mode 2
  는 Digi XBee S2C 사용자 가이드의 예제 프레임(`7E 00 02 23 11 CB` → `7E 00 02 23 7D 31 CB`)으로
  우리 포트와 무관하게 교차 검증했고, 나머지 골든 프레임은 C# 알고리즘의 독립 재구현으로 대조했다.
- `tests/link_roundtrip.rs` 는 `acc-link` 프래그먼트를 TX Request → 이스케이프 → 0x90 RX Packet →
  재조립까지 통과시킨다(전 바이트 값 1,000B 메시지, 전부 `0x7E` 인 200B 메시지, 빈 메시지 포함).
  헤더 길이 필드나 CRC 가 `0x11`/`0x13` 에 걸리는 경우를 바이트 비교가 아니라 **메시지 유실**로
  잡아내는 테스트다.
- 의존성: `serialport` 4(기존 선언)에 `default-features = false` 를 추가했고 — Linux `libudev` 가
  `pkg-config` 와 헤더를 요구해 샌드박스에서 빌드가 깨졌다 — `acc-link` / `acc-protocol` path dep,
  이미 lock 에 있던 `thiserror` 2 / `tokio` 1(`sync`) 를 추가했다. `Cargo.lock` 신규 항목 없음
  (`libudev`, `libudev-sys` 2개 항목이 오히려 제거됨).
- 스캐폴드 `add()` 플레이스홀더 제거.
- 보존한 C# quirk 와 의도적 차이는 `app/src-tauri/crates/acc-xbee/README.md` 에 정리.
- Phase 6a 이연 항목: (1) 실장치 COM 스모크 — `SerialPortLink` 만 미검증 타입, (2) `XBeeService`
  이식(`RxEvent` 라우팅 / `SendPlan` 페이싱 / `cleanup_expired_sessions` 틱 / DONE 대기),
  (3) `SerialService` 나머지(가상모드 분기 / `PingDeviceAsync` / 운영시간 호출), (4) 트래픽 탭
  (`IComRawTrafficTap`) 과 `tracing` 전송 계층 로그, (5) 시리얼 모니터 UI 연결.

## Phase 6b verification

- Orchestrator re-verified 2026-10-01 KST: `cargo test -p acc-xbee` **89 PASS**, `acc-link` **61 PASS**, `clippy -D warnings` **PASS**.

- Port written against `Infrastructure/XBeeService.cs` 와 `Infrastructure/SerialService.cs`
  (전체); 위 2개 신규 행은 orchestrator 검토 대기로 `TESTING` (2026-10-01 KST).
- `cargo test -p acc-xbee` → **PASS** (89 tests across 10 files: 기존 59건 + `service` 13,
  `serial_service` 17). `cargo test -p acc-link` → **PASS** (61건, 변경 없음).
- `cargo clippy -p acc-xbee --all-targets -- -D warnings` → **PASS**,
  `cargo clippy -p acc-link --all-targets -- -D warnings` → **PASS**.
  `rustfmt --check` 는 `acc-xbee` 전 파일 PASS. 단 워크스페이스 전체 `cargo fmt --check` 는
  **`acc-protocol` 3개 파일(`deserializer.rs` / `error_text.rs` / `serializer.rs`)에서 기존 drift
  로 실패**한다. 같은 이유로 `cargo clippy -p acc-protocol --all-targets -- -D warnings` 도
  `tests/firmware_file_truncation.rs:89` 의 `assertions_on_constants` 로 실패한다. 둘 다 이번
  작업과 무관한 선행 상태(툴체인 버전 차이)이고 수술적 변경 원칙상 손대지 않았다 — 별도 정리 필요.
- MSTest 에는 `XBeeService` / `SerialService` 테스트가 **전무**해서 30건 전부 신규다.
- 신규 모듈 3개:
  - `clock.rs` — `Clock` 트레이트(`now_ms` + `sleep_ms`) + `SystemClock`. `acc-link` 가 인자로
    받던 `Millis` 와 C# `Task.Delay`/`Thread.Sleep` 을 한 이음매로 묶어, 30초 세션 타임아웃도
    실제 슬립 없이 테스트된다.
  - `service.rs` — `XBeeService`. C# 이벤트 구독 7개를 `pump()` 의 라우팅 한 곳으로 모았고,
    `send_message` 가 `SendPlan` 을 페이싱한 뒤 DONE 을 기다린다. 대기 중 도착한 이벤트는
    버리지 않고 큐에 넣어 다음 `pump()` 가 돌려준다(C# 은 별도 수신 스레드라 유실 없음).
  - `serial.rs` — `SerialService`. 가상/실장치 분기, `ping_device`, `scan_devices`,
    `build_request_packet`, `ok_payload`.
- `gate.rs` 에 `acquire()`(소유 permit) 1개 메서드만 추가했다. 임계구역이 `&mut self` 를 필요로
  해서 `run_exclusive` 의 클로저 형태로는 빌릴 수 없기 때문이며, 기존 `run_exclusive` 와 테스트
  4건은 그대로다.
- 테스트 하네스(`tests/support/mod.rs`): `ManualClock`(슬립/읽기 타임아웃에만 전진),
  `ScriptedLink`(예약 시각에 캔 데이터를 내주고 쓰기 시각을 기록 — 프래그먼트 페이싱을
  `[0,10,20,30]ms` 로 직접 검증), `PeerLink`(API 프레임 파싱 → Fragment 재조립 →
  `VirtualDeviceManager` → 응답 재프래그먼트 + NACK/DONE + AT `SH`/`SL` 응답). `PeerLink` 덕분에
  실장치 분기 테스트가 이스케이프·프래그먼트·상관을 **양방향 실제 경로**로 통과한다.
- 고정한 핵심 동작: `SendPlan` 프레임 간 지연, NACK 선택 재전송, 마지막 프래그먼트 뒤 구멍 즉시
  NACK, 활동 타임아웃 NACK(라운드 10회 후 세션 폐기), NACK 11라운드 시 즉시 false,
  10KiB 초과 거부, 호출자 예산 소진, **Fragment 활동 시 응답 타임아웃 연장**(통과/실패 대조군 2건),
  가상모드 `(Virtual)` 접미사와 20ms 지연, PONG→`Device` 투영, 손실 프래그먼트의 NACK 복구.
- 의존성: `acc-core` path dep 1개만 추가(`Cargo.lock` 신규 패키지 없음 — 의존 간선 1줄만 증가).
- 보존한 C# quirk 와 의도적 차이는 `app/src-tauri/crates/acc-xbee/README.md` 에 정리
  (`DispatcherQueue` 미이식, 동기 임계구역, `SerialConfig` 축소, `PingTimeSource` 주입,
  `DeviceCommandGate` 가 현재는 이중 안전장치라는 점까지).
- Phase 6b 이연 항목: (1) 실장치 COM 스모크 — `SerialPortLink` 는 여전히 유일한 미검증 타입,
  (2) 운영시간 2개 호출(`SetOperatingHoursAsync` / `GetOperatingHoursAsync`) — 결과 DTO 와
  타임존 오프셋이 Phase 8 `acc-core` 설정 작업에 묶여 있고, `send_binary_query` + `ok_payload`
  로 바로 올릴 수 있게 둘 다 공개해 뒀다, (3) 트래픽 탭 2종(`ISerialTrafficTap` /
  `IComRawTrafficTap`) 과 `tracing` 전송 계층 로그 — `SerialService` 에 아직 탭 이음매가 없다,
  (4) 시리얼 모니터 UI 연결과 상태 폴링 태스크(각각 별도 행), (5) `XBeeTransport` 의 TX Status /
  AT 타임아웃은 아직 `Instant` 기반이라 `Clock` 이음매 밖에 있다(실패한 `SH`/`SL` 읽기만 실제
  2초 소요, 서비스 경로는 영향 없음).

## Phase 7 verification

- Orchestrator re-verified 2026-10-01 KST: `cargo test -p acc-backend` **101 PASS**, `clippy -D warnings` **PASS**. Related rows → `DONE`.

- Port written against `Core/Backend/*.cs`, `Core/Utilities/BackendTrafficState.cs`,
  `Core/Models/BackendTrafficEntry.cs` 와
  `Infrastructure/Backend{HttpRequest,ServerCatalogClient,MonitoringService,ObjectIdResolver,PowerSseService,TrafficTap}.cs`
  (전체); 위 12개 행은 orchestrator 검토 대기로 `TESTING` (2026-10-01 KST).
- `cargo test -p acc-backend` → **PASS** (101 tests across 11 files: `dto_serialization` 11,
  `device_mapper` 6, `settings_comparison` 9, `server_snapshot` 2, `traffic_state` 9,
  `traffic_tap` 4, `object_id_resolver` 2, `http_request` 10, `catalog_client` 13,
  `monitoring_service` 6, `power_sse` 29).
- `cargo clippy -p acc-backend --all-targets -- -D warnings` → **PASS**,
  `cargo fmt -p acc-backend -- --check` → **PASS**.
- 회귀 확인: `acc-protocol` 120 / `acc-link` 61 / `acc-core` 43 / `acc-xbee` 89 건 모두 그대로
  PASS. `acc-protocol` 의 기존 `fmt`/`clippy` drift(Phase 6b 메모 참고)는 이번에도 손대지 않았다.
- MSTest 이식 대응:

  | MSTest | 이식 위치 | 비고 |
  |---|---|---|
  | `BackendDtoSerializationTests` (3건) | `tests/dto_serialization.rs` | 3건 전부 + 레거시 `store_id` 우선순위 / camelCase / `null` 유지 8건 추가 |
  | `BackendDeviceMapperTests` (3건) | `tests/device_mapper.rs` | `MotionState` 4행·`PowerStatus` 2행 유지. `""`/`"UNKNOWN"` 행은 enum 으로 대체 |
  | `BackendSettingsComparisonTests` (2건) | `tests/settings_comparison.rs` | 2건 전부 + 메시지 5종 전문 비교 |
  | `BackendTrafficStateTests` (7건) | `tests/traffic_state.rs` | 7건 전부 (`Uri` → path 인자) + 비2xx 실패 기록 / phase 기록 2건 추가 |
  | `BackendTrafficTapTests` (3건) | `tests/traffic_tap.rs` | 3건 전부. `changedCount` → `change_count()` |
  | `BackendObjectIdResolverTests` (2건) | `tests/object_id_resolver.rs` | 2건 전부 |
  | `BackendServerCatalogClientTests` (6건) | `tests/catalog_client.rs` | 6건 전부 + 나머지 5개 엔드포인트 경로/메서드 고정 |
  | `BackendMonitoringServiceTests` (4건) | `tests/monitoring_service.rs` | 4건 전부. WinUI DI(`SettingsService` 임시파일) 대신 `BackendConfig` |
  | `BackendPowerSseServiceTests` (5건) | `tests/power_sse.rs` | 5건 전부 + `data:` 파서 10건 / 이중 인코딩 리더 8건 신규 |

  이식하지 않은 백엔드 MSTest: `BackendSettingsViewModelTests`,
  `BackendRegistrationViewModelTests`, `BackendObjectMappingEditorViewModelTests`,
  `BackendApiKeyStartupPromptTests`, `BackendSettingsPageXamlTests`,
  `BackendSettingsNavigationTests`, `BackendServiceRegistrationTests` (전부 WinUI VM/DI →
  Phase 9 Vitest), `BackendSettingsSourceTests`, `BackendSettingsPathProviderTests` (→ Phase 8),
  `BackendDashboardSyncServiceTests` (→ Phase 10).
- 전송 계층 이음매: C# 은 `HttpClient` + `HttpMessageHandler` 를 주입받아 MSTest 가
  `RecordingHandler` 로 가로챈다. 포트는 `HttpTransport`(전체 본문) / `SseTransport`(청크 본문)
  2개 트레이트로 같은 이음매를 두어, `tests/` 전체가 **소켓 없이** 돈다. `ReqwestTransport` 만
  실제 네트워크를 쓰고 이 크레이트에서 유일하게 테스트가 없는 타입이다.
- 의존성: `Cargo.lock` 에 **신규 패키지 0개**. `reqwest` 를 `default-features = false` +
  `rustls-tls` 로 고정해 `default-tls` → `openssl-sys`(시스템 OpenSSL 헤더 필요) 체인을 끊었고,
  그 결과 `native-tls`/`openssl*`/`hyper-tls`/`tokio-native-tls`/`wasm-streams`/`vcpkg`/
  `foreign-types*` 10개 항목이 lock 에서 **제거**됐다. 나머지(`serde`, `serde_json`, `thiserror`,
  `tokio`, `tokio-util`, `url`, `chrono`)는 모두 기존 lock 버전 재사용.
- 보존한 C# quirk 와 의도적 차이는 `app/src-tauri/crates/acc-backend/README.md` 에 정리
  (인증 헤더 2종의 trim 규칙, base URL 결합, RFC 3986 이스케이프, `null` 직렬화, camelCase
  `BackendErrorData`, `store_id` 우선순위, 오류 상태 3종, SSE 이중 인코딩과 `power_action` 우선,
  재연결 로그 2종, 링 100개 — 그리고 `BackendConfig` 스냅샷 / 트래픽 탭 위치 / `PowerCommandSink`
  / `JoinSet` 소유 등 의도적 차이).
- Phase 7 이연 항목: (1) **실서버 스모크** — `docs/backend-rest-smoke-test.md` 절차를 환경·API 키
  확보 후 1회 실행해야 한다(계획서의 verify (c)), (2) 서버 모니터 UI 페이지 / TSV 내보내기 /
  `backend://traffic-changed` 이벤트 — Phase 9, (3) `BackendConfig` 는 입력 구조체일 뿐 설정
  파일이 아니다. `backend-settings.json` 영속화와 keyring API 키 저장
  (`AnimatronicsControlCenter.BackendApi` / `X-API-Key`) 은 Phase 8, (4)
  `OperatingHoursSchedule.FromStoreDetail` — `acc-protocol` 이 여기로 이연한 항목이지만
  운영시간 캐시·`OperatingHoursDay::from_backend` 와 묶여 Phase 8 이 맞다, (5) 대시보드 동기화
  루프와 SSE 태스크 기동/정지 — Phase 10, (6) `ts(export)` DTO 와 `backend_*` Tauri 커맨드 —
  Phase 9.

## Phase 8 verification

- Orchestrator re-verified 2026-10-01 KST: `cargo test -p acc-core` **134 PASS**, `clippy -D warnings` **PASS**. Related rows → `DONE`.

- Port written against `Infrastructure/{SettingsService,BackendApiKeyStore,BackendSettingsPathProvider,NetworkTimeService,OperatingHoursCache}.cs`,
  `Core/Interfaces/{ISettingsService,IBackendSettingsPathProvider,IBackendApiKeyStore,INetworkTimeService,IOperatingHoursCache}.cs`,
  `Core/Protocol/PingTimeSettings.cs`, `Core/Utilities/SntpPacket.cs` (전체);
  §4 의 8개 행은 orchestrator 검토 대기로 `TESTING` (2026-10-01 KST).
- `cargo test -p acc-core` → **PASS** (134 tests across 9 files: 기존 `virtual_device_manager_protocol` 30 /
  `virtual_device_manager_operating_hours` 5 / `firmware_status_projection` 8 = **43**,
  신규 `backend_settings_source` 21 / `settings_migration` 14 / `ping_time_settings` 14 /
  `sntp_packet` 10 / `network_time_service` 9 / `operating_hours_cache` 8 /
  `ping_time_zone_settings` 8 / `backend_api_key_store` 7 = **91**).
- `cargo clippy -p acc-core --all-targets -- -D warnings` → **PASS**,
  `cargo fmt -p acc-core -- --check` → **PASS**.
- 회귀 확인: `acc-protocol` 120 / `acc-link` 61 / `acc-xbee` 89 / `acc-backend` 101 건 모두 그대로
  PASS. Phase 5c 의 `acc-core` 43건도 변경 없이 전부 PASS.
- 신규 모듈: `settings.rs` / `paths.rs` / `migrate.rs` / `secret.rs` / `timezone.rs` /
  `time_sync.rs` / `ops_cache.rs`. `acc-core` 는 Tauri 를 참조하지 않는다 —
  파일 루트는 `SettingsPaths::new(root)` 로, 비밀 저장소는 `ApiKeyStore` 트레이트로 **주입**받으므로
  Windows 밖에서도 전 계층이 테스트된다. 주입 코드 예시는 `crates/acc-core/README.md`
  "Wiring it up" 참고.
- MSTest 이식 대응:

  | MSTest | 이식 위치 | 비고 |
  |---|---|---|
  | `BackendSettingsSourceTests` (12건) | `tests/backend_settings_source.rs` | API 키 grep 1건 제외 11건 + 키 이름 고정 / 0값 처리 / 미지 키 폐기 / 디렉터리 생성 10건 추가 |
  | `PingTimeSettingsTests` (10건) | `tests/ping_time_settings.rs` | 10건 전부 + `format_offset` / `label` / 국가코드 정규화 4건 추가 |
  | `PingTimeZoneSettingsTests` (5건) | `tests/ping_time_zone_settings.rs` | 5건 전부 + 공백 ID / 동일 파일 값 참조 / 오프셋 부재 3건 추가 |
  | `SntpPacketTests` (7건) | `tests/sntp_packet.rs` | 7건 전부 + stratum 16 / 오류 문구 전문 비교 2건 추가 |
  | `NetworkTimeServiceTests` (7건) | `tests/network_time_service.rs` | 5건 (`StatusChanged` / `Start` 2건 제외) + 파싱 실패 기록 / 성공 시 오류 초기화 / `last_sync_utc` / 서버 0개 4건 추가 |
  | `OperatingHoursCacheTests` (4건) | `tests/operating_hours_cache.rs` | 4건 전부 + 키 이름 고정 / WinUI 가 쓴 파일 로드 / null 왕복 / 디렉터리 생성 4건 추가 |
  | `BackendSettingsPathProviderTests` (1건) | `tests/settings_migration.rs` | 원본은 C# 소스 문자열 grep → 실제 타입에 대한 경로 파생 검증으로 재구성. 이관 14건은 신규 |
  | — | `tests/backend_api_key_store.rs` | MSTest 에 없던 영역(7건). `MemoryApiKeyStore` 만 사용 — **실제 OS 비밀값을 읽거나 쓰는 테스트는 0건** |

  이식하지 않은 MSTest: `BackendApiKeyStore_MissingCredentialUsesExceptionFreeLookup`
  (WinRT `RetrieveAll()` grep → 동작으로 대체), `SynchronizeAsync_RaisesStatusChanged`
  (`StatusChanged` → Tauri emit), `Start_TriggersInitialSynchronization`
  (`Start(TimeSpan)` 타이머 → Phase 10), `BackendSettingsPathProvider_UsesApplicationLocal…`
  (C# 소스 grep). `SettingsViewModel` / `BackendSettingsViewModel` 계열은 Phase 9 Vitest.
- 파일 호환성: `app-settings.json` / `backend-settings.json` / `operating-hours-cache.json` 모두
  `JsonSerializerDefaults.Web`(camelCase) + `WriteIndented` 와 같은 모양으로 쓴다
  (2-space, 트레일링 개선 없음). 미지 키는 System.Text.Json 과 마찬가지로 **읽을 때 무시되고
  쓸 때 보존되지 않는다**(테스트로 고정). C# 의 `default(T)` 의미, 가드 없는 3개 필드,
  `BTreeMap` 키 정렬 등 재현/이탈 목록은 `crates/acc-core/README.md` 참고.
- 1회 이관: 대상 루트에 **없는 파일만** 복사한다 → 멱등하고 비파괴적이며,
  덮어쓰기가 없으므로 `migration-plan.md` 가 적어둔 **백업 파일이 필요 없다**.
  구 경로는 `legacy_roots_in(%LOCALAPPDATA%)` = `Packages/AnimatronicsControlCenter_*/LocalState`
  (publisher hash 를 모르므로 접두 검색, 이름순 정렬) → `AnimatronicsControlCenter`.
- 의존성: `acc-core` 에 `serde` / `serde_json` / `thiserror` / `tempfile`(dev) 추가.
  `keyring` / `chrono` / `chrono-tz` 는 Phase 5c 때 이미 선언돼 있었고 이제 실제로 쓰인다.
  `keyring` 은 **피처 없이**(= 플랫폼 독립 mock 스토어) 선언하고
  `[target.'cfg(windows)'.dependencies]` 에서만 `windows-native` 를 켠다 → Linux CI 가 빌드되고
  Windows 만 Credential Manager 를 쓴다(`Cargo.lock` 에 `windows-sys` / `byteorder` 해석 확인).
- **남은 리스크 (R4 미해소)**: PasswordVault 로 저장된 키를 `keyring` 이 그대로 읽는지는
  **Windows 실기에서만 확인 가능**하다. Linux 에서는 mock 스토어라 통과해도 아무것도 증명하지 못한다.
  또한 `app-settings.json` 이 한 번도 쓰이지 않은 구버전 PC 는 값이
  `ApplicationData.LocalSettings`(`settings.dat`) 에만 있고 이관 대상이 아니다 → 기본값 폴백.
  두 경우 모두 수동 재입력 경로를 유지해야 한다.
- 이연: Tauri 경로/상태 주입과 커맨드, `stores/settingsStore.ts` / `stores/timeSyncStore.ts`,
  `lib/time.ts`(시간 표시 포맷터, TS 대상), SNTP 주기 동기화 태스크(Phase 10),
  `SerialService` 운영시간 2개 호출(Phase 6b 에서 이연된 채로 유지).
- **범위 밖으로 남긴 항목**: Phase 7 메모 (4) 가 Phase 8 로 지목한
  `OperatingHoursSchedule.FromStoreDetail` 은 `BackendStoreDetailResponse` 를 파싱하므로
  `acc-core` 가 아니라 `acc-backend` 에 들어가야 한다(이번 작업 범위는 `acc-core/**`).
  캐시와 스케줄 타입은 준비됐으니 별도 작업으로 처리할 것.

---

## Phase 9c verification

- Orchestrator re-verified 2026-10-01 KST: Phase 9c gates (`pnpm` 57 tests + typecheck/lint, `cargo test` protocol/xbee/core) **PASS**. Related rows → `DONE`.

- Port written against `UI/Views/SerialMonitorPage.xaml` (+`.xaml.cs`), `UI/Views/SerialMonitorWindow.xaml`
  (+`.xaml.cs`), `UI/Helpers/SerialMonitorWindowHost.cs`, `UI/ViewModels/SerialMonitorViewModel.cs`,
  `UI/Converters/SerialDirectionToBrushConverter.cs`, `Core/Models/SerialTrafficEntry.cs`,
  `Infrastructure/{SerialTrafficTap,ComRawTrafficTap}.cs`;
  §6 의 시리얼 모니터 5개 행, §7 의 flush 행, §8 의 트래픽 탭 2개 행과 로그 내보내기 행은
  orchestrator 검토 대기로 `TESTING` (2026-10-01 KST).
- `pnpm typecheck` → **PASS**, `pnpm lint` → **PASS**, `pnpm test` → **PASS**
  (57건 = 기존 20 + 신규 37: `stores/serialMonitorStore.test.ts` 15 /
  `lib/serialTraffic.test.ts` 6 / `routes/serial-monitor/PacketRow.test.tsx` 5 /
  `routes/serial-monitor/SerialMonitorPage.test.tsx` 5 / `ipc/diagnostics.test.ts` 4 /
  `routes/serial-monitor/TrafficList.test.tsx` 2).
- `cargo test -p acc-core` → **PASS** (146건 = 기존 134 + 신규 `tests/traffic_tap.rs` 12).
  `cargo test -p animatronics-control-center` → **PASS** (12건, 전부 `ts-rs` 바인딩 export).
  회귀 확인: `acc-protocol` / `acc-xbee` 전부 그대로 PASS.
- `cargo clippy --all-targets -- -D warnings` → **PASS** (워크스페이스 전체).
  `cargo fmt --check` 는 신규/수정 파일 전부 통과 — 남은 drift 는 Phase 6b 메모에 적힌
  `acc-protocol` 쪽 기존 drift 그대로다(이번에 건드리지 않음).
- 신규 Rust: `acc-core::traffic`(`TrafficTap` = C# 두 탭 합본), `commands/diagnostics.rs`
  (커맨드 11종 + `run_flush_loop` + `run_demo_loop`), `AppState.traffic`.
  `ts-rs` DTO 6종이 `src/ipc/` 에 생성된다(`SerialTrafficEntryDto` / `PacketSummaryDto` /
  `PacketDecodeDto` / `SerialTrafficBatch` / `SerialTrafficCountsDto` / `TrafficDirectionDto`).
  `seq` 와 `timestampMs` 는 `f64` 다 — `ts-rs` 는 Rust 64비트 정수를 `bigint` 로 매핑하는데
  `serde_json` 은 `bigint` 를 만들지 않는다.
- 커맨드 표면(`architecture.md` §3.2 의 diagnostics 계획 대비): `traffic_serial_snapshot` /
  `traffic_serial_counts` / `traffic_serial_clear` / `traffic_serial_clear_counts` /
  `traffic_comraw_snapshot` / `traffic_comraw_set_capture` / `traffic_comraw_clear` /
  `traffic_record` / `traffic_demo_set_enabled` / `decode_packet_hex` / `traffic_export_log`.
  `traffic_backend_*` 는 서버 모니터 단계.
- MSTest 이식 대응:

  | MSTest | 이식 위치 | 비고 |
  |---|---|---|
  | `SerialTrafficTapTests` (2건) | `crates/acc-core/tests/traffic_tap.rs` | 2건 전부 + 링버퍼 트리밍 / `seq` 단조성 / `drain_pending` / pending 상한 / `clear` 의미 / 0 용량 폴백 등 8건 추가 |
  | `ComRawTrafficTapTests` (2건) | 동일 파일 | 2건 전부(capture OFF 시 무기록, ON 시 hex 라인) |
  | `BinaryPacketDecoderTests` | `crates/acc-protocol/tests/binary_packet_decoder.rs` (Phase 5a 완료) | 이번에는 **IPC 경계만** 새로 검증(`ipc/diagnostics.test.ts` 4건, `invoke` mock) — 디코더 자체는 이미 고정돼 있다 |
  | `SerialMonitorImproveTests` (9건) | `lib/serialTraffic.test.ts`, `PacketRow.test.tsx`, `serialMonitorStore.test.ts` | 전부 **C# 소스 문자열 grep** 테스트라 1:1 이식 불가 → 의도를 동작 검증으로 재구성(화살표/프리픽스, TX 파랑·RX 초록이 서로 다른 토큰, 패킷 방향·src·tar 필터 존재와 동작, `Clear` 가 필터 전체를 되돌리는지) |
  | `SerialMonitorPageAutoScrollTests` (4건) | `SerialMonitorPage.test.tsx` | 동일하게 XAML/코드비하인드 grep → 상태바 카운터와 LIVE/일시정지 배지 렌더 검증으로 재구성. **자동 스크롤 자체는 jsdom 에서 레이아웃이 없어 검증 불가** — `TrafficList` 의 `scrollTop = scrollHeight` 는 수동 확인 대상 |
- 이식하지 않은 것: `CopySelected(object?)` — WinUI `SelectedItems` 타입 불확실성을 흡수하기 위한
  코드이고(`xaml-inventory.md` 리스크 ⑤) 리스트 다중 선택 UI 가 없다. 상태바의 하드코딩
  "연결됨" 점도 제외(리스크 ④). `FilterIndex` 가 `-1` 로 튀는 WinUI 가드(`:225-235`)도 불필요.
- 남은 이연 / 리스크:
  1. ~~**실제 트래픽 소스 없음.** `acc-xbee::SerialService` 에 탭 이음매가 없어(Phase 6b 이연)
     모니터는 데모 생성기(`run_demo_loop`: `acc-protocol` 인코더로 요청을 만들고
     `acc-core::VirtualDeviceManager` 가 응답)와 `traffic_record` 로만 채워진다.~~ **Phase 23
     에서 이음매가 생겼다** — `SerialService::with_traffic_tap` 을 통해 가상모드 핑/스캔/장치
     명령이 데모 생성기 없이도 탭을 채운다(실장치 경로도 같은 코드지만 하드웨어가 없어 미검증).
     **R1 완화(두 앱의 원시 바이트 비교)는 실장치 COM 캡처가 여전히 없어 그대로 미달성**이다.
  2. ~~**COM Raw 는 데모에서 앱 계층 프레임을 보여준다.** 실제로는 XBee API Mode 2 로 감싼
     바이트가 보여야 하고, 그건 실제 `SerialService` 경로만 만들 수 있다.~~ **Phase 24 에서
     닫혔다** — `XBeeTransport::with_comraw_tap` 이 `SerialLink::write_frame`/`read_chunk` 의
     이스케이프된 API Mode 2 바이트를 직접 기록한다(실장치 경로 전용, 가상모드는 바이트를
     만들지 않아 그대로 둠). 실장치 하드웨어가 없어 수동 스모크는 여전히 미검증.
  3. **성능은 실측 전.** 가상화는 5,000행 테스트로, 배칭은 단위 테스트로 고정했지만
     초당 수천 프레임 실측(R5)은 트래픽 소스가 붙은 뒤에 해야 한다.
  4. 분리 창은 네이티브 데코레이션 — `MicaBackdrop` 과 `AppWindowTitleBar` 색 12종 미이식.
  5. 패킷 내보내기에서 `key=value` 상세 블록 1줄 축소(위 행 비고 참고).

---

## Phase 9e verification

- Port written against `UI/Views/DeviceDetailPage.xaml:842-924` (+`.xaml.cs` 의
  `FileTreeView_ItemInvoked`), `UI/ViewModels/DeviceDetailViewModel.cs:346-492` / `:523-575` /
  `:715-745` / `:892-917`, `Core/Protocol/{FirmwareFileTruncationCheck,FirmwareFileRequestValidation,
  FirmwareFileContentFormatting,SaveFileResponseProjection}.cs`, `Core/Models/FileSystemItem.cs`,
  `Core/Utilities/MotionFileSummary.cs`;
  §6 의 파일 트리 행과 파일 편집/저장/검증 행은 orchestrator 검토 대기로 `TESTING`
  (2026-10-01 KST).
- `pnpm typecheck` → **PASS**, `pnpm lint` → **PASS**, `pnpm test` → **PASS**
  (110건 = 기존 71 + 신규 39: `stores/deviceDetailStore.files.test.ts` 22 /
  `routes/device-detail/FilesTab/FilesTab.test.tsx` 9 /
  `routes/device-detail/FilesTab/fileTree.test.ts` 8).
- `cargo test -p acc-protocol` → **PASS** (149건 = 기존 120 + 신규 29:
  `tests/firmware_file_safety.rs` 22 신규 파일, `tests/verify_file_protocol.rs` 에 VERIFY_FILE
  응답 투영 7건 추가). `cargo test -p acc-core` / `-p acc-xbee` → **PASS** (146 / 99, 회귀 없음).
- `cargo clippy -p acc-core -p acc-xbee --all-targets -- -D warnings` → **PASS**.
  `-p acc-protocol` 은 Phase 6b 메모에 적힌 기존 `tests/firmware_file_truncation.rs:89`
  `assertions_on_constants` 로 여전히 실패한다(이번 작업과 무관, 손대지 않음); 그 lint 를
  `-A` 로 끄면 신규 코드 포함 **PASS**. `rustfmt --check` 는 이번 신규/수정 파일 전부 통과 —
  `commands/device.rs:216,223`(`build_service`, 이번에 가시성만 바꿈)의 기존 drift 는 그대로 둠.

### 안전 로직 3종 (migration-plan R2) — 어디서 막는가

판정은 전부 Rust 에 있다. 프런트엔드는 그 판정을 **표시**하고, 백엔드는 같은 판정을 **집행**한다.

| 안전 로직 | 판정 위치 | 집행 위치 | 테스트 |
|---|---|---|---|
| 잘림 차단 | `firmware::evaluate_get_file_response` → `inspect_truncation`, 입력은 와이어 `content_len` | `device_get_file` 이 토큰을 발급하지 않음 + UI 의 Save 비활성 | `firmware_file_safety.rs` (재인코딩 길이 대조군 포함), `firmware_file_truncation.rs`(기존, 약화 없음), `deviceDetailStore.files.test.ts`, `FilesTab.test.tsx` |
| 읽기 실패 차단 | `firmware::try_ok_payload` 의 `Err` → `READ_FAILURE_SAVE_BLOCK_WARNING` | 동일 (토큰 미발급 + 기존 토큰 `revoke`) | `firmware_file_safety.rs`, `deviceDetailStore.files.test.ts` (IPC 자체가 throw 하는 경로 포함) |
| 선택 변경 경합 | 프런트: 응답 도착 시 `selectedFile.path` 재확인(C# `ReferenceEquals` 대응) | `FileSaveGuard` 토큰이 (장치, 경로) 단위 — A 의 토큰으로 B 를 저장할 수 없다 | `deviceDetailStore.files.test.ts` (늦게 온 load / 저장 중 선택 변경), `firmware_file_safety.rs` (토큰 격리) |

C# 보다 강해진 지점이 둘이다.

1. **토큰 가드.** C# 의 `CanSaveFile`은 `!IsFileSaveBlocked` 하나뿐이라 뷰모델 상태를 잘못
   들고 있으면 그대로 우회된다. 실제로 C# 에는 구멍이 있다 — 응답을 기다리는 동안 선택을
   바꾸면 `SelectedFile.Path` 는 새 파일인데 `FileContent` 는 이전 파일이고
   `IsFileSaveBlocked` 는 그대로 `false` 라서, 저장이 새 파일을 이전 파일의 내용으로 덮어쓴다.
   `FileSaveGuard` 는 "이 세션에서 온전히 읽힌 (장치, 경로)" 에만 토큰을 발급하고
   `device_save_file` 이 그 토큰을 요구하므로, UI 가 어떤 상태를 들고 있어도 읽어본 적 없는
   파일과 잘려서 읽힌 파일은 저장할 수 없다.
2. **선택 변경 즉시 내용 비움.** C# 은 로드가 돌아올 때까지 이전 파일의 내용을 편집기에
   남겨둔다. 여기서는 선택이 바뀌는 순간 내용·허가를 비우고 로드가 끝날 때까지 저장을 막는다.

### 커맨드 / DTO 표면

- `device_get_files` → `FileListingDto`(flat + `parentIndex`, `motionDataCount`),
  `device_get_file` → `GetFileDto`(+`saveToken`), `device_save_file` → `SaveFileDto`,
  `device_verify_file` → `VerifyFileDto`. 트리 복원은 프런트(`buildFileTree`) — 평면 목록을
  그대로 넘기고 `FileEntryDto.size` 가 절단 판정 입력으로 되돌아온다.
- `AppState.file_save_guard: Mutex<FileSaveGuard>` 추가. 목록을 다시 받으면
  (`device_get_files`) 그 장치의 토큰을 전부 버린다 — 파일 크기가 바뀌었을 수 있고 그 크기가
  절단 판정의 기준이다.
- `acc-xbee` 는 건드리지 않았다. 파일 4종은 `send_binary_query` + `acc-protocol` 인코더/투영
  조합으로 충분해서 `SerialService` 에 메서드를 더하지 않았다(모터 쪽과 달리 중간 파싱 계층이
  필요 없다).
- i18n 신규 4키(`DeviceDetail_FileContent` / `_FileLoading` / `_FileSaveBlocked` /
  `_NoFileSelected`). XAML 이 하드코딩하던 "저장 차단됨" / "No File Selected" 를 포함한다 —
  전자는 한국어만 있어 영어 로케일에서 그대로 노출되던 문자열이다.

### 이식하지 않은 것 / 남은 이연

- **`src-tauri` 앱 크레이트는 이 환경에서 컴파일 검증을 못 했다.** `glib-2.0` / `pkg-config` 가
  없어 `cargo build` 가 링크 전 단계에서 멈춘다(Phase 9a–9d 와 같은 조건이라 과제의 검증
  명령에도 app 크레이트가 없다). `commands/files.rs` 는 `rustfmt --check` 로 파싱만 확인했고,
  타입 검증은 **Windows/실기 빌드에서 처음 이루어진다**. 같은 이유로 `ts-rs` export 테스트도
  돌지 못해 `src/ipc/{FileEntryDto,FileListingDto,GetFileDto,SaveFileDto,VerifyFileDto}.ts` 5개는
  **생성 형식을 그대로 맞춰 손으로 작성**했다 — 앱 크레이트가 빌드되는 환경에서
  `cargo test -p animatronics-control-center` 를 한 번 돌려 재생성 결과와 일치하는지 확인해야
  한다.
- 파일 목록은 Files 탭이 아니라 **장치 선택 시점에** 불러온다(`LoadDeviceSnapshotAsync` 와 같은
  순서: ping → files → motors). 개요 탭의 데이터 포인트가 이 목록의 유일한 실제 산출물이라
  탭을 열 때로 미룰 수 없다.
- `IsFileLoading` 은 좌측 패널의 작은 스피너로만 보인다(XAML 은 탭 전체를 덮는 `ProgressRing`).
- 다중 fragment 전송 실증은 **여전히 미달성**이다. 2047바이트까지의 SAVE_FILE 요청은
  `acc-link` 의 fragment 경로를 타야 하지만, 가상 모드는 `VirtualDeviceManager` 가 in-process
  로 답하고 실장치 경로는 Phase 6b 의 탭 이음매 이연과 같은 이유로 실측 전이다(R1).

---

## Phase 9f verification

- Port written against `UI/Views/DeviceDetailPage.xaml:484-840`,
  `UI/ViewModels/DeviceDetailViewModel.cs:33-35` / `:85-130` / `:780-844`,
  `UI/Controls/SlideToUnlockControl.xaml` + `.xaml.cs`;
  §6 의 전원 릴레이 / 계측 4칸 / 슬라이드-투-언락 3개 행은 orchestrator 검토 대기로 `TESTING`
  (2026-10-01 KST).
- `pnpm typecheck` → **PASS**, `pnpm lint` → **PASS**, `pnpm test` → **PASS**
  (141건 = 기존 110 + 신규 31: `components/SlideToUnlock.test.tsx` 10 /
  `stores/deviceDetailStore.power.test.ts` 13 /
  `routes/device-detail/PowerTab/PowerTab.test.tsx` 7 / `DeviceDetailPage.test.tsx` 전원 탭 1).
- `cargo test -p acc-protocol` → **PASS** (156건 = 기존 149 + 신규 7:
  `tests/relay_unlock_guard.rs`). `cargo test -p acc-xbee` → **PASS** (101건 = 기존 99 + 신규 2:
  `power_ctrl`/`error_clear` 가상 모드 왕복). `cargo test -p acc-core` → **PASS** (146, 회귀 없음).
- `cargo clippy -p acc-core -p acc-xbee --all-targets -- -D warnings` → **PASS**.
  `-p acc-protocol` 은 기존 `tests/firmware_file_truncation.rs:89` `assertions_on_constants`
  로 여전히 실패한다(이번 작업과 무관, 손대지 않음); `-A` 로 끄면 신규 코드 포함 **PASS**.
  `rustfmt --check` 는 이번 신규/수정 파일 전부 통과.

### 릴레이 안전 잠금 (migration-plan R3) — 어디서 막는가

| 안전 요소 | 판정 위치 | 집행 위치 | 테스트 |
|---|---|---|---|
| 슬라이드 해제 제스처 | `components/SlideToUnlock.tsx` (끝에서 6px, 미달 복귀, capture lost 리셋) | 해제 성공만 `device_relay_unlock` 을 호출 — 그 호출이 실패하면 UI 는 잠긴 채로 남는다(fail closed) | `SlideToUnlock.test.tsx` 10건 |
| 해제 상태 + 15초 유효창 | `acc_protocol::relay::RelayUnlockGuard` (Rust, 단조 시계) | `device_power_ctrl` 이 `authorize` 실패 시 **POWER_CTRL 미전송** + `success: false` 반환 | `relay_unlock_guard.rs` 7건, `deviceDetailStore.power.test.ts` (거부 응답 시 UI 재잠금) |
| 15초 자동 재잠금 | 백엔드 유효창(권위) + 프런트 1초 티커(표시) | 유효창은 호출 없이도 만료된다; 프런트는 해제 시각 기준 deadline 에서 남은 초를 **계산**한다(감산이 아님) | `relay_unlock_guard.rs`(만료/갱신), `deviceDetailStore.power.test.ts`(60초 뒤 티커 1회로도 재잠금), `PowerTab.test.tsx`(15초 뒤 UI 재잠금) |
| `CanExecute` 가드 | `canSetPower`(= `IsRelayUnlocked && !IsRelayOn` / `&& IsRelayOn`) | 버튼 `disabled` + 스토어 액션 자체의 재확인 | `deviceDetailStore.power.test.ts`(잠김/상태 불일치 시 IPC 미호출), `PowerTab.test.tsx` |
| 조작 후 유효창 갱신 | `StartRelayAutoLockTimer` → 성공 시 `guard.unlock` 재호출 | `device_power_ctrl` 응답의 `relay.secondsRemaining` 이 프런트 카운트다운을 다시 15로 올린다 | `relay_unlock_guard.rs`(갱신 후 원래 창 밖에서도 허가), `deviceDetailStore.power.test.ts` |

C# 보다 강해진 지점이 셋이다.

1. **백엔드 해제 검증.** C# 은 `IsRelayUnlocked` 플래그 + `CanExecute` 뿐이라 뷰모델 상태를
   잘못 들고 있으면 그대로 POWER_CTRL 이 나간다. 이제는 Rust 가 같은 판정을 한 번 더 하고,
   실패하면 장치에 아무것도 보내지 않는다.
2. **티커가 멈춰도 닫히는 유효창.** C# 의 재잠금은 `DispatcherQueueTimer` 하나에 달려 있었다.
   백엔드 유효창은 시간이 지나면 스스로 닫히고, 프런트 카운트다운도 deadline 에서 역산하므로
   스로틀된 `setInterval`(백그라운드 창) 이 창을 늘리지 못한다.
3. **탭 이탈 = 즉시 재잠금.** `PowerTab` 언마운트가 `LockRelay`(프런트 + `device_relay_lock`)
   를 호출한다 — 해제된 릴레이가 카운트다운 없이 화면 밖에 남지 않는다.

### 커맨드 / DTO 표면

- `device_relay_unlock` / `device_relay_lock` → `RelayLockDto`(`isUnlocked`,
  `secondsRemaining`), `device_power_ctrl { device_id, action: "On"|"Off" }` → `PowerCtrlDto`
  (`success`, `errorDetail`, 재핑한 `device`, 갱신된 `relay`), `device_error_clear` →
  `DeviceDto | null`. `BinaryPowerAction::Reboot` 은 현행 UI 에 버튼이 없어 받지 않는다.
- `AppState` 에 `relay_unlock_guard: Mutex<RelayUnlockGuard>` 와 `started_at: Instant`
  (+`monotonic_now_ms()`) 추가. 유효창을 벽시계로 재면 시간대 변경이나 SNTP 보정이 해제
  상태를 늘릴 수 있다.
- `acc-xbee::SerialService` 에 `power_ctrl` / `error_clear` 2개 메서드 추가(`motion_ctrl` 과
  같은 fire-and-forget + 호출자 재핑). 해제 판정은 이 계층에 두지 않았다 — 커맨드 계층에서
  이미 통과한 요청만 내려온다.
- i18n 신규 12키(`DeviceDetail_RelayBadgeLocked`/`_RelayBadgeUnlocked`/`_RelayLockedDetail`/
  `_RelayUnlockedDetail`/`_RelayCurrentStatus`/`_RelayMainPower`/`_RelayLoad`/`_RelayStatus`/
  `_MetricVoltage`/`_MetricCurrent`/`_MetricPower`/`_MetricCycles`). XAML 이 한국어로
  하드코딩하던 문자열들이다. 기존 `DeviceDetail_AutoLockSec` 은 resw 형식(`{0}`)이라 호출부에서
  `.replace("{0}", …)` 로 채운다(i18next 보간은 `{{}}` 라 키를 바꾸지 않았다).

### 이식하지 않은 것 / 남은 이연

- **`src-tauri` 앱 크레이트는 이 환경에서 컴파일 검증을 못 했다** (9a–9e 와 동일: `glib-2.0` /
  `pkg-config` 없음 → 빌드 스크립트 단계에서 중단). `commands/power.rs` 는 `rustfmt --check`
  로 파싱만 확인했고 타입 검증은 **Windows/실기 빌드에서 처음 이루어진다**. 같은 이유로
  `ts-rs` export 도 돌지 못해 `src/ipc/{RelayLockDto,PowerCtrlDto}.ts` 2개는 **생성 형식을
  그대로 맞춰 손으로 작성**했다 — 앱 크레이트가 빌드되는 환경에서
  `cargo test -p animatronics-control-center` 로 재생성 결과와 일치하는지 확인해야 한다.
- 계측 4칸은 `—` 그대로(위 행 비고). 전압/전류/전력/사이클 질의가 프로토콜에 없다.
- `PowerStatus` 는 `device_ping` 의 PONG 값이고, 전원 탭은 **자체 폴링을 하지 않는다**(C# 도
  하지 않는다). ON/OFF 표시는 조작 직후의 재핑 또는 개요 탭/대시보드의 갱신으로만 움직인다 —
  장치 상태 주기 폴링 행이 `NOT_STARTED` 인 동안의 한계다.
- 릴레이 상태 가드를 백엔드로 올리지 않았다(위 행 비고의 선행 PING 비용). 즉 "이미 ON 인데
  ON" 은 UI 가 막고, 그 UI 가 깨지면 중복 ON 명령이 장치에 갈 수 있다 — 전원이 끊기는 방향의
  사고는 아니라서 현행 동작(C#) 을 유지했다.
- 실장치 릴레이 스모크는 미실시(하드웨어 없음). 가상 모드 왕복은 `acc-xbee` 테스트 2건으로
  확인했다.

## Phase 9g verification

- Port written against `UI/Views/SettingsPage.xaml:130-291` + `.xaml.cs:45-92`,
  `UI/ViewModels/SettingsViewModel.cs:116-153,159-238,371-467`; §6 의 설정 — 통신/Ping 섹션 /
  시간 동기화 카드 / 앱 섹션 / 파일·폴더 열기 4개 행은 orchestrator 검토 대기로 `TESTING`
  (2026-10-01 KST). 설정 — XBee 전용 연결 표면은 그대로 `BLOCKED`(건드리지 않음), 설정 — 저장
  실패 알림은 이 작업 범위 밖(§4.2 item 11, 계속 `NOT_STARTED`).
- `pnpm typecheck` → **PASS**, `pnpm lint` → **PASS**, `pnpm test` → **PASS**
  (156건 = 기존 141 + 신규 15: `ConnectionSection.test.tsx` 1(`index.test.tsx` 에서 분리) /
  `CommunicationSection.test.tsx` 7 / `TimeSyncCard.test.tsx` 4 / `AppSection.test.tsx` 3;
  `index.test.tsx` 는 섹션 컴포지션 검증으로 내용을 교체했다).
- `cargo test -p acc-core` → **PASS** (151건 = 기존 146 + 신규 5: `ping_time_settings.rs` 에 2건
  (`format_preview_now`/`format_payload_hex_preview`), `network_time_service.rs` 에 3건
  (`TimeSyncStatus::last_sync_utc_rfc3339`/`correction_seconds` — 부호 보존 포함)).
  `cargo test -p acc-protocol -p acc-xbee` → **PASS**(회귀 없음, 이번 작업은 두 크레이트를
  건드리지 않았다).
- `cargo clippy -p acc-core -p acc-xbee --all-targets -- -D warnings` → **PASS**.
  `rustfmt --check` 는 이번에 수정/추가한 Rust 파일 전부 통과
  (`commands/settings.rs`, `state.rs`, `lib.rs`, `acc-core::timezone`, `acc-core::time_sync`,
  신규 테스트 2개 파일).

### 설정 화면 구성

- `routes/settings/index.tsx` 가 헤더(파일/폴더 열기 버튼) + `ConnectionSection` +
  `CommunicationSection` + `AppSection` 3개를 조립하는 컴포저가 됐다 — Phase 9a 행이 예고했던
  분리를 실행했다. 각 섹션은 독립적으로 `get_app_settings` 를 호출해 자기 몫만 읽는다(공유
  설정 스토어 없음 — Connection 섹션이 이미 그렇게 돼 있었고, 세 섹션이 겹치는 필드가 없어
  공유 스토어를 새로 만들 이유가 없었다).
- `CommunicationSection` 안에 `TimeSyncCard` 를 중첩한다 — WinUI 가 같은
  `SettingsExpander`("Ping Settings") 안에 시간 동기화 카드를 넣어둔 것과 같은 배치.
- 클램프는 두 곳에 있다: 프런트(즉시 피드백, `blur` 커밋)와 `settings_patch`
  (저장 경계, `commands/settings.rs::clamp_seconds` — `Math.Clamp(Math.Round(value,1),0.1,60)`
  와 동일 공식). 둘 다 있는 이유는 `settings_patch` 가 설정 화면 전용이 아니라서다 — 다른
  경로로 범위 밖 값이 들어와도 디스크에는 항상 정규화된 값만 쓴다.
- `AppSection` 의 테마는 **새 IPC 를 추가하지 않았다** — Phase 9a 의 `useThemeStore`/
  `useApplyTheme`(`set_theme`)를 그대로 재사용한다. 테마 재시작 다이얼로그는 여전히
  없다(§5 의도된 동작 변경). 언어는 `settingsPatch({ language })` 로 `app-settings.json`
  에 전체 로캘 코드(`"ko-KR"`/`"en-US"`)를 저장하면서, 동시에 `i18n.changeLanguage` 로
  i18next 의 짧은 코드(`"ko"`/`"en"`)도 바꾼다 — 두 표현이 다르므로 `AppSection` 이 매핑을
  갖고 있다.
- 시리얼 모니터 "열기" 버튼은 `useNavigate("/serial-monitor")` — `SerialMonitorWindowHost.Show()`
  가 별도 OS 창을 띄우던 것과 달리, 이미 `AppShell` 내비게이션 레일에 있는 같은 라우트로
  이동한다(레일의 링크와 중복이지만 레거시 동작을 보존).

### `time_sync_now` — 실제 SNTP, 성공 위장 없음

- `AppState` 에 `time: acc_core::time_sync::NetworkTimeService` 필드 추가
  (`NetworkTimeService::with_default_servers()` — `time.windows.com`/`pool.ntp.org`/
  `time.google.com` 순서, 서버당 3초 UDP 타임아웃). `get_time_sync_status` 는 동기화를
  **트리거하지 않고** 현재 상태만 읽어, 설정 화면을 여는 것 자체가 네트워크 I/O 를 블록하지
  않는다.
- `time_sync_now` 는 `synchronize()` 를 호출한다 — 블로킹, 최악의 경우 서버 3개 × 3초 =
  9초. 이 샌드박스에는 인터넷이 없으므로 세 서버 모두 실패하고, 반환되는
  `TimeSyncStatusDto` 는 `isSynchronized: false` + `lastError: "<server>: <reason>"` 이다 —
  **PC 시계로 성공한 척 위장하지 않는다**(작업 지시의 "do not fake a successful internet
  sync" 요건). 실제 성공 경로(인터넷이 있는 호스트)는 `acc-core` 의 기존
  `network_time_service.rs` 스위트가 주입된 전송으로 이미 검증해 두었다 — 이 phase 는 Tauri
  커맨드 표면과 상태 보관(`AppState::time`)만 새로 연결했다.
- `TimeSyncStatusDto` 로의 변환은 `acc-core` 에 둔 두 헬퍼(`TimeSyncStatus::
  last_sync_utc_rfc3339`/`correction_seconds`)를 거친다 — `chrono` 타입을 앱 크레이트
  경계로 넘기지 않으려는 선택이며, 부호(서버가 PC 보다 빠르면 `+`)는 `correction_seconds`
  가 그대로 보존한다(신규 Rust 테스트로 고정).
- `time_sync_now` 는 결과를 반환하는 동시에 `time://sync-status` 로도 `emit` 한다
  (`events.rs` 에 이미 있던 상수) — 지금은 설정 화면만 구독하지만, 대시보드의
  `TimeSyncBadge`/`useTimeSyncStore` 가 나중에 같은 이벤트를 구독해 PC-시계 배지를
  인터넷-동기화 배지로 바꿀 수 있다(이번 phase 범위 밖, 연결 안 함).

### 페이로드 미리보기 — `acc-core` 에 추가한 두 함수

- `timezone::format_preview_now`/`format_payload_hex_preview` 가 `Utc::now()` 를 내부에서
  호출한다 — 커맨드(`ping_payload_preview`)가 `chrono` 를 몰라도 되게 하는 것이 유일한
  목적이고, 로직은 이미 있던 `format_preview`/`create_ping_time_payload` +
  `acc_protocol::serializer::encode_ping_with_time` 의 조합일 뿐이다.
- 페이로드 hex 는 요청 헤더(5바이트)를 제외한 12바이트만 — 레거시
  `SettingsViewModel.FormatPingPayloadPreview` 가 `BinaryProtocolConst.RequestHeaderSize`
  이후만 잘라 보여주던 것과 동일.

### `settings_open_file`/`settings_open_folder` — 하드코딩 제거, 수동 검증만

- `tauri_plugin_opener::OpenerExt::open_path` 로 OS 기본 핸들러를 연다 — 플러그인은 Phase 9a
  부터 `lib.rs` 에 이미 등록돼 있었다(`.plugin(tauri_plugin_opener::init())`), 이번에 처음
  쓴 것은 커맨드 쪽뿐이다. `notepad.exe`/`explorer.exe` 문자열은 코드베이스에 더 이상 없다.
- `settings_open_file` 은 파일이 없으면(최초 실행) 열기 전에 `AppSettings::save` 로 먼저
  만든다 — `SettingsPage.xaml.cs:OnOpenAppSettingsFileClicked` 의 `if (!File.Exists) Save()`
  와 동일 순서.
- 이 둘은 OS 셸을 실제로 띄우므로 **데스크톱 환경이 없는 이 샌드박스에서는 자동화할 수
  없다** — rustfmt/clippy/cargo test 는 통과하지만, 실제로 탐색기/기본 편집기가 열리는지는
  Windows 수동 검증이 필요하다(§행 비고의 "수동"이 이 뜻).

### 이식하지 않은 것 / 남은 이연 (Phase 9g)

- **`src-tauri` 앱 크레이트는 이 환경에서 컴파일 검증을 못 했다**(9a–9f 와 동일 이유:
  `glib-2.0`/`pkg-config` 없음). `commands/settings.rs` 의 신규 커맨드 6개
  (`settings_patch`/`ping_payload_preview`/`get_time_sync_status`/`time_sync_now`/
  `settings_open_file`/`settings_open_folder`)는 `rustfmt --check`
  로 파싱만 확인했다 — 타입 검증은 Windows/실기 빌드가 처음이다. `ts-rs` export 도 같은
  이유로 못 돌렸으므로 `src/ipc/{SettingsPatch,PingPreviewDto,TimeSyncStatusDto}.ts` 3개와
  확장된 `AppSettingsDto.ts` 는 **생성 형식을 손으로 맞춰 작성**했다 — 앱 크레이트가 빌드되는
  환경에서 `cargo test -p animatronics-control-center` 로 재생성 결과와 일치하는지 확인
  필요.
- 설정 저장 실패 알림(토스트, §4.2 item 11)은 이번 범위 밖 — `AppSettings::save` 의 `Result`
  는 지금도 커맨드가 `.map_err(to_string)` 으로 `Err` 문자열을 반환하는 데까지만 쓰이고,
  프런트는 (대부분 조용히) `.catch` 로 삼킨다. UI 토스트는 다음 단계.
- 국가 코드 텍스트 입력에서 시간대로의 자동 매칭(레거시 `OnPingCountryCodeChanged` 가
  국가 코드 변경 시 그 나라의 첫 시간대를 자동 선택하던 방향)은 **생략**했다 — 반대 방향
  (시간대 선택 → 국가 코드 갱신)만 이식했다. 시간대 `Select` 가 선택의 주 경로이므로 실사용
  경로는 보존되지만, 국가 코드만 손으로 바꾸는 드문 경로는 더 이상 시간대를 따라가지 않는다.
- 언어 변경의 1차 소스는 여전히 `localStorage`(부팅 시 `i18n/index.ts` 가 Tauri 호출 없이
  읽는다) — `app-settings.json` 에도 쓰지만, 부팅 시 그 파일을 읽어 언어를 정하는 단계는
  아직 없다(후속 phase).
- 실기 검증(Windows, 실제 인터넷으로 `time_sync_now` 성공 경로, 파일/폴더 열기 수동 확인)은
  미실시.

## Phase 9h verification

- Port written against `UI/Views/BackendSettingsPage.xaml` + `.xaml.cs`,
  `UI/ViewModels/BackendSettingsViewModel.cs`, `Core/Backend/BackendSettingsComparison.cs`;
  §4.2 item 9 의 백엔드 설정 메인 패널 4개 행(서버 선택 캐스케이드 / 접속 정보·API 키 /
  로컬 설정·비교 / 오브제 매핑 표시)은 orchestrator 검토 대기로 `TESTING` (2026-10-01 KST).
  범위는 메인 패널로 제한 — 등록 위저드(3단계) / 오브제 매핑 편집 다이얼로그 / API 키 시작
  프롬프트(`App.tsx` 부트) / 서버 모니터는 그대로 `NOT_STARTED`(건드리지 않음).
- `pnpm typecheck` → **PASS**, `pnpm lint` → **PASS**, `pnpm test` → **PASS**
  (178건 = 기존 156 + 신규 22: `mapping.test.ts` 6 / `backendSettingsStore.test.ts` 6 /
  `ServerPanel.test.tsx` 3 / `ConnectionSection.test.tsx` 2 / `LocalPanel.test.tsx` 2 /
  `MappingList.test.tsx` 2 / `index.test.tsx` 1).
- `cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee` → **PASS**(회귀 없음 —
  이번 작업은 네 크레이트의 기존 소스를 전혀 건드리지 않았다; 새 Rust 로직은 전부 앱 크레이트의
  `commands/backend.rs` 에 있고, 그 크레이트는 §4.2 item 9 의 다른 phase들과 같은 이유로 이
  샌드박스에서 컴파일 검증을 못 했다 — 아래 참고).
- `cargo clippy -p acc-core -p acc-backend -p acc-xbee --all-targets -- -D warnings` → **PASS**.
  `rustfmt --check` 는 이번에 추가/수정한 Rust 파일 전부 통과(`commands/backend.rs`(신규),
  `commands/mod.rs`, `state.rs`, `lib.rs`).

### 백엔드 설정 커맨드 7개 + `AppState` 확장

- `commands/backend.rs` 신규: `backend_get_settings`(동기, 순수 읽기) /
  `backend_save_settings`(비동기 — `backend-settings.json` 저장 후 Store ID·PC ID 가 모두
  있으면 `BackendServerCatalogClient::update_pc_metadata` 로 PC 메타데이터 PUT, 실패해도 로컬
  저장은 유지되고 `pc_sync_ok`/`pc_sync_message` 로만 보고 — `BackendSettingsViewModel
  .SaveAsync` 의 "저장했지만 ... 실패했습니다" 분기 그대로) / `backend_get_store_list` /
  `backend_get_store_detail`(둘 다 비동기, `ReqwestTransport` + 현재 설정으로 만든
  `BackendServerCatalogClient` 를 매 호출마다 새로 구성 — 연결을 들고 있지 않는다) /
  `backend_compare`(동기, 순수 — `acc_backend::compare::compare` 를 감싸기만 한다) /
  `api_key_get_presence` / `api_key_set`(둘 다 `KeyringApiKeyStore` 를 즉석에서 구성 — 상태가
  없는 타입이라 `AppState` 에 필드를 두지 않았다).
- `AppState` 에 `backend_settings: Mutex<BackendSettings>` + `backend_settings_file: PathBuf`
  추가, `AppState::new` 에서 `app-settings.json` 과 같은 방식으로 `backend-settings.json` 을
  로드 — `acc-core::settings::BackendSettings` 가 이미 Phase 8 에서 이식돼 있던 것을 그대로
  재사용했고, 새 제품 필드는 추가하지 않았다(작업 지시의 "do not invent new product fields").
- `src-tauri/Cargo.toml` 에 `acc-backend` 를 앱 크레이트 의존성으로 추가 — Phase 7 이후
  이 phase 가 처음으로 앱 크레이트에서 그 크레이트를 쓴다.
- **정책 변경(의도됨)**: API 키 평문은 어느 커맨드의 요청/응답에도 없다. `build_config` 헬퍼가
  매 카탈로그 호출마다 `KeyringApiKeyStore::new().load()` 로 즉석에서 읽어 `BackendConfig
  .api_key` 에 넣고, 그 값은 해당 HTTP 요청의 `X-API-Key` 헤더로만 나간다 — `AppState` 에도,
  어떤 DTO 에도 캐시되지 않는다.
- 네트워크/백엔드 호출은 **정직하게 실패한다** — 이 샌드박스에는 도달 가능한 백엔드가 없으므로
  `backend_get_store_list`/`backend_get_store_detail` 은 실제로 호출하면 `Err` 를 반환한다
  (가짜 카탈로그를 만들지 않는다). 성공 경로는 `acc-backend` 의 기존 `catalog_client.rs` 스위트가
  레코딩 가짜 전송으로 이미 검증해 두었다 — 이 phase 는 Tauri 커맨드 표면만 새로 연결했다.

### 서버 선택 캐스케이드 — 명시적 상태 머신

- `useBackendSettingsStore` 의 `cascadeStatus` (`idle`/`loadingStores`/`storesLoaded`/
  `loadingDetail`/`detailLoaded`/`error`)가 WinUI `_suppressStoreCascade` 불리언 플래그를
  대체한다(`docs/migration-plan.md` R11). 재진입은 플래그가 아니라 **세대 카운터**로 막는다 —
  `selectCountryCode`/`selectStore` 가 호출될 때마다 모듈 스코프 카운터를 증가시키고, 자신이
  시작할 때의 값을 들고 있다가 응답이 돌아왔을 때 카운터가 그대로인지 확인한다. 더 최근 선택이
  낀 사이에 돌아온 응답은 조용히 버려진다 — `backendSettingsStore.test.ts` 가 두 경쟁 조건
  (국가 재선택 중 스토어 목록 응답, 스토어 재선택 중 상세 응답) 모두 고정했다.
- 빈 스토어 목록은 **성공**이다(`cascadeStatus: "storesLoaded"`, 메시지만 "해당 국가에 등록된
  스토어가 없습니다.") — 네트워크/HTTP 실패만 `cascadeStatus: "error"` 로 간다. WinUI
  `FetchStoreListAsync` 와 동일한 구분.

### 오브제 매핑 — `localObjectId == 0` 휴리스틱

- `routes/backend-settings/mapping.ts` 의 `buildMappingRows` 가 `BackendSettingsViewModel
  .RefreshMappedServerObjects` 를 포팅한다. C# 은 `Dictionary<int,string>.FirstOrDefault` 가
  매치가 없을 때 `default(KeyValuePair<int,string>)` = `(0, null)` 을 돌려주는 것 때문에
  디바이스 id `0` 과 "매핑 없음" 을 구분하려고 `localObjectId == 0 && !mappings
  .ContainsKey(0)` 특례를 둬야 했다. `Array.find` 는 매치가 없으면 `undefined` 를 돌려주므로
  그 모호함이 애초에 없다 — 같은 결과 행을 더 적은 코드로 만든다. `mapping.test.ts` 가 네
  가지(매핑 없음 / 보통 매핑 / 디바이스 0 이 실제로 매핑됨 / 디바이스 0 이 *다른* 오브제에
  매핑됨)를 전부 구분해서 고정했다.
- 라이브 서버 오브제 목록은 `selectPc` 가 PC 를 선택하는 순간 캐시를 덮어쓴다(`pc.objects` 가
  있으면) — `OnSelectedServerPcChanged` + `RefreshMappedServerObjects` 와 동일한 타이밍.
  편집 다이얼로그가 없으므로 `MappingList` 는 읽기 전용이다.

### DTO / `ts-rs`

- 신규 DTO 10종(`BackendSettingsDto`, `BackendMappingEntryDto`, `BackendObjectSummaryDto`,
  `BackendSaveResultDto`, `BackendStoreSummaryDto`, `BackendPcSummaryDto`,
  `BackendStoreDetailDto`, `BackendLocalSnapshotDto`, `BackendFieldComparisonDto`,
  `BackendComparisonDto`) 모두 camelCase + 자기 파일 하나씩(`architecture.md` §3.2/§3.4 규칙).
  매핑은 `BTreeMap<i32,String>` 대신 `Vec<{ deviceId, objectId }>` 로 내보낸다 — `ts-rs` 가
  정수 키 맵을 다루기 애매하고, 매핑 리스트 UI 가 애초에 배열을 원한다.
- **앱 크레이트가 이 환경에서 빌드되지 않아**(9a–9g 와 동일한 `glib-2.0`/`pkg-config` 부재
  이유 — `sudo apt-get install pkg-config libglib2.0-dev` 시도 결과 패키지 저장소에 해당
  패키지가 없어 실패) `#[ts(export)]` 의 내보내기 테스트를 돌릴 수 없었다. 10개 `.ts` 파일은
  기존 `AppSettingsDto.ts` 등의 생성 형식(헤더 주석 + 단일 `export type` 줄)을 손으로 맞춰
  작성했다 — 앱 크레이트가 빌드되는 환경에서 `cargo test -p animatronics-control-center` 로
  재생성 결과와 바이트 단위로 일치하는지 확인 필요.
- `commands/backend.rs`/`state.rs`/`lib.rs`/`commands/mod.rs` 는 `rustfmt --check` 로
  파싱만 확인했다 — 타입 검증은 Windows/실기 빌드가 처음이다. 참조하는
  `acc-backend`/`acc-core` 쪽 타입(`BackendConfig`, `BackendServerCatalogClient`,
  `BackendSettings`, `ApiKeyStore` 등)은 각 크레이트의 `cargo check`/`cargo clippy` 로
  검증됐으므로, 남은 미검증 범위는 앱 크레이트가 그 타입들을 올바르게 조립했는지뿐이다.

### 이식하지 않은 것 / 남은 이연 (Phase 9h)

- 등록 위저드(3단계, `BackendRegistrationDialog`/`BackendRegistrationViewModel`, 513줄),
  오브제 매핑 편집 다이얼로그(`BackendObjectMappingDialog`/`BackendObjectMappingEditorViewModel`),
  API 키 시작 프롬프트(`BackendApiKeyPromptDialog`, `App.xaml.cs:39-63` → `App.tsx` 부트 훅),
  서버 모니터(`ServerMonitorPage`/`ServerMonitorViewModel`) — 작업 지시 범위 밖, 그대로
  `NOT_STARTED`.
- 백엔드 대시보드 동기화(5초 주기)와 전원 SSE 구독의 앱 시작/종료 시퀀스 연결은 Phase 10 그대로.
- `BackendConfig.api_key` 를 읽는 쪽(`build_config`)이 `KeyringApiKeyStore::load()` 의
  `Err` 를 빈 문자열로 접는다(`unwrap_or_default`) — 자격 증명 저장소 자체가 오류를 내도
  카탈로그 호출은 (인증 헤더 없이) 계속 시도한다. API 키가 없을 때 서버가 어차피 401 을
  주는 경로로 수렴하므로 실용적인 절충이라 판단했지만, 더 엄격하게 하려면 이 경우도
  `Err` 로 전파해야 한다.
- 실기 검증(Windows Credential Manager 로 저장한 키를 `api_key_get_presence` 가 읽는지,
  실제 백엔드 서버로 스토어/상세 조회, PC 메타데이터 PUT)은 미실시 — 이 샌드박스에는
  Windows 호스트도 도달 가능한 백엔드도 없다.

## Phase 9i verification

- Port written against `UI/Views/BackendRegistrationDialog.xaml` + `.xaml.cs`,
  `UI/ViewModels/BackendRegistrationViewModel.cs` (513줄), `UI/Views/BackendObjectMappingDialog
  .xaml` + `.xaml.cs`, `UI/ViewModels/BackendObjectMappingEditorViewModel.cs`,
  `UI/Views/BackendApiKeyPromptDialog.xaml` + `.xaml.cs`,
  `UI/ViewModels/BackendApiKeyPromptViewModel.cs`, `App.xaml.cs:39-65`; §4.2 item 9 의 나머지
  세 행(백엔드 등록 위저드 / 오브제 매핑 편집 다이얼로그 / API 키 시작 프롬프트)은 orchestrator
  검토 대기로 `TESTING` (2026-10-01 KST). 서버 모니터(§4.2 item 10), 운영시간, Phase 10
  백그라운드 서비스 기동 루프/SSE 연결은 작업 지시 범위 밖 — 그대로 `NOT_STARTED`/이연.
- `pnpm typecheck` → **PASS**, `pnpm lint` → **PASS**, `pnpm test` → **PASS**
  (225건 = 기존 178 + 신규 47: `RegistrationWizard/invariantFloat.test.ts` 8 /
  `RegistrationWizard/validation.test.ts` 5 / `RegistrationWizard/index.test.tsx` 4 /
  `mappingEditor.test.ts` 9 / `MappingDialog.test.tsx` 6 / `ApiKeyPromptDialog.test.tsx` 6 /
  `useBackendApiKeyBoot.test.tsx` 4 / `ServerPanel.test.tsx` +2 / `backendSettingsStore.test.ts`
  +5 — 9h 의 기존 네 패널 테스트는 전부 그대로 녹색).
- `cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee` → **PASS**(회귀 없음 —
  9h 와 마찬가지로 이번 작업도 네 크레이트의 기존 소스를 전혀 건드리지 않았다; 새 Rust 로직은
  전부 앱 크레이트의 `commands/backend.rs` 에 있다). `cargo check -p acc-backend -p acc-core`
  → **PASS**.
- `cargo clippy -p acc-core -p acc-backend -p acc-xbee --all-targets -- -D warnings` → **PASS**.
  `rustfmt --check` 는 이번에 수정한 `commands/backend.rs`/`lib.rs` 둘 다 통과(diff 없음) —
  같은 명령으로 `commands/device.rs` 에서 나온 diff 는 이 phase 가 건드리지 않은 파일의
  기존 포맷 드리프트이며 손대지 않았다.

### 등록 위저드 — 커맨드 6개 + `BackendStoreDetailDto` 확장

- `commands/backend.rs` 신규: `backend_create_store`/`backend_update_store`(Step 1),
  `backend_create_pc`/`backend_update_pc`(Step 2), `backend_create_object`/
  `backend_update_object`(Step 3) — 전부 9h 와 같은 패턴으로 매 호출마다 `BackendConfig` 를
  현재 설정 + 키링에서 즉석 조립하고 `BackendServerCatalogClient` 를 새로 구성한다(연결을
  들고 있지 않음). `create_*` 는 `BackendFetchResult` 실패를 `Err` 로, `update_*` 는
  `BackendSendResult` 를 `Ok(BackendMutationResultDto{success,message})` 로 그대로 넘긴다 —
  WinUI 가 업데이트 실패를 예외가 아니라 `StatusMessage` 로 처리하는 것과 동일한 구분
  (`ProcessStep1Async` 의 `if (!updateResult.Success) { StatusMessage = ...; return false; }`).
- `BackendStoreDetailDto` 에 `address`/`latitude`/`longitude`/`timezone` 4개 필드 추가(9h 는
  캐스케이드/비교 패널만 썼으므로 없었다) — 위저드의 `PopulateStoreEditFieldsAsync` 가 기존
  스토어를 수정할 때 이 네 값을 선행 조회로 채워야 해서다. 하위 호환: 기존 필드는 그대로,
  신규 필드는 끝에 추가 + `Option` 이라 기존 고정값(fixture)엔 `null` 만 추가하면 된다
  (`backendSettingsStore.test.ts` 두 곳 갱신).
- 신규 DTO 13종 모두 camelCase + 자기 파일(기존 10종 규칙 그대로):
  `BackendStoreOperateTimeDto`, `BackendStoreCreateRequestDto`, `BackendStoreUpdateRequestDto`,
  `BackendPcCreateRequestDto`, `BackendPcUpdateRequestDto`, `BackendTimeRangeDto`,
  `BackendFirmwareVersionDto`, `BackendObjectCreateRequestDto`, `BackendObjectUpdateRequestDto`,
  `BackendStoreCreateResponseDto`, `BackendPcAddResponseDto`, `BackendObjectCreateResponseDto`,
  `BackendMutationResultDto`. 9h 와 같은 이유로 앱 크레이트가 이 샌드박스에서 빌드되지 않아
  `#[ts(export)]` 를 실행할 수 없었고, 전부 손으로 생성 형식에 맞춰 작성했다 — 빌드되는
  환경에서 `cargo test -p animatronics-control-center` 로 재생성 결과와 일치하는지 확인 필요
  (9h 때부터 열려 있는 동일 미검증 항목).
- 위저드 자체(`routes/backend-settings/RegistrationWizard/`)는 WinUI 의
  `[ObservableProperty]` ~30개를 하나의 `useState<RegistrationFormState>` 객체로 모았다
  (다이얼로그가 열릴 때마다 새로 생성 — `new BackendRegistrationViewModel(...)` per open 과
  동일). `CanGoNext`/위도·경도 InvariantCulture 파싱은 순수 함수(`validation.ts`/
  `invariantFloat.ts`)로 뽑아내 다이얼로그를 마운트하지 않고도 유닛 테스트했다. 모드(select/
  new)는 매 단계 전환 시 `"select"` 로 리셋된다 — WinUI `GoNextAsync`/`GoBack` 모두
  `IsSelectMode = true` 로 되돌리는 것과 동일.
- `_suppressStoreCascade` 플래그는 포팅하지 않았다 — `HandleRegistrationResultAsync` 를
  `backendSettingsStore.applyRegistrationResult` 로 옮기면서 `selectStore`/`selectPc` 를
  속성 변경 핸들러가 아니라 평범한 비동기 함수로 직접 호출하니 재진입 방지 플래그가 애초에
  필요 없었다(9h 의 캐스케이드 상태 머신과 같은 결의 단순화).
- **부분 생성 롤백 없음은 WinUI 그대로 유지** — 3단계 중 한 단계가 서버에 생성을 마친 뒤
  다음 단계가 실패해도 이미 만들어진 Store/PC 는 그대로 남는다. 위저드 UI 에 경고 문구
  (`BackendRegistration_PartialCreateWarning`)를 상시 노출해 문서화했다(작업 지시의 risk #10
  기본값).
- `NewObjectScheduleFlag` 전용 UI 토글은 포팅하지 않았다 — WinUI 에서도 필수 입력 검사
  대상이 아니고, 신규 생성 요청의 `schedule_flag` 는 그 기본값 `false` 를 그대로 보낸다
  (단순화, `index.tsx` 주석에 기록).

### 오브제 매핑 편집 — 새 커맨드 없이 `backend_save_settings` 재사용

- `routes/backend-settings/mappingEditor.ts` 가 `BackendObjectMappingEditorViewModel` 을
  그대로 포팅: 서버 오브제를 object id 로 중복 제거(첫 항목 우선) 후 각 행에 현재 매핑을
  프리필하고, 더 이상 서버 목록에 없는 매핑은 별도 "missing" 섹션(device id 오름차순)으로
  분리. 저장 시 빈 Local ID = 그 매핑 삭제, 숫자가 아니면/중복되면 전체 저장을 거부
  (`WinUI 로컬 오브제 ID는 숫자로 입력해야 합니다.`/`중복된 WinUI 로컬 오브제 ID가 있습니다.` —
  WinUI 가 resw 를 거치지 않고 하드코딩한 문구를 그대로 쓰되, 이번엔 작업 지시에 따라 i18n
  키(`BackendMapping_Validation_*`)로 감싸 en/ko 둘 다 갖췄다).
- 저장은 전용 커맨드를 새로 만들지 않고 9h 의 `backend_save_settings` 를 재사용한다(작업
  지시가 명시적으로 허용). 유일한 동작 차이: WinUI `SaveObjectMappings` 는 설정 파일만 쓰지만,
  이 경로는 `save()` 와 같은 PC 메타데이터 PUT 을 매핑 저장 때도 한 번 더(멱등적으로, 같은
  이름/버전을) 쏜다 — 해롭지 않지만 1:1은 아니다(`backendSettingsStore.saveObjectMappings` 의
  주석에 기록).

### API 키 시작 프롬프트 — `App.tsx` 부트 훅 + Phase 10 게이트

- `shell/useBackendApiKeyBoot.ts` 가 마운트 시 `api_key_get_presence` 를 1회 호출해
  `App.xaml.cs:39-65` 의 부팅 분기를 재현한다 — 키가 없으면 프롬프트를 띄우고, 있으면 조용히
  `backendSettingsStore.backendTasksAllowed` 를 `true` 로 세팅한다. `XamlRoot` 준비를
  기다리는 코드는 React 포털 다이얼로그에 해당 사항 없음(작업 지시대로 생략).
  `ApiKeyPromptDialog` 는 저장(`BackendApiKeyPrompt_SaveButton` = "저장") 이 실제로
  `apiKeyPresent` 를 `true` 로 만든 경우에만 게이트를 열고 닫는다 — **WinUI 보다 한 단계
  더 정직**: WinUI 는 `dialog.ApiKey` 를 무조건 `BackendApiKeyStore` 에 써버리지만, 이
  포트는 `api_key_set` 이 실제로 실패(키링 오류 등)하면 다이얼로그를 열어둔 채 에러를 보여준다
  (네트워크/백엔드 불가용 시 가짜 성공을 만들지 않는다는 9h/작업 지시의 원칙을 키링에도
  적용). "나중에"/닫기는 게이트를 `false` 로 둔 채 닫기만 한다.
- `backendTasksAllowed` 는 `backendSettingsStore` 의 평범한 상태 필드 —
  `useBackendSettingsStore.getState().backendTasksAllowed` 로 Phase 10 이 WinUI 부팅 순서를
  다시 읽지 않고 바로 분기할 수 있다. 부팅 시점의 1회성 판단이라 이후 `ConnectionSection` 에서
  키를 바꿔도 역행해서 다시 켜지지 않는다 — `App.xaml.cs` 의 `StartBackendServices()` 가
  `OnLaunched` 안에서만 호출되는 것과 동일한 타이밍.
- 입력 중인 평문 키는 `ApiKeyPromptDialog` 의 로컬 `useState` 에만 있고, 제출 즉시(성공/실패
  무관) 비운다 — `ConnectionSection` 의 `apiKeyInput` 과 같은 패턴. `ApiKeyPromptDialog
  .test.tsx` 가 제출 전/후 모두 DOM에 평문이 없음을 고정했다.

### 이식하지 않은 것 / 남은 이연 (Phase 9i)

- 서버 모니터(§4.2 item 10, `ServerMonitorPage`/`ServerMonitorViewModel`), 운영시간 — 작업
  지시 범위 밖, 그대로 `NOT_STARTED`.
- Phase 10 백그라운드 서비스 기동 루프(`StartBackendServices` 의 `IBackendPowerSseService`/
  `IBackendDashboardSyncService`/`IOperatingHoursAutoSyncService` 기동 및 SSE 연결)는 게이트
  (`backendTasksAllowed`)만 마련했을 뿐 실제 기동 로직은 전혀 연결하지 않았다 — 작업 지시의
  명시적 제외 대상.
- `backend_update_store`/`backend_update_pc`/`backend_update_object` 는 전부 "소프트 실패"
  (`BackendMutationResultDto{success:false,...}`) 로만 보고하고 커맨드 자체는 `Err` 가 되지
  않는다 — WinUI 와 동일하지만, 네트워크 완전 단절처럼 응답조차 못 받는 경우와 서버가 4xx/5xx
  로 명시적으로 거부한 경우를 호출부가 구분하지 못한다(`BackendSendResult.status_code` 를
  프런트까지 내려주면 구분 가능, 이번 단계에선 생략).
- 실기 검증(실제 백엔드로 Store/PC/Object 생성·수정, Windows Credential Manager 경로의 API
  키 시작 프롬프트 수동 확인)은 미실시 — 이 샌드박스에는 Windows 호스트도 도달 가능한
  백엔드도 없다.

## Phase 9j verification

- Port written against `UI/Views/ServerMonitorPage.xaml` + `.xaml.cs`,
  `UI/ViewModels/ServerMonitorViewModel.cs`, `ServerMonitorViewModelTests.cs` (이식),
  `ServerMonitorPageXamlTests.cs`(이식 불가 — XAML 구조 테스트), Phase 7의
  `acc-backend::{BackendTrafficTap, BackendTrafficState, BackendTrafficEntry,
  BackendTrafficCounts, BackendTrafficSnapshot, TrafficTap}`. §4.2 item 10 행을
  `NOT_STARTED` → `TESTING` 으로 갱신(2026-10-02 KST). 운영시간(§4.2 item 11), Release Notes
  (§4.2 item 12), Phase 10 백그라운드 서비스 기동 루프/SSE 연결, 설정 저장 실패 토스트는
  작업 지시 범위 밖 — 그대로 `NOT_STARTED`/이연.
- `pnpm typecheck` → **PASS**, `pnpm lint` → **PASS**, `pnpm test` → **PASS**
  (245건 = 기존 225 + 신규 20: `lib/backendTraffic.test.ts` 8 / `stores/serverMonitorStore
  .test.ts` 7 / `routes/server-monitor/ServerMonitorPage.test.tsx` 5 — 9i 까지의 225건은
  전부 그대로 녹색).
- `cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee` → **PASS**(회귀 없음 —
  이번 작업도 네 크레이트의 기존 소스를 전혀 건드리지 않았다; 새 Rust 로직은 전부 앱
  크레이트의 `commands/server_monitor.rs`/`commands/backend.rs`/`state.rs`/`lib.rs` 에 있다).
  `cargo clippy -p acc-core -p acc-backend -p acc-xbee --all-targets -- -D warnings` → **PASS**.
- 앱 크레이트가 이 환경에서 여전히 빌드되지 않아(9a–9i 와 동일한 `glib-2.0`/`pkg-config` 부재 —
  `sudo apt-get install pkg-config libglib2.0-dev` 재시도 결과도 동일하게 패키지 저장소에
  없음) `cargo check -p animatronics-control-center`/`#[ts(export)]` 를 실행할 수 없었다.
  `rustfmt --check`로 이번에 수정/신규 작성한 `commands/server_monitor.rs`,
  `commands/backend.rs`, `state.rs`, `lib.rs`, `commands/mod.rs` 는 전부 diff 없이 통과
  (`commands/device.rs` 에서 나오는 드리프트는 이 phase 가 건드리지 않은 기존 포맷 차이이며
  손대지 않았다). 참조하는 `acc-backend` 쪽 타입(`BackendTrafficTap`/`BackendTrafficEntry`/
  `BackendTrafficCounts`/`BackendTrafficSnapshot`/`TrafficTap`/`HttpMethod`)은 크레이트의
  `cargo test`/`cargo clippy` 로 검증됐으므로, 남은 미검증 범위는 9h/9i 때와 동일하게 앱
  크레이트가 그 타입들을 올바르게 조립했는지뿐이다.
- 신규 DTO 5종(`BackendTrafficPhaseDto`, `BackendTrafficEntryDto`, `BackendTrafficCountsDto`,
  `BackendTrafficStatusDto`, `BackendTrafficBatchDto`) 모두 camelCase + 자기 파일, 기존
  10여종과 같은 생성 형식(헤더 주석 + 단일 `export type`/`export enum`-style 유니온)으로
  손으로 작성 — 앱 크레이트가 빌드되는 환경에서 `cargo test -p animatronics-control-center`
  로 재생성 결과와 일치하는지 확인 필요(9h 때부터 열려 있는 동일 미검증 항목).

### Rust — 공유 tap + `traffic_backend_*` 3개 커맨드

- `AppState`(`state.rs`)에 `backend_traffic: Arc<acc_backend::BackendTrafficTap>` 필드 추가,
  `AppState::new` 에서 생성. `commands/backend.rs` 의 catalog 커맨드 9곳 전부
  (`backend_save_settings`/`backend_get_store_list`/`backend_get_store_detail`/
  `backend_create_store`/`backend_update_store`/`backend_create_pc`/`backend_update_pc`/
  `backend_create_object`/`backend_update_object`) 가 `BackendServerCatalogClient::new(...,
  None)` 대신 새 헬퍼 `traffic_tap(&state)`(`Some(state.backend_traffic.clone())`)를 넘긴다 —
  이제 실제 카탈로그 호출이 성공하든 실패하든 전부 탭에 기록되어 서버 모니터가 본다.
- 신규 `commands/server_monitor.rs`: `traffic_backend_snapshot`(상태+카운트+엔트리 한 번에),
  `traffic_backend_clear_counts`(카운트만, 엔트리 보존 — `BackendTrafficTap::clear_counts` 가
  이미 크레이트 테스트로 고정), `traffic_backend_demo_record`(동기 요청/응답 1쌍을 탭에
  기록 — 실제 서버 접촉은 절대 하지 않으며 메시지에 "demo traffic, no server contacted" 를
  명시해 가짜 성공처럼 보이지 않게 함).
- `run_backend_traffic_emit_loop`(`lib.rs` 의 `setup()` 에서 기동): 75ms 마다
  `BackendTrafficTap::change_count()` 를 폴링해 바뀐 경우에만 `backend://traffic-changed` 로
  전체 배치(`BackendTrafficBatchDto`)를 emit — 시리얼 모니터의 `run_flush_loop` 처럼 레코드를
  드레인/배칭할 필요는 없다(링이 최대 100건이라 스냅샷 자체가 가벼움); 폴링만 배칭해서 버스트
  중 매 레코드마다 emit 하지 않도록 한다. `shell/useTrafficEvents.ts`/`stores/trafficStore.ts`
  가 이미 기대하던 페이로드 없는 "pulse" 구독과도 호환 — 리스너는 페이로드를 쓰지 않고
  이벤트 발생 자체만 본다.
- `BackendTrafficStatusDto` 에 `serverUrl` 필드를 얹어 `backend_get_settings` 를 한 번 더
  부르지 않고 상태 패널의 Server URL 행까지 한 트립으로 해결(작업 지시가 "스냅샷의 얇은
  필드" 로 명시적으로 허용한 선택).

### 프런트엔드 — `routes/server-monitor/`

- `ServerMonitorPage.tsx` + `StatusPanel`/`CountCards`/`TrafficList`/`TrafficRow`/`Toolbar`/
  `export.ts`/`useServerTrafficEvents.ts` + `stores/serverMonitorStore.ts`. 스텁
  `index.tsx` 를 실제 페이지로 교체.
- **동기화 전략은 WinUI 의 `SyncTrafficEntries` 프리픽스 diffing 대신 전체 교체** — 문서화된
  의도적 단순화(작업 지시가 "≤100건이면 전체 교체 허용"으로 명시). 시리얼 모니터의
  10,000행 가상 리스트가 "트리밍 시 깜빡임"을 피하려 diffing 을 유지하는 것과 달리, 백엔드
  탭은 링이 최대 100건이고 REST 호출 빈도가 낮아 전체 교체의 비용이 무시할 만하다.
- 트래픽 리스트는 `@tanstack/react-virtual` 재사용(패턴은 시리얼 모니터와 동일), 엔트리가
  바뀔 때마다 스크롤을 맨 아래로 고정(`ScrollTrafficListToLastItemAfterLayout` 대응).
  Time/Phase/Method/Path/Status/Duration/Message 7열, 포맷은 `lib/backendTraffic.ts`
  (`timestampText`=`HH:mm:ss.fff`, `dateTimeText`=`yyyy-MM-dd HH:mm:ss`, 상태/소요시간은
  없으면 `"-"`).
- Connection 행의 "Online"/"Offline" 은 와이어로 내려오는 문자열이 아니라
  `status.isServerOnline` 불리언을 i18n 키(`ServerMonitor_Status_Online/Offline`)로 매핑한
  값 — 언어를 바꿔도 판정 로직은 그대로, 라벨만 바뀐다.
- 선택(복수)은 `ServerTrafficEntryViewModel` 객체 참조 대신 `entries` 배열의 인덱스
  `Set<number>` 로 구현(전체 교체 전략과 짝) — "Copy selected" 버튼은 아무것도 선택되지
  않으면 비활성화.
- 툴바: Copy all/Copy selected(클립보드) 는 WinUI 최소 요건, Save(파일, `traffic_export_log`
  재사용 — 시리얼 모니터와 동일 패턴으로 `fs` scope 확장 없이 사용자가 고른 경로에 씀)와
  Demo(`traffic_backend_demo_record` 1회 호출)는 작업 지시가 허용한 추가 기능.
- TSV 포맷은 `lib/backendTraffic.ts::formatTrafficEntries` — 레거시
  `ServerMonitorViewModelTests.FormatTrafficEntries_ProducesTabSeparatedCopyText` 픽스처를
  바이트 단위로 고정(헤더/구분자/`NormalizeCell`/`TrimEnd` 전부). en/ko i18n 키 26개 추가,
  양쪽 키 집합 동일(275개로 증가) 확인.

### 이식하지 않은 것 / 남은 이연 (Phase 9j)

- 운영시간(§4.2 item 11), Release Notes(§4.2 item 12), Phase 10 백그라운드 서비스 기동
  루프(`StartBackendServices`)/SSE 연결, 설정 저장 실패 토스트 — 작업 지시 범위 밖, 그대로
  `NOT_STARTED`.
- 실기 검증(실제 백엔드 트래픽이 탭을 거쳐 페이지에 뜨는지, 긴 세션에서 100건 링 롤오버가
  화면에서 매끄러운지)은 미실시 — 이 샌드박스에는 도달 가능한 백엔드가 없다. `traffic_backend
  _demo_record` 로 로컬 수동 확인만 가능.

---

## Phase 9k verification

- Port written against `UI/Views/OperatingHoursSyncPage.xaml` + `.xaml.cs`,
  `UI/Views/OperatingHoursCompareDialog.xaml` + `.xaml.cs`,
  `UI/ViewModels/OperatingHoursSyncViewModel.cs`, `Infrastructure/OperatingHoursSource.cs`
  (`OperatingHoursCache.cs`/`ops_cache.rs` 는 Phase 8 `DONE` 그대로 재사용),
  `Infrastructure/OperatingHoursDeviceSyncService.cs`, `Core/OperatingHours/
  OperatingHoursSchedule.cs`(`FromStoreDetail`/`ComputeChecksum`), `Infrastructure/
  SerialService.cs`의 Set/Get 운영시간 두 메서드. §6 네 행(서버 패널/장치 패널/비교
  다이얼로그/한국어 하드코딩) 을 `NOT_STARTED` → `TESTING` 으로 갱신(2026-10-02 KST). 헤더
  뒤로 버튼(§6 행 234)은 그대로 `BLOCKED` — 핸들러가 WinUI 원본에서도 연결된 적이 없어 고칠지
  말지 사용자 확인이 필요하고, 이번 작업 범위에서도 의도적으로 손대지 않았다(버튼 자체를
  렌더링하지 않음 — "동작하지 않는 장식 버튼"보다 "버튼 없음"을 선택).
- **R6 체크섬 비대칭 보존**: `acc-backend::operating_hours::schedule_from_store_detail` 은
  서버가 보낸 실제 `timezone`/`modified_at` 으로 체크섬을 계산하고(`FromStoreDetail` 경로),
  `commands/ops.rs::schedule_for_device_push` (`BuildScheduleFromServerDays` 포트)는 항상
  `timezone=None, modified_at=None` 으로 계산한다 — 장치 SET_OPERATE_TIME 검증은 후자만
  쓴다. `crates/acc-backend/src/operating_hours.rs` 에 두 체크섬이 (a) 메타데이터가 있으면
  다르고 (b) 둘 다 없으면 같다는 것을 고정하는 핀 테스트 2건(`r6_checksum_asymmetry_is_
  preserved`, `r6_asymmetry_collapses_when_store_has_no_metadata`) 추가. 아무도 "통일해서
  고치면" 이 두 테스트가 먼저 깨진다.
- **diff 판정은 분(minute) 기준으로 통일** — 백엔드 `commands/ops.rs::day_diff_fields`
  (compare 커맨드 2종이 공유)와 프런트 `operatingHoursStore.ts::computeIsDiff`(장치 패널의
  즉시 하이라이트) 둘 다 `OperatingHoursDay` 의 `open_minutes`/`close_minutes`/`is_closed()`
  를 직접 비교한다 — WinUI 가 장치 패널(`ComputeIsDiff`)과 비교 다이얼로그(`BuildCompareResult`
  의 `diffFields`)에서 표시 문자열(`"HH:mm"`)을 따로따로 왕복시켜 같은 판정을 두 번 다르게
  구현했던 것과 달리, 포트는 한 곳(백엔드)과 한 곳(프런트, 장치 패널 전용)으로만 존재한다.
- **Rust**: 신규 `crates/acc-backend/src/operating_hours.rs`(`schedule_from_store_detail`/
  `operate_times_from_days`, 7 테스트 — 매핑/중복일/빈 목록/형식 오류/왕복/R6 핀 2건), 신규
  `src/commands/ops.rs`(7개 커맨드: `ops_load_from_server`/`ops_push_to_server`/
  `ops_send_to_device`/`ops_send_to_device_range`/`device_get_operating_hours`/
  `ops_compare_device`/`ops_compare_device_range`). `AppState` 에 `operating_hours_cache_file`
  필드 추가(`backend_settings_file` 과 같은 패턴). `commands/backend.rs` 의 `traffic_tap`/
  `build_config` 를 `pub(crate)` 로 열어 `ops.rs` 가 재사용(카탈로그 클라이언트 중복 생성
  방지, Phase 9j 트래픽 탭 배선 유지). GET/SET_OPERATE_TIME 전용 `acc_xbee::SerialService`
  메서드는 **의도적으로 추가하지 않음** — `commands/files.rs` 의 GET_FILE/SAVE_FILE/
  VERIFY_FILE 과 동일하게, 패킷은 커맨드 레이어에서 `encode_set_operate_time`/
  `encode_get_operate_time` 으로 짓고 `SerialService::send_binary_query` + `acc_protocol::
  firmware::try_ok_payload` 로 받는다(이미 있는 범용 헬퍼 재사용, 새 추상화 없음). 타임존
  오프셋은 `acc_core::timezone::find_by_time_zone_id_or_default` + `AppState::time
  .utc_now()`(SNTP 보정 시계) — PING 페이로드가 이미 쓰는 것과 같은 조합.
- `cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee` → **PASS**, 516 테스트
  (acc-backend 108 = 기존 101 + 신규 7 / acc-core 151 / acc-protocol 156 / acc-xbee 101,
  뒤 세 크레이트는 이번 phase 가 소스를 건드리지 않아 회귀 없음).
  `cargo clippy -p acc-core -p acc-backend -p acc-xbee --all-targets -- -D warnings` → **PASS**.
  `cargo clippy -p acc-protocol` 은 Phase 5a 의 기존 `firmware_file_truncation.rs`
  `assertions_on_constants` 린트가 그대로 발생(이번 작업이 그 파일을 건드리지 않아 선행
  조건이라 판단, 차단하지 않음 — 작업 지시의 명시적 허용 사항).
- 앱 크레이트는 이 환경에서 여전히 빌드되지 않음(9a–9j 와 동일한 `glib-2.0`/`pkg-config`
  부재, `apt-get install` 도 권한 없음으로 재확인). `rustfmt --edition 2021 --check` 로
  `commands/ops.rs`, `crates/acc-backend/src/operating_hours.rs`, `state.rs`,
  `commands/backend.rs`, `lib.rs`, `commands/mod.rs`, `crates/acc-backend/src/lib.rs` 는 전부
  diff 없이 통과(`commands/device.rs` 에서 나오는 드리프트는 이 phase 가 건드리지 않은 기존
  포맷 차이). `ops.rs` 가 참조하는 모든 타입/함수 시그니처는 각 크레이트 소스를 직접 읽어
  손으로 대조했고, 네 크레이트의 `cargo test`/`cargo clippy` 로 그 타입들 자체는 검증됐다 —
  남은 미검증 범위는 9h–9j 와 동일하게 "앱 크레이트가 그 타입들을 올바르게 조립했는지"뿐이다.
- 신규 DTO 8종(`OperatingHoursDayDto`, `OperatingHoursScheduleDto`,
  `OperatingHoursLoadResultDto`, `OperatingHoursDeviceScheduleDto`,
  `OperatingHoursDeviceReadDto`, `OperatingHoursWriteResultDto`,
  `OperatingHoursCompareDayDto`, `OperatingHoursCompareResultDto`) 모두 camelCase + 자기
  파일로 손으로 작성(ts-rs 미실행 사유는 위와 동일) — 앱 크레이트가 빌드되는 환경에서
  재생성 결과와 일치하는지 확인 필요(9h 때부터 열려 있는 동일 미검증 항목).

### 프런트엔드 — `routes/operating-hours/`

- 스텁 `index.tsx`("Operating hours (Phase 5+)")를 실제 페이지로 교체:
  `OperatingHoursPage.tsx` + `ServerPane.tsx`/`DevicePane.tsx`/`CompareDialog.tsx` +
  `dayMeta.ts`(`OpsDayMeta` 포트, 월~일 고정 순서) + `time.ts`(분 ↔ `"HH:mm"` 왕복) +
  `stores/operatingHoursStore.ts`. `TimePicker` → `<input type="time">`, "휴무" 토글 →
  `Switch`. 비교 다이얼로그는 `components/ui/dialog.tsx`(기존, Radix 無) 재사용 + 전용
  `Accordion` 컴포넌트가 없어 `FileTree.tsx` 와 같은 방식(로컬 `useState` + `lucide-react`
  `ChevronDown`/`ChevronRight`)으로 행별 확장/축소 직접 구현.
- 서버 패널 로드/저장은 상태 머신이 아니라 `loadStatus: "idle"|"loading"|"loaded"|"error"` +
  `isFromCache: boolean` 두 필드로 — `backendSettingsStore` 의 `cascadeStatus` 패턴을
  그대로 쓰기엔 운영시간 쪽 분기가 그만큼 많지 않아 단순화. 캐시 폴백은 상태 문구에 섞지
  않고 별도 배너(`OperatingHours_Server_LoadedFromCache`)로 유지 — 지나치다 놓치기 쉬운
  정보라 판단.
- 장치 패널의 "불러온 적 없음" 기본값은 요일별 `hasData: false` + `"--:--"` 렌더로 표현(C#
  의 `"--:--"` 플레이스홀더와 동일), 상태 배지는 `idle`/`ok`/`diff`/`err` 네 값
  (`DeviceStatusBadge`) — 하이라이트 색은 Tailwind 임의값으로 WinUI 컨버터의 색을 그대로
  옮김(`OpsCompareStatusToBrushConverter`/`OpsDeviceStatusBadgeToBrushConverter`).
- 비교 다이얼로그 요약 문구(`{{count}}개 요일 차이 · {{days}}` 등)와 통계 4칸(검사
  장치/일치/불일치/응답없음)은 `OperatingHoursCompareDialog.xaml` 그대로 포트. 배치
  푸터의 "· {{error}} 응답없음" 부분은 **단순화**: WinUI 는 `errCount > 0` 일 때만 그
  구절을 붙였지만 포트는 항상 붙인다(0 이어도 "· 0 응답없음" 표시) — i18n 보간에 조건부
  구절을 넣는 복잡도 대비 얻는 게 적다고 판단한 의도적 단순화, 정보 손실은 없음.
  `ServerDays`와의 비교 시트 서버/장치 값 포맷(`"HH:mm – HH:mm"`/"휴무"/"—")은 `OpsCompareDay
  Diff`/`BuildCompareResult` 그대로.
- 헤더 뒤로 버튼은 **렌더링하지 않음**(BLOCKED 항목 그대로 이연, 위 참고) — 장식용 비활성
  버튼도 만들지 않았다. 60초 자동 동기화 카운트다운 배지(`ops://autosync-countdown`,
  §6 행 254)와 매시 정각 자동 동기화 루프(`OperatingHoursAutoSyncService`, §6 행 248)는
  Phase 10 범위라 **구현하지 않음** — 작업 지시가 명시적으로 금지한 "백그라운드 자동
  동기화 태스크 기동"에 해당하므로 스텁조차 추가하지 않았다(해로운 것보다 없는 편이 낫다고
  판단).
- i18n: `OperatingHours_*` 키 59개를 en/ko 양쪽에 동일한 집합으로 추가(`en.json`
  334개로 증가). 요일 라벨 7개, 서버/장치/비교 패널 문구, compare 상태 태그(일치/불일치/
  응답없음), diff 필드 라벨(휴무여부/오픈/마감) 전부 포함. `AppShell.tsx` 의
  `OperatingHours_Title` 은 `defaultValue` 폴백이 여전히 붙어 있는데, 이는 placeholder
  가 아니라 다른 네비 항목(`ServerMonitor_Title`, `BackendSettings_Title`)과 동일한 기존
  하우스 컨벤션이라 그대로 둠.
- `pnpm typecheck` → **PASS**, `pnpm lint` → **PASS**, `pnpm test` → **PASS** (266건 = 기존
  245 + 신규 21: `stores/operatingHoursStore.test.ts` 15 / `routes/operating-hours/
  OperatingHoursPage.test.tsx` 2 / `routes/operating-hours/CompareDialog.test.tsx` 4 — 9j
  까지의 245건은 전부 그대로 녹색).

### 이식하지 않은 것 / 남은 이연 (Phase 9k)

- 운영시간 헤더 뒤로 버튼(§6 행 234) — `BLOCKED` 그대로, 버그 수정 여부 사용자 확인 필요.
- Release Notes(§4.2 item 12) — 작업 지시 범위 밖, `NOT_STARTED`.
- Phase 10 백그라운드 루프: `OperatingHoursAutoSyncService`(매시 정각 자동 동기화)와
  60초 카운트다운 배지(`ops://autosync-countdown`) — 작업 지시가 "프런트 전용 스텁도
  백엔드 자동 동기화 태스크를 기동해서는 안 된다"고 명시했고, 이번 포트는 스텁조차 넣지
  않았다. `NOT_STARTED` 그대로.
- 설정 저장 실패 토스트, XBee 전용 연결 표면, 터미널/로그 탭 삭제 — 범위 밖, 그대로.
- 실기 검증(실제 장치에 SET/GET_OPERATE_TIME 왕복, 실제 백엔드 스토어의 `operate_times`
  읽기/쓰기)은 미실시 — 이 샌드박스에는 도달 가능한 장치도 백엔드도 없다. 가상 장치
  경로(`acc-core::virtual_device` 의 SET/GET_OPERATE_TIME 핸들러, Phase 5c 부터 `DONE`)와
  `acc-backend` 의 레코딩 페이크 기반 크레이트 테스트로만 검증됐다.

---

## Phase 9l verification

- Port written against `Core/Utilities/ReleaseNotesCatalog.cs`, `Core/Models/ReleaseNote.cs`,
  `UI/ViewModels/ReleaseNotesViewModel.cs`, `UI/Views/ReleaseNotesWindow.xaml` + `.xaml.cs`,
  `UI/Helpers/ReleaseNotesWindowHost.cs`(참고만 — **R9**: 별도 창을 열지 않으므로 포트 대상
  아님), `ReleaseNotesCatalogTests.cs` → Vitest. §6 행 **릴리즈 노트 창** 을 `NOT_STARTED` →
  `TESTING` 으로 갱신(2026-10-02 KST). 운영시간 헤더 뒤로 버튼은 그대로 `BLOCKED`(손대지
  않음), Phase 10/XBee 전용 연결 표면/설정 저장 실패 토스트/터미널·로그 탭 삭제는 범위 밖.
- **R9 단일 창**: WinUI 는 `ReleaseNotesWindowHost` 로 별도 `Window`(`WebviewWindow` 상당)를
  단일 인스턴스로 열고 다시 누르면 `Activate()` 만 했다. 포트는 두 번째 webview를 전혀
  띄우지 않고 기존 스텁 라우트 `/release-notes`(이미 `App.tsx`/`TitleBar.tsx` 에 배선되어
  있던 것, 9a)를 실제 페이지로 교체했을 뿐 — 셸(사이드바+타이틀바) 안에서 열리고 "닫기"는
  `navigate(-1)` 로 이전 라우트로 돌아간다. 시리얼 모니터처럼 "새 창으로 열기" 보조 경로를
  추가해야 할 요구가 작업 지시에 없어 만들지 않았다(불필요한 사전 추상화 금지).
- **글리프 16종 재매핑**: `Core/Utilities/ReleaseNotesCatalog.cs` 의 Segoe Fluent Icons
  비가시 리터럴 16개(Shield/Sync/Warning/File/Play/Repeat/Settings/Theme/Filter/Power/Clock/
  Cloud/View/Error/Plug/Edit)는 `src/data/release-notes.ts` 에 안정적인 키 문자열(`"shield"`
  등)로만 저장하고, `routes/release-notes/icons.ts` 의 `RELEASE_NOTE_ICONS` 레코드가
  `lucide-react` 컴포넌트로 매핑한다 — React 트리에는 원본 글리프 코드포인트가 전혀 들어가지
  않는다. `Play`(`GlyphPlay`)는 원본 카탈로그에서도 어떤 항목에도 쓰이지 않지만 타입/매핑
  모두에 포함시켜 16종을 그대로 보존했다.
- **"최신==앱버전" 검사 — 버전 자릿수 불일치 정규화**: `tauri.conf.json`/`package.json` 은
  3자리 semver(`1.1.17`)이고 포트된 카탈로그는 레거시 그대로 4자리
  WinUI/MSIX 버전(`1.1.17.1`)을 유지한다(의도적으로 카탈로그 이력은 건드리지 않음 — 작업
  지시가 "카탈로그 이력을 그대로 유지하고 비교만 정규화"를 선호한다고 명시). `data/
  release-notes.ts::versionsMatch(appVersion, catalogVersion)` 가 두 버전 문자열의 앞
  3자리(`major.minor.patch`)만 비교해 "1.1.17" ↔ "1.1.17.1" 을 같은 것으로 본다 —
  `ReleaseNotesViewModel.IsSelectedInstalled`(정확히 같은 문자열 비교, WinUI 쪽은 버전
  체계가 하나뿐이라 가능했던 방식)의 의도를 두 체계 사이에서 보존한 것. `findReleaseNote`
  (정확 일치, WinUI `Find` 그대로)와 `findReleaseNoteForAppVersion`(접두 비교, 기본 선택/
  배지 전용)을 분리해 두 용례를 섞지 않았다.
- `ReleaseNotesCatalogTests.Latest_MatchesManifestVersion`(Package.appxmanifest 버전과
  카탈로그 맨 앞 항목 비교)은 `release-notes.test.ts` 의 "latest matches the app's version
  source" 테스트로 포트 — manifest 대신 `tauri.conf.json` 을 **디스크에서 직접 읽어서**
  비교한다(정적 import 가 아님: `tsconfig.json` 의 `include: ["src"]` 밖에 있는 파일이라
  정적 import 시 `pnpm typecheck` 가 깨진다). 나머지 5건(정렬/중복/4자리+ISO 형식/
  headline+items 비어있지 않음/이력 전체 커버/`Find` null 처리)은 그대로 1:1 포트.
- 프런트엔드: 스텁 `routes/release-notes/index.tsx`("Release notes (Phase 5+)")를
  `ReleaseNotesPage.tsx` + `VersionList.tsx`(버전 목록, 날짜 포함) + `ReleaseNoteDetail.tsx`
  (헤드라인/날짜/아이콘+제목+본문 항목) + `icons.ts` 로 교체. 기본 선택은
  `findReleaseNoteForAppVersion(appVersion) ?? latestReleaseNote` — 뷰모델 생성자의
  `Find(installedVersion) ?? Releases[0]` 과 동일한 우선순위. `app_version`
  IPC(`ipc/app.ts::getAppVersion`, 9a 부터 기존)를 그대로 재사용, 새 커맨드 없음.
  "현재 설치됨" 배지는 `isInstalled` bool 하나로 뷰모델의 `IsSelectedInstalled` 를 대체.
  UI 크롬(제목/닫기/배지)은 en/ko 키 3개(`ReleaseNotes_Title/Close/InstalledBadge`) 추가,
  양쪽 키 집합 동일(337개로 증가). 본문 Korean copy(headline/title/body)는 작업 지시대로
  i18n 을 거치지 않고 카탈로그 원문 그대로 유지 — 제품 이력이라 번역하지 않는다.
- `pnpm typecheck` → **PASS**, `pnpm lint` → **PASS**, `pnpm test` → **PASS** (279건 = 기존
  266 + 신규 13: `data/release-notes.test.ts` 8 / `routes/release-notes/
  ReleaseNotesPage.test.tsx` 5 — 9k 까지의 266건은 전부 그대로 녹색).
- `cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee` → **PASS**, 516 테스트
  (회귀 없음 — 이번 phase 는 Rust 소스를 전혀 건드리지 않았다. `app_version` 커맨드는
  9a 부터 기존). `cargo clippy -p acc-core -p acc-backend -p acc-xbee --all-targets --
  -D warnings` → **PASS**.
- 앱 크레이트는 이 환경에서 여전히 빌드되지 않음(9a–9k 와 동일한 `glib-2.0`/`pkg-config`
  부재) — 이번 phase 는 애초에 Rust 를 건드리지 않아 영향 없음.

### 이식하지 않은 것 / 남은 이연 (Phase 9l)

- 운영시간 헤더 뒤로 버튼(§6 행 234) — `BLOCKED` 그대로, 사용자 확인 필요(이번 phase 는
  건드리지 않음).
- Phase 10 백그라운드 서비스/SSE/`OperatingHoursAutoSyncService`/모니터링 서비스 기동 — 범위
  밖, 그대로 `NOT_STARTED`.
- XBee 전용 연결 설정 화면, 설정 저장 실패 토스트, 터미널/로그 탭 삭제 — 범위 밖, 그대로.
- Phase 12 업데이터 패키징 — 범위 밖. 버전 단일 출처는 `tauri.conf.json`/`app_version` 로
  유지(이번 phase 가 새로 추가한 것은 없음, 기존 9a 배선 재사용).
- 시리얼 모니터처럼 "새 창으로 열기" 보조 경로는 만들지 않았다 — 작업 지시가 R9 로 단일
  라우트를 명시했고, 요구되지 않은 기능이라 추가하지 않음.
- 실기 검증(실제 Windows 패키지 버전 범프 시 카탈로그 추가를 깜빡했을 때 회귀 테스트가
  실제로 잡아주는지, 실제 타이틀바 배지 클릭→라우트 전환의 수동 확인)은 미실시 — 이
  샌드박스에는 빌드된 앱도 Windows 호스트도 없다. `pnpm test`/`pnpm typecheck` 로만 검증.

## Phase 10 verification

> **Superseded (2026-11-09, 2cb5840):** 아래 기록의 `OperatingHoursAutoSyncService` 이식(`acc-backend::ops_autosync`,
> 세 번째 백엔드 태스크, 매시 정각 동기화)은 이후 제거됐다. 백엔드 서비스는 SSE·대시보드 동기화 2개이고, 운영시간은
> 전송 버튼을 눌렀을 때만 장치에 쓰인다 (§7 "운영시간 자동 동기화" 행,
> `acc-backend/tests/no_auto_operating_hours_send.rs`). 이 절은 당시 기록으로 남긴다.

Phase 10 **1차 슬라이스** — `migration-plan.md` Phase 10 / `architecture.md` §9 의 "백엔드
백그라운드 서비스 3개"를 앱 시작/종료 시퀀스에 붙이는 일. §9 의 14개 항목 전수가 아니다
(이미 끝난 FE 타이머/링크 계층 항목과 장치·모터 폴링은 아래 "이연" 참고).

### 명령어

```bash
cd app && pnpm typecheck && pnpm lint && pnpm test
cd src-tauri
cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee
cargo clippy -p acc-core -p acc-backend -p acc-xbee --all-targets -- -D warnings
```

- `pnpm typecheck` → **PASS**, `pnpm lint` → **PASS**, `pnpm test` → **PASS** (284건 = 기존
  279 + 신규 5: `shell/useBackendServices.test.tsx`. 9l 까지의 279건은 전부 그대로 녹색).
- `cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee` → **PASS**, 540건
  (기존 516 + 신규 24: `tests/dashboard_sync.rs` 8 / `tests/ops_autosync.rs` 7 /
  `tests/service_supervisor.rs` 9 — 전부 `acc-backend`).
- `cargo clippy -p acc-core -p acc-backend -p acc-xbee --all-targets -- -D warnings` → **PASS**.
- 앱 크레이트는 이 환경에서 여전히 **컴파일되지 않는다** (9a–9l 과 동일한 `gio-2.0`/
  `pkg-config` 부재 — `cargo check -p animatronics-control-center` 가 `gio-sys` 빌드
  스크립트에서 멈춘다. `apt-get install pkg-config` 은 root 가 아니라 불가). 그래서 **로직은
  전부 `acc-backend` 에 두고 `src/background.rs` 는 어댑터만** 담게 설계했다. 앱 크레이트
  소스는 `rustfmt --check` 로 파싱까지만 확인했다 — 타입 검사는 GUI 라이브러리가 있는
  호스트에서 해야 한다.

### 무엇이 기동되고 무엇이 정지하는가

시작 시퀀스 (`App.xaml.cs:27-63` → `lib.rs`):

| # | 단계 | 어디 |
|---|---|---|
| 1 | `SettingsService.Load()` | `AppState::new` (기존) |
| 2 | `NetworkTimeService.Start(1h)` | `setup` → `background::run_network_time_loop` — `tokio::time::interval(1h)` 의 첫 tick 이 즉시이므로 "즉시 1회 + 1시간". 블로킹 SNTP 는 `spawn_blocking`, 결과는 `time://sync-status` emit. **API 키 게이트 없음** |
| 3 | 언어 / 창 활성화 | 프런트엔드 (기존) |
| 4 | API 키 프롬프트 | `shell/useBackendApiKeyBoot` + `ApiKeyPromptDialog` (Phase 9i, 재사용) |
| 5 | `StartBackendServices()` | `shell/useBackendServices` → `backend_tasks_set_allowed(true)` → `background::start_backend_services` → `BackendServiceSupervisor::start` × 3 태스크 |

정지 (`MainWindow_Closed` → `lib.rs`): `WindowEvent::CloseRequested` **와**
`RunEvent::ExitRequested` 양쪽에서 `background::stop_backend_services` → 토큰 1개 취소로
SSE·대시보드 동기화·운영시간 자동동기화가 **전부** 멈춘다. WinUI 는 대시보드 동기화를
정지하지 않고 프로세스 종료에 맡겼으므로 이쪽이 하나 더 멈춘다(의도된 개선). 두 이벤트가
모두 떠도 `stop` 은 idempotent 라 안전.

### §10-10 ("API 키 미설정 시 백엔드 백그라운드 서비스 미시작") 집행 지점

`acc_backend::services::backend_tasks_allowed(boot_gate_allowed, config)` — **두 조건이 모두**
참이어야 한다. 프런트 게이트를 믿지 않는다:

1. `boot_gate_allowed` — `backendSettingsStore.backendTasksAllowed`. 프롬프트를 "나중에" 로
   닫으면 세션 내내 닫힌 상태로 남고, 그 뒤 백엔드 설정 화면에서 키를 써도 **기동하지
   않는다** (WinUI 의 일회성 `OnLaunched` 검사 그대로, Phase 9i 메모와 동일).
2. `!config.api_key.trim().is_empty()` — `start_backend_services` 가 매 기동마다
   `KeyringApiKeyStore` 에서 **새로 읽는다**. 프런트가 `true` 로 호출해도 키가 없으면 0개.

게이트가 닫혀 있으면 `reqwest` 클라이언트조차 만들지 않고 `Ok(0)` 으로 돌아온다. 추가로 3개
서비스가 각자 자기 가드를 다시 본다:

| 서비스 | 자기 가드 | 근거 |
|---|---|---|
| SSE | `subscription_object_ids()` — 동기화 OFF / 키 없음 / 매핑 없음이면 빈 목록 | Phase 7 기존 |
| 대시보드 동기화 | `is_startable()` — `IsBackendSyncEnabled && API 키` | `Start` 가드 |
| 운영시간 자동동기화 | `is_startable()` — **API 키만** (`IsBackendSyncEnabled` 는 보지 않는다 — C# 도 그렇다) | `Start` 가드 |

테스트: `tests/service_supervisor.rs` 가 (a) 키 없음 → 0개 / 게이트 닫힘 → 0개, (b) 키+게이트
→ 3개, (c) `stop()` → 3개 전부 취소 관측, 그리고 중복 기동 거부·재기동·`Drop` 안전망까지.
각 서비스의 자기 가드는 `dashboard_sync.rs` / `ops_autosync.rs` / `power_sse.rs` 에서 별도로.

### 이식 메모

- **`BackendDashboardSyncService` 루프 신규 이식** (`acc-backend/src/dashboard_sync.rs`).
  `ReplaceDevices` + `lock(_devices).ToList()` 는 `DeviceRoster`(`Arc` 공유)로 분리했다 —
  명부 주인은 대시보드이고 루프는 읽기만 하므로. WinUI 테스트의 "ping 하지 않았다"
  (`FakeSerialService.PingedDeviceIds.Count == 0`)는 Rust 쪽에서는 서비스가 애초에 ping 할
  수단이 없으므로 "나간 요청이 전부 `POST .../logs` 이고 `/power` 는 없다"로 옮겼다.
  명부는 `device_scan` 이 채운다(`ReplaceDashboardDevices` 대응) — 상태 폴링 루프는 이연이라
  스캔 전에는 빈 상태이고, 그동안 루프는 아무것도 올리지 않는다(정직하게 비어 있음).
- **`OperatingHoursAutoSyncService` 신규 이식** (`acc-backend/src/ops_autosync.rs`).
  §7 표의 계획은 `acc-core` 였지만 **`acc-backend` 에 두었다**: 필요한 것이 `tokio::time` +
  `CancellationToken` 인데 `acc-core` 는 (`time_sync.rs` 모듈 문서대로) 의도적으로 `tokio` 를
  두지 않고, 서버 쪽 스케줄 파서(`operating_hours.rs`)도 이미 `acc-backend` 에 있다.
  `acc-core` 에 `tokio`/`tokio-util` 의존을 새로 넣는 쪽이 더 큰 변경이라 판단.
- **`GetDelayToNextTopOfHour`**: C# 은 `new DateTimeOffset(y,m,d,hour,0,0,now.Offset)
  .AddHours(1) - now` 로 계산한다. 포트는 로컬 분/초/나노초만 읽어 `1h - 경과` 로 계산한다 —
  어떤 오프셋에서도(`+05:45` 같은 비정시 오프셋 포함) 같은 값이고, DST 점프 구간에서
  존재하지 않는 로컬 시각을 만들 위험이 없다. 정각에는 C# 과 같이 **0 이 아니라 1시간**.
  테스트 3건(16:12:30 → 47.5분 / 정각 → 1시간 / `+05:45`).
- **R6 유지 — 자동동기화는 서버 체크섬 그대로 보낸다.** `RunOnceAsync` 가
  `result.Schedule` 을 그대로 `SyncRangeAsync` 에 넘기므로, 자동동기화 경로는 **서버
  메타데이터로 계산된** 체크섬을 장치에 보낸다(수동 화면은 null 메타데이터 체크섬).
  스토어에 timezone/modified_at 이 있으면 장치가 돌려준 체크섬과 어긋날 수 있는데, C# 도
  이 경로의 결과를 버리므로 아무 곳에도 노출되지 않는다. **고치지 않았다** —
  `migration-plan.md` R6 과 `acc-backend/src/operating_hours.rs` 의 pin 테스트 참고.
  이식 쪽도 결과를 버린다(`background::AppOperatingHoursDeviceSync`).
- **설정은 기동 시점 스냅샷**(`config.rs` 모듈 문서의 기존 방침 연장). C# 은 대시보드 동기화
  간격과 스캔 범위를 매 pass 다시 읽지만, 포트는 서비스를 만들 때 한 번 읽고 변경은
  정지→재기동으로 반영한다. SSE 는 C# 자체도 `Start` 에서 매핑을 한 번만 읽는다.
  (설정 저장 시 자동 재기동은 요구되지 않아 만들지 않았다.)
- **SSE → `POWER_CTRL` 경로에 릴레이 해제 가드를 걸지 않았다**
  (`background::SerialPowerSink`). §10-4 의 슬라이드-투-언락 + 15초 재잠금은
  `commands/power.rs` 의 **로컬 릴레이 UI** 보호 장치이고, WinUI 의
  `BackendPowerSseService` 도 `SendBinaryCommandAsync` 로 직행한다. 여기에 가드를 걸면
  원격 전원 제어(=SSE 구독의 존재 이유)가 동작하지 않는다.
- **태스크 주입 구조.** `BackendServiceSupervisor` 는 서비스를 직접 만들지 않고
  `ServiceTask`(= `FnOnce(CancellationToken) -> BoxFuture`) 를 받는다. 실제 3개는 `acc-xbee`
  (전원 싱크)와 앱 `AppState`(운영시간 소스)가 필요해 앱 크레이트에서만 조립할 수 있는데,
  그 때문에 lifetime/게이트 로직이 컴파일조차 안 되는 크레이트로 새는 것을 막기 위한 것.
  스폰도 `TaskSpawner` 트레이트다 — 앱은 `tauri::async_runtime::spawn`(동기 `setup` 에서도
  동작), 테스트는 `TokioSpawner`.
- **`ops.rs` 재사용 (신규 설계 금지).** 자동동기화의 두 협력자는 기존 경로를 그대로 쓴다 —
  `load_from_server_or_cache`(서버 → 실패 시 `operating-hours-cache.json` 폴백, §10-9)를
  `pub(crate)` 로 열고, 범위 쓰기는 `ops_send_to_device_range` 에서
  `send_schedule_to_device_range` 로 추출해 커맨드와 자동동기화가 공유한다. 로직 중복 없음.

### 이식하지 않은 것 / 남은 이연 (Phase 10 1차)

- **장치 상태 폴링 루프 / 모터 상태 폴링 루프** (§9 item 5·6, §7 표 2개 행) — 그대로
  `NOT_STARTED`. 3개 백엔드 서비스 기동에 필수가 아니다(대시보드 동기화는 `device_scan` 이
  채운 명부만으로 동작). 순수 정책 함수는 Phase 9b 에서 `acc-xbee::status_policy` 로 이미
  이식되어 있다.
- **운영시간 자동동기화 카운트다운 배지** (§9 item 12, `ops://autosync-countdown`) — 이벤트
  이름 상수만 있고 emit/구독 양쪽 모두 미구현. 프런트 타이머 작업이라 이번 슬라이스 밖.
- **§9 의 FE 타이머 / 링크 계층 항목** (item 7 트래픽 감쇠, 8 flush 75ms, 9·10·11 1초 티커,
  13 시리얼 읽기 루프, 14 Fragment 타이머) — 앞선 phase 에서 이미 끝났거나 해당 계층 소유.
  이번 슬라이스에서 건드리지 않았다.
- **실서버 스모크** — 미실시. 이 샌드박스에는 도달 가능한 백엔드도, 빌드된 앱도 없다.
  "3개 기동 / 전부 정지 / 정각 발동" 은 `acc-backend` 테스트로만 검증했고, 실제
  `App`/`RunEvent` 배선과 SSE 실연결은 Windows 호스트에서 확인해야 한다
  (`migration-plan.md` Phase 10 verify (d) "매시 정각 자동 동기화 발동" 포함).
- **운영시간 헤더 뒤로 버튼** — `BLOCKED` 그대로, 손대지 않았다.
- **Phase 11 로깅 / Phase 12 패키징** — 범위 밖. 백그라운드 서비스의 실패는 지금은 트래픽
  탭에만 남는다(`tracing` 파일 로그는 Phase 11).

## Phase 11 verification

`migration-plan.md` Phase 11 / `architecture.md` §7 의 "로깅 / 진단" — `tracing` 파일 로그를
신설하고, WinUI 가 버리던 전송 계층 `OnLog`/`OnError`(CRC 실패, NACK 라운드 초과, 세션
타임아웃, 포트 오류)를 거기 연결한다.

### 명령어

```bash
cd app && pnpm typecheck && pnpm lint && pnpm test
cd src-tauri
cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee
cargo clippy -p acc-core -p acc-backend -p acc-xbee --all-targets -- -D warnings
```

- `pnpm typecheck` → **PASS**, `pnpm lint` → **PASS**, `pnpm test` → **PASS**, 284건 — Phase 10
  과 동일한 수. 이번 슬라이스는 프런트 코드를 바꾸지 않았다(아래 "트래픽 탭 3개 설정" 참고 —
  셋 다 이미 끝나 있었다).
- `cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee` → **PASS**, 541건
  (기존 540 + 신규 1: `acc-xbee/tests/logging.rs` 의 CRC→로그파일 검증 하나. 나머지 와이어링
  — NACK 초과, 세션 타임아웃, 포트 오류, 파싱 오류 — 는 새 테스트를 추가하지 않고 기존
  `tests/service.rs` 13건이 그 경로를 그대로 지나가며 녹색으로 남는 것으로 커버했다).
- `cargo clippy -p acc-core -p acc-backend -p acc-xbee --all-targets -- -D warnings` → **PASS**.
- 앱 크레이트는 여전히 이 환경에서 컴파일되지 않는다(9a–10 과 동일한 `gio-2.0`/`pkg-config`
  부재). `src/logging.rs` 와 `src/lib.rs` 의 와이어링은 `rustfmt --check --edition 2021`
  로 파싱까지만 확인했다 — 전체 `tauri::Builder` 체인의 타입 검사는 GUI 라이브러리가 있는
  호스트에서 해야 한다(Phase 10 메모와 동일한 제약).

### 1. Rust 파일 로그 (`app/src-tauri/src/logging.rs`)

- `logging::init(data_dir, diagnostic)` — `tracing_appender::rolling::Builder` 로 일자 롤링
  (`Rotation::DAILY`, `filename_prefix("acc")`, `filename_suffix("log")`,
  `max_log_files(14)`) + `tracing_appender::non_blocking` + `tracing_subscriber::fmt().init()`.
  파일은 `app_log_dir(data_dir)` = `<app_local_data_dir>/logs/acc.<날짜>.log`(설정 파일 3개가
  사는 디렉터리와 분리 — 일자 롤링이 `acc.log` 를 매일 다른 이름으로 바꾸므로, 정확한
  파일명으로 여는 다른 코드와 한 디렉터리를 쓰지 않는 편이 안전).
- 레벨: `diagnostic` 인자가 기본 레벨을 `info`/`debug` 로 바꾸고(진단 모드 스위치는 이번
  슬라이스에서는 `cfg!(debug_assertions)` 로 연결했다 — 설정 UI 에 노출하는 토글은 범위
  밖), `ACC_LOG` 환경변수가 있으면 그쪽이 `EnvFilter` 를 통째로 대체한다
  (예: `ACC_LOG=acc_xbee=trace`).
- `lib.rs` 의 `.setup()` 맨 앞 — `AppState::new` 보다도 먼저 — 에서 호출한다. 실패해도(쓰기
  불가 디렉터리 등) 앱은 계속 뜬다: `Result` 를 `.ok()` 로 버리고 로그 없이 진행한다.
  `WorkerGuard` 는 `AppState` 에 필드를 추가하는 대신 `Box::leak` 했다 — 플러시 스레드가
  프로세스 수명만큼만 살아 있으면 되고, `AppState` 쪽에는 이 가드를 드롭할 시점(종료 훅)이
  따로 없어서 필드로 들고 다닐 이유가 없었다.

### 2. 전송 계층 로그 연결 (`acc-xbee`)

`acc-link::receiver::DropReason` / `NackOutcome` / `session::SessionTimeout` 은 설계상 순수
데이터로 남아 있다(각 모듈 문서: "C# 의 `OnLog`, 구독자가 없어 유실되던 로그 — 유지한다").
`tracing` 호출은 **그 데이터가 `ServiceEvent` 로 바뀌는 지점**, 즉 `acc-xbee/src/service.rs`
에 걸었다 — WinUI 의 `XBeeService.OnLog`/`OnError` 가 있던 바로 그 경계:

| WinUI 소스 | Rust 이벤트 | 로그 지점 |
|---|---|---|
| `FragmentReceiver` 의 CRC 실패 로그 | `RxEvent::Dropped(DropReason::CrcFailure)` | `route_rx_events` — `DropReason` 전체(미지 프레임 타입, 손상된 NACK/DONE, 버전 불일치 등)가 `tracing::warn!(?reason, ..)` 로 나간다 |
| NACK 라운드 초과 | `NackOutcome::MaxRoundsExceeded` | `route_rx_events` — `tracing::warn!(msg_id, ..)` |
| RX/TX 세션 타임아웃 | `SessionTimeout::{Rx,Tx}SessionExpired` | `tick_cleanup` — `tracing::warn!(msg_id, ..)` |
| 프레임 파싱 오류 | `DeviceEvent::ParseError` | `pump_once` — `tracing::warn!(?err, ..)` |
| 포트 오류 (`SerialPortWrapper.OnError`) | `SerialError::{Open,Write,Read,Clear}` | `acc-xbee/src/port.rs` — 각 에러 생성 지점에서 `tracing::error!(error = %err, ..)` |

`acc-link` 자체에는 `tracing` 의존성을 추가하지 않았다 — 위 표의 경계 하나로 모든 WinUI
`OnLog`/`OnError` 소스가 커버되고, `acc-link` 의 "로그가 아니라 데이터로 돌려준다"는 기존
설계 의도(`error.rs`, `receiver.rs` 모듈 문서)를 그대로 지켰다.

실제 `XBeeService::pump()` 를 앱이 구동하는 루프는 아직 없다(시리얼 연결은 여전히 포트
probe 뿐 — `docs/migration-status.md` Phase 6b 이연과 동일). 그래서 이번 로그 와이어링은
"연결되면 바로 동작하는" 상태로 `acc-xbee` 에 들어가 있고, 실제 라이브 하드웨어로 파일에
로그가 쌓이는 것은 그 와이어링이 끝난 뒤에나 눈으로 볼 수 있다. CRC 실패가 로그에
기록된다는 사실 자체는 아래 verify 로 하드웨어 없이 확인된다.

### 3. 필수 verify — CRC 실패 → 로그 파일

`crates/acc-xbee/tests/logging.rs::crc_failure_is_written_to_the_log_file`:

1. `tracing_appender::rolling::never(tempdir, "acc-test.log")` + `non_blocking` +
   `tracing_subscriber::fmt()` — **`logging.rs::init` 과 동일한 구성**, 파일 경로만 임시
   디렉터리로 바꿨다. "프로덕션 파일 로깅을 모사하는 테스트 가능한 싱크"(작업 지시서의
   verify 요구사항 문구)를 글자 그대로 만족시키려는 선택이다.
2. `tracing::subscriber::with_default` 로 그 구독자를 스코프 안에서만 기본값으로 건다.
3. `support::fragments_of` 로 진짜 fragment 를 만들고 CRC 바이트를 뒤집어
   `support::rx_packet_frame` 으로 감싼 뒤, `ScriptedLink` 에 물려 `XBeeService::pump()` 를
   한 번 돌린다.
4. 반환된 이벤트에 `ServiceEvent::Dropped(DropReason::CrcFailure)` 가 있는지 단언하고,
   `WorkerGuard` 를 드롭해 비동기 쓰기 스레드를 플러시한 뒤 임시 파일을 직접 읽어
   `"crcfailure"`(대소문자 무시) 문자열이 들어 있는지 단언한다.

하드웨어도, 앱 크레이트 빌드도 필요 없다 — `cargo test -p acc-xbee` 만으로 CRC 실패가 실제
파일에 쓰였는지 끝까지 검증한다.

### 4. 트래픽 탭 3개 설정 — 재확인만, 변경 없음

작업 지시서의 "링버퍼 용량 / 활동창 / COM Raw 기본 OFF" 셋은 **이미 이전 phase 에서 전부
끝나 있었다**:

- `SerialTrafficTap` 10,000 / `ComRawTrafficTap` 10,000 — `acc-core/src/traffic.rs`
  `DEFAULT_CAPACITY`, `AppState::new` (Phase 9c).
- `BackendTrafficTap` 최근 100건, 활동창 300ms / 온라인창 5분 — `acc-backend/src/traffic.rs`
  `MAX_ENTRIES` / `ACTIVITY_WINDOW` / `ONLINE_WINDOW` (Phase 9j).
- COM Raw 기본 OFF — `TrafficTap::with_capture(DEFAULT_CAPACITY, false)`. 페이지 언로드 시
  자동 해제도 **이미 있다** — `routes/serial-monitor/useSerialTrafficEvents.ts` 의 teardown이
  `trafficComRawSetCapture(false)` 와 `trafficDemoSetEnabled(false)` 를 호출한다(Phase 9c).

이번 슬라이스에서는 코드를 바꾸지 않고 위 세 지점을 다시 읽어 수치와 동작이 §7.2 요구와
일치하는지 확인하는 것으로 마쳤다.

### 5. 내보내기 포맷 — 재확인만, 변경 없음

- 시리얼: `lib/serialTraffic.ts::displayLine` → `>[HH:mm:ss.fff]<line>` (Phase 9c 그대로).
- 서버 트래픽 TSV: `lib/backendTraffic.ts::formatTrafficEntries` 의 헤더가
  `"Time\tPhase\tMethod\tPath\tStatus\tDuration\tMessage"` (Phase 9j 그대로).

둘 다 요구된 포맷과 바이트 단위로 일치한다. 클립보드/저장 경로(`tauri-plugin-dialog` /
`tauri-plugin-clipboard-manager` / `tauri-plugin-fs`)도 기존 배선을 그대로 쓴다.

### 이식하지 않은 것 / 남은 이연 (Phase 11)

- **진단 모드 UI 토글** — `logging::init` 의 `diagnostic` 인자는 현재 `cfg!(debug_assertions)`
  에 고정되어 있다. 설정 화면에 "디버그 로깅 켜기" 스위치를 노출하는 것은 Phase 11 작업
  지시서 범위에 없었다(요구된 것은 `ACC_LOG` 환경변수 오버라이드뿐이고, 그건 됐다).
- **`XBeeService::pump()` 구동 루프** — §2 에서 설명한 대로 여전히 없다(Phase 6b 이연).
  로그 와이어링은 그 루프가 붙는 순간 바로 동작하도록 끝내 두었을 뿐, 이번 슬라이스가 그
  루프 자체를 만들지는 않았다.
- **운영시간 헤더 뒤로 버튼** — `BLOCKED` 그대로.
- **Phase 12 패키징 / 업데이터 / 서명, Phase 13 패리티 검증** — 범위 밖, 손대지 않았다.
- **실하드웨어 스모크** — 미실시(작업 지시서가 요구하지 않음 — CRC→로그파일 verify 로
  대체).

---

## Phase 12 verification

`migration-plan.md` Phase 12 / `architecture.md` §8 의 "패키징 / 업데이터 / 서명" — MSIX 를
NSIS + MSI 로 바꾸고, 레거시 코드 서명 인증서를 Tauri 번들러에 승계하고, 현행에 없던 자동
업데이트(`tauri-plugin-updater` + minisign)를 신설하고, 버전 단일 출처를 `tauri.conf.json`
으로 확정한다. 배포 절차는 [docs/release-process.md](./release-process.md) 로 신설했다.

**이 슬라이스는 설정 + 문서 + 프런트 배선까지다.** Windows 번들 빌드 / `signtool` 서명 /
설치→업데이트 왕복은 이 Linux 호스트에서 **실행 불가**이고, 아래 "호스트에서 못 한 것" 에
그대로 적어 뒀다.

### 명령어

```bash
cd app && pnpm typecheck && pnpm lint && pnpm test
cd src-tauri
cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee
cargo clippy -p acc-core -p acc-backend -p acc-xbee --all-targets -- -D warnings
```

- `pnpm typecheck` → **PASS**, `pnpm lint` → **PASS**, `pnpm test` → **PASS**, **300건**
  (Phase 11 의 284 + 신규 16 — `src/test/release-config.test.ts` 12건,
  `src/routes/release-notes/UpdateCheckButton.test.tsx` 4건).
- `cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee` → **PASS**, **541건**
  (Phase 11 과 동일 — 이번 슬라이스는 Rust 소스를 한 줄도 바꾸지 않았다. `app_version` 커맨드가
  이미 `package_info().version` 을 쓰고 있어서 버전 단일 출처 쪽도 손댈 것이 없었다).
- `cargo clippy -p acc-core -p acc-backend -p acc-xbee --all-targets -- -D warnings` → **PASS**.
- `pnpm tauri info` → **PASS**. 이게 이 호스트에서 가능한 유일한 `tauri.conf.json` 검증이고,
  **실제로 스키마를 검증한다** — 확인 삼아 `bundle.windows.nsis` 에 가짜 키를 넣어 보면
  ``Error `"tauri.conf.json"` error on `bundle > windows > nsis`: ... is not valid under any of
  the schemas`` 로 거부한다. 지금 설정은 통과한다.
  단 `plugins.*` 는 자유 형식 맵이라 스키마 검증 대상이 아니다 — `plugins.updater` 의
  역직렬화는 플러그인 Rust 쪽에서 일어나므로 앱 크레이트가 빌드되는 호스트에서만 검증된다.
- `cargo check -p animatronics-control-center` / `pnpm tauri build` → **FAIL**, 9a–11 과 **동일
  원인**: `gobject-sys`/`gio-sys` 빌드 스크립트가 `pkg-config` 를 못 찾는다. 번들러/설정
  단계까지 가지도 못하고 의존 크레이트 빌드에서 멈춘다(= 이번 설정 변경 때문이 아니다).

### 1. 버전 단일 출처 — `1.1.17.1` → `1.1.17`

MSIX 의 4자리를 억지로 흉내내지 않고 **3자리 semver 로 승계**했다. 이미 `tauri.conf.json`
과 `Cargo.toml` 이 `1.1.17` 이었으므로 값 자체는 바꾸지 않았고, **일치를 깨뜨리기 어렵게
만드는 쪽**에 손을 댔다:

- `src/test/release-config.test.ts` 가 `package.json` ↔ `tauri.conf.json` 일치와 3자리 형태를
  강제한다. (`Cargo.toml` 은 TS 테스트에서 파싱하지 않는다 — TOML 파서를 새로 들이지 않으려고
  의도적으로 뺐고, 대신 `docs/release-process.md` §3.1 체크리스트에 올렸다.)
- `src/data/release-notes.test.ts` 의 기존 "최신 카탈로그 항목 == 앱 버전" 검사는 **그대로
  둔다** — 이미 `versionsMatch()` 로 3자리 접두사 비교를 하고 있어서 추가 작업이 없었다.
- 런타임 경로(`package_info().version` → `app_version` → `getAppVersion()`)도 그대로다.
  `@tauri-apps/api` 의 `getVersion()` 은 **배선하지 않았다** — 같은 값을 돌려주므로 기존 IPC
  헬퍼(타이틀바 배지 / 릴리즈 노트가 쓰는)를 바꿀 이유가 없었다.

> semver 에 네 번째 자리가 없다는 점의 실질적 결과: 레거시에서 `1.1.17.1 → 1.1.17.2` 처럼
> revision 만 올리던 릴리즈는 Tauri 에서 `1.1.18` 로 가야 한다. 안 그러면 업데이터의
> "더 새 버전만 설치" 비교가 동작하지 않는다. `release-process.md` §1 에 경고로 적었다.

### 2. 번들 타깃 — `"all"` → `["nsis", "msi"]`

- `bundle.targets` 를 명시했다. `"all"` 은 Windows 에서도 플랫폼이 지원하는 모든 포맷을
  시도하므로, 실제로 배포할 두 개만 남기는 것이 빌드 시간과 산출물 혼동 양쪽에 낫다.
- `createUpdaterArtifacts: true` — 이게 없으면 `.sig` 가 생기지 않고, **모든 클라이언트가
  업데이트 다운로드를 거부**한다. 테스트가 이 값을 지킨다.
- `publisher: "Development"` / `shortDescription` 은 레거시 `Package.appxmanifest` 의
  `PublisherDisplayName` / `Description` 을 그대로 가져왔다(새로 만들지 않았다).
- `bundle.windows.nsis` — `installMode: "currentUser"`(Tauri 기본값), `languages:
  ["Korean","English"]`, `displayLanguageSelector: false`.
  `currentUser` 를 고른 이유: MSIX 사이드로드와 같은 사용자 단위 설치 성격이고, **업데이트
  적용 때 UAC 승격이 필요 없다**. 기기 전체 설치가 필요해지면 `perMachine` 로 바꿀 수 있고
  그 대가(업데이트마다 UAC)는 `release-process.md` §10 에 적었다.
- MSI(`wix`)는 **기본값 그대로** 뒀다 — en-US 로 나온다. NSIS 가 권장 경로이고 MSI 는 기업
  배포용 보조 산출물이라, 설정을 더 얹는 것보다 문서에 남기는 쪽을 택했다.
- **WebView2 런타임 설치 모드는 건드리지 않았다.** 기본값(`downloadBootstrapper`)은 설치
  시점에 인터넷을 요구한다. 현장 PC 가 오프라인일 수 있다면 `embedBootstrapper` /
  `offlineInstaller` 로 바꿔야 하는데, 이는 현장 네트워크 사실 확인이 먼저인 제품 결정이라
  `release-process.md` §10 에 미결 항목으로 남겼다.

### 3. 코드 서명 — 레거시 thumbprint 승계

```jsonc
"bundle": { "windows": {
  "certificateThumbprint": "B0D36C34862565DF05AF6CE4C71430F702E36ADB",
  "digestAlgorithm": "sha256"
}}
```

- thumbprint 는 `AnimatronicsControlCenter.csproj` 의 `PackageCertificateThumbprint` 그대로다.
  `signtool` 이 thumbprint 로 Windows 인증서 저장소를 조회하므로 **`.pfx` 경로를 설정에 적을
  필요가 없다** — 비밀값이 설정 파일에 들어가지 않는 구조라 이 방식을 유지했다.
- `digestAlgorithm: "sha256"` 은 레거시 `AppxPackageSigningTimestampDigestAlgorithm=SHA256`
  승계. `timestampUrl` 은 **지정하지 않았다** — csproj 에도 TSA URL 이 없었으므로 특정 벤더를
  새로 발명하지 않고 Tauri 기본값을 쓰고, 사내 TSA 가 정해지면 넣도록 문서화했다.
- **개인 키 / 인증서 바이너리는 어떤 것도 저장소에 들어가지 않았다.** `.gitignore` 의
  `*.pfx` 는 그대로고, minisign 개인 키용으로 `*.key` 를 **추가**했다.
- `.cer` 신뢰 절차의 성격이 바뀌었다는 점을 문서에 적었다: MSIX 사이드로드는 인증서가
  신뢰되지 않으면 **설치가 거부**되었지만, NSIS/MSI 는 설치는 되고 SmartScreen 경고만 뜬다.
  즉 `.cer` 배포는 필수 → "경고 제거용 권장 절차" 로 내려간다(`release-process.md` §2.1).

### 4. 업데이터 — architecture.md §8.2 와 다른 점 (의도적)

`architecture.md` §8.2 의 목표 JSON 은 분석 시점에 Tauri **v1** 어휘로 적힌 스케치다.
Tauri **2** 의 `tauri-plugin-updater` 설정 스키마에는 `active` 와 `dialog` 가 **없다**
(`tauri-plugin-updater-2.13.1/src/config.rs` 의 `Config` 확인). 두 키를 그대로 적으면 serde
가 **조용히 무시**하므로, "설정했는데 안 먹는" 가짜 설정이 남는다. 그래서 적지 않았다.

| §8.2 (v1 어휘) | 실제로 한 것 (Tauri 2) |
|---|---|
| `active: true` | 플러그인이 `lib.rs` 에 등록되어 있는 것 + `bundle.createUpdaterArtifacts: true` 가 그 역할을 한다 |
| `dialog: true` | v2 에는 내장 다이얼로그가 없다 → 프런트가 UI 를 가진다 (`UpdateCheckButton`) |
| `endpoints` | 그대로 (자리표시자) |
| `pubkey` | 그대로 (자리표시자) |
| — | 추가: `windows.installMode: "passive"` (적용 시 진행률만 표시) |

실제 설정:

```jsonc
"plugins": { "updater": {
  "endpoints": ["https://releases.invalid/acc/latest.json"],
  "pubkey": "",
  "windows": { "installMode": "passive" }
}}
```

- `pubkey` 키는 **반드시 있어야 한다** — 플러그인 `Config` 에서 `pubkey` 는 `Option` 이 아니라
  필수 필드라, 키가 없으면 플러그인 초기화 단계에서 역직렬화가 실패해 **앱이 뜨지 않는다**.
  그래서 값은 비워 두되 키는 남겼고, 테스트가 그 사실을 고정한다.
- 엔드포인트 호스트를 `releases.invalid` 로 둔 것은 의도적이다. `.invalid` 는 RFC 2606 예약
  TLD 라 **절대 resolve 되지 않는다** → 자리표시자 그대로 빌드가 나가도 남의 호스트를 때리는
  일이 없고 업데이트 확인만 조용히 실패한다. (릴리즈 빌드에서 `http://` 는 하드 에러다.)
- `pubkey` 가 비어 있는 동안 업데이터는 `check()` 까지만 돌고 검증 단계에서 실패한다.
  **즉 자동 업데이트는 아직 "동작하는 기능" 이 아니다** — §9 표에서 이 행만 `IMPLEMENTING`
  으로 둔 이유다. minisign 키쌍 생성과 배포 호스트 확정이 선행 조건이고, 절차는
  `release-process.md` §2.2 / §2.3 에 적었다. **개인 키는 생성하지도, 커밋하지도 않았다.**

### 5. 프런트 배선 — 작게

- `app/src/ipc/updater.ts` — `checkForUpdate()` / `installUpdate()` / `relaunchApp()`.
  "UI 코드는 `invoke`/플러그인 모듈을 직접 부르지 않는다" 는 기존 `src/ipc/*` 규약을 따랐고,
  덕분에 테스트가 한 모듈만 mock 하면 된다.
- `app/src/routes/release-notes/UpdateCheckButton.tsx` — 릴리즈 노트 **헤더에 버튼 하나**.
  새 화면을 만들지 않았다. 타이틀바 버전 배지 → 릴리즈 노트가 이미 버전 표면이라 거기 붙였다.
  상태: 확인 중 / 최신 / `<버전> 설치` / 설치 중 / 실패.
- i18n `Update_*` 6키 (ko/en). 기존 resw 승계 키가 아닌 신규 기능이라 새 이름을 썼다.
- `capabilities/default.json` 에 `updater:default` + `process:allow-restart` 추가.
- **앱 재시작**: `installUpdate()` 가 `downloadAndInstall()` 후 `relaunch()` 를 부른다
  (플러그인 문서의 순서 그대로 — Windows 는 설치 프로그램이 앱을 종료시키므로 `relaunch()`
  는 다른 플랫폼용 안전망이다). `relaunchApp()` 은 `AppInstance.Restart` 의 1:1 대체물로
  남겨 뒀다. **테마 변경용 재시작은 되살리지 않았다**(§5.2 에서 요구 자체가 제거됨).

### 6. 아이콘 — Phase 4 의 깨진 참조 해소

`tauri.conf.json` `bundle.icon` 은 Phase 4 때부터 `icons/icon.icns` 와
`icons/128x128@2x.png` 를 가리키고 있었지만 **두 파일이 디스크에 없었다**(§1 표의 Phase 4-2
행 비고에 기록돼 있던 그 문제다). `icon.ico` 도 16×16 한 장만 든 126바이트 스텁이었다.

```bash
cd app
pnpm tauri icon app-icon.png
rm -rf src-tauri/icons/android src-tauri/icons/ios   # 데스크톱 전용
```

- `app/app-icon.png` (1024×1024) 를 소스로 커밋했다 — `tauri icon` 의 권장 입력 크기이고,
  실제 로고가 나오면 **이 파일 하나만 갈아끼우고** 위 명령을 다시 돌리면 된다.
- 생성물: `32x32` / `64x64` / `128x128` / `128x128@2x` / `icon.icns`(12KB, 12종 타입) /
  `icon.ico`(**6종 크기 16~256 내장**) / `Square*Logo.png` 9종 + `StoreLogo.png`.
  `android/` · `ios/` 는 모바일 타깃이 없어 지웠다.
- `src/test/release-config.test.ts` 가 `bundle.icon` 의 5개 경로 존재를 검사한다 — 같은 종류의
  "설정은 가리키는데 파일이 없다" 를 다시 못 만들게 하는 게 목적이다.
- **디자인은 아직 자리표시자다.** `app-icon.png` 는 단색 평면(`#2563EB`)이고, 레거시
  `Assets/*.png` 5종을 열어 보니 **그쪽도 전부 단색 평면**(`#0078D7`, 최대 150×150)이어서
  가져올 원본 아트워크가 저장소 어디에도 없었다. 이식이 아니라 **디자인 입력 대기**다.
  (`legacy-winui/**` 는 읽기만 했다.)
- 참고: `app/src-tauri/icons/henry.w@example.net` 이라는 이름의 256×256 PNG 가 추적되고
  있었는데, `tauri.conf.json` 이 가리키는 이름 중 어느 것도 아니고 크기만
  `128x128@2x.png` 와 같았다. 정상 이름의 파일이 생성되면서 대체되었으므로 지웠다 —
  **이 한 건은 눈으로 확인해 주면 좋겠다**.

### 7. 호스트에서 못 한 것 (전부 Windows 필요)

| 항목 | 막힌 이유 |
|---|---|
| `pnpm tauri build` → NSIS / MSI 산출물 | `gobject-sys`/`gio-sys` 빌드 스크립트가 `pkg-config` 를 못 찾음 (9a–11 과 동일) |
| `signtool` 코드 서명 + `signtool verify /pa` | Windows 인증서 저장소 없음, thumbprint `B0D3…6ADB` 인증서 미설치 |
| `.sig` 생성 (`TAURI_SIGNING_PRIVATE_KEY`) | minisign 키쌍 미생성 (개인 키를 만들지 않는 것이 이번 슬라이스의 제약) |
| **설치 → 실행 → 업데이트 배포 → 자동 감지 → 적용 왕복** (Phase 12 verify (a)) | 위 전부에 의존 |
| **서명 검증 통과** (Phase 12 verify (b)) | 위 전부에 의존 |
| 앱 내 버전 표기 == 번들 버전 (Phase 12 verify (c)) | **부분 확인**: 같은 출처에서 나온다는 것은 코드/테스트로 확인했지만, 설치본에서 눈으로 보는 것은 번들 빌드 필요 |
| `relaunch()` 실제 재시작 | 번들 빌드 필요 |
| `plugins.updater` 역직렬화 (Rust) | 앱 크레이트가 이 호스트에서 컴파일되지 않음 |

체크리스트는 `release-process.md` §3.3–§3.6 / §8 에 그대로 있다.

### 이식하지 않은 것 / 남은 이연 (Phase 12)

- **minisign 키쌍 / 배포 호스트** — 생성·확정하지 않았다. `pubkey` 와 `endpoints` 는
  자리표시자고, 그래서 자동 업데이트는 아직 동작하지 않는다(위 §4).
- **주기적 자동 업데이트 확인 / 다운로드 진행률 UI** — 수동 버튼 하나만 만들었다. 키와
  호스트가 자리표시자인 동안에는 주기 확인이 의미가 없다.
- **ARM64 vs x64 결정** — §11 **BLOCKED #13** 그대로. `release-process.md` §7 에 둘 다
  optional 로 적고, 레거시 `FolderProfile.pubxml` 이 ARM64 였다는 사실과 `latest.json` 의
  `windows-aarch64` 키 추가 방법까지만 써 뒀다. **제품 결정은 하지 않았다.**
- **WebView2 설치 모드 / MSI 한국어 / 사내 TSA URL** — 전부 사실 확인이 선행인 미결 항목으로
  `release-process.md` §10 / §2.1 에 남겼다.
- **실제 로고 아트워크** — 디자인 입력 대기(위 §6).
- **GitHub Actions 릴리즈 워크플로** — 작업 지시서 범위 밖. `app.yml`/`legacy.yml` 은
  그대로 두었고, 비밀값이 CI secret 으로 가야 한다는 요구만 문서화했다.
- **운영시간 헤더 뒤로 버튼** — `BLOCKED` 그대로, 손대지 않았다.
- **Phase 13 (패리티 체크리스트 / 파일럿 / `legacy-winui/` 동결)** — 범위 밖.

---

## Phase 13 verification (slice 1 — Linux-hostable)

`migration-plan.md` [Phase 13 — 패리티 검증 및 전환](./migration-plan.md) 중 **이 호스트에서
가능한 부분**: §2.4-2 기능 패리티 체크리스트와 §2.4-3 안전 로직 회귀 스위트를 만들고,
전환/롤백 절차를 문서화한다. 산출물은 [docs/parity-checklist.md](./parity-checklist.md) 다.

**이 슬라이스는 감사 + 매핑 + 결손 보강(테스트 5건)까지다.** 실장치 골든 캡처 / Windows 설치
왕복 / 설정 이관 실기 / 현장 파일럿 / `legacy-winui/` 동결은 전부 환경이 없어 **하지 않았고**,
`parity-checklist.md` §3 에 "무엇이 필요하고 어떻게 하는가" 로 남겼다. 사용자 지시에 따라
**UI 디자인/픽셀 비교는 범위에서 제외**했다 — 로직/기능 패리티만 본다.

### 명령어

```bash
cd app && pnpm typecheck && pnpm lint && pnpm test
cd src-tauri
cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee
cargo clippy -p acc-core -p acc-backend -p acc-xbee --all-targets -- -D warnings
cargo fmt --check -p acc-core
```

- `pnpm typecheck` → **PASS**, `pnpm lint` → **PASS**, `pnpm test` → **PASS**, **305건**
  (Phase 12 의 300 + 신규 5 — `src/routes/operating-hours/ServerPane.test.tsx` 4건,
  `src/stores/serialMonitorStore.test.ts` 1건).
- `cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee` → **PASS**, **542건**
  (Phase 12 의 541 + 신규 1 —
  `acc-core/tests/backend_settings_source.rs::a_normalized_scan_range_never_reaches_the_broadcast_id`).
- `cargo clippy -p acc-core -p acc-backend -p acc-xbee --all-targets -- -D warnings` → **PASS**.
- `cargo fmt --check -p acc-core -p acc-backend -p acc-link` → **PASS**.
  `acc-protocol` / `acc-xbee` 는 **선행 조건**으로 `fmt` 편차가 있다(Phase 5a/6a 때부터).
  이번 작업이 두 크레이트의 소스를 한 줄도 건드리지 않았으므로 `cargo fmt` 를 돌리지 않았다
  — 돌리면 무관한 20여 파일이 diff 에 들어온다. Phase 9j 가 `acc-protocol` clippy 를 같은
  근거로 다룬 것과 같은 판단이다.
- `cargo check -p animatronics-control-center` → **FAIL**, 9a–12 와 **동일 원인**
  (`gio-sys` 빌드 스크립트가 `pkg-config` 를 못 찾는다). 아래 §3 의 두 갭을 코드로 고치지 않은
  이유가 이것이다 — 고쳐도 컴파일 검증을 할 수 없다.

### 1. 안전 로직 회귀 스위트 — 전용 스위트를 만들지 않았다

`architecture.md` §10 의 15개 항목에 대해 **새 테스트 파일을 모아 만들지 않고**, 이미 있는
스위트에 1:1 매핑했다. 근거:

- 15개 중 12개는 Phase 5–12 에서 이미 고정돼 있었다. 복제하면 같은 동작에 기대값이 두 벌
  생기고, 한쪽만 고치는 사고가 난다.
- 안전 로직은 그것이 사는 레이어에서 막아야 의미가 있다. `firmware_file_safety.rs` 를
  "안전 스위트" 로 옮기면 `acc-protocol` 을 고치는 사람이 그 파일을 보지 않게 된다.

매핑표는 [parity-checklist.md §1](./parity-checklist.md) 에 있다. 결과:
**`COVERED` 12 / `PARTIAL` 1 / `GAP` 2**.

#### 보강한 결손 3곳 (신규 5건)

| 항목 | 결손 | 추가한 테스트 |
|---|---|---|
| §10-9 (캐시 폴백 **표시**) | Rust 캐시 I/O(8건)와 스토어 플래그(2건)는 있었지만 `isFromCache` 가 **화면에 도달하는지** 보는 테스트가 없었다. `ServerPane.tsx` 에 테스트 파일 자체가 없었다 | `app/src/routes/operating-hours/ServerPane.test.tsx` 4건 — 캐시/서버/미로드/실패 네 상태에서 어떤 배너가 뜨는지 |
| §10-13 (트리밍 깜빡임) | 상한 테스트가 `seq` 순서만 봤다. 누군가 `existing.concat(incoming)` 을 `.map(row => ({...row}))` 로 바꾸면 **전부 통과한다** | `serialMonitorStore.test.ts::hands the surviving rows back as the same objects when it trims` — 살아남은 행의 객체 동일성. 위 변형을 실제로 넣어 보고 **빨개지는 것을 확인**했다 |
| §10-15 (브로드캐스트 무응답) | 가상 장치의 침묵만 고정돼 있었다. 호스트 쪽에서 `0xFF` 를 **겨누지 않는다**는 보장이 없었다 | `backend_settings_source.rs::a_normalized_scan_range_never_reaches_the_broadcast_id` — `MAX_SCAN_ID < BROADCAST_ID` + 경계값 11개 스윕. `MAX_SCAN_ID` 를 255 로 올리면 이 테스트만 막는다 |

§10-13 에 대한 메모: WinUI 의 "전체 재구성 금지" 주석은 `ObservableCollection` 을 손으로
유지하던 구조 때문이었고, Tauri 쪽은 탭별 평범한 배열 + selector 필터 + 가상 리스트라 그
구조적 원인이 없다. 그래서 같은 가드를 **"트리밍이 살아남은 행을 같은 객체로 돌려준다"** 로
옮겼다. 원문 주석을 그대로 테스트로 옮기는 것은 이 구조에서 의미가 없다.

### 2. 화면별 패리티 체크리스트

[parity-checklist.md §2](./parity-checklist.md) — 이 문서 §6 의 각 행에 **WinUI 참조 ·
Tauri 위치 · 검증 방법 · 합격 기준 · 상태**를 붙여 7개 영역으로 재배치했다.
`BLOCKED` 항목은 "현행도 동작하지 않음 / 자리표시자 유지" 가 **합격 기준**이다 —
동작하게 만드는 것이 패리티가 아니다.

체크리스트를 쓰면서 확인한 의도된 차이(= 결함 아님) 네 건을 명시해 뒀다:
API 키 존재 여부만 노출(§11-12 권장안), 시리얼 모니터 별도 창 → 라우트(§11-7 R9),
패킷 필터 값의 언어 비의존화(R8), 운영시간 한국어 하드코딩 → i18n.

### 3. 확인된 패리티 갭 2건 — 문서화만, 코드 수정 없음

둘 다 **순수 로직은 이식·테스트 완료, 앱 크레이트 배선이 빠진** 형태다. 앱 크레이트가 이
호스트에서 빌드되지 않아 수정하면 검증 없는 변경이 되므로, Phase 13 에서는 기록만 했다.
상세는 [parity-checklist.md §4](./parity-checklist.md).

| # | §10 | 증상 | 위치 |
|---|---|---|---|
| G1 | §10-5 장치 ID 단위 명령 직렬화 | `DeviceCommandGate` 가 `SerialService` 의 필드인데 `build_service()` 가 **커맨드 호출마다 새 서비스**를 만든다(호출 지점 18곳). 새 서비스 = 빈 게이트 → 같은 장치로 가는 두 IPC 호출이 겹칠 수 있다. 실장치에서는 COM 포트 배타 접근이 **우연히** 막지만 그것은 게이트가 아니다 | `crates/acc-xbee/src/serial.rs:92`, `src/commands/device.rs:210` |
| G2 | §10-7 PING 시간 페이로드 | `build_service()` 가 가상/실장치 **두 분기 모두 `PingTimeSource` 로 `Box::new(\|\| None)` 을 넘긴다** → PING 이 항상 페이로드 없이 나가고 장치 시계가 갱신되지 않는다. 페이로드 팩토리·타임존 카탈로그·SNTP 보정 시계는 셋 다 이식·테스트돼 있다(36건) | `src/commands/device.rs:219,232` |

- G1·G2 는 **같은 함수**를 고치면 함께 풀린다. `build_service` 가 `&AppState` 를 받아
  ① 장수명 `SerialService` 를 `AppState` 가 소유하게 하고 ② 설정의 `ping_country_code`/
  `ping_time_zone_id` + `state.time.utc_now()` 를 클로저로 묶으면 된다.
- G1 의 선행 조건은 §7 의 `장치 상태 폴링` / `모터 상태 폴링`(둘 다 `NOT_STARTED`)과 같다 —
  "상시 연결 유지" 작업 묶음.
- G2 의 부수 효과: §6 `대시보드 — 시간 동기화 배지` 가 🟡("PC 시계")에서 올라가지 못하는
  것과 뿌리가 같다.
- 참고로 `src/commands/ops.rs:388` 의 주석이 "PING 페이로드가 이미 쓰는 것과 같은 조합"
  이라고 적고 있는데 **사실과 다르다**(운영시간 경로만 그 조합을 쓴다). G2 를 고칠 때 함께
  정리할 자리로 적어 둔다.

> **Phase 25 에서 G1·G2 둘 다 배선됐다** — 아래 "Phase 25 verification" 참고.
> 위 표와 불릿은 Phase 13 감사 시점의 기록으로 남겨 둔다. 단, 위 "해소 방안" 불릿 중
> **① 장수명 `SerialService` 를 `AppState` 가 소유** 는 결과적으로 **불필요** 했다:
> 게이트는 포트 소유권과 무관하므로 `Arc<DeviceCommandGate>` 공유만으로 §10-5 가 성립한다.
> `serial_connect` 는 여전히 탐색 전용이다. G1 이 §7 폴링 루프를 선행 조건으로 적은 것도
> Phase 15 에서 이미 해소됐다(루프 자체는 그때 들어왔다).

### 4. 전환 / 롤백

[parity-checklist.md §5](./parity-checklist.md) 에 신설. `release-process.md` 가 "어떻게
배포하는가" 라면 이쪽은 "**언제 전환해도 되고, 틀어졌을 때 어떻게 돌아오는가**" 다.

- **전환 전제조건 5개** 중 현재 충족은 1개(자동 게이트 통과)뿐 — §3 의 갭 2건 미해소,
  실장치/Windows 검증 미착수, 파일럿 미착수. **전환 가능 상태가 아니다.**
- **기본 자세**: 파일럿이 끝날 때까지 현장 PC 기본 앱은 WinUI(MSIX). Tauri 는 병행 설치해
  같은 장치에 번갈아 붙인다(같은 COM 포트를 동시에 열 수 없으므로 한쪽을 끊고 붙인다).
- **롤백 7단계**: Tauri 종료 → 업데이터 JSON 되돌리기(다른 PC 전파 차단) → WinUI 실행 →
  운영시간 재전송 확인 → 릴레이 상태 확인 → (선택) Tauri 제거 → 로그 수집.
  장치에 남는 영구 변화는 `SET_OPERATE_TIME`/`POWER_CTRL` 2종뿐이고 둘 다 WinUI 로 복구된다.
- **되돌릴 수 없어지는 지점**은 `legacy-winui/` 동결 선언이 아니라 **WinUI MSIX 를 현장 PC
  에서 제거하고 인증서를 폐기한 뒤**다. 그 날짜는 이 문서가 정하지 않는다.

### 5. 호스트에서 못 한 것 (전부 환경 필요)

`parity-checklist.md` §3 의 D1–D11 과 같다. 요약:

| 항목 | 막힌 이유 |
|---|---|
| 프로토콜 골든 캡처 비교 (`tests/golden/*.txt`) | **실장치 COM 캡처가 없다.** 기대 바이트를 추정으로 만들면 구현을 베낀 테스트가 되므로 **만들지 않았다**. 캡처·배치·대조 절차만 D1 에 적었다 |
| 실장치 COM 스모크 / 브로드캐스트 침묵 실측 | 장치·포트 없음 (D2, D3) |
| 설정 이관 실기 (**R4**) | 레거시 설정이 있는 현장 PC 필요 (D4) |
| Windows Credential Manager 실기 | Windows 필요 (D5) |
| 시리얼 포트 열거 / 파일·폴더 열기 | Windows 필요 (D6) |
| NSIS/MSI 설치→업데이트 왕복 + 서명 | Phase 12 이연 그대로 (D7) |
| 업데이터 pubkey/endpoint, ARM64 결정 | 제품 결정 (D8, D9) |
| 현장 파일럿 2주 | 전제조건 미충족 (D10) |
| `legacy-winui/` 동결 선언 | 파일럿 미완 — **선언하지 않았고 트리도 건드리지 않았다** (D11) |

### 이식하지 않은 것 / 남은 이연 (Phase 13 1차)

- **G1 / G2 코드 수정** — 위 §3. 앱 크레이트 컴파일 검증이 불가능한 호스트에서 안전 로직
  배선을 바꾸지 않는다. 다음 슬라이스(또는 "상시 연결 유지" 작업)에서 함께 처리한다.
- **골든 캡처 테스트** — 캡처 파일이 생긴 뒤. 절차만 남겼다.
- **§11 BLOCKED 15개** — 하나도 결정하지 않았다. 체크리스트는 "현행과 같은지" 만 본다.
- **운영시간 자동동기화 카운트다운 배지 / 장치·모터 폴링 루프 / 1초 티커 3종** — §7 의
  `NOT_STARTED` 행 그대로. Phase 13 의 범위가 아니다.
- **`legacy-winui/` 동결·삭제** — 손대지 않았다.

---

## Phase 14a verification (프런트엔드 polish — Linux-hostable)

이번 슬라이스는 §5/§6/§7 의 `NOT_STARTED` 세 묶음 — 내비게이션 레일 `ConnectionPopover`,
운영시간 자동동기화 카운트다운 배지, `ErrorBoundary` + 중앙 토스트 — 를 프런트엔드 전용으로
구현한다. G1/G2·`build_service`·장치·모터 폴링 루프는 손대지 않았다(작업 지시가 금지).

### 명령어 (오케스트레이터 검증 — 2026-10-02 04:31 KST)

```bash
cd app && pnpm typecheck && pnpm lint && pnpm test
```

- **`pnpm typecheck`**: PASS (최초 1회 `ConnectionPopover.test.tsx` 의 `getByRole(..., { exact: true })`
  가 Testing Library 타입에 없어 실패 → `name: /^연결$/` 로 고친 뒤 PASS).
- **`pnpm lint`**: PASS (`eslint .`).
- **`pnpm test` (vitest run)**: **323건 PASS / 61 파일** (Phase 13 베이스라인 305 + 신규 18:
  `shell/ConnectionPopover.test.tsx` 6, `routes/operating-hours/AutosyncCountdownBadge.test.tsx` 3,
  `ipc/invoke.test.ts` 3, `components/ErrorBoundary.test.tsx` 3, `components/Toaster.test.tsx` 3).
  기존 ServerMonitor/DeviceDetail 등의 `act(...)` stderr 경고는 Phase 13 이전부터 있던 것이며
  실패는 아니다.
- **Cargo**: 이번 슬라이스는 Rust 파일을 한 줄도 건드리지 않았다(`events.rs` 의
  `OPS_AUTOSYNC_COUNTDOWN` 상수는 Phase 10 에 이미 있었고 값도 바꾸지 않았다) — Phase 13
  베이스라인 **542건** 유지(미재실행; 소스 변경 없음).

### 1. `shell/ConnectionPopover.tsx` — 연결 상태 버튼 + 포트 Flyout

`routes/settings/ConnectionSection.tsx` 와 같은 네 커맨드(`list_serial_ports`/
`serial_connect`/`serial_disconnect`/`serial_status`)를 쓰지만, 그 컴포넌트를 고치지
않고 호출부 로직만 `shell/useSerialConnection.ts` 훅으로 뽑아 재사용했다 — "세 번째 store"
를 만들지 않으라는 지시대로, Zustand store 대신 얇은 훅 하나. `ConnectionSection.tsx` 는
이번 슬라이스가 **한 줄도 건드리지 않았다**(기존 테스트 그대로 유효).

- 보드레이트는 팝오버에 없다 — 빠른 연결 표면이라 포트 + 가상 모드만. 연결 시 쓰는 값은
  `status.baudRate`(마지막 연결값) 또는 기본 115200.
- 트리거 버튼의 접근성 이름은 `ConnectionPopover_Title`(연결 상태) — 패널 안의
  `Connect_Text`(연결) 버튼과 이름이 겹치지 않도록 새 i18n 키 1개를 추가했다
  (`Connection_Header.Header` 재사용 시 두 버튼 이름이 "연결" 로 겹쳐 테스트에서 모호해짐).
- 아이콘은 `lucide-react` 의 `Plug`/`Unplug` — 전용 SVG 지오메트리를 새로 그리지 않았다.
- **알려진 갭**: Settings 페이지에서 연결해도 팝오버는 상태를 구독하지 않으므로 다음에
  열 때만 갱신된다 — `architecture.md` 가 이미 지목한 "connection vs settings store 분리"
  과제이고, 이번 슬라이스 범위 밖이다.

### 2. `routes/operating-hours/AutosyncCountdownBadge.tsx` — 60초 카운트다운

`app/src-tauri/src/events.rs` 에 `OPS_AUTOSYNC_COUNTDOWN` 상수가 선언돼 있지만 그렙으로
확인한 결과 **호출부가 0곳**이다(`acc_backend::ops_autosync` 는 매시 자동동기화 루프만
돌리고 이 이벤트를 쏘지 않는다). 작업 지시의 두 선택지 중 "문서화된 이벤트 모양을 따르는
정직한 프런트 카운트다운" 쪽을 골랐다:

- `listen<{ secondsRemaining: number }>("ops://autosync-countdown", …)` 로 구독만 해 두고,
  이벤트가 오면 그 순간부터 1초씩 깎는 로컬 타이머를 돈다 — WinUI 의
  `CountdownStartRequested` 이벤트 → `DispatcherQueueTimer` 와 같은 모양
  (`OperatingHoursSyncPage.xaml.cs:33-55`).
- 이벤트가 한 번도 오지 않으면(현재 이 호스트의 실제 상태) **아무것도 렌더링하지 않는다** —
  60초를 혼자 반복해서 세는 가짜 배지를 만들지 않았다. "정직한 미구현" 쪽이다.
- 백엔드 emitter 를 `acc-backend::ops_autosync` 에 매다는 작업은 이연 — 그 크레이트를
  건드리는 것은 이번 슬라이스의 "프런트 전용" 제약과 호스트의 앱 크레이트 컴파일 불가
  둘 다에 걸린다.

### 3. `ipc/invoke.ts` + `components/{ErrorBoundary,Toaster}.tsx` — 에러 중앙화

- `ipc/invoke.ts` 는 `@tauri-apps/api/core` 의 `invoke` 를 감싸 실패 시
  `stores/toastStore.ts` 에 토스트를 쌓고 **다시 던진다** — 현행 WinUI 의 무음 `catch {}`
  는 이식하지 않는다는 지시대로다. `AppError`/`thiserror` 는 **만들지 않았다**: 백엔드
  에러 타입 재설계는 이번 지시 범위 밖이고, 커맨드가 이미 던지는 문자열 에러를 그대로
  토스트 문구로 쓴다.
- 토스트 UI(`components/Toaster.tsx`)는 새 의존성 없이 직접 작성 — `sonner` 는 설치하지
  않았다. `components/ui/dialog.tsx`/`switch.tsx` 가 이미 세운 "no Radix, 직접 작성"
  컨벤션을 그대로 따른 것이고, 이 세션에서는 `pnpm add` 도 실행할 수 없었다는 점도 있다.
- **연결한 소비자 1곳**: `ipc/settings.ts` 의 `settingsPatch` 만 `ipc/invoke.ts` 를 거치게
  바꿨다 — §6 "설정 — 저장 실패 알림" 행의 구체적 소비자다. `get_app_settings` 등 나머지
  함수는 바꾸지 않았다(부팅 시 "백엔드 없음" 무음 폴백은 테스트/웹 프리뷰에서 의도된
  동작이라, 토스트를 켜면 거기서 매번 뜬다).
- `components/ErrorBoundary.tsx` 는 `shell/AppShell.tsx` 의 `<Outlet/>` 만 감싼다 —
  타이틀바/내비 레일은 라우트가 죽어도 살아남는다. **러스트 panic hook 은 포함하지
  않았다** — `main.rs` 는 이번 슬라이스가 건드리지 않은 크레이트고, §8 "전역 panic / 에러
  수집" 행은 그래서 여전히 `TESTING`(프런트 절반만)이다.

### 4. 상태 행 정정만 — 재구현 없음

§7 "트래픽 인디케이터 감쇠"와 "1초 티커 3종"은 각각 Phase 9a 와 9b/9f/9g 에서 이미 구현이
끝나 있었는데 `migration-status.md` 가 갱신되지 않은 채 `NOT_STARTED` 로 남아 있었다. 코드는
한 줄도 바꾸지 않고 상태/비고만 고쳤다 — 위 §7 표와 각 행의 비고에 증거 경로를 적었다.
"트래픽 인디케이터 감쇠"는 전용 테스트가 없어 `DONE` 이 아니라 `TESTING` 으로 남긴다.

### 이식하지 않은 것 / 남은 이연 (Phase 14a)

- **Rust panic hook (`main.rs`)** — §5 "전역 에러 안전망" 의 백엔드 절반. 프런트 전용 제약.
- **`ops://autosync-countdown` 백엔드 emitter** — `acc-backend::ops_autosync` 배선. 이연.
- **ConnectionPopover ↔ Settings 페이지 상태 동기화** — 두 화면이 각자 상태를 들고 있다.
  Zustand store 통합은 `architecture.md` 가 이미 지목한 별도 과제.
- **G1/G2 / `build_service` / 장치·모터 폴링 루프** — 작업 지시가 범위 밖으로 명시.

---

## Phase 14b verification (`ops://autosync-countdown` emitter + connection store)

> **Superseded (2026-11-09, 2cb5840):** 이 절의 `ops://autosync-countdown` emitter 와
> `AutosyncCountdownPayload`(`acc_backend::ops_autosync`)는 자동 동기화와 함께 제거됐고 카운트다운 배지도 없다.
> 이 절은 당시 기록으로 남긴다.

Phase 14a 가 이연했던 두 갭을 메웠다. (1) `ops_load_from_server` 성공 시
`ops://autosync-countdown` emit, (2) ConnectionPopover ↔ Settings 공유 Zustand store.

### 명령어 (오케스트레이터 검증 — 2026-10-02 04:50 KST)

```bash
cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee
cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings
cd app && pnpm typecheck && pnpm lint && pnpm test
```

- **`cargo test`**: **543건 PASS** (Phase 13/14a 베이스라인 542 + 신규 1:
  `countdown_payload_serializes_as_camel_case`).
- **`cargo clippy ... -D warnings`**: PASS (`acc-backend`/`acc-core`/`acc-xbee`).
- **`pnpm typecheck` / `pnpm lint`**: PASS.
- **`pnpm test`**: **328건 PASS / 62 파일** (Phase 14a 베이스라인 323 + 신규 5:
  `stores/connectionStore.test.ts`).
- **앱 크레이트**: 이 호스트에서 여전히 빌드 불가 — `ops_load_from_server` 의 실제
  `app.emit` 경로는 단위 테스트·타입 수준만 검증했고 수동 클릭 E2E 는 Windows 필요.

### 구현 요약

1. **Emitter**: `acc_backend::ops_autosync::AutosyncCountdownPayload { seconds_remaining }`
   (`camelCase` JSON). 호출부 = `commands/ops.rs::ops_load_from_server` (WinUI
   `LoadFromServerAsync` → `CountdownStartRequested` 패리티). 매시 `run_once` 루프는
   건드리지 않음.
2. **Store**: `stores/connectionStore.ts` — `useSerialConnection` 얇은 래퍼,
   `ConnectionSection` 최소 적응(보드레이트/자동연결/가상모드는 로컬 유지).

---

## Phase 15 verification (장치 상태 폴링 + 모터 상태 폴링)

### ✅ 실행 검증 완료 (2026-10-02 KST, 오케스트레이터)

구현 Claude 세션에서는 `cargo`/`pnpm` 권한이 거부되어 추정 숫자만 남겼고, 오케스트레이터가
아래 명령으로 확정했다:

```bash
cd app/src-tauri && cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee
cd app/src-tauri && cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings
cd app && pnpm typecheck && pnpm lint && pnpm test
```

리뷰 중 `acc-xbee::polling::LoopSupervisor::is_running()` 버그(취소 없이 자체 종료 시
영원히 `true`)는 구현 세션에서 `finished: Option<Arc<AtomicBool>>` 로 이미 수정된 상태였고,
`cargo test` 로 함께 통과를 확인했다.

검증 중 clippy만 실패했다 — `clippy::bool_assert_comparison`:
`acc-core/tests/device_status_apply.rs` 4건 + `acc-backend/tests/dashboard_sync.rs` 3건.
모두 `assert!(…)` / `assert!(!…)` 로 최소 수정 후 clippy 재통과.

### 실행 결과 (확정)

- **`cargo test`** (`acc-backend`/`acc-core`/`acc-protocol`/`acc-xbee`): **564 passed**
  (Phase 14b 543 + 21; 추정과 일치).
- **`cargo clippy ... -D warnings`**: **PASS** (`acc-backend`/`acc-core`/`acc-xbee`, 위 assert
  수정 후).
- **`pnpm typecheck` / `pnpm lint`**: **PASS**.
- **`pnpm test`**: **335 passed** (64 files; Phase 14b 328 + 7; 추정과 일치).
- **앱 크레이트**: 이 호스트에서 여전히 전체 빌드 스킵(gio-sys / 이전 Phase 들과 동일).
  라이브러리 크레이트·프런트 단위 테스트만 검증.

### 구현 요약

1. **루프/정책 로직 — 라이브러리 크레이트**:
   - `acc_xbee::polling` — `LoopSupervisor`(단일 취소 가능 루프, `EnsureXPolling`/`StopXPolling`
     패턴 공용화) + `TaskSpawner` 트레이트(`acc_backend::services::TaskSpawner` 와 동일 모양,
     크레이트 간 의존을 만들지 않기 위해 별도 정의) + `TokioSpawner`.
   - `acc_xbee::status_poll` — `DeviceStatusPingSink`/`DeviceStatusSink`/`StatusPollingSettings`
     트레이트 + `run()`(`RunStatusPollingLoopAsync` 이식, 간격은 매 틱 live-read) +
     `DeviceStatusPoller`(`EnsureStatusPolling`/`StopStatusPolling` 이식).
   - `acc_xbee::motor_poll` — `MotorStatusSink`/`MotorPollingTarget`/`MotorPollingSettings`
     트레이트 + `run()`(`RunMotorsPollingLoopAsync` 이식, 시작 즉시 1회 + 인터벌) +
     `MotorPollingPoller`(`EnsureMotorsPollingState`/`StopMotorsPolling` 이식,
     `restartIfRunning` 포함).
   - `acc_core::device::Device::{apply_status_from, apply_disconnected_status}` —
     `ApplyDeviceStatus`/`ApplyDisconnectedStatus` 순수 이식(이름/모션 메타데이터는 건드리지
     않고 연결 관련 필드만 갱신/리셋).
   - `acc_backend::dashboard_sync::DeviceRoster::update` — 폴링 루프가 명부의 한 장치를
     id 로 찾아 제자리에서 갱신하는 쓰기 경로(기존 `replace`/`snapshot` 과 같은 lock 공유).
2. **앱 크레이트 — 얇은 어댑터**: 신규 `src/polling.rs`.
   - `ensure_status_polling(app)` — `device_scan` 완료 후 호출(`ReplaceDashboardDevices` →
     `EnsureStatusPolling` 패리티). 핑 싱크/롯스터 싱크/세팅은 모두 `AppHandle` 을 들고 매
     호출 시점에 `AppState` 를 다시 읽는 얇은 래퍼 — `build_service` 를 매 커맨드마다 새로
     구성하는 기존 패턴(`commands/device.rs` 의 G1) 그대로 유지, 이번 슬라이스에서 "고치지"
     않았다.
   - `device_motor_polling_ensure`/`device_motor_polling_stop` 커맨드 — 프런트가 탭
     마운트/언마운트·토글·인터벌 변경마다 직접 호출. 병합 대상(`device.Motors` 등가)은
     `ensure` 호출마다 프런트가 보낸 현재 모터 스냅샷으로 새로 시딩해 그 루프 인스턴스 동안만
     보관 — Rust 쪽에 영구 상태 없음(이 모듈 문서 참고).
   - `AppState` 에 `status_polling`/`motor_polling: Mutex<LoopSupervisor>` 2개 필드 추가.
   - `lib.rs`: `CloseRequested`/`ExitRequested` 양쪽에서 `polling::stop_all_polling` 호출(Phase 10
     의 `stop_backend_services` 와 동일한 자리).
3. **프런트엔드**:
   - `routes/device-detail/useMotorPolling.ts` **재작성** — 더 이상 자체 `setInterval` 로
     `pollMotorState` 를 직접 호출하지 않고, `device_motor_polling_ensure`/`_stop` 으로 Rust
     루프를 시작/정지하고 `device://motor-state` 를 구독해 결과를 적용한다
     (`deviceDetailStore::applyMotorState`). 의존성 배열이 바뀔 때마다 effect cleanup(stop) →
     재실행(ensure) 이 일어나는 것으로 `restartIfRunning: true` 를 대신한다 — 별도 restart
     경로를 만들지 않았다. "개요 탭에서만", "언마운트 시 정지" 는 동작 유지.
   - 신규 `routes/dashboard/useDeviceStatusEvents.ts` — `device://status-changed` 구독,
     `deviceStore::applyDeviceStatus` 로 병합. `DashboardPage.tsx` 에 마운트.
   - `ipc/device.ts` 에 `deviceMotorPollingEnsure`/`deviceMotorPollingStop` 추가,
     `ipc/events.ts` 에 두 이벤트 이름 상수 추가, `ts-rs` 가 생성했을 `ipc/MotorStatePayload.ts`
     는 기존 DTO 파일들과 같은 방식으로 **손으로 맞춰 작성**(앱 크레이트가 빌드되지 않아 실제
     생성은 못 함 — 위 "실행 검증 불가" 참고).

---

## Phase 16 verification (모터별 `MoveMotorCommand`)

### ✅ 실행 검증 완료 (2026-10-02 KST, 오케스트레이터)

구현 Claude 세션에서는 `cargo`/`pnpm` 권한이 거부되어 "실행 검증 불가"만 남겼고, 오케스트레이터가
아래 명령으로 확정했다:

```bash
cd app/src-tauri && cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee
cd app/src-tauri && cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings
cd app && pnpm typecheck && pnpm lint && pnpm test
```

### 실행 결과 (확정)

- **`cargo test`** (`acc-backend`/`acc-core`/`acc-protocol`/`acc-xbee`): **564 passed**
  (Phase 15 와 동일 — 신규 Rust 테스트 0건, 기존 `encode_move`/`send_binary_command` 재사용).
- **`cargo clippy ... -D warnings`**: **PASS** (`acc-backend`/`acc-core`/`acc-xbee`).
- **`pnpm typecheck` / `pnpm lint`**: **PASS**.
- **`pnpm test`**: **343 passed** (66 files; Phase 15 335 + 8 —
  `lib/motor.test.ts` **5** + `MotorGrid.test.tsx` **3**. 구현 세션 예상은 motor 6건/합 344였으나
  실제 `motor.test.ts` 는 빈 범위 케이스를 한 `it` 으로 묶어 5건).
- **앱 크레이트**: 이 호스트에서 여전히 전체 빌드 스킵(gio-sys / 이전 Phase 들과 동일).

### 구현 요약

1. **TS 순수 헬퍼 — `app/src/lib/motor.ts`**: `acc_protocol::motors::MotorState` 의
   `raw_to_angle`/`angle_to_raw`(= C# `ConvertRawToAngle`/`ConvertAngleToRaw`)를 그대로 이식.
   유효하지 않은 범위(양쪽 폭이 0)는 값을 그대로 통과시키고, 그 외에는 비율 변환 후 설정된
   경계로 클램프한다 — Rust `motor_state.rs` 테스트와 동일한 케이스(120°↔2048raw 변환, 경계
   밖 입력 클램프, 빈 범위 통과)를 `lib/motor.test.ts` 에 포팅했다.
2. **커맨드 — `commands/device.rs::device_move_motor`**: `device_id`/`motor_id`/`position`(raw
   `f64`)을 받아 `encode_move(HOST_ID, device_id, motor_id, position)` 으로 패킷을 만들고
   `SerialService::send_binary_command` 로 전송한다. `MoveMotorAsync` 와 동일하게 **응답을
   기다리지 않고 재핑도 하지 않는다** — 모터 상태는 Phase 15 의 모터 폴링 루프가 뒤따라
   갱신한다. `build_service`/`current_serial` 패턴은 기존 커맨드들과 동일하게 재사용(G1 고치지
   않음). `lib.rs` 의 `invoke_handler!` 목록에 알파벳 순서로 등록.
3. **프런트 — `MotorGrid.tsx`**: 슬라이더가 `readOnly` 표시 전용이었던 것을, `MotionControlCard`
   의 seek 슬라이더와 동일한 "드래그 중엔 로컬 상태만, `pointerUp` 에서 커밋" 패턴으로 바꿨다
   (`Slider_PointerCaptureLost` 패리티 — 매 `input`/`change` 틱마다 보내지 않는다). 커밋 시
   `lib/motor.ts::angleToRaw` 로 각도를 raw 로 변환해 `deviceDetailStore::moveMotor` 를 호출한다.
   오류 상태인 모터도 WinUI 처럼 이동을 막지 않는다(별도 `disabled` 없음).
4. **스토어 — `deviceDetailStore.ts::moveMotor`**: IPC 호출 전에 해당 모터의 `position`/
   `anglePosition` 을 낙관적으로 갱신해, 명령이 왕복하는 동안 썸이 드래그 전 각도로 되튕기지
   않게 한다. `positionDisplay` 문자열은 그대로 두고 다음 폴링/새로고침이 갱신하도록
   남겨뒀다(백엔드의 `"0.0"` 서식/half-even 반올림을 프런트에 복제하지 않기 위한 선택 —
   폴링이 꺼져 있으면 수동 "새로고침" 전까지 문구가 약간 뒤처질 수 있다, 아래 "남은 갭"
   참고). IPC 실패는 `applyMotion` 과 동일하게 조용히 삼킨다(fire-and-forget).
5. **IPC — `ipc/device.ts::deviceMoveMotor`**: `invoke("device_move_motor", { deviceId,
   motorId, position })`, 반환값 없음.

### 남은 갭 / 다음 단계로 이연

- **`positionDisplay` 낙관적 갱신 미포함**: 위 4번 참고. WinUI 는 바인딩된 객체 속성이라
  드래그 직후 텍스트도 즉시 바뀌지만, 이번 포팅은 각도/raw 두 숫자만 낙관적으로 갱신하고
  표시 문자열은 폴링이 돌아올 때까지(모터 폴링이 꺼져 있으면 "새로고침" 누를 때까지) 이전
  값을 보여준다. 포맷팅 로직(`format_one_decimal`/`format_raw_value`, half-away-from-zero 와
  half-to-even 반올림이 섞여 있다)을 프런트에 중복 이식하는 비용 대비 체감 효과가 작다고
  판단했다 — 필요해지면 `lib/motor.ts` 에 추가하면 된다.
- G1/G2, 운영시간 뒤로가기 버튼, ARM64, XBee 전용 설정 표면, `ipc/invoke` 토스트 전면 이관,
  `main.rs` 패닉 훅, `ConnectionConverters` 대량 포팅 — 작업 지시대로 전부 건드리지 않았다.
  (실행 검증은 오케스트레이터가 위 명령으로 확정함.)

### 의도적으로 손대지 않은 것

- **G1(`build_service` 싱글턴)/G2(`PingTimeSource`)** — 작업 지시대로 "고치지" 않았다. 두 폴링
  루프 모두 매 틱 `build_service` 를 새로 구성한다(기존 `device_ping`/`device_scan` 과 동일
  패턴) — 비효율적이지만(매 핑마다 실제 포트 모드에서는 포트를 다시 열게 됨) 이 슬라이스의
  범위가 아니다.
- **장치 상태 폴링 토글을 다시 켜는 경로** — WinUI 와 동일하게 `EnsureStatusPolling` 의 유일한
  호출부가 `ReplaceDashboardDevices`(= `device_scan`) 뿐이라, 토글을 끈 뒤 다시 켜는 것만으로는
  루프가 재개되지 않는다(재스캔이 필요) — 레거시 동작을 그대로 옮겼을 뿐, "고치지" 않았다.
- **운영시간 뒤로가기 버튼 / XBee 전용 설정 표면 / §11 BLOCKED / G1·G2 자체** — 작업 지시대로
  건드리지 않았고 상태도 바꾸지 않았다.

## Phase 17 verification (부팅 시 마지막 포트 자동연결 → 범위 스캔)

### ✅ 실행 검증 완료 (2026-10-02 ~06:01 KST, 오케스트레이터)

구현 Claude 세션에서는 `cargo`/`pnpm` 권한이 거부되어 "실행 검증 불가"만 남겼고, 오케스트레이터가
아래 명령으로 확정했다:

```bash
cd app/src-tauri && cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee
cd app/src-tauri && cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings
cd app && pnpm typecheck && pnpm lint && pnpm test
```

### 실행 결과 (확정)

- **`cargo test`** (`acc-backend`/`acc-core`/`acc-protocol`/`acc-xbee`): **564 passed**
  (Phase 16 과 동일 — 이번 슬라이스는 Rust 미변경).
- **`cargo clippy ... -D warnings`**: **PASS** (`acc-backend`/`acc-core`/`acc-xbee`).
- **`pnpm typecheck` / `pnpm lint`**: **PASS**.
- **`pnpm test`**: **358 passed** (68 files; Phase 16 343 + 15 —
  `lib/autoConnect.test.ts` **8** + `shell/useLastPortAutoConnect.test.tsx` **7**).
- **앱 크레이트**: 이 호스트에서 여전히 전체 빌드 스킵(gio-sys / 이전 Phase 들과 동일).

### 구현 요약

1. **순수 정책 헬퍼 — `app/src/lib/autoConnect.ts`**: `SettingsViewModel
   .StartLastPortAutoConnectIfEnabled`(~486-500)의 가드 체인을 그대로 이식한
   `resolveAutoConnectPort({ autoConnectEnabled, virtualMode, lastComPort, availablePorts })`.
   토글 꺼짐 / 가상모드 / `lastComPort` 공백(또는 공백문자만) / 포트 목록에 없음 네 가지 모두
   `null` 을 반환하고, 통과하면 `{ port }` 를 반환한다 — `port` 는 `lastComPort` 가 아니라
   `availablePorts` 쪽 표기(대소문자)를 그대로 쓴다. WinUI 가 `Equals(...,
   OrdinalIgnoreCase)` 로 찾은 뒤 `AvailablePortOptions[i].PortName` 을 `SelectedPort` 에
   대입하는 것과 동치. 가드 분기 + 대소문자 무시 매칭 + 빈 목록 케이스를
   `lib/autoConnect.test.ts` 8건으로 커버.
2. **부팅 훅 — `app/src/shell/useLastPortAutoConnect.ts`**: `useBackendApiKeyBoot`/
   `useBackendServices` 와 같은 자리(`App.tsx`)에서 마운트 시 1회 실행. `useRef` 플래그로
   StrictMode 의 mount→cleanup→remount 이중 호출을 막는다(다른 두 부팅 훅은 멱등 호출(presence
   조회, idempotent gate open)이라 이 가드가 필요 없었지만, 이 훅은 `serial_connect`/
   `device_scan` 처럼 한 번만 쏴야 하는 부수효과가 있어 새로 추가했다). 순서: `get_app_settings`
   로딩 → 실패하거나(Tauri 백엔드 없음) `resolveAutoConnectPort` 가 `null` 이면 조용히 종료 →
   통과하면 `connectionStore.connect(port, lastBaudRate || 115200, false)` → **연결 성공
   (`status.connected === true`)일 때만** `deviceStore.scan(scanStartId, scanEndId)`. `connect`
   가 실패를 던지지 않고 `null` 을 돌려주는 기존 계약(`connectionStore.ts`)을 그대로 활용했다.
3. **배선 — `App.tsx`**: `useLastPortAutoConnect()` 를 `useBackendServices()` 바로 뒤에 추가.
   라우팅/다른 부팅 훅 순서는 건드리지 않았다.
4. **스캔 범위 정규화 재사용 안 함**: WinUI 의 `ScanConfiguredRangeAsync` 자체는 범위를
   정규화하지 않는다 — `SaveNormalizedScanRange` 가 `ScanStartId`/`ScanEndId` 를 **저장 시점**에
   이미 `min`/`max` 로 스왑해 둔다(`routes/settings/CommunicationSection.tsx` 의
   `commitScanRange` 가 이미 동일하게 저장 시점에 정규화한다). 그래서 부팅 훅은
   `settings.scanStartId`/`scanEndId` 를 그대로 `deviceStore.scan` 에 넘긴다 — 별도 정규화
   헬퍼를 새로 만들지 않았다.
5. **테스트 — `shell/useLastPortAutoConnect.test.tsx`** (7건, IPC 레이어만 모킹하고 실제
   `connectionStore`/`deviceStore` 를 그대로 태운다): (a) 토글 꺼짐 → connect 안 함 (b) 가상모드
   → connect 안 함 (c) 포트 목록에 없음 → connect 안 함 (d) 성공 → connect 1회 + 설정된 범위로
   scan 1회 (e) connect 실패(reject) → scan 안 함 (f) Tauri 백엔드 없음(`get_app_settings`
   reject) → 전부 조용히 종료 (g) React `StrictMode` 로 마운트해 effect 가 이중 호출돼도
   connect/scan 이 각 1회만 나가는지 확인. 매 테스트가 `setTimeout` 매크로태스크로 플러시하는
   `flushMicrotasks()` 를 쓴다 — 훅이 설정→포트→연결→스캔 네 단계를 순차로 await 하므로,
   고정된 횟수의 `await Promise.resolve()` 로는 체인 깊이에 따라 깨지기 쉽다고 판단했다.

### 남은 갭 / 다음 단계로 이연

- **`serial_connect` 는 여전히 프로브 전용**(§6 행 비고 그대로) — 이 슬라이스는 그 위에서 호출
  순서만 추가했을 뿐, `acc-xbee::SerialService` 오케스트레이션 연결은 손대지 않았다.
- **G1(`build_service` 싱글턴)/G2(`PingTimeSource`)** — 작업 지시대로 그대로 `BLOCKED`/미착수.
- **수동 Connect 는 스캔하지 않음** — `ConnectionSection`/`ConnectionPopover` 의 Connect
  버튼은 건드리지 않았다. `autoScanAfterConnect: false` 경로는 WinUI 와 동일하게 전혀
  스캔하지 않는다.

### 의도적으로 손대지 않은 것

- G1/G2 앱 크레이트 싱글턴/실제 포트 소유권, 운영시간 뒤로가기 버튼, ARM64, 골든 COM 캡처,
  현장 파일럿, `legacy-winui/` 동결, 실제 keyring `PasswordVault`, 업데이터 pubkey/host,
  `ConnectionConverters` 대량 포팅, `ipc/invoke` 토스트 전면 확장, `positionDisplay` 폴리시,
  panic hook — 작업 지시대로 전부 건드리지 않았다.
- `git push` 하지 않음. 커밋은 오케스트레이터 검증 후 수행.

---

## Phase 18 verification (사용자 액션/뮤테이션 IPC 토스트 확장)

### ✅ 실행 검증 완료 (2026-10-02 ~06:24 KST, 오케스트레이터)

구현 Claude 세션에서는 `cargo`/`pnpm` 권한이 거부되어 "실행 검증 불가"만 남겼고, 오케스트레이터가
아래 명령으로 확정했다:

```bash
cd app/src-tauri && cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee
cd app/src-tauri && cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings
cd app && pnpm typecheck && pnpm lint && pnpm test
```

### 실행 결과 (확정)

- **`cargo test`** (`acc-backend`/`acc-core`/`acc-protocol`/`acc-xbee`): **564 passed**
  (Phase 17 과 동일 — 이번 슬라이스는 Rust 미변경).
- **`cargo clippy ... -D warnings`**: **PASS** (`acc-backend`/`acc-core`/`acc-xbee`).
- **`pnpm typecheck` / `pnpm lint`**: **PASS**.
- **`pnpm test`**: **384 passed** (74 files; Phase 17 358 + 26 —
  `ipc/device.toast.test.ts` **6** + `serial.toast.test.ts` **3** +
  `operatingHours.toast.test.ts` **4** + `backend.toast.test.ts` **5** +
  `serverMonitor.toast.test.ts` **3** + `settings.toast.test.ts` **5**).
- **앱 크레이트**: 이 호스트에서 여전히 전체 빌드 스킵(gio-sys / 이전 Phase 들과 동일).

### 구현 요약

1. **`ipc/invoke.ts` 는 무변경.** Phase 14a 가 만든 토스트+재던지기 래퍼(`invokeWithToast`
   로 각 파일에서 `invoke as invokeWithToast` 로 임포트)를 그대로 재사용했다 — 새 래퍼, 새
   `AppError` 타입, 새 의존성 전부 추가하지 않았다.
2. **대상 6개 파일의 사용자 액션/뮤테이션 커맨드만 전환** — §5 "에러 처리 중앙화" 행 비고에
   함수명 전체 목록을 적었다(여기서 중복하지 않는다). 각 파일은 바뀌지 않는 읽기/폴링 함수를
   위해 `@tauri-apps/api/core` 의 `invoke` 를 그대로 남겨두고, 바뀐 함수만 `invokeWithToast` 를
   쓰도록 두 임포트를 나란히 뒀다 — `ipc/settings.ts` 의 기존 `settingsPatch` 패턴과 동일한
   모양이다.
3. **무음 허용목록은 작업 지시의 예시를 그대로 따랐고, 예외 1건만 직접 판단했다** —
   `backendTasksSetAllowed`. 작업 지시는 이것을 "UI 에서 토글할 때" 토스트 예시로 들었지만,
   실제 유일한 호출부 `shell/useBackendServices.ts` 는 API 키가 이미 저장되어 있는 **모든
   부팅**에서도 똑같이 실행된다(`useBackendApiKeyBoot` 가 presence 를 감지해 게이트를 열면
   그 효과가 돈다) — UI 토글로만 열리는 경로와 분리돼 있지 않다. 백엔드가 닿지 않는 매
   실행마다 토스트가 뜨는 쪽보다, 기존처럼 조용히 아무 일도 하지 않는 쪽이 작업 지시의
   "부팅마다 뜨는 것은 피하라" 원칙에 더 맞는다고 판단해 무음으로 남기고 `ipc/backend.ts` 의
   doc 주석에 사유를 적었다. `deviceGetOperatingHours` 도 작업 지시의 토스트 목록 5개
   (`opsPushToServer`/`opsSendToDevice`/`opsSendToDeviceRange`/`opsCompareDevice`/
   `opsCompareDeviceRange`) 에 없어 열거되지 않은 채로 무음을 유지했다 — 읽기 성격이
   `backendGetStoreDetail` 류와 더 가깝다고 보고 범위를 넓히지 않았다.
4. **호출부의 기존 `catch`/`.catch()` 는 거의 손대지 않았다.** UI 상태(인라인 배너, 버튼
   재활성화)를 쓰는 catch — `deviceDetailStore.ts` 의 `setPower`/`unlockRelay`/
   `clearDeviceError`/`saveFile`/`verifyFile`/`selectFile`/`fetchFiles`/`loadDevice`,
   `connectionStore.ts` 의 `connect`/`disconnect`, `backendSettingsStore.ts`/
   `RegistrationWizard/index.tsx` 의 `statusMessage` 류, `operatingHoursStore.ts` 의
   각 액션 — 는 전부 그대로 뒀다(토스트 + 재던지기가 있어도 그 catch 는 여전히 실행된다).
   아무 것도 하지 않던 빈 `catch`/`.catch(() => {})` 는 **지우지 않았다** — fire-and-forget
   호출(`void x().catch(() => {})`)에서 지우면 언핸들드 프로미스 거부가 생기므로, 대신 주석만
   "이제 `ipc/invoke.ts` 가 토스트를 띄운다" 는 사실에 맞게 고쳤다: `deviceDetailStore.ts` 의
   `applyMotion`/`moveMotor`, `ConnectionSection.tsx`/`ConnectionPopover.tsx` 의 가상모드/
   자동연결 토글 핸들러, `routes/settings/index.tsx` 의 파일/폴더 열기 버튼,
   `TimeSyncCard.tsx::handleSyncNow`, `ScanDialog.tsx::handleStartScan`.
5. **테스트 — 6개 신규 `*.toast.test.ts` 파일**, `ipc/invoke.test.ts`/`diagnostics.test.ts` 와
   같은 컨벤션(`@tauri-apps/api/core` 를 `vi.mock`, `useToastStore.setState({ toasts: [] })` 로
   리셋). 각 파일에 토스트 1건 이상 + 무음 1건(파일별 silent allowlist 중 하나) 단언을 넣었다.

### 남은 갭 / 다음 단계로 이연

- G1/G2, 운영시간 뒤로가기 버튼, ARM64, 골든 COM 캡처, 현장 파일럿, `legacy-winui/` 동결, 실제
  keyring `PasswordVault`, 업데이터 pubkey/host, `ConnectionConverters` 대량 포팅,
  `positionDisplay` 폴리시, panic hook, G1/G2 — 작업 지시대로 전부 건드리지 않았다.
- `backendTasksSetAllowed` 를 토스트로 돌리고 싶다면, 부팅 경로와 명시적 UI 토글 경로를 먼저
  분리해야 한다(현재는 같은 효과(effect)가 둘 다를 담당).
- 실행 검증은 오케스트레이터가 위 명령으로 확정함(2026-10-02 ~06:24 KST).

### 의도적으로 손대지 않은 것

- `ipc/invoke.ts` 자체(래퍼 로직), G1/G2, 운영시간 뒤로가기 버튼, ARM64, `legacy-winui/` 동결,
  실제 keyring `PasswordVault`, 업데이터 pubkey/host, `ConnectionConverters` 대량 포팅,
  `positionDisplay` 폴리시, panic hook, Rust 전체(변경 0줄) — 작업 지시대로 전부 건드리지 않았다.
- `git push` 하지 않음, `git commit` 하지 않음. 커밋은 오케스트레이터 검증 후 수행.

## Phase 19 verification (값 변환기 17종 — `ConnectionConverters.cs` 포팅)

### ✅ 실행 검증 완료 (2026-10-02 ~06:37 KST, 오케스트레이터)

구현 Claude 세션에서는 `cargo`/`pnpm` 권한이 거부되어 "실행 검증 불가"만 남겼고, 오케스트레이터가
아래 명령으로 확정했다:

```bash
cd app/src-tauri && cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee
cd app/src-tauri && cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings
cd app && pnpm typecheck && pnpm lint && pnpm test
```

### 실행 결과 (확정)

- **`cargo test`** (`acc-backend`/`acc-core`/`acc-protocol`/`acc-xbee`): **564 passed**
  (Phase 18 과 동일 — 이번 슬라이스는 Rust 미변경).
- **`cargo clippy ... -D warnings`**: **PASS** (`acc-backend`/`acc-core`/`acc-xbee`).
- **`pnpm typecheck` / `pnpm lint`**: **PASS**.
- **`pnpm test`**: **446 passed** (77 files; Phase 18 384 + 62 —
  `lib/color.test.ts` **32** + `lib/status.test.ts` **12** + `lib/format.test.ts` **18**).
  구현자가 손으로 센 케이스 수(62)와 실측이 일치했다.
- **앱 크레이트**: 이 호스트에서 여전히 전체 빌드 스킵(gio-sys / 이전 Phase 들과 동일).

### 구현 요약

1. **브러시 11종 → `lib/color.ts`**: 각 함수가 `var(--conn-*)`/`var(--ops-*)` 문자열을 반환하고,
   토큰 값은 `app.css` `:root`/`.dark` 에 정의. `ThemeAwareBrushes.NeutralBrush` 는
   `--conn-neutral`(라이트 `#6B7280` / 다크 `rgba(255,255,255,0.3608)`)로.
2. **라벨/아이콘/가시성 5종 → `lib/status.ts`**: `visibleWhen`/`hiddenWhen` 불리언 헬퍼로
   WinUI `Visibility` 타입을 만들지 않음.
3. **숫자 포맷 2종 → `lib/format.ts`**: `timeSpanToShortString`/`intToPaddedId`.
4. **호출부 배선은 `IntToPaddedId` 1건만** (`DeviceCard.tsx`/`DeviceHeader.tsx`). 나머지 알려진
   중복은 시각적 변경이거나 이미 C# 과 동일한 헥스라 의도적으로 보류 — 아래 "안 배선함" 절
   참고.
5. **테스트 — 신규 3파일 62케이스**, 표 기반 패리티(`it.each`).

### 포팅한 18종 (공개 `IValueConverter` 클래스 전수)

작업 지시 본문의 번호 매김(17개, `BoolToVisibility`/`InverseBoolToVisibility` 를 한 항목으로
묶음)과 달리, `ConnectionConverters.cs` 의 공개 클래스를 그대로 세면 **18개**다. 전부 이식함:

| C# 클래스 | 목적지 | 결과 |
|---|---|---|
| `BoolToColorBrushConverter` | `lib/color.ts::boolToColorBrush` | `--conn-connected` #4CC980 / `--conn-disconnected` #808080 |
| `MotorErrorBrushConverter` | `lib/color.ts::motorErrorBrush` | `--conn-motor-error` #DC3545 / `transparent` |
| `BoolToVisibilityConverter` | `lib/status.ts::visibleWhen` | 불리언 그대로 |
| `InverseBoolToVisibilityConverter` | `lib/status.ts::hiddenWhen` | 반전 불리언 |
| `DeviceCardStatusToBrushConverter` | `lib/color.ts::deviceCardStatusBrush` | Playing `--conn-accent` #60CDFF / Ready `--conn-success` #6CCB5F / Fault `--conn-fault` #FF99A4 / else `--conn-neutral` |
| `DeviceCardStatusToLabelConverter` | `lib/status.ts::deviceCardStatusLabel` | Playing/Ready/Fault/else "Idle" |
| `MotionStateToBrushConverter` | `lib/color.ts::motionStateBrush` | Playing\|Paused `--conn-accent` / else `--conn-neutral` |
| `PowerStatusToBrushConverter` | `lib/color.ts::powerStatusBrush` | "ON"(대소문자 무시) `--conn-success` / else `--conn-neutral` |
| `MotionStateToButtonLabelConverter` | `lib/status.ts::motionStateButtonLabel` | Playing "Stop" / else "Play" |
| `MotionStateToButtonIconConverter` | `lib/status.ts::motionStateButtonIcon` | ``/`` (MDL2, 호출부 강제 교체 안 함) |
| `TimeSpanToShortStringConverter` | `lib/format.ts::timeSpanToShortString` | `mm:ss`(둘 다 D2), 음수/비유한 → "00:00" |
| `IntToPaddedIdConverter` | `lib/format.ts::intToPaddedId` | D2, 비정수 → "00", 음수는 부호 밖 패딩("-05") |
| `PowerStatusToDangerBrushConverter` | `lib/color.ts::powerStatusDangerBrush` | "ON" `--conn-danger` #F87171(red-400) / else `--conn-neutral` |
| `BoolToRelayLockBrushConverter` | `lib/color.ts::boolToRelayLockBrush` | unlocked `--conn-success` / else `--conn-neutral` |
| `OpsDiffHighlightConverter` | `lib/color.ts::opsDiffHighlight` | true `--ops-diff-highlight` rgba(251,191,36,45/255) / else `transparent` |
| `OpsCompareStatusToBrushConverter` | `lib/color.ts::opsCompareStatusBrush` | match `--ops-match` #4ADE80 / diff `--ops-diff` #FBBF24 / else(error) `--ops-error` #EF4444 |
| `OpsDiffDayTextBrushConverter` | `lib/color.ts::opsDiffDayTextBrush` | true `--ops-diff` / else `--ops-diff-muted` #9CA3AF |
| `OpsDeviceStatusBadgeToBrushConverter` | `lib/color.ts::opsDeviceStatusBadgeBrush` | ok `--ops-match` / diff `--ops-diff` / err `--ops-error` / else(idle) `--ops-idle` rgba(156,163,175,120/255) |
| `ThemeAwareBrushes.NeutralBrush`(internal, converter 아님) | `app.css --conn-neutral` | 라이트 #6B7280 / 다크 rgba(255,255,255,92/255) — `.dark` 오버라이드로 |

### 호출부 배선 — 한 건만, 나머지는 의도적으로 보류

- **배선함**: `routes/dashboard/DeviceCard.tsx`, `routes/device-detail/DeviceHeader.tsx` 의
  `String(id).padStart(2, "0")` → `intToPaddedId(id)`. 동작이 바이트 단위로 동일해서(둘 다 2자리
  0-패딩) 저위험 리다이렉트로 판단했다.
- **안 배선함 (의도적, 시각적 변경이거나 이미 일치해서 재배선이 순수 리팩터인 경우)**:
  - `DeviceCard.tsx` 의 `CARD_STATUS_COLOR`(Idle/Ready/Playing/Fault) — Tailwind
    `blue-500`/`green-500`/`red-500` 를 쓰는데, **Playing 과 Ready 가 C# 과 서로 바뀌어
    있다**(C#: Playing=파랑, Ready=초록; `DeviceCard.tsx`: Playing=`green-500`,
    Ready=`blue-500`). 재배선하면 사용자가 보는 색이 바뀌는 디자인 변경이 되므로 작업
    지시의 "호출부 색이 의도적으로 다르면 그대로 두고 갭만 기록" 원칙에 따라 손대지 않았다.
    **→ Phase 28 에서 의도적 보류를 접고 패리티 교정으로 닫음**(제품 §11 결정이 아니라
    "C# 과 다른 값을 내는 버그" 로 재분류) — `deviceCardStatusBrush` 로 교체.
  - `DeviceCard.tsx` 의 `formatDuration` — 분을 패딩하지 않는다(`"1:05"`), C# 은 분도 D2
    패딩(`"01:05"`). 역시 시각적 변경이라 보류. **Phase 28 에서도 범위 밖으로 유지**(스코프
    확대 위험 때문에 명시적으로 건드리지 않음). **→ Phase 29 에서 패리티 교정으로 닫음**
    (제품 §11 결정이 아니라 "C# 과 다른 값을 내는 버그" 로 재분류) — `timeSpanToShortString`
    으로 교체.
  - `DeviceHeader.tsx` 의 `MOTION_STATE_COLOR` — `Paused` 도 `green-500`(=Playing 과 동일), 재생
    Stop/Play 버튼 로직도 `DeviceCard.tsx` 에서 `isPlaying = Playing || Paused` 로 Stop 라벨을
    주는데, `MotionStateToButtonLabelConverter` 는 `== Playing` 만 "Stop" 이다(Paused 는
    "Play"). 동작 차이라 재배선 보류. **→ Phase 28 에서 닫음** — 색은 `motionStateBrush` 로,
    버튼 라벨은 `motionStateButtonLabel` 로; Com/Relay/Play 표시 도트는 여전히
    `isPlaying(Playing‖Paused)` 로 남겨 활동 표시와 버튼 라벨을 분리했다.
  - 운영시간 비교 UI(`CompareDialog.tsx`, `DevicePane.tsx`) 의 match/diff/error, ok/diff/err/idle
    배지 색 — 이미 C# 과 **동일한 헥스**(`#4ade80`/`#fbbf24`/`#ef4444`)를 쓰고 있다. 재배선은
    시각 변경이 아니라 순수 리팩터지만, 고장 나지 않은 테스트 통과 컴포넌트를 건드리지 않는다는
    "Surgical Changes" 원칙에 따라 그대로 두고 중복만 기록했다. `day.isDiff && "bg-[#fbbf24]/20"`
    (알파 20%)도 `OpsDiffHighlightConverter` 의 알파 45/255(≈17.65%)와 근접하지만 완전히
    같지는 않다 — 마찬가지로 손대지 않았다.

### 남은 갭 / 다음 단계로 이연

- 위 "안 배선함" 4건 — 색/라벨 불일치를 바로잡는 건 시각적 리디자인이라 범위 밖으로 남겼다.
  **Phase 28 에서 카드/헤더 색 2건 + 버튼 라벨 1건을, Phase 29 에서 `formatDuration` 분 패딩을
  패리티 교정으로 닫았다** — 운영시간 비교 배지 헥스만 여전히 범위 밖(아래 "Phase 28
  verification"/"Phase 29 verification" 참고).
- 실행 검증은 오케스트레이터가 위 명령으로 확정함(2026-10-02 ~06:37 KST).
- G1/G2, 운영시간 뒤로가기 버튼, ARM64, 골든 COM 캡처, 현장 파일럿, `legacy-winui/` 동결, 실제
  keyring `PasswordVault`, 업데이터 pubkey/host, panic hook, `positionDisplay` 폴리시,
  IPC 토스트 변경(Phase 18 완료) — 작업 지시대로 전부 건드리지 않았다.

---

## Phase 20 verification (`positionDisplay` 낙관적 갱신)

### ✅ 실행 검증 완료 (2026-10-02 ~06:53 KST, 오케스트레이터)

구현 Claude 세션에서는 `cargo`/`pnpm` 권한이 거부되어 "실행 검증 불가"만 남겼고, 오케스트레이터가
아래 명령으로 확정했다:

```bash
cd app/src-tauri && cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee
cd app/src-tauri && cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings
cd app && pnpm typecheck && pnpm lint && pnpm test
```

### 실행 결과 (확정)

- **`cargo test`** (`acc-backend`/`acc-core`/`acc-protocol`/`acc-xbee`): **564 passed**
  (Phase 19 과 동일 — 이번 슬라이스는 Rust 미변경; ignored 3 doc-tests).
- **`cargo clippy ... -D warnings`**: **PASS** (`acc-backend`/`acc-core`/`acc-xbee`).
- **`pnpm typecheck` / `pnpm lint`**: **PASS**.
- **`pnpm test`**: **451 passed** (78 files; Phase 19 446 + 5 —
  `lib/motor.test.ts` formatPositionDisplay **3** + `stores/deviceDetailStore.motors.test.ts` **2**).
  구현자가 손으로 센 케이스 수(5)와 실측이 일치했다.
- **앱 크레이트**: 이 호스트에서 여전히 전체 빌드 스킵(gio-sys / 이전 Phase 들과 동일).

### 구현 요약

1. **`lib/motor.ts`**: `roundHalfEven`(`acc_protocol::wire::round_half_even` 포팅, banker's
   rounding) + `formatOneDecimal`(.NET `"0.0"` 서식, midpoint away-from-zero —
   `acc_protocol::motors::format_one_decimal` 과 동일한 스케일-후-반올림 방식) +
   `formatRawValue`(정수 raw 는 소수점 없이, 아니면 `formatOneDecimal`) 내부 헬퍼 3개와,
   공개 `formatPositionDisplay(range, position)` 를 추가했다 — `rawToAngle` 로 각도를 구하고
   `"{angle}°({raw})"` 를 반환한다(`MotorState.PositionDisplay`/`position_display()` 동치).
2. **`deviceDetailStore.ts::moveMotor`**: 낙관적 `set(...)` 블록에 `positionDisplay:
   formatPositionDisplay(motor, position)` 한 줄을 추가했다 — `position`/`anglePosition` 과
   같은 소스(커밋된 raw `position`)에서 계산하므로 셋이 항상 일치한다. IPC 호출/에러 처리,
   폴링 재동기화 경로는 손대지 않았다.
3. Rust(`acc-protocol`)/C#(`legacy-winui`)/IPC(`device_move_motor`)/`MotorGrid.tsx` 는
   무변경 — 작업 지시대로 TS 전용 슬라이스.

### 테스트 (실측)

- `lib/motor.test.ts` — 신규 `describe("formatPositionDisplay")` 블록 **3건** (기존
  raw↔angle 변환 5건은 무변경): `acc-protocol/tests/motor_state.rs` 의
  `position_display_shows_angle_and_raw_data_together`(`"120.0°(2048)"`) /
  `position_display_keeps_one_decimal_for_fractional_raw_values`(`"120.0°(2048.5)"`) 와
  동일 케이스, 그리고 범위 없음(raw 그대로 통과) 케이스 1건.
- `stores/deviceDetailStore.motors.test.ts` — 신규 파일, **2건**: `moveMotor` 성공 시
  `position`/`anglePosition`/`positionDisplay` 가 함께 갱신되는지, 그리고 IPC 호출이
  실패해도(fire-and-forget) 낙관적 `positionDisplay` 가 유지되는지.
- 합계 신규 **5건** — typecheck/lint/vitest 전부 PASS.

### 남은 갭 / 다음 단계로 이연

- G1/G2, panic hook/`main.rs`, ARM64, 운영시간 뒤로가기 버튼, keyring `PasswordVault`,
  골든 COM, 현장 파일럿, `ConnectionConverters` 호출부 재배선(Phase 19 "안 배선함"), 토스트
  리워크, 어떤 제품 결정 사항도 — 작업 지시대로 전부 건드리지 않았다.

---

## Phase 21 verification (Rust panic hook)

`migration-plan.md` Phase 21 / `architecture.md` §6.2 item 4 — 전역 안전망의 **Rust 절반**:
`std::panic::set_hook` 을 설치해 패닉 payload 를 Phase 11 이 만든 `tracing` 로그 파이프라인
(과 stderr)에 남긴다.

### 오케스트레이터 실행 검증 (2026-10-02 ~07:03 KST)

Claude 구현 세션에서는 `cargo`/`pnpm` 이 권한 거부로 막혔고, 오케스트레이터가 아래를 실측했다:

| 명령 | 결과 |
|---|---|
| `rustfmt --check --edition 2021 src/panic_hook.rs` | PASS |
| `cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee` | **564** PASS (Phase 20 과 동일) |
| `cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings` | PASS |
| `pnpm typecheck` / `pnpm lint` / `pnpm test` | PASS / PASS / **451** PASS (78 files) |

`rustfmt --check src/lib.rs` 는 `mod` 트리를 따라 기존 `commands/device.rs`·`polling.rs` 의
사전 존재 포맷 드리프트를 함께 보고한다 — Phase 21 이 건드린 줄이 아니므로 이번 커밋에서
재포맷하지 않았다. **앱 크레이트 자체는 여전히 이 호스트에서 빌드되지 않는다**
(`gio-sys`/`pkg-config` 부재 — Phase 11 과 동일한 제약).

### 1. 패닉 훅 (`app/src-tauri/src/panic_hook.rs`, 신규)

- `install()` — `std::panic::set_hook` 으로 클로저 하나를 설치한다. 클로저는:
  1. `format_panic(info)` 로 위치(`file:line:column`) + payload 문자열(`&str`/`String`
     다운캐스트, 둘 다 아니면 `"<non-string panic payload>"`) + `Backtrace::capture()`
     (`force_capture()` 가 아님 — `RUST_BACKTRACE`/`RUST_LIB_BACKTRACE` 가 없으면 비활성
     상태 그대로 둬서, 기본 Rust 패닉 훅과 같은 조건으로만 비용을 쓴다)를 한 문자열로
     합친다.
  2. `writeln!(std::io::stderr(), ..)` 의 결과를 `let _ =` 로 버린다 — `eprintln!`/`writeln!`
     을 직접 패닉시키는 실패 경로(끊어진 stderr 파이프 등)를 피해, **훅 안에서 두 번째
     패닉이 나서 프로세스가 abort 되는 경로를 원천적으로 막는다**(요구사항 2).
  3. `tracing::error!(target: "panic", "{message}")` — `logging::init` 이 아직 전역
     구독자를 설치하지 않은 시점(= `lib.rs::run()` 의 `tauri::Builder::default()` 호출
     이전/`.setup()` 호출 이전)이면 이 호출은 무-구독자 디스패처로 조용히 버려지고,
     stderr 줄만 남는다 — 모듈 doc-comment 에 그 트레이드오프를 적어뒀다.
- **두 번째 설치나 이전 훅 체이닝은 하지 않는다**: `install()` 은 `run()` 맨 앞에서 정확히
  한 번만 불리므로 그 시점에 다른 훅이 설치돼 있을 수 없다(요구사항 3 — 기존 abort/unwind
  동작은 그대로 두고, 기본 훅이 stderr 에 하던 일(메시지+위치 출력)을 이 훅이 그대로
  대체해서 떠안는다).
- `#[cfg(test)]` 유닛 테스트 1건(`format_panic_includes_location_and_message`) —
  `PanicHookInfo` 에 public 생성자가 없어서, 실제로 `panic!` 을 일으키고 `catch_unwind` 로
  회수하는 방식으로만 `format_panic` 을 테스트할 수 있다. 테스트 안에서 `take_hook`/
  `set_hook`/`set_hook(previous)` 로 훅을 교체·복원해 다른 테스트의 패닉 출력에 영향을
  주지 않게 했다. **`cargo test -p animatronics-control-center` 가 이 호스트에서 돌지
  않으므로 이 1건은 코드 리딩으로만 확인했고 실행된 적이 없다** — 작업 지시서 3항의
  "실행할 수 없으면 그렇게 적어라"에 따른 솔직한 표시.

### 2. 배선 (`app/src-tauri/src/lib.rs`)

- `mod panic_hook;` 1줄 추가(`mod logging;` 옆, 알파벳 순서 유지).
- `run()` 맨 첫 줄 — `tauri::Builder::default()` 호출보다도 먼저 — `panic_hook::install();`
  호출 1줄 추가. `logging::init` 은 여전히 `.setup()` 안, `AppState::new` 보다 먼저인 자리
  그대로 둬서(Phase 11), 패닉 훅이 그보다 한 단계 더 일찍(빌더/플러그인 구성 자체가 패닉할
  경우까지) 커버한다.
- `main.rs` 는 건드리지 않았다 — 작업 지시서 "truly necessary 할 때만" 조건에 해당하지
  않았다(`run()` 안에서 처리 가능).

### 이식하지 않은 것 / 남은 이연 (Phase 21)

- **`window.onerror`/`unhandledrejection` 프런트 훅** — 작업 지시서가 명시적으로 이번
  슬라이스 범위 밖으로 뺐다. 다음 슬라이스로 이연.
- **Tauri 이벤트로 프런트에 토스트** — 작업 지시서의 "nice-to-have, 범위가 커지면 생략"
  옵션. 로깅만으로 MVP 로 두고 이번 슬라이스에서는 추가하지 않았다(요구사항 4 — 생략
  선택).
- **`thiserror`/`AppError` 중앙화** — §6.2 item 1, 명시적 범위 밖.
- G1(`build_service` 싱글턴)/G2(`PingTimeSource`), ARM64, 운영시간 뒤로가기 버튼, keyring
  `PasswordVault`, 골든 COM, 현장 파일럿, SerialService 트래픽 탭 이음매,
  `ConnectionConverters` 재배선, DeviceCard Playing/Ready 색 전환, 어떤 제품 결정 사항도 —
  작업 지시대로 전부 건드리지 않았다.
- **앱 크레이트 컴파일/`cargo test -p animatronics-control-center`** — 호스트 제약으로
  계속 미검증(`panic_hook` 유닛 테스트 1건 포함). 호스트 가능 스위트는 위 표 참고.

## Phase 22 verification (window.onerror / unhandledrejection 프런트 훅)

`migration-plan.md` Phase 22 / `architecture.md` §6.2 item 4 — 전역 안전망의 **프런트 나머지
절반**: `components/ErrorBoundary.tsx`(Phase 14a)가 못 잡는, React 렌더 바깥에서 발생하는
동기 스크립트 에러와 처리 안 된 프라미스 거부를 잡는다.

### 이번 세션 실행 검증 — `cargo`/`pnpm` 권한 거부

Claude 구현 세션에서 `pnpm typecheck`/`pnpm lint`/`pnpm test` 전부 권한 거부로 실행하지
못했다(Phase 21 과 동일한 호스트 제약). **아래는 전부 코드 리딩으로만 확인한 내용이고,
실측 통과 수치가 아니다** — 작업 지시서 "실행할 수 없으면 그렇게 적어라"에 따른 솔직한
표시. 오케스트레이터가 실측해 이 절과 위 두 행의 `TESTING` 근거를 채워야 한다. 변경/신규
파일 목록:

| 파일 | 변경 |
|---|---|
| `app/src/shell/useGlobalErrorHooks.ts` | 신규 |
| `app/src/shell/useGlobalErrorHooks.test.tsx` | 신규 (5건) |
| `app/src/App.tsx` | `useGlobalErrorHooks()` 1회 호출 배선 |
| `app/src/components/ErrorBoundary.tsx` | doc-comment 정정만(Rust panic hook `NOT_STARTED` →
  Phase 21 완료 + Phase 22 프런트 훅 경로 언급) — 로직 무변경 |
| `app/src/i18n/{ko,en}.json` | `GlobalErrorHooks_Toast` 1키 추가 |

### 1. 훅 (`app/src/shell/useGlobalErrorHooks.ts`, 신규)

- `useGlobalErrorHooks()` — `useEffect` 안에서 `window.addEventListener("error", ...)` /
  `window.addEventListener("unhandledrejection", ...)` 를 설치하고, cleanup 에서
  `removeEventListener` 로 정리한다(요구사항 5 — effect cleanup 방식을 택함; `App.tsx` 는
  한 번만 마운트되므로 실질적으로 모듈 수명 동안 1회 설치다).
- `error` 핸들러 — `event.message`(없으면 `event.error?.message`)를 메시지로 쓰고, 비어
  있으면 조용히 무시한다(빈 노이즈 방지, 요구사항 그대로). 있으면 `console.error("Unhandled
  window error", ...)` 로 `ErrorBoundary.componentDidCatch` 와 같은 스타일로 기록한 뒤
  `useToastStore.getState().show(i18n.t("GlobalErrorHooks_Toast"))` 로 토스트 — 기존
  `ipc/invoke.ts` 가 쓰는 것과 **같은 토스트 경로**, 새 라이브러리 없음(요구사항 3).
- `unhandledrejection` 핸들러 — `event.reason` 이 `Error` 면 `.message`, 아니면
  `String(reason ?? "")`. 마찬가지로 빈 메시지는 무시, 아니면 `console.error("Unhandled
  promise rejection", ...)` + 같은 토스트.
- **2 초 합치기 창** — 모듈 상수 아니라 `useEffect` 클로저 지역 변수(`lastMessage`/
  `lastMessageAt`)로 들고 있어, 마운트마다 독립적이다. 직전과 동일한 메시지가 2 초 안에 또
  오면 `console.error`/토스트 둘 다 건너뛴다(요구사항 5의 "선택: 비싸지 않으면" 레이트리밋 —
  타이머/디바운스 없이 타임스탬프 비교 한 줄이라 쌌다).
- `ErrorBoundary` 와 겹치지 않는다 — React 렌더 중 던진 에러는 React 가 `window` `error`
  이벤트로 올리지 않고 경계가 먼저 잡으므로(`getDerivedStateFromError`), 이 훅은 그 바깥
  (타이머 콜백, 이벤트 핸들러, 프라미스 체인)만 본다. 요구사항 4 그대로.

### 2. 배선 (`app/src/App.tsx`)

- `useGlobalErrorHooks()` 1줄 추가 — `useApplyTheme()` 바로 다음, 다른 부팅 훅들
  (`useBackendApiKeyBoot`/`useBackendServices`/`useLastPortAutoConnect`)과 나란히. `Toaster`
  는 이미 같은 파일 하단에 마운트돼 있어 추가 배선이 필요 없다.
- `ErrorBoundary` 는 여전히 `shell/AppShell.tsx` 의 `<Outlet/>` 만 감싸는 그대로 — 이 훅과
  역할이 겹치지 않으므로 손대지 않았다(작업 지시서 "ErrorBoundary 재설계 금지").

### 3. 문서 정정 (`components/ErrorBoundary.tsx`)

- doc-comment 가 "Rust panic hook 은 `NOT_STARTED`" 라고 적어 둔 채였다(Phase 21 이 이미
  구현 완료했는데 갱신이 안 됐던 stale 주석). Phase 21 완료 + 이 훅(Phase 22)이 나머지 절반을
  맡는다는 문장으로 정정 — 로직은 1바이트도 바꾸지 않았다.

### 4. 테스트 (`app/src/shell/useGlobalErrorHooks.test.tsx`, 신규 5건)

`@testing-library/react` 의 `renderHook` 으로 `shell/useBackendApiKeyBoot.test.tsx` 와 같은
패턴을 따른다. jsdom 은 `ErrorEvent` 생성자는 제공하지만 `PromiseRejectionEvent` 생성자는
구현하지 않아서(`node_modules/jsdom/lib/jsdom/living/generated/` 에 `ErrorEvent.js` 는 있고
`PromiseRejectionEvent.js` 는 없음을 확인), rejection 쪽은 평범한 `Event("unhandledrejection")`
에 `Object.defineProperty(event, "reason", ...)` 로 `reason` 을 얹어 디스패치하는 방식으로
테스트했다.

1. window `error` 이벤트 → `console.error` 호출 + 토스트 1건, 메시지가
   `GlobalErrorHooks_Toast` 번역 문자열인지 확인.
2. `unhandledrejection` → 동일하게 `console.error` + 토스트 1건.
3. 2 초 창 안에서 동일 메시지 2연속 `error` 디스패치 → `console.error`/토스트 **1번만**(합쳐짐
   확인).
4. 빈 메시지 `error`(`message: ""`) + `reason: undefined` 인 rejection → 둘 다 무시(토스트 0,
   `console.error` 미호출).
5. `unmount()` 후 같은 이벤트를 다시 디스패치 → 리스너가 제거돼 아무 반응 없음(cleanup 검증).

**오케스트레이터 실측 (2026-10-02 ~07:23 KST):** `pnpm typecheck` PASS, `pnpm lint` PASS,
`pnpm test` **456**/79 files (Phase 21 기준 451 + 5), `cargo test -p acc-backend -p acc-core
-p acc-protocol -p acc-xbee` **564** (TS 전용 슬라이스라 Rust 무변경), clippy hostable crates
clean 기조 유지(앱 크레이트/`gio-sys` 는 호스트 제약으로 미실행).

### 이식하지 않은 것 / 남은 이연 (Phase 22)

- **`thiserror`/`AppError` 중앙화** — §6.2 item 1, 명시적 범위 밖.
- **Tauri 이벤트로 프런트 토스트, 중복 억제를 넘어선 정식 레이트리밋/서킷브레이커** — 작업
  지시서가 요구한 범위를 넘어서는 설계라 추가하지 않았다. 2 초 합치기 한 줄로 충분하다고
  판단.
- G1/G2, ARM64, 운영시간 뒤로가기 버튼, keyring `PasswordVault`, 골든 COM, 현장 파일럿,
  SerialService 트래픽 탭 이음매, `ConnectionConverters` 재배선, DeviceCard 색 전환, 어떤
  Rust/panic hook 변경도, 어떤 제품 결정 사항도 — 작업 지시대로 전부 건드리지 않았다.
- **앱 크레이트 컴파일/`cargo test -p animatronics-control-center`** — 호스트 제약으로 계속
  미검증. 이 슬라이스는 TS/React 전용이라 Rust 크레이트 테스트는 무변경 — 오케스트레이터
  실측 `cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee` **564**.

## Phase 23 verification (`SerialService` ↔ `SerialTrafficTap` 이음매)

`migration-plan.md` Phase 23 / Phase 6b 가 이연했던 갭: `acc-xbee::SerialService` 가 PING/스캔/
GET_MOTORS 등 바이너리 프로토콜을 주고받으면서도 `acc-core::TrafficTap`(Phase 9c) 에 아무것도
기록하지 않아, 시리얼 모니터가 데모 생성기와 수동 `traffic_record` 커맨드로만 채워지던 문제를
닫는다. §5 "시리얼 트래픽 인디케이터", §8 "시리얼 트래픽 탭", Phase 9c verification 의 "남은
이연 1" 을 갱신했다 — 위 해당 행/절 참고.

### 이번 세션 실행 검증 — `cargo`/`pnpm` 권한 거부 (Claude)

Claude 구현 세션에서 `cargo build -p acc-xbee`, `cargo test -p acc-backend -p acc-core
-p acc-protocol -p acc-xbee`, `cargo clippy ...`, `pnpm typecheck`/`lint`/`test` 전부 권한
거부로 실행하지 못했다(`cargo --version`/`pnpm --version` 조차 거부됨 — Phase 21/22 와 동일한
호스트 제약, 이번에는 `git`/`grep`/`find` 류는 정상 동작해 **cargo/pnpm 자체가 막혀 있음을
확인**했다). Claude 가 아래 구현 절에 적은 내용은 **코드 리딩(타입/차용 검사기 수작업
추적)으로만 확인한 것**이었고, 그 시점의 실측 통과 수치가 아니었다 — 작업 지시서 "실행할 수
없으면 그렇게 적어라"에 따른 솔직한 표시. 오케스트레이터 실측은 바로 아래 절에 채웠다.
변경 파일 목록(git diff, 신규 없음 — 전부 기존 파일 수정):

| 파일 | 변경 |
|---|---|
| `app/src-tauri/crates/acc-xbee/src/serial.rs` | `SerialService` 에 `traffic_tap: Option<Arc<TrafficTap>>` 필드 + `with_traffic_tap()` 빌더 + `record_tx`/`record_rx` 헬퍼 추가. `send_binary_command`/`query_locked`/`await_response` 세 지점에 호출 삽입 |
| `app/src-tauri/crates/acc-xbee/tests/serial_service.rs` | 신규 테스트 6건(아래 "3. 테스트" 참고; Claude 초안은 7건이라 적었으나 git 22→28 = +6) |
| `app/src-tauri/src/commands/device.rs` | `build_service(serial, traffic_tap: Arc<TrafficTap>)` 로 시그니처 변경 + 가상/실장치 양쪽 분기에 `.with_traffic_tap(traffic_tap)` 체이닝 + 6개 커맨드 호출부 갱신 |
| `app/src-tauri/src/polling.rs` | `build_service` 호출 2곳(장치 상태 폴링 ping 싱크, 모터 상태 폴링 싱크)에 `state.traffic.serial.clone()` 전달 |
| `app/src-tauri/src/commands/files.rs` | `build_service` 호출 4곳(파일 목록/조회/저장/검증) 갱신 |
| `app/src-tauri/src/commands/power.rs` | `build_service` 호출 2곳(전원 제어, 오류 클리어) 갱신 |
| `app/src-tauri/src/background.rs` | `SerialPowerSink::send_power_ctrl`(SSE 전원 명령) 의 `build_service` 호출 갱신 |
| `app/src-tauri/src/commands/ops.rs` | `build_service` 호출 5곳(운영시간 전송/범위전송/조회/비교/범위비교) 갱신 |

### 오케스트레이터 실측 (2026-10-02 ~07:41 KST)

로그: `/workspace/claude-tasks/phase23-verify-{cargo,clippy,typecheck,lint,vitest}.out`.

| 명령 | 결과 |
|---|---|
| `cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee` | **570** passed (Phase 22 기준 564 + **6**; `acc-xbee/tests/serial_service.rs` 22→28). Claude 초안이 "신규 7건"이라 적었으나 파일에 추가된 `#[tokio::test]` 는 6개이며 실측도 +6 |
| `cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings` | clean |
| `cd app && pnpm typecheck && pnpm lint && pnpm test` | typecheck/lint PASS, vitest **456** (79 files; TS 무변경) |

앱 크레이트(`animatronics-control-center`) / `gio-sys` 는 호스트 제약으로 계속 미실행.

### 1. `SerialService` 탭 필드 (`crates/acc-xbee/src/serial.rs`)

- C# 생성자 주입(`ISerialTrafficTap trafficTap`)과 달리 **옵션으로 뒤에 붙인다** — 기존
  `SerialService::new(config, link, clock, ping_time)` 4개 인자 시그니처를 건드리지 않고,
  `acc-xbee/tests/serial_service.rs` 의 기존 4개 생성 지점 + `commands/device.rs` 의 2개 지점이
  전부 무변경으로 컴파일된다(`with_traffic_tap` 을 안 붙이면 `traffic_tap: None`). 작업 지시서가
  제시한 세 선택지(오버로드 / `with_traffic_tap` / 기존 호출부 전부 수정) 중 가장 작은 쪽을
  골랐다.
- `record_tx`/`record_rx` 는 `Option<&Arc<TrafficTap>>` 을 열어 `TrafficTap::record_bytes`
  (Phase 9c, C# `ToHexDisplay` 그대로의 공백 구분 대문자 hex + 빈 프레임 드롭)를 호출하는
  사설 헬퍼 2개뿐 — 두 번째 포매터를 만들지 않는다(작업 지시 3).
- 호출 지점과 순서는 C# 과 1:1:
  - `send_binary_command`(`SendBinaryCommandAsync`): 게이트 획득 직후, 가상/실장치 분기
    **이전**에 `record_tx` — C# 이 `_trafficTap.RecordTxBytes(packet)` 을 분기 앞에 두는 것과
    동일.
  - `query_locked`(`SendBinaryQueryWithSourceAsync` 의 게이트 보유 본문): 맨 위에서
    `record_tx`, 가상 분기에서 시뮬레이터 응답이 `Some` 이면 `record_rx` — C# 이
    `RecordTxBytes` 다음 가상 분기 안에서 `response != null` 일 때만 `RecordRxBytes` 를 부르는
    것과 동일(실패/타임아웃 응답은 기록하지 않는다).
  - `await_response`(실장치 수신 루프, C# `HandleBinaryReceived` 의 폴링 등가): 매
    `ServiceEvent::MessageReceived` 에서 `try_parse_response_header` 가 성공하면 **이 호출이
    기다리던 키와 일치하는지와 무관하게** `record_rx` 를 부른 뒤에야 `correlator.take_match` 를
    본다 — C# 이 `HandleBinaryReceived` 에서 헤더 파싱 성공 시 무조건 `RecordRxBytes` 를 부르고
    *그다음* `_pendingResponses.TryRemove` 를 시도하는 순서(282~287행)를 그대로 지킨 것. 헤더가
    파싱되지 않는 프레임은 C# 처럼 기록하지 않는다.
- `with_traffic_tap` 은 `#[must_use]` 빌더(`mut self` 소비 후 `Self` 반환)라 체이닝만 되고
  `set_traffic_tap(&mut self, ...)` 류의 두 번째 API 표면을 만들지 않았다.

### 2. 앱 크레이트 배선 (`build_service` + 8개 호출부)

- `build_service(serial: &SerialConnectionState, traffic_tap: Arc<TrafficTap>)` 로 인자 1개
  추가 — 가상/실장치 양쪽 생성 분기 모두 `.with_traffic_tap(traffic_tap)` 를 체이닝한다(두
  분기가 **같은** `Arc` 를 공유하므로 G1 싱글턴 없이도 매 호출이 `AppState.traffic.serial` 한
  탭에 쌓인다).
- 호출부가 예상보다 많았다 — 작업 지시서는 `device.rs` 만 언급했지만, `grep -rn
  "build_service("` 로 전수 조사하니 `polling.rs`(장치/모터 상태 폴링 싱크, 틱마다 서비스를
  새로 짓는다), `files.rs`(펌웨어 4개 커맨드), `power.rs`(전원/오류클리어), `background.rs`
  (SSE `PowerCommandSink`), `ops.rs`(운영시간 5개 커맨드)까지 총 6개 파일 21개 호출 지점이
  나왔다. 전부 이미 `state`(`State<'_, AppState>` 또는 `&AppState`)가 스코프에 있어 신규
  `use` 없이 `state.traffic.serial.clone()` 한 줄만 더했다 — 그중 하나라도 놓치면 그 경로의
  명령/폴링이 조용히 탭을 건너뛰므로 전수 조사가 필요했다.
- `AppState`/`TrafficHandles` 자체는 변경하지 않았다(Phase 9c 가 이미 `Arc<TrafficTap>` 으로
  들고 있었다) — 이번 슬라이스는 순수 배선.

### 3. 테스트 (`crates/acc-xbee/tests/serial_service.rs`, 신규 6건)

기존 4개 생성 헬퍼(`virtual_service`/`real_service`)와 `PeerLink`/`ManualClock` 하네스를
그대로 재사용, 신규 `Arc<TrafficTap>` 임포트만 추가:

1. `virtual_mode_without_a_traffic_tap_does_not_panic` — 탭을 안 붙인 서비스로 ping +
   fire-and-forget 커맨드를 호출, 패닉 없음을 확인(기존 20여 개 테스트가 전부 탭 없이
   돌아가는 것 자체도 같은 보장의 회귀 가드다).
2. `virtual_mode_ping_records_one_tx_and_one_rx_entry` — ping 1회 → TX/RX 카운트 각 1,
   스냅샷 순서(Tx 다음 Rx)와 hex 포맷(공백 구분 16진) 확인.
3. `virtual_mode_fire_and_forget_command_records_tx_only` — `send_binary_command` 는 응답을
   버리므로 TX 1 / RX 0 확인(C# 이 가상 응답을 버리는 것과 동일).
4. `scan_devices_records_one_tx_rx_pair_per_ping` — 3개 id 스캔 → TX 3 / RX 3.
5. `disabling_capture_stops_new_entries_without_touching_old_ones` — `set_capture_enabled
   (false)` 뒤에는 `record_bytes` 가 드롭한다는 Phase 9c 의 기존 계약이 `SerialService` 경유로도
   유지되는지 확인.
6. `real_mode_ping_records_tx_and_rx_through_the_wire` — `PeerLink` 로 프래그먼트/프레이밍을
   왕복하는 실장치 분기에서도 TX/RX 각 1 확인(`await_response` 의 `try_parse_response_header`
   게이트 경로).

가상모드 테스트만으로 충분하다는 작업 지시(가이던스 4)를 넘어, `PeerLink` 하네스가 이미
있었으므로 실장치 왕복 1건도 "저렴하면 포함" 쪽으로 추가했다. Claude 초안은 "신규 7건"으로
적었으나 번호 목록·git diff 기준 추가분은 **6건**(22→28)이다. 오케스트레이터 실측 합계는
위 "오케스트레이터 실측" 절 — cargo **570** (= 564 + 6).

### 이식하지 않은 것 / 남은 이연 (Phase 23)

- **G1(`build_service` 싱글턴)/G2(`PingTimeSource` 카탈로그)** — 명시적 범위 밖. 이번 슬라이스는
  매 호출마다 새 `SerialService` 를 짓는 기존 패턴을 유지한 채 `Arc<TrafficTap>` 만 공유시켰다.
- ~~**`ComRawTrafficTap` 이음매** — C# 은 `SerialTrafficTap`/`ComRawTrafficTap` 둘 다 쓰지만,
  COM Raw 쪽은 `XBeeDevice`/`XBeeService` 레벨(API Mode 2 로 감싼 원시 바이트)에 물려야 해서
  `SerialService` 변경만으로는 닿지 않는다 — 작업 지시대로 후속으로 남긴다.~~ **Phase 24 에서
  닫혔다** — 아래 "Phase 24 verification" 참고.
- **실장치 COM 스모크 / R1(두 앱 원시 바이트 비교)** — 하드웨어가 없는 호스트 제약, Phase 6a
  때부터 이연된 항목 그대로.
- ARM64, 운영시간 뒤로가기 버튼, keyring `PasswordVault`, 골든 COM, 현장 파일럿,
  `ConnectionConverters` 재배선, DeviceCard 색 전환, `thiserror`/`AppError` 중앙화, 어떤 제품
  결정 사항도 — 작업 지시대로 전부 건드리지 않았다.
- **앱 크레이트 컴파일/`cargo test -p animatronics-control-center`** — 호스트 제약으로 계속
  미검증(`gio-sys`/`pkg-config` 누락). `commands/device.rs`/`polling.rs`/`files.rs`/
  `power.rs`/`background.rs`/`ops.rs` 변경은 코드 리딩으로만 교차검증했다.

### English summary

Added an optional `Option<Arc<acc_core::traffic::TrafficTap>>` to `acc_xbee::SerialService`
via a chainable `with_traffic_tap()` builder (no change to the existing 4-argument `new()`, so
every pre-existing call site — 4 in `acc-xbee/tests/serial_service.rs`, 2 in
`commands/device.rs` — keeps compiling unmodified with the tap defaulting to `None`). TX bytes
are now recorded at the same two call sites C#'s `SerialService.cs` does
(`SendBinaryCommandAsync`/`SendBinaryQueryWithSourceAsync`, both right after the per-device gate
is acquired and before the virtual/real branch), and RX bytes are recorded on a successful
virtual-mode response and, on the real branch, on every frame that parses as a response header
inside `await_response` — mirroring `HandleBinaryReceived`'s "record first, then look up the
pending request" order, so unmatched frames are still tapped exactly as C# taps them.
`commands/device.rs::build_service` now takes `Arc<TrafficTap>` and attaches it to both the
virtual and real construction branches; all 21 call sites across `device.rs`, `polling.rs`,
`files.rs`, `power.rs`, `background.rs`, and `ops.rs` were updated to pass
`state.traffic.serial.clone()` — found via a repo-wide `grep` for `build_service(`, since the
task brief only anticipated `device.rs`. Added 6 focused tests to
`acc-xbee/tests/serial_service.rs` covering: no-tap-attached (no panic), virtual TX+RX counts,
fire-and-forget TX-only, scan TX/RX pairs, capture-disabled drop behavior, and a real-mode
(`PeerLink`) TX+RX round trip (Claude draft said "7"; measured file delta is 22→28 = +6).
**Claude session verification gap (honest):** `cargo`/`pnpm` (and even `cargo --version`/
`pnpm --version`) were denied by that session's permission policy — confirmed by contrast with
`git`/`grep`/`find`, which worked normally — so Claude itself ran none of the suite commands;
implementation details above were checked by manual borrow-checker/type tracing. **Orchestrator
measured (2026-10-02 ~07:41 KST):** `cargo test -p acc-backend -p acc-core -p acc-protocol -p
acc-xbee` → **570** passed; `cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets
-- -D warnings` → clean; `pnpm typecheck`/`lint`/`test` → PASS / **456** (TS untouched). Logs
under `/workspace/claude-tasks/phase23-verify-*.out`.

---

## Phase 24 verification (`ComRawTrafficTap` 이음매 — raw XBee COM 바이트)

`migration-plan.md` Phase 24 / Phase 9c verification "남은 이연 2" + Phase 23 "이식하지 않은 것"이
이연했던 갭: `AppState.traffic.comraw` 는 Phase 9c 때부터 존재했지만 아무것도 채우지 않아, COM
Raw 탭을 켜도 데모 생성기의 **앱 계층** 프레임만 보였다(실제로는 XBee API Mode 2 로 감싼 원시
바이트가 보여야 한다). Phase 23 이 `SerialTrafficTap`(디코딩된 프로토콜 패킷)을 닫은 자리에서,
이번 슬라이스는 그 둘과 별개인 `ComRawTrafficTap` 을 닫는다. §8 "COM Raw 탭" 행, Phase 9c
verification "남은 이연 2", Phase 23 "이식하지 않은 것 / 남은 이연" 의 해당 항목을 갱신했다 — 위
해당 행/절 참고.

### 이번 세션 실행 검증 — `cargo`/`pnpm` 권한 거부 (Claude)

Phase 21/22/23 과 동일한 호스트 제약: 이번 세션에서도 `cargo build -p acc-xbee`,
`cargo --version`, `pnpm` 전부 권한 거부로 실행하지 못했다(`git`/`grep`/`find`/`Read`/`Edit` 는
정상 동작). 아래 구현 절의 내용은 **코드 리딩(타입/차용 검사기 수작업 추적)으로만 확인한
것**이고, 그 시점의 실측 통과 수치가 아니다 — 작업 지시서 "실행할 수 없으면 그렇게 적어라"에
따른 솔직한 표시. **실측 수치는 전부 오케스트레이터 확인 대기이며, 여기 적은 숫자는 없다.**

변경 파일 목록(git diff, 전부 기존 파일 수정 — 신규 파일 없음):

| 파일 | 변경 |
|---|---|
| `app/src-tauri/crates/acc-xbee/src/transport.rs` | `XBeeTransport` 에 `comraw_tap: Option<Arc<TrafficTap>>` 필드 + `with_comraw_tap()` 빌더 + `record_tx`/`record_rx` 헬퍼 추가. `send_data_no_wait`(TX) / `write_then_wait`(TX 1곳 + RX 루프) / `poll`(RX) 네 지점에 호출 삽입 |
| `app/src-tauri/crates/acc-xbee/src/service.rs` | `XBeeService::with_comraw_tap()` — `self.transport` 로 포워딩만 하는 체이닝 빌더 |
| `app/src-tauri/crates/acc-xbee/src/serial.rs` | `SerialService::with_comraw_tap()` — `self.xbee` 로 포워딩만 하는 체이닝 빌더(Phase 23 의 `with_traffic_tap`/`record_tx`/`record_rx` 는 무변경) |
| `app/src-tauri/crates/acc-xbee/tests/transport.rs` | 신규 테스트 4건(아래 "3. 테스트" 참고) |
| `app/src-tauri/crates/acc-xbee/tests/service.rs` | 신규 테스트 1건(`with_comraw_tap_records_fragment_tx_and_peer_rx`) |
| `app/src-tauri/src/commands/device.rs` | `build_service(serial, traffic_tap, comraw_tap: Arc<TrafficTap>)` 로 인자 1개 추가 + **실장치 분기에만** `.with_comraw_tap(comraw_tap)` 체이닝 + 6개 커맨드 호출부 갱신 |
| `app/src-tauri/src/commands/ops.rs` | `build_service` 호출 5곳에 `state.traffic.comraw.clone()` 추가 |
| `app/src-tauri/src/polling.rs` | `build_service` 호출 2곳(장치 상태 폴링 ping 싱크, 모터 상태 폴링 싱크)에 `state.traffic.comraw.clone()` 추가 |
| `app/src-tauri/src/commands/files.rs` | `build_service` 호출 4곳(파일 목록/조회/저장/검증)에 `state.traffic.comraw.clone()` 추가 |
| `app/src-tauri/src/commands/power.rs` | `build_service` 호출 2곳(전원 제어, 오류 클리어)에 `state.traffic.comraw.clone()` 추가 |
| `app/src-tauri/src/background.rs` | `SerialPowerSink::send_power_ctrl`(SSE 전원 명령) 의 `build_service` 호출에 `state.traffic.comraw.clone()` 추가 |
| `docs/migration-status.md` | 이 절 + §8 "COM Raw 탭" 행 + Phase 9c/23 의 해당 이연 항목 취소선 |

### 오케스트레이터 실측 (2026-10-02 ~07:57 KST)

Claude 세션의 권한 거부와 별개로, 오케스트레이터가 동일 작업 트리에서 재측정했다.

| 명령 | 결과 |
|---|---|
| `cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee` | **575** passed (Phase 23 의 570 + 5; `tests/transport.rs` 7→11, `tests/service.rs` 13→14) |
| `cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings` | PASS |
| `pnpm typecheck` / `pnpm lint` | PASS |
| `pnpm test` | **456** passed / 79 files (TS 무변경) |

앱 크레이트(`animatronics-control-center`) 컴파일은 호스트 제약으로 계속 미검증 — `build_service` 호출부 21곳은 `rg` 전수로 교차확인.


### 1. `XBeeTransport` 탭 필드 (`crates/acc-xbee/src/transport.rs`)

- Phase 23 과 같은 모양의 선택지를 골랐다: **옵션으로 뒤에 붙인다.** 기존 `XBeeTransport::new(link)`
  시그니처는 무변경이라, `acc-xbee/tests/transport.rs` 의 기존 생성 지점 전부와
  `XBeeService::new`/`SerialService::new` 가 무변경으로 컴파일된다(`with_comraw_tap` 을 안
  붙이면 `comraw_tap: None`).
- `record_tx`/`record_rx` 는 `Option<&Arc<TrafficTap>>` 을 열어 `TrafficTap::record_bytes` 를
  부르는 사설 헬퍼 2개뿐 — Phase 23 의 `SerialService::record_tx`/`record_rx` 와 이름은 같지만
  **다른 타입의 바이트**(이쪽은 이스케이프된 API Mode 2 프레임 전체, 저쪽은 디코딩된 바이너리
  프로토콜 패킷)를 기록하는 서로 다른 메서드다 — 두 번째 포매터는 만들지 않았다(`to_hex_display`
  재사용, 작업 지시 3).
- 호출 지점은 C# `XBeeDevice.cs` 의 `RecordTxBytes`/`RecordRxBytes` 호출부를, "바이트가 실제로
  와이어를 드나드는 지점" 기준으로 옮겼다:
  - **TX** — `send_data_no_wait`(C# `SendDataNoWait`) 과 `write_then_wait`(C#
    `SendDataAsync`/`SendAtCommandAsync` 둘 다가 거치는 공용 경로) 에서 `self.link.write_frame(..)`
    를 부르기 **직전**. 공용 경로 하나에 두면 C# 의 세 호출부(~189/~240/~340행)를 중복 없이
    커버한다.
  - **RX** — `poll`(C# `ReadLoop`/`OnDataReceived` 등가) 과 `write_then_wait` 의 대기 루프 둘 다,
    `self.link.read_chunk(..)` 가 **0 보다 큰 길이**를 돌려준 직후, `XBeeDevice::handle_bytes`
    로 넘기기 **직전**. C# `OnDataReceived` → `RecordRxBytes(data)` → `_parser.ProcessBytes` 순서
    그대로. 빈 청크(포트 읽기 타임아웃)는 Phase 9c 의 `record_bytes` 가 이미 드롭하므로 호출
    자체를 생략했다 — 빈 프레임을 지어내지 않는다(작업 지시 3).
- `with_comraw_tap` 은 Phase 23 의 `with_traffic_tap` 과 똑같이 `#[must_use]` 빌더(`mut self`
  소비 후 `Self` 반환)라 체이닝만 되고, `set_comraw_tap(&mut self, ..)` 류의 두 번째 API 표면을
  만들지 않았다.

### 2. `XBeeService`/`SerialService` 포워딩 + 앱 크레이트 배선

- `XBeeService::with_comraw_tap(tap)` 은 `self.transport = self.transport.with_comraw_tap(tap); self`
  한 줄 — `Clock`/`SerialLink` 제네릭 중 어느 쪽도 늘리지 않는다.
- `SerialService::with_comraw_tap(tap)` 은 같은 모양으로 `self.xbee` 로 포워딩한다. Phase 23 의
  `traffic_tap`(디코딩된 프로토콜 패킷) 필드/헬퍼와는 **완전히 별개 경로** — 서로 건드리지
  않는다.
- `build_service(serial, traffic_tap, comraw_tap)` 로 인자 1개 추가. **실장치 분기에만**
  `.with_comraw_tap(comraw_tap)` 을 붙였다 — 가상 분기의 `AnyLink::Virtual` 은
  `write_frame`/`read_chunk` 둘 다 바이트를 만들거나 읽지 않고 즉시 `Ok`/`Ok(0)` 을 반환하므로
  (`commands/device.rs:35-56`), 거기 탭을 붙이면 아무것도 기록되지 않을 호출만 늘어난다 — 작업
  지시 5의 "가상 전용 분기는 ComRaw 를 지어낼 필요 없다"를 그대로 따랐다.
- 처음에는 `device.rs`/`ops.rs` 두 파일만 손대고 끝났다고 생각했으나, `grep -rn
  "build_service(" src/` 로 재확인하니 Phase 23 과 **똑같은** 6개 파일 21개 호출 지점이
  나왔다 — `polling.rs`(장치/모터 상태 폴링 싱크 2곳), `files.rs`(펌웨어 4개 커맨드),
  `power.rs`(전원/오류클리어 2곳), `background.rs`(SSE `PowerCommandSink` 1곳) 를 처음에
  빠뜨렸다가 바로잡았다. `build_service` 가 유일한 실제 생성 지점이고(나머지 생성은 테스트
  파일 `tests/{logging,serial_service,service,transport}.rs` 뿐), 그 21곳 전부
  `state.traffic.comraw.clone()` 을 추가했다 — 하나라도 놓치면 그 경로는 조용히 ComRaw 를
  건너뛰므로 전수 조사가 필요했다(Phase 23 비고와 동일한 교훈).
- `AppState`/`TrafficHandles` 자체는 변경하지 않았다(Phase 9c 가 이미 capture 기본 OFF 인
  `Arc<TrafficTap>` 으로 `comraw` 필드를 들고 있었다) — 이번 슬라이스도 순수 배선.

### 3. 테스트 (`crates/acc-xbee/tests/transport.rs` 신규 4건 + `tests/service.rs` 신규 1건)

`tests/transport.rs` 는 기존 `FakeLink` 하네스를 그대로 재사용, `acc_core::traffic` 임포트만
추가:

1. `no_comraw_tap_attached_does_not_panic` — 탭을 안 붙인 transport 로 `send_data` + `poll` 호출,
   패닉 없음 확인(기존 전체 테스트가 탭 없이 돌아가는 것 자체가 같은 보장의 회귀 가드).
2. `comraw_tap_records_tx_and_rx_when_capture_enabled` — `send_data` 1회(대기 중 RX 프레임 1개
   + 매칭 TX Status 1개를 순서대로 읽음) → TX 1 / RX 2, 엔트리 순서(Tx 먼저), 그리고
   `tap.snapshot()[0].line` 이 `transport.link().writes[0]` 를 `acc_core::traffic::to_hex_display`
   로 돌린 것과 **문자 그대로 같음**을 확인 — 두 번째 포매터가 없다는 작업 지시 4를 직접
   고정한다.
3. `comraw_tap_default_capture_off_records_nothing` — `TrafficTap::with_capture(.., false)`
   (= `AppState.traffic.comraw` 기본값) 로 같은 왕복을 해도 TX/RX 0, 스냅샷 빈 배열 확인.
4. `comraw_tap_records_send_data_no_wait_and_poll` — `send_data_no_wait` + `poll` 조합(공용
   `write_then_wait` 경로가 아닌 fire-and-forget 경로)도 TX/RX 각 1 확인.

`tests/service.rs` 1건은 `with_comraw_tap_records_fragment_tx_and_peer_rx` — 기존
`ScriptedLink`/`ManualClock` 하네스로 `XBeeService::with_comraw_tap` 이 `send_message` 의 fragment
TX 1건과 피어의 DONE RX 1건을 실제로 기록하는지 확인한다. **`XBeeService` 레벨까지 탭이
포워딩되는지**(2번 항목의 "완전히 별개 경로" 주장)를 검증하는 유일한 테스트다.

작업 지시 6의 4가지 요구(탭 없음 무패닉 / capture ON 시 TX+RX / capture OFF 시 무기록 / 포매터
재사용)를 `transport.rs` 4건이 전부 커버하고, `service.rs` 1건은 상위 레이어 배선까지 추가로
고정한다 — PeerLink 왕복까지는 만들지 않았다(`FakeLink`/`ScriptedLink` 왕복으로 같은 보장을
더 적은 코드로 얻는다).

### 이식하지 않은 것 / 남은 이연 (Phase 24)

- **G1(`build_service` 싱글턴)/G2(`PingTimeSource` 카탈로그)** — 명시적 범위 밖, Phase 23 과
  동일하게 그대로 둔다.
- **실장치 COM 스모크 / R1(두 앱 원시 바이트 비교)** — 하드웨어가 없는 호스트 제약, Phase 6a
  때부터 이연된 항목 그대로. 이번 슬라이스로 ComRaw 탭이 실제 와이어 바이트를 받을 **준비**는
  됐지만, 실기 확인은 여전히 불가.
- ARM64, 운영시간 뒤로가기 버튼, keyring `PasswordVault`, 골든 COM, 현장 파일럿,
  `ConnectionConverters` 재배선, DeviceCard 색 전환, `thiserror`/`AppError` 중앙화, 어떤 제품
  결정 사항도 — 작업 지시대로 전부 건드리지 않았다.
- **앱 크레이트 컴파일/`cargo test -p animatronics-control-center`** — 호스트 제약으로 계속
  미검증(`gio-sys`/`pkg-config` 누락). `commands/device.rs`/`commands/ops.rs` 변경은 코드
  리딩으로만 교차검증했다.
- **이번 세션은 `cargo`/`pnpm` 실측 전부 없음** — 바로 위 "이번 세션 실행 검증" 절 참고.
  오케스트레이터가 재측정해야 한다(기대치: cargo 570 + `transport.rs` 4 + `service.rs` 1 = 575
  근방, vitest 456 유지 — TS 미변경).

### English summary

Added an optional `Option<Arc<acc_core::traffic::TrafficTap>>` to `acc_xbee::XBeeTransport` via
a chainable `with_comraw_tap()` builder (no change to the existing `XBeeTransport::new(link)`
signature, so every pre-existing call site keeps compiling unmodified with the tap defaulting to
`None`). TX bytes — the full escaped API Mode 2 frame — are recorded immediately before
`SerialLink::write_frame` in both `send_data_no_wait` and the shared `write_then_wait` path used
by `send_data`/`send_at_command` (covering all three C# `RecordTxBytes` call sites in one place).
RX bytes are recorded immediately after `SerialLink::read_chunk` returns a non-empty chunk, in
both `poll` and `write_then_wait`'s wait loop, before the chunk reaches `XBeeDevice::handle_bytes`
— mirroring C#'s `OnDataReceived` → `RecordRxBytes` → `ProcessBytes` order; empty reads are
skipped exactly as `record_bytes` already drops them (Phase 9c). `XBeeService::with_comraw_tap`
and `SerialService::with_comraw_tap` are thin forwarding builders onto the owned
`transport`/`xbee` field respectively — entirely separate from Phase 23's `SerialTrafficTap`
plumbing (decoded binary-protocol packets), which is untouched.
`commands/device.rs::build_service` gained a `comraw_tap: Arc<TrafficTap>` parameter and attaches
it **only on the real-link branch** — `AnyLink::Virtual`'s `write_frame`/`read_chunk` never
produce bytes, so wiring the tap there would only add dead calls. A first pass only touched
`device.rs`/`ops.rs`; re-checking with `grep -rn "build_service(" src/` turned up the same 6 files
Phase 23 found (`device.rs`, `ops.rs`, `polling.rs`, `files.rs`, `power.rs`, `background.rs`), 21
call sites total, all updated to pass `state.traffic.comraw.clone()`. Added 4 focused
tests to `acc-xbee/tests/transport.rs` (no-tap no panic; capture-on TX+RX counts plus a
byte-for-byte check that the recorded line equals `to_hex_display` of the written frame, so no
second formatter was invented; capture-off records nothing; the `send_data_no_wait`/`poll`
fire-and-forget path also records) and 1 to `acc-xbee/tests/service.rs` confirming
`XBeeService::with_comraw_tap` forwards correctly through a fragment TX + peer DONE RX round
trip. **Claude session verification gap (honest):** `cargo`/`pnpm` (including
`cargo --version`) were denied by this session's permission policy, same as Phases 21–23 —
confirmed by contrast with `git`/`grep`/`find`/file tools, which worked normally — so Claude ran
none of the suite commands; the implementation above was checked by manual borrow-checker/type
tracing only. **Orchestrator re-measurement (2026-10-02 ~07:57 KST):** cargo **575** (+5 vs Phase 23), clippy hostable crates clean, vitest **456** unchanged, typecheck/lint PASS. App-crate compile still host-blocked.

---

## Phase 25 verification (G1/G2 패리티 갭 해소 — 게이트 공유 + 실제 `PingTimeSource`)

`parity-checklist.md` §4 가 Phase 13 감사에서 **확인만 해 두었던** 두 건을 배선한다. 둘 다 순수
로직은 이미 이식·테스트돼 있었고 빠진 것은 앱 크레이트의 호출 배선이었다.

| # | §10 | Phase 13 당시 증상 | Phase 25 |
|---|---|---|---|
| G1 | §10-5 장치 ID 단위 명령 직렬화 | `DeviceCommandGate` 가 `SerialService` 의 소유 필드이고 `build_service()` 는 IPC/폴링 호출마다 새 서비스를 만들었다 → 매번 **빈 게이트** → 같은 장치로 가는 두 명령이 겹칠 수 있었다 | `Arc<DeviceCommandGate>` 를 `AppState` 가 소유하고 모든 서비스에 주입 |
| G2 | §10-7 PING 시간 페이로드 | `build_service()` 가 가상/실장치 **두 분기 모두** 페이로드 없는 소스(`\|\| None`)를 넘겼다 → PING 은 항상 페이로드 없이 나갔다 | 설정 + SNTP 보정 시계를 매 PING 다시 읽는 실제 클로저 주입 |

`parity-checklist.md` 쪽 갱신: §1-5·§1-7 `GAP` → `PARTIAL`(집계 `COVERED` 12 / `PARTIAL` 3 /
`GAP` 0), §4-1·§4-2 를 "Phase 25 배선" 으로 다시 쓰고, §5.1-2 전환 전제조건을 **충족** 으로,
§2.1 시간 동기화 배지 행의 합격 기준에서 "§4-2 와 함께 해소" 라는 잘못된 묶음을 떼어냈다.

### 이번 세션 실행 검증 — `cargo`/`pnpm` 권한 거부 (Claude)

Phase 21–24 와 동일한 제약이 반복됐다: 이번 세션에서도 `cargo test`, `cargo check`,
`cargo --version` 전부 권한 거부로 실행하지 못했다(`git diff`/`git diff --stat` 도 거부됐고,
`rg`/`sed`/`Read`/`Edit` 는 정상 동작). **따라서 아래 구현·테스트 내용은 전부 코드
리딩(타입/차용 검사기 수작업 추적 + 호출 지점 `rg` 전수 조사)으로만 확인한 것이고, 이 절에
실측 통과 수치는 없다.** Phase 24 기준선은 cargo **575** / vitest **456**(79 files) 이며,
이번 슬라이스는 `acc-xbee` 테스트 3건 추가 + TS 무변경이므로 **cargo 578 / vitest 456 유지**가
기대치였다.

**오케스트레이터 실측 (2026-10-02 ~08:18 KST):**
- `cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee` → **578** passed / 0 failed
  (+3 vs Phase 24; `serial_service.rs` 공유 게이트 2 + PING 소스 재빌드 1)
- `cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings` → clean
- `cd app && pnpm typecheck && pnpm lint && pnpm test` → typecheck/lint PASS, vitest **456**
  passed (79 files; TS 무변경)
- 앱 크레이트(`animatronics-control-center`) 전체 `cargo check` 는 호스트 `gio-sys`/`pkg-config`
  제약으로 미실행(의도적).

변경 파일 목록(전부 기존 파일 수정 — 신규 파일 없음):

| 파일 | 변경 |
|---|---|
| `app/src-tauri/crates/acc-xbee/src/serial.rs` | `gate: DeviceCommandGate` → `Arc<DeviceCommandGate>`, 기본값은 `Arc::new(DeviceCommandGate::new())`(기존 `SerialService::new` 시그니처 무변경) · 체이닝 빌더 `with_shared_gate(Arc<DeviceCommandGate>)` 추가 · `gate()` 는 `&DeviceCommandGate` 그대로(deref 강제) · `PingTimeSource` / 모듈 doc 의 "아직 이식 안 됨" 문구를 실제 배선 지점으로 교체 |
| `app/src-tauri/crates/acc-xbee/tests/serial_service.rs` | 신규 3건(아래 "3. 테스트") + 헬퍼 `connected_virtual_service`/`connected_sharing`/`power_on_packet`/`payload_at` |
| `app/src-tauri/src/state.rs` | `command_gate: Arc<DeviceCommandGate>` 필드 추가(`AppState::new` 에서 1회 생성) · `settings: Mutex<AppSettings>` → `Arc<Mutex<…>>`, `time: NetworkTimeService` → `Arc<NetworkTimeService>`(PING 클로저가 `'static` 핸들을 소유해야 하므로) |
| `app/src-tauri/src/commands/device.rs` | `PingTimeInputs`/`ping_time_inputs(&Mutex<AppSettings>)`/`ping_time_source(&AppState)` 추가 · `build_service(&AppState)` 로 시그니처 축소 + 두 분기에 `.with_shared_gate(...)` 와 실제 `ping_time_source(state)` 주입 · `current_serial` 을 사설 함수로 되돌림(이제 이 파일 안에서만 쓴다) · 모듈 doc 갱신 |
| `app/src-tauri/src/commands/ops.rs` | `build_service` 호출 5곳 갱신 · `current_utc_offset_minutes` 가 `ping_time_inputs` 스냅샷을 쓰도록 + **거짓이던 주석** 수정 |
| `app/src-tauri/src/commands/files.rs` | `build_service` 호출 4곳 갱신 + `current_serial` import 제거 |
| `app/src-tauri/src/commands/power.rs` | `build_service` 호출 2곳 갱신 + `current_serial` import 제거 |
| `app/src-tauri/src/polling.rs` | `build_service` 호출 2곳 갱신 + import 정리 + 모듈 doc 의 "G1 은 이 phase 에서 그대로" 문구 교체 |
| `app/src-tauri/src/background.rs` | SSE 전원 명령 싱크의 `build_service` 호출 1곳 갱신 + import 정리 |
| `docs/parity-checklist.md` | §1-5·§1-7 행 + 집계 + §2.1 배지 행 + §4 전체 + §5.1-2 |
| `docs/migration-status.md` | 요약 Phase 25 항목 + 이 절 |

### 1. G1 — 게이트 소유권 (`Arc<DeviceCommandGate>`)

- `gate.rs` 는 **건드리지 않았다.** `DeviceCommandGate` 는 이미 `&self` 메서드만 가진
  내부 가변 타입(`Mutex<HashMap<u8, Arc<Semaphore>>>`)이라 `Arc` 로 감싸는 것만으로 공유된다.
- `SerialService::new` 시그니처를 바꾸지 않은 것이 중요하다 — `acc-xbee/tests/serial_service.rs`
  의 기존 생성 지점과 `virtual_service`/`real_service` 헬퍼가 무변경으로 컴파일되고, 공유하지
  않으면 사설 게이트를 그대로 갖는다(옛 동작 = 테스트 기본값).
- `with_shared_gate` 는 Phase 23 의 `with_traffic_tap` / Phase 24 의 `with_comraw_tap` 과 같은
  모양(`#[must_use]` + `mut self` 체이닝)을 따랐다 — 세 번째 패턴을 만들지 않았다.
- `gate()` 가 `&self.gate`(`&Arc<DeviceCommandGate>`) 를 `&DeviceCommandGate` 반환형으로 내는
  것은 deref 강제이며, 기존 호출부(`tracked_devices()` 카운트)는 무변경이다.

### 2. G2 — `ping_time_source` 와 잠금 순서

- C# 을 다시 확인했다: `SerialService.cs:355-365` 의 `BuildTimedPingRequestPacket` 은
  **조건 분기 없이** 모든 PING 에 시간 페이로드를 싣는다. 설정 플래그로 끄는 경로가 없으므로
  Rust 쪽도 두 분기 모두에 꽂는 것이 패리티다(가상 모드도 포함 —
  `VirtualDeviceManager::handle_ping` 은 payload 를 무시하므로 가상 응답은 영향 없다).
- **값이 아니라 핸들을 캡처한다.** `Arc<Mutex<AppSettings>>` + `Arc<NetworkTimeService>` 를
  들고 PING 마다 다시 읽으므로, 설정 화면이 국가 코드/타임존을 바꾸면 **다음** PING 부터
  반영된다. 한 번 스냅샷해 두면 설정 변경이 영원히 무시되는 버그가 된다.
- 잠금 순서: `ping_time_inputs` 가 설정 락 안에서 두 `String` 만 복사하고 락을 **놓은 뒤**
  `NetworkTimeService::utc_now()`(자체 `Mutex`)를 부른다 — 두 락을 겹쳐 쥐지 않는다.
- 데드락 재확인: `state.settings.lock()` 을 쥔 채 `.await` 하는 지점이 있으면 `std::sync::Mutex`
  는 재진입이 아니므로 PING 클로저가 같은 스레드에서 다시 잠그다 멈출 수 있다. `rg` 로
  `settings.lock()` 전수 조사 — `commands/settings.rs`(6곳) / `commands/serial.rs`(1) /
  `background.rs`(1) / `polling.rs`(2) 전부 **동기 함수 또는 블록 스코프** 안에서 잠그고 놓는다.
  겹치는 경로 없음.
- `AppSettings::ping_country_code` 는 `settings_patch` 에서
  `timezone::normalize_country_code_or_default` 로 정규화돼 저장되고, `create_ping_time_payload`
  도 한 번 더 정규화하므로 `encode_ping_with_time` 의 "쓸 수 없는 국가 코드" 오류 경로는 실질적
  으로 닿지 않는다 — 닿아도 `build_ping_packet` 이 페이로드 없는 PING 으로 폴백한다(기존 동작).
- 공유 헬퍼: `ping_time_inputs` 를 `current_utc_offset_minutes`(운영시간 UTC 오프셋)와
  PING 클로저가 **같이** 쓴다. 두 경로가 같은 설정 필드를 다르게 읽는 드리프트를 막는 것이
  목적이고, Phase 13 이 "거짓" 이라고 지적한 그 주석을 참으로 만드는 부분이다.

### 3. 테스트 (`acc-xbee/tests/serial_service.rs`, 신규 3건)

| 테스트 | 고정하는 것 |
|---|---|
| `a_shared_gate_is_one_gate_for_every_service_built_from_it` | 한 서비스가 장치 N 명령으로 만든 세마포어를 **다른** 서비스가 `tracked_devices()` 로 본다. 공유하지 않은 서비스는 빈 맵을 유지한다(= 옛 모양). 슬립 없음 |
| `a_shared_gate_blocks_a_second_service_on_the_same_device` | 퍼밋이 잡혀 있는 동안 공유 서비스의 **같은 장치** 명령은 진입하지 못하고, **다른 장치 ID** 와 **사설 게이트 서비스** 는 막히지 않는다(옛 버그를 그대로 문서화). 퍼밋을 놓으면 통과한다 |
| `every_ping_rebuilds_its_time_payload_from_the_source` | `PingTimeSource` 를 PING 마다 다시 읽는다 — 소스를 바꾸면 두 번째 PING 패킷이 달라진다. `ping_time_source` 가 값이 아니라 핸들을 캡처해야 하는 이유를 크레이트 레벨에서 고정 |

- **퍼밋을 왜 `Arc` 에서 직접 잡는가**: 가상 모드 명령은 중간에 멈출 지점이 없어 "다른 서비스의
  명령이 진행 중" 상태를 만들 수 없다. 대신 `SerialService::send_binary_command` 가 쓰는 것과
  **같은** `gate.acquire(device_id)` 로 퍼밋을 쥐어 같은 상태를 재현하고, 테스트 doc 에 그렇게
  적었다.
- **타이밍 의존**: 막히는 쪽은 영원히 완료될 수 없으므로 `tokio::time::timeout(50ms)` 창은
  "진행으로 오해되지 않을 만큼" 이면 되고, 통과하는 쪽은 시계를 건드리지 않고 즉시 끝난다.
  기존 `tests/gate.rs` 가 이미 실제 슬립을 쓰는 스타일이라 `test-util`/`start_paused` 를 위해
  `Cargo.toml` 을 고치지는 않았다.
- `ping_without_a_time_source_is_payload_less` 는 **지우지 않았다** — `PingTimeSource` 가
  `None` 을 돌려줄 때의 동작은 여전히 계약이다. 다만 그것이 더 이상 앱의 동작이 아니라는 점은
  `parity-checklist.md` §4-2 에 적었다.

### 4. `build_service` 시그니처 축소

- 기존: `build_service(&SerialConnectionState, Arc<TrafficTap>, Arc<TrafficTap>)`.
  여기에 게이트와 PING 입력을 더하면 인자가 5개가 되므로, 반대로 **`&AppState` 하나**로 줄였다 —
  18개 호출 지점 전부가 이미 `&AppState`(또는 `State<'_, AppState>`, deref 강제)를 들고 있었고,
  `current_serial(state)` 는 `build_service` 안으로 들어갔다. 호출 지점은 6줄 → 1줄이 된다.
- 그 결과 `current_serial` 이 `device.rs` 전용이 되어 `pub(crate)` 를 떼고, 이를 import 하던
  4개 파일의 `use` 를 정리했다(내 변경이 만든 orphan 만 제거 — 기존 dead code 는 손대지 않았다).
- `rg -n "build_service" src/` 전수 재확인: `device.rs` 6 / `ops.rs` 5 / `files.rs` 4 /
  `power.rs` 2 / `polling.rs` 2 / `background.rs` 1 = **18곳**, 전부 갱신됐다.
  (Phase 23/24 비고가 "21곳" 이라 적은 것은 doc 주석의 문자열 언급까지 센 수치다.)
- Phase 23 `with_traffic_tap`(항상) / Phase 24 `with_comraw_tap`(실장치 분기만) 배선은 **그대로**
  유지했다 — 탭 기록 지점(`record_tx`/`record_rx`)도 건드리지 않았다.

### 이식하지 않은 것 / 남은 이연 (Phase 25)

- **상시 연결 유지 / `SerialService` 싱글턴 수명** — 명시적 범위 밖. `serial_connect` 는 여전히
  **탐색 전용** 이고 포트를 들고 있지 않다. 게이트 패리티의 전제가 아니므로(게이트는 포트와
  무관하게 동작) `GAP` 으로 다시 열지 않았지만, COM 배타성 이상의 이유가 있으면 후속 슬라이스로
  다룬다 — `parity-checklist.md` §4-1 "남은 것" 에 적었다.
- **대시보드 시간 동기화 배지 🟡 → 🟢** — G2 는 PING 에 시간을 **실어 보내는** 쪽을 고쳤다.
  배지가 올라가려면 `time_sync` 상태를 UI 로 흘리는 별도 신호가 필요하다. §2.1 행의 합격 기준을
  그렇게 다시 적었고, 고쳤다고 주장하지 않았다.
- **앱 크레이트 컴파일 / `cargo test -p animatronics-control-center`** — 호스트 제약으로 계속
  미검증(`gio-sys`/`pkg-config` 누락). `state.rs` 의 `Arc` 래핑이 기존 `state.settings.lock()` /
  `state.time.utc_now()` 호출부 전부와 호환되는지는 `rg` 전수 + deref 강제 추적으로만 확인했다
  (메서드 호출뿐이고 `&Mutex<…>` / `&NetworkTimeService` 를 직접 넘기는 지점은 없었다).
- ARM64, 운영시간 뒤로가기 버튼, keyring `PasswordVault`, 골든 COM, 현장 파일럿, §11 BLOCKED,
  `thiserror`/`AppError` 중앙화, `ConnectionConverters` 재배선, DeviceCard 색 전환 — 작업
  지시대로 전부 건드리지 않았다.

### English summary

Closed the two parity GAPs `parity-checklist.md` §4 had only recorded. **G1**: `SerialService`'s
`gate` field became `Arc<DeviceCommandGate>` with a chainable `with_shared_gate()` builder
(`SerialService::new`'s signature is unchanged, so a service built without it keeps its own
private gate — the old shape, which the tests use as a control). `AppState` now owns one
`command_gate`, created once in `AppState::new`, and `build_service` injects it into every
per-call service, so "one command in flight per device" holds *between* concurrent IPC/polling
calls the way C#'s `AddSingleton<ISerialService>` gave for free. `gate.rs` itself was not
touched — `DeviceCommandGate` already had interior mutability and `&self` methods. **G2**:
`commands::device::ping_time_source(&AppState)` builds the real `PingTimeSource` from
`AppSettings::{ping_country_code, ping_time_zone_id}` and `AppState::time.utc_now()` via
`acc_core::timezone::create_ping_time_payload`, installed on **both** the virtual and real
branches — matching C#'s `BuildTimedPingRequestPacket` (`SerialService.cs:355-365`), which is
unconditional. The closure captures `Arc` handles rather than values and re-reads them on every
PING, because the Settings page can change the country/timezone; the settings lock is released
(after cloning the two strings in `ping_time_inputs`) before `NetworkTimeService::utc_now` takes
its own, and an `rg` sweep confirmed no call site holds the settings lock across an `.await`.
`AppState::{settings, time}` are now `Arc`-wrapped purely so that `'static` closure can own them;
every existing `state.settings.lock()` / `state.time.*()` call site is unchanged (method calls
only, deref coercion). `build_service` shrank to `build_service(&AppState)` — the two tap args
and the `SerialConnectionState` arg are gone, `current_serial` moved inside and back to private —
and all **18** call sites across `device.rs`/`ops.rs`/`files.rs`/`power.rs`/`polling.rs`/
`background.rs` were updated; Phase 23/24 tap wiring is untouched. Also fixed the comment on
`ops.rs::current_utc_offset_minutes` that claimed PING already used the same inputs (it did not),
and made both paths read through the shared `ping_time_inputs` snapshot. Three new tests in
`acc-xbee/tests/serial_service.rs`: two for the shared gate (same device map across services, and
exclusion — with a private-gate service as the control that documents the old bug) and one
pinning that the PING time payload is rebuilt per PING rather than captured once. **Claude session
verification gap (honest):** `cargo` (including `cargo --version`) and `pnpm` were denied by this
session's permission policy, same as Phases 21–24, and so was `git diff`; `rg`/`sed`/file tools
worked normally. Claude ran none of the suite commands — everything above was checked by manual
type/borrow tracing plus exhaustive `rg` of call sites. No measured counts were claimed by the Claude session;
against the Phase 24 baseline (cargo **575**, vitest **456**/79 files) the expectation was cargo
**578** (+3 `acc-xbee` tests) and vitest **456** unchanged (no TS touched). Orchestrator
re-measurement (2026-10-02 ~08:18 KST): cargo **578** passed, clippy hostable crates clean,
pnpm typecheck/lint PASS, vitest **456** (79 files). App-crate compile remains host-blocked.

## Phase 26 verification (대시보드 `TimeSyncBadge` → `get_time_sync_status` 배선)

Phase 25 가 명시적으로 남겨 둔 "프런트엔드 배선 한 조각" 을 닫는다. 백엔드는 무변경이다 —
`get_time_sync_status`/`time_sync_now` 커맨드와 `time://sync-status` emit(`time_sync_now` 자체 +
1시간 SNTP 백그라운드 루프)은 전부 Phase 9g/10 에서 이미 등록돼 있었다. 빠진 것은
`stores/timeSyncStore.ts` 가 그 커맨드/이벤트를 **읽지 않는다는** 점뿐이었다.

### 설계: 가져오기(hydrate) + 구독(event), 둘 다

- **기동 시 정확성**: `hydrate()` 가 `get_app_settings` 와 함께 `get_time_sync_status` 도
  호출한다(기존 "부팅/주기 읽기 무음 허용목록" 과 같은 성격이라 `invokeWithToast` 가 아니라
  평범한 `invoke` 를 그대로 쓴다 — `ipc/settings.ts` 는 Phase 18 때부터 이미 그렇게 돼 있었고
  이번에 바꾸지 않았다). 라우트가 다시 마운트되거나, 이전에 이미 동기화가 끝나 있었는데
  `time://sync-status` 이벤트를 놓친 경우를 커버한다.
- **그 이후의 신선도**: 신규 `routes/dashboard/useTimeSyncEvents.ts` 가 `time://sync-status` 를
  구독해 `timeSyncStore.setStatus()` 로 밀어 넣는다. 이 이벤트는 Settings 페이지의 `time_sync_now`
  버튼(`commands/settings.rs:245`)과 1시간 SNTP 루프(`background.rs`) 양쪽에서 **이미** emit 되고
  있었으므로, 배지 쪽은 구독만 하면 된다 — `routes/settings/TimeSyncCard.tsx` 는 **한 글자도
  건드리지 않았다.** 두 호출부가 서로 다른 상태를 들고 갈라지는 구조(예: `TimeSyncCard`→로컬
  `useState`, 대시보드→별도 폴링)를 만들지 않기 위해 "스토어 하나 + 이벤트 하나" 로 수렴시켰다 —
  작업 지시의 "두 개의 서로 다른 진실 공급원을 피하라" 를 그대로 따른 것이다.
- **티커의 "지금"**: `TimeSyncBadge` 의 1초 `setInterval` 은 그대로 PC 시계를 틱(`tick()` →
  `new Date()`)하지만, 렌더링 시점에 `now.getTime() + status.correctionSeconds * 1000` 으로
  보정한다 — `TimeSyncCard.tsx` 가 이미 쓰고 있던 것과 같은 식이다. 미동기화 상태에서는
  `correctionSeconds` 가 `0` 이라 보정된 값이 `now` 와 같다 — "동기화 전엔 PC 시계, 후엔 보정된
  시각" 을 if 분기 없이 하나의 식으로 표현한다.
- **정직한 실패**: `get_time_sync_status` 호출도 이벤트 구독도 실패/무이벤트면 `status` 는
  초기값(`isSynchronized: false`)에 머문다 — 배지는 🟡 "PC 시계 사용 중" 을 보여준다. 가짜 🟢
  를 만들지 않는다.

### 변경 파일 목록

| 파일 | 변경 |
|---|---|
| `app/src/ipc/events.ts` | `TIME_SYNC_STATUS_EVENT = "time://sync-status"` 상수 추가(기존 `background.rs`/`commands/settings.rs` 의 `events::TIME_SYNC_STATUS` 를 미러링) |
| `app/src/stores/timeSyncStore.ts` | `status: TimeSyncStatusDto` 필드 + `setStatus()` 액션 추가. `hydrate()` 가 `get_time_sync_status` 도 호출(실패 시 기존 미동기화 기본값 유지, `getAppSettings` 실패와 서로 독립적인 `try/catch`) |
| `app/src/stores/timeSyncStore.test.ts` | 신규, 5건 — `hydrate()` 의 synced/완전 실패/부분 실패(zone 성공, status 실패) 3경로, `setStatus()`, `tick()` |
| `app/src/routes/dashboard/TimeSyncBadge.tsx` | `status` 를 구독해 🟢/🟡 아이콘·타이틀(기존 i18n 키 `TimeSync_Badge_Synced`/`TimeSync_Badge_PcClock` 그대로 사용, 신규 문구 없음) 을 고르고, 표시 시각을 `now + correctionSeconds` 로 보정 |
| `app/src/routes/dashboard/TimeSyncBadge.test.tsx` | `@/ipc/settings` 를 모킹하도록 재작성, 4건 — 미동기화, `get_time_sync_status` 실패 시 정직한 폴백, 동기화됨(보정 시각 포함), 이벤트로 받은 상태로 티커가 계속 돈다 |
| `app/src/routes/dashboard/useTimeSyncEvents.ts` | 신규 — `useDeviceStatusEvents.ts` 와 같은 모양(`listen` + unlisten cleanup)으로 `time://sync-status` 를 `timeSyncStore.setStatus()` 에 연결 |
| `app/src/routes/dashboard/useTimeSyncEvents.test.ts` | 신규, 2건 — `useDeviceStatusEvents.test.ts` 와 같은 모킹 패턴(`listen` mock) |
| `app/src/routes/dashboard/DashboardPage.tsx` | `useTimeSyncEvents()` 호출 한 줄 추가(`useDeviceStatusEvents()` 바로 옆) |
| `docs/migration-status.md` | 요약 Phase 26 항목 + §6 배지 행 + 이 절 |
| `docs/parity-checklist.md` | §2.1 배지 행(`PARTIAL`→`COVERED`) + §4-2 "남은 것" 문구 |

`TimeSyncCard.tsx`/`ipc/settings.ts`/Rust 쪽(`commands/settings.rs`, `background.rs`, `events.rs`)
은 전부 무변경이다 — 이번 슬라이스는 순수 프런트엔드 소비자 추가다.

### 작업 지시 대비 범위 확인

- G1/G2/`build_service`/`SerialService` 게이트·`PingTimeSource` 배선(Phase 25) — 손대지 않음.
- 상시 연결 유지/`serial_connect` 의 포트 보유 — 범위 밖, 그대로 이연.
- ARM64, 운영시간 뒤로가기 버튼, `PasswordVault`, 골든 COM, 현장 파일럿, §11 BLOCKED — 건드리지
  않음.
- Rust `NetworkTimeService`/SNTP 프로토콜 — 무변경.
- 배지 UI/CSS 재설계 — 상태 배선 이외에는 손대지 않음(아이콘·타이틀·텍스트 조합 로직만 변경).

### 오케스트레이터 실측 검증 (2026-10-02 ~08:35 KST)

Claude 세션은 `pnpm` 권한 거부로 자체 실행 검증을 못 했고, 기대치만 `it(...)` 카운트로
적어 두었다. 오케스트레이터가 같은 워킹 트리에서 실측했다:

| 명령 | 결과 |
|---|---|
| `cd app && pnpm typecheck` | **PASS** |
| `cd app && pnpm lint` | **PASS** |
| `cd app && pnpm test` | **466** passed / 81 files (456→466, +10; 기대치와 일치) |
| `cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee` | **578** (Rust 무변경, Phase 25 기준선 유지) |
| `cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings` | **clean** |

Dirty 범위는 Phase 26 프런트엔드/문서만이었다(`timeSyncStore`/`TimeSyncBadge`/`useTimeSyncEvents`/
`events.ts`/`DashboardPage.tsx`/`migration-status.md`/`parity-checklist.md`). 예상 밖 dirty
파일 없음.

### English summary

Closes the frontend gap Phase 25 explicitly left open: the badge stayed 🟡 "PC clock" forever
because `stores/timeSyncStore.ts` never called `get_time_sync_status`, even though the backend
command and its `time://sync-status` emit (from both the manual `time_sync_now` button and the
hourly SNTP background loop) were already wired. No Rust was touched this slice. `hydrate()` now
also calls `get_time_sync_status` (same silent-invoke allowlist tier as `getAppSettings`) so the
badge is accurate on mount/remount; a new `routes/dashboard/useTimeSyncEvents.ts` hook (shaped
like the existing `useDeviceStatusEvents.ts`) subscribes to `time://sync-status` and pushes
updates into the same store's `setStatus()`. Because that event already fires from the Settings
page's manual-sync button, `TimeSyncCard.tsx` needed **zero changes** — the smallest wiring that
avoids two divergent sources of truth, as the task asked for. The badge picks 🟢/🟡 off
`status.isSynchronized` (reusing the existing `TimeSync_Badge_Synced`/`TimeSync_Badge_PcClock` i18n
keys — no new copy) and renders `now + correctionSeconds * 1000` each tick, which collapses back
to plain `now` when unsynchronized (`correctionSeconds` is `0`), matching `TimeSyncCard.tsx`'s
existing formula. If both the initial fetch and the event subscription come up empty (no backend,
web preview), the badge honestly stays 🟡 — no fabricated green. **Orchestrator-measured
(2026-10-02 ~08:35 KST):** `pnpm typecheck`/`lint` PASS, vitest **466**/81 files (+10), cargo
**578** unchanged, clippy hostable crates clean. Claude's earlier expected counts matched the
measured totals; the permission-denied gap is closed.

## Phase 27 verification (상시 연결 유지 — `serial_connect` 가 포트를 쥔다)

Phase 25 가 **명시적으로 이연**한 마지막 조각이다. 그때까지의 모양:

| 조각 | Phase 26 까지 | C# (`AddSingleton<ISerialService>`) |
|---|---|---|
| 게이트 / 탭 / PING 시간 | `AppState` 에서 호출마다 주입 (Phase 23–25) | 싱글턴이라 공짜 |
| 열린 COM 포트 | `serial_connect` 는 **탐색만**(열고 바로 drop), `build_service` 가 IPC/폴링 호출마다 `SerialPortLink::open` 재실행 | `ConnectAsync` 가 열고 `Disconnect` 까지 쥔다 |
| 연결 상태 | `SerialConnectionState` 플래그만 | `IsConnected` 가 쥔 포트를 반영 |

즉 실장치에서 상태 폴링 틱과 IPC 커맨드가 **각자** 포트를 열었다. Linux/macOS 에서는 낭비고,
Windows COM 배타성에서는 두 번째 opener 가 실패한다. 어느 쪽이든 C# 싱글턴 수명이 아니다.

### 설계: A 안(세션이 서비스를 쥔다). B 안(링크만 쥔다)을 쓰지 않은 이유

작업 지시의 두 모양 중 **A** 를 골랐다 — `AppState` 가 연결된 `SerialService` 자체를 쥔다.

- B(열린 `SerialPortLink` 만 쥐고 `build_service` 가 매번 감싸기)는 포트 재개방은 막지만
  **`SerialService`/`XBeeService` 의 상태를 계속 버린다**: 프레임 파서 버퍼, 프래그먼트 세션
  맵, 보류 중인 상관 키, 읽어 둔 `SH`/`SL` 주소가 모두 커맨드 경계에서 리셋된다. C# 싱글턴은
  그중 아무것도 버리지 않는다. 그러면서도 `SerialService::connect()`(= `XBeeService::initialize`
  → `ClearBuffers` + 파서 리셋 + `SH`/`SL` AT 왕복 2회)를 커맨드마다 다시 돌려야 한다.
- A 는 그 전부를 한 번만 한다. 막힐 줄 알았던 소유권 문제(`SerialService` 의 모든 명령이
  `&mut self`)는 "뮤텍스 하나로 감싼다" 로 끝났다 — 물리 포트가 하나뿐이므로 전역 직렬화는
  제약이 아니라 사실의 반영이다.

구조는 세 조각이다.

1. **`acc_xbee::session::SerialSession<L, C>`** (신규, 호스트에서 테스트 가능) — `Option<SerialService<L, C>>`
   하나와 네 개의 연산(`connect_with` / `disconnect` / `service` / `service_mut`)뿐이다. I/O 도
   락도 없다. `connect_with(build)` 는 **먼저 끊고 나서** `build()` 를 부른다 — C# `ConnectAsync`
   가 `Disconnect()` 로 시작하는 것과 같다. 같은 COM 포트로 재연결할 때 자기 핸들과 경쟁하지
   않기 위해서다. 빌드나 `connect()` 가 실패하면 세션은 **비어 있는 상태로** 남는다(옛 서비스를
   되살리지 않는다 — 그 포트는 이미 닫혔다).
2. **`AppState::live_serial: tokio::sync::Mutex<SerialSession<AnyLink, SystemClock>>`** — 그
   홀더. `std::sync::Mutex` 가 아닌 이유는 가드가 `.await` 를 건너야 하기 때문이다
   (`std::sync::MutexGuard` 는 `Send` 가 아니라서 Tauri 커맨드 future 가 `Send` 를 잃는다).
3. **`commands::device::live_service(&AppState).await -> Result<LiveService<'_>, String>`** —
   예전 `build_service` 를 그대로 대체한다. `LiveService` 는 `Deref`/`DerefMut` 로 쥔
   `SerialService` 를 내놓으므로 호출부 20곳은 `build_service(&state)?` →
   `live_service(&state).await?` 한 줄만 바뀌었다(`&mut service` 로 넘기던 `ops.rs` 헬퍼들도
   deref 강제로 그대로 컴파일된다).

### 잠금 순서 (`live_serial` 이 항상 가장 바깥)

```
live_serial (tokio)  →  settings / serial / file_save_guard / relay_unlock_guard / time
```

- 반대 방향으로 잡는 코드는 없다. `rg` 로 확인: `state.live_serial` 을 만지는 곳은
  `commands/serial.rs`(connect/disconnect), `commands/settings.rs::set_virtual_mode`,
  `commands/device.rs::live_service` 넷뿐이고, 셋 다 **다른 락을 쥐지 않은 상태에서** 잡는다.
- `settings` 락은 `.await` 를 건너지 않는다 — Phase 25 가 고정한 규칙 그대로다
  (`ping_time_inputs` 가 두 문자열만 복사하고 락을 놓은 뒤 `time.utc_now()` 를 부른다).
  그 클로저는 `live_serial` 을 쥔 동안 호출되므로 위 순서를 따른다.
- `live_service` 자체가 `state.serial` 을 **아주 짧게** 읽는다(가상 모드 여부). 블록으로
  감싸 `.await` 전에 반드시 놓는다.
- `files.rs`/`power.rs` 는 `LiveService` 가 살아 있는 동안 `file_save_guard`/`relay_unlock_guard`
  를 잡지만, 그 `std` 가드는 전부 `.await` 를 건너지 않는 구간에만 있다(Phase 14/16 때부터의
  제약 그대로). 순서는 위와 일치한다.
- `tokio::sync::Mutex` 는 **재진입 불가**다. 중첩 획득이 없는지 호출 지점 20곳을 전부 읽어
  확인했다: `ops.rs` 의 범위 루프들은 서비스를 `&mut` 로 헬퍼에 넘길 뿐 다시 잡지 않고,
  `files.rs::device_save_file`/`device_verify_file` 도 한 번만 잡는다. `device_scan` 은
  `ensure_status_polling` 을 부르기 **전에** `drop(service)` 로 포트를 놓는다 — 그 호출이
  띄우는 폴링 루프의 첫 틱이 커맨드 반환까지 대기하지 않도록.

### 동작이 바뀌는 지점 (의도된 것)

- **실장치**: 연결 중에는 `SH`/`SL` 핸드셰이크가 커맨드마다가 아니라 `serial_connect` 때
  한 번만 돈다. `read_address64` 는 응답이 없으면 `Ok(0)` 이므로(에러가 아니다), 라디오가
  조용해도 연결은 성공한다 — 탐색 시절과 같은 "포트가 열리면 연결됨" 판정이 유지된다.
- **가상 모드**: `serial_connect` 도 하드웨어를 열지 않는다(`AnyLink::Virtual`). 다만 세션은
  쥐므로 `VirtualDeviceManager` 가 **유지된다** — 가상 파일 저장이 다음 읽기에 보인다.
  탐색 시절에는 커맨드마다 시뮬레이터가 새로 생겨서 쓴 내용이 사라졌다. C# 싱글턴 쪽이
  이쪽이므로 패리티가 올라간 것이다.
- **연결 전 가상 명령**: `live_service` 가 가상 모드에서는 세션을 **지연 생성**한다. 예전
  `build_service` 의 가상 분기도 `connected` 플래그를 보지 않았으므로, Connect 를 누르지 않고
  가상 대시보드를 쓰는 기존 UI 흐름이 깨지지 않는다. 실장치 분기는 열린 포트가 없으면
  `"Not connected to a serial port"` — **문구 그대로 유지**.
- **플래그 ↔ 세션 일치**: 재연결 실패는 `serial.connected = false` 로 내린다(예전에는 옛
  `true` 가 남았다). `set_virtual_mode` 는 어느 방향이든 세션을 끊고 `connected = false` 로
  내린다 — 실장치→가상 전환에서 COM 포트를 계속 쥐고 있을 이유가 없고, 가상→실장치 전환에서
  하드웨어 없는 세션으로 장치에 명령을 보낼 수도 없다.
- **커맨드 시그니처**: `serial_connect`/`serial_disconnect`/`set_virtual_mode` 가 `async` 가
  됐다(차용 인자를 쓰는 Tauri async 커맨드는 `Result` 반환이 필수라 `serial_disconnect` 의
  반환형이 `SerialConnectionStatus` → `Result<SerialConnectionStatus, String>` 으로 바뀌었다).
  **항상 `Ok`** 만 돌려주므로 `invoke` 계약은 같고, `ts-rs` DTO 도 그대로다 — 프런트엔드
  무변경(`app/src/ipc/serial.ts`/`stores/connectionStore.ts` 손대지 않음).

### 호스트에서 고정한 것 — `acc-xbee/tests/serial_session.rs` (신규 6건)

`TrackedLink`(= `PeerLink` + 열림/닫힘 카운터)로 **소유권**을 어서션으로 바꿨다. 실제
`SerialPortLink` 는 drop 될 때 COM 포트가 닫히므로, drop 카운트가 "포트가 닫혔다" 다.

| 테스트 | 고정하는 것 |
|---|---|
| `a_fresh_session_holds_nothing` | 초기 상태 = `IsConnected == false`, 모든 커맨드가 실패하는 그 상태 |
| `connect_holds_the_service_and_runs_the_handshake_once` | 연결이 **쥐고 있다**(열림 1, 닫힘 0) + `connect_with` 가 `connect()` 를 돌려 `SH`/`SL` 을 읽었다(`address64 == PEER_ADDRESS`) |
| `two_operations_reuse_the_one_open_link` | PING 2회 후에도 **열림이 여전히 1** (= 두 번째 명령이 포트를 다시 열지 않는다, 이 슬라이스의 핵심) + 같은 라디오 서비스의 `messages_completed == 2` |
| `disconnect_releases_the_live_handle` | 끊으면 닫힘 1 + 세션 비어 있음 + 두 번 끊어도 멱등(닫힘 1, 재개방 없음) |
| `a_second_connect_drops_the_first_handle_before_opening` | 새 링크를 **열기 전에** 옛 링크가 이미 닫혀 있다(빌더 안에서 어서션) + 교체본이 응답한다 |
| `a_failed_connect_leaves_the_session_empty` | 새 포트가 안 열려도 옛 포트는 닫힌다 + 조용히 옛 연결로 되돌아가지 않는다 |

가짜 COM 바이트/가짜 장치 트래픽은 만들지 않았다 — 전부 기존 `PeerLink` 시뮬레이터다.

### 변경 파일 목록

| 파일 | 변경 |
|---|---|
| `app/src-tauri/crates/acc-xbee/src/session.rs` | **신규** — `SerialSession<L, C>`(`new`/`is_connected`/`service`/`service_mut`/`connect_with`/`disconnect`) |
| `app/src-tauri/crates/acc-xbee/src/lib.rs` | `pub mod session;` + `pub use session::SerialSession;` + 모듈 문서 한 문장 |
| `app/src-tauri/crates/acc-xbee/tests/serial_session.rs` | **신규**, 6건 (위 표) |
| `app/src-tauri/crates/acc-xbee/tests/serial_service.rs` | Phase 25 게이트 테스트 **주석만** — "호출마다 서비스를 새로 만든다" 전제를 "재연결을 건너서도 게이트는 하나" 로 갱신. 어서션 무변경 |
| `app/src-tauri/src/state.rs` | `live_serial` 필드 추가(+ 잠금 순서 문서) · `SerialConnectionState`/`settings`/`command_gate` 문서 갱신 |
| `app/src-tauri/src/commands/device.rs` | `build_service`/`current_serial` 삭제 → `NOT_CONNECTED` 상수 · `virtual_service` · `new_service`(연결하지 않는 구성 절반) · `live_service` · `LiveService` 대여증(`Deref`/`DerefMut`). 호출 지점 6곳 갱신, `device_scan` 에 `drop(service)` 추가 |
| `app/src-tauri/src/commands/serial.rs` | `serial_connect`/`serial_disconnect` 가 `async` + 라이브 세션 소유/해제. 탐색 전용 `SerialPortLink::open` 제거 |
| `app/src-tauri/src/commands/settings.rs` | `set_virtual_mode` 가 `async` + 모드 전환 시 세션 끊기 + `connected = false` 무조건 |
| `app/src-tauri/src/commands/{ops,files,power}.rs` | 호출 지점 11곳 `build_service` → `live_service(...).await` (import 포함) |
| `app/src-tauri/src/polling.rs` | 두 폴링 싱크가 라이브 세션을 빌린다 + 모듈 문서 |
| `app/src-tauri/src/background.rs` | SSE 전원 싱크가 라이브 세션을 빌린다 |
| `docs/migration-status.md` | 요약 Phase 27 항목 + §4 시리얼 서비스 행 + §6 장치 카드/연결 섹션 행 + 이 절 |
| `docs/parity-checklist.md` | §2 연결 섹션 행 + §4-1 "남은 것" |

프런트엔드(`app/src/**`)는 **한 글자도 바뀌지 않았다.**

### 작업 지시 대비 범위 확인

- Phase 23/24 트래픽 탭 — `new_service` 가 그대로 꽂는다(serial 은 양쪽, comraw 는 실장치만).
  캡처 기본값도 손대지 않았다.
- Phase 25 G1/G2 — 공유 게이트와 `ping_time_source` 둘 다 그대로. 게이트는 **여전히**
  `AppState` 가 소유한다(재연결이 서비스를 새로 만들므로 게이트가 그것보다 오래 살아야 한다).
- Phase 26 TimeSyncBadge/스토어 — 무변경.
- 프로토콜 스택/게이트/탭/PING 페이로드 재설계, `thiserror`/`AppError`, ConnectionConverters,
  SNTP, ARM64, 키링, 골든 COM, §11 BLOCKED — 건드리지 않음.
- 커밋/푸시하지 않았다.

### 오케스트레이터 실측 검증 (2026-10-02 ~09:09 KST)

Claude 세션은 `cargo`/`pnpm` 권한 거부로 자체 실행 검증을 못 했고, 기대치만 적어 두었다.
오케스트레이터가 같은 워킹 트리에서 실측했다:

| 명령 | 결과 |
|---|---|
| `cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee` | **584** passed (Phase 26 기준 578 + **6**; `acc-xbee/tests/serial_session.rs` 신규 6건) |
| `cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings` | **clean** |
| `cd app && pnpm typecheck` | **PASS** |
| `cd app && pnpm lint` | **PASS** |
| `cd app && pnpm test` | **466** passed / 81 files (TS 무변경, Phase 26 기준선 유지) |

스팟체크: `rg 'build_service\(' app/src-tauri` → **0**; `live_service` / `SerialSession` 배선 확인.

### 이 호스트에서 여전히 PARTIAL 인 것

- **앱 크레이트는 이 호스트에서 컴파일되지 않는다**(`gio-sys`/`pkg-config`, §0 "게이트 실행").
  `state.rs`/`commands/*`/`polling.rs`/`background.rs` 배선은 **코드 리뷰 + `rg`** 로 확인했다 —
  `rg 'build_service\('` 가 0건, 호출 지점이 `live_service(...).await` 로 바뀌었고, 세션
  락 중첩/`.await` 건너 `std` 가드 문제는 리뷰상 없다. 컴파일·런타임 검증은 Windows
  빌드(§3 D1)에서 한다.
- **실제 장치 없음**. "두 번째 opener 가 실패하지 않는다" 는 Windows COM 배타성 쪽 이득은
  구조적으로만 주장하고, `serial_session.rs` 는 그 구조(열림 1회)만 고정한다. 실포트 왕복은
  현장 확인 항목이다.

### English summary

Closes the last piece Phase 25 explicitly deferred: `serial_connect` now **holds** the connection
instead of probing it. New `acc_xbee::session::SerialSession<L, C>` owns at most one connected
`SerialService` and does nothing else — `connect_with` disconnects before building (as C#'s
`ConnectAsync` calls `Disconnect()` first, so reconnecting to the same COM port never races its own
handle), `disconnect` drops it (closing the port), and a failed connect leaves the session empty
rather than silently reverting. `AppState::live_serial` is a `tokio::sync::Mutex` around it (an
async mutex because `SerialService`'s commands are `&mut self` *and* `async`; one physical port
makes the global serialisation a fact, not a policy), and `commands::device::live_service(…).await`
replaces `build_service` at all 20 call sites via a `Deref`/`DerefMut` borrow guard, so call-site
bodies are unchanged. Design A was chosen over "hold just the open link" because B still discards
the parser buffer, fragment sessions, pending correlations and the read `SH`/`SL` address at every
command boundary, and still re-runs `initialize` per command — C#'s singleton discards none of it.
Lock order is documented and verified by `rg`: `live_serial` is always outermost, no settings guard
crosses an `.await`, and no call site nests the (non-reentrant) session lock. Virtual mode still
never opens hardware but now keeps one `VirtualDeviceManager`, so a virtual file write survives to
the next read — closer to the C# singleton than the probe era was; commands issued before Connect
still work, because `live_service` materialises a virtual session lazily exactly where the old
virtual branch ignored the `connected` flag. Real mode fails with the unchanged
`"Not connected to a serial port"`. The frontend is untouched: the status DTO shape is identical,
and although `serial_connect`/`serial_disconnect`/`set_virtual_mode` became `async` (which forces
`serial_disconnect` to return `Result`), they only ever return `Ok`. Six new tests in
`acc-xbee/tests/serial_session.rs` pin the ownership semantics against a drop-counting link:
connect opens once, two operations reuse that one link, disconnect closes it and is idempotent, a
second connect releases the first handle *before* opening, and a failed connect still releases it.
**Not verified on this host:** `cargo` and `pnpm` were both permission-denied this session, so no
counts are claimed — the orchestrator measures them; and the full `tauri` app crate does not build
here, so the `state.rs`/`commands/*`/`polling.rs`/`background.rs` wiring is code-reviewed only.

---

## Phase 28 verification (`DeviceCard`/`DeviceHeader` 상태 색 + Play/Stop 라벨 패리티)

Phase 19 가 "호출부 색이 의도적으로 다르면 그대로 두고 갭만 기록" 원칙에 따라 **명시적으로
보류**한 세 가지 중복 — `DeviceCard.tsx` 의 `CARD_STATUS_COLOR`(Playing↔Ready 가 C# 과 서로
바뀐 Tailwind 맵), `DeviceHeader.tsx` 의 `MOTION_STATE_COLOR`(Paused 도 Playing 과 동일 취급),
`DeviceCard.tsx` 버튼 라벨의 `isPlaying = Playing || Paused` 판정(C# 은 Playing 만 "Stop") —
을 "제품 §11 결정이 아니라 C# 과 실제로 다른 값을 내는 버그" 로 재분류해 닫는다. 네 번째
("안 배선함")였던 `formatDuration` 분 패딩과 운영시간 비교 배지 헥스는 작업 지시대로 범위
밖에 남겼다.

### 구현 요약

1. **`DeviceCard.tsx`**: 로컬 `CARD_STATUS_COLOR` 맵을 삭제하고 `lib/color.ts::deviceCardStatusBrush(device.cardStatus)`
   를 좌측 악센트 바 / 상태 도트 / 진행률 채움 3곳에 인라인 `style={{ backgroundColor }}` 로
   적용했다 — Playing=`--conn-accent`(#60CDFF), Ready=`--conn-success`(#6CCB5F),
   Fault=`--conn-fault`(#FF99A4), else=`--conn-neutral`. Tailwind 동적 클래스(`bg-[...]`)는
   런타임 계산값을 JIT 가 정적으로 스캔할 수 없어 인라인 스타일을 선택했다(다른 호출부
   선례 없음 — Phase 19 가 호출부 배선을 보류했던 자리라 이번이 최초).
2. **Play/Stop 버튼 라벨**: `lib/status.ts::motionStateButtonLabel(device.motionState)` 를
   도입해 `buttonLabel === "Stop" ? "■ Stop" : "▶ Play"` 로 바꿨다 — Playing 만 "Stop", Paused
   는 "Play"(기존엔 Paused 도 Stop 이었다). Com/Relay/Play **표시 도트**의 `isPlaying`(모션
   활동 여부, Playing‖Paused)는 그대로 남기고 버튼 라벨 계산과 분리했다 — 주석으로 두
   값이 다른 바인딩임을 남겼다(작업 지시 §3의 "표시 도트와 라벨을 혼동하지 말라" 요구).
3. **`DeviceHeader.tsx`**: 로컬 `MOTION_STATE_COLOR` 맵을 삭제하고 `lib/color.ts::motionStateBrush(motionState)`
   를 모션 상태 필의 도트에 인라인 스타일로 적용했다 — Playing‖Paused=`--conn-accent`,
   else=`--conn-neutral`. Com/Relay/Play 표시 도트(`isPlaying`)는 대시보드와 동일하게
   건드리지 않았다(이 Converter 테이블 밖).
4. **Rust 는 전혀 건드리지 않았다** — 이 슬라이스는 TS/TSX 전용.

### 변경 파일 목록

| 파일 | 변경 |
|---|---|
| `app/src/routes/dashboard/DeviceCard.tsx` | `CARD_STATUS_COLOR` 삭제, `deviceCardStatusBrush`/`motionStateButtonLabel` 배선, 버튼 라벨을 `buttonLabel` 기반으로 교체, `isPlaying`/`buttonLabel` 분리 주석 |
| `app/src/routes/device-detail/DeviceHeader.tsx` | `MOTION_STATE_COLOR` 삭제, `motionStateBrush` 배선 |
| `app/src/routes/dashboard/DeviceCard.test.tsx` | 신규 3건 — Ready/Playing 색 비교(`--conn-success` ≠ `--conn-accent`), Fault 색(`--conn-fault`), Stopped/Paused→"▶ Play" · Playing→"■ Stop" |
| `app/src/routes/device-detail/DeviceHeader.test.tsx` | 신규 1건 — Playing/Paused→`--conn-accent`, Stopped→`--conn-neutral` |
| `docs/migration-status.md` | 요약 Phase 28 항목 + §5 값 변환기 행 + §6 대시보드/헤더 행 + Phase 19 verification "안 배선함" 갱신 + 이 절 |
| `docs/parity-checklist.md` | 대시보드 / 장치 헤더 상태 색 행 갱신 |

`lib/color.ts`/`lib/status.ts`/`app.css` 토큰은 **한 글자도 바뀌지 않았다** — Phase 19 가
이미 올바르게 포팅해 둔 헬퍼/토큰을 호출부에 연결하기만 했다.

### 작업 지시 대비 범위 확인

- `formatDuration`(분 패딩 없음) — 건드리지 않음, 여전히 범위 밖.
- 운영시간 비교 배지(`CompareDialog.tsx`/`DevicePane.tsx`) 헥스 — 건드리지 않음, 이미 C# 과
  일치하므로 재배선은 순수 리팩터일 뿐이라 범위 밖 유지.
- Play/Stop 커맨드 구현, §11 제품 결정, ARM64, 운영시간 뒤로가기, 키링, 골든 COM, 현장
  파일럿, XBee 전용 설정, `thiserror`/`AppError`, Phase 27 라이브 세션, SNTP/`TimeSyncBadge`,
  앱 크레이트 풀 컴파일 요구 — 전부 손대지 않았다.
- 커밋/푸시하지 않았다.

### ✅ 실행 검증 완료 (2026-10-02 ~09:23 KST, 오케스트레이터)

구현 Claude 세션에서는 `cargo`/`pnpm` 권한이 거부되어 "pending orchestrator"만 남겼고,
오케스트레이터가 아래 명령으로 확정했다. 초기 Vitest 실행에서 색상 테스트 2건이 실패했는데
원인은 구현이 아니라 테스트 셀렉터였다 — (1) `DeviceCard` 가 Ready→Playing `rerender` 후 같은
DOM 노드의 `style` 을 재읽어 Ready 색이 Playing 색으로 덮인 것처럼 보임 → 색 문자열을
rerender **전에** 캡처하도록 수정, (2) `DeviceHeader` 가 `getByText(...).previousSibling` 로
필 래퍼의 형제를 집었음 → 필 내부 `[aria-hidden]` 도트를 질의하도록 수정. 구현 TSX 는
그대로 두고 테스트만 보정했다.

| 명령 | 결과 |
|---|---|
| `cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee` | **584** PASS (Phase 27 과 동일 — Rust 미변경) |
| `cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings` | PASS |
| `cd app && pnpm typecheck` | PASS |
| `cd app && pnpm lint` | PASS |
| `cd app && pnpm test` | **470** PASS (81 files; Phase 27 466 + 신규 4) |

### 이 호스트에서 여전히 PARTIAL 인 것

- **앱 크레이트는 이 호스트에서 컴파일되지 않는다**(`gio-sys`/`pkg-config`) — 이 슬라이스는
  TS/TSX 전용이라 애초에 영향받지 않는다.
- **실제 장치/브라우저 렌더 없음** — 색 토큰이 화면에서 실제로 어떻게 보이는지는 Windows
  호스트 또는 CI 에서 확인 필요.
- **`formatDuration` 분 패딩** — Phase 19 "안 배선함" 잔여. **→ Phase 29 에서 닫음.**
- **운영시간 비교 배지 헥스** — Phase 19 "안 배선함" 잔여. **→ Phase 30 에서 날짜 행 하이라이트/
  텍스트 브러시(알파·색 값 갭)를 닫음; 칩 배경 자체는 Phase 33 에서 닫음(아래 "Phase 33
  verification" 참고).**

### English summary

Closes three of Phase 19's four explicitly-deferred `DeviceCard`/`DeviceHeader` mismatches,
reclassified from "intentional divergence" to "bug relative to C#": `CARD_STATUS_COLOR` had
Playing and Ready swapped relative to `DeviceCardStatusToBrushConverter`, `MOTION_STATE_COLOR`
treated Paused the same as Playing, and the Play/Stop button label used `Playing || Paused` where
`MotionStateToButtonLabelConverter` is Playing-only. Both components now call the Phase
19 helpers (`lib/color.ts::deviceCardStatusBrush`/`motionStateBrush`, `lib/status.ts::motionStateButtonLabel`)
via inline `style={{ backgroundColor: 'var(--conn-*)' }}` at the accent bar, status dot, progress
fill, and motion pill. The Com/Relay/Play activity dot keeps `isPlaying` (Playing‖Paused) since it
represents motion activity, not the button label — the two are deliberately kept separate, as C#
binds them to different converters. `formatDuration`'s minute padding (closed in Phase 29) and the
ops-compare badge hexes remain out of scope. Four new Vitest cases cover the color swap fix and the
Playing-only Stop rule. **Orchestrator verified 2026-10-02 ~09:23 KST:** cargo **584** / clippy
clean / typecheck+lint PASS / vitest **470** (after fixing two brittle test selectors; production
TSX unchanged).

## Phase 29 verification (`DeviceCard` 모션 시간 표시 → `timeSpanToShortString` 패리티)

Phase 19 가 "안 배선함"으로 명시적으로 남겨둔 네 건 중 마지막 — `DeviceCard.tsx` 의 로컬
`formatDuration`(분 패딩 없음, `"1:05"`) — 을 "제품 §11 결정이 아니라 C# 과 다른 값을 내는
버그" 로 재분류해 닫는다. 운영시간 비교 배지 헥스(`CompareDialog.tsx`/`DevicePane.tsx`)는
Phase 19/28 과 동일하게 이미 C# 과 일치하므로 범위 밖으로 남겨뒀다.

### 구현 요약

1. **`DeviceCard.tsx`**: 로컬 `formatDuration` 헬퍼(분을 패딩하지 않는 `${minutes}:${seconds.padStart(2,"0")}`)
   를 삭제하고, 모션 현재/총 시간 두 호출부를 `lib/format.ts::timeSpanToShortString` 로
   교체했다 — `TimeSpanToShortStringConverter` 와 동일한 `"{totalMinutes:D2}:{seconds:D2}"`
   포맷(`65_000`ms → `"01:05"`, `5_000`ms → `"00:05"`). 헬퍼는 이미 Phase 19 에서 올바르게
   포팅돼 있었다 — 호출부만 다시 연결했다.
2. **`lib/format.ts` 는 한 글자도 바뀌지 않았다** — 이미 올바른 헬퍼를 가져다 쓰기만 했다.
3. **Rust 는 전혀 건드리지 않았다** — 이 슬라이스는 TS/TSX 전용.

### 변경 파일 목록

| 파일 | 변경 |
|---|---|
| `app/src/routes/dashboard/DeviceCard.tsx` | 로컬 `formatDuration` 삭제, `timeSpanToShortString` import + 모션 현재/총 시간 2곳 교체 |
| `app/src/routes/dashboard/DeviceCard.test.tsx` | 신규 1건 — 기존 픽스처(`motionCurrentTimeMs: 5_000`/`motionTotalTimeMs: 65_000`)로 `"00:05"`/`"01:05"` 렌더 확인, 패딩 없는 `"1:05"` 부재 확인 |
| `docs/migration-status.md` | 요약 Phase 29 항목 + §5 값 변환기 행 + §6 대시보드 행 + Phase 19 "안 배선함"/Phase 28 PARTIAL 메모 갱신 + 이 절 |

### 작업 지시 대비 범위 확인

- 운영시간 비교 배지(`CompareDialog.tsx`/`DevicePane.tsx`) 헥스 — 건드리지 않음, 이미 C# 과
  일치하므로 범위 밖 유지.
- 카드 레이아웃 재설계, Play/Stop 커맨드 구현, Phase 28 상태 색/라벨 변경 — 전부 손대지 않음.
- ARM64, 운영시간 뒤로가기, 키링, 골든 COM, 현장 파일럿, XBee 전용 설정, `thiserror`/`AppError`,
  Phase 27 라이브 세션, SNTP/`TimeSyncBadge`, 앱 크레이트 풀 컴파일 요구 — 전부 손대지 않았다.
- 커밋/푸시하지 않았다.

### ✅ 실행 검증 완료 (2026-10-02 ~09:34 KST, 오케스트레이터)

구현 Claude 세션에서는 `pnpm` 권한이 거부되어 "pending orchestrator"만 남겼고, 오케스트레이터가
아래 명령으로 확정했다. 테스트 실패/셀렉터 보정은 없었고, 구현 TSX·테스트 모두 그대로 통과했다.

| 명령 | 결과 |
|---|---|
| `cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee` | **584** PASS (Phase 28 과 동일 — Rust 미변경) |
| `cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings` | PASS |
| `cd app && pnpm typecheck` | PASS |
| `cd app && pnpm lint` | PASS |
| `cd app && pnpm test` | **471** PASS (81 files; Phase 28 470 + 신규 1) |

### 이 호스트에서 여전히 PARTIAL 인 것

- **앱 크레이트는 이 호스트에서 컴파일되지 않는다**(`gio-sys`/`pkg-config`) — 이 슬라이스는
  TS/TSX 전용이라 애초에 영향받지 않는다.
- **실제 장치/브라우저 렌더 없음** — 패딩된 시간 표시가 화면에서 실제로 어떻게 보이는지는
  Windows 호스트 또는 CI 에서 확인 필요.
- **운영시간 비교 배지/행 하이라이트** — Phase 19 "안 배선함" 잔여. 상태 배지 헥스(`#4ade80`/
  `#fbbf24`/`#ef4444`)는 이미 C# 과 같지만, 날짜 행 `bg-[#fbbf24]/20`(알파 20%)은
  `OpsDiffHighlightConverter` 의 45/255(≈17.65%)와 어긋나고, `OpsDiffDayTextBrushConverter`
  텍스트 색도 아직 호출부에 안 꽂혀 있다 → 다음 슬라이스 후보. **→ Phase 30 에서 닫음**(아래
  "Phase 30 verification" 참고).

### English summary

Closes the last of Phase 19's four explicitly-deferred `DeviceCard`/`DeviceHeader` mismatches:
`formatDuration` didn't zero-pad minutes (`"1:05"`), while C#'s `TimeSpanToShortStringConverter`
pads both minutes and seconds (`"01:05"`). Deleted the local helper and pointed both motion
current/total time call sites at the already-correct `lib/format.ts::timeSpanToShortString`
(ported in Phase 19, never touched here). Added one Vitest case asserting the existing fixture
times (`5_000`ms / `65_000`ms) render as `"00:05"`/`"01:05"` and that the unpadded `"1:05"` no
longer appears. Ops-compare badge hexes remain out of scope for this slice. **Orchestrator
verified 2026-10-02 ~09:34 KST:** cargo **584** / clippy clean / typecheck+lint PASS / vitest
**471** (no test-selector fixes needed).

## Phase 30 verification (`OpsDiffHighlight`/`OpsDiffDayTextBrush` 패리티 — CompareDialog/DevicePane)

Phase 19 가 운영시간 비교 UI 호출부를 "이미 C# 과 같은 헥스라 재배선이 순수 리팩터"라고 보류한
판단은 **상태 칩**에는 맞았지만, **날짜 행 하이라이트**에는 틀렸다 — `bg-[#fbbf24]/20` 은
알파 20%인데 `OpsDiffHighlightConverter` 는 `FromArgb(45, 251, 191, 36)`(45/255 ≈ 17.65%)다.
`OpsDiffDayTextBrushConverter` 는 애초에 호출부에 꽂혀 있지도 않았다. 둘 다 실제 값 불일치이므로
제품 §11 결정이 아니라 패리티 교정으로 닫는다.

### 구현 요약

1. **`CompareDialog.tsx`**: 날짜 행 `className` 의 `day.isDiff && "bg-[#fbbf24]/20"` 삼항을
   제거하고 `style={{ backgroundColor: opsDiffHighlight(day.isDiff) }}` 로 교체 —
   `OpsDiffHighlightConverter` 와 동일한 `var(--ops-diff-highlight)`(45/255 ≈ 17.65% 알파) /
   `transparent`. 서버·장치 값 셀(`<span>` 2곳) 에 `style={{ color: opsDiffDayTextBrush(day.isDiff) }}`
   를 추가 — `OpsDiffDayTextBrushConverter` 와 동일하게 diff 일 때 `var(--ops-diff)` 앰버, 아니면
   `var(--ops-diff-muted)`. diff-필드 열(`DIFF_FIELD_LABEL_KEY` 매핑)은 XAML 이 `DiffTextBrush` 를
   바인딩하지 않는 열이라 손대지 않았다(계속 muted-foreground).
2. **`DevicePane.tsx`**: 같은 패턴으로 날짜 행의 `bg-[#fbbf24]/20` 을
   `style={{ backgroundColor: opsDiffHighlight(day.isDiff) }}` 로 교체했다. 텍스트 색은 **건드리지
   않았다** — `OperatingHoursSyncPage.xaml` 은 그 행에 `DiffHighlight` 배경만 바인딩하고
   `DiffTextBrush` 는 바인딩하지 않으므로, 존재하지 않는 XAML 바인딩을 지어내지 않았다.
3. **`STATUS_CLASS`(CompareDialog)/`BADGE_CLASS`(DevicePane) 칩 색은 그대로 남겨뒀다** — C# 은
   그 칩을 불투명 `Background` 브러시로 그리고, 현재 Tailwind 구현은 `/20` 투명 배경 + 어두운
   텍스트로 각색한 것이다. 색의 **색상(hue)** 자체는 match/diff/err 모두 C# 과 일치하므로(이미
   Phase 19 가 확인), 칩을 완전 불투명 배지로 재디자인하는 건 이번 슬라이스가 요구하는
   패리티 교정 범위를 넘는 시각적 리디자인이라 보류했다. idle 배지는 이미 muted 토큰을 쓴다.
   **→ "채우기 모델이 다르다"는 이 보류 자체가 진짜 패리티 갭이었음을 Phase 33 에서 확인하고
   닫았다** — 아래 "Phase 33 verification" 참고.
4. **`lib/color.ts`/`app.css` 는 한 글자도 바뀌지 않았다** — 두 헬퍼와 토큰 모두 Phase 19 에서
   이미 올바르게 포팅돼 있었다. 이번 슬라이스는 호출부 배선뿐이다.
5. **Rust 는 전혀 건드리지 않았다** — TS/TSX 전용 슬라이스.

### 변경 파일 목록

| 파일 | 변경 |
|---|---|
| `app/src/routes/operating-hours/CompareDialog.tsx` | `opsDiffHighlight`/`opsDiffDayTextBrush` import, 날짜 행 배경을 `bg-[#fbbf24]/20` 에서 인라인 `style` 로, 서버/장치 값 셀에 `opsDiffDayTextBrush` 텍스트 색 추가 |
| `app/src/routes/operating-hours/CompareDialog.test.tsx` | 기존 diff-확장 테스트에 배경(`var(--ops-diff-highlight)`)/텍스트(`var(--ops-diff)`) 어서션 + `bg-[#fbbf24]/20` 부재 어서션 추가, 기존 match-행 테스트에 비-diff 어서션(`transparent`/`var(--ops-diff-muted)`) 추가 |
| `app/src/routes/operating-hours/DevicePane.tsx` | `opsDiffHighlight` import, 날짜 행 배경을 `bg-[#fbbf24]/20` 에서 인라인 `style` 로 교체 |
| `app/src/routes/operating-hours/DevicePane.test.tsx` | 신규 파일 — diff 행 배경이 `var(--ops-diff-highlight)` 이고 `bg-[#fbbf24]/20` 이 없음을 확인하는 테스트 + 비-diff 행이 `transparent` 임을 확인하는 테스트 |
| `docs/migration-status.md` | 요약 Phase 30 항목 + §5 값 변환기 행 + §6 "운영시간 — 장치 패널"/"비교 다이얼로그" 행 + Phase 28/29 verification 의 PARTIAL 메모 갱신 + 이 절 |

### 작업 지시 대비 범위 확인

- `STATUS_CLASS`/`BADGE_CLASS` 칩 배경/텍스트 — 건드리지 않음(의도적, 위 "구현 요약" §3 참고).
- `DevicePane.tsx` 날짜 라벨/값 셀에 `DiffTextBrush` 류 텍스트 색 — 추가하지 않음, XAML 에
  해당 바인딩이 없음.
- 운영시간 뒤로가기, 키링, 골든 COM, 현장 파일럿, XBee 전용 설정, `thiserror`/`AppError`,
  Phase 27 라이브 세션, SNTP/`TimeSyncBadge`, `DeviceCard` 시간/상태 색(Phase 28/29), 앱
  크레이트 풀 컴파일 요구, autosync 카운트다운 배지 확장 — 전부 손대지 않았다.
- 커밋/푸시하지 않았다.

### ✅ 실행 검증 완료 (2026-10-02 ~09:43 KST, 오케스트레이터)

구현 Claude 세션에서는 `pnpm` 권한이 거부되어 pending 만 남겼고, 오케스트레이터가 아래 명령으로
확정했다:

```bash
cd app && pnpm typecheck && pnpm lint && pnpm test
cd app/src-tauri && cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee
cd app/src-tauri && cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings
```

| 명령 | 상태 |
|---|---|
| `cd app && pnpm typecheck` | **PASS** |
| `cd app && pnpm lint` | **PASS** |
| `cd app && pnpm test` | **PASS** — vitest **473** / **82** files (Phase 29 471 + DevicePane 신규 2; CompareDialog 기존 2건에 어서션 추가) |
| `cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee` | **584** passed (Rust 미변경; ignored 3 doc-tests) |
| `cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings` | **PASS** |

### 이 호스트에서 여전히 PARTIAL 인 것

- **앱 크레이트는 이 호스트에서 컴파일되지 않는다**(`gio-sys`/`pkg-config`) — 이 슬라이스는
  TS/TSX 전용이라 애초에 영향받지 않는다.
- **실제 장치/브라우저 렌더 없음** — 하이라이트 알파/텍스트 색이 화면에서 실제로 어떻게
  보이는지는 Windows 호스트 또는 CI 에서 확인 필요.
- **`pnpm` 실행 검증** — Claude 세션에서는 막혔지만 오케스트레이터가 위 표대로 확정했다.

### English summary

Closes Phase 19's remaining ops-compare deferral — not a pure refactor after all. The status
chip hexes (`#4ade80`/`#fbbf24`/`#ef4444`) really do match C#, but the diff-day row highlight
was wired to Tailwind `bg-[#fbbf24]/20` (20% alpha) instead of `OpsDiffHighlightConverter`'s
`FromArgb(45, 251, 191, 36)` (45/255 ≈ 17.65%), and `OpsDiffDayTextBrushConverter` was never
wired to a call site at all. Replaced the Tailwind class with
`style={{ backgroundColor: opsDiffHighlight(day.isDiff) }}` in both `CompareDialog.tsx` and
`DevicePane.tsx`, and wired `opsDiffDayTextBrush` onto `CompareDialog.tsx`'s server/device value
cells (the columns XAML binds `DiffTextBrush` to). `DevicePane.tsx`'s day labels/values were left
alone — `OperatingHoursSyncPage.xaml` only binds `DiffHighlight` on that row's background, not
`DiffTextBrush`. Left the `STATUS_CLASS`/`BADGE_CLASS` chip styling alone: C# draws those as
opaque `Background` brushes while the Tailwind chips are a `/20`-alpha adaptation with matching
hues — redesigning them into solid badges would be a visual redesign beyond this slice's parity
scope. **→ that deferral turned out to be a real fill-model gap too, closed in Phase 33.**
Added one new `DevicePane.test.tsx` (2 cases) and extended two existing `CompareDialog.test.tsx`
cases with highlight/text-brush assertions plus a `bg-[#fbbf24]/20`-absence check. Rust untouched.
**Orchestrator verified 2026-10-02 ~09:43 KST:** cargo **584** / clippy clean / typecheck+lint PASS / vitest
**473** (82 files; no test-selector fixes needed).

## Phase 31 verification (`BoolToColorBrush`/`MotorErrorBrush`/`PowerStatusToBrush`/`PowerStatusToDangerBrush`/`BoolToRelayLockBrush` 패리티 — `DeviceHeader`/`MotorGrid`/`PowerTab`/`DeviceCard`)

Phase 19 가 포팅한 `lib/color.ts` 헬퍼 중 네 개가 장치 상세/대시보드의 여러 호출부에 아직
안 꽂혀 있었다 — `bg-green-500`/`bg-red-500`/`text-emerald-*` 리터럴이 C# 헥스(`#4CC980`/
`#808080`/`#DC3545`/`#6CCB5F`/`#F87171`)와 다르게 남아 있었다. 호출부 배선만 하는 패리티
교정이고, Rust 는 전혀 건드리지 않았다.

### 구현 요약

1. **`DeviceHeader.tsx`**: 좌측 악센트 바(`IsConnected` 바인딩)와 Com 도트를
   `boolToColorBrush(isConnected)` 인라인 `style` 로 교체 — 연결 `var(--conn-connected)`
   (`#4CC980`), 미연결 `var(--conn-disconnected)`(`#808080`, 기존엔 보더 토큰이었다). Relay
   도트는 `powerStatusDangerBrush(powerStatus)` 로 — `DeviceDetailPage.xaml:160` 이 실제로
   `PowerStatusToDangerBrushConverter` 에 바인딩하기 때문이다(아래 "작업 지시 대비 범위 확인"
   참고). Play 도트는 그대로 뒀다(아래 "안 건드린 것"). `IndicatorRow` 는 `color?: string` 을
   받으면 인라인 `style`, 없으면 기존 `active`+Tailwind 분기를 그대로 쓰도록 확장해 Play 의
   렌더 결과를 바이트 단위로 안 건드렸다.
2. **`DeviceCard.tsx`**: 같은 패턴으로 Com 도트는 `boolToColorBrush`, Relay 도트는
   `powerStatusBrush`(`DashboardPage.xaml:159` 가 바인딩하는 `PowerStatusToBrush` 그대로) —
   `DeviceHeader.tsx` 의 Relay 와는 **다른 변환기**다(아래 참고). Play 도트는 안 건드렸다.
3. **`MotorGrid.tsx`**: 모터 타일의 좌측 3px 에러 스트라이프와 "Error" 배지 배경을
   `motorErrorBrush(isError)` 로 — error=`var(--conn-motor-error)`(`#DC3545`), else=
   `transparent`(카드 배경과 같은 색이라 시각적으로는 기존 보더 톤과 거의 구분 안 된다,
   `DeviceDetailPage.xaml:407`/`434` 가 둘 다 `MotorErrorBrushConverter` 에 바인딩). "OK"
   배지는 손대지 않았다 — XAML 이 그 배지엔 `SystemFillColorSuccessBackgroundBrush`(정적
   테마)를 쓰지 `MotorErrorBrushConverter` 를 쓰지 않는다(`DeviceDetailPage.xaml:439`).
4. **`PowerTab.tsx`**: 히어로 LED(Ellipse)와 큰 ON/OFF 텍스트를
   `powerStatusDangerBrush(powerStatus)` 로(`DeviceDetailPage.xaml:533`/`546`), 보조
   "상태" 셀 텍스트를 `powerStatusBrush(powerStatus)` 로(`:572`, 다른 변환기) 바꿨다. 상단
   "● 제어 활성화" 배지 텍스트(`:511`)와 안전 아이콘 박스의 `BorderBrush`(`:646`)를
   `boolToRelayLockBrush(isRelayUnlocked)` 로 — 아이콘 자체의 Foreground 와 그 옆 큰 라벨
   ("잠금 해제됨"/"안전 잠금") 텍스트는 손대지 않았다, XAML 이 그 둘엔 정적 `RelayControl*
   TextBrush` 테마 리소스를 쓰지 변환기를 쓰지 않는다(`:661`/`:663`). 이제 안 쓰이는 로컬
   `relayOn`(`isRelayOn(device)`) 파생값과 그 import 를 지웠다 — 세 호출부 모두 `powerStatus`
   문자열을 직접 헬퍼에 넘기는 쪽이 XAML 바인딩과 1:1 이다.
5. **`lib/color.ts`/`app.css` 는 한 글자도 바뀌지 않았다** — 다섯 헬퍼와 토큰 모두 Phase 19 에서
   이미 올바르게 포팅돼 있었다. 이번 슬라이스는 호출부 배선뿐이다.
6. **Rust 는 전혀 건드리지 않았다** — TS/TSX 전용 슬라이스.

### 작업 지시 표와 실제 XAML 이 갈린 지점

작업 지시서의 두 표(요약 표 + "구현 가이드")는 "DeviceCard Relay 도트"와 "DeviceHeader Relay
도트"가 둘 다 `PowerStatusToBrushConverter`(`powerStatusBrush`)에 바인딩한다고 가정했다.
실제 XAML 을 읽어보면 그렇지 않다:

- `DashboardPage.xaml:159` (DeviceCard 의 Relay 도트) → `PowerStatusToBrush` 키 →
  `PowerStatusToBrushConverter`. 작업 지시대로.
- `DeviceDetailPage.xaml:160` (DeviceHeader 의 Com/Relay/Play 패널 안 Relay 도트) →
  `PowerStatusToDangerBrushConverter`. 작업 지시 가정과 다르다.

헤더의 압축 표시(Com/Relay/Play 세 도트)는 "릴레이가 ON = 전원이 살아있다"는 위험 신호를
전달하는 자리라 Danger(빨강 계열, `#F87171`) 가 맞고, 대시보드 카드의 Relay 도트는 "정상
작동 중" 신호라 success 초록이 맞다 — 같은 라벨("Relay")이어도 두 화면에서 바인딩된 변환기
자체가 다르다. 이 슬라이스의 목표가 "C# 과 헥스를 맞춘다"이므로, 작업 지시 표의 가정보다
실제 XAML 바인딩(`DeviceDetailPage.xaml:160`)을 따라 `DeviceHeader.tsx` 의 Relay 도트에
`powerStatusDangerBrush` 를 꽂았다. 작업 지시서를 쓴 쪽이 두 화면의 Relay 도트를 동일 패턴으로
오해했을 가능성이 높다 — 오케스트레이터가 재확인해주면 좋겠다.

### 안 건드린 것 (의도적)

- **Com/Relay/Play 패널의 Play 도트** (`DeviceHeader.tsx`/`DeviceCard.tsx` 둘 다) — 실제로는
  `MotionStateToBrushConverter` 에 바인딩돼 있다(`DeviceDetailPage.xaml:168`,
  `DashboardPage.xaml:169`, 둘 다 XAML 로 확인). 하지만 이번 Phase 제목이 명시한 네 변환기
  (`BoolToColorBrush`/`MotorErrorBrush`/`PowerStatusToBrush`/`PowerStatusToDangerBrush`/
  `BoolToRelayLockBrush`)에 `MotionStateToBrush` 는 없다 — 작업 지시 표에도 Play 행이 없다.
  실제 패리티 갭(둘 다 여전히 `bg-green-500`/보더 토큰)이지만, 범위를 벗어나는 변환기라
  건드리지 않고 다음 슬라이스 후보로 남긴다. **→ Phase 32 에서 닫음** — 아래 "Phase 32
  verification" 참고.
- **MotorGrid "OK" 배지**, **PowerTab 아이콘 Foreground**, **PowerTab 큰 "잠금 해제됨"/
  "안전 잠금" 라벨 텍스트**, **PowerTab 에러 상태 박스 아이콘**(`HasDeviceError` 바인딩, 네
  변환기 중 어느 것도 아니다) — 전부 XAML 이 정적 테마 리소스를 쓰는 자리라 변환기 바인딩을
  지어내지 않았다.
- **PowerTab 레이아웃/SlideToUnlock/자동 재잠금/Play·Stop 커맨드** — 전혀 손대지 않았다(§10-4
  안전 기능 회귀 금지).
- 운영시간, 키링, 골든 COM, 현장 파일럿, XBee 전용 설정, `thiserror`/`AppError`, Phase 27
  라이브 세션, SNTP/`TimeSyncBadge`, ops `STATUS_CLASS`/`BADGE_CLASS` 칩, 앱 크레이트 풀
  컴파일 요구, autosync 카운트다운 배지 확장 — 전부 손대지 않았다.
- 커밋/푸시하지 않았다.

### 변경 파일 목록

| 파일 | 변경 |
|---|---|
| `app/src/routes/device-detail/DeviceHeader.tsx` | `boolToColorBrush`/`powerStatusDangerBrush` import, 좌측 악센트 바를 인라인 `style` 로, `IndicatorRow` 에 `color?: string` 분기 추가, Com/Relay 도트가 헬퍼를 쓰도록 교체 |
| `app/src/routes/device-detail/DeviceHeader.test.tsx` | 악센트 바/Com 도트가 `--conn-connected`/`--conn-disconnected` 인지, Relay 도트가 `--conn-danger`/`--conn-neutral` 인지, `bg-green-500` 가 없는지 어서션 추가 |
| `app/src/routes/dashboard/DeviceCard.tsx` | `boolToColorBrush`/`powerStatusBrush` import, `IndicatorRow` 에 `color?: string` 분기 추가, Com/Relay 도트가 헬퍼를 쓰도록 교체 |
| `app/src/routes/dashboard/DeviceCard.test.tsx` | Com 도트가 `--conn-connected`/`--conn-disconnected`, Relay 도트가 `--conn-success`/`--conn-neutral` 인지, `bg-green-500` 가 없는지 어서션 추가 |
| `app/src/routes/device-detail/MotorGrid.tsx` | `motorErrorBrush` import, 에러 스트라이프와 "Error" 배지 배경을 인라인 `style` 로 교체("OK" 배지는 안 건드림) |
| `app/src/routes/device-detail/MotorGrid.test.tsx` | 에러 스트라이프/배지가 `--conn-motor-error`/`transparent` 인지, `bg-red-500` 가 없는지 어서션 추가 |
| `app/src/routes/device-detail/PowerTab/PowerTab.tsx` | `boolToRelayLockBrush`/`powerStatusBrush`/`powerStatusDangerBrush` import, 히어로 LED/큰 텍스트/보조 상태 셀/상단 배지 텍스트/아이콘 박스 보더를 인라인 `style` 로 교체, 이제 안 쓰이는 `isRelayOn`/`relayOn` 제거 |
| `app/src/routes/device-detail/PowerTab/PowerTab.test.tsx` | 히어로 LED/텍스트가 `--conn-danger`/`--conn-neutral`, 보조 셀이 `--conn-success`/`--conn-neutral`, 상단 배지가 `--conn-success` 인지 어서션 3건 추가(기존 안전 잠금 회귀 테스트는 그대로) |
| `docs/migration-status.md` | 요약 Phase 31 항목 + §5 값 변환기 행 + §6 4개 행(대시보드 카드/헤더/모터 그리드/전원 릴레이) + 이 절 |
| `docs/parity-checklist.md` | 위 4개 행의 비고에 Phase 31 배선 메모 추가 |

### 작업 지시 대비 범위 확인

- DeviceHeader Relay 도트는 작업 지시 표의 `powerStatusBrush` 가정 대신 실제 XAML 바인딩인
  `powerStatusDangerBrush` 를 따랐다 — 위 "작업 지시 표와 실제 XAML 이 갈린 지점" 참고,
  오케스트레이터 확인 요청.
- Play 도트(`MotionStateToBrush`, **Phase 32 에서 닫음**), MotorGrid "OK" 배지, PowerTab
  아이콘/큰 라벨 텍스트 — 변환기 바인딩이 없거나 범위 밖이라 건드리지 않음(위 "안 건드린 것"
  참고).
- PowerTab 레이아웃, SlideToUnlock, 자동 재잠금, Play/Stop 커맨드, §11 제품 결정 — 전혀
  손대지 않았다.
- 커밋/푸시하지 않았다.

### ✅ 실행 검증 완료 (2026-10-02 ~10:02 KST, 오케스트레이터)

구현 Claude 세션에서는 `pnpm`/`cargo` 권한이 거부되어 projected 수치만 남겼고, 오케스트레이터가
아래 명령으로 확정했다. MotorGrid 비에러 스트라이프의 `toHaveStyle({ backgroundColor:
"transparent" })` 1건만 jsdom 미매칭으로 실패해, Phase 30 CompareDialog/DevicePane 과 같이
`.style.backgroundColor` 직접 비교로 **테스트만** 최소 보정했다(구현 TSX 불변).

```bash
cd app && pnpm typecheck && pnpm lint && pnpm test
cd app/src-tauri && cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee
cd app/src-tauri && cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings
```

| 명령 | 상태 |
|---|---|
| `cd app && pnpm typecheck` | **PASS** |
| `cd app && pnpm lint` | **PASS** |
| `cd app && pnpm test` | **PASS** — vitest **481** / **82** files (Phase 30 473 + DeviceHeader/DeviceCard/MotorGrid/PowerTab 어서션; 구현 세션 예상 +7과 일치, MotorGrid 셀렉터/`transparent` 어서션 보정 후 전부 통과) |
| `cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee` | **584** passed (Rust 미변경; ignored 3 doc-tests) |
| `cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings` | **PASS** |

### 오케스트레이터 수락 — DeviceHeader Relay → `powerStatusDangerBrush`

작업 지시 표는 DeviceHeader Relay 도트도 `powerStatusBrush` 라고 가정했으나, 실제
`DeviceDetailPage.xaml:160` 은 `PowerStatusToDangerBrushConverter` 에 바인딩한다. Claude 구현이
XAML 을 우선해 `powerStatusDangerBrush` 를 쓴 것은 C# 헥스(`#F87171` / neutral)와 일치하므로
**수락**한다. DeviceCard Relay(`DashboardPage.xaml:159` → `PowerStatusToBrush`)와는 의도적으로
다른 변환기다.

### 이 호스트에서 여전히 PARTIAL 인 것

- **앱 크레이트는 이 호스트에서 컴파일되지 않는다**(`gio-sys`/`pkg-config`) — 이 슬라이스는
  TS/TSX 전용이라 애초에 영향받지 않는다.
- **실제 장치/브라우저 렌더 없음** — 연결/모터에러/전원/릴레이잠금 색이 화면에서 실제로 어떻게
  보이는지는 Windows 호스트 또는 CI 에서 확인 필요.
- ~~**Play 도트(`MotionStateToBrush`)**~~ — Phase 31 "안 건드린 것" 잔여. **→ Phase 32 에서
  닫음**, 아래 "Phase 32 verification" 참고.

### English summary

Four Phase 19 brush helpers (`boolToColorBrush`, `motorErrorBrush`, `powerStatusBrush`,
`powerStatusDangerBrush`, `boolToRelayLockBrush`) were still unwired at several device-detail/
dashboard call sites, left on Tailwind `bg-green-500`/`bg-red-500`/`text-emerald-*` instead of
the C# hexes. Wired `DeviceHeader.tsx`'s left accent bar + Com dot to `boolToColorBrush`, its
Relay dot to `powerStatusDangerBrush` (not `powerStatusBrush` as the work order's table assumed —
`DeviceDetailPage.xaml:160` actually binds `PowerStatusToDangerBrushConverter` there, unlike
`DashboardPage.xaml:159`'s `PowerStatusToBrush` for `DeviceCard.tsx`'s Relay dot). **Orchestrator
accepts this XAML-correct choice** — hexes match C#. Wired `DeviceCard.tsx`'s Com/Relay dots the
same way. Wired `MotorGrid.tsx`'s error stripe and "Error" badge background to `motorErrorBrush`
(left the "OK" badge alone — static theme brush). Wired `PowerTab.tsx`'s hero LED/large status
text to `powerStatusDangerBrush`, its secondary status cell to `powerStatusBrush`, and its unlocked
badge text + safety-icon border to `boolToRelayLockBrush`; removed the now-unused
`isRelayOn`/`relayOn` derivation. Left the Play dots (bound to `MotionStateToBrushConverter`)
untouched as the next slice — **closed in Phase 32** (see below). Rust untouched. **Orchestrator verified 2026-10-02 ~10:02 KST:**
cargo **584** / clippy clean / typecheck+lint PASS / vitest **481** (82 files). One trivial
MotorGrid test fix: jsdom `toHaveStyle` does not match the keyword `transparent`, so the
assertion was switched to `.style.backgroundColor` (same pattern as Phase 30 ops tests);
implementation TSX unchanged.

## Phase 32 verification (Play 인디케이터 도트 패리티 — `MotionStateToBrush` on `DeviceCard`/`DeviceHeader`)

Phase 31 이 범위(네 변환기) 밖으로 명시적으로 남긴 Com/Relay/Play 패널의 **Play 도트**를 닫았다 —
XAML 은 `DashboardPage.xaml:169`/`DeviceDetailPage.xaml:168` 둘 다 Play `Ellipse.Fill` 을
`MotionStateToBrushConverter`/`MotionStateToBrush` 에 바인딩하는데, 로컬 구현은 여전히
`active={isPlaying}` → Tailwind `bg-green-500`/`bg-[hsl(var(--border))]` 였다. 호출부 배선만
하는 패리티 교정이고, Rust 는 전혀 건드리지 않았다.

### 구현 요약

1. **`DeviceCard.tsx`**: `lib/color.ts::motionStateBrush` 를 import 해 Play `IndicatorRow` 를
   `active={isPlaying}` 대신 `color={motionStateBrush(device.motionState)}` 로 바꿨다 —
   Playing‖Paused=`var(--conn-accent)`(`#60CDFF`), else=`var(--conn-neutral)`. 이제 Play 행에서만
   쓰이던 로컬 `isPlaying` 불리언을 지웠다(Play/Stop 버튼 라벨은 `motionStateButtonLabel` 이라
   무관, 안 건드림). Com/Relay 도트는 Phase 31 이 남긴 `boolToColorBrush`/`powerStatusBrush`
   그대로 유지.
2. **`DeviceHeader.tsx`**: 이미 모션 필 도트에 쓰던 `motionColor`(=
   `motionStateBrush(motionState)`) 를 그대로 재사용해 Play `IndicatorRow` 에
   `color={motionColor}` 로 넘겼다 — 새 호출이 아니라 기존 변수 재사용이라 가장 작은 diff다.
   필 도트의 `motionColor` 와이어링은 건드리지 않았다(작업 지시 요구사항). 마찬가지로 Play
   행에서만 쓰이던 로컬 `isPlaying` 을 지웠다. Com/Relay 도트는 Phase 31 이 남긴
   `boolToColorBrush`/`powerStatusDangerBrush` 그대로 유지.
3. **`IndicatorRow`**: 두 파일 모두 Phase 31 이 추가한 `color?: string` 분기를 그대로 썼다 —
   컴포넌트 자체는 재설계하지 않았다. `active` prop 은 시그니처에 남아 있지만(함수 바디에서
   여전히 참조돼 `noUnusedParameters` 위반 아님) 이제 두 파일 어느 호출부도 안 넘긴다 —
   죽은 코드가 아니라 Com/Relay 때처럼 "사전에 존재하던, 요청 범위 밖인" 분기라 지우지 않았다.
4. **`lib/color.ts` 는 한 글자도 바뀌지 않았다** — `motionStateBrush` 는 Phase 19 에서 이미
   올바르게 포팅됐고 Phase 28 이 모션 필/버튼 라벨에 먼저 썼다. 이번 슬라이스는 호출부
   배선뿐이다.
5. **Rust 는 전혀 건드리지 않았다** — TS/TSX 전용 슬라이스.

### 테스트

- `DeviceCard.test.tsx`: Playing/Paused/Stopped 세 상태로 리렌더해 Play 도트가
  `var(--conn-accent)`(Playing, Paused) / `var(--conn-neutral)`(Stopped) 인지, `className` 에
  `bg-green-500` 이 없는지 어서션 추가(Phase 31 Com/Relay 테스트와 같은 패턴).
- `DeviceHeader.test.tsx`: 동일 패턴, Play 도트가 `var(--conn-accent)`/`var(--conn-neutral)` 인지
  및 `bg-green-500` 부재를 어서션.
- Phase 28/31 의 기존 어서션(상태 색, Com/Relay 브러시, 버튼 라벨, duration 패딩)은 안 건드렸다.

### 안 건드린 것 (의도적)

- **Play/Stop 커맨드** — `DashboardPage.xaml.cs.PlayStopButton_Click` 과 마찬가지로 여전히
  TODO/§11 제품 BLOCKED, 버튼 `onClick` 핸들러는 손대지 않았다.
- **Phase 28 모션 필/필 도트, 상태 색, 버튼 라벨** — 이미 배선돼 있어 재배선하지 않았다.
- **IndicatorRow 컴포넌트 설계** — Phase 31 이 추가한 `color?: string` 분기 그대로, `active` 분기
  제거 등 추가 리팩터 없음.
- 운영시간, 키링, 골든 COM, 현장 파일럿, XBee 전용 설정, `thiserror`/`AppError`, Phase 27 라이브
  세션, SNTP/`TimeSyncBadge`, ops 칩 재설계, 앱 크레이트 풀 컴파일 요구, autosync 배지 확장,
  ARM64, operating-hours 뒤로가기 — 전부 손대지 않았다.
- 커밋/푸시하지 않았다.

### 변경 파일 목록

| 파일 | 변경 |
|---|---|
| `app/src/routes/dashboard/DeviceCard.tsx` | `motionStateBrush` import, Play `IndicatorRow` 를 `color={motionStateBrush(device.motionState)}` 로, 이제 안 쓰이는 `isPlaying` 제거 |
| `app/src/routes/dashboard/DeviceCard.test.tsx` | Play 도트가 `--conn-accent`(Playing/Paused)/`--conn-neutral`(Stopped) 인지, `bg-green-500` 부재 어서션 추가 |
| `app/src/routes/device-detail/DeviceHeader.tsx` | Play `IndicatorRow` 를 `color={motionColor}` 로(기존 `motionStateBrush` 호출 재사용), 이제 안 쓰이는 `isPlaying` 제거 |
| `app/src/routes/device-detail/DeviceHeader.test.tsx` | Play 도트가 `--conn-accent`(Playing/Paused)/`--conn-neutral`(Stopped) 인지, `bg-green-500` 부재 어서션 추가 |
| `docs/migration-status.md` | 요약 Phase 32 항목 + §5 값 변환기 행 + §6 2개 행(대시보드 카드/헤더) + Phase 31 "안 건드린 것"/PARTIAL/영문 요약의 Play 도트 잔여 메모 갱신 + 이 절 |
| `docs/parity-checklist.md` | Play 도트 관련 행의 비고에 Phase 32 배선 메모 추가 |

### ✅ 실행 검증 완료 (2026-10-02 ~10:12 KST, 오케스트레이터)

구현 Claude 세션에서는 `pnpm`/`cargo` 권한이 거부되어 projected 수치만 남겼고, 오케스트레이터가
아래 명령으로 확정했다. Play 도트 배선(`motionStateBrush`/`motionColor`)과 테스트 어서션
(`--conn-accent`/`--conn-neutral`, `bg-green-500` 부재)은 spot-check 로 실제임을 확인했고,
추가 테스트 보정은 필요 없었다.

```bash
cd app && pnpm typecheck && pnpm lint && pnpm test
cd app/src-tauri && cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee
cd app/src-tauri && cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings
```

| 명령 | 상태 |
|---|---|
| `cd app && pnpm typecheck` | **PASS** |
| `cd app && pnpm lint` | **PASS** |
| `cd app && pnpm test` | **PASS** — vitest **483** / **82** files (Phase 31 481 + DeviceCard/DeviceHeader Play 도트 2건; projected 와 일치) |
| `cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee` | **584** passed (Rust 미변경; ignored 3 doc-tests) |
| `cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings` | **PASS** |

### 이 호스트에서 여전히 PARTIAL 인 것

- **앱 크레이트는 이 호스트에서 컴파일되지 않는다**(`gio-sys`/`pkg-config`) — 이 슬라이스는
  TS/TSX 전용이라 애초에 영향받지 않는다.
- **실제 장치/브라우저 렌더 없음** — Play 도트 색이 화면에서 실제로 어떻게 보이는지는 Windows
  호스트 또는 CI 에서 확인 필요.
- **Play/Stop 커맨드 구현** — 여전히 TODO/§11 제품 BLOCKED, 이번 슬라이스 범위 밖.

### English summary

Phase 31 explicitly left the Com/Relay/Play panel's **Play indicator dots** out of scope (its four
converters didn't include `MotionStateToBrush`). Closed that gap: `DeviceCard.tsx`'s Play dot now
uses `motionStateBrush(device.motionState)` instead of `active={isPlaying}` → Tailwind
`bg-green-500`/border token; `DeviceHeader.tsx`'s Play dot reuses the `motionColor` variable
already computed for the motion-state pill (no new call site, smallest diff). Removed the now-dead
`isPlaying` local from both files; the Play/Stop button label (`motionStateButtonLabel`) and the
Phase 28 motion pill wiring were untouched. `lib/color.ts` unchanged — `motionStateBrush` was
already correctly ported in Phase 19. Rust untouched. Added Vitest assertions on both components:
`var(--conn-accent)` for Playing/Paused, `var(--conn-neutral)` for Stopped, and absence of
`bg-green-500` on the Play dot. Orchestrator measured (2026-10-02 ~10:12 KST): typecheck/lint
PASS, vitest **483**/82 files, cargo **584**, clippy clean.

## Phase 33 verification (운영시간 비교 UI 상태 칩 패리티 — `OpsCompareStatusToBrush`/`OpsDeviceStatusBadgeToBrush` on `CompareDialog`/`DevicePane`)

Phase 19/28/30 이 거듭 "색상(hue)이 이미 C# 과 같아서 재배선은 순수 리팩터"라고 범위 밖으로
남긴 `STATUS_CLASS`(CompareDialog)/`BADGE_CLASS`(DevicePane) 칩 색은, 색상 자체는 맞았지만
**채우기 모델**이 C# 과 달랐다 — `OpsCompareStatusToBrushConverter`/
`OpsDeviceStatusBadgeToBrushConverter` 는 칩 `Background` 를 불투명 단색으로 칠하고 라벨은
`Foreground="White"` 인데, Tailwind 구현은 `bg-[#…]/20`(알파 20%) + 어두운 텍스트
(`text-[#16a34a]` 등)로 각색돼 있었다. 호출부 배선만 하는 패리티 교정이고, Rust 는 전혀
건드리지 않았다.

### 구현 요약

1. **`CompareDialog.tsx`**: 상태 칩의 `className={cn("rounded-full px-2 py-0.5 text-xs
   font-medium", STATUS_CLASS[result.status])}` 를 `className="rounded-full px-2 py-0.5 text-xs
   font-medium text-white"` + `style={{ backgroundColor: opsCompareStatusBrush(result.status) }}`
   로 교체했다 — `OpsCompareStatusToBrushConverter` 와 동일하게 match=`var(--ops-match)`,
   diff=`var(--ops-diff)`, else(error)=`var(--ops-error)`. 이제 안 쓰이는 `STATUS_CLASS` 상수와,
   그 유일한 호출부였던 `cn` import 를 지웠다. 레이아웃 클래스(`rounded-full px-2 py-0.5 text-xs
   font-medium`)는 그대로 유지했다.
2. **`DevicePane.tsx`**: 같은 패턴으로 상태 배지의 `BADGE_CLASS[deviceStatusBadge]` 클래스 맵을
   `opsDeviceStatusBadgeBrush(deviceStatusBadge)` 인라인 `style` + `text-white` 로 교체했다 —
   ok=`var(--ops-match)`, diff=`var(--ops-diff)`, err=`var(--ops-error)`, else(idle)=
   `var(--ops-idle)`(반투명, 알파 120/255). idle 도 `Foreground="White"` 가 XAML 선택이므로
   흰 텍스트를 유지했다 — WinUI 는 idle 배지도 흰 글자를 쓰고, 반투명 배경은 유지한다. 이제 안
   쓰이는 `BADGE_CLASS` 상수와 `cn` import 를 지웠다.
3. **날짜 행 하이라이트/`DiffTextBrush`(Phase 30), Play 도트(Phase 32)는 손대지 않았다** — 이번
   슬라이스는 상태 칩/배지에 한정.
4. **`lib/color.ts`/`app.css` 는 한 글자도 바뀌지 않았다** — `opsCompareStatusBrush`/
   `opsDeviceStatusBadgeBrush` 헬퍼와 `--ops-match`/`--ops-diff`/`--ops-error`/`--ops-idle`
   토큰 모두 Phase 19 에서 이미 올바르게 포팅돼 있었다. 이번 슬라이스는 호출부 배선뿐이다.
5. **Rust 는 전혀 건드리지 않았다** — TS/TSX 전용 슬라이스.

### 테스트

- `CompareDialog.test.tsx`: match/diff/error 세 결과로 리렌더해 상태 칩의
  `style.backgroundColor` 가 `var(--ops-match)`/`var(--ops-diff)`/`var(--ops-error)` 인지,
  `className` 에 `text-white` 가 있는지, 그리고 `bg-[#4ade80]/20`/`bg-[#fbbf24]/20`/
  `bg-[#ef4444]/20` 이 더 이상 없는지 어서션 추가. 스탯 타일이 칩과 같은 라벨 텍스트를 재사용해
  `getByText` 가 다중 매치되므로 `className` 에 `rounded-full` 이 있는 요소로 구분했다.
- `DevicePane.test.tsx`: idle/ok/diff/err 네 상태를 `it.each` 로 리렌더해 배지의
  `style.backgroundColor` 가 각각 `var(--ops-idle)`/`var(--ops-match)`/`var(--ops-diff)`/
  `var(--ops-error)` 인지, `className` 에 `text-white` 가 있는지, 그리고 알파 `/20` 클래스들이
  없는지 어서션 추가.
- Phase 30 의 날짜 행 하이라이트/`DiffTextBrush` 어서션은 안 건드렸다.

### 안 건드린 것 (의도적)

- **날짜 행 하이라이트 / `DiffTextBrush`**(Phase 30) — 재배선하지 않았다.
- **Play 인디케이터 도트**(Phase 32) — 손대지 않았다.
- **Play/Stop 커맨드** — 여전히 TODO/§11 제품 BLOCKED.
- 운영시간 뒤로가기, 키링, 골든 COM, 현장 파일럿, XBee 전용 설정, `thiserror`/`AppError`,
  Phase 27 라이브 세션, SNTP/`TimeSyncBadge`, 앱 크레이트 풀 컴파일 요구, autosync 카운트다운
  배지 확장, ARM64 — 전부 손대지 않았다.
- 커밋/푸시하지 않았다.

### 변경 파일 목록

| 파일 | 변경 |
|---|---|
| `app/src/routes/operating-hours/CompareDialog.tsx` | `opsCompareStatusBrush` import, 상태 칩을 `STATUS_CLASS` 클래스 맵에서 인라인 `style` + `text-white` 로, 이제 안 쓰이는 `STATUS_CLASS`/`cn` import 제거 |
| `app/src/routes/operating-hours/CompareDialog.test.tsx` | 상태 칩 배경 토큰(`var(--ops-match/diff/error)`) + `text-white` + 알파 클래스 부재 어서션 추가 |
| `app/src/routes/operating-hours/DevicePane.tsx` | `opsDeviceStatusBadgeBrush` import, 상태 배지를 `BADGE_CLASS` 클래스 맵에서 인라인 `style` + `text-white` 로, 이제 안 쓰이는 `BADGE_CLASS`/`cn` import 제거 |
| `app/src/routes/operating-hours/DevicePane.test.tsx` | idle/ok/diff/err 네 상태 배지 배경 토큰 + `text-white` + 알파 클래스 부재를 `it.each` 로 어서션 추가 |
| `docs/migration-status.md` | 요약 Phase 33 항목 + §5 값 변환기 행 + §6 "운영시간 — 장치 패널"/"비교 다이얼로그" 행 + Phase 28/30 "남겨둠" 메모 갱신 + 이 절 |
| `docs/parity-checklist.md` | 운영시간 상태 칩/배지 관련 행의 비고에 Phase 33 배선 메모 추가 |

### ✅ verified (orchestrator 2026-10-02 ~10:24 KST)

구현 Claude 세션에서는 `pnpm` 권한이 거부되어 자체 검증을 못 했고, 오케스트레이터가
`STATUS_CLASS`/`BADGE_CLASS` 제거(`rg` 0건)와 실측 스위트를 확인했다.

```bash
cd app && pnpm typecheck && pnpm lint && pnpm test
cd app/src-tauri && cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee
cd app/src-tauri && cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings
```

| 명령 | 상태 |
|---|---|
| `cd app && pnpm typecheck` | **PASS** |
| `cd app && pnpm lint` | **PASS** |
| `cd app && pnpm test` | **PASS** — vitest **488** / **82** files (Phase 32 483 + CompareDialog 칩 1건 + DevicePane `it.each` 4건; projected 와 일치) |
| `cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee` | **584** passed (Rust 미변경; ignored 3 doc-tests) |
| `cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings` | **PASS** |

### 이 호스트에서 여전히 PARTIAL 인 것

- **앱 크레이트는 이 호스트에서 컴파일되지 않는다**(`gio-sys`/`pkg-config`) — 이 슬라이스는
  TS/TSX 전용이라 애초에 영향받지 않는다.
- **실제 장치/브라우저 렌더 없음** — 칩/배지 색이 화면에서 실제로 어떻게 보이는지는 Windows
  호스트 또는 CI 에서 확인 필요.
- **MotorGrid "OK" 배지** — Phase 31 이 범위 밖으로 남긴 정적 테마 바인딩
  (`SystemFillColorSuccessBackgroundBrush` + `SystemFillColorSuccessBrush`). React 는 아직
  `bg-green-600` + `text-white` — 다음 슬라이스 후보.
- **Play/Stop 커맨드 구현** — 여전히 TODO/§11 제품 BLOCKED, 이번 슬라이스 범위 밖.

### English summary

Phase 19/28/30 repeatedly deferred `STATUS_CLASS` (CompareDialog) / `BADGE_CLASS` (DevicePane)
as "hues already match C#, so rewiring is a pure refactor." The hues were right, but the **fill
model** wasn't: `OpsCompareStatusToBrushConverter` / `OpsDeviceStatusBadgeToBrushConverter` paint
the chip `Background` as an opaque solid brush with `Foreground="White"` labels, while the
Tailwind chips used `bg-[#…]/20` (20% alpha) plus dark text. Replaced both class maps with inline
`style={{ backgroundColor: opsCompareStatusBrush(...) }}` / `opsDeviceStatusBadgeBrush(...)` plus a
`text-white` class, and deleted the now-unused `STATUS_CLASS`/`BADGE_CLASS` constants and their
only-use `cn` imports. Idle badge keeps the semi-transparent `--ops-idle` token with white text,
matching XAML's `Foreground="White"` on that badge too. Day-row highlight/`DiffTextBrush` (Phase
30) and the Play dots (Phase 32) were untouched. `lib/color.ts`/`app.css` unchanged — both helpers
and tokens were already correctly ported in Phase 19. Rust untouched. Added Vitest coverage:
`CompareDialog.test.tsx` asserts match/diff/error chip background tokens, white text, and absence
of the `/20`-alpha classes; `DevicePane.test.tsx` adds a table-driven case covering all four badge
states (idle/ok/diff/err) the same way. Orchestrator measured (2026-10-02 ~10:24 KST):
typecheck/lint PASS, vitest **488**/82 files, cargo **584**, clippy clean.

## Phase 34 verification (MotorGrid "OK" 배지 패리티 — `SystemFillColorSuccess*`)

Phase 31 이 "`MotorErrorBrushConverter` 바인딩이 아니라 정적 `ThemeResource`"라며 명시적으로
범위 밖에 남긴 MotorGrid "OK" 배지를 닫았다. WinUI 는
`Background="{ThemeResource SystemFillColorSuccessBackgroundBrush}"` +
`Foreground="{ThemeResource SystemFillColorSuccessBrush}"`(`DeviceDetailPage.xaml:439-444`)인데,
React 는 `bg-green-600` + `text-white` 솔리드였다. 변환기가 아니라 정적 테마 리소스이므로
가짜 `IValueConverter` 를 만들지 않고, 기존 `--conn-*` 패턴 그대로 CSS 토큰 2개를 추가해
호출부에 인라인 `style` 로 꽂았다.

### 구현 요약

1. **`app.css` 신규 토큰**: `:root` 에 `--conn-success-fg: #0f7b0f` / `--conn-success-bg:
   #dff6dd`(라이트), `.dark` 에 `--conn-success-fg: #6ccb5f` / `--conn-success-bg:
   #393d1b`(다크) — Fluent WinUI `Common_themeresources` 의 `SystemFillColorSuccess`/
   `SystemFillColorSuccessBackground` 헥스 그대로. 기존 `--conn-success`(`#6ccb5f`,
   `deviceCardStatusBrush`/`powerStatusBrush`/`boolToRelayLockBrush` 가 쓰는 Ready/ON/unlocked
   악센트)는 손대지 않았다 — 같은 다크 `SystemFillColorSuccess` 헥스를 우연히 공유할 뿐 역할이
   다르다(악센트 vs OK 배지의 배경+글자 쌍).
2. **`MotorGrid.tsx`**: OK 배지(`!motor.isError`)가 `bg-green-600` 클래스 대신
   `style={{ backgroundColor: "var(--conn-success-bg)", color: "var(--conn-success-fg)" }}` 를
   쓴다. `text-white` 클래스는 `motor.isError` 일 때만 적용하도록 조건을 뒤집었다(Error 배지는
   여전히 흰 글자 온 `--conn-motor-error`). Error 경로(스트라이프 + 배지)는 Phase 31 의
   `motorErrorBrush(true)` 그대로 — 손대지 않았다.
3. **가짜 컨버터를 만들지 않았다** — OK 배지는 `ThemeResource` 바인딩이라 `lib/color.ts` 에
   함수를 추가하지 않고 호출부에서 토큰 변수를 직접 참조한다(작업 지시와 동일한 선택).

### 테스트

- `MotorGrid.test.tsx` 의 기존 "colors the error stripe/badge..." 케이스를 갱신: OK 배지가
  `style.backgroundColor === "var(--conn-success-bg)"` / `style.color ===
  "var(--conn-success-fg)"` 인지, 그리고 `className` 에 `bg-green-600` 이 더 이상 없는지
  어서션. Error 배지/스트라이프의 `--conn-motor-error` 어서션(Phase 31)은 그대로 유지 — 새
  테스트 파일/케이스를 추가하지 않아 총 케이스 수는 불변.

### 안 건드린 것 (의도적)

- Error 배지/스트라이프, `motorErrorBrush`, 슬라이더 커밋 동작(Phase 16/20/31) — 전부 그대로.
- Play 도트, ops 칩, Rust, autosync, PowerTab 정적 테마 잔여, Play/Stop 커맨드 — 범위 밖.
- 커밋/푸시하지 않았다.

### 변경 파일 목록

| 파일 | 변경 |
|---|---|
| `app/src/app.css` | `:root`/`.dark` 에 `--conn-success-fg`/`--conn-success-bg` 신규 토큰 추가 |
| `app/src/routes/device-detail/MotorGrid.tsx` | OK 배지를 `bg-green-600`+무조건 `text-white` 에서 `--conn-success-bg`/`--conn-success-fg` 인라인 `style` 로, `text-white` 는 Error 일 때만 적용 |
| `app/src/routes/device-detail/MotorGrid.test.tsx` | OK 배지 어서션을 신규 토큰 + `bg-green-600` 부재로 갱신 |
| `docs/migration-status.md` | 요약 Phase 34 항목 + §6 "장치 상세 — 모터 그리드" 행 + 이 절 |

### ✅ Orchestrator verification (2026-10-02 ~10:46 KST)

구현 Claude 세션은 `pnpm` 권한 거부로 자체 검증을 못 했고, 오케스트레이터가 아래를 **실측**했다.

```bash
cd app && pnpm typecheck && pnpm lint && pnpm test
cd app/src-tauri && cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee
cd app/src-tauri && cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings
```

| 명령 | 상태 |
|---|---|
| `cd app && pnpm typecheck` | **PASS** |
| `cd app && pnpm lint` | **PASS** |
| `cd app && pnpm test` | **PASS — 488**/82 files (케이스 수 불변 = Phase 33; 어서션만 갱신) |
| `cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee` | **PASS — 584**(Rust 미변경) |
| `cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings` | **PASS**(Rust 미변경) |

### 이 호스트에서 여전히 PARTIAL 인 것

- **앱 크레이트는 이 호스트에서 컴파일되지 않는다**(`gio-sys`/`pkg-config`) — 이 슬라이스는
  TS/TSX/CSS 전용이라 애초에 영향받지 않는다.
- **실제 장치/브라우저 렌더 없음** — 라이트/다크 토큰이 화면에서 실제로 어떻게 보이는지는
  Windows 호스트 또는 CI 에서 확인 필요.
- ~~**PowerTab 정적 테마 아이콘/라벨 잔여**~~ — Phase 35 가 닫았다(아래 "Phase 35
  verification" 참고).

### English summary

Phase 31 deliberately left MotorGrid's "OK" badge out of scope because it binds WinUI
`ThemeResource`s, not `MotorErrorBrushConverter`: `SystemFillColorSuccessBackgroundBrush`
(background) + `SystemFillColorSuccessBrush` (foreground), vs. React's solid `bg-green-600` +
`text-white`. Added two new theme-aware CSS tokens (`--conn-success-bg`/`--conn-success-fg`,
light+dark Fluent hexes) following the existing `--conn-*` pattern, and wired `MotorGrid.tsx`'s OK
badge to them via inline `style` — no fake `IValueConverter`, since this is a static theme
resource, not a converter. Left the existing `--conn-success` token (Ready/ON/unlocked accent,
`deviceCardStatusBrush`/`powerStatusBrush`/`boolToRelayLockBrush`) untouched — it shares the dark
`SystemFillColorSuccess` hex by coincidence but serves a different role. Error badge/stripe stay on
Phase 31's `motorErrorBrush`. Updated the existing `MotorGrid.test.tsx` assertions (no new
file/case) to check the new token colors and the absence of `bg-green-600`. Claude could not run
`pnpm` (permission denied); orchestrator measured 2026-10-02 ~10:46 KST: typecheck/lint PASS,
vitest **488**/82, cargo **584**, clippy clean.

## Phase 35 verification (PowerTab 정적 테마 잔여 3곳 — 잠금 아이콘/제목 + 에러 원)

Phase 31/34 가 "컨버터 바인딩이 아니라 페이지-로컬/Fluent `ThemeResource`"라며 명시적으로 범위
밖에 남긴 PowerTab 정적 테마 3곳을 닫았다: 안전 잠금 아이콘 Foreground
(`RelayControlSecondaryTextBrush`/`RelayControlUnlockedTextBrush`, `DeviceDetailPage.xaml:
649-656`), 큰 잠금 제목 Foreground(`RelayControlPrimaryTextBrush`/
`RelayControlUnlockedTextBrush`, `:661-667`), 에러 상태 원 Fill
(`SystemFillColorSuccessBrush`/`SystemFillColorCriticalBrush`, `:787-790`). 전부 컨버터가 아니라
정적 바인딩이므로 가짜 `IValueConverter` 를 만들지 않고, 기존 `--conn-*`/Phase 34 패턴 그대로
CSS 토큰 + `lib/color.ts` 헬퍼로 포팅했다.

### 구현 요약

1. **`app.css` 신규 토큰**: `:root`/`.dark` 에 `--relay-primary-text`(`#111827`/`#f3f4f6`),
   `--relay-secondary-text`(`#475569`/`#a3a3a3`), `--relay-unlocked-text`(`#047857`/`#6ccb5f`),
   `--conn-critical`(`#c42b1c`/`#ff99a4`) 4개를 추가했다 — 각각 XAML
   페이지-로컬 ThemeDictionary 브러시 / Fluent `SystemFillColorCriticalBrush` 헥스 그대로.
   에러 원의 **정상** 색은 새 토큰을 만들지 않고 Phase 34 의 `--conn-success-fg` 를 재사용했다
   (헥스가 `SystemFillColorSuccess` 로 동일). 기존 `--conn-success`(Ready/ON/unlocked 악센트,
   라이트 `#6ccb5f`)는 손대지 않았다 — 라이트 unlocked 텍스트(`#047857`)와 다른 값이라 겹쳐
   쓰면 안 된다.
2. **`lib/color.ts` 신규 헬퍼 3개**: `relayLockIconBrush`/`relayLockTitleBrush`
   (둘 다 해제 시 `--relay-unlocked-text`, 아이콘 잠김 시 `--relay-secondary-text`/제목 잠김 시
   `--relay-primary-text`), `deviceErrorEllipseBrush`(에러 시 `--conn-critical`, 정상 시
   `--conn-success-fg`).
3. **`PowerTab.tsx`**: 잠금 아이콘 박스의 `text-emerald-600 dark:text-emerald-400` /
   무조건부 `text-[hsl(var(--muted-foreground))]` 클래스를 지우고 인라인
   `style={{ color: relayLockIconBrush(isRelayUnlocked) }}` 로 교체(테두리는 Phase 31 의
   `boolToRelayLockBrush` 그대로 유지). 큰 잠금 제목의 `text-emerald-600
   dark:text-emerald-400` 조건부 클래스를 지우고 `style={{ color:
   relayLockTitleBrush(isRelayUnlocked) }}` 로 교체. 에러 원의 `bg-emerald-500`/`bg-red-500`
   조건부 클래스를 지우고 `style={{ backgroundColor: deviceErrorEllipseBrush(hasError) }}` 로
   교체 — 흰 "!" 글리프(`text-white`, `TextOnAccentFillColorPrimaryBrush` 패리티)는 그대로.
4. 히어로 LED/큰 ON-OFF 텍스트(`powerStatusDangerBrush`), 보조 "상태" 셀(`powerStatusBrush`),
   상단 배지 텍스트 + 아이콘 박스 테두리(`boolToRelayLockBrush`) — 전부 Phase 31 그대로, 손대지
   않았다. SlideToUnlock, 자동 재잠금, `canSetPower`, `clearDeviceError`, Rust 는 전혀 건드리지
   않았다.

### 테스트

- `PowerTab.test.tsx` 에 신규 케이스 2개 추가:
  - 잠금 아이콘(`🔒`/`🔓`)과 잠금 제목(`안전 잠금 (기본값)`/`릴레이 제어 가능`)의
    `.style.color` 가 각각 `var(--relay-secondary-text)`/`var(--relay-primary-text)`(잠김)과
    `var(--relay-unlocked-text)`(해제)인지, `className` 에 `text-emerald-600` 이 없는지 어서션.
  - 에러 원의 `.style.backgroundColor` 가 정상 시 `var(--conn-success-fg)`, 에러 시
    `var(--conn-critical)` 인지, `className` 에 `bg-emerald-500`/`bg-red-500` 이 없는지 어서션.
  - Phase 31 히어로 LED/보조 상태/배지+테두리 브러시 어서션은 그대로 유지.
  - 총 케이스 수: Phase 31 의 7건 → 9건(신규 2건 추가, 케이스 수 += 2).

### 안 건드린 것 (의도적)

- SlideToUnlock, 자동 재잠금 15초 카운트다운, `canSetPower`, `clearDeviceError` — 안전 로직
  전부 그대로.
- Power ON/OFF 버튼 테마 브러시(`RelayPowerOn/OffButton*`) — 범위 밖, 이번 슬라이스는 세 자리로
  한정.
- Rust, MotorGrid "OK" 배지(Phase 34), CompareDialog/DevicePane(Phase 33), Play 도트(Phase 32) —
  전부 그대로.
- 커밋/푸시하지 않았다.

### 변경 파일 목록

| 파일 | 변경 |
|---|---|
| `app/src/app.css` | `:root`/`.dark` 에 `--relay-primary-text`/`--relay-secondary-text`/`--relay-unlocked-text`/`--conn-critical` 신규 토큰 추가 |
| `app/src/lib/color.ts` | `relayLockIconBrush`/`relayLockTitleBrush`/`deviceErrorEllipseBrush` 헬퍼 3개 추가 |
| `app/src/routes/device-detail/PowerTab/PowerTab.tsx` | 잠금 아이콘/제목/에러 원의 emerald/red Tailwind 클래스를 신규 토큰 인라인 `style` 로 교체 |
| `app/src/routes/device-detail/PowerTab/PowerTab.test.tsx` | 신규 케이스 2건 추가(아이콘/제목 색, 에러 원 색 + 구 클래스 부재); 오케스트레이터가 `SlideToUnlock` 충돌 셀렉터를 `getAllByText` 필터로 수정 |
| `docs/migration-status.md` | 요약 Phase 35 항목 + §6 "장치 상세 — 전원 릴레이" 행 + Phase 34 PARTIAL 메모 갱신 + 이 절 |
| `docs/parity-checklist.md` | 전원 릴레이 행에 Phase 35 토큰/헬퍼 닫힘 메모 추가 |

### ✅ Orchestrator verification (2026-10-02 ~11:02 KST)

구현 Claude 세션은 `pnpm` 권한 거부로 자체 검증을 못 했고, 오케스트레이터가 아래를 **실측**했다.
오케스트레이터가 `PowerTab.test.tsx` 의 잠금 아이콘/제목 쿼리를 수정했다 —
`getByText("🔒")`/`getByText("릴레이 제어 가능")` 가 `SlideToUnlock` 의 동일 이모지/문자열과
충돌해 `getAllByText` + `aria-hidden`/`<p className*="font-semibold">` 필터로 좁혔다
(구현 범위 밖 트리비얼 셀렉터 수정).

```bash
cd app && pnpm typecheck && pnpm lint && pnpm test
cd app/src-tauri && cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee
cd app/src-tauri && cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings
```

| 명령 | 상태 |
|---|---|
| `cd app && pnpm typecheck` | **PASS** |
| `cd app && pnpm lint` | **PASS** |
| `cd app && pnpm test` | **PASS — 490**/82 files (Phase 34의 488 + 신규 케이스 2) |
| `cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee` | **PASS — 584**(Rust 미변경) |
| `cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings` | **PASS**(Rust 미변경) |

### 이 호스트에서 여전히 PARTIAL 인 것

- **앱 크레이트는 이 호스트에서 컴파일되지 않는다**(`gio-sys`/`pkg-config`) — 이 슬라이스는
  TS/TSX/CSS 전용이라 애초에 영향받지 않는다.
- **실제 장치/브라우저 렌더 없음** — 라이트/다크 토큰이 화면에서 실제로 어떻게 보이는지는
  Windows 호스트 또는 CI 에서 확인 필요.
- ~~**Power ON/OFF 버튼 테마 브러시**(`RelayPowerOn/OffButton*`)~~ — Phase 36 이 닫았다(아래
  "Phase 36 verification" 참고).

### English summary

Phase 31/34 deliberately left three PowerTab surfaces out of scope because they bind page-local /
Fluent `ThemeResource`s, not converters: lock icon Foreground
(`RelayControlSecondaryTextBrush`/`RelayControlUnlockedTextBrush`), lock title Foreground
(`RelayControlPrimaryTextBrush`/`RelayControlUnlockedTextBrush`), and error-status ellipse Fill
(`SystemFillColorSuccessBrush`/`SystemFillColorCriticalBrush`). Added four theme-aware CSS tokens
(`--relay-primary-text`/`--relay-secondary-text`/`--relay-unlocked-text`/`--conn-critical`,
light+dark exact XAML/Fluent hexes) and three helpers in `lib/color.ts`
(`relayLockIconBrush`/`relayLockTitleBrush`/`deviceErrorEllipseBrush`), reusing Phase 34's
`--conn-success-fg` for the normal ellipse. Wired `PowerTab.tsx` via inline `style` and removed
`text-emerald-*` / `bg-emerald-500` / `bg-red-500` from those surfaces. Left Phase 31 converter
brushes, SlideToUnlock / auto-relock / `canSetPower` / `clearDeviceError`, and Power ON/OFF
button theme brushes untouched. Added two Vitest cases (+2 → 490). Claude could not run `pnpm`;
orchestrator measured typecheck/lint PASS, vitest **490**/82, cargo **584**, clippy clean, and
fixed a trivial selector collision with `SlideToUnlock`'s matching emoji/string.

## Phase 36 verification (PowerTab Power ON/OFF 버튼 테마 브러시)

Phase 35 가 "컨버터 바인딩이 아니라 페이지-로컬 `ThemeResource`"라며 명시적으로 범위 밖에 남긴
마지막 PowerTab 정적 테마 자리 — Power OFF/ON 버튼의 Background/Foreground/BorderBrush
(`RelayPowerOffButton*Brush`/`RelayPowerOnButton*Brush`, `DeviceDetailPage.xaml:20-25` 라이트 /
`:32-37` 다크 ThemeDictionaries, 스타일 `RelayPowerOffButtonStyle`/`RelayPowerOnButtonStyle`
`:51-66`) — 을 닫았다. 컨버터가 아니라 정적 바인딩이므로 가짜 `IValueConverter` 를 만들지 않고,
Phase 35 와 같은 패턴(CSS 토큰 + 인라인 `style`)으로 포팅했다.

### 구현 요약

1. **`app.css` 신규 토큰 6개**: `:root`/`.dark` 에 `--relay-power-off-bg`(`#fef2f2`/`#3a1f24`),
   `--relay-power-off-fg`(`#991b1b`/`#ffb4ab`), `--relay-power-off-border`(`#fca5a5`/`#a94343`),
   `--relay-power-on-bg`(`#ecfdf5`/`#173524`), `--relay-power-on-fg`(`#065f46`/`#86efac`),
   `--relay-power-on-border`(`#86efac`/`#2f7d50`) — 전부 XAML `RelayPowerOn/OffButton*Brush`
   헥스 그대로. Phase 31/35 `--conn-*`/`--relay-*-text`/`--conn-critical`/`--conn-success-*`
   토큰은 손대지 않았다.
2. **`PowerTab.tsx`**: Power OFF 버튼의 `border-red-300 text-red-700 hover:bg-red-50
   dark:border-red-500/60 dark:text-red-300 dark:hover:bg-red-500/10` 과 Power ON 버튼의
   `border-emerald-300 text-emerald-700 hover:bg-emerald-50 dark:border-emerald-500/60
   dark:text-emerald-300 dark:hover:bg-emerald-500/10` 클래스를 지우고, 각각 인라인
   `style={{ backgroundColor, color, borderColor }}` 로 새 토큰 6개를 꽂았다. `variant="outline"`
   은 유지(테두리 폭/둥근 모서리/비활성 opacity 등 색과 무관한 부분은 그대로 재사용) — 인라인
   스타일이 배경/글자/테두리 색에서 이겨서 outline 의 `hover:bg-[hsl(var(--muted))]` 는 그
   속성들 위에서는 더 이상 보이지 않지만, 요청된 수용 기준은 idle 패리티이고 PointerOver/Pressed
   는 "쉬우면 보너스"라 이번 슬라이스에서는 추가하지 않았다(범위 확장 금지).
3. `canSetPower`/`onClick`/`disabled`, SlideToUnlock, 자동 재잠금, Rust, Phase 31/35 브러시
   헬퍼(`relayLockIconBrush`/`relayLockTitleBrush`/`deviceErrorEllipseBrush`,
   `boolToRelayLockBrush`/`powerStatusBrush`/`powerStatusDangerBrush`)는 전혀 건드리지 않았다.

### 테스트

- `PowerTab.test.tsx` 에 신규 케이스 1개 추가: Power OFF/ON 버튼의
  `.style.backgroundColor`/`.style.color`/`.style.borderColor` 가 새 토큰 6개와 일치하는지,
  `className` 에 `border-red-300`/`text-red-700`/`hover:bg-red-50`/`dark:border-red-500`/
  `dark:text-red-300`/`dark:hover:bg-red-500` 와 `border-emerald-300`/`text-emerald-700`/
  `hover:bg-emerald-50`/`dark:border-emerald-500`/`dark:text-emerald-300`/`dark:hover:bg-emerald-500`
  가 없는지 어서션. 슬라이드 해제 후 활성/비활성이 뒤바뀐 상태에서도 두 토큰이 그대로인지 재확인
  (disabled opacity 는 색 자체를 바꾸지 않으므로 어서션을 가린다는 Phase 30/31 교훈이 여기서도
  유효).
  - 총 케이스 수(실측): Phase 35 의 9건 → 10건(신규 1건 추가); 전체 vitest **491**/82.

### 안 건드린 것 (의도적)

- SlideToUnlock, 자동 재잠금 15초 카운트다운, `canSetPower`, `clearDeviceError` — 안전 로직
  전부 그대로.
- PointerOver/Pressed hover 브러시 — XAML `Button.Resources` 에 정의돼 있지만, 인라인 `style`
  이 outline variant 의 hover 클래스를 이기는 구조상 쉬운 추가가 아니라 범위를 확장하지 않았다.
- Rust, MotorGrid "OK" 배지(Phase 34), CompareDialog/DevicePane(Phase 33), Play 도트(Phase 32),
  PowerTab 잠금 아이콘/제목/에러 원(Phase 35) — 전부 그대로.
- 커밋/푸시하지 않았다.

### 변경 파일 목록

| 파일 | 변경 |
|---|---|
| `app/src/app.css` | `:root`/`.dark` 에 `--relay-power-off-bg/fg/border`/`--relay-power-on-bg/fg/border` 신규 토큰 6개 추가 |
| `app/src/routes/device-detail/PowerTab/PowerTab.tsx` | Power OFF/ON 버튼의 red/emerald Tailwind 클래스를 신규 토큰 인라인 `style` 로 교체 |
| `app/src/routes/device-detail/PowerTab/PowerTab.test.tsx` | 신규 케이스 1건 추가(두 버튼 색 + 구 클래스 부재, 해제 후에도 유지) |
| `docs/migration-status.md` | 요약 Phase 36 항목 + §6 "장치 상세 — 전원 릴레이" 행 + Phase 35 PARTIAL 메모 갱신 + 이 절 |
| `docs/parity-checklist.md` | 전원 릴레이 행에 Phase 36 토큰 닫힘 메모 추가 |

### ✅ Orchestrator verification (2026-10-02 ~11:16 KST)

구현 Claude 세션은 `pnpm` 권한 거부로 자체 검증을 못 했고, 오케스트레이터가 아래를 **실측**했다.
트리비얼 테스트 수정 없음(Phase 35 셀렉터 충돌과 달리 이번 슬라이스는 그대로 통과).

```bash
cd app && pnpm typecheck && pnpm lint && pnpm test
cd app/src-tauri && cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee
cd app/src-tauri && cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings
```

| 명령 | 상태 |
|---|---|
| `cd app && pnpm typecheck` | **PASS** |
| `cd app && pnpm lint` | **PASS** |
| `cd app && pnpm test` | **PASS — 491**/82 files (Phase 35의 490 + 신규 케이스 1) |
| `cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee` | **PASS — 584**(Rust 미변경) |
| `cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings` | **PASS**(Rust 미변경) |

### 이 호스트에서 여전히 PARTIAL 인 것

- **앱 크레이트는 이 호스트에서 컴파일되지 않는다**(`gio-sys`/`pkg-config`) — 이 슬라이스는
  TS/TSX/CSS 전용이라 애초에 영향받지 않는다.
- **실제 장치/브라우저 렌더 없음** — 라이트/다크 토큰이 화면에서 실제로 어떻게 보이는지, hover
  시 outline variant 의 `hover:bg-[hsl(var(--muted))]` 가 인라인 배경색 위에서 실제로 안 보이는지는
  Windows 호스트 또는 CI 에서 확인 필요.
- ~~**PointerOver/Pressed hover 브러시**~~ — Phase 37 이 닫았다(아래 "Phase 37 verification"
  참고).

### English summary

Phase 35 explicitly left one PowerTab static-theme surface out of scope: the Power ON/OFF
buttons' Background/Foreground/BorderBrush (`RelayPowerOffButton*Brush`/
`RelayPowerOnButton*Brush`, page-local ThemeDictionaries). Added six theme-aware CSS tokens
(`--relay-power-off-bg/fg/border`/`--relay-power-on-bg/fg/border`, light+dark exact XAML hexes)
and wired `PowerTab.tsx`'s two buttons via inline `style`, removing the Tailwind
`border-red-*`/`text-red-*`/`hover:bg-red-*` and `border-emerald-*`/`text-emerald-*`/
`hover:bg-emerald-*` (+ dark variants) classes. Kept `variant="outline"` for the non-color parts;
inline style wins over the outline hover class on the colored properties, so PointerOver/Pressed
hover brushes were left out as a deliberate scope cut (idle parity is the acceptance bar). Left
Phase 31/35 brushes, SlideToUnlock / auto-relock / `canSetPower` / `clearDeviceError`, and Rust
untouched. Added one Vitest case (+1 → 491). Claude could not run `pnpm`;
orchestrator measured typecheck/lint PASS, vitest **491**/82, cargo **584**, clippy clean.

## Phase 37 verification (PowerTab Power ON/OFF 버튼 PointerOver/Pressed hover 브러시)

Phase 36 이 "idle 패리티만 수용 기준"이라며 명시적으로 범위 밖에 남긴 마지막 PowerTab 정적 테마
자리 — Power OFF/ON 버튼의 PointerOver/Pressed Background/Foreground/BorderBrush
(`DeviceDetailPage.xaml` Button.Resources ThemeDictionaries, Off 버튼 ~L703-737 / On 버튼
~L738-772) — 를 닫았다.

### 구현 요약

1. **`app.css` 신규 토큰 12개**: `:root`/`.dark` 에 `--relay-power-off-hover-bg/fg/border`,
   `--relay-power-off-pressed-bg/fg/border`, `--relay-power-on-hover-bg/fg/border`,
   `--relay-power-on-pressed-bg/fg/border` — 전부 XAML `ButtonBackgroundPointerOver`/
   `ButtonForegroundPointerOver`/`ButtonBorderBrushPointerOver`(hover)·`ButtonBackgroundPressed`/
   `ButtonForegroundPressed`/`ButtonBorderBrushPressed`(pressed) 헥스 그대로. Phase 36 idle
   토큰 6개(`--relay-power-{off,on}-{bg,fg,border}`)와 Phase 31/35 `--conn-*`/`--relay-*-text`
   토큰은 손대지 않았다.
2. **`app.css` 신규 규칙**: `.relay-power-off-btn:hover`/`:active`,
   `.relay-power-on-btn:hover`/`:active` 4개 — 각각 새 토큰으로 `background-color`/`color`/
   `border-color` 를 `!important` 로 세팅. `!important` 가 필요한 이유 둘:
   (a) Phase 36 idle 인라인 `style`(배경/글자/테두리) 은 캐스케이드상 외부 스타일시트의 일반
   선언보다 항상 이기므로, `!important` 없이는 `:hover`/`:active` 규칙이 인라인 idle 색을 못
   이긴다; (b) shadcn `outline` variant 의 `hover:bg-[hsl(var(--muted))]` 유틸리티도 같은
   속성(`background-color`)을 건드리므로 역시 이겨야 한다. (Tailwind v4 유틸리티는
   `@layer utilities` 안에 있고 이 두 규칙은 레이어 밖이라 레이어 우선순위만으로도 이기지만,
   idle 인라인 `style` 을 이기려면 레이어와 무관하게 `!important` 가 필수.)
3. **`PowerTab.tsx`**: Off 버튼에 `className="relay-power-off-btn"`, On 버튼에
   `className="relay-power-on-btn"` 추가. Phase 36 의 인라인 `style`(idle 토큰 6개)과
   `variant="outline"` 은 그대로 — 2단계 CSS 규칙이 hover/pressed 시 그 위에서 이긴다.
4. `canSetPower`/`onClick`/`disabled`, SlideToUnlock, 자동 재잠금, Rust, Phase 31/35/36 브러시
   헬퍼/토큰은 전혀 건드리지 않았다. 비활성 버튼의 `:hover` 는 그대로 — `disabled:pointer-events-none`
   (기존 Button 컴포넌트)이 마우스 상호작용 자체를 막으므로 별도 가드를 추가하지 않았다.

### 테스트

- `PowerTab.test.tsx` 에 신규 케이스 1개 추가: Power OFF/ON 버튼의 `className` 에
  `relay-power-off-btn`/`relay-power-on-btn` 이 있는지, 그리고 Phase 36 idle 토큰
  (`.style.backgroundColor` 등)이 여전히 유지되는지 어서션.
- **jsdom 한계 — 정직하게 기록**: jsdom 은 `render()` 된 컴포넌트에 실제 스타일시트(`app.css`)를
  로드/적용하지 않고, `:hover`/`:active` 의사 클래스를 통한 computed style 계산도 지원하지 않는다
  (`fireEvent.mouseOver` 로 `:hover` 를 "흉내" 낼 수 없음 — jsdom 은 CSSOM 캐스케이드를 안 돈다).
  그래서 hover/pressed 시 실제 배경/글자/테두리 색이 바뀌는지는 Vitest 로 **검증 불가** — 클래스가
  붙어 있는지(= 토큰을 끌어오는 훅이 꽂혔는지)만 어서션했다. 실제 hover 렌더는 Windows
  호스트/브라우저에서 눈으로 확인 필요.
  - 총 케이스 수(실측): Phase 36 의 13건 → PowerTab.test.tsx 14건(신규 1건 추가; 파일 합계는
    Phase 36 커밋 시점 기준과 다를 수 있으나 전체 vitest는 Phase 36 **491** → **492**/82).

### 안 건드린 것 (의도적)

- SlideToUnlock, 자동 재잠금 15초 카운트다운, `canSetPower`, `clearDeviceError` — 안전 로직
  전부 그대로.
- Phase 36 idle 토큰/인라인 `style`, Phase 31/35 브러시 헬퍼 — 전혀 재작성하지 않았다.
- Rust, MotorGrid "OK" 배지(Phase 34), CompareDialog/DevicePane(Phase 33), Play 도트(Phase 32),
  PowerTab 잠금 아이콘/제목/에러 원(Phase 35) — 전부 그대로.
- 커밋/푸시하지 않았다.

### 변경 파일 목록

| 파일 | 변경 |
|---|---|
| `app/src/app.css` | `:root`/`.dark` 에 hover/pressed 토큰 12개 추가 + `.relay-power-off-btn`/`.relay-power-on-btn` 의 `:hover`/`:active` 규칙 4개 신설 |
| `app/src/routes/device-detail/PowerTab/PowerTab.tsx` | Power OFF/ON 버튼에 `relay-power-off-btn`/`relay-power-on-btn` `className` 추가(인라인 idle `style` 은 그대로) |
| `app/src/routes/device-detail/PowerTab/PowerTab.test.tsx` | 신규 케이스 1건 추가(hover/pressed 클래스 존재 + idle 토큰 유지; jsdom 한계로 실제 hover 색 미검증) |
| `docs/migration-status.md` | 요약 Phase 37 항목 + §6 "장치 상세 — 전원 릴레이" 행 + Phase 36 PARTIAL 메모 갱신 + 이 절 |
| `docs/parity-checklist.md` | 전원 릴레이 행에 Phase 37 hover/pressed 토큰 닫힘 메모 추가 |

### ✅ Orchestrator verification (2026-10-02 ~11:24 KST)

구현 Claude 세션은 `pnpm`/`cargo` 권한 거부로 자체 검증을 못 했고, 오케스트레이터가 아래를 **실측**했다.
트리비얼 테스트 수정 없음(Phase 35 셀렉터 충돌과 달리 이번 슬라이스는 그대로 통과).

```bash
cd app && pnpm typecheck && pnpm lint && pnpm test
cd app/src-tauri && cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee
cd app/src-tauri && cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings
```

| 명령 | 상태 |
|---|---|
| `cd app && pnpm typecheck` | **PASS** |
| `cd app && pnpm lint` | **PASS** |
| `cd app && pnpm test` | **PASS — 492**/82 files (Phase 36의 491 + 신규 케이스 1) |
| `cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee` | **PASS — 584**(Rust 미변경) |
| `cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings` | **PASS**(Rust 미변경) |

### 이 호스트에서 여전히 PARTIAL 인 것

- **앱 크레이트는 이 호스트에서 컴파일되지 않는다**(`gio-sys`/`pkg-config`) — 이 슬라이스는
  TS/TSX/CSS 전용이라 애초에 영향받지 않는다.
- **실제 장치/브라우저 렌더 없음** — hover/pressed 시 실제 배경/글자/테두리 색이 XAML 과
  일치하는지는 jsdom 으로 검증 불가. Windows 호스트 또는 CI 에서 눈으로 확인 필요.

### English summary

Phase 36 explicitly left the Power ON/OFF buttons' PointerOver/Pressed hover brushes out of scope
(idle parity was the Phase 36 acceptance bar). Added 12 theme-aware CSS tokens
(`--relay-power-{off,on}-{hover,pressed}-{bg,fg,border}`, light+dark exact XAML
`Button.Resources` hexes) and four `:hover`/`:active` rules
(`.relay-power-off-btn`/`.relay-power-on-btn`) using `!important` — needed to beat both the Phase
36 idle inline `style` (inline always beats unlayered/layered stylesheet rules without
`!important`) and the shadcn `outline` variant's `hover:bg-[hsl(var(--muted))]` utility on the
same colored properties. Wired the two classes onto `PowerTab.tsx`'s buttons alongside their
existing Phase 36 inline `style`. Left `canSetPower`/`onClick`/`disabled`, SlideToUnlock,
auto-relock, Rust, and Phase 31/35/36 brushes/tokens untouched. Added one Vitest case asserting
the new classes plus the idle tokens still holding — jsdom doesn't apply stylesheets or compute
`:hover`/`:active`, so the actual hover/pressed colors can't be asserted in Vitest; documented
honestly rather than faked. Claude could not run `pnpm`/`cargo` in this session; orchestrator
measured typecheck/lint PASS, vitest **492**/82, cargo **584**, clippy clean (2026-10-02 ~11:24
KST).

## Phase 38 verification (SlideToUnlock 테마 브러시 패리티)

Phase 35–37 이 PowerTab 의 정적 테마 자리를 모두 닫은 뒤, 공유 `SlideToUnlock` 컨트롤이 아직 쓰던
Tailwind `emerald`/`muted` 근사치 — WinUI `SlideToUnlockControl.xaml` ThemeDictionaries 가 전용
브러시를 정의해 둔 자리 — 를 닫았다.

### 구현 요약

1. **XAML 확인**: `SlideToUnlockControl.xaml` 의 `Light`/`Dark` ThemeDictionaries 9개 브러시/
   컬러 키(`SlideLockTrackBackground/BorderBrush`, `SlideLockShimmerColor`, `SlideLockHintBrush`,
   `SlideLockThumbBackground/ForegroundBrush`, `SlideUnlockTrackBackground/BorderBrush`,
   `SlideUnlockHintBrush`) 헥스가 태스크 명세의 기대값과 정확히 일치함을 확인했다.
   `.xaml.cs` 의 `ApplyUnlockedState`: 해제 시 `TrackBorder.Background`/`BorderBrush` 와
   `HintText.Foreground` 만 `SlideUnlock*Brush` 로 바꾸고, **`ThumbBorder.Background`/
   `ThumbIcon.Foreground` 는 해제 상태에서도 재할당하지 않는다** — 썸은 잠김/해제 양쪽 다
   `SlideLockThumbBackground/ForegroundBrush` 를 그대로 쓴다(해제 전용 썸 브러시 없음).
2. **`app.css` 신규 토큰 9개**: `:root`/`.dark` 에 `--slide-lock-track-bg/border`,
   `--slide-lock-shimmer`, `--slide-lock-hint`, `--slide-lock-thumb-bg/fg`,
   `--slide-unlock-track-bg/border`, `--slide-unlock-hint` — 전부 XAML 헥스 그대로. ARGB 알파
   컬러(라이트 셔머 `#26000000`, 다크 셔머 `#18FFFFFF`, 다크 언락 트랙 bg/border `#284ADE80`/
   `#734ADE80`)는 기존 `--ops-diff-highlight` 패턴처럼 `rgba()` 로 변환했다:
   `#26000000` → `rgba(0, 0, 0, 0.149)`(38/255), `#18FFFFFF` → `rgba(255, 255, 255, 0.0941)`
   (24/255), `#284ADE80` → `rgba(74, 222, 128, 0.1569)`(40/255), `#734ADE80` →
   `rgba(74, 222, 128, 0.451)`(115/255). `@keyframes slide-unlock-shimmer` 타이밍(-180→460px /
   2.4s linear infinite)과 Phase 31–37 `--relay-power-*`/`--conn-*`/`--relay-*-text` 토큰은
   손대지 않았다.
3. **`SlideToUnlock.tsx`**: 트랙 `border-emerald-300 bg-emerald-50 dark:border-emerald-400/45
   dark:bg-emerald-400/15`(해제) / `border-[hsl(var(--border))] bg-[hsl(var(--muted))]`(잠김)을
   지우고 인라인 `style` 의 `backgroundColor`/`borderColor` 로 교체(상태별 `--slide-lock-*`/
   `--slide-unlock-*` 토큰 분기). 힌트 `text-emerald-700 dark:text-emerald-400` /
   `text-[hsl(var(--muted-foreground))]` 를 지우고 내부 `<span>` 인라인 `style.color` 로 교체.
   셔머 그라디언트의 `via-black/15 dark:via-white/10` 을 `via-[var(--slide-lock-shimmer)]` 로
   교체(값 자체가 테마별 `rgba()` 라 `dark:` 분기가 불필요해졌다). 썸의 `bg-emerald-500
   text-white`(해제) / `bg-emerald-600 text-white`(잠김)를 지우고 인라인 `style` 로
   `--slide-lock-thumb-bg/fg` 를 **양쪽 상태 모두** 적용(XAML 과 동일하게 해제 전용 썸 색 없음);
   `cursor-grab active:cursor-grabbing` 클래스는 잠김 상태에만 남겼다. 제스처 핸들러
   (`onPointerDown/Move/Up/LostPointerCapture`), 임계값 수학, `progress` 페이드, `onUnlock`
   콜백, `role="slider"` a11y, 잠금/해제 이모지(🔒/🔓)는 전혀 건드리지 않았다.
4. PowerTab Phase 36/37 `--relay-power-*` 토큰/`.relay-power-*-btn` 클래스, `canSetPower`,
   자동 재잠금, MotorGrid, CompareDialog, DeviceCard/DeviceHeader, Rust 는 전혀 건드리지 않았다.

### 테스트

- `SlideToUnlock.test.tsx` 에 신규 케이스 2개 추가(10 → 12): 잠김 상태의 트랙/힌트/썸/셔머가
  `--slide-lock-*` 토큰·`via-[var(--slide-lock-shimmer)]` 클래스를 쓰는지, 그리고 구
  `emerald`/`muted` 클래스가 트랙에서 사라졌는지; 해제 상태의 트랙/힌트가 `--slide-unlock-*` 를
  쓰면서도 **썸은 `--slide-lock-thumb-bg/fg` 그대로**인지(XAML 패리티) 어서션.
- 기존 10개 제스처/안전 테스트(임계값, 미달 복귀, `PointerCaptureLost`, 재잠금, 무-트래블 가드
  등)는 손대지 않았다 — 전부 그대로 통과해야 한다.
- **jsdom 한계 — 정직하게 기록**: jsdom 은 `app.css` 를 로드하지 않고 CSS 커스텀 프로퍼티 값을
  해석(resolve)하지도 않는다. `toHaveStyle({ backgroundColor: "var(--slide-lock-track-bg)" })`
  같은 어서션은 인라인 `style` 문자열에 그 토큰 참조가 **들어 있는지**만 확인하며, 그 토큰이
  실제로 라이트/다크 헥스로 풀려서 화면에 올바른 색으로 보이는지는 검증하지 못한다. 실제 렌더는
  Windows 호스트/브라우저에서 눈으로 확인 필요.
- Claude 세션은 `pnpm` 권한 거부로 `pnpm typecheck`/`lint`/`test` 를 실행하지 못했다. 아래
  "Orchestrator verification" 에 **실측**을 기록한다(프로젝션 vitest 494 / cargo 584 와 일치).

### ✅ Orchestrator verification (2026-10-02 ~11:37 KST)

구현 Claude 세션은 `pnpm`/`cargo` 권한 거부로 자체 검증을 못 했고, 오케스트레이터가 아래를 **실측**했다.
트리비얼 테스트 수정 없음(Phase 35 셀렉터 충돌과 달리 이번 슬라이스는 그대로 통과).

```bash
cd app && pnpm typecheck && pnpm lint && pnpm test
cd app/src-tauri && cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee
cd app/src-tauri && cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings
```

| 명령 | 상태 |
|---|---|
| `cd app && pnpm typecheck` | **PASS** |
| `cd app && pnpm lint` | **PASS** |
| `cd app && pnpm test` | **PASS — 494**/82 files (Phase 37의 492 + SlideToUnlock 신규 테마 케이스 2) |
| `cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee` | **PASS — 584**(Rust 미변경) |
| `cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings` | **PASS**(Rust 미변경) |

### 이 호스트에서 여전히 PARTIAL 인 것

- **앱 크레이트는 이 호스트에서 컴파일되지 않는다**(`gio-sys`/`pkg-config`) — 이 슬라이스는
  TS/TSX/CSS 전용이라 애초에 영향받지 않는다.
- **실제 장치/브라우저 렌더 없음** — lock/unlock 트랙·힌트·썸·셔머 색이 XAML 과 일치하는지는
  jsdom 으로 검증 불가(토큰 문자열 존재만 어서션). Windows 호스트 또는 CI 에서 눈으로 확인 필요.

### 안 건드린 것 (의도적)

- SlideToUnlock 제스처/안전 로직(6px 임계값, 미달 복귀, `PointerCaptureLost` 리셋, 셔머 타이밍,
  `onUnlock` 콜백, 퇴화 기하 가드, 키보드/클릭 경로 부재) — 전부 그대로.
- PowerTab Phase 36/37 Power ON/OFF 버튼 토큰/클래스, `canSetPower`, 자동 재잠금,
  `clearDeviceError` — 전혀 건드리지 않았다.
- MotorGrid "OK" 배지(Phase 34), CompareDialog/DevicePane(Phase 33), Play 도트(Phase 32),
  PowerTab 잠금 아이콘/제목/에러 원(Phase 35), Rust — 전부 그대로.
- 잠금/해제 이모지(🔒/🔓)를 Segoe Fluent 폰트 아이콘으로 바꾸는 것 — 범위 밖(색상/브러시만).
- 커밋/푸시하지 않았다.

### 변경 파일 목록

| 파일 | 변경 |
|---|---|
| `app/src/app.css` | `:root`/`.dark` 에 `--slide-lock-*`/`--slide-unlock-*` 토큰 9개 추가 |
| `app/src/components/SlideToUnlock.tsx` | 트랙/힌트/썸/셔머의 `emerald`/`muted` Tailwind 근사치를 신규 토큰 기반 인라인 `style`/`via-[var(...)]` 로 교체 |
| `app/src/components/SlideToUnlock.test.tsx` | 신규 케이스 2건 추가(잠김/해제 토큰 어서션 + 구 클래스 부재) |
| `docs/migration-status.md` | 요약 Phase 38 항목 + §6 "슬라이드-투-언락 컨트롤" 행 + 이 절 |
| `docs/parity-checklist.md` | 슬라이드-투-언락 행에 Phase 38 토큰 닫힘 메모 추가 |

### English summary

Phases 35–37 closed PowerTab's static theme surfaces. The shared `SlideToUnlock` control still
used Tailwind `emerald`/`muted` approximations where `SlideToUnlockControl.xaml` defines dedicated
ThemeDictionary brushes. Confirmed the XAML hexes match the task spec exactly, and that
`ApplyUnlockedState` in the code-behind never reassigns the thumb's brushes on unlock — the thumb
stays on the lock-thumb brushes in both states. Added nine theme-aware CSS tokens
(`--slide-lock-track-bg/border`, `--slide-lock-shimmer`, `--slide-lock-hint`,
`--slide-lock-thumb-bg/fg`, `--slide-unlock-track-bg/border`, `--slide-unlock-hint`, light+dark
exact XAML hexes; ARGB alpha colors converted to `rgba()` like `--ops-diff-highlight`) and wired
`SlideToUnlock.tsx`'s track/hint/thumb/shimmer via inline `style` and a `via-[var(...)]` arbitrary
gradient-stop class, removing all `border-emerald-*`/`bg-emerald-*`/`text-emerald-*` (+ dark
variants) and the locked `border-[hsl(var(--border))] bg-[hsl(var(--muted))]` classes. The thumb
uses the lock-thumb tokens in both locked and unlocked states, matching the XAML. Left all
gesture/safety logic, shimmer timing, PowerTab Phase 36/37 tokens/classes, `canSetPower`,
auto-relock, and Rust untouched. Added two Vitest cases (+2). Claude could not run `pnpm`/`cargo`
in this session; orchestrator measured typecheck/lint PASS, vitest **494**/82, cargo **584**,
clippy clean (2026-10-02 ~11:37 KST).

## Phase 39 verification (CompareDialog 요약 통계 카운트 색 패리티)

Phase 30/33 이 CompareDialog/DevicePane 의 날짜 행 하이라이트·텍스트와 상태 **칩** 색을 닫은 뒤,
상단 요약 통계 그리드의 일치/불일치/응답없음 **카운트 숫자**가 아직 쓰던 잘못된 Tailwind 임의
헥스를 닫았다.

### 구현 요약

1. **XAML 확인**: `OperatingHoursCompareDialog.xaml` 의 요약 그리드(일치/불일치/응답없음
   `TextBlock`)는 `Foreground="#4ade80"`/`"#fbbf24"`/`"#ef4444"` 리터럴을 직접 쓴다(컨버터 경유
   아님). 이 세 헥스는 Phase 33 이 이미 `lib/color.ts::opsCompareStatusBrush` 로 닫아 둔
   `--ops-match`/`--ops-diff`/`--ops-error` 토큰 값과 정확히 같다 — 별도 토큰/헬퍼가 필요 없다.
2. **`CompareDialog.tsx`**: 요약 그리드의 일치/불일치/응답없음 카운트 `<div>` 에서
   `text-[#16a34a]`(emerald-600)/`text-[#b45309]`(amber-700)/`text-[#b91c1c]`(red-700) 클래스를
   지우고, 이미 import 되어 있던 `opsCompareStatusBrush("match"|"diff"|"error")` 를 인라인
   `style={{ color: ... }}` 로 꽂았다. `text-lg font-semibold` 클래스/그리드 레이아웃/카드 chrome,
   검사 장치 카운트 타일, 보조 라벨(`text-xs text-[hsl(var(--muted-foreground))]`)은 그대로 남겼다.
3. 칩(Phase 33, `STATUS_LABEL_KEY`/`rounded-full` 배지), 날짜 행 하이라이트/텍스트(Phase 30),
   DevicePane, 비교 로직/스토어/배치 푸터 문구/아코디언 펼침·접힘은 전혀 건드리지 않았다.

### 테스트

- `CompareDialog.test.tsx` 에 신규 케이스 1개 추가: 요약 카운트 숫자 3개가
  `var(--ops-match)`/`var(--ops-diff)`/`var(--ops-error)` 인라인 `style.color` 를 쓰는지, 구
  `#16a34a`/`#b45309`/`#b91c1c` 가 렌더된 마크업에서 사라졌는지 어서션. 칩과 카운트가 같은 한국어
  라벨 텍스트("일치"/"불일치"/"응답 없음")를 재사용하므로, 카운트는 보조 라벨(`muted-foreground`
  클래스)의 `previousElementSibling` 으로 찾아 칩(`rounded-full`)과 구분했다 — 기존 `findChip`
  패턴과 대칭.
- 기존 칩 테스트(칩 배경 `var(--ops-*)` + `text-white`)와 날짜 행 하이라이트/텍스트 테스트(Phase
  30), 펼침/접힘 테스트는 손대지 않았다 — 전부 그대로 통과해야 한다.
- **jsdom 한계 — 정직하게 기록**: jsdom 은 `app.css` 를 로드하지 않고 CSS 커스텀 프로퍼티 값을
  해석하지 않는다. 어서션은 인라인 `style` 문자열에 `var(--ops-*)` 토큰 참조가 들어 있는지만
  확인하며, 실제 라이트/다크 렌더 색이 XAML 과 일치하는지는 검증하지 못한다.
- Claude 세션은 `pnpm` 권한 거부로 `pnpm typecheck`/`lint`/`test` 를 실행하지 못했다. 아래
  "Orchestrator verification" 에 **실측**을 기록한다(프로젝션 vitest 495 / cargo 584 와 일치).

### ✅ Orchestrator verification (2026-10-02 ~11:57 KST)

구현 Claude 세션은 `pnpm`/`cargo` 권한 거부로 자체 검증을 못 했고, 오케스트레이터가 아래를 **실측**했다.
트리비얼 테스트 수정 없음.

```bash
cd app && pnpm typecheck && pnpm lint && pnpm test
cd app/src-tauri && cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee
cd app/src-tauri && cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings
```

| 명령 | 상태 |
|---|---|
| `cd app && pnpm typecheck` | **PASS** |
| `cd app && pnpm lint` | **PASS** |
| `cd app && pnpm test` | **PASS — 495**/82 files (Phase 38의 494 + CompareDialog 요약 카운트 케이스 1) |
| `cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee` | **PASS — 584**(Rust 미변경) |
| `cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings` | **PASS**(Rust 미변경) |

### 이 호스트에서 여전히 PARTIAL 인 것

- **앱 크레이트는 이 호스트에서 컴파일되지 않는다**(`gio-sys`/`pkg-config`) — 이 슬라이스는
  TS/TSX 전용이라 애초에 영향받지 않는다.
- **실제 장치/브라우저 렌더 없음** — 요약 카운트 색이 XAML 과 일치하는지는 jsdom 으로 검증 불가
  (토큰 문자열 존재만 어서션). Windows 호스트 또는 CI 에서 눈으로 확인 필요.

### 안 건드린 것 (의도적)

- 상태 칩(Phase 33), 날짜 행 하이라이트/텍스트(Phase 30), 검사 장치 카운트 타일, 보조 라벨,
  배치 푸터 문구, 아코디언 펼침/접힘, 비교 프로토콜/스토어 — 전부 그대로.
- DeviceCard/DeviceHeader 의 남은 `bg-green-500` IndicatorRow 폴백, MotorGrid, PowerTab, Rust,
  SlideToUnlock — 전혀 건드리지 않았다.
- 커밋/푸시하지 않았다.

### 변경 파일 목록

| 파일 | 변경 |
|---|---|
| `app/src/routes/operating-hours/CompareDialog.tsx` | 요약 그리드 일치/불일치/응답없음 카운트의 `text-[#16a34a]`/`text-[#b45309]`/`text-[#b91c1c]` 를 `opsCompareStatusBrush` 인라인 `style.color` 로 교체 |
| `app/src/routes/operating-hours/CompareDialog.test.tsx` | 신규 케이스 1건 추가(요약 카운트 토큰 어서션 + 구 헥스 부재) |
| `docs/migration-status.md` | 요약 Phase 39 항목 + §6 "운영시간 — 비교 다이얼로그" 행 + 이 절 |

### English summary

Phases 30/33 closed CompareDialog's day-row highlight/text and status **chip** colors. The
summary stats grid's match/diff/error **count numbers** still used wrong Tailwind arbitrary hexes
(`text-[#16a34a]`/`text-[#b45309]`/`text-[#b91c1c]`) diverging from WinUI. Confirmed
`OperatingHoursCompareDialog.xaml`'s summary `TextBlock.Foreground` literals (`#4ade80`/`#fbbf24`/
`#ef4444`) exactly match the `--ops-match`/`--ops-diff`/`--ops-error` tokens Phase 33 already wired
via `opsCompareStatusBrush`, so no new token/helper was needed — swapped the three count `<div>`s
to inline `style={{ color: opsCompareStatusBrush(...) }}`, keeping `text-lg font-semibold`/layout/
card chrome, the checked-count tile, and secondary labels untouched. Left chips, day-row
highlight/text, DevicePane, compare logic/store/footer/accordion untouched. Added one Vitest case
disambiguating the count node from the chip via the sibling label's `previousElementSibling`
(same pattern as the existing `findChip` helper). Claude could not run `pnpm`/`cargo` in this
session (permission denied, non-interactive); orchestrator measured typecheck/lint PASS, vitest
**495**/82, cargo **584**, clippy clean (2026-10-02 ~11:57 KST).

## Phase 40 verification (SlideToUnlock / PowerTab 잠금 아이콘 Segoe Fluent 글리프 패리티)

Phase 38 이 `SlideToUnlock` 의 **색**을 닫으면서 이모지→Segoe Fluent 글리프 교체는 명시적으로
범위 밖에 남겨 둔 자리를 닫았다. PowerTab 의 릴레이 잠금 아이콘도 같은 이모지/같은 코드포인트
쌍을 쓰므로 이번 phase 에 함께 포함했다.

### 구현 요약

1. **XAML/`.xaml.cs`/PowerTab XAML 확인**: `SlideToUnlockControl.xaml` 의 `ThumbIcon` 기본
   `Glyph="&#xE72E;"` + `FontFamily="Segoe Fluent Icons"`. `.xaml.cs` `ApplyUnlockedState`:
   해제 시 `ThumbIcon.Glyph` 를 U+E73E 로, 잠김 복귀 시 U+E72E 로 설정한다. `DeviceDetailPage.xaml:649-656`
   의 PowerTab 안전 아이콘도 **같은** 쌍(잠김 `&#xE72E;`/해제 `&#xE73E;`, 가시성 컨버터로 토글)을
   쓴다 — 별도 글리프가 아니므로 두 표면이 같은 상수/폰트 스택을 공유해도 된다.
2. **신규 `app/src/components/SegoeFluentIcon.tsx`**: `LOCK_GLYPH`(U+E72E)/`UNLOCK_GLYPH`
   (U+E73E) 코드포인트 상수(`String.fromCharCode` — 소스에서 읽을 수 없는 문자 리터럴 대신)와,
   `fontFamily: '"Segoe Fluent Icons", "Segoe MDL2 Assets", sans-
   serif'` 를 꽂는 작은 `<span>` 컴포넌트 `SegoeFluentIcon`. 큰 아이콘 시스템은 만들지 않았다 —
   글리프 하나를 렌더하는 포트일 뿐이다.
3. **`SlideToUnlock.tsx`**: 썸 안의 `{isUnlocked ? "🔓" : "🔒"}` 를
   `<SegoeFluentIcon glyph={isUnlocked ? UNLOCK_GLYPH : LOCK_GLYPH} />` 로 교체. 제스처 핸들러/
   임계값/셔머 타이밍/`--slide-*` 토큰/언락 콜백은 전혀 건드리지 않았다.
4. **`PowerTab.tsx`**: 36×36 안전 아이콘 박스의 같은 이모지 삼항식을 같은 패턴으로 교체. Phase
   35 의 `boolToRelayLockBrush`(테두리)/`relayLockIconBrush`(아이콘 전경) 인라인 `style` 은 아이콘
   박스 `<div>` 에 그대로 남아 있다 — `SegoeFluentIcon` 은 자기 `fontFamily` 만 추가하고 `color` 는
   지정하지 않으므로 글리프는 부모의 색을 상속해서 그대로 보인다. Power ON/OFF 버튼/자동 재잠금/
   `canSetPower`/스토어는 건드리지 않았다.
5. **웹세이프 선택**: 프로프라이어터리 Segoe 폰트 파일을 레포에 넣는 대신 `font-family` 우선순위
   스택만 썼다(요청 명세의 옵션 1). Segoe Fluent Icons/Segoe MDL2 Assets 가 설치된 Windows 에서는
   WinUI 와 같은 글리프가 보이고, 그 폰트가 없는 Linux/CI 에서는 PUA 코드포인트가 빈칸/tofu 로
   보일 수 있다 — **의도된 정직한 성능저하**이며, 이모지를 조용한 폴백으로 되살리지 않는다(요청이
   명시적으로 금지).

### 테스트

- **`SlideToUnlock.test.tsx`**: 신규 케이스 2개 — 잠김 상태에서 썸이 `LOCK_GLYPH`(U+E72E)를
  포함하고 `UNLOCK_GLYPH` 는 포함하지 않는지, 해제 상태에서 반대인지. 폰트 설치 여부와 무관하게
  문자열 존재만 어서션(jsdom 에 폰트를 깔 수 없으므로, 명세가 요구한 대로 "코드포인트 존재"만
  검증). 기존 pointer 이벤트 10건 + Phase 38 토큰 2건은 그대로 — 전혀 건드리지 않았다.
- **`PowerTab.test.tsx`**: Phase 35 가 추가한 "잠금 아이콘/제목 색" 케이스가 `getAllByText("🔒")`/
  `getAllByText("🔓")` 로 PowerTab 아이콘 박스를 찾았는데, 그 이모지가 사라졌으므로
  `getAllByText(LOCK_GLYPH)`/`getAllByText(UNLOCK_GLYPH)` 로 바꿨다. 글리프 텍스트가 이제
  `SegoeFluentIcon` 내부 `<span>` 에 있고 색은 그 부모 `<div aria-hidden="true">` 에 있으므로,
  `.find((el) => el.getAttribute("aria-hidden") === "true")` 대신
  `.map((el) => el.closest('[aria-hidden="true"]'))` 로 한 단계 위로 올라가 색을 가진 박스를
  찾도록 고쳤다 — SlideToUnlock 썸(`role="slider"`, `aria-hidden` 없음)은 여전히 걸러진다.
  `PowerTab.test.tsx` 의 나머지 13개 케이스(Power ON/OFF 토큰, hover/pressed, 에러 원, 자동
  재잠금 등 — 전체 14개 중 이 1개만 수정)는 전혀 건드리지 않았다.
- 신규 `SegoeFluentIcon.tsx` 자체에는 별도 유닛 테스트를 추가하지 않았다 — 코드포인트 2개짜리
  상수와 글리프 하나 렌더하는 `<span>` 뿐이라, 위 두 테스트 파일의 글리프 어서션이 이미 호출부를
  통해 간접 검증한다.
- **jsdom 한계 — 정직하게 기록**: jsdom 은 폰트를 로드하지 않으므로, PUA 코드포인트가 실제로
  Segoe Fluent Icons 글리프로 렌더되는지는 이 테스트 스위트로 검증할 수 없다(문자열 존재만).
  Windows 호스트(폰트 설치됨)에서 눈으로 확인 필요 — Linux/CI 는 빈칸/tofu 가 정상이다.
- Claude 세션은 `pnpm`/`cargo` 권한 거부로 자체 검증을 못 했다. 오케스트레이터가 실측했다
  (2026-10-02 ~12:19 KST).

### Measured counts (오케스트레이터 실측 — 2026-10-02 ~12:19 KST)

```bash
cd app && pnpm typecheck && pnpm lint && pnpm test
cd app/src-tauri && cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee
cd app/src-tauri && cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings
```

| 명령 | 실측 |
|---|---|
| `cd app && pnpm typecheck` | **PASS** |
| `cd app && pnpm lint` | **PASS** |
| `cd app && pnpm test` | **PASS** — vitest **497** / **82** files (Phase 39 495 + `SlideToUnlock.test.tsx` 신규 글리프 케이스 2; `PowerTab.test.tsx` 는 기존 케이스 제자리 수정) |
| `cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee` | **PASS — 584**(Rust 미변경) |
| `cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings` | **PASS**(Rust 미변경) |

### 이 호스트에서 여전히 PARTIAL 인 것

- **앱 크레이트는 이 호스트에서 컴파일되지 않는다**(`gio-sys`/`pkg-config`) — 이 슬라이스는
  TS/TSX 전용이라 애초에 영향받지 않는다.
- **실제 Windows 렌더 없음** — Segoe Fluent Icons 설치 환경에서 글리프가 실제로 잠금/해제 아이콘
  모양으로 보이는지는 이 세션에서 눈으로 확인할 수 없다. Linux/CI 에서는 PUA 코드포인트가
  빈칸/tofu 로 보일 수 있음 — 이는 고장이 아니라 문서화된 한계다.

### 안 건드린 것 (의도적)

- Phase 38 `--slide-*` 토큰 헥스, Power ON/OFF idle/hover/pressed 토큰, 자동 재잠금 15초, 제스처/
  임계값/셔머 타이밍, `canSetPower`, Rust, 스토어 — 전부 그대로.
- CompareDialog, MotorGrid, DeviceCard/DeviceHeader, ARM64, 운영시간 뒤로 버튼, `PasswordVault`,
  골든 COM, 필드 파일럿, §11 Play/Stop 커맨드, 자동동기화 카운트다운 — 손대지 않았다.
- 프로프라이어터리 Segoe 폰트 파일을 레포에 추가하지 않았다.
- 커밋/푸시하지 않았다.

### 변경 파일 목록

| 파일 | 변경 |
|---|---|
| `app/src/components/SegoeFluentIcon.tsx` | 신규 — `LOCK_GLYPH`/`UNLOCK_GLYPH` 코드포인트 상수 + Segoe Fluent Icons 우선 폰트 스택을 꽂는 `<span>` 포트 |
| `app/src/components/SlideToUnlock.tsx` | 썸의 이모지 `🔒`/`🔓` 를 `SegoeFluentIcon` 호출로 교체 |
| `app/src/components/SlideToUnlock.test.tsx` | 신규 케이스 2건(잠김/해제 상태별 글리프 코드포인트 어서션) |
| `app/src/routes/device-detail/PowerTab/PowerTab.tsx` | 안전 아이콘 박스의 이모지 `🔒`/`🔓` 를 `SegoeFluentIcon` 호출로 교체 |
| `app/src/routes/device-detail/PowerTab/PowerTab.test.tsx` | 기존 Phase 35 케이스 2곳의 `getAllByText("🔒"/"🔓")` → 글리프 상수 + `closest('[aria-hidden="true"]')` 로 갱신 |
| `docs/migration-status.md` | 요약 Phase 40 항목 + §6 "슬라이드-투-언락 컨트롤"/"장치 상세 — 전원 릴레이" 행 + 이 절 |
| `docs/parity-checklist.md` | 릴레이/슬라이드 행에 이모지→Segoe Fluent 글리프 교체 반영 |

### English summary

Phase 38 closed SlideToUnlock's **colors** and explicitly deferred the emoji→Segoe Fluent Icons
glyph swap. Confirmed `SlideToUnlockControl.xaml`'s `ThumbIcon` default glyph (`&#xE72E;`),
`.xaml.cs` `ApplyUnlockedState` (unlocked U+E73E / locked U+E72E), and `DeviceDetailPage.xaml`
:649-656's PowerTab safety `FontIcon`s use the **same** E72E/E73E pair — so PowerTab was folded
into this phase too. Added a small `components/SegoeFluentIcon.tsx` (two codepoint constants +
a `<span>` that applies a `"Segoe Fluent Icons", "Segoe MDL2 Assets", sans-serif` font stack, no
larger icon system) and swapped both `SlideToUnlock.tsx`'s thumb and `PowerTab.tsx`'s 36×36 lock
icon box from emoji to it. Left Phase 38 `--slide-*` tokens, gesture/threshold/shimmer timing,
Power ON/OFF tokens, auto-relock, `canSetPower`, and Rust untouched. Updated two existing
`PowerTab.test.tsx` Phase 35 assertions that located the icon via `getAllByText("🔒"/"🔓")` +
`aria-hidden` — now `getAllByText(LOCK_GLYPH/UNLOCK_GLYPH)` + `.closest('[aria-hidden="true"]')`,
since the glyph text now lives in `SegoeFluentIcon`'s inner span while the color stays on the
parent box. Added two new `SlideToUnlock.test.tsx` cases asserting the locked/unlocked thumb
contains the matching codepoint (string presence only — jsdom cannot load the proprietary font,
and no proprietary Segoe font file was added to the repo; on Linux/CI without the font the PUA
codepoints may render as tofu/blank, which is documented as an accepted, honest degradation
rather than a silent emoji fallback). Claude could not run `pnpm`/`cargo` in this session
(permission denied, non-interactive); orchestrator measured typecheck/lint PASS, vitest
**497**/82, cargo **584**, clippy clean (2026-10-02 ~12:19 KST).

## Phase 41 verification (`IndicatorRow` 죽은 `bg-green-500` 폴백 제거 — `DeviceCard`/`DeviceHeader`)

Phase 31/32 가 Com/Relay/Play `IndicatorRow` 호출부를 전부 테마 브러시(`boolToColorBrush`/
`powerStatusBrush`/`powerStatusDangerBrush`/`motionStateBrush`)로 배선했지만, 두 로컬
`IndicatorRow` 헬퍼 자체는 `color?: string`/`active?: boolean` 을 받아 `color` 가 없을 때
`active ? "bg-green-500" : "bg-[hsl(var(--border))]"` 로 떨어지는 Tailwind 폴백 분기를 그대로
갖고 있었다. 현재 호출부는 전부 `color=` 만 넘기고 `active` 는 아무도 안 써서 이 분기는 죽은
코드였는데, 나중에 누가 `color` 를 빼먹으면 조용히 초록 점이 다시 나타나는 함정이기도 했다 —
Phase 39/40 verification 에서 "tiny later" 로 명시적으로 미뤄 둔 자리다.

### 구현 요약

1. **`DeviceCard.tsx` `IndicatorRow`**: `{ label, active, color }: { label: string; active?:
   boolean; color?: string }` → `{ label, color }: { label: string; color: string }`. `color ?
   <span style/> : <span className={cn(...)} />` 삼항을 지우고 활성 경로(`<span className="h-[7px]
   w-[7px] rounded-full" style={{ backgroundColor: color }} />`)만 남겼다. 루트 `<div>` 의
   className 이 여전히 `cn(...)` 을 쓰므로 import 는 유지했다.
2. **`DeviceHeader.tsx` `IndicatorRow`**: 같은 패턴 — `color` 필수 `string`, `active`/Tailwind
   분기 삭제, `<span className="h-2 w-2 rounded-full" style={{ backgroundColor: color }} />` 만
   남겼다. 이 파일은 `cn` 을 `IndicatorRow` 안에서만 썼으므로 이제 안 쓰는 `import { cn } from
   "@/lib/cn"` 도 지웠다.
3. **호출부**: 6곳(`DeviceCard.tsx` Com/Relay/Play, `DeviceHeader.tsx` Com/Relay/Play) 모두 이미
   `color=` 만 넘기고 있었으므로 **무변경** — `boolToColorBrush`/`powerStatusBrush`/
   `powerStatusDangerBrush`/`motionStateBrush`(각각 `string` 리턴, `lib/color.ts` 확인 완료)가
   새 필수 `color: string` 에 타입상 바로 맞는다.
4. 레이아웃·크기(`h-[7px] w-[7px]` / `h-2 w-2`)·라벨·브러시 선택은 전혀 바꾸지 않았다 —
   순수 타입/죽은 코드 정리.

### 테스트

- `DeviceCard.test.tsx`/`DeviceHeader.test.tsx` 의 기존 Com/Relay/Play 테마 토큰 어서션(
  `toHaveStyle({ backgroundColor: ... })`) 과 `expect(dot.className).not.toMatch(/bg-green-500/)`
  어서션은 전부 그대로 — 동작이 바뀌지 않았으므로 값도 그대로 통과해야 한다.
- 각 파일에 Com 도트 테스트 케이스 시작 지점에 한 줄 주석만 추가해 `IndicatorRow.color` 가 이제
  필수이고 죽은 `bg-green-500` 폴백이 제거됐음을 기록했다 — 새 테스트 스위트를 만들지 않았다(명세가
  "작게" 를 요구).
- TypeScript 자체가 회귀 방지 역할을 한다: `color` 를 빼먹고 `IndicatorRow` 를 호출하면 이제
  컴파일 에러가 난다(이전에는 조용히 `active` 폴백으로 떨어졌다).
- Claude 세션은 `pnpm` 권한 거부로 `typecheck`/`lint`/`test` 를 자체 실행하지 못했다(비대화형
  세션, 승인 요청이 거부됨). 오케스트레이터가 실측했다(2026-10-02 ~12:28 KST).

### Measured counts (오케스트레이터 실측 — 2026-10-02 ~12:28 KST)

```bash
cd app && pnpm typecheck && pnpm lint && pnpm test
cd app/src-tauri && cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee
cd app/src-tauri && cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings
```

| 명령 | 실측 |
|---|---|
| `cd app && pnpm typecheck` | **PASS** |
| `cd app && pnpm lint` | **PASS** |
| `cd app && pnpm test` | **PASS** — vitest **497** / **82** files (Phase 40 과 동일 — 신규 `it()` 없음, 주석만 추가) |
| `cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee` | **PASS — 584**(Rust 미변경) |
| `cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings` | **PASS**(Rust 미변경) |

### 이 호스트에서 여전히 PARTIAL 인 것

- 앱 크레이트는 이 호스트에서 컴파일되지 않는다(`gio-sys`/`pkg-config`) — 이 슬라이스는 TS/TSX
  전용이라 애초에 영향받지 않는다.

### 안 건드린 것 (의도적)

- Com/Relay/Play 가 쓰는 브러시 선택(Phase 31/32 배선) — 전혀 바꾸지 않았다.
- `lib/color.ts`, PowerTab, SlideToUnlock, CompareDialog, Rust — 손대지 않았다.
- DeviceCard/DeviceHeader 의 레이아웃, 상태 색, Play/Stop 버튼 TODO — 그대로.
- ARM64, 운영시간 뒤로 버튼, `PasswordVault`, 골든 COM, 필드 파일럿, §11 Play/Stop 커맨드,
  자동동기화 카운트다운, Segoe 폰트 번들링 — 손대지 않았다.
- 커밋/푸시하지 않았다.

### 변경 파일 목록

| 파일 | 변경 |
|---|---|
| `app/src/routes/dashboard/DeviceCard.tsx` | `IndicatorRow` 의 `active?`/`color?` → `color: string` 필수, 죽은 `bg-green-500`/보더 Tailwind 분기 삭제 |
| `app/src/routes/device-detail/DeviceHeader.tsx` | 같은 `IndicatorRow` 정리 + 이제 안 쓰는 `cn` import 삭제 |
| `app/src/routes/dashboard/DeviceCard.test.tsx` | Com 도트 테스트에 주석 1줄 추가(죽은 폴백 제거 기록) — 어서션 내용 무변경 |
| `app/src/routes/device-detail/DeviceHeader.test.tsx` | 같은 주석 1줄 추가 — 어서션 내용 무변경 |
| `docs/migration-status.md` | 요약 Phase 41 항목 + §6 "대시보드 — 장치 카드 그리드"/"장치 상세 — 헤더 / 상태 도트" 행 + 이 절 |
| `docs/parity-checklist.md` | 해당 행의 "죽은 `bg-green-500` 폴백 남음" 메모 제거(있던 경우) |

### English summary

Phases 31–32 wired every Com/Relay/Play `IndicatorRow` call site to theme brush helpers, but both
local `IndicatorRow` helpers (`DeviceCard.tsx`, `DeviceHeader.tsx`) still accepted an optional
`color?: string` plus an unused `active?: boolean`, falling back to `active ? "bg-green-500" :
"bg-[hsl(var(--border))]"` whenever `color` was omitted — dead in practice (no caller ever passes
`active`) but a trap if someone later forgot `color` and silently got green back. Made `color` a
required `string` on both helpers, deleted the `active`/Tailwind fallback branch entirely, and
kept only the active visual path (`style={{ backgroundColor: color }}` on the same-sized dot
`<span>`). `DeviceHeader.tsx`'s `cn` import became unused once its branch was removed (`cn` was
only ever called inside that file's `IndicatorRow`) and was deleted; `DeviceCard.tsx` keeps `cn`
since its root `<div>` className still uses it. All six call sites (Com/Relay/Play ×2 files)
already passed only `color=`, so no call-site changes were needed — `boolToColorBrush`/
`powerStatusBrush`/`powerStatusDangerBrush`/`motionStateBrush` all return plain `string`, matching
the new required prop. Existing theme-token and `not.toMatch(/bg-green-500/)` assertions in both
test files are unchanged (behavior is identical); added one comment line per file noting the dead
fallback's removal rather than a new test suite. Claude could not run `pnpm` in this session
(permission denied, non-interactive) — orchestrator measured 2026-10-02 ~12:28 KST: typecheck/lint
PASS, vitest **497**/82, cargo **584**, clippy clean.

## Phase 42 verification (ServerPane/DevicePane 패널 보더 테마 토큰 배선)

`OperatingHoursSyncPage.xaml` ThemeDictionaries 는 각 pane 의 두꺼운 상단 보더
(`BorderThickness="1,3,1,1"` + `BorderBrush={ThemeResource Ops*PanelBorderBrush}`)를
`OpsServerPanelBorderBrush`/`OpsDevicePanelBorderBrush` 로 정의하는데, React 는 라이트 전용
Tailwind 하드코딩(`border-t-[#22c55e]`/`border-t-[#60a5fa]`)을 쓰고 있었다. 서버는 라이트·다크
둘 다 `#22c55e` 라 우연히 맞았지만, 장치는 라이트 `#60a5fa`/다크 `#3b82f6` 로 달라 React 장치
패널이 다크 모드에서도 `#60a5fa` 를 칠하는 진짜 패리티 갭이었다.

### 구현 요약

1. **`app.css`**: `:root` 에 `--ops-server-panel-border: #22c55e` / `--ops-device-panel-border:
   #60a5fa`, `.dark` 에 `--ops-server-panel-border: #22c55e`(동일) / `--ops-device-panel-border:
   #3b82f6` 를 추가했다. 값은 전부 `OperatingHoursSyncPage.xaml` ThemeDictionaries `Light`/`Dark`
   딕셔너리에서 그대로 가져왔다(새 hex 없음).
2. **`ServerPane.tsx`**: 루트 `<section>` 의 `border-t-[#22c55e]` → `border-t-[var(--ops-server-panel-border)]`.
3. **`DevicePane.tsx`**: 루트 `<section>` 의 `border-t-[#60a5fa]` → `border-t-[var(--ops-device-panel-border)]`.
   두 call site 모두 Phase 38 `SlideToUnlock.tsx` 의 `via-[var(--slide-lock-shimmer)]` 와 같은
   Tailwind arbitrary-var 클래스 패턴을 재사용했다 — `lib/color.ts` 의 `var(--token)` 문자열 +
   인라인 `style` 패턴 대신 className 쪽이 기존 border/rounded 유틸리티와 한 클래스 문자열에
   자연스럽게 붙는다.
4. 레이아웃(`border` + `border-t-2`), 타이틀, 버튼, day 에디터, 배지, diff 하이라이트, store 배선,
   Rust 는 전혀 건드리지 않았다.

### 테스트

- `ServerPane.test.tsx` / `DevicePane.test.tsx` 에 각각 작은 `describe` 블록을 추가해 루트
  `<section>` 의 `className` 이 새 토큰 클래스(`border-t-[var(--ops-server-panel-border)]` /
  `border-t-[var(--ops-device-panel-border)]`)를 포함하고 옛 하드코딩 hex(`#22c55e`/`#60a5fa`)를
  더 이상 포함하지 않는지 확인한다.
- 기존 ServerPane 캐시 배너 테스트, DevicePane diff 하이라이트/상태 배지 테스트는 전혀 건드리지
  않았다(동작 불변).
- Claude 세션은 `pnpm` 권한 거부로 `typecheck`/`lint`/`test` 를 자체 실행하지 못했다(비대화형
  세션, 승인 요청이 거부됨). 오케스트레이터가 실측했다(2026-10-02 ~12:45 KST).

### Measured counts (오케스트레이터 실측 — 2026-10-02 ~12:45 KST)

```bash
cd app && pnpm typecheck && pnpm lint && pnpm test
cd app/src-tauri && cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee
cd app/src-tauri && cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings
```

| 명령 | 실측 |
|---|---|
| `cd app && pnpm typecheck` | **PASS** |
| `cd app && pnpm lint` | **PASS** |
| `cd app && pnpm test` | **PASS** — vitest **499** / **82** files (Phase 41 497 + ServerPane/DevicePane 보더 토큰 `it()` 2건) |
| `cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee` | **PASS — 584**(Rust 미변경) |
| `cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings` | **PASS**(Rust 미변경) |

### 이 호스트에서 여전히 PARTIAL 인 것

- 앱 크레이트는 이 호스트에서 컴파일되지 않는다(`gio-sys`/`pkg-config`) — 이 슬라이스는 TS/TSX
  전용이라 애초에 영향받지 않는다.

### 안 건드린 것 (의도적)

- `CompareDialog`, `OpsServerAccentBrush`/`OpsDeviceAccentBrush`, 로드 버튼 채우기, SERVER·DEVICE
  캡션 칩 — 패널 보더와 다른 역할의 토큰이라 이번 슬라이스에서 손대지 않았다.
- `DeviceCard`/`DeviceHeader`/`PowerTab`/`SlideToUnlock`/Segoe 폰트 번들링, Rust — 손대지 않았다.
- ARM64, 운영시간 뒤로 버튼, `PasswordVault`, 골든 COM, 필드 파일럿, §11 Play/Stop 커맨드,
  자동동기화 카운트다운, Serial 모니터 StatusBar LIVE 배지, RailIndicators/ConnectionPopover
  `hsl(142_71%_45%)` — 손대지 않았다.
- 커밋/푸시하지 않았다.

### 변경 파일 목록

| 파일 | 변경 |
|---|---|
| `app/src/app.css` | `:root`/`.dark` 에 `--ops-server-panel-border`/`--ops-device-panel-border` 토큰 추가 |
| `app/src/routes/operating-hours/ServerPane.tsx` | 루트 `<section>` `border-t-[#22c55e]` → `border-t-[var(--ops-server-panel-border)]` |
| `app/src/routes/operating-hours/DevicePane.tsx` | 루트 `<section>` `border-t-[#60a5fa]` → `border-t-[var(--ops-device-panel-border)]` |
| `app/src/routes/operating-hours/ServerPane.test.tsx` | 패널 보더 토큰 `describe` 블록 추가 |
| `app/src/routes/operating-hours/DevicePane.test.tsx` | 패널 보더 토큰 `describe` 블록 추가 |
| `docs/migration-status.md` | 요약 Phase 42 항목 + §6 "운영시간 — 서버 패널"/"운영시간 — 장치 패널" 행 + 이 절 |
| `docs/parity-checklist.md` | 서버/장치 패널 행에 다크 모드 `#3b82f6` 패리티 메모 추가 |

### English summary

`OperatingHoursSyncPage.xaml` defines each pane's thick top border via
`OpsServerPanelBorderBrush`/`OpsDevicePanelBorderBrush` ThemeDictionaries, but React hardcoded
light-theme-only Tailwind hexes (`border-t-[#22c55e]`/`border-t-[#60a5fa]`). Server happens to match
both themes (`#22c55e`), but Device differs — light `#60a5fa` vs. dark `#3b82f6` — so React's Device
pane painted the wrong color in dark mode, a real parity gap. Added `--ops-server-panel-border` /
`--ops-device-panel-border` to both `:root` and `.dark` in `app.css` (values copied verbatim from
the XAML `Light`/`Dark` dictionaries), then swapped each pane root's hardcoded `border-t-[...]`
class for `border-t-[var(--ops-...-panel-border)]`, reusing the Tailwind arbitrary-var class pattern
already established by Phase 38's `via-[var(--slide-lock-shimmer)]`. Added one small assertion per
pane confirming the root `<section>` carries the new token class and no longer contains the old
hex literal. Did not touch layout, titles, buttons, day editors, badges, diff highlighting, store
wiring, or Rust. Claude could not run `pnpm` in this session (permission denied, non-interactive) —
orchestrator measured 2026-10-02 ~12:45 KST: typecheck/lint PASS, vitest **499**/82, cargo **584**,
clippy clean.

## Phase 43 verification (ServerPane/DevicePane 악센트 Foreground 테마 토큰 배선)

오케스트레이터 인벤토리(2026-10-02 ~12:45 KST)는 `ServerPane.tsx`/`DevicePane.tsx` 에 하드코딩
악센트 hex 잔여가 없다고 확인했지만, 그건 애초에 해당 XAML 악센트 표면(SERVER/DEVICE 캡션 칩,
Load/Send-one 버튼 Foreground)이 React 로 전혀 이식되지 않았기 때문이었다. `OperatingHoursSyncPage.xaml`
ThemeDictionaries 의 `OpsServerAccentBrush`(라이트 `#16a34a`/다크 `#4ade80`)/`OpsDeviceAccentBrush`
(라이트 `#2563eb`/다크 `#60a5fa`)는 SERVER·UI/DEVICE 캡션 칩 Foreground, Load/Send-one 버튼
Foreground, 그리고 서버 pane 의 출처 `Ellipse` Fill 에 쓰인다.

### 구현 요약

1. **`app.css`**: `:root` 에 `--ops-server-accent: #16a34a` / `--ops-device-accent: #2563eb`,
   `.dark` 에 `--ops-server-accent: #4ade80` / `--ops-device-accent: #60a5fa` 를 Phase 42 패널
   보더 토큰 바로 옆에 추가했다. 값은 전부 `OperatingHoursSyncPage.xaml` ThemeDictionaries
   `Light`/`Dark` 딕셔너리에서 그대로 가져왔다(새 hex 없음).
2. **`ServerPane.tsx`**: 헤더에 리터럴 `"SERVER · UI"` 캡션 칩(`<span>`, XAML 정적 배경 `#223a2b`
   그대로 복사 + `text-[var(--ops-server-accent)]`)을 `h2` 앞에 추가했다. Load 버튼에
   `border-[var(--ops-server-panel-border)] text-[var(--ops-server-accent)]` 클래스를 추가했다
   (XAML Load 버튼은 `BorderBrush={ThemeResource OpsServerPanelBorderBrush}` +
   `Foreground={ThemeResource OpsServerAccentBrush}`). Push 버튼은 XAML 에서도 악센트가 없어
   그대로 뒀다.
3. **`DevicePane.tsx`**: 헤더에 리터럴 `"DEVICE"` 캡션 칩(정적 배경 `#1d3149` +
   `text-[var(--ops-device-accent)]`)을 `h2` 앞에 추가했다. Send-one 버튼에
   `border-[var(--ops-device-panel-border)] text-[var(--ops-device-accent)]` 클래스를 추가했다.
   Send-all/Compare 버튼은 XAML 에서도 악센트가 없어 그대로 뒀다.
4. 서버 pane 출처 `Ellipse`(`OpsServerAccentBrush` Fill, 6×6)는 캐시 배너 레이아웃을 흔들 위험이
   있어 이번 슬라이스에서는 생략했다(가이드의 "Skip the Ellipse if it forces layout churn" 조항).
5. `Button`/`cn()` 은 className 을 그대로 이어붙이는 단순 join 이라(`lib/cn.ts`), `outline` variant
   가 색을 지정하지 않는 두 버튼에 `text-[var(--ops-...-accent)]` 를 추가해도 충돌이 없다.
6. 레이아웃, 타이틀 텍스트, day 에디터, 배지, diff 하이라이트, Push/Send-all/Compare 버튼,
   CompareDialog, store 배선, Rust 는 전혀 건드리지 않았다.

### 테스트

- `ServerPane.test.tsx` / `DevicePane.test.tsx` 에 각각 작은 `describe` 블록을 추가해 캡션 칩과
  Load/Send-one 버튼의 `className` 이 `text-[var(--ops-server-accent)]`/`text-[var(--ops-device-accent)]`
  를 포함하는지 확인한다.
- 기존 ServerPane 캐시 배너 테스트, DevicePane diff 하이라이트/상태 배지/패널 보더 테스트는 전혀
  건드리지 않았다(동작 불변).
- Claude 세션은 `pnpm` 권한 거부로 `typecheck`/`lint`/`test` 를 자체 실행하지 못했다(비대화형
  세션, 승인 요청이 거부됨). 오케스트레이터가 실측했다(2026-10-02 ~13:05 KST). Load/Send-one
  버튼 assertion 이 i18n 키 문자열(`OperatingHours_Server_LoadButton` /
  `OperatingHours_Device_SendOne`)을 그대로 찾아 실패했으므로, Phase 14a 스타일로 한국어
  `getByRole("button", { name: "서버에서 불러오기" | "이 장치에 보내기" })` 매처로만 고쳤다
  (구현 로직 변경 없음).

### Measured counts (오케스트레이터 실측 — 2026-10-02 ~13:05 KST)

```bash
cd app && pnpm typecheck && pnpm lint && pnpm test
cd app/src-tauri && cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee
cd app/src-tauri && cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings
```

| 명령 | 실측 |
|---|---|
| `cd app && pnpm typecheck` | **PASS** |
| `cd app && pnpm lint` | **PASS** |
| `cd app && pnpm test` | **PASS** — vitest **503** / **82** files (Phase 42 499 + 캡션/버튼 악센트 `it()` 4건) |
| `cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee` | **PASS — 584**(Rust 미변경) |
| `cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings` | **PASS**(Rust 미변경) |

### 이 호스트에서 여전히 PARTIAL 인 것

- 앱 크레이트는 이 호스트에서 컴파일되지 않는다(`gio-sys`/`pkg-config`) — 이 슬라이스는 TS/TSX
  전용이라 애초에 영향받지 않는다.

### 안 건드린 것 (의도적)

- 출처 `Ellipse`(`OpsServerAccentBrush` 6×6 dot) — 레이아웃 변경 위험으로 생략.
- Push/Send-all/Compare 버튼, `CompareDialog`, day 에디터, 배지, diff 하이라이트, 패널 보더
  토큰(Phase 42) — 이번 슬라이스 범위 밖.
- `DeviceCard`/`DeviceHeader`/`PowerTab`/`SlideToUnlock`/Segoe 폰트 번들링, Rust — 손대지 않았다.
- ARM64, 운영시간 뒤로 버튼, `PasswordVault`, 골든 COM, 필드 파일럿, §11 Play/Stop 커맨드,
  자동동기화 카운트다운, Serial 모니터 StatusBar LIVE 배지, RailIndicators/ConnectionPopover
  `hsl(142_71%_45%)` — 손대지 않았다.
- 커밋/푸시하지 않았다.

### 변경 파일 목록

| 파일 | 변경 |
|---|---|
| `app/src/app.css` | `:root`/`.dark` 에 `--ops-server-accent`/`--ops-device-accent` 토큰 추가 |
| `app/src/routes/operating-hours/ServerPane.tsx` | SERVER 캡션 칩 추가 + Load 버튼 Foreground/Border 토큰 배선 |
| `app/src/routes/operating-hours/DevicePane.tsx` | DEVICE 캡션 칩 추가 + Send-one 버튼 Foreground/Border 토큰 배선 |
| `app/src/routes/operating-hours/ServerPane.test.tsx` | 악센트 토큰 `describe` 블록 추가 |
| `app/src/routes/operating-hours/DevicePane.test.tsx` | 악센트 토큰 `describe` 블록 추가 |
| `docs/migration-status.md` | 요약 Phase 43 항목 + §6 "운영시간 — 서버 패널"/"운영시간 — 장치 패널" 행 + 이 절 |
| `docs/parity-checklist.md` | 서버/장치 패널 행에 악센트 Foreground 패리티 메모 추가 |

### English summary

The orchestrator's inventory confirmed no leftover hardcoded accent hexes in `ServerPane.tsx`/
`DevicePane.tsx`, but that was because the XAML accent surfaces themselves — the SERVER/DEVICE
caption chips and the Load/Send-one button foregrounds — had never been ported, not because a
hex literal needed replacing. `OperatingHoursSyncPage.xaml`'s `OpsServerAccentBrush` (light
`#16a34a`/dark `#4ade80`) and `OpsDeviceAccentBrush` (light `#2563eb`/dark `#60a5fa`) drive those
chip/button foregrounds plus the server pane's source-origin `Ellipse` fill. Added
`--ops-server-accent`/`--ops-device-accent` to both `:root` and `.dark` in `app.css` (values
copied verbatim from the XAML dictionaries, placed next to Phase 42's panel-border tokens), then
added a literal `"SERVER · UI"`/`"DEVICE"` caption chip to each pane header (copying the XAML's
static chip background hex as a literal, with only the foreground wired to the new token) and
wired the Load (ServerPane) / Send-one (DevicePane) button foreground + border to the matching
accent/panel-border tokens, reusing the Tailwind arbitrary-var class pattern from Phase 38/42.
Skipped the server pane's source-origin dot per the task's own guidance to avoid layout churn.
Left Push/Send-all/Compare buttons, day editors, badges, diff highlighting, CompareDialog, store
wiring, and Rust untouched. Added one small assertion per pane confirming the chip and
Load/Send-one button carry the new accent token class. Claude could not run `pnpm` in this
session (permission denied, non-interactive) — orchestrator measured 2026-10-02 ~13:05 KST:
typecheck/lint PASS, vitest **503**/82 (also fixed Load/Send-one assertions to Korean
`getByRole` matchers after i18n key literals failed), cargo **584**, clippy clean.

## Phase 44 verification (StatusBar LIVE 배지 → `--conn-success-fg` 테마 토큰 배선)

오케스트레이터 인벤토리(2026-10-02 ~13:05 KST)는 `SerialMonitorPage.xaml:324-328` 의 LIVE
`Ellipse`/`TextBlock` 이 둘 다 `{ThemeResource SystemFillColorSuccessBrush}` 인데,
`StatusBar.tsx` 는 LIVE 글자와 6px 점 모두 Tailwind `hsl(142_71%_45%)` 를 하드코딩한다고
확인했다. Phase 34 가 이미 그 Fluent 성공색을 `app.css` 에 `--conn-success-fg`(라이트
`#0f7b0f`/다크 `#6ccb5f`, MotorGrid OK 배지 Foreground 용)로 추가해 둔 터라, 새 토큰 없이
`StatusBar.tsx` 의 두 클래스만 그 토큰으로 바꾸면 되는 슬라이스였다.

### 구현 요약

1. **`StatusBar.tsx`**: LIVE `<span>` 의 `text-[hsl(142_71%_45%)]` 를
   `text-[var(--conn-success-fg)]` 로, 안쪽 6px 점의 `bg-[hsl(142_71%_45%)]` 를
   `bg-[var(--conn-success-fg)]` 로 바꿨다(Phase 38/42/43 과 같은 Tailwind arbitrary-var
   클래스 패턴 — MotorGrid/PowerTab 처럼 인라인 `style` 대신 className 유지). 일시정지 배지
   (`text-[hsl(var(--primary))]`), TX/RX/Total 카운터, "카운터 초기화" 버튼, 레이아웃, i18n 키는
   전혀 건드리지 않았다.
2. `app.css` 에 토큰을 추가하지 않았다 — `--conn-success-fg` 는 Phase 34 가 이미 넣었고 값도
   그대로 맞다.
3. `RailIndicators.tsx`/`ConnectionPopover.tsx` 의 같은 하드코딩 `hsl(142_71%_45%)` 는 이번
   슬라이스 범위 밖이라 손대지 않았다(오케스트레이터 인벤토리가 "다음 후보"로 명시).

### 테스트

- `SerialMonitorPage.test.tsx` 의 기존 "opens on the Serial tab with an empty log and live
  counters" 테스트에 LIVE 배지 엘리먼트를 잡아 `className` 이 `text-[var(--conn-success-fg)]`
  를 포함하고 `142_71` 문자열을 더는 포함하지 않는지 확인하는 두 줄을 추가했다. 별도
  `StatusBar.test.tsx` 파일은 만들지 않았다(기존 통합 테스트에 끼워 넣는 게 더 작은 diff).
- 기존 LIVE 텍스트 존재/일시정지/카운터 테스트는 그대로 통과해야 한다(동작 불변, 클래스 값만
  교체).

### Measured counts (오케스트레이터 실측 — 2026-10-02 ~13:31 KST)

Claude 세션은 `pnpm` 권한이 거부되어 자체 검증하지 못했다. 오케스트레이터가 아래 명령을
실측했다(투영치 아님).

```bash
cd app && pnpm typecheck && pnpm lint && pnpm test
cd app/src-tauri && cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee
cd app/src-tauri && cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings
```

| 명령 | 실측 |
|---|---|
| `cd app && pnpm typecheck` | **PASS** |
| `cd app && pnpm lint` | **PASS** |
| `cd app && pnpm test` | **PASS** — vitest **503** / **82** files (`it()` 신규 0건; LIVE 토큰 assertion 2줄만 추가) |
| `cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee` | **PASS — 584**(Rust 미변경) |
| `cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings` | **PASS**(Rust 미변경) |

### 안 건드린 것 (의도적)

- `RailIndicators.tsx`/`ConnectionPopover.tsx` 의 같은 하드코딩 `hsl(142_71%_45%)` — 범위 밖,
  다음 후보.
- 일시정지 배지(`--primary`), 카운터, "카운터 초기화" 버튼, 레이아웃, 드롭된 정적 "연결됨" 점
  재도입 — 전혀 건드리지 않았다.
- `--conn-success` (Ready/ON/unlocked 악센트) — 다크 hex 가 우연히 같아도 역할이 달라 재사용하지
  않았다.
- ARM64, 운영시간 뒤로 버튼, `PasswordVault`, 골든 COM, 필드 파일럿, §11 Play/Stop 커맨드,
  자동동기화 카운트다운, Segoe 폰트 번들링, Rust — 손대지 않았다.
- 커밋/푸시하지 않았다.

### 변경 파일 목록

| 파일 | 변경 |
|---|---|
| `app/src/routes/serial-monitor/StatusBar.tsx` | LIVE 글자/점 `hsl(142_71%_45%)` → `var(--conn-success-fg)` |
| `app/src/routes/serial-monitor/SerialMonitorPage.test.tsx` | LIVE 배지 토큰 클래스 assertion 2줄 추가 |
| `docs/migration-status.md` | 요약 Phase 44 항목 + §6 "시리얼 모니터 — 툴바/검색/내보내기" 행 + 이 절 |
| `docs/parity-checklist.md` | 같은 행에 Phase 44 메모 추가 |

### English summary

The orchestrator's inventory confirmed `SerialMonitorPage.xaml:324-328`'s LIVE `Ellipse`/
`TextBlock` both bind `SystemFillColorSuccessBrush`, while `StatusBar.tsx` hardcoded Tailwind
`hsl(142_71%_45%)` on both the LIVE text and its 6px dot. Phase 34 had already added the
matching `--conn-success-fg` token (light `#0f7b0f`/dark `#6ccb5f`) for MotorGrid's OK badge, so
this slice only swapped `StatusBar.tsx`'s two classes to `text-[var(--conn-success-fg)]`/
`bg-[var(--conn-success-fg)]` — no new token, reusing the Phase 38/42/43 Tailwind arbitrary-var
class pattern. Left the paused badge, counters, clear-counts button, layout, and the
`RailIndicators.tsx`/`ConnectionPopover.tsx` instances of the same hardcoded green untouched
(next candidate, out of scope here). Added two assertion lines to the existing
`SerialMonitorPage.test.tsx` "opens on the Serial tab" test checking the LIVE badge's className
carries the new token and no longer contains `142_71`. Claude could not run `pnpm` in this
session (permission denied, non-interactive). Orchestrator measured 2026-10-02 ~13:31 KST:
typecheck/lint PASS, vitest **503**/82, cargo **584**, clippy clean.

## Phase 45 verification (RailIndicators + ConnectionPopover 하드코딩 초록 → `--conn-success-fg` 테마 토큰 배선)

오케스트레이터 인벤토리(2026-10-02 ~13:31 KST)는 Phase 44 가 끝낸 뒤에도 셸 크롬에
`hsl(142_71%_45%)` 하드코딩이 두 곳 남아 있다고 확인했다 — `RailIndicators.tsx:32` 의 활성 점,
`ConnectionPopover.tsx:85` 의 연결됨 `<Plug>`. Phase 44 의 StatusBar LIVE 배지와 달리, 이 두
표면의 WinUI 소스는 **깨끗한 1:1 `SystemFillColorSuccessBrush` ThemeResource 바인딩이 아니다**:

- `UI/ViewModels/SettingsViewModel.cs:70-72` 의 `ConnectionStatusBrush` 는 연결됨 `Color.FromArgb(255,
  76, 201, 128)`(`#4CC980`)/연결 끊김 회색을 **코드에서 직접 생성**한다(ThemeResource 아님).
- `MainWindow.xaml.cs:21-25` 의 트래픽 브러시 상수도 하드코딩이다 — `RxActiveTrafficBrush`
  `#33D1C4`(청록)/`TxActiveTrafficBrush` `#FFA33A`(주황)/`ServerOnlineBrush` `#4CD964`(초록). 게다가
  WinUI 는 RX/TX/Server 세 종류를 별도 멀티닷(`MainWindow.xaml:167-242`)으로 그리는데, React
  `RailIndicators.tsx` 는 파일 헤더 주석이 명시하듯 이미 Serial/Server 두 점으로 의도적으로
  단순화했다 — 이번 슬라이스가 그 단순화를 되돌리지는 않는다.

오케스트레이터 결정: 그래도 Phase 34/44 가 이미 `app.css` 에 둔 Fluent 성공 **Foreground** 토큰
`--conn-success-fg`(라이트 `#0f7b0f`/다크 `#6ccb5f`, `SystemFillColorSuccessBrush`)로 두 곳을
통일한다 — 새 토큰(`--rail-active`/`--conn-plug` 등)을 만들지 않고, Ready/ON 악센트인
`--conn-success`(역할이 다름)도 재사용하지 않는다.

### 구현 요약

1. **`RailIndicators.tsx`**: `Dot` 의 active 분기 `bg-[hsl(142_71%_45%)]` 를
   `bg-[var(--conn-success-fg)]` 로 바꿨다. idle 분기(`bg-[hsl(var(--muted-foreground))]`),
   레이아웃, 라벨, `useTrafficEvents`/`useTrafficStore` 배선은 전혀 건드리지 않았다.
2. **`ConnectionPopover.tsx`**: 연결됨 `<Plug>` 의 `text-[hsl(142_71%_45%)]` 를
   `text-[var(--conn-success-fg)]` 로 바꿨다. 연결 끊김 `<Unplug>`, 트리거 버튼 크롬, 다이얼로그
   레이아웃, 포트 Select, 연결/연결해제, 가상 모드는 전혀 건드리지 않았다.
3. `app.css` 에 새 토큰을 추가하지 않았다 — `--conn-success-fg` 는 Phase 34 가 이미 넣었다.

### 테스트

- `app/src/shell/RailIndicators.test.tsx` **신규 파일**(기존에 전용 테스트가 없었다 — §7 "트래픽
  인디케이터 감쇠" 행이 이미 그 공백을 지적해 뒀다): `@tauri-apps/api/event`'s `listen` 을 모킹하고
  `useTrafficStore.setState({ serialActive: true })` 로 활성 상태를 만든 뒤 렌더, 첫 점의
  `className` 이 `bg-[var(--conn-success-fg)]` 를 포함하고 `142_71` 을 더는 포함하지 않는지
  확인하는 `it()` 1건.
- `ConnectionPopover.test.tsx` 의 기존 "connects to the selected port" 테스트에 두 줄 추가 —
  연결 성공 후 트리거 버튼 안의 `<svg>`(Plug 아이콘) `class` 속성이 `text-[var(--conn-success-fg)]`
  를 포함하고 `142_71` 을 포함하지 않는지 확인. 새 `it()` 블록은 만들지 않고 기존 케이스에 끼워
  넣었다(더 작은 diff).
- 두 파일 모두 vitest 파일 수 변화: `RailIndicators.test.tsx` 신규 1개 파일 + `it()` 1건,
  `ConnectionPopover.test.tsx` 는 기존 `it()` 6건 그대로(신규 assertion 2줄만 기존 테스트 안에 추가).

### Measured counts

Claude 세션은 `pnpm` 권한이 거부되어(비대화형, non-interactive) 자체 실행하지 못했다.
오케스트레이터가 2026-10-02 ~13:38 KST 에 직접 실측했다:

```bash
cd app && pnpm typecheck && pnpm lint && pnpm test
cd app/src-tauri && cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee
cd app/src-tauri && cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings
```

| 명령 | 상태 |
|---|---|
| `cd app && pnpm typecheck` | **PASS** (오케스트레이터 실측 2026-10-02 ~13:38 KST) |
| `cd app && pnpm lint` | **PASS** |
| `cd app && pnpm test` | **PASS** — vitest **504** / **83** files (Phase 44 503/82 + `RailIndicators.test.tsx` 신규 파일 1개·`it()` 1건; `ConnectionPopover.test.tsx` 는 기존 6건 안에 assertion 2줄만 추가해 `it()` 수 불변) |
| `cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee` | **PASS** — **584** (Rust 미변경) |
| `cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings` | **PASS** — clean |

`rg '142_71' app/src` 실측: `ConnectionPopover.test.tsx`/`RailIndicators.test.tsx`/
`SerialMonitorPage.test.tsx` 의 `not.toContain("142_71")` 어서션 문자열 3건만 남는다 — 실제 하드코딩
클래스(`bg-[hsl(142_71%_45%)]`/`text-[hsl(142_71%_45%)]`)는 더 이상 없다.

### 안 건드린 것 (의도적)

- WinUI RX 청록/TX 주황/서버 초록 멀티닷 복원, React 의 Serial/Server 2-점 단순화 — 범위 밖.
- `ConnectionStatusBrush`/`BoolToColorBrushConverter` 를 쓰는 `SettingsPage.xaml:96-109`(Settings
  페이지의 다른 연결 표시 경로) — 이 크롬 슬라이스 범위 밖.
- `--conn-success`(Ready/ON/unlocked 악센트) — 다크 hex 가 우연히 비슷해도 역할이 달라 재사용하지
  않았다.
- 새 토큰(`--rail-active`/`--conn-plug` 등) — 만들지 않았다.
- ConnectionPopover 의 connect/disconnect/port-list/가상모드 로직, 레이아웃, StatusBar(Phase 44
  완료), Rust, ARM64, `PasswordVault`, 골든 COM, 필드 파일럿, §11 Play/Stop 커맨드, 자동동기화
  카운트다운, Segoe 폰트 번들링 — 전혀 건드리지 않았다.
- 커밋/푸시하지 않았다(오케스트레이터가 커밋).

### 변경 파일 목록

| 파일 | 변경 |
|---|---|
| `app/src/shell/RailIndicators.tsx` | 활성 점 `hsl(142_71%_45%)` → `var(--conn-success-fg)` |
| `app/src/shell/ConnectionPopover.tsx` | 연결됨 Plug `hsl(142_71%_45%)` → `var(--conn-success-fg)` |
| `app/src/shell/RailIndicators.test.tsx` | 신규 — 활성 점 토큰 assertion 1건 |
| `app/src/shell/ConnectionPopover.test.tsx` | 기존 "connects to the selected port" 케이스에 Plug 토큰 assertion 2줄 추가 |
| `docs/migration-status.md` | 요약 Phase 45 항목 + §5 세 행(연결 상태 버튼/시리얼·서버 트래픽 인디케이터) + 이 절 |

### English summary

The orchestrator's inventory found two hardcoded `hsl(142_71%_45%)` success greens still left in
shell chrome after Phase 44: `RailIndicators.tsx:32`'s active dot and `ConnectionPopover.tsx:85`'s
connected `<Plug>`. Unlike Phase 44's StatusBar LIVE badge, neither WinUI source is a clean 1:1
`SystemFillColorSuccessBrush` ThemeResource bind: `SettingsViewModel.cs:70-72`'s
`ConnectionStatusBrush` hardcodes ARGB (`#4CC980` connected / gray disconnected) in code, and
`MainWindow.xaml.cs:21-25`'s traffic brush constants are also hardcoded (`RxActiveTrafficBrush`
`#33D1C4` teal, `TxActiveTrafficBrush` `#FFA33A` orange, `ServerOnlineBrush` `#4CD964` green) across
a WinUI multi-dot RX/TX/Server layout that React's `RailIndicators.tsx` already intentionally
simplified into two dots (Serial/Server), per its header comment — this slice does not restore
that multi-dot chrome. The orchestrator's call was to unify both surfaces on the existing
`--conn-success-fg` token (light `#0f7b0f`/dark `#6ccb5f`) from Phase 34/44 rather than invent a
new token or reuse `--conn-success` (different role — Ready/ON). Swapped exactly the two classes;
left idle dots, layout, connect/disconnect/port-list/virtual-mode logic, and StatusBar (Phase 44)
untouched. Added a new `RailIndicators.test.tsx` (one `it()`, asserting the active dot's className
carries the token and no longer contains `142_71`) since no dedicated test file existed before, and
two assertion lines inside `ConnectionPopover.test.tsx`'s existing "connects to the selected port"
case for the Plug icon. Claude could not run `pnpm`/`cargo` in this session (permission denied,
non-interactive); the orchestrator measured 2026-10-02 ~13:38 KST: typecheck/lint PASS, vitest
**504**/83, cargo **584**, clippy clean. `rg '142_71' app/src` after this change finds only the
three `not.toContain("142_71")` assertion strings, no remaining hardcoded classes.

## Phase 46 verification (PacketRow/PacketsTab 하드코딩 파싱-오류 빨강 → `--conn-critical` 테마 토큰 배선)

오케스트레이터 인벤토리(2026-10-02 ~13:40 KST)는 Phase 45 가 셸의 마지막 `hsl(142_71%_45%)`
성공 초록을 닫은 뒤, 다음으로 작은 테마 배선 슬라이스가 Packets 탭의 파싱-오류 빨강
`hsl(0_72%_51%)` 세 곳(`PacketRow.tsx` 경고 ⚠·요약 텍스트, `PacketsTab.tsx` 상세 parseError)
이라고 확인했다. Phase 35 가 이미 PowerTab 에러 원에 Fluent `SystemFillColorCriticalBrush`
를 `--conn-critical`(라이트 `#c42b1c`/다크 `#ff99a4`)로 토큰화해 뒀으므로, 새 토큰
(`--packet-error`/`--serial-critical` 등)을 만들지 않고 그 토큰을 재사용한다.

### WinUI 대조 — Critical 브러시가 **없다**

- `SerialMonitorPage.xaml:187-202` 의 Packets `ListView.ItemTemplate` 은 `Summary` 에 바인딩된
  평범한 `TextBlock` 이고 에러 전용 Foreground 브러시가 없다. 선택된 패킷 상세의 `ParseError`
  TextBlock(L202)도 마찬가지로 기본 Foreground 그대로다.
- `HasParseError`(`SerialMonitorViewModel.cs:40`)는 필터링/카운트에만 쓰이지, Critical 브러시
  바인딩의 트리거가 아니다.
- 즉 이번 배선은 "WinUI ThemeResource 를 1:1 로 재현"이 아니라 "React 가 의도적으로 넣은
  빨강 어포던스(파싱 실패 행을 실제로 추적 가능하게 하는 UX 개선)의 색 소스를, 이미 존재하는
  Fluent Critical 토큰으로 통일"하는 것이다. `--conn-danger`(PowerStatus danger 경로)/
  `--conn-fault`(DeviceCard Fault)/`--conn-motor-error`(MotorErrorBrush 스트라이프)는 역할이
  달라 재사용하지 않았다.

### 구현 요약

1. **`PacketRow.tsx`**: 경고 `⚠` `<span>` 의 `text-[hsl(0_72%_51%)]` 와, parseError 가 있을 때
   요약 텍스트 분기의 같은 클래스를 둘 다 `text-[var(--conn-critical)]` 로 바꿨다.
   `directionColorClass` 분기, 선택 크롬, `onSelect`/레이아웃/아이콘 글리프는 손대지 않았다.
2. **`PacketsTab.tsx`**: 상세 패널 parseError `<p>` 의 같은 하드코딩을 동일하게 바꿨다. 필터,
   가상화, `decode_packet_hex` IPC, hex 덤프, 내보내기, StatusBar(Phase 44 완료)는 손대지
   않았다.
3. `app.css` 에 새 토큰을 추가하지 않았다 — `--conn-critical` 은 Phase 35 가 이미 넣었다.

### 테스트

- `PacketRow.test.tsx` 의 기존 "marks a frame the decoder rejected…" 케이스에 끼워 넣었다(새
  `it()` 블록을 만들지 않음): 경고 span 이 `text-[var(--conn-critical)]` 클래스를 갖는지,
  버튼 전체 `innerHTML` 에 같은 토큰 클래스가 있고 `0_72` 가 더는 없는지 확인하는 어서션을
  추가했다. 파일 수(83)·`it()` 수 변화 없음.
- `PacketsTab.tsx` 상세 parseError 에는 별도 어서션을 추가하지 않았다 — 깔끔하게 걸 수 있는
  기존 렌더 훅이 없어 새 테스트 스캐폴딩이 필요했고, 지침상 "깨끗한 훅이 없으면 큰 신규
  스위트를 만들지 말라"는 제약과 충돌해 범위를 `PacketRow.test.tsx` 확장으로만 좁혔다.

### Measured counts

오케스트레이터 실측(2026-10-02 ~13:56 KST). Claude 세션은 `pnpm` 권한 거부로 자체 실행하지
못했고, 아래는 오케스트레이터가 직접 측정한 값이다:

```bash
cd app && pnpm typecheck && pnpm lint && pnpm test
cd app/src-tauri && cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee
cd app/src-tauri && cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings
```

| 명령 | 상태 |
|---|---|
| `cd app && pnpm typecheck` | PASS |
| `cd app && pnpm lint` | PASS |
| `cd app && pnpm test` | PASS — vitest **504**/83 (기존 `it()` 안에 어서션만 추가, 새 파일/새 `it()` 없음) |
| `cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee` | PASS — **584** (Rust 미변경) |
| `cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings` | PASS — clean |

`rg '0_72' app/src` 실측: `PacketRow.test.tsx` 의 `not.toContain("0_72")` 어서션 문자열 1건만
남는다 — 실제 하드코딩 클래스(`text-[hsl(0_72%_51%)]`)는 더 이상 없다.

### 안 건드린 것 (의도적)

- Settings 페이지 ConnectionSection 플러그 아이콘 / `BoolToColorBrushConverter` / `#4CC980` —
  다음 후보, 이번 슬라이스 범위 밖.
- 파싱 오류 **카운트** 숫자(필터 바) — WinUI 가 색칠한 적 없는 표면에 Critical 색을 새로
  추가하지 않았다.
- `--conn-danger`/`--conn-fault`/`--conn-motor-error` 재사용 — 역할이 달라 피했다.
- 필터, 가상화, `decode_packet_hex` IPC, hex 덤프, 내보내기, StatusBar(Phase 44)/
  RailIndicators/ConnectionPopover(Phase 45) — 전혀 건드리지 않았다.
- Rust, ARM64, `PasswordVault`, 골든 COM, 필드 파일럿, §11 Play/Stop 커맨드, 자동동기화
  카운트다운, Segoe 폰트 번들링, WinUI RX 청록/TX 주황/멀티닷 복원 — 전혀 건드리지 않았다.
- 커밋/푸시하지 않았다(오케스트레이터가 커밋).

### 변경 파일 목록

| 파일 | 변경 |
|---|---|
| `app/src/routes/serial-monitor/PacketRow.tsx` | 경고 ⚠ + 요약 텍스트 `hsl(0_72%_51%)` → `var(--conn-critical)` (2곳) |
| `app/src/routes/serial-monitor/PacketsTab.tsx` | 상세 parseError `hsl(0_72%_51%)` → `var(--conn-critical)` (1곳) |
| `app/src/routes/serial-monitor/PacketRow.test.tsx` | 기존 "marks a frame the decoder rejected…" 케이스에 토큰 assertion 추가 |
| `docs/migration-status.md` | 요약 Phase 46 항목 + §6 "시리얼 모니터 — Packets 탭" 행 + 이 절 |
| `docs/parity-checklist.md` | "Packets 탭" 행에 Phase 46 토큰화 메모 추가 |

### English summary

The orchestrator's inventory found three hardcoded `hsl(0_72%_51%)` parse-error reds remaining in
the Packets tab after Phase 45 closed out shell success-green: `PacketRow.tsx`'s warning `⚠` span
and parse-error summary-text branch, and `PacketsTab.tsx`'s detail-pane parseError paragraph.
Phase 35 already tokenized Fluent `SystemFillColorCriticalBrush` as `--conn-critical` (light
`#c42b1c`/dark `#ff99a4`) for PowerTab's error ellipse, so this slice reuses that token rather than
inventing `--packet-error`/`--serial-critical`. Unlike a typical WinUI-parity wiring phase, the
WinUI source here has **no** Critical brush to re-bind: `SerialMonitorPage.xaml:187-202`'s Packets
`ListView.ItemTemplate` and selected-packet `ParseError` TextBlock both use default Foreground, and
`HasParseError` (`SerialMonitorViewModel.cs:40`) only drives filtering/counting. This is therefore a
"React-only hardcode → existing Fluent token" conversion, not a 1:1 ThemeResource port — documented
honestly rather than claimed as parity. Swapped exactly the three classes; left direction coloring,
selection chrome, filters, virtualization, `decode_packet_hex` IPC, hex dump, export, and
StatusBar/RailIndicators/ConnectionPopover (Phases 44–45) untouched. Did not reuse `--conn-danger`/
`--conn-fault`/`--conn-motor-error` (different roles) and did not add Critical coloring to the
parse-error count in the filter bar (a WinUI-parity surface React never colored). Extended the
existing `PacketRow.test.tsx` "marks a frame the decoder rejected…" case with token assertions
(asserting the warning span's className carries `text-[var(--conn-critical)]` and the row's
`innerHTML` no longer contains `0_72`) rather than adding a new `it()` block or new test file — file
count (83) and `it()` count unchanged. Claude could not run `pnpm`/`cargo` in this session
(permission denied, non-interactive). Orchestrator measured 2026-10-02 ~13:56 KST: typecheck/lint
PASS, vitest **504**/83, cargo **584**, clippy clean — unchanged from Phase 45 baseline as expected
(no Rust touched; assertions added inside an existing `it()`, no new file or new `it()`).
`rg '0_72' app/src` after this change finds only the one `not.toContain("0_72")` assertion string,
no remaining hardcoded classes.

## Phase 47 verification (설정 ConnectionSection 플러그 아이콘/상태 크롬 → `boolToColorBrush` 배선)

오케스트레이터 인벤토리(2026-10-02 ~13:57 KST)는 Phase 46 이 Packets 탭 빨강을 닫은 뒤,
Phase 45/46 문서가 명시적으로 미뤄 둔 다음 후보가 Settings 페이지 ConnectionSection 의
플러그 아이콘/`BoolToColorBrushConverter`/`#4CC980` 상태 크롬이라고 확인했다. Phase 19 가
이미 `lib/color.ts::boolToColorBrush`(`--conn-connected` #4CC980 / `--conn-disconnected`
#808080)와 `app.css` 토큰을 둬서 `color.test.ts` 로 단위 테스트까지 돼 있었고, DeviceCard/
DeviceHeader Com 점에도 쓰이고 있었다 — 다만 Settings 상태 줄 자체는 플러그 아이콘도 색도
없는 평범한 `<span className="text-sm">` 였다.

### WinUI 대조

- `SettingsPage.xaml:86-125` — `Background="{ThemeResource SystemControlBackgroundChromeMediumLowBrush}"`,
  `CornerRadius="4"`, `Padding="8,4"` 인 `Border` 안에 `ConnectedPlugIcon`/`DisconnectedPlugIcon`
  Viewbox(커스텀 `Path` 지오메트리, `IsConnectionActive` 로 상호 배타적 `Visibility`) +
  `ConnectionStatusText` Caption `TextBlock`.
- `ConnectionConverters.cs:12-23` `BoolToColorBrushConverter` — 연결됨 `FromArgb(255,76,201,128)`
  (`#4CC980`) / 끊김 `FromArgb(255,128,128,128)`(`#808080`), 플러그 Path 의 `Fill`/`Stroke` 에
  바인딩. 상태 텍스트 자체는 이 변환기를 쓰지 않는다 — 기본 Foreground 그대로.

### 구현 요약

1. **`ConnectionSection.tsx`**: lucide `Plug`/`Unplug`(ConnectionPopover 가 이미 쓰는 것과
   같은 아이콘, 새 SVG 지오메트리 없음) + `lib/color.ts::boolToColorBrush` import 추가.
   상태 줄의 `<span className="text-sm">...</span>` 를
   `<span className="inline-flex items-center gap-1.5 rounded bg-[hsl(var(--muted))] px-2 py-1">`
   칩으로 바꾸고, 그 안에 연결됨 → `<Plug size={14} style={{ color: boolToColorBrush(true) }} />`,
   끊김 → `<Unplug size={14} style={{ color: boolToColorBrush(false) }} />` 를 상태 텍스트
   앞에 넣었다. 상태 텍스트 자체(`t("Status_Connected")`/`t("Status_Disconnected")`)는 색을
   바꾸지 않았다 — WinUI Caption TextBlock 에 변환기가 안 걸리는 것과 동일.
   `bg-[hsl(var(--muted))]` 는 WinUI `SystemControlBackgroundChromeMediumLowBrush` 근사로
   기존 `--muted` 토큰을 재사용했다 — 새 `--chrome-medium-low` 토큰은 만들지 않았다.
   Field 행(포트/보드레이트/자동연결/가상모드), Connect/Disconnect 버튼, 에러
   `text-red-500` 문단, 연결/해제 핸들러는 전혀 손대지 않았다.
2. `app.css`/`lib/color.ts` 에 새 토큰·새 헬퍼를 추가하지 않았다 — Phase 19 가 이미 둔
   `--conn-connected`/`--conn-disconnected`/`boolToColorBrush` 그대로 재사용.
3. ConnectionPopover(Phase 45, `--conn-success-fg`)는 셸 전용 결정이라 건드리지 않았다 —
   Settings 는 원본 `BoolToColorBrushConverter` 호출부이므로 `--conn-connected` 를 쓴다.

### 테스트

- `ConnectionSection.test.tsx` 에 작은 `it()` 1개 추가(기존 "renders the port, baud rate..."
  케이스는 그대로 두고, 바로 옆에 새 블록): 기본(미연결) 렌더에서 `svg.lucide-unplug` 가
  존재하고 인라인 스타일 `color: var(--conn-disconnected)` 를 갖는지 확인. lucide-react
  는 `createLucideIcon.js` 에서 `lucide-${kebab-case(name)}` 클래스를 항상 붙이므로
  (`node_modules/lucide-react/dist/esm/createLucideIcon.js` 확인) 이 셀렉터는 안정적이다.
  `connectionStore` 를 연결 상태로 몰아 `Plug`/`--conn-connected` 를 추가로 검증하는
  것까지는 하지 않았다 — 지침상 "큰 신규 스위트를 만들지 말라" 는 제약에 맞춰 디스커넥트
  경로 하나로 범위를 좁혔다.

### Measured counts (오케스트레이터 실측 — 2026-10-02 ~14:12 KST)

Claude 세션은 `pnpm`/`cargo` 권한 거부로 자체 검증을 못 했고, 오케스트레이터가 실측했다.

```bash
cd app && pnpm typecheck && pnpm lint && pnpm test
cd app/src-tauri && cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee
cd app/src-tauri && cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings
```

| 명령 | 상태 |
|---|---|
| `cd app && pnpm typecheck` | PASS |
| `cd app && pnpm lint` | PASS |
| `cd app && pnpm test` | PASS — vitest **505**/83 (새 `it()` 1개 추가, 새 파일 없음) |
| `cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee` | PASS — **584** (Rust 미변경) |
| `cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings` | PASS — clean |

`rg 'boolToColorBrush' app/src/routes/settings/ConnectionSection.tsx` 실측: import 1건 +
사용 2건(연결됨/끊김).

### 안 건드린 것 (의도적)

- 에러 `text-red-500` 문단(`ConnectionSection`/`ConnectionPopover`/`DeviceDetailPage`/
  `PowerTab`/backend-settings) — `--conn-critical` 배선은 다음 후보, 범위 밖.
- `TitleBar.tsx` `hover:bg-red-500`.
- WinUI 커스텀 `Path` 플러그 지오메트리/Segoe 글리프 복원 — lucide 아이콘으로 대체.
- ConnectionPopover 를 `--conn-success-fg` 에서 `--conn-connected` 로 되돌리기 — Phase 45
  셸 결정은 그대로.
- Settings 의 XBee 연결 상태 크롬 — 여전히 BLOCKED, React ConnectionSection 에 없음.
- 연결/해제/포트 목록/보드레이트/자동연결/가상모드 로직, `connectionStore`, Rust — 전혀
  건드리지 않았다.
- 커밋/푸시하지 않았다(오케스트레이터가 커밋).

### 변경 파일 목록

| 파일 | 변경 |
|---|---|
| `app/src/routes/settings/ConnectionSection.tsx` | lucide `Plug`/`Unplug` + `boolToColorBrush` import; 상태 줄을 `bg-[hsl(var(--muted))]` 칩으로 감싸고 아이콘 색을 `boolToColorBrush` 로 배선 |
| `app/src/routes/settings/ConnectionSection.test.tsx` | 디스커넥트 상태 `Unplug`/`var(--conn-disconnected)` 어서션 `it()` 1개 추가 |
| `docs/migration-status.md` | 요약 Phase 47 항목 + §6 "설정 — 연결 섹션" 행 + 이 절 |
| `docs/parity-checklist.md` | "연결 섹션" 행에 Phase 47 메모 추가 |

### English summary

The orchestrator's inventory, after Phase 46 closed the Packets-tab parse-error reds, confirmed
the next candidate explicitly deferred by Phase 45/46 docs: Settings page ConnectionSection's
missing plug icon / `BoolToColorBrushConverter` / `#4CC980` status chrome. Phase 19 had already
added `lib/color.ts::boolToColorBrush` (`--conn-connected` #4CC980 / `--conn-disconnected`
#808080) with its own unit tests and DeviceCard/DeviceHeader call sites, but Settings'
`ConnectionSection.tsx` status row was still a bare `<span className="text-sm">` with no icon and
no color. WinUI's `SettingsPage.xaml:86-125` wraps `ConnectedPlugIcon`/`DisconnectedPlugIcon`
custom-Path Viewboxes plus a Caption status `TextBlock` in a
`SystemControlBackgroundChromeMediumLowBrush` `Border` (`CornerRadius="4"`, `Padding="8,4"`);
`ConnectionConverters.cs:12-23`'s `BoolToColorBrushConverter` binds the plug Path's `Fill`/`Stroke`
to the same ARGB pair, but the status text itself is never brush-bound. This slice reused lucide
`Plug`/`Unplug` (the same icons `ConnectionPopover` already imports — no new SVG geometry) and
`boolToColorBrush`, wrapping both the icon and the (unchanged, unchanged-foreground) status text in
a `bg-[hsl(var(--muted))]` chip — the closest existing token to
`SystemControlBackgroundChromeMediumLowBrush`, no new `--chrome-medium-low` token added. Unlike
Phase 45, which deliberately unified shell `ConnectionPopover`'s connected Plug onto
`--conn-success-fg` for chrome consistency, Settings is the **original BoolToColorBrush call
site**, so it keeps `--conn-connected`/`--conn-disconnected` — `ConnectionPopover` itself was left
untouched. Extended `ConnectionSection.test.tsx` with one small adjacent `it()` asserting the
disconnected render has an `svg.lucide-unplug` with inline style `color: var(--conn-disconnected)`
(lucide-react's `createLucideIcon.js` always appends a `lucide-${kebab-case}` class, verified by
reading `node_modules/lucide-react/dist/esm/createLucideIcon.js` directly since `pnpm`/`node` exec
was permission-denied in this session) — did not drive `connectionStore` into a connected state to
also assert `Plug`/`--conn-connected`, keeping the new suite small per instructions. Left the error
`text-red-500` paragraph, `TitleBar.tsx`, connect/disconnect logic, `connectionStore`, and Rust
completely untouched. Claude could not run `pnpm`/`cargo` (permission denied); the
orchestrator measured 2026-10-02 ~14:12 KST: typecheck/lint PASS, vitest **505**/83 (one new
`it()`, no new file), cargo **584** unchanged, clippy clean.
`rg 'boolToColorBrush' app/src/routes/settings/ConnectionSection.tsx` finds the import plus two
call sites (connected/disconnected).

## Phase 48 verification (연결 크롬 에러 문단 하드코딩 빨강 → `--conn-critical` 테마 토큰 배선)

오케스트레이터 인벤토리(2026-10-02 ~14:13 KST)는 Phase 47 이 Settings `ConnectionSection` 의
플러그 칩을 닫으면서 다음 후보로 명시한 두 에러 문단 — `ConnectionSection.tsx`/
`ConnectionPopover.tsx` 의 `{error && <p className="... text-red-500">{error}</p>}` — 을
좁혀서 닫는 슬라이스다. Phase 35 가 이미 둔 `--conn-critical`(라이트 `#c42b1c`/다크 `#ff99a4`,
`SystemFillColorCriticalBrush`)을 Phase 46 이 `PacketRow`/`PacketsTab` 텍스트에 이미 재사용한
전례를 그대로 따라, 새 토큰 없이 두 파일의 클래스만 바꿨다.

### WinUI 대조 (정직하게 기록)

- `SettingsPage.xaml:86-125` 에는 플러그/상태 `Border` + Connect 버튼은 있지만, Critical/
  ErrorText 브러시가 걸린 **연결 에러 전용 TextBlock 이 없다**. `SettingsViewModel.cs` ~L545
  근처 주석(`// Ideally show error message`)이 이 갭을 그대로 남겨 둔 채다 — 즉
  `connectionStore.error` 문단은 WinUI 원본에 없는 **React 전용 어포던스**(Phase 46 Packets
  빨강과 같은 패턴)다.
- 가장 가까운 Fluent 에러 텍스트 브러시는 `DeviceDetailPage.xaml:176-182` 의 `LastLoadError`
  TextBlock — `Foreground="{ThemeResource SystemControlErrorTextForegroundBrush}"`(Caption,
  Wrap) — 와 `BackendSettingsPage.xaml` ≈L252/284/289/346/349, `BackendObjectMappingDialog.xaml:74`
  의 비교/검증 메시지들이다. 전부 같은 Critical 계열이지만 **fill** 브러시(`--conn-critical`)와
  이름이 다른 **text** 브러시라, 새 CSS 토큰(`--conn-error-text` 등)을 만들지 않고 역할이
  같다는 이유로 기존 `--conn-critical` 을 그대로 재사용했다 — Phase 46 이 이미 세운 선례.
- 셸 `ConnectionPopover` 에는 대응하는 WinUI XAML 짝이 전혀 없다 — Settings 와 같은 토큰으로
  통일해 연결-크롬 일관성만 맞췄다.

### 구현 요약

1. `app/src/routes/settings/ConnectionSection.tsx` 의 에러 `<p>` 클래스를
   `text-sm text-red-500` → `text-sm text-[var(--conn-critical)]` 로 바꿨다. Phase 47 이
   추가한 플러그 칩/`boolToColorBrush` 배선은 그대로 뒀다.
2. `app/src/shell/ConnectionPopover.tsx` 의 에러 `<p>` 클래스를
   `text-xs text-red-500` → `text-xs text-[var(--conn-critical)]` 로 바꿨다. Phase 45 의
   `--conn-success-fg` Plug 아이콘 배선은 그대로 뒀다.
3. `app.css`/`lib/color.ts` 에 새 토큰·새 헬퍼를 추가하지 않았다 — `--conn-critical` 재사용뿐.
4. 연결/해제/포트 목록/보드레이트/자동연결/가상모드 로직, `connectionStore` 모양, 에러
   **메시지** 내용, Rust 는 전혀 건드리지 않았다 — 색상 클래스만 바꿨다.

### 테스트

- `ConnectionSection.test.tsx`: 기존 두 `it()` 는 그대로 두고, `useConnectionStore.setState({
  error: "연결 실패" })` 로 에러를 주입한 뒤 렌더된 `<p>` 의 `className` 이
  `text-[var(--conn-critical)]` 를 포함하고 `text-red-500` 은 포함하지 않는지 확인하는 `it()`
  1개를 추가했다.
- `ConnectionPopover.test.tsx`: 기존 `vi.mock("@/ipc/serial")` 의 `serialConnect` 를
  `mockRejectedValue(new Error("connect failed"))` 로 바꿔 팝오버를 열고 Connect 를 눌러
  `connectionStore.connect` 가 실패하도록 유도한 뒤, 렌더된 에러 `<p>` 의 `className` 이
  `text-[var(--conn-critical)]` 를 포함하고 `text-red-500` 은 포함하지 않는지 확인하는 `it()`
  1개를 `"closes when clicking outside the panel"` 테스트 바로 앞에 추가했다. 두 파일 모두
  새 테스트 파일을 만들지 않았다.

### Measured counts (오케스트레이터 실측 — 2026-10-02 ~14:26 KST)

Claude 세션은 `pnpm`(`typecheck`/`lint`/`test`) 실행이 권한 거부로 막혀 자체 검증을 못 했고,
오케스트레이터가 실측했다.

```bash
cd app && pnpm typecheck && pnpm lint && pnpm test
cd app/src-tauri && cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee
cd app/src-tauri && cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings
```

| 명령 | 상태 |
|---|---|
| `cd app && pnpm typecheck` | PASS |
| `cd app && pnpm lint` | PASS |
| `cd app && pnpm test` | PASS — vitest **507**/83 (기존 테스트 파일에 `it()` 2개 추가, 새 파일 없음) |
| `cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee` | PASS — **584** (Rust 미변경) |
| `cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings` | PASS — clean |

```bash
rg 'text-red-500' app/src/routes/settings/ConnectionSection.tsx app/src/shell/ConnectionPopover.tsx
# (출력 없음 — 두 프로덕션 파일 모두 text-red-500 제거 확인)
rg 'conn-critical' app/src/routes/settings/ConnectionSection.tsx app/src/shell/ConnectionPopover.tsx
# 두 파일의 에러 <p> 클래스에서 1건씩 히트
```

### 안 건드린 것 (의도적)

- `DeviceDetailPage.tsx` ~L57 `loadError` `text-red-500` — WinUI 에 대응하는
  `SystemControlErrorTextForegroundBrush` 가 있어 다음 후보로 남겼다.
- `PowerTab.tsx` ~L208 `powerStatusMessage` `text-red-500`.
- backend-settings: `ApiKeyPromptDialog`/`MappingDialog`/`LocalPanel`/`RegistrationWizard` 의
  `text-red-500`(그리고 `LocalPanel` 의 `text-red-500` vs muted 불일치).
- `TitleBar.tsx` 의 `hover:bg-red-500` 닫기 버튼 — Fluent Critical 텍스트가 아니라 크롬 색.
- 연결/해제 로직, `connectionStore`, Rust, 새 토큰, Phase 47 플러그 칩 — 전혀 건드리지 않았다.
- 커밋/푸시하지 않았다(오케스트레이터가 커밋).

### 변경 파일 목록

| 파일 | 변경 |
|---|---|
| `app/src/routes/settings/ConnectionSection.tsx` | 에러 `<p>` 클래스 `text-red-500` → `text-[var(--conn-critical)]` |
| `app/src/shell/ConnectionPopover.tsx` | 에러 `<p>` 클래스 `text-red-500` → `text-[var(--conn-critical)]` |
| `app/src/routes/settings/ConnectionSection.test.tsx` | 에러 토큰 어서션 `it()` 1개 추가 |
| `app/src/shell/ConnectionPopover.test.tsx` | 연결 실패 → 에러 토큰 어서션 `it()` 1개 추가 |
| `docs/migration-status.md` | 요약 Phase 48 항목 + §5/§6 연결 관련 행 + 이 절 |
| `docs/parity-checklist.md` | "연결 섹션" 행에 Phase 48 메모 추가 |

### English summary

The orchestrator's inventory (2026-10-02 ~14:13 KST) named the two remaining connection-chrome
error paragraphs — `ConnectionSection.tsx` and `ConnectionPopover.tsx`'s
`{error && <p className="... text-red-500">{error}</p>}` — as the tight follow-up to Phase 47's
Settings plug-chrome close. Both paragraphs now use `text-[var(--conn-critical)]`
(Phase 35's `SystemFillColorCriticalBrush` token, already reused by Phase 46 for Packets
parse-error text) instead of Tailwind's `text-red-500`. No new CSS token was added.

Honest WinUI gap: `SettingsPage.xaml:86-125` has no Critical/ErrorText-brushed connection-error
`TextBlock` next to its plug/status chrome — `SettingsViewModel.cs` ~L545's
`// Ideally show error message` comment documents the gap — so `connectionStore.error`'s
paragraph is a React-only affordance (same pattern as Phase 46's Packets reds), not a port of an
existing WinUI element. The closest WinUI error-*text* brush is
`SystemControlErrorTextForegroundBrush`, used by `DeviceDetailPage.xaml:176-182`'s
`LastLoadError` and by `BackendSettingsPage.xaml`/`BackendObjectMappingDialog.xaml`'s validation
messages — same critical/error visual role as the fill-oriented `--conn-critical`, but a
differently-named brush. Per Phase 46's precedent, this reuses the existing `--conn-critical`
fill token rather than adding a second `--conn-error-text` token for the naming difference.
`ConnectionPopover` has no WinUI XAML counterpart at all; it was unified onto the same token for
connection-chrome consistency with Settings.

Extended `ConnectionSection.test.tsx` with one `it()` that sets `useConnectionStore`'s `error` via
`setState` and asserts the rendered `<p>`'s className contains `text-[var(--conn-critical)]` and
not `text-red-500`. Extended `ConnectionPopover.test.tsx` with one `it()` that makes the mocked
`serialConnect` reject, drives the popover's Connect button, and asserts the same token
class on the rendered error paragraph. No new test files were added.

Left untouched: connect/disconnect logic, `connectionStore` shape, error message content, Rust,
Phase 47's plug chrome, and Phase 45's `--conn-success-fg` Plug icon. Also left untouched (listed
as the next candidates): `DeviceDetailPage.tsx`'s `loadError`, `PowerTab.tsx`'s
`powerStatusMessage`, backend-settings dialogs, and `TitleBar.tsx`'s `hover:bg-red-500`
(chrome, not Fluent Critical text).

Claude could not run `pnpm typecheck`/`pnpm lint`/`pnpm test` in this session — permission denied.
The orchestrator measured 2026-10-02 ~14:26 KST: typecheck/lint PASS, vitest **507**/83 (two new
`it()` blocks in existing test files, no new file), cargo **584** unchanged, clippy clean.
Verified directly as well:

```
rg 'text-red-500' app/src/routes/settings/ConnectionSection.tsx app/src/shell/ConnectionPopover.tsx
# (no output — both production files confirmed clear of text-red-500)
rg 'conn-critical' app/src/routes/settings/ConnectionSection.tsx app/src/shell/ConnectionPopover.tsx
# one hit per file, on the error <p> elements
```

## Phase 49 verification (장치 상세 에러 문단 하드코딩 빨강 → `--conn-critical` 테마 토큰 배선)

오케스트레이터 인벤토리(2026-10-02 ~14:26 KST)는 Phase 48 이 연결 크롬 에러 문단을 닫으면서
다음 후보로 명시한 두 곳 — `DeviceDetailPage.tsx` 의 `loadError`, `PowerTab.tsx` 의
`powerStatusMessage` — 를 좁혀서 닫는 슬라이스다. Phase 35 가 둔 `--conn-critical`(라이트
`#c42b1c`/다크 `#ff99a4`, `SystemFillColorCriticalBrush`)을 Phase 46/48 이 이미 재사용한 전례를
그대로 따라, 새 토큰 없이 두 파일의 클래스만 바꿨다.

### WinUI 대조 (정직하게 기록)

- `DeviceDetailPage.xaml:176-182` 의 `LastLoadError` TextBlock —
  `Foreground="{ThemeResource SystemControlErrorTextForegroundBrush}"`(Caption, Wrap,
  `Margin="0,0,0,12"`) — 는 React `loadError` 문단의 **직접 대응 WinUI 원본**이다.
- Power ON/OFF 버튼 주변(`DeviceDetailPage.xaml` ≈L703-741)에는 릴레이 잠금 해제/전원 제어
  거부 메시지에 대응하는 Critical/ErrorText 브러시 TextBlock 이 **없다** — `powerStatusMessage`
  는 Phase 46 Packets / Phase 48 연결-크롬 에러 문단과 같은 패턴의 **React 전용 어포던스**다.
  가장 가까운 브러시 계열은 `LastLoadError` 와 같은 `SystemControlErrorTextForegroundBrush`
  (텍스트)이고, Fluent fill 계열인 `--conn-critical` 을 Phase 46/48 선례대로 재사용했다 — 새
  CSS 토큰(`--conn-error-text` 등)은 만들지 않았다.

### 구현 요약

1. `app/src/routes/device-detail/DeviceDetailPage.tsx` 의 `loadError` 에러 `<p>` 클래스를
   `text-sm text-red-500` → `text-sm text-[var(--conn-critical)]` 로 바꿨다. `role="alert"` /
   DeviceHeader / 탭 구조는 그대로 뒀다.
2. `app/src/routes/device-detail/PowerTab/PowerTab.tsx` 의 `powerStatusMessage` 에러 `<p>`
   클래스를 `text-xs text-red-500` → `text-xs text-[var(--conn-critical)]` 로 바꿨다.
   `role="alert"`, Power ON/OFF `--relay-power-*` 버튼, 에러 원, 잠금 아이콘/제목, SlideToUnlock
   은 전혀 건드리지 않았다.
3. `app.css`/`lib/color.ts` 에 새 토큰·새 헬퍼를 추가하지 않았다 — `--conn-critical` 재사용뿐.
4. 디바이스 로드/릴레이 해제/전원 제어/에러 클리어 로직, `deviceDetailStore` 모양, 에러
   **메시지** 내용, Rust 는 전혀 건드리지 않았다 — 색상 클래스만 바꿨다.

### 테스트

- `DeviceDetailPage.test.tsx`: 기존 `"shows the load error when the device cannot be reached
  (no Tauri backend)"` 테스트에 어서션 2건을 추가했다 — 렌더된 alert `<p>` 의 `className` 이
  `text-[var(--conn-critical)]` 를 포함하고 `text-red-500` 은 포함하지 않는지 확인. 새 `it()`/
  새 파일 없음.
- `PowerTab.test.tsx`: 기존 `"shows the refusal and locks when the backend declines the
  command"` 테스트(POWER_CTRL 거부 → `powerStatusMessage` 설정)에 어서션 2건을 추가했다 — 같은
  alert `<p>` 의 `className` 이 `text-[var(--conn-critical)]` 를 포함하고 `text-red-500` 은
  포함하지 않는지 확인. 새 `it()`/새 파일 없음.

### Measured counts (오케스트레이터 실측 — 2026-10-02 ~14:35 KST)

Claude 세션은 `pnpm`(`typecheck`/`lint`/`test`) 실행이 권한 거부로 막혀 자체 검증을 못 했고,
오케스트레이터가 실측했다.

```bash
cd app && pnpm typecheck && pnpm lint && pnpm test
cd app/src-tauri && cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee
cd app/src-tauri && cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings
```

| 명령 | 상태 |
|---|---|
| `cd app && pnpm typecheck` | PASS |
| `cd app && pnpm lint` | PASS |
| `cd app && pnpm test` | PASS — vitest **507**/83 (기존 테스트에 어서션만 추가, 새 `it()`/새 파일 없음) |
| `cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee` | PASS — **584** (Rust 미변경) |
| `cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings` | PASS — clean |

```bash
rg 'text-red-500' app/src/routes/device-detail/DeviceDetailPage.tsx app/src/routes/device-detail/PowerTab/PowerTab.tsx
# (출력 없음 — 두 프로덕션 파일 모두 text-red-500 제거 확인)
rg 'conn-critical' app/src/routes/device-detail/DeviceDetailPage.tsx app/src/routes/device-detail/PowerTab/PowerTab.tsx
# 두 파일의 에러 <p> 클래스에서 1건씩 히트
```

### 안 건드린 것 (의도적)

- Power ON/OFF 버튼(`--relay-power-*`, Phase 36/37) / 에러 상태 원(Phase 35) / 잠금 아이콘·제목
  (Phase 35) / `SlideToUnlock`(Phase 40) — 전혀 건드리지 않았다.
- `ConnectionSection.tsx`/`ConnectionPopover.tsx` 에러 문단 — Phase 48 에서 이미 닫혔다.
- backend-settings: `ApiKeyPromptDialog`/`MappingDialog`/`LocalPanel`/`RegistrationWizard` 의
  `text-red-500`(그리고 `LocalPanel` 의 `text-red-500` vs muted 불일치).
- `TitleBar.tsx` 의 `hover:bg-red-500` 닫기 버튼 — Fluent Critical 텍스트가 아니라 크롬 색.
- 디바이스 로드/릴레이/전원 제어/에러 클리어 로직, `deviceDetailStore`, Rust, 새 토큰 — 전혀
  건드리지 않았다.
- 커밋/푸시하지 않았다(오케스트레이터가 커밋).

### 변경 파일 목록

| 파일 | 변경 |
|---|---|
| `app/src/routes/device-detail/DeviceDetailPage.tsx` | `loadError` 에러 `<p>` 클래스 `text-red-500` → `text-[var(--conn-critical)]` |
| `app/src/routes/device-detail/PowerTab/PowerTab.tsx` | `powerStatusMessage` 에러 `<p>` 클래스 `text-red-500` → `text-[var(--conn-critical)]` |
| `app/src/routes/device-detail/DeviceDetailPage.test.tsx` | 기존 로드 에러 테스트에 토큰 어서션 2건 추가 |
| `app/src/routes/device-detail/PowerTab/PowerTab.test.tsx` | 기존 전원 거부 테스트에 토큰 어서션 2건 추가 |
| `docs/migration-status.md` | 요약 Phase 49 항목 + §6 "헤더 / 상태 도트" / "전원 릴레이" 행 + 이 절 |
| `docs/parity-checklist.md` | 장치 상세 / 전원 릴레이 행에 Phase 49 메모 추가 |

### English summary

The orchestrator's inventory (2026-10-02 ~14:26 KST) named the two remaining device-detail
error paragraphs — `DeviceDetailPage.tsx`'s `loadError` and `PowerTab.tsx`'s
`powerStatusMessage` — as the tight follow-up to Phase 48's connection-chrome close. Both
paragraphs now use `text-[var(--conn-critical)]` (Phase 35's `SystemFillColorCriticalBrush`
token, already reused by Phase 46/48) instead of Tailwind's `text-red-500`. No new CSS token was
added.

Honest WinUI note: `loadError` has a direct WinUI twin —
`DeviceDetailPage.xaml:176-182`'s `LastLoadError` TextBlock, which uses
`SystemControlErrorTextForegroundBrush`. `powerStatusMessage` does not — the Power ON/OFF area
(`DeviceDetailPage.xaml` ≈L703-741) has no dedicated Critical/ErrorText TextBlock for relay
unlock / power-ctrl refusal messages, so it remains a React-only affordance (same pattern as
Phase 46's Packets text and Phase 48's connection-chrome error paragraphs). Per that precedent,
this reuses the existing `--conn-critical` fill token rather than adding a second
`--conn-error-text` token for the brush-name difference.

Extended `DeviceDetailPage.test.tsx`'s existing load-error test and `PowerTab.test.tsx`'s
existing power-refusal test with two assertions each (className includes
`text-[var(--conn-critical)]`, excludes `text-red-500`). No new test files were added.

Left untouched: Power ON/OFF `--relay-power-*` buttons (Phase 36/37), the error status ellipse
and lock icon/title (Phase 35), `SlideToUnlock` (Phase 40), `ConnectionSection`/
`ConnectionPopover` (Phase 48), device-load/relay/power-ctrl/error-clear logic,
`deviceDetailStore` shape, and Rust. Also left untouched (next candidates): backend-settings
dialogs' (`ApiKeyPromptDialog`/`MappingDialog`/`LocalPanel`/`RegistrationWizard`) `text-red-500`,
and `TitleBar.tsx`'s `hover:bg-red-500` close button (chrome, not Fluent Critical text).

Claude could not run `pnpm typecheck`/`pnpm lint`/`pnpm test` in this session — permission
denied. The orchestrator measured 2026-10-02 ~14:35 KST: typecheck/lint PASS, vitest **507**/83
(assertions added to existing tests, no new `it()` / no new file), cargo **584** unchanged,
clippy clean. Verified directly as well:

```
rg 'text-red-500' app/src/routes/device-detail/DeviceDetailPage.tsx app/src/routes/device-detail/PowerTab/PowerTab.tsx
# (no output — both production files confirmed clear of text-red-500)
rg 'conn-critical' app/src/routes/device-detail/DeviceDetailPage.tsx app/src/routes/device-detail/PowerTab/PowerTab.tsx
# one hit per file, on the error <p> elements
```

## Phase 50 verification (backend-settings 에러/불일치 문단 하드코딩 빨강 → `--conn-critical` 테마 토큰 배선)

오케스트레이터 인벤토리(2026-10-02 ~14:35 KST)는 Phase 49 가 장치 상세 에러 문단을 닫으면서
다음 후보로 명시한 backend-settings 패밀리를 좁혀서 닫는 슬라이스다. Phase 35 가 둔
`--conn-critical`(라이트 `#c42b1c`/다크 `#ff99a4`, `SystemFillColorCriticalBrush`)을
Phase 46/48/49 가 이미 재사용한 전례를 그대로 따라, 새 토큰 없이 4개 파일의 클래스만 바꿨다.
`TitleBar.tsx` 의 `hover:bg-red-500` 닫기 버튼(크롬, Fluent-critical 텍스트 아님)은 범위 밖으로
남겼다.

### WinUI 대조 (정직하게 기록)

- `BackendSettingsPage.xaml:251-252`(`SwVersionComparisonMessage`), `:283-284`
  (`StoreCountryCodeComparisonMessage`), `:288-289`(`PcIdComparisonMessage`) — 세 TextBlock 모두
  `Foreground="{ThemeResource SystemControlErrorTextForegroundBrush}"` — React `LocalPanel.tsx`
  의 세 필드 메시지 `<p>` 의 **직접 대응 WinUI 원본**이다.
- `BackendObjectMappingDialog.xaml:74`(`ValidationMessage`) — 같은
  `SystemControlErrorTextForegroundBrush` — React `MappingDialog.tsx` 의 `validationError` `<p>`
  의 **직접 대응 WinUI 원본**이다.
- `BackendApiKeyPromptDialog.xaml` 에는 Critical/ErrorText 브러시가 걸린 에러 TextBlock 이
  **없다**(`TextFillColorSecondaryBrush` 안내 문구만 있음) — `ApiKeyPromptDialog.tsx` 의 저장
  실패 `error` `<p>` 는 Phase 46 Packets / Phase 48 연결-크롬 / Phase 49
  `powerStatusMessage` 와 같은 패턴의 **React 전용 어포던스**다.
- `BackendRegistrationDialog.xaml:182-184`(`StatusMessage`) 는 `Foreground` 가 전혀 없다(기본
  텍스트색) — React `RegistrationWizard/index.tsx` 는 항상 `text-red-500` 로 그려왔다. 다른
  backend-settings 에러/상태 표면과의 Fluent-critical 일관성을 위해 `--conn-critical` 로
  재토큰화했고, WinUI 가 이 TextBlock 에 색을 주지 않았다는 사실은 정직하게 기록해 둔다.
- `LocalPanel.tsx` 의 비교 목록(`comparison.fields.map(...)`, match=muted/mismatch=red
  삼항)은 WinUI 에 직접 대응이 없다 — WinUI 는 필드별 리스트 대신 위의 전용
  `*ComparisonMessage` TextBlock 3개로만 비교 결과를 보여준다. 이 리스트는 React 전용
  어포던스이므로, match 항목은 `text-[hsl(var(--muted-foreground))]` 그대로 두고 mismatch
  항목만 `text-[var(--conn-critical)]` 로 바꿔 위 필드 메시지 `<p>` 들과 색을 맞췄다(이전에는
  `text-red-500` 로 서로 다른 적색 계열이라 불일치했다).

### 구현 요약

1. `app/src/routes/backend-settings/ApiKeyPromptDialog.tsx` 의 `error` `<p>` 클래스를
   `text-sm text-red-500` → `text-sm text-[var(--conn-critical)]` 로 바꿨다.
2. `app/src/routes/backend-settings/MappingDialog.tsx` 의 `validationError` `<p>` 클래스를
   `text-sm text-red-500` → `text-sm text-[var(--conn-critical)]` 로 바꿨다.
3. `app/src/routes/backend-settings/LocalPanel.tsx` 의 SwVersion/StoreCountryCode/PcId 필드
   메시지 `<p>` 3곳을 `text-sm text-red-500` → `text-sm text-[var(--conn-critical)]` 로 바꾸고,
   비교 목록 mismatch 삼항 분기를 `text-red-500` → `text-[var(--conn-critical)]` 로 바꿨다(match
   분기는 `text-[hsl(var(--muted-foreground))]` 그대로).
4. `app/src/routes/backend-settings/RegistrationWizard/index.tsx` 의 `statusMessage` `<p>`
   클래스를 `text-sm text-red-500` → `text-sm text-[var(--conn-critical)]` 로 바꿨다.
5. `app.css`/`lib/color.ts` 에 새 토큰·새 헬퍼를 추가하지 않았다 — `--conn-critical` 재사용뿐.
6. backend-settings 저장/비교/매핑 검증/API 키/등록 **로직**, 스토어 모양, 에러 **메시지**
   내용, Rust 는 전혀 건드리지 않았다 — 색상 클래스만 바꿨다.

### 테스트

- `ApiKeyPromptDialog.test.tsx`: 기존 `"keeps the dialog open and shows the error when the
  save fails"` 테스트에 어서션 2건을 추가했다 — 에러 `<p>` 의 `className` 이
  `text-[var(--conn-critical)]` 를 포함하고 `text-red-500` 은 포함하지 않는지 확인.
- `MappingDialog.test.tsx`: 기존 `"rejects a non-numeric local id and keeps the dialog open"`
  테스트에 어서션 2건을 추가했다 — 같은 패턴.
- `LocalPanel.test.tsx`: 기존 `"requests and renders the comparison table on 서버 값 비교"`
  테스트에 어서션 4건을 추가했다 — match 행(`StoreId: OK`)이 muted 를 포함하고 `text-red-500`
  을 포함하지 않는지, mismatch 행(`PcId: ...`)이 `text-[var(--conn-critical)]` 를 포함하고
  `text-red-500` 을 포함하지 않는지 확인. 필드 메시지 `<p>` 는 이 테스트의 스토어 설정으로는
  나타나지 않아(비교 결과가 리스트로만 렌더됨) 목록 행 어서션으로 커버했다.
- `RegistrationWizard/index.test.tsx`: 기존 `"surfaces a network error on the current step and
  does not advance"` 테스트(이미 `statusMessage` 를 렌더함)에 어서션 2건을 추가했다 — 같은
  패턴. 새 `it()`/새 파일 없음.

### Measured counts (오케스트레이터 실측 — 2026-10-02 ~14:48 KST)

Claude 세션은 `pnpm`(`typecheck`/`lint`/`test`)과 `cargo` 실행이 권한 거부로 막혀 자체 검증을
못 했고, 오케스트레이터가 실측했다.

```bash
cd app && pnpm typecheck && pnpm lint && pnpm test
cd app/src-tauri && cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee
cd app/src-tauri && cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings
```

| 명령 | 상태 |
|---|---|
| `cd app && pnpm typecheck` | PASS |
| `cd app && pnpm lint` | PASS |
| `cd app && pnpm test` | PASS — vitest **507**/83 (기존 테스트에 어서션만 추가, 새 `it()`/새 파일 없음) |
| `cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee` | PASS — **584** (Rust 미변경) |
| `cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings` | PASS — clean |

```bash
rg 'text-red-500' app/src/routes/backend-settings -g '*.tsx'
# (프로덕션 파일 출력 없음 — 테스트 파일의 부정 어서션 문자열만 남음)
```

### 안 건드린 것 (의도적)

- `TitleBar.tsx` 의 `hover:bg-red-500` 닫기 버튼 — Fluent Critical 텍스트가 아니라 크롬 색,
  다음 후보로 남긴다.
- `ConnectionSection.tsx`/`ConnectionPopover.tsx`/`Packets`/`DeviceDetailPage.tsx`/
  `PowerTab.tsx` 에러 텍스트 — Phase 46/48/49 에서 이미 닫혔다.
- Power ON/OFF 버튼(`--relay-power-*`)/에러 상태 원/잠금 아이콘·제목/`SlideToUnlock` — 전혀
  건드리지 않았다.
- backend-settings 저장/비교/매핑 검증/API 키/등록 **로직**, 스토어 모양, Rust, 새 토큰 — 전혀
  건드리지 않았다.
- `ServerPanel.tsx`/`MappingList.tsx`/`ConnectionSection.tsx`(backend-settings) 의
  `text-red-500` 아닌 다른 크롬 — 손대지 않았다.
- 커밋/푸시하지 않았다(오케스트레이터가 커밋).

### 변경 파일 목록

| 파일 | 변경 |
|---|---|
| `app/src/routes/backend-settings/ApiKeyPromptDialog.tsx` | `error` `<p>` 클래스 `text-red-500` → `text-[var(--conn-critical)]` |
| `app/src/routes/backend-settings/MappingDialog.tsx` | `validationError` `<p>` 클래스 `text-red-500` → `text-[var(--conn-critical)]` |
| `app/src/routes/backend-settings/LocalPanel.tsx` | SwVersion/StoreCountryCode/PcId 필드 메시지 `<p>` 3곳 + 비교 목록 mismatch 분기 `text-red-500` → `text-[var(--conn-critical)]`(match 는 muted 유지) |
| `app/src/routes/backend-settings/RegistrationWizard/index.tsx` | `statusMessage` `<p>` 클래스 `text-red-500` → `text-[var(--conn-critical)]` |
| `app/src/routes/backend-settings/ApiKeyPromptDialog.test.tsx` | 기존 저장 실패 테스트에 토큰 어서션 2건 추가 |
| `app/src/routes/backend-settings/MappingDialog.test.tsx` | 기존 비숫자 거부 테스트에 토큰 어서션 2건 추가 |
| `app/src/routes/backend-settings/LocalPanel.test.tsx` | 기존 비교 테이블 테스트에 match/mismatch 토큰 어서션 4건 추가 |
| `app/src/routes/backend-settings/RegistrationWizard/index.test.tsx` | 기존 네트워크 에러 테스트에 토큰 어서션 2건 추가 |
| `docs/migration-status.md` | 요약 Phase 50 항목 + §6 backend-settings 4개 행 + 이 절 |
| `docs/parity-checklist.md` | backend-settings 관련 행에 Phase 50 메모 추가(해당 시) |

### English summary

The orchestrator's inventory (2026-10-02 ~14:35 KST) named the backend-settings family as the
tight follow-up to Phase 49's device-detail close: `ApiKeyPromptDialog.tsx`'s `error`,
`MappingDialog.tsx`'s `validationError`, `LocalPanel.tsx`'s three field messages
(SwVersion/StoreCountryCode/PcId) plus its comparison-list mismatch arm, and
`RegistrationWizard/index.tsx`'s `statusMessage`. All now use `text-[var(--conn-critical)]`
(Phase 35's `SystemFillColorCriticalBrush` token, already reused by Phase 46/48/49) instead of
Tailwind's `text-red-500`. No new CSS token was added.

Honest WinUI notes: the three `LocalPanel` field messages and `MappingDialog`'s
`validationError` have direct WinUI twins using `SystemControlErrorTextForegroundBrush`
(`BackendSettingsPage.xaml:251-252`/`283-289`, `BackendObjectMappingDialog.xaml:74`).
`ApiKeyPromptDialog`'s save-failure error has no WinUI twin at all (React-only affordance, same
pattern as Phase 46/48/49). `RegistrationWizard`'s `statusMessage` TextBlock
(`BackendRegistrationDialog.xaml:182-184`) exists in WinUI but is left unbrushed (default text
color) — this port chooses Fluent-critical consistency with the other backend-settings
error/status surfaces instead of matching that gap exactly. `LocalPanel`'s comparison list is a
React-only affordance (WinUI shows comparison only via the three dedicated
`*ComparisonMessage` TextBlocks); its match arm stays muted and only the mismatch arm was
retokenized, so it no longer disagrees with the field-message paragraphs above it.

Extended four existing test files (`ApiKeyPromptDialog.test.tsx`, `MappingDialog.test.tsx`,
`LocalPanel.test.tsx`, `RegistrationWizard/index.test.tsx`) with className assertions on
existing `it()` blocks — no new test files, no new `it()` blocks beyond the assertions already
described.

Left untouched: `TitleBar.tsx`'s `hover:bg-red-500` close button (chrome, not Fluent Critical
text, deferred to a later phase); `ConnectionSection`/`ConnectionPopover`/Packets/
`DeviceDetailPage`/`PowerTab` error text (already closed in Phases 46/48/49); Power ON/OFF
`--relay-power-*` buttons, the error status ellipse, lock icon/title, `SlideToUnlock`;
backend-settings save/compare/mapping-validation/API-key/registration logic, store shapes, and
Rust.

Claude could not run `pnpm`/`cargo` (permission denied); the orchestrator measured
2026-10-02 ~14:48 KST: typecheck/lint PASS, vitest **507**/83 (assertions added to existing
tests, no new `it()` / no new file), cargo **584** unchanged, clippy clean.

```bash
rg 'text-red-500' app/src/routes/backend-settings -g '*.tsx'
# no production hits (test files still mention text-red-500 only in negative assertions)
```

## Phase 51 verification (`TitleBar.tsx` Close 버튼 하드코딩 빨강 → `--titlebar-close-hover` 테마 토큰 배선)

오케스트레이터 인벤토리(2026-10-02 ~14:49 KST)는 Phase 50 이 명시적으로 범위 밖에 남긴
`TitleBar.tsx` 의 `hover:bg-red-500 hover:text-white` Close 버튼을 닫는 슬라이스다. `rg
'text-red-500|bg-red-500|hover:bg-red' app/src -g '*.tsx' -g '*.ts'` 기준 이 호출부가 **마지막
남은 프로덕션 하드코딩 `*-red-500`** 이었다.

### WinUI 대조 (정직하게 기록)

- `legacy-winui/.../MainWindow.xaml:28` — `AppTitleBar` Grid 는 드래그 영역만 정의한다
  (`Height="32"`). Minimize/Maximize/Close 캡션 버튼은 **OS 가 그린다** —
  `MainWindow.xaml.cs:64-65` 의 `ExtendsContentIntoTitleBar = true;` + `SetTitleBar(AppTitleBar)`
  가 콘텐츠를 캡션 영역까지 확장할 뿐, XAML 어디에도 Close 버튼용 `Foreground`/`Background`
  ThemeResource 가 없다. React Close 버튼은 `tauri.conf.json` 의 `decorations: false` 때문에
  존재하는 커스텀 크롬 재현이다(`TitleBar.tsx:17` 파일 주석 참고) — Close 호버의 진한 빨강은
  WinUI 소스가 아니라 **Windows 캡션 관례색**이고, 그 라이트 헥스(`#C42B1C`)가 우연히 Fluent
  `SystemFillColorCriticalBrush` 라이트(Phase 35 `--conn-critical` 라이트)와 같을 뿐이다.
- `legacy-winui/.../UI/Views/SerialMonitorWindow.xaml.cs:47-59` — `ApplyTitleBarColors()` 는
  분리된 시리얼 모니터 창의 네이티브 `AppWindowTitleBar` 캡션 버튼 전체에 `ButtonHoverBackgroundColor`
  를 회색(라이트 `225,225,225`/다크 `60,60,60`)으로 건다 — Close 만 빨강으로 구분하지 **않는다**.
  이것은 별도 창의 네이티브 데코레이션 경로이고 이미 `docs/migration-status.md` 에 12색
  미이식으로 기록돼 있다 — 이번 슬라이스는 그 회색 호버를 메인 셸 Close 버튼에 가져오지
  **않았다**(Close 는 관례대로 빨강을 유지).
- 따라서 다크 테마에서 `--conn-critical` 다크(`#ff99a4`, 연한 핑크 — 에러 텍스트/글리프용 fill)
  를 재사용하지 **않았다**. 그 값으로 Close 를 칠하면 다크에서 "흰 글리프 위 연한 핑크"가 되어
  Windows 의 실제 Close 호버(양 테마 모두 불투명 진한 빨강 + 흰 글리프)와 달라진다. 대신 새
  토큰 `--titlebar-close-hover` 를 라이트/다크 동일하게 `#c42b1c` 로 둔다.

### 구현 요약

1. `app/src/app.css` 의 `:root` 와 `.dark` 양쪽에 `--titlebar-close-hover: #c42b1c;` 를
   추가했다(두 테마 동일 값 — 의도적). 주석에 Windows 캡션 Close PointerOver / Fluent
   `SystemFillColorCriticalBrush` 라이트 대응 / `--conn-critical` 다크를 따르지 않는 이유를
   명시했다.
2. `app/src/shell/TitleBar.tsx` 의 Close 버튼 클래스를 `hover:bg-red-500 hover:text-white` →
   `hover:bg-[var(--titlebar-close-hover)] hover:text-white` 로 바꿨다. `hover:text-white` 는
   그대로 유지(Windows Close 호버 전경은 흰색).
3. Minimize/Maximize/테마 선택기/버전 배지/드래그 영역은 전혀 건드리지 않았다.
4. 새 `app/src/shell/TitleBar.test.tsx` 를 추가했다(기존 `TitleBar.test.tsx` 없음) —
   `@tauri-apps/api/window` 의 `getCurrentWindow`(`minimize`/`toggleMaximize`/`close` 모두
   `vi.fn()`)와 `@/ipc/app` 의 `getAppVersion` 을 모킹하고 `MemoryRouter` 로 감싸 렌더했다.
5. `app.css`/`TitleBar.tsx` 외 다른 프로덕션 파일, Rust 는 전혀 건드리지 않았다.

### 테스트

- `TitleBar.test.tsx`(신규, `it()` 2개):
  1. Close 버튼(`getByRole('button', { name: 'Close' })`)의 `className` 이
     `titlebar-close-hover` 를 포함하고 `bg-red-500` 은 포함하지 않는지 확인.
  2. Close 버튼 클릭 시 모킹된 `close` 가 정확히 한 번 호출되는지 확인(IPC 배선 스모크 테스트).

### Measured counts

오케스트레이터 실측(2026-10-02 ~15:06 KST):

| 명령 | 결과 |
|---|---|
| `cd app && pnpm typecheck` | PASS |
| `cd app && pnpm lint` | PASS |
| `cd app && pnpm test` | PASS — vitest **509**/84 (신규 `TitleBar.test.tsx` + `it()` 2개; 파일 수 83→84) |
| `cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee` | PASS — **584** (불변) |
| `cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings` | PASS (clean) |

Claude 세션은 `pnpm`/`cargo` 권한 거부로 자체 검증을 못 했고, 아래는 오케스트레이터가
직접 확인한 `rg` 결과다:

```bash
rg 'text-red-500|bg-red-500|hover:bg-red' app/src -g '*.tsx' -g '*.ts'
```

프로덕션 파일 히트 없음 — 남은 결과는 모두 기존/신규 테스트 파일의 부정 어서션
(`.not.toContain(...)` / `.not.toMatch(...)`) 뿐이다. 이로써 "마지막 남은 프로덕션
`*-red-500`" 인벤토리가 비었다.

### 안 건드린 것 (의도적)

- Minimize/Maximize 버튼의 `hover:bg-black/10` — 대응 WinUI ThemeResource 가 필요 없는 그대로
  남겼다.
- 분리된 시리얼 모니터/릴리즈 노트 창의 네이티브 `AppWindowTitleBar` 12색 미이식 — 그대로 둔다.
- Connection/Packets/DeviceDetail/PowerTab/backend-settings 에러 텍스트 — Phase 46/48/49/50 에서
  이미 닫혔다.
- Power ON/OFF/`SlideToUnlock`/잠금 크롬 — 전혀 건드리지 않았다.
- Rust, 스토어, 윈도우 IPC(`minimize`/`toggleMaximize`/`close`) — 전혀 건드리지 않았다.
- 커밋/푸시하지 않았다(오케스트레이터가 커밋).

### 변경 파일 목록

| 파일 | 변경 |
|---|---|
| `app/src/app.css` | `:root`/`.dark` 에 `--titlebar-close-hover: #c42b1c;` 추가(양 테마 동일) |
| `app/src/shell/TitleBar.tsx` | Close 버튼 클래스 `hover:bg-red-500 hover:text-white` → `hover:bg-[var(--titlebar-close-hover)] hover:text-white` |
| `app/src/shell/TitleBar.test.tsx` | 신규 — Close 버튼 토큰 클래스 + close IPC 호출 어서션 |
| `docs/migration-status.md` | 요약 Phase 51 항목 + §6 "커스텀 타이틀바 + 버전 배지" 행 + 이 절 |

### English summary

The orchestrator's inventory (2026-10-02 ~14:49 KST) named `TitleBar.tsx`'s
`hover:bg-red-500 hover:text-white` Close button — explicitly deferred by Phase 50 — as the last
remaining hardcoded production `*-red-500` under `app/src`. Added a new theme token
`--titlebar-close-hover: #c42b1c` to both `:root` and `.dark` (same hex both themes — Windows
caption Close PointerOver is an opaque strong red with a white glyph in both themes, unlike
`--conn-critical`'s soft pink dark value `#ff99a4` meant for error-text fills) and switched the
Close button's classes to `hover:bg-[var(--titlebar-close-hover)] hover:text-white`.
Minimize/Maximize, the theme select, the version badge, and the drag region were untouched.

Honest WinUI note: `MainWindow.xaml:28` plus `MainWindow.xaml.cs:64-65`
(`ExtendsContentIntoTitleBar` + `SetTitleBar`) only define the drag content — caption
Minimize/Maximize/Close are OS-drawn, so there is no XAML `Foreground`/`Background`
ThemeResource for Close at all. The red hover is the Windows caption convention, whose light hex
happens to match Fluent `SystemFillColorCriticalBrush` light (already `--conn-critical` light).
`SerialMonitorWindow.xaml.cs:47-59`'s `ApplyTitleBarColors()` sets a gray `ButtonHoverBackgroundColor`
for *all* caption buttons on the detached serial-monitor window (already documented as 미이식
for that window) and was **not** ported onto this shell Close button — Close keeps the
conventional red.

Added a new `app/src/shell/TitleBar.test.tsx` (no prior file existed) with two `it()` blocks:
the Close button's className includes `titlebar-close-hover` and excludes `bg-red-500`; clicking
Close calls the mocked Tauri `close()` once.

Orchestrator measured 2026-10-02 ~15:06 KST: typecheck/lint PASS, vitest **509**/84 (one new
test file, two new `it()` blocks), cargo **584** unchanged, clippy clean. Directly verified:

```bash
rg 'text-red-500|bg-red-500|hover:bg-red' app/src -g '*.tsx' -g '*.ts'
# no production hits — remaining matches are all negative assertions in test files
```

This closes the last hardcoded production `*-red-500`/`*-bg-red-500` call site. Remaining
documented chrome gaps (Minimize/Maximize `hover:bg-black/10`, detached-window
`AppWindowTitleBar` 12-color port) stay out of scope, as instructed.

## Phase 52 verification (`ServerPane.tsx`/`DevicePane.tsx` SERVER/DEVICE 캡션 칩 배경 하드코딩 → `--ops-server-chip-bg`/`--ops-device-chip-bg` 테마 토큰 배선)

오케스트레이터 인벤토리(2026-10-02 ~15:06 KST)는 `rg 'bg-\[#|text-\[#' app/src -g '*.tsx' -g
'!*.test.tsx'` 가 찾아낸 마지막 두 건의 프로덕션 하드코딩 Tailwind arbitrary hex —
`ServerPane.tsx` 의 `bg-[#223a2b]` 와 `DevicePane.tsx` 의 `bg-[#1d3149]` — 를 닫는 슬라이스다.
Phase 43 이 이미 두 캡션 칩의 **Foreground** (`--ops-server-accent`/`--ops-device-accent`)를
토큰화했고, 배경은 XAML 정적 리터럴을 그대로 복사한 채 일부러 남겨뒀다 — 이번 슬라이스가 그
나머지 절반을 닫는다.

### WinUI 대조 (정직하게 기록)

- `legacy-winui/.../UI/Views/OperatingHoursSyncPage.xaml:139` — `<Border Background="#223a2b"
  CornerRadius="4" Padding="7,3">` 가 `TextBlock Text="SERVER · UI"`
  (`Foreground="{ThemeResource OpsServerAccentBrush}"`, L141)를 감싼다.
- `legacy-winui/.../UI/Views/OperatingHoursSyncPage.xaml:373` — `<Border Background="#1d3149"
  CornerRadius="4" Padding="7,3">` 가 `TextBlock Text="DEVICE"`
  (`Foreground="{ThemeResource OpsDeviceAccentBrush}"`, L375)를 감싼다.
- 두 `Background` 는 **정적 XAML 리터럴**이다 — `OpsServerAccentBrush`/`OpsDeviceAccentBrush`
  처럼 L21-24/L35-38 `ThemeDictionaries` 에 선언된 이름 붙은 브러시가 아니다. 즉
  `OpsServerChipBackgroundBrush`/`OpsDeviceChipBackgroundBrush` 라는 ThemeResource 는
  **존재하지 않는다**(정직한 공백) — WinUI 는 이 두 칩 배경을 라이트/다크 구분 없이 하드코딩한다.
  그래서 새 CSS 토큰도 라이트/다크 동일 값으로 둔다(새 색을 발명하지 않았다).

### 구현 요약

1. `app/src/app.css` 의 `:root` 와 `.dark` 양쪽에 `--ops-server-chip-bg: #223a2b;` /
   `--ops-device-chip-bg: #1d3149;` 를 Phase 43 악센트 토큰 바로 아래에 추가했다(두 테마 동일
   값 — 의도적). 주석에 `OperatingHoursSyncPage.xaml:139`/`:373` 의 정적 `Border Background`
   리터럴이라는 점과 ThemeResource 가 아니라는 점을 명시했다.
2. `app/src/routes/operating-hours/ServerPane.tsx` 의 `"SERVER · UI"` 칩 클래스를
   `bg-[#223a2b]` → `bg-[var(--ops-server-chip-bg)]` 로 바꿨다. `text-[var(--ops-server-accent)]`
   Foreground, `px-[7px] py-[3px]`, `text-[11px]`, `font-semibold`, `rounded` 는 그대로 유지.
3. `app/src/routes/operating-hours/DevicePane.tsx` 의 `"DEVICE"` 칩 클래스를 `bg-[#1d3149]` →
   `bg-[var(--ops-device-chip-bg)]` 로 바꿨다. Foreground/패딩/폰트/라운딩 역시 그대로 유지.
4. Load/Send-one/Send-all/Compare 버튼, 패널 보더, day 에디터, 배지, diff 하이라이트,
   CompareDialog, Rust 는 전혀 건드리지 않았다.

### 테스트

- `ServerPane.test.tsx` 에 새 `describe` 블록(`it()` 1개) 추가: `"SERVER · UI"` 칩의
  `className` 이 `bg-[var(--ops-server-chip-bg)]` 를 포함하고 `bg-[#223a2b]` 는 포함하지 않는지
  확인. 기존 Phase 43 악센트 `it()` 2개는 그대로 유지.
- `DevicePane.test.tsx` 에 새 `describe` 블록(`it()` 1개) 추가: `"DEVICE"` 칩의 `className` 이
  `bg-[var(--ops-device-chip-bg)]` 를 포함하고 `bg-[#1d3149]` 는 포함하지 않는지 확인. 기존
  Phase 43 악센트 `it()` 2개는 그대로 유지.

### Measured counts

오케스트레이터 실측(2026-10-02 ~15:12 KST). Claude 세션은 `pnpm`/`cargo` 권한이 거부되어
projected 수치만 남겼고, 오케스트레이터가 측정·기록했다. 파일 수는 Phase 51 기준 **84** 유지
(기존 `ServerPane.test.tsx`/`DevicePane.test.tsx` 에 `it()` 2개 추가, 신규 파일 없음) —
Claude 투사치 "83"은 Phase 51 이후 기준과 어긋나 실측으로 정정.

| 명령 | 결과 |
|---|---|
| `cd app && pnpm typecheck` | **PASS** |
| `cd app && pnpm lint` | **PASS** |
| `cd app && pnpm test` | **PASS** — vitest **511** / **84** files (Phase 51 509 + ServerPane/DevicePane chip-bg `it()` 2건; 파일 수 불변) |
| `cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee` | **PASS** — **584** unchanged (Rust 미변경) |
| `cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings` | **PASS** — clean |

직접 확인 가능했던 것(`rg`, 셔닝 권한 불필요):

```bash
rg 'bg-\[#223a2b\]|bg-\[#1d3149\]' app/src -g '*.tsx' -g '*.ts'
```

프로덕션 파일 히트 없음 — 남은 결과는 신규 테스트 `it()` 의 부정 어서션
(`.not.toContain(...)`)뿐이다.

```bash
rg 'bg-\[#|text-\[#' app/src -g '*.tsx' -g '!*.test.tsx'
```

빈 결과 — `app/src` 프로덕션 TSX 아래 Tailwind arbitrary hex (`bg-[#...]`/`text-[#...]`) 가
전부 없어졌다.

### 안 건드린 것 (의도적)

- PowerTab/FileEditor 의 `amber-*` 경고 배너 — Tailwind named 클래스(arbitrary hex 아님)라 이
  인벤토리에 안 걸렸고, 대응 ThemeDictionary 짝도 아직 조사되지 않아 범위 밖.
- CompareDialog, 상태 배지, day-row 하이라이트, summary 카운트 색 — Phase 30/33/42/43 에서 이미
  토큰화 완료.
- Load/Send 버튼 크롬, 패널 보더, 악센트 Foreground — Phase 42/43 그대로.
- 출처 `Ellipse` — Phase 43 이 의도적으로 미룬 그대로.
- Autosync 카운트다운, 서버 모니터, 릴리즈 노트, Minimize/Maximize 호버, 분리창
  `AppWindowTitleBar` 12색 — 전혀 건드리지 않았다.
- Rust, 스토어, IPC — 전혀 건드리지 않았다.
- 커밋/푸시하지 않았다(오케스트레이터가 커밋).

### 변경 파일 목록

| 파일 | 변경 |
|---|---|
| `app/src/app.css` | `:root`/`.dark` 에 `--ops-server-chip-bg: #223a2b;` / `--ops-device-chip-bg: #1d3149;` 추가(양 테마 동일) |
| `app/src/routes/operating-hours/ServerPane.tsx` | SERVER · UI 칩 클래스 `bg-[#223a2b]` → `bg-[var(--ops-server-chip-bg)]` |
| `app/src/routes/operating-hours/DevicePane.tsx` | DEVICE 칩 클래스 `bg-[#1d3149]` → `bg-[var(--ops-device-chip-bg)]` |
| `app/src/routes/operating-hours/ServerPane.test.tsx` | 새 `describe`(`it()` 1개) — 칩 배경 토큰 클래스 어서션 |
| `app/src/routes/operating-hours/DevicePane.test.tsx` | 새 `describe`(`it()` 1개) — 칩 배경 토큰 클래스 어서션 |
| `docs/migration-status.md` | 요약 Phase 52 항목 + §6 "운영시간 — 서버/장치 패널" 행 + 이 절 |

### English summary

The orchestrator's inventory (2026-10-02 ~15:06 KST) named the last two hardcoded production
Tailwind arbitrary hex backgrounds under `app/src` — `ServerPane.tsx`'s `bg-[#223a2b]` and
`DevicePane.tsx`'s `bg-[#1d3149]` — as this slice's target. Phase 43 already tokenized both
caption chips' **foreground** (`--ops-server-accent`/`--ops-device-accent`) and deliberately left
the backgrounds as literal copies of the XAML static hex; this slice closes that other half.

Honest WinUI note: `OperatingHoursSyncPage.xaml:139`/`:373` wrap `"SERVER · UI"`/`"DEVICE"` in a
`<Border Background="#223a2b"/"#1d3149">` that is a **static XAML literal**, not a named brush in
the `ThemeDictionaries` block (unlike `OpsServerAccentBrush`/`OpsDeviceAccentBrush`). There is no
`OpsServerChipBackgroundBrush`/`OpsDeviceChipBackgroundBrush` ThemeResource — WinUI hardcodes these
same two hex values regardless of theme. The new CSS tokens follow that honestly: same hex in
both `:root` and `.dark`, no invented light/dark pair.

Added `--ops-server-chip-bg: #223a2b` and `--ops-device-chip-bg: #1d3149` to both `:root` and
`.dark` in `app/src/app.css`, right below the Phase 43 accent tokens, with comments citing the
exact XAML lines. Switched `ServerPane.tsx`'s chip class from `bg-[#223a2b]` to
`bg-[var(--ops-server-chip-bg)]` and `DevicePane.tsx`'s from `bg-[#1d3149]` to
`bg-[var(--ops-device-chip-bg)]`, leaving the Phase 43 foreground classes, padding, font size, and
every other caption-chip/panel-border/Load-Send class untouched.

Added one new `it()` to each of `ServerPane.test.tsx` and `DevicePane.test.tsx` asserting the
chip's `className` contains the new `bg-[var(--ops-...-chip-bg)]` class and excludes the old
`bg-[#...]` literal, alongside the existing Phase 43 accent assertions (kept unchanged).

Orchestrator measured 2026-10-02 ~15:12 KST: typecheck/lint PASS, vitest **511**/84 (two new
`it()` in existing ServerPane/DevicePane test files; Claude's projected file count "83" corrected
to the Phase 51 baseline **84**), cargo **584** unchanged, clippy clean. Directly verified:

```bash
rg 'bg-\[#223a2b\]|bg-\[#1d3149\]' app/src -g '*.tsx' -g '*.ts'
# no production hits — remaining matches are negative assertions in the new test it() blocks

rg 'bg-\[#|text-\[#' app/src -g '*.tsx' -g '!*.test.tsx'
# empty — no hardcoded Tailwind arbitrary hex left in production TSX under app/src
```

Remaining documented chrome gaps (PowerTab/FileEditor `amber-*` warning banners, Minimize/Maximize
`hover:bg-black/10`, detached-window `AppWindowTitleBar` 12-color port) stay out of scope, as
instructed.

## Phase 53 verification (PowerTab RelayWarning 경고 배너 하드코딩 `amber-*` → `--conn-caution-fg`/`--conn-caution-bg` 테마 토큰 배선)

오케스트레이터 인벤토리(2026-10-02 ~15:15 KST)는 Phase 52 가 `app/src` 아래 프로덕션 Tailwind
arbitrary hex (`bg-[#…]`/`text-[#…]`) 를 전부 닫았다고 확인한 뒤, 남은 작은 비-토큰 크롬 중
`PowerTab.tsx` 의 RelayWarning 배너(`border-amber-300 bg-amber-50 … dark:border-amber-500/50
dark:bg-amber-500/10`)를 이번 슬라이스 대상으로 지목했다. `FileEditor.tsx` 의 비슷한
`amber-*` 저장-차단 배너는 WinUI `InfoBar Severity="Warning"`(다른 컨트롤)이라 범위 밖으로
남겨뒀다 — 이번에 만드는 `--conn-caution-*` 토큰을 나중에 재사용할 자리로만 기록한다.

### WinUI 대조 (정직하게 기록)

- `legacy-winui/.../UI/Views/DeviceDetailPage.xaml:818` — `Border Background=
  "{ThemeResource SystemFillColorCautionBackgroundBrush}"`.
- 같은 파일 `:820` — `BorderBrush="{ThemeResource SystemFillColorCautionBrush}"`
  (`BorderThickness="1"`).
- 같은 파일 `:828` — `FontIcon Foreground="{ThemeResource SystemFillColorCautionBrush}"`
  (`Glyph="&#xE7BA;"`) — React 는 이 아이콘 자리를 이모지 `⚠` 텍스트로 대신한다(별도 아이콘
  엘리먼트 도입은 이번 슬라이스 범위 밖).
- 같은 파일 `:831` — `TextBlock` `DeviceDetail_RelayWarning` 은
  `Foreground="{ThemeResource TextFillColorPrimaryBrush}"`(**기본 전경, Caution 아님**). React
  는 이모지와 본문을 같은 `<p>` 에 담으므로, `<p>` 자체는 배경/테두리만 caution 토큰을 쓰고
  글자색은 별도로 지정하지 않는다(상속되는 기본 전경 그대로) — 다크 모드에서 문단 전체를 노랗게
  칠하면 WinUI 의 "본문은 primary, 테두리/배경/아이콘만 caution" 구조와 어긋난다.
- Fluent 헥스 출처: microsoft-ui-xaml `Common_themeresources_any.xaml` — 라이트 Caution
  `#9D5D00`/CautionBackground `#FFF4CE`, 다크 Caution `#FCE100`/CautionBackground `#433519`.

### 구현 요약

1. `app/src/app.css` 의 `:root`/`.dark` 양쪽, `--conn-success-fg`/`--conn-success-bg`
   (Phase 34) 바로 아래에 `--conn-caution-fg`/`--conn-caution-bg` 를 추가했다 — 라이트
   `#9d5d00`/`#fff4ce`, 다크 `#fce100`/`#433519`. 주석에 `DeviceDetailPage.xaml:818`/`:820` 과
   Fluent `SystemFillColorCaution(Background)Brush` 이름을 명시했다.
2. `app/src/routes/device-detail/PowerTab/PowerTab.tsx` 의 RelayWarning `<p>` 클래스를
   `rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs dark:border-amber-500/50
   dark:bg-amber-500/10` → `rounded-lg border border-[var(--conn-caution-fg)]
   bg-[var(--conn-caution-bg)] p-3 text-xs` 로 바꿨다 — `dark:` 오버라이드가 전부 사라지고 테마
   전환은 CSS 변수 값 교체가 담당한다. `rounded-lg`/`p-3`/`text-xs` 레이아웃은 그대로 유지(픽셀
   단위 XAML `Padding` 포팅이 아니라 기존 React 레이아웃 패리티 유지가 목적).
3. Power ON/OFF 버튼, SlideToUnlock, 잠금 아이콘/제목, 에러 상태 원, `powerStatusMessage`,
   FileEditor, TitleBar 는 전혀 건드리지 않았다.

### 테스트

- `PowerTab.test.tsx` 에 새 `it()` 1개 추가: `DeviceDetail_RelayWarning` 의 한국어 문자열
  일부로 배너를 찾아(`getByText` 정규식 → `.closest("p")`) `className` 이 `conn-caution` 을
  포함하고 `amber-` 는 포함하지 않는지 확인. 기존 안전/슬라이드/전원 회귀 `it()` 블록은 그대로
  유지했다.

### Measured counts

오케스트레이터 실측(2026-10-02 ~15:22 KST). Claude 세션은 `pnpm`/`cargo` 권한이 거부되어
projected 수치만 남겼고, 오케스트레이터가 측정·기록했다. 파일 수는 Phase 52 기준 **84** 유지
(기존 `PowerTab.test.tsx` 에 `it()` 1개 추가, 신규 파일 없음) — Claude 투사치와 일치.

| 명령 | 결과 |
|---|---|
| `cd app && pnpm typecheck` | **PASS** |
| `cd app && pnpm lint` | **PASS** |
| `cd app && pnpm test` | **PASS** — vitest **512** / **84** files (Phase 52 511 + `PowerTab.test.tsx` 새 `it()` 1건; 파일 수 불변) |
| `cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee` | **PASS** — **584** unchanged (Rust 미변경) |
| `cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings` | **PASS** — clean |

직접 확인 가능했던 것(`rg`, 셸 권한 불필요):

```bash
rg 'amber-' app/src/routes/device-detail/PowerTab -g '*.tsx' -g '!*.test.tsx'
```

히트 없음 — PowerTab 프로덕션 TSX 아래 `amber-*` 가 전부 없어졌다.

```bash
rg 'amber-' app/src -g '*.tsx' -g '!*.test.tsx'
```

남은 히트는 `FileEditor.tsx` 뿐이다(의도적으로 범위 밖에 남김, 위 "WinUI 대조" 참고).

### 안 건드린 것 (의도적)

- `FileEditor.tsx` 의 `amber-*` 저장-차단 배너(`InfoBar Severity="Warning"`) — 다른 컨트롤이라
  이번 토큰을 재사용할 다음 슬라이스로 남긴다.
- `TitleBar.tsx` Minimize/Maximize `hover:bg-black/10`, 분리창 `AppWindowTitleBar` 12색 — 전혀
  건드리지 않았다.
- Power ON/OFF 버튼, SlideToUnlock, 잠금 아이콘/제목, 에러 상태 원, `powerStatusMessage` — Phase
  35/36/37/40/49 가 이미 토큰화 완료, 이번 슬라이스는 안 건드렸다.
- Rust, 스토어, IPC — 전혀 건드리지 않았다.
- 커밋/푸시하지 않았다(오케스트레이터가 커밋).

### 변경 파일 목록

| 파일 | 변경 |
|---|---|
| `app/src/app.css` | `:root`/`.dark` 에 `--conn-caution-fg`/`--conn-caution-bg` 추가(라이트 `#9d5d00`/`#fff4ce`, 다크 `#fce100`/`#433519`) |
| `app/src/routes/device-detail/PowerTab/PowerTab.tsx` | RelayWarning `<p>` 클래스에서 `amber-*`(+ `dark:` 오버라이드) 제거, `border-[var(--conn-caution-fg)] bg-[var(--conn-caution-bg)]` 로 교체 |
| `app/src/routes/device-detail/PowerTab/PowerTab.test.tsx` | 새 `it()` 1개 — RelayWarning 배너 클래스가 `conn-caution` 을 포함하고 `amber-` 는 제외하는지 어서션 |
| `docs/migration-status.md` | 요약 Phase 53 항목 + §6 "장치 상세 — 전원 릴레이" 행 + 이 절 |

### English summary

The orchestrator's inventory (2026-10-02 ~15:15 KST) confirmed Phase 52 closed every production
Tailwind arbitrary hex under `app/src`, then named PowerTab's RelayWarning banner (hardcoded
`amber-*` + `dark:` overrides) as the next small non-token chrome item with a clean 1:1 Fluent
`ThemeResource` twin. `FileEditor.tsx`'s similar `amber-*` save-block banner uses WinUI `InfoBar
Severity="Warning"` (a different control) and is deliberately deferred — it's the intended future
consumer of the same `--conn-caution-*` tokens.

Honest WinUI note: `DeviceDetailPage.xaml:818`/`:820` set the banner's `Border`
`Background`/`BorderBrush` to `SystemFillColorCautionBackgroundBrush`/`SystemFillColorCautionBrush`,
and `:828`'s `FontIcon` uses the same Caution brush for its glyph foreground. But `:831`'s
`TextBlock` body text uses `TextFillColorPrimaryBrush` — **not** Caution. Since React packs the
`⚠` emoji and body text into one `<p>`, only the element's background/border get the new caution
tokens; the text color is left unset (inherits the default foreground), matching WinUI's
primary-text body rather than forcing the whole paragraph to caution yellow in dark mode.

Added `--conn-caution-fg`/`--conn-caution-bg` to both `:root` (`#9d5d00`/`#fff4ce`) and `.dark`
(`#fce100`/`#433519`) in `app/src/app.css`, right below the Phase 34 `--conn-success-*` pair, with
comments citing the exact XAML lines and Fluent brush names. Switched PowerTab's RelayWarning `<p>`
class from `rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs dark:border-amber-500/50
dark:bg-amber-500/10` to `rounded-lg border border-[var(--conn-caution-fg)]
bg-[var(--conn-caution-bg)] p-3 text-xs` — the `dark:` overrides are gone entirely since the CSS
variables themselves swap per theme. Layout classes (`rounded-lg`/`p-3`/`text-xs`) are unchanged.

Added one new `it()` to `PowerTab.test.tsx` asserting the RelayWarning banner's `className`
contains `conn-caution` and excludes `amber-`, alongside the existing safety/slide/power
regression suite (left unchanged).

Orchestrator measured 2026-10-02 ~15:22 KST: typecheck/lint PASS, vitest **512**/84 (one new
`it()` on existing `PowerTab.test.tsx`), cargo **584** unchanged, clippy clean. Claude's session
had `pnpm`/`cargo` denied and left projected-only numbers; the table above now records the
orchestrator measurement. Directly verified:

```bash
rg 'amber-' app/src/routes/device-detail/PowerTab -g '*.tsx' -g '!*.test.tsx'
# no hits

rg 'amber-' app/src -g '*.tsx' -g '!*.test.tsx'
# only remaining hit is FileEditor.tsx, deliberately deferred
```

FileEditor's `amber-*` InfoBar-warning banner, TitleBar Minimize/Maximize `hover:bg-black/10`, and
the detached-window `AppWindowTitleBar` 12-color port remain out of scope, as instructed.

## Phase 54 verification (FileEditor 저장-차단 경고 배너 하드코딩 `amber-*` → `--conn-caution-fg`/`--conn-caution-bg` 토큰 재사용)

오케스트레이터 인벤토리(2026-10-02 ~15:23 KST)는 Phase 53 이 PowerTab RelayWarning 의 `amber-*`
를 닫고 `--conn-caution-fg`/`--conn-caution-bg` 를 새로 만든 뒤, 같은 패턴의 마지막 production
`amber-*` 잔존지로 `FileEditor.tsx` 의 저장-차단(`role="alert"`) 배너를 지목했다. 이번 슬라이스는
그 배너의 border/bg 와 AlertTriangle 아이콘 색을 Phase 53 토큰으로 **재사용**만 하고, 새 CSS 변수는
추가하지 않는다.

### WinUI 대조 (정직하게 기록)

- `legacy-winui/.../UI/Views/DeviceDetailPage.xaml:896-901`:
  ```xml
  <InfoBar Severity="Warning"
           IsOpen="{x:Bind ViewModel.IsFileSaveBlocked, Mode=OneWay}"
           IsClosable="False"
           Title="저장 차단됨"
           Message="{x:Bind ViewModel.FileSaveBlockWarning, Mode=OneWay}"/>
  ```
- WinUI `InfoBar` 는 `Severity="Warning"` 을 컨트롤 템플릿 안에서 Fluent Caution 팔레트
  (`SystemFillColorCautionBrush`/`SystemFillColorCautionBackgroundBrush`)로 직접 매핑한다 — 이
  페이지에 `FileSaveBlockedInfoBarBrush` 같은 페이지-로컬 ThemeResource 는 **없다**(정직한 공백).
  Phase 53 이 PowerTab RelayWarning 용으로 이미 만든 `--conn-caution-fg`/`--conn-caution-bg` 가
  바로 그 Caution 팔레트의 React 쪽 대응이므로, 새 토큰 이름(`--infobar-warning-*` 등)을 만들지
  않고 그대로 재사용하는 것이 의도된 포팅이다.
- InfoBar 의 메시지 본문은 Severity 색이 아니라 기본/보조 전경을 쓴다(아이콘/테두리/배경만
  Severity 팔레트) — React 의 두 `<p>`(제목 `font-medium`, 본문 `text-[hsl(var(--muted-foreground))]`)
  는 그대로 두고 배경/테두리/아이콘만 caution 토큰으로 바꾼 이유다.

### 구현 요약

1. `app/src/routes/device-detail/FilesTab/FileEditor.tsx` 의 저장-차단 `role="alert"` div 클래스를
   `border border-amber-500/50 bg-amber-500/10` → `border-[var(--conn-caution-fg)]
   bg-[var(--conn-caution-bg)]` 로 바꿨다. `flex`/`gap-2`/`rounded-md`/`p-3`/`text-sm` 레이아웃은
   그대로 유지.
2. 같은 블록의 `AlertTriangle` 클래스를 `text-amber-500` → `text-[var(--conn-caution-fg)]` 로
   바꿨다(`size={16}`/`mt-0.5 shrink-0`/`aria-hidden` 은 그대로).
3. 제목 `<p className="font-medium">`, 본문 `<p className="text-[hsl(var(--muted-foreground))]">`,
   `<textarea>`, Verify/Save `<Button>`, FileTree 는 전혀 건드리지 않았다.
4. `app/src/app.css` 는 읽기만 했다 — `--conn-caution-fg`/`--conn-caution-bg` 가 `:root`/`.dark`
   양쪽에 Phase 53 그대로 남아있음을 확인했고, 새 변수는 추가하지 않았다.

### 테스트

- `FilesTab/FilesTab.test.tsx` 에 새 `it()` 1개 추가(`"paints the save-block warning with the
  shared caution tokens, not hardcoded amber"`): 잘림(`isTruncated`) 픽스처로 배너를 띄운 뒤
  `getByRole("alert")` 의 `className` 이 `conn-caution` 을 포함하고 `amber-` 는 포함하지 않는지,
  그 안의 `<svg>`(AlertTriangle) `class` 속성도 같은 조건을 만족하는지 확인한다. 기존
  truncation/read-fail/save/verify 회귀 `it()` 블록은 그대로 유지했다 — 파일 수는 84 로 불변(기존
  파일에 `it()` 만 추가).

### Measured counts

오케스트레이터 실측(2026-10-02 ~15:38 KST). Claude 세션은 `pnpm`/`cargo` 권한이 거부되어
projected 수치만 남겼고, 오케스트레이터가 측정·기록했다. 파일 수는 Phase 53 기준 **84** 유지
(기존 `FilesTab.test.tsx` 에 `it()` 1개 추가, 신규 파일 없음) — Claude 투사치와 일치.

| 명령 | 결과 |
|---|---|
| `cd app && pnpm typecheck` | **PASS** |
| `cd app && pnpm lint` | **PASS** |
| `cd app && pnpm test` | **PASS** — vitest **513** / **84** files (Phase 53 512 + `FilesTab.test.tsx` 새 `it()` 1건; 파일 수 불변) |
| `cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee` | **PASS** — **584** unchanged (Rust 미변경) |
| `cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings` | **PASS** — clean |

직접 확인 가능했던 것(`rg`, 셸 권한 불필요):

```bash
rg 'amber-' app/src -g '*.tsx' -g '!*.test.tsx'
# no hits
```

```bash
rg 'amber-|hover:bg-black/10' app/src -g '*.tsx' -g '!*.test.tsx'
# only hit: app/src/shell/TitleBar.tsx (Minimize/Maximize hover:bg-black/10, out of scope)
```

### 안 건드린 것 (의도적)

- PowerTab RelayWarning — Phase 53 완료, 이번에 건드리지 않았다.
- `TitleBar.tsx` Minimize/Maximize `hover:bg-black/10`, 분리창 `AppWindowTitleBar` 12색 — 전혀
  건드리지 않았다. 남은 production non-token 크롬은 이 TitleBar 항목뿐이다.
- `app/src/app.css` — 새 CSS 변수를 추가하지 않았다(읽기만 했다).
- FileEditor 의 제목/본문 텍스트 색, `<textarea>`, Verify/Save 버튼, FileTree, Rust, 스토어, IPC —
  전혀 건드리지 않았다.
- 커밋/푸시하지 않았다(오케스트레이터가 커밋).

### 변경 파일 목록

| 파일 | 변경 |
|---|---|
| `app/src/routes/device-detail/FilesTab/FileEditor.tsx` | 저장-차단 배너 div `border-amber-500/50 bg-amber-500/10` → `border-[var(--conn-caution-fg)] bg-[var(--conn-caution-bg)]`; AlertTriangle `text-amber-500` → `text-[var(--conn-caution-fg)]` |
| `app/src/routes/device-detail/FilesTab/FilesTab.test.tsx` | 새 `it()` 1개 — 저장-차단 배너 `className` 이 `conn-caution` 을 포함하고 `amber-` 는 제외하는지(배너 div + AlertTriangle svg 모두) 어서션 |
| `docs/migration-status.md` | 요약 Phase 54 항목 + §6 "장치 상세 — 파일 편집/저장/검증" 행 + 이 절 |

### English summary

The orchestrator's inventory (2026-10-02 ~15:23 KST) named FileEditor's save-block `role="alert"`
banner as the last production `amber-*` site matching PowerTab's RelayWarning pattern that Phase 53
just closed. WinUI's source is `DeviceDetailPage.xaml:896-901`'s `InfoBar Severity="Warning"` — this
page has no local `FileSaveBlockedInfoBarBrush` ThemeResource; `InfoBar` maps `Severity="Warning"`
to the Fluent Caution palette inside its own control template, the same palette Phase 53 already
exposed as `--conn-caution-fg`/`--conn-caution-bg`. This slice reuses those tokens rather than
inventing new ones.

Changed `FileEditor.tsx`'s save-block div from `border-amber-500/50 bg-amber-500/10` to
`border-[var(--conn-caution-fg)] bg-[var(--conn-caution-bg)]`, and the `AlertTriangle` icon from
`text-amber-500` to `text-[var(--conn-caution-fg)]`. Layout classes (`flex`/`gap-2`/`rounded-md`/
`p-3`/`text-sm`) and both paragraph text colors (title `font-medium`, body
`text-[hsl(var(--muted-foreground))]`) are unchanged — WinUI's `InfoBar` keeps its message text at
default/secondary foreground even at `Severity="Warning"`, only the chrome (border/background/icon)
takes the Severity color. No new CSS variables were added; `app.css` was read-only this slice.

Added one new `it()` to `FilesTab.test.tsx` asserting the save-block alert's `className` contains
`conn-caution` and excludes `amber-`, and that its `AlertTriangle` `<svg>` does the same, alongside
the existing truncation/read-fail/save/verify regression suite (left unchanged, file count stays 84).

Claude's session had `pnpm`/`cargo` denied by permission policy; the orchestrator measured
2026-10-02 ~15:38 KST and recorded typecheck/lint PASS, vitest **513**/84, cargo **584**,
clippy clean (matches Claude's projected counts). Directly verified (`rg`):

```bash
rg 'amber-' app/src -g '*.tsx' -g '!*.test.tsx'
# no hits — FileEditor was the last production amber-* site
```

Remaining production non-token chrome after this slice is `TitleBar.tsx`'s Minimize/Maximize
`hover:bg-black/10` only, plus the already-documented detached-window `AppWindowTitleBar` 12-color
port. Neither was started, as instructed.

## Phase 55 verification (`TitleBar.tsx` Minimize/Maximize 하드코딩 `hover:bg-black/10` → `--titlebar-caption-hover` 테마 토큰 배선)

오케스트레이터 인벤토리(2026-10-02 ~15:38 KST)는 Phase 54 가 명시적으로 범위 밖에 남긴
`TitleBar.tsx` 의 Minimize/Maximize `hover:bg-black/10` 를 마지막 프로덕션 non-token 크롬으로
지목했다. 이 슬라이스가 그것을 닫는다.

### WinUI 대조 (정직하게 기록)

- `legacy-winui/.../MainWindow.xaml:28-55`(`AppTitleBar` Grid) 와 `MainWindow.xaml.cs:64-65`
  (`ExtendsContentIntoTitleBar = true; SetTitleBar(AppTitleBar);`)는 Phase 51 때와 동일 —
  Minimize/Maximize/Close 캡션 버튼은 **OS 가 직접 그린다**. `AppTitleBar` 안에는 back
  버튼/제목/버전 배지만 있고 캡션 버튼용 `Foreground`/`Background` ThemeResource 는 전혀 없다
  (정직한 공백, Phase 51 Close 때와 같은 상황).
- 저장소에서 non-Close 캡션 hover 를 커스터마이즈하는 유일한 WinUI 경로는 분리된 시리얼
  모니터 창이다 — `legacy-winui/.../UI/Views/SerialMonitorWindow.xaml.cs:52-57`:
  ```csharp
  appWindow.TitleBar.ButtonHoverBackgroundColor =
      isLight ? Color.FromArgb(255, 225, 225, 225) : Color.FromArgb(255, 60, 60, 60);
  ```
  라이트 `#E1E1E1` / 다크 `#3C3C3C`. 이 창은 `AppWindowTitleBar` 네이티브 캡션 버튼 전체
  (Minimize/Maximize/Close 공통)에 이 회색을 건다 — Close 만 따로 빨강으로 구분하지 않는다.
  Phase 51 이 이미 이 파일을 인용해 두었지만(Close 토큰 주석에서 "Close 만 빨강으로 구분하지
  않는다"고 기록) 그 회색 호버 자체는 포팅하지 않고 남겨뒀던 것이, 이번 슬라이스가 포팅하는
  대상이다.
- 새 토큰 `--titlebar-caption-hover` 를 만들어 그 헥스를 그대로 인용했다. `--titlebar-close-hover`
  는 건드리지 않았다(Close 는 Windows 캡션 관례대로 빨강 유지, 라이트/다크 동일 `#c42b1c`).
  Fluent SubtleFill 같은 이름을 새로 짓지 않고 이 저장소에 실제로 존재하는 C# 리터럴 헥스를
  그대로 인용한다.

### 구현 요약

1. `app/src/app.css` 의 `:root` 에 `--titlebar-caption-hover: #e1e1e1;` 를
   `--titlebar-close-hover` 바로 뒤에 추가했다. `.dark` 에는 `--titlebar-caption-hover: #3c3c3c;`
   를 같은 위치에 추가했다. 양쪽 모두 주석으로 `SerialMonitorWindow.xaml.cs:54`
   `ButtonHoverBackgroundColor` 를 인용했다.
2. `app/src/shell/TitleBar.tsx` 의 Minimize 버튼 클래스를 `hover:bg-black/10` →
   `hover:bg-[var(--titlebar-caption-hover)]` 로 바꿨다.
3. 같은 파일 Maximize 버튼 클래스도 동일하게 바꿨다.
4. Close 버튼(`hover:bg-[var(--titlebar-close-hover)] hover:text-white`), 버전 배지, 테마
   선택기, 드래그 영역은 전혀 건드리지 않았다. 아이콘 크기/패딩/IPC 핸들러도 그대로다.

### 테스트

- 기존 `app/src/shell/TitleBar.test.tsx`(Phase 51 신규, 이번 슬라이스가 처음으로 확장)에
  `it()` 3개 추가:
  1. Minimize 버튼의 `className` 이 `titlebar-caption-hover` 를 포함하고 `bg-black/10` 은
     포함하지 않는지 확인.
  2. Maximize 버튼도 동일 조건 확인.
  3. Minimize/Maximize 클릭 시 모킹된 `minimize`/`toggleMaximize` 가 각각 정확히 한 번
     호출되는지 확인(IPC 배선 스모크 테스트, Close click 테스트와 같은 패턴).
  기존 Close 관련 `it()` 2개는 그대로 유지했다. 파일 수는 84 로 불변(기존 파일에 `it()` 만
  추가).

### Measured counts

오케스트레이터 실측(2026-10-02 ~15:54 KST). Claude 세션은 `pnpm`/`cargo` 권한이 거부되어
projected 수치만 남겼고, 오케스트레이터가 측정·기록했다. 파일 수는 Phase 54 기준 **84** 유지
(기존 `TitleBar.test.tsx` 에 `it()` 3개 추가, 신규 파일 없음) — Claude 투사치와 일치.

| 명령 | 결과 |
|---|---|
| `cd app && pnpm typecheck` | **PASS** |
| `cd app && pnpm lint` | **PASS** |
| `cd app && pnpm test` | **PASS** — vitest **516** / **84** files (Phase 54 513 + `TitleBar.test.tsx` 새 `it()` 3건; 파일 수 불변) |
| `cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee` | **PASS** — **584** unchanged (Rust 미변경) |
| `cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings` | **PASS** — clean |

직접 확인:

```bash
rg 'hover:bg-black' app/src -g '*.tsx' -g '!*.test.tsx'
# no hits
```

Minimize/Maximize 는 `hover:bg-[var(--titlebar-caption-hover)]`, Close 는
`hover:bg-[var(--titlebar-close-hover)]` — 프로덕션 `hover:bg-black` 잔여 없음.

### 안 건드린 것 (의도적)

- Close 버튼, `--titlebar-close-hover` — Phase 51 그대로, 전혀 건드리지 않았다.
- 버전 배지, 테마 선택기, 드래그 영역 — 전혀 건드리지 않았다.
- 분리창 `AppWindowTitleBar` 12색 전체 포트(Background/Foreground/Inactive/Pressed 등) —
  Windows 전용이고 이미 미이식으로 기록돼 있다. 이번 슬라이스는 그중 hover 배경 2색(light/dark)
  만 Main TitleBar Minimize/Maximize 에 인용했을 뿐, 분리창 자체나 나머지 10색은 손대지 않았다.
- Rust, 스토어, 윈도우 IPC(`minimize`/`toggleMaximize`/`close`) — 전혀 건드리지 않았다.
- 커밋/푸시하지 않았다(오케스트레이터가 커밋).

### 변경 파일 목록

| 파일 | 변경 |
|---|---|
| `app/src/app.css` | `:root`/`.dark` 에 `--titlebar-caption-hover` 추가(라이트 `#e1e1e1`/다크 `#3c3c3c`, `SerialMonitorWindow.xaml.cs:54` 인용 주석) |
| `app/src/shell/TitleBar.tsx` | Minimize/Maximize 버튼 클래스 `hover:bg-black/10` → `hover:bg-[var(--titlebar-caption-hover)]` |
| `app/src/shell/TitleBar.test.tsx` | 새 `it()` 3개 — Minimize/Maximize 토큰 클래스 어서션 + IPC 클릭 스모크 테스트 |
| `docs/migration-status.md` | 요약 Phase 55 항목 + §6 "커스텀 타이틀바 + 버전 배지" 행 + 이 절 |

### English summary

The orchestrator's inventory (2026-10-02 ~15:38 KST) named `TitleBar.tsx`'s Minimize/Maximize
`hover:bg-black/10` — explicitly deferred by Phase 54 — as the last remaining production
non-token chrome under `app/src`. `MainWindow.xaml`/`.xaml.cs` draw all three caption buttons via
the OS (`ExtendsContentIntoTitleBar` + `SetTitleBar`), so there is no MainWindow ThemeResource for
caption hover at all — the same honest gap Phase 51 documented for Close. The only in-repo WinUI
path customizing non-Close caption hover is the detached serial-monitor window's
`SerialMonitorWindow.xaml.cs:52-57` `ButtonHoverBackgroundColor` (light `FromArgb(255, 225, 225,
225)` / dark `FromArgb(255, 60, 60, 60)`), which colors *all* caption buttons on that window, not
just non-Close ones. This slice cites those exact hexes for a new token
`--titlebar-caption-hover` (`#e1e1e1` light / `#3c3c3c` dark) rather than inventing a Fluent
SubtleFill name. `--titlebar-close-hover` (`#c42b1c`, Phase 51) is untouched — Close keeps the
Windows caption red convention.

Changed `TitleBar.tsx`'s Minimize and Maximize button classes from `hover:bg-black/10` to
`hover:bg-[var(--titlebar-caption-hover)]`. Close, the version badge, the theme select, and the
drag region are unchanged; icon sizes, padding, and IPC handlers are unchanged.

Added three new `it()` blocks to the existing `TitleBar.test.tsx` (first extended since Phase 51):
Minimize's className contains `titlebar-caption-hover` and excludes `bg-black/10`; Maximize same;
clicking Minimize/Maximize calls the mocked `minimize`/`toggleMaximize` once each. Existing Close
tests are unchanged. File count stays 84.

Claude's session had `pnpm`/`cargo` denied by permission policy; the orchestrator measured
2026-10-02 ~15:54 KST and recorded typecheck/lint PASS, vitest **516**/84, cargo **584**,
clippy clean (matches Claude's projected counts). Directly verified (`rg`):

```bash
rg 'hover:bg-black' app/src -g '*.tsx' -g '!*.test.tsx'
# no hits — Minimize/Maximize was the last production hover:bg-black site
```

Production Tailwind status colors / `amber-*` / `hover:bg-black` are gone. Remaining Linux-hostable
chrome candidates live in ops ThemeDictionaries not yet wired (e.g. `OpsAutoSyncBadgeBrush` on
`AutosyncCountdownBadge`, which still uses muted border/foreground), plus the Windows-only
detached-window `AppWindowTitleBar` 12-color port (skipped on this host).

## Phase 56 verification (`AutosyncCountdownBadge.tsx` muted shadcn 핀 → `--ops-autosync-badge-bg` + 기존 `--ops-device-panel-border`/`--ops-device-accent` 테마 토큰 배선)

오케스트레이터 인벤토리(2026-10-02 ~15:55 KST)는 Phase 55 이후 남은 "narrow, surgical" 후보로
`AutosyncCountdownBadge.tsx` 의 muted shadcn 핀(`border-[hsl(var(--border))]` /
`text-[hsl(var(--muted-foreground))]`)을 지목했다 — WinUI `AutoSyncBadge` 는 실제로 파란
배지를 그리는데 React 는 회색 핀이었던 정직한 공백.

### WinUI 대조 (정직하게 기록)

- `legacy-winui/.../UI/Views/OperatingHoursSyncPage.xaml:88-106` 의 `AutoSyncBadge` Border:
  ```xml
  <Border x:Name="AutoSyncBadge"
          Background="{ThemeResource OpsAutoSyncBadgeBrush}"
          BorderBrush="{ThemeResource OpsDevicePanelBorderBrush}"
          BorderThickness="1" CornerRadius="999" Padding="12,5" …>
      <StackPanel Orientation="Horizontal" Spacing="6">
          <FontIcon Glyph="&#xE895;" FontSize="11"
                    Foreground="{ThemeResource OpsDeviceAccentBrush}"/>
          <TextBlock Text="{x:Bind ViewModel.AutoSyncBadgeText, Mode=OneWay}"
                     Foreground="{ThemeResource OpsDeviceAccentBrush}"
                     FontSize="12" FontWeight="SemiBold"/>
      </StackPanel>
  </Border>
  ```
- ThemeDictionaries: `OperatingHoursSyncPage.xaml:25` light `OpsAutoSyncBadgeBrush` `#2563eb`,
  `:39` dark `#1f4f88`.
- `OpsDevicePanelBorderBrush`/`OpsDeviceAccentBrush` 는 이미 Phase 42/43 에서
  `--ops-device-panel-border`/`--ops-device-accent` 로 포팅돼 있어 재사용했다 — 새로 만든 토큰은
  `--ops-autosync-badge-bg` 하나뿐.
- `FontIcon`(`E895`)은 들이지 않았다 — 슬라이스를 chrome-only 로 작게 유지하려는 작업 지시에
  따라 텍스트만 포팅했다(범위 밖, 선택적).

### 구현 요약

1. `app/src/app.css` 의 `:root` 에 `--ops-autosync-badge-bg: #2563eb;` 를 `--ops-device-chip-bg`
   바로 뒤에 추가했다(주석: `OpsAutoSyncBadgeBrush`, `OperatingHoursSyncPage.xaml:25`). `.dark`
   에는 `--ops-autosync-badge-bg: #1f4f88;` 를 같은 위치에 추가했다(주석: `:39`).
2. `app/src/routes/operating-hours/AutosyncCountdownBadge.tsx` 의 배지 `<span>` 클래스를
   `border-[hsl(var(--border))]` / `text-[hsl(var(--muted-foreground))]` 에서
   `border-[var(--ops-device-panel-border)]` / `bg-[var(--ops-autosync-badge-bg)]` /
   `text-[var(--ops-device-accent)]` 로 바꿨다. WinUI `FontWeight="SemiBold"` 를 인용해
   `font-semibold` 도 추가했다. `rounded-full`/`inline-flex`/`items-center`/패딩은 그대로다.
3. 리스너 effect, 1초 타이머 effect, null-until-event 렌더 분기, i18n 키
   (`OperatingHours_AutosyncCountdown`), 이벤트 이름(`ops://autosync-countdown`)은 전혀
   건드리지 않았다 — 변경은 return 문의 클래스 한 줄뿐.

### 테스트

- 기존 `app/src/routes/operating-hours/AutosyncCountdownBadge.test.tsx`(Phase 14a 신규, 이번
  슬라이스가 처음으로 확장)에 `it()` 1개 추가: 카운트다운 이벤트를 발화시킨 뒤 배지의
  `className` 이 `ops-autosync-badge-bg`/`ops-device-accent`/`ops-device-panel-border` 를
  모두 포함하고 `muted-foreground` 는 포함하지 않는지 확인. 기존 3개 로직 `it()`
  (무이벤트 시 미표시 / 카운트다운 + 0 에서 정지 / unmount 클린업)은 그대로 유지했다. 파일 수는
  84 로 불변.

### Measured counts

오케스트레이터 실측(2026-10-02 ~16:12 KST). Claude 세션은 `pnpm` 권한이 거부되어 projected
수치만 남겼고, 오케스트레이터가 측정·기록했다. 파일 수는 Phase 55 기준 **84** 유지
(기존 `AutosyncCountdownBadge.test.tsx` 에 `it()` 1개 추가, 신규 파일 없음) — Claude 투사치와
일치.

| 명령 | 결과 |
|---|---|
| `cd app && pnpm typecheck` | **PASS** |
| `cd app && pnpm lint` | **PASS** |
| `cd app && pnpm test` | **PASS** — vitest **517** / **84** files (Phase 55 516 + `AutosyncCountdownBadge.test.tsx` 새 `it()` 1건; 파일 수 불변) |
| `cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee` | **PASS** — **584** unchanged (Rust 미변경) |
| `cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings` | **PASS** — clean |

직접 확인:

```bash
rg 'hsl\(var\(--border\)\)|hsl\(var\(--muted-foreground\)\)' app/src/routes/operating-hours/AutosyncCountdownBadge.tsx
# no hits — the muted shadcn pin is gone from this file
```

Badge chrome now cites `--ops-autosync-badge-bg` / `--ops-device-panel-border` /
`--ops-device-accent`; no muted border/foreground remains on the armed badge. Next candidate per
the orchestrator's inventory: DevicePane "전체 비교" button → `OpsWarningBrush` (Phase 57).

## Phase 57 verification (DevicePane "전체 비교" 버튼 평범한 outline 크롬 → `OpsWarningBrush` 테마 토큰 배선)

오케스트레이터 인벤토리(2026-10-02 ~16:13 KST)는 Phase 56 이후 남은 "narrow, surgical" 후보로
DevicePane 의 "전체 비교" 버튼을 지목했다 — WinUI Compare-all 은 `OpsWarningBrush` 로
BorderBrush+Foreground 를 그리는데 React 는 평범한 `variant="outline"` 이었던 정직한 공백.

### WinUI 대조 (정직하게 기록)

- `legacy-winui/.../UI/Views/OperatingHoursSyncPage.xaml:623-635` 의 Compare-all `<Button>`:
  ```xml
  <Button Grid.Column="2"
          MinWidth="118" Height="32" Padding="8,0"
          HorizontalAlignment="Stretch"
          Command="{x:Bind ViewModel.CompareAllDevicesCommand}"
          BorderBrush="{ThemeResource OpsWarningBrush}"
          Foreground="{ThemeResource OpsWarningBrush}">
      <StackPanel Orientation="Horizontal" Spacing="6" HorizontalAlignment="Center">
          <FontIcon Glyph="&#xE8AB;" FontSize="13"/>
          <TextBlock Text="전체 비교" FontSize="12" TextTrimming="CharacterEllipsis"/>
      </StackPanel>
  </Button>
  ```
- ThemeDictionaries: `OperatingHoursSyncPage.xaml:26` light `OpsWarningBrush` `#d97706`, `:40` dark
  `#f59e0b`.
- WinUI 는 `Background` 를 지정하지 않는다 — border + foreground 만 바꾸고 채움은 기본값이다.
  그래서 React 도 `variant="outline"` 을 그대로 두고 보더/텍스트 색만 바꿨다.
- 바로 옆 Compare-one 버튼(`:612-622`)은 `OpsWarningBrush` 바인딩이 없다 — React Compare-one 은
  건드리지 않았다.
- `FontIcon`(`E8AB`)은 들이지 않았다 — Phase 56 과 같은 입장으로 슬라이스를 chrome-only 로 작게
  유지하기 위해 텍스트만 포팅했다(범위 밖, 선택적).
- `--conn-caution-*`(Fluent `SystemFillColorCautionBrush`, Phase 53/54, 헥스 `#9d5d00`/`#fce100`)
  와는 다른 브러시라 재사용하지 않았다 — `OpsWarningBrush` 는 페이지-로컬 ThemeDictionary 브러시.

### 구현 요약

1. `app/src/app.css` 의 `:root` 에 `--ops-warning: #d97706;` 를 `--ops-autosync-badge-bg` 바로
   뒤에 추가했다(주석: `OpsWarningBrush`, `OperatingHoursSyncPage.xaml:26`). `.dark` 에는
   `--ops-warning: #f59e0b;` 를 같은 위치에 추가했다(주석: `:40`).
2. `app/src/routes/operating-hours/DevicePane.tsx` 의 Compare-all `<Button>` 에
   `className="border-[var(--ops-warning)] text-[var(--ops-warning)]"` 를 추가했다.
   `variant="outline"`/`disabled={busy}`/`onClick={() => void compareAllDevices()}`/i18n 키는
   그대로다.
3. Compare-one, Send-one, Send-all, `compareAllDevices`/`compareCurrentDevice`/
   `sendToCurrentDevice`/`sendToAllDevices` 스토어 로직, 이벤트 이름은 전혀 건드리지 않았다 —
   변경은 Compare-all 의 클래스 한 줄뿐.

### 테스트

- 기존 `app/src/routes/operating-hours/DevicePane.test.tsx` 에 `describe` 블록 1개(새 `it()` 2개)
  추가: ① Compare-all 버튼(`getByRole("button", { name: "전체 비교" })`)의 `className` 이
  `border-[var(--ops-warning)]`/`text-[var(--ops-warning)]` 를 모두 포함하는지 확인 ② Compare-one
  버튼(`"이 장치와 비교"`)의 `className` 에 `ops-warning` 이 전혀 없는지 확인. 기존 diff 행/상태
  배지/패널 보더/악센트/칩 배경 `it()` 들은 그대로 유지했다. 파일 수는 84 로 불변.

### Measured counts

오케스트레이터 실측 (2026-10-02 ~16:25 KST) — Claude 세션은 `pnpm`/`cargo` 권한 거부로
미실행이었고, 아래는 오케스트레이터가 미커밋 트리에서 직접 돌린 결과다.

| 명령 | 결과 |
|---|---|
| `cd app && pnpm typecheck` | PASS |
| `cd app && pnpm lint` | PASS |
| `cd app && pnpm test` | vitest **519** / **84** files (Phase 56 517 + `DevicePane.test.tsx` 새 `it()` 2건; 파일 수 불변) |
| `cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee` | **584** passed (unchanged; Rust 미변경) |
| `cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings` | clean |

직접 확인(코드 리뷰, 명령 실행 아님):

```bash
rg 'variant="outline" disabled={busy} onClick={\(\) => void compareAllDevices' app/src/routes/operating-hours/DevicePane.tsx
# no hits — the plain-outline Compare-all button is gone; it now carries the --ops-warning className
```

Compare-all chrome now cites `--ops-warning`; Compare-one stays the plain outline default. 안
건드린 것(의도적): Compare-one/Send-all 크롬, ops 페이지/패널/스케줄 배경 브러시
(`OpsPageBackgroundBrush` 등, 레이아웃 재설계 보류), RailIndicators
`TrafficIndicatorIdleChromeBrush` pill(레이아웃 재설계 보류), 분리창 `AppWindowTitleBar` 12색
(Windows 전용), Rust 전체. 다음 후보(§11/§레이아웃 재설계 범위로 남음): ops 페이지/패널/스케줄
배경 브러시, RailIndicators 칩 pill, `AppWindowTitleBar` 12색 — 모두 Phase 58+ 로 미룸.

## Phase 58 verification (PowerTab 36×36 안전 아이콘 박스 `Background` → `RelayControlIconBackgroundBrush`)

오케스트레이터 인벤토리(2026-10-02 ~16:27 KST)는 Phase 57 이후 남은 "narrow, surgical" 후보로
PowerTab 의 36×36 안전 아이콘 박스를 지목했다 — WinUI 는 `RelayControlIconBackgroundBrush` 로
`Background` 를 그리는데 React 는 shadcn `bg-[hsl(var(--muted))]` 였던 정직한 공백.

### WinUI 대조 (정직하게 기록)

- `legacy-winui/.../UI/Views/DeviceDetailPage.xaml:645-647` 의 아이콘 박스 `<Border>`:
  ```xml
  <Border Width="36" Height="36" CornerRadius="8"
          BorderThickness="1"
          BorderBrush="{x:Bind ViewModel.IsRelayUnlocked, Mode=OneWay, Converter={StaticResource BoolToRelayLockBrushConverter}}"
          Background="{ThemeResource RelayControlIconBackgroundBrush}">
  ```
- ThemeDictionaries: `DeviceDetailPage.xaml:16` light `RelayControlIconBackgroundBrush` `#F8FAFC`,
  `:28` dark `#242424`.
- `BorderBrush`(`boolToRelayLockBrush`, Phase 31)와 안의 `FontIcon`/제목 `Foreground`(Phase 35/40)
  는 이미 포팅돼 있다 — 이번 슬라이스는 `Background` 하나뿐이다.
- 같은 탭의 에러 상태 박스(`DeviceDetailPage.xaml` 의 다른 `<Border>`, React
  `PowerTab.tsx:214`)도 `bg-[hsl(var(--muted))]` 를 쓰지만 WinUI 대응 변환기가 없어(정적 회색
  박스) 손대지 않았다 — 안전 아이콘 박스만 `RelayControlIconBackgroundBrush` 1:1 대응이다.

### 구현 요약

1. `app/src/app.css` 의 `:root` 에 `--relay-icon-bg: #f8fafc;` 를 `--relay-unlocked-text` 바로
   뒤에 추가했다(주석: `RelayControlIconBackgroundBrush`, `DeviceDetailPage.xaml:16`). `.dark`
   에는 `--relay-icon-bg: #242424;` 를 같은 위치에 추가했다(주석: `:28`).
2. `app/src/routes/device-detail/PowerTab/PowerTab.tsx` 의 안전 아이콘 박스 `<div>`
   `className` 에서 `bg-[hsl(var(--muted))]` 를 `bg-[var(--relay-icon-bg)]` 로 바꿨다.
   `h-9 w-9`/`rounded-lg`/`border`, `style={{ borderColor, color }}`, `SegoeFluentIcon` 글리프는
   전혀 건드리지 않았다.
3. 에러 상태 박스(`PowerTab.tsx:214`)의 `bg-[hsl(var(--muted))]`, Power ON/OFF/SlideToUnlock/
   RelayWarning/Compare-all/AutosyncCountdownBadge 는 전혀 건드리지 않았다 — 변경은 아이콘 박스
   클래스 한 줄뿐.

### 테스트

- 기존 `app/src/routes/device-detail/PowerTab/PowerTab.test.tsx` 에 새 `it()` 1개를 "colors the
  lock icon/title..." 바로 뒤에 추가: 안전 아이콘 박스(`LOCK_GLYPH` 에서 `closest('[aria-hidden="true"]')`
  로 찾은 동일 패턴)의 `className` 이 `bg-[var(--relay-icon-bg)]` 를 포함하고
  `bg-[hsl(var(--muted))]` 는 포함하지 않는지 확인, 그리고 에러 상태 박스("에러 상태" 텍스트에서
  `closest('[class*="rounded-lg"]')`)는 여전히 `bg-[hsl(var(--muted))]` 를 쓰고
  `relay-icon-bg` 는 전혀 묻지 않았는지 확인. 기존 잠금/글리프/caution 케이스는 그대로 유지했다.
  파일 수는 84 로 불변(새 `it()` 1건만 추가).

### Measured counts

오케스트레이터 실측(2026-10-02 ~16:32 KST). Claude 세션은 `pnpm`/`cargo` 권한이 거부되어
projected 수치만 남겼고, 오케스트레이터가 측정·기록했다. 파일 수는 Phase 57 기준 **84** 유지
(기존 `PowerTab.test.tsx` 에 `it()` 1개 추가, 신규 파일 없음) — Claude 투사치와 일치.

| 명령 | 결과 |
|---|---|
| `cd app && pnpm typecheck` | **PASS** |
| `cd app && pnpm lint` | **PASS** |
| `cd app && pnpm test` | **PASS** — vitest **520** / **84** files (Phase 57 519 + `PowerTab.test.tsx` 새 `it()` 1건; 파일 수 불변) |
| `cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee` | **PASS** — **584** unchanged (Rust 미변경) |
| `cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings` | **PASS** — clean |

직접 확인:

```bash
rg 'bg-\[hsl\(var\(--muted\)\)\]' app/src/routes/device-detail/PowerTab/PowerTab.tsx
# one hit — the error-status muted box only; safety icon box uses bg-[var(--relay-icon-bg)]
```

Safety icon box Background now cites `--relay-icon-bg`; border/foreground/glyphs and the
error-status muted box are untouched. Next candidate per the orchestrator's inventory: ServerPane
Load button static `Background="#173922"` fill (Phase 43 wired border+foreground only) — Phase 59.

안 건드린 것(의도적): PowerTab `BorderBrush`/아이콘 `Foreground`/제목 색(Phase 31/35/40), 글리프,
Power ON/OFF/SlideToUnlock/RelayWarning(Phase 36-38/53), 에러 상태 박스의
`bg-[hsl(var(--muted))]`, ops 페이지/패널/스케줄 배경 브러시, RailIndicators
`TrafficIndicatorIdleChromeBrush` pill, 분리창 `AppWindowTitleBar` 12색, Rust 전체.

다음 후보(Phase 59, 오케스트레이터 인벤토리): ServerPane Load 버튼의 정적
`Background="#173922"`(`OperatingHoursSyncPage.xaml` Load `<Button>`) — Phase 43 이
border+foreground(`--ops-server-panel-border`/`--ops-server-accent`)만 배선하고 fill 은 남긴
정직한 공백. 형제 후보: DevicePane Send-one `#1d4f86` / Send-all `#3b82f6` fills, ops FontIcon
글리프(E895/E896/E898/E8F1/E8AB), ops 페이지/패널/스케줄 배경·RailIndicators pill·
`AppWindowTitleBar`(재설계/Windows 전용으로 계속 미룸).

## Phase 59 verification (ServerPane Load 버튼 `Background` → 정적 `#173922` / `--ops-server-load-bg`)

오케스트레이터 인벤토리(2026-10-02 ~16:35 KST)는 Phase 58 이후 남은 "narrow, surgical" 후보로
ServerPane Load 버튼 fill 을 지목했다 — WinUI 는 정적 `Background="#173922"` 인데 React 는
Phase 43 이 border+foreground 만 배선하고 fill 은 비워 둔 정직한 공백.

### WinUI 대조 (정직하게 기록)

- `legacy-winui/.../UI/Views/OperatingHoursSyncPage.xaml:163-172` 의 Load `<Button>`:
  ```xml
  <Button Command="{x:Bind ViewModel.LoadFromServerCommand}"
          Height="32"
          Padding="12,0"
          Background="#173922"
          BorderBrush="{ThemeResource OpsServerPanelBorderBrush}"
          Foreground="{ThemeResource OpsServerAccentBrush}">
  ```
- `Background="#173922"` 는 **정적 리터럴**(ThemeDictionary 키 아님) — Phase 52 칩 배경
  (`#223a2b` / `#1d3149`)과 같은 패턴. 라이트/다크 동일.
- BorderBrush / Foreground 는 Phase 42/43 이 이미 `--ops-server-panel-border` /
  `--ops-server-accent` 로 포팅 — 이번 슬라이스는 `Background` 하나뿐이다.
- 인접 Push 버튼(`:174-181`)은 커스텀 `Background` 가 없다 — 손대지 않았다.
- `--ops-server-chip-bg`(`#223a2b`) 와는 **다른** 리터럴이라 재사용하지 않았다.

### 구현 요약

1. `app/src/app.css` 의 `:root` 와 `.dark` 에 `--ops-server-load-bg: #173922;` 를
   `--ops-server-chip-bg` 바로 뒤에 추가했다(주석: Load `Background`,
   `OperatingHoursSyncPage.xaml:166`). 두 테마 동일 헥스.
2. `app/src/routes/operating-hours/ServerPane.tsx` 의 Load `<Button>` `className` 에
   `bg-[var(--ops-server-load-bg)]` 를 추가했다. 기존
   `border-[var(--ops-server-panel-border)] text-[var(--ops-server-accent)]` 와
   `variant="outline"` 은 그대로.
3. Push 버튼, DevicePane Send/Compare, 글리프, 스토어 로직, 패널 보더/칩은 전혀 건드리지
   않았다 — 변경은 CSS 토큰 2줄 + Load 클래스 한 토큰뿐.

### 테스트

- 기존 `app/src/routes/operating-hours/ServerPane.test.tsx` 에 새 `describe` + `it()` 2개:
  Load 버튼(`getByRole("button", { name: "서버에서 불러오기" })`) `className` 이
  `bg-[var(--ops-server-load-bg)]` 를 포함하고 `bg-[#173922]` 하드코딩은 없는지, Push 버튼
  (`서버로 전송`)에는 `ops-server-load-bg` 가 묻지 않았는지. 기존 캐시/보더/악센트/칩 케이스는
  그대로. 파일 수는 84 로 불변(신규 파일 없음).

### Measured counts

오케스트레이터 실측(2026-10-02 ~16:40 KST). Claude 세션은 `pnpm` 권한이 거부되어 구현만
남겼고, 오케스트레이터가 측정·문서·커밋했다. 파일 수는 Phase 58 기준 **84** 유지
(기존 `ServerPane.test.tsx` 에 `it()` 2개 추가) — 기대치(≥522)와 일치.

| 명령 | 결과 |
|---|---|
| `cd app && pnpm typecheck` | **PASS** |
| `cd app && pnpm lint` | **PASS** |
| `cd app && pnpm test` | **PASS** — vitest **522** / **84** files (Phase 58 520 + `ServerPane.test.tsx` 새 `it()` 2건; 파일 수 불변) |
| `cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee` | **PASS** — **584** unchanged (Rust 미변경) |
| `cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings` | **PASS** — clean |

직접 확인:

```bash
rg 'ops-server-load-bg' app/src/app.css app/src/routes/operating-hours/ServerPane.tsx
# :root/.dark token + Load button bg-[var(--ops-server-load-bg)]; Push untouched
```

Load button Background now cites `--ops-server-load-bg`; border/foreground and Push stay
untouched. Next candidate per the orchestrator's inventory: DevicePane Send-one
`Background="#1d4f86"` / Send-all `Background="#3b82f6"` static fills — Phase 60.

안 건드린 것(의도적): Push 버튼, DevicePane Send-one/Send-all fills, Compare-all(Phase 57),
AutosyncCountdownBadge(Phase 56), PowerTab `--relay-icon-bg`(Phase 58), ops FontIcon 글리프
(E895/E896/…), ops 페이지/패널/스케줄 배경 브러시, RailIndicators
`TrafficIndicatorIdleChromeBrush` pill, 분리창 `AppWindowTitleBar` 12색, Rust 전체.

다음 후보(Phase 60, 오케스트레이터 인벤토리): DevicePane Send-one
`Background="#1d4f86"`(`OperatingHoursSyncPage.xaml:576`) / Send-all
`Background="#3b82f6"`(`:590`) — Phase 43 이 Send-one border+foreground 만 배선하고 fill 은
남긴 형제 공백(Send-all 은 fill+BorderBrush 모두 React 기본 outline). 그 외 후보: ops FontIcon
글리프(E895/E896/E898/E8F1/E8AB), ops 페이지/패널/스케줄 배경·RailIndicators pill·
`AppWindowTitleBar`(재설계/Windows 전용으로 계속 미룸).

## Phase 60 verification (DevicePane Send-one/Send-all 버튼 `Background` → 정적 `#1d4f86`/`#3b82f6` / `--ops-device-send-one-bg`/`--ops-device-send-all-bg`)

오케스트레이터 인벤토리(2026-10-02 ~16:42 KST)는 Phase 59 이후 남은 "narrow, surgical" 후보로
DevicePane Send-one/Send-all 버튼 fill 을 지목했다 — WinUI 는 각각 정적
`Background="#1d4f86"`/`Background="#3b82f6"` 인데 React 는 Send-one 이 Phase 42/43
border+foreground 만 배선하고 fill 은 비어 있고, Send-all 은 평범한 `variant="outline"` 그대로인
정직한 공백.

### WinUI 대조 (정직하게 기록)

- `legacy-winui/.../UI/Views/OperatingHoursSyncPage.xaml:575-596` 의 Send-one/Send-all
  `<Button>`:
  ```xml
  <Button Grid.Column="1"
          … Command="{x:Bind ViewModel.SendToCurrentDeviceCommand}"
          Background="#1d4f86"
          BorderBrush="{ThemeResource OpsDevicePanelBorderBrush}"
          Foreground="{ThemeResource OpsDeviceAccentBrush}">
      … Text="이 장치에 보내기" …
  </Button>
  <Button Grid.Column="2"
          … Command="{x:Bind ViewModel.SendToAllDevicesCommand}"
          Background="#3b82f6"
          BorderBrush="{ThemeResource OpsDevicePanelBorderBrush}">
      … Text="전체 전송" …
  </Button>
  ```
- 두 `Background` 모두 **정적 리터럴**(ThemeDictionary 키 아님) — Phase 52 칩 배경 /
  Phase 59 Load 버튼과 같은 패턴. 라이트/다크 동일.
- Send-one 의 BorderBrush/Foreground 는 Phase 42/43 이 이미 `--ops-device-panel-border` /
  `--ops-device-accent` 로 포팅 — 이번 슬라이스는 `Background` 하나뿐이다.
- Send-all 은 BorderBrush(`OpsDevicePanelBorderBrush`)만 있고 Foreground ThemeResource 는
  WinUI 에 없다 — React 쪽에 새 accent foreground 를 추가하지 않았다.
- Send-all 의 `#3b82f6` fill 은 `--ops-device-panel-border` 다크 테마 값(`#3b82f6`)과 헥스가
  같지만 **다른 역할**(정적 Button Background 리터럴 vs ThemeDictionary BorderBrush 키)이라
  재사용하지 않고 전용 토큰 `--ops-device-send-all-bg` 를 새로 만들었다.
- 인접 Compare-one/Compare-all 버튼(`:612+`)은 손대지 않았다(Phase 57 이미 완료).

### 구현 요약

1. `app/src/app.css` 의 `:root` 와 `.dark` 에 `--ops-device-send-one-bg: #1d4f86;` /
   `--ops-device-send-all-bg: #3b82f6;` 를 `--ops-server-load-bg` 바로 뒤에 추가했다(주석:
   Send-one/Send-all `Background`, `OperatingHoursSyncPage.xaml:576`/`:590`). 두 테마 동일 헥스.
2. `app/src/routes/operating-hours/DevicePane.tsx` 의 Send-one `<Button>` `className` 에
   `bg-[var(--ops-device-send-one-bg)]` 를 추가했다. 기존
   `border-[var(--ops-device-panel-border)] text-[var(--ops-device-accent)]` 는 그대로.
3. 같은 파일의 Send-all `<Button>` `className` 에
   `border-[var(--ops-device-panel-border)] bg-[var(--ops-device-send-all-bg)]` 를 추가했다
   (기존 토큰 재사용, 새 accent foreground 는 추가하지 않음).
4. Compare-one/Compare-all, ServerPane Load/Push, 글리프, 스토어 로직, 패널 보더/칩은 전혀
   건드리지 않았다 — 변경은 CSS 토큰 2줄 + Send-one/Send-all 클래스뿐.

### 테스트

- 기존 `app/src/routes/operating-hours/DevicePane.test.tsx` 에 새 `describe` + `it()` 3개:
  Send-one 버튼(`getByRole("button", { name: "이 장치에 보내기" })`) `className` 이
  `bg-[var(--ops-device-send-one-bg)]` 를 포함하고 `bg-[#1d4f86]` 하드코딩은 없는지, Send-all
  버튼(`전체 전송`) `className` 이 `bg-[var(--ops-device-send-all-bg)]` 를 포함하고
  `bg-[#3b82f6]` 하드코딩은 없는지, Compare-all/Compare-one 버튼에는 send-fill 토큰이 묻지
  않았는지. 기존 diff/배지/보더/악센트/칩/Compare-all 케이스는 그대로. 파일 수는 84 로
  불변(신규 파일 없음).

### Measured counts

오케스트레이터 실측 (2026-10-02 ~16:55 KST). Claude 세션은 `pnpm`/`cargo` 권한이 거부되어
구현+문서만 남겼고, 아래는 오케스트레이터가 직접 돌린 결과다. Claude 초안이 예상 **524** 를
적었으나 Phase 59 baseline **522** + 새 `it()` 3건 = **525**(산수 정정). Rust 미변경.

| 명령 | 결과 |
|---|---|
| `cd app && pnpm typecheck` | PASS |
| `cd app && pnpm lint` | PASS |
| `cd app && pnpm test` | **525** passed / **84** files (Phase 59 522 + DevicePane send-fill `it()` 3) |
| `cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee` | **584** passed (unchanged; no Rust touched) |
| `cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings` | clean |

직접 확인 (코드 레벨, 실행 없이):

```bash
rg 'ops-device-send-(one|all)-bg' app/src/app.css app/src/routes/operating-hours/DevicePane.tsx
# :root/.dark 토큰 2개 + Send-one bg-[var(--ops-device-send-one-bg)] + Send-all bg-[var(--ops-device-send-all-bg)]
```

Send-one/Send-all 버튼 Background 가 이제 `--ops-device-send-one-bg`/`--ops-device-send-all-bg`
를 쓴다; border/foreground 와 Compare 버튼은 그대로. 다음 후보(Phase 61): ops FontIcon 글리프
(E895/E896/E898/E8F1/E8AB) via 기존 `SegoeFluentIcon` — 색 토큰 큐는 사실상 소진(남은 건
페이지/패널/스케줄/필드 배경·RailIndicators pill·`AppWindowTitleBar` = 재설계/Windows 전용).

안 건드린 것(의도적): Compare-one/Compare-all(Phase 57), ServerPane Load/Push(Phase 59),
AutosyncCountdownBadge(Phase 56), PowerTab `--relay-icon-bg`(Phase 58), ops FontIcon 글리프
(E895/E896/…), ops 페이지/패널/스케줄 배경 브러시, RailIndicators
`TrafficIndicatorIdleChromeBrush` pill, 분리창 `AppWindowTitleBar` 12색, Rust 전체.

## Phase 61 verification (ops action FontIcon glyphs E895/E896/E898/E8F1/E8AB via `SegoeFluentIcon`)

오케스트레이터 인벤토리(2026-10-02 ~16:56 KST)는 Phase 60 이후 **색 토큰 큐가 소진**됐다고
기록했고, 남은 정직한 1:1 후보로 ops 액션 `FontIcon` 글리프를 지목했다 — WinUI 버튼/
배지는 `FontIcon`+`TextBlock` `StackPanel` 인데 React 는 i18n 텍스트만 그렸다. 기존
`SegoeFluentIcon`(Phase 40 PowerTab/SlideToUnlock)이 차량이다.

### WinUI 대조 (정직하게 기록)

- `legacy-winui/.../UI/Views/OperatingHoursSyncPage.xaml:100` — Autosync badge
  `FontIcon Glyph="&#xE895;" FontSize="11" Foreground="{ThemeResource OpsDeviceAccentBrush}"`
- `:170` — Server Load `Glyph="&#xE896;" FontSize="13"`
- `:178` — Server Push `Glyph="&#xE898;" FontSize="13"`
- `:580` — Device Send-one `Glyph="&#xE898;" FontSize="13"` (Push 와 동일 코드포인트)
- `:593` — Device Send-all `Glyph="&#xE8F1;" FontSize="13"`
- `:617` / `:630` — Compare-one / Compare-all `Glyph="&#xE8AB;" FontSize="13"`
- CompareDialog / ops 헤더·expand chevron(`E72B`/`E72A`)은 Phase 9/30 계열이 이미 lucide 로
  매핑해 두었으므로 **손대지 않음**.

### 구현 요약

1. `app/src/components/SegoeFluentIcon.tsx` 에 `OPS_AUTOSYNC_GLYPH`(E895) /
   `OPS_LOAD_GLYPH`(E896) / `OPS_PUSH_GLYPH`(E898) / `OPS_SEND_ALL_GLYPH`(E8F1) /
   `OPS_COMPARE_GLYPH`(E8AB) 상수 + XAML 줄 주석을 추가했다.
2. `AutosyncCountdownBadge.tsx` — 배지 `<span>` 선두에 `SegoeFluentIcon` 11px; 기존
   `--ops-autosync-badge-bg` / `--ops-device-accent` / `--ops-device-panel-border` 유지.
3. `ServerPane.tsx` — Load E896 / Push E898 (13px) 을 `inline-flex … gap-1.5` 안에; Phase 43/59
   fill/border/foreground 클래스 불변.
4. `DevicePane.tsx` — Send-one E898 / Send-all E8F1 / Compare-one·all E8AB (13px); Phase 57/60
   클래스 불변.
5. 새 CSS 색 토큰 / Background / BorderBrush / Foreground 리스타일 **없음**. Rust 미변경.

### 테스트

- `AutosyncCountdownBadge.test.tsx` — 글리프 존재 `it()` + 기존 countdown/chrome 매처를
  분할 텍스트에 맞게 regex/`toHaveTextContent` 로 좁게 수정(오케스트레이터).
- `ServerPane.test.tsx` / `DevicePane.test.tsx` — Load/Push/Send/Compare 버튼
  `toHaveTextContent(GLYPH)` 신규 `it()`들; 기존 role 매처는 `/…$/` 앵커.
- `OperatingHoursPage.test.tsx` — Load/Push `getByRole` exact → `/…$/` (글리프가 accessible
  name 앞에 붙는 회귀, 오케스트레이터 좁은 수정).
- 파일 수 **84** 불변.

### Measured counts

오케스트레이터 실측 (2026-10-02 ~17:13 KST). Claude 세션은 `pnpm`/`cargo` 승인 대기에서
종료됐고 PID 는 사망 — 구현+테스트만 남김. 아래는 오케스트레이터가 직접 돌린 결과.
matcher 회귀 4건은 위 좁은 수정 후 재실측.

| 명령 | 결과 |
|---|---|
| `cd app && pnpm typecheck` | **PASS** |
| `cd app && pnpm lint` | **PASS** |
| `cd app && pnpm test` | **531** passed / **84** files (Phase 60 525 + Autosync 1 + ServerPane 2 + DevicePane 3 glyph `it()`s) |
| `cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee` | **584** passed (unchanged; no Rust touched) |
| `cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings` | clean |

직접 확인:

```bash
rg 'OPS_(AUTOSYNC|LOAD|PUSH|SEND_ALL|COMPARE)_GLYPH' app/src/components/SegoeFluentIcon.tsx \
  app/src/routes/operating-hours/{AutosyncCountdownBadge,ServerPane,DevicePane}.tsx
```

Ops Autosync/Load/Push/Send/Compare 액션이 이제 Segoe Fluent 글리프를 쓴다. 색 토큰·
페이지/패널 배경·RailIndicators pill·AppWindowTitleBar 는 손대지 않았다.

안 건드린 것(의도적): 모든 Background/Border/Foreground 토큰(Phases 42–60), CompareDialog
lucide chevron, ops 페이지/패널/스케줄/필드 배경 브러시, RailIndicators
`TrafficIndicatorIdleChromeBrush` pill, 분리창 `AppWindowTitleBar` 12색, Rust 전체.

다음 후보(Phase 62): DeviceDetail `MotionControlCard` Play/Stop/Pause 이모지(▶/■/❚❚) →
WinUI `FontIcon` E768/E71A/E769 via `SegoeFluentIcon` — Phase 40 emoji→PUA 패턴과 동일.
RepeatPlay 는 WinUI 가 custom `Path`/`Viewbox` 라 FontIcon 이 아니므로 제외. 형제 leftover:
PowerTab 헤더 `⚡`→E945 / 경고 `⚠`→E7BA / 에러 `!`→E783, DeviceHeader Back `←`→E72B,
MotorGrid E966. 색 토큰 surgical 큐와 ops FontIcon 큐는 **소진**.

## Phase 62 verification (MotionControlCard Play/Stop/Pause FontIcon glyphs E768/E71A/E769 via `SegoeFluentIcon`)

오케스트레이터 인벤토리(2026-10-02 ~17:14 KST)는 ops FontIcon 큐가 닫힌 뒤 다음 정직한
1:1 후보로 `MotionControlCard` 의 Play/Stop/Pause 이모지(`▶`/`■`/`❚❚`)를 지목했다 — WinUI
는 Segoe Fluent `FontIcon`, React 는 유니코드 이모지 근사치였다(Phase 40 PowerTab/
SlideToUnlock 과 같은 트레이드오프, 이미 수용됨).

### WinUI 대조 (정직하게 기록)

- `legacy-winui/.../UI/Views/DeviceDetailPage.xaml:253` — Play
  `FontIcon Glyph="&#xE768;" FontFamily="Segoe Fluent Icons" FontSize="20"`
- `:262` — Stop `Glyph="&#xE71A;"` (FontSize 미지정 — 주변 버튼 패딩에 맞춰 16px 선택)
- `:271` — Pause `Glyph="&#xE769;"` (FontSize 미지정 — 16px)
- `:282-295` — RepeatPlay 는 `Viewbox` 안 custom `Path` 지오메트리, `FontIcon` 아님 —
  **범위 밖**, `↻` 문자 그대로 유지.

### 구현 요약

1. `app/src/components/SegoeFluentIcon.tsx` 에 `MOTION_PLAY_GLYPH`(E768) /
   `MOTION_STOP_GLYPH`(E71A) / `MOTION_PAUSE_GLYPH`(E769) 상수 + XAML 줄 주석을 추가했다.
2. `MotionControlCard.tsx` — Play(20px)/Stop(16px)/Pause(16px) 버튼의 텍스트 글리프를
   `SegoeFluentIcon` 호출로 교체; `aria-label`/`title`/버튼 `className`(크기·색·테두리)은
   전혀 건드리지 않았다. RepeatPlay(`↻`) 미변경.
3. 새 CSS 색 토큰 / Background / BorderBrush / Foreground 리스타일 **없음**. Rust 미변경.

### 테스트

- `MotionControlCard.test.tsx` — 신규 `it()` "renders Play/Stop/Pause as Segoe Fluent
  glyphs" 가 `getByRole("button", { name: … })` 로 기존 role 매처를 재사용하며
  `toHaveTextContent(MOTION_PLAY/STOP/PAUSE_GLYPH)` 로 글리프를 확인한다. 기존 role-click
  테스트 2건은 변경 없음(접근성 이름이 글리프가 아니라 `aria-label` 이라 영향 없음).
  파일 수 **84** 유지(기존 파일에 `it()` 추가만).

### Measured counts

오케스트레이터 실측 (2026-10-02 ~17:21 KST). Claude 세션은 `pnpm`/`cargo` 권한 거부로
종료됐고 PID 는 사망 — 구현+테스트+문서만 남김. 아래는 오케스트레이터가 직접 돌린 결과.

| 명령 | 결과 |
|---|---|
| `cd app && pnpm typecheck` | **PASS** |
| `cd app && pnpm lint` | **PASS** |
| `cd app && pnpm test` | **532** passed / **84** files (Phase 61 531 + MotionControlCard glyph `it()` 1) |
| `cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee` | **584** passed (unchanged; no Rust touched) |
| `cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings` | clean |

직접 확인:

```bash
rg 'MOTION_(PLAY|STOP|PAUSE)_GLYPH' app/src/components/SegoeFluentIcon.tsx \
  app/src/routes/device-detail/MotionControlCard.tsx
```

MotionControlCard Play/Stop/Pause 가 이제 Segoe Fluent 글리프를 쓴다. 색 토큰·RepeatPlay·
PowerTab/DeviceHeader/MotorGrid 는 손대지 않았다.

안 건드린 것(의도적): RepeatPlay custom `Path`/`Viewbox` 포팅, PowerTab `⚡`/`⚠`/`!`
(E945/E7BA/E783), DeviceHeader Back `←`(E72B), MotorGrid `E966`, 모든 색 토큰/Background/
Border/Foreground 리스타일, ops 페이지/패널/스케줄/필드 배경 브러시, RailIndicators
`TrafficIndicatorIdleChromeBrush` pill, 분리창 `AppWindowTitleBar` 12색, Rust 전체.

다음 후보(Phase 63): PowerTab Relay 헤더 `⚡`→E945 / RelayWarning `⚠`→E7BA / 에러 상태
`!`→E783 via `SegoeFluentIcon`, 또는 DeviceHeader Back `←`→E72B, 또는 MotorGrid 모터-id
`E966`. 색 토큰 surgical 큐와 ops/motion FontIcon 큐는 **소진**.

## Phase 63 verification (PowerTab Relay 헤더/RelayWarning/에러 상태 FontIcon glyphs E945/E7BA/E783 via `SegoeFluentIcon`)

오케스트레이터 인벤토리(2026-10-02 ~17:22 KST)는 ops/motion FontIcon 큐가 닫힌 뒤 다음
정직한 1:1 후보로 `PowerTab` 의 Relay 헤더 `⚡`, RelayWarning 선두 `⚠`, 에러 상태 원 안의
`!` 를 지목했다 — WinUI 는 Segoe Fluent `FontIcon`, React 는 유니코드 이모지/ASCII 근사치
였다(Phase 40 이 이미 PowerTab 잠금 아이콘에 같은 트레이드오프를 수용).

### WinUI 대조 (정직하게 기록)

- `legacy-winui/.../UI/Views/DeviceDetailPage.xaml:499` — Relay 헤더
  `FontIcon Glyph="&#xE945;" FontFamily="Segoe Fluent Icons" FontSize="16"`
- `:791` — 에러 상태 `Glyph="&#xE783;" FontSize="13"` (Ellipse 성공/위험 그리드 안)
- `:826` — RelayWarning `Glyph="&#xE7BA;" FontSize="14"`

### 구현 요약

1. `app/src/components/SegoeFluentIcon.tsx` 에 `POWER_RELAY_GLYPH`(E945) /
   `POWER_ERROR_GLYPH`(E783) / `POWER_WARNING_GLYPH`(E7BA) 상수 + XAML 줄 주석을 추가했다.
2. `PowerTab.tsx` — 헤더(16px)/에러 원(13px)/RelayWarning(14px)의 텍스트 글리프를
   `SegoeFluentIcon` 호출로 교체; 색/클래스/`aria-hidden` 구조, LOCK/UNLOCK(Phase 40),
   Phase 35/36/37/53/58 토큰은 전혀 건드리지 않았다.
3. 새 CSS 색 토큰 / Background / BorderBrush / Foreground 리스타일 **없음**. Rust 미변경.
   DeviceHeader `←`/MotorGrid 미변경.

### 테스트

- `PowerTab.test.tsx` — 신규 `it()` "shows the Segoe Fluent relay header and error-status
  glyphs" 가 `getByRole("heading", { level: 2 })` 와 에러 원 `span[aria-hidden="true"]`
  셀렉터에 `toHaveTextContent(POWER_RELAY_GLYPH)`/`toHaveTextContent(POWER_ERROR_GLYPH)`
  를 건다(에러 토글 전/후 둘 다). 기존 RelayWarning 토큰 테스트("colors the RelayWarning
  banner…")에 `toHaveTextContent(POWER_WARNING_GLYPH)` 어서션 1건을 추가했다. 기존
  caution/lock/power 배선 테스트는 변경 없음(헤더/에러 텍스트를 정확히 매치하는 기존 테스트가
  없어 영향 없음). 파일 수 **84** 유지(기존 파일에 `it()`/어서션 추가만).

### Measured counts

오케스트레이터 실측 (2026-10-02 ~17:35 KST). Claude 세션은 `pnpm`/`cargo` 권한 거부로
종료됐고 PID 는 사망 — 구현+테스트+문서만 남김. 아래는 오케스트레이터가 직접 돌린 결과.

| 명령 | 결과 |
|---|---|
| `cd app && pnpm typecheck` | **PASS** |
| `cd app && pnpm lint` | **PASS** |
| `cd app && pnpm test` | **533** passed / **84** files (Phase 62 532 + PowerTab glyph `it()` 1) |
| `cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee` | **584** passed (unchanged; no Rust touched) |
| `cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings` | clean |

직접 확인:

```bash
rg 'POWER_(RELAY|ERROR|WARNING)_GLYPH' app/src/components/SegoeFluentIcon.tsx \
  app/src/routes/device-detail/PowerTab/PowerTab.tsx
```

PowerTab Relay 헤더/RelayWarning/에러 상태가 이제 Segoe Fluent 글리프를 쓴다. 색 토큰·
LOCK/UNLOCK·DeviceHeader/MotorGrid 는 손대지 않았다.

안 건드린 것(의도적): LOCK/UNLOCK 재배선(Phase 40), DeviceHeader Back `←`(E72B),
MotorGrid `E966`, RepeatPlay custom `Path`/`Viewbox`, 모든 색 토큰/Background/Border/
Foreground 리스타일, ops 페이지/패널/스케줄/필드 배경 브러시, RailIndicators
`TrafficIndicatorIdleChromeBrush` pill, 분리창 `AppWindowTitleBar` 12색, Rust 전체.

다음 후보(Phase 64): DeviceHeader Back `←`→E72B, 또는 MotorGrid 모터-id `E966`. 색 토큰
surgical 큐와 ops/motion/PowerTab FontIcon 큐는 **소진**.

## Phase 64 verification (DeviceHeader Back FontIcon glyph E72B via `SegoeFluentIcon`)

오케스트레이터 인벤토리(2026-10-02 ~17:35 KST)는 ops/motion/PowerTab FontIcon 큐가 닫힌
뒤 다음 정직한 1:1 후보로 `DeviceHeader` 의 Back 버튼 유니코드 화살표 `←` 를 지목했다 —
WinUI 는 Segoe Fluent `FontIcon`, React 는 유니코드 화살표였다(Phase 40/61/62/63 이 이미
같은 트레이드오프를 수용).

### WinUI 대조 (정직하게 기록)

- `legacy-winui/.../UI/Views/DeviceDetailPage.xaml:104` — Back
  `FontIcon Glyph="&#xE72B;" FontFamily="Segoe Fluent Icons" FontSize="14"`
  (`BackButton` 내부, `ToolTipService.ToolTip="Back"`)

### 구현 요약

1. `app/src/components/SegoeFluentIcon.tsx` 에 `BACK_GLYPH`(E72B) 상수 + XAML 줄 주석을
   추가했다.
2. `DeviceHeader.tsx` — Back 버튼의 텍스트 글리프 `←` 를 `SegoeFluentIcon` 호출
   (`style={{ fontSize: 14 }}`)로 교체; `aria-label="Back"`/버튼 클래스/`onClick={onBack}`,
   악센트 바/모션 필/Com·Relay·Play 도트 색은 전혀 건드리지 않았다.
3. 새 CSS 색 토큰 / Background / BorderBrush / Foreground 리스타일 **없음**. Rust 미변경.
   PowerTab/MotionControlCard/MotorGrid 미변경.

### 테스트

- `DeviceHeader.test.tsx` — 신규 `it()` "renders the Back button with the Segoe Fluent
  E72B glyph" 가 `getByRole("button", { name: "Back" })` 에 `toHaveTextContent(BACK_GLYPH)`
  를 건다. 기존 "calls onBack when the back button is clicked" 테스트는
  `getByRole("button", { name: "Back" })` 를 그대로 쓰므로 변경 없이 green. 파일 수 **84**
  유지(기존 파일에 `it()` 추가만).

### Measured counts

오케스트레이터 실측 (2026-10-02 ~17:44 KST). Claude 세션은 `pnpm`/`cargo` 권한 거부로
종료됐고 PID 는 사망 — 구현+테스트+문서만 남김. 아래는 오케스트레이터가 직접 돌린 결과.

| 명령 | 결과 |
|---|---|
| `cd app && pnpm typecheck` | **PASS** |
| `cd app && pnpm lint` | **PASS** |
| `cd app && pnpm test` | **534** passed / **84** files (Phase 63 533 + DeviceHeader glyph `it()` 1) |
| `cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee` | **584** passed (unchanged; no Rust touched) |
| `cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings` | clean |

직접 확인:

```bash
rg 'BACK_GLYPH' app/src/components/SegoeFluentIcon.tsx \
  app/src/routes/device-detail/DeviceHeader.tsx
```

DeviceHeader Back 버튼이 이제 Segoe Fluent 글리프를 쓴다. 색 토큰·PowerTab·
MotionControlCard·MotorGrid 는 손대지 않았다.

안 건드린 것(의도적): MotorGrid 모터-id `E966`, RepeatPlay custom `Path`/`Viewbox`,
PowerTab/MotionControlCard/ops FontIcon(Phase 61-63 완료), LOCK/UNLOCK 재배선(Phase 40),
모든 색 토큰/Background/Border/Foreground 리스타일, ops 페이지/패널/스케줄/필드 배경
브러시, RailIndicators `TrafficIndicatorIdleChromeBrush` pill, 분리창
`AppWindowTitleBar` 12색, Rust 전체.

다음 후보(Phase 65): MotorGrid 모터-id `E966`, 또는 RepeatPlay custom `Path`/`Viewbox`
포팅. 색 토큰 surgical 큐와 ops/motion/PowerTab/DeviceHeader FontIcon 큐는 **소진**.

## Phase 65 verification (MotorGrid motor-id FontIcon glyph E966 via `SegoeFluentIcon`)

오케스트레이터 인벤토리(2026-10-02 ~17:44 KST)는 ops/motion/PowerTab/DeviceHeader FontIcon
큐가 닫힌 뒤 다음 정직한 1:1 후보로 `MotorGrid` `MotorTile` 의 `displayId` 를 지목했다 —
WinUI 는 Segoe Fluent `FontIcon`(`DisplayId` 왼쪽), React 는 아이콘 없이 텍스트뿐이었다
(Phase 40/61/62/63/64 가 이미 같은 트레이드오프를 수용).

### WinUI 대조 (정직하게 기록)

- `legacy-winui/.../UI/Views/DeviceDetailPage.xaml:428-429` — Motor id
  `FontIcon Glyph="&#xE966;" FontFamily="Segoe Fluent Icons" FontSize="12"`,
  `Foreground="{ThemeResource SystemControlForegroundBaseMediumBrush}"`, `TextBlock
  Text="{x:Bind DisplayId}"` 바로 옆

### 구현 요약

1. `app/src/components/SegoeFluentIcon.tsx` 에 `MOTOR_ID_GLYPH`(E966) 상수 + XAML 줄 주석을
   추가했다.
2. `MotorGrid.tsx` `MotorTile` — `displayId` `<span>` 을 감싸던 flex 행 안에
   `SegoeFluentIcon`(`style={{ fontSize: 12 }}`, `aria-hidden="true"` 래퍼
   `text-[hsl(var(--muted-foreground))]`)을 `displayId` 앞에 추가했다 — PowerTab 에러
   아이콘(`POWER_ERROR_GLYPH`)과 같은 "aria-hidden 래퍼 span + 색 클래스" 패턴을 그대로
   따랐다(`SegoeFluentIcon` 자체는 `aria-hidden` prop 을 받지 않으므로 래퍼에 둠).
   `displayId` 텍스트/슬라이더/에러 스트라이프·배지/타일 레이아웃은 전혀 건드리지 않았다.
3. 새 CSS 색 토큰 / Background / BorderBrush / Foreground 리스타일 **없음**(기존
   `--muted-foreground` 재사용). Rust 미변경. PowerTab/MotionControlCard/ops/DeviceHeader
   미변경.

### 테스트

- `MotorGrid.test.tsx` — 신규 `it()` "shows the motor-id glyph beside displayId
  (DeviceDetailPage.xaml:428 FontIcon E966)" 가 `getByText("1-1")` 의 부모 요소에
  `toHaveTextContent(MOTOR_ID_GLYPH)` 를 걸고 `displayId` 자체 텍스트도 그대로 유지되는지
  확인한다. 기존 드래그/커밋/에러 타일 테스트는 `getByText("1-1").closest(...)` 패턴을 그대로
  쓰므로 변경 없이 green. 파일 수 **84** 유지(기존 파일에 `it()` 추가만).

### Measured counts

오케스트레이터 실측 (2026-10-02 ~17:51 KST). Claude 세션은 `pnpm`/`cargo` 권한 거부로
종료됐고 PID 는 사망 — 구현+테스트+문서만 남김. 아래는 오케스트레이터가 직접 돌린 결과.

| 명령 | 결과 |
|---|---|
| `cd app && pnpm typecheck` | **PASS** |
| `cd app && pnpm lint` | **PASS** |
| `cd app && pnpm test` | **535** passed / **84** files (Phase 64 534 + MotorGrid glyph `it()` 1) |
| `cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee` | **584** passed (unchanged; no Rust touched) |
| `cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings` | clean |

직접 확인:

```bash
rg 'MOTOR_ID_GLYPH' app/src/components/SegoeFluentIcon.tsx \
  app/src/routes/device-detail/MotorGrid.tsx app/src/routes/device-detail/MotorGrid.test.tsx
```

MotorGrid 모터 타일이 이제 `displayId` 앞에 Segoe Fluent 글리프를 쓴다. 색 토큰·PowerTab·
MotionControlCard·ops·DeviceHeader 는 손대지 않았다.

안 건드린 것(의도적): RepeatPlay custom `Path`/`Viewbox`, PowerTab/MotionControlCard/ops/
DeviceHeader FontIcon(Phase 61-64 완료), LOCK/UNLOCK 재배선(Phase 40), 모든 색 토큰/
Background/Border/Foreground 리스타일, ops 페이지/패널/스케줄/필드 배경 브러시,
RailIndicators `TrafficIndicatorIdleChromeBrush` pill, 분리창 `AppWindowTitleBar` 12색,
Rust 전체.

다음 후보(Phase 66): RepeatPlay custom `Path`/`Viewbox` 포팅(FontIcon 이 아니라 custom
geometry — 지금까지 써온 `SegoeFluentIcon` 패턴이 그대로 적용되지 않는다). 색 토큰 surgical
큐와 ops/motion/PowerTab/DeviceHeader/MotorGrid FontIcon 큐는 **소진**.


## Phase 66 verification (MotionControlCard RepeatPlay custom `Path`/`Viewbox` geometry → inline SVG)

오케스트레이터 인벤토리(2026-10-02 ~17:51 KST)는 ops/motion/PowerTab/DeviceHeader/MotorGrid
FontIcon 큐가 닫힌 뒤 다음 정직한 1:1 후보로 `MotionControlCard` 의 RepeatPlay 아이콘을
지목했다 — WinUI 는 Segoe Fluent `FontIcon` 이 아니라 **custom 3-Path `Viewbox`**
(`RepeatPlayGeneratedIcon`)를 쓰므로, 지금까지 Phase 61-65 가 반복해 온
"`SegoeFluentIcon` + 명명 PUA 상수" 패턴이 그대로 적용되지 않는다.

### WinUI 대조 (정직하게 기록)

- `legacy-winui/.../UI/Views/DeviceDetailPage.xaml:274-292` — `Button`
  `RepeatPlayMotionButton`, `Viewbox Width="20" Height="20"`, 그 안에 `Grid`
  `RepeatPlayGeneratedIcon` `Width="22" Height="22"`, Path 3개:
  - `RepeatPlayTopArrowPath` Data=`M3.6,8.5 C5.5,3.9 10.7,1.7 15.1,3.4 C17.5,4.3 19.2,6
    20.2,8.1 L22,7.3 L20.2,13.2 L14.8,10.2 L16.7,9.4 C16,8 14.9,6.9 13.3,6.3 C10.1,5.1
    6.3,6 3.6,8.5 Z`
  - `RepeatPlayBottomArrowPath` Data=`M18.4,13.5 C16.5,18.1 11.3,20.3 6.9,18.6 C4.5,17.7
    2.8,16 1.8,13.9 L0,14.7 L1.8,8.8 L7.2,11.8 L5.3,12.6 C6,14 7.1,15.1 8.7,15.7 C11.9,16.9
    15.7,16 18.4,13.5 Z`
  - `RepeatPlayTrianglePath` Data=`M8,5.6 L16,11 L8,16.4 Z`
  - 셋 다 `Fill="{ThemeResource TextFillColorPrimaryBrush}"`

### 구현 요약

1. `MotionControlCard.tsx` — `RepeatPlayIcon` 로컬 컴포넌트를 추가했다: `<svg viewBox="0 0 22
   22" width={20} height={20} aria-hidden="true" fill="currentColor">` 안에 WinUI 의 3개
   `Path` `Data` 를 그대로 옮긴 `<path>` 3개. `fill="currentColor"` 를 써서 버튼의 기존 텍스트
   색(= WinUI `TextFillColorPrimaryBrush` 패리티)을 그대로 따른다 — 새 CSS 색 토큰 없음.
2. Repeat Play 버튼의 유니코드 `↻` 를 `<RepeatPlayIcon />` 로 교체했다. `aria-label="Repeat
   Play"`/`title="Repeat Play"`/`onClick`/`className={ICON_BUTTON}` 은 전혀 건드리지 않았다.
   Play/Stop/Pause `SegoeFluentIcon`(Phase 62), 타임라인 슬라이더, 레이아웃/색/테두리는
   손대지 않았다.
3. 새 CSS 색 토큰 / Background / BorderBrush / Foreground 리스타일 **없음**. Rust 미변경.
   PowerTab/MotorGrid/DeviceHeader/ops 미변경. LOCK/UNLOCK(Phase 40) 미변경.

### 테스트

- `MotionControlCard.test.tsx` — 신규 `it()` "renders Repeat Play as the 3-Path Viewbox
  icon, not the Unicode glyph" 가 `getByRole("button", { name: "Repeat Play" })` 안에
  `↻` 텍스트가 더 이상 없고, `<svg>` 가 존재하며 `<path>` 가 정확히 3개임을 확인한다. 기존
  "calls play/stop/pause/repeat-play…" 클릭 테스트와 "renders Play/Stop/Pause as Segoe
  Fluent glyphs" 테스트는 변경 없이 green. 파일 수 **84** 유지(기존 파일에 `it()` 추가만).

### Measured counts

Orchestrator measured 2026-10-02 ~18:01 KST (Phase 66 commit gate). Claude session could not
run `pnpm` (permission denied); counts below are orchestrator-run, not invented.

| 명령 | 결과 |
|---|---|
| `cd app && pnpm typecheck` | **PASS** |
| `cd app && pnpm lint` | **PASS** |
| `cd app && pnpm test` | **536** passed / **84** files |
| `cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee` | **584** passed |
| `cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings` | **clean** |

직접 확인:

```bash
rg -n '↻|RepeatPlayIcon' app/src/routes/device-detail/MotionControlCard.tsx
```

Repeat Play 버튼이 이제 WinUI `RepeatPlayGeneratedIcon` 의 3-Path 지오메트리를 1:1 포팅한
SVG 를 쓴다. 색 토큰·PowerTab·MotorGrid·ops·DeviceHeader·Play/Stop/Pause 는 손대지 않았다.

안 건드린 것(의도적): PowerTab/MotionControlCard Play·Stop·Pause/ops/DeviceHeader/MotorGrid
FontIcon(Phase 61-65 완료), LOCK/UNLOCK 재배선(Phase 40), 모든 색 토큰/Background/Border/
Foreground 리스타일, ops 페이지/패널/스케줄/필드 배경 브러시, RailIndicators
`TrafficIndicatorIdleChromeBrush` pill, 분리창 `AppWindowTitleBar` 12색, §11 BLOCKED, Rust
전체.

다음 후보(Phase 67): Dashboard `DeviceCard` Play/Stop 버튼이 아직 유니코드 `▶`/`■` 를
쓴다 — WinUI `DashboardPage.xaml:254-257` 은 `FontIcon` + `MotionStateToButtonIconConverter`
(`ConnectionConverters.cs:128-136`: Playing→`\uE769`, else→`\uE768`). React 는 이미
`MOTION_PLAY_GLYPH`/`MOTION_PAUSE_GLYPH` 와 `lib/status.ts::motionStateButtonIcon` 을 갖고
있으나 DeviceCard 가 배선하지 않았다. PacketRow `⚠` 는 WinUI Packet `DataTemplate` 이
`TextBlock Summary` 뿐이라 FontIcon 1:1 후보가 **아님**. 그 외 제품 결정/Windows 전용:
ops 페이지/패널/스케줄/필드 배경(리디자인), RailIndicators
`TrafficIndicatorIdleChromeBrush` pill(레이아웃 리디자인), `AppWindowTitleBar` 12색
(Windows 전용), §11 BLOCKED 항목.

## Phase 67 verification (Dashboard `DeviceCard` Play/Stop → `SegoeFluentIcon` E768/E769)

Phase 66 이 닫고 남긴 정직한 1:1 FontIcon 큐 — Dashboard `DeviceCard` 의 Play/Stop 버튼이
아직 유니코드 `▶`/`■` 를 라벨 앞에 붙이고 있었다. Phase 62 가 이미 만든
`MOTION_PLAY_GLYPH`(E768)/`MOTION_PAUSE_GLYPH`(E769) 상수를 재사용해 닫았다 — 새 글리프도
새 CSS 토큰도 없다.

### WinUI 대조 (정직하게 기록)

- `legacy-winui/.../UI/Views/DashboardPage.xaml:254-257` — `Button.Content` 의
  `StackPanel Orientation="Horizontal" Spacing="6"` 안에 `FontIcon
  Glyph="{x:Bind MotionState, Mode=OneWay, Converter={StaticResource MotionStateToButtonIcon}}"
  FontFamily="Segoe Fluent Icons" FontSize="12"` + 형제 `TextBlock
  Text="{x:Bind MotionState, Mode=OneWay, Converter={StaticResource MotionStateToButtonLabel}}"`.
- `legacy-winui/.../UI/Converters/ConnectionConverters.cs:118-131` —
  `MotionStateToButtonLabelConverter`(Playing→`"Stop"`, else→`"Play"`, 이미
  `lib/status.ts::motionStateButtonLabel` 로 이식됨) + `MotionStateToButtonIconConverter`
  (Playing→코드포인트 E769(Pause 글리프), else→코드포인트 E768(Play 글리프)) — Dashboard 는
  Stop 라벨일 때도 **Pause** 글리프(E769)를 쓴다, Stop 글리프(E71A)가 아니다.

### 구현 요약

1. `DeviceCard.tsx` — Play/Stop 버튼 내부를 `<span className="inline-flex items-center
   gap-1.5">`(WinUI `Spacing="6"` 패리티)로 바꾸고, 그 안에 `<SegoeFluentIcon glyph={buttonLabel
   === "Stop" ? MOTION_PAUSE_GLYPH : MOTION_PLAY_GLYPH} style={{ fontSize: 12 }} />` + 그대로인
   `{buttonLabel}` 텍스트를 넣었다. 유니코드 접두 템플릿 문자열은 지웠다. `MOTION_STOP_GLYPH`
   (E71A)는 쓰지 않았다 — WinUI Dashboard 는 Stop 라벨에도 Pause 글리프(E769)를 쓴다.
2. `onClick`/`event.stopPropagation()`/TODO 주석(`DashboardPage.xaml.cs.PlayStopButton_Click`
   도 미구현), Details 버튼, 버튼 테두리/패딩/hover 클래스, 레이아웃/색/IndicatorRow/진행률
   바는 전혀 건드리지 않았다.
3. `lib/status.ts::motionStateButtonIcon` 의 doc-comment 만 갱신했다 — call site 가 아직 유니코드
   글리프를 쓴다는 문구가 더는 사실이 아니라서. 반환값(코드포인트 E769/E768 문자)과 함수
   시그니처는 그대로다 — `DeviceCard` 는 이 함수를 호출하는 대신 `SegoeFluentIcon` 컴포넌트와
   `MOTION_PLAY/PAUSE_GLYPH` 상수를 직접 쓴다(Phase 62 가 이미 만든 상수 재사용, 두 값 모두
   동일한 코드포인트).
4. 새 CSS 색 토큰 / Background / BorderBrush / Foreground 리스타일 **없음**. Rust 미변경.
   MotionControlCard/MotorGrid/DeviceHeader/PowerTab/ops 글리프, LOCK/UNLOCK(Phase 40) 미변경.
   PacketRow `⚠` 미변경(FontIcon 1:1 후보 아님, 그대로).

### 테스트

- `DeviceCard.test.tsx` — 기존 유니코드 텍스트 매처를 `getByRole("button", { name: /Play/ })`/
  `{ name: /Stop/ }` 정규식으로 바꿨다(아이콘 글리프가 라벨 텍스트와 공백 없이 이어져 접근성
  이름이 더는 정확히 "Play"/"Stop" 과 같지 않다). "colors the Play dot" 테스트는 인디케이터 열
  (`.text-right`)로 스코프를 좁혔다 — Stopped/Paused 상태에서 버튼도 리터럴 "Play" 텍스트를
  갖게 돼, 스코프 없는 `getByText("Play")` 가 IndicatorRow 라벨과 버튼 라벨 양쪽에 매치해
  "여러 엘리먼트" 에러가 났었다. 신규 `it()` 가 Play/Stop 양쪽 상태에서 버튼 `textContent` 가
  `MOTION_PLAY_GLYPH`/`MOTION_PAUSE_GLYPH` 를 포함하고 유니코드 플레이/스톱 문자는 더는
  포함하지 않음을 확인한다. 기존 라벨/색/클릭 테스트는 변경 없이 green. 파일 수 **84** 유지
  (기존 파일에 `it()` 추가만, import 1건 추가).

### Measured counts (오케스트레이터 실측 — 2026-10-02 ~18:27 KST)

| 명령 | 결과 |
|---|---|
| `cd app && pnpm typecheck` | **PASS** |
| `cd app && pnpm lint` | **PASS** |
| `cd app && pnpm test` | **537**/84 files (Phase 66 536 + 신규 `it()` 1건; 파일 수 불변). Orchestrator trivial fix: `getByRole("button", { name: /Play/ })` 가 카드 root(`role="button"`)와 Play `<button>` 에 이중 매치돼 3건 red → `getPlayStopButton` helper 로 실제 `<button>` 만 선택) |
| `cd app/src-tauri && cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee` | **584** (Rust 미변경) |
| `cd app/src-tauri && cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings` | **clean** |

직접 확인:

```bash
rg -n 'SegoeFluentIcon|MOTION_PLAY_GLYPH|MOTION_PAUSE_GLYPH' app/src/routes/dashboard/DeviceCard.tsx
```

Dashboard Play/Stop 버튼이 이제 WinUI `FontIcon`(E768/E769) 과 같은 `SegoeFluentIcon` 글리프를
쓴다. 색 토큰·PowerTab·MotorGrid·MotionControlCard·ops·DeviceHeader·PacketRow 는 손대지
않았다.

안 건드린 것(의도적): PowerTab/MotionControlCard Play·Stop·Pause/ops/DeviceHeader/MotorGrid
FontIcon(Phase 61-66 완료), LOCK/UNLOCK 재배선(Phase 40), PacketRow `⚠`(FontIcon 1:1 후보
아님), Play/Stop 커맨드 실연결(legacy 도 TODO), 모든 색 토큰/Background/Border/Foreground
리스타일, ops 페이지/패널/스케줄/필드 배경 브러시, RailIndicators
`TrafficIndicatorIdleChromeBrush` pill, 분리창 `AppWindowTitleBar` 12색, §11 BLOCKED, Rust
전체.

다음 후보: 이번 phase 로 Dashboard `DeviceCard` Play/Stop FontIcon 큐가 닫혔다. 오케스트레이터
재조사(2026-10-02 ~18:27 KST) 결과 **surgical FontIcon/ThemeResource/converter/Path-Viewbox
1:1 큐는 소진** — 프로덕션 TSX 에 `▶`/`■` 잔존 없음. 남은 항목은 전부 제품 결정/Windows
전용/BLOCKED 이라 가짜 Phase 68 을 만들지 않는다:

- PacketRow `⚠` — WinUI Packet `DataTemplate` 은 `TextBlock Summary` 뿐(FontIcon 아님)
- Serial `↑`/`↓` — legacy 도 동일 유니코드 화살표(패리티 유지)
- Connection plug Path/Viewbox · nav/Settings/FileTree/ReleaseNotes/Compare chevron — 의도적
  `lucide-react` 대체(이미 문서화됨; 유니코드 위장 아님)
- ops 페이지/패널/스케줄/필드 배경(리디자인), RailIndicators
  `TrafficIndicatorIdleChromeBrush` pill(레이아웃 리디자인), `AppWindowTitleBar` 12색
  (Windows 전용), §11 Play/Stop 커맨드 실연결(legacy 도 TODO) / ARM64 / PasswordVault /
  golden COM / field pilot **BLOCKED**

## Next (orchestrator — 2026-10-02 ~18:46 KST)

Chrome 1:1 queue exhausted (Phase 67). Hostable §11-1 Play/Stop wiring closed (Phase 68, measured
green). **No honest Linux-hostable Phase 69** — do not invent chrome or fake logic slices.
Leftovers: §11 product BLOCKED (terminal tab, ops back button, metrics placeholders, XBee UI,
ARM64, etc.), Windows-only (PasswordVault live, golden COM, field pilot, packaging/signing,
app-crate `gio-sys` compile), intentional lucide where Segoe was never the source, redesign-scope
ops layout brushes. Ask user for next non-chrome scope.

## Phase 68 verification (Dashboard `DeviceCard` Play/Stop → real `device_motion_ctrl` wiring)

Surgical chrome queue stayed exhausted after Phase 67 (no `▶`/`■`/FontIcon/ThemeResource/
Path-Viewbox 1:1 gap left). Standing ask (logic/feature parity vs legacy WinUI) picked the
hostable remaining gap: §11-1's Play/Stop button, WinUI's own `// TODO: connect play/stop
command` (`DashboardPage.xaml.cs:44-47`). §11-1 default was "(a) leave unimplemented"; the user's
standing ask explicitly prefers "(b) implement" whenever hostable — device-detail's
`MotionControlCard` already proved the `deviceMotionCtrl` IPC path works under Vitest mocks on
this Linux host, so Dashboard's copy of the same gap was closed the same way.

### WinUI reference (honest record)

- `legacy-winui/.../UI/Views/DashboardPage.xaml.cs:44-47` — `PlayStopButton_Click` is an empty
  handler with `// TODO: connect play/stop command`; it is unimplemented in the legacy app, not
  just in this port. Implementing it here is a documented, user-directed divergence, not a parity
  gap being silently closed.
- `legacy-winui/.../UI/Converters/ConnectionConverters.cs:118-131` —
  `MotionStateToButtonLabelConverter` (Playing→`"Stop"`, else→`"Play"`) decides which action the
  click should fire; already ported as `lib/status.ts::motionStateButtonLabel` since Phase 28.
- `legacy-winui/.../UI/ViewModels/DeviceDetailViewModel.cs` — `PlayMotionAsync`/`StopMotionAsync`
  are the same MOTION_CTRL calls device-detail's `MotionControlCard` already fires via
  `deviceDetailStore.playMotion`/`stopMotion`; Dashboard now reuses the identical backend path
  through its own store action, not a copy of the detail store.

### 구현 요약

1. **`deviceStore.ts`** — added `playMotion(deviceId)`/`stopMotion(deviceId)`, built on a shared
   internal `applyMotion(deviceId, action)` closure mirroring
   `deviceDetailStore`'s `applyMotion`: `await deviceMotionCtrl(deviceId, action)`, then
   `if (device) get().applyDeviceStatus(device)` inside a `try`, with an empty `catch` (the IPC
   layer's `invokeWithToast`, Phase 18, already surfaces the failure — this just keeps the
   fire-and-forget call from becoming an unhandled rejection). `applyDeviceStatus`'s existing
   no-op-for-unknown-id guard is reused as-is, so a device the grid no longer shows (a later scan
   replaced it) is silently ignored, exactly like a stray `device://status-changed` event.
2. **`DeviceCard.tsx`** — the Play/Stop button's `onClick` now reads `buttonLabel` (already
   computed via `motionStateButtonLabel`) and calls `stopMotion(device.id)` when it is `"Stop"`,
   else `playMotion(device.id)`; `event.stopPropagation()` is unchanged, so the card still does not
   navigate. The TODO comment and the file header doc-comment were updated to describe the real
   wiring instead of "unimplemented TODO". No Pause call, no navigation, no optimistic
   `motionState` write — the DTO only changes once `applyDeviceStatus` receives the re-pinged
   device.
3. **No Rust changes.** `device_motion_ctrl` already existed and was already exercised by
   `deviceDetailStore`; Dashboard only needed a new store entry point around the same IPC call.
4. No new CSS tokens, no glyph/label/layout changes — Phase 67's `SegoeFluentIcon` wiring,
   `buttonLabel` text, borders, and Details button are untouched.

### 테스트

- `deviceStore.test.ts` — added a `deviceStore.playMotion/stopMotion` describe block mocking
  `@/ipc/device`'s `deviceMotionCtrl` (and `deviceScan`, so the existing `scan()` import still
  resolves). Covers: Play calls IPC with `"Play"` and merges the returned DTO; Stop calls IPC with
  `"Stop"` and merges; a `null` return does not throw and leaves the card unchanged; a thrown IPC
  error does not throw and leaves the card unchanged; and the pre-existing
  `applyDeviceStatus`-no-op behavior extends to this path — a MOTION_CTRL result for an id no
  longer in the grid does not resurrect it. 5 new `it()`s, no new file.
- `DeviceCard.test.tsx` — replaced the old "visual-only, unimplemented" Play/Stop click test with
  a renamed no-navigation test (still asserts the click does not navigate) plus two new `it()`s:
  Stopped state clicking Play calls `playMotion(3)` and not `stopMotion`; Playing state clicking
  Stop calls `stopMotion(3)` and not `playMotion`. Store actions are mocked via
  `useDeviceStore.setState({ playMotion, stopMotion })` in a `beforeEach`, the same pattern
  `MotionControlCard.test.tsx` uses for `useDeviceDetailStore`. All Phase 28/31/32/41/67 label/
  color/glyph/layout assertions are untouched. 2 new `it()`s, no new file — file count stays at
  **84**.

### Measured counts (오케스트레이터 실측 — 2026-10-02 ~18:46 KST)

Claude 세션은 `pnpm`/`cargo` 권한이 거부되어 구현만 남겼다. 오케스트레이터가 동일 호스트에서
실측:

| 명령 | 결과 |
|---|---|
| `cd app && pnpm typecheck` | **PASS** |
| `cd app && pnpm lint` | **PASS** |
| `cd app && pnpm test` | **544**/84 files (Phase 67 537 + `deviceStore` 5 + `DeviceCard` 2; 파일 수 불변) |
| `cd app/src-tauri && cargo test -p acc-backend -p acc-core -p acc-protocol -p acc-xbee` | **584** (Rust 미변경) |
| `cd app/src-tauri && cargo clippy -p acc-backend -p acc-core -p acc-xbee --all-targets -- -D warnings` | **clean** |

직접 확인:

```bash
rg -n 'playMotion|stopMotion' app/src/stores/deviceStore.ts app/src/routes/dashboard/DeviceCard.tsx
```

Dashboard Play/Stop now calls the same `device_motion_ctrl` IPC path device-detail's
`MotionControlCard` uses. PowerTab/MotorGrid/ops/DeviceHeader/MotionControlCard/terminal tab/ops
back button/StatusBar/XBee UI/scan cancel/registration rollback/Rust/serial/golden/packaging/
PasswordVault were not touched.

안 건드린 것(의도적): terminal tab(§11-2, Collapsed/기본 제외), ops 헤더 뒤로 버튼(§11-4, 제품
결정 필요), PasswordVault live, golden COM, field pilot, Windows packaging/signing, ARM64, app
크레이트 `gio-sys` 컴파일, Pause 호출(Dashboard 는 Pause 라벨이 없다), 낙관적 motionState 추정.

다음 후보: 이번 phase 로 §11-1 의 호스트 가능한 로직 갭이 닫혔다. 남은 항목은 전부 Windows
전용이거나 §11 제품 BLOCKED — 가짜 Phase 69 를 만들지 않는다:

- §11-2 장치 상세 터미널/로그 탭 — 제품 결정(Collapsed 로 이식할지)
- §11-4 운영시간 헤더 뒤로 버튼 — 제품 결정
- §11-3 전원 탭 계측 4칸, §11-5~15 — 전부 제품 결정 또는 Windows 전용(ARM64, 패키징/서명)
- PasswordVault 실사용, golden COM 캡처, 현장 파일럿 — 실장치/Windows 필요, 이 호스트에서 불가
- 앱 크레이트(`animatronics-control-center`) 풀 컴파일 — `gio-sys` 로 이 호스트에서 계속 불가

---

## 2026-10-06 이후 — Phase 68 다음에 쌓인 작업

위 Phase 68(2026-10-02; 이 문서를 마지막으로 만진 커밋은 `ffc2c7e`) 이 마지막 Phase 기록이다. 그 뒤로는 번호 붙은 Phase 를
이어 붙이지 않고, 작업마다 **자기 계획/결정 문서**를 두는 방식으로 진행됐다 — 이 절은 그 작업들의
지도일 뿐이고 상세는 각 문서가 소유한다. 제목의 2026-10-06 은 1.1.18 릴리스(`34c5051`) 날짜다.
UX P0–P6 과 모션 전송 stage 1 처럼 그보다 며칠 앞선 커밋도 같은 묶음이라 함께 적는다. 날짜는
커밋 날짜(`git log --format=%ad --date=short`), 해시는 `git log --oneline ffc2c7e..HEAD` 에서 옮겼다.

| 작업 | 커밋 | 날짜 | 상세 문서 |
|---|---|---|---|
| Phase 68 직후 호스트 쪽 잔여 | `2da6ca2` acc-serial-debug · `6a1f173` Linux 에서 `chrono` 빌드 · `5ebc4ff` API 키 없이 시작 · `675c526` 시리얼 포트 경로 직접 입력 · `040f079` 호스트 기능 패리티 갭 | 10-03 ~ 10-04 | — |
| ACC UX 리뉴얼 P0–P6 | `5520713` 계획 · `a57b898` P0 · `a5ad539` P1 · `2b1f7bc` P2 · `a5fd761` P3 · `220b3b8` P4 · `d58bf54` P5 · `8ef8f7f` P6 | 10-03 ~ 10-04 | `docs/ux-renewal/renewal-plan.md`, `docs/ux-renewal/checklists/` |
| 모션 파일 주고받기 (`0x24`–`0x28`) stage 1–3 | `e8993a4` stage 1 프로토콜 · `e988547` stage 2 Motion 탭 UI · `28a60b5` 2MB 상한 · `dd8ac7b` stage 3 진행/속도/ETA/재시도 횟수/취소 | 10-04 ~ 10-05 | `docs/motion-file-transfer.md` |
| 링크 복구 (stop-and-wait ARQ) | `7b16fa2` 조각 유실 복구 · `984cb1f` 무응답 시 명령 재전송 · `2d64a37` 장치 거절을 침묵 재시도 대신 표시 | 10-05 | `docs/link-recovery.md` |
| 장치 버전 조회 `0x07` | `716e5bb` 펌웨어/XBee 프로토콜 버전 | 10-05 | `docs/device-version.md` |
| 1.1.18 릴리스 | `34c5051` 버전 + 릴리즈 노트 · `af5ef0c` 관련 저장소 링크(docs) | 10-06 | `docs/release-process.md` |
| 스캔 로그 + 저장 장치 | `87c779c` 계획 · `52a88b0` 구현(모달 `ScanDialog` 복원 포함) | 10-09 | `docs/scan-saved-devices-plan.md` |
| Linux 사용자 지정 경로 자동 연결 | `d5088ab` | 10-09 | — |
| 시리얼 연결 끊김 감지 (#7) | `4350d5d` | 10-09 | — |
| 서버 연결 테스트 (10단계 진단) | `6075655` 계획 · `783960a` 구현 · `92ec23d` · `0c8287e` 보정 | 10-09 | `docs/server-connection-test-plan.md` |
| UX 진단 → IA 리뉴얼 | `dcab579` 진단 · `ed9e025` 계획 · `d27b287` C1 · `8928fa2` C2 · `8a3ce99` A1 · `c486440` A2 · `cd16a10` A3 · `4c58466` A4 · `b728d81` A5 · `d5d3ef9` A6 | 10-10 | `docs/ux-renewal/diagnosis-2026-10-10.md`, `docs/ux-renewal/ia-renewal-plan.md` |
| IA 리뉴얼 다듬기 | `92f85c6` · `c7f5ef2` · `e51489f` polish P1–P3 · `a236fc4` Switch 썸 오버플로 | 10-10 | — |
| 앱 내 매뉴얼 M1–M7 | `d101b19` M1 엔진/리더/검색/색인 · `aef0ae8` M2 F1·`?`·HelpSheet · `dccd5d4` M3–M5 본문(ko/en) · `d126ba1` 실수로 추적된 `*.TXT` 정리 · `8ed17b9` M6 정확도 점검 · `1f455f6` M7 다듬기 | 10-11 | `docs/manual/CONTENT-GUIDE.md` |
| 릴리스 전 점검 후속 | `6646ec5` clippy 1.99 · `404b298` 연결 테스트 슬롯 · `471d8fd` `serial_connect` 설정 저장 실패 시 세션 해제 · `6e70205` 푸시 이름 `.` 거부 · `b2c9288` 테스트 보강(같은 토픽 앵커, 슬라이드-투-언락 키보드, SINCE 버전) | 10-19 | — |
| 전체 정지 Esc 가드 | `360bc43` 입력란·선택 목록 포커스나 Ctrl/Alt/Meta/Shift 가 눌린 상태에서는 Esc 가 확인창을 열지 않음(`isFormControl` 공용화) | 10-20 | `docs/ux-renewal/checklists/keyboard-only-path.md` |
| 1.1.19 릴리스 | 이 절을 고친 `chore(release)` 커밋 — 버전 4곳 + `1.1.19.0` 릴리즈 노트 | 10-20 | `docs/release-process.md` |

### Measured counts (2026-10-20, 1.1.19 릴리스 커밋 시점)

| 명령 | 결과 |
|---|---|
| `cd app && pnpm typecheck` | **PASS** |
| `cd app && pnpm lint` | **PASS** — 0 errors, 경고 1건(`MotionTab.tsx:131` `react-hooks/exhaustive-deps`, 기존) |
| `cd app && pnpm test` | **1092**/141 files |
| `cd app/src-tauri && cargo test --workspace` | **929** passed / 0 failed / 3 ignored (`acc-core` doc 예제 3개, `#[ignore]` 테스트 아님) |
| `cd app/src-tauri && cargo clippy --workspace --all-targets -- -D warnings` | **clean** (stable 1.99) |

Phase 68 의 "앱 크레이트 풀 컴파일 불가(`gio-sys`)" 는 더 이상 사실이 아니다 — 이 호스트에 시스템
라이브러리가 설치되어 `cargo test --workspace` 가 앱 크레이트까지 빌드·실행한다. `cargo test` 는
ts-rs 로 `app/src/ipc/*.ts` 를 다시 쓰고 빌드는 `app/tsconfig.tsbuildinfo` 를 건드리므로, 커밋 전에
`git checkout -- app/src/ipc app/tsconfig.tsbuildinfo` 로 되돌린다.

### 아직 열려 있는 것

- **릴리즈 노트/버전 — 1.1.19 로 정리됨(2026-10-20).** `RAW_RELEASE_NOTES` 맨 앞에 `1.1.19.0` 항목을 넣고
  `tauri.conf.json` · `package.json` · `Cargo.toml` · `Cargo.lock` 을 1.1.19 로 올렸다(절차는
  `docs/release-process.md` §3.1–3.2). 항목은 장치 검색 진행/누락 알림, 서버 연결 테스트, 화면 구성 개편,
  앱 내 매뉴얼, 안정성 수정, 전체 정지 Esc 가드다. 모션 파일 전송은 펌웨어(`0x24`–`0x28`)가 없어 이번
  노트에서 새 기능으로 다루지 않았다. 아직 남은 것: `v1.1.19.0` 태그(만들지 않았다)와 Windows 빌드·서명·
  배포(§3.3–3.6). `release-notes.test.ts` 는 "최신 항목 ≈ 앱 버전"만 강제하므로, 노트에 어떤 작업이
  들어갔는지는 사람이 `git log v1.1.18.0..HEAD` 로 대조해야 한다.
- **Rust 쪽 영어 사용자 문구의 i18n 추출 — 미착수.** `acc-protocol` 의 `error_text.rs` /
  `firmware.rs` `try_ok_payload`, `motion_files.rs` 의 `status_message` 는 영어 문장이 그대로
  사용자에게 보인다(장치 거절·모션 전송 경로). 디코더가 `description=` 줄에 문구를 박기 때문에
  Rust 쪽에 있어야 한다는 제약이 있고, 범위(문구 전부 vs 코드로 내보내고 프런트에서 번역)는 제품
  판단이 필요하다. `crates/acc-protocol/src/error_text.rs` 머리 주석이 이 항목을 가리킨다.
- **Windows/실장치 확인 대기.** `0x24`–`0x28` 과 `0x07` 은 어떤 출시 펌웨어에도 없고(ACC↔VD 로만
  검증), 모션 파일 pull 의 `<a download>` 저장, 2MB 실전 송수신, 업데이터 서명 키/엔드포인트
  (`tauri.conf.json` 의 `pubkey` 가 비어 있다)는 Windows 에서 확인해야 한다.
