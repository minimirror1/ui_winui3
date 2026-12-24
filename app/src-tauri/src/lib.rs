pub mod background;
pub mod commands;
pub mod events;
mod lan_web;
pub mod launch;
mod logging;
pub mod oplog;
mod panic_hook;
pub mod polling;
mod state;
pub mod updater;

use tauri::Manager;

use state::AppState;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Installed before `tauri::Builder` itself so a panic during plugin/builder construction or
    // `.setup()` — not just inside a running command — is logged. `docs/architecture.md` §6.2
    // item 4; see `panic_hook.rs` for why this single early install is enough (no second install
    // needed after `logging::init`).
    panic_hook::install();

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        // Safe mode shows `recovery.html` instead of the React app; see `launch.rs`.
        .on_page_load(|webview, payload| launch::redirect_to_recovery(webview, payload))
        .setup(|app| {
            let data_dir = app.path().app_local_data_dir()?;

            // `App.xaml.cs` never had an equivalent — WinUI's transport-layer `OnLog`/`OnError`
            // had no subscriber (`docs/architecture.md` §7.1). Installed before anything else so
            // every later step, including `AppState::new`, is covered. A failure here (e.g. an
            // unwritable data dir) is not fatal — the app still runs, just unlogged.
            let log_guard = logging::init(&data_dir, cfg!(debug_assertions)).ok();
            // Leaked rather than threaded through `AppState`: the non-blocking writer's flush
            // thread only needs to outlive the process, and `AppState` has no teardown path that
            // would otherwise drop it early.
            if let Some(guard) = log_guard {
                Box::leak(Box::new(guard));
            }
            // Held for the process lifetime: `acc-launcher --check-only` does not force-install
            // over a running app, launcher-started or not (audit I9).
            if let Ok(Some(lock)) = acc_update::handoff::hold_app_instance_lock(&data_dir) {
                Box::leak(Box::new(lock));
            }

            // Before `AppState::new`: records this start (a launch that never finishes is counted
            // by the next one) and decides safe mode. See `launch.rs`.
            let safe_mode = launch::begin(&data_dir, &app.package_info().version.to_string());

            let mut state = AppState::new(data_dir.clone());
            // The history file carries the app version on every line, and keeps one year: trimmed
            // once per launch, here and not on a new task (a year of history is a few MB).
            state.op_log = state
                .op_log
                .clone()
                .app_version(app.package_info().version.to_string());
            state.op_log.prune(chrono::Utc::now());

            // Cloned before `.manage()` takes ownership: both background tasks outlive any single
            // command invocation, so they hold the `Arc`s directly instead of reaching for
            // `State<AppState>` on every tick.
            let taps = state.traffic.clone();
            let _ = state.app_handle.set(app.handle().clone());
            app.manage(state);
            // Here, not in the screen: an upload session goes on while the user is on another tab.
            app.manage(commands::wallpaper_phone::WallpaperPhone::new(
                app.handle(),
                &data_dir,
            ));

            let lan_web = lan_web::LanWeb::new(app.handle(), &data_dir);
            let lan_service = lan_web.0.clone();
            app.manage(lan_web);
            if safe_mode.is_none() {
                // Restarts the server on a network change, so it is off in safe mode too.
                lan_service.start_network_watcher(tauri::async_runtime::handle().inner());
                tauri::async_runtime::spawn(async move {
                    if let Err(error) = lan_service.configure(lan_service.settings()).await {
                        tracing::warn!(%error, "LAN web startup failed");
                    }
                });
            }

            // Also in safe mode: the recovery page's "지금 업데이트" needs it.
            updater::start(app.handle(), data_dir);

            // Safe mode runs none of the background loops below.
            if safe_mode.is_some() {
                return Ok(());
            }

            // Launch at Windows startup: first-run default ON, then the user's choice, with the
            // path healed (`commands/startup.rs`). Release builds only — `tauri dev` must not
            // register a `target\debug` exe — and off the main thread so it never delays the window.
            if !cfg!(debug_assertions) {
                let startup_handle = app.handle().clone();
                tauri::async_runtime::spawn_blocking(move || {
                    commands::startup::reconcile_at_launch(&startup_handle);
                });
            }

            let ping_stats_handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                polling::run_ping_stats_flush_loop(ping_stats_handle).await;
            });

            let board_check_handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                polling::run_board_check_loop(board_check_handle).await;
            });

            let handle = app.handle().clone();
            let flush_taps = taps.clone();
            tauri::async_runtime::spawn(async move {
                commands::diagnostics::run_flush_loop(handle, flush_taps).await;
            });
            tauri::async_runtime::spawn(async move {
                commands::diagnostics::run_demo_loop(taps).await;
            });

            let backend_traffic_handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                commands::server_monitor::run_backend_traffic_emit_loop(backend_traffic_handle)
                    .await;
            });

            // `App.xaml.cs:33` — step 2 of the start sequence: SNTP now, then hourly. Unlike the
            // backend services (SSE, dashboard sync), this is not gated on the API key, so it
            // starts here rather than waiting for the frontend's boot gate (see `background.rs`).
            let time_sync_handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                background::run_network_time_loop(time_sync_handle).await;
            });

            Ok(())
        })
        // `MainWindow_Closed` — `BackendPowerSseService.Stop()`, plus the dashboard sync loop WinUI
        // forgot.
        .on_window_event(|window, event| {
            if matches!(event, tauri::WindowEvent::CloseRequested { .. }) {
                background::stop_backend_services(window.app_handle());
                polling::stop_all_polling(window.app_handle());
            }
        })
        .invoke_handler(tauri::generate_handler![
            background::backend_tasks_set_allowed,
            commands::app_version,
            oplog::op_log_recent,
            oplog::op_log_ui_action,
            commands::system_hostname,
            launch::app_frontend_ready,
            commands::backend::api_key_get_presence,
            commands::backend::api_key_set,
            commands::backend::backend_compare,
            commands::backend::backend_create_object,
            commands::backend::backend_create_pc,
            commands::backend::backend_create_store,
            commands::backend::backend_get_settings,
            commands::backend::backend_get_store_detail,
            commands::backend::backend_get_store_list,
            commands::backend::backend_save_settings,
            commands::backend::backend_update_object,
            commands::backend::backend_update_pc,
            commands::backend::backend_update_store,
            commands::connection_test::backend_connection_test,
            commands::connection_test::backend_connection_test_cancel,
            commands::compliance::device_compliance_cancel,
            commands::compliance::device_compliance_run,
            commands::date_override::date_override_delete,
            commands::date_override::date_override_get_audit,
            commands::date_override::date_override_list,
            commands::date_override::date_override_reconcile_now,
            commands::date_override::date_override_reinclude_device,
            commands::date_override::date_override_resolve_conflict,
            commands::date_override::date_override_retry_device,
            commands::date_override::date_override_retry_failed,
            commands::date_override::date_override_set_enabled,
            commands::date_override::date_override_upsert,
            commands::device::device_get_motor_state,
            commands::device::device_get_motors,
            commands::device::device_get_version,
            commands::device::device_motion_ctrl,
            lan_web::device_stop_all,
            lan_web::lan_web_status,
            lan_web::lan_web_set_enabled,
            lan_web::lan_web_configure,
            lan_web::lan_web_set_password,
            lan_web::lan_web_sessions,
            lan_web::lan_web_end_session,
            lan_web::lan_web_firewall,
            lan_web::lan_web_probe_pc_number,
            lan_web::lan_web_clear_lockout,
            lan_web::lan_web_audit,
            commands::device::device_move_motor,
            commands::device::device_ping,
            commands::device::device_reset_ping_stats,
            commands::device::device_roster_adopt,
            commands::device::device_scan,
            commands::device::device_scan_cancel,
            commands::diagnostics::decode_packet_hex,
            commands::diagnostics::decode_packets_hex,
            commands::files::device_get_file,
            commands::files::device_get_files,
            commands::files::device_save_file,
            commands::files::device_verify_file,
            commands::motion_files::device_list_motion_files,
            commands::motion_files::device_pull_motion_file,
            commands::motion_files::device_motion_push_plans,
            commands::motion_files::device_push_motion_file,
            commands::motion_files::device_cancel_motion_transfer,
            commands::ops::device_get_operating_hours,
            commands::ops::device_read_schedule_file,
            commands::ops::ops_compare_device,
            commands::ops::ops_compare_device_range,
            commands::ops::ops_load_from_server,
            commands::ops::ops_push_to_server,
            commands::ops::ops_send_to_device,
            commands::ops::ops_send_to_device_range,
            polling::device_motor_polling_ensure,
            polling::device_motor_polling_stop,
            commands::power::device_error_clear,
            commands::power::device_power_ctrl,
            commands::power::device_reboot_mcu,
            commands::power::device_relay_lock,
            commands::power::device_relay_unlock,
            commands::saved_devices::saved_devices_load,
            commands::saved_devices::saved_devices_save,
            commands::saved_devices::saved_devices_clear,
            commands::saved_devices::saved_devices_open_file,
            commands::diagnostics::traffic_comraw_clear,
            commands::diagnostics::traffic_comraw_set_capture,
            commands::diagnostics::traffic_comraw_snapshot,
            commands::diagnostics::traffic_demo_set_enabled,
            commands::diagnostics::traffic_export_log,
            commands::diagnostics::traffic_record,
            commands::diagnostics::traffic_serial_clear,
            commands::diagnostics::traffic_serial_clear_counts,
            commands::diagnostics::traffic_serial_counts,
            commands::diagnostics::traffic_serial_snapshot,
            commands::serial::list_serial_ports,
            commands::serial::serial_connect,
            commands::serial::serial_disconnect,
            commands::serial::serial_port_descriptions,
            commands::serial::serial_port_path_exists,
            commands::serial::serial_status,
            commands::server_monitor::traffic_backend_clear_counts,
            commands::server_monitor::traffic_backend_demo_record,
            commands::server_monitor::traffic_backend_snapshot,
            commands::settings::get_app_settings,
            commands::settings::get_time_sync_status,
            commands::settings::ping_payload_preview,
            commands::settings::set_theme,
            commands::settings::set_virtual_mode,
            commands::settings::set_last_port_auto_connect,
            commands::settings::settings_open_file,
            commands::settings::settings_open_folder,
            commands::settings::settings_patch,
            commands::settings::settings_take_startup_notices,
            commands::settings::time_sync_now,
            commands::startup::get_startup_status,
            commands::startup::set_startup_enabled,
            commands::legacy_import::legacy_import_status,
            commands::legacy_import::legacy_import_preview,
            commands::legacy_import::legacy_import_apply,
            commands::legacy_import::legacy_import_decline,
            commands::legacy_import::legacy_removal_run,
            commands::legacy_import::legacy_removal_decline,
            commands::wallpaper::wallpaper_get_status,
            commands::wallpaper::wallpaper_open_folder,
            commands::wallpaper::wallpaper_restore_previous,
            commands::wallpaper::wallpaper_set_fit_mode,
            commands::wallpaper::wallpaper_set_from_file,
            commands::wallpaper_phone::wallpaper_phone_allow_firewall,
            commands::wallpaper_phone::wallpaper_phone_change_settings,
            commands::wallpaper_phone::wallpaper_phone_enter_wifi,
            commands::wallpaper_phone::wallpaper_phone_forget_wifi,
            commands::wallpaper_phone::wallpaper_phone_read_wifi,
            commands::wallpaper_phone::wallpaper_phone_reveal_wifi,
            commands::wallpaper_phone::wallpaper_phone_session,
            commands::wallpaper_phone::wallpaper_phone_start,
            commands::wallpaper_phone::wallpaper_phone_status,
            commands::wallpaper_phone::wallpaper_phone_stop,
            updater::updater_cancel_check,
            updater::updater_channel_status,
            updater::updater_check_now,
            updater::updater_install_now,
            updater::updater_set_channel,
            updater::updater_status,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Animatronics Control Center")
        // `RunEvent::ExitRequested` is the other half of the teardown: a quit that never raised
        // `CloseRequested` (tray/menu quit, `tauri-plugin-process` restart) still stops both
        // services. `stop_backend_services` is idempotent, so both firing is fine.
        .run(|app, event| {
            if matches!(event, tauri::RunEvent::ExitRequested { .. }) {
                background::stop_backend_services(app);
                polling::stop_all_polling(app);
            }
            // A normal quit: tells `launch-state.json` this was not a crash.
            if matches!(event, tauri::RunEvent::Exit) {
                polling::flush_ping_stats(app);
                launch::record_exit();
            }
        });
}
