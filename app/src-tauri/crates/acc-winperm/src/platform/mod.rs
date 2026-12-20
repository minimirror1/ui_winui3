//! The edge to the operating system.

use std::net::Ipv4Addr;
use std::path::PathBuf;

use crate::adapters::Adapter;
use crate::elevate::{Outcome, Task};
use crate::firewall::FirewallSnapshot;
use crate::wifi::WifiConnection;

mod simulated;
#[cfg(windows)]
pub mod windows;

pub use simulated::{Answer, SimulatedSystem, State as SimulatedState};

/// Every call may block (COM, WLAN, a UAC prompt): run them off the async runtime.
pub trait System: Send + Sync + 'static {
    /// Whether the phone upload can work here at all.
    fn supported(&self) -> bool;
    /// The executable that listens, so the one the firewall rule must name.
    fn app_exe(&self) -> PathBuf;
    fn firewall(&self) -> Result<FirewallSnapshot, String>;
    fn adapters(&self) -> Vec<Adapter>;
    fn default_route(&self) -> Option<Ipv4Addr>;
    fn wifi(&self) -> WifiConnection;
    /// Shows the UAC prompt and waits for the helper.
    fn elevate(&self, task: &Task) -> Outcome;
}

#[cfg(windows)]
pub type OsSystem = windows::WindowsSystem;
#[cfg(not(windows))]
pub type OsSystem = SimulatedSystem;

/// This computer.
#[cfg(windows)]
pub fn os() -> OsSystem {
    windows::WindowsSystem
}

/// A pretend PC for development; release builds for other systems say "not supported".
#[cfg(not(windows))]
pub fn os() -> OsSystem {
    SimulatedSystem::for_development()
}
