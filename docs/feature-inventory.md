# Feature Inventory — ViewModel / Service / Model 관계 및 기능 전수

[architecture.md](./architecture.md) 가 "구조", [xaml-inventory.md](./xaml-inventory.md) 가 "화면"을
다룬다. 이 문서는 **기능 단위**로 ViewModel ↔ Service ↔ Model 의 실제 의존 관계와
DI 등록 수명, 그리고 사용자 관점 동작을 정리한다. [migration-status.md](./migration-status.md) 의
행 하나하나가 여기의 항목에 대응한다.

---

## 1. DI 등록 전수 (`App.xaml.cs:97-158`)

### Views

| 타입 | 수명 |
|---|---|
| `MainWindow` | Singleton |
| `DashboardPage`, `SettingsPage`, `DeviceDetailPage`, `SerialMonitorWindow`, `ReleaseNotesWindow`, `ServerMonitorPage`, `OperatingHoursSyncPage` | Transient |

> `BackendSettingsPage`, `ScanDialog`, `BackendRegistrationDialog`, `BackendObjectMappingDialog`,
> `BackendApiKeyPromptDialog`, `OperatingHoursCompareDialog` 는 **DI 미등록**이며
> `new` 또는 `Frame.Navigate(typeof(...))` 로 생성된다.

### Core Services (전부 Singleton)

| 인터페이스 | 구현 | 비고 |
|---|---|---|
| `IComRawTrafficTap` | `ComRawTrafficTap` | 등록 순서 주의: `XBeeService` 보다 먼저 |
| (구상) `XBeeService` | `XBeeService` | 인터페이스 없이 구상 타입 등록 — `SerialService`, `SettingsViewModel` 이 직접 의존 |
| `ISerialService` | `SerialService` | `XBeeService` 의존 |
| `ISerialTrafficTap` | `SerialTrafficTap` | |
| `ISettingsService` | `SettingsService` | |
| `INetworkTimeService` | `NetworkTimeService` | |
| `IBackendApiKeyStore` | `BackendApiKeyStore` | |
| (구상) `HttpClient` | 팩토리, Timeout 15s | 공용 인스턴스 |
| `IBackendSettingsPathProvider` | `BackendSettingsPathProvider` | |
| `IBackendObjectIdResolver` | `BackendObjectIdResolver` | |
| `IBackendMonitoringService` | `BackendMonitoringService` | |
| `IBackendPowerSseService` | `BackendPowerSseService` | 자체 `HttpClient`(무한 타임아웃) 생성 |
| `IBackendServerCatalogClient` | `BackendServerCatalogClient` | |
| `IBackendDashboardSyncService` | `BackendDashboardSyncService` | |
| `IBackendTrafficTap` | `BackendTrafficTap` | |
| `IOperatingHoursCache` | `OperatingHoursCache` | |
| `IOperatingHoursSource` | `OperatingHoursSource` | |
| `IOperatingHoursDeviceSyncService` | `OperatingHoursDeviceSyncService` | |
| `IOperatingHoursAutoSyncService` | `OperatingHoursAutoSyncService` | |
| `ILocalizationService` | `LocalizationService` | |

미등록 인터페이스: `IXBeeTransport` (`Core/Interfaces/IXBeeTransport.cs`) — `XBeeDevice` 가
구현하지만 DI 를 거치지 않고 `XBeeService` 내부에서 `new XBeeDevice(...)` 된다.

### ViewModels

| 타입 | 수명 | 비고 |
|---|---|---|
| `DashboardViewModel` | **Singleton** | 장치 목록의 사실상 전역 store |
| `SettingsViewModel` | Transient | 단 `MainWindow`(Singleton) 가 하나를 보유 |
| `DeviceDetailViewModel`, `BackendSettingsViewModel`, `ScanDialogViewModel`, `SerialMonitorViewModel`, `ServerMonitorViewModel`, `OperatingHoursSyncViewModel`, `ReleaseNotesViewModel` | Transient | |
| `BackendRegistrationViewModel`, `BackendObjectMappingEditorViewModel`, `BackendApiKeyPromptViewModel` | 미등록 (`new`) | 인자 필요 |

### Window Hosts (Singleton)

`SerialMonitorWindowHost`, `ReleaseNotesWindowHost` — 각 창을 **최대 1개만** 유지하고
이미 열려 있으면 `Activate()` 로 앞으로 가져온다. `Closed` 에서 참조를 `null` 로 돌린다.

---

## 2. ViewModel → Service → Model 관계도

```
MainWindow ──────────────► SettingsViewModel (ConnectionViewModel)
  │                            │
  ├─ ISerialTrafficTap ────────┤
  ├─ IBackendTrafficTap        │
  ├─ IBackendPowerSseService   │
  ├─ IOperatingHoursAutoSync   │
  ├─ SerialMonitorWindowHost   │
  ├─ ReleaseNotesWindowHost    │
  └─ ISettingsService          │
                               │
DashboardPage ──► DashboardViewModel(S)
                   ├─ ISerialService ──────────┐
                   ├─ IBackendDashboardSync ───┼─► IBackendMonitoringService ─► HttpClient
                   ├─ ISettingsService         │        └─ IBackendObjectIdResolver
                   ├─ INetworkTimeService      │        └─ IBackendTrafficTap
                   └─ ILocalizationService     │
                                               │
DeviceDetailPage ► DeviceDetailViewModel        │
                   ├─ ISerialService ──────────┤
                   ├─ ISettingsService         │
                   └─ ILocalizationService     │
                                               │
SettingsPage ────► SettingsViewModel            │
                   ├─ ISettingsService         │
                   ├─ ISerialService ──────────┤
                   ├─ ILocalizationService     │
                   ├─ XBeeService (구상) ──────┤
                   ├─ INetworkTimeService      │
                   ├─ DashboardViewModel(S)    │   ← VM → VM 직접 의존 (자동연결 후 스캔)
                   └─ *WindowHost ×2           │
                                               │
BackendSettingsPage ► BackendSettingsViewModel  │
                   ├─ ISettingsService         │
                   └─ IBackendServerCatalogClient ─► HttpClient, IBackendTrafficTap
                        └─ (dialog) BackendRegistrationViewModel
                        └─ (dialog) BackendObjectMappingEditorViewModel
                                               │
ServerMonitorPage ► ServerMonitorViewModel      │
                   ├─ IBackendTrafficTap ──────┤
                   └─ ISettingsService         │
                                               │
OperatingHoursSyncPage ► OperatingHoursSyncViewModel
                   ├─ ISettingsService         │
                   ├─ IOperatingHoursSource ───┼─► IBackendServerCatalogClient
                   │                           │   └─ IOperatingHoursCache (파일)
                   ├─ IOperatingHoursDeviceSyncService ─► ISerialService
                   └─ ISerialService ──────────┤
                                               │
SerialMonitorPage ► SerialMonitorViewModel      │
                   ├─ ISerialTrafficTap        │
                   ├─ IComRawTrafficTap        │
                   └─ ILocalizationService     │
                                               │
ReleaseNotesWindow ► ReleaseNotesViewModel (AppVersionProvider, ReleaseNotesCatalog)
ScanDialog ────────► ScanDialogViewModel ───────┘

ISerialService (SerialService)
  ├─ ISettingsService          (타임아웃, 가상모드, 타임존)
  ├─ ISerialTrafficTap         (TX/RX hex 기록)
  ├─ XBeeService ──► XBeeDevice ──► SerialPortWrapper ──► IComRawTrafficTap
  │                   │              └─ System.IO.Ports.SerialPort
  │                   ├─ SessionManager
  │                   ├─ FragmentReceiver  (CRC16, NACK, 재조립)
  │                   └─ FragmentTransmitter (분할, 재전송, DONE 대기)
  ├─ INetworkTimeService       (PING 시각 페이로드)
  ├─ VirtualDeviceManager      (가상모드, 내부 new)
  └─ DeviceCommandGate         (장치별 세마포어, 내부 new)
```

주목할 결합:

- **`SettingsViewModel` → `DashboardViewModel`**: 마지막 포트 자동연결 성공 후
  설정 범위로 스캔을 트리거한다 (`SettingsViewModel.cs:537-540`). VM 간 직접 호출.
  Tauri 에서는 `serial://connection-changed` 이벤트 → `deviceStore.scanRange()` 로 분리한다.
- **`SerialService` → `VirtualDeviceManager` 내부 `new`** (`SerialService.cs:54`):
  가상 모드 전환이 서비스 내부 분기라 DI 로 교체할 수 없다. Rust 에서는
  `enum Transport { Real(XBeeLink), Virtual(VirtualDevice) }` 로 명시화한다.
- **`XBeeService` 가 인터페이스 없이 구상 등록**: `SettingsViewModel` 이 `Address64`,
  `SetDispatcherQueue`, `ConnectAsync`, `Disconnect`, `IsConnected` 를 직접 쓴다.

---

## 3. Models 전수

| 파일 | 타입 | 성격 | 비고 |
|---|---|---|---|
| `Core/Models/Device.cs` | `Device`(ObservableObject), `MotionState`, `DeviceCardStatus` | 변경 통지 + 계산 프로퍼티 `CardStatus`, `MotionProgress` | `Motors: ObservableCollection<MotorState>` |
| `Core/Models/MotorState.cs` | `MotorState`(ObservableObject) | `Position`(raw) ↔ `AnglePosition`(각도) 양방향 변환 + 클램프, `DisplayId`, `PositionDisplay`, `IsError` | 이식 필수 로직 |
| `Core/Models/FileSystemItem.cs` | `FileSystemItem`(ObservableObject) | 트리 노드. `Depth`, `ParentIndex`, `Children`, `Icon` 글리프 | |
| `Core/Models/SerialTrafficEntry.cs` | `SerialTrafficDirection`, `SerialTrafficCounts`, `SerialTrafficEntry` | 표시 파생값 `Prefix`, `TimestampText`, `DirectionArrow`, `DisplayLine` | 로그 포맷 정의 |
| `Core/Models/BackendTrafficEntry.cs` | `BackendTrafficEntry`, (phase enum) | HTTP 트래픽 1건 | |
| `Core/Models/FirmwareStatusProjection.cs` | `FirmwareStatusProjection` | `PongStatus` → `Device` 필드 투영 + 상태 문구(가상모드 접미사) | |
| `Core/Models/FileContent.cs` | `FileContent` | **앱 코드에서 미참조** (`Verification/Program.cs` 만 사용) | 레거시 |
| `Core/Models/SerialMessage.cs` | `SerialMessage` | JSON 프로토콜 잔재 | 레거시 |
| `Core/Models/ReleaseNote.cs` | `ReleaseNote`, `ReleaseNoteItem` | 릴리즈 노트 데이터 | |
| `Core/Motors/MotorStatePatch.cs` | `MotorStatePatch` | 부분 갱신 DTO | |
| `Core/Motors/MotorStateMerger.cs` | `MotorStateMerger.Apply` | 존재 시 patch, 없으면 추가 | |
| `Core/OperatingHours/OperatingHoursSchedule.cs` | `OperatingHoursSchedule`, `OperatingHoursDay`, `OperatingHoursDeviceSchedule` | FNV-1a 32bit 체크섬, `FromStoreDetail`, `IsClosed`(00:00~00:00) | |
| `Core/Backend/BackendDtos.cs` | 요청/응답 record 19종 | `[JsonPropertyName]` snake_case | |
| `Core/Backend/BackendServerSnapshot.cs` | `BackendServerSnapshot`, `BackendServerObjectSnapshot`, `BackendLocalSettingsSnapshot`, `BackendServerObjectMappingSource`, `BackendObjectMappingDisplay` | 비교용 스냅샷 | |
| `Core/Backend/BackendSettingsComparison.cs` | `BackendSettingsComparison.Compare` | 필드별 차이 메시지 | |
| `Core/Backend/BackendDeviceMapper.cs` | `CreateObjectLog` | `Device` → `BackendObjectLogRequest`. `PowerStatus`, `OperationStatus`(Playing→PLAY), 오류 모터 → `error_data` | `PowerConsumption` 은 항상 `null` |
| `Core/Protocol/*` | `BinaryCommand`(14), `ResponseStatus`, `BinaryMotorType`(7), `BinaryMotorStatus`(4), `BinaryMotionAction`(5), `BinaryPowerAction`(3), `BinaryErrorCode`(8), `BinaryPingState`(5), `BinaryProtocolConst`, `RequestHeader`, `ResponseHeader`, `PongStatus`, `PingTimePayload` | 프로토콜 정의 | `docs/protocols/binary-protocol-spec.md` 가 단일 기준 |
| `Core/Link/*` | `FragmentProtocol`, `FragmentType`, `FragmentHeader`, `NackMessage`, `DoneMessage`, `Crc16`, `SessionManager` | 링크 계층 | |
| `Core/Transport/ApiFrameTypes.cs` | `ApiFrameType`, `ApiConstants`, `DeliveryStatus`(17), `TxRequestFrame`, `RxPacketFrame`, `ExplicitRxFrame`, `TxStatusFrame`, `AtCommandResponseFrame`, `ApiFrame` | XBee 프레임 | |
| `Core/Utilities/*` | `SntpPacket`, `BackendTrafficState`/`Snapshot`/`Counts`, `SerialTrafficIndicatorState`/`Snapshot`, `SerialPortDeviceInfo`/`Option`/`Display`/`DeviceInfoProvider`, `AppVersionText`, `ReleaseNotesCatalog`, `MotionFileSummary`, `SettingValueConverter`, `DeviceStatusRefreshPolicy` | 유틸 | |

---

## 4. 기능별 상세

### 4.1 시리얼 연결 / 포트 관리

- 포트 열거: `SerialPort.GetPortNames()` → `SerialPortDisplay.CreateOption(portName, null)`
  (`SettingsViewModel.cs:470-484`). **레지스트리 기반 장치명 조회는 호출되지 않는다**
  (`deviceInfo: null`) — `SerialPortDeviceInfoProvider` 는 테스트에서만 참조된다.
- 연결: `SerialService.ConnectAsync` → 가상모드면 플래그만 세움, 아니면
  `XBeeService.ConnectAsync(port, baud)` → `XBeeDevice.ConnectAsync` →
  `SerialPortWrapper.Open` (115200 8N1, ReadTimeout 100ms, 버퍼 16KB) → `AT SH`/`AT SL` 로
  자기 주소 획득.
- 마지막 포트 자동연결: 설정 ON + 가상모드 아님 + 저장된 포트가 현재 목록에 존재할 때만
  시도, 성공 시 설정 범위 스캔까지 진행 (`SettingsViewModel.cs:486-500`).
- 연결 상태 표시: `MainWindow` PaneFooter 플러그 아이콘 + 툴팁, 설정 화면 배지.

### 4.2 장치 스캔 / 상태 폴링

- 수동 스캔: `ScanDialog` → `ScanDialogViewModel.StartScanAsync` → `startId..endId` 순차
  `PingDeviceAsync`, 진행률 계산, 완료 시 다이얼로그 자동 닫힘 → `DashboardViewModel` 이
  `FoundDevices` 를 받아 목록 교체.
- 자동 스캔: 자동연결 성공 직후 `ScanConfiguredRangeAsync(ScanStartId, ScanEndId)`.
- 목록 교체 시 `ApplyDeviceNames` 로 `BackendDeviceObjectMappings` + `BackendServerObjects`
  를 조회해 장치 이름을 채운다 (`DashboardViewModel.cs:134-148`).
- 상태 폴링: `IsPeriodicPingEnabled` && 장치 존재 시 `PingIntervalSeconds` 주기로
  전 장치 순차 ping. 응답 없으면 `ApplyDisconnectedStatus` — 연결 해제 + `PowerStatus=OFF` +
  `MotionState=Stopped` + 모터 목록을 `Type="DEVICE", Status="Disconnected"` 단일 항목으로 치환.
- 백엔드 동기화 연동: 목록 교체 시 `IBackendDashboardSyncService.ReplaceDevices` + `Start()`.

### 4.3 장치 제어 (모션 / 모터 / 전원 / 오류)

| 동작 | 커맨드 | 인코더 |
|---|---|---|
| 재생 / 정지 / 일시정지 / 반복재생 / 탐색 | `MotionCtrl`(0x04) | `BinarySerializer.EncodeMotionCtrl(action[, seconds])` |
| 모터 위치 이동 | `Move`(0x03) | `EncodeMove(host, tar, motorId, position)` |
| 전원 ON/OFF | `PowerCtrl`(0x05) | `EncodePowerCtrl(action)` |
| 오류 클리어 | `ErrorClear`(0x06) | `EncodeErrorClear` |
| 모터 목록 / 상태 | `GetMotors`(0x10) / `GetMotorState`(0x11) | 페이로드 없음 |
| 상태 조회 | `Ping`(0x01) → `Pong`(0x02) | `EncodePing(PingTimePayload)` |

모든 제어 명령 후 `RefreshDeviceStatusForDeviceAsync` 로 즉시 ping 하여 상태를 갱신한다.
릴레이(전원)는 슬라이드 해제 + 15초 자동 재잠금 가드 하에서만 실행 가능하다.

### 4.4 장치 파일 관리 (펌웨어 설정 파일)

| 동작 | 커맨드 | 검증 |
|---|---|---|
| 목록 | `GetFiles`(0x20) | `ParseGetFilesResponse` → `ParentIndex` 로 트리 복원 |
| 읽기 | `GetFile`(0x21) | `FirmwareFileTruncationCheck.Inspect(선언크기, 수신바이트)` → 잘림 시 저장 차단 |
| 저장 | `SaveFile`(0x22) | `FirmwareFileContentFormatting.NormalizeLineEndingsForDevice` + `FirmwareFileRequestValidation.Validate`(path ≤127B, content ≤2047B) → `SaveFileResponseProjection.Evaluate` |
| 검증 | `VerifyFile`(0x23) | 응답 경로 일치 확인 후 `ParseVerifyFileResponse` → 일치/불일치 다이얼로그 |

파일 목록 로드 시 `MotionFileSummary.CountMotionDataFiles` 로 모션 데이터 개수를 집계해
개요 탭에 표시한다. 총 재생시간·생성일은 초기화만 하고 실제 값은 채우지 않는다
(`DeviceDetailViewModel.cs:726-732`) — 개요 탭의 "총 재생시간 / 생성일" 은 ping 응답의
`MotionTotalTime` 이 없으면 `Unavailable` 로 표시된다.

### 4.5 백엔드 REST 카탈로그 (Store / PC / Object)

- 조회 캐스케이드: Country → `GET /stores?country_code` → Store 선택 →
  `GET /stores/{id}/detail` → PC 목록 → PC 선택 → `Objects` 스냅샷.
- 등록/수정 위저드(3단계)에서 실제 create/update 호출. 단계별 부분 성공 가능(롤백 없음).
- 로컬 설정 비교: `BackendSettingsComparison.Compare(serverSnapshot, localSnapshot)` →
  필드별 메시지(StoreCountryCode, PcId, SwVersion, DeviceObjectMappings).
- 저장 시 `PUT /stores/{id}/pcs/{pcId}` 로 PC 메타데이터(이름, SW 버전) 보고.

### 4.6 백엔드 모니터링 (장치 로그 업로드)

`BackendDashboardSyncService` 가 `BackendSyncIntervalSeconds`(기본 5초)마다 장치 목록을
순회하며 `BackendMonitoringService.SendObjectLogAsync` 호출 →
`POST /v1/service/objects/{objectId}/logs`. 매핑되지 않은 장치는 건너뛴다
(`BackendObjectIdResolver.ResolveObjectId` 가 `null`). 동기화 비활성 시 즉시 반환.

### 4.7 백엔드 전원 명령 수신 (SSE)

매핑된 objectId 마다 `GET /v1/service/objects/{objectId}/power` SSE 구독.
이중 인코딩 JSON 파싱 → `power_action`/`power_status` → `BinaryPowerAction` →
해당 장치로 `POWER_CTRL` 즉시 전송. 연결 끊기면 5초 후 재연결. 전 과정이
`BackendTrafficTap` 에 기록되어 서버 모니터에 표시된다.

### 4.8 운영시간 동기화

```
서버(GET /stores/{id}/detail.operate_times)
   └─ 실패 시 → operating-hours-cache.json 폴백
        ↓ OperatingHoursSchedule.FromStoreDetail (요일 7개 정규화, FNV-1a 체크섬)
   UI 편집(요일별 오픈/마감/휴무)
        ├─ 서버로 전송: GET detail → PUT /stores/{id} (operate_times 포함) → 재로드
        ├─ 이 장치에 보내기: SET_OPERATE_TIME(0x30) → 응답 체크섬 == 로컬 체크섬 검증
        ├─ 전체 전송: OperatingHoursDeviceSyncService.SyncRangeAsync(start..end)
        ├─ 이 장치와 비교 / 전체 비교: GET_OPERATE_TIME(0x31) → 요일별 diff 표
        └─ 자동 동기화: OperatingHoursAutoSyncService, 매시 정각 (서버 로드 → 범위 전송)
```

> **Superseded (2026-11-09, 2cb5840):** 위 "자동 동기화"(시작 직후와 매시 정각에 범위 전송)는 WinUI 의 동작이고
> Tauri 포트에서는 **의도적으로 제거**됐다. 운영시간은 "이 장치에 보내기"/"전체 전송"을 눌렀을 때만 장치에
> 쓰인다 (`architecture.md` §9 #4, `parity-checklist.md`).

`IsClosed` 판정은 "오픈 0분 && 마감 0분" 이다 (`OperatingHoursDay.IsClosed`).
장치에 보낼 때 휴무는 `(0, 0)` 으로 인코딩된다.

### 4.9 시간 동기화 (SNTP)

`NetworkTimeService` 가 앱 시작 즉시 + 1시간 주기로 `time.windows.com` →
`pool.ntp.org` → `time.google.com` 순차 시도. **PC 시계를 바꾸지 않고 보정값만 보관**하며
`UtcNow = 시스템UTC + correction` 을 노출한다. 전부 실패하면 마지막 보정값 유지(없으면 0).
`TimeSyncStatus(IsSynchronized, SyncedServer, LastSyncUtc, CorrectionOffset, LastError)` 를
`StatusChanged` 이벤트로 알리고, 대시보드 배지 / 설정 화면 카드가 이를 표시한다.
PING 페이로드의 시각은 이 보정 UTC + 선택 타임존(IANA, DST 자동)으로 만든다.

### 4.10 설정 / 영속화

| 저장 대상 | 위치 | 키/필드 |
|---|---|---|
| 앱 설정 | `<LocalAppData>/app-settings.json` | LastComPort, LastBaudRate, Theme, IsVirtualModeEnabled, IsLastPortAutoConnectEnabled, Language, ResponseTimeoutSeconds, IsPeriodicPingEnabled, PingIntervalSeconds, PingCountryCode, PingUtcOffsetMinutes, ScanStartId, ScanEndId, PingTimeZoneId |
| 백엔드 설정 | `<LocalAppData>/backend-settings.json` | IsBackendSyncEnabled, BackendBaseUrl, BackendBearerToken, BackendStoreId/Name/CountryCode, BackendPcId/PcName, BackendSoftwareVersion, BackendDeviceObjectMappings, BackendServerObjects, BackendSyncIntervalSeconds |
| 운영시간 캐시 | `<LocalAppData>/operating-hours-cache.json` | `OperatingHoursSchedule` 직렬화 |
| API 키 | Windows PasswordVault | resource `AnimatronicsControlCenter.BackendApi`, user `X-API-Key` |
| 레거시 | `ApplicationData.LocalSettings` | JSON 파일이 없을 때만 읽는 폴백 (`SettingsService.cs:128-159`) |

`<LocalAppData>` 실제 경로: MSIX 실행 시 `ApplicationData.Current.LocalFolder.Path`
(패키지 컨테이너), 실패 시 `%LOCALAPPDATA%\AnimatronicsControlCenter`.

마이그레이션 로직 1건: `PingTimeZoneId` 가 없는 구 설정은
`PingTimeZoneCatalog.FindByLegacyOffsetOrDefault(countryCode, utcOffsetMinutes)` 로
타임존 ID 를 추론한다 (`SettingsService.cs:242-243`).

### 4.11 진단 / 모니터링

§architecture 7 참조. 탭 3개(`SerialTrafficTap` 10,000 / `ComRawTrafficTap` 10,000 /
`BackendTrafficTap` 100) + 패킷 디코더 + 클립보드/파일 내보내기.

### 4.12 지역화

`ILocalizationService.GetString(key)` → `ResourceManager` MainResourceMap "Resources" 서브트리.
키에 `.` 이 있으면 `/` 로 치환 재시도(x:Uid 스타일 키 지원, `LocalizationService.cs:56-64`).
`SetLanguage` 는 `CultureInfo.CurrentUICulture` + `ApplicationLanguages.PrimaryLanguageOverride`
를 함께 설정하고 `LanguageChanged` 를 발생시킨다. `LocalizedStrings` 래퍼가
`PropertyChanged("Item[]")` 와 `Code` 를 알려 x:Bind 를 갱신시키고,
`MainWindow.UpdateLanguage()` 가 현재 페이지를 재탐색한다.

**미적용 영역**: `OperatingHoursSyncPage`/`OperatingHoursCompareDialog`,
`BackendSettingsPage`, `BackendRegistrationDialog`, `BackendObjectMappingDialog`,
`BackendApiKeyPromptDialog`, `DeviceDetailPage` 전원 탭 일부, `SerialMonitorPage` 필터 값,
`SlideToUnlockControl` 문구 — 한국어 하드코딩.

### 4.13 테마

`Theme` 설정값 `Default|Light|Dark` → `AppThemeHelper.ToElementTheme` →
각 창의 `RootGrid.RequestedTheme`. 창별로 `ApplyTheme()` 을 호출해야 반영되며
(`MainWindow.ApplyTheme`, `SerialMonitorWindowHost.ApplyTheme`, `ReleaseNotesWindowHost.ApplyTheme`),
완전 적용을 위해 **앱 재시작을 사용자에게 권한다**(`AppInstance.Restart`).
`ActualThemeChanged` 로 코드 생성 브러시를 다시 계산하는 곳이 4군데 있다.

### 4.14 가상 장치 모드

`IsVirtualModeEnabled` ON → `SerialService` 가 실제 전송 없이
`VirtualDeviceManager.ProcessBinaryCommand(packet)` 를 호출한다. 응답은 20ms 지연 후 반환.
장치 ID 별 메모리 가상 파일시스템(`Error`, `Log`, `Media`, `Midi`, `Setting` 디렉터리)을 유지하며
ping / move / motion_ctrl / get_files / get_file / save_file / verify_file / 운영시간을 흉내낸다
(`SYSTEM_OVERVIEW.md` §3, `Infrastructure/VirtualDeviceManager.cs`).
설정 토글 시 즉시 연결 처리된다 (`SettingsViewModel.cs:346-362`).

### 4.15 릴리즈 노트 / 버전

`Package.Current.Id.Version` → `AppVersionProvider.Display`("v1.1.17.1" 또는 "개발 빌드")
→ 타이틀바 배지 → 클릭 시 `ReleaseNotesWindowHost.Show()`.
`ReleaseNotesCatalog.All` 은 코드 하드코딩이고, 최신 항목 버전이 `Package.appxmanifest` 와
일치해야 테스트가 통과한다 (`AnimatronicsControlCenter.Tests/ReleaseNotesCatalogTests.cs`).

---

## 5. 테스트 자산 (이식 시 참조 가치가 가장 높은 부분)

`AnimatronicsControlCenter.Tests` — MSTest 3.6.2, **58 파일 / 332 `[TestMethod]`**.
TFM 은 `net8.0`(Windows 비의존)이며 `<Compile Include>` 로 앱 소스를 링크한다.

주제별 분류:

| 분류 | 테스트 파일 |
|---|---|
| 프로토콜 / 직렬화 | `BinaryPacketDecoderTests`, `BinaryProtocolCompatibilityTests`, `FirmwareProtocolLimitTests`, `FirmwareFileTruncationTests`, `VerifyFileProtocolTests`, `OperatingHoursProtocolTests`, `MotorStateTests`, `MotorStateMergerTests`, `FirmwareStatusProjectionTests`, `TimeSyncDisplayFormatterTests`, `PingTimeSettingsTests`, `PingTimeZoneSettingsTests`, `SntpPacketTests` |
| 백엔드 | `BackendDtoSerializationTests`, `BackendDeviceMapperTests`, `BackendMonitoringServiceTests`, `BackendPowerSseServiceTests`, `BackendServerCatalogClientTests`, `BackendDashboardSyncServiceTests`, `BackendObjectIdResolverTests`, `BackendSettingsComparisonTests`, `BackendSettingsSourceTests`, `BackendSettingsPathProviderTests`, `BackendServiceRegistrationTests`, `BackendTrafficStateTests`, `BackendTrafficTapTests`, `BackendApiKeyStartupPromptTests` |
| 운영시간 | `OperatingHoursScheduleTests`, `OperatingHoursCacheTests`, `OperatingHoursSourceTests`, `OperatingHoursDeviceSyncServiceTests`, `OperatingHoursAutoSyncServiceTests`, `OperatingHoursSyncViewModelTests`, `OperatingHoursSyncPageXamlTests` |
| ViewModel | `BackendSettingsViewModelTests`, `BackendRegistrationViewModelTests`, `BackendObjectMappingEditorViewModelTests`, `ServerMonitorViewModelTests`, `ScanDialogViewModelTests` |
| 진단 / 트래픽 | `SerialTrafficTapTests`, `ComRawTrafficTapTests`, `SerialTrafficIndicatorStateTests`, `SerialMonitorImproveTests`, `SerialMonitorPageAutoScrollTests`, `SerialPortDisplayTests` |
| 가상 장치 | `VirtualDeviceManagerProtocolTests`, `VirtualDeviceManagerOperatingHoursTests` |
| 기타 서비스 | `NetworkTimeServiceTests`, `DeviceStatusRefreshPolicyTests` |
| **XAML 구조 검증** | `BackendSettingsPageXamlTests`, `DeviceDetailPageXamlTests`, `ServerMonitorPageXamlTests`, `MainWindowLayoutTests`, `SettingsPageReorganizationTests`, `BackendSettingsNavigationTests`, `ThemeModeSupportTests`, `AppVersionTextTests`, `ReleaseNotesCatalogTests` |

**이식 전략**

- 프로토콜 / 백엔드 / 운영시간 / 가상장치 테스트 → **`cargo test` 로 1:1 이식**.
  입출력 바이트 배열과 기대값이 명시적이라 기계적 변환이 가능하다. 이 그룹이
  Rust 포팅 정확성의 주 검증 수단이다.
- ViewModel 테스트 → Zustand store 테스트(Vitest)로 의미 이식.
- **XAML 구조 검증 테스트는 이식하지 않는다.** XAML 파일 텍스트를 읽어 요소 존재를
  확인하는 방식이므로 React 에는 의미가 없다. 대신 React Testing Library 의
  역할/텍스트 기반 검증으로 목적(레이아웃 회귀 방지)을 재구성한다.

---

## 6. 정리 후보 (마이그레이션 범위 밖, 삭제 금지 — 사용자 확인 필요)

`AGENTS.md` §3 에 따라 발견 사실만 적는다.

| 항목 | 위치 | 상태 |
|---|---|---|
| `NdjsonLineFramer` | `Core/SerialNdjson/NdjsonLineFramer.cs` | JSON 프로토콜 잔재. 앱/테스트 모두 미참조 |
| `FileContent` | `Core/Models/FileContent.cs` | 앱 미참조 (`Verification/Program.cs` 만 사용) |
| `SerialMessage` | `Core/Models/SerialMessage.cs` | JSON 프로토콜 잔재 |
| `SerialPortDeviceInfoProvider` | `Core/Utilities/SerialPortDisplay.cs:88-168` | 구현·테스트 존재하나 UI 경로에서 호출되지 않음 (`deviceInfo: null`) |
| XBee 전용 연결 UI 표면 | `SettingsViewModel.cs:83-100,555-576` (`SelectedXBeePort`, `XBeeBaudRate`, `IsXBeeConnected`, `XBeeConnectCommand`) | XAML 바인딩 없음. 테스트만 참조 |
| `IXBeeTransport` | `Core/Interfaces/IXBeeTransport.cs` | DI 미등록, `XBeeDevice` 가 구현하나 인터페이스 경유 사용 없음 |
| 터미널 / 로그 탭 | `DeviceDetailPage.xaml:926-935` | `Visibility="Collapsed"` 자리표시자 |
| 전원 탭 계측 4칸 | `DeviceDetailPage.xaml:577-627` | 값이 `—` 하드코딩 |
| Play/Stop 버튼 | `DashboardPage.xaml.cs:44-47` | `// TODO: connect play/stop command` |
| 운영시간 헤더 뒤로 버튼 | `OperatingHoursSyncPage.xaml:69-71` | Click 핸들러 미연결 — 동작하지 않음 |
| 시리얼 모니터 상태바 "연결됨" | `SerialMonitorPage.xaml:289` | 실제 연결 상태와 무관한 하드코딩 |
| `Verification` 프로젝트 | `Verification/` | `.sln` 미포함. `VirtualDeviceManager.cs`/`FileSystemItem.cs` 를 앱에서 **복제**해 둔 상태(drift 위험) |
| `BackendPowerSseService` 오류 URI | `BackendPowerSseService.cs:113,231` | `new Uri("about:blank")` 를 트래픽 로그에 기록 |
