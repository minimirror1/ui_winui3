use std::io;
use std::path::PathBuf;

use serde::{Deserialize, Serialize};

use crate::RegistryStyle;

#[cfg(any(not(windows), test))]
mod simulated;
#[cfg(windows)]
mod windows;

#[cfg(any(not(windows), test))]
pub use simulated::SimulatedDesktop;

/// The desktop this build talks to.
#[cfg(windows)]
pub type SystemDesktop = windows::WindowsDesktop;
/// The desktop this build talks to: a recording stand-in off Windows.
#[cfg(not(windows))]
pub type SystemDesktop = SimulatedDesktop;

/// The wallpaper as Windows keeps it. An empty `path` is "no picture" (a solid colour).
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopState {
    pub path: String,
    pub style: RegistryStyle,
}

/// Size in physical pixels.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Monitor {
    pub width: u32,
    pub height: u32,
}

/// Used when the real size is unknown, and off Windows.
pub const FALLBACK_MONITOR: Monitor = Monitor {
    width: 1920,
    height: 1080,
};

pub trait Desktop {
    fn supported(&self) -> bool;
    /// Whether an administrator policy fixes the wallpaper.
    fn policy_locked(&self) -> bool;
    fn primary_monitor(&self) -> Monitor;
    fn read(&self) -> io::Result<DesktopState>;
    fn apply(&self, state: &DesktopState) -> io::Result<()>;
    /// The system's own copy of the picture on screen, for when the file at the path is gone.
    fn cached_picture(&self) -> Option<PathBuf>;
}
