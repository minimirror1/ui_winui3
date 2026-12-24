//! Guard for "a weekly schedule reaches a device only when the operator presses a send button, and
//! the only background write applies or restores a date override the operator registered".
//!
//! WinUI's `OperatingHoursAutoSyncService` pushed the store's schedule to the whole scan range at
//! startup and again at every top of the hour. That behaviour was removed on purpose: a background
//! SET_OPERATE_TIME write can overwrite a schedule an installer set on site, with nobody watching.
//! The Operating Hours page's send buttons are the only way a weekly schedule reaches a device now.
//! The one exception is the date-override worker (「날짜별 예외」), which writes without a click but only
//! for an override the operator registered, down one audited chain of functions.
//!
//! The app crate cannot be built or tested on a host without the GUI system libraries, so these
//! checks read the workspace sources from here, where they run wherever `cargo test -p acc-backend`
//! does. They are text scans over comment-free source, not a call graph, so they pin the *places*
//! an unattended send could start from rather than trace calls. They pin:
//!
//! * the auto-sync module, its countdown event and its wiring are gone, and nothing re-adds them;
//! * only the protocol encoder and `commands/ops.rs` build a SET_OPERATE_TIME request, and no other
//!   file names the `ops` module — `lib.rs` only inside the `generate_handler!` list that registers
//!   its commands, `commands/mod.rs` only in `pub mod ops;` — except
//!   `commands/date_override/job.rs`, and that only inside `send_week`;
//! * the date-override chain has one link at each step, each named by exactly one function:
//!   `drain_queue` → `run_device_job` → `send_week` → `ops::send_one_device`, with an audit entry
//!   before the send, after the answer and after the read-back, and a reason that names overrides;
//! * inside `commands/ops.rs`, the send path — the two send commands, the range helper,
//!   `send_one_device`, the encoder call and the command byte — is named only by the functions
//!   listed in [`SEND_SITES`], never by the load, push, compare or read commands, so a send added
//!   to any other function in the file fails;
//! * the app crate starts background tasks, timers and event listeners in exactly the places listed
//!   in [`CENSUS`], none of them in `commands/ops.rs`;
//! * a device write carries all seven days or nothing: both send commands build their schedule
//!   through the one builder that refuses an incomplete week, before they use the serial link;
//! * the backend supervisor starts exactly the SSE, dashboard-sync and date-override services;
//! * the explicit send commands are still registered with Tauri, and no other `commands::ops`
//!   command is;
//! * the hourly SNTP clock sync is untouched.
//!
//! The rules are functions over in-memory [`Source`]s, so the last two tests can run them on
//! mutants — the real sources with an unattended send added in each place one could start from —
//! and show they fail.

use std::fs;
use std::ops::Range;
use std::path::{Path, PathBuf};

/// This file's own path, relative to `src-tauri` — it names the removed identifiers on purpose, so
/// the scans skip it.
const SELF_PATH: &str = "crates/acc-backend/tests/no_auto_operating_hours_send.rs";
/// The operation-history census: a test-only module (`#[cfg(test)] mod census;` in `oplog.rs`) that
/// names every command, the send commands among them, as text.
const CENSUS_PATH: &str = "src/oplog/census.rs";

const OPS: &str = "src/commands/ops.rs";
const DATE_OVERRIDE: &str = "src/commands/date_override/mod.rs";
const DATE_OVERRIDE_JOB: &str = "src/commands/date_override/job.rs";
const DATE_OVERRIDE_HOST: &str = "src/commands/date_override/scheduler.rs";
/// The LAN web host (`AppHost`): its admin 「장치로 보내기」 route is an operator's button on a phone.
const LAN_WEB: &str = "src/lan_web.rs";
const DATE_OVERRIDE_WORKER: &str = "crates/acc-backend/src/date_override.rs";
const DATE_OVERRIDE_MODEL: &str = "crates/acc-core/src/date_override/model.rs";
const SERIALIZER: &str = "crates/acc-protocol/src/serializer.rs";
const VIRTUAL_DEVICE: &str = "crates/acc-core/src/virtual_device.rs";
/// Device Detail 점검's firmware compliance test: the one other place a schedule may be sent from —
/// only the one it has just read from that device, and only when the operator ticked the write test
/// (see [`compliance_findings`]).
const COMPLIANCE: &str = "src/commands/compliance.rs";
/// Its command catalogue: names every opcode and sends nothing.
const COMPLIANCE_MODEL: &str = "crates/acc-protocol/src/compliance/mod.rs";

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
    out.retain(|source| source.path != SELF_PATH && source.path != CENSUS_PATH);
    // Left out only because it is not built into the app.
    assert!(
        read_code("src/oplog.rs").contains("mod census;"),
        "the census module is gone — drop CENSUS_PATH"
    );

    // A scan that silently found nothing would pass every assertion below.
    for expected in [
        "src/background.rs",
        "src/commands/mod.rs",
        OPS,
        "src/lib.rs",
        DATE_OVERRIDE,
        DATE_OVERRIDE_JOB,
        DATE_OVERRIDE_HOST,
        DATE_OVERRIDE_WORKER,
        DATE_OVERRIDE_MODEL,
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

/// Who names what on the compliance test's one path to a SET_OPERATE_TIME write, each step named
/// once, by one function of [`COMPLIANCE`].
const COMPLIANCE_CHAIN: [(&str, &str); 3] = [
    ("SetOperateTime", "rewrite_schedule"),
    ("rewrite_schedule", "write_test"),
    ("write_test", "flow"),
];

/// Every way the compliance test could send a schedule without the operator asking for the write
/// test. Empty means none. The module is named by no other app code, so only the frontend's button
/// starts a run; inside it the command byte is reached only down [`COMPLIANCE_CHAIN`], whose last
/// step sits under `if write_restore`.
fn compliance_findings(production: &[Source]) -> Vec<String> {
    let mut findings = Vec::new();
    let code = without_test_blocks(&source(production, COMPLIANCE).bare);
    let functions = functions_in(&code);
    for (step, allowed) in COMPLIANCE_CHAIN {
        let mut named = 0;
        for at in identifier_offsets(&code, step) {
            // A definition calls nothing.
            if code[..at].trim_end().ends_with("fn") {
                continue;
            }
            match enclosing(&functions, at) {
                Some(function) if function == allowed => named += 1,
                place => findings.push(format!(
                    "{COMPLIANCE}: {} names `{step}` (allowed in: {allowed})",
                    place.unwrap_or("code outside any function")
                )),
            }
        }
        if named != 1 {
            findings.push(format!(
                "{COMPLIANCE}: `{allowed}` names `{step}` {named} times, not once"
            ));
        }
    }
    let opted_in = code.find("if write_restore {").is_some_and(|at| {
        let open = at + "if write_restore ".len();
        code[open..block_end(&code, open)].contains("write_test(")
    });
    if !opted_in {
        findings.push(format!(
            "{COMPLIANCE}: `write_test` is not under `if write_restore`"
        ));
    }

    for source in without_registration(production)
        .iter()
        .filter(|source| source.path.starts_with("src/") && source.path != COMPLIANCE)
    {
        let bare = without_test_blocks(&source.bare).replace("pub mod compliance;", "");
        if !identifier_offsets(&bare, "compliance").is_empty() {
            findings.push(format!("{} names the `compliance` module", source.path));
        }
    }
    findings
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

/// Every way, file by file, the production sources let something other than the operator's two
/// send commands and the date-override job reach a SET_OPERATE_TIME write. Empty means none.
/// `commands/ops.rs` is allowed to hold the writers; which of its functions may call them is
/// [`send_site_findings`]'s job. `date_override/job.rs` may call one of them; from where is
/// [`date_override_findings`]'s.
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
            &[
                SERIALIZER,
                VIRTUAL_DEVICE,
                OPS,
                COMPLIANCE,
                COMPLIANCE_MODEL,
            ][..],
            "names the SET_OPERATE_TIME command",
        ),
    ] {
        for path in offenders(&reachable, needle, allowed) {
            findings.push(format!("{path} {what}"));
        }
    }
    findings.extend(compliance_findings(production));

    // The write path inside `commands/ops.rs`, by name (`ops_send_to_device` also covers
    // `ops_send_to_device_range`, `send_schedule_to_device_range` its `_reporting` helper).
    for (entry_point, allowed) in [
        ("ops_send_to_device", &[OPS][..]),
        ("send_schedule_to_device_range", &[OPS][..]),
        ("send_one_device", &[OPS, DATE_OVERRIDE_JOB][..]),
        ("schedule_for_device_push", &[OPS][..]),
    ] {
        for path in offenders(&reachable, entry_point, allowed) {
            findings.push(format!("{path} reaches `{entry_point}`"));
        }
    }

    // Whatever the path or alias, nothing else can call into `commands/ops.rs` without naming it.
    // `lan_web.rs` may (load, save to the server, compare), and reaches the write path only
    // through `operator_range_send`, from `schedule_send` alone — the method the admin phone's
    // send route calls (spec §3: operating hours are an Admin action).
    for source in &reachable {
        if ![OPS, DATE_OVERRIDE_JOB, LAN_WEB].contains(&source.path.as_str())
            && ops_module_mentions(&source.bare) > 0
        {
            findings.push(format!("{} names the `ops` module", source.path));
        }
    }
    for source in reachable.iter().filter(|source| source.path != OPS) {
        let code = without_test_blocks(&source.bare);
        let functions = functions_in(&code);
        for at in identifier_offsets(&code, "operator_range_send") {
            let place = enclosing(&functions, at);
            if source.path != LAN_WEB || place != Some("schedule_send") {
                findings.push(format!(
                    "{} reaches `operator_range_send` from {}",
                    source.path,
                    place.unwrap_or("outside a function")
                ));
            }
        }
    }
    findings
}

/// Where `commands/ops.rs` may name each part of the SET_OPERATE_TIME write path, by function: the
/// two send commands (Tauri calls those, so no Rust function is listed), the range helper, the
/// per-device writer, the encoder call and the command byte. The file-level rules let this one
/// file hold them, so this table is what keeps a send out of its other functions —
/// `ops_load_from_server` writing the schedule to the whole range after a load, a helper nobody
/// calls yet. Naming one anywhere else fails [`send_site_findings`], and so does a listed function
/// that stops naming one. Adding a place is fine; it has to be a conscious change here.
const SEND_SITES: [(&str, &[&str]); 9] = [
    ("ops_send_to_device", &[]),
    ("ops_send_to_device_range", &[]),
    // Each command is a thin wrapper that records the operation and runs its `_inner` body.
    ("ops_send_to_device_inner", &["ops_send_to_device"]),
    ("ops_send_to_device_range_inner", &["ops_send_to_device_range"]),
    // The LAN web admin's send button (`lan_web.rs`, `schedule_send` only).
    ("operator_range_send", &[]),
    (
        "send_schedule_to_device_range_reporting",
        &["ops_send_to_device_range_inner", "operator_range_send"],
    ),
    (
        "send_one_device",
        &[
            "ops_send_to_device_inner",
            "send_schedule_to_device_range_reporting",
        ],
    ),
    ("encode_set_operate_time", &["send_one_device"]),
    ("SetOperateTime", &["send_one_device"]),
];

/// The commands that load, save to the server, compare or read, and so never write to a device, and
/// the file each is in. None of them may become a [`SEND_SITES`] entry, whatever else changes there.
const READ_ONLY_COMMANDS: [(&str, &str); 8] = [
    (OPS, "ops_load_from_server"),
    (OPS, "ops_push_to_server"),
    (OPS, "ops_compare_device"),
    (OPS, "ops_compare_device_range"),
    (OPS, "device_get_operating_hours"),
    (OPS, "device_read_schedule_file"),
    (DATE_OVERRIDE, "date_override_list"),
    (DATE_OVERRIDE, "date_override_get_audit"),
];

/// The commands that edit the date overrides or ask the worker to look again. They change the book
/// and wake the worker; none of them may touch the link itself.
const DATE_OVERRIDE_TRIGGER_COMMANDS: [&str; 8] = [
    "date_override_delete",
    "date_override_reconcile_now",
    "date_override_reinclude_device",
    "date_override_resolve_conflict",
    "date_override_retry_device",
    "date_override_retry_failed",
    "date_override_set_enabled",
    "date_override_upsert",
];

/// Offset of the `{` that opens the item whose head starts at `from` — a function signature, a
/// `mod` header — or `None` when a `;` ends the item first. Parentheses and brackets are skipped,
/// so a pattern like `Point { x, y }: Point` in a parameter list, or the `;` in `[u8; 4]`, is not
/// taken for the body or the end.
fn block_start(text: &str, from: usize) -> Option<usize> {
    let mut nesting = 0;
    for (offset, c) in text[from..].char_indices() {
        match c {
            '(' | '[' => nesting += 1,
            ')' | ']' => nesting -= 1,
            '{' if nesting == 0 => return Some(from + offset),
            ';' if nesting == 0 => return None,
            _ => {}
        }
    }
    panic!("an item never reaches a `{{` or a `;`")
}

/// Offset just past the `}` that closes the `{` at `open`.
fn block_end(text: &str, open: usize) -> usize {
    let mut depth = 0;
    for (offset, c) in text[open..].char_indices() {
        match c {
            '{' => depth += 1,
            '}' => {
                depth -= 1;
                if depth == 0 {
                    return open + offset + 1;
                }
            }
            _ => {}
        }
    }
    panic!("a `{{` never closes")
}

/// `bare` without its `#[cfg(test)]` blocks — the test module, which calls the writers on purpose
/// — so what is left is the code the app ships. Only the block the attribute sits on goes; the
/// code after it is still read.
fn without_test_blocks(bare: &str) -> String {
    const ATTRIBUTE: &str = "#[cfg(test)]";

    let mut code = bare.to_owned();
    while let Some(at) = code.find(ATTRIBUTE) {
        let after = at + ATTRIBUTE.len();
        let end = block_start(&code, after).map_or(after, |open| block_end(&code, open));
        code.replace_range(at..end, " ");
    }
    code
}

/// A function in comment- and literal-free code: its name, where the name stands, and where its
/// body stands, `{` through the matching `}`.
struct Function {
    name: String,
    name_at: usize,
    body: Range<usize>,
}

/// The functions in `code`, in source order. A `fn` inside another function's body belongs to that
/// function — it can only be called from there — so it has no entry of its own; neither has a
/// declaration without a body (`fn f();` in a trait) or a `fn(…)` pointer type.
fn functions_in(code: &str) -> Vec<Function> {
    let mut found: Vec<Function> = Vec::new();

    for at in identifier_offsets(code, "fn") {
        if found.last().is_some_and(|last| last.body.contains(&at)) {
            continue;
        }
        let head = code[at + "fn".len()..].trim_start();
        let name: String = head
            .chars()
            .take_while(|c| c.is_alphanumeric() || *c == '_')
            .collect();
        if name.is_empty() {
            continue;
        }
        let name_at = code.len() - head.len();
        if let Some(open) = block_start(code, name_at + name.len()) {
            let body = open..block_end(code, open);
            found.push(Function {
                name,
                name_at,
                body,
            });
        }
    }
    found
}

/// The function whose body holds `at`.
fn enclosing(functions: &[Function], at: usize) -> Option<&str> {
    functions
        .iter()
        .find(|function| function.body.contains(&at))
        .map(|function| function.name.as_str())
}

/// Every place in `commands/ops.rs`'s production code that names the SET_OPERATE_TIME send path
/// where [`SEND_SITES`] does not allow it, and every listed place that no longer does. Empty means
/// the send path is named exactly where the operator's send buttons reach it.
///
/// It reads names in the text, so it follows a call only as far as the name is spelled out: a
/// send reached through a macro expansion or an `include!`d file is not seen. A definition
/// (`fn send_one_device(`) and a plain import (`use …::encode_set_operate_time;`) call nothing; an
/// import renamed with `as` is refused, because the new name would hide every later call.
fn send_site_findings(production: &[Source]) -> Vec<String> {
    let ops = production
        .iter()
        .find(|source| source.path == OPS)
        .unwrap_or_else(|| panic!("{OPS} was not found"));
    let code = without_test_blocks(&ops.bare);
    let functions = functions_in(&code);
    let imports: Vec<Range<usize>> = identifier_offsets(&code, "use")
        .into_iter()
        .map(|at| at..at + code[at..].find(';').expect("a `use` item ends with `;`"))
        .collect();

    let mut findings = Vec::new();
    let mut named = Vec::new();
    for (identifier, allowed) in SEND_SITES {
        let allowed_in = if allowed.is_empty() {
            "no function".to_owned()
        } else {
            allowed.join(", ")
        };

        for at in identifier_offsets(&code, identifier) {
            let imported = imports.iter().any(|import| import.contains(&at));
            let renamed = imported
                && code[at + identifier.len()..]
                    .trim_start()
                    .starts_with("as ");
            if functions.iter().any(|function| function.name_at == at) || (imported && !renamed) {
                continue;
            }
            if renamed {
                findings.push(format!(
                    "{OPS}: `{identifier}` is renamed with `as`, which hides its calls from this scan"
                ));
                continue;
            }
            match enclosing(&functions, at) {
                Some(function) if allowed.contains(&function) => named.push((identifier, function)),
                place => findings.push(format!(
                    "{OPS}: {} names `{identifier}` (allowed in: {allowed_in})",
                    place.map_or("code outside any function".to_owned(), |function| {
                        format!("`{function}`")
                    })
                )),
            }
        }
    }

    for (identifier, allowed) in SEND_SITES {
        for function in allowed {
            if !named.contains(&(identifier, *function)) {
                findings.push(format!(
                    "{OPS}: `{function}` no longer names `{identifier}` — update SEND_SITES if that is on purpose"
                ));
            }
        }
    }
    for (_, command) in READ_ONLY_COMMANDS.iter().filter(|(path, _)| *path == OPS) {
        if !functions.iter().any(|function| function.name == *command) {
            findings.push(format!(
                "{OPS}: `{command}` is gone — update READ_ONLY_COMMANDS"
            ));
        }
    }
    findings
}

/// The date-override chain, from the worker's loop to the one send: who may name each step, and
/// where. `run_device_job` is the step that audits.
const DATE_OVERRIDE_CHAIN: [(&str, &[(&str, &str)]); 5] = [
    ("drain_queue", &[(DATE_OVERRIDE_WORKER, "run")]),
    ("run_device_job", &[(DATE_OVERRIDE_WORKER, "drain_queue")]),
    (
        "send_week",
        &[
            (DATE_OVERRIDE_WORKER, "run_device_job"),
            (DATE_OVERRIDE_HOST, "send_week"),
        ],
    ),
    // `send_week` records the operation (actor: scheduler) around `send_week_inner`, which sends.
    ("send_week_inner", &[(DATE_OVERRIDE_JOB, "send_week")]),
    ("send_one_device", &[(DATE_OVERRIDE_JOB, "send_week_inner")]),
];

/// What a command or hook in `commands/date_override/mod.rs` would need in order to use the link.
const LINK_NAMES: [&str; 4] = [
    "live_service",
    "live_serial",
    "send_binary_query",
    "send_binary_command",
];

fn source<'a>(production: &'a [Source], path: &str) -> &'a Source {
    production
        .iter()
        .find(|source| source.path == path)
        .unwrap_or_else(|| panic!("{path} was not found"))
}

/// Every way the date-override feature could write without going down its one audited chain, or for
/// a reason that is not an override. Empty means none.
fn date_override_findings(production: &[Source]) -> Vec<String> {
    let mut findings = Vec::new();

    // Each step is named once by each place that may, and nowhere else.
    for (step, allowed) in DATE_OVERRIDE_CHAIN {
        let mut named = Vec::new();
        for source in production.iter().filter(|source| source.path != OPS) {
            let code = without_test_blocks(&source.bare);
            let functions = functions_in(&code);
            for at in identifier_offsets(&code, step) {
                // A definition, or a bodiless declaration in a trait, calls nothing.
                if code[..at].trim_end().ends_with("fn") {
                    continue;
                }
                let place = enclosing(&functions, at).unwrap_or("code outside any function");
                let is_allowed = allowed.contains(&(source.path.as_str(), place));
                let place = format!("{}: `{place}`", source.path);
                if !is_allowed || named.contains(&place) {
                    findings.push(format!("{place} names `{step}`"));
                }
                named.push(place);
            }
        }
        for (path, function) in allowed {
            if !named.contains(&format!("{path}: `{function}`")) {
                findings.push(format!("{path}: `{function}` no longer names `{step}`"));
            }
        }
    }

    // `job.rs` takes the sender and the clock offset from `commands::ops`, inside `send_week`.
    let job = without_test_blocks(&source(production, DATE_OVERRIDE_JOB).bare);
    let functions = functions_in(&job);
    let import = "use crate::commands::ops;";
    for at in identifier_offsets(&job, "ops") {
        let imported = job[..at + "ops;".len()].ends_with(import);
        let call = job[at..].trim_start_matches("ops::");
        let known = ["send_one_device(", "current_utc_offset_minutes("];
        let allowed = enclosing(&functions, at) == Some("send_week_inner")
            && known.iter().any(|name| call.starts_with(name));
        if !imported && !allowed {
            findings.push(format!(
                "{DATE_OVERRIDE_JOB} uses `ops` outside `send_week`"
            ));
        }
    }

    // Audited before the send, after its answer and after the read-back.
    let worker = without_test_blocks(&source(production, DATE_OVERRIDE_WORKER).bare);
    let job_body = functions_in(&worker)
        .into_iter()
        .find(|function| function.name == "run_device_job")
        .map(|function| worker[function.body].to_owned())
        .unwrap_or_default();
    let order = [
        "audit::record(",
        "send_week(",
        "audit::record(",
        "read_schedule(",
        "audit::record(",
    ];
    let mut rest = job_body.as_str();
    for step in order {
        match rest.find(step) {
            Some(at) => rest = &rest[at + step.len()..],
            None => {
                findings.push(format!(
                    "{DATE_OVERRIDE_WORKER}: `run_device_job` lost `{step}…)`"
                ));
                break;
            }
        }
    }

    // Every reason names the overrides behind the write.
    let model = &source(production, DATE_OVERRIDE_MODEL).bare;
    let reasons = model
        .find("pub enum JobReason")
        .and_then(|at| block_start(model, at))
        .map(|open| &model[open + 1..block_end(model, open) - 1])
        .unwrap_or_default();
    let variants: Vec<String> = reasons.split_inclusive('}').map(compact).collect();
    let mut names = Vec::new();
    for variant in variants.iter().map(|v| v.trim_start_matches(',')) {
        if variant.is_empty() {
            continue;
        }
        let name: String = variant
            .chars()
            .take_while(|c| c.is_alphanumeric())
            .collect();
        if !variant.starts_with(&format!("{name}{{override_ids:Vec<String>")) {
            findings.push(format!("`JobReason::{name}` does not name its overrides"));
        }
        names.push(name);
    }
    if names != ["Apply", "Restore", "Catchup", "ManualRetry", "Reconcile"] {
        findings.push(format!("`JobReason` is now {names:?}"));
    }

    // The commands and hooks only change the book and wake the worker.
    let commands = without_test_blocks(&source(production, DATE_OVERRIDE).bare);
    for name in LINK_NAMES {
        if !identifier_offsets(&commands, name).is_empty() {
            findings.push(format!("{DATE_OVERRIDE} names `{name}`"));
        }
    }
    let functions = functions_in(&commands);
    // A command is a thin wrapper that records the operation around its `<name>_inner` body; what
    // it does is the two together.
    let body = |name: &str| {
        let text = |name: &str| {
            functions
                .iter()
                .find(|function| function.name == name)
                .map(|function| commands[function.body.clone()].to_owned())
        };
        text(name).map(|wrapper| wrapper + &text(&format!("{name}_inner")).unwrap_or_default())
    };
    for command in DATE_OVERRIDE_TRIGGER_COMMANDS {
        let wakes = |body: &str| {
            ["edited(", "request_reconcile(", ".wake()"]
                .iter()
                .any(|call| body.contains(call))
        };
        match body(command) {
            None => findings.push(format!("{DATE_OVERRIDE}: `{command}` is gone")),
            Some(body) if !wakes(&body) => {
                findings.push(format!(
                    "{DATE_OVERRIDE}: `{command}` never wakes the worker"
                ));
            }
            Some(_) => {}
        }
    }
    for (_, command) in READ_ONLY_COMMANDS
        .iter()
        .filter(|(path, _)| *path == DATE_OVERRIDE)
    {
        match body(command) {
            None => findings.push(format!("{DATE_OVERRIDE}: `{command}` is gone")),
            Some(body) if body.contains("book(") => {
                findings.push(format!(
                    "{DATE_OVERRIDE}: read-only `{command}` changes the book"
                ));
            }
            Some(_) => {}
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
/// `commands::ops` (the rules above already refuse it a way to name the module; only
/// `date_override/job.rs` may, inside `send_week`). The date-override worker is not in it because it
/// is one of the supervisor's services — pinned below — and its timers are in `acc-backend`.
const CENSUS: [&str; 24] = [
    // The `Spawner` adapters (two definitions, two `async_runtime::spawn` calls) and the hourly
    // SNTP clock loop with its blocking sync.
    "src/background.rs interval x1",
    "src/background.rs spawn x4",
    "src/background.rs spawn_blocking x1",
    // The compliance test's pause between two groups of motor reads, inside a run the operator
    // started. What it may write is pinned above ([`compliance_findings`]).
    "src/commands/compliance.rs sleep x1",
    // The traffic flush loop and the demo-traffic loop.
    "src/commands/diagnostics.rs interval x1",
    "src/commands/diagnostics.rs sleep x2",
    // The legacy settings import (`legacy_import_status`/`_apply`/`legacy_removal_run`): the
    // `Get-AppxPackage`/`Remove-AppxPackage` PowerShell call and the startup decision, on the
    // blocking pool. They touch the legacy MSIX package, the two settings files (apply only, on the
    // user's click) and `legacy-import-state.json`; never `commands::ops` or a serial link.
    "src/commands/legacy_import.rs spawn_blocking x1",
    // The retry delay between attempts at one motion-file transfer command.
    "src/commands/motion_files.rs sleep x1",
    // The gap between the PINGs that wait for a device whose MCU the operator just rebooted. Its
    // PONG tells the date-override worker the device is online, as the poll does.
    "src/commands/power.rs sleep x1",
    // The Server Monitor's traffic emit loop.
    "src/commands/server_monitor.rs interval x1",
    // `time_sync_now`: the one SNTP round trip the "지금 동기화" button asks for, on the blocking
    // pool. It touches `AppState::time` only.
    "src/commands/settings.rs spawn_blocking x1",
    // The `wallpaper_*` commands (the user's clicks and the card's status read): decoding a photo and
    // the Windows wallpaper call, on the blocking pool. They touch `<data_dir>/wallpaper` and the
    // HKCU desktop values only; never `commands::ops` or a serial link.
    "src/commands/wallpaper.rs spawn_blocking x1",
    // The `wallpaper_phone_*` commands (the panel's clicks and status reads): firewall and Wi-Fi
    // calls, a UAC prompt, starting and stopping the photo upload server, on the blocking pool.
    "src/commands/wallpaper_phone.rs spawn_blocking x1",
    // LAN status invalidations plus explicit password/firewall work, and the admin phone's
    // 바탕화면 (collage, fit, restore through `wallpaper::with_service`). Its one operating-hours
    // send is the admin phone's 「장치로 보내기」 button (`schedule_send`, pinned above); none of
    // these listeners or blocking calls reaches it.
    "src/lan_web.rs listen x1",
    "src/lan_web.rs spawn_blocking x3",
    // What `app_frontend_ready` starts: the "healthy after 60 s" watcher, which only writes
    // `launch-state.json`, and the 30 s heartbeat, which only touches `<data_dir>/heartbeat`.
    "src/launch.rs interval x1",
    "src/launch.rs sleep x1",
    "src/launch.rs spawn x2",
    // `setup`: traffic flush, demo traffic, Server Monitor emit, SNTP clock loop, LAN server, the
    // 5-minute PING statistics save, and the direct cable's board check.
    "src/lib.rs spawn x7",
    // `setup` (release builds): the one launch-at-startup reconcile (`commands/startup.rs`), which
    // touches the HKCU Run value and `app-settings.json` only.
    "src/lib.rs spawn_blocking x1",
    // The PING statistics save every 5 minutes (`polling::run_ping_stats_flush_loop`): it writes
    // `ping-stats.json` only. And the direct cable's board check (`polling::run_board_check_loop`):
    // it sends a PING and nothing else.
    "src/polling.rs interval x2",
    // The self-updater (`updater.rs`): the check loop (initial delay, interval, and the wait for an
    // idle moment before an install restarts the app), the two `updater_*` commands that run an
    // install in the background, the re-check after `updater_set_channel`, and the blocking
    // manifest fetch, data snapshot and staging for `acc-launcher`. It talks to the update host,
    // the installer and `updates/` only; it never names `commands::ops` or a serial link.
    "src/updater.rs sleep x3",
    "src/updater.rs spawn x4",
    "src/updater.rs spawn_blocking x3",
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

/// Inside `commands/ops.rs` the send path is named only by the functions in [`SEND_SITES`]. The
/// file is exempt from the file-level rules above — it has to hold the writers — so without this a
/// send added to another function in it, `ops_load_from_server` writing the schedule to the whole
/// device range after a load, would pass every other rule.
#[test]
fn the_send_path_in_commands_ops_is_named_only_by_the_send_functions() {
    let findings = send_site_findings(&sources(false));

    assert!(
        findings.is_empty(),
        "commands/ops.rs names the SET_OPERATE_TIME send path outside the functions listed in \
         SEND_SITES — a device write has to stay behind the operator's send buttons:\n{}",
        findings.join("\n")
    );

    // However SEND_SITES changes, none of the commands that only load, save to the server,
    // compare or read may become one of its entries.
    for (_, command) in READ_ONLY_COMMANDS {
        for (identifier, allowed) in SEND_SITES {
            assert!(
                !allowed.contains(&command),
                "SEND_SITES lets read-only `{command}` name `{identifier}`"
            );
        }
    }
}

/// The date-override job is the one thing that writes operating hours in the background: the steps
/// from the worker's loop to the send are named only by each other, the send is audited before and
/// after, and no command or hook of the feature touches the link.
#[test]
fn the_date_override_job_is_the_only_background_sender() {
    assert_eq!(
        date_override_findings(&sources(false)),
        Vec::<String>::new(),
        "the date-override feature can write outside its one audited chain"
    );
}

/// `JobReason` has exactly the five reasons of the design, each naming the overrides behind it, and
/// the mutants of it — a reason without overrides, one more reason — are caught.
#[test]
fn every_background_send_has_an_override_reason() {
    let production = sources(false);
    let mutate = |from: &str, to: &str| {
        date_override_findings(&mutant(&production, DATE_OVERRIDE_MODEL, |code| {
            // One spelling, whatever way rustfmt wraps the variants.
            let code = code.split_whitespace().collect::<Vec<_>>().join(" ");
            let code = code.replace(", }", " }");
            let at = code.find("pub enum JobReason").expect("JobReason");
            format!("{}{}", &code[..at], replacing(&code[at..], from, to))
        }))
    };
    for (from, to) in [
        ("Apply {", "Other { note: String }, Apply {"),
        ("Apply {", "Other { override_ids: Vec<String> }, Apply {"),
        (
            "Catchup { override_ids: Vec<String> }",
            "Catchup { note: String }",
        ),
        (
            "Reconcile { override_ids: Vec<String> }",
            "Reconcile { override_ids: Vec<String> }, Other",
        ),
    ] {
        assert!(!mutate(from, to).is_empty(), "{to} is not caught");
    }
}

/// The date-override commands `lib.rs` registers: the triggers and the two reads, nothing else.
#[test]
fn the_date_override_commands_are_registered() {
    let mut registered: Vec<String> =
        registered_commands(&split_handler_list(&read_code("src/lib.rs")).1)
            .iter()
            .filter_map(|entry| entry.strip_prefix("commands::date_override::"))
            .map(str::to_owned)
            .collect();
    registered.sort();
    let mut expected: Vec<&str> = DATE_OVERRIDE_TRIGGER_COMMANDS.to_vec();
    expected.extend(
        READ_ONLY_COMMANDS
            .iter()
            .filter(|(path, _)| *path == DATE_OVERRIDE)
            .map(|(_, c)| *c),
    );
    expected.sort_unstable();
    assert_eq!(registered, expected);
}

/// A send slipped into the date-override feature outside its chain is caught, whoever makes it.
#[test]
fn the_date_override_rules_fail_on_a_send_outside_the_chain() {
    let production = sources(false);
    const SEND: &str = "let _ = ops::send_one_device(&mut service, 1, &schedule, 0).await;";
    type Edit = fn(&str) -> String;
    let cases: [(&str, &str, Edit); 9] = [
        (
            "the scheduler calls the writer itself",
            DATE_OVERRIDE_HOST,
            |code| at_top_of(code, "run", SEND),
        ),
        ("a second send in the job", DATE_OVERRIDE_JOB, |code| {
            at_top_of(code, "send_week", SEND)
        }),
        ("another function in job.rs", DATE_OVERRIDE_JOB, |code| {
            format!("{code}\nasync fn extra() {{ {SEND} }}\n")
        }),
        (
            "job.rs uses another ops function",
            DATE_OVERRIDE_JOB,
            |code| at_top_of(code, "send_week", "ops::ops_load_from_server(state).await;"),
        ),
        ("a command sends", DATE_OVERRIDE, |code| {
            at_top_of(
                code,
                "date_override_upsert",
                "job::send_week(&state, 1, &schedule).await;",
            )
        }),
        (
            "a read command asks for a pass through the book",
            DATE_OVERRIDE,
            |code| {
                at_top_of(
                    code,
                    "date_override_list",
                    "state.date_overrides.book().request(t, &at, 0);",
                )
            },
        ),
        ("a second caller of the job", DATE_OVERRIDE_WORKER, |code| {
            at_top_of(
                code,
                "reconcile",
                "self.run_device_job(host, 1, cancel).await;",
            )
        }),
        ("the pass sends directly", DATE_OVERRIDE_WORKER, |code| {
            at_top_of(code, "reconcile", "host.send_week(1, schedule).await;")
        }),
        (
            "the send is no longer audited",
            DATE_OVERRIDE_WORKER,
            |code| replacing(code, "audit::record(", "drop(("),
        ),
    ];
    for (name, path, edit) in cases {
        let mutated = mutant(&production, path, edit);
        assert!(
            !date_override_findings(&mutated).is_empty(),
            "{name}: no rule flags it"
        );
    }
    // A device or background module that reaches for the feature's sender is caught too.
    let mutated = mutant(&production, "src/background.rs", |code| {
        format!("{code}\nfn extra() {{ date_override::job::send_week(); }}\n")
    });
    assert!(!date_override_findings(&mutated).is_empty());
}

/// The function table the rule above stands on: braces in a closure or a parameter pattern, and a
/// `;` in an array type, do not end a signature or a body early; a nested `fn` belongs to the
/// function around it; a `fn` pointer type and a bodiless declaration are not functions; and a
/// `#[cfg(test)]` block — only that block — is left out.
#[test]
fn the_send_site_rule_attributes_a_mention_to_the_function_it_is_in() {
    let sample = r#"
use a::send_one_device;
fn plain(x: u8) -> u8 { if x > 0 { 1 } else { 2 } }
async fn closure(on: impl Fn(i32, i32)) -> Result<Vec<u8>, String> {
    let f = |a, b| { on(a, b); };
    f(1, 2); Ok(Vec::new())
}
fn pattern(Point { x, y }: Point, grid: [u8; 4]) { send_one_device(x, y, grid); }
fn outer() { fn inner() { send_one_device(); } inner(); }
fn pointer(callback: fn(i32) -> i32) -> i32 { callback(1) }
trait Tr { fn declared(&self); fn defaulted(&self) { send_one_device(); } }
#[cfg(test)]
mod tests { fn helper() { send_one_device(); } }
fn after_tests() { send_one_device(); }
"#;

    let code = without_test_blocks(&strip(sample, false));
    let functions = functions_in(&code);

    assert_eq!(
        functions
            .iter()
            .map(|function| function.name.as_str())
            .collect::<Vec<_>>(),
        [
            "plain",
            "closure",
            "pattern",
            "outer",
            "pointer",
            "defaulted",
            "after_tests"
        ]
    );
    assert_eq!(
        identifier_offsets(&code, "send_one_device")
            .into_iter()
            .map(|at| enclosing(&functions, at))
            .collect::<Vec<_>>(),
        [
            None,
            Some("pattern"),
            Some("outer"),
            Some("defaulted"),
            Some("after_tests")
        ]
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

/// No write — to a device or to the server — carries a day outside 00:00–23:59 or one that does not
/// open before it closes. `schedule_for_device_push` (both device sends) asks
/// `acc_protocol::operating_hours::validate_days`, and `ops_push_to_server` asks it before it
/// touches the network.
#[test]
fn every_operating_hours_write_validates_the_days_first() {
    let ops = compact(&read_code(OPS));

    let builder_start = ops
        .find("fnschedule_for_device_push(")
        .expect("schedule_for_device_push is gone");
    let builder = &ops[builder_start..];
    let check = builder.find("validate_days(&days)?;");
    assert!(
        check.is_some() && check < builder.find("compute_checksum("),
        "schedule_for_device_push must refuse invalid days before it builds the schedule"
    );

    let push = command_body(&ops, "pubasyncfnops_push_to_server(");
    let check = push.find("ifletErr(message)=validate_days(&days){returnOk(failure_with_code(\"invalid_days\",message));}");
    assert!(
        check.is_some() && check < push.find("catalog_client("),
        "ops_push_to_server must refuse invalid days before any network call"
    );
}

/// The supervisor is handed exactly the SSE, dashboard-sync and date-override tasks. Another service
/// has to be a conscious change to this test, not a side effect.
#[test]
fn the_backend_supervisor_starts_exactly_the_sse_dashboard_and_date_override_services() {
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
        "sse_task,dashboard_task,date_override_task"
    );
}

/// The `commands::ops` commands `lib.rs` registers. The send buttons call the two `ops_send_*`;
/// unregistering either would leave the page with no way to write a schedule. A new entry is a new
/// thing the page can call, which no rule above knows by name, so it has to be a conscious change.
const OPS_COMMANDS: [&str; 8] = [
    "device_get_operating_hours",
    "device_read_schedule_file",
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

/// `code` with `statement` as the first thing in `function`'s body.
fn at_top_of(code: &str, function: &str, statement: &str) -> String {
    let head = format!("fn {function}(");
    let at = code
        .find(&head)
        .unwrap_or_else(|| panic!("the mutant's function `{function}` is gone"));
    let open = block_start(code, at + head.len() - 1).expect("a function has a body");
    format!("{}{statement}{}", &code[..=open], &code[open + 1..])
}

/// `code` with every `from` replaced by `to`.
fn replacing(code: &str, from: &str, to: &str) -> String {
    assert!(code.contains(from), "the mutant's anchor `{from}` is gone");
    code.replace(from, to)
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
            "the LAN web sends outside its admin send route",
            LAN_WEB,
            "fn emit_roster(",
            "fn mutant() { let _ = ops::operator_range_send(); }\n",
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

/// The send-site rule fails on a send added where [`SEND_SITES`] lists none, and its finding names
/// the function the send was added to: first the shape of the removed auto-sync, a write after a
/// load, then the other ways one could slip into `commands/ops.rs`.
#[test]
fn the_send_site_rule_names_the_function_a_send_was_added_to() {
    const SEND_ONE: &str = "let _ = send_one_device(&mut service, 1, &schedule, 0).await;";
    const SEND_RANGE: &str = concat!(
        "let _ = send_schedule_to_device_range_reporting(",
        "&state, 1, 255, &schedule, |_, _| {}).await;"
    );

    let production = sources(false);
    assert_eq!(
        send_site_findings(&production),
        Vec::<String>::new(),
        "the real sources already break the rule, so mutants of them prove nothing"
    );

    // Each command that only loads, saves to the server, compares or reads, made to write a device.
    for (path, command) in READ_ONLY_COMMANDS {
        let mutated = mutant(&production, path, |code| at_top_of(code, command, SEND_ONE));
        let expected = format!("`{command}` names `send_one_device`");

        assert!(
            send_site_findings(&mutated)
                .iter()
                .chain(&date_override_findings(&mutated))
                .any(|finding| finding.contains(&expected)),
            "{command} writes a schedule and no finding says {expected}"
        );
    }

    /// An edit of `commands/ops.rs`'s code: the mutant.
    type Edit = fn(&str) -> String;

    let cases: [(&str, Edit, &str); 11] = [
        (
            "a range write after every load, as the removed auto-sync did",
            |code| at_top_of(code, "ops_load_from_server", SEND_RANGE),
            "`ops_load_from_server` names `send_schedule_to_device_range_reporting`",
        ),
        (
            "a read command builds a SET_OPERATE_TIME packet",
            |code| {
                at_top_of(
                    code,
                    "device_get_operating_hours",
                    "let _ = encode_set_operate_time(HOST_ID, 1, &schedule, 0);",
                )
            },
            "`device_get_operating_hours` names `encode_set_operate_time`",
        ),
        (
            "a compare command names the SET_OPERATE_TIME command byte",
            |code| {
                at_top_of(
                    code,
                    "ops_compare_device",
                    "let _ = BinaryCommand::SetOperateTime;",
                )
            },
            "`ops_compare_device` names `SetOperateTime`",
        ),
        (
            "a listed writer called from the wrong listed function",
            |code| at_top_of(code, "ops_send_to_device", SEND_RANGE),
            "`ops_send_to_device` names `send_schedule_to_device_range_reporting`",
        ),
        (
            "a send command called from another function",
            |code| {
                at_top_of(
                    code,
                    "ops_load_from_server",
                    "let _ = ops_send_to_device(state.clone(), 1, Vec::new()).await;",
                )
            },
            "`ops_load_from_server` names `ops_send_to_device`",
        ),
        (
            "a new function after the test module",
            |code| format!("{code}\nfn sync_after_load() {{ {SEND_ONE} }}\n"),
            "`sync_after_load` names `send_one_device`",
        ),
        (
            "a mention outside any function",
            |code| format!("{code}\nconst SEND: fn() = send_one_device;\n"),
            "code outside any function names `send_one_device`",
        ),
        (
            "an import renamed with `as`",
            |code| {
                let rename = "use acc_protocol::serializer::encode_set_operate_time as encode;";
                format!("{code}\n{rename}\n")
            },
            "`encode_set_operate_time` is renamed with `as`",
        ),
        (
            "the writer renamed, so its encoder call moves with it",
            |code| replacing(code, "fn send_one_device(", "fn send_device("),
            "`send_device` names `encode_set_operate_time`",
        ),
        (
            "the writer renamed, so the listed place is gone",
            |code| replacing(code, "fn send_one_device(", "fn send_device("),
            "`send_one_device` no longer names `encode_set_operate_time`",
        ),
        (
            "a read-only command renamed",
            |code| replacing(code, "fn ops_load_from_server(", "fn ops_load("),
            "`ops_load_from_server` is gone",
        ),
    ];

    for (name, edit, expected) in cases {
        let findings = send_site_findings(&mutant(&production, OPS, edit));

        assert!(
            findings.iter().any(|finding| finding.contains(expected)),
            "{name}: no finding says {expected} in {findings:#?}"
        );
    }

    // A listed function may use what it names however it likes: a cast of the command byte inside
    // the writer is not a rename, and nothing in `mod tests` counts (the real file's tests call
    // the writers, and the precondition above holds).
    let cast = mutant(&production, OPS, |code| {
        let cast = "let _ = BinaryCommand::SetOperateTime as u8;";
        at_top_of(code, "send_one_device", cast)
    });
    assert_eq!(send_site_findings(&cast), Vec::<String>::new());
}

/// The compliance rules hold on the real sources, and fail when the write test is run without the
/// opt-in, the command byte is used elsewhere, or other app code starts a run.
#[test]
fn the_compliance_rules_fail_on_a_send_outside_the_opt_in() {
    let production = sources(false);
    assert_eq!(compliance_findings(&production), Vec::<String>::new());

    /// An edit of one file's code: the mutant.
    type Edit = fn(&str) -> String;
    let cases: [(&str, &str, Edit, &str); 4] = [
        (
            "the write test run whatever was ticked",
            COMPLIANCE,
            |code| at_top_of(code, "flow", "self.write_test(found).await?;"),
            "`flow` names `write_test` 2 times",
        ),
        (
            "the opt-in removed",
            COMPLIANCE,
            |code| replacing(code, "if write_restore {", "if true {"),
            "is not under `if write_restore`",
        ),
        (
            "a schedule sent from the read-only pass",
            COMPLIANCE,
            |code| {
                at_top_of(
                    code,
                    "operate_time",
                    "let _ = BinaryCommand::SetOperateTime;",
                )
            },
            "operate_time names `SetOperateTime`",
        ),
        (
            "background code starts a run",
            "src/background.rs",
            |code| {
                before(
                    code,
                    "pub async fn run_network_time_loop",
                    "fn mutant() { crate::commands::compliance::run(); }\n",
                )
            },
            "src/background.rs names the `compliance` module",
        ),
    ];
    for (name, path, edit, expected) in cases {
        let findings = compliance_findings(&mutant(&production, path, edit));
        assert!(
            findings.iter().any(|finding| finding.contains(expected)),
            "{name}: no finding says {expected} in {findings:#?}"
        );
    }
}
