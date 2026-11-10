//! Slice 4d: repair an install the app cannot recover from by itself, when the installed version
//! failed in safe mode too ([`needs_recovery`]), or the app executable is missing or will not start
//! (an install cut off half way: the marker is cleared before the installer runs, so 4c never
//! retries it).
//!
//! In order: (1) the `--check-only` check (`check::fetch_and_stage`; in a crash loop the policy
//! prefers a newer fix, else the manifest's `acc.previous`) and install what it staged; (2) the
//! cached installers (`cache::candidates`), each signature verified again, a bad one skipped;
//! (3) give up, and the caller shows the error. Every attempt is counted in `launcher-state.json`
//! before anything runs, so neither a bad cache nor an installer that kills the machine can loop:
//! after [`MAX_RECOVERY_ATTEMPTS`] the launcher stops trying until the app runs healthy again.

use std::io;
use std::path::Path;

use acc_update::endpoints::Fetcher;
use acc_update::fsutil::atomic_write;
use acc_update::handoff::{self, installer_file_name, signature_file_name, UPDATES_DIR};
use acc_update::history::{HistoryEvent, HistoryOutcome};
use acc_update::launch_state::{LaunchState, SAFE_MODE_FAILURES};
use acc_update::signature::TrustedKeys;
use acc_update::status::UpdateError;
use acc_update::Version;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};

use crate::cache::{self, Trigger};
use crate::check::{fetch_and_stage, CheckEnd, CheckOnly};
use crate::install::{
    entry, error_stage, install_pending, install_verified, record, Handoff, InstallContext,
    Installer,
};

/// Under the app's data directory. Only the launcher writes it.
pub const LAUNCHER_STATE_FILE: &str = "launcher-state.json";

/// Recoveries between two healthy runs of the app.
pub const MAX_RECOVERY_ATTEMPTS: u32 = 3;

/// `launcher-state.json`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct LauncherState {
    /// Started since the app last ran healthy; reset by [`reset_attempts`].
    pub recovery_attempts: u32,
    pub last_recovery_at: Option<DateTime<Utc>>,
    /// The installed version the last recovery started from.
    pub last_recovery_from: Option<String>,
    /// Since when `acc-launcher.exe.old` is waiting to be deleted (`swap`): it goes once the app
    /// has started after this and run healthy.
    pub old_launcher_since: Option<DateTime<Utc>>,
}

impl LauncherState {
    /// Missing or unreadable reads as the default, like `launch-state.json`.
    pub fn load(path: &Path) -> Self {
        std::fs::read(path)
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default()
    }

    pub fn save(&self, path: &Path) -> io::Result<()> {
        let json = serde_json::to_vec_pretty(self).map_err(io::Error::other)?;
        atomic_write(path, &json)
    }
}

/// The installed `version` crashed [`SAFE_MODE_FAILURES`] times and then failed in safe mode too.
pub fn needs_recovery(state: &LaunchState, version: &str) -> bool {
    state.version == version && state.consecutive_failures > SAFE_MODE_FAILURES
}

/// After a healthy run: recoveries may start again.
pub fn reset_attempts(data_dir: &Path, log: &mut dyn FnMut(&str)) {
    let path = data_dir.join(LAUNCHER_STATE_FILE);
    let mut state = LauncherState::load(&path);
    if state.recovery_attempts == 0 {
        return;
    }
    state.recovery_attempts = 0;
    if let Err(e) = state.save(&path) {
        log(&format!("warning: cannot save {path:?}: {e}"));
    }
}

/// The two HTTP clients of `--check-only`.
#[derive(Clone, Copy)]
pub struct Fetchers<'a> {
    pub fetcher: &'a dyn Fetcher,
    pub downloader: &'a dyn Fetcher,
}

pub struct Recovery<'a> {
    pub data_dir: &'a Path,
    pub installed: &'a str,
    pub keys: Option<&'a TrustedKeys>,
    pub installer: &'a dyn Installer,
    /// `None`: cache only.
    pub fetchers: Option<Fetchers<'a>>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Recovered {
    /// An installer for this version exited 0.
    Installed(Version),
    /// Nothing worked, or nothing was tried; why, for the error shown to the operator.
    Not(String),
}

/// One recovery attempt. The caller holds the supervisor lock.
pub fn recover(
    r: &Recovery,
    trigger: Trigger,
    now: DateTime<Utc>,
    log: &mut dyn FnMut(&str),
) -> Recovered {
    let (Some(keys), Ok(installed)) = (r.keys, Version::parse(r.installed)) else {
        return Recovered::Not("no trusted update keys or no valid installed version".to_owned());
    };
    let state_path = r.data_dir.join(LAUNCHER_STATE_FILE);
    let mut state = LauncherState::load(&state_path);
    if state.recovery_attempts >= MAX_RECOVERY_ATTEMPTS {
        return Recovered::Not(format!(
            "{MAX_RECOVERY_ATTEMPTS} recovery attempts used since the app last ran healthy"
        ));
    }
    state.recovery_attempts += 1;
    state.last_recovery_at = Some(now);
    state.last_recovery_from = Some(r.installed.to_owned());
    if let Err(e) = state.save(&state_path) {
        // Unbounded without the count: do not run anything.
        return Recovered::Not(format!("cannot save {state_path:?}: {e}"));
    }
    log(&format!(
        "recovery {}/{MAX_RECOVERY_ATTEMPTS} of {} ({trigger:?})",
        state.recovery_attempts, r.installed
    ));
    let ctx = InstallContext {
        data_dir: r.data_dir,
        installed: r.installed,
        keys: Some(keys),
        installer: r.installer,
    };

    if let Some(fetchers) = r.fetchers {
        let check = CheckOnly {
            data_dir: r.data_dir,
            installed: r.installed,
            keys,
            fetcher: fetchers.fetcher,
            downloader: fetchers.downloader,
            installer: r.installer,
        };
        match fetch_and_stage(&check, now, log) {
            Ok(CheckEnd::Staged { .. }) => match install_pending(&ctx, now, log) {
                Handoff::Installed { version } => return Recovered::Installed(version),
                other => log(&format!(
                    "recovery: the downloaded update did not install: {other:?}"
                )),
            },
            Ok(end) => log(&format!("recovery: nothing to download ({end:?})")),
            Err(e) => log(&format!("recovery: update check failed: {}", e.detail)),
        }
    }

    let updates = r.data_dir.join(UPDATES_DIR);
    let candidates = cache::candidates(&cache::scan(&updates), &installed, trigger);
    for version in candidates {
        let installer = installer_file_name(&version);
        let sig = signature_file_name(&version);
        let verified = match handoff::verify_files(&updates, &installer, &sig, &version, keys) {
            Ok(verified) => verified,
            Err(e) => {
                log(&format!("recovery: cached {version} skipped: {e}"));
                let error = UpdateError::new(error_stage(&e), e.to_string());
                let note = "launcher recovery: cached installer refused".to_owned();
                record(
                    &ctx,
                    entry(
                        &ctx,
                        now,
                        HistoryEvent::Install,
                        HistoryOutcome::Error,
                        Some(version.to_string()),
                        Some(error),
                        note,
                    ),
                    log,
                );
                continue;
            }
        };
        match install_verified(&ctx, &verified, None, "launcher recovery", now, log) {
            Handoff::Installed { version } => return Recovered::Installed(version),
            _ => continue,
        }
    }
    Recovered::Not(format!(
        "no update from the server and no usable cached installer in {updates:?}"
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recovery_only_after_safe_mode_failed_too_and_only_for_this_version() {
        let mut state = LaunchState::default();
        let at = DateTime::from_timestamp(1_800_000_000, 0).unwrap();
        for _ in 0..SAFE_MODE_FAILURES {
            state.record_start("1.1.20", at);
            state.record_failure();
        }
        assert!(state.should_enter_safe_mode("1.1.20"));
        assert!(!needs_recovery(&state, "1.1.20"), "safe mode gets its turn");
        state.record_start("1.1.20", at);
        state.record_failure();
        assert!(needs_recovery(&state, "1.1.20"));
        assert!(!needs_recovery(&state, "1.1.19"));
    }

    #[test]
    fn the_attempt_count_survives_a_round_trip_and_resets() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(LAUNCHER_STATE_FILE);
        assert_eq!(LauncherState::load(&path), LauncherState::default());
        let state = LauncherState {
            recovery_attempts: 2,
            last_recovery_at: DateTime::from_timestamp(1_800_000_000, 0),
            last_recovery_from: Some("1.1.20".into()),
            ..LauncherState::default()
        };
        state.save(&path).unwrap();
        assert_eq!(LauncherState::load(&path), state);

        reset_attempts(dir.path(), &mut |_| {});
        let reset = LauncherState::load(&path);
        assert_eq!(reset.recovery_attempts, 0);
        assert_eq!(reset.last_recovery_from.as_deref(), Some("1.1.20"));

        std::fs::write(&path, b"{corrupt").unwrap();
        assert_eq!(LauncherState::load(&path), LauncherState::default());
    }
}
