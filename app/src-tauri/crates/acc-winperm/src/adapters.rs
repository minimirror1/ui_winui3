//! The IPv4 addresses a phone on the store network could reach this PC at.

use std::net::{IpAddr, Ipv4Addr, SocketAddr, UdpSocket};

use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum AdapterKind {
    Ethernet,
    Wifi,
    Other,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Adapter {
    /// The connection's name in Windows ("이더넷", "Wi-Fi").
    pub name: String,
    pub kind: AdapterKind,
    pub address: Ipv4Addr,
}

/// Virtual adapters a phone can never reach (compared in lower case with name and description).
const VIRTUAL: &[&str] = &[
    "vethernet",
    "wsl",
    "hyper-v",
    "vmware",
    "virtualbox",
    "docker",
    "tap-",
    "tailscale",
    "zerotier",
    "wireguard",
    "npcap",
    "vpn",
    "bluetooth",
    "loopback",
];

/// Whether an adapter that is up is worth offering.
pub fn is_candidate(name: &str, description: &str, address: Ipv4Addr) -> bool {
    let text = format!("{name} {description}").to_lowercase();
    !address.is_loopback()
        && !address.is_link_local()
        && !address.is_unspecified()
        && !VIRTUAL.iter().any(|marker| text.contains(marker))
}

/// The adapter to serve on: the remembered one while it exists, else the one with the default
/// route, else Wi-Fi or Ethernet, else whatever is there.
pub fn choose<'a>(
    adapters: &'a [Adapter],
    remembered: Option<&str>,
    default_route: Option<Ipv4Addr>,
) -> Option<&'a Adapter> {
    adapters
        .iter()
        .find(|adapter| Some(adapter.name.as_str()) == remembered)
        .or_else(|| {
            adapters
                .iter()
                .find(|adapter| Some(adapter.address) == default_route)
        })
        .or_else(|| {
            adapters
                .iter()
                .find(|adapter| adapter.kind != AdapterKind::Other && adapter.address.is_private())
        })
        .or_else(|| adapters.first())
}

/// This PC's address on the default route. "Connecting" a UDP socket only picks the route: nothing
/// is sent (and 192.0.2.1 is a documentation address nobody has).
pub fn default_route() -> Option<Ipv4Addr> {
    let socket = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0)).ok()?;
    socket
        .connect(SocketAddr::from((Ipv4Addr::new(192, 0, 2, 1), 9)))
        .ok()?;
    match socket.local_addr().ok()?.ip() {
        IpAddr::V4(address) if !address.is_loopback() && !address.is_unspecified() => Some(address),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn adapter(name: &str, kind: AdapterKind, last: u8) -> Adapter {
        Adapter {
            name: name.to_owned(),
            kind,
            address: Ipv4Addr::new(192, 168, 0, last),
        }
    }

    #[test]
    fn drops_virtual_loopback_and_self_assigned_adapters() {
        let lan = Ipv4Addr::new(192, 168, 0, 23);
        assert!(is_candidate(
            "이더넷",
            "Realtek PCIe GbE Family Controller",
            lan
        ));
        assert!(is_candidate("Wi-Fi", "Intel(R) Wi-Fi 6 AX201", lan));
        assert!(!is_candidate(
            "vEthernet (WSL)",
            "Hyper-V Virtual Ethernet",
            lan
        ));
        assert!(!is_candidate(
            "이더넷 3",
            "VMware Virtual Ethernet Adapter",
            lan
        ));
        assert!(!is_candidate(
            "이더넷",
            "Realtek",
            Ipv4Addr::new(169, 254, 3, 4)
        ));
        assert!(!is_candidate("Loopback", "", Ipv4Addr::LOCALHOST));
    }

    #[test]
    fn prefers_the_remembered_then_the_default_route_then_a_physical_adapter() {
        let list = [
            adapter("기타", AdapterKind::Other, 5),
            adapter("Wi-Fi", AdapterKind::Wifi, 24),
            adapter("이더넷", AdapterKind::Ethernet, 23),
        ];
        let route = Some(list[2].address);
        assert_eq!(choose(&list, Some("Wi-Fi"), route), Some(&list[1]));
        assert_eq!(choose(&list, Some("사라진 어댑터"), route), Some(&list[2]));
        assert_eq!(choose(&list, None, None), Some(&list[1]));
        assert_eq!(choose(&list[..1], None, None), Some(&list[0]));
        assert_eq!(choose(&[], Some("Wi-Fi"), route), None);
    }
}
