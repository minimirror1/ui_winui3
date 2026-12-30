use serde::Serialize;
use ts_rs::TS;

pub(crate) mod app_clock;
pub mod backend;
pub mod compliance;
pub mod connection_test;
pub mod date_override;
pub mod device;
pub mod diagnostics;
pub mod files;
pub mod legacy_import;
pub mod motion_files;
pub mod motion_resume;
pub mod ops;
pub mod power;
pub mod saved_devices;
pub(crate) mod schedule_file;
pub mod serial;
pub mod serial_progress;
pub mod server_monitor;
pub mod settings;
pub mod startup;
pub mod wallpaper;
pub mod wallpaper_phone;

/// Sample DTO proving the Rust -> `src/ipc/*.ts` type-generation pipeline. Each `#[ts(export)]`
/// DTO gets its own file (named after the type) under `src/ipc/` — see `docs/architecture.md`
/// §3.2/§3.4 — because `ts-rs` overwrites its `export_to` target on every run rather than
/// merging, so independent types cannot safely share one generated file.
#[derive(Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../../src/ipc/AppInfo.ts")]
pub struct AppInfo {
    pub version: String,
}

/// The `tar_id` for a command aimed at one device, or the command's `Err(String)` when the id
/// is the host (0), broadcast (255) or out of byte range — never clamped onto either.
pub(crate) fn unicast_target(device_id: i32) -> Result<u8, String> {
    acc_protocol::parse_unicast_device_id(device_id).map_err(|err| err.to_string())
}

/// Health-check command: confirms the frontend -> Rust -> frontend IPC round trip works.
#[tauri::command]
pub fn app_version(app: tauri::AppHandle) -> String {
    app.package_info().version.to_string()
}

/// This PC's name (`COMPUTERNAME`, then `HOSTNAME`), or `""` — the setup wizard's PC-name default.
#[tauri::command]
pub fn system_hostname() -> String {
    acc_core::host::computer_name()
}

#[cfg(test)]
mod direct_link_tests;
#[cfg(test)]
mod link_loss_paths;
#[cfg(test)]
mod urgent_tests;
