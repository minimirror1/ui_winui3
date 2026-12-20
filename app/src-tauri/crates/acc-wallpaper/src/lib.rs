//! Windows desktop wallpaper (설정 › 바탕화면): validate and store the photo, back up the wallpaper
//! from before ACC once, apply, change the fit, restore.
//!
//! The photo is a file on this PC, or a [`collage`] of 1–6 photos a phone on the same network sends
//! to [`upload`]. [`PhoneUpload`] ties that server to the firewall check and the Wi-Fi QR.
//!
//! [`WallpaperService`] holds the rules and is plain Rust over a storage folder and the [`Desktop`]
//! trait, so it is unit-tested on any OS with a temp folder. Only `platform/windows.rs` calls Win32;
//! elsewhere [`platform::SystemDesktop`] is a simulation that records the "wallpaper" in a file.

mod backup;
pub mod collage;
mod error;
mod fit;
pub mod phone;
mod photo;
pub mod platform;
mod qr;
mod service;
mod store;
#[cfg(test)]
mod testing;
pub mod upload;

pub use acc_winperm::{os as os_system, OsSystem};
pub use error::WallpaperError;
pub use fit::{FitMode, RegistryStyle};
pub use image::RgbImage;
pub use phone::{ElevationResult, PhoneStatus, PhoneUpload, SessionStatus, SettingsChange};
pub use platform::{Desktop, DesktopState, Monitor, SystemDesktop};
pub use service::{CurrentWallpaper, Status, WallpaperService};
pub use upload::Host;

/// Folder under the app's local data directory that holds everything this crate writes.
pub const STORAGE_DIR: &str = "wallpaper";
