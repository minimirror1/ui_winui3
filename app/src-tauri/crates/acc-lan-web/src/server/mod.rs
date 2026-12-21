//! The HTTP + WebSocket server phones talk to (spec §7). hyper 1 on the app's tokio runtime, as
//! the wallpaper upload server; the page is embedded in the binary.

mod assets;
mod bus;
mod http;
mod router;
mod ws;

use std::convert::Infallible;
use std::io;
use std::net::{Ipv4Addr, SocketAddr};
use std::sync::Arc;
use std::sync::Mutex;
use std::time::Duration;

use hyper::service::service_fn;
use hyper_util::rt::{TokioIo, TokioTimer};
use tokio::net::TcpListener;
use tokio::runtime::Handle;
use tokio::sync::{oneshot, watch, Semaphore};
use tokio::task::{JoinHandle, JoinSet};

use crate::accounts::Accounts;
use crate::clock::Clock;
use crate::config::MAX_WS_CLIENTS;
use crate::host::Host;
use crate::hub::Hub;
use crate::mdns::{Beacon, Discovery};
use crate::peers::{Peer, PeerTable};
use crate::ports::{self, BindError, Bound};

pub use bus::CommandBus;

/// A browser opens about six connections; 16 phones plus the PC's own browser.
const MAX_CONNECTIONS: usize = 128;
const HEADER_TIMEOUT: Duration = Duration::from_secs(15);

/// Timings, adjustable for tests.
#[derive(Debug, Clone)]
pub struct Options {
    /// Every login answer takes at least this long (spec §4.5).
    pub min_login_time: Duration,
    /// `{t:"ping"}` interval; also when a socket re-checks its session.
    pub ping_interval: Duration,
    /// No message from the phone for this long closes the socket (two missed pongs).
    pub idle_timeout: Duration,
    pub max_ws_clients: usize,
    /// Test/harness discovery announcements. Production discovery fills the same table.
    pub initial_peers: Vec<Peer>,
}

impl Default for Options {
    fn default() -> Self {
        Self {
            min_login_time: Duration::from_millis(300),
            ping_interval: Duration::from_secs(15),
            idle_timeout: Duration::from_secs(45),
            max_ws_clients: MAX_WS_CLIENTS,
            initial_peers: vec![],
        }
    }
}

/// What the landing page shows about this PC.
#[derive(Debug, Clone)]
pub struct Identity {
    pub pc_number: u8,
    /// The LAN address phones use (the first non-loopback one listened on).
    pub address: Option<Ipv4Addr>,
    /// Per-install id used for discovery tie-breaks.
    pub instance_id: String,
}

/// Everything a request handler can reach.
pub(crate) struct Shared {
    pub host: Arc<dyn Host>,
    pub accounts: Arc<Accounts>,
    pub hub: Arc<Hub>,
    pub bus: Arc<CommandBus>,
    pub clock: Arc<dyn Clock>,
    pub options: Options,
    pub identity: Identity,
    pub port: u16,
    pub peers: Arc<PeerTable>,
    pub ws_slots: Arc<Semaphore>,
    pub stopping: watch::Receiver<bool>,
    /// Small server-owned representation for the admin operating-hours surface.  It is kept
    /// here rather than in the page so every phone sees the same edits during this process.
    pub admin: Mutex<serde_json::Value>,
}

/// A running server. [`Server::shutdown`] closes every socket with `4001` and frees the port.
pub struct Server {
    pub port: u16,
    pub addresses: Vec<SocketAddr>,
    /// The port it would have liked, when it fell back.
    pub fallback_from: Option<u16>,
    stop: Option<oneshot::Sender<()>>,
    stopping: watch::Sender<bool>,
    task: JoinHandle<()>,
    shared: Arc<Shared>,
    discovery: Option<Discovery>,
}

/// Binds `addresses` on the first free port of `ports` (spec §5.2).
pub fn bind(
    addresses: &[Ipv4Addr],
    ports: &[u16],
) -> Result<Bound<std::net::TcpListener>, BindError> {
    ports::bind_first(addresses, ports, std::net::TcpListener::bind)
}

impl Server {
    /// Serves on already bound listeners. Must be called inside the runtime or with its handle.
    pub fn start(
        runtime: &Handle,
        bound: Bound<std::net::TcpListener>,
        host: Arc<dyn Host>,
        accounts: Arc<Accounts>,
        clock: Arc<dyn Clock>,
        options: Options,
        identity: Identity,
    ) -> io::Result<Self> {
        let _guard = runtime.enter();
        let mut listeners = Vec::with_capacity(bound.listeners.len());
        let mut addresses = Vec::with_capacity(bound.listeners.len());
        for listener in bound.listeners {
            listener.set_nonblocking(true)?;
            addresses.push(listener.local_addr()?);
            listeners.push(TcpListener::from_std(listener)?);
        }
        let port = addresses.first().map_or(bound.port, SocketAddr::port);
        let hub = Arc::new(Hub::new(host.state(), clock.clone()));
        let (stopping_tx, stopping) = watch::channel(false);
        let peers = Arc::new(PeerTable::default());
        for peer in &options.initial_peers {
            peers.upsert(peer.clone());
        }
        let shared = Arc::new(Shared {
            bus: host.command_bus(),
            ws_slots: Arc::new(Semaphore::new(options.max_ws_clients)),
            host,
            accounts,
            hub,
            clock,
            options,
            identity: identity.clone(),
            port,
            peers: peers.clone(),
            stopping,
            admin: Mutex::new(serde_json::json!({
                "weekly": [
                  {"day":"mon","open":"10:00","close":"22:00","closed":false},
                  {"day":"tue","open":"10:00","close":"22:00","closed":false},
                  {"day":"wed","open":"10:00","close":"22:00","closed":false},
                  {"day":"thu","open":"10:00","close":"22:00","closed":false},
                  {"day":"fri","open":"10:00","close":"22:00","closed":false},
                  {"day":"sat","open":"10:00","close":"22:00","closed":false},
                  {"day":"sun","open":"10:00","close":"22:00","closed":true}
                ], "overrides": []
            })),
        });
        let (stop, stopped) = oneshot::channel();
        let beacon = Beacon {
            pc: identity.pc_number,
            host: format!("acc-{:02}.local", identity.pc_number),
            ip: identity.address.unwrap_or(Ipv4Addr::LOCALHOST),
            port,
            id: identity.instance_id.clone(),
            ver: shared.host.app_version(),
            name: shared.host.pc_name(),
            devices: shared.host.state().devices.len(),
        };
        let discovery = Some(Discovery::start(peers.clone(), beacon));
        let task = runtime.spawn(serve(listeners, shared.clone(), stopped));
        Ok(Self {
            port,
            addresses,
            fallback_from: bound.skipped.first().map(|(port, _)| *port),
            stop: Some(stop),
            stopping: stopping_tx,
            task,
            shared,
            discovery,
        })
    }

    /// Open WebSockets right now.
    pub fn ws_clients(&self) -> usize {
        self.shared.options.max_ws_clients - self.shared.ws_slots.available_permits()
    }

    pub fn peers(&self) -> Vec<Peer> {
        self.shared.peers.list()
    }
    pub fn refresh_peers(&self) {
        self.shared.peers.refresh();
    }

    /// Closes sockets (`4001`), stops accepting, and waits for the port to be free.
    pub async fn shutdown(mut self) {
        let _ = self.stopping.send(true);
        drop(self.stop.take());
        let _ = (&mut self.task).await;
        // Stop multicast workers before releasing the service state; this sends no state to the
        // wallpaper upload server and keeps its port 48123 completely independent.
        self.discovery.take();
        // Sockets got `4001`; give them a moment to say goodbye.
        let all = u32::try_from(self.shared.options.max_ws_clients).unwrap_or(u32::MAX);
        let _ = tokio::time::timeout(
            Duration::from_secs(2),
            self.shared.ws_slots.acquire_many(all),
        )
        .await;
    }

    /// [`Self::shutdown`] for a caller outside the runtime.
    pub fn stop(self, runtime: &Handle) {
        runtime.block_on(self.shutdown());
    }
}

async fn serve(
    listeners: Vec<TcpListener>,
    shared: Arc<Shared>,
    mut stopped: oneshot::Receiver<()>,
) {
    let (pump_stop, pump_stopped) = oneshot::channel();
    let pump = tokio::spawn(shared.hub.clone().pump(shared.host.clone(), pump_stopped));
    let slots = Arc::new(Semaphore::new(MAX_CONNECTIONS));
    // Dropped at the end, which cuts every open HTTP connection.
    let mut connections = JoinSet::new();
    let (accepted_tx, mut accepted) = tokio::sync::mpsc::channel(16);
    let mut acceptors = JoinSet::new();
    for listener in listeners {
        let accepted_tx = accepted_tx.clone();
        acceptors.spawn(async move {
            loop {
                match listener.accept().await {
                    Ok(connection) => {
                        if accepted_tx.send(connection).await.is_err() {
                            break;
                        }
                    }
                    Err(error) => {
                        tracing::warn!(%error, "lan-web: accept failed");
                        tokio::time::sleep(Duration::from_millis(100)).await;
                    }
                }
            }
        });
    }
    drop(accepted_tx);
    loop {
        while connections.try_join_next().is_some() {}
        let (stream, peer) = tokio::select! {
            Some(connection) = accepted.recv() => connection,
            _ = &mut stopped => break,
            else => break,
        };
        let Ok(permit) = slots.clone().try_acquire_owned() else {
            continue;
        };
        let shared = shared.clone();
        connections.spawn(async move {
            let _permit = permit;
            let service = service_fn(move |request| {
                let shared = shared.clone();
                async move { Ok::<_, Infallible>(router::respond(request, peer, shared).await) }
            });
            let _ = hyper::server::conn::http1::Builder::new()
                .timer(TokioTimer::new())
                .header_read_timeout(HEADER_TIMEOUT)
                .serve_connection(TokioIo::new(stream), service)
                .with_upgrades()
                .await;
        });
    }
    acceptors.shutdown().await;
    connections.shutdown().await;
    let _ = pump_stop.send(());
    let _ = pump.await;
}
