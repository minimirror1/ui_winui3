//! A pretend PC: tests script it, and `tauri dev` on Linux/macOS runs on it.

use std::net::Ipv4Addr;
use std::path::PathBuf;
use std::sync::{Mutex, MutexGuard, PoisonError};

use super::System;
use crate::adapters::{default_route, Adapter, AdapterKind};
use crate::elevate::{Outcome, Reply, Task};
use crate::firewall::{
    blocks, FirewallSnapshot, ObservedRule, EVERY_PROFILE, PROTOCOL_TCP, REMOTE_ADDRESSES,
    RULE_NAME,
};
use crate::wifi::{Password, Security, WifiConnection, WifiProfile};

/// What the pretend user answers to the next UAC prompts.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Answer {
    Accept,
    /// Anything that is not [`Outcome::Done`].
    Refuse(Outcome),
}

#[derive(Debug, Clone)]
pub struct State {
    pub supported: bool,
    pub app_exe: PathBuf,
    pub firewall: Result<FirewallSnapshot, String>,
    pub adapters: Vec<Adapter>,
    pub default_route: Option<Ipv4Addr>,
    pub wifi: WifiConnection,
    /// What an administrator can read.
    pub wifi_password: Result<Password, String>,
    pub answer: Answer,
    /// Every UAC prompt shown so far.
    pub prompts: Vec<Task>,
}

#[derive(Debug)]
pub struct SimulatedSystem(Mutex<State>);

impl Default for SimulatedSystem {
    /// Firewall on and no rule yet; Wi-Fi connected with its password locked.
    fn default() -> Self {
        Self(Mutex::new(State {
            supported: true,
            app_exe: r"C:\ACC\animatronics-control-center.exe".into(),
            firewall: Ok(FirewallSnapshot {
                enabled: true,
                inbound: Vec::new(),
            }),
            adapters: vec![Adapter {
                name: "Wi-Fi".to_owned(),
                kind: AdapterKind::Wifi,
                address: Ipv4Addr::LOCALHOST,
            }],
            default_route: None,
            wifi: WifiConnection::Connected(WifiProfile {
                ssid: "Store-WiFi".to_owned(),
                name: "Store-WiFi".to_owned(),
                security: Security::Wpa2,
                hidden: false,
                fingerprint: "simulated-1".to_owned(),
                password: None,
            }),
            wifi_password: Ok(Password("simulated-password".to_owned())),
            answer: Answer::Accept,
            prompts: Vec::new(),
        }))
    }
}

impl SimulatedSystem {
    /// The same PC at this computer's real address, so a phone can open the page during `tauri dev`.
    pub fn for_development() -> Self {
        let system = Self::default();
        {
            let mut state = system.state();
            state.supported = cfg!(debug_assertions);
            state.default_route = default_route();
            if let Some(address) = state.default_route {
                state.adapters[0].address = address;
            }
        }
        system
    }

    pub fn state(&self) -> MutexGuard<'_, State> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

impl System for SimulatedSystem {
    fn supported(&self) -> bool {
        self.state().supported
    }

    fn app_exe(&self) -> PathBuf {
        self.state().app_exe.clone()
    }

    fn firewall(&self) -> Result<FirewallSnapshot, String> {
        self.state().firewall.clone()
    }

    fn adapters(&self) -> Vec<Adapter> {
        self.state().adapters.clone()
    }

    fn default_route(&self) -> Option<Ipv4Addr> {
        self.state().default_route
    }

    fn wifi(&self) -> WifiConnection {
        self.state().wifi.clone()
    }

    fn elevate(&self, task: &Task) -> Outcome {
        let mut state = self.state();
        state.prompts.push(task.clone());
        if let Answer::Refuse(outcome) = &state.answer {
            return outcome.clone();
        }
        let exe = state.app_exe.clone();
        let firewall = task.firewall_port.map(|port| {
            let snapshot = state.firewall.as_mut().map_err(|error| error.clone())?;
            snapshot
                .inbound
                .retain(|rule| rule.name != RULE_NAME && !blocks(rule, &exe));
            snapshot.inbound.push(ObservedRule {
                name: RULE_NAME.to_owned(),
                enabled: true,
                allow: true,
                protocol: PROTOCOL_TCP,
                local_ports: port.to_string(),
                remote_addresses: REMOTE_ADDRESSES.to_owned(),
                profiles: EVERY_PROFILE,
                application: exe.to_string_lossy().into_owned(),
            });
            Ok(())
        });
        Outcome::Done(Reply {
            firewall,
            password: task
                .wifi_profile
                .is_some()
                .then(|| state.wifi_password.clone()),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::firewall::{classify, Firewall, RuleSpec};

    fn firewall(system: &SimulatedSystem, port: u16) -> Firewall {
        let spec = RuleSpec {
            exe: system.app_exe(),
            port,
        };
        classify(&system.firewall().unwrap(), &spec)
    }

    #[test]
    fn accepting_the_prompt_opens_the_port_and_clears_block_rules() {
        let system = SimulatedSystem::default();
        assert_eq!(firewall(&system, 48123), Firewall::Missing);
        let exe = system.app_exe().to_string_lossy().into_owned();
        system
            .state()
            .firewall
            .as_mut()
            .unwrap()
            .inbound
            .push(ObservedRule {
                name: "auto".to_owned(),
                enabled: true,
                application: exe,
                ..ObservedRule::default()
            });
        assert!(matches!(firewall(&system, 48123), Firewall::Blocked { .. }));

        let task = Task {
            firewall_port: Some(48123),
            wifi_profile: None,
        };
        assert!(matches!(system.elevate(&task), Outcome::Done(_)));
        assert_eq!(firewall(&system, 48123), Firewall::Allowed);
        // An update that moves the app needs a new permission.
        system.state().app_exe = r"C:\Elsewhere\animatronics-control-center.exe".into();
        assert!(matches!(firewall(&system, 48123), Firewall::Stale { .. }));
    }

    #[test]
    fn refusing_the_prompt_changes_nothing() {
        let system = SimulatedSystem::default();
        system.state().answer = Answer::Refuse(Outcome::Cancelled);
        let task = Task {
            firewall_port: Some(48123),
            wifi_profile: Some("Store-WiFi".to_owned()),
        };
        assert_eq!(system.elevate(&task), Outcome::Cancelled);
        assert_eq!(firewall(&system, 48123), Firewall::Missing);
    }
}
