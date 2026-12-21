//! In-process DNS-SD advertisement. `mdns-sd` is pure Rust and shares the standard multicast
//! responder on Linux/Windows, so deployment never depends on Bonjour.
use std::{collections::HashMap, net::{IpAddr, Ipv4Addr}};
use mdns_sd::{ServiceDaemon, ServiceInfo};

pub const SERVICE_TYPE: &str = "_acc2web._tcp.local.";
pub struct Advertisement { daemon: ServiceDaemon, fullname: String }
impl Advertisement {
    pub fn register(pc: u8, id: &str, address: Ipv4Addr, port: u16, version: &str, name: &str, devices: usize) -> Result<Self, String> {
        let daemon = ServiceDaemon::new().map_err(|e| e.to_string())?;
        let host = format!("acc-{pc:02}.local.");
        let instance = format!("ACC2 acc-{pc:02} ({})", &id[..id.len().min(6)]);
        let mut txt = HashMap::new();
        txt.insert("v".into(), "1".into()); txt.insert("pc".into(), format!("{pc:02}"));
        txt.insert("port".into(), port.to_string()); txt.insert("id".into(), id.into());
        txt.insert("ver".into(), version.into()); txt.insert("name".into(), url_name(name)); txt.insert("dev".into(), devices.to_string()); txt.insert("https".into(), "0".into());
        let info = ServiceInfo::new(SERVICE_TYPE, &instance, &host, IpAddr::V4(address), port, txt).map_err(|e| e.to_string())?;
        let fullname = info.get_fullname().to_owned(); daemon.register(info).map_err(|e| e.to_string())?;
        Ok(Self { daemon, fullname })
    }
}
impl Drop for Advertisement { fn drop(&mut self) { let _ = self.daemon.unregister(&self.fullname); let _ = self.daemon.shutdown(); } }
fn url_name(name: &str) -> String { name.bytes().flat_map(|b| match b { b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' => vec![b as char], _ => format!("%{b:02X}").chars().collect() }).take(40).collect() }
#[cfg(test)] mod tests { use super::*; #[test] fn txt_name_is_ascii_and_bounded() { let value = url_name("매장 PC 이름"); assert!(value.is_ascii()); assert!(value.len() <= 40); } }
