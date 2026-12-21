//! The app-side updater: a background check, the install flow, and the commands the UI calls.
//!
//! **This file is glue.** What to check and when (`acc_update::scheduler`), whether the updater is
//! configured at all (`config`), what a manifest means (`policy::decide`, `status::interpret`),
//! what to copy aside before installing (`snapshot`) and what the UI is told (`status`) are all in
//! `acc-update`, tested on any machine. This crate cannot be built without the GUI system libraries,
//! so nothing here decides anything a test could have.
//!
//! The flow, for one check:
//!
//! 1. `config::evaluate` — no usable public key or endpoint means `notConfigured`, and nothing else
//!    happens (an empty `pubkey` in `tauri.conf.json` switches the updater off).
//! 2. `fetch_first_ok_observed` over the ordered endpoints with acc-update's blocking `HttpFetcher`:
//!    the **signed** `latest.json` (+ `.minisig`) is verified before it is parsed. Each step is
//!    sent as `updater://check-progress` (`status::CheckProgress`); `updater_cancel_check` stops
//!    waiting for it at once and puts the status back without an error.
//! 3. `policy::decide` → `status::interpret`: up to date, offered (waits for the user), installed
//!    automatically (forced, kill switch, crash-loop fix, rollback), or required.
//! 4. An install uses `tauri-plugin-updater` for the download and the installer launch, pointed at
//!    the one endpoint that served the verified manifest, with the key that signed it, and with the
//!    artifact URL / signature / version **replaced by the verified manifest's target** (the plugin's
//!    own copy of the manifest is never trusted for them). That is also how a rollback to
//!    `acc.previous` works, which the plugin cannot do by itself.
//! 5. Under `acc-launcher` (`handoff::install_route`: started by it *and* its lock is held), the
//!    verified bytes are staged with `handoff::stage_verified` (`updates/<version>-setup.exe`,
//!    the manifest's signature text, `pending-update.json`). Otherwise nothing is staged.
//! 6. Data snapshot (`backups/<from-version>/`), then wait until nothing is in flight that a restart
//!    would cut off (a motion file transfer, an unlocked relay), then:
//!    * under the launcher: exit with `EXIT_INSTALL_UPDATE` (75) through `AppHandle::exit`, so
//!      `RunEvent::Exit` records a clean exit; the launcher installs (`/P /UPDATE`, no `/R`) and
//!      starts the new version. The app never runs the installer itself there.
//!    * without it (old shortcut, dev run): the plugin starts the installer and, on Windows,
//!      exits the process.

use crate::oplog::{self, OpActor, OpAction, OpEntry};
use std::ops::ControlFlow;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, Instant};

use acc_update::config::{evaluate, plugin_settings, Configured, COMPILED_PUBKEYS};
use acc_update::endpoints::{
    client_channel, default_endpoints_for, fetch_first_ok_observed, set_client_channel,
    ChannelStatus, EndpointCache, Fetched, ENDPOINT_CACHE_FILE,
};
use acc_update::handoff::{
    install_route, stage_verified, HandoffError, InstallRoute, LAUNCHED_BY_ENV, UPDATES_DIR,
};
use acc_update::history::{
    HistoryEntry, HistoryEvent, HistoryOutcome, UpdateHistory, UPDATE_HISTORY_FILE,
};
use acc_update::http::HttpFetcher;
use acc_update::policy::{decide, ClientContext, RollbackRequest};
use acc_update::safe_mode::SafeModeReason;
use acc_update::scheduler::{
    relaunch_gate, BusyInput, CheckSchedule, ProgressThrottle, RelaunchGate, RELAUNCH_RECHECK,
};
use acc_update::signature::TrustedKeys;
use acc_update::snapshot::take_snapshot;
use acc_update::status::{
    interpret, CheckProgress, DownloadProgress, ErrorStage, InstallPlan, UpdateError, UpdaterStatus,
};
use acc_update::{Version, EXIT_INSTALL_UPDATE};
use chrono::Utc;
use tauri::utils::config::BundleType;
use tauri::{AppHandle, Emitter, Manager, Url};
use tauri_plugin_updater::UpdaterExt;
use tokio::sync::{Mutex as AsyncMutex, Notify};
use tracing::Instrument;

use crate::events::{UPDATER_CHECK_PROGRESS, UPDATER_PROGRESS, UPDATER_STATUS};
use crate::state::AppState;

/// Per request while fetching `latest.json` / its signature (the plugin's own check uses it too).
const FETCH_TIMEOUT: Duration = Duration::from_secs(20);

/// Upper bound for one installer download: long enough for a slow site link, short enough that a
/// stalled connection is eventually reported instead of hanging the updater forever.
const DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(30 * 60);

/// What a check found that the install step needs, kept until it is installed or replaced.
struct Pending {
    plan: InstallPlan,
    /// The endpoint that served the verified manifest; the plugin is pointed at it alone.
    endpoint: String,
    /// The `pubkey` (primary or break-glass, as `tauri.conf.json` encodes it) that signed it.
    pubkey: String,
    /// The manifest's own `version`, which the plugin's comparator must see again.
    manifest_version: String,
}

/// A running check's cancel switch: the flag stops the blocking endpoint walk before its next
/// request, the notification stops the check waiting for that walk at once.
#[derive(Default)]
struct CheckCancel {
    cancelled: AtomicBool,
    notify: Notify,
}

impl CheckCancel {
    fn cancel(&self) {
        self.cancelled.store(true, Ordering::SeqCst);
        // `notify_one` keeps a permit if the check is not waiting yet.
        self.notify.notify_one();
    }

    fn is_cancelled(&self) -> bool {
        self.cancelled.load(Ordering::SeqCst)
    }
}

/// Makes a check's [`CheckCancel`] reachable from `updater_cancel_check` for as long as it lives.
struct CancelRegistration<'a> {
    slot: &'a Mutex<Option<Arc<CheckCancel>>>,
}

impl<'a> CancelRegistration<'a> {
    fn new(slot: &'a Mutex<Option<Arc<CheckCancel>>>, cancel: Arc<CheckCancel>) -> Self {
        *slot.lock().unwrap_or_else(PoisonError::into_inner) = Some(cancel);
        Self { slot }
    }
}

impl Drop for CancelRegistration<'_> {
    fn drop(&mut self) {
        *self.slot.lock().unwrap_or_else(PoisonError::into_inner) = None;
    }
}

/// Managed state (`app.manage`): what the UI sees, and what the next install will do.
pub struct UpdaterRuntime {
    data_dir: PathBuf,
    current: Version,
    status: Mutex<UpdaterStatus>,
    history: Mutex<UpdateHistory>,
    pending: Mutex<Option<Pending>>,
    /// One check or install at a time.
    working: AsyncMutex<()>,
    /// The running check's cancel switch (only its fetch can actually be cut short).
    check_cancel: Mutex<Option<Arc<CheckCancel>>>,
}

impl UpdaterRuntime {
    fn new(app: &AppHandle, data_dir: PathBuf) -> Self {
        let version_text = app.package_info().version.to_string();
        let current = Version::parse(&version_text).unwrap_or_else(|_| Version::new(0, 0, 0));
        let history = UpdateHistory::load(&data_dir.join(UPDATE_HISTORY_FILE));

        let cache = EndpointCache::load(&data_dir.join(ENDPOINT_CACHE_FILE));
        let mut status = UpdaterStatus::new(version_text, client_channel(&cache).channel);
        status.last_check_at = history.last_check_at;
        status.required = history.required_for(&current);
        status.safe_mode = crate::launch::safe_mode();
        status.launch_failure = crate::launch::last_failure();
        if let Err(reason) = configuration(app, &data_dir).map(|_| ()) {
            status.set_not_configured(reason);
        }

        Self {
            data_dir,
            current,
            status: Mutex::new(status),
            history: Mutex::new(history),
            pending: Mutex::new(None),
            working: AsyncMutex::new(()),
            check_cancel: Mutex::new(None),
        }
    }

    fn history_path(&self) -> PathBuf {
        self.data_dir.join(UPDATE_HISTORY_FILE)
    }
}

/// Registers the updater's state and starts its background task: first check
/// [`CheckSchedule::initial_delay`] after start, then every `CHECK_INTERVAL` (sooner after failures).
/// Called from `setup`, after `AppState` is managed.
pub fn start(app: &AppHandle, data_dir: PathBuf) {
    app.manage(UpdaterRuntime::new(app, data_dir));

    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let mut schedule = CheckSchedule::new();
        tokio::time::sleep(schedule.initial_delay()).await;
        loop {
            if check_and_install(&app).await {
                schedule.record_success();
            } else {
                schedule.record_failure();
            }
            tokio::time::sleep(schedule.next_delay()).await;
        }
    });
}

/// The current status, as the UI last saw it.
#[tauri::command]
pub fn updater_status(app: AppHandle) -> UpdaterStatus {
    snapshot(&app)
}

/// "지금 확인": runs one check and returns the resulting status. A forced update that the check
/// finds installs in the background; its progress arrives as events.
#[tauri::command]
pub async fn updater_check_now(app: AppHandle) -> Result<UpdaterStatus, String> {
    let state = app.state::<AppState>();
    oplog::track(
        &state,
        OpActor::Desktop,
        updater_check_now_inner(app.clone()),
        |r| OpEntry::bare(OpAction::UpdaterCheck, &[]).outcome(oplog::plain(r)),
    )
    .await
}

/// [`updater_check_now`]'s body, without the history entry.
async fn updater_check_now_inner(app: AppHandle) -> Result<UpdaterStatus, String> {
    if let CheckOutcome::Checked {
        install_automatically: true,
    } = check(&app).await
    {
        let background = app.clone();
        // Under the op span of the click that started it, so the install's lines name that click.
        tauri::async_runtime::spawn(
            async move { install(&background).await }.instrument(tracing::Span::current()),
        );
    }
    Ok(snapshot(&app))
}

/// "취소" while a check runs: stops waiting for the update server at once. The status goes back to
/// idle (or the offer an earlier check left standing) without an error, and `updater_check_now`
/// returns it. `false` when no check was running.
#[tauri::command]
pub fn updater_cancel_check(app: AppHandle) -> bool {
    let state = app.state::<AppState>();
    oplog::track_sync(
        &state,
        OpActor::Desktop,
        || updater_cancel_check_inner(app.clone()),
        |_| OpEntry::bare(OpAction::UpdaterCancel, &[]),
    )
}

/// [`updater_cancel_check`]'s body, without the history entry.
fn updater_cancel_check_inner(app: AppHandle) -> bool {
    let rt = runtime(&app);
    let slot = rt
        .check_cancel
        .lock()
        .unwrap_or_else(PoisonError::into_inner);
    if let Some(cancel) = slot.as_ref() {
        cancel.cancel();
        true
    } else {
        false
    }
}

/// "지금 설치": installs what the last check offered, checking first when nothing is pending (the
/// recovery page calls this without ever having checked). Returns at once; progress and the end
/// result arrive as events.
#[tauri::command]
pub async fn updater_install_now(app: AppHandle) -> Result<UpdaterStatus, String> {
    let state = app.state::<AppState>();
    oplog::track(
        &state,
        OpActor::Desktop,
        updater_install_now_inner(app.clone()),
        |r| OpEntry::bare(OpAction::UpdaterInstall, &[]).outcome(oplog::plain(r)),
    )
    .await
}

/// [`updater_install_now`]'s body, without the history entry.
async fn updater_install_now_inner(app: AppHandle) -> Result<UpdaterStatus, String> {
    let background = app.clone();
    tauri::async_runtime::spawn(
        async move {
            if !has_pending(&background) {
                check(&background).await;
            }
            install(&background).await;
        }
        .instrument(tracing::Span::current()),
    );
    Ok(snapshot(&app))
}

/// Settings › 앱 › 업데이트 채널: the effective channel, where it came from, and whether
/// `ACC_UPDATE_CHANNEL` pins it (the same `client_channel` the checks and the launcher use).
#[tauri::command]
pub fn updater_channel_status(app: AppHandle) -> ChannelStatus {
    let rt = runtime(&app);
    client_channel(&EndpointCache::load(&rt.data_dir.join(ENDPOINT_CACHE_FILE))).status()
}

/// Changes the channel: rewrites `update-endpoints.json` (`channel` + that channel's endpoints,
/// `endpoints::set_client_channel`), which the launcher reads too. Refused while a check or install
/// runs, so a check that fetched from the old channel cannot remember its endpoints over the new
/// ones. Drops what the last check offered (it came from the old channel) and checks again on the
/// new one in the background; its result arrives as `updater://status`.
#[tauri::command]
pub async fn updater_set_channel(app: AppHandle, channel: String) -> Result<ChannelStatus, String> {
    let state = app.state::<AppState>();
    let log_channel = channel.clone();
    oplog::track(
        &state,
        OpActor::Desktop,
        updater_set_channel_inner(app.clone(), channel),
        |r| OpEntry::updater_channel(&log_channel).outcome(oplog::plain(r)),
    )
    .await
}

/// [`updater_set_channel`]'s body, without the history entry.
async fn updater_set_channel_inner(app: AppHandle, channel: String) -> Result<ChannelStatus, String> {
    let status = {
        let rt = runtime(&app);
        let Ok(_working) = rt.working.try_lock() else {
            return Err(
                "An update check or install is running; try again when it has finished.".into(),
            );
        };
        let path = rt.data_dir.join(ENDPOINT_CACHE_FILE);
        set_client_channel(&path, &channel).map_err(|error| error.to_string())?;
        set_pending(&app, None);
        let resolved = client_channel(&EndpointCache::load(&path));
        update_status(&app, |current| {
            current.channel = resolved.channel.to_owned()
        });
        resolved.status()
    };
    tracing::info!(channel = %status.channel, env_locked = status.env_locked, "updater: channel set in settings");

    let background = app.clone();
    tauri::async_runtime::spawn(
        async move {
            check_and_install(&background).await;
        }
        .instrument(tracing::Span::current()),
    );
    Ok(status)
}

// --- status plumbing ------------------------------------------------------------------------

fn runtime(app: &AppHandle) -> tauri::State<'_, UpdaterRuntime> {
    app.state::<UpdaterRuntime>()
}

fn snapshot(app: &AppHandle) -> UpdaterStatus {
    runtime(app)
        .status
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .clone()
}

/// Changes the status and tells the UI.
fn update_status(app: &AppHandle, change: impl FnOnce(&mut UpdaterStatus)) {
    let status = {
        let rt = runtime(app);
        let mut guard = rt.status.lock().unwrap_or_else(PoisonError::into_inner);
        change(&mut guard);
        guard.clone()
    };
    let _ = app.emit(UPDATER_STATUS, &status);
}

fn has_pending(app: &AppHandle) -> bool {
    runtime(app)
        .pending
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .is_some()
}

fn set_pending(app: &AppHandle, pending: Option<Pending>) {
    *runtime(app)
        .pending
        .lock()
        .unwrap_or_else(PoisonError::into_inner) = pending;
}

fn take_pending(app: &AppHandle) -> Option<Pending> {
    runtime(app)
        .pending
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .take()
}

/// Edits `update-history.json` and saves it. A failed save is logged and otherwise ignored: the
/// history is a convenience and must never stop an update.
///
/// The launcher's `--check-only` writes the same file, so the edit re-reads it
/// ([`UpdateHistory::edit`]) instead of saving the copy loaded at start over the launcher's entries.
/// Our in-memory anti-replay clock is carried in, so a deleted or corrupt file cannot lower it.
fn edit_history(app: &AppHandle, change: impl FnOnce(&mut UpdateHistory)) {
    let rt = runtime(app);
    let mut history = rt.history.lock().unwrap_or_else(PoisonError::into_inner);
    let floor = history.last_accepted_pub_date;
    let mut edited: Option<UpdateHistory> = None;
    let saved = UpdateHistory::edit(&rt.history_path(), |fresh| {
        if let Some(floor) = floor {
            fresh.note_accepted(floor);
        }
        change(fresh);
        edited = Some(fresh.clone());
    });
    match saved {
        Ok(saved) => *history = saved,
        Err(error) => {
            tracing::warn!(%error, "updater: history could not be saved");
            if let Some(edited) = edited {
                *history = edited;
            }
        }
    }
}

fn record(
    app: &AppHandle,
    event: HistoryEvent,
    outcome: HistoryOutcome,
    to_version: Option<String>,
    error: Option<UpdateError>,
    note: Option<String>,
) {
    let from_version = runtime(app).current.to_string();
    edit_history(app, |history| {
        history.push(HistoryEntry {
            at: Utc::now(),
            event,
            outcome,
            from_version,
            to_version,
            error,
            note,
        });
    });
}

fn emit_progress(app: &AppHandle, progress: DownloadProgress) {
    {
        let rt = runtime(app);
        let mut status = rt.status.lock().unwrap_or_else(PoisonError::into_inner);
        status.progress = Some(progress);
    }
    let _ = app.emit(UPDATER_PROGRESS, progress);
}

/// Shows `error` in the status and records it. Always returns `false`, so callers can end with it.
fn fail(
    app: &AppHandle,
    event: HistoryEvent,
    to_version: Option<String>,
    error: UpdateError,
) -> bool {
    tracing::warn!(stage = ?error.stage, detail = %error.detail, "updater: {event:?} failed");
    record(
        app,
        event,
        HistoryOutcome::Error,
        to_version,
        Some(error.clone()),
        None,
    );
    update_status(app, |status| status.set_error(error));
    false
}

// --- configuration --------------------------------------------------------------------------

/// `plugins.updater` from `tauri.conf.json` + the compiled-in defaults + remembered endpoints.
fn configuration(
    app: &AppHandle,
    data_dir: &std::path::Path,
) -> Result<Configured, acc_update::config::NotConfiguredReason> {
    let settings = plugin_settings(app.config().plugins.0.get("updater"));
    let cache = EndpointCache::load(&data_dir.join(ENDPOINT_CACHE_FILE));
    evaluate(
        &settings,
        &cache.endpoints,
        default_endpoints_for(client_channel(&cache).channel),
        COMPILED_PUBKEYS,
    )
}

/// `{installer}` for the manifest's `{os}-{arch}-{installer}` lookup, as the plugin names it.
fn installer_name() -> Option<String> {
    match tauri::utils::platform::bundle_type() {
        Some(BundleType::Nsis) => Some("nsis".to_owned()),
        Some(BundleType::Msi) => Some("msi".to_owned()),
        _ => None,
    }
}

// --- the check ------------------------------------------------------------------------------

enum CheckOutcome {
    /// Another check or install is running; nothing was done.
    Busy,
    NotConfigured,
    Failed,
    /// The user cancelled it (`updater_cancel_check`); nothing failed.
    Cancelled,
    Checked {
        /// The finding must install without waiting for the user.
        install_automatically: bool,
    },
}

/// One scheduled round: check, and install what must install by itself. `false` means a failure the
/// schedule should back off from.
async fn check_and_install(app: &AppHandle) -> bool {
    match check(app).await {
        CheckOutcome::Busy | CheckOutcome::NotConfigured | CheckOutcome::Cancelled => true,
        CheckOutcome::Failed => false,
        CheckOutcome::Checked {
            install_automatically,
        } => !install_automatically || install(app).await,
    }
}

async fn check(app: &AppHandle) -> CheckOutcome {
    let rt = runtime(app);
    let Ok(_working) = rt.working.try_lock() else {
        return CheckOutcome::Busy;
    };

    let configured = match configuration(app, &rt.data_dir) {
        Ok(configured) => configured,
        Err(reason) => {
            update_status(app, |status| status.set_not_configured(reason));
            return CheckOutcome::NotConfigured;
        }
    };

    // `ACC_UPDATE_CHANNEL`, else `update-endpoints.json` `channel`, else `stable` (as the launcher).
    let channel = client_channel(&EndpointCache::load(&rt.data_dir.join(ENDPOINT_CACHE_FILE)));
    for note in &channel.ignored {
        tracing::warn!("updater: {note}");
    }
    let channel = channel.channel;
    let cancel = Arc::new(CheckCancel::default());
    let _cancel_registration = CancelRegistration::new(&rt.check_cancel, Arc::clone(&cancel));
    update_status(app, |status| {
        status.channel = channel.to_owned();
        status.set_checking();
    });

    let last_accepted = rt
        .history
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .last_accepted_pub_date;
    let endpoints = configured.endpoints.clone();
    let keys = configured.keys.clone();
    let started = Instant::now();
    let total = endpoints.len();
    let progress_app = app.clone();
    let walk_cancel = Arc::clone(&cancel);
    // `Ok(None)`: stopped by a cancel.
    let fetch =
        tauri::async_runtime::spawn_blocking(move || -> Result<Option<Fetched>, UpdateError> {
            let fetcher = HttpFetcher::new(FETCH_TIMEOUT).map_err(|error| {
                UpdateError::new(
                    ErrorStage::Config,
                    format!("could not create the HTTP client: {error}"),
                )
            })?;
            let walked =
                fetch_first_ok_observed(&fetcher, &endpoints, &keys, last_accepted, &mut |step| {
                    if walk_cancel.is_cancelled() {
                        return ControlFlow::Break(());
                    }
                    let progress =
                        CheckProgress::from_step(&step, total, FETCH_TIMEOUT, started.elapsed());
                    let _ = progress_app.emit(UPDATER_CHECK_PROGRESS, &progress);
                    ControlFlow::Continue(())
                });
            match walked {
                Some(Ok(fetched)) => Ok(Some(fetched)),
                Some(Err(failure)) => Err(UpdateError::from_failure(&failure)),
                None => Ok(None),
            }
        });
    // A cancel does not wait for the request under way (up to `FETCH_TIMEOUT`): the walk is left
    // to finish it in the background and stops before the next one, reporting nothing more.
    let fetched = tokio::select! {
        joined = fetch => joined,
        () = cancel.notify.notified() => return cancelled(app),
    };
    let fetched = match fetched {
        Ok(Ok(Some(fetched))) => fetched,
        Ok(Ok(None)) => return cancelled(app),
        Ok(Err(error)) => {
            fail(app, HistoryEvent::Check, None, error);
            return CheckOutcome::Failed;
        }
        Err(join_error) => {
            let error = UpdateError::new(ErrorStage::Http, join_error.to_string())
                .with_elapsed_ms(started.elapsed().as_millis() as u64);
            fail(app, HistoryEvent::Check, None, error);
            return CheckOutcome::Failed;
        }
    };

    // The manifest is verified and fresh: remember its clock and its mirror list.
    let manifest = &fetched.signed.manifest;
    let checked_at = Utc::now();
    let mut cache = EndpointCache::load(&rt.data_dir.join(ENDPOINT_CACHE_FILE));
    if let Some(acc) = &manifest.acc {
        if cache.remember(&acc.endpoints) {
            if let Err(error) = cache.save(&rt.data_dir.join(ENDPOINT_CACHE_FILE)) {
                tracing::warn!(%error, "updater: endpoint cache could not be saved");
            }
        }
    }
    edit_history(app, |history| {
        history.note_accepted(manifest.pub_date);
        history.last_check_at = Some(checked_at);
    });

    let Some(platform_key) = tauri_plugin_updater::target() else {
        let error = UpdateError::new(
            ErrorStage::Config,
            "this platform is not supported by the updater",
        );
        fail(app, HistoryEvent::Check, None, error);
        return CheckOutcome::Failed;
    };
    let pc_id = app
        .state::<AppState>()
        .backend_settings
        .lock()
        .map(|settings| settings.pc_id.clone())
        .unwrap_or_default();
    let ctx = ClientContext {
        channel: channel.to_owned(),
        pc_id,
        platform_key,
        installer: installer_name(),
        // A crash loop wants the fix if there is one, else the previous release.
        rollback: if crate::launch::safe_mode() == Some(SafeModeReason::CrashLoop) {
            RollbackRequest::CrashLoop
        } else {
            RollbackRequest::None
        },
        last_accepted_pub_date: Some(manifest.pub_date).max(last_accepted),
    };

    let decision = decide(&rt.current, manifest, &ctx);
    let interpretation = interpret(&decision, manifest, &rt.current);
    tracing::info!(?decision, "updater: check finished");

    edit_history(app, |history| match interpretation.required {
        Some(true) => history.set_required_version(Some(&manifest.version)),
        Some(false) => history.set_required_version(None),
        None => {}
    });
    record(
        app,
        HistoryEvent::Check,
        if interpretation.error.is_some() {
            HistoryOutcome::Error
        } else {
            HistoryOutcome::Ok
        },
        interpretation
            .available
            .as_ref()
            .map(|available| available.version.clone()),
        interpretation.error.clone(),
        Some(format!("via {}", fetched.endpoint)),
    );

    let install_automatically = interpretation
        .install
        .as_ref()
        .is_some_and(|plan| plan.automatic);
    set_pending(
        app,
        interpretation.install.clone().map(|plan| Pending {
            plan,
            endpoint: fetched.endpoint.clone(),
            pubkey: configured
                .pubkey_for(fetched.signed.key_id)
                .unwrap_or_default()
                .to_owned(),
            manifest_version: manifest.version.to_string(),
        }),
    );
    update_status(app, |status| status.apply(&interpretation, checked_at));

    CheckOutcome::Checked {
        install_automatically,
    }
}

/// Ends a check the user cancelled: no error, nothing recorded in the history.
fn cancelled(app: &AppHandle) -> CheckOutcome {
    tracing::info!("updater: check cancelled");
    update_status(app, UpdaterStatus::set_check_cancelled);
    CheckOutcome::Cancelled
}

// --- the install ----------------------------------------------------------------------------

/// What a restart would interrupt right now.
fn busy_now(app: &AppHandle) -> BusyInput {
    let state = app.state::<AppState>();
    let now_ms = state.monotonic_now_ms();
    BusyInput {
        motion_transfer_active: state.motion_transfer.is_active(),
        relay_unlock_active: state
            .relay_unlock_guard
            .lock()
            .map(|guard| guard.any_unlocked(now_ms))
            .unwrap_or(false),
    }
}

/// Which stage a plugin error belongs to: the signature checks are `Signature`, the rest of a
/// download is `Download`.
fn download_stage(error: &tauri_plugin_updater::Error) -> ErrorStage {
    use tauri_plugin_updater::Error as E;
    match error {
        E::Minisign(_)
        | E::Base64(_)
        | E::SignatureUtf8(_)
        | E::SignedVersionMismatch { .. }
        | E::MissingSignedVersion => ErrorStage::Signature,
        _ => ErrorStage::Download,
    }
}

/// Downloads and installs what the last check left pending. `true` when there was nothing to do,
/// the installer was started or the update was handed to the launcher; `false` after an error
/// (shown in the status).
async fn install(app: &AppHandle) -> bool {
    let rt = runtime(app);
    let _working = rt.working.lock().await;
    let Some(pending) = take_pending(app) else {
        return true;
    };
    let target = pending.plan.target.clone();
    let to_version = Some(target.version.to_string());

    // The plugin, pointed at the one verified endpoint and its signing key. It only has to hand
    // back an `Update` to download; the artifact itself is replaced below.
    let endpoint_url: Url = match pending.endpoint.parse() {
        Ok(url) => url,
        Err(error) => {
            let error = UpdateError::new(ErrorStage::Config, format!("bad endpoint: {error}"));
            return fail(app, HistoryEvent::Download, to_version, error);
        }
    };
    let expected_version = pending.manifest_version.clone();
    let built = app
        .updater_builder()
        .endpoints(vec![endpoint_url])
        .map(|builder| {
            builder
                .timeout(FETCH_TIMEOUT)
                .pubkey(pending.pubkey.clone())
                .version_comparator(move |_current, release| {
                    release.version.to_string() == expected_version
                })
        })
        .and_then(|builder| builder.build());
    let updater = match built {
        Ok(updater) => updater,
        Err(error) => {
            let error = UpdateError::new(ErrorStage::Config, error.to_string())
                .with_endpoint(pending.endpoint.clone());
            return fail(app, HistoryEvent::Download, to_version, error);
        }
    };
    let mut update = match updater.check().await {
        Ok(Some(update)) => update,
        Ok(None) => {
            let error = UpdateError::new(
                ErrorStage::Manifest,
                "the update manifest changed while installing; check again",
            )
            .with_endpoint(pending.endpoint.clone());
            return fail(app, HistoryEvent::Download, to_version, error);
        }
        Err(error) => {
            let error = UpdateError::new(ErrorStage::Manifest, error.to_string())
                .with_endpoint(pending.endpoint.clone());
            return fail(app, HistoryEvent::Download, to_version, error);
        }
    };
    let artifact_url: Url = match target.url.parse() {
        Ok(url) => url,
        Err(error) => {
            let error =
                UpdateError::new(ErrorStage::Manifest, format!("bad download URL: {error}"));
            return fail(app, HistoryEvent::Download, to_version, error);
        }
    };
    update.version = target.version.to_string();
    update.download_url = artifact_url;
    update.signature = target.signature.clone();
    update.timeout = Some(DOWNLOAD_TIMEOUT);

    // Download, with throttled progress.
    update_status(app, |status| {
        status.set_downloading(DownloadProgress {
            downloaded: 0,
            total: None,
        })
    });
    let started = Instant::now();
    let mut downloaded: u64 = 0;
    let mut throttle = ProgressThrottle::default();
    let progress_app = app.clone();
    let bytes = update
        .download(
            move |chunk, total| {
                downloaded += chunk as u64;
                if throttle.should_emit(started.elapsed(), downloaded, total) {
                    emit_progress(&progress_app, DownloadProgress { downloaded, total });
                }
            },
            || {},
        )
        .await;
    let bytes = match bytes {
        Ok(bytes) => bytes,
        Err(error) => {
            let error = UpdateError::new(download_stage(&error), error.to_string())
                .with_endpoint(target.url.clone())
                .with_elapsed_ms(started.elapsed().as_millis() as u64);
            return fail(app, HistoryEvent::Download, to_version, error);
        }
    };
    record(
        app,
        HistoryEvent::Download,
        HistoryOutcome::Ok,
        to_version.clone(),
        None,
        Some(format!("{} bytes", bytes.len())),
    );

    // `None`: staged for the launcher, which installs it once this process exits 75.
    let direct_bytes =
        match install_route(std::env::var(LAUNCHED_BY_ENV).ok().as_deref(), &rt.data_dir) {
            InstallRoute::Handoff => {
                if let Err(error) = stage_for_launcher(app, &pending.plan, bytes).await {
                    return fail(app, HistoryEvent::Download, to_version, error);
                }
                None
            }
            InstallRoute::Direct => Some(bytes),
        };

    snapshot_data_dir(app).await;

    // Never restart under a transfer or an unlocked relay.
    let mut shown: Vec<_> = Vec::new();
    loop {
        match relaunch_gate(busy_now(app)) {
            RelaunchGate::Go => break,
            RelaunchGate::Wait(reasons) => {
                if reasons != shown {
                    update_status(app, |status| status.set_installing(reasons.clone()));
                    shown = reasons;
                }
                tokio::time::sleep(RELAUNCH_RECHECK).await;
            }
        }
    }
    update_status(app, |status| status.set_installing(Vec::new()));

    let Some(bytes) = direct_bytes else {
        record(
            app,
            HistoryEvent::Install,
            HistoryOutcome::Ok,
            to_version,
            None,
            Some(format!(
                "staged; exiting {EXIT_INSTALL_UPDATE} for acc-launcher to install"
            )),
        );
        // The normal exit path: `ExitRequested` stops the services, `Exit` records a clean exit,
        // and the process ends with this code (tao's `run` exits with it on Windows).
        app.exit(EXIT_INSTALL_UPDATE);
        return true;
    };
    record(
        app,
        HistoryEvent::Install,
        HistoryOutcome::Ok,
        to_version.clone(),
        None,
        Some("starting the installer".to_owned()),
    );

    // The plugin ends the process after starting the Windows installer, which skips the normal
    // exit path, so stop what that path would stop.
    crate::background::stop_backend_services(app);
    crate::polling::stop_all_polling(app);
    match update.install(bytes) {
        Ok(()) => {
            // Not reached on Windows (the process has exited). Elsewhere the new files are in
            // place and the app has to restart to run them.
            app.request_restart();
            true
        }
        Err(error) => {
            let error = UpdateError::new(ErrorStage::Install, error.to_string());
            fail(app, HistoryEvent::Install, to_version, error)
        }
    }
}

/// Stages the downloaded installer for `acc-launcher` with the manifest's signature text, after
/// checking it against the compiled-in keys: those are the ones the launcher trusts, so a file it
/// would refuse is never staged (the plugin already checked it against the manifest's key).
async fn stage_for_launcher(
    app: &AppHandle,
    plan: &InstallPlan,
    bytes: Vec<u8>,
) -> Result<(), UpdateError> {
    let updates_dir = runtime(app).data_dir.join(UPDATES_DIR);
    let version = plan.target.version.clone();
    let signature = plan.target.signature.clone();
    let rollback = plan.rollback;
    let staged = tauri::async_runtime::spawn_blocking(move || {
        let keys = TrustedKeys::parse(COMPILED_PUBKEYS)
            .map_err(|error| UpdateError::new(ErrorStage::Config, error.to_string()))?;
        stage_verified(
            &updates_dir,
            &version,
            &bytes,
            &signature,
            &keys,
            rollback,
            Utc::now(),
        )
        .map_err(|error| {
            let stage = match &error {
                HandoffError::Signature(_) => ErrorStage::Signature,
                _ => ErrorStage::Download,
            };
            UpdateError::new(stage, format!("staging for acc-launcher: {error}"))
        })
    })
    .await;
    match staged {
        Ok(Ok(marker)) => {
            tracing::info!(version = %marker.version, "updater: staged for acc-launcher");
            Ok(())
        }
        Ok(Err(error)) => Err(error),
        Err(join_error) => Err(UpdateError::new(
            ErrorStage::Download,
            join_error.to_string(),
        )),
    }
}

/// Copies the data directory aside (`backups/<from-version>/`). A failure is recorded and logged
/// but does not stop the update: a missing backup is better than a missing fix.
async fn snapshot_data_dir(app: &AppHandle) {
    let rt = runtime(app);
    let data_dir = rt.data_dir.clone();
    let from_version = rt.current.to_string();
    let taken = tauri::async_runtime::spawn_blocking(move || {
        take_snapshot(&data_dir, &from_version, Utc::now())
    })
    .await;
    match taken {
        Ok(Ok(report)) => record(
            app,
            HistoryEvent::Snapshot,
            HistoryOutcome::Ok,
            None,
            None,
            Some(format!(
                "{} item(s) copied, {} older snapshot(s) pruned",
                report.copied.len(),
                report.pruned.len()
            )),
        ),
        Ok(Err(error)) => snapshot_failed(app, error.to_string()),
        Err(join_error) => snapshot_failed(app, join_error.to_string()),
    }
}

fn snapshot_failed(app: &AppHandle, detail: String) {
    tracing::warn!(%detail, "updater: data snapshot failed, installing anyway");
    record(
        app,
        HistoryEvent::Snapshot,
        HistoryOutcome::Warning,
        None,
        None,
        Some(detail),
    );
}
