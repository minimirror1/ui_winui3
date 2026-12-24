//! The census: every operation the app can be asked to do is classified, and the classification is
//! checked against the code.
//!
//! * Every command in `generate_handler!` (`lib.rs`) is exactly one of
//!   - `Logged` — changes app or device state; its wrapper runs through `oplog::track`;
//!   - `SecretLogged` — the same, and its arguments are secrets: the wrapper records only
//!     `oplog::code_only`, and neither it nor its body may log or `Debug`-format anything;
//!   - `ReadOnly` — a query (decision 4-A: read commands are not in the history); must not record;
//!   - `Internal` — plumbing with no operator-level effect (screen lifecycle, the traffic monitor's
//!     own buffers, "open this folder", a diagnostics cancel); must not record;
//!   - `Recorder` — `op_log_ui_action`: a front-end-only click has no other command to record it, so
//!     this one only records (through `record_ui_action`, which holds the allowlist).
//!
//!   A new command that is not in the table, or a table entry whose command is gone, fails the test.
//! * Every method of `AppHost` (the LAN-web side) is `Logged` or `ReadOnly` the same way, and the
//!   table must cover the whole `Host` trait.
//! * Outer layers only: the functions both layers share must not record, or 전체 정지 would be one
//!   entry per device and a scheduler job would look like an operator's click.
//! * One op span: `info_span!("op"` exists exactly once, in `oplog.rs`.

use std::collections::BTreeSet;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Class {
    Logged,
    SecretLogged,
    ReadOnly,
    Internal,
    Recorder,
}

/// Every `#[tauri::command]` in the handler list.
const COMMANDS: &[(&str, Class)] = &[
    ("backend_tasks_set_allowed", Class::Logged),
    ("backend_create_object", Class::Logged),
    ("backend_create_pc", Class::Logged),
    ("backend_create_store", Class::Logged),
    ("backend_update_object", Class::Logged),
    ("backend_update_pc", Class::Logged),
    ("backend_update_store", Class::Logged),
    ("backend_connection_test", Class::Logged),
    ("date_override_delete", Class::Logged),
    ("date_override_reconcile_now", Class::Logged),
    ("date_override_reinclude_device", Class::Logged),
    ("date_override_resolve_conflict", Class::Logged),
    ("date_override_retry_device", Class::Logged),
    ("date_override_retry_failed", Class::Logged),
    ("date_override_set_enabled", Class::Logged),
    ("date_override_upsert", Class::Logged),
    ("device_motion_ctrl", Class::Logged),
    ("device_stop_all", Class::Logged),
    ("lan_web_set_enabled", Class::Logged),
    ("lan_web_configure", Class::Logged),
    ("lan_web_end_session", Class::Logged),
    ("lan_web_firewall", Class::Logged),
    ("lan_web_clear_lockout", Class::Logged),
    ("device_move_motor", Class::Logged),
    ("device_roster_adopt", Class::Logged),
    ("device_scan", Class::Logged),
    ("device_scan_cancel", Class::Logged),
    ("device_save_file", Class::Logged),
    ("device_verify_file", Class::Logged),
    ("device_pull_motion_file", Class::Logged),
    ("device_push_motion_file", Class::Logged),
    ("device_cancel_motion_transfer", Class::Logged),
    ("ops_push_to_server", Class::Logged),
    ("ops_send_to_device", Class::Logged),
    ("ops_send_to_device_range", Class::Logged),
    ("device_error_clear", Class::Logged),
    ("device_power_ctrl", Class::Logged),
    ("device_reboot_mcu", Class::Logged),
    ("device_compliance_run", Class::Logged),
    ("device_relay_lock", Class::Logged),
    ("device_relay_unlock", Class::Logged),
    ("saved_devices_save", Class::Logged),
    ("saved_devices_clear", Class::Logged),
    ("serial_connect", Class::Logged),
    ("serial_disconnect", Class::Logged),
    ("set_theme", Class::Logged),
    ("set_virtual_mode", Class::Logged),
    ("set_last_port_auto_connect", Class::Logged),
    ("settings_patch", Class::Logged),
    ("time_sync_now", Class::Logged),
    ("set_startup_enabled", Class::Logged),
    ("legacy_import_apply", Class::Logged),
    ("legacy_import_decline", Class::Logged),
    ("legacy_removal_run", Class::Logged),
    ("legacy_removal_decline", Class::Logged),
    ("wallpaper_restore_previous", Class::Logged),
    ("wallpaper_set_fit_mode", Class::Logged),
    ("wallpaper_set_from_file", Class::Logged),
    ("wallpaper_phone_allow_firewall", Class::Logged),
    ("wallpaper_phone_change_settings", Class::Logged),
    ("wallpaper_phone_forget_wifi", Class::Logged),
    ("wallpaper_phone_start", Class::Logged),
    ("wallpaper_phone_stop", Class::Logged),
    ("updater_cancel_check", Class::Logged),
    ("updater_check_now", Class::Logged),
    ("updater_install_now", Class::Logged),
    ("updater_set_channel", Class::Logged),
    ("api_key_set", Class::SecretLogged),
    ("backend_save_settings", Class::SecretLogged),
    ("lan_web_set_password", Class::SecretLogged),
    ("wallpaper_phone_enter_wifi", Class::SecretLogged),
    ("wallpaper_phone_reveal_wifi", Class::SecretLogged),
    ("app_version", Class::ReadOnly),
    ("op_log_recent", Class::ReadOnly),
    ("system_hostname", Class::ReadOnly),
    ("api_key_get_presence", Class::ReadOnly),
    ("backend_compare", Class::ReadOnly),
    ("backend_get_settings", Class::ReadOnly),
    ("backend_get_store_detail", Class::ReadOnly),
    ("backend_get_store_list", Class::ReadOnly),
    ("date_override_get_audit", Class::ReadOnly),
    ("date_override_list", Class::ReadOnly),
    ("device_get_motor_state", Class::ReadOnly),
    ("device_get_motors", Class::ReadOnly),
    ("device_get_version", Class::ReadOnly),
    ("lan_web_status", Class::ReadOnly),
    ("lan_web_sessions", Class::ReadOnly),
    ("lan_web_probe_pc_number", Class::ReadOnly),
    ("lan_web_audit", Class::ReadOnly),
    ("device_ping", Class::ReadOnly),
    ("decode_packet_hex", Class::ReadOnly),
    ("decode_packets_hex", Class::ReadOnly),
    ("device_get_file", Class::ReadOnly),
    ("device_get_files", Class::ReadOnly),
    ("device_list_motion_files", Class::ReadOnly),
    ("device_motion_push_plans", Class::ReadOnly),
    ("device_get_operating_hours", Class::ReadOnly),
    ("device_read_schedule_file", Class::ReadOnly),
    ("ops_compare_device", Class::ReadOnly),
    ("ops_compare_device_range", Class::ReadOnly),
    ("ops_load_from_server", Class::ReadOnly),
    ("saved_devices_load", Class::ReadOnly),
    ("traffic_comraw_snapshot", Class::ReadOnly),
    ("traffic_export_log", Class::ReadOnly),
    ("traffic_serial_counts", Class::ReadOnly),
    ("traffic_serial_snapshot", Class::ReadOnly),
    ("list_serial_ports", Class::ReadOnly),
    ("serial_port_descriptions", Class::ReadOnly),
    ("serial_port_path_exists", Class::ReadOnly),
    ("serial_status", Class::ReadOnly),
    ("traffic_backend_snapshot", Class::ReadOnly),
    ("get_app_settings", Class::ReadOnly),
    ("get_time_sync_status", Class::ReadOnly),
    ("ping_payload_preview", Class::ReadOnly),
    ("get_startup_status", Class::ReadOnly),
    ("legacy_import_status", Class::ReadOnly),
    ("legacy_import_preview", Class::ReadOnly),
    ("wallpaper_get_status", Class::ReadOnly),
    ("wallpaper_phone_read_wifi", Class::ReadOnly),
    ("wallpaper_phone_session", Class::ReadOnly),
    ("wallpaper_phone_status", Class::ReadOnly),
    ("updater_channel_status", Class::ReadOnly),
    ("updater_status", Class::ReadOnly),
    ("app_frontend_ready", Class::Internal),
    ("backend_connection_test_cancel", Class::Internal),
    ("device_compliance_cancel", Class::Internal),
    ("device_motor_polling_ensure", Class::Internal),
    ("device_motor_polling_stop", Class::Internal),
    ("saved_devices_open_file", Class::Internal),
    ("traffic_comraw_clear", Class::Internal),
    ("traffic_comraw_set_capture", Class::Internal),
    ("traffic_demo_set_enabled", Class::Internal),
    ("traffic_record", Class::Internal),
    ("traffic_serial_clear", Class::Internal),
    ("traffic_serial_clear_counts", Class::Internal),
    ("traffic_backend_clear_counts", Class::Internal),
    ("traffic_backend_demo_record", Class::Internal),
    ("device_reset_ping_stats", Class::Internal),
    ("settings_open_file", Class::Internal),
    ("settings_open_folder", Class::Internal),
    ("settings_take_startup_notices", Class::Internal),
    ("wallpaper_open_folder", Class::Internal),
    ("op_log_ui_action", Class::Recorder),
];

/// Every method of `impl Host for AppHost`.
const HOST_METHODS: &[(&str, Class)] = &[
    ("pc_name", Class::ReadOnly),
    ("app_version", Class::ReadOnly),
    ("state", Class::ReadOnly),
    ("command_bus", Class::ReadOnly),
    ("subscribe", Class::ReadOnly),
    ("motion", Class::Logged),
    ("stop_all", Class::Logged),
    ("motion_files", Class::ReadOnly),
    ("inspect", Class::ReadOnly),
    ("relay", Class::Logged),
    ("power", Class::Logged),
    ("scan", Class::Logged),
    ("scan_cancel", Class::Logged),
    ("connection", Class::Logged),
    ("schedule_load", Class::ReadOnly),
    ("schedule_save", Class::Logged),
    ("schedule_compare", Class::ReadOnly),
    ("schedule_send", Class::Logged),
    ("overrides", Class::ReadOnly),
    ("override_edit", Class::Logged),
    ("store_status", Class::ReadOnly),
    ("store_test", Class::Logged),
    ("files", Class::ReadOnly),
    ("file_read", Class::ReadOnly),
    ("file_save", Class::Logged),
    ("transfer_active", Class::ReadOnly),
    ("motion_upload", Class::Logged),
    ("motion_cancel", Class::Logged),
    ("wallpaper", Class::ReadOnly),
    ("wallpaper_apply", Class::Logged),
    ("wallpaper_fit", Class::Logged),
    ("wallpaper_restore", Class::Logged),
];

/// The functions the desktop and the LAN-web layer share, and the scheduler's path: none of them
/// may record (the callers do, once).
const SHARED_INNERS: &[(&str, &str)] = &[
    ("commands/device.rs", "motion_control"),
    ("commands/device.rs", "scan"),
    ("commands/power.rs", "power_ctrl"),
    ("commands/power.rs", "relay_unlock"),
    ("commands/power.rs", "relay_lock"),
    ("commands/ops.rs", "push_to_server"),
    ("commands/ops.rs", "operator_range_send"),
    ("commands/ops.rs", "send_one_device"),
    ("commands/serial.rs", "connect"),
    ("commands/serial.rs", "disconnect"),
    ("lan_web.rs", "stop_all"),
    ("commands/date_override/mod.rs", "web_edit"),
    ("commands/date_override/mod.rs", "web_resolve_conflict"),
];

/// What a secret command's body must not contain: a log macro, or a way to print an argument.
const SECRET_FORBIDDEN: &[&str] = &[
    ":?}",
    ":#?}",
    "dbg!",
    "println!",
    "eprintln!",
    "tracing::",
    "info!(",
    "warn!(",
    "debug!(",
    "error!(",
    "trace!(",
    "{:?",
    "{:#?",
];

const HANDLER_LIST_SOURCE: &str = include_str!("../lib.rs");
const LAN_WEB_SOURCE: &str = include_str!("../lan_web.rs");
const HOST_TRAIT_SOURCE: &str = include_str!("../../crates/acc-lan-web/src/host.rs");

/// Every production source of the app crate, by the path under `src/`.
const SOURCES: &[(&str, &str)] = &[
    ("background.rs", include_str!("../background.rs")),
    ("commands/mod.rs", include_str!("../commands/mod.rs")),
    (
        "commands/backend.rs",
        include_str!("../commands/backend.rs"),
    ),
    (
        "commands/connection_test.rs",
        include_str!("../commands/connection_test.rs"),
    ),
    (
        "commands/compliance.rs",
        include_str!("../commands/compliance.rs"),
    ),
    (
        "commands/date_override/mod.rs",
        include_str!("../commands/date_override/mod.rs"),
    ),
    (
        "commands/date_override/job.rs",
        include_str!("../commands/date_override/job.rs"),
    ),
    ("commands/device.rs", include_str!("../commands/device.rs")),
    (
        "commands/diagnostics.rs",
        include_str!("../commands/diagnostics.rs"),
    ),
    ("commands/files.rs", include_str!("../commands/files.rs")),
    (
        "commands/legacy_import.rs",
        include_str!("../commands/legacy_import.rs"),
    ),
    (
        "commands/motion_files.rs",
        include_str!("../commands/motion_files.rs"),
    ),
    ("commands/ops.rs", include_str!("../commands/ops.rs")),
    ("commands/power.rs", include_str!("../commands/power.rs")),
    (
        "commands/saved_devices.rs",
        include_str!("../commands/saved_devices.rs"),
    ),
    ("commands/serial.rs", include_str!("../commands/serial.rs")),
    (
        "commands/server_monitor.rs",
        include_str!("../commands/server_monitor.rs"),
    ),
    (
        "commands/settings.rs",
        include_str!("../commands/settings.rs"),
    ),
    (
        "commands/startup.rs",
        include_str!("../commands/startup.rs"),
    ),
    (
        "commands/wallpaper.rs",
        include_str!("../commands/wallpaper.rs"),
    ),
    (
        "commands/wallpaper_phone.rs",
        include_str!("../commands/wallpaper_phone.rs"),
    ),
    ("lan_web.rs", include_str!("../lan_web.rs")),
    ("launch.rs", include_str!("../launch.rs")),
    ("oplog.rs", include_str!("../oplog.rs")),
    ("polling.rs", include_str!("../polling.rs")),
    ("updater.rs", include_str!("../updater.rs")),
];

fn source(path: &str) -> &'static str {
    SOURCES
        .iter()
        .find(|(name, _)| *name == path)
        .unwrap_or_else(|| panic!("{path} is not in SOURCES"))
        .1
}

/// The production part of a file: everything before its test module.
fn production(text: &str) -> &str {
    text.split("#[cfg(test)]\nmod tests").next().unwrap_or(text)
}

/// `commands::device::device_scan` → `("commands/device.rs", "device_scan")`.
fn locate(handler: &str) -> (String, String) {
    let mut parts: Vec<&str> = handler.split("::").collect();
    let name = parts.pop().expect("a path").to_owned();
    let file = match parts.as_slice() {
        ["commands"] => "commands/mod.rs".to_owned(),
        ["commands", "date_override"] => "commands/date_override/mod.rs".to_owned(),
        ["commands", module] => format!("commands/{module}.rs"),
        [module] => format!("{module}.rs"),
        other => panic!("unknown handler path {other:?}"),
    };
    (file, name)
}

fn handlers() -> Vec<String> {
    let (_, rest) = HANDLER_LIST_SOURCE
        .split_once("generate_handler![")
        .expect("the handler list");
    let (list, _) = rest.split_once("])").expect("the end of the handler list");
    list.split(',')
        .map(str::trim)
        .filter(|item| !item.is_empty())
        .map(str::to_owned)
        .collect()
}

/// The text of the function `name` in `text`: from its `fn` to the closing brace at the start of a
/// line (`indent` spaces in). `None` when there is no such function.
fn function<'a>(text: &'a str, name: &str, indent: usize) -> Option<&'a str> {
    let pad = " ".repeat(indent);
    let needle = format!("fn {name}(");
    let mut from = 0;
    while let Some(found) = text[from..].find(&needle) {
        let at = from + found;
        let line_start = text[..at].rfind('\n').map_or(0, |n| n + 1);
        let before = &text[line_start..at];
        // A definition: only indentation, `pub`, `pub(crate)` and `async` precede `fn`.
        let defines = before
            .split_whitespace()
            .all(|word| matches!(word, "pub" | "pub(crate)" | "async" | "const" | "unsafe"));
        if defines && before.starts_with(&pad) && !before.starts_with(&format!("{pad} ")) {
            let close = format!("\n{pad}}}\n");
            let end = text[at..]
                .find(&close)
                .map_or(text.len(), |n| at + n + close.len());
            return Some(&text[at..end]);
        }
        from = at + needle.len();
    }
    None
}

/// The command's own text, including its attribute line.
fn command_text(handler: &str) -> String {
    let (file, name) = locate(handler);
    let text = production(source(&file));
    let body =
        function(text, &name, 0).unwrap_or_else(|| panic!("{handler}: no fn {name} in {file}"));
    let start = text.find(body).unwrap();
    let before = &text[..start];
    assert!(
        before
            .trim_end()
            .rsplit('\n')
            .take(3)
            .any(|line| line.contains("#[tauri::command")),
        "{handler}: fn {name} is not a #[tauri::command]"
    );
    body.to_owned()
}

/// What is wrong with how `name` (of `class`) treats the history, given its `text`.
fn problems_with(name: &str, class: Class, text: &str, inner: Option<&str>) -> Vec<String> {
    let records = text.contains("oplog::track(") || text.contains("oplog::track_sync(");
    let mut problems = Vec::new();
    match class {
        Class::Logged | Class::SecretLogged if !records => {
            problems.push(format!(
                "{name} changes state but its wrapper does not run through oplog::track"
            ));
        }
        Class::ReadOnly | Class::Internal if records || text.contains("oplog::record(") => {
            problems.push(format!(
                "{name} is classified as not recorded but it records"
            ));
        }
        Class::Recorder if !text.contains("record_ui_action(") => {
            problems.push(format!(
                "{name} records front-end clicks but does not record"
            ));
        }
        _ => {}
    }
    if class == Class::SecretLogged {
        if !text.contains("code_only(") {
            problems.push(format!(
                "{name} is a secret command: its outcome must go through oplog::code_only"
            ));
        }
        for part in [Some(text), inner].into_iter().flatten() {
            for forbidden in SECRET_FORBIDDEN {
                if part.contains(forbidden) {
                    problems.push(format!(
                        "{name} is a secret command but its body contains {forbidden:?}"
                    ));
                }
            }
        }
    }
    problems
}

/// The handlers that are not in `table`, and the table entries that are not handlers.
fn coverage_problems(handlers: &[String], table: &[(&str, Class)]) -> Vec<String> {
    let names: Vec<&str> = handlers
        .iter()
        .map(|h| h.rsplit("::").next().unwrap())
        .collect();
    let classified: BTreeSet<&str> = table.iter().map(|(name, _)| *name).collect();
    let mut problems = Vec::new();
    for name in &names {
        if !classified.contains(name) {
            problems.push(format!(
                "command {name} is not classified (logged / read_only / secret_logged / internal)"
            ));
        }
    }
    for (name, _) in table {
        if !names.contains(name) {
            problems.push(format!(
                "{name} is classified but is not a registered command"
            ));
        }
    }
    let unique: BTreeSet<&str> = table.iter().map(|(name, _)| *name).collect();
    if unique.len() != table.len() {
        problems.push("a command is classified twice".to_owned());
    }
    problems
}

#[test]
fn every_registered_command_is_classified_and_behaves_as_classified() {
    let handlers = handlers();
    assert!(
        handlers.len() > 100,
        "the handler list was not parsed: {}",
        handlers.len()
    );
    assert_eq!(coverage_problems(&handlers, COMMANDS), Vec::<String>::new());

    let mut problems = Vec::new();
    for handler in &handlers {
        let name = handler.rsplit("::").next().unwrap();
        let class = COMMANDS.iter().find(|(n, _)| *n == name).unwrap().1;
        let text = command_text(handler);
        let (file, _) = locate(handler);
        let inner = function(production(source(&file)), &format!("{name}_inner"), 0);
        problems.extend(problems_with(name, class, &text, inner));
    }
    assert_eq!(problems, Vec::<String>::new());
}

#[test]
fn an_unclassified_command_and_a_stale_entry_fail_the_census() {
    let mut handlers = handlers();
    handlers.push("commands::device::device_brand_new".to_owned());
    let problems = coverage_problems(&handlers, COMMANDS);
    assert!(
        problems
            .iter()
            .any(|p| p.contains("device_brand_new is not classified")),
        "{problems:?}"
    );

    let fewer: Vec<String> = self::handlers().into_iter().skip(1).collect();
    let problems = coverage_problems(&fewer, COMMANDS);
    assert!(
        problems
            .iter()
            .any(|p| p.contains("is classified but is not a registered command")),
        "{problems:?}"
    );
}

#[test]
fn the_checks_catch_a_missing_record_a_stray_record_and_a_leaky_secret_command() {
    assert!(!problems_with("a", Class::Logged, "fn a() { work() }", None).is_empty());
    assert!(!problems_with("b", Class::ReadOnly, "fn b() { oplog::track(x) }", None).is_empty());
    assert!(
        !problems_with("c", Class::Internal, "fn c() { oplog::record(s, e) }", None).is_empty()
    );
    let leaky =
        "oplog::track(s, a, w, |r| e.outcome(oplog::code_only(r))) format!(\"{:?}\", settings)";
    assert!(!problems_with("d", Class::SecretLogged, leaky, None).is_empty());
    assert!(!problems_with(
        "e",
        Class::SecretLogged,
        "oplog::track(s, a, w, |r| e.outcome(oplog::plain(r)))",
        None
    )
    .is_empty());
    let leaky_inner = "tracing::info!(?settings, \"saving\")";
    let clean = "oplog::track(s, a, w, |r| e.outcome(oplog::code_only(r)))";
    assert!(!problems_with("f", Class::SecretLogged, clean, Some(leaky_inner)).is_empty());
    assert!(problems_with("g", Class::SecretLogged, clean, Some("store.save(&key)")).is_empty());
    assert!(problems_with("h", Class::Logged, "oplog::track_sync(s, a, f, e)", None).is_empty());
    assert!(!problems_with("i", Class::Recorder, "Ok(())", None).is_empty());
}

fn host_methods_of_app_host() -> Vec<String> {
    let text = production(LAN_WEB_SOURCE);
    let (_, rest) = text
        .split_once("impl Host for AppHost {\n")
        .expect("impl Host for AppHost");
    let (body, _) = rest.split_once("\n}\n").expect("end of the impl");
    body.lines()
        .filter_map(|line| line.strip_prefix("    fn "))
        .filter_map(|line| line.split('(').next())
        .map(str::to_owned)
        .collect()
}

#[test]
fn every_lan_web_host_method_is_classified_and_behaves_as_classified() {
    let methods = host_methods_of_app_host();
    assert!(methods.len() > 25, "AppHost was not parsed: {methods:?}");
    let trait_methods: Vec<String> = HOST_TRAIT_SOURCE
        .split_once("pub trait Host")
        .expect("the Host trait")
        .1
        .lines()
        .filter_map(|line| line.strip_prefix("    fn "))
        .filter_map(|line| line.split('(').next())
        .map(str::to_owned)
        .collect();
    // A method added to the trait must be classified before it can be implemented here.
    let covered: BTreeSet<&str> = HOST_METHODS.iter().map(|(name, _)| *name).collect();
    for method in trait_methods.iter().chain(&methods) {
        assert!(
            covered.contains(method.as_str()),
            "Host::{method} is not classified"
        );
    }
    for (name, _) in HOST_METHODS {
        assert!(
            methods.iter().any(|m| m == name),
            "{name} is classified but AppHost has no such method"
        );
        assert!(
            trait_methods.iter().any(|m| m == name),
            "{name} is classified but Host has no such method"
        );
    }

    let text = production(LAN_WEB_SOURCE);
    let (_, rest) = text.split_once("impl Host for AppHost {\n").unwrap();
    let (host, _) = rest.split_once("\n}\n").unwrap();
    let mut problems = Vec::new();
    for (name, class) in HOST_METHODS {
        let body = function(host, name, 4).unwrap_or_else(|| panic!("no AppHost::{name}"));
        problems.extend(problems_with(
            &format!("AppHost::{name}"),
            *class,
            body,
            None,
        ));
    }
    assert_eq!(problems, Vec::<String>::new());
}

#[test]
fn the_functions_both_layers_share_do_not_record() {
    for (file, name) in SHARED_INNERS {
        let text = production(source(file));
        let body = function(text, name, 0).unwrap_or_else(|| panic!("{file}: no fn {name}"));
        assert!(
            !body.contains("oplog::"),
            "{file}: {name} is shared by both layers and must not record"
        );
    }
}

#[test]
fn the_scheduler_and_the_servers_power_command_are_recorded_under_their_own_actor() {
    let job = production(source("commands/date_override/job.rs"));
    assert!(job.contains("OpActor::Scheduler") && job.contains("OpAction::ScheduleAutoSend"));
    let background = production(source("background.rs"));
    let sink = function(background, "send_power_ctrl", 4).expect("the SSE sink");
    assert!(sink.contains("OpActor::ServerSse") && sink.contains("oplog::track("));
}

#[test]
fn there_is_exactly_one_op_span_in_the_app() {
    let needle = concat!("info_span!(", "\"op\"");
    let count: usize = SOURCES
        .iter()
        .map(|(_, text)| production(text).matches(needle).count())
        .sum();
    assert_eq!(
        count, 1,
        "the op span is opened by oplog::op_span and nowhere else"
    );
    assert!(production(source("oplog.rs")).contains(needle));
}

#[test]
fn recording_is_only_called_from_the_outer_layers() {
    // Every file that records, and nothing else: a new recording site shows up here and must be
    // classified above. (`oplog.rs` and `updater.rs` hold the helper and the updater commands.)
    let expected: BTreeSet<&str> = [
        "background.rs",
        "commands/backend.rs",
        "commands/compliance.rs",
        "commands/connection_test.rs",
        "commands/date_override/job.rs",
        "commands/date_override/mod.rs",
        "commands/device.rs",
        "commands/files.rs",
        "commands/legacy_import.rs",
        "commands/motion_files.rs",
        "commands/ops.rs",
        "commands/power.rs",
        "commands/saved_devices.rs",
        "commands/serial.rs",
        "commands/settings.rs",
        "commands/startup.rs",
        "commands/wallpaper.rs",
        "commands/wallpaper_phone.rs",
        "lan_web.rs",
        "updater.rs",
    ]
    .into_iter()
    .collect();
    let recording: BTreeSet<&str> = SOURCES
        .iter()
        .filter(|(name, text)| *name != "oplog.rs" && production(text).contains("oplog::track"))
        .map(|(name, _)| *name)
        .collect();
    assert_eq!(recording, expected);
}
