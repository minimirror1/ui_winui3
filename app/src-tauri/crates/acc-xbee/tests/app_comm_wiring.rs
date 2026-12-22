//! Source guards for the communication-log wiring in the app crate (P1). The app crate cannot be
//! built on a host without the GUI libraries in every environment, so — like
//! `acc-core/tests/app_crate_stability.rs` — this reads its sources as text and pins the shapes the
//! log depends on: which scope each caller talks under, and that every transfer ends in one
//! summary line.

use std::path::{Path, PathBuf};

fn tauri_dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .ancestors()
        .nth(2)
        .expect("acc-xbee sits at src-tauri/crates/acc-xbee")
        .to_path_buf()
}

/// The file's production code: `//` comment lines and the inline test module removed.
fn code(relative: &str) -> String {
    let text = std::fs::read_to_string(tauri_dir().join(relative))
        .unwrap_or_else(|err| panic!("{relative}: {err}"));
    let code: String = text
        .lines()
        .filter(|line| !line.trim_start().starts_with("//"))
        .map(|line| format!("{line}\n"))
        .collect();
    code.split("\n#[cfg(test)]").next().unwrap_or("").to_owned()
}

/// From the first `needle` (a signature) to the function's closing brace at column 0.
fn function(code: &str, needle: &str) -> String {
    let at = code
        .find(needle)
        .unwrap_or_else(|| panic!("`{needle}` not found"));
    let end = at
        + code[at..]
            .find("\n}\n")
            .expect("a closing brace at column 0");
    code[at..end + 2].to_owned()
}

#[test]
fn the_pollers_talk_under_their_own_scope() {
    let polling = code("src/polling.rs");
    assert!(polling.contains("service\n                .scoped(CommScope::StatusPoll)\n                .ping_device(device_id)"));
    assert!(polling.contains(".scoped(CommScope::MotorPoll)"));
}

#[test]
fn the_scan_probes_under_scan_and_ends_with_one_summary() {
    let scan = function(&code("src/commands/device.rs"), "pub(crate) async fn scan(");
    assert!(scan.contains("service.scoped(CommScope::Scan).ping_device(target)"));
    assert!(scan.contains("\"scan finished\""), "the success summary");
    assert!(scan.contains("\"scan failed\""), "the port-error summary");
    assert!(
        scan.contains("cancelled,"),
        "the summary says whether it was cancelled"
    );
}

#[test]
fn the_re_ping_after_a_command_is_a_reping() {
    let device = code("src/commands/device.rs");
    let motion = function(&device, "pub(crate) async fn motion_control(");
    assert!(motion.contains(".scoped(CommScope::Reping)\n        .ping_device(device_id)"));

    let power = code("src/commands/power.rs");
    let power_ctrl = function(&power, "pub(crate) async fn power_ctrl(");
    assert!(power_ctrl.contains(".scoped(CommScope::Reping)\n        .ping_device(target)"));
    let error_clear = function(&power, "async fn device_error_clear_inner(");
    assert!(error_clear.contains(".scoped(CommScope::Reping)\n        .ping_device(target)"));
}

#[test]
fn both_motion_transfers_end_in_one_summary_through_the_command() {
    let files = code("src/commands/motion_files.rs");
    let pull = function(&files, "async fn device_pull_motion_file_inner(");
    let push = function(&files, "async fn device_push_motion_file_inner(");
    for (body, kind, start) in [
        (&pull, "pull", "\"motion pull started\""),
        (&push, "push", "\"motion push started\""),
    ] {
        assert!(body.contains(start), "{kind}: start line");
        assert!(
            body.contains(&format!("log_transfer_end(\"{kind}\"")),
            "{kind}: summary line"
        );
    }

    // The bodies return from many places; none of them may write the summary itself, or a path
    // would be reported twice.
    for inner in ["async fn pull_motion_file(", "async fn push_motion_file("] {
        assert!(
            !function(&files, inner).contains("log_transfer_end("),
            "{inner} must leave the summary to its command"
        );
    }
}

#[test]
fn the_server_power_sink_tags_its_span_with_the_server_actor() {
    let sink = function(&code("src/background.rs"), "fn send_power_ctrl(");
    // The one op span is opened by `oplog::track`; the sink only names the actor.
    assert!(sink.contains("OpActor::ServerSse") && sink.contains("oplog::track("));
    assert!(!sink.contains("info_span!"), "a second op span would shadow the tracked one");
}

#[test]
fn connect_disconnect_and_link_loss_are_logged() {
    let serial = code("src/commands/serial.rs");
    let connect = function(&serial, "pub(crate) async fn connect(");
    assert!(connect.contains("\"serial connected\""));
    assert!(connect.contains("\"serial connect failed\""));
    let disconnect = function(&serial, "pub(crate) async fn disconnect(");
    assert!(disconnect.contains("\"serial disconnected\""));
    let lost = function(&serial, "pub(crate) fn handle_link_lost(");
    assert!(lost.contains("tracing::warn!") && lost.contains("link lost"));
}

#[test]
fn manual_commands_report_link_loss() {
    let device = code("src/commands/device.rs");
    let power = code("src/commands/power.rs");
    // (file, function, the port calls it makes)
    for (file, signature, calls) in [
        (&device, "pub(crate) async fn scan(", 1),
        (&device, "pub(crate) async fn ping(", 1),
        (&device, "async fn device_roster_adopt_inner(", 1),
        (&device, "pub(crate) async fn motion_control(", 2),
        (&power, "pub(crate) async fn power_ctrl(", 2),
        (&power, "async fn device_error_clear_inner(", 2),
    ] {
        let body = function(file, signature);
        let sent: usize = [".ping_device(", ".motion_ctrl(", ".power_ctrl(", ".error_clear("]
            .iter()
            .map(|call| body.matches(call).count())
            .sum();
        assert_eq!(sent, calls, "`{signature}`: port calls");
        assert_eq!(
            body.matches("note_link_error(").count(),
            calls,
            "`{signature}`: every port call reports its error"
        );
    }

    let serial = code("src/commands/serial.rs");
    let note = function(&serial, "pub(crate) fn note_link_error(");
    assert!(note.contains("is_link_lost(err) && service.is_open()"));
    assert!(note.contains("handle_link_lost(state, service)"));
    // Unit tests leave the handle unset, so only this notices if the app stops setting it.
    assert!(code("src/lib.rs").contains("state.app_handle.set(app.handle().clone())"));
}

#[test]
fn link_loss_emits_its_own_event() {
    let name = "\"serial://link-lost\"";
    assert!(code("src/events.rs").contains(&format!("SERIAL_LINK_LOST: &str = {name}")));
    assert!(code("../src/ipc/events.ts").contains(&format!("SERIAL_LINK_LOST_EVENT = {name}")));

    // The frontend's auto-reconnect starts on it, so no user's or phone's disconnect may send it.
    let serial = code("src/commands/serial.rs");
    assert_eq!(serial.matches("emit(SERIAL_LINK_LOST").count(), 1);
    assert!(!code("src/lan_web.rs").contains("SERIAL_LINK_LOST"));

    // `connection-changed` cancels a pending retry, so it has to arrive first.
    let lost = function(&serial, "pub(crate) fn handle_link_lost(");
    let changed = lost.find("emit(SERIAL_CONNECTION_CHANGED").expect("connection-changed");
    let link_lost = lost.find("emit(SERIAL_LINK_LOST").expect("link-lost");
    assert!(changed < link_lost);
}

#[test]
fn the_operating_hours_range_send_and_the_scheduler_send_are_summarised() {
    let ops = code("src/commands/ops.rs");
    let range = function(&ops, "async fn send_schedule_to_device_range_reporting(");
    assert!(range.contains("\"operating hours range sent\""));
    let job = code("src/commands/date_override/job.rs");
    assert!(job.contains("\"date override schedule sent\""));
}
