//! Store-local peer discovery primitives.  Network backends feed this table; keeping the
//! duplicate decision here makes simultaneous starts deterministic and easy to test.
use serde::{Deserialize, Serialize};
use std::{collections::BTreeSet, net::Ipv4Addr, sync::Mutex, time::{Duration, SystemTime}};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Peer {
    pub pc: u8, pub host: String, pub ip: Ipv4Addr, pub port: u16, pub id: String,
    pub ver: String, pub name: String, pub devices: usize, pub last_seen_at: u64, pub online: bool,
}

impl Peer {
    pub fn new(pc: u8, ip: Ipv4Addr, port: u16, id: impl Into<String>) -> Self {
        Self { pc, host: format!("acc-{pc:02}.local"), ip, port, id: id.into(), ver: String::new(), name: String::new(), devices: 0, last_seen_at: now(), online: true }
    }
}

#[derive(Default)]
pub struct PeerTable(Mutex<Vec<Peer>>);
impl PeerTable {
    pub fn upsert(&self, peer: Peer) { let mut peers = self.0.lock().unwrap(); if let Some(old) = peers.iter_mut().find(|p| p.id == peer.id) { *old = peer; } else { peers.push(peer); } }
    pub fn list(&self) -> Vec<Peer> { self.0.lock().unwrap().clone() }
    pub fn seen_numbers(&self) -> BTreeSet<u8> { self.0.lock().unwrap().iter().filter(|p| p.online).map(|p| p.pc).collect() }
    pub fn suggestion(&self, taken: impl IntoIterator<Item = u8>) -> Option<u8> { suggest_next(self.seen_numbers().into_iter().chain(taken)) }
    pub fn age(&self, max_age: Duration) { let cutoff = now().saturating_sub(max_age.as_secs()); self.0.lock().unwrap().retain(|p| p.last_seen_at >= cutoff); }
}

pub fn suggest_next(taken: impl IntoIterator<Item = u8>) -> Option<u8> {
    let taken: BTreeSet<_> = taken.into_iter().collect(); (1..=99).find(|n| !taken.contains(n))
}
/// RFC 6762 simultaneous-claim tie-break: the lexicographically lower install id wins.
pub fn wins_tie(ours: &str, theirs: &str) -> bool { ours < theirs }
pub fn duplicate(ours: &str, pc: u8, peers: &[Peer]) -> bool { peers.iter().any(|p| p.online && p.pc == pc && p.id != ours && !wins_tie(ours, &p.id)) }
fn now() -> u64 { SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).unwrap_or_default().as_secs() }

#[cfg(test)] mod tests { use super::*;
 #[test] fn suggestion_skips_seen_numbers() { assert_eq!(suggest_next([1, 2, 4]), Some(3)); assert_eq!(suggest_next(1..=99), None); }
 #[test] fn tie_break_is_stable() { assert!(wins_tie("01", "ff")); assert!(!wins_tie("ff", "01")); }
 #[test] fn duplicate_loser_reports_conflict() { let p = Peer::new(1, Ipv4Addr::LOCALHOST, 80, "01"); assert!(duplicate("ff", 1, &[p])); }
}
