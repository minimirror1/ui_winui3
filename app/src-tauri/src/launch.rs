//! Launch bookkeeping for the whole process: `launch-state.json`, safe mode, the "healthy" timer.
//!
//! The rules live in `acc_update::{session, safe_mode}` where they are tested without a window;
//! this file only holds the process-global handle (the panic hook needs it before any Tauri state
//! exists) and the three places that call into it:
//!
//! * [`begin`], first thing in `setup` — before `AppState::new` — records the start and decides
//!   safe mode;
//! * [`record_panic`] (panic hook), [`frontend_ready`] (the `app_frontend_ready` command, which also
//!   starts the 60 s healthy timer and the heartbeat) and [`record_exit`] (`RunEvent::Exit`) record
//!   what happened;
//! * [`redirect_to_recovery`], the page-load hook, sends the main window to `recovery.html`
//!   instead of the React app while in safe mode.

use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use acc_update::launch_state::{
    touch_heartbeat, HEARTBEAT_FILE, HEARTBEAT_INTERVAL, LAUNCH_STATE_FILE,
};
use acc_update::safe_mode::{self, recovery_target, SafeModeReason, SAFE_MODE_ENV};
use acc_update::session::{healthy_delay, LaunchSession};
use tauri::webview::{PageLoadEvent, PageLoadPayload};
use tauri::{AppHandle, Runtime, Webview};

/// Never poll the healthy timer faster than this.
const MIN_HEALTHY_POLL: Duration = Duration::from_millis(250);

struct Launch {
    session: Mutex<LaunchSession>,
    started: Instant,
    safe_mode: Option<SafeModeReason>,
    /// `<data_dir>/heartbeat`, which `acc-launcher`'s hang watchdog follows.
    heartbeat: PathBuf,
}

static LAUNCH: OnceLock<Launch> = OnceLock::new();

/// Records this start of `version` and decides whether it runs in safe mode (`--safe-mode`,
/// `ACC_SAFE_MODE`, or a crash loop of this version). Call before `AppState::new`.
pub fn begin(data_dir: &Path, version: &str) -> Option<SafeModeReason> {
    let mut session = LaunchSession::begin(
        data_dir.join(LAUNCH_STATE_FILE),
        version,
        chrono::Utc::now(),
    );
    if let Some(error) = session.take_save_error() {
        tracing::warn!(%error, "launch: state file could not be saved");
    }

    let args: Vec<String> = std::env::args_os()
        .map(|arg| arg.to_string_lossy().into_owned())
        .collect();
    let env_value = std::env::var(SAFE_MODE_ENV).ok();
    let reason = safe_mode::decide(&args, env_value.as_deref(), session.state(), version);
    match reason {
        Some(reason) => tracing::warn!(?reason, "launch: starting in safe mode"),
        None => tracing::info!("launch: starting normally"),
    }

    // `setup` runs once per process; if this ever ran twice the first record would stay.
    let _ = LAUNCH.set(Launch {
        session: Mutex::new(session),
        started: Instant::now(),
        safe_mode: reason,
        heartbeat: data_dir.join(HEARTBEAT_FILE),
    });
    reason
}

/// Why this launch is in safe mode; `None` for a normal start (and before [`begin`]).
pub fn safe_mode() -> Option<SafeModeReason> {
    LAUNCH.get().and_then(|launch| launch.safe_mode)
}

/// What the last failed launch of this version said, for the recovery page.
pub fn last_failure() -> Option<String> {
    let launch = LAUNCH.get()?;
    let session = launch.session.lock().ok()?;
    session.state().last_failure.clone()
}

/// Panic hook entry. `try_lock`: a panic that happens while this thread holds the session lock
/// must not deadlock the hook. Nothing here can panic (the hook must not).
pub fn record_panic(detail: &str) {
    if let Some(launch) = LAUNCH.get() {
        if let Ok(mut session) = launch.session.try_lock() {
            session.record_panic(detail);
        }
    }
}

/// `RunEvent::Exit`: the process is going down on purpose.
pub fn record_exit() {
    if let Some(launch) = LAUNCH.get() {
        if let Ok(mut session) = launch.session.lock() {
            session.record_exit();
        }
    }
}

/// The frontend reported it is up (`app_frontend_ready`). The first call starts the timer that
/// declares the launch healthy once the process has also lived long enough, and the heartbeat;
/// later calls (a page reload) do nothing.
pub fn frontend_ready(app: &AppHandle) {
    let Some(launch) = LAUNCH.get() else { return };
    let first = launch
        .session
        .lock()
        .map(|mut session| session.frontend_ready())
        .unwrap_or(false);
    if first {
        tauri::async_runtime::spawn(watch_until_settled(launch));
        tauri::async_runtime::spawn(beat(app.clone(), launch.heartbeat.clone()));
    }
}

/// The React app has mounted. Called once from `App.tsx`; see [`frontend_ready`].
#[tauri::command]
pub fn app_frontend_ready(app: AppHandle) {
    frontend_ready(&app);
}

/// Touches the heartbeat every [`HEARTBEAT_INTERVAL`], on the main (event loop) thread: a hung UI
/// thread stops the beat, and `acc-launcher` kills and restarts the app after `HEARTBEAT_STALL`.
/// A failed write is ignored (the launcher only acts on a beat that stops after it started).
async fn beat(app: AppHandle, path: PathBuf) {
    let mut ticks = tokio::time::interval(HEARTBEAT_INTERVAL);
    loop {
        ticks.tick().await;
        let path = path.clone();
        let _ = app.run_on_main_thread(move || {
            let _ = touch_heartbeat(&path, chrono::Utc::now());
        });
    }
}

async fn watch_until_settled(launch: &'static Launch) {
    loop {
        let alive = launch.started.elapsed();
        let done = match launch.session.lock() {
            Ok(mut session) => {
                let became_healthy = session.tick(alive);
                if became_healthy {
                    tracing::info!("launch: healthy");
                }
                if let Some(error) = session.take_save_error() {
                    tracing::warn!(%error, "launch: state file could not be saved");
                }
                became_healthy || session.is_settled()
            }
            Err(_) => true,
        };
        if done {
            return;
        }
        tokio::time::sleep(healthy_delay(alive).max(MIN_HEALTHY_POLL)).await;
    }
}

/// `Builder::on_page_load` hook. In safe mode the main window is sent to `recovery.html` the moment
/// it starts loading anything else, so the (possibly broken) React app never runs. The target is
/// resolved against the URL being loaded, which keeps the right origin in dev (`localhost:1420`)
/// and in the bundle alike.
pub fn redirect_to_recovery<R: Runtime>(webview: &Webview<R>, payload: &PageLoadPayload<'_>) {
    if safe_mode().is_none()
        || webview.label() != "main"
        || !matches!(payload.event(), PageLoadEvent::Started)
    {
        return;
    }
    let Some(target) = recovery_target(payload.url()) else {
        return;
    };
    if let Err(error) = webview.navigate(target) {
        tracing::error!(%error, "launch: could not open the recovery page");
    }
}
