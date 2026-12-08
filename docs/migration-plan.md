# WinUI 3 → Tauri 2 마이그레이션 계획

대상: `Animatronics Control Center` (현행 WinUI 3 / .NET 8 / MSIX, 버전 1.1.17.1)
목표: **Tauri 2 + React + TypeScript + Vite + Tailwind + shadcn/ui + Zustand + Rust**
원칙: **사용자 관점 동작을 최대한 그대로 유지**한다. 기능 추가는 별도 승인 후 진행.

관련 문서: [architecture.md](./architecture.md) (구조 상세) ·
[xaml-inventory.md](./xaml-inventory.md) (화면 17개 전수) ·
[feature-inventory.md](./feature-inventory.md) (기능/의존 관계) ·
[migration-status.md](./migration-status.md) (진행 현황 표)

---

## 0. 요약

| 항목 | 값 |
|---|---|
| 현행 규모 | 메인 앱 C# 16,246줄, XAML 4,140줄 (17개 파일), 테스트 332개 |
| 화면 | Page 7 + Window 3 + ContentDialog 5 + UserControl 1 + 인라인 다이얼로그 2 |
| 서비스 인터페이스 | 19개 (`Core/Interfaces/`) → Tauri 커맨드 표면의 청사진 |
| 하드웨어 경로 | COM 포트 → XBee API Mode 2 → Fragment 프로토콜 v1 → 바이너리 앱 프로토콜 |
| 외부 통신 | REST 10 엔드포인트 + SSE 1 + SNTP(UDP 123) |
| 최대 리스크 | **XBee/Fragment 스택 Rust 재구현**, 파일 저장 안전 로직, 릴레이 안전 잠금 |
| 최대 자산 | **플랫폼 비의존 테스트 332개** — Rust 포팅 정확성 검증에 그대로 활용 가능 |

### 이 마이그레이션이 얻는 것

1. **자동 업데이트**: 현행은 MSIX 수동 사이드로드뿐이다(`GenerateAppInstallerFile=false`,
   `HoursBetweenUpdateChecks=0`). `tauri-plugin-updater` 로 신설한다.
2. **진단 가능성**: 현행은 CRC 실패·NACK 초과·포트 오류 로그를 이벤트로 발생만 시키고
   **구독자가 없어 버린다**. `tracing` 파일 로그로 회수한다.
3. **테마 즉시 반영**: 현행은 완전 적용에 앱 재시작을 권한다(`AppInstance.Restart`).
4. **UI 코드 감량**: VisualTree 탐색 hover 처리(100줄), `DispatcherQueue` 마샬링,
   `XamlRoot` 대기 우회, HWND 전달, 타이틀바 색 12종 수동 지정 등이 사라진다.

### 얻지 못하는 것 / 감수할 것

1. **Mica 배경**: Tauri `windowEffects` 로 Win11 은 가능하나 Win10 폴백이 필요하다.
2. **Segoe Fluent Icons 글리프**: 소스에 비가시 문자 리터럴로 들어있어
   `lucide-react` 로 **일일이 재매핑**해야 한다 (릴리즈 노트 16종 + 화면 전반).
3. **패키징 형식 변경**: MSIX → NSIS/MSI. 기존 설정 파일 경로와 PasswordVault 키
   **1회 이관 코드가 필수**다(§5).
4. **메모리 상주 데이터 IPC 비용**: 시리얼 모니터 10,000행 × 3리스트를 IPC 로 넘기므로
   WinUI 직접 바인딩보다 직렬화 비용이 크다. 배칭·가상화가 선택이 아니라 필수다.

---

## 1. 목표 아키텍처

```
Tauri 2 애플리케이션
┌─────────────────────────────────────────────────────────────┐
│  WebView2 (프런트엔드)                                       │
│   React 19 + TypeScript 5 + Vite 6                          │
│   Tailwind CSS 4 + shadcn/ui                                │
│   Zustand (상태) + react-router (내비게이션)                  │
│   @tanstack/react-virtual (대용량 리스트)                     │
│   react-i18next (ko-KR / en-US, resw 129키 이관)             │
│   ─ src/ipc/*.ts : invoke / listen 단일 경계                 │
└───────────────▲─────────────────────────┬───────────────────┘
      invoke()  │                         │  emit() 이벤트
                │                         ▼
┌───────────────┴─────────────────────────────────────────────┐
│  Rust (tauri core)                                          │
│   commands/  : #[tauri::command] 얇은 어댑터                 │
│   state.rs   : AppState (tauri .manage())                    │
│   events.rs  : 이벤트 이름·페이로드 상수                       │
│   plugins    : dialog, fs, clipboard-manager, opener,        │
│                process, updater, log, store(선택)            │
├─────────────────────────────────────────────────────────────┤
│  crates/                                                     │
│   acc-protocol : 바이너리 직렬화/역직렬화/디코더 (I/O 없음)     │
│   acc-link     : Fragment v1 + CRC16 + 세션 (I/O 없음)        │
│   acc-xbee     : XBee API Mode 2 프레임 + serialport I/O      │
│   acc-backend  : reqwest REST + SSE + serde DTO              │
│   acc-core     : 설정, SNTP 시간, 트래픽 탭, 가상 장치          │
└─────────────────────────────────────────────────────────────┘
        │                    │                     │
   serialport             reqwest              tokio UdpSocket
   (COM → XBee)        (HTTPS REST/SSE)         (SNTP 123)
```

### 1.1 기술 선택 근거

| 선택 | 이유 |
|---|---|
| **Rust 에 프로토콜 전체 배치** | 파일 저장 차단, 체크섬 검증, 잘림 감지 같은 **안전 로직이 UI 와 분리**되어야 한다. 또 `cargo test` 로 기존 MSTest 를 이식할 수 있다 |
| **Zustand** (Redux/Jotai 대신) | 현행 VM 이 이미 "느슨하게 결합된 상태 덩어리" 구조다. 보일러플레이트 없이 1:1 대응이 가능하고, 모듈 외부에서 `store.getState()` 로 이벤트 리스너에서 갱신하기 쉽다 |
| **shadcn/ui** | 코드 소유(복사 기반)라 `SettingsCard`/`SettingsExpander` 같은 비표준 컨트롤을 자유롭게 변형할 수 있다 |
| **@tanstack/react-virtual** | 10,000행 3리스트가 필수 요구다 |
| **`serialport` 크레이트** | Windows COM 포트를 안정적으로 다루고, `available_ports()` 가 USB VID/PID/product 를 제공해 **현행 레지스트리 탐색(80줄)을 대체**한다 |
| **`keyring` 크레이트** | Windows Credential Manager 백엔드로 PasswordVault 를 대체 |
| **`chrono-tz`** | 현행이 이미 IANA 타임존 ID(`Asia/Seoul` 등)를 쓰므로 직접 이식 가능 |
| **`tracing`** | 현행에서 버려지던 전송 계층 로그를 파일로 회수 |
| **`ts-rs` 또는 `tauri-specta`** | Rust ↔ TS 타입 이중 정의로 인한 snake_case/camelCase 불일치 방지 |

### 1.2 제안 디렉터리 배치

```
/workspace/ui_winui3
├── legacy-winui/                        # ← 현행 WinUI 3 전체를 이동 (Phase 4)
│   ├── AnimatronicsControlCenter/       #   sln, 앱, 테스트
│   ├── Verification/
│   └── README.md                        #   "참조 전용. 변경 금지" 명시
├── app/                                 # ← 신규 Tauri 2 애플리케이션
│   ├── src/                             #   React + TS (architecture.md §1.2)
│   ├── src-tauri/                       #   Rust (architecture.md §2.2)
│   ├── package.json, vite.config.ts, tailwind.config.ts, tsconfig.json
│   └── README.md
├── docs/                                # 문서 (공유)
├── AGENTS.md, SYSTEM_OVERVIEW.md
└── README.md                            # 두 트리의 관계 설명
```

---

## 2. 마이그레이션 전략

### 2.1 `legacy-winui/` + `app/` 병행 배치를 권장하는 이유

1. **참조 구현이 계속 필요하다.** 프로토콜 인코딩, 체크섬, 잘림 판정, SSE 이중 파싱,
   체크섬 비대칭(§operating-hours) 같은 미묘한 동작은 문서만으로 재현할 수 없다.
   포팅 중 수시로 원본을 열어 봐야 한다.
2. **332개 테스트가 기대값의 원천이다.** Rust 테스트를 쓸 때 입력 바이트/기대 출력을
   그대로 가져온다. 테스트 프로젝트가 빌드 가능한 상태로 남아 있어야 한다.
3. **동시 운영 기간이 있다.** 현장 PC 는 당장 WinUI 버전으로 계속 돌아간다.
   패리티 검증이 끝날 때까지 두 버전을 비교 실행해야 한다.
4. **되돌릴 수 있다.** 마이그레이션이 중단되어도 배포 가능한 앱이 남는다.

### 2.2 이동 방식 (Phase 4에서 수행)

```bash
# 파일 이력을 유지하며 이동 (실제 실행은 Phase 4)
git mv AnimatronicsControlCenter legacy-winui/AnimatronicsControlCenter
git mv Verification            legacy-winui/Verification
```

- **주의**: `.sln` 은 상대 경로로 프로젝트를 참조하므로 디렉터리 통째 이동이면 그대로 빌드된다.
  `AnimatronicsControlCenter.Tests.csproj` 의 `<Compile Include="..\AnimatronicsControlCenter\...">`
  역시 상대 경로라 영향이 없다.
- `.gitignore` 의 `[Bb]in/`, `[Oo]bj/` 패턴은 경로 무관이라 수정 불필요.
- `legacy-winui/README.md` 에 "참조 전용, 기능 변경 금지, 버그 수정은 사용자 승인 후" 를 명시한다.

### 2.3 대안 (권장하지 않음)

| 방식 | 평가 |
|---|---|
| 별도 저장소 분리 | 문서·테스트 참조가 끊겨 포팅 정확도가 떨어진다 |
| WinUI 삭제 후 in-place 교체 | 되돌릴 수 없고, 동시 운영 기간을 만들 수 없다. **작업 지시에서도 금지** |
| WebView2 하이브리드(WinUI 셸 + 웹 콘텐츠) | 배포·업데이트 문제가 그대로 남는다 |

### 2.4 검증 전략 — "두 앱을 같은 장치에 붙여 비교한다"

1. **프로토콜 레벨 골든 테스트**: 현행 앱으로 시리얼 모니터 로그(hex)를 캡처해
   `tests/golden/*.txt` 로 저장. Rust `acc-protocol` 이 같은 입력에 같은 디코딩 결과를
   내는지 검증한다. 인코딩은 반대로 "명령 → 기대 hex" 를 MSTest 에서 가져온다.
2. **기능 패리티 체크리스트**: [migration-status.md](./migration-status.md) 의 각 행을
   실장치(또는 가상 모드) 기준으로 육안 확인한다.
3. **안전 로직 회귀 테스트**: [architecture.md §10](./architecture.md) 의 15개 항목을
   자동 테스트로 고정한다. 여기서 회귀가 나면 릴리즈를 막는다.
4. **가상 모드 우선 개발**: `acc-core` 의 가상 장치를 Phase 5에 포팅해 두면
   하드웨어 없이 Phase 9(화면) 전체를 개발·테스트할 수 있다.

---

## 3. 단계별 계획

각 단계는 **검증 기준(verify)** 을 갖는다. 기준을 통과하지 못하면 다음 단계로 넘어가지 않는다.

### Phase 1–3 — 분석 및 계획 (현재 단계, 코드 변경 없음)

1. 저장소 전수 분석 → verify: XAML 17개 전부 인벤토리에 기재됨
2. 아키텍처 문서화 → verify: 모든 주장에 실존 파일 경로가 붙음
3. 계획/현황 문서 작성 → verify: `docs/migration-{plan,status}.md`, `docs/architecture.md` 생성,
   `git status` 에 `docs/` 외 변경 없음

### Phase 4 — 스캐폴드 (§6 상세)

1. `legacy-winui/` 로 이동 → verify: `dotnet build legacy-winui/AnimatronicsControlCenter/AnimatronicsControlCenter.sln` 성공
2. `app/` Tauri 2 프로젝트 생성 → verify: `pnpm tauri dev` 로 빈 창 표시
3. 툴체인 고정(Tailwind/shadcn/Zustand/router/i18n/virtual) → verify: `pnpm build` + `cargo check` 통과
4. Rust 워크스페이스 + 빈 크레이트 5개 → verify: `cargo test` 통과(0 테스트)
5. CI 스켈레톤 → verify: lint + typecheck + `cargo clippy` + `cargo test` + `vitest` 실행

### Phase 5 — Rust 코어 로직 (프로토콜 / 순수 함수)

`acc-protocol`, `acc-core`(가상 장치 포함) 이식.

| 이식 대상 | 원본 |
|---|---|
| 바이너리 헤더/인코더/디코더 | `Core/Protocol/{BinaryProtocol,BinarySerializer,BinaryDeserializer,BinaryPacketDecoder,BinaryPacketDecodeResult,BinaryProtocolErrorText}.cs` |
| 펌웨어 파일 검증 | `Core/Protocol/{FirmwareFileTruncationCheck,FirmwareFileRequestValidation,FirmwareFileContentFormatting,SaveFileResponseProjection}.cs` |
| 운영시간 스케줄 + FNV-1a 체크섬 | `Core/OperatingHours/OperatingHoursSchedule.cs` |
| 모터 상태 병합 + raw↔angle 변환 | `Core/Motors/*`, `Core/Models/MotorState.cs` |
| PING 시각/타임존 | `Core/Protocol/PingTimeSettings.cs` (+ `chrono-tz`) |
| SNTP 패킷 | `Core/Utilities/SntpPacket.cs` |
| 트래픽 상태 / 인디케이터 | `Core/Utilities/{BackendTrafficState,SerialTrafficIndicatorState}.cs` |
| 가상 장치 | `Infrastructure/VirtualDeviceManager.cs` |

**verify**: MSTest 의 프로토콜/운영시간/모터/가상장치/SNTP 테스트를 `cargo test` 로 이식해
**전부 통과**. 이 단계에서 이식되는 테스트 수를 migration-status 에 기록한다.

### Phase 6 — Rust 전송 계층 (XBee / Fragment / Serial)

`acc-link`, `acc-xbee`.

| 이식 대상 | 원본 |
|---|---|
| CRC16, Fragment 헤더/NACK/DONE | `Core/Link/{Crc16,FragmentProtocol}.cs` |
| 세션 관리 / 송신기 / 수신기 | `Core/Link/{SessionManager,FragmentTransmitter,FragmentReceiver}.cs` |
| XBee API 프레임 빌더/파서 | `Core/Transport/{ApiFrameBuilder,ApiFrameParser,ApiFrameTypes}.cs` |
| XBee 장치 (AT SH/SL, TX/RX) | `Core/Transport/XBeeDevice.cs` |
| 시리얼 포트 래퍼 | `Core/Transport/SerialPortWrapper.cs` → `serialport` |
| 명령 게이트 / 응답 상관 / 슬라이딩 타임아웃 | `Infrastructure/{DeviceCommandGate,SerialService}.cs` |

**보존 필수**: 장치 ID 단위 상호배제, `(srcId, cmd)` 상관 키 + `Pong→Ping` 되돌림,
Fragment 활동 시 타임아웃 연장, 브로드캐스트 `0x000000000000FFFF`,
타이밍 상수(frag 500ms / 세션 30s / NACK 200ms / 최대 10라운드 / payload 30B / msg 10KB).

**verify**: (a) 가상 모드 왕복 테스트 통과, (b) 실장치 ping/get_files/get_file/save_file
왕복 성공, (c) 2KB 파일 전송(다중 fragment)이 타임아웃 없이 완료.

### Phase 7 — Rust 백엔드 클라이언트 (REST / SSE)

`acc-backend`. 엔드포인트 10개 + DTO 19종 + SSE 이중 인코딩 파싱 + 재연결 5초 +
트래픽 탭 기록 + 인증 헤더 2종.

**verify**: (a) DTO 직렬화 테스트가 MSTest `BackendDtoSerializationTests` 와 동일 결과,
(b) mock 서버로 SSE 이중 파싱 → `POWER_CTRL` 포워딩 검증,
(c) 실 서버 스모크 테스트(`docs/backend-rest-smoke-test.md` 절차 재사용).

### Phase 8 — 설정 / 비밀값 / 데이터 이관

- `acc-core` 설정 모델 + JSON 직렬화 (필드명·기본값 동일)
- `keyring` 으로 API 키 저장 (서비스명 `AnimatronicsControlCenter.BackendApi` / 계정 `X-API-Key` 유지)
- **1회 이관 로직**: MSIX 로컬 폴더 및 `%LOCALAPPDATA%\AnimatronicsControlCenter` 에서
  `app-settings.json`, `backend-settings.json`, `operating-hours-cache.json` 을 찾아
  Tauri `app_local_data_dir()` 로 복사. PasswordVault 키는 keyring 이 같은
  Credential Manager 를 쓰므로 그대로 읽히는지 **실기 검증 필요**.
- `PingTimeZoneId` 구 설정 마이그레이션 로직 이식.

**verify**: 현행 앱으로 설정을 만든 PC 에서 신규 앱을 실행했을 때
포트/보드레이트/테마/언어/타임존/스캔범위/백엔드 설정/API 키가 **그대로 복원**된다.

### Phase 9 — 화면 이식 (순서는 §4)

각 화면마다: 컴포넌트 → store → ipc 래퍼 → i18n 키 → Vitest → 육안 패리티 확인.

**verify**: 화면별 패리티 체크리스트 통과 + [architecture.md §10](./architecture.md) 관련 항목 회귀 없음.

### Phase 10 — 백그라운드 작업 / 스케줄러

[architecture.md §9](./architecture.md) 의 14개 항목을 Rust 태스크 / 프런트 타이머로 배치.
앱 시작 시퀀스 7단계 + 종료 정리를 `setup` / `RunEvent` 에 매핑.

**verify**: (a) API 키 없이 시작 → 백엔드 태스크 미기동, (b) 키 입력 후 2개 태스크(SSE·대시보드 동기화) 기동,
(c) 창 닫기 시 SSE·대시보드 동기화 정지 확인(로그), (d) 매시 정각이 지나도 장치에 운영시간이 자동으로
쓰이지 않음을 확인(전송 버튼을 누르지 않는 한 쓰기 없음).

> **Superseded (2026-11-09, 2cb5840):** 원래 (b)는 "3개 태스크 기동", (c)는 "SSE·자동동기화 정지", (d)는
> "매시 정각 자동 동기화 발동 확인"이었다. `OperatingHoursAutoSyncService` 를 이식하지 않기로 해 세 항목은
> 위 문장으로 대체됐다 — 태스크는 2개이고 매시 정각 자동 동기화는 없다. 운영시간은 운영시간 화면의
> "이 장치에 보내기"/"전체 전송"을 눌렀을 때만 장치에 쓰인다 (`parity-checklist.md`,
> `acc-backend/tests/no_auto_operating_hours_send.rs`).

### Phase 11 — 로깅 / 진단

`tracing` + `tracing-appender` 파일 로그, 전송 계층 로그 연결, 트래픽 탭 3개 이관
(용량·활동창·COM Raw 기본 OFF), 내보내기 포맷 유지.

**verify**: CRC 실패를 인위로 유발했을 때 로그 파일에 기록된다(현행에서는 유실되던 정보).

### Phase 12 — 패키징 / 업데이터 / 서명

NSIS + MSI 번들, 코드 서명(기존 thumbprint), `tauri-plugin-updater` + minisign 키,
버전 단일 출처를 `tauri.conf.json` 으로 이동, 릴리즈 노트 데이터 파일화.

**verify**: (a) 설치 → 실행 → 업데이트 배포 → 자동 감지 → 적용 왕복 성공,
(b) 서명 검증 통과, (c) 앱 내 버전 표기가 번들 버전과 일치.

### Phase 13 — 패리티 검증 및 전환

전 화면·전 기능 체크리스트, 현장 PC 파일럿, 롤백 절차 문서화, `legacy-winui/` 동결 선언.

**verify**: 체크리스트 100% + 파일럿 PC 에서 2주 무사고.

산출물: [parity-checklist.md](./parity-checklist.md) — §1 안전 로직 회귀 매핑(§2.4-3),
§2 화면/기능 체크리스트(§2.4-2), §3 호스트 밖에서 해야 하는 검증, §4 확인된 갭, §5 전환/롤백.
**UI 디자인/픽셀 비교는 범위 밖이다** — 로직/기능 패리티만 본다.

---

## 4. 권장 기능 마이그레이션 순서

의존 방향(아래가 위를 필요로 함)과 리스크 조기 해소를 함께 고려했다.

### 4.1 하부 → 상부

```
1. acc-protocol (순수 함수)            ← 의존 없음. 테스트 이식으로 즉시 검증 가능
2. acc-core 가상 장치 + 설정 + SNTP     ← 이후 모든 화면 개발의 전제
3. acc-link + acc-xbee (실장치)         ← 최대 리스크. 조기에 끝낸다
4. acc-backend (REST → SSE)            ← 외부 의존. 병렬 진행 가능
5. 셸 + 라우팅 + 테마 + i18n            ← 화면 이식의 골격
6. 화면 (§4.2 순서)
7. 백그라운드 스케줄러
8. 로깅 / 진단
9. 패키징 / 업데이터
```

### 4.2 화면 순서와 근거

| 순 | 화면 | 근거 |
|---|---|---|
| 1 | **셸 + 타이틀바 + 라우팅** (`MainWindow`) | 모든 화면의 컨테이너. 트래픽 인디케이터는 4의 진단 기능 검증에도 쓰인다 |
| 2 | **설정 — 연결 섹션** (`SettingsPage` 일부) | 포트 선택/연결/가상모드 없이는 다른 화면을 띄울 수 없다 |
| 3 | **대시보드 + 장치 스캔** (`DashboardPage`, `ScanDialog`) | ping / scan 왕복으로 전송 계층을 가장 먼저 실증한다 |
| 4 | **시리얼 모니터** (`SerialMonitorPage`, `SerialMonitorWindow`) | **가장 강력한 디버깅 도구**. 이후 모든 프로토콜 작업의 눈이 된다. 가상화·배칭 리스크도 조기 해소 |
| 5 | **장치 상세 — 개요 탭** | 모션 제어 + 모터 폴링. 고빈도 왕복 검증 |
| 6 | **장치 상세 — 파일 탭** | 다중 fragment 전송 + **파일 안전 로직 3종**. 리스크 높음 |
| 7 | **장치 상세 — 전원 탭 + SlideToUnlock** | **릴레이 안전 잠금**. 실장치 위험이 가장 큰 기능이라 앞선 단계로 신뢰를 쌓은 뒤 진행 |
| 8 | **설정 — 나머지** (통신/Ping/타임존/테마/언어/시간동기화) | 하위 기능이 다 동작한 뒤 조정 UI |
| 9 | **백엔드 설정 + 등록 위저드 + 매핑 다이얼로그 + API 키 프롬프트** | REST 카탈로그. 장치와 독립적이라 병렬 가능 |
| 10 | **서버 모니터** | 9의 트래픽을 보는 화면. 난이도 Low |
| 11 | **운영시간 동기화 + 비교 다이얼로그** | 서버 + 장치 + 체크섬이 모두 필요해 가장 마지막 |
| 12 | **릴리즈 노트** | 독립적. 아무 때나 가능하나 버전/업데이터(Phase 12)와 함께 마무리 |

> 9~12 는 1~8 과 **병렬 작업이 가능**하다. 작업자가 2명 이상이면
> "장치 라인(1→8)" 과 "백엔드 라인(9→11)" 으로 나눈다.

---

## 5. 주요 리스크

심각도 × 발생 가능성 순.

### R1. XBee / Fragment 프로토콜 Rust 재구현 — **치명 / 높음**

- 범위: `Core/Link/*`(1,086줄) + `Core/Transport/*`(1,066줄) + `SerialService`(386줄).
- 실패 양상: 대용량 파일 전송 중 무한 재전송, 응답 오배달(장치 A 응답을 B 로 인식),
  간헐적 타임아웃.
- 특히 놓치기 쉬운 것:
  - API Mode **2**(escaped) — `0x7D` 이스케이프 + `0x7E/0x11/0x13` XOR `0x20` 처리
  - 응답 상관 키가 `(srcId, cmd)` 이고 `Pong(0x02)` 을 `Ping(0x01)` 으로 되돌려 찾는 규칙
  - 장치 ID 단위 세마포어 (없으면 RF 충돌)
  - Fragment 활동 시 응답 타임아웃 연장
- 완화: **Phase 6 에서 최우선 처리**. 시리얼 모니터(Phase 9-4)와 COM Raw 캡처를 먼저 확보해
  두 앱의 원시 바이트를 직접 비교한다. 타이밍 상수를 상수 테이블로 분리해 조정 가능하게 둔다.

### R2. 파일 저장 안전 로직 회귀 — **치명 / 중간**

- 잘림 감지 차단 / 읽기 실패 차단 / 선택 변경 경합 방지 3종.
  회귀 시 **장치의 원본 설정 파일이 손상**된다(릴리즈 노트 1.1.17.0 의 실제 사고 이력).
- 완화: Rust 쪽에서 `save_file` 커맨드 자체가 "이 세션에서 온전히 읽힌 파일" 만 받도록
  토큰/해시 가드를 두어 **UI 실수로는 우회 불가능**하게 만든다(현행보다 강한 보장).

### R3. 릴레이 안전 잠금 회귀 — **치명 / 중간**

- 슬라이드 해제 + 15초 자동 재잠금 + `CanExecute` 가드. 회귀 시 오조작으로 실장치 전원 차단.
- 완화: `device_power_ctrl` 커맨드가 Rust 측 "해제 상태 + 유효시간" 을 검증하게 한다
  (프런트 상태만 믿지 않는다). 전용 회귀 테스트 작성.

### R4. 설정/비밀값 이관 실패 — **높음 / 높음**

- MSIX 컨테이너 경로 ≠ Tauri `app_local_data_dir()`. PasswordVault ↔ keyring 호환성 미확인.
- 실패 양상: 업데이트 후 모든 설정 초기화, API 키 소실 → 백엔드 연동 중단.
- 완화: Phase 8 에서 **실기 검증**. 이관 실패 시 사용자에게 명시적으로 알리고
  수동 재입력 경로를 제공한다. 이관 전 백업 파일 생성.

#### R4 후속 — 구 버전(WinUI3 MSIX) 설정 1회 가져오기 (앱 안, 사용자 확인)

시작 시 자동 복사(`acc_core::migrate`)는 이제 `operating-hours-cache.json` 만 옮긴다.
`app-settings.json`·`backend-settings.json` 은 앱 안의 1회 대화상자에서 미리보기를 보고
사용자가 고른 경우에만 가져온다 (`acc_core::legacy_import`, `commands/legacy_import.rs`,
`shell/LegacyImportDialog.tsx`). Windows 에서만 동작하고, 웹 미리보기·Windows 외에서는 숨는다.

- **찾는 위치**: `%LOCALAPPDATA%\Packages\AnimatronicsControlCenter_*\LocalState`(여러 개면 설정
  파일이 가장 최근에 수정된 곳) 와 비패키지 경로 `%LOCALAPPDATA%\AnimatronicsControlCenter`.
  JSON 은 camelCase·대소문자 무시·BOM/CRLF 허용으로 읽고, 값 하나가 틀리면 그 행만 건너뛴다.
- **settings.dat**(`LocalSettings` 하이브)는 읽지 않는다. JSON 없이 그것만 있으면 "없음" 으로
  기록하고 묻지 않으며, `app-settings.json` 만 없으면 앱 설정 행이 "오래된 설정 형식" 으로 표시된다.
- **덮어쓰기 규칙**: 설정 모델에 "사용자가 저장함" 표시가 없으므로 **새 앱 값이 기본값과 같을 때만**
  가져온다. 이미 다른 값이면 "현재 값 유지", 같으면 "이미 같아요". 구 버전 값이 구 버전 기본값이면
  (예: 자동 연결 꺼짐 — 새 기본값은 켜짐) 가져오지 않는다. 적용 시점에 파일·현재 설정으로 다시 계획한다.

| 구 버전 키 | 새 필드 | 비고 |
|---|---|---|
| `lastComPort` | `last_com_port` | 빈 값·제어문자·200자 초과 무효 |
| `lastBaudRate` | `last_baud_rate` | 9600/14400/19200/38400/57600/115200 만, `0` = 없음 |
| `theme` | `theme` | Default/Light/Dark (대소문자 무시) |
| `isVirtualModeEnabled` | `is_virtual_mode_enabled` | 가져오면 "재시작 후 적용" 안내 |
| `isLastPortAutoConnectEnabled` | `is_last_port_auto_connect_enabled` | |
| `language` | `language` | ko-KR / en-US / zh-CN (언어 부분만 봄) |
| `responseTimeoutSeconds` | `response_timeout_seconds` | 0.1 단위, 0.1–60, `0` = 없음 |
| `isPeriodicPingEnabled` | `is_periodic_ping_enabled` | |
| `pingIntervalSeconds` | `ping_interval_seconds` | 0.1–60, 0.1 미만 = 없음 |
| `pingCountryCode` | `ping_country_code` | ISO 3166-1 목록만 |
| `pingTimeZoneId` | `ping_time_zone_id` | IANA, 없으면 국가+`pingUtcOffsetMinutes` 로 이관(구 버전과 같음) |
| `scanStartId`/`scanEndId` | `scan_start_id`/`scan_end_id` | 각 1–254, 순서 정렬 |
| `isBackendSyncEnabled` | `is_sync_enabled` | |
| `backendBaseUrl` | `base_url` | `http://`·`https://` + 호스트 |
| `backendBearerToken` | `bearer_token` (비밀 저장소) | 값은 어디에도 표시·기록하지 않음(`••••`) |
| `backendStoreId`/`backendStoreName` | `store_id`/`store_name` | |
| `backendStoreCountryCode` | `store_country_code` | 빈 값 또는 ISO 코드 |
| `backendPcId`/`backendPcName` | `pc_id`/`pc_name` | |
| `backendDeviceObjectMappings` | `device_object_mappings` | 키 1–254, 값 비어 있지 않음 — 하나라도 틀리면 전체 건너뜀 |
| `backendServerObjects` | `server_objects` | `objectId` 필수 |
| `backendSyncIntervalSeconds` | `sync_interval_seconds` | 1–3600 |
| **가져오지 않음** `pingUtcOffsetMinutes` | — | 시간대가 대신함 |
| **가져오지 않음** `backendSoftwareVersion` | — | 이제 실행 중인 빌드 버전을 보고함 |
| **가져오지 않음** API 키 (PasswordVault) | — | 패키지 전용 저장소라 읽지 않음 → "설정에서 다시 입력"(이미 키가 있으면 "현재 값 유지") |

- **1회 기록**: `%LOCALAPPDATA%\com.animatronics.controlcenter\legacy-import-state.json`
  (앱 데이터 폴더, 설치 폴더 아님). `legacy_import {asked, answer: imported|declined|nothing_found, at}`,
  `legacy_removal {asked, answer: removed|declined|failed|not_installed, at}`. 처음 확인 때 데이터가
  없으면 `nothing_found` 로 기록하고 다시 묻지 않는다. 가져오기 질문은 답(가져오기/가져오지 않기,
  Esc·닫기 = 가져오지 않기)이 기록될 때까지만 나온다. 기록 파일이 깨졌으면 새로 시작한다(한 번 더 묻는다).
- **제거**: 가져오기 성공 뒤, 구 버전 패키지가 아직 설치돼 있을 때만 1회 제안한다. 현재 사용자·관리자
  권한 없이 `powershell.exe -NoProfile -NonInteractive -Command`(`%SystemRoot%` 절대 경로,
  `CREATE_NO_WINDOW`)로 `Get-AppxPackage -Name AnimatronicsControlCenter` 중 게시자 `CN=Development`
  인 것만 `Remove-AppxPackage` 한다. 패키지를 지우면 구 버전 LocalState(설정)도 지워진다고 대화상자에
  적는다. 실패하면 오류를 보여 주고 같은 대화상자에서 다시 시도할 수 있으며, `failed` 가 기록돼 다음
  시작 때는 묻지 않는다. 제안 시점에 이미 없으면 `not_installed` 로 기록한다.

### R5. 시리얼 모니터 성능 — **높음 / 높음**

- 10,000행 × 3리스트 + 패킷 디코딩. IPC 직렬화 비용이 추가된다.
- 완화: Rust 쪽에서 75ms/500건 배칭 후 emit, 프런트 `@tanstack/react-virtual`,
  링버퍼 자체를 Rust 에 두고 프런트는 "보이는 창" 만 조회하는 방식도 검토.

### R6. 운영시간 체크섬 비대칭 — **중간 / 높음**

- `BuildScheduleFromServerDays` 는 timezone/modifiedAt 을 `null` 로 두고 체크섬을 계산하고,
  `FromStoreDetail` 은 실제 값을 넣어 계산한다 → **두 체크섬이 다르다**.
  장치 검증은 전자를 쓴다. 이 비대칭을 "버그로 오인해 고치면" 장치 검증이 깨진다.
- 완화: 현행 동작을 고정하는 테스트를 먼저 작성한 뒤 이식. 문서에 근거 명시(완료).

### R7. 아이콘 / 폰트 글리프 재매핑 — **중간 / 확실**

- Segoe Fluent Icons 글리프가 소스에 **비가시 문자 리터럴**로 들어있다
  (`ReleaseNotesCatalog.cs:17-33`, `SlideToUnlockControl.xaml.cs:60,70`,
  `OperatingHoursSyncViewModel.cs:152`, 각 XAML 의 `Glyph="&#xExxx;"`).
- 완화: 코드포인트를 추출해 `lucide-react` 이름으로 매핑 표를 만든다(한 번 작업).
  `&#xExxx;` 형태는 코드포인트가 보이므로 기계 변환 가능하나, 리터럴 문자는 수동 확인 필요.

### R8. 한국어 하드코딩 문자열 — **중간 / 확실**

- resw 는 129키뿐이고, 운영시간·백엔드·릴레이 화면은 문자열이 코드/XAML 에 직접 박혀 있다.
  일부는 **로직에도 쓰인다**(`SerialMonitorViewModel` 필터 비교 `"전체"`, `"↑ 송신"`).
- 완화: 이식 시 열거형 + i18n 키로 분리. 화면별 문자열 추출 작업을 Phase 9 각 항목에 포함.

### R9. 멀티 윈도우 상태 공유 — **중간 / 중간**

- 시리얼 모니터 창과 릴리즈 노트 창은 별도 webview → Zustand store 비공유.
- 완화: **초기에는 단일 창 라우트로 통합**하고, 별도 창 요구가 확인되면
  Rust 를 진실의 출처로 두고 두 창에 emit 하는 방식으로 확장한다.

### R10. Mica / 커스텀 타이틀바 재현도 — **낮음 / 높음**

- Win10 에서 Mica 미지원. 타이틀바 드래그·더블클릭 최대화·시스템 메뉴를 직접 구현해야 한다.
- 완화: `data-tauri-drag-region` + 명시적 창 컨트롤 버튼. Mica 실패 시 불투명 배경 폴백.

### R11. 3단 캐스케이드 / 위저드 부분 실패 — **낮음 / 중간**

- 백엔드 설정의 Country→Store→PC 캐스케이드와 등록 위저드는 재진입 억제 플래그로
  중복 fetch 를 막고 있고, 위저드는 단계별로 실제 서버 쓰기를 하며 롤백이 없다.
- 완화: 명시적 상태 머신으로 재설계. 부분 생성 동작은 **현행 그대로 유지**하되 문서화.

### R12. 테스트 커버리지 손실 — **중간 / 높음**

- XAML 구조 검증 테스트(9개 파일)는 이식 불가. ViewModel 테스트도 store 로 재작성 필요.
- 완화: 프로토콜/백엔드/운영시간/가상장치 테스트는 1:1 이식(최우선).
  나머지는 React Testing Library 로 "사용자가 보는 것" 기준으로 재작성.

---

## 6. 의존성 매핑 (NuGet / .NET → Rust / TS)

### 6.1 NuGet 패키지

| NuGet (현행) | Rust | TypeScript |
|---|---|---|
| `Microsoft.WindowsAppSDK` 1.6.240829007 | `tauri` 2, `tauri-build` | `@tauri-apps/api` |
| `Microsoft.Windows.SDK.BuildTools` 10.0.22621.756 | — (필요시 `windows` 크레이트) | — |
| `CommunityToolkit.Mvvm` 8.2.2 | — | `zustand`, React hooks |
| `CommunityToolkit.WinUI.Controls.SettingsControls` 8.0.240109 | — | `shadcn/ui` (Card, Accordion, Collapsible) |
| `Microsoft.Extensions.DependencyInjection` 8.0.0 | `tauri::Manager::manage` + `AppState` | 모듈 싱글턴 / store 조합 |
| `System.IO.Ports` 8.0.0 | `serialport` (또는 `tokio-serial`) | — |
| `MSTest.TestFramework` / `MSTest.TestAdapter` 3.6.2 | `cargo test` (+ `rstest`, `insta`) | `vitest`, `@testing-library/react` |
| `Microsoft.NET.Test.Sdk` 17.11.1 | — | — |

### 6.2 .NET BCL / WinRT API

| .NET / WinRT | Rust | TypeScript |
|---|---|---|
| `System.Net.Http.HttpClient` | `reqwest` (rustls) | — |
| SSE 수동 파싱 (`StreamReader`) | `reqwest-eventsource` / `eventsource-client` | — |
| `System.Text.Json` | `serde`, `serde_json` | 내장 JSON |
| `System.Net.Sockets.UdpClient` | `tokio::net::UdpSocket` | — |
| `TimeZoneInfo` (IANA ID) | `chrono-tz` | `Intl.DateTimeFormat` / `date-fns-tz` |
| `DateTimeOffset` | `chrono::DateTime<Utc>` / `time` | `Date` / `Temporal`(폴리필) |
| `System.Threading.Timer`, `PeriodicTimer` | `tokio::time::{interval, sleep}` | `setInterval` |
| `CancellationToken` | `tokio_util::sync::CancellationToken` | `AbortController` |
| `SemaphoreSlim` (장치 게이트) | `tokio::sync::Mutex` + `DashMap` | — |
| `TaskCompletionSource` | `tokio::sync::oneshot` | `Promise` |
| `ConcurrentDictionary` | `DashMap` / `Mutex<HashMap>` | `Map` |
| `ObservableCollection<T>` | — | Zustand 배열 + `immer` |
| `INotifyPropertyChanged` | — | Zustand subscribe |
| `IValueConverter` (17종) | — | `lib/*.ts` 순수 함수 |
| `System.Buffers.Binary.BinaryPrimitives` | `u32::from_be_bytes` 등 / `byteorder` | `DataView` |
| `Windows.Security.Credentials.PasswordVault` | `keyring` | — |
| `Windows.Storage.ApplicationData` | `tauri::Manager::path()` / `dirs` | `@tauri-apps/api/path` |
| `Windows.Storage.Pickers.FileSavePicker` | — | `tauri-plugin-dialog` `save()` |
| `Windows.Storage.FileIO` | `std::fs` / `tokio::fs` | `tauri-plugin-fs` |
| `Windows.ApplicationModel.DataTransfer.Clipboard` | — | `tauri-plugin-clipboard-manager` |
| `System.Diagnostics.Process.Start` | — | `tauri-plugin-opener` (`openPath`, `revealItemInDir`) |
| `Microsoft.Windows.AppLifecycle.AppInstance.Restart` | `tauri-plugin-process` | `relaunch()` |
| `Windows.ApplicationModel.Package.Current.Id.Version` | `app.package_info().version` | `getVersion()` |
| `Microsoft.Win32.Registry` | `serialport::available_ports()` USB 메타데이터 (또는 `winreg`) | — |
| `Microsoft.Windows.ApplicationModel.Resources.ResourceManager` + `.resw` | — | `i18next` + `react-i18next` |
| `Windows.Globalization.ApplicationLanguages` | — | `i18n.changeLanguage()` |
| `Windows.Globalization.NumberFormatting.DecimalFormatter` | — | `Intl.NumberFormat` + 정규화 유틸 |
| `Microsoft.UI.Dispatching.DispatcherQueue` | `AppHandle::emit` | — (JS 단일 스레드) |
| `WinRT.Interop.WindowNative` / `Microsoft.UI.Win32Interop` | — | 불필요 |
| `Microsoft.UI.Windowing.AppWindow` / `AppWindowTitleBar` | — | `@tauri-apps/api/window` + CSS |
| `Microsoft.UI.Xaml.Media.MicaBackdrop` | `window-vibrancy` (선택) | `tauri.conf.json` `windowEffects` |
| `Microsoft.UI.Xaml.Media.Animation.Storyboard` | — | CSS keyframes / `framer-motion` |
| `Microsoft.UI.Xaml.Navigation.Frame` | — | `react-router` |
| (없음 — 로깅 미구현) | `tracing`, `tracing-subscriber`, `tracing-appender` | `tauri-plugin-log` (선택) |
| (없음 — 업데이터 미구현) | `tauri-plugin-updater` | `@tauri-apps/plugin-updater` |
| (없음) | `thiserror` (도메인 에러) | 에러 매퍼 |
| (없음) | `ts-rs` / `tauri-specta` (타입 생성) | 생성된 `bindings.ts` |

### 6.3 프런트엔드 신규 의존성 (제안)

| 패키지 | 용도 | 대체 대상 |
|---|---|---|
| `react`, `react-dom` | UI | WinUI 3 |
| `typescript`, `vite` | 빌드 | MSBuild + XAML 컴파일러 |
| `tailwindcss` | 스타일 | XAML `ThemeDictionaries` + 인라인 브러시 ~60개 |
| `shadcn/ui` (+ `radix-ui`, `class-variance-authority`, `tailwind-merge`) | 컴포넌트 | WinUI 컨트롤 + CommunityToolkit |
| `zustand` (+ `immer`) | 상태 | ViewModel 12개 |
| `react-router` | 라우팅 | `NavigationView` + `Frame` |
| `@tanstack/react-virtual` | 가상화 | `ItemsRepeater`/`ListView` 가상화 |
| `react-i18next`, `i18next` | 지역화 | `.resw` + `ResourceManager` |
| `lucide-react` | 아이콘 | Segoe Fluent Icons |
| `zod` (+ `react-hook-form`) | 폼 검증 | `CanExecute` / `CanGoNext` 검증 로직 |
| `vitest`, `@testing-library/react` | 테스트 | MSTest ViewModel/XAML 테스트 |
| `@tauri-apps/plugin-{dialog,fs,clipboard-manager,opener,process,updater}` | 네이티브 기능 | WinRT API |

---

## 7. Phase 4 스캐폴드 — 권장 실행 단계

Phase 1–3 은 문서 작업이므로 코드 변경이 없다. 아래가 **다음에 할 일**이다.
각 단계마다 검증을 통과한 뒤 커밋한다. 브랜치 전략은 `AGENTS.md` §5 를 따른다.

### 준비

```bash
# AGENTS.md §5: 기능 작업은 develop 에서 분기
git checkout -b develop            # develop 이 없으면 생성
git checkout -b feature/tauri-scaffold
```

### 단계

**4-1. 현행 코드를 `legacy-winui/` 로 이동**

```bash
mkdir -p legacy-winui
git mv AnimatronicsControlCenter legacy-winui/AnimatronicsControlCenter
git mv Verification            legacy-winui/Verification
```

- `legacy-winui/README.md` 작성: "참조 전용. 기능 변경 금지. 마이그레이션 완료 시 동결."
- 루트 `README.md` 작성: `legacy-winui/` 와 `app/` 의 관계, 빌드 방법.
- **verify**: `dotnet build legacy-winui/AnimatronicsControlCenter/AnimatronicsControlCenter.sln`
  및 `dotnet test .../AnimatronicsControlCenter.Tests` 가 이동 전과 동일하게 성공
  (332 테스트 통과).

**4-2. Tauri 2 프로젝트 생성**

```bash
pnpm create tauri-app@latest app --template react-ts --manager pnpm
cd app && pnpm install
```

- `tauri.conf.json`: `productName = "Animatronics Control Center"`,
  `identifier = "com.<org>.animatronics-control-center"`,
  `version` 을 `1.1.17.1` 로 맞춰 시작(현행 버전 승계),
  `app.windows[0]`: `decorations: false`, `width/height`(현행 MainWindow 기본값 확인 후),
  `windowEffects: { effects: ["mica"] }`.
- **verify**: `pnpm tauri dev` 로 빈 창이 뜨고, `pnpm tauri build` 가 NSIS 산출물을 만든다.

**4-3. 프런트 툴체인 고정**

```bash
pnpm add zustand immer react-router @tanstack/react-virtual \
         i18next react-i18next lucide-react zod react-hook-form
pnpm add -D tailwindcss @tailwindcss/vite vitest @testing-library/react \
            @testing-library/jest-dom jsdom eslint prettier
pnpm dlx shadcn@latest init
pnpm dlx shadcn@latest add button card dialog tabs accordion collapsible \
         alert input switch slider progress select popover dropdown-menu \
         context-menu tooltip label separator
```

- `src/` 디렉터리를 [architecture.md §1.2](./architecture.md) 구조로 생성(빈 파일 + `index.ts`).
- `app.css` 에 Light/Dark CSS 변수 토큰 정의 — 현행 `ThemeDictionaries` 5개 파일의
  브러시를 여기로 모은다.
- `src/i18n/{ko-KR,en-US}.json`: `Strings/*/Resources.resw` 129키를 변환하는 1회 스크립트 작성
  (`scripts/resw-to-json.mjs`).
- **verify**: `pnpm typecheck && pnpm lint && pnpm vitest run` 통과 (테스트 0개라도 실행 성공).

**4-4. Rust 워크스페이스 + 크레이트 골격**

```toml
# app/src-tauri/Cargo.toml
[workspace]
members = [".", "crates/acc-protocol", "crates/acc-link", "crates/acc-xbee",
           "crates/acc-backend", "crates/acc-core"]
```

```bash
cd app/src-tauri
cargo new --lib crates/acc-protocol
cargo new --lib crates/acc-link
cargo new --lib crates/acc-xbee
cargo new --lib crates/acc-backend
cargo new --lib crates/acc-core
cargo add tauri-plugin-dialog tauri-plugin-fs tauri-plugin-clipboard-manager \
          tauri-plugin-opener tauri-plugin-process tauri-plugin-updater \
          tokio serde serde_json thiserror tracing tracing-subscriber tracing-appender
cargo add --package acc-xbee serialport
cargo add --package acc-backend reqwest --features rustls-tls,stream,json
cargo add --package acc-core keyring chrono chrono-tz
```

- `src/state.rs`: 빈 `AppState` + `.manage()` 등록.
- `src/commands/mod.rs`: 헬스체크용 커맨드 1개(`app_version`)만 두고
  프런트 `src/ipc/app.ts` 에서 호출 → 양방향 경계가 동작함을 확인.
- `src/events.rs`: [architecture.md §3.3](./architecture.md) 의 이벤트 이름 상수만 선언.
- **verify**: `cargo clippy --all-targets -- -D warnings` 와 `cargo test` 통과,
  프런트에서 `app_version` 호출 결과가 화면에 표시된다.

**4-5. 타입 생성 파이프라인**

- `ts-rs`(또는 `tauri-specta`)를 붙이고, `AppError` + 샘플 DTO 1개로
  `src/ipc/bindings.ts` 자동 생성이 도는지 확인.
- **verify**: Rust 타입을 수정하면 재생성된 `bindings.ts` 가 바뀌고 `pnpm typecheck` 가 이를 반영.

**4-6. CI 스켈레톤**

- 워크플로 2개: `legacy.yml`(Windows runner, `dotnet build` + `dotnet test`),
  `app.yml`(`pnpm lint/typecheck/vitest` + `cargo fmt --check`/`clippy`/`test`).
- **verify**: 두 워크플로가 모두 green.

**4-7. 문서 갱신**

- `docs/migration-status.md` 의 "스캐폴드" 관련 행을 `DONE` 으로, Phase 5 대상 행을
  `IMPLEMENTING` 으로 전환.
- 실제로 결정된 버전(React/Tauri/Tailwind 등)을 `docs/architecture.md` 에 반영.
- **verify**: 문서의 경로·버전이 실제 `app/package.json` / `Cargo.toml` 과 일치.

### Phase 4 완료 정의 (Definition of Done)

1. `legacy-winui/` 에서 기존 솔루션이 빌드되고 테스트 332개가 통과한다.
2. `app/` 에서 `pnpm tauri dev` 가 뜨고, 프런트 → Rust 커맨드 → 프런트 왕복이 동작한다.
3. `pnpm tauri build` 가 서명 없이도 NSIS 설치 파일을 만든다.
4. CI 가 두 트리 모두 검사한다.
5. **`.cs` / `.xaml` 파일 내용은 한 줄도 바뀌지 않았다** (경로 이동만 발생).
6. `docs/migration-status.md` 가 갱신되어 있다.
