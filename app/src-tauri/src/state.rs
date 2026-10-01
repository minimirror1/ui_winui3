use std::path::PathBuf;
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex};
use std::time::Instant;

use acc_backend::dashboard_sync::DeviceRoster;
use acc_backend::{BackendServiceSupervisor, BackendTrafficTap};
use acc_core::paths::SettingsPaths;
use acc_core::settings::{AppSettings, BackendSettings};
use acc_core::time_sync::NetworkTimeService;
use acc_core::traffic::{TrafficTap, DEFAULT_CAPACITY};
use acc_protocol::firmware::FileSaveGuard;
use acc_protocol::relay::RelayUnlockGuard;
use acc_xbee::DeviceCommandGate;

use crate::background::TauriSpawner;

/// In-memory connection state. No live `SerialPortLink` is held yet — `serial_connect` only
/// probes that the port opens — so this is what `serial_status` and the Connection section
/// reflect until the full `acc-xbee::SerialService` orchestration is wired in a later phase.
#[derive(Default)]
pub struct SerialConnectionState {
    pub connected: bool,
    pub port: Option<String>,
    pub baud_rate: Option<u32>,
    pub virtual_mode: bool,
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
    /// `Arc` only so the PING time payload closure every `build_service` call installs can own a
    /// handle to it and re-read `ping_country_code`/`ping_time_zone_id` on every PING
    /// (`commands::device::ping_time_source`); `state.settings.lock()` reads the same as before.
    pub settings: Arc<Mutex<AppSettings>>,
    pub settings_file: PathBuf,
    /// `backend-settings.json` — the Backend Settings page's draft (Phase 9h). The API key is
    /// never here; it lives in the platform credential store (`acc_core::secret`).
    pub backend_settings: Mutex<BackendSettings>,
    pub backend_settings_file: PathBuf,
    /// `operating-hours-cache.json` — the last schedule `ops_load_from_server` fetched, read back
    /// when the server is unreachable (Phase 9k, port of `OperatingHoursCache`).
    pub operating_hours_cache_file: PathBuf,
    pub serial: Mutex<SerialConnectionState>,
    pub traffic: TrafficHandles,
    /// `IBackendTrafficTap` — shared with every `BackendServerCatalogClient` built in
    /// `commands/backend.rs`, and read by `commands/server_monitor.rs`'s snapshot/clear commands
    /// and emit loop (Phase 9j).
    pub backend_traffic: Arc<BackendTrafficTap>,
    /// Phase 10 — the three backend background services' shared lifetime (`src/background.rs`).
    /// Starts empty: nothing runs until `backend_tasks_set_allowed(true)` passes the
    /// "no API key, no backend task" gate of `docs/architecture.md` §10 item 10.
    pub backend_services: Mutex<BackendServiceSupervisor>,
    /// `BackendDashboardSyncService.ReplaceDevices`'s list — what the 5-second log loop uploads,
    /// and (Phase 15) what the device-status polling loop pings and writes back onto. Written by
    /// `device_scan` (WinUI's `ReplaceDashboardDevices` does the same), read by both loops. Empty
    /// until the first scan, so a launch with no scan uploads or pings nothing.
    pub device_roster: Arc<DeviceRoster>,
    /// Phase 15 — the dashboard's device-status polling loop (`polling::ensure_status_polling`).
    /// `EnsureStatusPolling`/`StopStatusPolling`'s `CancellationTokenSource` field, collapsed into
    /// one supervisor the way [`BackendServiceSupervisor`] collapses the three Phase 10 services.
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
    /// 여기 한 곳에서만 만들어서 `build_service` 가 만드는 모든 `SerialService` 에 나눠 준다.
    /// C# 은 `ISerialService` 자체가 싱글턴이라 게이트도 자연히 하나였지만, 여기서는 IPC/폴링
    /// 호출마다 서비스를 새로 만들기 때문에 게이트를 공유하지 않으면 같은 장치로 가는 명령
    /// 두 개가 겹칠 수 있다. COM 포트 배타성이 우연히 직렬화해 주는 것은 게이트가 아니다.
    pub command_gate: Arc<DeviceCommandGate>,
    /// [`AppState::monotonic_now_ms`] 의 기준점. 벽시계가 아니라 단조 증가하는 값이어야
    /// 한다 — 시간대 변경이나 NTP 보정으로 해제 유효창이 늘어나면 안 된다.
    started_at: Instant,
}

impl AppState {
    /// Loads `app-settings.json` from under `data_dir` (Tauri's `app_local_data_dir()`).
    ///
    /// TODO(Phase 9b+): run `acc_core::migrate` against the legacy WinUI data directories before
    /// this load, so upgrading users keep their settings. Deferred here to keep this phase to the
    /// Connection section; see docs/migration-plan.md R4.
    pub fn new(data_dir: PathBuf) -> Self {
        let paths = SettingsPaths::new(data_dir);
        let settings_file = paths.app_settings_file();
        let settings = AppSettings::load(&settings_file);
        let backend_settings_file = paths.backend_settings_file();
        let backend_settings = BackendSettings::load(&backend_settings_file);
        let operating_hours_cache_file = paths.operating_hours_cache_file();
        let serial = SerialConnectionState {
            virtual_mode: settings.is_virtual_mode_enabled,
            ..Default::default()
        };

        Self {
            settings: Arc::new(Mutex::new(settings)),
            settings_file,
            backend_settings: Mutex::new(backend_settings),
            backend_settings_file,
            operating_hours_cache_file,
            serial: Mutex::new(serial),
            traffic: TrafficHandles {
                // `SerialTrafficTap` captures unconditionally; `ComRawTrafficTap.IsCaptureEnabled`
                // starts `false` and the monitor page turns it off again on unload.
                serial: Arc::new(TrafficTap::new(DEFAULT_CAPACITY)),
                comraw: Arc::new(TrafficTap::with_capture(DEFAULT_CAPACITY, false)),
                demo_enabled: Arc::new(AtomicBool::new(false)),
            },
            backend_traffic: Arc::new(BackendTrafficTap::new()),
            backend_services: Mutex::new(BackendServiceSupervisor::new(Arc::new(TauriSpawner))),
            device_roster: Arc::new(DeviceRoster::new()),
            status_polling: Mutex::new(acc_xbee::polling::LoopSupervisor::new()),
            motor_polling: Mutex::new(acc_xbee::polling::LoopSupervisor::new()),
            file_save_guard: Mutex::new(FileSaveGuard::new()),
            relay_unlock_guard: Mutex::new(RelayUnlockGuard::new()),
            time: Arc::new(NetworkTimeService::with_default_servers()),
            command_gate: Arc::new(DeviceCommandGate::new()),
            started_at: Instant::now(),
        }
    }

    /// 릴레이 해제 유효창 판정에 쓰는 단조 증가 밀리초.
    pub fn monotonic_now_ms(&self) -> u64 {
        u64::try_from(self.started_at.elapsed().as_millis()).unwrap_or(u64::MAX)
    }
}
