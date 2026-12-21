//! Persistent PC-side lifecycle, adapter selection and the independent LAN firewall rule.
use crate::{
    accounts::{close, Accounts},
    host::Host,
    server::{self, Identity, Options, Server},
    mdns::Advertisement,
    Settings, SystemClock,
};
use acc_winperm::{Firewall, LanWebFirewall, MultiRuleSpec, Outcome, System, Task};
use serde::Serialize;
use std::{
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub phase: String,
    pub port: Option<u16>,
    pub addresses: Vec<String>,
    pub fallback_from: Option<u16>,
    pub error: Option<String>,
}
impl Default for Status {
    fn default() -> Self {
        Self {
            phase: "disabled".into(),
            port: None,
            addresses: vec![],
            fallback_from: None,
            error: None,
        }
    }
}
pub struct Service {
    pub accounts: Arc<Accounts>,
    dir: PathBuf,
    settings: Mutex<Settings>,
    status: Mutex<Status>,
    server: tokio::sync::Mutex<Option<Server>>,
    mdns: Mutex<Option<Advertisement>>,
    host: Arc<dyn Host>,
    system: Arc<dyn System>,
}
impl Service {
    pub fn new(dir: &Path, host: Arc<dyn Host>, system: Arc<dyn System>) -> Self {
        Self {
            accounts: Arc::new(Accounts::open(dir, Arc::new(SystemClock))),
            dir: dir.into(),
            settings: Mutex::new(Settings::load(dir)),
            status: Mutex::new(Status::default()),
            server: tokio::sync::Mutex::new(None),
            mdns: Mutex::new(None),
            host,
            system,
        }
    }
    pub fn settings(&self) -> Settings {
        self.settings.lock().unwrap().clone()
    }
    pub fn status(&self) -> Status {
        self.status.lock().unwrap().clone()
    }
    pub fn firewall(&self) -> Firewall {
        let spec = MultiRuleSpec::lan_web(self.system.app_exe(), self.settings().port_candidates());
        match self.system.firewall() {
            Ok(snapshot) => acc_winperm::firewall::classify_multi(&snapshot, &spec),
            Err(detail) => Firewall::Unknown { detail },
        }
    }
    pub fn allow_firewall(&self) -> Result<Firewall, String> {
        let outcome = self.system.elevate(&Task {
            lan_web: Some(LanWebFirewall::V1 {
                custom_port: self.settings().custom_port,
            }),
            ..Task::default()
        });
        match outcome {
            Outcome::Done(reply) => reply.lan_web.ok_or("missing firewall reply")??,
            other => return Err(format!("{other:?}")),
        }
        Ok(self.firewall())
    }
    pub async fn configure(&self, settings: Settings) -> Result<Status, String> {
        settings.validate().map_err(|e| e.to_string())?;
        let mut running = self.server.lock().await;
        settings.save(&self.dir).map_err(|e| e.to_string())?;
        *self.settings.lock().unwrap() = settings.clone();
        if let Some(server) = running.take() {
            self.mdns.lock().unwrap().take();
            self.status.lock().unwrap().phase = "stopping".into();
            self.accounts.end_all_sessions(close::SERVER_STOPPING);
            server.shutdown().await;
            self.accounts
                .audit(crate::AuditEntry::new("server_stopped"));
        }
        *self.status.lock().unwrap() = Status::default();
        if !settings.enabled {
            return Ok(self.status());
        }
        self.status.lock().unwrap().phase = "preflight".into();
        if !self.system.supported() {
            self.status.lock().unwrap().phase = "unsupported".into();
            return Ok(self.status());
        }
        // Preflight is read-only; elevation is an explicit PC command and never a boot prompt.
        if !self.firewall().lets_the_phone_in() {
            self.status.lock().unwrap().phase = "needsFirewall".into();
            return Ok(self.status());
        }
        self.status.lock().unwrap().phase = "starting".into();
        let adapters = self.system.adapters();
        let addresses = if settings.all_adapters {
            adapters.iter().map(|a| a.address).collect::<Vec<_>>()
        } else {
            acc_winperm::adapters::choose(
                &adapters,
                settings.adapter.as_deref(),
                self.system.default_route(),
            )
            .map(|a| vec![a.address])
            .unwrap_or_default()
        };
        let mut addresses = addresses;
        if !addresses.is_empty() && !addresses.contains(&std::net::Ipv4Addr::LOCALHOST) {
            addresses.push(std::net::Ipv4Addr::LOCALHOST);
        }
        addresses.dedup();
        let result = server::bind(&addresses, &settings.port_candidates())
            .map_err(|e| e.to_string())
            .and_then(|bound| {
                Server::start(
                    &tokio::runtime::Handle::current(),
                    bound,
                    self.host.clone(),
                    self.accounts.clone(),
                    Arc::new(SystemClock),
                    Options::default(),
                    Identity {
                        pc_number: settings.pc_number,
                        address: addresses.first().copied(),
                        instance_id: settings.instance_id.clone(),
                    },
                )
                .map_err(|e| e.to_string())
            });
        match result {
            Ok(server) => {
                *self.status.lock().unwrap() = Status {
                    phase: "running".into(),
                    port: Some(server.port),
                    addresses: server
                        .addresses
                        .iter()
                        .map(|a| format!("http://{a}"))
                        .collect(),
                    fallback_from: server.fallback_from,
                    error: None,
                };
                self.accounts.audit(
                    crate::AuditEntry::new("server_started")
                        .detail(serde_json::json!({"port": server.port})),
                );
                if server.fallback_from.is_some() {
                    self.accounts
                        .audit(crate::AuditEntry::new("server_port_fallback").detail(
                            serde_json::json!({"port": server.port, "from": server.fallback_from}),
                        ));
                }
                *running = Some(server);
                // mDNS is deliberately best-effort: an IP URL remains usable if multicast is
                // unavailable on a restrictive adapter.
                if let Some(address) = addresses.iter().copied().find(|a| *a != std::net::Ipv4Addr::LOCALHOST) {
                    match Advertisement::register(settings.pc_number, &settings.instance_id, address, self.status().port.unwrap_or(80), &self.host.app_version(), &self.host.pc_name(), self.host.state().devices.len()) {
                        Ok(advertisement) => *self.mdns.lock().unwrap() = Some(advertisement),
                        Err(error) => tracing::warn!(%error, "lan-web: mDNS advertisement unavailable"),
                    }
                }
                Ok(self.status())
            }
            Err(error) => {
                *self.status.lock().unwrap() = Status {
                    phase: "failed".into(),
                    error: Some(error.clone()),
                    ..Status::default()
                };
                Err(error)
            }
        }
    }
}
