//! Pure update logic for ACC, shared by the app and the (later) launcher. No Tauri, no async,
//! no network unless the optional `http` feature is on. See `README.md`.

pub mod endpoints;
mod fsutil;
#[cfg(feature = "http")]
pub mod http;
pub mod launch_state;
pub mod manifest;
pub mod policy;
pub mod signature;
#[cfg(test)]
mod testkit;
