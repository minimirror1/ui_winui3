//! Communication-log behaviour of `SerialService`, the status poll and the motor poll
//! (plan §3 P1): which exchanges write an `acc::comm` line at which level, and that repeated
//! failures collapse into a handful of lines.
//!
//! The sink is the one `tests/logging.rs` uses and `app/src-tauri/src/logging.rs` installs in
//! production — a `tracing-appender` non-blocking writer into `tracing-subscriber::fmt` —
//! pointed at a temp file that is read back after the writer is flushed. Time comes from the
//! `ManualClock` / a hand-fed `now_ms`, so ten minutes of failures cost microseconds.

mod support;

use std::sync::atomic::{AtomicBool, Ordering};

use acc_core::Device;
use acc_protocol::motors::MotorStatePatch;
use acc_protocol::serializer::{
    encode_get_version, encode_unsupported_response, encode_write_file_chunk,
};
use acc_protocol::{BinaryCommand, BinaryErrorCode, BinaryPowerAction, HOST_ID};
use acc_xbee::comm_log::{exchange_level, CommScope, FailureTracker, Outcome, SUMMARY_INTERVAL_MS};
use acc_xbee::motor_poll::{self, MotorPollLog, MotorPollingTarget, MotorStatusSink};
use acc_xbee::serial::PingTimeSource;
use acc_xbee::status_poll::{self, DeviceStatusPingSink, PingResult};
use acc_xbee::{BoxFuture, Clock, SerialConfig, SerialError, SerialService};
use tokio::sync::Mutex;
use tracing::Instrument;
use tracing::Level;

use support::{done_frame, ManualClock, ScriptedLink, PEER_ADDRESS};

const DEVICE_ID: u8 = 2;

// ── the capture harness ─────────────────────────────────────────────────

/// Routes this thread's events through the production sink shape into a temp file.
struct Capture {
    dir: tempfile::TempDir,
    default: tracing::subscriber::DefaultGuard,
    flush: tracing_appender::non_blocking::WorkerGuard,
}

impl Capture {
    /// Records everything up to `max` (the default `info` is what production runs at).
    fn at(max: Level) -> Self {
        let dir = tempfile::tempdir().expect("tempdir");
        let appender = tracing_appender::rolling::never(dir.path(), "acc-test.log");
        let (writer, flush) = tracing_appender::non_blocking(appender);
        let subscriber = tracing_subscriber::fmt()
            .with_writer(writer)
            .with_ansi(false)
            .with_max_level(max)
            .finish();
        Self {
            dir,
            default: tracing::subscriber::set_default(subscriber),
            flush,
        }
    }

    fn info() -> Self {
        Self::at(Level::INFO)
    }

    /// Stops capturing, flushes, and returns the `acc::comm` lines.
    fn lines(self) -> Vec<String> {
        let Self {
            dir,
            default,
            flush,
        } = self;
        drop(default);
        drop(flush);
        let mut text = String::new();
        for entry in std::fs::read_dir(dir.path()).expect("read log dir") {
            let entry = entry.expect("dir entry");
            text.push_str(&std::fs::read_to_string(entry.path()).expect("read log file"));
        }
        text.lines()
            .filter(|line| line.contains("acc::comm"))
            .map(str::to_owned)
            .collect()
    }
}

fn at_level<'a>(lines: &'a [String], level: &str) -> Vec<&'a String> {
    let token = format!(" {level} ");
    lines.iter().filter(|line| line.contains(&token)).collect()
}

// ── fixtures ────────────────────────────────────────────────────────────

fn no_ping_time() -> PingTimeSource {
    Box::new(|| None)
}

fn service_over(
    clock: &ManualClock,
    link: ScriptedLink,
) -> SerialService<ScriptedLink, ManualClock> {
    SerialService::new(
        SerialConfig {
            virtual_mode: false,
            response_timeout_ms: 1_000,
        },
        link,
        clock.clone(),
        no_ping_time(),
    )
}

/// A radio that confirms the first `n` sends with DONE but never answers.
fn done_only(clock: &ManualClock, sends: u16) -> ScriptedLink {
    ScriptedLink::new(
        clock.clone(),
        (1..=sends).map(|msg_id| (0, done_frame(msg_id))),
    )
}

fn silent_service(clock: &ManualClock) -> SerialService<ScriptedLink, ManualClock> {
    service_over(clock, ScriptedLink::silent(clock.clone()))
}

fn virtual_service(clock: &ManualClock) -> SerialService<ScriptedLink, ManualClock> {
    let mut service = SerialService::new(
        SerialConfig {
            virtual_mode: true,
            ..SerialConfig::default()
        },
        ScriptedLink::silent(clock.clone()),
        clock.clone(),
        no_ping_time(),
    );
    service.connect().expect("virtual connect cannot fail");
    service
}

/// A WRITE_FILE_CHUNK ack as the peer would send it.
fn chunk_ack(msg_id: u16, path: &str, offset: u32) -> Vec<u8> {
    let mut payload = Vec::new();
    payload.extend_from_slice(&(path.len() as u16).to_le_bytes());
    payload.extend_from_slice(path.as_bytes());
    payload.extend_from_slice(&offset.to_le_bytes());

    let mut frame = vec![
        DEVICE_ID,
        HOST_ID,
        BinaryCommand::WriteFileChunk.as_u8(),
        0x00,
    ];
    frame.extend_from_slice(&(payload.len() as u16).to_le_bytes());
    frame.extend_from_slice(&payload);

    let fragments = support::fragments_with_msg_id(&frame, msg_id);
    assert_eq!(fragments.len(), 1, "an ack has to stay one fragment here");
    support::rx_packet_frame(&fragments[0], PEER_ADDRESS)
}

/// `CMD_ERROR` refusal, the way a board without GET_VERSION answers.
fn refusal(error_code: u8) -> Vec<u8> {
    let mut frame = vec![DEVICE_ID, HOST_ID, BinaryCommand::Error.as_u8(), 0x01];
    frame.extend_from_slice(&2u16.to_le_bytes());
    frame.extend_from_slice(&[error_code, 0x00]);
    let fragments = support::fragments_of(&frame);
    support::rx_packet_frame(&fragments[0], PEER_ADDRESS)
}

// ── PING ────────────────────────────────────────────────────────────────

#[tokio::test]
async fn a_successful_ping_writes_nothing_at_info_and_one_trace_line_below_it() {
    let clock = ManualClock::new();
    let mut service = virtual_service(&clock);

    let capture = Capture::info();
    let device = service
        .ping_device(DEVICE_ID)
        .await
        .expect("no serial error");
    assert!(device.is_some());
    assert_eq!(capture.lines(), Vec::<String>::new());

    let capture = Capture::at(Level::TRACE);
    service
        .ping_device(DEVICE_ID)
        .await
        .expect("no serial error");
    let lines = capture.lines();
    assert_eq!(lines.len(), 1, "{lines:?}");
    assert!(lines[0].contains("TRACE"), "{lines:?}");
    assert!(lines[0].contains("PING dev=2 outcome=virtual"), "{lines:?}");
}

#[tokio::test]
async fn a_manual_ping_with_no_response_is_one_warning() {
    let clock = ManualClock::new();
    let mut service = service_over(&clock, done_only(&clock, 1));

    let capture = Capture::info();
    let device = service
        .ping_device(DEVICE_ID)
        .await
        .expect("no serial error");
    let lines = capture.lines();

    assert!(device.is_none());
    assert_eq!(lines.len(), 1, "{lines:?}");
    assert_eq!(at_level(&lines, "WARN").len(), 1, "{lines:?}");
    assert!(
        lines[0].contains("PING dev=2 outcome=no_response"),
        "{lines:?}"
    );
    assert!(lines[0].contains("scope=manual"), "{lines:?}");
    assert!(
        lines[0].contains("ms=1000"),
        "the response window: {lines:?}"
    );
}

#[tokio::test]
async fn a_scan_ping_with_no_response_writes_nothing_at_info() {
    let clock = ManualClock::new();
    let mut service = service_over(&clock, done_only(&clock, 1));

    let capture = Capture::info();
    let device = service
        .scoped(CommScope::Scan)
        .ping_device(DEVICE_ID)
        .await
        .expect("no serial error");
    assert!(device.is_none());
    assert_eq!(capture.lines(), Vec::<String>::new());

    // ... and the line is still there for `ACC_LOG=acc::comm=debug`.
    let mut service = service_over(&clock, done_only(&clock, 1));
    let capture = Capture::at(Level::DEBUG);
    service
        .scoped(CommScope::Scan)
        .ping_device(DEVICE_ID)
        .await
        .expect("no serial error");
    let lines = capture.lines();
    assert_eq!(lines.len(), 1, "{lines:?}");
    assert!(
        lines[0].contains("DEBUG") && lines[0].contains("scope=scan"),
        "{lines:?}"
    );
}

#[tokio::test]
async fn the_scope_comes_back_when_the_guard_is_dropped() {
    let clock = ManualClock::new();
    let mut service = service_over(&clock, done_only(&clock, 2));
    assert_eq!(service.scope(), CommScope::Manual);

    let capture = Capture::info();
    {
        let mut scan = service.scoped(CommScope::Scan);
        assert_eq!(scan.scope(), CommScope::Scan);
        scan.ping_device(DEVICE_ID).await.expect("no serial error");
    }
    assert_eq!(service.scope(), CommScope::Manual);
    service
        .ping_device(DEVICE_ID)
        .await
        .expect("no serial error");

    let lines = capture.lines();
    assert_eq!(lines.len(), 1, "only the Manual ping is loud: {lines:?}");
    assert!(lines[0].contains("scope=manual"), "{lines:?}");
}

#[tokio::test]
async fn a_ping_to_a_disconnected_service_is_a_warning_unless_it_is_a_status_poll() {
    let clock = ManualClock::new();
    let mut service = SerialService::new(
        SerialConfig {
            virtual_mode: true,
            ..SerialConfig::default()
        },
        ScriptedLink::silent(clock.clone()),
        clock.clone(),
        no_ping_time(),
    );

    let capture = Capture::info();
    service
        .ping_device(DEVICE_ID)
        .await
        .expect("no serial error");
    let lines = capture.lines();
    assert_eq!(lines.len(), 1, "{lines:?}");
    assert!(
        lines[0].contains("WARN") && lines[0].contains("outcome=not_connected"),
        "{lines:?}"
    );

    let capture = Capture::info();
    service
        .scoped(CommScope::StatusPoll)
        .ping_device(DEVICE_ID)
        .await
        .expect("no serial error");
    assert_eq!(capture.lines(), Vec::<String>::new());
}

// ── polling: repeated failures ──────────────────────────────────────────

/// A GET_MOTOR_STATE source over two real services: one whose radio never answers, one virtual.
struct ServiceSink {
    failing: AtomicBool,
    dead: Mutex<SerialService<ScriptedLink, ManualClock>>,
    alive: Mutex<SerialService<ScriptedLink, ManualClock>>,
}

impl MotorStatusSink for ServiceSink {
    fn get_motor_state(
        &self,
        device_id: u8,
    ) -> BoxFuture<'_, Result<Vec<MotorStatePatch>, SerialError>> {
        Box::pin(async move {
            let service = if self.failing.load(Ordering::SeqCst) {
                &self.dead
            } else {
                &self.alive
            };
            let mut service = service.lock().await;
            let patches = service
                .scoped(CommScope::MotorPoll)
                .get_motor_state(device_id)
                .await;
            patches
        })
    }
}

struct Target;

impl MotorPollingTarget for Target {
    fn device_id(&self) -> Option<u8> {
        Some(DEVICE_ID)
    }

    fn apply(&self, _device_id: u8, _patches: Vec<MotorStatePatch>) {}
}

#[tokio::test]
async fn fifty_failed_motor_polls_are_one_warning_and_the_recovery_one_info() {
    let clock = ManualClock::new();
    let sink = ServiceSink {
        failing: AtomicBool::new(true),
        dead: Mutex::new(silent_service(&clock)),
        alive: Mutex::new(virtual_service(&clock)),
    };
    let mut log = MotorPollLog::new();

    let capture = Capture::info();
    // The sink's services run on the manual clock, where one unanswered query costs 30 s — so
    // the tracker is fed its own 100 ms cadence instead (the 30 s steps are covered below).
    for step in 0..50 {
        motor_poll::poll_once(&sink, &Target, DEVICE_ID, &mut log, step * 100).await;
    }
    sink.failing.store(false, Ordering::SeqCst);
    motor_poll::poll_once(&sink, &Target, DEVICE_ID, &mut log, 5_000).await;
    assert!(
        Clock::now_ms(&clock) > 0,
        "the dead service really did wait out its timeouts"
    );
    let lines = capture.lines();

    let head: Vec<_> = lines.iter().take(5).collect();
    assert_eq!(
        lines.len(),
        2,
        "{} lines, first five: {head:?}",
        lines.len()
    );
    assert_eq!(at_level(&lines, "WARN").len(), 1, "{lines:?}");
    assert!(
        lines[0].contains("failure streak started") && lines[0].contains("GET_MOTOR_STATE"),
        "{lines:?}"
    );
    assert_eq!(at_level(&lines, "INFO").len(), 1, "{lines:?}");
    assert!(
        lines[1].contains("recovered") && lines[1].contains("failures=50"),
        "{lines:?}"
    );
}

#[tokio::test]
async fn failures_every_100_ms_for_ten_minutes_are_at_most_three_lines() {
    struct Dead;
    impl MotorStatusSink for Dead {
        fn get_motor_state(
            &self,
            _id: u8,
        ) -> BoxFuture<'_, Result<Vec<MotorStatePatch>, SerialError>> {
            Box::pin(async { Ok(Vec::new()) })
        }
    }
    struct Alive;
    impl MotorStatusSink for Alive {
        fn get_motor_state(
            &self,
            _id: u8,
        ) -> BoxFuture<'_, Result<Vec<MotorStatePatch>, SerialError>> {
            Box::pin(async {
                Ok(vec![MotorStatePatch {
                    id: 1,
                    status: Some("Normal".into()),
                    ..Default::default()
                }])
            })
        }
    }

    let mut log = MotorPollLog::new();
    let capture = Capture::info();
    for step in 0..=(SUMMARY_INTERVAL_MS / 100) {
        motor_poll::poll_once(&Dead, &Target, DEVICE_ID, &mut log, step * 100).await;
    }
    motor_poll::poll_once(
        &Alive,
        &Target,
        DEVICE_ID,
        &mut log,
        SUMMARY_INTERVAL_MS + 100,
    )
    .await;
    let lines = capture.lines();

    let head: Vec<_> = lines.iter().take(5).collect();
    assert!(
        lines.len() <= 3,
        "{} lines, first five: {head:?}",
        lines.len()
    );
    assert_eq!(
        lines.len(),
        3,
        "start, one 10-minute summary, recovery: {head:?}"
    );
    assert!(
        lines[1].contains("still failing") && lines[1].contains("for_s=600"),
        "{lines:?}"
    );
}

#[tokio::test]
async fn a_motor_leaving_normal_is_one_warning_and_returning_is_one_info() {
    struct Scripted(std::sync::Mutex<Vec<&'static str>>);
    impl MotorStatusSink for Scripted {
        fn get_motor_state(
            &self,
            _id: u8,
        ) -> BoxFuture<'_, Result<Vec<MotorStatePatch>, SerialError>> {
            let status = self.0.lock().unwrap().remove(0);
            Box::pin(async move {
                Ok(vec![MotorStatePatch {
                    id: 3,
                    status: Some(status.into()),
                    ..Default::default()
                }])
            })
        }
    }

    let sink = Scripted(std::sync::Mutex::new(vec![
        "Normal", "Normal", "Error", "Error", "Overload", "Normal", "Normal",
    ]));
    let mut log = MotorPollLog::new();
    let capture = Capture::info();
    for step in 0..7 {
        motor_poll::poll_once(&sink, &Target, DEVICE_ID, &mut log, step * 100).await;
    }
    let lines = capture.lines();

    assert_eq!(lines.len(), 2, "{lines:?}");
    assert!(
        lines[0].contains("WARN")
            && lines[0].contains("motor status anomaly")
            && lines[0].contains("status=Error"),
        "{lines:?}"
    );
    assert!(
        lines[1].contains("INFO") && lines[1].contains("motor status back to normal"),
        "{lines:?}"
    );
}

#[tokio::test]
async fn a_cleared_motor_log_forgets_the_open_streak() {
    struct Dead;
    impl MotorStatusSink for Dead {
        fn get_motor_state(
            &self,
            _id: u8,
        ) -> BoxFuture<'_, Result<Vec<MotorStatePatch>, SerialError>> {
            Box::pin(async { Err(SerialError::Read(std::io::Error::other("gone"))) })
        }
    }
    let mut log = MotorPollLog::new();
    let capture = Capture::info();
    motor_poll::poll_once(&Dead, &Target, DEVICE_ID, &mut log, 0).await;
    log.clear();
    motor_poll::poll_once(&Dead, &Target, DEVICE_ID, &mut log, 100).await;
    let lines = capture.lines();
    assert_eq!(lines.len(), 2, "a restart starts a new streak: {lines:?}");
    assert!(
        lines
            .iter()
            .all(|line| line.contains("failure streak started") && line.contains("port_error")),
        "{lines:?}"
    );
}

struct FakePing {
    answer: AtomicBool,
}

impl DeviceStatusPingSink for FakePing {
    fn ping(&self, device_id: u8) -> BoxFuture<'_, Result<PingResult, SerialError>> {
        let answer = self.answer.load(Ordering::SeqCst);
        Box::pin(async move {
            Ok(if answer {
                PingResult::Reply(Device::new(i32::from(device_id)))
            } else {
                PingResult::NoReply
            })
        })
    }
}

#[tokio::test]
async fn an_unplugged_device_polled_every_5_s_for_an_hour_is_a_handful_of_lines() {
    let ping = FakePing {
        answer: AtomicBool::new(false),
    };
    let mut failures = FailureTracker::new();

    let capture = Capture::info();
    for step in 0..=(3_600_000 / 5_000) {
        status_poll::ping_logged(&ping, 7, &mut failures, step * 5_000).await;
    }
    ping.answer.store(true, Ordering::SeqCst);
    let pong = status_poll::ping_logged(&ping, 7, &mut failures, 3_605_000).await;
    let lines = capture.lines();

    assert!(
        matches!(pong, PingResult::Reply(_)),
        "the PONG still reaches the roster"
    );
    // 1 start + 6 summaries (every 10 minutes, the last at 60:00) + 1 recovery, instead of 721.
    assert_eq!(lines.len(), 8, "{lines:?}");
    assert!(
        lines[0].contains("scope=status_poll") && lines[0].contains("dev=7"),
        "{lines:?}"
    );
    assert!(lines[7].contains("recovered"), "{lines:?}");
}

#[test]
fn a_default_tracker_summarises_every_ten_minutes_like_a_new_one() {
    use acc_xbee::comm_log::{FailureEvent, FailureKey};
    let key = FailureKey::new(1, BinaryCommand::GetMotorState.as_u8());
    let mut tracker = FailureTracker::default();
    let first = tracker.record_failure(key, Outcome::NoResponse, CommScope::MotorPoll, 0);
    assert!(matches!(first, Some(FailureEvent::Started { .. })));
    for ms in (100..SUMMARY_INTERVAL_MS).step_by(100) {
        assert_eq!(
            tracker.record_failure(key, Outcome::NoResponse, CommScope::MotorPoll, ms),
            None
        );
    }
}

// ── file chunks ─────────────────────────────────────────────────────────

#[tokio::test]
async fn ten_successful_write_chunks_write_nothing_at_info() {
    let clock = ManualClock::new();
    let path = "Motion/a.bin";
    // For the n-th request: the radio's DONE, then the device's ack for the chunk's offset.
    let replies = (1..=10u16).map(|n| {
        vec![
            (0, done_frame(n)),
            (0, chunk_ack(n, path, u32::from(n - 1) * 100)),
        ]
    });
    let mut service = service_over(&clock, ScriptedLink::replying(clock.clone(), replies));

    let capture = Capture::info();
    for n in 0..10u32 {
        let packet = encode_write_file_chunk(HOST_ID, DEVICE_ID, path, n * 100, &[0u8; 100]);
        let response = service
            .send_binary_query(DEVICE_ID, BinaryCommand::WriteFileChunk, &packet)
            .await
            .expect("no serial error");
        assert!(response.is_some(), "chunk {n} was acknowledged");
    }
    assert_eq!(capture.lines(), Vec::<String>::new());
}

// ── fire-and-forget commands ────────────────────────────────────────────

#[tokio::test]
async fn a_power_ctrl_without_done_is_one_not_delivered_warning_and_returns_false() {
    let clock = ManualClock::new();
    let mut service = silent_service(&clock);

    let capture = Capture::info();
    let result = service.power_ctrl(DEVICE_ID, BinaryPowerAction::On).await;
    let lines = capture.lines();

    assert!(matches!(result, Ok(false)), "{result:?}");
    assert_eq!(lines.len(), 1, "{lines:?}");
    assert!(lines[0].contains("WARN"), "{lines:?}");
    assert!(
        lines[0].contains("POWER_CTRL dev=2 outcome=not_delivered"),
        "{lines:?}"
    );
    assert!(
        lines[0].contains("follow-up ping"),
        "the line points at the re-ping: {lines:?}"
    );
}

#[tokio::test]
async fn a_confirmed_power_ctrl_is_one_info_line_and_a_virtual_one_says_so() {
    let clock = ManualClock::new();
    let mut service = service_over(&clock, done_only(&clock, 1));
    let capture = Capture::info();
    service
        .power_ctrl(DEVICE_ID, BinaryPowerAction::Off)
        .await
        .expect("sent");
    let lines = capture.lines();
    assert_eq!(lines.len(), 1, "{lines:?}");
    assert!(
        lines[0].contains("INFO") && lines[0].contains("POWER_CTRL dev=2 outcome=ok"),
        "{lines:?}"
    );

    let mut service = virtual_service(&clock);
    let capture = Capture::info();
    service.error_clear(DEVICE_ID).await.expect("sent");
    let lines = capture.lines();
    assert_eq!(lines.len(), 1, "{lines:?}");
    assert!(
        lines[0].contains("ERROR_CLEAR dev=2 outcome=virtual"),
        "{lines:?}"
    );
}

// ── reads, refusals ─────────────────────────────────────────────────────

#[tokio::test]
async fn a_read_is_info_on_success_and_warn_on_failure() {
    let clock = ManualClock::new();
    let mut service = virtual_service(&clock);
    let capture = Capture::info();
    service.get_motors(DEVICE_ID).await.expect("virtual read");
    let lines = capture.lines();
    assert_eq!(lines.len(), 1, "{lines:?}");
    assert!(
        lines[0].contains("INFO") && lines[0].contains("GET_MOTORS dev=2 outcome=virtual"),
        "{lines:?}"
    );

    let mut service = service_over(&clock, done_only(&clock, 1));
    let capture = Capture::info();
    service
        .get_motors(DEVICE_ID)
        .await
        .expect("no serial error");
    let lines = capture.lines();
    assert_eq!(lines.len(), 1, "{lines:?}");
    assert!(
        lines[0].contains("WARN") && lines[0].contains("GET_MOTORS dev=2 outcome=no_response"),
        "{lines:?}"
    );
}

#[tokio::test]
async fn an_old_board_refusing_get_version_is_info_not_a_warning() {
    let clock = ManualClock::new();
    let link = ScriptedLink::new(
        clock.clone(),
        [
            (0, done_frame(1)),
            (0, refusal(BinaryErrorCode::UnknownCmd.as_u8())),
        ],
    );
    let mut service = service_over(&clock, link);

    let capture = Capture::info();
    let response = service
        .send_binary_query(
            DEVICE_ID,
            BinaryCommand::GetVersion,
            &encode_get_version(HOST_ID, DEVICE_ID),
        )
        .await
        .expect("no serial error");
    let lines = capture.lines();

    assert!(
        response.is_some(),
        "the refusal is still returned to the caller"
    );
    assert_eq!(lines.len(), 1, "{lines:?}");
    assert!(lines[0].contains("INFO"), "{lines:?}");
    assert!(
        lines[0].contains("GET_VERSION dev=2 outcome=error_status"),
        "{lines:?}"
    );
    assert!(
        lines[0].contains("status="),
        "the status byte is kept: {lines:?}"
    );
}

/// A `CMD_UNSUPPORTED` answer to `refused_cmd`.
fn unsupported(refused_cmd: u8) -> Vec<u8> {
    let frame = encode_unsupported_response(DEVICE_ID, HOST_ID, refused_cmd);
    support::rx_packet_frame(&support::fragments_of(&frame)[0], PEER_ADDRESS)
}

#[tokio::test]
async fn an_unsupported_query_is_logged_as_such_not_as_silence() {
    let clock = ManualClock::new();
    let cmd = BinaryCommand::GetFiles;
    let link = ScriptedLink::new(
        clock.clone(),
        [(0, done_frame(1)), (0, unsupported(cmd.as_u8()))],
    );
    let mut service = service_over(&clock, link);

    let capture = Capture::info();
    service
        .send_binary_query(DEVICE_ID, cmd, b"request")
        .await
        .expect("no serial error")
        .expect("the refusal is an answer");
    let lines = capture.lines();

    assert_eq!(lines.len(), 1, "{lines:?}");
    assert!(lines[0].contains("WARN"), "{lines:?}");
    assert!(
        lines[0].contains("GET_FILES dev=2 outcome=unsupported_cmd"),
        "{lines:?}"
    );
}

#[tokio::test]
async fn a_refused_fire_and_forget_command_is_logged_when_its_refusal_is_read() {
    // Nothing waits for a POWER_CTRL answer, so the refusal turns up while the follow-up query
    // runs. That query must not take it for its own answer.
    let clock = ManualClock::new();
    let link = ScriptedLink::new(
        clock.clone(),
        [
            (0, done_frame(1)),
            (0, unsupported(BinaryCommand::PowerCtrl.as_u8())),
            (0, done_frame(2)),
        ],
    );
    let mut service = service_over(&clock, link);

    let capture = Capture::info();
    service
        .power_ctrl(DEVICE_ID, BinaryPowerAction::On)
        .await
        .expect("sent");
    let answer = service
        .send_binary_query(DEVICE_ID, BinaryCommand::GetFiles, b"request")
        .await
        .expect("no serial error");
    let lines = capture.lines();

    assert_eq!(answer, None);
    let refusals: Vec<_> = lines
        .iter()
        .filter(|line| line.contains("outcome=unsupported_cmd"))
        .collect();
    assert_eq!(refusals.len(), 1, "{lines:?}");
    assert!(
        refusals[0].contains("WARN")
            && refusals[0].contains("POWER_CTRL dev=2")
            && refusals[0].contains("opcode=0x05"),
        "{lines:?}"
    );
}

#[test]
fn only_a_refusal_of_get_version_is_downgraded() {
    let version = BinaryCommand::GetVersion.as_u8();
    assert_eq!(
        exchange_level(version, Outcome::ErrorStatus(1), CommScope::Manual),
        Level::INFO
    );
    assert_eq!(
        exchange_level(version, Outcome::UnsupportedCmd, CommScope::Manual),
        Level::INFO
    );
    assert_eq!(
        exchange_level(version, Outcome::NoResponse, CommScope::Manual),
        Level::WARN
    );
    assert_eq!(
        exchange_level(version, Outcome::PortError, CommScope::Manual),
        Level::WARN
    );
    let files = BinaryCommand::GetFiles.as_u8();
    assert_eq!(
        exchange_level(files, Outcome::ErrorStatus(1), CommScope::Manual),
        Level::WARN
    );
}

// ── the op span ─────────────────────────────────────────────────────────

#[tokio::test]
async fn the_op_span_fields_appear_on_the_comm_line_across_an_await() {
    let clock = ManualClock::new();
    let mut service = silent_service(&clock);

    let capture = Capture::info();
    let span = tracing::info_span!("op", op_id = "t-0042", actor = "server_sse");
    async {
        service
            .power_ctrl(DEVICE_ID, BinaryPowerAction::On)
            .await
            .expect("sent");
    }
    .instrument(span)
    .await;
    let lines = capture.lines();

    assert_eq!(lines.len(), 1, "{lines:?}");
    assert!(lines[0].contains("op{"), "{lines:?}");
    assert!(
        lines[0].contains("op_id=") && lines[0].contains("t-0042"),
        "{lines:?}"
    );
    assert!(
        lines[0].contains("actor=") && lines[0].contains("server_sse"),
        "{lines:?}"
    );
    assert!(lines[0].contains("outcome=not_delivered"), "{lines:?}");
}
