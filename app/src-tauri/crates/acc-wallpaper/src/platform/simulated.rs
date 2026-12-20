use std::io;
use std::path::{Path, PathBuf};

use super::{Desktop, DesktopState, Monitor, FALLBACK_MONITOR};
use crate::store::{read_json, write_json};

/// Stands in for the Windows desktop in development on other systems: "applying" records the path
/// and style in `simulated-desktop.json`. Nothing on screen changes, so a release build reports
/// itself unsupported instead.
#[derive(Debug, Clone)]
pub struct SimulatedDesktop {
    record: PathBuf,
}

impl SimulatedDesktop {
    pub fn new(storage_dir: &Path) -> Self {
        Self {
            record: storage_dir.join("simulated-desktop.json"),
        }
    }
}

impl Desktop for SimulatedDesktop {
    fn supported(&self) -> bool {
        cfg!(debug_assertions)
    }

    fn policy_locked(&self) -> bool {
        false
    }

    fn primary_monitor(&self) -> Monitor {
        FALLBACK_MONITOR
    }

    fn read(&self) -> io::Result<DesktopState> {
        Ok(read_json(&self.record).unwrap_or_default())
    }

    fn apply(&self, state: &DesktopState) -> io::Result<()> {
        write_json(&self.record, state)
    }

    fn cached_picture(&self) -> Option<PathBuf> {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::FitMode;

    #[test]
    fn records_what_was_applied() {
        let dir = tempfile::tempdir().unwrap();
        let desktop = SimulatedDesktop::new(dir.path());
        assert_eq!(desktop.read().unwrap(), DesktopState::default());

        let state = DesktopState {
            path: "/photos/a.jpg".to_owned(),
            style: FitMode::Fit.registry_style(),
        };
        desktop.apply(&state).unwrap();

        assert_eq!(SimulatedDesktop::new(dir.path()).read().unwrap(), state);
        assert_eq!(desktop.primary_monitor(), FALLBACK_MONITOR);
    }
}
