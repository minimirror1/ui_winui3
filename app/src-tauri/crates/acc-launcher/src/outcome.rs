//! How the app's process ended. Later slices read this to count crashes (fast non-zero exit or
//! killed) and to spot the install handoff (`acc_update::EXIT_INSTALL_UPDATE`); 4a only logs it
//! and propagates the code.

use std::fmt;
use std::process::ExitStatus;
use std::time::Duration;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Exit {
    /// The process exited with this code (on Windows also when something terminated it).
    Code(i32),
    /// Unix only: the process was killed by this signal.
    Signal(i32),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ChildOutcome {
    pub pid: u32,
    pub exit: Exit,
    /// From spawn to the end of `wait`.
    pub lifetime: Duration,
}

impl ChildOutcome {
    pub fn from_status(pid: u32, status: ExitStatus, lifetime: Duration) -> Self {
        let exit = match status.code() {
            Some(code) => Exit::Code(code),
            None => Exit::Signal(signal_of(status)),
        };
        Self {
            pid,
            exit,
            lifetime,
        }
    }

    /// Whether the process was killed rather than exiting by itself.
    pub fn killed(&self) -> bool {
        matches!(self.exit, Exit::Signal(_))
    }

    /// The code the launcher exits with: the app's own, or `128 + signal` as shells report it.
    pub fn exit_code(&self) -> i32 {
        match self.exit {
            Exit::Code(code) => code,
            Exit::Signal(signal) => 128 + signal,
        }
    }
}

#[cfg(unix)]
fn signal_of(status: ExitStatus) -> i32 {
    use std::os::unix::process::ExitStatusExt;
    status.signal().unwrap_or(0)
}

/// Windows always has a code, so `from_status` never gets here.
#[cfg(not(unix))]
fn signal_of(_status: ExitStatus) -> i32 {
    0
}

impl fmt::Display for ChildOutcome {
    /// The `exit` line in `launcher.log`.
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "exit pid={} ", self.pid)?;
        match self.exit {
            Exit::Code(code) => write!(f, "code={code}")?,
            Exit::Signal(signal) => write!(f, "signal={signal} killed")?,
        }
        write!(f, " lifetime={:.3}s", self.lifetime.as_secs_f64())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn outcome(exit: Exit, millis: u64) -> ChildOutcome {
        ChildOutcome {
            pid: 42,
            exit,
            lifetime: Duration::from_millis(millis),
        }
    }

    #[test]
    fn a_code_is_propagated_unchanged() {
        for code in [0, 1, 3, acc_update::EXIT_INSTALL_UPDATE, -1] {
            let o = outcome(Exit::Code(code), 10);
            assert_eq!(o.exit_code(), code);
            assert!(!o.killed());
        }
    }

    #[test]
    fn a_signal_maps_to_128_plus_signal_and_counts_as_killed() {
        let o = outcome(Exit::Signal(9), 10);
        assert_eq!(o.exit_code(), 137);
        assert!(o.killed());
    }

    #[test]
    fn log_line_names_pid_exit_and_lifetime() {
        assert_eq!(
            outcome(Exit::Code(3), 1234).to_string(),
            "exit pid=42 code=3 lifetime=1.234s"
        );
        assert_eq!(
            outcome(Exit::Signal(6), 5).to_string(),
            "exit pid=42 signal=6 killed lifetime=0.005s"
        );
    }

    #[cfg(unix)]
    #[test]
    fn from_status_reads_codes_and_signals() {
        use std::os::unix::process::ExitStatusExt;
        let d = Duration::from_secs(1);
        // Raw wait statuses: exit code in the high byte, signal number in the low bits.
        assert_eq!(
            ChildOutcome::from_status(1, ExitStatus::from_raw(3 << 8), d).exit,
            Exit::Code(3)
        );
        assert_eq!(
            ChildOutcome::from_status(1, ExitStatus::from_raw(9), d).exit,
            Exit::Signal(9)
        );
    }
}
