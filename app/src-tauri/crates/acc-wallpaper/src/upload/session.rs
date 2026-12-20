//! One upload session: who may use it, for how long, and how far it has come. No sockets here.

use std::collections::BTreeMap;
use std::net::IpAddr;
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use bytes::Bytes;
use chrono::{DateTime, Utc};
use serde::Serialize;

use crate::collage::MAX_PHOTOS;

pub const SESSION_TTL: Duration = Duration::from_secs(10 * 60);

/// Where the session stands, for the PC screen.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum Phase {
    /// No phone yet.
    Waiting,
    Connected,
    Editing {
        count: usize,
    },
    /// Photos are coming in.
    Receiving,
    Composing,
    Applied {
        at: DateTime<Utc>,
        count: usize,
    },
    Failed {
        detail: String,
    },
    Expired,
    Stopped,
}

impl Phase {
    pub fn is_over(&self) -> bool {
        matches!(self, Self::Expired | Self::Stopped)
    }
}

/// Why a request is turned away.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Refusal {
    /// Wrong token, or the session is over.
    Gone,
    /// Another phone has the session.
    Busy,
}

struct State {
    phone: Option<IpAddr>,
    phase: Phase,
    photos: BTreeMap<usize, Bytes>,
}

pub struct Session {
    token: String,
    deadline: Instant,
    state: Mutex<State>,
}

impl Session {
    pub fn new(ttl: Duration, now: Instant) -> Result<Self, getrandom::Error> {
        Ok(Self {
            token: new_token()?,
            deadline: now + ttl,
            state: Mutex::new(State {
                phone: None,
                phase: Phase::Waiting,
                photos: BTreeMap::new(),
            }),
        })
    }

    fn state(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub fn token(&self) -> &str {
        &self.token
    }

    pub fn deadline(&self) -> Instant {
        self.deadline
    }

    pub fn phase(&self) -> Phase {
        self.state().phase.clone()
    }

    /// Lets a request in. The first phone with the right token gets the session to itself.
    pub fn admit(&self, token: &str, phone: IpAddr, now: Instant) -> Result<(), Refusal> {
        let mut state = self.state();
        if !same(token, &self.token) || state.phase.is_over() || now >= self.deadline {
            return Err(Refusal::Gone);
        }
        match *state.phone.get_or_insert(phone) {
            owner if owner == phone => Ok(()),
            _ => Err(Refusal::Busy),
        }
    }

    /// Moves on unless the session is over; `true` when the screen has something new to show.
    pub fn advance(&self, phase: Phase) -> bool {
        let mut state = self.state();
        let moves = !state.phase.is_over() && state.phase != phase;
        if moves {
            state.phase = phase;
        }
        moves
    }

    /// The phone opened the page. A reload in the middle of things changes nothing.
    pub fn opened(&self) -> bool {
        self.phase() == Phase::Waiting && self.advance(Phase::Connected)
    }

    /// Ends the session and forgets the photos. The first end wins.
    pub fn end(&self, phase: Phase) -> bool {
        let moves = self.advance(phase);
        self.state().photos.clear();
        moves
    }

    /// Starts composing, one at a time.
    pub fn begin_compose(&self) -> bool {
        self.phase() != Phase::Composing && self.advance(Phase::Composing)
    }

    pub fn store(&self, slot: usize, photo: Bytes) {
        debug_assert!(slot < MAX_PHOTOS);
        let mut state = self.state();
        if !state.phase.is_over() {
            state.photos.insert(slot, photo);
        }
    }

    pub fn photo(&self, slot: usize) -> Option<Bytes> {
        self.state().photos.get(&slot).cloned()
    }

    pub fn stored(&self) -> Vec<usize> {
        self.state().photos.keys().copied().collect()
    }
}

/// 128 random bits, safe in a URL.
fn new_token() -> Result<String, getrandom::Error> {
    let mut bytes = [0u8; 16];
    getrandom::fill(&mut bytes)?;
    Ok(URL_SAFE_NO_PAD.encode(bytes))
}

/// Takes as long for a near miss as for a wild guess.
fn same(given: &str, expected: &str) -> bool {
    given.len() == expected.len()
        && given
            .bytes()
            .zip(expected.bytes())
            .fold(0, |difference, (a, b)| difference | (a ^ b))
            == 0
}

#[cfg(test)]
mod tests {
    use std::collections::HashSet;

    use super::*;

    const PHONE: IpAddr = IpAddr::V4(std::net::Ipv4Addr::new(192, 168, 0, 50));
    const OTHER: IpAddr = IpAddr::V4(std::net::Ipv4Addr::new(192, 168, 0, 51));

    fn session(now: Instant) -> Session {
        Session::new(SESSION_TTL, now).unwrap()
    }

    #[test]
    fn tokens_are_128_random_bits_in_url_characters() {
        let tokens: HashSet<String> = (0..500).map(|_| new_token().unwrap()).collect();
        assert_eq!(tokens.len(), 500);
        for token in tokens {
            assert_eq!(URL_SAFE_NO_PAD.decode(&token).unwrap().len(), 16);
            assert_eq!(token.len(), 22);
        }
    }

    #[test]
    fn lasts_ten_minutes_and_not_a_moment_longer() {
        let start = Instant::now();
        let session = session(start);
        let admit = |after| session.admit(session.token(), PHONE, start + after);
        assert_eq!(admit(Duration::ZERO), Ok(()));
        assert_eq!(admit(Duration::from_secs(599)), Ok(()));
        assert_eq!(admit(Duration::from_secs(600)), Err(Refusal::Gone));
    }

    #[test]
    fn belongs_to_the_first_phone_with_the_right_token() {
        let now = Instant::now();
        let session = session(now);
        let mut wrong = session.token().to_owned();
        wrong.replace_range(..1, if wrong.starts_with('A') { "B" } else { "A" });
        for token in ["", "x", wrong.as_str()] {
            assert_eq!(session.admit(token, OTHER, now), Err(Refusal::Gone));
        }
        // The failed guesses did not claim it.
        assert_eq!(session.admit(session.token(), PHONE, now), Ok(()));
        assert_eq!(
            session.admit(session.token(), OTHER, now),
            Err(Refusal::Busy)
        );
        assert_eq!(session.admit(session.token(), PHONE, now), Ok(()));
    }

    #[test]
    fn once_over_it_stays_over_and_holds_no_photos() {
        let now = Instant::now();
        let session = session(now);
        session.store(0, Bytes::from_static(b"photo"));
        assert!(session.begin_compose());
        assert!(!session.begin_compose(), "one at a time");
        assert!(session.end(Phase::Stopped));
        assert!(!session.end(Phase::Expired), "the first end wins");
        // A compose that finishes late must not bring it back.
        assert!(!session.advance(Phase::Applied {
            at: Utc::now(),
            count: 1
        }));
        session.store(1, Bytes::from_static(b"late"));
        assert_eq!(session.phase(), Phase::Stopped);
        assert_eq!(session.stored(), Vec::<usize>::new());
        assert_eq!(
            session.admit(session.token(), PHONE, now),
            Err(Refusal::Gone)
        );
    }

    #[test]
    fn reloading_the_page_does_not_reset_the_progress() {
        let session = session(Instant::now());
        assert!(session.opened());
        session.advance(Phase::Editing { count: 3 });
        assert!(!session.opened());
        assert_eq!(session.phase(), Phase::Editing { count: 3 });
    }
}
