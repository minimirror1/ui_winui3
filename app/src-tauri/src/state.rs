use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Instant;

use acc_backend::dashboard_sync::DeviceRoster;
use acc_backend::{BackendServiceSupervisor, BackendTrafficTap, DateOverrideService};
use acc_core::date_override::OverridePaths;
use acc_core::migrate;
use acc_core::oplog::OpLog;
use acc_core::paths::SettingsPaths;
use acc_core::ping_stats::PingStatsStore;
use acc_core::scan_cancel::ScanCancel;
use acc_core::secret::KeyringApiKeyStore;
use acc_core::LinkKind;
use acc_core::settings::{AppSettings, BackendSettings, SettingsRecovery};
use acc_core::time_sync::NetworkTimeService;
use acc_core::traffic::{TrafficTap, DEFAULT_CAPACITY};
use acc_protocol::firmware::FileSaveGuard;
use acc_protocol::relay::RelayUnlockGuard;
use acc_xbee::{DeviceCommandGate, SerialSession};
use tokio::sync::Mutex as AsyncMutex;

use crate::background::TauriSpawner;
use crate::commands::device::{AnyLink, AppClock, UrgentCommands};
use crate::commands::motion_files::MotionTransferControl;

/// What the Connection section asked for, and whether it took — the flags `serial_status`
/// reports (`SettingsViewModel`'s `IsConnected`/`SelectedPort`/`SelectedBaudRate`/
/// `IsVirtualModeEnabled`).
///
/// The live connection itself is `AppState::live_serial` (Phase 27); these flags are kept in
/// lockstep with it by `serial_connect`/`serial_disconnect`/`set_virtual_mode` and are what the
/// frontend renders.
#[derive(Default)]
pub struct SerialConnectionState {
    pub connected: bool,
    pub port: Option<String>,
    pub baud_rate: Option<u32>,
    pub virtual_mode: bool,
    /// What is (or was last) on [`SerialConnectionState::port`]; starts as the saved
    /// `last_link_kind`, so a reconnect before any connect keeps it.
    pub link_kind: LinkKind,
    /// Whether the board on a direct cable answers (`polling::check_board`). `None` until it has
    /// been asked, and always over radio.
    pub board_responding: Option<bool>,
}

impl SerialConnectionState {
    /// The port is closed: nothing is known about a board on it any more.
    pub fn disconnected(&mut self) {
        self.connected = false;
        self.board_responding = None;
    }
}

/// The three serial-monitor diagnostics handles, cloned out before `AppState` is handed to
/// `.manage()` so the emit and demo-traffic background tasks can own them.
#[derive(Clone)]
pub struct TrafficHandles {
    pub serial: Arc<TrafficTap>,
    pub comraw: Arc<TrafficTap>,
    pub demo_enabled: Arc<AtomicBool>,
}

/// Shared app state, registered via `.manage()` in `lib.rs`.
///
/// Phase 5+ adds `backend`, `time`, `ops` fields here (see docs/architecture.md §2.2) as the
/// corresponding `acc-*` crates get wired in.
pub struct AppState {
    /// `Arc` only so the PING time payload closure `commands::device::new_service` installs can
    /// own a handle to it and re-read `ping_country_code`/`ping_time_zone_id` on every PING
    /// (`commands::device::ping_time_source`); `state.settings.lock()` reads the same as before.
    pub settings: Arc<Mutex<AppSettings>>,
    pub settings_file: PathBuf,
    /// `backend-settings.json` — the Backend Settings page's draft (Phase 9h). The API key is
    /// never here; it lives in the platform credential store (`acc_core::secret`).
    pub backend_settings: Mutex<BackendSettings>,
    pub backend_settings_file: PathBuf,
    /// Settings files that existed at launch but could not be used (moved to `<file>.corrupt`,
    /// defaults loaded). Recorded before any webview exists, so the shell pulls and clears them
    /// once on mount (`commands::settings::settings_take_startup_notices`).
    pub startup_notices: Mutex<Vec<SettingsRecovery>>,
    /// The X-API-Key store: Credential Manager on Windows, an encrypted owner-only file under
    /// the data directory elsewhere (`acc_core::secret`). Holds no key itself — every call reads
    /// or writes the platform store.
    pub api_key_store: KeyringApiKeyStore,
    /// Status-poll PING counts and miss runs per device, saved to `ping-stats.json` by
    /// `polling::flush_ping_stats` (never per tick).
    pub ping_stats: PingStatsStore,
    /// `operating-hours-cache.json` — the last schedule `ops_load_from_server` fetched, read back
    /// when the server is unreachable (Phase 9k, port of `OperatingHoursCache`).
    pub operating_hours_cache_file: PathBuf,
    /// `saved-devices.json` — the operator's expected-device list
    /// (`docs/scan-saved-devices-plan.md` §2). Not cached here: `commands::saved_devices` reads
    /// and writes the file directly on every call, the frontend store caches it for rendering.
    pub saved_devices_file: PathBuf,
    /// `legacy-import-state.json` — the once-only record of the legacy settings import and the
    /// legacy-app removal offer (`commands::legacy_import`).
    pub legacy_import_state_file: PathBuf,
    pub serial: Mutex<SerialConnectionState>,
    /// **상시 연결 유지** (Phase 27) — C# 의 `AddSingleton<ISerialService, SerialService>()`
    /// 수명. `serial_connect` 가 포트를 열어 여기에 넣고, `serial_disconnect` 가 꺼내 버린다.
    /// IPC 커맨드·상태 폴링·모터 폴링·SSE 전원 싱크는 전부 이 **하나**를 빌려 쓴다
    /// (`commands::device::live_service`) — 예전처럼 호출마다 COM 포트를 새로 열지 않는다.
    ///
    /// `tokio::sync::Mutex` 인 이유는 두 가지다: `SerialService` 의 모든 명령이 `&mut self`
    /// 라서 한 번에 하나만 들어갈 수 있고, 그 명령들이 `async` 라 가드가 `.await` 를 건너야
    /// 하기 때문이다(`std::sync::MutexGuard` 는 `Send` 가 아니다). 물리 포트가 하나뿐이라
    /// 이 전역 직렬화는 제약이 아니라 사실의 반영이다.
    ///
    /// **잠금 순서는 이것이 항상 가장 바깥이다** — `live_serial` → `settings`/`serial`/
    /// `file_save_guard`/`relay_unlock_guard`/`time`. 반대 방향으로 잡는 코드는 없다.
    pub(crate) live_serial: AsyncMutex<SerialSession<AnyLink, AppClock>>,
    /// The urgent commands waiting for the port or using it. Background work borrows the port
    /// through `commands::device::background_service`, which stays out of their way.
    pub(crate) urgent: UrgentCommands,
    pub traffic: TrafficHandles,
    /// `IBackendTrafficTap` — shared with every `BackendServerCatalogClient` built in
    /// `commands/backend.rs`, and read by `commands/server_monitor.rs`'s snapshot/clear commands
    /// and emit loop (Phase 9j).
    pub backend_traffic: Arc<BackendTrafficTap>,
    /// The backend background services' (SSE, dashboard sync, date overrides) shared lifetime (`src/background.rs`).
    /// Starts empty: nothing runs until `backend_tasks_set_allowed(true)` passes the
    /// "no API key, no backend task" gate of `docs/architecture.md` §10 item 10.
    pub backend_services: Mutex<BackendServiceSupervisor>,
    /// The cancellation token of the one `backend_connection_test` run that may be in flight
    /// (`docs/server-connection-test-plan.md` §4.2). `None` means idle; a token — cancelled or not —
    /// means a run still owns the slot (`commands::connection_test::ConnectionTestSlot` clears it).
    pub connection_test_cancel: Mutex<Option<acc_backend::services::CancellationToken>>,
    /// The same for the one `device_compliance_run` that may be in flight.
    pub compliance_cancel: Mutex<Option<acc_backend::services::CancellationToken>>,
    /// `BackendDashboardSyncService.ReplaceDevices`'s list — what the 5-second log loop uploads,
    /// and (Phase 15) what the device-status polling loop pings and writes back onto. Written by
    /// `device_scan` (WinUI's `ReplaceDashboardDevices` does the same), read by both loops. Empty
    /// until the first scan, so a launch with no scan uploads or pings nothing.
    pub device_roster: Arc<DeviceRoster>,
    pub lan_events: tokio::sync::broadcast::Sender<acc_lan_web::host::HostEvent>,
    pub lan_commands: Arc<acc_lan_web::server::CommandBus>,
    pub lan_stop_all: tokio::sync::Mutex<()>,
    /// Phase 15 — the dashboard's device-status polling loop (`polling::ensure_status_polling`).
    /// `EnsureStatusPolling`/`StopStatusPolling`'s `CancellationTokenSource` field, collapsed into
    /// one supervisor the way [`BackendServiceSupervisor`] collapses the two Phase 10 services.
    pub status_polling: Mutex<acc_xbee::polling::LoopSupervisor>,
    /// Phase 15 — the device-detail Overview tab's motor-status polling loop
    /// (`polling::device_motor_polling_ensure`/`_stop`). `EnsureMotorsPollingState`/
    /// `StopMotorsPolling`'s `CancellationTokenSource` field.
    pub motor_polling: Mutex<acc_xbee::polling::LoopSupervisor>,
    /// **안전 로직 — 회귀 금지** (`docs/migration-plan.md` R2). `device_save_file` 이 요구하는
    /// 저장 허가 토큰의 발급소. 이 세션에서 온전히 읽힌 (장치, 경로) 만 들어 있어서,
    /// 프런트엔드가 어떤 상태를 들고 있든 읽어본 적 없는 파일은 저장할 수 없다.
    /// 자세한 설명은 `commands/files.rs` 의 모듈 문서에.
    pub file_save_guard: Mutex<FileSaveGuard>,
    /// **안전 로직 — 회귀 금지** (`docs/migration-plan.md` R3). `device_power_ctrl` 이 요구하는
    /// 릴레이 해제 유효창. 슬라이드로 해제된 장치만, 그것도 15초 안에만 들어 있어서,
    /// 프런트엔드의 `CanExecute` 가드가 깨져도 릴레이는 움직이지 않는다.
    /// 자세한 설명은 `commands/power.rs` 의 모듈 문서에.
    pub relay_unlock_guard: Mutex<RelayUnlockGuard>,
    /// `INetworkTimeService` — `time_sync_now` 가 트리거하는 SNTP 보정. PC 시계는 절대
    /// 건드리지 않는다: [`acc_core::time_sync::NetworkTimeService::utc_now`] 가 PC 시계에
    /// 보정값을 더해서 돌려준다. 자체 `Mutex` 를 들고 있으므로 바깥에서 한 번 더 감싸지 않는다.
    /// `Arc` 인 이유는 [`AppState::settings`] 와 같다 — PING 시간 페이로드 클로저가
    /// 핸들을 소유해야 한다.
    pub time: Arc<NetworkTimeService>,
    /// **안전 로직 — 회귀 금지** (`docs/parity-checklist.md` §4 G1). `DeviceCommandGate` 를
    /// 여기 한 곳에서만 만들어서 `commands::device::new_service` 가 만드는 모든
    /// `SerialService` 에 나눠 준다. C# 은 `ISerialService` 자체가 싱글턴이라 게이트도 자연히
    /// 하나였다. Phase 27 로 서비스도 연결당 하나가 됐지만, 재연결은 여전히 서비스를 새로
    /// 만들기 때문에 게이트는 계속 여기 바깥에 있어야 한다 — 그래야 재연결을 건너서도
    /// 장치별 세마포어 맵이 하나로 남는다. COM 포트 배타성이 우연히 직렬화해 주는 것은
    /// 게이트가 아니다.
    pub command_gate: Arc<DeviceCommandGate>,
    /// 진행 중인 모션 파일 전송 하나의 취소 플래그 (`docs/motion-file-transfer.md` §9).
    /// **[`AppState::live_serial`] 과 따로 두는 것이 요점이다** — pull/push 는 전송이 끝날
    /// 때까지 그 잠금을 쥐고 있으므로, 같은 잠금을 잡아야 하는 취소는 전송이 도는 동안
    /// 영원히 도달하지 못한다. 원자 플래그라 잠금이 아예 필요 없다.
    pub motion_transfer: MotionTransferControl,
    /// 「날짜별 예외」 — the registered overrides, every device's weekly baseline and the queue of
    /// device writes (`commands::date_override`). The worker runs as a third backend service.
    pub date_overrides: Arc<DateOverrideService>,
    /// How many of the operator's range sends and compares are running: the date-override worker
    /// waits while it is not zero (`commands::ops::BatchRunning` counts it).
    pub ops_batch_running: AtomicUsize,
    /// The running `device_scan`'s cancel flag (`commands::device::device_scan_cancel`). Outside
    /// [`AppState::live_serial`] for the same reason as [`AppState::motion_transfer`]: the scan
    /// holds that lock until it finishes.
    pub scan_cancel: ScanCancel,
    /// `logs/operation-history.jsonl` — who did what, and how it ended (`crate::oplog`). Writing never
    /// fails an operation; the app trims it once per launch (`lib.rs`).
    pub op_log: OpLog,
    /// [`AppState::monotonic_now_ms`] 의 기준점. 벽시계가 아니라 단조 증가하는 값이어야
    /// 한다 — 시간대 변경이나 NTP 보정으로 해제 유효창이 늘어나면 안 된다.
    started_at: Instant,
    /// Set in `setup`, so code that only has the state can emit events. Empty in unit tests.
    pub app_handle: OnceLock<tauri::AppHandle>,
}

impl AppState {
    /// Loads `app-settings.json` from under `data_dir` (Tauri's `app_local_data_dir()`).
    ///
    /// The legacy WinUI data directories are migrated in first, so upgrading users keep their
    /// settings; see `docs/migration-plan.md` R4.
    pub fn new(data_dir: PathBuf) -> Self {
        let op_log = crate::oplog::open(&data_dir);
        let paths = SettingsPaths::new(data_dir);

        // `migration-plan.md` R4 — the Tauri bundle's data directory is not WinUI's. Only the
        // operating-hours cache is still carried over silently here: `app-settings.json` and
        // `backend-settings.json` go through the opt-in, previewed import the shell offers once
        // (`commands::legacy_import`, `acc_core::legacy_import`), so declining it leaves them
        // behind. `%LOCALAPPDATA%` is absent off Windows, which is the only place WinUI ever ran.
        if let Some(local_app_data) = std::env::var_os("LOCALAPPDATA") {
            let report = migrate::migrate_files(
                &paths,
                &migrate::legacy_roots_in(Path::new(&local_app_data)),
                &[acc_core::paths::OPERATING_HOURS_CACHE_FILE_NAME],
            );
            if report.copied_any() {
                tracing::info!("settings: operating-hours cache copied from the legacy WinUI data directory");
            }
            for (name, error) in report.failures() {
                tracing::warn!(file = name, error, "settings: legacy copy could not be imported");
            }
        }

        let settings_file = paths.app_settings_file();
        let (settings, settings_recovery) = AppSettings::load_reporting(&settings_file);
        let backend_settings_file = paths.backend_settings_file();
        let (backend_settings, backend_recovery) =
            BackendSettings::load_reporting(&backend_settings_file);
        let startup_notices: Vec<SettingsRecovery> =
            settings_recovery.into_iter().chain(backend_recovery).collect();
        let api_key_store = KeyringApiKeyStore::with_data_dir(paths.root());
        let operating_hours_cache_file = paths.operating_hours_cache_file();
        let saved_devices_file = paths.saved_devices_file();
        let ping_stats = PingStatsStore::load(paths.ping_stats_file());
        let legacy_import_state_file = paths.legacy_import_state_file();
        let serial = SerialConnectionState {
            virtual_mode: settings.is_virtual_mode_enabled,
            link_kind: settings.last_link_kind,
            ..Default::default()
        };

        Self {
            settings: Arc::new(Mutex::new(settings)),
            settings_file,
            backend_settings: Mutex::new(backend_settings),
            backend_settings_file,
            startup_notices: Mutex::new(startup_notices),
            api_key_store,
            ping_stats,
            operating_hours_cache_file,
            saved_devices_file,
            legacy_import_state_file,
            serial: Mutex::new(serial),
            live_serial: AsyncMutex::new(SerialSession::new()),
            urgent: UrgentCommands::default(),
            traffic: TrafficHandles {
                // `SerialTrafficTap` captures unconditionally; `ComRawTrafficTap.IsCaptureEnabled`
                // starts `false` and the monitor page turns it off again on unload.
                serial: Arc::new(TrafficTap::new(DEFAULT_CAPACITY)),
                comraw: Arc::new(TrafficTap::with_capture(DEFAULT_CAPACITY, false)),
                demo_enabled: Arc::new(AtomicBool::new(false)),
            },
            backend_traffic: Arc::new(BackendTrafficTap::new()),
            connection_test_cancel: Mutex::new(None),
            compliance_cancel: Mutex::new(None),
            backend_services: Mutex::new(BackendServiceSupervisor::new(Arc::new(TauriSpawner))),
            device_roster: Arc::new(DeviceRoster::new()),
            lan_events: tokio::sync::broadcast::channel(256).0,
            lan_commands: Arc::default(),
            lan_stop_all: tokio::sync::Mutex::new(()),
            status_polling: Mutex::new(acc_xbee::polling::LoopSupervisor::new()),
            motor_polling: Mutex::new(acc_xbee::polling::LoopSupervisor::new()),
            file_save_guard: Mutex::new(FileSaveGuard::new()),
            relay_unlock_guard: Mutex::new(RelayUnlockGuard::new()),
            time: Arc::new(NetworkTimeService::with_default_servers()),
            command_gate: Arc::new(DeviceCommandGate::new()),
            motion_transfer: MotionTransferControl::default(),
            date_overrides: Arc::new(DateOverrideService::load(OverridePaths::from(&paths))),
            ops_batch_running: AtomicUsize::new(0),
            scan_cancel: ScanCancel::default(),
            op_log,
            started_at: Instant::now(),
            app_handle: OnceLock::new(),
        }
    }

    /// 릴레이 해제 유효창 판정에 쓰는 단조 증가 밀리초.
    pub fn monotonic_now_ms(&self) -> u64 {
        u64::try_from(self.started_at.elapsed().as_millis()).unwrap_or(u64::MAX)
    }
}
