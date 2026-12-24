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
    assert!(polling.contains("service\n        .scoped(CommScope::StatusPoll)\n        .ping_device(device_id)"));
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

    let check = function(&device, "pub(crate) async fn check_stopped(");
    assert!(check.contains(".scoped(CommScope::Reping)\n        .ping_device(device_id)"));

    let power = code("src/commands/power.rs");
    let power_ctrl = function(&power, "pub(crate) async fn power_ctrl(");
    assert!(power_ctrl.contains(".scoped(CommScope::Reping)\n        .ping_device(target)"));
    let error_clear = function(&power, "async fn device_error_clear_inner(");
    assert!(error_clear.contains(".scoped(CommScope::Reping)\n        .ping_device(target)"));
    let reboot_watch = function(&power, "async fn wait_for_return(");
    assert!(reboot_watch.contains(".scoped(CommScope::Reping)"));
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
        // The sequential sweep, and the direct cable's discovery PING before it.
        (&device, "pub(crate) async fn scan(", 2),
        (&device, "pub(crate) async fn ping(", 1),
        (&device, "async fn device_roster_adopt_inner(", 1),
        (&device, "pub(crate) async fn motion_control(", 2),
        (&power, "pub(crate) async fn power_ctrl(", 2),
        (&power, "async fn device_error_clear_inner(", 2),
        (&power, "async fn reboot_mcu(", 1),
        (&power, "async fn wait_for_return(", 1),
    ] {
        let body = function(file, signature);
        let sent: usize = [
            ".ping_device(",
            "discover_cabled_board(",
            ".motion_ctrl(",
            ".power_ctrl(",
            ".error_clear(",
            ".reboot_mcu(",
        ]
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

// ── every port call reports a link error ────────────────────────────────

/// Every `.rs` file of the app's production code, comments and test-only items removed.
fn app_sources() -> Vec<(String, String)> {
    let mut files = Vec::new();
    let mut folders = vec![tauri_dir().join("src")];
    while let Some(folder) = folders.pop() {
        for entry in std::fs::read_dir(&folder).expect("a source folder") {
            let path = entry.expect("a source entry").path();
            if path.is_dir() {
                folders.push(path);
            } else if path.extension().is_some_and(|ext| ext == "rs") {
                let name = path
                    .strip_prefix(tauri_dir())
                    .expect("under src-tauri")
                    .to_string_lossy()
                    .replace('\\', "/");
                let text = std::fs::read_to_string(&path).expect("a source file");
                files.push((name, production(&text)));
            }
        }
    }
    files.sort();
    files
}

/// `text` without `//` lines and without the items marked `#[cfg(test)]` at column 0.
fn production(text: &str) -> String {
    let mut out = String::new();
    let mut lines = text.lines().filter(|line| !line.trim_start().starts_with("//"));
    while let Some(line) = lines.next() {
        if line != "#[cfg(test)]" {
            out.push_str(line);
            out.push('\n');
            continue;
        }
        // Skip the item: a one-line declaration, or everything up to its closing brace.
        let item = lines.by_ref().find(|line| !line.starts_with("#["));
        if item.is_some_and(|item| !item.ends_with(';')) {
            lines.by_ref().find(|line| *line == "}");
        }
    }
    out
}

struct Function {
    name: String,
    /// Declared at column 0: not a method.
    free: bool,
    signature: String,
    body: String,
}

/// Every `fn` with a body, at any indentation, ending at its closing brace.
fn functions(code: &str) -> Vec<Function> {
    let lines: Vec<&str> = code.lines().collect();
    let mut found = Vec::new();
    for (start, line) in lines.iter().enumerate() {
        let trimmed = line.trim_start();
        let Some(at) = trimmed.find("fn ") else {
            continue;
        };
        let qualifiers = trimmed[..at].split_whitespace();
        if !qualifiers
            .into_iter()
            .all(|word| word.starts_with("pub") || word == "async")
        {
            continue;
        }
        let name: String = trimmed[at + 3..]
            .chars()
            .take_while(|c| c.is_alphanumeric() || *c == '_')
            .collect();
        let closing = format!("{}}}", &line[..line.len() - trimmed.len()]);
        let rest = lines[start..].join("\n");
        let Some(open) = rest.find(['{', ';']).filter(|at| rest[*at..].starts_with('{')) else {
            continue;
        };
        let length = lines[start..]
            .iter()
            .position(|line| *line == closing)
            .map_or(1, |end| end + 1);
        found.push(Function {
            name,
            free: trimmed.len() == line.len(),
            signature: rest[..open].to_owned(),
            body: lines[start..start + length].join("\n")[open..].to_owned(),
        });
    }
    found
}

/// How often `body` calls the function `name`, not counting longer names that end in it.
fn calls_of(body: &str, name: &str) -> usize {
    let needle = format!("{name}(");
    body.match_indices(&needle)
        .filter(|(at, _)| {
            let before = &body[..*at];
            !before.ends_with(|c: char| c.is_alphanumeric() || c == '_') && !before.ends_with("fn ")
        })
        .count()
}

/// `SerialService`'s methods that touch the port: its `pub async fn`s that can fail with a
/// `SerialError`. Read from its source, so a new one is covered without editing this test.
fn port_methods() -> Vec<String> {
    let service = production(
        &std::fs::read_to_string(tauri_dir().join("crates/acc-xbee/src/serial.rs"))
            .expect("serial.rs"),
    );
    functions(&service)
        .into_iter()
        .filter(|f| f.signature.trim_start().starts_with("pub async fn "))
        .filter(|f| f.signature.contains("SerialError"))
        .map(|f| f.name)
        .collect()
}

/// A port I/O error has to close the session (`note_link_error`), or the screens keep showing
/// "connected" and nothing reconnects. So in the app crate, a function that calls the port either
/// reports once per call, or is a free function that hands the `SerialError` to its caller in its
/// return type — and then it counts as a port call itself, to be reported by whoever calls it. A
/// method cannot do that: a trait method's caller may be in another crate, where nothing reports.
///
/// Counted per function from the source: it does not check that a report is on the right call.
#[test]
fn every_port_call_in_the_app_reports_a_link_error() {
    let methods = port_methods();
    for known in ["ping_device", "send_binary_command", "send_binary_query", "get_motors"] {
        assert!(methods.iter().any(|m| m == known), "`{known}` not read from serial.rs");
    }

    let sources = app_sources();
    let mut carriers: Vec<String> = Vec::new();
    loop {
        let mut grew = false;
        let mut violations = Vec::new();
        let mut checked = 0;
        for (file, code) in &sources {
            let mut in_functions = 0;
            for function in functions(code) {
                let direct: usize = methods
                    .iter()
                    .map(|method| function.body.matches(&format!(".{method}(")).count())
                    .sum();
                in_functions += direct;
                let through: usize = carriers
                    .iter()
                    .map(|name| calls_of(&function.body, name))
                    .sum();
                let calls = direct + through;
                if calls == 0 {
                    continue;
                }
                checked += calls;
                let reports = calls_of(&function.body, "note_link_error")
                    + calls_of(&function.body, "handle_link_lost");
                if reports >= calls {
                    continue;
                }
                let returns_it = function.free
                    && function
                        .signature
                        .split_once("->")
                        .is_some_and(|(_, ret)| ret.contains("SerialError"));
                if !returns_it {
                    violations.push(format!(
                        "{file}: `{}` makes {calls} port call(s) and reports {reports}",
                        function.name
                    ));
                } else if !carriers.contains(&function.name) {
                    carriers.push(function.name);
                    grew = true;
                }
            }
            // A call the function finder did not see would go unchecked.
            let in_file: usize = methods
                .iter()
                .map(|method| code.matches(&format!(".{method}(")).count())
                .sum();
            assert_eq!(in_functions, in_file, "{file}: a port call outside any function");
        }
        if !grew {
            assert!(violations.is_empty(), "\n{}", violations.join("\n"));
            assert!(checked >= 25, "only {checked} port calls found");
            return;
        }
    }
}
