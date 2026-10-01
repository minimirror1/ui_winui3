//! `App.xaml.cs`'s `StartBackendServices()` and `MainWindow_Closed`'s teardown, as one owner.
//!
//! WinUI spreads this across three places: the `OnLaunched` branch that decides whether to start
//! (`App.xaml.cs:60-63`), the `CancellationTokenSource` each service keeps privately, and the
//! `MainWindow_Closed` handler that stops two of the three (the dashboard sync loop is simply
//! left running until the process exits). [`BackendServiceSupervisor`] collapses that into one
//! token and one stop, so "window closed" really does stop everything.
//!
//! **`docs/architecture.md` §10 item 10 — no API key, no backend task.** The guard is
//! [`backend_tasks_allowed`], and it is enforced *here*, on the Rust side, rather than trusted
//! from the frontend: the boot gate (`backendSettingsStore.backendTasksAllowed`, set by
//! `shell/useBackendApiKeyBoot`) is only one of its two inputs. A frontend that asked to start
//! with no key stored still starts nothing. Each of the three services re-checks its own half of
//! the guard as well — [`crate::sse::BackendPowerSseService::subscription_object_ids`],
//! [`crate::dashboard_sync::BackendDashboardSyncService::is_startable`] and
//! [`crate::ops_autosync::OperatingHoursAutoSyncService::is_startable`].
//!
//! The boot gate is deliberately not the same thing as "a key exists": dismissing the startup
//! prompt with 나중에 leaves the gate closed for the rest of the session even though a key could
//! be written later from the Backend Settings page, matching WinUI's one-shot `OnLaunched` check.
//!
//! Tasks are handed in as closures rather than built here, because the real ones need
//! `acc-xbee` (the `POWER_CTRL` sink) and the app's `AppState` (the operating-hours source). That
//! also means the supervisor is testable with trivial tasks, which is how the three Phase 10
//! requirements — not started without a key, three started with one, all stopped on shutdown —
//! are covered in `tests/service_supervisor.rs`.

use std::sync::Arc;

use crate::config::BackendConfig;
use crate::http::BoxFuture;

/// Re-exported so the app crate can name a [`ServiceTask`]'s parameter without taking a direct
/// `tokio-util` dependency of its own.
pub use tokio_util::sync::CancellationToken;

/// One background service, as the supervisor takes it: give it a cancellation token, get the
/// future that runs until the token fires.
pub type ServiceTask = Box<dyn FnOnce(CancellationToken) -> BoxFuture<'static, ()> + Send>;

/// Where a [`ServiceTask`]'s future actually runs.
///
/// A trait rather than a plain `tokio::spawn` because the app spawns through
/// `tauri::async_runtime::spawn`, which works from Tauri's synchronous `setup` hook where
/// `tokio::spawn` would panic for want of a runtime context.
pub trait TaskSpawner: Send + Sync {
    /// Spawns `task` and forgets it; the supervisor's token is the only handle on it.
    fn spawn(&self, task: BoxFuture<'static, ()>);
}

/// A spawner for callers already inside a `tokio` runtime — the test suite, mainly.
#[derive(Debug, Clone, Copy, Default)]
pub struct TokioSpawner;

impl TaskSpawner for TokioSpawner {
    fn spawn(&self, task: BoxFuture<'static, ()>) {
        tokio::spawn(task);
    }
}

/// `App.xaml.cs:60-63`'s `if (!string.IsNullOrWhiteSpace(settingsService.BackendApiKey))`, with
/// the boot gate the frontend owns folded in.
///
/// Both halves must hold: the user must have got past the startup prompt (`boot_gate_allowed`)
/// **and** a non-blank key must actually be stored. See the module doc for why neither alone is
/// enough.
pub fn backend_tasks_allowed(boot_gate_allowed: bool, config: &BackendConfig) -> bool {
    boot_gate_allowed && !config.api_key.trim().is_empty()
}

/// The three backend background services' shared lifetime.
///
/// Holds one [`CancellationToken`] for all of them, so [`stop`](Self::stop) is the single
/// teardown `WindowEvent::CloseRequested` / `RunEvent::ExitRequested` needs.
pub struct BackendServiceSupervisor {
    spawner: Arc<dyn TaskSpawner>,
    cancel: Option<CancellationToken>,
    running: usize,
}

impl BackendServiceSupervisor {
    /// A supervisor with nothing running.
    pub fn new(spawner: Arc<dyn TaskSpawner>) -> Self {
        Self {
            spawner,
            cancel: None,
            running: 0,
        }
    }

    /// Whether a [`start`](Self::start) is currently in effect.
    pub fn is_running(&self) -> bool {
        matches!(&self.cancel, Some(token) if !token.is_cancelled())
    }

    /// How many tasks the last effective [`start`](Self::start) spawned; `0` once stopped.
    pub fn running_task_count(&self) -> usize {
        if self.is_running() {
            self.running
        } else {
            0
        }
    }

    /// `StartBackendServices()` — spawns every task against a fresh token, and reports how many
    /// it spawned.
    ///
    /// Returns `0` and spawns nothing when the §10-10 gate is shut
    /// ([`backend_tasks_allowed`]), and `0` again when a start is already in effect (C#'s
    /// `if (_cts is { IsCancellationRequested: false }) return;`), so a repeated boot event or a
    /// double-clicked retry cannot produce two sets of loops.
    pub fn start(
        &mut self,
        boot_gate_allowed: bool,
        config: &BackendConfig,
        tasks: Vec<ServiceTask>,
    ) -> usize {
        if !backend_tasks_allowed(boot_gate_allowed, config) || self.is_running() {
            return 0;
        }

        let cancel = CancellationToken::new();
        let started = tasks.len();
        for task in tasks {
            self.spawner.spawn(task(cancel.clone()));
        }

        self.cancel = Some(cancel);
        self.running = started;
        started
    }

    /// `Stop()` ×3 — cancels every task this supervisor started. Idempotent, and safe to call
    /// when nothing ever started.
    pub fn stop(&mut self) {
        if let Some(cancel) = self.cancel.take() {
            cancel.cancel();
        }

        self.running = 0;
    }
}

impl Drop for BackendServiceSupervisor {
    /// Last resort for a teardown path that never ran: dropping the supervisor must not leave
    /// detached loops holding a live token.
    fn drop(&mut self) {
        self.stop();
    }
}
