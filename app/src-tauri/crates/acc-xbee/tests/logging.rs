//! Phase 11 verify: a CRC failure reaches an on-disk log file through the exact sink shape
//! `app/src-tauri/src/logging.rs` installs in production (`tracing-appender` non-blocking writer
//! → `tracing-subscriber::fmt`), just pointed at a temp file instead of `app_log_dir()`. See
//! `docs/migration-status.md` Phase 11 for how this maps to the plan's verify.

mod support;

use acc_link::DropReason;
use acc_xbee::service::ServiceEvent;
use acc_xbee::XBeeService;

use support::{fragments_of, rx_packet_frame, ManualClock, ScriptedLink, PEER_ADDRESS};

#[test]
fn crc_failure_is_written_to_the_log_file() {
    let dir = tempfile::tempdir().expect("tempdir");
    let appender = tracing_appender::rolling::never(dir.path(), "acc-test.log");
    let (writer, guard) = tracing_appender::non_blocking(appender);
    let subscriber = tracing_subscriber::fmt()
        .with_writer(writer)
        .with_ansi(false)
        .finish();

    tracing::subscriber::with_default(subscriber, || {
        let clock = ManualClock::new();

        // A real fragment, CRC byte flipped — shape stays valid so it reaches `crc16::verify`
        // instead of being dropped earlier as `FragmentTooShort`.
        let mut fragment = fragments_of(b"hello world").remove(0);
        let last = fragment.len() - 1;
        fragment[last] ^= 0xFF;
        let frame = rx_packet_frame(&fragment, PEER_ADDRESS);

        let mut service = XBeeService::new(ScriptedLink::new(clock.clone(), [(0, frame)]), clock);

        let events = service.pump().expect("no serial error");
        assert!(
            events.contains(&ServiceEvent::Dropped(DropReason::CrcFailure)),
            "expected a CRC-failure drop, got {events:?}"
        );
    });

    // Flush the non-blocking writer's background thread before reading the file back.
    drop(guard);

    let entry = std::fs::read_dir(dir.path())
        .expect("read log dir")
        .next()
        .expect("log file was created")
        .expect("dir entry");
    let log_text = std::fs::read_to_string(entry.path()).expect("read log file");

    assert!(
        log_text.to_lowercase().contains("crcfailure"),
        "log file did not mention the CRC failure:\n{log_text}"
    );
}
