//! Which arguments are the launcher's and which go to the app.

use std::ffi::OsString;

/// Arguments starting with this belong to the launcher and are not passed to the app.
pub const LAUNCHER_FLAG_PREFIX: &str = "--launcher-";

/// Check for an update and stage (or install) it without starting the app (`check.rs`). The
/// launcher's too, and spelled without the prefix because Phase 5's scheduled task runs
/// `acc-launcher.exe --check-only`.
pub const CHECK_ONLY_FLAG: &str = "--check-only";

/// Check the launcher's own invariants and exit (`selftest.rs`). Run by the previous launcher on a
/// freshly installed copy (`swap.rs`), so it keeps this spelling across versions.
pub const SELF_TEST_FLAG: &str = "--self-test";

/// Print `acc-launcher <version>` and exit.
pub const VERSION_FLAG: &str = "--version";

/// The unprefixed flags that belong to the launcher.
const UNPREFIXED_FLAGS: &[&str] = &[CHECK_ONLY_FLAG, SELF_TEST_FLAG, VERSION_FLAG];

/// Splits the launcher's arguments (program name already skipped) into launcher flags and the
/// app's arguments, each in their original order. Non-UTF-8 arguments always go to the app.
pub fn partition<I>(args: I) -> (Vec<String>, Vec<OsString>)
where
    I: IntoIterator<Item = OsString>,
{
    let mut launcher = Vec::new();
    let mut app = Vec::new();
    for arg in args {
        match arg.to_str() {
            Some(flag)
                if flag.starts_with(LAUNCHER_FLAG_PREFIX) || UNPREFIXED_FLAGS.contains(&flag) =>
            {
                launcher.push(flag.to_owned())
            }
            _ => app.push(arg),
        }
    }
    (launcher, app)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn os(args: &[&str]) -> Vec<OsString> {
        args.iter().map(OsString::from).collect()
    }

    #[test]
    fn launcher_flags_are_split_off_in_order() {
        let (launcher, app) = partition(os(&[
            "--safe-mode",
            "--launcher-log",
            "two words",
            "--launcher-x=1",
            "--launcher",
            "-launcher-y",
            "--check-only",
            "--check-only=1",
            "--self-test",
            "--version",
            "-version",
        ]));
        assert_eq!(
            launcher,
            [
                "--launcher-log",
                "--launcher-x=1",
                "--check-only",
                "--self-test",
                "--version"
            ]
        );
        assert_eq!(
            app,
            os(&[
                "--safe-mode",
                "two words",
                "--launcher",
                "-launcher-y",
                "--check-only=1",
                "-version"
            ])
        );
    }

    #[test]
    fn no_arguments_pass_nothing() {
        let (launcher, app) = partition(Vec::new());
        assert!(launcher.is_empty() && app.is_empty());
    }

    #[cfg(unix)]
    #[test]
    fn non_utf8_arguments_go_to_the_app() {
        use std::os::unix::ffi::OsStringExt;
        let raw = OsString::from_vec(b"--launcher-\xff".to_vec());
        let (launcher, app) = partition(vec![raw.clone()]);
        assert!(launcher.is_empty());
        assert_eq!(app, [raw]);
    }
}
