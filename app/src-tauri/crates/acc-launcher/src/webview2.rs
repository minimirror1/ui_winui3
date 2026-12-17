//! Slice 4e: make sure the WebView2 runtime is there before the app starts. Without it the app
//! dies in Tauri's runtime check, which is not an app bug: it must not count as a failed launch,
//! and recovery cannot fix it (the NSIS `/P /UPDATE` reinstall skips the WebView2 step).
//!
//! Order: `ACC_LAUNCHER_SKIP_WEBVIEW2=1` skips everything; else probe the EdgeUpdate `pv` value
//! (in the three EdgeUpdate locations); if absent run the Evergreen bootstrapper next to the
//! launcher with `/silent /install`, wait, probe again; if still absent tell the operator where to
//! get it and do not start the app.

use std::io;
use std::path::Path;
use std::process::Command;

use crate::paths::PRODUCT_NAME;

/// Set to `1` to skip the check (tests, manual runs).
pub const SKIP_ENV: &str = "ACC_LAUNCHER_SKIP_WEBVIEW2";

/// The Evergreen bootstrapper's file name as Microsoft serves it, and the name Tauri's NSIS template
/// (tauri-cli 2.12) gives it. `embedBootstrapper` only extracts it to `$TEMP` for the WebView2
/// section, which `/UPDATE` skips; the 5b `NSIS_HOOK_POSTINSTALL` copies the same embedded file
/// (`${WEBVIEW2BOOTSTRAPPERPATH}`) next to `acc-launcher.exe`, where this lookup expects it.
pub const BOOTSTRAPPER_NAME: &str = "MicrosoftEdgeWebview2Setup.exe";

/// The bootstrapper's documented silent per-user/per-machine install switches.
pub const BOOTSTRAPPER_ARGS: &[&str] = &["/silent", "/install"];

/// Microsoft's Evergreen bootstrapper download.
pub const DOWNLOAD_URL: &str = "https://go.microsoft.com/fwlink/p/?LinkId=2124703";

/// The WebView2 Evergreen runtime's EdgeUpdate client.
pub const CLIENT_GUID: &str = "{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}";

/// The registry value holding the installed version.
pub const PV_VALUE: &str = "pv";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Hive {
    LocalMachine,
    CurrentUser,
}

/// Where the `pv` value can be, in probe order: per-machine (32-bit view, then native), then
/// per-user (what a non-elevated bootstrapper installs).
pub fn pv_locations() -> [(Hive, String); 3] {
    let key = |prefix: &str| format!(r"{prefix}\Microsoft\EdgeUpdate\Clients\{CLIENT_GUID}");
    [
        (Hive::LocalMachine, key(r"SOFTWARE\WOW6432Node")),
        (Hive::LocalMachine, key("SOFTWARE")),
        (Hive::CurrentUser, key("Software")),
    ]
}

/// The version in a raw `pv` value, or `None` when it means "not installed" (empty or
/// `0.0.0.0`). Surrounding whitespace and the registry string's NUL are ignored.
pub fn parse_pv(raw: &str) -> Option<&str> {
    let pv = raw.trim_matches(|c: char| c == '\0' || c.is_whitespace());
    (!pv.is_empty() && pv != "0.0.0.0").then_some(pv)
}

/// The first installed version found at [`pv_locations`]; `read` returns a raw `pv` value.
pub fn installed_version(read: impl Fn(Hive, &str) -> Option<String>) -> Option<String> {
    pv_locations().iter().find_map(|(hive, key)| {
        read(*hive, key)
            .as_deref()
            .and_then(parse_pv)
            .map(str::to_owned)
    })
}

/// Reports the installed WebView2 runtime version, `None` when absent.
pub trait WebViewProbe {
    fn version(&self) -> Option<String>;
}

/// The real one: the registry on Windows. Elsewhere there is no WebView2 to need.
pub struct SystemProbe;

impl WebViewProbe for SystemProbe {
    #[cfg(windows)]
    fn version(&self) -> Option<String> {
        installed_version(|hive, key| crate::platform::read_reg_sz(hive, key, PV_VALUE))
    }

    #[cfg(not(windows))]
    fn version(&self) -> Option<String> {
        Some("not needed off Windows".to_owned())
    }
}

/// Runs the bootstrapper and waits for it.
pub trait Bootstrapper {
    /// The bootstrapper's exit code (`-1` when it has none).
    fn run(&self, exe: &Path) -> io::Result<i32>;
}

/// The real one: [`BOOTSTRAPPER_ARGS`]. Like the NSIS installer it is the launcher's own child,
/// outside the app's job object, and the launcher waits for it.
pub struct SilentBootstrapper;

impl SilentBootstrapper {
    pub fn command(exe: &Path) -> Command {
        let mut command = Command::new(exe);
        command.args(BOOTSTRAPPER_ARGS);
        command
    }
}

impl Bootstrapper for SilentBootstrapper {
    fn run(&self, exe: &Path) -> io::Result<i32> {
        Ok(Self::command(exe).status()?.code().unwrap_or(-1))
    }
}

pub struct Gate<'a> {
    /// [`SKIP_ENV`] as the launcher sees it.
    pub skip_env: Option<&'a str>,
    pub probe: &'a dyn WebViewProbe,
    /// [`BOOTSTRAPPER_NAME`] next to the launcher; may not exist.
    pub bootstrapper: &'a Path,
    pub runner: &'a dyn Bootstrapper,
    /// Shows the operator the missing-runtime message (a message box on Windows).
    pub alert: &'a dyn Fn(&str),
    /// Named in the message when there is one.
    pub log_file: Option<&'a Path>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Ready {
    Skipped,
    Present(String),
    /// Absent at first; the bootstrapper installed this version.
    Installed(String),
}

/// Passes when the runtime is there or the bootstrapper installed it. Otherwise it has already
/// alerted the operator, and returns why.
pub fn ensure(gate: &Gate, log: &mut dyn FnMut(&str)) -> Result<Ready, String> {
    if gate.skip_env == Some("1") {
        log(&format!("{SKIP_ENV}=1: not checking for WebView2"));
        return Ok(Ready::Skipped);
    }
    if let Some(version) = gate.probe.version() {
        log(&format!("WebView2 runtime {version}"));
        return Ok(Ready::Present(version));
    }
    let exe = gate.bootstrapper;
    let why = if !exe.is_file() {
        format!("no bootstrapper at {}", exe.display())
    } else {
        log(&format!(
            "WebView2 runtime not found; running {} {}",
            exe.display(),
            BOOTSTRAPPER_ARGS.join(" ")
        ));
        match gate.runner.run(exe) {
            Ok(code) => {
                log(&format!("WebView2 bootstrapper exited with code {code}"));
                if let Some(version) = gate.probe.version() {
                    log(&format!("WebView2 runtime {version} installed"));
                    return Ok(Ready::Installed(version));
                }
                format!("still missing after the bootstrapper (exit code {code})")
            }
            Err(e) => format!("could not run {}: {e}", exe.display()),
        }
    };
    log(&format!(
        "error: WebView2 runtime missing ({why}); not starting the app"
    ));
    (gate.alert)(&missing_message(&why, gate.log_file));
    Err(why)
}

/// The operator's message: Korean and English, the download URL, the reason, the log.
pub fn missing_message(why: &str, log_file: Option<&Path>) -> String {
    let mut text = format!(
        "Microsoft Edge WebView2 런타임이 없어 {PRODUCT_NAME} 을(를) 시작할 수 없습니다.\n\
         아래 주소에서 WebView2 런타임을 설치한 뒤 다시 실행하십시오.\n\n\
         The Microsoft Edge WebView2 Runtime is missing, so {PRODUCT_NAME} cannot start.\n\
         Install it from this address, then start the app again.\n\n\
         {DOWNLOAD_URL}\n\n({why})"
    );
    if let Some(log) = log_file {
        text.push_str(&format!("\nLog: {}", log.display()));
    }
    text
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    #[test]
    fn pv_empty_or_all_zero_means_absent() {
        for raw in ["", " ", "\0", "0.0.0.0", "0.0.0.0\0", " 0.0.0.0 "] {
            assert_eq!(parse_pv(raw), None, "{raw:?}");
        }
        assert_eq!(parse_pv("131.0.2903.112"), Some("131.0.2903.112"));
        assert_eq!(parse_pv(" 131.0.2903.112\0"), Some("131.0.2903.112"));
        // Only the exact "not installed" marker is absent.
        assert_eq!(parse_pv("0.0.0.1"), Some("0.0.0.1"));
    }

    #[test]
    fn probes_machine_32_bit_then_machine_then_user_and_skips_absent_values() {
        let keys = pv_locations();
        assert_eq!(
            keys[0],
            (
                Hive::LocalMachine,
                r"SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
                    .to_owned()
            )
        );
        assert_eq!(
            keys[1].1,
            r"SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
        );
        assert_eq!(
            keys[2],
            (
                Hive::CurrentUser,
                r"Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
                    .to_owned()
            )
        );

        let read = |values: [Option<&'static str>; 3]| {
            let asked = RefCell::new(Vec::new());
            let found = installed_version(|hive, key| {
                let i = keys.iter().position(|k| k.0 == hive && k.1 == key).unwrap();
                asked.borrow_mut().push(i);
                values[i].map(str::to_owned)
            });
            (found, asked.into_inner())
        };
        assert_eq!(
            read([Some("1.2.3.4"), Some("9.9.9.9"), None]),
            (Some("1.2.3.4".into()), vec![0])
        );
        assert_eq!(
            read([Some("0.0.0.0"), None, Some("5.6.7.8")]),
            (Some("5.6.7.8".into()), vec![0, 1, 2])
        );
        assert_eq!(
            read([Some(""), Some("0.0.0.0"), None]),
            (None, vec![0, 1, 2])
        );
    }

    #[test]
    fn message_is_korean_and_english_with_url_reason_and_log() {
        let text = missing_message("no bootstrapper at X", Some(Path::new("L/launcher.log")));
        assert!(text.contains("런타임이 없어"), "{text}");
        assert!(text.contains("WebView2 Runtime is missing"), "{text}");
        assert!(text.contains(DOWNLOAD_URL), "{text}");
        assert!(text.contains("(no bootstrapper at X)"), "{text}");
        assert!(text.ends_with(&format!("Log: {}", Path::new("L/launcher.log").display())));
        assert!(!missing_message("x", None).contains("Log:"));
    }

    #[test]
    fn bootstrapper_runs_silent_install() {
        let command =
            SilentBootstrapper::command(Path::new("dir").join(BOOTSTRAPPER_NAME).as_path());
        assert_eq!(
            command.get_program(),
            Path::new("dir").join(BOOTSTRAPPER_NAME)
        );
        let args: Vec<_> = command.get_args().collect();
        assert_eq!(args, ["/silent", "/install"]);
    }
}
