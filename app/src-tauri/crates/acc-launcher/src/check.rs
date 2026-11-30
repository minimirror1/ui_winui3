//! `acc-launcher --check-only` (slice 4c; Phase 5's scheduled task runs it): check for an update
//! without starting the app, the way the app's own check does (`src/updater.rs`), and stage it.
//!
//! Remembered endpoints, then the channel's compiled-in ones (`endpoints::client_channel`, as in
//! the app: `ACC_UPDATE_CHANNEL`, else `update-endpoints.json` `channel`, else `stable`) ->
//! signed manifest (`fetch_first_ok`) -> `policy::decide` -> `status::interpret`. Anything the policy
//! would install (offered or automatic alike: nobody is at the app to say yes) is downloaded,
//! verified and staged with `handoff::stage`. Then:
//!
//! * an update the policy only offers (not forced): leave it staged; the launcher installs it before
//!   it starts the app next time;
//! * a forced one (`InstallPlan::automatic`: `min_version`, `force`, kill switch, crash-loop fix,
//!   rollback) while a launcher holds the supervisor lock (`lock`), so the app is running: leave it
//!   staged too; that launcher installs it at its next start (or on the app's exit 75);
//! * a forced one while an app instance runs without a launcher (it holds
//!   `handoff::APP_INSTANCE_LOCK_FILE`): staged as well, so the installer does not kill it;
//! * a forced one otherwise: install it now (`install::install_pending`). The app is not started.
//!
//! A version already staged and still verifying is not downloaded again. Whatever is staged for
//! another version than the one the policy now installs (a newer release, or none at all) is
//! withdrawn first (`withdraw_staged`).

use std::fs;
use std::io;
use std::path::Path;
use std::time::Duration;

use acc_update::endpoints::{
    check_url, client_channel, default_endpoints_for, fetch_first_ok, ordered_endpoints,
    ChannelSource, EndpointCache, Fetcher, ENDPOINT_CACHE_FILE,
};
use acc_update::handoff::{
    self, installer_file_name, signature_file_name, MAX_INSTALLER_BYTES, UPDATES_DIR,
};
use acc_update::history::{
    HistoryEntry, HistoryEvent, HistoryOutcome, UpdateHistory, UPDATE_HISTORY_FILE,
};
use acc_update::launch_state::{LaunchState, LAUNCH_STATE_FILE};
use acc_update::policy::{decide, ClientContext, RollbackRequest};
use acc_update::signature::{verify_artifact, TrustedKeys};
use acc_update::status::{interpret, ErrorStage, InstallPlan, UpdateError};
use acc_update::Version;
use chrono::{DateTime, Utc};

use crate::install::{entry, install_pending, record, Handoff, InstallContext, Installer};
use crate::{cache, lock};

/// Per manifest request, as in the app.
pub const FETCH_TIMEOUT: Duration = Duration::from_secs(20);

/// For the whole installer download, as in the app.
pub const DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(30 * 60);

/// `<data_dir>/backend-settings.json`, whose `backendPcId` is the rollout bucket's input.
pub const BACKEND_SETTINGS_FILE: &str = "backend-settings.json";

pub struct CheckOnly<'a> {
    pub data_dir: &'a Path,
    pub installed: &'a str,
    pub keys: &'a TrustedKeys,
    /// For manifests and signatures.
    pub fetcher: &'a dyn Fetcher,
    /// For the installer: a larger body cap ([`MAX_INSTALLER_BYTES`]) and a longer timeout.
    pub downloader: &'a dyn Fetcher,
    pub installer: &'a dyn Installer,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CheckEnd {
    /// Up to date, not in the rollout, ...: the policy's decision, for the log.
    NothingToInstall(String),
    /// Staged, to be installed by the launcher at the app's next start. `forced` is the policy's
    /// `InstallPlan::automatic`.
    Staged { version: Version, forced: bool },
    /// Staged and installed (or refused, or failed) right away.
    Ran(Handoff),
}

/// Tauri's `{os}-{arch}` target for this build, as `tauri_plugin_updater::target()` names it.
pub fn platform_key() -> Option<String> {
    let os = match std::env::consts::OS {
        "windows" => "windows",
        "linux" => "linux",
        "macos" => "darwin",
        _ => return None,
    };
    let arch = match std::env::consts::ARCH {
        "x86_64" => "x86_64",
        "x86" => "i686",
        "aarch64" => "aarch64",
        "arm" => "armv7",
        _ => return None,
    };
    Some(format!("{os}-{arch}"))
}

/// The launcher only ships in the NSIS bundle.
const INSTALLER_KIND: Option<&str> = if cfg!(windows) { Some("nsis") } else { None };

/// The rollout bucket's input, read like the app reads it (empty when absent). Nothing else of that
/// file is read or logged.
fn pc_id(data_dir: &Path) -> String {
    fs::read(data_dir.join(BACKEND_SETTINGS_FILE))
        .ok()
        .and_then(|bytes| serde_json::from_slice::<serde_json::Value>(&bytes).ok())
        .and_then(|settings| settings["backendPcId"].as_str().map(str::to_owned))
        .unwrap_or_default()
}

/// One check. `Err` is a failed check (no manifest, a download that failed or did not verify);
/// it is in `update-history.json` too.
pub fn check_only(
    c: &CheckOnly,
    now: DateTime<Utc>,
    log: &mut dyn FnMut(&str),
) -> Result<CheckEnd, UpdateError> {
    let (version, forced) = match fetch_and_stage(c, now, log)? {
        CheckEnd::Staged { version, forced } => (version, forced),
        end => return Ok(end),
    };
    if !forced {
        log("not a forced update; staged for the next app start");
        return Ok(CheckEnd::Staged { version, forced });
    }
    let ctx = InstallContext {
        data_dir: c.data_dir,
        installed: c.installed,
        keys: Some(c.keys),
        installer: c.installer,
    };
    match lock::try_acquire(c.data_dir) {
        Ok(Some(_lock)) => {
            // No launcher install can be running one of the copies while the lock is held.
            cache::sweep_exec_copies(c.data_dir, log);
            // An app started without a launcher holds no supervisor lock; the installer would
            // kill it.
            if handoff::app_instance_running(c.data_dir) {
                log("an app instance is running without a launcher; staged, not installing now");
                Ok(CheckEnd::Staged { version, forced })
            } else {
                Ok(CheckEnd::Ran(install_pending(&ctx, now, log)))
            }
        }
        Ok(None) => {
            log("the app is running under a launcher; it installs the update at its next start");
            Ok(CheckEnd::Staged { version, forced })
        }
        Err(e) => {
            log(&format!(
                "cannot take the supervisor lock ({e}); not installing now"
            ));
            Ok(CheckEnd::Staged { version, forced })
        }
    }
}

/// The check and the download of [`check_only`] without the install: [`CheckEnd::NothingToInstall`]
/// or [`CheckEnd::Staged`]. Slice 4d's recovery runs it while holding the supervisor lock and
/// installs what it staged itself.
pub fn fetch_and_stage(
    c: &CheckOnly,
    now: DateTime<Utc>,
    log: &mut dyn FnMut(&str),
) -> Result<CheckEnd, UpdateError> {
    let ctx = InstallContext {
        data_dir: c.data_dir,
        installed: c.installed,
        keys: Some(c.keys),
        installer: c.installer,
    };
    let fail = |error, event, to_version, log: &mut dyn FnMut(&str)| {
        failed(&ctx, now, error, event, to_version, log)
    };

    let installed = Version::parse(c.installed).map_err(|e| {
        let error = UpdateError::new(ErrorStage::Config, format!("installed version: {e}"));
        fail(error, HistoryEvent::Check, None, log)
    })?;
    let Some(platform_key) = platform_key() else {
        let error = UpdateError::new(ErrorStage::Config, "platform not supported by the updater");
        return Err(fail(error, HistoryEvent::Check, None, log));
    };

    let history_path = c.data_dir.join(UPDATE_HISTORY_FILE);
    let cache_path = c.data_dir.join(ENDPOINT_CACHE_FILE);
    let mut cache = EndpointCache::load(&cache_path);
    let channel = client_channel(&cache);
    for note in &channel.ignored {
        log(&format!("warning: {note}"));
    }
    if channel.source != ChannelSource::Default {
        log(&format!(
            "channel {} (from {:?})",
            channel.channel, channel.source
        ));
    }
    let endpoints = ordered_endpoints(
        &cache.endpoints,
        default_endpoints_for(channel.channel),
        &[],
    );
    let last_accepted = UpdateHistory::load(&history_path).last_accepted_pub_date;
    let fetched =
        fetch_first_ok(c.fetcher, &endpoints, c.keys, last_accepted).map_err(|failure| {
            fail(
                UpdateError::from_failure(&failure),
                HistoryEvent::Check,
                None,
                log,
            )
        })?;

    // Verified and fresh: remember its clock and mirror list, as the app does.
    let manifest = &fetched.signed.manifest;
    if let Some(acc) = &manifest.acc {
        if cache.remember(&acc.endpoints) {
            if let Err(e) = cache.save(&cache_path) {
                log(&format!("warning: cannot save {cache_path:?}: {e}"));
            }
        }
    }
    let crash_loop =
        LaunchState::load(&c.data_dir.join(LAUNCH_STATE_FILE)).should_enter_safe_mode(c.installed);
    let client = ClientContext {
        channel: channel.channel.to_owned(),
        pc_id: pc_id(c.data_dir),
        platform_key,
        installer: INSTALLER_KIND.map(str::to_owned),
        rollback: if crash_loop {
            RollbackRequest::CrashLoop
        } else {
            RollbackRequest::None
        },
        last_accepted_pub_date: Some(manifest.pub_date).max(last_accepted),
    };
    let decision = decide(&installed, manifest, &client);
    let interpretation = interpret(&decision, manifest, &installed);
    log(&format!(
        "check-only via {}: {decision:?}",
        fetched.endpoint
    ));

    // Re-read and save in one go: the app may have written the file since the load above.
    let saved = UpdateHistory::edit(&history_path, |history| {
        history.note_accepted(manifest.pub_date);
        history.last_check_at = Some(now);
        match interpretation.required {
            Some(true) => history.set_required_version(Some(&manifest.version)),
            Some(false) => history.set_required_version(None),
            None => {}
        }
        history.push(HistoryEntry {
            at: now,
            event: HistoryEvent::Check,
            outcome: if interpretation.error.is_some() {
                HistoryOutcome::Error
            } else {
                HistoryOutcome::Ok
            },
            from_version: c.installed.to_owned(),
            to_version: interpretation.available.as_ref().map(|a| a.version.clone()),
            error: interpretation.error.clone(),
            note: Some(format!("launcher --check-only via {}", fetched.endpoint)),
        });
    });
    if let Err(e) = saved {
        log(&format!("warning: cannot save {history_path:?}: {e}"));
    }

    let updates = c.data_dir.join(UPDATES_DIR);
    let keep = interpretation
        .install
        .as_ref()
        .map(|plan| &plan.target.version);
    withdraw_staged(&updates, keep, &installed, log);
    let Some(plan) = interpretation.install else {
        return Ok(CheckEnd::NothingToInstall(format!("{decision:?}")));
    };
    let to_version = Some(plan.target.version.to_string());
    if already_staged(&updates, &plan, c.keys, &installed) {
        log(&format!("{} is already staged", plan.target.version));
    } else {
        let bytes = download(c, &plan)
            .map_err(|error| fail(error, HistoryEvent::Download, to_version.clone(), log))?;
        handoff::stage(
            &updates,
            &plan.target.version,
            &bytes,
            &plan.target.signature,
            plan.rollback,
            now,
        )
        .map_err(|e| {
            let error = UpdateError::new(ErrorStage::Download, e.to_string());
            fail(error, HistoryEvent::Download, to_version.clone(), log)
        })?;
        let note = format!("launcher --check-only: {} bytes staged", bytes.len());
        log(&note);
        record(
            &ctx,
            entry(
                &ctx,
                now,
                HistoryEvent::Download,
                HistoryOutcome::Ok,
                to_version,
                None,
                note,
            ),
            log,
        );
    }

    Ok(CheckEnd::Staged {
        version: plan.target.version,
        forced: plan.automatic,
    })
}

/// Logs and records a failed step; returns its error.
fn failed(
    ctx: &InstallContext,
    now: DateTime<Utc>,
    error: UpdateError,
    event: HistoryEvent,
    to_version: Option<String>,
    log: &mut dyn FnMut(&str),
) -> UpdateError {
    log(&format!("check-only: {event:?} failed: {}", error.detail));
    let note = "launcher --check-only".to_owned();
    let failure = entry(
        ctx,
        now,
        event,
        HistoryOutcome::Error,
        to_version,
        Some(error.clone()),
        note,
    );
    record(ctx, failure, log);
    error
}

/// The latest verified manifest decides what stays staged: a marker for any version but `keep`
/// (`None`: the policy installs nothing now, e.g. the release was pulled or the rollout narrowed)
/// is removed, so the next launcher start does not install it. Its files go too when its version
/// is above `installed`: never installed, so not one of the installers `cache` keeps for a
/// rollback, where it would otherwise pass for "previous" once a newer version is installed. A
/// marker that does not parse is left for `install_pending` to refuse and record.
fn withdraw_staged(
    updates: &Path,
    keep: Option<&Version>,
    installed: &Version,
    log: &mut dyn FnMut(&str),
) {
    let Ok(Some(marker)) = handoff::load(updates) else {
        return;
    };
    let staged = Version::parse(&marker.version).ok();
    if let (Some(staged), Some(keep)) = (&staged, keep) {
        if staged.cmp_precedence(keep).is_eq() {
            return;
        }
    }
    if let Err(e) = handoff::clear(updates) {
        log(&format!(
            "warning: cannot remove the pending-update marker: {e}"
        ));
        return;
    }
    match keep {
        Some(keep) => log(&format!("staged {} superseded by {keep}", marker.version)),
        None => log(&format!(
            "staged {} withdrawn by the policy",
            marker.version
        )),
    }
    let Some(staged) = staged.filter(|s| s.cmp_precedence(installed).is_gt()) else {
        return;
    };
    for name in [installer_file_name(&staged), signature_file_name(&staged)] {
        match fs::remove_file(updates.join(&name)) {
            Err(e) if e.kind() != io::ErrorKind::NotFound => {
                log(&format!("warning: cannot remove {name}: {e}"));
            }
            _ => {}
        }
    }
}

/// A marker for this very version whose files still verify: the download is not repeated.
fn already_staged(
    updates: &Path,
    plan: &InstallPlan,
    keys: &TrustedKeys,
    installed: &Version,
) -> bool {
    handoff::load(updates)
        .ok()
        .flatten()
        .and_then(|marker| handoff::verify(updates, &marker, keys, installed).ok())
        .is_some_and(|verified| verified.version == plan.target.version)
}

/// The installer bytes, verified against the manifest's signature before anything is written.
fn download(c: &CheckOnly, plan: &InstallPlan) -> Result<Vec<u8>, UpdateError> {
    let url = &plan.target.url;
    let error = |stage, detail: String| UpdateError::new(stage, detail).with_endpoint(url.clone());
    check_url(url).map_err(|e| error(ErrorStage::Download, e.to_string()))?;
    let bytes = c
        .downloader
        .fetch(url)
        .map_err(|e| error(ErrorStage::Download, e.to_string()))?;
    if bytes.len() as u64 > MAX_INSTALLER_BYTES {
        let detail = format!(
            "installer is {} bytes, limit is {MAX_INSTALLER_BYTES}",
            bytes.len()
        );
        return Err(error(ErrorStage::Download, detail));
    }
    verify_artifact(
        &bytes,
        &plan.target.signature,
        c.keys,
        &plan.target.version,
        false,
    )
    .map_err(|e| error(ErrorStage::Signature, e.to_string()))?;
    Ok(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn platform_key_matches_the_plugins_naming() {
        let key = platform_key().unwrap();
        #[cfg(all(windows, target_arch = "x86_64"))]
        assert_eq!(key, "windows-x86_64");
        #[cfg(all(target_os = "linux", target_arch = "x86_64"))]
        assert_eq!(key, "linux-x86_64");
        assert!(key.contains('-'));
    }

    #[test]
    fn pc_id_is_read_from_backend_settings_or_empty() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(pc_id(dir.path()), "");
        fs::write(
            dir.path().join(BACKEND_SETTINGS_FILE),
            r#"{"backendPcId":"pc-7","backendBearerToken":"x"}"#,
        )
        .unwrap();
        assert_eq!(pc_id(dir.path()), "pc-7");
        fs::write(dir.path().join(BACKEND_SETTINGS_FILE), b"{corrupt").unwrap();
        assert_eq!(pc_id(dir.path()), "");
    }
}
