//! Cross-platform DNS-SD discovery plus a multicast UDP fallback. Both update one peer table.
use crate::peers::{Peer, PeerTable};
use mdns_sd::{ServiceDaemon, ServiceEvent, ServiceInfo};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    net::{IpAddr, Ipv4Addr, SocketAddrV4, UdpSocket},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    thread,
    time::Duration,
};

/// The public discovery type in the LAN-control contract. The instance/host remains acc-NN.
pub const SERVICE_TYPE: &str = "_acc-control._tcp.local.";
const BEACON_GROUP: Ipv4Addr = Ipv4Addr::new(239, 255, 42, 99);
// This deliberately shares the *number* used by the development harness's default HTTP port.
// The beacon binds UDP while the harness listener is TCP, so the two endpoints cannot conflict.
const BEACON_PORT: u16 = 48121;

pub struct Advertisement {
    daemon: ServiceDaemon,
    fullname: String,
}
impl Advertisement {
    pub fn register(
        pc: u8,
        id: &str,
        address: Ipv4Addr,
        port: u16,
        version: &str,
        name: &str,
        devices: usize,
    ) -> Result<Self, String> {
        let daemon = ServiceDaemon::new().map_err(|e| e.to_string())?;
        let host = format!("acc-{pc:02}.local.");
        let instance = format!("ACC2 acc-{pc:02} ({})", &id[..id.len().min(6)]);
        let mut txt = HashMap::new();
        txt.insert("v".into(), "1".into());
        txt.insert("pc".into(), format!("{pc:02}"));
        txt.insert("port".into(), port.to_string());
        txt.insert("id".into(), id.into());
        txt.insert("ver".into(), version.into());
        txt.insert("name".into(), url_name(name));
        txt.insert("dev".into(), devices.to_string());
        txt.insert("https".into(), "0".into());
        let info = ServiceInfo::new(
            SERVICE_TYPE,
            &instance,
            &host,
            IpAddr::V4(address),
            port,
            txt,
        )
        .map_err(|e| e.to_string())?;
        let fullname = info.get_fullname().to_owned();
        daemon.register(info).map_err(|e| e.to_string())?;
        Ok(Self { daemon, fullname })
    }
}
impl Drop for Advertisement {
    fn drop(&mut self) {
        let _ = self.daemon.unregister(&self.fullname);
        let _ = self.daemon.shutdown();
    }
}

/// Browsing and beacons run outside the app executor so they also work in the Linux harness.
pub struct Discovery {
    stop: Arc<AtomicBool>,
    workers: Vec<thread::JoinHandle<()>>,
}
impl Discovery {
    pub fn start(table: Arc<PeerTable>, ours: Beacon) -> Self {
        let stop = Arc::new(AtomicBool::new(false));
        let mut workers = Vec::new();
        if let Ok(daemon) = ServiceDaemon::new() {
            if let Ok(rx) = daemon.browse(SERVICE_TYPE) {
                let stopped = stop.clone();
                let peers = table.clone();
                let own_id = ours.id.clone();
                workers.push(thread::spawn(move || {
                    while !stopped.load(Ordering::Relaxed) {
                        if let Ok(ServiceEvent::ServiceResolved(info)) =
                            rx.recv_timeout(Duration::from_millis(250))
                        {
                            let props = info.get_properties();
                            let get = |key| {
                                props
                                    .get_property_val_str(key)
                                    .unwrap_or_default()
                                    .to_owned()
                            };
                            let pc = get("pc").parse().unwrap_or(0);
                            let id = get("id");
                            if pc != 0 && id != own_id {
                                if let Some(ip) = info.get_addresses_v4().into_iter().next() {
                                    let mut peer = Peer::new(pc, *ip, info.get_port(), id);
                                    peer.host =
                                        info.get_hostname().trim_end_matches('.').to_owned();
                                    peer.ver = get("ver");
                                    peer.name = get("name");
                                    peer.devices = get("dev").parse().unwrap_or(0);
                                    peers.upsert(peer);
                                }
                            }
                        }
                    }
                    let _ = daemon.shutdown();
                }));
            }
        }
        if let Ok(socket) = UdpSocket::bind(SocketAddrV4::new(Ipv4Addr::UNSPECIFIED, BEACON_PORT)) {
            let _ = socket.set_nonblocking(true);
            let _ = socket.join_multicast_v4(&BEACON_GROUP, &Ipv4Addr::UNSPECIFIED);
            let stopped = stop.clone();
            let peers = table.clone();
            let own_id = ours.id.clone();
            workers.push(thread::spawn(move || {
                let mut buf = [0; 1536];
                while !stopped.load(Ordering::Relaxed) {
                    match socket.recv_from(&mut buf) {
                        Ok((n, from)) => {
                            if let Ok(beacon) = serde_json::from_slice::<Beacon>(&buf[..n]) {
                                if beacon.id != own_id {
                                    peers.upsert(beacon.peer(from.ip()));
                                }
                            }
                        }
                        Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                            thread::sleep(Duration::from_millis(100))
                        }
                        Err(_) => break,
                    }
                }
            }));
        }
        if let Ok(sender) = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0)) {
            let _ = sender.set_multicast_loop_v4(true);
            let stopped = stop.clone();
            workers.push(thread::spawn(move || {
                while !stopped.load(Ordering::Relaxed) {
                    if let Ok(body) = serde_json::to_vec(&ours) {
                        let _ = sender.send_to(&body, SocketAddrV4::new(BEACON_GROUP, BEACON_PORT));
                    }
                    for _ in 0..30 {
                        if stopped.load(Ordering::Relaxed) {
                            break;
                        }
                        thread::sleep(Duration::from_secs(1));
                    }
                }
            }));
        }
        Self { stop, workers }
    }
}
impl Drop for Discovery {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
        for worker in self.workers.drain(..) {
            let _ = worker.join();
        }
    }
}

#[derive(Clone, Serialize, Deserialize)]
pub struct Beacon {
    pub pc: u8,
    pub host: String,
    pub ip: Ipv4Addr,
    pub port: u16,
    pub id: String,
    pub ver: String,
    pub name: String,
    pub devices: usize,
}
impl Beacon {
    pub fn peer(&self, source: IpAddr) -> Peer {
        let ip = match source {
            IpAddr::V4(ip) => ip,
            _ => self.ip,
        };
        let mut peer = Peer::new(self.pc, ip, self.port, self.id.clone());
        peer.host = self.host.clone();
        peer.ver = self.ver.clone();
        peer.name = self.name.clone();
        peer.devices = self.devices;
        peer
    }
}
fn url_name(name: &str) -> String {
    name.bytes()
        .flat_map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' => vec![b as char],
            _ => format!("%{b:02X}").chars().collect(),
        })
        .take(40)
        .collect()
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn txt_name_is_ascii_and_bounded() {
        let value = url_name("매장 PC 이름");
        assert!(value.is_ascii());
        assert!(value.len() <= 40);
    }
    #[test]
    fn beacon_uses_sender_ipv4() {
        let b = Beacon {
            pc: 2,
            host: "acc-02.local".into(),
            ip: Ipv4Addr::new(1, 1, 1, 1),
            port: 80,
            id: "b".into(),
            ver: "1".into(),
            name: "x".into(),
            devices: 1,
        };
        assert_eq!(b.peer("127.0.0.1".parse().unwrap()).ip, Ipv4Addr::LOCALHOST);
    }
}
