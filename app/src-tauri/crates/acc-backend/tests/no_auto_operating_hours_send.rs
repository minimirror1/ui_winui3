//! Guard for "operating hours reach a device only when the operator presses a send button".
//!
//! WinUI's `OperatingHoursAutoSyncService` pushed the store's schedule to the whole scan range at
//! startup and again at every top of the hour. That behaviour was removed on purpose: a background
//! SET_OPERATE_TIME write can overwrite a schedule an installer set on site, with nobody watching.
//! The Operating Hours page's send buttons are the only way a schedule reaches a device now.
//!
//! The app crate cannot be built or tested on a host without the GUI system libraries, so these
//! checks read the workspace sources from here, where they run wherever `cargo test -p acc-backend`
//! does. They pin:
//!
//! * the auto-sync module, its countdown event and its wiring are gone, and nothing re-adds them;
//! * only the protocol encoder and the operator-triggered `ops_send_to_device*` commands build a
//!   SET_OPERATE_TIME request, and no background code reaches those commands;
//! * a device write carries all seven days or nothing: both send commands build their schedule
//!   through the one builder that refuses an incomplete week, before they use the serial link;
//! * the backend supervisor starts exactly the SSE and dashboard-sync services;
//! * the explicit send commands are still registered with Tauri;
//! * the hourly SNTP clock sync is untouched.

use std::fs;
use std::path::{Path, PathBuf};

/// This file's own path, relative to `src-tauri` — it names the removed identifiers on purpose, so
/// the scans skip it.
const SELF_PATH: &str = "crates/acc-backend/tests/no_auto_operating_hours_send.rs";

/// `app/src-tauri`, the Cargo workspace root.
fn tauri_dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .ancestors()
        .nth(2)
        .expect("acc-backend sits at src-tauri/crates/acc-backend")
        .to_path_buf()
}

/// One workspace source file: its path relative to `src-tauri` (always `/`-separated) and its text.
struct Source {
    path: String,
    text: String,
}

fn collect(dir: &Path, root: &Path, out: &mut Vec<Source>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };

    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            collect(&path, root, out);
        } else if path.extension().is_some_and(|extension| extension == "rs") {
            let relative = path.strip_prefix(root).expect("under src-tauri");
            out.push(Source {
                path: relative.to_string_lossy().replace('\\', "/"),
                text: fs::read_to_string(&path)
                    .unwrap_or_else(|err| panic!("cannot read {}: {err}", path.display())),
            });
        }
    }
}

/// The app crate's `src/` and every member crate's `src/` — plus their `tests/` when asked.
fn sources(include_tests: bool) -> Vec<Source> {
    let root = tauri_dir();
    let mut out = Vec::new();

    collect(&root.join("src"), &root, &mut out);
    for entry in fs::read_dir(root.join("crates"))
        .expect("crates directory")
        .flatten()
    {
        collect(&entry.path().join("src"), &root, &mut out);
        if include_tests {
            collect(&entry.path().join("tests"), &root, &mut out);
        }
    }
    out.retain(|source| source.path != SELF_PATH);

    // A scan that silently found nothing would pass every assertion below.
    for expected in ["src/background.rs", "src/commands/ops.rs", "src/lib.rs"] {
        assert!(
            out.iter().any(|source| source.path == expected),
            "{expected} was not found — did the source layout move?"
        );
    }
    out
}

/// A source with its full-line comments dropped, so prose that names an identifier does not count
/// as code that uses it.
fn code(text: &str) -> String {
    text.lines()
        .filter(|line| !line.trim_start().starts_with("//"))
        .collect::<Vec<_>>()
        .join("\n")
}

fn read(relative: &str) -> String {
    let path = tauri_dir().join(relative);
    fs::read_to_string(&path).unwrap_or_else(|err| panic!("cannot read {}: {err}", path.display()))
}

/// `text` with all whitespace removed, to match a construct whatever way rustfmt wraps it.
fn compact(text: &str) -> String {
    text.split_whitespace().collect()
}

/// Paths of the sources whose code contains `needle` and that are not in `allowed`.
fn offenders<'a>(sources: &'a [Source], needle: &str, allowed: &[&str]) -> Vec<&'a str> {
    sources
        .iter()
        .filter(|source| !allowed.contains(&source.path.as_str()))
        .filter(|source| code(&source.text).contains(needle))
        .map(|source| source.path.as_str())
        .collect()
}

/// The service, its payload/event and its adapters are all gone — files, identifiers and event
/// name — in the sources and in the tests.
#[test]
fn the_operating_hours_auto_sync_service_and_its_wiring_are_gone() {
    let root = tauri_dir();
    for removed in [
        "crates/acc-backend/src/ops_autosync.rs",
        "crates/acc-backend/tests/ops_autosync.rs",
    ] {
        assert!(!root.join(removed).exists(), "{removed} is back");
    }

    let everything = sources(true);
    for name in [
        "OperatingHoursAutoSync",
        "ops_autosync",
        "AutosyncCountdown",
        "OPS_AUTOSYNC_COUNTDOWN",
        "autosync-countdown",
        "OperatingHoursScheduleSource",
        "OperatingHoursDeviceSync",
        "AppOperatingHours",
        "delay_to_next_top_of_hour",
    ] {
        assert_eq!(
            offenders(&everything, name, &[]),
            Vec::<&str>::new(),
            "`{name}` is back — the automatic operating-hours sync was removed on purpose"
        );
    }
}

/// Only the protocol encoder and the operator-triggered commands in `commands/ops.rs` build a
/// SET_OPERATE_TIME request, and nothing else in the app calls the functions that send one.
#[test]
fn only_the_operator_commands_send_set_operate_time() {
    let production = sources(false);

    assert_eq!(
        offenders(
            &production,
            "encode_set_operate_time(",
            &[
                // Defines the encoder.
                "crates/acc-protocol/src/serializer.rs",
                // `ops_send_to_device` / `ops_send_to_device_range`, both button-driven.
                "src/commands/ops.rs",
            ],
        ),
        Vec::<&str>::new(),
        "a new caller builds a SET_OPERATE_TIME packet"
    );

    assert_eq!(
        offenders(
            &production,
            "BinaryCommand::SetOperateTime",
            &[
                // The encoder stamps the command byte.
                "crates/acc-protocol/src/serializer.rs",
                // The virtual device *answers* SET_OPERATE_TIME; it never originates one.
                "crates/acc-core/src/virtual_device.rs",
                "src/commands/ops.rs",
            ],
        ),
        Vec::<&str>::new(),
        "a new module names the SET_OPERATE_TIME command"
    );

    // The write path inside `commands/ops.rs`, by name. `lib.rs` only registers the two commands.
    for entry_point in [
        "ops_send_to_device",
        "send_schedule_to_device_range",
        "send_one_device",
    ] {
        assert_eq!(
            offenders(
                &production,
                entry_point,
                &["src/commands/ops.rs", "src/lib.rs"]
            ),
            Vec::<&str>::new(),
            "`{entry_point}` is reached from outside the operator commands"
        );
    }

    // Startup and background code never reaches the Operating Hours commands at all.
    let background = code(&read("src/background.rs"));
    assert!(
        !background.contains("commands::ops"),
        "background.rs reaches into commands::ops"
    );
}

/// The text of `signature`'s function in `ops` (code compacted by [`compact`]), up to the next
/// `#[tauri::command]` attribute or the end of the file.
fn command_body<'a>(ops: &'a str, signature: &str) -> &'a str {
    let start = ops
        .find(signature)
        .unwrap_or_else(|| panic!("{signature} is gone from commands/ops.rs"));
    let rest = &ops[start..];
    &rest[..rest.find("#[tauri::command]").unwrap_or(rest.len())]
}

/// A device write carries all seven days or nothing. The wire schedule is built in one place,
/// `schedule_for_device_push`, which refuses anything but a full week — so an empty or short list
/// never goes out with zero-filled slots and no send path pads a gap with a default of its own —
/// and both commands ask it before they borrow the serial link.
#[test]
fn the_explicit_send_commands_refuse_an_incomplete_week_before_using_the_link() {
    let ops = compact(&code(&read("src/commands/ops.rs")));

    assert!(
        ops.contains("if!is_complete_week(&days){returnErr(INCOMPLETE_WEEK_ERROR.to_owned());}"),
        "schedule_for_device_push no longer refuses an incomplete week"
    );

    for (command, link) in [
        ("pubasyncfnops_send_to_device(", "live_service("),
        (
            "pubasyncfnops_send_to_device_range(",
            "send_schedule_to_device_range_reporting(",
        ),
    ] {
        let body = command_body(&ops, command);
        let guard = body.find("schedule_for_device_push(&days)?");

        assert!(
            guard.is_some() && guard < body.find(link),
            "{command} must build its schedule through the guard before it uses the link"
        );
    }
}

/// The supervisor is handed exactly the SSE and dashboard-sync tasks. A third service has to be a
/// conscious change to this test, not a side effect.
#[test]
fn the_backend_supervisor_starts_exactly_the_sse_and_dashboard_services() {
    let background = compact(&code(&read("src/background.rs")));

    assert_eq!(
        background.matches("vec![").count(),
        1,
        "background.rs builds more than one task list"
    );
    let start = background.find("vec![").expect("a task list") + "vec![".len();
    let end = start + background[start..].find(']').expect("a closed task list");

    assert_eq!(
        background[start..end].trim_end_matches(','),
        "sse_task,dashboard_task"
    );
}

/// The send buttons call these two commands; unregistering either would leave the page with no way
/// to write a schedule.
#[test]
fn the_explicit_send_commands_stay_registered() {
    let lib = read("src/lib.rs");

    for command in [
        "commands::ops::ops_send_to_device,",
        "commands::ops::ops_send_to_device_range,",
    ] {
        assert!(lib.contains(command), "{command} is no longer registered");
    }
}

/// The hourly SNTP clock sync is a different job from the schedule push and stays as it was: an
/// immediate first tick, then every hour, started from `setup` without waiting for an API key.
#[test]
fn the_hourly_network_time_sync_is_unchanged() {
    let background = read("src/background.rs");

    for expected in [
        "const NETWORK_TIME_SYNC_INTERVAL: Duration = Duration::from_secs(60 * 60);",
        "pub async fn run_network_time_loop(app: AppHandle) {",
        "tokio::time::interval(NETWORK_TIME_SYNC_INTERVAL)",
        "state.time.synchronize();",
        "TIME_SYNC_STATUS,",
    ] {
        assert!(
            background.contains(expected),
            "background.rs lost: {expected}"
        );
    }

    assert!(
        read("src/lib.rs").contains("background::run_network_time_loop(time_sync_handle)"),
        "setup no longer starts the network time loop"
    );
}
