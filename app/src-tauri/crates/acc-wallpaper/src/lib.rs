//! Windows desktop wallpaper from one photo (설정 › 바탕화면): validate and store the photo, back up
//! the wallpaper from before ACC once, apply, change the fit, restore.
//!
//! [`WallpaperService`] holds the rules and is plain Rust over a storage folder and the [`Desktop`]
//! trait, so it is unit-tested on any OS with a temp folder. Only `platform/windows.rs` calls Win32;
//! elsewhere [`platform::SystemDesktop`] is a simulation that records the "wallpaper" in a file.

mod backup;
mod error;
mod fit;
mod photo;
pub mod platform;
mod service;
mod store;

pub use error::WallpaperError;
pub use fit::{FitMode, RegistryStyle};
pub use platform::{Desktop, DesktopState, Monitor, SystemDesktop};
pub use service::{CurrentWallpaper, Status, WallpaperService};

/// Folder under the app's local data directory that holds everything this crate writes.
pub const STORAGE_DIR: &str = "wallpaper";
