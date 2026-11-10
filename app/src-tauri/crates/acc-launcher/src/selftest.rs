//! Slice 4f: `acc-launcher --self-test`. Checks what the launcher needs before it can supervise the
//! app or install an update, without the network and without starting the app: the version it was
//! built with, the compiled-in update keys, the compiled-in endpoint lists, a writable data
//! directory, and (Windows) a kill-on-close job object. The previous launcher runs it on a freshly
//! installed copy before keeping it (`swap`).

use std::fs;
use std::io;
use std::path::Path;

use acc_update::config::COMPILED_PUBKEYS;
use acc_update::endpoints::{check_url, CANARY_ENDPOINTS, DEFAULT_ENDPOINTS};
use acc_update::signature::TrustedKeys;
use acc_update::Version;

use crate::paths::{self, APP_VERSION};
use crate::platform;

/// `--self-test` found a broken invariant (`EX_CONFIG`).
pub const EXIT_SELF_TEST_FAILED: i32 = 78;

/// What `--self-test` checks; [`Invariants::compiled`] in the launcher, edited copies in tests.
pub struct Invariants<'a> {
    pub version: &'a str,
    pub pubkeys: &'a [&'a str],
    /// `(channel, compiled-in endpoints)`.
    pub endpoints: &'a [(&'a str, &'a [&'a str])],
    pub data_dir: Option<&'a Path>,
    /// Creates (and drops) a job object like the one the app runs in.
    pub job: &'a dyn Fn() -> io::Result<()>,
}

const COMPILED_ENDPOINTS: &[(&str, &[&str])] =
    &[("stable", DEFAULT_ENDPOINTS), ("canary", CANARY_ENDPOINTS)];

impl<'a> Invariants<'a> {
    /// This build's values.
    pub fn compiled(data_dir: Option<&'a Path>) -> Self {
        Self {
            version: APP_VERSION,
            pubkeys: COMPILED_PUBKEYS,
            endpoints: COMPILED_ENDPOINTS,
            data_dir,
            job: &platform::check_job_object,
        }
    }
}

/// Runs every check. `Ok`: a summary; `Err`: every failed check, `; `-separated.
pub fn check(inv: &Invariants) -> Result<String, String> {
    let mut ok = Vec::new();
    let mut failed = Vec::new();

    match Version::parse(inv.version) {
        Ok(_) => ok.push(format!("version {}", inv.version)),
        Err(e) => failed.push(format!("version {:?}: {e}", inv.version)),
    }
    match TrustedKeys::parse(inv.pubkeys) {
        Ok(_) => ok.push(format!("{} update key(s)", inv.pubkeys.len())),
        Err(e) => failed.push(format!("update keys: {e}")),
    }
    for (channel, urls) in inv.endpoints {
        if urls.is_empty() {
            failed.push(format!("{channel} endpoints: none compiled in"));
        }
        for url in *urls {
            if let Err(e) = check_url(url) {
                failed.push(format!("{channel} endpoint {url:?}: {e}"));
            }
        }
    }
    let endpoint_count: usize = inv.endpoints.iter().map(|(_, urls)| urls.len()).sum();
    ok.push(format!("{endpoint_count} endpoint(s)"));
    match inv.data_dir {
        Some(dir) => match probe_writable(dir) {
            Ok(()) => ok.push(format!("data dir {} writable", dir.display())),
            Err(e) => failed.push(format!("data dir {}: {e}", dir.display())),
        },
        None => failed.push(format!("no data directory (set {})", paths::DATA_DIR_ENV)),
    }
    match (inv.job)() {
        Ok(()) => ok.push("job object ok".to_owned()),
        Err(e) => failed.push(format!("job object: {e}")),
    }

    if failed.is_empty() {
        Ok(ok.join(", "))
    } else {
        Err(failed.join("; "))
    }
}

/// The one line `--self-test` prints.
pub fn result_line(result: &Result<String, String>) -> String {
    match result {
        Ok(summary) => format!("acc-launcher self-test ok: {summary}"),
        Err(failed) => format!("acc-launcher self-test FAILED: {failed}"),
    }
}

/// Creates the directory if need be, then writes and removes a probe file named after this process.
fn probe_writable(dir: &Path) -> io::Result<()> {
    fs::create_dir_all(dir)?;
    let probe = dir.join(format!(".self-test-{}", std::process::id()));
    fs::write(&probe, b"acc-launcher --self-test")?;
    fs::remove_file(&probe)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn this_build_passes() {
        let dir = tempfile::tempdir().unwrap();
        let data = dir.path().join("not-yet-created");
        let result = check(&Invariants::compiled(Some(&data)));
        let summary = result.expect("compiled invariants");
        assert!(
            summary.contains(&format!("version {APP_VERSION}")),
            "{summary}"
        );
        assert!(summary.contains("2 update key(s)"), "{summary}");
        assert!(data.is_dir());
        assert_eq!(fs::read_dir(&data).unwrap().count(), 0, "probe removed");
    }

    #[test]
    fn each_broken_invariant_fails_and_is_named() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("a-file");
        fs::write(&file, b"x").unwrap();
        let under_file = file.join("data");
        let job_error = || Err(io::Error::other("no jobs here"));
        assert!(check(&Invariants::compiled(Some(dir.path()))).is_ok());

        let cases: Vec<(Invariants, &str)> = vec![
            (
                Invariants {
                    version: "not-a-version",
                    ..Invariants::compiled(Some(dir.path()))
                },
                "version",
            ),
            (
                Invariants {
                    pubkeys: &["not a key"],
                    ..Invariants::compiled(Some(dir.path()))
                },
                "update keys",
            ),
            (
                Invariants {
                    endpoints: &[("stable", &[])],
                    ..Invariants::compiled(Some(dir.path()))
                },
                "stable endpoints: none",
            ),
            (
                Invariants {
                    endpoints: &[("canary", &["http://example.invalid/latest.json"])],
                    ..Invariants::compiled(Some(dir.path()))
                },
                "canary endpoint",
            ),
            (Invariants::compiled(None), "no data directory"),
            (Invariants::compiled(Some(&under_file)), "data dir"),
            (
                Invariants {
                    job: &job_error,
                    ..Invariants::compiled(Some(dir.path()))
                },
                "job object: no jobs here",
            ),
        ];
        for (inv, needle) in cases {
            let failed = check(&inv).expect_err(needle);
            assert!(failed.contains(needle), "{failed:?} lacks {needle:?}");
            assert!(result_line(&Err(failed)).starts_with("acc-launcher self-test FAILED: "));
        }
    }
}
