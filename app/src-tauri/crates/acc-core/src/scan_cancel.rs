//! Cancellation for the dashboard's device scan (`device_scan` in the app crate).
//!
//! A scan pings up to 254 ids one after another while holding the one serial port, so without a
//! way to stop it every other command waits for up to N × the response timeout. The cancel has to
//! live **outside** the port lock (the scan holds that lock for its whole run), so it is a plain
//! atomic flag here, shared through `AppState`.
//!
//! Each run installs its own flag ([`ScanCancel::begin`]) and the cancel command flags whichever
//! run is installed ([`ScanCancel::request_cancel`]). A run is installed *before* it waits for the
//! port, so a cancel pressed while the scan is still queued behind another command is not lost;
//! and a cancel pressed while idle flags nothing, so it can never stop the *next* scan.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

/// The slot for the one scan that may be running.
#[derive(Debug, Default)]
pub struct ScanCancel {
    current: Mutex<Option<Arc<AtomicBool>>>,
}

impl ScanCancel {
    /// Installs a fresh, un-cancelled flag for a new run. The run stays cancellable until the
    /// returned [`ScanRun`] is dropped.
    pub fn begin(&self) -> ScanRun<'_> {
        let flag = Arc::new(AtomicBool::new(false));
        *self.current.lock().expect("scan cancel mutex poisoned") = Some(Arc::clone(&flag));
        ScanRun { owner: self, flag }
    }

    /// Asks the installed run to stop before its next ping, and reports whether there was one.
    /// `false` (idle) is not an error: the scan may have finished between the last progress event
    /// and the click.
    pub fn request_cancel(&self) -> bool {
        match &*self.current.lock().expect("scan cancel mutex poisoned") {
            Some(flag) => {
                flag.store(true, Ordering::Relaxed);
                true
            }
            None => false,
        }
    }
}

/// One scan's hold on [`ScanCancel`]. RAII so every early return uninstalls it.
#[derive(Debug)]
pub struct ScanRun<'a> {
    owner: &'a ScanCancel,
    flag: Arc<AtomicBool>,
}

impl ScanRun<'_> {
    /// Whether this run has been asked to stop. The scan loop checks it before each ping.
    pub fn is_cancelled(&self) -> bool {
        self.flag.load(Ordering::Relaxed)
    }
}

impl Drop for ScanRun<'_> {
    fn drop(&mut self) {
        let mut current = self.owner.current.lock().expect("scan cancel mutex poisoned");
        // Only uninstall our own flag — a newer run may have replaced it.
        if current.as_ref().is_some_and(|flag| Arc::ptr_eq(flag, &self.flag)) {
            *current = None;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cancel_while_idle_reports_nothing_and_does_not_reach_the_next_run() {
        let control = ScanCancel::default();

        assert!(!control.request_cancel());

        let run = control.begin();
        assert!(!run.is_cancelled());
    }

    #[test]
    fn cancel_flags_the_running_scan() {
        let control = ScanCancel::default();
        let run = control.begin();

        assert!(control.request_cancel());
        assert!(run.is_cancelled());
    }

    #[test]
    fn a_finished_run_is_no_longer_cancellable() {
        let control = ScanCancel::default();
        drop(control.begin());

        assert!(!control.request_cancel());
    }

    #[test]
    fn a_cancel_does_not_carry_over_to_the_next_run() {
        let control = ScanCancel::default();
        {
            let run = control.begin();
            control.request_cancel();
            assert!(run.is_cancelled());
        }

        let next = control.begin();
        assert!(!next.is_cancelled());
    }

    #[test]
    fn dropping_an_older_run_keeps_the_newer_one_installed() {
        let control = ScanCancel::default();
        let older = control.begin();
        let newer = control.begin();

        drop(older);

        assert!(control.request_cancel());
        assert!(newer.is_cancelled());
    }

    #[test]
    fn a_run_can_be_cancelled_from_another_thread() {
        let control = Arc::new(ScanCancel::default());
        let run = control.begin();

        let other = Arc::clone(&control);
        assert!(std::thread::spawn(move || other.request_cancel()).join().unwrap());

        assert!(run.is_cancelled());
    }
}
