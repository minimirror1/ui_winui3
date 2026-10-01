use serde::Serialize;
use tauri::Manager;
use ts_rs::TS;

/// Sample DTO proving the Rust -> `src/ipc/bindings.ts` type-generation pipeline. Real
/// command DTOs land in Phase 5+ alongside each feature (see docs/architecture.md §3.2/§3.4).
#[derive(Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../src/ipc/bindings.ts")]
pub struct AppInfo {
    pub version: String,
}

/// Health-check command: confirms the frontend -> Rust -> frontend IPC round trip works.
#[tauri::command]
pub fn app_version(app: tauri::AppHandle) -> String {
    app.package_info().version.to_string()
}
