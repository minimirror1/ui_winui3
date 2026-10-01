pub mod commands;
pub mod events;
mod state;

use tauri::Manager;

use state::AppState;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            let data_dir = app.path().app_local_data_dir()?;
            app.manage(AppState::new(data_dir));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::app_version,
            commands::device::device_ping,
            commands::device::device_scan,
            commands::serial::list_serial_ports,
            commands::serial::serial_connect,
            commands::serial::serial_disconnect,
            commands::serial::serial_status,
            commands::settings::get_app_settings,
            commands::settings::set_theme,
            commands::settings::set_virtual_mode,
            commands::settings::set_last_port_auto_connect,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Animatronics Control Center");
}
