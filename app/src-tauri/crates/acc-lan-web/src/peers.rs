//! Store-local peer discovery primitives.  Network backends feed this table; keeping the
//! duplicate decision here makes simultaneous starts deterministic and easy to test.
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeSet,
    io,
    net::{Ipv4Addr, SocketAddr},
    sync::Mutex,
    time::{Duration, SystemTime},
};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpStream,
};

/// Anyone on the LAN can announce a peer, so a probe is bounded in total time and in bytes read.
const PROBE_DEADLINE: Duration = Duration::from_secs(2);
const PROBE_MAX_BYTES: u64 = 4 * 1024;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Peer {
    pub pc: u8,
    pub host: String,
    pub ip: Ipv4Addr,
    pub port: u16,
    pub id: String,
    pub ver: String,
    pub name: String,
    pub devices: usize,
    pub last_seen_at: u64,
    pub online: bool,
}

impl Peer {
    pub fn new(pc: u8, ip: Ipv4Addr, port: u16, id: impl Into<String>) -> Self {
        Self {
            pc,
            host: format!("acc-{pc:02}.local"),
            ip,
            port,
            id: id.into(),
            ver: String::new(),
            name: String::new(),
            devices: 0,
            last_seen_at: now(),
            online: true,
        }
    }
}

#[derive(Default)]
pub struct PeerTable(Mutex<Vec<Peer>>);
impl PeerTable {
    pub fn upsert(&self, peer: Peer) {
        let mut peers = self.0.lock().unwrap();
        if let Some(old) = peers.iter_mut().find(|p| p.id == peer.id) {
            *old = peer;
        } else {
            peers.push(peer);
        }
    }
    pub fn list(&self) -> Vec<Peer> {
        self.0.lock().unwrap().clone()
    }
    pub fn seen_numbers(&self) -> BTreeSet<u8> {
        self.0
            .lock()
            .unwrap()
            .iter()
            .filter(|p| p.online)
            .map(|p| p.pc)
            .collect()
    }
    pub fn suggestion(&self, taken: impl IntoIterator<Item = u8>) -> Option<u8> {
        suggest_next(self.seen_numbers().into_iter().chain(taken))
    }
    pub fn age(&self, max_age: Duration) {
        let cutoff = now().saturating_sub(max_age.as_secs());
        self.0.lock().unwrap().retain(|p| p.last_seen_at >= cutoff);
    }
    /// Confirms mDNS/beacon announcements before presenting them as online. A dead peer is kept
    /// for 24 h so the phone switcher can explain why it is unavailable.
    pub async fn refresh(&self) {
        // Probed from a snapshot: the table stays unlocked while a peer is slow.
        for peer in self.list() {
            let alive = answers(SocketAddr::from((peer.ip, peer.port))).await;
            let mut peers = self.0.lock().unwrap();
            // A peer that announced a new address meanwhile is not judged by the old one.
            if let Some(entry) = peers
                .iter_mut()
                .find(|p| p.id == peer.id && p.ip == peer.ip && p.port == peer.port)
            {
                entry.online = alive;
                if alive {
                    entry.last_seen_at = now();
                }
            }
        }
        self.age(Duration::from_secs(24 * 60 * 60));
    }
}

/// Whether the identity route answers 200, complete and within the probe bounds.
async fn answers(address: SocketAddr) -> bool {
    let probe = async {
        let mut stream = TcpStream::connect(address).await?;
        stream
            .write_all(b"GET /api/peer/identity HTTP/1.1\r\nHost: acc\r\nConnection: close\r\n\r\n")
            .await?;
        let mut response = Vec::new();
        // One byte past the limit tells an oversized answer from one that just fits.
        stream
            .take(PROBE_MAX_BYTES + 1)
            .read_to_end(&mut response)
            .await?;
        Ok::<_, io::Error>(
            response.len() as u64 <= PROBE_MAX_BYTES && response.starts_with(b"HTTP/1.1 200"),
        )
    };
    matches!(
        tokio::time::timeout(PROBE_DEADLINE, probe).await,
        Ok(Ok(true))
    )
}

pub fn suggest_next(taken: impl IntoIterator<Item = u8>) -> Option<u8> {
    let taken: BTreeSet<_> = taken.into_iter().collect();
    (1..=99).find(|n| !taken.contains(n))
}
/// RFC 6762 simultaneous-claim tie-break: the lexicographically lower install id wins.
pub fn wins_tie(ours: &str, theirs: &str) -> bool {
    ours < theirs
}
pub fn duplicate(ours: &str, pc: u8, peers: &[Peer]) -> bool {
    peers
        .iter()
        .any(|p| p.online && p.pc == pc && p.id != ours && !wins_tie(ours, &p.id))
}
fn now() -> u64 {
    SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{io::Write, net::TcpListener, thread, time::Instant};

    /// A peer that answers 200, then sends `chunk` every `pause` and never hangs up.
    fn hostile(chunk: Vec<u8>, pause: Duration) -> u16 {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut open = stream.write_all(b"HTTP/1.1 200 OK\r\n\r\n").is_ok();
            while open {
                thread::sleep(pause);
                open = stream.write_all(&chunk).is_ok();
            }
        });
        port
    }
    async fn refresh_one(port: u16) -> (bool, Duration) {
        let table = PeerTable::default();
        table.upsert(Peer::new(2, Ipv4Addr::LOCALHOST, port, "hostile"));
        let started = Instant::now();
        table.refresh().await;
        (table.list()[0].online, started.elapsed())
    }
    #[tokio::test]
    async fn an_endless_answer_is_cut_off_at_the_size_limit() {
        let port = hostile(vec![b'a'; 64 * 1024], Duration::ZERO);
        let (online, took) = refresh_one(port).await;
        assert!(!online);
        // Done before the deadline: the size limit stopped the read, not the clock.
        assert!(took < PROBE_DEADLINE, "{took:?}");
    }
    #[tokio::test]
    async fn a_dripped_answer_is_cut_off_by_the_overall_deadline() {
        let port = hostile(vec![b'a'], Duration::from_millis(100));
        let (online, took) = refresh_one(port).await;
        assert!(!online);
        assert!(took >= PROBE_DEADLINE, "{took:?}");
        assert!(took < PROBE_DEADLINE + Duration::from_secs(1), "{took:?}");
    }
    #[test]
    fn suggestion_skips_seen_numbers() {
        assert_eq!(suggest_next([1, 2, 4]), Some(3));
        assert_eq!(suggest_next(1..=99), None);
    }
    #[test]
    fn tie_break_is_stable() {
        assert!(wins_tie("01", "ff"));
        assert!(!wins_tie("ff", "01"));
    }
    #[test]
    fn duplicate_loser_reports_conflict() {
        let p = Peer::new(1, Ipv4Addr::LOCALHOST, 80, "01");
        assert!(duplicate("ff", 1, &[p]));
    }
}
