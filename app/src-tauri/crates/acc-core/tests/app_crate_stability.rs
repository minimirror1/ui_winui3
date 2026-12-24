//! Source guards for q10-c7-5's app-crate stability fixes. The app crate cannot be built on a host
//! without the GUI system libraries, so — like `time_sync_off_main_thread.rs` — this reads its
//! sources as text and pins the shapes the fixes depend on:
//!
//! - every settings command that mutates `AppSettings`/`BackendSettings` goes through
//!   `acc_core::settings::update_and_save` (copy → save → commit), never `mutate; save()?`;
//! - `set_virtual_mode` persists before it touches the live session;
//! - `device_scan` (its `scan` body) is cancellable and a cancelled scan does not replace the roster;
//! - `scan` adds the missing saved devices to the roster, not to its reply;
//! - `time_sync_now` is an `async fn` that runs the SNTP round trip via `spawn_blocking`;
//! - `api_key_set` restarts running backend services after a new key, and not after a clear.

use std::fs;
use std::path::{Path, PathBuf};

/// `app/src-tauri`, the Cargo workspace root.
fn tauri_dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .ancestors()
        .nth(2)
        .expect("acc-core sits at src-tauri/crates/acc-core")
        .to_path_buf()
}

/// The file's text with `//` comment lines removed and its inline `#[cfg(test)]` module cut off.
fn code(relative: &str) -> String {
    let text = fs::read_to_string(tauri_dir().join(relative))
        .unwrap_or_else(|err| panic!("{relative}: {err}"));
    let code: String = text
        .lines()
        .filter(|line| !line.trim_start().starts_with("//"))
        .map(|line| format!("{line}\n"))
        .collect();
    code.split("\n#[cfg(test)]").next().unwrap_or("").to_owned()
}

/// From the `#[tauri::command…]` attribute above `fn name(` to the function's closing `}` at
/// column 0.
fn command(code: &str, name: &str) -> String {
    let signature = format!("fn {name}(");
    let at = code
        .find(&signature)
        .unwrap_or_else(|| panic!("`{signature}` not found"));
    let start = code[..at]
        .rfind("#[tauri::command")
        .unwrap_or_else(|| panic!("`{name}` has no #[tauri::command] attribute"));
    let end = at + code[at..].find("\n}\n").expect("a closing brace at column 0");
    code[start..end + 2].to_owned()
}

/// From `fn name(` to the function's closing `}` at column 0 — for the plain `pub(crate)` bodies a
/// command delegates to (the LAN web runs the same bodies).
fn function(code: &str, name: &str) -> String {
    let signature = format!("fn {name}(");
    let at = code
        .find(&signature)
        .unwrap_or_else(|| panic!("`{signature}` not found"));
    let end = at + code[at..].find("\n}\n").expect("a closing brace at column 0");
    code[at..end + 2].to_owned()
}

/// What a command does: its `<name>_inner` body when the command is a thin recording wrapper around
/// one (the operation history is written by the wrapper), otherwise the command itself.
fn command_body(code: &str, name: &str) -> String {
    let inner = format!("{name}_inner");
    if code.contains(&format!("fn {inner}(")) {
        function(code, &inner)
    } else {
        command(code, name)
    }
}

fn index_of(haystack: &str, needle: &str, context: &str) -> usize {
    haystack
        .find(needle)
        .unwrap_or_else(|| panic!("{context}: `{needle}` not found"))
}

#[test]
fn settings_commands_save_through_the_rollback_helper() {
    let settings = code("src/commands/settings.rs");
    let serial = code("src/commands/serial.rs");
    let backend = code("src/commands/backend.rs");

    for (source, name, path) in [
        (&settings, "set_theme", "&state.settings_file"),
        (&settings, "set_virtual_mode", "&state.settings_file"),
        (&settings, "set_last_port_auto_connect", "&state.settings_file"),
        (&settings, "settings_patch", "&state.settings_file"),
        (&backend, "backend_save_settings", "&state.backend_settings_file"),
    ] {
        let body = command_body(source, name);
        assert!(
            body.contains("update_and_save(&mut *") && body.contains(path),
            "{name} must save via update_and_save(…, {path}, …)"
        );
        assert!(
            !body.contains(".save("),
            "{name} must not mutate the shared settings and then call .save() directly"
        );
    }

    // `serial_connect` delegates to `connect`, which the LAN web's 재연결 also runs.
    assert!(command_body(&serial, "serial_connect").contains("connect(&state, request).await"));
    let body = function(&serial, "connect");
    assert!(body.contains("update_and_save(&mut *") && body.contains("&state.settings_file"));
    assert!(!body.contains(".save("), "connect must not call .save() directly");
}

#[test]
fn settings_patch_restarts_status_polling_when_the_toggle_changes() {
    let settings = code("src/commands/settings.rs");
    assert!(command(&settings, "settings_patch").contains("app: AppHandle,"));
    let body = command_body(&settings, "settings_patch");

    assert!(body.contains("settings.is_periodic_ping_enabled != ping_enabled_before"));
    let unlocked = index_of(&body, "\n    };\n", "settings_patch");
    let guarded = index_of(&body, "if ping_toggled {", "settings_patch");
    let ensured = index_of(&body, "crate::polling::ensure_status_polling(&app);", "settings_patch");
    assert!(
        unlocked < guarded && guarded < ensured,
        "only on a real change, and after the settings lock is released"
    );
}

#[test]
fn set_virtual_mode_persists_before_touching_the_session() {
    let body = command_body(&code("src/commands/settings.rs"), "set_virtual_mode");

    let saved = index_of(&body, "update_and_save(", "set_virtual_mode");
    let disconnected = index_of(&body, "session.disconnect()", "set_virtual_mode");
    let connected = index_of(&body, "session\n            .connect_with(", "set_virtual_mode");
    assert!(saved < disconnected, "save must come before session.disconnect()");
    assert!(saved < connected, "save must come before connect_with");

    // A failed (virtual) connect still leaves the flags matching the empty session.
    assert!(body.contains("serial.connected = matches!(connected, Ok(true));"));
    assert!(body.contains("serial.virtual_mode = enabled;"));
}

#[test]
fn device_scan_is_cancellable_and_a_cancelled_scan_keeps_the_roster() {
    let device = code("src/commands/device.rs");
    // `device_scan` delegates to `scan`, which the LAN web's 장치 찾기 also runs.
    assert!(command_body(&device, "device_scan").contains("scan(&app, &state, start_id, end_id).await"));
    let body = function(&device, "scan");

    let begun = index_of(&body, "state.scan_cancel.begin()", "device_scan");
    let locked = index_of(&body, "live_service(state).await", "device_scan");
    assert!(begun < locked, "the cancel flag is installed before waiting for the port");

    let looped = index_of(&body, "for (step, target) in", "device_scan");
    let checked = looped + index_of(&body[looped..], "scan_run.is_cancelled()", "device_scan");
    // The probe runs under the `Scan` log scope: an empty id is normal, not a warning.
    let pinged = index_of(
        &body,
        "service.scoped(CommScope::Scan).ping_device(target)",
        "device_scan",
    );
    assert!(looped < checked && checked < pinged, "checked before every ping");
    // A direct cable's one PING ahead of the range is checked too.
    let asked = index_of(&body, "scan_run.is_cancelled()", "device_scan");
    let discovery = index_of(&body, "discover_cabled_board(", "device_scan");
    assert!(asked < discovery && discovery < looped, "checked before the discovery ping");

    let early = index_of(&body, "if cancelled {", "device_scan");
    let replaced = index_of(&body, "state.device_roster.replace(", "device_scan");
    let polling = index_of(&body, "ensure_status_polling(app)", "device_scan");
    assert!(
        early < replaced && early < polling,
        "a cancelled scan returns before replacing the roster / restarting polling"
    );

    let cancel = command_body(&device, "device_scan_cancel");
    assert!(cancel.contains("state.scan_cancel.request_cancel()"));
    assert!(
        !cancel.contains("live_serial") && !cancel.contains("live_service"),
        "device_scan_cancel must not wait on the port the scan holds"
    );
}

#[test]
fn scan_merges_missing_saved_devices_before_replacing_the_roster() {
    let body = function(&code("src/commands/device.rs"), "scan");

    let answered = index_of(&body, "found.iter().map(|d| device_dto(state, d))", "scan");
    let cancelled = index_of(&body, "if cancelled {", "scan");
    let merged = index_of(&body, "saved_devices::with_missing_saved(found,", "scan");
    let replaced = index_of(&body, "state.device_roster.replace(roster)", "scan");
    assert!(
        answered < merged,
        "the reply lists found devices only — the frontend's missing-device compare needs that"
    );
    assert!(cancelled < merged && merged < replaced);
}

#[test]
fn a_stop_interrupts_scan_and_both_motion_transfers() {
    let device = code("src/commands/device.rs");
    let motion = code("src/commands/motion_files.rs");
    let transfer = "transfer_cancelled(state, stops)";

    for (source, name, looped, check) in [
        (
            &device,
            "scan",
            "for (step, target) in",
            "state.lan_commands.stops() != stops",
        ),
        (&motion, "pull_motion_file", "loop {", transfer),
        (
            &motion,
            "push_motion_file",
            "for slice in bytes[offset as usize..].chunks(step)",
            transfer,
        ),
    ] {
        let body = function(source, name);
        let saved = index_of(&body, "let stops = state.lan_commands.stops();", name);
        let locked = index_of(&body, "live_service(state).await", name);
        assert!(
            saved < locked,
            "{name}: the stop count is read before waiting for the port"
        );
        let looped = index_of(&body, looped, name);
        assert!(
            body[looped..].contains(check),
            "{name}: compared inside the loop"
        );
    }

    assert!(function(&motion, "transfer_cancelled").contains("state.lan_commands.stops() != stops"));
    // Before BEGIN, before each chunk, and the closure the retries listen to: after the last
    // chunk an abort would store the file.
    let push = function(&motion, "push_motion_file");
    assert_eq!(push.matches(transfer).count(), 3);
    assert!(
        push.rfind(transfer) < push.find("encode_write_file_chunk("),
        "no cancel check between a chunk and the COMMIT"
    );
    // Nor in the retries of the last chunk, of an empty file's BEGIN, or of COMMIT.
    for gate in [
        "total_bytes > 0 && cancelled()",
        "!is_last_chunk && cancelled()",
        "interrupted: &|| false",
    ] {
        assert!(push.contains(gate), "push_motion_file: `{gate}`");
    }
}

#[test]
fn every_power_command_is_counted_before_waiting_for_the_port() {
    for (path, name, wait) in [
        (
            "src/commands/power.rs",
            "power_ctrl",
            "live_service(state).await",
        ),
        (
            "src/background.rs",
            "send_power_ctrl",
            "live_service(&state).await",
        ),
    ] {
        let body = function(&code(path), name);
        let raised = index_of(&body, "state.lan_commands.raise_stops();", name);
        assert!(
            raised < index_of(&body, wait, name),
            "{name}: counted before the port"
        );
    }
}

#[test]
fn device_scan_cancel_is_registered() {
    let lib = code("src/lib.rs");
    assert!(lib.contains("commands::device::device_scan_cancel,"));
}

#[test]
fn time_sync_now_runs_the_sntp_round_trip_on_the_blocking_pool() {
    let settings = code("src/commands/settings.rs");
    assert!(command(&settings, "time_sync_now").contains("pub async fn time_sync_now("));
    let body = command_body(&settings, "time_sync_now");
    let spawned = index_of(&body, "tauri::async_runtime::spawn_blocking(oplog::with_current_span(move ||", "time_sync_now");
    let synced = index_of(&body, ".time.synchronize()", "time_sync_now");
    let awaited = index_of(&body, ".await;", "time_sync_now");
    assert!(spawned < synced && synced < awaited, "synchronize() runs inside spawn_blocking");
}

#[test]
fn saving_a_new_api_key_restarts_running_backend_services() {
    let backend = code("src/commands/backend.rs");
    assert!(command(&backend, "api_key_set").contains("app: AppHandle,"));
    let body = command_body(&backend, "api_key_set");

    let saved = index_of(&body, "store.save(&api_key)", "api_key_set");
    let restarted = index_of(
        &body,
        "restart_backend_services_if_running(app)",
        "api_key_set",
    );
    assert!(saved < restarted, "the loops must be rebuilt from the key just saved");

    // "if running": services that are off stay off.
    let background = code("src/background.rs");
    let restart = function(&background, "restart_backend_services_if_running");
    let idle = index_of(&restart, "if !running {\n        return;", "restart");
    let restarting = index_of(&restart, "restart_on_fresh_config(", "restart");
    assert!(idle < restarting);

    // What it reads, stops and starts: the config and key just saved go into the new loops.
    index_of(&restart, "|| current_config(&app.state::<AppState>()),", "restart");
    index_of(&restart, "|| stop_backend_services(app),", "restart");
    index_of(&restart, "start_with_config(app, true, config)", "restart");
    assert!(function(&background, "current_config")
        .contains("build_config(&settings, &state.api_key_store)"));

    // Read, then stop, then start — and a failed read stops nothing.
    let flow = function(&background, "restart_on_fresh_config");
    let read = index_of(&flow, "match read() {", "restart flow");
    let ok = index_of(&flow, "Ok(config) => {", "restart flow");
    let stopped = index_of(&flow, "stop();", "restart flow");
    let started = index_of(&flow, "start(config);", "restart flow");
    let failed = index_of(&flow, "Err(err) =>", "restart flow");
    assert!(read < ok && ok < stopped && stopped < started && started < failed);
    assert_eq!(flow.matches("stop()").count(), 1);
}

#[test]
fn clearing_the_api_key_does_not_restart_them() {
    let backend = code("src/commands/backend.rs");
    let body = command_body(&backend, "api_key_set");

    assert!(body.contains(".map(|key| !key.trim().is_empty())"));
    let guarded = index_of(&body, "if has_key {", "api_key_set");
    let closed = guarded + index_of(&body[guarded..], "\n    }\n", "api_key_set");
    assert!(body[guarded..closed].contains("restart_backend_services_if_running(app)"));

    for text in [&body, &command(&backend, "api_key_set")] {
        assert!(!text.contains("stop_backend_services"));
    }
    assert_eq!(body.matches("restart_backend_services_if_running").count(), 1);
    assert!(!command(&backend, "api_key_set").contains("restart_backend_services"));
}

/// The extractor itself: it finds the command, stops at its closing brace, and skips comments.
#[test]
fn the_command_extractor_scopes_to_one_function() {
    let text = "#[tauri::command]\npub fn a() {\n    x.save(p);\n}\n\n#[tauri::command]\npub fn b() {\n    // y.save(p);\n    update_and_save(&mut *s);\n}\n";
    let stripped: String = text
        .lines()
        .filter(|line| !line.trim_start().starts_with("//"))
        .map(|line| format!("{line}\n"))
        .collect();

    assert!(command(&stripped, "a").contains(".save("));
    let b = command(&stripped, "b");
    assert!(b.starts_with("#[tauri::command]\npub fn b()"));
    assert!(!b.contains(".save("));
    assert!(b.ends_with("\n}"));
}
