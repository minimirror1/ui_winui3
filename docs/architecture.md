# Architecture — 현행 WinUI 3 구조와 Tauri 2 목표 구조

이 문서는 `/workspace/ui_winui3` 저장소의 **현재 WinUI 3 구현**을 근거 기반으로 기술하고, 각 항목을
**Tauri 2 + React + TypeScript + Rust** 로 옮길 때의 목표 구조를 함께 적는다.
모든 "현행" 서술에는 실제 파일 경로를 붙였다. 경로가 없는 서술은 목표 구조(제안)다.

관련 문서: [migration-plan.md](./migration-plan.md) · [migration-status.md](./migration-status.md) ·
[xaml-inventory.md](./xaml-inventory.md) · [feature-inventory.md](./feature-inventory.md)

---

## 0. 저장소 / 프로젝트 구조 (현행)

```
/workspace/ui_winui3
├── AGENTS.md                        # 코딩 가이드라인
├── SYSTEM_OVERVIEW.md               # 장치 모델·화면·가상장치 개요 (한국어)
├── 배포 게시 하기.png                # MSIX 수동 배포 절차 스크린샷
├── docs/                            # 기존 설계·계획·프로토콜 문서
│   ├── api/undocumented-backend-apis.md
│   ├── backend-rest-smoke-test.md
│   ├── plans/ (10개)
│   ├── protocols/binary-protocol-spec.md, motor-position-protocol.md, binary-protocol-migration-report.md
│   └── superpowers/plans, superpowers/specs
├── AnimatronicsControlCenter/
│   ├── AnimatronicsControlCenter.sln                 # 프로젝트 2개만 포함
│   ├── AnimatronicsControlCenter/                    # 메인 WinUI 3 앱
│   │   ├── AnimatronicsControlCenter.csproj
│   │   ├── App.xaml / App.xaml.cs                    # DI 컨테이너 + 앱 시작 시퀀스
│   │   ├── Program.cs                                # DISABLE_XAML_GENERATED_MAIN 커스텀 진입점
│   │   ├── MainWindow.xaml / .xaml.cs                # NavigationView 셸 + 트래픽 인디케이터
│   │   ├── Package.appxmanifest                      # MSIX ID/버전 (1.1.17.1)
│   │   ├── app.manifest                              # PerMonitorV2 DPI
│   │   ├── AnimatronicsControlCenter.cer             # 사이드로드용 자체 서명 인증서
│   │   ├── Assets/ (로고 5개)
│   │   ├── Properties/launchSettings.json            # MsixPackage 프로필 하나
│   │   ├── Properties/PublishProfiles/FolderProfile.pubxml
│   │   ├── Strings/en-US/Resources.resw              # 129 키
│   │   ├── Strings/ko-KR/Resources.resw              # 129 키
│   │   ├── Core/                                     # 플랫폼 비의존 로직 (테스트 대상)
│   │   │   ├── Backend/    (4)  DTO·매퍼·스냅샷·비교
│   │   │   ├── Interfaces/ (19) 서비스 계약
│   │   │   ├── Link/       (5)  Fragment 프로토콜 + CRC16 + 세션
│   │   │   ├── Models/     (9)  Device, MotorState, FileSystemItem …
│   │   │   ├── Motors/     (2)  MotorStatePatch, MotorStateMerger
│   │   │   ├── OperatingHours/ (1) OperatingHoursSchedule
│   │   │   ├── Protocol/   (12) 바이너리 직렬화·역직렬화·디코더·펌웨어 검증
│   │   │   ├── SerialNdjson/ (1) NdjsonLineFramer (현재 미사용)
│   │   │   ├── Transport/  (5)  XBee API 프레임 + SerialPortWrapper
│   │   │   └── Utilities/  (10) SNTP, 트래픽 상태, 릴리즈 노트 카탈로그 …
│   │   ├── Infrastructure/ (21) 서비스 구현 (직렬/백엔드/설정/시간/운영시간/가상장치)
│   │   └── UI/
│   │       ├── Views/      (14 xaml + 14 code-behind)
│   │       ├── ViewModels/ (12)
│   │       ├── Controls/   (SlideToUnlockControl)
│   │       ├── Converters/ (2 파일, IValueConverter 17종)
│   │       └── Helpers/    (5)  테마·버전·로컬라이즈·창 호스트
│   └── AnimatronicsControlCenter.Tests/               # MSTest, 58 파일 / 332 TestMethod
│       └── AnimatronicsControlCenter.Tests.csproj     # <Compile Include> 로 소스 링크
└── Verification/                                      # 콘솔 검증 도구 (sln 미포함)
    ├── Verification.csproj, Program.cs
    ├── VirtualDeviceManager.cs, FileSystemItem.cs      # 앱 소스의 복제본 (drift 위험)
```

### 사용 언어 / 빌드 대상

| 항목 | 값 | 근거 |
|---|---|---|
| 주 언어 | C# (nullable enable, `AllowUnsafeBlocks`) | `AnimatronicsControlCenter.csproj` |
| UI 마크업 | XAML (WinUI 3) — 17개 `.xaml` / 4,140줄 | `UI/Views/*.xaml`, `MainWindow.xaml`, `App.xaml`, `UI/Controls/*.xaml` |
| 리소스 | `.resw` (XML) ko-KR / en-US | `Strings/*/Resources.resw` |
| 문서 | Markdown | `docs/**` |
| TFM | `net8.0-windows10.0.19041.0`, min 10.0.17763.0 | `AnimatronicsControlCenter.csproj` |
| 플랫폼 | x86 / x64 / ARM64 (`win-x86;win-x64;win-arm64`) | 동일 |
| 테스트 TFM | `net8.0` (Windows 비의존) | `AnimatronicsControlCenter.Tests.csproj` |
| 코드 규모 | 메인 앱 C# 16,246줄 (UI+Infrastructure 9,711 / Core 5,983 / 루트 552), XAML 4,140줄. 별도로 `Verification/` 402줄 | `wc -l` |

> `net8.0-windows…` TFM 은 컴파일러가 `WINDOWS` 심볼을 정의한다. 그래서
> `Infrastructure/SettingsService.cs:98`, `Infrastructure/BackendApiKeyStore.cs:2`,
> `Infrastructure/BackendSettingsPathProvider.cs:16` 의 `#if WINDOWS` 블록은 앱에서는 켜지고,
> `net8.0` 로 빌드되는 테스트 프로젝트에서는 꺼진다. 즉 **테스트는 비-Windows 폴백 경로만 검증**한다.
> 이 구조 덕분에 Core/Infrastructure 다수가 이미 플랫폼 비의존이며, Rust 포팅 시 참조 구현으로 쓸 수 있다.

### WinUI 3 / Windows App SDK 사용 지점

| 기능 | 사용처 |
|---|---|
| `Microsoft.WindowsAppSDK` 1.6.240829007 | `AnimatronicsControlCenter.csproj` |
| 커스텀 `Main` (`DISABLE_XAML_GENERATED_MAIN`) | `Program.cs:11-20` — `Application.Start` + `DispatcherQueueSynchronizationContext` |
| `Application` / `OnLaunched` | `App.xaml.cs:27-63` |
| `NavigationView` + `Frame` 내비게이션 | `MainWindow.xaml:57-271`, `MainWindow.xaml.cs:165-239` |
| `ExtendsContentIntoTitleBar` + `SetTitleBar` | `MainWindow.xaml.cs:64-65`, `UI/Views/ReleaseNotesWindow.xaml.cs:28-29` |
| `MicaBackdrop` | `MainWindow.xaml.cs:63`, `SerialMonitorWindow.xaml.cs:20`, `ReleaseNotesWindow.xaml.cs:25` |
| `AppWindow` / `AppWindowTitleBar` 색상·리사이즈 | `SerialMonitorWindow.xaml.cs:37-59`, `ReleaseNotesWindow.xaml.cs:48-76` |
| `DispatcherQueue` / `DispatcherQueueTimer` | `MainWindow.xaml.cs:39-40`, `DeviceDetailViewModel.cs:799-808`, `DashboardViewModel.cs:74-77`, `SerialMonitorViewModel.cs:174-177`, `SettingsViewModel.cs:208-211`, `OperatingHoursSyncPage.xaml.cs:40-54` |
| `x:Bind` 함수 바인딩 (컨버터 대신 코드비하인드 메서드) | `DashboardPage.xaml:276`, `SerialMonitorPage.xaml:326`, `BackendSettingsPage.xaml:40`, `ReleaseNotesWindow.xaml:71` |
| `ThemeDictionaries` (Light/Dark 브러시) | `MainWindow.xaml:12-19`, `DashboardPage.xaml:13-32`, `DeviceDetailPage.xaml:14-39`, `OperatingHoursSyncPage.xaml:13-42`, `UI/Controls/SlideToUnlockControl.xaml` |
| `CommunityToolkit.WinUI.Controls.SettingsControls` (`SettingsCard`/`SettingsExpander`) | `UI/Views/SettingsPage.xaml:7,35-291` |
| `Microsoft.Windows.ApplicationModel.Resources.ResourceManager` | `Infrastructure/LocalizationService.cs:4,19-22` |
| `Microsoft.Windows.AppLifecycle.AppInstance.Restart` | `UI/Views/SettingsPage.xaml.cs:142` |
| `Windows.ApplicationModel.Package.Current.Id.Version` | `UI/Helpers/AppVersionProvider.cs:23` |
| `runFullTrust` 제한 기능 | `Package.appxmanifest:46-48` |

---

## 1. Frontend 아키텍처

### 1.1 현행 (WinUI 3 / MVVM)

- **패턴**: MVVM. `CommunityToolkit.Mvvm` 8.2.2 의 `ObservableObject`, `[ObservableProperty]`,
  `[RelayCommand]`, `[NotifyPropertyChangedFor]`, `[NotifyCanExecuteChangedFor]` 를 사용한다.
  예외: `UI/ViewModels/ServerMonitorViewModel.cs` 는 `INotifyPropertyChanged` 를 직접 구현한다.
- **셸**: `MainWindow.xaml` 이 `NavigationView(PaneDisplayMode=LeftCompact)` + `Frame x:Name="ContentFrame"` 을 갖는다.
  좌측 메뉴 항목은 Dashboard 하나뿐이고, 나머지 페이지는 `PaneFooter` 의 아이콘 버튼이
  `ContentFrame.Navigate(...)` 로 직접 이동시킨다 (`MainWindow.xaml.cs:220-239`).
- **뷰 ↔ VM 결합**: 코드비하인드 생성자에서 `App.Current.Services.GetRequiredService<TViewModel>()`
  로 끌어온다 (예: `DashboardPage.xaml.cs:18`, `DeviceDetailPage.xaml.cs:21`,
  `SettingsPage.xaml.cs:24`, `SerialMonitorPage.xaml.cs:19`, `ServerMonitorPage.xaml.cs:19`,
  `OperatingHoursSyncPage.xaml.cs:18`, `BackendSettingsPage.xaml.cs:20`, `ScanDialog.xaml.cs:14`).
  → **서비스 로케이터 패턴**이며 DI 컨테이너가 전역 싱글턴(`App.Current`)에 의존한다.
- **VM → View 통신**: 이벤트로 역방향 신호를 보낸다.
  - `SettingsViewModel.ThemeRestartRequested` → `SettingsPage.xaml.cs:101`
  - `OperatingHoursSyncViewModel.CompareRequested` / `CountdownStartRequested` → `OperatingHoursSyncPage.xaml.cs:21-22`
  - `ScanDialogViewModel.RequestClose`, `BackendRegistrationViewModel.RequestClose`
  - `DeviceDetailViewModel.IsVerificationDialogOpen` 프로퍼티 변경 감시 → `DeviceDetailPage.xaml.cs:44-57`
- **VM 에 남은 UI 의존**: `DeviceDetailViewModel`, `DashboardViewModel`, `SettingsViewModel`,
  `SerialMonitorViewModel` 이 `Microsoft.UI.Dispatching.DispatcherQueue` 를 직접 참조한다.
  `DashboardViewModel.ScanAsync` 는 VM 안에서 `new ScanDialog()` 를 만들고
  `App.Current.m_window.Content.XamlRoot` 를 읽는다 (`DashboardViewModel.cs:100-106`).
  `SerialMonitorViewModel.SaveToFileAsync(nint windowHandle)` 는 HWND 를 인자로 받는다.
- **값 변환**: `UI/Converters/ConnectionConverters.cs` 에 `IValueConverter` 16종,
  `UI/Converters/SerialDirectionToBrushConverter.cs` 에 1종. 전부 단순 매핑 함수다.
- **가상화**: `ItemsRepeater` + `StackLayout` (SerialMonitorPage), `GridView`+`ItemsWrapGrid`
  (DeviceDetailPage 모터), `ListView` (패킷/서버 트래픽), `TreeView` (장치 파일 트리).

### 1.2 목표 (React + TypeScript)

```
app/                                  # Tauri 2 프로젝트 루트 (Phase 4에서 생성)
├── src/
│   ├── main.tsx                      # React 진입점
│   ├── App.tsx                        # 라우터 + 전역 Provider
│   ├── shell/
│   │   ├── AppShell.tsx               # NavigationView 대체: 사이드바 + <Outlet/>
│   │   ├── TitleBar.tsx               # decorations:false 커스텀 타이틀바 + 버전 배지
│   │   └── RailIndicators.tsx          # Serial / Server 트래픽 인디케이터 + 연결 Flyout
│   ├── routes/                        # 화면 1개 = 폴더 1개
│   │   ├── dashboard/, device-detail/, settings/, backend-settings/,
│   │   ├── server-monitor/, operating-hours/, serial-monitor/, release-notes/
│   ├── features/                      # 화면 간 공유 도메인 슬라이스
│   │   ├── devices/, serial/, backend/, operating-hours/, settings/, time-sync/
│   ├── stores/                        # Zustand (§4)
│   ├── ipc/                           # Rust command/event 래퍼 (유일한 invoke 지점)
│   ├── components/ui/                 # shadcn/ui 생성물
│   ├── lib/                           # format/parse 유틸 (IValueConverter 대체)
│   └── i18n/                          # ko-KR.json, en-US.json (resw 129키 이관)
├── src-tauri/                         # §2
├── index.html, vite.config.ts, tailwind.config.ts, tsconfig.json
└── package.json
```

원칙:

1. **IPC 경계를 하나로 묶는다.** 컴포넌트는 `invoke` 를 직접 호출하지 않고 `src/ipc/*.ts`
   의 타입 지정 함수만 쓴다. Rust 커맨드 시그니처 변경이 한 파일에서 끝난다.
2. **컨버터 → 순수 함수.** `IValueConverter` 17종은 `lib/format.ts` / `lib/status.ts` 의
   순수 함수 + Tailwind 클래스 매핑으로 대체한다. 브러시 상수는 CSS 변수로 옮긴다.
3. **ThemeDictionaries → CSS 변수 + `dark:` 변이.** 현행 XAML 에는 Light/Dark 브러시가
   5개 파일에 흩어져 있다. `app.css` 의 `:root` / `.dark` 토큰 한 곳으로 모은다.
4. **대용량 리스트는 반드시 가상화.** 시리얼 모니터는 항목 상한이 10,000개
   (`SerialMonitorViewModel.cs:59`)이고 75ms 마다 최대 500건씩 flush 된다
   (`SerialMonitorViewModel.cs:175,280`). `@tanstack/react-virtual` 로 처리한다.
5. **VM 의 `DispatcherQueue` 마샬링 코드는 이관하지 않는다.** Rust → 프런트 이벤트가
   이미 JS 단일 스레드로 도착하므로 대응 코드가 불필요하다. 대신 이벤트 폭주 제어를
   프런트 쪽 배칭(`requestAnimationFrame` / 75ms 타이머)으로 남긴다.

### 1.3 UI 컨트롤 대응표

| WinUI 3 | React / shadcn 대체 |
|---|---|
| `NavigationView` (LeftCompact) + `PaneFooter` | 커스텀 사이드바(Tailwind) + `Tooltip` + `Popover` |
| `Frame` / `Navigate(typeof(Page), param)` | `react-router` `<Routes>` + route param / `location.state` |
| `Pivot` / `PivotItem` | shadcn `Tabs` |
| `ContentDialog` | shadcn `Dialog` / `AlertDialog` |
| `Flyout`, `MenuFlyout`, `ContextFlyout` | shadcn `Popover`, `DropdownMenu`, `ContextMenu` |
| `CommandBar` / `AppBarButton` | Tailwind 툴바 + `Button` |
| `SettingsCard` / `SettingsExpander` | `Card` + `Accordion` / `Collapsible` |
| `Expander` | shadcn `Collapsible` |
| `InfoBar` | shadcn `Alert` (+ `AlertTitle`/`AlertDescription`) |
| `NumberBox` (`DecimalFormatter`, `IncrementNumberRounder`) | `Input type=number` + 스피너 + 소수 1자리 정규화 유틸 |
| `TimePicker` (`ClockIdentifier=12HourClock`) | shadcn 조합 시간 입력 (HH:mm) |
| `ToggleSwitch` | shadcn `Switch` |
| `Slider` (+ `PointerCaptureLost` 로 커밋) | shadcn `Slider` (`onValueCommit` 사용) |
| `TreeView` / `TreeViewItem` | `react-arborist` 또는 자체 재귀 트리 |
| `ItemsRepeater` / `GridView` / `ListView` | `@tanstack/react-virtual` + CSS Grid |
| `ProgressBar` / `ProgressRing` | shadcn `Progress` / 스피너 |
| `PasswordBox` (`PasswordRevealMode=Peek`) | `Input type=password` + 표시 토글 |
| `FontIcon` (Segoe Fluent Icons 글리프) | `lucide-react` 아이콘으로 **1:1 재매핑 필요** (§8 리스크) |
| `Storyboard`/`DoubleAnimation` (슬라이드 셔머) | CSS keyframes / `framer-motion` |
| `MicaBackdrop` | `tauri.conf.json` `windowEffects: ["mica"]` (미지원 시 불투명 폴백) |

---

## 2. Backend(Rust) 아키텍처

### 2.1 현행 "백엔드" = C# Infrastructure 계층

`Infrastructure/` 21개 파일이 하드웨어·네트워크·저장소를 담당한다. UI 스레드와
`DispatcherQueue` 를 통해 느슨하게 연결되어 있고, 계약은 `Core/Interfaces/` 19개
인터페이스로 고정되어 있다. 이 인터페이스 집합이 **Tauri 커맨드 표면의 청사진**이다.

### 2.2 목표 (Rust 크레이트 구성)

```
app/src-tauri/
├── Cargo.toml                       # workspace root
├── tauri.conf.json
├── build.rs
├── src/
│   ├── main.rs                      # tauri::Builder, plugin 등록, AppState.manage()
│   ├── state.rs                     # AppState { settings, serial, backend, time, ops }
│   ├── commands/                    # #[tauri::command] 전용 — 얇게 유지
│   │   ├── mod.rs
│   │   ├── serial.rs                # connect/disconnect/list_ports/scan/ping
│   │   ├── device.rs                # motion/move/power/error_clear/files/verify
│   │   ├── backend.rs               # stores/pcs/objects/logs
│   │   ├── operating_hours.rs       # load/save/send/compare
│   │   ├── settings.rs              # get/set/save/open_file/open_folder
│   │   └── diagnostics.rs           # traffic snapshot/clear/export
│   └── events.rs                    # emit 되는 이벤트 이름 상수 + 페이로드 타입
└── crates/
    ├── acc-protocol/                # 순수 로직: 바이너리 직렬화/역직렬화/디코더/운영시간/모터
    ├── acc-link/                    # Fragment 프로토콜 + CRC16 + 세션 관리
    ├── acc-xbee/                    # XBee API 프레임 빌더/파서 + serialport I/O
    ├── acc-backend/                 # reqwest REST + SSE 클라이언트 + DTO
    └── acc-core/                    # 설정, 시간 동기화(SNTP), 트래픽 탭, 가상 장치
```

**핵심 설계 결정**

1. **`acc-protocol` / `acc-link` 는 I/O 를 전혀 갖지 않는다.** 현행
   `Core/Protocol/*`, `Core/Link/{Crc16,FragmentProtocol}.cs` 와 같은 순수 함수 계층이며,
   MSTest 332개 중 프로토콜 관련 테스트를 `cargo test` 로 1:1 이식할 수 있다.
2. **장치별 직렬화 게이트를 유지한다.** 현행 `Infrastructure/DeviceCommandGate.cs` 는
   `ConcurrentDictionary<int, SemaphoreSlim>` 으로 **장치 ID 단위 상호배제**를 건다.
   Rust 에서는 `DashMap<u8, Arc<tokio::sync::Mutex<()>>>` 로 같은 의미를 지킨다.
   이 게이트가 없으면 RF 충돌과 응답 오배달이 발생한다.
3. **응답 상관(correlation) 키를 그대로 쓴다.** 현행 키는 `"{srcId}:{cmd}"` 문자열이고,
   `Pong(0x02)` 은 `Ping(0x01)` 키로 되돌려 매칭한다
   (`Infrastructure/SerialService.cs:147,284-285`). Rust 에서는
   `HashMap<(u8, u8), oneshot::Sender<Vec<u8>>>` 로 타입화한다.
4. **슬라이딩 타임아웃을 유지한다.** `SerialService` 는 `ResponseTimeoutSeconds`
   타임아웃을 걸고, `XBeeService.OnFragmentActivity` 가 뜰 때마다 `CancelAfter` 로
   타임아웃을 연장한다 (`SerialService.cs:163-193`). 큰 파일 전송이 조각 단위로
   진행되는 동안 타임아웃되지 않게 하는 장치다. Rust 에서는
   `tokio::time::Sleep` 을 `reset()` 하는 select 루프로 구현한다.
5. **가상 장치 모드를 Rust 로 옮긴다.** `Infrastructure/VirtualDeviceManager.cs` (594줄)
   가 메모리 가상 파일시스템(`Error`/`Log`/`Media`/`Midi`/`Setting`)과
   `ProcessBinaryCommand` 를 제공한다. 이 모드가 없으면 하드웨어 없이 UI 개발이 불가능하므로
   초기 단계(Phase 5)에 함께 포팅한다.

### 2.3 통신 스택 전체 (현행 → 목표)

```
[앱 레이어]  BinaryCommand 패킷 (요청 헤더 5B / 응답 헤더 6B, LE, packed)
             Core/Protocol/BinarySerializer.cs, BinaryDeserializer.cs
             → Rust: acc-protocol (serde 미사용, 수동 LE 인코딩)
                ↓
[링크 레이어] Fragment 프로토콜 v1: 헤더 13B + payload ≤30B + CRC16 2B
             DATA/NACK/DONE, msg 최대 10KB, frag 타임아웃 500ms, 세션 30s,
             NACK 간격 200ms, 최대 10라운드
             Core/Link/{FragmentProtocol,FragmentTransmitter,FragmentReceiver,SessionManager,Crc16}.cs
             → Rust: acc-link
                ↓
[전송 레이어] XBee API Mode 2 (escaped) 프레임: 0x7E 시작, 0x7D 이스케이프
             TX Request 0x10, RX Packet 0x90, Explicit Rx 0x91, TX Status 0x8B,
             AT Command 0x08 / Response 0x88
             Core/Transport/{ApiFrameBuilder,ApiFrameParser,ApiFrameTypes,XBeeDevice}.cs
             → Rust: acc-xbee
                ↓
[물리 레이어] COM 포트 115200 8N1, ReadTimeout 100ms, 버퍼 16KB, 1KB 폴링 읽기 루프
             Core/Transport/SerialPortWrapper.cs (System.IO.Ports)
             → Rust: serialport / tokio-serial
```

> 이식 후 달라진 것: 모션 파일 쓰기(`0x26`–`0x29`)는 장치의 64비트 주소를 알면 그 주소로 보내고
> TX Status `0x8B` 로 속도를 맞춘다(`docs/motion-file-transfer.md` §12). 아래는 WinUI 의 동작이다.

주소 지정: 모든 송신이 **브로드캐스트 64비트 주소 `0x000000000000FFFF`**
(`Core/Transport/ApiFrameTypes.cs:37`) 로 나가고, 애플리케이션 헤더의 `tar_id` 로
장치를 구분한다 (`SerialService.cs:111,153`). 장치 자신의 주소는 연결 시
`AT SH` + `AT SL` 조회로 얻는다 (`Core/Transport/XBeeDevice.cs:372-380`).

### 2.4 백엔드 REST / SSE (현행)

기본 URL: `https://robot-monitor-api.innergm.com` (`Infrastructure/SettingsService.cs:81`).
인증 헤더는 `Authorization: Bearer <token>` + `X-API-Key: <key>` 를 값이 있을 때만 붙인다
(`Infrastructure/BackendHttpRequest.cs:36-52`).

| Method | Path | 구현 위치 |
|---|---|---|
| GET | `/v1/service/stores?country_code=` | `BackendServerCatalogClient.cs:63` |
| POST | `/v1/service/stores` | `BackendServerCatalogClient.cs:132` |
| GET | `/v1/service/stores/{store_id}/detail` | `BackendServerCatalogClient.cs:25` |
| PUT | `/v1/service/stores/{store_id}` | `BackendServerCatalogClient.cs:163` |
| POST | `/v1/service/stores/{store_id}/pcs` | `BackendServerCatalogClient.cs:191` |
| PUT | `/v1/service/stores/{store_id}/pcs/{pc_id}` | `BackendServerCatalogClient.cs:102` |
| POST | `/v1/service/stores/{store_id}/pcs/{pc_id}/objects` | `BackendServerCatalogClient.cs:224` |
| PUT | `/v1/service/objects/{object_id}` | `BackendServerCatalogClient.cs:258` |
| POST | `/v1/service/objects/{object_id}/logs` | `BackendMonitoringService.cs:44` |
| GET (SSE) | `/v1/service/objects/{object_id}/power` | `BackendPowerSseService.cs:111` |

- HTTP 타임아웃 15초 (`App.xaml.cs:120-123`), SSE 는 무한 타임아웃 + `SocketsHttpHandler`
  (`BackendPowerSseService.cs:55-58`).
- SSE 파싱은 `data:` 접두 라인을 모아 빈 줄에서 하나의 이벤트로 확정한다
  (`BackendPowerSseService.cs:166-192`). 이벤트별 5초 후 재연결 (`:19,157`).
- SSE 페이로드는 **이중 인코딩 JSON**이다: 외부 객체의 `data` 필드가 JSON 문자열이라
  한 번 더 파싱해야 한다 (`BackendPowerSseService.cs:254-259`,
  `docs/api/undocumented-backend-apis.md`). `power_action` 또는 `power_status` 를 읽어
  `ON`/`OFF`/`REBOOT` 를 `BinaryPowerAction` 으로 매핑하고 해당 장치에
  `POWER_CTRL` 패킷을 즉시 전송한다 (`:215-227`).
- DTO 는 `Core/Backend/BackendDtos.cs` 에 `record` + `[JsonPropertyName]` (snake_case) 로 정의.
  `BackendStoreDetailResponse` 는 `id` 와 레거시 `store_id` 를 모두 받는 init-only 호환 훅을 갖는다 (`:73-83`).

목표: `acc-backend` 에서 `reqwest`(rustls) + `serde`(`#[serde(rename_all="snake_case")]`) +
`reqwest-eventsource` 로 구현. DTO 필드명은 C# `record` 와 1:1 유지한다.

### 2.5 그 외 네트워크 프로토콜

| 프로토콜 | 현행 | 목표 |
|---|---|---|
| UDP 123 (SNTP) | `Infrastructure/NetworkTimeService.cs:141-151` `UdpClient`, 3초 타임아웃, 서버 `time.windows.com` → `pool.ntp.org` → `time.google.com` 순차 시도. 패킷은 `Core/Utilities/SntpPacket.cs` (RFC 4330, 48B, offset 공식 `((T2−T1)+(T3−T4))/2`) | `tokio::net::UdpSocket` + `SntpPacket` 직접 포팅 |
| TCP raw | **사용 안 함** | — |
| WebSocket | **사용 안 함** (실시간 푸시는 SSE) | — |
| Serial / USB | `System.IO.Ports.SerialPort` (USB-CDC XBee 동글) | `serialport` 크레이트 |

> `Core/SerialNdjson/NdjsonLineFramer.cs` 는 JSON 프로토콜 시절의 라인 프레이머로,
> 현재 코드베이스에서 참조하는 곳이 없다(테스트 포함). 바이너리 전환 잔재다. **삭제하지 말고**
> 마이그레이션 범위에서 제외한다.

---

## 3. Tauri IPC 구조

### 3.1 분류 원칙

| 성격 | 방향 | 수단 |
|---|---|---|
| 요청/응답 (명령, 조회) | FE → Rust → FE | `#[tauri::command]` + `invoke()` |
| 상태 스트림 (장치 상태, 트래픽, 시간동기화) | Rust → FE | `app.emit()` + `listen()` |
| 화면 한정 스트림 | Rust → 특정 창 | `window.emit()` |
| 장기 작업 진행률 (스캔, 일괄 전송) | Rust → FE | 진행 이벤트 + 취소용 커맨드 |

### 3.2 커맨드 표면 (현행 인터페이스 → Tauri 커맨드)

`Core/Interfaces/` 의 19개 인터페이스를 다음과 같이 접는다.

**serial / device** (`ISerialService`, `Core/Interfaces/ISerialService.cs`)

| 커맨드 | 대응 현행 멤버 |
|---|---|
| `list_serial_ports` | `SettingsViewModel.RefreshPorts` → `SerialPort.GetPortNames()` + `SerialPortDisplay.CreateOption` |
| `serial_connect { port, baud }` / `serial_disconnect` | `ISerialService.ConnectAsync/Disconnect` |
| `serial_is_connected` | `ISerialService.IsConnected` |
| `device_ping { device_id }` | `PingDeviceAsync` |
| `device_scan { start_id, end_id }` | `ScanDevicesAsync` (진행 이벤트 동반) |
| `device_motion_ctrl { device_id, action, seek_seconds? }` | `PlayMotion/Stop/Pause/RepeatPlay/SeekMotion` |
| `device_move_motor { device_id, motor_id, position }` | `MoveMotorAsync` |
| `device_power_ctrl { device_id, action }` | `SetPowerOn/SetPowerOff` |
| `device_error_clear { device_id }` | `ClearErrorAsync` |
| `device_get_motors` / `device_get_motor_state` | `BinaryCommand.GetMotors` / `GetMotorState` |
| `device_get_files` / `device_get_file` / `device_save_file` / `device_verify_file` | `RefreshFilesAsync` / `LoadFileContentAsync` / `SaveFileAsync` / `VerifyFileAsync` |
| `device_get_operating_hours` / `device_set_operating_hours` | `GetOperatingHoursAsync` / `SetOperatingHoursAsync` |

**backend** (`IBackendServerCatalogClient`, `IBackendMonitoringService`) — §2.4 의 10개 엔드포인트를
`backend_get_store_list`, `backend_get_store_detail`, `backend_create_store`, `backend_update_store`,
`backend_create_pc`, `backend_update_pc`, `backend_create_object`, `backend_update_object`,
`backend_send_object_log` 로 노출. SSE 는 커맨드가 아니라 `backend_sse_start/stop` +
이벤트로 다룬다 (`IBackendPowerSseService.Start/Stop` 과 동형).

**operating-hours** (`IOperatingHoursSource`, `IOperatingHoursDeviceSyncService`)
→ `ops_load_from_server`, `ops_push_to_server`, `ops_send_to_device`, `ops_send_to_device_range`,
`ops_compare_device`, `ops_compare_device_range`. `IOperatingHoursAutoSyncService` 는 이식하지 않는다 —
장치 쓰기(SET_OPERATE_TIME)는 사용자가 전송 버튼을 눌렀을 때만 일어난다 (§9 #4).

**settings** (`ISettingsService`, `IBackendApiKeyStore`, `IBackendSettingsPathProvider`)
→ `settings_get`, `settings_patch`, `settings_save`, `settings_paths`,
`settings_open_file`, `settings_open_folder`, `api_key_get_presence`, `api_key_set`.
API 키 평문은 프런트로 되돌려 주지 않고 **존재 여부만** 반환한다 (현행
`BackendSettingsViewModel.BackendApiKey` 는 평문을 화면 바인딩까지 가져오는데,
이를 개선 기회로 삼는다).

**diagnostics** (`ISerialTrafficTap`, `IComRawTrafficTap`, `IBackendTrafficTap`)
→ `traffic_serial_snapshot`, `traffic_serial_counts`, `traffic_serial_clear`,
`traffic_comraw_set_capture`, `traffic_comraw_snapshot`, `traffic_backend_snapshot`,
`traffic_backend_entries`, `traffic_backend_clear_counts`.

### 3.3 이벤트 표면

| 이벤트 | 페이로드 | 대응 현행 |
|---|---|---|
| `device://status-changed` | `DeviceStatus[]` | `DashboardViewModel.UpdateDeviceStatus` 폴링 결과 |
| `device://motor-state` | `{ device_id, patches[] }` | `RefreshMotorStateForDeviceAsync` |
| `device://scan-progress` | `{ current, total, found }` | `ScanDialogViewModel.Progress` |
| `serial://traffic` | `SerialTrafficEntry` (배치) | `ISerialTrafficTap.EntryRecorded` |
| `serial://comraw` | `SerialTrafficEntry` (배치) | `IComRawTrafficTap.EntryRecorded` |
| `serial://transfer-progress` | `SerialTransferProgressPayload` (패킷 3개 이상인 명령·응답, 100ms 간격 이하로 제한) | 신규 — 사이드바 하단 진행률, 파일 비교 창의 저장 진행률 |
| `motion://transfer-finished` | `{ deviceId, path, outcome }` | 신규 — 휴대폰에서 시작한 모션 전송의 끝 |
| `serial://connection-changed` | `{ connected, port }` | `SettingsViewModel.IsConnectionActive` |
| `backend://traffic-changed` | `BackendTrafficSnapshot` | `IBackendTrafficTap.TrafficChanged` |
| `backend://power-command` | `{ object_id, action }` | SSE → `POWER_CTRL` 포워딩 관측용 |
| `time://sync-status` | `TimeSyncStatus` | `INetworkTimeService.StatusChanged` |
| `ops://batch-progress` | `{ label, done, total }` | `OperatingHoursSyncViewModel.BatchDone/BatchTotal` |

**이벤트 폭주 주의**: `serial://traffic` 는 패킷마다 발생한다. 현행은 탭에서
`EntryRecorded` 를 받아 VM 큐에 쌓고 75ms 마다 최대 500건만 UI 로 밀어 넣는다
(`SerialMonitorViewModel.cs:183-205,272-312`). Rust 쪽에서 **동일한 배칭을 emit 전에**
수행해야 한다 (IPC 직렬화 비용이 WinUI 바인딩보다 크다).

### 3.4 타입 공유

Rust `struct`/`enum` 에 `serde::Serialize` + [`ts-rs`](https://crates.io/crates/ts-rs) 또는
`specta`/`tauri-specta` 를 붙여 `src/ipc/bindings.ts` 를 생성한다. 손으로 타입을 두 번
쓰면 snake_case ↔ camelCase 에서 반드시 어긋난다 (현행 DTO 가 이미 snake_case 이므로
`#[serde(rename_all = "snake_case")]` 을 기본값으로 둔다).

---

## 4. 상태 관리 (Zustand)

### 4.1 현행 상태 소유 구조

| 상태 | 소유자 | 수명 | DI 등록 |
|---|---|---|---|
| 장치 목록 `Devices` | `DashboardViewModel` | 앱 전체 | **Singleton** (`App.xaml.cs:137`) |
| 연결/설정 UI 상태 | `SettingsViewModel` | Transient지만 `MainWindow` 가 생성자 주입으로 하나를 붙들고 `ConnectionViewModel` 로 노출 (`MainWindow.xaml.cs:43,57`) | Transient |
| 선택 장치·파일·모터 | `DeviceDetailViewModel` | 페이지 단위 | Transient |
| 시리얼 로그 버퍼 | `SerialTrafficTap`(10,000) / `ComRawTrafficTap`(10,000) | 앱 전체 | Singleton |
| 백엔드 트래픽 | `BackendTrafficTap` → `BackendTrafficState`(최근 100건) | 앱 전체 | Singleton |
| 영속 설정 | `SettingsService` | 앱 전체 | Singleton |
| 시간 보정값 | `NetworkTimeService._correction` | 앱 전체 | Singleton |

주의점: `SettingsViewModel` 은 Transient 인데 `SettingsService.Load()` 를 **생성자에서
매번** 호출한다(`SettingsViewModel.cs:276`). `BackendSettingsViewModel` 도 동일
(`BackendSettingsViewModel.cs:145`). 즉 설정 화면을 열 때마다 디스크를 다시 읽고
UI 상태를 재구성하는 흐름이다. Zustand 로 옮길 때는 **단일 store 를 진실의 출처로 두고
파일 로드는 앱 부팅 1회 + 명시적 리로드**로 정리한다.

### 4.2 목표 store 구성

```ts
// stores/connectionStore.ts
{ isConnected, selectedPort, baudRate, availablePorts[], isVirtualMode,
  connect(), disconnect(), refreshPorts() }

// stores/deviceStore.ts       // DashboardViewModel(Singleton) 대체
{ devices: Record<number, Device>, order: number[], isScanning, scanProgress,
  selectedDeviceId, scan(), scanRange(), applyStatusEvent(), applyMotorPatches() }

// stores/deviceDetailStore.ts // 화면 진입 시 reset — DeviceDetailViewModel 대체
{ files: FileNode[], selectedFilePath, fileContent, isFileSaveBlocked,
  fileSaveBlockWarning, isMotorPollingEnabled, motorPollingIntervalMs,
  isRelayUnlocked, relayAutoLockSecondsRemaining, verificationResult }

// stores/serialMonitorStore.ts
{ entries: RingBuffer<SerialTrafficEntry>(10_000), packets, comRawEntries,
  isPaused, isAutoScroll, filter, packetFilters, counts, pushBatch(), clear() }

// stores/backendStore.ts
{ traffic, counts, connectionStatus, storeList, pcList, objects,
  serverSnapshot, localDraft, compareResult }

// stores/operatingHoursStore.ts
{ serverDays: OpsDay[7], deviceDays: OpsDayView[7], deviceRange, currentDeviceId,
  batch, compareResults }

// stores/settingsStore.ts     // SettingsService 미러 + optimistic write-through
{ settings: AppSettings, patch(), save(), isDirty }

// stores/timeSyncStore.ts
{ status: TimeSyncStatus, nowUtc, badgeText }
```

규칙:

1. **Rust 가 진실의 출처.** store 는 Rust 상태의 캐시다. 커맨드 성공 응답 또는 이벤트로만
   갱신하고, 낙관적 업데이트는 되돌리기 경로를 함께 둔다.
2. **파생값은 selector 로.** 현행 `Device.CardStatus`(`Core/Models/Device.cs:63-75`),
   `MotionProgress`(`:77-84`), `MotorState.AnglePosition`/`PositionDisplay`
   (`Core/Models/MotorState.cs:57-64`) 같은 계산 프로퍼티는 store 필드가 아니라
   `lib/derive.ts` 의 순수 함수 + `useStore(selector)` 로 만든다.
   `AnglePosition`↔`Position` 의 raw↔angle 양방향 변환은 슬라이더 편집에 필요하므로
   반드시 함께 이식한다.
3. **고빈도 스트림은 store 밖에서 배칭.** `serial://traffic` 는 리듀서에 바로 꽂지 않고
   모듈 레벨 큐에 모았다가 75ms 마다 한 번 `pushBatch()` 한다. 현행 VM 과 동일한 전략이다.
4. **`ObservableCollection` → 불변 배열 + immer.** `MotorStateMerger.Apply`
   (`Core/Motors/MotorStateMerger.cs`) 의 "존재하면 patch, 없으면 추가" 의미를 유지한다.

---

## 5. 네이티브 인터페이스

### 5.1 현행 네이티브 의존 전수

| 영역 | API | 사용처 |
|---|---|---|
| Serial | `System.IO.Ports.SerialPort` (115200 8N1, ReadTimeout 100ms, Read/WriteBufferSize 16384, 1KB 폴링 루프 + `Thread.Sleep(1)`) | `Core/Transport/SerialPortWrapper.cs:41-209` |
| Serial 열거 | `SerialPort.GetPortNames()` | `Core/Transport/SerialPortWrapper.cs:214`, `UI/ViewModels/SettingsViewModel.cs:472` |
| **Registry** | `Microsoft.Win32.Registry.LocalMachine` → `SYSTEM\CurrentControlSet\Enum` 재귀 탐색(depth ≤6), `Device Parameters\PortName`, `FriendlyName`, `Mfg`, `DeviceDesc`, `HardwareID` 로 XBee 후보 판별 | `Core/Utilities/SerialPortDisplay.cs:88-168` |
| 자격증명 | `Windows.Security.Credentials.PasswordVault` (resource `AnimatronicsControlCenter.BackendApi`, user `X-API-Key`) | `Infrastructure/BackendApiKeyStore.cs:10-67` |
| 앱 데이터 | `Windows.Storage.ApplicationData.Current.LocalFolder.Path` / `.LocalSettings` | `Infrastructure/BackendSettingsPathProvider.cs:19`, `Infrastructure/SettingsService.cs:101,133` |
| 패키지 정보 | `Windows.ApplicationModel.Package.Current.Id.Version` | `UI/Helpers/AppVersionProvider.cs:23` |
| 앱 재시작 | `Microsoft.Windows.AppLifecycle.AppInstance.Restart("")` | `UI/Views/SettingsPage.xaml.cs:142` |
| Win32 HWND | `WinRT.Interop.WindowNative.GetWindowHandle`, `Microsoft.UI.Win32Interop.GetWindowIdFromWindow` | `SerialMonitorWindow.xaml.cs:42-43`, `ReleaseNotesWindow.xaml.cs:50-51`, `SerialMonitorPage.xaml.cs:111` |
| 창 제어 | `AppWindow.Resize`, `AppWindowTitleBar` 색 12종, `IsCustomizationSupported()` | `ReleaseNotesWindow.xaml.cs:55-76`, `SerialMonitorWindow.xaml.cs:35-60` |
| 파일 대화상자 | `Windows.Storage.Pickers.FileSavePicker` + `InitializeWithWindow.Initialize(picker, hwnd)` | `UI/ViewModels/SerialMonitorViewModel.cs:619-643` |
| 파일 쓰기 | `Windows.Storage.FileIO.WriteTextAsync` | `SerialMonitorViewModel.cs:642` |
| 클립보드 | `Windows.ApplicationModel.DataTransfer.{Clipboard,DataPackage}` | `SerialMonitorViewModel.cs:550-552,579-581`, `ServerMonitorPage.xaml.cs:83-85` |
| 외부 프로세스 | `Process.Start("notepad.exe", path)`, `Process.Start("explorer.exe", dir)` | `SettingsPage.xaml.cs:62,84`, `BackendSettingsPage.xaml.cs:59,80` |
| 지역화 | `Microsoft.Windows.ApplicationModel.Resources.ResourceManager`, `Windows.Globalization.ApplicationLanguages.PrimaryLanguageOverride` | `Infrastructure/LocalizationService.cs:19-40` |
| 타임존 | `TimeZoneInfo.TryFindSystemTimeZoneById("Asia/Seoul" 등 IANA ID)` | `Core/Protocol/PingTimeSettings.cs:29-53` |
| DPI | `app.manifest` `PerMonitorV2` | `app.manifest:10` |

### 5.2 Tauri 대응

| 현행 | Tauri / Rust 대체 | 비고 |
|---|---|---|
| `System.IO.Ports.SerialPort` | `serialport` 크레이트 (`SerialPort::builder().timeout(100ms)`) | 동기 API. 전용 blocking 스레드 + `tokio::sync::mpsc` 로 브릿지하거나 `tokio-serial` 사용 |
| `SerialPort.GetPortNames()` | `serialport::available_ports()` | `SerialPortType::UsbPort { vid, pid, manufacturer, product, serial_number }` 를 제공하므로 **레지스트리 탐색이 필요 없다** |
| Registry XBee 판별 | `available_ports()` 의 USB 메타데이터 + Digi VID `0x0403`(FTDI) / product 문자열 매칭 | 현행 `SerialPortDeviceInfoProvider` 는 `RefreshPorts` 에서 `deviceInfo: null` 로 호출되어 **실제로 연결되어 있지 않다**(`SettingsViewModel.cs:475`). 즉 현행 UI 는 포트명만 보여 준다 — 이식 시 기능을 되살릴 기회 |
| `PasswordVault` | `keyring` 크레이트 (Windows Credential Manager 백엔드) | 서비스명/계정명을 현행 값(`AnimatronicsControlCenter.BackendApi` / `X-API-Key`)과 다르게 두면 기존 저장 키를 못 읽는다 → **마이그레이션 코드 필요** |
| `ApplicationData.LocalFolder.Path` | `tauri::Manager::path().app_local_data_dir()` | MSIX 컨테이너 경로와 Tauri 경로가 **다르다** → 기존 `app-settings.json`/`backend-settings.json`/`operating-hours-cache.json` 1회 이관 로직 필요 |
| `ApplicationData.LocalSettings` | 대체 없음 (레거시 폴백 경로) | 이미 JSON 파일이 우선이므로 폴백만 제거 |
| `Package.Current.Id.Version` | `app.package_info().version` / `@tauri-apps/api/app` `getVersion()` | `AppVersionText.Unavailable`("개발 빌드") 폴백 동작 유지 |
| `AppInstance.Restart` | `tauri-plugin-process` `relaunch()` | 테마 변경 시 재시작 요구는 **Tauri 에선 불필요** — CSS 즉시 반영 (UX 개선) |
| HWND / `AppWindow` / `AppWindowTitleBar` | `tauri.conf.json` `decorations: false` + 커스텀 타이틀바 컴포넌트, `WebviewWindow` API (`setSize`, `setTitle`) | 타이틀바 색 12종은 CSS 토큰으로 대체 |
| `FileSavePicker` + `InitializeWithWindow` | `tauri-plugin-dialog` `save()` + `tauri-plugin-fs` `writeTextFile` | HWND 전달 코드가 사라진다 |
| `Clipboard`/`DataPackage` | `tauri-plugin-clipboard-manager` `writeText()` | |
| `Process.Start("notepad"/"explorer")` | `tauri-plugin-opener` `openPath()` / `revealItemInDir()` | 하드코딩된 exe 이름이 사라져 더 견고 |
| `ResourceManager` + `.resw` | `i18next` + `react-i18next`, `ko-KR.json`/`en-US.json` | 129키 변환 스크립트 1회 |
| `ApplicationLanguages.PrimaryLanguageOverride` | `i18n.changeLanguage()` + settings 영속 | |
| `TimeZoneInfo` (IANA ID) | `chrono-tz` | 현행이 이미 IANA ID 를 쓰므로 **직접 이식 가능** (`Asia/Seoul`, `America/New_York` …) |
| `PerMonitorV2` DPI | WebView2 기본 처리 | |
| `MicaBackdrop` | `windowEffects: { effects: ["mica"] }` (Win11) | Win10 폴백 필요 |

---

## 6. 에러 처리

### 6.1 현행 실태

**전역 핸들러가 없다.** `App.xaml.cs` 에 `UnhandledException` 구독이 없고
`Program.cs` 에도 try/catch 가 없다. 대신 계층마다 국지적으로 삼킨다.

| 패턴 | 위치 | 문제 |
|---|---|---|
| 빈 `catch {}` 로 완전 무음 | `SettingsService.cs:115-117,195-197,235-238,307-309,341-343`, `BackendApiKeyStore.cs:27-29,47-49,63-66`, `BackendSettingsPathProvider.cs:20-23`, `SettingsPage.xaml.cs:67-69,89-91`, `SerialService.cs:216-218,290-292`, `SerialPortDisplay.cs:107-110,131-137,164-166`, `SettingsViewModel.cs:542-546` | 설정 저장 실패, API 키 저장 실패, 연결 실패가 **사용자에게 전혀 보이지 않는다** |
| 결과 객체 반환 (권장 패턴) | `BackendSendResult`, `BackendFetchResult<T>` (`Core/Interfaces/IBackendServerCatalogClient.cs`), `OperatingHoursDeviceWriteResult`/`ReadResult` (`Core/Interfaces/ISerialService.cs:34-44`), `OperatingHoursSourceResult`, `SaveFileResponseProjection.Evaluate` | 성공/실패 + 메시지를 값으로 전달 → 화면에 그대로 표시 |
| 장치 오류코드 → 문구 | `Core/Protocol/BinaryProtocolErrorText.Describe(code, cmd)`, `BinaryErrorCode` 8종 (`Core/Protocol/BinaryProtocol.cs:71-81`) | 정상 동작 |
| 프로토콜 방어 | `TryParseResponseHeader`, `TryGetOkPayload`(`DeviceDetailViewModel.cs:846-890`), `FirmwareFileTruncationCheck.Inspect`, `FirmwareFileRequestValidation.Validate` | 정상 동작 |
| 사용자 노출 채널 | `InfoBar`(파일 저장 차단, 백엔드 상태), 상태 텍스트 프로퍼티 (`FilesStatusMessage`, `MotorsStatusMessage`, `LastLoadError`, `StatusMessage`, `LocalStatusMessage`, `ServerStatusMessage`), `ContentDialog`(검증 결과, 테마 재시작 실패) | 화면별로 제각각 |
| 안전 장치 | 파일 잘림 감지 시 **저장 차단** (`DeviceDetailViewModel.BlockFileSave` + `SaveFileCommand.CanExecute`), 릴레이 슬라이드 해제 + 15초 자동 재잠금 | 보존 필수 (§8) |

특히 중요한 안전 로직: `DeviceDetailViewModel.LoadFileContentAsync` 는 응답을 받는 동안
선택 파일이 바뀌면 다른 파일의 내용·차단 상태를 덮어쓰지 않도록 참조 동일성을 확인하고
(`:366`), 읽기 실패 시 **저장을 막는다**(`:371`). Rust/React 이식에서 이 경합 방지를
그대로 재현해야 한다(요청 취소 토큰 + `AbortController` 대응).

### 6.2 목표 구조

1. **Rust: `thiserror` 로 도메인 에러 정의 → 커맨드는 `Result<T, AppError>`.**
   `AppError` 를 `serde::Serialize` 가능한 `{ kind, message, detail? }` 로 직렬화한다.
   `kind` 는 현행 결과 객체의 의미를 유지: `NotConnected`, `Timeout`, `DeviceError(code)`,
   `ChecksumMismatch`, `Truncated`, `HttpStatus(u16)`, `InvalidResponse`, `Io`, `Config`.
2. **프런트: 중앙 에러 매퍼.** `ipc/invoke.ts` 래퍼가 `AppError` 를 받아
   (a) 토스트, (b) 화면 인라인 상태, (c) 무음 중 하나로 분기한다. 현행처럼
   화면마다 다른 문구 조립을 반복하지 않는다.
3. **빈 `catch {}` 는 이식하지 않는다.** 설정 저장/키 저장 실패는 최소한 토스트로 알린다.
   현행 동작과 달라지는 부분이므로 migration-status 의 비고에 명시했다.
4. **전역 안전망**: React `ErrorBoundary` + `window.onerror`/`unhandledrejection` 훅,
   Rust `std::panic::set_hook` → 로그 파일 기록 후 사용자 알림.

---

## 7. 로깅

### 7.1 현행 실태 — **파일/구조화 로깅이 없다**

- 로깅 라이브러리 참조가 없다 (`Serilog`/`NLog`/`ILogger` 모두 0건).
  `Debug.WriteLine`, `Console.WriteLine`, `Trace` 사용도 앱 코드에 0건이다.
- 전송 계층은 로그 이벤트를 **발생만** 시킨다:
  `XBeeService.OnLog`/`OnError`(`Infrastructure/XBeeService.cs:49,54`),
  `XBeeDevice.OnLog`/`OnError`, `FragmentReceiver.OnLog`, `FragmentTransmitter.OnLog`,
  `SerialPortWrapper.OnError`. 이 중 `XBeeService` 의 `OnLog`/`OnError` 를
  **구독하는 코드가 존재하지 않는다**(전송 계층 내부 릴레이 외 0건). 즉 CRC 실패,
  NACK 라운드 초과, 포트 쓰기 실패 같은 진단 정보가 **버려진다**.
- 실효 진단 수단은 메모리 링버퍼 3개다:

| 탭 | 용량 | 내용 | 노출 화면 |
|---|---|---|---|
| `SerialTrafficTap` | 10,000 (`Infrastructure/SerialTrafficTap.cs:20`) | 앱 레이어 패킷 hex (`TX`/`RX`) + TX/RX 카운터 | SerialMonitorPage "Serial"/"Packets" 탭 |
| `ComRawTrafficTap` | 10,000, **기본 비활성** (`IsCaptureEnabled`) | COM 포트 원시 바이트 hex | SerialMonitorPage "COM Raw" 탭 |
| `BackendTrafficTap` → `BackendTrafficState` | 최근 100건 (`Core/Utilities/BackendTrafficState.cs:21`), 활동창 300ms / 온라인창 5분 | HTTP 요청/응답/에러 (method, path, status, duration, message) | ServerMonitorPage |

- 내보내기: 클립보드 복사(`CopyAll`, `CopySelected`), `FileSavePicker` 로 `.log`/`.txt` 저장
  (`SerialMonitorViewModel.SaveToFileAsync`), 서버 트래픽은 TSV 형식 문자열
  (`ServerMonitorViewModel.FormatTrafficEntries`).
- 패킷 디코딩: `Core/Protocol/BinaryPacketDecoder.DecodeHex` (560줄) 가 hex 라인을
  cmd/srcId/tarId/status/상세로 풀어내고 파싱 오류 수를 센다.

### 7.2 목표 구조

1. **Rust: `tracing` + `tracing-subscriber`.**
   - `tracing-appender` 로 `app_log_dir()/acc.log` 일자 롤링 (보존 7~14일).
   - 레벨: 기본 `info`, 진단 모드에서 `debug`/`trace`. 환경변수 `ACC_LOG` 로 오버라이드.
   - **현행에서 버려지던 전송 계층 로그를 여기에 연결한다** (CRC 실패, NACK 라운드,
     세션 타임아웃, 포트 오류). 이것만으로 현장 디버깅 능력이 크게 올라간다.
2. **링버퍼 3개는 Rust 로 이관하고 의미를 유지한다.** 용량(10,000 / 10,000 / 100),
   활동창(300ms) / 온라인창(5분), COM Raw 기본 OFF, 페이지 언로드 시 캡처 자동 해제
   (`SerialMonitorPage.xaml.cs:99-102`) 까지 동일하게.
3. **프런트 로깅은 콘솔만.** 영속 로그는 Rust 단일 창구로 모은다
   (`tauri-plugin-log` 을 쓰면 JS `log.*` 도 같은 파일로 합칠 수 있다).
4. **내보내기**: `tauri-plugin-dialog` save + `tauri-plugin-fs` write.
   클립보드는 `tauri-plugin-clipboard-manager`. 포맷(`>[HH:mm:ss.fff]<line>`,
   서버 TSV 헤더 `Time\tPhase\tMethod\tPath\tStatus\tDuration\tMessage`)을 그대로 유지하면
   기존 현장 로그와 비교 분석이 가능하다.

---

## 8. 업데이트 / 설치 구조

### 8.1 현행

| 항목 | 내용 | 근거 |
|---|---|---|
| 패키징 | MSIX (`EnableMsixTooling=true`, `AppxBundle=Never`) | `AnimatronicsControlCenter.csproj` |
| 서명 | `AppxPackageSigningEnabled=true`, `PackageCertificateThumbprint=B0D36C34862565DF05AF6CE4C71430F702E36ADB`, 타임스탬프 SHA256 | 동일 |
| 인증서 | 저장소에 `AnimatronicsControlCenter.cer` 동봉 (사이드로드 신뢰용) | `AnimatronicsControlCenter/AnimatronicsControlCenter.cer` |
| ID / 버전 | `Name=AnimatronicsControlCenter`, `Publisher=CN=Development`, `Version=1.1.17.1` | `Package.appxmanifest:11-14` |
| 기능 | `rescap:runFullTrust` | `Package.appxmanifest:46-48` |
| **자동 업데이트** | **없음.** `GenerateAppInstallerFile=false`, `HoursBetweenUpdateChecks=0`, `.appinstaller` 파일 없음, 업데이트 체크 코드 0건 | `AnimatronicsControlCenter.csproj` |
| 배포 | 폴더 퍼블리시 후 수동 설치. `PublishDir=bin\ARM64\Release\net8.0-windows10.0.19041.0\publish\`, Platform=ARM64 | `Properties/PublishProfiles/FolderProfile.pubxml` |
| 절차 문서 | 스크린샷 1장 | `배포 게시 하기.png` |
| 런타임 버전 표시 | `Package.Current.Id.Version` → 타이틀바 배지 → 클릭 시 릴리즈 노트 창 | `UI/Helpers/AppVersionProvider.cs`, `MainWindow.xaml:39-53` |
| 릴리즈 노트 | **코드에 하드코딩**된 카탈로그. 최신 항목이 manifest 버전과 일치해야 하며 테스트가 이를 강제 | `Core/Utilities/ReleaseNotesCatalog.cs:35-`, `AnimatronicsControlCenter.Tests/ReleaseNotesCatalogTests.cs` |
| 실행 프로필 | `MsixPackage` 하나 — 언패키지 실행 프로필이 없다 | `Properties/launchSettings.json` |

### 8.2 목표 (Tauri Updater)

```jsonc
// app/src-tauri/tauri.conf.json (요지)
{
  "bundle": { "targets": ["nsis", "msi"], "windows": { "certificateThumbprint": "..." } },
  "plugins": {
    "updater": {
      "active": true,
      "endpoints": ["https://<배포호스트>/acc/latest.json"],
      "dialog": true,
      "pubkey": "<minisign public key>"
    }
  }
}
```

1. **MSIX → NSIS(권장) + MSI.** Tauri 2 는 MSIX 를 1급으로 지원하지 않는다.
   현장 사이드로드 절차가 NSIS 설치 프로그램으로 단순해지는 이점이 있다.
2. **`tauri-plugin-updater` 로 자동 업데이트를 신설한다.** 현행에 없는 기능이므로
   "기능 동등성" 대상은 아니지만, 수동 사이드로드 부담을 없애는 가장 큰 이득이다.
   서버는 정적 JSON + 서명된 아티팩트만 있으면 된다. 업데이트 서명 키(minisign)는
   코드 서명 인증서와 **별도**로 관리한다.
3. **버전 단일 출처 이동**: `Package.appxmanifest` → `tauri.conf.json` `version`
   (또는 `package.json` 참조). `AppVersionProvider` 대응은 `getVersion()`.
4. **릴리즈 노트는 데이터로 분리한다.** 현행은 C# 배열 하드코딩이라 버전마다 코드 수정이
   필요하다. `src/data/release-notes.ts`(또는 JSON)로 옮기고 "최신 항목 버전 ==
   앱 버전" 검사를 Vitest 로 유지한다. Segoe Fluent 글리프는 `lucide-react` 이름으로 재매핑.
5. **코드 서명 유지**: 기존 인증서 thumbprint 를 Tauri 번들러 설정에 넣는다.
   자체 서명 인증서라면 `.cer` 배포 절차도 그대로 유지해야 한다.
6. **`AppInstance.Restart` 대체**: `tauri-plugin-process` `relaunch()`.
   단, 테마 변경용 재시작 요구 자체를 제거한다(§5.2).

---

## 9. 백그라운드 작업 / 타이머 / 비동기 / 이벤트 (전수)

| # | 주기/트리거 | 현행 구현 | 목표 |
|---|---|---|---|
| 1 | 앱 시작 즉시 + **1시간** | SNTP 동기화 `System.Threading.Timer` (`App.xaml.cs:33`, `NetworkTimeService.Start`) | Rust `tokio::time::interval` |
| 2 | **5초**(기본, `BackendSyncIntervalSeconds`) | 장치별 `POST /objects/{id}/logs` 루프 (`BackendDashboardSyncService.RunAsync`) | Rust 태스크 |
| 3 | 연결 유지 + **5초** 재연결 | 매핑된 object 마다 SSE 구독 태스크 (`BackendPowerSseService.Start` → `Task.Run` per objectId) | Rust 태스크 (objectId 별) |
| 4 | **매시 정각** | 운영시간 서버→장치 자동 동기화 (`OperatingHoursAutoSyncService.GetDelayToNextTopOfHour`) | **이식하지 않음** — 무인 SET_OPERATE_TIME 쓰기는 하지 않는다. 운영시간은 전송 버튼을 눌렀을 때만 장치에 쓴다 |
| 5 | `PingIntervalSeconds`(기본 5초) | 대시보드 장치 상태 폴링 (`DashboardViewModel.RunStatusPollingLoopAsync`) | Rust 태스크 → `device://status-changed` |
| 6 | 250/500/1000/2000/5000ms 선택 | 모터 상태 폴링 `PeriodicTimer` (`DeviceDetailViewModel.RunMotorsPollingLoopAsync`) | Rust 태스크, 화면 진입/이탈로 start/stop |
| 7 | **16ms** ×2 | 시리얼/서버 트래픽 인디케이터 감쇠 `DispatcherTimer` (`MainWindow.xaml.cs:67-76`) — 활동 없으면 자동 정지 | 프런트 CSS 트랜지션 + 이벤트 타임스탬프 (타이머 불필요) |
| 8 | **75ms** | 시리얼 모니터 pending → UI flush (최대 500건) `DispatcherQueueTimer` | 프런트 배칭 타이머 |
| 9 | **1초** | 대시보드 시간 배지 갱신 (`DashboardViewModel.StartTimeBadgeTicker`) | 프런트 `setInterval` |
| 10 | **1초** | 설정 화면 현재시각 갱신 (`SettingsViewModel.StartTimeSyncTicker`, 언로드 시 정지) | 프런트 `setInterval` + cleanup |
| 11 | **1초 × 15** | 릴레이 자동 재잠금 카운트다운 (`DeviceDetailViewModel.StartRelayAutoLockTimer`) | 프런트 타이머 (안전 기능 — §10) |
| 12 | **1초 × 60** | 운영시간 자동동기화 예고 카운트다운 (`OperatingHoursSyncPage.xaml.cs:33-55`) | **이식하지 않음** — #4 와 함께 배지를 없앴다 |
| 13 | 이벤트 | 시리얼 포트 백그라운드 읽기 루프 (`SerialPortWrapper.ReadLoop`, `Task.Run` + `Thread.Sleep(1)` 폴링) | Rust blocking 스레드 → mpsc |
| 14 | 이벤트 | Fragment 세션 타임아웃/NACK 재전송 (`Core/Link/SessionManager.cs`, `FragmentReceiver`, `FragmentTransmitter`) | Rust `acc-link` 내부 타이머 |

앱 시작 시퀀스 (`App.xaml.cs:27-63`) — 순서가 동작에 의미가 있다:

1. `SettingsService.Load()`
2. `NetworkTimeService.Start(1h)` (즉시 1회 동기화)
3. `LocalizationService.SetLanguage(settings.Language)`
4. `MainWindow` 해석 → API 키가 비어 있으면 `XamlRoot` 준비를 기다리는 태스크 생성
5. `MainWindow.Activate()`
6. API 키가 비어 있으면 `BackendApiKeyPromptDialog` 표시 → 저장
7. API 키가 있으면 `BackendPowerSseService.Start()`, `BackendDashboardSyncService.Start()`,
   `OperatingHoursAutoSyncService.Start()` — Tauri 는 앞의 둘만 기동한다 (`OperatingHoursAutoSyncService` 는 이식하지 않음, §9 #4)

종료 시 (`MainWindow_Closed`, `MainWindow.xaml.cs:358-371`): 이벤트 구독 해제, 타이머 정지,
`BackendPowerSseService.Stop()` (`OperatingHoursAutoSyncService.Stop()` 은 이식하지 않은 서비스의 정지라 Tauri 에
없다, §9 #4 — 대신 WinUI 가 빠뜨린 대시보드 동기화 루프도 함께 멈춘다).
→ Tauri 에서는 `RunEvent::ExitRequested` / `WindowEvent::CloseRequested` 에 대응시킨다.

---

## 10. 보존이 필수인 동작 (이식 시 회귀 금지)

| # | 동작 | 근거 |
|---|---|---|
| 1 | **파일 잘림 시 저장 차단.** 장치가 알려준 크기와 수신 바이트가 다르면 경고 + `SaveFileCommand` 비활성 | `DeviceDetailViewModel.cs:388-410`, `Core/Protocol/FirmwareFileTruncationCheck.cs` |
| 2 | **파일 읽기 실패 시에도 저장 차단** (온전성 확인 불가 → 차단) | `DeviceDetailViewModel.cs:368-374` |
| 3 | **응답 대기 중 선택 변경 시 다른 파일 상태 오염 금지** | `DeviceDetailViewModel.cs:366` |
| 4 | **릴레이 안전 잠금**: 슬라이드-투-언락 + 조작 후 15초 자동 재잠금 + `CanExecute` 가드(`IsRelayUnlocked && !IsRelayOn` / `&& IsRelayOn`) | `DeviceDetailViewModel.cs:780-833`, `UI/Controls/SlideToUnlockControl.xaml.cs` |
| 5 | **장치 ID 단위 명령 직렬화** (RF 충돌·응답 오배달 방지) | `Infrastructure/DeviceCommandGate.cs` |
| 6 | **Fragment 활동 시 응답 타임아웃 연장** (대용량 파일 전송) | `SerialService.cs:163-193` |
| 7 | **PING 페이로드의 시간은 SNTP 보정 UTC + IANA 타임존 오프셋(DST 반영)** | `SerialService.cs:355-372`, `Core/Protocol/PingTimeSettings.cs` |
| 8 | **운영시간 체크섬 검증** (FNV-1a 32bit). `SET_OPERATE_TIME` 응답 체크섬 불일치 시 실패 처리 | `Core/OperatingHours/OperatingHoursSchedule.cs:39-75`, `SerialService.cs:241-257` |
| 9 | **운영시간 서버 실패 시 로컬 캐시 폴백** (`operating-hours-cache.json`) + "캐시에서 로드됨" 표시 | `Infrastructure/OperatingHoursSource.cs:115-121`, `OperatingHoursSyncViewModel.cs:318-320` |
| 10 | **API 키 미설정 시 백엔드 백그라운드 서비스 미시작** | `App.xaml.cs:60-63`, 각 서비스 `Start()` 의 가드 |
| 11 | **스캔 범위 정규화**: 1~254 클램프 + start ≤ end 스왑 | `SettingsService.cs:253-263`, `SettingsViewModel.cs:588-609` |
| 12 | **가상 모드**에서 하드웨어 없이 전체 UI 동작 (가상 파일시스템 포함) | `Infrastructure/VirtualDeviceManager.cs` |
| 13 | **패킷 목록 트리밍 시 화면 깜빡임 금지** (전체 재구성 대신 개별 제거) | `SerialMonitorViewModel.cs:435-492` (주석에 명시) |
| 14 | **파일 경로/내용 길이 제한**: path ≤127 UTF-8 B, content ≤2047 UTF-8 B, 프레임 ≤4096 B | `Core/Protocol/BinaryProtocol.cs:102-109`, `FirmwareFileRequestValidation.cs` |
| 15 | **브로드캐스트 `tar_id=0xFF` 는 응답 없음** | `docs/protocols/binary-protocol-spec.md` |
