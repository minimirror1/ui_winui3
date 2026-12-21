//! Store-local peer discovery primitives.  Network backends feed this table; keeping the
//! duplicate decision here makes simultaneous starts deterministic and easy to test.
use crate::config::PC_NUMBERS;
use futures_util::{stream, StreamExt};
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
/// A store has a handful of PCs; anything beyond this is noise or an attack.
const MAX_PEERS: usize = 64;
/// A refresh of a full table takes at most `MAX_PEERS / PROBE_CONCURRENCY` probe deadlines, twice
/// that if every entry also has a move to check.
const PROBE_CONCURRENCY: usize = 8;
/// Longest text taken from an announcement; a real install sends far less.
const MAX_ID_BYTES: usize = 64;
const MAX_HOST_BYTES: usize = 64;
const MAX_VER_BYTES: usize = 32;
const MAX_NAME_CHARS: usize = 64;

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

struct Entry {
    peer: Peer,
    /// Has answered the identity probe as the announced PC at its current address.
    verified: bool,
    /// Another address or number announced for this verified peer, not probed yet.
    moved: Option<Peer>,
}

fn same_place(a: &Peer, b: &Peer) -> bool {
    a.ip == b.ip && a.port == b.port && a.pc == b.pc
}

#[derive(Default)]
pub struct PeerTable(Mutex<Vec<Entry>>);
impl PeerTable {
    /// Every announcement comes in here. An invalid one is ignored, and so is a new one while the
    /// table is full of verified online peers. An announcement never puts a peer online: only
    /// [`Self::refresh`] does.
    pub fn upsert(&self, mut peer: Peer) {
        if !PC_NUMBERS.contains(&peer.pc)
            // An empty id would win every tie break.
            || peer.id.is_empty()
            || peer.id.len() > MAX_ID_BYTES
            || peer.host.len() > MAX_HOST_BYTES
            || peer.ver.len() > MAX_VER_BYTES
        {
            return;
        }
        // Only shown to people, so a long name is shortened rather than hiding the PC.
        if let Some((end, _)) = peer.name.char_indices().nth(MAX_NAME_CHARS) {
            peer.name.truncate(end);
        }
        let mut peers = self.0.lock().unwrap();
        if let Some(old) = peers.iter_mut().find(|e| e.peer.id == peer.id) {
            // Anyone can announce another PC's id, so only [`Self::refresh`] moves a verified one.
            if old.verified && !same_place(&old.peer, &peer) {
                old.moved = Some(peer);
                return;
            }
            peer.online = old.verified && old.peer.online;
            old.peer = peer;
            return;
        }
        if peers.len() >= MAX_PEERS {
            // Unverified goes before verified, offline before online, then the longest unseen.
            let stalest = peers
                .iter()
                .enumerate()
                .filter(|(_, e)| !(e.verified && e.peer.online))
                .min_by_key(|(_, e)| (e.verified, e.peer.online, e.peer.last_seen_at))
                .map(|(index, _)| index);
            match stalest {
                Some(index) => peers.remove(index),
                None => return,
            };
        }
        peer.online = false;
        peers.push(Entry {
            peer,
            verified: false,
            moved: None,
        });
    }
    pub fn list(&self) -> Vec<Peer> {
        self.0
            .lock()
            .unwrap()
            .iter()
            .map(|e| e.peer.clone())
            .collect()
    }
    /// Online peers that proved their id and PC number: all a duplicate-number decision may use.
    pub fn verified(&self) -> Vec<Peer> {
        self.0
            .lock()
            .unwrap()
            .iter()
            .filter(|e| e.verified && e.peer.online)
            .map(|e| e.peer.clone())
            .collect()
    }
    pub fn seen_numbers(&self) -> BTreeSet<u8> {
        self.0
            .lock()
            .unwrap()
            .iter()
            .filter(|e| e.peer.online)
            .map(|e| e.peer.pc)
            .collect()
    }
    pub fn suggestion(&self, taken: impl IntoIterator<Item = u8>) -> Option<u8> {
        suggest_next(self.seen_numbers().into_iter().chain(taken))
    }
    pub fn age(&self, max_age: Duration) {
        let cutoff = now().saturating_sub(max_age.as_secs());
        self.0
            .lock()
            .unwrap()
            .retain(|e| e.peer.last_seen_at >= cutoff);
    }
    /// Confirms mDNS/beacon announcements before presenting them as online. A dead peer is kept
    /// for 24 h so the phone switcher can explain why it is unavailable.
    pub async fn refresh(&self) {
        // Probed from a snapshot: the table stays unlocked while a peer is slow.
        let snapshot: Vec<_> = self
            .0
            .lock()
            .unwrap()
            .iter()
            .map(|e| (e.peer.clone(), e.moved.clone()))
            .collect();
        let mut probes = stream::iter(snapshot)
            .map(|(peer, moved)| async move {
                let alive = answers(&peer).await;
                // A move only matters once the proven address has stopped answering.
                let moved = match moved {
                    Some(new) if !alive => Some((answers(&new).await, new)),
                    _ => None,
                };
                (peer, alive, moved)
            })
            .buffer_unordered(PROBE_CONCURRENCY);
        while let Some((peer, mut alive, moved)) = probes.next().await {
            let mut peers = self.0.lock().unwrap();
            // A peer that announced a new address or number meanwhile is not judged by the old one.
            if let Some(entry) = peers
                .iter_mut()
                .find(|e| e.peer.id == peer.id && same_place(&e.peer, &peer))
            {
                if alive {
                    entry.moved = None;
                } else if let Some((answered, new)) = moved {
                    // A different move announced during the probe waits for the next refresh.
                    if entry.moved.as_ref().is_some_and(|m| same_place(m, &new)) {
                        entry.moved = None;
                    }
                    if answered {
                        entry.peer = new;
                        alive = true;
                    }
                }
                entry.peer.online = alive;
                if alive {
                    entry.verified = true;
                    entry.peer.last_seen_at = now();
                }
            }
        }
        self.age(Duration::from_secs(24 * 60 * 60));
    }
}

/// Whether the identity route answers 200, complete and within the probe bounds, with the announced
/// id and PC number.
async fn answers(peer: &Peer) -> bool {
    let probe = async {
        let mut stream = TcpStream::connect(SocketAddr::from((peer.ip, peer.port))).await?;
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
            response.len() as u64 <= PROBE_MAX_BYTES
                && response.starts_with(b"HTTP/1.1 200")
                && is_identity_of(&response, peer),
        )
    };
    matches!(
        tokio::time::timeout(PROBE_DEADLINE, probe).await,
        Ok(Ok(true))
    )
}

fn is_identity_of(response: &[u8], peer: &Peer) -> bool {
    #[derive(Deserialize)]
    struct Identity {
        pc: String,
        id: String,
    }
    let Some(end) = response.windows(4).position(|w| w == b"\r\n\r\n") else {
        return false;
    };
    serde_json::from_slice::<Identity>(&response[end + 4..])
        .is_ok_and(|found| found.id == peer.id && found.pc.parse() == Ok(peer.pc))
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
    fn junk(n: usize) -> Peer {
        Peer::new(3, Ipv4Addr::LOCALHOST, 9, format!("junk-{n}"))
    }
    /// A server that answers one request with 200 and `body`.
    fn serving(body: &'static str) -> u16 {
        serving_in_turn(vec![body])
    }
    /// A server that answers one request per body, in order, then stops listening.
    fn serving_in_turn(bodies: Vec<&'static str>) -> u16 {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        thread::spawn(move || {
            for body in bodies {
                let (mut stream, _) = listener.accept().unwrap();
                let _ = std::io::Read::read(&mut stream, &mut [0; 1024]);
                let _ = write!(
                    stream,
                    "HTTP/1.1 200 OK\r\nContent-Length: {}\r\n\r\n{body}",
                    body.len()
                );
            }
        });
        port
    }
    const REAL: &str = r#"{"pc":"02","id":"real"}"#;
    fn real(pc: u8, port: u16) -> Peer {
        Peer::new(pc, Ipv4Addr::LOCALHOST, port, "real")
    }
    /// Port and PC number of the only entry, which has to be online and verified.
    fn proven(table: &PeerTable) -> (u16, u8) {
        let peers = table.verified();
        assert_eq!(peers.len(), 1);
        assert_eq!(table.list(), peers);
        (peers[0].port, peers[0].pc)
    }
    #[test]
    fn changing_ids_never_grow_the_table_past_the_cap() {
        let table = PeerTable::default();
        for n in 0..1000 {
            table.upsert(junk(n));
        }
        let peers = table.list();
        assert_eq!(peers.len(), MAX_PEERS);
        // The newest announcements are kept, the oldest made room.
        assert!(peers.iter().any(|p| p.id == "junk-999"));
        assert!(!peers.iter().any(|p| p.id == "junk-0"));
    }
    #[test]
    fn a_known_peer_is_still_updated_when_the_table_is_full() {
        let table = PeerTable::default();
        for n in 0..MAX_PEERS {
            table.upsert(junk(n));
        }
        let mut update = junk(0);
        update.pc = 7;
        update.online = false;
        table.upsert(update.clone());
        let peers = table.list();
        assert_eq!(peers.len(), MAX_PEERS);
        assert!(peers.contains(&update));
    }
    #[tokio::test]
    async fn a_flood_does_not_evict_a_verified_online_peer() {
        let table = PeerTable::default();
        let port = serving(r#"{"pc":"02","id":"real"}"#);
        table.upsert(Peer::new(2, Ipv4Addr::LOCALHOST, port, "real"));
        table.refresh().await;
        for n in 0..1000 {
            table.upsert(junk(n));
        }
        assert!(table.list().iter().any(|p| p.id == "real" && p.online));
    }
    #[test]
    fn invalid_announcements_are_ignored() {
        let table = PeerTable::default();
        let valid = Peer::new(2, Ipv4Addr::LOCALHOST, 80, "a");
        for pc in [0, 100, 255] {
            table.upsert(Peer {
                pc,
                ..valid.clone()
            });
        }
        table.upsert(Peer {
            id: String::new(),
            ..valid.clone()
        });
        table.upsert(Peer {
            id: "i".repeat(MAX_ID_BYTES + 1),
            ..valid.clone()
        });
        table.upsert(Peer {
            host: "h".repeat(MAX_HOST_BYTES + 1),
            ..valid.clone()
        });
        table.upsert(Peer {
            ver: "v".repeat(MAX_VER_BYTES + 1),
            ..valid.clone()
        });
        assert!(table.list().is_empty());
        // The display name is shortened instead, on a character boundary.
        table.upsert(Peer {
            name: "매".repeat(500),
            ..valid
        });
        assert_eq!(table.list()[0].name, "매".repeat(MAX_NAME_CHARS));
    }
    #[tokio::test]
    async fn a_200_that_is_not_the_announced_identity_is_not_online() {
        for body in [
            "",
            "<html>router login</html>",
            r#"{"pc":"02","id":"someone-else"}"#,
            r#"{"pc":"03","id":"announced"}"#,
        ] {
            let table = PeerTable::default();
            table.upsert(Peer::new(
                2,
                Ipv4Addr::LOCALHOST,
                serving(body),
                "announced",
            ));
            table.refresh().await;
            assert!(!table.list()[0].online, "{body}");
            assert!(table.verified().is_empty(), "{body}");
        }
    }
    #[tokio::test]
    async fn a_changed_number_has_to_be_proved_again() {
        let renumbered = r#"{"pc":"03","id":"real"}"#;
        let port = serving_in_turn(vec![REAL, renumbered, renumbered]);
        let table = PeerTable::default();
        table.upsert(real(2, port));
        table.refresh().await;
        table.upsert(real(3, port));
        assert_eq!(proven(&table), (port, 2));
        table.refresh().await;
        assert_eq!(proven(&table), (port, 3));
    }
    #[tokio::test]
    async fn a_copy_of_the_id_cannot_displace_a_peer_that_still_answers() {
        let port = serving_in_turn(vec![REAL; 2]);
        // Even a copycat that passes the identity probe itself.
        let copycat = serving(REAL);
        let table = PeerTable::default();
        table.upsert(real(2, port));
        table.refresh().await;
        // A wrong number first must not unlock the address for the next announcement.
        table.upsert(real(3, port));
        table.upsert(real(2, copycat));
        assert_eq!(proven(&table), (port, 2));
        table.refresh().await;
        assert_eq!(proven(&table), (port, 2));
    }
    #[tokio::test]
    async fn a_peer_that_really_moved_follows_once_the_new_address_answers() {
        let old = serving(REAL);
        let new = serving(REAL);
        let table = PeerTable::default();
        table.upsert(real(2, old));
        table.refresh().await;
        table.upsert(real(2, new));
        // Not yet probed: the proven address is still the one listed.
        assert_eq!(proven(&table), (old, 2));
        table.refresh().await;
        assert_eq!(proven(&table), (new, 2));
    }
    #[tokio::test]
    async fn a_move_that_does_not_answer_is_dropped_and_a_later_one_is_followed() {
        let old = serving(REAL);
        let table = PeerTable::default();
        table.upsert(real(2, old));
        table.refresh().await;
        table.upsert(real(2, serving("")));
        table.refresh().await;
        assert_eq!(table.list()[0].port, old);
        assert!(!table.list()[0].online);
        let new = serving(REAL);
        table.upsert(real(2, new));
        table.refresh().await;
        assert_eq!(proven(&table), (new, 2));
    }
    #[tokio::test]
    async fn an_announcement_is_not_online_until_the_probe_confirms_it() {
        let table = PeerTable::default();
        let port = serving(r#"{"pc":"02","id":"real"}"#);
        let announced = Peer::new(2, Ipv4Addr::LOCALHOST, port, "real");
        table.upsert(announced.clone());
        assert!(!table.list()[0].online);
        table.refresh().await;
        assert!(table.list()[0].online);
        // The same PC announcing again keeps what it proved.
        table.upsert(announced.clone());
        assert!(table.list()[0].online);
        // Another address has proved nothing, so it does not replace the proven one.
        table.upsert(Peer {
            port: 9,
            ..announced
        });
        assert_eq!(table.list()[0].port, port);
    }
    #[tokio::test]
    async fn a_repeat_announcement_does_not_bring_a_failed_peer_back() {
        // One good answer, then nobody listens on the port.
        let port = serving(r#"{"pc":"02","id":"real"}"#);
        let announced = Peer::new(2, Ipv4Addr::LOCALHOST, port, "real");
        let never = Peer::new(2, Ipv4Addr::LOCALHOST, serving(""), "never");
        let table = PeerTable::default();
        table.upsert(announced.clone());
        table.upsert(never.clone());
        table.refresh().await;
        table.refresh().await;
        table.upsert(announced);
        table.upsert(never);
        assert!(table.list().iter().all(|p| !p.online));
    }
    #[tokio::test]
    async fn many_silent_peers_are_probed_side_by_side() {
        // Never accepts: the backlog takes the connection and no answer ever comes.
        let silent = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let port = silent.local_addr().unwrap().port();
        let table = PeerTable::default();
        for n in 0..16 {
            table.upsert(Peer::new(
                2,
                Ipv4Addr::LOCALHOST,
                port,
                format!("silent-{n}"),
            ));
        }
        let started = Instant::now();
        table.refresh().await;
        let took = started.elapsed();
        assert!(table.list().iter().all(|p| !p.online));
        // 16 peers at 8 at a time: two rounds, not sixteen.
        assert!(
            took < PROBE_DEADLINE * 2 + Duration::from_secs(1),
            "{took:?}"
        );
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
