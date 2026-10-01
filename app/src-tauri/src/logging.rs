//! `tracing` + `tracing-appender` file logging — `docs/architecture.md` §7.2 item 1.
//!
//! WinUI never had this: `XBeeService.OnLog`/`OnError` had no subscriber, so CRC failures, NACK
//! round exhaustion, session timeouts and port errors were discarded (§7.1). The transport-layer
//! crates (`acc-link`/`acc-xbee`) now raise `tracing` events for those; this module is just the
//! sink — a single daily-rolling file under `app_log_dir()`, so field debugging has something to
//! read after the fact.

use std::path::{Path, PathBuf};

use tracing_appender::non_blocking::WorkerGuard;
use tracing_appender::rolling::{Builder, Rotation};
use tracing_subscriber::EnvFilter;

/// Log files live in their own subdirectory, siblings to the three settings files
/// `acc_core::paths::SettingsPaths` names — rotation renames `acc.log` daily, which should not
/// share a directory with files an unrelated reader opens by exact name.
const LOG_DIR_NAME: &str = "logs";

/// `docs/architecture.md` §7.2: "보존 7~14일". `tracing-appender` prunes the oldest file past
/// this count on each roll.
const MAX_LOG_FILES: usize = 14;

/// `ACC_LOG` — the env var that overrides the default level.
const LEVEL_ENV_VAR: &str = "ACC_LOG";

/// Where the rolling log file lives, given the same `data_dir` `AppState` is built from.
pub fn app_log_dir(data_dir: &Path) -> PathBuf {
    data_dir.join(LOG_DIR_NAME)
}

/// Installs the global `tracing` subscriber: a daily-rolling `acc.log` under
/// `app_log_dir(data_dir)`, default level `info` (`debug` when `diagnostic` is set), overridable
/// with `ACC_LOG` (e.g. `ACC_LOG=acc_xbee=trace`).
///
/// Returns the [`WorkerGuard`] the non-blocking writer needs kept alive for the process
/// lifetime — dropping it stops the background flush thread.
pub fn init(data_dir: &Path, diagnostic: bool) -> std::io::Result<WorkerGuard> {
    let dir = app_log_dir(data_dir);
    std::fs::create_dir_all(&dir)?;

    let appender = Builder::new()
        .rotation(Rotation::DAILY)
        .filename_prefix("acc")
        .filename_suffix("log")
        .max_log_files(MAX_LOG_FILES)
        .build(&dir)
        .map_err(std::io::Error::other)?;
    let (writer, guard) = tracing_appender::non_blocking(appender);

    let default_level = if diagnostic { "debug" } else { "info" };
    let filter = std::env::var(LEVEL_ENV_VAR)
        .ok()
        .map(EnvFilter::new)
        .unwrap_or_else(|| EnvFilter::new(default_level));

    tracing_subscriber::fmt()
        .with_writer(writer)
        .with_ansi(false)
        .with_env_filter(filter)
        .init();

    Ok(guard)
}
