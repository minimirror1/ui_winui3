use std::path::PathBuf;
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex};

use acc_core::paths::SettingsPaths;
use acc_core::settings::AppSettings;
use acc_core::traffic::{TrafficTap, DEFAULT_CAPACITY};
use acc_protocol::firmware::FileSaveGuard;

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
    pub settings: Mutex<AppSettings>,
    pub settings_file: PathBuf,
    pub serial: Mutex<SerialConnectionState>,
    pub traffic: TrafficHandles,
    /// **안전 로직 — 회귀 금지** (`docs/migration-plan.md` R2). `device_save_file` 이 요구하는
    /// 저장 허가 토큰의 발급소. 이 세션에서 온전히 읽힌 (장치, 경로) 만 들어 있어서,
    /// 프런트엔드가 어떤 상태를 들고 있든 읽어본 적 없는 파일은 저장할 수 없다.
    /// 자세한 설명은 `commands/files.rs` 의 모듈 문서에.
    pub file_save_guard: Mutex<FileSaveGuard>,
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
        let serial = SerialConnectionState {
            virtual_mode: settings.is_virtual_mode_enabled,
            ..Default::default()
        };

        Self {
            settings: Mutex::new(settings),
            settings_file,
            serial: Mutex::new(serial),
            traffic: TrafficHandles {
                // `SerialTrafficTap` captures unconditionally; `ComRawTrafficTap.IsCaptureEnabled`
                // starts `false` and the monitor page turns it off again on unload.
                serial: Arc::new(TrafficTap::new(DEFAULT_CAPACITY)),
                comraw: Arc::new(TrafficTap::with_capture(DEFAULT_CAPACITY, false)),
                demo_enabled: Arc::new(AtomicBool::new(false)),
            },
            file_save_guard: Mutex::new(FileSaveGuard::new()),
        }
    }
}
