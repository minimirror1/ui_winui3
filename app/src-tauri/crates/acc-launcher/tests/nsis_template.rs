//! The custom NSIS template (`app/src-tauri/windows/installer.nsi`): a copy of tauri-cli's whose only
//! change is that "run after install" — the finish page's run box (`RunMainBinary`) and passive/silent
//! `/R` (`.onInstSuccess`) — starts this launcher instead of the app. NSIS only compiles on the
//! Windows CI, so this pins the copy: undoing the `; ACC:` edits must give back the upstream file
//! byte for byte, and the CLI that renders it must still be the version it was copied from.

use std::path::{Path, PathBuf};

/// The tauri-cli the template was copied from (`@tauri-apps/cli` in `app/pnpm-lock.yaml`; CI installs
/// with `--frozen-lockfile`).
const UPSTREAM_CLI: &str = "2.12.0";

/// SHA-256 of that version's `crates/tauri-bundler/src/bundle/windows/nsis/installer.nsi` (LF).
const UPSTREAM_SHA256: &str = "dabed59013b1d78b879a1a85bc7f2eed2993b33a9a90cdabe5946de3d3950597";

const LAUNCHER_RUN: &str = r#"nsis_tauri_utils::RunAsUser "$INSTDIR\acc-launcher.exe""#;
const UPSTREAM_RUN: &str = r#"nsis_tauri_utils::RunAsUser "$INSTDIR\${MAINBINARYNAME}.exe""#;

fn tauri_dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

/// LF line endings, whatever git checked out (Windows CI may use CRLF).
fn read(path: &Path) -> String {
    std::fs::read_to_string(path)
        .unwrap_or_else(|e| panic!("cannot read {path:?}: {e}"))
        .replace("\r\n", "\n")
}

fn template() -> String {
    read(&tauri_dir().join("windows/installer.nsi"))
}

/// The body of `Function <name>` up to its `FunctionEnd`.
fn function<'a>(nsi: &'a str, name: &str) -> &'a str {
    let start = nsi
        .find(&format!("\nFunction {name}\n"))
        .unwrap_or_else(|| panic!("Function {name} not found"));
    let body = &nsi[start..];
    &body[..=body.find("\nFunctionEnd\n").expect("FunctionEnd")]
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

#[test]
fn windows_config_uses_the_template_and_the_hooks() {
    let conf: serde_json::Value =
        serde_json::from_str(&read(&tauri_dir().join("tauri.windows.conf.json"))).unwrap();
    let nsis = &conf["bundle"]["windows"]["nsis"];
    assert_eq!(nsis["template"], "windows/installer.nsi");
    assert_eq!(nsis["installerHooks"], "windows/hooks.nsh");
}

#[test]
fn run_after_install_starts_the_launcher_as_the_user() {
    let nsi = template();
    assert!(nsi.contains("\n!define MUI_FINISHPAGE_RUN_FUNCTION RunMainBinary\n"));
    assert!(function(&nsi, "RunMainBinary").contains(&format!("\n  {LAUNCHER_RUN} \"\"\n")));
    // `/R` with the app's arguments from `/ARGS`, which the launcher passes on (`args::partition`).
    let on_success = function(&nsi, ".onInstSuccess");
    assert!(on_success.contains(r#"${GetOptions} $CMDLINE "/ARGS" $R0"#));
    assert!(on_success.contains(&format!("\n      {LAUNCHER_RUN} \"$R0\"\n")));
    assert!(!nsi.contains(UPSTREAM_RUN), "something still starts the app directly");
}

#[test]
fn still_includes_the_installer_hooks() {
    let nsi = template();
    assert!(nsi.contains("{{#if installer_hooks}}\n!include \"{{installer_hooks}}\"\n{{/if}}\n"));
    for hook in [
        "NSIS_HOOK_PREINSTALL",
        "NSIS_HOOK_POSTINSTALL",
        "NSIS_HOOK_PREUNINSTALL",
        "NSIS_HOOK_POSTUNINSTALL",
    ] {
        assert!(nsi.contains(&format!("!insertmacro {hook}\n")), "{hook}");
    }
}

#[test]
fn undoing_the_acc_edits_gives_back_the_upstream_template() {
    let nsi = template();
    assert_eq!(nsi.matches(LAUNCHER_RUN).count(), 2, "exactly the two run lines are ours");
    let mut upstream: String = nsi
        .lines()
        .filter(|line| !line.trim_start().starts_with("; ACC:"))
        .map(|line| format!("{}\n", line.replace(LAUNCHER_RUN, UPSTREAM_RUN)))
        .collect();
    if !nsi.ends_with('\n') {
        upstream.pop();
    }
    let digest = ring::digest::digest(&ring::digest::SHA256, upstream.as_bytes());
    assert_eq!(
        hex(digest.as_ref()),
        UPSTREAM_SHA256,
        "windows/installer.nsi differs from tauri-cli {UPSTREAM_CLI}'s template beyond the `; ACC:` \
         edits (re-sync: docs/remote-update.md section 10)"
    );
}

#[test]
fn the_cli_is_still_the_version_the_template_was_copied_from() {
    let lock = read(&tauri_dir().join("../pnpm-lock.yaml"));
    let entry = lock
        .split("\n      '@tauri-apps/cli':\n")
        .nth(1)
        .expect("@tauri-apps/cli in app/pnpm-lock.yaml");
    let version = entry
        .lines()
        .take(2)
        .find_map(|line| line.trim().strip_prefix("version: "))
        .expect("its version");
    assert_eq!(
        version, UPSTREAM_CLI,
        "tauri-cli changed: re-sync windows/installer.nsi from its template (docs/remote-update.md \
         section 10), then update UPSTREAM_CLI and UPSTREAM_SHA256"
    );
}
