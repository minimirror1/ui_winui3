# XAML 화면 인벤토리 (전수)

저장소의 `.xaml` 파일은 **17개**다. 아래에 전부 수록한다.
난이도는 `Low / Medium / High / Very High` 4단계이며, 기준은
(a) 컨트롤 대체 난이도, (b) 코드비하인드 로직 양, (c) 네이티브 의존, (d) 실시간 데이터량이다.

관련 문서: [architecture.md](./architecture.md) · [migration-plan.md](./migration-plan.md) ·
[migration-status.md](./migration-status.md) · [feature-inventory.md](./feature-inventory.md)

---

## 0. 요약 표

| # | 화면명 | 종류 | XAML path | 줄수 | ViewModel | 난이도 |
|---|---|---|---|---|---|---|
| 1 | Application 리소스 | Application | `UI/../App.xaml` | 14 | — | Low |
| 2 | 메인 셸 (MainWindow) | Window | `MainWindow.xaml` | 273 | `SettingsViewModel` (`ConnectionViewModel` 로 노출) | High |
| 3 | 대시보드 | Page | `UI/Views/DashboardPage.xaml` | 278 | `DashboardViewModel` | Medium |
| 4 | 장치 상세 | Page | `UI/Views/DeviceDetailPage.xaml` | 947 | `DeviceDetailViewModel` | Very High |
| 5 | 설정 | Page | `UI/Views/SettingsPage.xaml` | 302 | `SettingsViewModel` | Medium |
| 6 | 백엔드 설정 | Page | `UI/Views/BackendSettingsPage.xaml` | 357 | `BackendSettingsViewModel` | High |
| 7 | 서버 모니터 | Page | `UI/Views/ServerMonitorPage.xaml` | 180 | `ServerMonitorViewModel` | Low |
| 8 | 운영시간 동기화 | Page | `UI/Views/OperatingHoursSyncPage.xaml` | 649 | `OperatingHoursSyncViewModel` | High |
| 9 | 시리얼 모니터 (페이지) | Page | `UI/Views/SerialMonitorPage.xaml` | 339 | `SerialMonitorViewModel` | High |
| 10 | 시리얼 모니터 (창) | Window | `UI/Views/SerialMonitorWindow.xaml` | 19 | — (호스트) | Medium |
| 11 | 릴리즈 노트 (창) | Window | `UI/Views/ReleaseNotesWindow.xaml` | 132 | `ReleaseNotesViewModel` | Low |
| 12 | 장치 스캔 | ContentDialog | `UI/Views/ScanDialog.xaml` | 23 | `ScanDialogViewModel` | Low |
| 13 | 서버 데이터 등록/수정 | ContentDialog | `UI/Views/BackendRegistrationDialog.xaml` | 189 | `BackendRegistrationViewModel` | High |
| 14 | 오브제 매핑 수정 | ContentDialog | `UI/Views/BackendObjectMappingDialog.xaml` | 78 | `BackendObjectMappingEditorViewModel` | Low |
| 15 | API 키 입력 | ContentDialog | `UI/Views/BackendApiKeyPromptDialog.xaml` | 37 | `BackendApiKeyPromptViewModel` | Low |
| 16 | 운영시간 비교 결과 | ContentDialog | `UI/Views/OperatingHoursCompareDialog.xaml` | 233 | `OperatingHoursSyncViewModel` (공유) | Medium |
| 17 | 슬라이드-투-언락 | UserControl | `UI/Controls/SlideToUnlockControl.xaml` | 90 | — (DependencyProperty) | Medium |

추가로 **XAML 파일 없는 인라인 다이얼로그** 2개가 있다:

- `VerificationDialog` — `UI/Views/DeviceDetailPage.xaml:938-945` 에 인라인 `ContentDialog`
- 테마 재시작 확인 / 실패 다이얼로그 — `UI/Views/SettingsPage.xaml.cs:116-166` 에서 코드로 생성

---

## 1. App.xaml

| 항목 | 내용 |
|---|---|
| **화면명** | Application 리소스 루트 |
| **기능** | `XamlControlsResources` 병합만 수행. 시각적 UI 없음 |
| **XAML path** | `AnimatronicsControlCenter/AnimatronicsControlCenter/App.xaml` |
| **code-behind** | `App.xaml.cs` (158줄) — DI 컨테이너 구성 + 앱 시작 시퀀스 |
| **ViewModel** | 없음 |
| **Service** | 전체 (DI 등록 지점) |
| **Model** | — |
| **Native deps** | `Application.Start` (`Program.cs`), `DispatcherQueueSynchronizationContext` |
| **Tauri 접근** | `src/main.tsx` + `app/src-tauri/src/main.rs`. 리소스 병합은 `app.css` (Tailwind base + 토큰) |
| **난이도** | Low (리소스) / **High** (code-behind 의 DI·시작 시퀀스는 `main.rs` + `AppState` 로 재설계) |
| **Risks** | 시작 순서 의존성(§architecture 9)을 놓치면 API 키 프롬프트·백그라운드 서비스 기동 타이밍이 깨진다 |

---

## 2. MainWindow.xaml — 메인 셸

| 항목 | 내용 |
|---|---|
| **화면명** | 메인 셸 / 앱 프레임 |
| **기능** | ① 커스텀 타이틀바(뒤로 버튼, 앱 이름, 버전 배지) ② `NavigationView(LeftCompact)` — 메뉴는 Dashboard 1개 ③ `PaneFooter` 에 5개 컨트롤: 연결 상태 버튼(+포트 선택/연결 Flyout), 시리얼 트래픽 인디케이터(RX/TX 2점), 서버 트래픽 인디케이터(상태/업/다운 3점), 백엔드 설정 버튼, 운영시간 동기화 버튼 ④ `Frame` 콘텐츠 영역 |
| **XAML path** | `AnimatronicsControlCenter/AnimatronicsControlCenter/MainWindow.xaml` |
| **code-behind** | `MainWindow.xaml.cs` (373줄) |
| **ViewModel** | `SettingsViewModel` (생성자 주입, `ConnectionViewModel` 프로퍼티로 노출) |
| **Service** | `ISerialTrafficTap`, `IBackendTrafficTap`, `IBackendPowerSseService`, `IOperatingHoursAutoSyncService`, `SerialMonitorWindowHost`, `ReleaseNotesWindowHost`, `ISettingsService`, `ILocalizationService` |
| **Model** | `SerialTrafficEntry`, `SerialTrafficIndicatorSnapshot`, `BackendTrafficSnapshot` |
| **Native deps** | `MicaBackdrop`, `ExtendsContentIntoTitleBar`+`SetTitleBar`, `DispatcherTimer`×2(16ms), `DispatcherQueue.TryEnqueue(High)`, `AppVersionProvider` → `Package.Current.Id.Version`, `ToolTipService.SetToolTip`, `RootGrid.RequestedTheme` |
| **Tauri 접근** | `shell/AppShell.tsx` + `shell/TitleBar.tsx` + `shell/RailIndicators.tsx`. `decorations:false` + `data-tauri-drag-region`. 라우팅은 `react-router`. 인디케이터는 16ms 타이머 대신 **이벤트 타임스탬프 + CSS 트랜지션**(300ms 활동창)으로 구현 → 타이머 2개 제거 |
| **난이도** | **High** |
| **Risks** | ① 언어 변경 시 `ContentFrame.Navigate(현재페이지)` 재탐색 + 백스택 정리 트릭(`MainWindow.xaml.cs:119-129`)이 라우터에선 불필요 — 대신 i18n 리렌더로 자연 처리<br>② Path 지오메트리 플러그 아이콘 2종(연결/미연결)은 SVG 로 재작성 필요<br>③ 인디케이터 색/투명도/chrome 배경이 Light/Dark 별로 10개 브러시 상수에 하드코딩(`MainWindow.xaml.cs:21-29`) → CSS 토큰 이관 시 색 대조 확인<br>④ `SettingsViewModel` 이 셸과 설정 화면에 **동시 사용**되는 구조라 Zustand store 분리(connection vs settings)가 필요 |

---

## 3. DashboardPage.xaml — 대시보드

| 항목 | 내용 |
|---|---|
| **화면명** | 대시보드 (장치 목록) |
| **기능** | ① `CommandBar` 의 스캔 버튼 → `ScanDialog` ② 시간 동기화 배지(🟢 인터넷 / 🟡 PC 시계 + 현재시각 + DST) ③ `GridView` 장치 카드 320×216: 상태 액센트 바, ID 배지(2자리), 이름, 상태 라벨+점, Com/Relay/Play 인디케이터 3줄, 타임라인(현재/총 시간 + 모터 수 + `ProgressBar`), Play/Stop 버튼(**시각 전용, `TODO`**), Details 버튼 ④ 카드 hover 배경·버튼 색 변경(코드비하인드 VisualTree 탐색) ⑤ 스캔 중 상단 indeterminate `ProgressBar` |
| **XAML path** | `UI/Views/DashboardPage.xaml` |
| **code-behind** | `UI/Views/DashboardPage.xaml.cs` (157줄) |
| **ViewModel** | `DashboardViewModel` (**Singleton**) |
| **Service** | `ISerialService`, `IBackendDashboardSyncService`, `ISettingsService`, `INetworkTimeService`, `ILocalizationService` |
| **Model** | `Device`, `MotorState`, `DeviceCardStatus`, `MotionState`, `TimeSyncStatus` |
| **Native deps** | `DispatcherQueue` + `DispatcherQueueTimer`(1초 배지), `VisualTreeHelper`(hover 처리), `Resources.ThemeDictionaries` 조회 |
| **Tauri 접근** | `routes/dashboard/DashboardPage.tsx` + `DeviceCard.tsx`. hover 는 Tailwind `group-hover:` 로 대체(VisualTree 탐색 코드 100줄 제거). 카드 그리드는 CSS Grid. 배지 시각은 `timeSyncStore` + 1초 `setInterval` |
| **난이도** | **Medium** |
| **Risks** | ① `PlayStopButton_Click` 은 `// TODO: connect play/stop command` 로 **미구현**. 이식 시 "미구현 유지" 인지 "구현" 인지 결정 필요 → 기본 방침: **미구현 그대로 유지**(기능 추가 금지)<br>② `Card_Tapped` 는 Play 버튼 영역 탭을 제외(`IsWithinNamedElement`)한다 → React 에서는 `e.stopPropagation()` 으로 동등 처리<br>③ 카드 상태 색 4종(`DeviceCardStatusToBrushConverter`)은 테마 무관 고정색 + Idle 만 테마 의존 |

---

## 4. DeviceDetailPage.xaml — 장치 상세 (최대 화면)

| 항목 | 내용 |
|---|---|
| **화면명** | 장치 상세 |
| **기능** | 헤더(연결 액센트 바, 뒤로, ID, 이름, MotionState 배지, XBee 주소 `0x%016X`, Com/Relay/Play 도트 패널) + `Pivot` 5탭<br>**① 개요**: 모션 제어 카드(타임라인 `Slider` seek, Play/Stop/Pause/RepeatPlay 버튼 — RepeatPlay 는 `Path` 3개로 직접 그린 아이콘), 파일 정보 카드(총 재생시간/데이터 개수/생성일), 모터 `GridView`(4열 `ItemsWrapGrid`, 카드마다 ID/타입/오류배지/각도 `Slider`), 폴링 `ToggleSwitch` + 간격 `ComboBox`(250~5000ms) + 새로고침<br>**② 전원**: 상태 히어로(대형 ON/OFF 텍스트 52px, 부하/상태, 전압·전류·전력·사이클 4칸 — **전부 `—` 하드코딩 자리표시자**), 안전 제어(잠금 아이콘, `SlideToUnlockControl`, 15초 카운트다운 `ProgressBar`, OFF/ON 버튼 — 각각 Light/Dark 브러시 9종 인라인, 오류 상태 `InfoBar` 유사 박스 + Error Clear 버튼, 경고 박스)<br>**③ 파일**: 좌측 `TreeView` + Refresh `CommandBar` + 상태 메시지, 우측 파일명/저장차단 `InfoBar`/Consolas `TextBox` 편집기/Verify·Save 버튼, `ProgressRing`<br>**④ 터미널 / ⑤ 로그**: `Visibility="Collapsed"` 자리표시자<br>+ 인라인 `VerificationDialog` |
| **XAML path** | `UI/Views/DeviceDetailPage.xaml` (947줄, 최대) |
| **code-behind** | `UI/Views/DeviceDetailPage.xaml.cs` (105줄) |
| **ViewModel** | `DeviceDetailViewModel` (917줄, 최대 VM) |
| **Service** | `ISerialService`, `ISettingsService`, `ILocalizationService` |
| **Model** | `Device`, `MotorState`, `FileSystemItem`, `MotorStatePatch`, `BinaryCommand`, `PongStatus`, `FirmwareStatusProjection`, `MotionFileSummary`, `FirmwareFileTruncationCheck`, `FirmwareFileRequestValidation`, `SaveFileResponseProjection`, `BinaryProtocolErrorText` |
| **Native deps** | `DispatcherQueue`, `DispatcherQueueTimer`(릴레이 15초), `PeriodicTimer`(모터 폴링), `Slider.PointerCaptureLost`, `TreeView.ItemInvoked`, `Pivot.SelectionChanged` |
| **Tauri 접근** | `routes/device-detail/` 하위를 탭별 컴포넌트로 분할: `OverviewTab.tsx`(`MotionControlCard`, `FileInfoCard`, `MotorGrid`), `PowerTab.tsx`(`PowerHero`, `SafetyControl`, `SlideToUnlock`), `FilesTab.tsx`(`FileTree`, `FileEditor`). 커맨드는 §architecture 3.2 의 `device_*`. 슬라이더 커밋은 `onValueCommit` |
| **난이도** | **Very High** |
| **Risks** | ① **파일 안전 로직 3종**(잘림 차단 / 읽기 실패 차단 / 선택 변경 경합 방지)을 반드시 이식 — 회귀 시 장치 원본 파일이 손상된다<br>② **릴레이 안전 잠금**(슬라이드 해제 + 15초 자동 재잠금 + CanExecute 가드) 회귀 시 오조작으로 실장치 전원이 꺼진다<br>③ 모터 `AnglePosition` ↔ `Position`(raw) 양방향 변환·클램프(`Core/Models/MotorState.cs:57-89`)를 그대로 이식해야 슬라이더가 어긋나지 않는다<br>④ 폴링은 개요 탭에서만 동작(`MainPivot.SelectedIndex == 0`) + 페이지 이탈 시 중단 — 조건 누락 시 불필요한 RF 트래픽 발생<br>⑤ 전원 탭 계측 4칸은 자리표시자 — "구현된 기능"으로 착각 금지<br>⑥ 숨김 탭 2개(터미널/로그)는 이식하지 않되 삭제 판단은 사용자 확인 필요<br>⑦ 인라인 브러시가 Light/Dark 합쳐 ~40개 — CSS 토큰화 작업량이 크다 |

---

## 5. SettingsPage.xaml — 설정

| 항목 | 내용 |
|---|---|
| **화면명** | 설정 |
| **기능** | 상단: 제목 + 설정파일 폴더열기/파일열기 버튼<br>**연결 섹션** `SettingsExpander`: XBee 포트 `ComboBox`+새로고침, Baud `ComboBox`(9600~115200), 마지막 포트 자동연결 `ToggleSwitch`, 가상 모드 `ToggleSwitch`, 연결 상태 배지(플러그 아이콘)+연결/해제 버튼<br>**통신 섹션**: 응답 타임아웃 `NumberBox`(0.1~60, 소수1자리), Ping 설정 `SettingsExpander`(주기 ping 토글, 주기 `NumberBox`, 스캔 범위 start/end `NumberBox` 1~254, 국가코드 `TextBox`(2자), 타임존 `ComboBox`(IANA 10종), Ping 미리보기 + payload hex 미리보기, 시간동기화 상태 카드 + 지금 동기화 버튼)<br>**앱 섹션**: 테마 `ComboBox`(Default/Light/Dark), 언어 `ComboBox`(ko-KR/en-US), 시리얼 모니터 열기 버튼 |
| **XAML path** | `UI/Views/SettingsPage.xaml` |
| **code-behind** | `UI/Views/SettingsPage.xaml.cs` (169줄) |
| **ViewModel** | `SettingsViewModel` (612줄) |
| **Service** | `ISettingsService`, `ISerialService`, `ILocalizationService`, `XBeeService`, `INetworkTimeService`, `SerialMonitorWindowHost`, `ReleaseNotesWindowHost`, `DashboardViewModel` |
| **Model** | `SerialPortOption`, `PingTimeZoneOption`, `LanguageOption`, `ThemeOption`, `TimeSyncStatus`, `PingTimePayload` |
| **Native deps** | `SettingsCard`/`SettingsExpander`(CommunityToolkit), `DecimalFormatter`+`IncrementNumberRounder`(`Windows.Globalization.NumberFormatting`), `Process.Start("notepad.exe"/"explorer.exe")`, `AppInstance.Restart`, `DispatcherQueueTimer`(1초), `ContentDialog` 코드 생성 |
| **Tauri 접근** | `routes/settings/` 를 섹션 컴포넌트로 분할 + shadcn `Card`/`Accordion`. 파일/폴더 열기는 `tauri-plugin-opener`. 숫자 입력은 `Input type=number` + 0.1 스텝 정규화 유틸. 테마 변경은 CSS 즉시 반영 → **재시작 다이얼로그 제거** |
| **난이도** | **Medium** |
| **Risks** | ① 설정 변경이 `partial void On...Changed` 훅에서 **즉시 `Save()`** 를 호출한다(11곳). 값 클램프 후 재진입 방지 플래그(`_isInitialized`, `_isUpdatingPingSelection`, `_isUpdatingScanRange`)를 쓰는데, React 에서는 controlled input + debounce 로 다시 설계해야 루프가 안 생긴다<br>② `Save()` 실패가 전부 무음(`catch {}`) — 이식 시 토스트 추가 권장<br>③ `SettingsViewModel` 생성자가 `SettingsService.Load()` 를 매번 호출 → 화면 재진입 시 디스크 재로드. store 기반으로 정리<br>④ XBee 전용 연결 필드(`SelectedXBeePort`, `XBeeBaudRate`, `XBeeConnectCommand`)가 VM 에는 있으나 **XAML 에 바인딩되어 있지 않다**(테스트만 참조). 미사용 표면 — 이식 범위에서 제외 판단 필요<br>⑤ `notepad.exe`/`explorer.exe` 하드코딩 |

---

## 6. BackendSettingsPage.xaml — 백엔드 설정

| 항목 | 내용 |
|---|---|
| **화면명** | 백엔드 설정 / 서버 값 관리 |
| **기능** | `CommandBar`(설명 + 결과 메시지 배지 + "서버 값 비교" + "저장")<br>**좌측(서버)**: 서버 선택 카드(데이터 관리 다이얼로그 버튼, Country Code 힌트 `InfoBar`, Country/Store/PC `ComboBox` 3단 캐스케이드, "서버 값 적용" 버튼), 서버 접속 정보 `Expander`(잠금 `InfoBar`, 잠금/수정 토글, Base URL `TextBox`, Bearer Token `PasswordBox`, X-API-Key `PasswordBox`(Peek) + PasswordVault 안내), 서버 상태 `InfoBar`, 서버 오브제 `ListView`<br>**우측(로컬)**: 로컬 PC 설정 카드(설정파일 폴더/파일 열기, Sync Enabled `ToggleSwitch`, Sync Interval `NumberBox`, PC Name/SW Version `TextBox`, 비교 메시지), 스토어·PC 식별자 카드(Store ID/Name/CountryCode/PC ID + 비교 메시지 2개), 오브제 매핑 카드(매핑 수정 버튼 + 3열 `ListView`), 매핑 JSON `Expander`(읽기전용 `TextBox` + 오류/비교 메시지) |
| **XAML path** | `UI/Views/BackendSettingsPage.xaml` |
| **code-behind** | `UI/Views/BackendSettingsPage.xaml.cs` (121줄) |
| **ViewModel** | `BackendSettingsViewModel` (364줄) |
| **Service** | `ISettingsService`, `IBackendServerCatalogClient`, `IBackendSettingsPathProvider` |
| **Model** | `BackendStoreSummaryResponse`, `BackendStoreDetailResponse`, `BackendPcDetailResponse`, `BackendServerObjectSnapshot`, `BackendObjectMappingDisplay`, `BackendServerSnapshot`, `BackendLocalSettingsSnapshot`, `BackendSettingsComparison`, `BackendPcUpdateRequest` |
| **Native deps** | `Process.Start("notepad.exe"/"explorer.exe")`, `App.Current.m_window.Content.XamlRoot`(다이얼로그 부모) |
| **Tauri 접근** | `routes/backend-settings/` 2컬럼 레이아웃. 캐스케이드는 `backendStore` 의 `selectedCountry → selectedStore → selectedPc` 파생 쿼리(TanStack Query 선택 가능). 비밀값은 `type=password` + 표시 토글, **API 키는 존재 여부만 프런트로** 내리도록 개선 |
| **난이도** | **High** |
| **Risks** | ① 3단 캐스케이드에 재진입 억제 플래그(`_suppressStoreCascade`)와 MVVM Toolkit 경고 억제(`#pragma warning disable MVVMTK0034`, 백킹 필드 직접 대입)가 쓰인다(`BackendSettingsViewModel.cs:345-348`). React 에서는 "선택 변경 → 하위 초기화 → fetch" 를 명시적 액션으로 재설계해야 중복 fetch 가 안 생긴다<br>② **API 키 평문이 화면 바인딩까지 노출**된다 — 이식 시 정책 변경 지점<br>③ 매핑 JSON(`Dictionary<int,string>`)을 문자열로 편집/표시하는 이중 경로(`BackendDeviceObjectMappingsText`)가 있어 파싱 실패 처리 필요<br>④ `RefreshMappedServerObjects` 의 "localObjectId == 0 && key 0 없음 → 빈 문자열" 휴리스틱(`:317-319`)은 미묘하다 — 테스트로 고정 후 이식 |

---

## 7. ServerMonitorPage.xaml — 서버 모니터

| 항목 | 내용 |
|---|---|
| **화면명** | 서버 모니터 |
| **기능** | 상단 정보 표(Server URL / Connection Online·Offline / Last success / Last failure / Latest error) + 카운터 카드 4개(Request/Response/Error/Total) + Clear counts 버튼 + 최근 백엔드 트래픽 `ListView`(7열: Time, Phase, Method, Path, Status, Duration, Message) + Copy all / Copy selected |
| **XAML path** | `UI/Views/ServerMonitorPage.xaml` |
| **code-behind** | `UI/Views/ServerMonitorPage.xaml.cs` (87줄) |
| **ViewModel** | `ServerMonitorViewModel` (227줄, `INotifyPropertyChanged` 직접 구현) |
| **Service** | `IBackendTrafficTap`, `ISettingsService` |
| **Model** | `BackendTrafficEntry`, `BackendTrafficSnapshot`, `BackendTrafficCounts`, `ServerTrafficEntryViewModel` |
| **Native deps** | `Clipboard`/`DataPackage`, `DispatcherQueue.TryEnqueue`, `ListView.ScrollIntoView` |
| **Tauri 접근** | `routes/server-monitor/ServerMonitorPage.tsx`. `backend://traffic-changed` 이벤트 구독 + `traffic_backend_entries` 조회. 복사는 `tauri-plugin-clipboard-manager` |
| **난이도** | **Low** |
| **Risks** | ① `SyncTrafficEntries` 는 prefix 일치 검사로 **증분 동기화**한다(`ServerMonitorViewModel.cs:173-212`) — React 에서는 단순 배열 교체로 대체 가능하되 최대 100건이라 성능 문제 없음<br>② TSV 내보내기 포맷(헤더 `Time\tPhase\t…`)을 유지해야 기존 로그와 비교 가능 |

---

## 8. OperatingHoursSyncPage.xaml — 운영시간 동기화

| 항목 | 내용 |
|---|---|
| **화면명** | 운영시간 관리 (Operating Hours Sync) |
| **기능** | 헤더(뒤로 버튼 — **Click 핸들러 없음**, 제목, 설명, 자동동기화 카운트다운 배지)<br>**좌측 SERVER 패널**(초록 액센트): "서버에서 불러오기"/"서버로 전송" 버튼, 스토어 ID 읽기전용 `TextBox`, 원본 출처/상태 pill, 요일 7행 `ItemsRepeater` — 각 행에 오픈/마감 `TimePicker`(12시간제) + 휴무 커스텀 `ToggleButton`(직접 그린 트랙+썸 2개) + 휴무 시 점선 자리표시자<br>**우측 DEVICE 패널**(파랑 액센트): 장치 ID 범위 `NumberBox` 2개, 장치 내비게이션 바(이전/다음 + `#NNN` + 범위 텍스트 + 상태 배지 idle/ok/diff/err), 일괄 진행 `ProgressBar`, 요일 7행 읽기전용 표(diff 행 앰버 하이라이트), 액션 바(전송: 이 장치/전체, 비교: 이 장치/전체) |
| **XAML path** | `UI/Views/OperatingHoursSyncPage.xaml` |
| **code-behind** | `UI/Views/OperatingHoursSyncPage.xaml.cs` (56줄) |
| **ViewModel** | `OperatingHoursSyncViewModel` (665줄) + 보조 VM `OpsHoursDayEditVm`, `OpsHoursDayDisplayVm`, `OpsCompareDeviceResultVm`, `OpsCompareDayDiff` |
| **Service** | `ISettingsService`, `IOperatingHoursSource`, `IOperatingHoursDeviceSyncService`, `ISerialService` |
| **Model** | `OperatingHoursSchedule`, `OperatingHoursDay`, `OperatingHoursDeviceSchedule`, `BackendStoreUpdateRequest`, `BackendStoreOperateTime` |
| **Native deps** | `TimePicker`(WinUI), `DispatcherQueue.CreateTimer`(60초 카운트다운) |
| **Tauri 접근** | `routes/operating-hours/` 2패널. `TimePicker` 는 shadcn 조합 시간 입력(HH:mm, 12/24 표기 옵션). 휴무 토글은 `Switch`. diff 하이라이트는 Tailwind `bg-amber-400/20` |
| **난이도** | **High** |
| **Risks** | ① **체크섬 의미 보존**: `SendToCurrentDevice` 는 `SET_OPERATE_TIME` 응답 체크섬과 로컬 FNV-1a 체크섬을 비교해 성공/실패를 정한다. `BuildScheduleFromServerDays` 는 timezone·modifiedAt 을 `null` 로 두고 체크섬을 계산하므로(`OperatingHoursSyncViewModel.cs:622-629`) 서버에서 불러온 스케줄의 체크섬과 **값이 다르다** — 이 비대칭을 그대로 이식해야 장치 검증이 깨지지 않는다<br>② 요일 라벨/문구가 전부 한국어 하드코딩(`"월"~"일"`, `"휴무"`, `"일치"/"불일치"/"응답 없음"`) — i18n 미적용 화면<br>③ 커스텀 휴무 토글은 `ToggleButton` 내부에 Border/Ellipse 4개를 직접 배치한 구조 → `Switch` 로 단순화 가능<br>④ 헤더 뒤로 버튼이 **동작하지 않는다**(핸들러 미연결, `OperatingHoursSyncPage.xaml:69-71`) — 이식 시 버그 수정 or 현행 유지 결정 필요<br>⑤ `RefreshDeviceDiffs` 는 화면 표시 문자열(`OpenText`)을 `ParseTime` 으로 되돌려 비교한다(`:514-515`) — 문자열 왕복 의존. 이식 시 숫자(분)를 그대로 보관하도록 개선 권장<br>⑥ `#223a2b`, `#173922`, `#1d3149`, `#1d4f86`, `#3b82f6` 등 다크 전용 색이 테마 무관 하드코딩 → Light 테마에서 대비 문제 가능 |

---

## 9. SerialMonitorPage.xaml — 시리얼 모니터 (페이지)

| 항목 | 내용 |
|---|---|
| **화면명** | 시리얼 모니터 |
| **기능** | 툴바(일시정지/재개, Clear, 필터 `ComboBox`(All/Tx/Rx), 자동 스크롤 `ToggleSwitch`, 검색 `TextBox`+이전/다음, Copy all, Save)<br>`Pivot` 3탭<br>**① Serial**: `ScrollViewer`+`ItemsRepeater` — 시각(Consolas)/방향 화살표(↑↓ 색 구분)/hex 라인<br>**② Packets**: 필터 바(파싱 오류 수, 방향/송신ID/수신ID/Command/Status `ComboBox` 5개, 오류만 `ToggleSwitch`) + 좌측 패킷 `ListView`(요약 1줄) + 우측 파싱 오류 + 디코딩 상세 읽기전용 `TextBox`<br>**③ COM Raw**: 캡처 `ToggleSwitch`(기본 OFF) + 설명 + 원시 바이트 `ItemsRepeater`<br>상태바: 연결 표시, TX/RX/Total 카운터(우클릭 → 카운터 초기화 `MenuFlyout`), LIVE/일시정지 표시 |
| **XAML path** | `UI/Views/SerialMonitorPage.xaml` |
| **code-behind** | `UI/Views/SerialMonitorPage.xaml.cs` (121줄) |
| **ViewModel** | `SerialMonitorViewModel` (657줄) |
| **Service** | `ISerialTrafficTap`, `IComRawTrafficTap`, `ILocalizationService` |
| **Model** | `SerialTrafficEntry`, `SerialTrafficCounts`, `PacketItem`, `BinaryPacketDecodeResult`, `BinaryPacketDecoder` |
| **Native deps** | `DispatcherQueueTimer`(75ms flush), `Clipboard`/`DataPackage`, `FileSavePicker`+`InitializeWithWindow`+`FileIO.WriteTextAsync`, `WindowNative.GetWindowHandle`, `ScrollViewer.ChangeView`, `ListView.ScrollIntoView` |
| **Tauri 접근** | `routes/serial-monitor/` + `@tanstack/react-virtual` 3개 리스트. 이벤트 `serial://traffic`, `serial://comraw` 배치 수신. 저장은 `tauri-plugin-dialog` save + `tauri-plugin-fs`. 복사는 clipboard 플러그인 |
| **난이도** | **High** |
| **Risks** | ① **성능**: 10,000행 × 3리스트. 가상화 없이는 즉시 프리즈. 75ms/500건 배칭 전략을 Rust emit 단계로 앞당겨야 한다<br>② **깜빡임 회귀**: 현행 `TrimIfNeeded` 는 "용량 초과 시 컬렉션 전체 재구성 금지" 를 주석으로 명시하고 개별 제거한다(`SerialMonitorViewModel.cs:435-492`). 또 `FilterIndex` 가 일시적으로 `-1` 이 되는 WinUI 특성을 무시하는 가드도 있다(`:225-235`). React 에서는 안정 key + 링버퍼로 자연 해결되지만, 필터 변경 시 전체 재계산 비용을 확인해야 한다<br>③ **필터 값이 한국어 문자열 리터럴**("전체", "↑ 송신", "↓ 수신")로 비교된다(`:400-408`) — 열거형으로 바꿔야 i18n 가능<br>④ 상태바 "연결됨" 은 **하드코딩 텍스트**(실제 연결 상태와 무관, `SerialMonitorPage.xaml:289`)<br>⑤ `CopySelected(object?)` 는 WinUI `SelectedItems` 타입 불확실성 때문에 `IEnumerable` 로 받는다 — React 에서는 불필요<br>⑥ `BinaryPacketDecoder.DecodeHex`(560줄)를 Rust 로 이식해야 패킷 탭이 동작한다 (핵심 진단 기능) |

---

## 10. SerialMonitorWindow.xaml — 시리얼 모니터 창

| 항목 | 내용 |
|---|---|
| **화면명** | 시리얼 모니터 (별도 창) |
| **기능** | `SerialMonitorPage` 를 담는 껍데기 창. Mica 배경, 테마 적용, `AppWindowTitleBar` 색 12종 수동 지정, 제목 지역화 |
| **XAML path** | `UI/Views/SerialMonitorWindow.xaml` (19줄) |
| **code-behind** | `UI/Views/SerialMonitorWindow.xaml.cs` (62줄) |
| **ViewModel** | 없음 (`SerialMonitorPage` 가 자체 VM 해석) |
| **Service** | `ILocalizationService`, `ISettingsService` (테마) |
| **Model** | — |
| **Native deps** | `MicaBackdrop`, `WindowNative.GetWindowHandle`, `Win32Interop.GetWindowIdFromWindow`, `AppWindow.GetFromWindowId`, `AppWindowTitleBar.IsCustomizationSupported()`, 타이틀바 색상 12개 |
| **Tauri 접근** | `WebviewWindow` 두 번째 창(`label: "serial-monitor"`) 또는 단일 창 내 라우트. 창 하나만 유지하는 규칙은 `SerialMonitorWindowHost` 와 동형으로 Rust/TS 에서 라벨 존재 확인 → `setFocus()` |
| **난이도** | **Medium** (멀티 윈도우 + 창 상태 동기화) |
| **Risks** | ① 두 번째 창은 **별도 webview** 이므로 Zustand store 가 공유되지 않는다. 트래픽 이벤트를 두 창에 모두 emit 하거나(중복 비용), 단일 창 라우트로 단순화할지 결정 필요 → **권장: 단일 창 라우트 + 필요 시 나중에 분리**<br>② 타이틀바 색 12종 수동 지정은 CSS 로 전량 대체 |

---

## 11. ReleaseNotesWindow.xaml — 릴리즈 노트 창

| 항목 | 내용 |
|---|---|
| **화면명** | 릴리즈 노트 |
| **기능** | 좌측 버전 `ListView`(버전 + 날짜) + 우측 상세(대형 버전 텍스트 44px, "현재 설치됨" 배지, 날짜, 헤드라인, 구분선, 항목별 원형 아이콘 44px + 제목 + 본문 `ItemsControl`). 1040×760 고정 리사이즈, Mica, 커스텀 타이틀바 |
| **XAML path** | `UI/Views/ReleaseNotesWindow.xaml` |
| **code-behind** | `UI/Views/ReleaseNotesWindow.xaml.cs` (78줄) |
| **ViewModel** | `ReleaseNotesViewModel` (33줄) |
| **Service** | `ISettingsService`(테마), `AppVersionProvider` |
| **Model** | `ReleaseNote`, `ReleaseNoteItem`, `ReleaseNotesCatalog` |
| **Native deps** | `MicaBackdrop`, `ExtendsContentIntoTitleBar`/`SetTitleBar`, `AppWindow.Resize(1040,760)`, `WindowNative`/`Win32Interop`, `Package.Current.Id.Version` |
| **Tauri 접근** | 모달 `Dialog` 또는 `routes/release-notes/`. 카탈로그는 `src/data/release-notes.ts`. 버전은 `getVersion()` |
| **난이도** | **Low** |
| **Risks** | ① 릴리즈 노트가 C# 코드 하드코딩이라 버전마다 코드 수정 필요 → 데이터 파일로 분리 시 "최신 == 앱 버전" 검사 테스트를 함께 이식(`ReleaseNotesCatalogTests`)<br>② Segoe Fluent Icons 글리프 16종(`ReleaseNotesCatalog.cs:17-33`)을 `lucide-react` 로 재매핑 필요<br>③ `Window` 에서는 `x:Bind` 에 `StaticResource` 컨버터를 못 써서 `ToVisibility` 함수 바인딩을 쓴다(WinUI 제약) — Tauri 에선 무의미 |

---

## 12. ScanDialog.xaml — 장치 스캔

| 항목 | 내용 |
|---|---|
| **화면명** | 장치 스캔 |
| **기능** | 시작/종료 ID `NumberBox` 2개 + 진행률 텍스트 + `ProgressBar` + 스캔 시작 버튼(스캔 중 비활성). 완료 시 `RequestClose` → `Hide()` |
| **XAML path** | `UI/Views/ScanDialog.xaml` (23줄) |
| **code-behind** | `UI/Views/ScanDialog.xaml.cs` (36줄) |
| **ViewModel** | `ScanDialogViewModel` (79줄) |
| **Service** | `ISerialService`, `ILocalizationService`, `ISettingsService` |
| **Model** | `Device` |
| **Native deps** | `ContentDialog` + `XamlRoot` 지정 (호출측 `DashboardViewModel.cs:100-106`) |
| **Tauri 접근** | shadcn `Dialog` + `device_scan` 커맨드 + `device://scan-progress` 이벤트 |
| **난이도** | **Low** |
| **Risks** | ① 스캔은 `startId..endId` 를 **순차** ping 한다 (기본 1~10). 범위를 254 까지 넓히면 ping 타임아웃 × 254 만큼 걸린다 — 진행률/취소 UX 를 이식 시 개선 여지<br>② **취소 기능이 없다** — 현행 유지 or 추가 결정 필요<br>③ `DashboardViewModel` 이 VM 안에서 다이얼로그를 생성하는 구조를 React 에서는 화면(컴포넌트) 책임으로 옮겨야 한다 |

---

## 13. BackendRegistrationDialog.xaml — 서버 데이터 등록/수정

| 항목 | 내용 |
|---|---|
| **화면명** | 데이터 관리 (Store → PC → Object 3단계 위저드) |
| **기능** | 단계 표시("단계 N/3") + 각 단계마다 `RadioButton` 2개(기존 선택 / 신규 등록)<br>**Step1 Store**: 기존 선택(`ComboBox` + "수정하기 ▾" → 이름/국가/주소/위도/경도/타임존 `TextBox`) 또는 신규(동일 필드 + 요일 7행 Open/Close `TextBox` `ItemsRepeater`)<br>**Step2 PC**: 기존 선택(+ PC Name / SW Version 수정) 또는 신규<br>**Step3 Object**: 기존 선택(+ 이름, 시작/종료 시각, Schedule Flag `CheckBox`, Operation Status `ComboBox`(PLAY/STOP/REPEAT), 펌웨어 Board ID/Type/Version) 또는 신규<br>내비게이션(← 이전 / 다음 → / 완료 ✓) + `ProgressRing` + 상태 메시지 |
| **XAML path** | `UI/Views/BackendRegistrationDialog.xaml` |
| **code-behind** | `UI/Views/BackendRegistrationDialog.xaml.cs` (20줄) |
| **ViewModel** | `BackendRegistrationViewModel` (513줄) + `OperateTimeEntry` |
| **Service** | `IBackendServerCatalogClient` |
| **Model** | `BackendStoreSummaryResponse`, `BackendStoreDetailResponse`, `BackendPcDetailResponse`, `BackendObjectDetailResponse`, `BackendStoreCreateRequest`, `BackendStoreUpdateRequest`, `BackendPcCreateRequest`, `BackendPcUpdateRequest`, `BackendObjectCreateRequest`, `BackendObjectUpdateRequest`, `BackendTimeRange`, `BackendFirmwareVersion`, `BackendStoreOperateTime`, `RegistrationResult` |
| **Native deps** | `ContentDialog` + `XamlRoot` |
| **Tauri 접근** | shadcn `Dialog` + 스텝 상태를 `registrationStore` 또는 `useReducer`. 유효성은 `zod` + `react-hook-form` 으로 `CanGoNext` 대체 |
| **난이도** | **High** |
| **Risks** | ① 단계별 유효성이 `CanGoNext()` 의 큰 `switch` 식(모드 × 단계 6분기, `BackendRegistrationViewModel.cs:213-232`)으로 표현된다. 위도/경도는 `InvariantCulture` 파싱 — **로케일 의존 버그 방지를 위해 이식 시에도 invariant 유지**<br>② 각 단계 진행 시 **서버 쓰기가 실제로 일어난다**(create/update). 중간 실패 시 `_resolvedStoreId`/`_resolvedPcId` 만 남고 롤백이 없다 → 부분 생성 상태가 서버에 남는 기존 동작을 그대로 이식할지 판단 필요<br>③ "수정하기" 는 원본 값과 비교해 변경분이 있을 때만 PUT 한다(`HasAnyStoreEdit` 는 스냅샷 비교, `HasAnyPcEdit`/`HasAnyObjectEdit` 는 "빈 값이 아님" 검사 — **의미가 서로 다르다**). 이 비일관성을 인지하고 이식<br>④ `IsSelectMode`/`IsNewMode` 가 서로 반대인 양방향 프로퍼티라 `RadioButton` 2개가 같은 상태를 공유한다 |

---

## 14. BackendObjectMappingDialog.xaml — 오브제 매핑 수정

| 항목 | 내용 |
|---|---|
| **화면명** | 오브제 매핑 수정 |
| **기능** | 설명 2줄 + 헤더(서버 오브제 / WinUI 로컬 ID) + 서버 오브제 행 `ItemsRepeater`(표시명, objectId, Local ID `TextBox`) + "현재 서버 목록에 없음" 섹션(동일 구조) + 검증 메시지. 저장 클릭 시 `TryBuildMappings` 실패하면 `args.Cancel = true` |
| **XAML path** | `UI/Views/BackendObjectMappingDialog.xaml` |
| **code-behind** | `UI/Views/BackendObjectMappingDialog.xaml.cs` (27줄) |
| **ViewModel** | `BackendObjectMappingEditorViewModel` (112줄) + `BackendObjectMappingEditorRow` |
| **Service** | (VM 이 `ISettingsService` 값 주입받아 생성됨 — `BackendSettingsViewModel.CreateObjectMappingEditorViewModel`) |
| **Model** | `BackendServerObjectMappingSource`, `BackendObjectMappingEditorRow` |
| **Native deps** | `ContentDialog` `PrimaryButtonClick` 취소 패턴 |
| **Tauri 접근** | shadcn `Dialog` + 폼. 저장 전 검증은 `zod` |
| **난이도** | **Low** |
| **Risks** | ① 빈 Local ID = **매핑 삭제** 의미 (`TryBuildMappings` 가 빈 값을 skip) — 이 규칙을 UI 문구와 함께 유지<br>② 숫자 아님 / 중복 ID 검증 메시지 2종 유지 |

---

## 15. BackendApiKeyPromptDialog.xaml — API 키 입력

| 항목 | 내용 |
|---|---|
| **화면명** | 서버 API 키 설정 (앱 첫 실행 프롬프트) |
| **기능** | 안내 `InfoBar` + X-API-Key `PasswordBox`(Peek, 로드 시 포커스) + 안내 문구. "저장" / "나중에". 저장 시 `SettingsService.BackendApiKey` 설정 후 `Save()` → PasswordVault 저장 |
| **XAML path** | `UI/Views/BackendApiKeyPromptDialog.xaml` |
| **code-behind** | `UI/Views/BackendApiKeyPromptDialog.xaml.cs` (22줄) |
| **ViewModel** | `BackendApiKeyPromptViewModel` (15줄) |
| **Service** | 호출측 `App.xaml.cs:49-59` 가 `ISettingsService` 사용 |
| **Model** | — |
| **Native deps** | `ContentDialog` + `XamlRoot` (`App` 이 `FrameworkElement.Loaded` 를 기다려 `XamlRoot` 를 확보하는 `WaitForXamlRootAsync` 우회, `App.xaml.cs:66-88`) |
| **Tauri 접근** | shadcn `Dialog`, 앱 부트 시 `api_key_get_presence` → 없으면 표시. `XamlRoot` 대기 우회 코드는 **전부 불필요** |
| **난이도** | **Low** |
| **Risks** | ① "나중에" 선택 시 백엔드 백그라운드 서비스가 기동되지 않는 동작을 유지해야 한다(`App.xaml.cs:60-63`)<br>② 저장 실패가 무음(`BackendApiKeyStore` 전체 `catch {}`) — 키가 저장되지 않아도 사용자는 성공으로 오인한다. 이식 시 개선 권장 |

---

## 16. OperatingHoursCompareDialog.xaml — 운영시간 비교 결과

| 항목 | 내용 |
|---|---|
| **화면명** | 장치 비교 결과 (단일/일괄) |
| **기능** | 요약 카드 4개(검사 장치 / 일치 / 불일치 / 응답 없음) + 장치별 결과 `ItemsRepeater`(행 헤더 버튼: `#NNN`, 상태 태그 pill, 요약 텍스트, diff 있을 때 chevron → 탭하면 확장) + 확장 시 요일별 diff 표(요일 / 서버(UI) → 장치 / 차이 항목, diff 행 앰버 하이라이트) + 하단 요약 문구 |
| **XAML path** | `UI/Views/OperatingHoursCompareDialog.xaml` |
| **code-behind** | `UI/Views/OperatingHoursCompareDialog.xaml.cs` (15줄) |
| **ViewModel** | `OperatingHoursSyncViewModel` 을 **공유** (생성자 주입) |
| **Service** | (VM 경유) `ISerialService` |
| **Model** | `OpsCompareDeviceResultVm`, `OpsCompareDayDiff`, `DeviceCompareStatus` |
| **Native deps** | `ContentDialog` + `XamlRoot` (`OperatingHoursSyncPage.xaml.cs:29`) |
| **Tauri 접근** | shadcn `Dialog` + `Accordion`(장치별 확장). diff 색은 Tailwind |
| **난이도** | **Medium** |
| **Risks** | ① chevron 글리프가 `ChevronGlyph` 프로퍼티의 **비가시 Segoe 글리프 문자 리터럴**(`OperatingHoursSyncViewModel.cs:152`)로 들어있다 — 소스에서 문자가 보이지 않으므로 `lucide-react` `ChevronDown`/`ChevronRight` 로 명시 교체<br>② 상태 태그/요약 문구 전부 한국어 하드코딩<br>③ 다이얼로그가 페이지 VM 을 공유하므로, React 에서는 `operatingHoursStore` 를 함께 읽는 형태로 자연 대응 |

---

## 17. SlideToUnlockControl.xaml — 슬라이드-투-언락 (UserControl)

| 항목 | 내용 |
|---|---|
| **화면명** | 릴레이 안전 잠금 해제 컨트롤 |
| **기능** | 트랙 + 드래그 썸(48px) + 힌트 텍스트("▶ 밀어서 잠금 해제" / "잠금 해제됨 — 릴레이 제어 가능") + 무한 반복 셔머 스윕 애니메이션(2.4초, -180→460). 끝까지(최대-6px) 밀면 `Unlocked` 이벤트 발생. 놓으면 원위치 복귀. `IsUnlocked` `DependencyProperty` |
| **XAML path** | `UI/Controls/SlideToUnlockControl.xaml` (90줄) |
| **code-behind** | `UI/Controls/SlideToUnlockControl.xaml.cs` (169줄) |
| **ViewModel** | 없음 (`DependencyProperty` + 이벤트). 소비자는 `DeviceDetailPage.xaml:680-682` |
| **Service** | — |
| **Model** | — |
| **Native deps** | `Storyboard`/`DoubleAnimation`(`EnableDependentAnimation=true`), `Canvas.SetLeft`, `CapturePointer`/`ReleasePointerCapture`, `PointerPressed/Moved/Released/CaptureLost`, `Resources.ThemeDictionaries` 조회 |
| **Tauri 접근** | `components/SlideToUnlock.tsx` — Pointer Events API (`setPointerCapture`) + `transform: translateX()`. 셔머는 CSS keyframes. 상태는 props(`unlocked`) + `onUnlock` 콜백 |
| **난이도** | **Medium** |
| **Risks** | ① **안전 기능이다.** 임계값(끝에서 6px 이내), 미달 시 원위치 복귀, `PointerCaptureLost` 시 리셋 동작을 모두 재현해야 오조작 방지 목적이 유지된다<br>② 썸 아이콘 글리프가 비가시 문자 리터럴(`SlideToUnlockControl.xaml.cs:60,70`)<br>③ 힌트 문구가 한국어 하드코딩<br>④ 폭 변화(`RootGrid_SizeChanged` → `_maxThumbX`) 반영 필요 — 반응형 레이아웃에서 `ResizeObserver` 로 대체 |
