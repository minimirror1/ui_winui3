//! "A launcher is supervising the app right now": an OS file lock on `<data_dir>/launcher.lock`,
//! held for as long as `supervise` runs. `--check-only` uses it to decide whether it may install
//! directly. The OS releases the lock when the holder dies, so a crashed launcher leaves nothing
//! stale behind. An app started without the launcher holds no lock. The app probes it too
//! (`acc_update::handoff::install_route`) before it hands an update off with exit 75.

use std::fs::{File, OpenOptions, TryLockError};
use std::io;
use std::path::Path;

pub use acc_update::handoff::SUPERVISOR_LOCK_FILE;

/// Held lock; released on drop.
#[derive(Debug)]
pub struct SupervisorLock {
    file: File,
}

/// Unlocks explicitly instead of relying on the close. On Unix the lock belongs to the open file
/// description, and a child forked by another thread of this process (std `Command`) shares that
/// description until it execs (`O_CLOEXEC` closes it only then). Closing our fd alone left the
/// lock held for that window, so a re-acquire right after `supervise` returned could see
/// `WouldBlock` (the flaky `handoff.rs` lock test). `flock(LOCK_UN)` releases it for every sharer.
impl Drop for SupervisorLock {
    fn drop(&mut self) {
        let _ = self.file.unlock();
    }
}

/// `Ok(None)` when another process holds the lock.
pub fn try_acquire(data_dir: &Path) -> io::Result<Option<SupervisorLock>> {
    std::fs::create_dir_all(data_dir)?;
    let file = OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .open(data_dir.join(SUPERVISOR_LOCK_FILE))?;
    match file.try_lock() {
        Ok(()) => Ok(Some(SupervisorLock { file })),
        Err(TryLockError::WouldBlock) => Ok(None),
        Err(TryLockError::Error(e)) => Err(e),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn one_holder_at_a_time_and_released_on_drop() {
        let dir = tempfile::tempdir().unwrap();
        let held = try_acquire(dir.path()).unwrap();
        assert!(held.is_some());
        assert!(try_acquire(dir.path()).unwrap().is_none());
        drop(held);
        assert!(try_acquire(dir.path()).unwrap().is_some());
    }
}
