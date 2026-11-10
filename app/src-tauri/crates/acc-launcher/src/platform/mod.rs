//! The one OS-specific piece of 4a: tying the app's lifetime to the launcher's.
//!
//! `contain(&child) -> io::Result<Containment>`; the child is killed when the returned value is
//! dropped *or the launcher dies* (Windows job object). Elsewhere it is a no-op.

#[cfg(windows)]
mod windows;
#[cfg(windows)]
pub use self::windows::contain;

#[cfg(not(windows))]
mod other;
#[cfg(not(windows))]
pub use self::other::contain;
