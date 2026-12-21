//! `get_startup_status` / `set_startup_enabled` and the launch-time reconcile for "launch at
//! Windows startup" (시작프로그램 등록). The rules and the Run-key access are in
//! `acc_core::startup`; this file only finds the program to register and holds the settings lock.
//!
//! Not `tauri-plugin-autostart`: it registers `current_exe()` (the app), which would start the
//! app without `acc-launcher` (recovery, self-test, update swaps). The Run value here starts the
//! launcher next to the app, as the Start Menu and Desktop shortcuts do.

use crate::oplog::{self, OpActor, OpEntry};
use serde::Serialize;
use tauri::{AppHandle, Manager, State};
use ts_rs::TS;

use acc_core::startup::{self, StartupStatus, SystemRunKey};

use crate::state::AppState;

/// `acc_core::startup::StartupStatus` — the registry as it is, which the settings switch shows.
#[derive(Debug, Clone, Copy, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/StartupStatusDto.ts")]
pub struct StartupStatusDto {
    pub supported: bool,
    pub enabled: bool,
    pub disabled_by_system: bool,
}

impl From<StartupStatus> for StartupStatusDto {
    fn from(status: StartupStatus) -> Self {
        Self {
            supported: status.supported,
            enabled: status.enabled,
            disabled_by_system: status.disabled_by_system,
        }
    }
}

/// The Run value's data for this install: the quoted launcher path (else this exe).
fn startup_command() -> Result<String, String> {
    let exe = std::env::current_exe().map_err(|err| err.to_string())?;
    Ok(startup::command_line(&startup::startup_target(&exe)))
}

#[tauri::command]
pub fn get_startup_status() -> Result<StartupStatusDto, String> {
    startup::status(&SystemRunKey::default())
        .map(StartupStatusDto::from)
        .map_err(|err| err.to_string())
}

/// The settings switch: registry first, then `launchAtStartup` in `app-settings.json`; a failed
/// save puts the registry back (`acc_core::startup::apply_user_choice`). Returns the new status.
#[tauri::command]
pub fn set_startup_enabled(
    state: State<AppState>,
    enabled: bool,
) -> Result<StartupStatusDto, String> {
    oplog::track_sync(
        &state,
        OpActor::Desktop,
        || set_startup_enabled_inner(state.clone(), enabled),
        |r| OpEntry::startup(enabled).outcome(oplog::plain(r)),
    )
}

/// [`set_startup_enabled`]'s body, without the history entry.
fn set_startup_enabled_inner(
    state: State<AppState>,
    enabled: bool,
) -> Result<StartupStatusDto, String> {
    let key = SystemRunKey::default();
    let command = startup_command()?;
    {
        let mut settings = state.settings.lock().expect("settings mutex poisoned");
        startup::apply_user_choice(&mut *settings, &state.settings_file, &key, enabled, &command)
            .map_err(|err| err.to_string())?;
    }
    startup::status(&key)
        .map(StartupStatusDto::from)
        .map_err(|err| err.to_string())
}

/// Once per launch, off the main thread (`setup` calls it from `spawn_blocking` in release
/// builds only, so `tauri dev` never registers a `target\debug` exe). Failures are logged and
/// retried on the next launch; nothing here can stop the app from starting.
pub fn reconcile_at_launch(app: &AppHandle) {
    let command = match startup_command() {
        Ok(command) => command,
        Err(error) => {
            tracing::warn!(%error, "startup: executable path unknown, Run entry not checked");
            return;
        }
    };
    let state = app.state::<AppState>();
    let Ok(mut settings) = state.settings.lock() else {
        tracing::warn!("startup: settings mutex poisoned, Run entry not checked");
        return;
    };
    match startup::reconcile(
        &mut *settings,
        &state.settings_file,
        &SystemRunKey::default(),
        &command,
    ) {
        Ok(action) => tracing::info!(?action, "startup: Run entry reconciled"),
        Err(error) => tracing::warn!(%error, "startup: Run entry could not be reconciled"),
    }
}
