//! Source guard: no Hangul string literal in non-test, non-comment Rust under `app/src-tauri/src`
//! and `app/src-tauri/crates/*/src`.
//!
//! User-facing text that starts in Rust travels as a `MessageCode` (+ params) and is translated by
//! the frontend (`app/src/ipc/MessageCode.ts`, ko/en `MessageCode_<code>` strings). A new Korean
//! literal would bypass that and show Korean to an English UI — add a code instead, or, when no
//! i18n layer exists at that point, an [`ALLOWLIST`] entry with the reason.
//!
//! Comments (`//`, `/* */`, doc comments) are fine, and so is test code: items behind
//! `#[cfg(test)]`, `#[test]` or `#[tokio::test]` are skipped.

use std::path::{Path, PathBuf};

/// `path relative to app/src-tauri` → why a Hangul literal is allowed there.
const ALLOWLIST: &[(&str, &str)] = &[(
    "crates/acc-launcher/src/webview2.rs",
    "native message box shown before WebView2 (and so before any i18n) exists; \
     Korean-first by product decision",
)];

fn is_hangul(c: char) -> bool {
    matches!(c, '\u{AC00}'..='\u{D7A3}' | '\u{1100}'..='\u{11FF}' | '\u{3130}'..='\u{318F}')
}

fn is_ident(c: char) -> bool {
    c.is_alphanumeric() || c == '_'
}

/// Line numbers of string literals containing Hangul, outside comments and test items.
fn hangul_literal_lines(source: &str) -> Vec<usize> {
    let chars: Vec<char> = source.chars().collect();
    let starts_with = |at: usize, text: &str| {
        text.chars()
            .enumerate()
            .all(|(offset, c)| chars.get(at + offset) == Some(&c))
    };

    let mut hits = Vec::new();
    let mut line = 1;
    let mut depth = 0usize;
    // Set by a test attribute; the next `{ … }` (or `;`) at this depth ends the test item.
    let mut pending_test = false;
    // While `Some(d)`, we are inside a test item's braces, which close back to depth `d`.
    let mut skip_to: Option<usize> = None;
    let mut i = 0;

    // Consumes a literal body starting at `i` (just past the opening quote), honouring `\`
    // escapes unless `raw`; returns (contains Hangul, start line).
    let literal = |i: &mut usize, line: &mut usize, hashes: Option<usize>| -> (bool, usize) {
        let start_line = *line;
        let mut hangul = false;
        while *i < chars.len() {
            let c = chars[*i];
            if c == '\n' {
                *line += 1;
            }
            match hashes {
                None if c == '\\' => {
                    if chars.get(*i + 1) == Some(&'\n') {
                        *line += 1;
                    }
                    *i += 2;
                    continue;
                }
                None if c == '"' => {
                    *i += 1;
                    return (hangul, start_line);
                }
                Some(count) if c == '"' && (1..=count).all(|k| chars.get(*i + k) == Some(&'#')) => {
                    *i += 1 + count;
                    return (hangul, start_line);
                }
                _ => {}
            }
            hangul |= is_hangul(c);
            *i += 1;
        }
        (hangul, start_line)
    };

    while i < chars.len() {
        let c = chars[i];
        let prev_ident = i > 0 && is_ident(chars[i - 1]);
        match c {
            '\n' => {
                line += 1;
                i += 1;
            }
            '/' if chars.get(i + 1) == Some(&'/') => {
                while i < chars.len() && chars[i] != '\n' {
                    i += 1;
                }
            }
            '/' if chars.get(i + 1) == Some(&'*') => {
                let mut nesting = 0;
                while i < chars.len() {
                    if starts_with(i, "/*") {
                        nesting += 1;
                        i += 2;
                    } else if starts_with(i, "*/") {
                        nesting -= 1;
                        i += 2;
                        if nesting == 0 {
                            break;
                        }
                    } else {
                        if chars[i] == '\n' {
                            line += 1;
                        }
                        i += 1;
                    }
                }
            }
            '"' => {
                i += 1;
                let (hangul, at) = literal(&mut i, &mut line, None);
                if hangul && skip_to.is_none() {
                    hits.push(at);
                }
            }
            'r' | 'b' if !prev_ident => {
                // `r"…"`, `r#"…"#`, `br"…"`, `b"…"`; otherwise an identifier starting with r/b.
                let mut j = i + 1;
                if c == 'b' && chars.get(j) == Some(&'r') {
                    j += 1;
                }
                let raw = c == 'r' || j > i + 1;
                let mut hashes = 0;
                while raw && chars.get(j + hashes) == Some(&'#') {
                    hashes += 1;
                }
                if chars.get(j + hashes) == Some(&'"') {
                    i = j + hashes + 1;
                    let (hangul, at) = literal(&mut i, &mut line, raw.then_some(hashes));
                    if hangul && skip_to.is_none() {
                        hits.push(at);
                    }
                } else {
                    while i < chars.len() && is_ident(chars[i]) {
                        i += 1;
                    }
                }
            }
            '\'' => {
                // Char literal (`'x'`, `'\n'`, `'\u{..}'`) or a lifetime (`'a`).
                if chars.get(i + 1) == Some(&'\\') {
                    i += 2;
                    while i < chars.len() && chars[i] != '\'' {
                        i += 1;
                    }
                    i += 1;
                } else if chars.get(i + 2) == Some(&'\'') {
                    i += 3;
                } else {
                    i += 1;
                }
            }
            '#' if skip_to.is_none()
                && (starts_with(i, "#[cfg(test)]")
                    || starts_with(i, "#[test]")
                    || starts_with(i, "#[tokio::test")) =>
            {
                pending_test = true;
                i += 1;
            }
            '{' => {
                if pending_test && skip_to.is_none() {
                    skip_to = Some(depth);
                    pending_test = false;
                }
                depth += 1;
                i += 1;
            }
            '}' => {
                depth = depth.saturating_sub(1);
                if skip_to == Some(depth) {
                    skip_to = None;
                }
                i += 1;
            }
            ';' => {
                if skip_to.is_none() {
                    pending_test = false;
                }
                i += 1;
            }
            _ if is_ident(c) => {
                while i < chars.len() && is_ident(chars[i]) {
                    i += 1;
                }
            }
            _ => i += 1,
        }
    }
    hits
}

fn rust_files(dir: &Path, out: &mut Vec<PathBuf>) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            rust_files(&path, out);
        } else if path.extension().is_some_and(|ext| ext == "rs") {
            out.push(path);
        }
    }
}

fn tauri_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

#[test]
fn lexer_skips_comments_tests_and_non_hangul_literals() {
    let source = r##"
// "한글" in a line comment
/* "한글" in a /* nested */ block comment */
/// "한글" in a doc comment
const A: &str = "plain";
const B: char = '"';
fn f<'a>(x: &'a str) -> &'a str { x }
const C: &str = "한글";
const D: &str = r#"raw "quoted" 한글"#;
const E: &str = "escaped \" quote";
#[cfg(test)]
mod tests {
    const T: &str = "테스트";
    fn g() { let _ = "{ 중괄호 }"; }
}
#[test]
fn t() { let _ = "테스트"; }
const F: &str = "끝";
"##;
    assert_eq!(hangul_literal_lines(source), vec![8, 9, 18]);
}

#[test]
fn no_new_hangul_string_literals_in_rust_sources() {
    let root = tauri_root();
    let mut files = Vec::new();
    rust_files(&root.join("src"), &mut files);
    let crates = std::fs::read_dir(root.join("crates")).expect("crates/ exists");
    for krate in crates.flatten() {
        rust_files(&krate.path().join("src"), &mut files);
    }
    assert!(files.len() > 50, "walked only {} files from {}", files.len(), root.display());

    let mut unexpected = Vec::new();
    let mut allowlisted_hits = std::collections::BTreeSet::new();
    for file in &files {
        let relative = file
            .strip_prefix(&root)
            .expect("under app/src-tauri")
            .to_string_lossy()
            .replace('\\', "/");
        let source = std::fs::read_to_string(file).expect("readable source");
        let lines = hangul_literal_lines(&source);
        if lines.is_empty() {
            continue;
        }
        if ALLOWLIST.iter().any(|(path, _)| *path == relative) {
            allowlisted_hits.insert(relative);
        } else {
            unexpected.extend(lines.into_iter().map(|line| format!("{relative}:{line}")));
        }
    }

    assert!(
        unexpected.is_empty(),
        "Hangul string literals in non-test Rust (send a MessageCode instead, or allowlist with a reason):\n{}",
        unexpected.join("\n")
    );
    for (path, reason) in ALLOWLIST {
        assert!(
            allowlisted_hits.contains(*path),
            "stale allowlist entry {path} ({reason}): it no longer has a Hangul literal"
        );
    }
}
