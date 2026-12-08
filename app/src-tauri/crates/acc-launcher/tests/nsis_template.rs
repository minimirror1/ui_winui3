//! The custom NSIS template (`app/src-tauri/windows/installer.nsi`): a copy of tauri-cli's whose only
//! changes are that "run after install" — the finish page's run box (`RunMainBinary`) and
//! passive/silent `/R` (`.onInstSuccess`) — starts this launcher instead of the app, and that the
//! install identity (Uninstall key, `${MANUKEY}` key, install folder) is the frozen `ACCINSTALLKEY`
//! instead of `${PRODUCTNAME}`. NSIS only compiles on the Windows CI, so this pins the copy: undoing
//! the `; ACC:` edits must give back the upstream file byte for byte, and the CLI that renders it
//! must still be the version it was copied from. It also pins the shortcut-name migration in
//! `windows/hooks.nsh`.

use std::path::{Path, PathBuf};

/// The tauri-cli the template was copied from (`@tauri-apps/cli` in `app/pnpm-lock.yaml`; CI installs
/// with `--frozen-lockfile`).
const UPSTREAM_CLI: &str = "2.12.0";

/// SHA-256 of that version's `crates/tauri-bundler/src/bundle/windows/nsis/installer.nsi` (LF).
const UPSTREAM_SHA256: &str = "dabed59013b1d78b879a1a85bc7f2eed2993b33a9a90cdabe5946de3d3950597";

const LAUNCHER_RUN: &str = r#"nsis_tauri_utils::RunAsUser "$INSTDIR\acc-launcher.exe""#;
const UPSTREAM_RUN: &str = r#"nsis_tauri_utils::RunAsUser "$INSTDIR\${MAINBINARYNAME}.exe""#;

/// The install identity: the productName of the rc builds already installed on store PCs. An
/// update (`/P /UPDATE`, no `/D`) finds the install folder only under `${MANUKEY}\<this>`, so it
/// must never change, whatever `productName` becomes (docs/remote-update.md section 10).
const FROZEN_INSTALL_KEY: &str = "Animatronics Control Center";
const INSTALL_KEY_DEFINE: &str = "!define ACCINSTALLKEY \"Animatronics Control Center\"";
const INSTALL_KEY: &str = "${ACCINSTALLKEY}";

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

fn hooks() -> String {
    read(&tauri_dir().join("windows/hooks.nsh"))
}

/// The body of `!macro <name> ...` up to its `!macroend`.
fn macro_body<'a>(nsh: &'a str, name: &str) -> &'a str {
    let start = nsh
        .find(&format!("\n!macro {name}"))
        .unwrap_or_else(|| panic!("!macro {name} not found"));
    let body = &nsh[start..];
    &body[..body.find("\n!macroend").expect("!macroend")]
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
    assert_eq!(nsi.matches(INSTALL_KEY_DEFINE).count(), 1);
    assert_eq!(nsi.matches(INSTALL_KEY).count(), 9, "the install-identity lines listed in the test below");
    let mut upstream: String = nsi
        .lines()
        .filter(|line| !line.trim_start().starts_with("; ACC:") && *line != INSTALL_KEY_DEFINE)
        .map(|line| {
            let line = line.replace(LAUNCHER_RUN, UPSTREAM_RUN);
            format!("{}\n", line.replace(INSTALL_KEY, "${PRODUCTNAME}"))
        })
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

#[test]
fn the_install_identity_is_frozen_while_display_strings_follow_the_product_name() {
    let nsi = template();
    let conf: serde_json::Value =
        serde_json::from_str(&read(&tauri_dir().join("tauri.conf.json"))).unwrap();
    assert_ne!(
        conf["productName"], FROZEN_INSTALL_KEY,
        "productName was renamed; the install identity keeps the old one"
    );
    assert!(INSTALL_KEY_DEFINE.contains(&format!("\"{FROZEN_INSTALL_KEY}\"")));
    // Defined right after PRODUCTNAME, before anything uses it.
    assert!(nsi.contains(&format!(
        "\n!define PRODUCTNAME \"{{{{product_name}}}}\"\n{}",
        "; ACC: the install identity"
    )));
    assert!(nsi.find(INSTALL_KEY_DEFINE).unwrap() < nsi.find(INSTALL_KEY).unwrap());
    for line in [
        r#"!define UNINSTKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\${ACCINSTALLKEY}""#,
        r#"!define MANUPRODUCTKEY "${MANUKEY}\${ACCINSTALLKEY}""#,
        r#"!define PLACEHOLDER_INSTALL_DIR "placeholder\${ACCINSTALLKEY}""#,
        r#"  !define MULTIUSER_INSTALLMODE_INSTDIR "${ACCINSTALLKEY}""#,
        r#"      StrCpy $INSTDIR "$LOCALAPPDATA\${ACCINSTALLKEY}""#,
    ] {
        assert!(nsi.contains(&format!("\n{line}\n")), "missing: {line}");
    }
    assert_eq!(nsi.matches(r#"StrCpy $INSTDIR "$PROGRAMFILES64\${ACCINSTALLKEY}""#).count(), 2);
    assert_eq!(nsi.matches(r#"StrCpy $INSTDIR "$PROGRAMFILES\${ACCINSTALLKEY}""#).count(), 2);
    assert!(!nsi.contains(r#"StrCpy $INSTDIR "$LOCALAPPDATA\${PRODUCTNAME}""#));
    assert!(!nsi.contains(r#"Uninstall\${PRODUCTNAME}""#));
    assert!(!nsi.contains(r#"!define MANUPRODUCTKEY "${MANUKEY}\${PRODUCTNAME}""#));
    // What Installed apps, the shortcuts and the exe's version info show is the new name.
    for line in [
        r#"  WriteRegStr SHCTX "${UNINSTKEY}" "DisplayName" "${PRODUCTNAME}""#,
        r#"Name "${PRODUCTNAME}""#,
        r#"    CreateShortcut "$SMPROGRAMS\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe""#,
        r#"  CreateShortcut "$DESKTOP\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe""#,
    ] {
        assert!(nsi.contains(&format!("\n{line}\n")), "missing: {line}");
    }
}

#[test]
fn hooks_migrate_the_rc_builds_shortcut_names() {
    let nsh = hooks();
    assert!(nsh.contains(&format!(
        "\n!define ACC_OLD_PRODUCTNAME \"{FROZEN_INSTALL_KEY}\"\n"
    )));

    // Only a shortcut into this install is renamed, or removed when the new name already exists.
    let migrate = macro_body(&nsh, "AccMigrateShortcut");
    let launcher_check = migrate
        .find(r#"IsShortcutTarget "${old}" "$INSTDIR\acc-launcher.exe""#)
        .expect("launcher target check");
    let app_check = migrate
        .find(r#"IsShortcutTarget "${old}" "$INSTDIR\${MAINBINARYNAME}.exe""#)
        .expect("main binary target check");
    let gate = migrate.find("${If} $4 = 1").expect("gated on a matching target");
    let rename = migrate.find(r#"Rename "${old}" "${new}""#).expect("rename");
    let delete = migrate.find(r#"Delete "${old}""#).expect("delete duplicate");
    assert!(launcher_check < gate && app_check < gate && gate < rename && gate < delete);
    assert!(migrate.contains(r#"${If} ${FileExists} "${new}""#));
    assert!(migrate.contains(r#"!insertmacro UnpinShortcut "${old}""#));

    // Before the retargeting, which then works on the new names.
    let post_install = macro_body(&nsh, "NSIS_HOOK_POSTINSTALL");
    let retarget = post_install.find("Call AccRetargetShortcuts").unwrap();
    for (old, new) in [
        (r"$SMPROGRAMS\${ACC_OLD_PRODUCTNAME}.lnk", r"$SMPROGRAMS\${PRODUCTNAME}.lnk"),
        (r"$DESKTOP\${ACC_OLD_PRODUCTNAME}.lnk", r"$DESKTOP\${PRODUCTNAME}.lnk"),
    ] {
        let at = post_install
            .find(&format!(r#"!insertmacro AccMigrateShortcut "{old}" "{new}""#))
            .unwrap_or_else(|| panic!("no migration of {old}"));
        assert!(at < retarget, "{old} is migrated after the retargeting");
    }
    assert!(post_install.contains(r#"!if "${PRODUCTNAME}" != "${ACC_OLD_PRODUCTNAME}""#));

    // A full uninstall also removes old-named launcher shortcuts.
    let post_uninstall = macro_body(&nsh, "NSIS_HOOK_POSTUNINSTALL");
    for old in [
        r"$SMPROGRAMS\${ACC_OLD_PRODUCTNAME}.lnk",
        r"$DESKTOP\${ACC_OLD_PRODUCTNAME}.lnk",
    ] {
        assert!(
            post_uninstall.contains(&format!(r#"!insertmacro AccDeleteShortcut "{old}""#)),
            "{old}"
        );
    }
    // No Start menu folder of our own.
    assert!(!nsh.contains("CreateDirectory"));
}
