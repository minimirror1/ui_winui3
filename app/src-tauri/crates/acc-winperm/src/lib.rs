//! What the phone upload (설정 › 바탕화면) needs from Windows: is the upload port open in the
//! firewall, which network addresses does this PC have, which Wi-Fi is it on and what is its
//! password — and the one UAC prompt that can change or read what a normal user cannot.
//!
//! The rules are plain functions over plain data ([`firewall::classify`], [`wifi::parse_profile`],
//! [`adapters::choose`], [`elevate::Task`]) and are tested on any OS. [`System`] is the thin edge to
//! the OS: `platform/windows` calls COM / WLAN / ShellExecuteEx, [`SimulatedSystem`] stands in
//! elsewhere and in tests.
//!
//! Nothing here remembers that a UAC prompt was refused: every answer is read live.

pub mod adapters;
pub mod elevate;
pub mod firewall;
pub mod platform;
pub mod wifi;

pub use adapters::{Adapter, AdapterKind};
pub use elevate::{LanWebFirewall, Outcome, Task};
pub use firewall::{Firewall, FirewallSnapshot, MultiRuleSpec, RuleSpec};
pub use platform::{os, Answer, OsSystem, SimulatedSystem, System};
pub use wifi::{Password, Security, WifiConnection, WifiProfile};
