//! `SerialSession` — the C# `AddSingleton<ISerialService>` lifetime, pinned on a host with no
//! serial port.
//!
//! The thing worth proving is ownership, not protocol: the session *opens once* and *closes
//! once*, and every operation in between rides the same link. `TrackedLink` wraps `PeerLink`
//! (the simulated radio `serial_service.rs` uses) with two counters — how many links the builder
//! was asked for, and how many were dropped — so "no second open" and "the old handle is
//! released" are assertions rather than code reading.
//!
//! This is the fake-device stand-in for the real `SerialPortLink`: dropping a `SerialPortLink`
//! is what closes the COM port, so a dropped `TrackedLink` is a closed port.

mod support;

use std::io;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;

use acc_xbee::port::SerialLink;
use acc_xbee::serial::PingTimeSource;
use acc_xbee::{SerialConfig, SerialError, SerialService, SerialSession};

use support::{ManualClock, PeerLink, PEER_ADDRESS};

/// A device id the simulator keeps stable state for; device 1 is its square-wave fixture.
const DEVICE_ID: u8 = 2;

/// How many links were opened, and how many were dropped (= ports closed).
#[derive(Clone, Default)]
struct LinkLedger {
    opened: Arc<AtomicUsize>,
    dropped: Arc<AtomicUsize>,
}

impl LinkLedger {
    fn opened(&self) -> usize {
        self.opened.load(Ordering::SeqCst)
    }

    fn dropped(&self) -> usize {
        self.dropped.load(Ordering::SeqCst)
    }
}

/// `PeerLink` that reports its own open and close to a [`LinkLedger`].
struct TrackedLink {
    inner: PeerLink,
    dropped: Arc<AtomicUsize>,
}

impl Drop for TrackedLink {
    fn drop(&mut self) {
        self.dropped.fetch_add(1, Ordering::SeqCst);
    }
}

impl SerialLink for TrackedLink {
    fn write_frame(&mut self, data: &[u8]) -> Result<(), SerialError> {
        self.inner.write_frame(data)
    }

    fn read_chunk(&mut self, buf: &mut [u8]) -> Result<usize, SerialError> {
        self.inner.read_chunk(buf)
    }

    fn clear_buffers(&mut self) -> Result<(), SerialError> {
        self.inner.clear_buffers()
    }
}

fn no_ping_time() -> PingTimeSource {
    Box::new(|| None)
}

/// `commands::device::new_service`'s real branch, in miniature: open the link, wrap it in a
/// service. Returns the builder the session calls, so the test can count its invocations.
fn open_tracked(
    clock: &ManualClock,
    ledger: &LinkLedger,
) -> impl FnOnce() -> Result<SerialService<TrackedLink, ManualClock>, SerialError> {
    let clock = clock.clone();
    let ledger = ledger.clone();

    move || {
        ledger.opened.fetch_add(1, Ordering::SeqCst);
        let link = TrackedLink {
            inner: PeerLink::new(clock.clone()),
            dropped: Arc::clone(&ledger.dropped),
        };

        Ok(SerialService::new(
            SerialConfig {
                virtual_mode: false,
                response_timeout_ms: 2_000,
            },
            link,
            clock,
            no_ping_time(),
        ))
    }
}

#[test]
fn a_fresh_session_holds_nothing() {
    let mut session: SerialSession<TrackedLink, ManualClock> = SerialSession::new();

    assert!(session.service().is_none());
    assert!(session.service_mut().is_none());
    assert!(
        !session.is_connected(),
        "nothing held is `IsConnected == false`, the state every command fails from"
    );
}

#[tokio::test]
async fn connect_holds_the_service_and_runs_the_handshake_once() {
    let clock = ManualClock::new();
    let ledger = LinkLedger::default();
    let mut session = SerialSession::new();

    session
        .connect_with(open_tracked(&clock, &ledger))
        .expect("SH and SL are answered");

    assert_eq!(ledger.opened(), 1);
    assert_eq!(ledger.dropped(), 0, "the port stays open after connect");
    assert!(session.is_connected());
    assert_eq!(
        session.service().expect("held").xbee().address64(),
        PEER_ADDRESS,
        "`connect_with` ran `SerialService::connect`, so the radio registers were read"
    );
}

#[tokio::test]
async fn two_operations_reuse_the_one_open_link() {
    let clock = ManualClock::new();
    let ledger = LinkLedger::default();
    let mut session = SerialSession::new();
    session
        .connect_with(open_tracked(&clock, &ledger))
        .expect("connect");

    for _ in 0..2 {
        let device = session
            .service_mut()
            .expect("the session still holds the service")
            .ping_device(DEVICE_ID)
            .await
            .expect("no serial error")
            .expect("the peer answers PING with PONG");
        assert_eq!(device.id, i32::from(DEVICE_ID));
    }

    assert_eq!(
        ledger.opened(),
        1,
        "the second command must not open a second port — this is the whole point of the \
         session (the probe-era `build_service` opened one per call)"
    );
    assert_eq!(ledger.dropped(), 0);
    assert_eq!(
        session.service().expect("held").xbee().messages_completed(),
        2,
        "both round trips went through the same radio service, so its counter kept running"
    );
}

#[tokio::test]
async fn disconnect_releases_the_live_handle() {
    let clock = ManualClock::new();
    let ledger = LinkLedger::default();
    let mut session = SerialSession::new();
    session
        .connect_with(open_tracked(&clock, &ledger))
        .expect("connect");

    session.disconnect();

    assert_eq!(ledger.dropped(), 1, "the port is closed, not leaked");
    assert!(session.service().is_none());
    assert!(!session.is_connected());

    session.disconnect();
    assert_eq!(ledger.dropped(), 1, "disconnecting twice is a no-op");
    assert_eq!(ledger.opened(), 1, "and never re-opens anything");
}

#[tokio::test]
async fn a_second_connect_drops_the_first_handle_before_opening() {
    let clock = ManualClock::new();
    let ledger = LinkLedger::default();
    let mut session = SerialSession::new();
    session
        .connect_with(open_tracked(&clock, &ledger))
        .expect("first connect");

    session
        .connect_with({
            let ledger = ledger.clone();
            let build = open_tracked(&clock, &ledger);
            move || {
                assert_eq!(
                    ledger.dropped(),
                    1,
                    "the previous link is already released when the new one is opened — \
                     reconnecting to the same COM port must not race its own handle"
                );
                build()
            }
        })
        .expect("second connect");

    assert_eq!(ledger.opened(), 2);
    assert_eq!(ledger.dropped(), 1);
    assert!(session.is_connected());
    assert!(
        session
            .service_mut()
            .expect("held")
            .ping_device(DEVICE_ID)
            .await
            .expect("no serial error")
            .is_some(),
        "the replacement link is the one that answers now"
    );
}

#[tokio::test]
async fn a_failed_connect_leaves_the_session_empty() {
    let clock = ManualClock::new();
    let ledger = LinkLedger::default();
    let mut session = SerialSession::new();
    session
        .connect_with(open_tracked(&clock, &ledger))
        .expect("first connect");

    // Stands in for `SerialPortLink::open` failing — the app's builder is the only thing that can
    // fail here, and the session must not care *which* way it did.
    let failed = session.connect_with(|| {
        Err(SerialError::Write(io::Error::new(
            io::ErrorKind::NotFound,
            "the port is gone",
        )))
    });

    assert!(failed.is_err());
    assert_eq!(
        ledger.dropped(),
        1,
        "the old port is released even when the new one will not open"
    );
    assert!(session.service().is_none());
    assert!(
        !session.is_connected(),
        "a failed reconnect ends disconnected rather than silently back on the old port"
    );
}
