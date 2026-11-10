//! Should this launch run in safe mode?
//!
//! Safe mode skips the services that can hurt a broken install (serial auto-connect, backend
//! services, polling) and shows a static recovery page instead of the React app. Three things turn
//! it on, in this order of precedence:
//!
//! 1. the `--safe-mode` command-line argument (an operator or a support script asked for it),
//! 2. the `ACC_SAFE_MODE` environment variable (same, for a launcher that cannot edit arguments),
//! 3. a crash loop: [`crate::launch_state::LaunchState::should_enter_safe_mode`] for this version.
//!
//! Call [`decide`] **after** `LaunchState::record_start`: that call is what turns a previous launch
//! that never finished into a counted failure.

use serde::{Deserialize, Serialize};
use url::Url;

use crate::launch_state::LaunchState;

/// The command-line switch.
pub const SAFE_MODE_FLAG: &str = "--safe-mode";

/// The environment variable. Truthy values: `1`, `true`, `yes`, `on` (any case).
pub const SAFE_MODE_ENV: &str = "ACC_SAFE_MODE";

/// The static page (in `app/public/`) that safe mode shows instead of the React app.
pub const RECOVERY_PAGE: &str = "recovery.html";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SafeModeReason {
    CliFlag,
    EnvVar,
    CrashLoop,
}

/// Whether `args` (the process arguments, program name included or not) contain `--safe-mode`.
/// Matched exactly, ASCII case-insensitively (Windows users type switches in any case); values
/// like `--safe-mode=0` are not a form this app recognises.
pub fn has_safe_mode_flag<I, S>(args: I) -> bool
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    args.into_iter()
        .any(|arg| arg.as_ref().eq_ignore_ascii_case(SAFE_MODE_FLAG))
}

/// Whether the value of [`SAFE_MODE_ENV`] (`None` when unset) switches safe mode on.
pub fn env_enabled(value: Option<&str>) -> bool {
    value.is_some_and(|v| {
        let v = v.trim();
        ["1", "true", "yes", "on"]
            .iter()
            .any(|truthy| v.eq_ignore_ascii_case(truthy))
    })
}

/// Where safe mode sends a window that is loading `current`: [`RECOVERY_PAGE`] next to it, on the
/// same origin (so it is right in dev, `localhost:1420`, and in the bundle alike). `None` when the
/// window is already there (the redirect cannot loop) or `current` is not a URL a sibling can be
/// resolved against (`about:blank`).
pub fn recovery_target(current: &Url) -> Option<Url> {
    if current.path().rsplit('/').next() == Some(RECOVERY_PAGE) {
        return None;
    }
    current.join(RECOVERY_PAGE).ok()
}

/// Why this launch is in safe mode, or `None` for a normal start.
pub fn decide<I, S>(
    args: I,
    env_value: Option<&str>,
    state: &LaunchState,
    version: &str,
) -> Option<SafeModeReason>
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    if has_safe_mode_flag(args) {
        Some(SafeModeReason::CliFlag)
    } else if env_enabled(env_value) {
        Some(SafeModeReason::EnvVar)
    } else if state.should_enter_safe_mode(version) {
        Some(SafeModeReason::CrashLoop)
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::DateTime;

    fn crashed_twice(version: &str) -> LaunchState {
        let t = DateTime::from_timestamp(1_700_000_000, 0).unwrap();
        let mut s = LaunchState::default();
        s.record_start(version, t);
        s.record_failure();
        s.record_start(version, t);
        s.record_failure();
        s
    }

    const NO_ARGS: [&str; 0] = [];

    #[test]
    fn flag_is_recognised_anywhere_in_the_arguments() {
        assert!(has_safe_mode_flag(["app.exe", "--safe-mode"]));
        assert!(has_safe_mode_flag(["--safe-mode", "--other"]));
        assert!(has_safe_mode_flag(["app.exe", "--x", "--SAFE-MODE"]));
        assert!(!has_safe_mode_flag(NO_ARGS));
        assert!(!has_safe_mode_flag(["app.exe"]));
    }

    #[test]
    fn near_misses_are_not_the_flag() {
        for arg in [
            "--safe",
            "--safemode",
            "safe-mode",
            "-safe-mode",
            "--safe-mode=1",
            "--safe-mode ",
            "--not-safe-mode",
            "",
        ] {
            assert!(!has_safe_mode_flag([arg]), "{arg:?}");
        }
    }

    #[test]
    fn owned_strings_work_as_arguments_too() {
        let args: Vec<String> = vec!["app.exe".into(), "--safe-mode".into()];
        assert!(has_safe_mode_flag(&args));
    }

    #[test]
    fn env_truthiness_table() {
        for on in [
            "1", "true", "TRUE", "True", "yes", "YES", "on", "ON", " 1 ", "\ttrue\n",
        ] {
            assert!(env_enabled(Some(on)), "{on:?}");
        }
        for off in ["", "0", "false", "no", "off", "2", "enabled", "truee", "  "] {
            assert!(!env_enabled(Some(off)), "{off:?}");
        }
        assert!(!env_enabled(None));
    }

    #[test]
    fn normal_start_is_not_safe_mode() {
        assert_eq!(
            decide(["app.exe"], None, &LaunchState::default(), "1.1.20"),
            None
        );
        assert_eq!(
            decide(["app.exe"], Some("0"), &crashed_once(), "1.1.20"),
            None
        );
    }

    fn crashed_once() -> LaunchState {
        let mut s = crashed_twice("1.1.20");
        s.consecutive_failures = 1;
        s
    }

    #[test]
    fn each_trigger_reports_its_own_reason() {
        let clean = LaunchState::default();
        assert_eq!(
            decide(["--safe-mode"], None, &clean, "1.1.20"),
            Some(SafeModeReason::CliFlag)
        );
        assert_eq!(
            decide(NO_ARGS, Some("1"), &clean, "1.1.20"),
            Some(SafeModeReason::EnvVar)
        );
        assert_eq!(
            decide(NO_ARGS, None, &crashed_twice("1.1.20"), "1.1.20"),
            Some(SafeModeReason::CrashLoop)
        );
    }

    #[test]
    fn explicit_requests_outrank_the_crash_loop_in_the_reported_reason() {
        let looping = crashed_twice("1.1.20");
        assert_eq!(
            decide(["--safe-mode"], Some("1"), &looping, "1.1.20"),
            Some(SafeModeReason::CliFlag)
        );
        assert_eq!(
            decide(NO_ARGS, Some("1"), &looping, "1.1.20"),
            Some(SafeModeReason::EnvVar)
        );
    }

    #[test]
    fn a_crash_loop_belongs_to_one_version() {
        let looping = crashed_twice("1.1.20");
        assert_eq!(decide(NO_ARGS, None, &looping, "1.1.21"), None);
    }

    fn target(current: &str) -> Option<String> {
        recovery_target(&Url::parse(current).unwrap()).map(String::from)
    }

    #[test]
    fn the_recovery_page_is_resolved_next_to_whatever_is_loading() {
        for (current, expected) in [
            (
                "http://tauri.localhost/",
                "http://tauri.localhost/recovery.html",
            ),
            (
                "http://tauri.localhost/index.html",
                "http://tauri.localhost/recovery.html",
            ),
            ("tauri://localhost/", "tauri://localhost/recovery.html"),
            (
                "http://localhost:1420/",
                "http://localhost:1420/recovery.html",
            ),
            (
                "http://localhost:1420/#/setup/app",
                "http://localhost:1420/recovery.html",
            ),
            (
                "http://localhost:1420/?x=1#/a",
                "http://localhost:1420/recovery.html",
            ),
            (
                "https://tauri.localhost/sub/page.html",
                "https://tauri.localhost/sub/recovery.html",
            ),
        ] {
            assert_eq!(target(current).as_deref(), Some(expected), "{current}");
        }
    }

    #[test]
    fn already_on_the_recovery_page_means_no_redirect() {
        for current in [
            "http://tauri.localhost/recovery.html",
            "http://localhost:1420/recovery.html?x=1",
            "tauri://localhost/recovery.html#top",
            "http://localhost:1420/sub/recovery.html",
        ] {
            assert_eq!(target(current), None, "{current}");
        }
        // Only the file name counts, not a substring.
        assert!(target("http://localhost:1420/not-recovery.html").is_some());
    }

    #[test]
    fn urls_a_sibling_cannot_be_resolved_against_are_left_alone() {
        for current in ["about:blank", "data:text/html,hi"] {
            assert_eq!(target(current), None, "{current}");
        }
    }

    #[test]
    fn reasons_serialize_as_camel_case_strings() {
        assert_eq!(
            serde_json::to_string(&[
                SafeModeReason::CliFlag,
                SafeModeReason::EnvVar,
                SafeModeReason::CrashLoop
            ])
            .unwrap(),
            r#"["cliFlag","envVar","crashLoop"]"#
        );
    }
}
