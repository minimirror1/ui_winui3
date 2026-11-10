//! Pure update logic for ACC, shared by the app and the (later) launcher. No Tauri, no async,
//! no network unless the optional `http` feature is on. See `README.md`.

pub mod config;
pub mod endpoints;
pub mod fsutil;
pub mod handoff;
pub mod history;
#[cfg(feature = "http")]
pub mod http;
pub mod launch_state;
pub mod manifest;
pub mod policy;
pub mod safe_mode;
pub mod scheduler;
pub mod session;
pub mod signature;
pub mod snapshot;
pub mod status;
#[cfg(test)]
mod testkit;

/// Re-exported so the app's glue does not need its own `semver` dependency (and cannot drift from the
/// version type this crate's policy compares).
pub use semver::Version;

/// The app's exit code for "an update is downloaded, install it", read by `acc-launcher`
/// (`EX_TEMPFAIL` in sysexits terms). Before exiting with it the app stages the installer with
/// [`handoff::stage`].
pub const EXIT_INSTALL_UPDATE: i32 = 75;
