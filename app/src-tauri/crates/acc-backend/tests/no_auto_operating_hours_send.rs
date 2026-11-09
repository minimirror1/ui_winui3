//! Guard for "operating hours reach a device only when the operator presses a send button".
//!
//! WinUI's `OperatingHoursAutoSyncService` pushed the store's schedule to the whole scan range at
//! startup and again at every top of the hour. That behaviour was removed on purpose: a background
//! SET_OPERATE_TIME write can overwrite a schedule an installer set on site, with nobody watching.
//! The Operating Hours page's send buttons are the only way a schedule reaches a device now.
//!
//! The app crate cannot be built or tested on a host without the GUI system libraries, so these
//! checks read the workspace sources from here, where they run wherever `cargo test -p acc-backend`
//! does. They are text scans over comment-free source, not a call graph, so they pin the *places*
//! an unattended send could start from rather than trace calls. They pin:
//!
//! * the auto-sync module, its countdown event and its wiring are gone, and nothing re-adds them;
//! * only the protocol encoder and `commands/ops.rs` build a SET_OPERATE_TIME request, and no other
//!   file names the `ops` module — `lib.rs` only inside the `generate_handler!` list that registers
//!   its commands, `commands/mod.rs` only in `pub mod ops;`;
//! * the app crate starts background tasks, timers and event listeners in exactly the places listed
//!   in [`CENSUS`], none of them in `commands/ops.rs`;
//! * a device write carries all seven days or nothing: both send commands build their schedule
//!   through the one builder that refuses an incomplete week, before they use the serial link;
//! * the backend supervisor starts exactly the SSE and dashboard-sync services;
//! * the explicit send commands are still registered with Tauri, and no other `commands::ops`
//!   command is;
//! * the hourly SNTP clock sync is untouched.
//!
//! The rules are functions over in-memory [`Source`]s, so the last test can run them on mutants —
//! the real sources with an unattended send added in each place one could start from — and show
//! they fail.

use std::fs;
use std::path::{Path, PathBuf};

/// This file's own path, relative to `src-tauri` — it names the removed identifiers on purpose, so
/// the scans skip it.
const SELF_PATH: &str = "crates/acc-backend/tests/no_auto_operating_hours_send.rs";

const OPS: &str = "src/commands/ops.rs";
const SERIALIZER: &str = "crates/acc-protocol/src/serializer.rs";
const VIRTUAL_DEVICE: &str = "crates/acc-core/src/virtual_device.rs";

/// `app/src-tauri`, the Cargo workspace root.
fn tauri_dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .ancestors()
        .nth(2)
        .expect("acc-backend sits at src-tauri/crates/acc-backend")
        .to_path_buf()
}

/// `text` without its comments — `//…` to the end of the line (the newline stays) and `/*…*/`,
/// nested — and, unless `keep_literals`, without the contents of its string and char literals.
/// Literals are lexed rather than guessed at, so a `"//"` inside one is not a comment. Panics when
/// `text` ends inside a literal or comment: a lexer that lost its place would hide code from every
/// scan below.
fn strip(text: &str, keep_literals: bool) -> String {
    /// `piece` when literals are kept, else `empty` — the literal with its contents dropped.
    fn literal(out: &mut String, keep_literals: bool, piece: &[char], empty: &str) {
        if keep_literals {
            out.extend(piece);
        } else {
            out.push_str(empty);
        }
    }

    let chars: Vec<char> = text.chars().collect();
    let mut out = String::with_capacity(text.len());
    let mut at = 0;

    while at < chars.len() {
        match &chars[at..] {
            ['/', '/', ..] => {
                while at < chars.len() && chars[at] != '\n' {
                    at += 1;
                }
            }
            ['/', '*', ..] => {
                let mut depth = 0;
                loop {
                    match &chars[at..] {
                        ['/', '*', ..] => {
                            depth += 1;
                            at += 2;
                        }
                        ['*', '/', ..] => {
                            depth -= 1;
                            at += 2;
                            if depth == 0 {
                                break;
                            }
                        }
                        [_, ..] => at += 1,
                        [] => panic!("a block comment never ends"),
                    }
                }
                out.push(' ');
            }
            // `r"…"` and `r#"…"#` (also behind `b`): runs to a quote followed by as many hashes.
            // `r#ident` is a raw identifier, not a string.
            ['r', rest @ ..] if rest.iter().find(|&&c| c != '#') == Some(&'"') => {
                let hashes = rest.iter().take_while(|&&c| c == '#').count();
                let start = at;
                at += 2 + hashes;
                let closing: Vec<char> = format!("\"{}", "#".repeat(hashes)).chars().collect();
                while !chars[at..].starts_with(&closing) {
                    at += 1;
                    assert!(at < chars.len(), "a raw string never ends");
                }
                at += closing.len();
                literal(&mut out, keep_literals, &chars[start..at], "\"\"");
            }
            ['"', ..] => {
                let start = at;
                at += 1;
                loop {
                    match chars.get(at) {
                        Some('\\') => at += 2,
                        Some('"') => {
                            at += 1;
                            break;
                        }
                        Some(_) => at += 1,
                        None => panic!("a string literal never ends"),
                    }
                }
                literal(&mut out, keep_literals, &chars[start..at], "\"\"");
            }
            ['\'', next, ..] => {
                let end = if *next == '\\' {
                    // '\n', '\'', '\u{1F600}': skip the escaped char, then run to the closing quote.
                    at + 3
                        + chars[at + 3..]
                            .iter()
                            .position(|&c| c == '\'')
                            .expect("a char literal never ends")
                } else if chars.get(at + 2) == Some(&'\'') {
                    at + 2
                } else {
                    // A lifetime or a loop label ('a, 'static): no closing quote.
                    out.push('\'');
                    at += 1;
                    continue;
                };
                literal(&mut out, keep_literals, &chars[at..=end], "''");
                at = end + 1;
            }
            [c, ..] => {
                out.push(*c);
                at += 1;
            }
            [] => unreachable!("the loop runs while `at` is in range"),
        }
    }
    out
}

/// One workspace source file, as the scans see it.
#[derive(Clone)]
struct Source {
    /// Path relative to `src-tauri`, always `/`-separated.
    path: String,
    /// The text without its comments: prose that names an identifier does not count as code that
    /// uses it.
    code: String,
    /// `code` without the contents of its literals either, for matching identifiers:
    /// `"ops://batch-progress"` is not a mention of the `ops` module.
    bare: String,
}

impl Source {
    fn new(path: &str, text: &str) -> Self {
        Self {
            path: path.to_owned(),
            code: strip(text, true),
            bare: strip(text, false),
        }
    }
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
            let text = fs::read_to_string(&path)
                .unwrap_or_else(|err| panic!("cannot read {}: {err}", path.display()));
            out.push(Source::new(
                &relative.to_string_lossy().replace('\\', "/"),
                &text,
            ));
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
    for expected in [
        "src/background.rs",
        "src/commands/mod.rs",
        OPS,
        "src/lib.rs",
    ] {
        assert!(
            out.iter().any(|source| source.path == expected),
            "{expected} was not found — did the source layout move?"
        );
    }
    out
}

/// One file's comment-free code.
fn read_code(relative: &str) -> String {
    let path = tauri_dir().join(relative);
    let text = fs::read_to_string(&path)
        .unwrap_or_else(|err| panic!("cannot read {}: {err}", path.display()));
    strip(&text, true)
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
        .filter(|source| source.code.contains(needle))
        .map(|source| source.path.as_str())
        .collect()
}

/// Byte offsets where `name` stands in `text` as a whole identifier, not inside a longer one.
fn identifier_offsets(text: &str, name: &str) -> Vec<usize> {
    let is_identifier = |c: char| c.is_alphanumeric() || c == '_';
    text.match_indices(name)
        .map(|(at, _)| at)
        .filter(|&at| {
            !text[..at].chars().next_back().is_some_and(is_identifier)
                && !text[at + name.len()..]
                    .chars()
                    .next()
                    .is_some_and(is_identifier)
        })
        .collect()
}

/// How often `bare` names the app's `ops` module (`commands::ops`, `super::ops`, `use …::{ops}`) —
/// not `std::ops`/`core::ops`.
fn ops_module_mentions(bare: &str) -> usize {
    identifier_offsets(bare, "ops")
        .into_iter()
        .filter(|&at| {
            let before = bare[..at].trim_end();
            !(before.ends_with("std::") || before.ends_with("core::"))
        })
        .count()
}

/// `lib` split around its `generate_handler![ … ]` list: the code outside it, and the list's
/// contents. The list is the one place the app crate names the commands it registers.
fn split_handler_list(lib: &str) -> (String, String) {
    let macro_at = lib
        .find("generate_handler!")
        .expect("lib.rs registers its commands with generate_handler!");
    let open = macro_at + lib[macro_at..].find('[').expect("a handler list");
    let mut depth = 0;
    let close = lib[open..]
        .char_indices()
        .find_map(|(offset, c)| {
            match c {
                '[' => depth += 1,
                ']' => depth -= 1,
                _ => {}
            }
            (depth == 0).then_some(open + offset)
        })
        .expect("a closed handler list");
    (
        format!("{}{}", &lib[..open], &lib[close + 1..]),
        lib[open + 1..close].to_owned(),
    )
}

/// The commands in a `generate_handler!` list, one per entry.
fn registered_commands(list: &str) -> Vec<String> {
    list.split(',')
        .map(compact)
        .filter(|entry| !entry.is_empty())
        .collect()
}

/// `sources` as the "who can reach `commands::ops`" rules see them: `lib.rs` without its
/// `generate_handler!` list and `commands/mod.rs` without its `pub mod ops;` — the two mentions
/// registration needs.
fn without_registration(sources: &[Source]) -> Vec<Source> {
    sources
        .iter()
        .map(|source| {
            let mut source = source.clone();
            match source.path.as_str() {
                "src/lib.rs" => {
                    source.code = split_handler_list(&source.code).0;
                    source.bare = split_handler_list(&source.bare).0;
                }
                "src/commands/mod.rs" => {
                    assert!(
                        source.bare.contains("pub mod ops;"),
                        "commands/mod.rs no longer declares `pub mod ops;`"
                    );
                    source.code = source.code.replace("pub mod ops;", "");
                    source.bare = source.bare.replace("pub mod ops;", "");
                }
                _ => {}
            }
            source
        })
        .collect()
}

/// Every way the production sources let something other than the operator's two send commands
/// reach a SET_OPERATE_TIME write. Empty means none.
fn unattended_send_findings(production: &[Source]) -> Vec<String> {
    let reachable = without_registration(production);
    let mut findings = Vec::new();

    for (needle, allowed, what) in [
        (
            "encode_set_operate_time(",
            // `commands/ops.rs`: `ops_send_to_device` / `ops_send_to_device_range`, both button-driven.
            &[SERIALIZER, OPS][..],
            "builds a SET_OPERATE_TIME packet",
        ),
        (
            "BinaryCommand::SetOperateTime",
            // The encoder stamps the command byte; the virtual device *answers* SET_OPERATE_TIME,
            // it never originates one.
            &[SERIALIZER, VIRTUAL_DEVICE, OPS][..],
            "names the SET_OPERATE_TIME command",
        ),
    ] {
        for path in offenders(&reachable, needle, allowed) {
            findings.push(format!("{path} {what}"));
        }
    }

    // The write path inside `commands/ops.rs`, by name (`ops_send_to_device` also covers
    // `ops_send_to_device_range`, `send_schedule_to_device_range` its `_reporting` helper).
    for entry_point in [
        "ops_send_to_device",
        "send_schedule_to_device_range",
        "send_one_device",
        "schedule_for_device_push",
    ] {
        for path in offenders(&reachable, entry_point, &[OPS]) {
            findings.push(format!("{path} reaches `{entry_point}`"));
        }
    }

    // Whatever the path or alias, nothing else can call into `commands/ops.rs` without naming it.
    for source in &reachable {
        if source.path != OPS && ops_module_mentions(&source.bare) > 0 {
            findings.push(format!("{} names the `ops` module", source.path));
        }
    }
    findings
}

/// The identifiers through which code starts running without a click: a spawned task, a timer, an
/// event listener.
const WATCHED: [&str; 8] = [
    "spawn",
    "spawn_blocking",
    "interval",
    "interval_at",
    "sleep",
    "sleep_until",
    "listen",
    "listen_any",
];

/// Where the app crate starts a task, a timer or a listener — the places a send could run with
/// nobody pressing a button. `commands/ops.rs` is deliberately not in it. Adding a place is fine;
/// it has to be a conscious change here, after checking the new code cannot reach
/// `commands::ops` (the rules above already refuse it a way to name the module).
const CENSUS: [&str; 8] = [
    // The `Spawner` adapters (two definitions, two `async_runtime::spawn` calls) and the hourly
    // SNTP clock loop with its blocking sync.
    "src/background.rs interval x1",
    "src/background.rs spawn x4",
    "src/background.rs spawn_blocking x1",
    // The traffic flush loop and the demo-traffic loop.
    "src/commands/diagnostics.rs interval x1",
    "src/commands/diagnostics.rs sleep x2",
    // The retry delay between attempts at one motion-file transfer command.
    "src/commands/motion_files.rs sleep x1",
    // The Server Monitor's traffic emit loop.
    "src/commands/server_monitor.rs interval x1",
    // `setup`: traffic flush, demo traffic, Server Monitor emit, SNTP clock loop.
    "src/lib.rs spawn x4",
];

/// `path identifier xN` for each [`WATCHED`] identifier in the app crate's production code (a
/// file's inline `#[cfg(test)]` module is left out), sorted.
fn census(production: &[Source]) -> Vec<String> {
    let mut lines = Vec::new();
    for source in production
        .iter()
        .filter(|source| source.path.starts_with("src/"))
    {
        let code = source.bare.split("\n#[cfg(test)]").next().unwrap_or("");
        for name in WATCHED {
            let count = identifier_offsets(code, name).len();
            if count > 0 {
                lines.push(format!("{} {name} x{count}", source.path));
            }
        }
    }
    lines.sort();
    lines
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
        "AppOperatingHours",
        "delay_to_next_top_of_hour",
    ] {
        assert_eq!(
            offenders(&everything, name, &[]),
            Vec::<&str>::new(),
            "`{name}` is back — the automatic operating-hours sync was removed on purpose"
        );
    }

    // The removed trait. `OperatingHoursDeviceSyncService` — WinUI's service, which the manual
    // send mirrors — is a different name and stays free to be mentioned.
    let trait_name = "OperatingHoursDeviceSync";
    assert_eq!(
        everything
            .iter()
            .filter(|source| !identifier_offsets(&source.bare, trait_name).is_empty())
            .map(|source| source.path.as_str())
            .collect::<Vec<_>>(),
        Vec::<&str>::new(),
        "`{trait_name}` is back — the automatic operating-hours sync was removed on purpose"
    );
}

/// Only the protocol encoder and the operator-triggered commands in `commands/ops.rs` build a
/// SET_OPERATE_TIME request, and nothing else in the app can call into that file.
#[test]
fn only_the_operator_commands_send_set_operate_time() {
    assert_eq!(
        unattended_send_findings(&sources(false)),
        Vec::<String>::new(),
        "something other than the two operator commands can reach a SET_OPERATE_TIME write"
    );
}

/// No task, timer or listener starts inside `commands/ops.rs`, and the app crate's other places
/// that run code unprompted are exactly the known ones.
#[test]
fn the_app_crate_starts_tasks_timers_and_listeners_only_where_listed() {
    let found = census(&sources(false));

    assert!(
        found.iter().all(|line| !line.starts_with(OPS)),
        "commands/ops.rs starts a task, timer or listener: {found:?}"
    );
    assert_eq!(
        found,
        CENSUS,
        "the app crate starts a background task, timer or listener somewhere new (or one went away)"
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
    let ops = compact(&read_code(OPS));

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
    let background = compact(&read_code("src/background.rs"));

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

/// The `commands::ops` commands `lib.rs` registers. The send buttons call the two `ops_send_*`;
/// unregistering either would leave the page with no way to write a schedule. A new entry is a new
/// thing the page can call, which no rule above knows by name, so it has to be a conscious change.
const OPS_COMMANDS: [&str; 7] = [
    "device_get_operating_hours",
    "ops_compare_device",
    "ops_compare_device_range",
    "ops_load_from_server",
    "ops_push_to_server",
    "ops_send_to_device",
    "ops_send_to_device_range",
];

/// The `commands::ops` commands in `lib.rs`'s handler list, sorted.
fn registered_ops_commands(lib: &str) -> Vec<String> {
    let mut commands: Vec<String> = registered_commands(&split_handler_list(lib).1)
        .iter()
        .filter_map(|entry| entry.strip_prefix("commands::ops::"))
        .map(str::to_owned)
        .collect();
    commands.sort();
    commands
}

#[test]
fn the_explicit_send_commands_stay_registered() {
    let registered = registered_ops_commands(&read_code("src/lib.rs"));

    for command in ["ops_send_to_device", "ops_send_to_device_range"] {
        assert!(
            registered.iter().any(|entry| entry == command),
            "{command} is no longer registered"
        );
    }
    assert_eq!(
        registered, OPS_COMMANDS,
        "the registered Operating Hours commands changed"
    );
}

/// The hourly SNTP clock sync is a different job from the schedule push and stays as it was: an
/// immediate first tick, then every hour, started from `setup` without waiting for an API key.
#[test]
fn the_hourly_network_time_sync_is_unchanged() {
    let background = read_code("src/background.rs");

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
        read_code("src/lib.rs").contains("background::run_network_time_loop(time_sync_handle)"),
        "setup no longer starts the network time loop"
    );
}

/// The comment and literal lexer the scans stand on: it drops every kind of comment, keeps what a
/// literal contains (or not, on request), and does not mistake a quote inside a char literal or a
/// lifetime for the start of a string.
#[test]
fn the_scans_read_code_not_comments_or_literal_look_alikes() {
    let sample = r####"
a(); // trailing b()
/* block /* nested */ still a comment c() */ d();
let text = "// not a comment /* nor this"; e();
let raw = r#"// raw "quoted" /* not a comment"#; f();
let quote = '"'; let tick = '\''; g::<'a>();
let url = "http://example.com"; h();
"####;

    let code = strip(sample, true);
    for kept in ["a();", "d();", "e();", "f();", "g::<'a>();", "h();"] {
        assert!(code.contains(kept), "{kept} was dropped from {code}");
    }
    assert!(code.contains("// not a comment /* nor this"));
    assert!(code.contains(r##"r#"// raw "quoted" /* not a comment"#"##));
    for dropped in ["b()", "c()", "nested"] {
        assert!(!code.contains(dropped), "{dropped} survived in {code}");
    }

    let bare = strip(sample, false);
    assert!(bare.contains("let text = \"\"; e();"));
    assert!(bare.contains("let raw = \"\"; f();"));
    assert!(bare.contains("let quote = ''; let tick = ''; g::<'a>();"));
    assert!(!bare.contains("example.com"));

    // A commented-out registration is not a registration.
    assert_eq!(
        registered_commands(&strip(
            "// commands::ops::ops_send_to_device,\ncommands::ops::ops_send_to_device_range, /* commands::x, */",
            true
        )),
        ["commands::ops::ops_send_to_device_range"]
    );
    // The removed trait's name is not a prefix match: the service WinUI named after it is fine.
    assert!(identifier_offsets(
        "OperatingHoursDeviceSyncService",
        "OperatingHoursDeviceSync"
    )
    .is_empty());
    assert_eq!(
        identifier_offsets(
            "impl OperatingHoursDeviceSync for X",
            "OperatingHoursDeviceSync"
        )
        .len(),
        1
    );
    // `std::ops` is not the app's module; `use super::ops::…` is.
    assert_eq!(ops_module_mentions("use std::ops::{Deref, DerefMut};"), 0);
    assert_eq!(ops_module_mentions("use super::ops::send_one_device;"), 1);
    assert_eq!(ops_module_mentions("use super::{device, ops};"), 1);
}

/// `sources` with `path`'s code replaced by `edit` of it — a mutant, built in memory.
fn mutant(sources: &[Source], path: &str, edit: impl FnOnce(&str) -> String) -> Vec<Source> {
    let mut out = sources.to_vec();
    let target = out
        .iter_mut()
        .find(|source| source.path == path)
        .unwrap_or_else(|| panic!("{path} was not found"));
    *target = Source::new(path, &edit(&target.code));
    out
}

/// `code` with `addition` put in front of the first `anchor`.
fn before(code: &str, anchor: &str, addition: &str) -> String {
    assert!(
        code.contains(anchor),
        "the mutant's anchor `{anchor}` is gone"
    );
    code.replacen(anchor, &format!("{addition}{anchor}"), 1)
}

/// The rules above fail on an unattended send added in each place one could start from: a loop in
/// `setup`, a use of the command from `lib.rs` outside the handler list, a sibling module or the
/// background code reaching into `ops`, a second encoder caller, and a task in `ops.rs` itself.
#[test]
fn the_rules_fail_on_an_unattended_send_added_in_a_new_place() {
    let production = sources(false);
    assert!(unattended_send_findings(&production).is_empty());
    let known = census(&production);

    let hourly_send = "tauri::async_runtime::spawn(async move { \
        let mut tick = tokio::time::interval(std::time::Duration::from_secs(3600)); \
        loop { tick.tick().await; let _ = commands::ops::ops_send_to_device_range(1, 255, days()).await; } });";

    for (name, path, anchor, addition) in [
        ("hourly loop in setup", "src/lib.rs", "Ok(())", hourly_send),
        (
            "command named outside the handler list",
            "src/lib.rs",
            "Ok(())",
            "let _ = commands::ops::ops_send_to_device;",
        ),
        (
            "sibling module imports the writer",
            "src/commands/device.rs",
            "use std::ops::{Deref, DerefMut};",
            "use super::ops::send_one_device;\n",
        ),
        (
            "background code calls a new ops function",
            "src/background.rs",
            "pub async fn run_network_time_loop",
            "fn mutant() { crate::commands::ops::push_now(); }\n",
        ),
        (
            "second encoder caller in a member crate",
            "crates/acc-xbee/src/polling.rs",
            "pub trait ",
            "fn mutant() { encode_set_operate_time(); }\n",
        ),
    ] {
        let mutated = mutant(&production, path, |code| before(code, anchor, addition));

        assert!(
            unattended_send_findings(&mutated)
                .iter()
                .any(|finding| finding.starts_with(path)),
            "{name}: no rule flags {path}"
        );
    }

    // A task added inside `ops.rs` is not a naming problem — the census is what flags it.
    let spawned = mutant(&production, OPS, |code| {
        before(
            code,
            "pub async fn ops_send_to_device(",
            "fn mutant() { tauri::async_runtime::spawn(async {}); }\n",
        )
    });
    assert!(census(&spawned)
        .iter()
        .any(|line| line.starts_with("src/commands/ops.rs spawn")));
    // And a loop started from `setup` shows up as a changed census, besides tripping the rules.
    let looped = mutant(&production, "src/lib.rs", |code| {
        before(code, "Ok(())", hourly_send)
    });
    assert_ne!(census(&looped), known);

    // A registration that is only a comment is not one.
    let lib = read_code("src/lib.rs");
    let commented_out = lib.replace(
        "commands::ops::ops_send_to_device,",
        "/* commands::ops::ops_send_to_device, */",
    );
    assert_ne!(commented_out, lib);
    assert!(!registered_ops_commands(&strip(&commented_out, true))
        .iter()
        .any(|entry| entry == "ops_send_to_device"));
}
