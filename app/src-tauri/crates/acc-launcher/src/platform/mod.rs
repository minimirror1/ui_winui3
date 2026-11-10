//! The OS-specific pieces: tying the app's lifetime to the launcher's (4a), and telling the
//! operator that the launcher gave up (4d).
//!
//! `contain(&child) -> io::Result<Containment>`; the child is killed when the returned value is
//! dropped *or the launcher dies* (Windows job object). Elsewhere it is a no-op.
//!
//! `alert(text)`: a message box on Windows (release builds have no console), stderr elsewhere.
//!
//! `check_job_object()`: creates and drops a job like `contain`'s, for `--self-test` (4f). Always
//! `Ok` elsewhere.
//!
//! Windows only: `read_reg_sz(hive, subkey, value)`, for the WebView2 probe (4e).

#[cfg(windows)]
mod windows;
#[cfg(windows)]
pub use self::windows::{alert, check_job_object, contain, read_reg_sz};

#[cfg(not(windows))]
mod other;
#[cfg(not(windows))]
pub use self::other::{alert, check_job_object, contain};
