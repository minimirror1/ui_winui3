use std::path::PathBuf;
use std::sync::Mutex;

use acc_core::paths::SettingsPaths;
use acc_core::settings::AppSettings;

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

/// Shared app state, registered via `.manage()` in `lib.rs`.
///
/// Phase 5+ adds `backend`, `time`, `ops` fields here (see docs/architecture.md §2.2) as the
/// corresponding `acc-*` crates get wired in.
pub struct AppState {
    pub settings: Mutex<AppSettings>,
    pub settings_file: PathBuf,
    pub serial: Mutex<SerialConnectionState>,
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
        }
    }
}
