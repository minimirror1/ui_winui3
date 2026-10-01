//! The time seam. Everything above [`crate::transport`] reads the clock through this trait, so
//! a test can run a 30-second session timeout in microseconds.
//!
//! C# spends time three ways in this layer: `DateTime.UtcNow` for session ages,
//! `Task.Delay`/`Thread.Sleep` for fragment pacing, and `CancellationTokenSource` deadlines.
//! `acc-link` already took the first as a [`Millis`] argument; this trait supplies both it and
//! the sleeps.

use std::time::{Duration, Instant};

use acc_link::session::Millis;

/// A monotonic millisecond clock that can also pause the caller.
pub trait Clock {
    /// Milliseconds since an arbitrary origin — the `DateTime.UtcNow` that
    /// [`acc_link`] compares session timestamps against. Must be non-decreasing.
    fn now_ms(&self) -> Millis;

    /// `Task.Delay` / `Thread.Sleep`. A zero duration returns immediately.
    fn sleep_ms(&self, duration_ms: u64);
}

/// Wall clock and real sleeps.
#[derive(Debug, Clone)]
pub struct SystemClock {
    origin: Instant,
}

impl Default for SystemClock {
    fn default() -> Self {
        Self::new()
    }
}

impl SystemClock {
    /// Start the clock at 0.
    #[must_use]
    pub fn new() -> Self {
        Self {
            origin: Instant::now(),
        }
    }
}

impl Clock for SystemClock {
    fn now_ms(&self) -> Millis {
        // `Instant` is monotonic, and a session that has been alive for 2^64 ms is not a case
        // worth handling, so the truncating cast is safe.
        self.origin.elapsed().as_millis() as u64
    }

    fn sleep_ms(&self, duration_ms: u64) {
        if duration_ms > 0 {
            std::thread::sleep(Duration::from_millis(duration_ms));
        }
    }
}
