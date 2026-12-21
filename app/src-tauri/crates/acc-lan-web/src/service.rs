//! Persistent PC-side lifecycle, adapter selection and the independent LAN firewall rule.
use crate::{
    accounts::{close, Accounts},
    host::Host,
    mdns::Advertisement,
    server::{self, Identity, Options, Server},
    Settings, SystemClock,
};
use acc_winperm::{Firewall, LanWebFirewall, MultiRuleSpec, Outcome, System, Task};
use serde::Serialize;
use std::{
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::Duration,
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
    watcher_started: AtomicBool,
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
            watcher_started: AtomicBool::new(false),
        }
    }
    /// Adapter polling is deliberately small and platform-neutral. On a DHCP/Wi-Fi change the
    /// old listeners close, mDNS is withdrawn, and the normal bind/QR path runs again.
    /// Takes the runtime because Tauri's `setup` calls this from outside one.
    pub fn start_network_watcher(self: &Arc<Self>, runtime: &tokio::runtime::Handle) {
        if self.watcher_started.swap(true, Ordering::SeqCst) {
            return;
        }
        let service = Arc::clone(self);
        runtime.spawn(async move {
            let mut last = Vec::new();
            loop {
                tokio::time::sleep(Duration::from_secs(5)).await;
                let now: Vec<_> = service
                    .system
                    .adapters()
                    .into_iter()
                    .map(|a| (a.name, a.address))
                    .collect();
                if !last.is_empty() && now != last && service.settings().enabled {
                    service
                        .accounts
                        .audit(crate::AuditEntry::new("server_rebind"));
                    let settings = service.settings();
                    let _ = service.configure(settings).await;
                }
                last = now;
                service.refresh_peers().await;
            }
        });
    }
    pub fn settings(&self) -> Settings {
        self.settings.lock().unwrap().clone()
    }
    pub fn status(&self) -> Status {
        self.status.lock().unwrap().clone()
    }
    pub fn peers(&self) -> Vec<crate::peers::Peer> {
        self.server
            .try_lock()
            .ok()
            .and_then(|server| server.as_ref().map(Server::peers))
            .unwrap_or_default()
    }
    /// Probes with the server unlocked, so a slow peer never holds up [`Self::configure`].
    pub async fn refresh_peers(&self) {
        let table = self
            .server
            .try_lock()
            .ok()
            .and_then(|server| server.as_ref().map(Server::peer_table));
        if let Some(table) = table {
            table.refresh().await;
        }
    }
    /// Settings UI uses this before applying a number. Existing live peers are rechecked first;
    /// when two PCs start together the instance-id ordering gives both sides the same answer.
    pub async fn probe_pc_number(
        &self,
        number: u8,
    ) -> (bool, Option<crate::peers::Peer>, Option<u8>) {
        self.refresh_peers().await;
        let peers = self.peers();
        let ours = self.settings().instance_id;
        let conflict = peers
            .iter()
            .find(|p| {
                p.online && p.pc == number && p.id != ours && !crate::peers::wins_tie(&ours, &p.id)
            })
            .cloned();
        let suggested = crate::peers::suggest_next(peers.iter().filter(|p| p.online).map(|p| p.pc));
        (conflict.is_none(), conflict, suggested)
    }
    pub fn qr_svg(url: &str) -> Option<String> {
        let code = qrcodegen::QrCode::encode_text(url, qrcodegen::QrCodeEcc::Medium).ok()?;
        let quiet = 4;
        let side = code.size() + quiet * 2;
        let mut path = String::new();
        for y in 0..code.size() {
            for x in 0..code.size() {
                if code.get_module(x, y) {
                    path.push_str(&format!("M{} {}h1v1h-1z", x + quiet, y + quiet));
                }
            }
        }
        Some(format!("<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 {side} {side}\" shape-rendering=\"crispEdges\"><path fill=\"#fff\" d=\"M0 0h{side}v{side}H0z\"/><path fill=\"#000\" d=\"{path}\"/></svg>"))
    }
    pub fn firewall(&self) -> Firewall {
        let spec = MultiRuleSpec::lan_web(self.system.app_exe(), self.settings().port_candidates());
        match self.system.firewall() {
            Ok(snapshot) => acc_winperm::firewall::classify_multi(&snapshot, &spec),
            Err(detail) => Firewall::Unknown { detail },
        }
    }
    /// The same eligible LAN adapters shown by the wallpaper settings. This is read-only and
    /// lets the PC tab select the address that the listener/QR should use.
    pub fn adapters(&self) -> Vec<acc_winperm::adapters::Adapter> {
        self.system.adapters()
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
                if let Some(address) = addresses
                    .iter()
                    .copied()
                    .find(|a| *a != std::net::Ipv4Addr::LOCALHOST)
                {
                    match Advertisement::register(
                        settings.pc_number,
                        &settings.instance_id,
                        address,
                        self.status().port.unwrap_or(80),
                        &self.host.app_version(),
                        &self.host.pc_name(),
                        self.host.state().devices.len(),
                    ) {
                        Ok(advertisement) => *self.mdns.lock().unwrap() = Some(advertisement),
                        Err(error) => {
                            tracing::warn!(%error, "lan-web: mDNS advertisement unavailable")
                        }
                    }
                }
                // DNS-SD delivers answers asynchronously. Give the initial browse window the
                // RFC-sized two seconds, then withdraw our advertisement if we lost the stable
                // instance-id tie break. The HTTP listener stays available through its IP QR.
                tokio::time::sleep(Duration::from_secs(2)).await;
                // A beacon/mDNS announcement is only a lead: the duplicate decision uses the
                // identity probe too, just as the PC-number button does.
                self.refresh_peers().await;
                if let Some(peer) = running.as_ref().and_then(|s| {
                    s.peers().into_iter().find(|p| {
                        p.online
                            && p.pc == settings.pc_number
                            && p.id != settings.instance_id
                            && !crate::peers::wins_tie(&settings.instance_id, &p.id)
                    })
                }) {
                    self.mdns.lock().unwrap().take();
                    let mut status = self.status.lock().unwrap();
                    status.error = Some(format!("mdns_conflict:{}", peer.ip));
                    self.accounts
                        .audit(crate::AuditEntry::new("mdns_conflict").detail(
                            serde_json::json!({"peer": peer.ip, "pc": settings.pc_number}),
                        ));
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{dev::SimHost, peers::Peer};
    use std::net::{Ipv4Addr, TcpListener};

    #[tokio::test(flavor = "multi_thread")]
    async fn disable_completes_while_a_slow_peer_is_being_probed() {
        let dir = tempfile::tempdir().unwrap();
        let service = Arc::new(Service::new(
            dir.path(),
            Arc::new(SimHost::default()),
            Arc::new(acc_winperm::SimulatedSystem::default()),
        ));
        service.allow_firewall().unwrap();
        let settings = Settings {
            enabled: true,
            ..Default::default()
        };
        let status = service.configure(settings.clone()).await.unwrap();
        assert_eq!(status.phase, "running");
        let slow = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let port = slow.local_addr().unwrap().port();
        let table = service.server.lock().await.as_ref().map(Server::peer_table);
        table
            .unwrap()
            .upsert(Peer::new(2, Ipv4Addr::LOCALHOST, port, "slow"));
        let probing = tokio::spawn({
            let service = service.clone();
            async move { service.refresh_peers().await }
        });
        // Once accepted, the probe is waiting on a peer that never answers.
        let _held = tokio::task::spawn_blocking(move || slow.accept().unwrap())
            .await
            .unwrap();
        let status = service
            .configure(Settings {
                enabled: false,
                ..settings
            })
            .await
            .unwrap();
        assert_eq!(status.phase, "disabled");
        assert!(!probing.is_finished(), "disable waited for the probe");
        probing.await.unwrap();
    }
}
