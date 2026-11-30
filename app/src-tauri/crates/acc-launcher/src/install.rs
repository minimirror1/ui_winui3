//! Slice 4c: install what was staged in `<data_dir>/updates/` (`acc_update::handoff`), either on the
//! app's exit code 75, at the launcher's start (staged by `--check-only` while the app ran), or by
//! `--check-only` itself when no launcher is supervising the app.
//!
//! Order: read the marker, verify it again (names inside `updates/`, signature from a trusted key,
//! newer version unless a rollback), clear it, snapshot the data directory unless the app just did,
//! run the installer and wait, record each step in `update-history.json`. A marker that fails any
//! check is cleared without running anything. It is cleared *before* the installer runs, so an
//! installer that dies (or kills the machine) is never retried in a loop; recovering from that is
//! slice 4d's (`recovery`). A successful install prunes the installer cache (`cache`).

use std::fs;
use std::io;
use std::path::Path;
use std::process::Command;

use acc_update::handoff::{self, HandoffError, VerifiedHandoff, UPDATES_DIR};
use acc_update::history::{
    HistoryEntry, HistoryEvent, HistoryOutcome, UpdateHistory, UPDATE_HISTORY_FILE,
};
use acc_update::signature::TrustedKeys;
use acc_update::snapshot::{
    snapshot_dir_name, take_snapshot, SnapshotManifest, BACKUPS_DIR, SNAPSHOT_MANIFEST,
};
use acc_update::status::{ErrorStage, UpdateError};
use acc_update::Version;
use chrono::{DateTime, TimeDelta, Utc};

use crate::cache;

/// What `tauri-plugin-updater` 2.13.1 passes an NSIS installer for `installMode: "passive"`
/// (`tauri.conf.json`): `/P` (progress bar only, no questions) and `/UPDATE`. Not its `/R`
/// (restart the app when done): the launcher restarts the app itself, under supervision.
pub const NSIS_ARGS: &[&str] = &["/P", "/UPDATE"];

/// A snapshot of the installed version taken at most this long before the marker was written is
/// the app's own pre-install snapshot; the launcher does not take another.
pub const SNAPSHOT_REUSE: TimeDelta = TimeDelta::hours(1);

/// Runs an installer and waits for it to finish.
pub trait Installer {
    /// The installer's exit code (`-1` when it has none).
    fn run(&self, installer: &Path) -> io::Result<i32>;

    /// Called after an installer exited 0 and the install was recorded: the launcher's guarded
    /// self-swap (`swap::GuardedInstaller`) hooks in here.
    fn after_install(&self, _now: DateTime<Utc>, _log: &mut dyn FnMut(&str)) {}
}

/// The real one: the Tauri NSIS installer with [`NSIS_ARGS`]. It is started outside the app's job
/// object (the launcher's own child, which the launcher waits for), so `KILL_ON_JOB_CLOSE` never
/// cuts it off. The per-user (`currentUser`) installer needs no elevation.
pub struct NsisInstaller;

impl NsisInstaller {
    pub fn command(installer: &Path) -> Command {
        let mut command = Command::new(installer);
        command.args(NSIS_ARGS);
        command
    }
}

impl Installer for NsisInstaller {
    fn run(&self, installer: &Path) -> io::Result<i32> {
        Ok(Self::command(installer).status()?.code().unwrap_or(-1))
    }
}

/// What to install with.
pub struct InstallContext<'a> {
    pub data_dir: &'a Path,
    /// The installed app's version.
    pub installed: &'a str,
    /// `None` when the compiled-in keys did not parse: nothing is ever installed then.
    pub keys: Option<&'a TrustedKeys>,
    pub installer: &'a dyn Installer,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Handoff {
    /// No marker: nothing was staged.
    Nothing,
    /// The installer ran and exited 0.
    Installed { version: Version },
    /// Not run: the marker or the files it names did not pass the checks.
    Refused(String),
    /// Could not be started, or exited non-zero.
    Failed(String),
}

/// Installs the staged update, if there is one. Never panics; every outcome but [`Handoff::Nothing`]
/// leaves an entry in `update-history.json` and no marker.
pub fn install_pending(
    ctx: &InstallContext,
    now: DateTime<Utc>,
    log: &mut dyn FnMut(&str),
) -> Handoff {
    let updates = ctx.data_dir.join(UPDATES_DIR);
    let marker = match handoff::load(&updates) {
        Ok(None) => return Handoff::Nothing,
        Ok(Some(marker)) => marker,
        Err(e) => return refuse(ctx, None, ErrorStage::Install, e.to_string(), now, log),
    };
    let to_version = Some(marker.version.clone());
    let checked = match (Version::parse(ctx.installed), ctx.keys) {
        (Err(e), _) => Err((ErrorStage::Config, format!("installed version: {e}"))),
        (_, None) => Err((ErrorStage::Config, "no trusted keys".to_owned())),
        (Ok(installed), Some(keys)) => handoff::verify(&updates, &marker, keys, &installed)
            .map_err(|e| (error_stage(&e), e.to_string())),
    };
    let verified = match checked {
        Ok(verified) => verified,
        Err((stage, detail)) => return refuse(ctx, to_version, stage, detail, now, log),
    };
    clear(&updates, log);
    install_verified(
        ctx,
        &verified,
        Some(marker.written_at),
        "launcher",
        now,
        log,
    )
}

/// Snapshots the data directory (unless the app took one no earlier than [`SNAPSHOT_REUSE`]
/// before `app_snapshot_since`), runs the verified installer, records both steps under `source`,
/// and prunes the installer cache (`cache::prune`) when the installer exited 0.
pub(crate) fn install_verified(
    ctx: &InstallContext,
    verified: &VerifiedHandoff,
    app_snapshot_since: Option<DateTime<Utc>>,
    source: &str,
    now: DateTime<Utc>,
    log: &mut dyn FnMut(&str),
) -> Handoff {
    let to_version = Some(verified.version.to_string());
    log(&format!(
        "installing {} from {:?} (signed by {})",
        verified.version, verified.installer, verified.key_id
    ));

    if app_snapshot_since.is_some_and(|since| fresh_snapshot(ctx.data_dir, ctx.installed, since)) {
        log("data snapshot already taken by the app");
    } else {
        let (outcome, note) = match take_snapshot(ctx.data_dir, ctx.installed, now) {
            Ok(report) => (
                HistoryOutcome::Ok,
                format!(
                    "{source}: {} item(s) copied, {} older snapshot(s) pruned",
                    report.copied.len(),
                    report.pruned.len()
                ),
            ),
            // Like the app: a missing backup is better than a missing fix.
            Err(e) => (
                HistoryOutcome::Warning,
                format!("{source}: snapshot failed, installing anyway: {e}"),
            ),
        };
        log(&note);
        record(
            ctx,
            entry(ctx, now, HistoryEvent::Snapshot, outcome, None, None, note),
            log,
        );
    }

    // Never `verified.installer`: that cached file may have been replaced since it was verified
    // (audit I9). The private copy is removed when this closure returns, before the cache prune.
    let updates = ctx.data_dir.join(UPDATES_DIR);
    let ran = verified
        .exec_copy(&updates)
        .map_err(|e| io::Error::new(e.kind(), format!("private installer copy: {e}")))
        .and_then(|copy| ctx.installer.run(copy.path()));
    let (result, outcome, error, note) = match ran {
        Ok(0) => (
            Handoff::Installed {
                version: verified.version.clone(),
            },
            HistoryOutcome::Ok,
            None,
            format!("{source}: installer exited 0"),
        ),
        Ok(code) => {
            let detail = format!("installer exited with code {code}");
            (
                Handoff::Failed(detail.clone()),
                HistoryOutcome::Error,
                Some(UpdateError::new(ErrorStage::Install, detail)),
                source.to_owned(),
            )
        }
        Err(e) => {
            let detail = format!("could not start the installer: {e}");
            (
                Handoff::Failed(detail.clone()),
                HistoryOutcome::Error,
                Some(UpdateError::new(ErrorStage::Install, detail)),
                source.to_owned(),
            )
        }
    };
    log(&format!("install of {}: {result:?}", verified.version));
    record(
        ctx,
        HistoryEntry {
            error,
            ..entry(
                ctx,
                now,
                HistoryEvent::Install,
                outcome,
                to_version,
                None,
                note,
            )
        },
        log,
    );
    if matches!(result, Handoff::Installed { .. }) {
        ctx.installer.after_install(now, log);
        cache::prune(ctx.data_dir, &verified.version, log);
    }
    result
}

/// Where a failed check of staged or cached files is filed in `update-history.json`.
pub(crate) fn error_stage(e: &HandoffError) -> ErrorStage {
    match e {
        HandoffError::Signature(_) => ErrorStage::Signature,
        _ => ErrorStage::Install,
    }
}

fn refuse(
    ctx: &InstallContext,
    to_version: Option<String>,
    stage: ErrorStage,
    detail: String,
    now: DateTime<Utc>,
    log: &mut dyn FnMut(&str),
) -> Handoff {
    log(&format!("staged update refused, not installing: {detail}"));
    clear(&ctx.data_dir.join(UPDATES_DIR), log);
    let error = UpdateError::new(stage, detail.clone());
    record(
        ctx,
        entry(
            ctx,
            now,
            HistoryEvent::Install,
            HistoryOutcome::Error,
            to_version,
            Some(error),
            "launcher: refused the staged update".to_owned(),
        ),
        log,
    );
    Handoff::Refused(detail)
}

fn clear(updates: &Path, log: &mut dyn FnMut(&str)) {
    if let Err(e) = handoff::clear(updates) {
        log(&format!(
            "warning: cannot remove the pending-update marker: {e}"
        ));
    }
}

/// Whether `backups/<installed>/snapshot.json` was written no earlier than [`SNAPSHOT_REUSE`]
/// before the marker.
fn fresh_snapshot(data_dir: &Path, installed: &str, written_at: DateTime<Utc>) -> bool {
    let Some(name) = snapshot_dir_name(installed) else {
        return false;
    };
    let path = data_dir
        .join(BACKUPS_DIR)
        .join(name)
        .join(SNAPSHOT_MANIFEST);
    fs::read(path)
        .ok()
        .and_then(|bytes| serde_json::from_slice::<SnapshotManifest>(&bytes).ok())
        .is_some_and(|snapshot| snapshot.taken_at >= written_at - SNAPSHOT_REUSE)
}

pub(crate) fn entry(
    ctx: &InstallContext,
    at: DateTime<Utc>,
    event: HistoryEvent,
    outcome: HistoryOutcome,
    to_version: Option<String>,
    error: Option<UpdateError>,
    note: String,
) -> HistoryEntry {
    HistoryEntry {
        at,
        event,
        outcome,
        from_version: ctx.installed.to_owned(),
        to_version,
        error,
        note: Some(note),
    }
}

/// Appends to `update-history.json`. A failed save is logged only: the history must never stop an
/// update.
pub(crate) fn record(ctx: &InstallContext, entry: HistoryEntry, log: &mut dyn FnMut(&str)) {
    append_history(ctx.data_dir, entry, log);
}

pub(crate) fn append_history(data_dir: &Path, entry: HistoryEntry, log: &mut dyn FnMut(&str)) {
    let path = data_dir.join(UPDATE_HISTORY_FILE);
    if let Err(e) = UpdateHistory::edit(&path, |history| history.push(entry)) {
        log(&format!("warning: cannot save {path:?}: {e}"));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nsis_gets_passive_update_flags_and_no_restart() {
        let command = NsisInstaller::command(Path::new("updates/1.1.21-setup.exe"));
        assert_eq!(command.get_program(), "updates/1.1.21-setup.exe");
        let args: Vec<_> = command.get_args().collect();
        assert_eq!(args, ["/P", "/UPDATE"]);
    }

    #[test]
    fn only_a_recent_snapshot_of_the_installed_version_counts_as_the_apps() {
        let dir = tempfile::tempdir().unwrap();
        let at = |secs: i64| DateTime::from_timestamp(1_800_000_000 + secs, 0).unwrap();
        let written_at = at(3_600);
        assert!(!fresh_snapshot(dir.path(), "1.1.20", written_at));

        let snapshot = |version: &str, taken_at| {
            let path = dir.path().join(BACKUPS_DIR).join(version);
            fs::create_dir_all(&path).unwrap();
            let manifest = SnapshotManifest {
                from_version: version.to_owned(),
                taken_at,
                files: Vec::new(),
            };
            fs::write(
                path.join(SNAPSHOT_MANIFEST),
                serde_json::to_vec(&manifest).unwrap(),
            )
            .unwrap();
        };
        snapshot("1.1.20", at(-1));
        assert!(!fresh_snapshot(dir.path(), "1.1.20", written_at), "too old");
        snapshot("1.1.20", at(0));
        assert!(fresh_snapshot(dir.path(), "1.1.20", written_at));
        assert!(!fresh_snapshot(dir.path(), "1.1.19", written_at));
    }
}
