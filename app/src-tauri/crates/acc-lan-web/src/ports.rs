//! Which TCP port the server listens on: 80 so the address needs no port, then 8080, then 48120,
//! then the administrator's custom port. The firewall rule (`acc-elevate --lan-web-firewall v1`)
//! opens exactly these.

use std::io;
use std::net::{Ipv4Addr, SocketAddr, SocketAddrV4};

/// Tried in this order. Must match `acc_winperm::firewall::LAN_WEB_PORTS`.
pub const BUILT_IN: [u16; 3] = [80, 8080, 48120];
/// Same floor as `acc_winperm::elevate::LOWEST_PORT`.
pub const LOWEST_CUSTOM_PORT: u16 = 1024;

pub fn candidates(custom: Option<u16>) -> Vec<u16> {
    let mut ports = BUILT_IN.to_vec();
    if let Some(port) = custom.filter(|port| !ports.contains(port)) {
        ports.push(port);
    }
    ports
}

/// Every address listens on one shared port.
#[derive(Debug)]
pub struct Bound<L> {
    pub port: u16,
    pub listeners: Vec<L>,
    /// Ports passed over before `port`, and why.
    pub skipped: Vec<(u16, io::ErrorKind)>,
}

impl<L> Bound<L> {
    /// The port the server would have preferred, when it had to fall back.
    pub fn fallback_from(&self) -> Option<u16> {
        self.skipped.first().map(|(port, _)| *port)
    }
}

#[derive(Debug, thiserror::Error)]
pub enum BindError {
    #[error("every port is in use: {0:?}")]
    PortsBusy(Vec<(u16, io::ErrorKind)>),
    #[error("could not listen on {address}: {source}")]
    Failed {
        address: SocketAddr,
        #[source]
        source: io::Error,
    },
    #[error("no address to listen on")]
    NoAddress,
}

/// Errors that mean "this port is taken here, try the next one". Windows reports a port held
/// exclusively by another program (HTTP.sys, IIS) or inside an excluded range as access denied.
pub fn means_port_busy(kind: io::ErrorKind) -> bool {
    matches!(
        kind,
        io::ErrorKind::AddrInUse | io::ErrorKind::PermissionDenied
    )
}

/// Binds every address of `addresses` on the first port of `ports` that all of them can use.
/// A port that is busy on any address is released on all of them before the next one is tried;
/// any other failure stops the search.
pub fn bind_first<L>(
    addresses: &[Ipv4Addr],
    ports: &[u16],
    mut bind: impl FnMut(SocketAddr) -> io::Result<L>,
) -> Result<Bound<L>, BindError> {
    if addresses.is_empty() {
        return Err(BindError::NoAddress);
    }
    let mut skipped = Vec::new();
    'ports: for &port in ports {
        let mut listeners = Vec::with_capacity(addresses.len());
        for &ip in addresses {
            let address = SocketAddr::V4(SocketAddrV4::new(ip, port));
            match bind(address) {
                Ok(listener) => listeners.push(listener),
                Err(error) if means_port_busy(error.kind()) => {
                    skipped.push((port, error.kind()));
                    // `listeners` drops here, closing what this port already opened.
                    continue 'ports;
                }
                Err(source) => return Err(BindError::Failed { address, source }),
            }
        }
        return Ok(Bound {
            port,
            listeners,
            skipped,
        });
    }
    Err(BindError::PortsBusy(skipped))
}

#[cfg(test)]
mod tests {
    use std::net::TcpListener;

    use super::*;

    #[test]
    fn the_firewall_helper_opens_exactly_these_ports() {
        use acc_winperm::elevate::LanWebFirewall;
        assert_eq!(BUILT_IN, acc_winperm::firewall::LAN_WEB_PORTS);
        assert_eq!(LOWEST_CUSTOM_PORT, acc_winperm::elevate::LOWEST_PORT);
        for custom in [None, Some(50080)] {
            let mut ours = candidates(custom);
            ours.sort_unstable();
            assert_eq!(
                ours,
                LanWebFirewall::V1 {
                    custom_port: custom
                }
                .ports()
            );
        }
    }

    #[test]
    fn tries_80_then_8080_then_48120_then_the_custom_port() {
        assert_eq!(candidates(None), vec![80, 8080, 48120]);
        assert_eq!(candidates(Some(50080)), vec![80, 8080, 48120, 50080]);
        assert_eq!(candidates(Some(8080)), vec![80, 8080, 48120]);
    }

    fn scripted(busy: &'static [u16]) -> impl FnMut(SocketAddr) -> io::Result<SocketAddr> {
        move |address| {
            if busy.contains(&address.port()) {
                Err(io::ErrorKind::AddrInUse.into())
            } else {
                Ok(address)
            }
        }
    }

    const LAN: Ipv4Addr = Ipv4Addr::new(192, 168, 0, 23);

    #[test]
    fn takes_the_first_free_port_and_says_what_it_skipped() {
        let both = [LAN, Ipv4Addr::LOCALHOST];
        let bound = bind_first(&both, &candidates(None), scripted(&[])).unwrap();
        assert_eq!((bound.port, bound.fallback_from()), (80, None));
        assert_eq!(bound.listeners.len(), 2);

        let bound = bind_first(&both, &candidates(None), scripted(&[80])).unwrap();
        assert_eq!((bound.port, bound.fallback_from()), (8080, Some(80)));

        let bound = bind_first(&both, &candidates(None), scripted(&[80, 8080])).unwrap();
        assert_eq!(bound.port, 48120);
        assert_eq!(
            bound.skipped,
            vec![
                (80, io::ErrorKind::AddrInUse),
                (8080, io::ErrorKind::AddrInUse)
            ]
        );

        let custom = candidates(Some(50080));
        let bound = bind_first(&both, &custom, scripted(&[80, 8080, 48120])).unwrap();
        assert_eq!(bound.port, 50080);
    }

    #[test]
    fn a_port_denied_by_windows_counts_as_busy() {
        let mut denied_80 = |address: SocketAddr| {
            if address.port() == 80 {
                Err(io::Error::from(io::ErrorKind::PermissionDenied))
            } else {
                Ok(address)
            }
        };
        let bound = bind_first(&[LAN], &candidates(None), &mut denied_80).unwrap();
        assert_eq!(bound.port, 8080);
    }

    #[test]
    fn eighty_and_8080_taken_lands_on_48120_then_the_custom_port() {
        // IIS holds 80 exclusively (Windows: access denied), another program has 8080.
        let mut tried = Vec::new();
        let store_pc = |busy: &'static [u16]| {
            move |address: SocketAddr| -> io::Result<SocketAddr> {
                match address.port() {
                    80 => Err(io::ErrorKind::PermissionDenied.into()),
                    port if busy.contains(&port) => Err(io::ErrorKind::AddrInUse.into()),
                    _ => Ok(address),
                }
            }
        };
        let both = [LAN, Ipv4Addr::LOCALHOST];
        let bound = bind_first(&both, &candidates(Some(50080)), |address| {
            tried.push(address.port());
            store_pc(&[8080])(address)
        })
        .unwrap();
        assert_eq!(bound.port, 48120);
        assert_eq!(bound.fallback_from(), Some(80));
        assert_eq!(
            bound.skipped,
            vec![(80, io::ErrorKind::PermissionDenied), (8080, io::ErrorKind::AddrInUse)]
        );
        assert_eq!(tried, vec![80, 8080, 48120, 48120]);
        assert!(bound.listeners.iter().all(|address| address.port() == 48120));

        let bound = bind_first(&both, &candidates(Some(50080)), store_pc(&[8080, 48120])).unwrap();
        assert_eq!(bound.port, 50080);
        assert_eq!(bound.fallback_from(), Some(80));
        assert_eq!(bound.skipped.len(), 3);

        // No custom port configured and all three taken: a clear "ports busy", nothing open.
        let error = bind_first(&both, &candidates(None), store_pc(&[8080, 48120])).unwrap_err();
        assert!(
            matches!(error, BindError::PortsBusy(ref skipped) if skipped.iter().map(|(p, _)| *p).eq([80, 8080, 48120])),
            "{error:?}"
        );
    }

    #[test]
    fn a_port_busy_on_one_address_is_released_on_all() {
        let mut opened = Vec::new();
        let bound = bind_first(&[LAN, Ipv4Addr::LOCALHOST], &[80, 8080], |address| {
            opened.push(address);
            if address.port() == 80 && address.ip().is_loopback() {
                Err(io::ErrorKind::AddrInUse.into())
            } else {
                Ok(address)
            }
        })
        .unwrap();
        assert_eq!(bound.port, 8080);
        assert!(bound.listeners.iter().all(|address| address.port() == 8080));
        assert_eq!(opened.len(), 4);
    }

    #[test]
    fn all_busy_or_a_real_error_stops() {
        let error =
            bind_first(&[LAN], &candidates(None), scripted(&[80, 8080, 48120])).unwrap_err();
        assert!(matches!(error, BindError::PortsBusy(ref skipped) if skipped.len() == 3));
        let error = bind_first(&[LAN], &candidates(None), |address| {
            if address.port() == 80 {
                Err::<(), _>(io::ErrorKind::AddrNotAvailable.into())
            } else {
                Ok(())
            }
        })
        .unwrap_err();
        assert!(matches!(error, BindError::Failed { .. }));
        assert!(matches!(
            bind_first(&[], &[80], scripted(&[])),
            Err(BindError::NoAddress)
        ));
    }

    #[test]
    fn falls_back_past_a_real_occupied_listener() {
        // Port numbers from the OS stand in for 80 and 8080, which tests cannot rely on.
        let occupied = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let taken = occupied.local_addr().unwrap().port();
        let free = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))
            .unwrap()
            .local_addr()
            .unwrap()
            .port();
        let bound = bind_first(&[Ipv4Addr::LOCALHOST], &[taken, free], TcpListener::bind).unwrap();
        assert_eq!(bound.port, free);
        assert_eq!(bound.fallback_from(), Some(taken));
        assert_eq!(bound.listeners[0].local_addr().unwrap().port(), free);
    }
}
