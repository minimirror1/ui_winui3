//! Port of `legacy-winui/.../AnimatronicsControlCenter.Tests/BackendPowerSseServiceTests.cs`,
//! plus direct coverage of the two pure pieces the C# service hides: the `data:` line parser and
//! the dual-encoding payload reader.

mod support;

use std::sync::Arc;
use std::time::Duration;

use acc_backend::sse::{
    parse_power_command, BackendPowerSseService, SseEventParser, DEFAULT_RECONNECT_DELAY,
};
use acc_backend::traffic::BackendTrafficPhase;
use acc_backend::{BackendTrafficTap, HttpMethod};
use acc_protocol::BinaryPowerAction;
use support::{
    tap_handle, test_config_with_mapping, FailingSink, RecordingSink, ScriptedSseTransport,
};
use tokio_util::sync::CancellationToken;

/// `POWER_CTRL` for device 2: `src=0 tar=2 cmd=0x05 len=1` then the action byte.
const POWER_CTRL_ON: [u8; 6] = [0x00, 0x02, 0x05, 0x01, 0x00, 0x01];
const POWER_CTRL_OFF: [u8; 6] = [0x00, 0x02, 0x05, 0x01, 0x00, 0x00];
const POWER_CTRL_REBOOT: [u8; 6] = [0x00, 0x02, 0x05, 0x01, 0x00, 0x02];

fn command_event(field: &str, value: &str) -> String {
    format!(
        "data: {{\"eventType\":\"COMMAND\",\"data\":\"{{\\\"{field}\\\":\\\"{value}\\\",\\\"object_id\\\":\\\"obj-1\\\"}}\"}}\n\n"
    )
}

/// Runs one subscription until `condition` holds, then cancels it.
async fn run_until(
    service: Arc<BackendPowerSseService<Arc<ScriptedSseTransport>, Arc<RecordingSink>>>,
    label: &str,
    condition: impl FnMut() -> bool,
) {
    let cancel = CancellationToken::new();
    let task = tokio::spawn({
        let service = Arc::clone(&service);
        let cancel = cancel.clone();
        async move { service.run(cancel).await }
    });

    support::wait_until(label, condition).await;
    cancel.cancel();
    task.await.expect("the subscription task finishes");
}

#[tokio::test]
async fn start_missing_api_key_does_not_open_sse_connection() {
    let transport = Arc::new(ScriptedSseTransport::new(&[""]));
    let mut config = test_config_with_mapping("https://example.invalid", 2, "obj-1");
    config.api_key = String::new();
    let service = Arc::new(BackendPowerSseService::new(
        Arc::clone(&transport),
        config,
        tap_handle(&Arc::new(BackendTrafficTap::new())),
        Some(Arc::new(RecordingSink::new())),
    ));

    assert!(service.subscription_object_ids().is_empty());

    let cancel = CancellationToken::new();
    cancel.cancel();
    Arc::clone(&service).run(cancel).await;

    assert_eq!(transport.request_count(), 0);
}

#[tokio::test]
async fn start_disabled_sync_does_not_open_sse_connection() {
    let transport = Arc::new(ScriptedSseTransport::new(&[""]));
    let mut config = test_config_with_mapping("https://example.invalid", 2, "obj-1");
    config.is_backend_sync_enabled = false;
    let service: BackendPowerSseService<_, Arc<RecordingSink>> = BackendPowerSseService::new(
        Arc::clone(&transport),
        config,
        tap_handle(&Arc::new(BackendTrafficTap::new())),
        None,
    );

    assert!(service.subscription_object_ids().is_empty());
}

#[tokio::test]
async fn start_without_a_mapping_does_not_open_sse_connection() {
    let transport = Arc::new(ScriptedSseTransport::new(&[""]));
    let mut config = test_config_with_mapping("https://example.invalid", 2, "   ");
    config.api_key = "api-key-1".to_owned();
    let service: BackendPowerSseService<_, Arc<RecordingSink>> = BackendPowerSseService::new(
        Arc::clone(&transport),
        config,
        tap_handle(&Arc::new(BackendTrafficTap::new())),
        None,
    );

    assert!(service.subscription_object_ids().is_empty());
}

#[tokio::test]
async fn start_subscribes_once_per_distinct_object_id() {
    let mut config = test_config_with_mapping("https://example.invalid", 2, "obj-1");
    config.device_object_mappings.insert(3, "obj-1".to_owned());
    config.device_object_mappings.insert(4, "obj-2".to_owned());
    config.device_object_mappings.insert(5, String::new());
    let service: BackendPowerSseService<_, Arc<RecordingSink>> = BackendPowerSseService::new(
        Arc::new(ScriptedSseTransport::new(&[""])),
        config,
        tap_handle(&Arc::new(BackendTrafficTap::new())),
        None,
    );

    assert_eq!(service.subscription_object_ids(), ["obj-1", "obj-2"]);
}

#[tokio::test]
async fn start_opens_power_sse_for_mapped_object_and_logs_payload() {
    let transport = Arc::new(ScriptedSseTransport::new(&[
        "data: {\"power_status\":\"ON\"}\n\n",
    ]));
    let tap = Arc::new(BackendTrafficTap::new());
    let service = Arc::new(
        BackendPowerSseService::new(
            Arc::clone(&transport),
            test_config_with_mapping("https://example.invalid", 2, "obj-1"),
            tap_handle(&tap),
            Some(Arc::new(RecordingSink::new())),
        )
        .with_reconnect_delay(Duration::from_millis(10)),
    );

    let entries_tap = Arc::clone(&tap);
    run_until(service, "three traffic entries", move || {
        entries_tap.entries().len() >= 3
    })
    .await;

    let request = transport.request().expect("a request was sent");
    assert_eq!(request.method, HttpMethod::Get);
    assert_eq!(
        request.url,
        "https://example.invalid/v1/service/objects/obj-1/power"
    );
    assert_eq!(request.header("Accept"), Some("text/event-stream"));

    let entries = tap.entries();
    assert_eq!(entries[0].phase, BackendTrafficPhase::Request);
    assert_eq!(entries[0].path, "/v1/service/objects/obj-1/power");
    assert_eq!(entries[1].message, "SSE connected");
    assert!(
        entries
            .iter()
            .any(|entry| entry.message.contains(r#"{"power_status":"ON"}"#)),
        "{entries:?}"
    );
}

#[tokio::test]
async fn start_forwards_power_status_on_to_mapped_device_as_power_ctrl() {
    let transport = Arc::new(ScriptedSseTransport::new(&[&command_event(
        "power_status",
        "ON",
    )]));
    let sink = Arc::new(RecordingSink::new());
    let service = Arc::new(
        BackendPowerSseService::new(
            transport,
            test_config_with_mapping("https://example.invalid", 2, "obj-1"),
            tap_handle(&Arc::new(BackendTrafficTap::new())),
            Some(Arc::clone(&sink)),
        )
        .with_reconnect_delay(Duration::from_millis(10)),
    );

    let sink_probe = Arc::clone(&sink);
    run_until(service, "one forwarded packet", move || {
        sink_probe.sent().len() == 1
    })
    .await;

    assert_eq!(sink.sent()[0].0, 2);
    assert_eq!(sink.sent()[0].1, POWER_CTRL_ON);
}

#[tokio::test]
async fn start_forwards_power_action_reboot_to_mapped_device_as_power_ctrl() {
    let transport = Arc::new(ScriptedSseTransport::new(&[&command_event(
        "power_action",
        "REBOOT",
    )]));
    let sink = Arc::new(RecordingSink::new());
    let service = Arc::new(
        BackendPowerSseService::new(
            transport,
            test_config_with_mapping("https://example.invalid", 2, "obj-1"),
            tap_handle(&Arc::new(BackendTrafficTap::new())),
            Some(Arc::clone(&sink)),
        )
        .with_reconnect_delay(Duration::from_millis(10)),
    );

    let sink_probe = Arc::clone(&sink);
    run_until(service, "one forwarded packet", move || {
        sink_probe.sent().len() == 1
    })
    .await;

    assert_eq!(sink.sent()[0].1, POWER_CTRL_REBOOT);
}

#[tokio::test]
async fn start_reconnects_when_power_sse_stream_ends() {
    let transport = Arc::new(ScriptedSseTransport::new(&[
        &command_event("power_status", "ON"),
        &command_event("power_status", "OFF"),
    ]));
    let tap = Arc::new(BackendTrafficTap::new());
    let sink = Arc::new(RecordingSink::new());
    let service = Arc::new(
        BackendPowerSseService::new(
            Arc::clone(&transport),
            test_config_with_mapping("https://example.invalid", 2, "obj-1"),
            tap_handle(&tap),
            Some(Arc::clone(&sink)),
        )
        .with_reconnect_delay(Duration::from_millis(10)),
    );

    let transport_probe = Arc::clone(&transport);
    let sink_probe = Arc::clone(&sink);
    run_until(service, "a reconnect and two packets", move || {
        transport_probe.request_count() >= 2 && sink_probe.sent().len() >= 2
    })
    .await;

    assert!(transport.request_count() >= 2);
    assert_eq!(sink.sent()[0].1, POWER_CTRL_ON);
    assert_eq!(sink.sent()[1].1, POWER_CTRL_OFF);
    assert!(
        tap.entries()
            .iter()
            .any(|entry| entry.message == "SSE disconnected; reconnecting"),
        "{:?}",
        tap.entries()
    );
}

#[tokio::test]
async fn a_rejected_subscription_logs_the_body_and_retries() {
    let transport = Arc::new(ScriptedSseTransport::rejecting(401, "unauthorized"));
    let tap = Arc::new(BackendTrafficTap::new());
    let service = Arc::new(
        BackendPowerSseService::new(
            Arc::clone(&transport),
            test_config_with_mapping("https://example.invalid", 2, "obj-1"),
            tap_handle(&tap),
            Some(Arc::new(RecordingSink::new())),
        )
        .with_reconnect_delay(Duration::from_millis(10)),
    );

    let transport_probe = Arc::clone(&transport);
    run_until(service, "a retry after rejection", move || {
        transport_probe.request_count() >= 2
    })
    .await;

    let entries = tap.entries();
    assert!(
        entries
            .iter()
            .any(|entry| entry.status_code == Some(401) && entry.message == "unauthorized"),
        "{entries:?}"
    );
}

#[tokio::test]
async fn an_invalid_base_url_logs_once_and_gives_up() {
    let transport = Arc::new(ScriptedSseTransport::new(&[""]));
    let mut config = test_config_with_mapping("   ", 2, "obj-1");
    config.api_key = "api-key-1".to_owned();
    let tap = Arc::new(BackendTrafficTap::new());
    let service: BackendPowerSseService<_, Arc<RecordingSink>> =
        BackendPowerSseService::new(Arc::clone(&transport), config, tap_handle(&tap), None);

    service
        .subscribe_object_power("obj-1", &CancellationToken::new())
        .await;

    assert_eq!(transport.request_count(), 0);
    let entries = tap.entries();
    assert_eq!(entries.len(), 1);
    assert_eq!(entries[0].phase, BackendTrafficPhase::Error);
    assert_eq!(entries[0].message, "Backend base URL is invalid.");
}

#[tokio::test]
async fn a_failing_sink_is_reported_without_stopping_the_subscription() {
    let transport = Arc::new(ScriptedSseTransport::new(&[&command_event(
        "power_status",
        "ON",
    )]));
    let tap = Arc::new(BackendTrafficTap::new());
    let service = Arc::new(
        BackendPowerSseService::new(
            Arc::clone(&transport),
            test_config_with_mapping("https://example.invalid", 2, "obj-1"),
            tap_handle(&tap),
            Some(Arc::new(FailingSink::new("port closed"))),
        )
        .with_reconnect_delay(Duration::from_millis(10)),
    );

    let cancel = CancellationToken::new();
    let task = tokio::spawn({
        let service = Arc::clone(&service);
        let cancel = cancel.clone();
        async move { service.run(cancel).await }
    });

    let tap_probe = Arc::clone(&tap);
    support::wait_until("the forwarding failure", move || {
        tap_probe.entries().iter().any(|entry| {
            entry
                .message
                .contains("POWER_CTRL forwarding failed: port closed")
        })
    })
    .await;
    cancel.cancel();
    task.await.expect("the subscription task finishes");
}

#[test]
fn default_reconnect_delay_is_five_seconds() {
    assert_eq!(DEFAULT_RECONNECT_DELAY, Duration::from_secs(5));
}

#[test]
fn event_parser_emits_one_payload_per_blank_line() {
    let mut parser = SseEventParser::new();

    let payloads = parser.push_chunk("data: one\n\ndata: two\n\n");

    assert_eq!(payloads, ["one", "two"]);
}

#[test]
fn event_parser_joins_multiple_data_lines_with_a_newline() {
    let mut parser = SseEventParser::new();

    assert_eq!(parser.push_chunk("data: a\ndata: b\n\n"), ["a\nb"]);
}

#[test]
fn event_parser_trims_leading_whitespace_after_the_field_name() {
    let mut parser = SseEventParser::new();

    // `line[5..].TrimStart()` — with or without the conventional single space.
    assert_eq!(parser.push_chunk("data:   padded\n\n"), ["padded"]);
    assert_eq!(parser.push_chunk("data:tight\n\n"), ["tight"]);
}

#[test]
fn event_parser_ignores_lines_that_are_not_data_fields() {
    let mut parser = SseEventParser::new();

    let payloads = parser.push_chunk(": heartbeat\nevent: power\nid: 7\ndata: payload\n\n");

    assert_eq!(payloads, ["payload"]);
}

#[test]
fn event_parser_emits_nothing_for_an_event_without_data_lines() {
    let mut parser = SseEventParser::new();

    assert!(parser.push_chunk(": heartbeat\n\n\n").is_empty());
}

#[test]
fn event_parser_handles_chunk_boundaries_anywhere() {
    let mut parser = SseEventParser::new();

    assert!(parser.push_chunk("da").is_empty());
    assert!(parser.push_chunk("ta: spl").is_empty());
    assert!(parser.push_chunk("it\r").is_empty());
    // The `\n` completing a `\r\n` split across chunks must not end a second, empty line.
    assert!(parser.push_chunk("\n").is_empty());
    assert_eq!(parser.push_chunk("\r\n"), ["split"]);
}

#[test]
fn event_parser_accepts_crlf_lf_and_lone_cr_terminators() {
    assert_eq!(
        SseEventParser::new().push_chunk("data: a\r\n\r\n"),
        ["a"],
        "crlf"
    );
    assert_eq!(SseEventParser::new().push_chunk("data: a\n\n"), ["a"], "lf");
    assert_eq!(SseEventParser::new().push_chunk("data: a\r\r"), ["a"], "cr");
}

#[test]
fn event_parser_flushes_an_unterminated_event_at_end_of_stream() {
    // `ReadLineAsync` returns the trailing partial line, and C# calls `RecordDataEvent` once more
    // after the read loop.
    let mut parser = SseEventParser::new();

    assert!(parser.push_chunk("data: trailing").is_empty());
    assert_eq!(parser.finish(), ["trailing"]);
}

#[test]
fn event_parser_finish_is_empty_when_nothing_is_pending() {
    assert!(SseEventParser::new().finish().is_empty());
}

#[test]
fn parse_power_command_reads_the_flat_encoding() {
    let command = parse_power_command(r#"{"object_id":"obj-1","power_status":"OFF"}"#);

    assert_eq!(command, Some(("obj-1".to_owned(), BinaryPowerAction::Off)));
}

#[test]
fn parse_power_command_reads_the_nested_string_encoding() {
    // The dual encoding: `data` is a JSON *string* holding the command object.
    let payload =
        r#"{"eventType":"COMMAND","data":"{\"power_status\":\"ON\",\"object_id\":\"obj-1\"}"}"#;

    assert_eq!(
        parse_power_command(payload),
        Some(("obj-1".to_owned(), BinaryPowerAction::On))
    );
}

#[test]
fn parse_power_command_ignores_an_event_type_that_is_not_a_command() {
    let payload =
        r#"{"eventType":"HEARTBEAT","data":"{\"power_status\":\"ON\",\"object_id\":\"obj-1\"}"}"#;

    assert_eq!(parse_power_command(payload), None);
}

#[test]
fn parse_power_command_matches_the_event_type_case_insensitively() {
    let payload = r#"{"eventType":"command","object_id":"obj-1","power_status":"ON"}"#;

    assert_eq!(
        parse_power_command(payload),
        Some(("obj-1".to_owned(), BinaryPowerAction::On))
    );
}

#[test]
fn parse_power_command_prefers_power_action_then_falls_back_to_power_status() {
    assert_eq!(
        parse_power_command(r#"{"object_id":"obj-1","power_action":"REBOOT","power_status":"ON"}"#),
        Some(("obj-1".to_owned(), BinaryPowerAction::Reboot))
    );

    // A blank `power_action` is not a value, so C#'s `||` falls through.
    assert_eq!(
        parse_power_command(r#"{"object_id":"obj-1","power_action":"   ","power_status":"ON"}"#),
        Some(("obj-1".to_owned(), BinaryPowerAction::On))
    );
}

#[test]
fn parse_power_command_accepts_a_lowercase_and_padded_action() {
    assert_eq!(
        parse_power_command(r#"{"object_id":"obj-1","power_status":"  off  "}"#),
        Some(("obj-1".to_owned(), BinaryPowerAction::Off))
    );
}

#[test]
fn parse_power_command_declines_everything_it_cannot_read() {
    for payload in [
        "not json",
        "[]",
        r#"{"power_status":"ON"}"#,
        r#"{"object_id":"obj-1"}"#,
        r#"{"object_id":"obj-1","power_status":"SPIN"}"#,
        r#"{"object_id":"obj-1","power_status":""}"#,
        r#"{"object_id":"obj-1","power_status":1}"#,
        r#"{"object_id":1,"power_status":"ON"}"#,
        r#"{"eventType":"COMMAND","data":"not json"}"#,
    ] {
        assert_eq!(parse_power_command(payload), None, "{payload}");
    }
}

#[test]
fn parse_power_command_treats_a_non_string_data_member_as_the_command_itself() {
    // Only a *string* `data` is a nested document; an object `data` is not unwrapped, so the
    // command fields have to sit at the top level.
    let payload = r#"{"eventType":"COMMAND","object_id":"obj-1","power_status":"ON","data":{}}"#;

    assert_eq!(
        parse_power_command(payload),
        Some(("obj-1".to_owned(), BinaryPowerAction::On))
    );
}

/// A transport whose streams stay open and idle until the test pushes a chunk — a real backend
/// holding the subscription with no events, which the scripted (always-ending) bodies never model.
#[derive(Default)]
struct IdleSseTransport {
    streams: std::sync::Mutex<Vec<tokio::sync::mpsc::UnboundedSender<Vec<u8>>>>,
}

impl IdleSseTransport {
    fn streams(&self) -> Vec<tokio::sync::mpsc::UnboundedSender<Vec<u8>>> {
        self.streams.lock().unwrap().clone()
    }
}

struct IdleSseBody(tokio::sync::mpsc::UnboundedReceiver<Vec<u8>>);

impl acc_backend::http::SseBody for IdleSseBody {
    fn next_chunk(
        &mut self,
    ) -> acc_backend::http::BoxFuture<'_, Result<Option<Vec<u8>>, acc_backend::TransportError>>
    {
        Box::pin(async move { Ok(self.0.recv().await) })
    }
}

impl acc_backend::http::SseTransport for IdleSseTransport {
    fn open(
        &self,
        _request: acc_backend::http::HttpRequest,
    ) -> acc_backend::http::BoxFuture<
        '_,
        Result<acc_backend::http::SseResponse, acc_backend::TransportError>,
    > {
        let (sender, receiver) = tokio::sync::mpsc::unbounded_channel();
        self.streams.lock().unwrap().push(sender);
        Box::pin(async move {
            Ok(acc_backend::http::SseResponse {
                status: 200,
                body: Box::new(IdleSseBody(receiver)),
            })
        })
    }
}

/// The SSE task as `background.rs` hands it to the supervisor.
fn sse_task(
    transport: &Arc<IdleSseTransport>,
    sink: &Arc<RecordingSink>,
    config: acc_backend::config::BackendConfig,
) -> acc_backend::services::ServiceTask {
    let service = Arc::new(
        BackendPowerSseService::new(
            Arc::clone(transport),
            config,
            tap_handle(&Arc::new(BackendTrafficTap::new())),
            Some(Arc::clone(sink)),
        )
        .with_reconnect_delay(Duration::from_millis(10)),
    );
    Box::new(move |cancel| Box::pin(async move { service.run(cancel).await }))
}

/// Audit B2: a settings save restarts the services (stop + start on the new snapshot). The old
/// subscription, parked on an idle stream, must end with the stop — not linger until the next
/// event and then forward it to the device from the *old* mapping as well.
#[tokio::test]
async fn restart_closes_the_idle_old_subscription_so_only_the_new_mapping_receives_commands() {
    use acc_backend::services::{BackendServiceSupervisor, TokioSpawner};

    let transport = Arc::new(IdleSseTransport::default());
    let sink = Arc::new(RecordingSink::new());
    let mut supervisor = BackendServiceSupervisor::new(Arc::new(TokioSpawner));

    let old_config = test_config_with_mapping("https://example.invalid", 2, "obj-1");
    supervisor.start(
        true,
        &old_config,
        vec![sse_task(&transport, &sink, old_config.clone())],
    );
    support::wait_until("the first subscription connects", || {
        transport.streams().len() == 1
    })
    .await;

    // Restart, remapping obj-1 from device 2 to device 3.
    supervisor.stop();
    let new_config = test_config_with_mapping("https://example.invalid", 3, "obj-1");
    supervisor.start(
        true,
        &new_config,
        vec![sse_task(&transport, &sink, new_config.clone())],
    );
    support::wait_until("the second subscription connects", || {
        transport.streams().len() == 2
    })
    .await;

    let streams = transport.streams();
    support::wait_until("the old subscription's stream is closed", || {
        streams[0].is_closed()
    })
    .await;
    assert!(!streams[1].is_closed(), "the new subscription stays open");

    // The backend now pushes one command to every connection it still holds.
    let event = command_event("power_action", "ON").into_bytes();
    for stream in &streams {
        let _ = stream.send(event.clone());
    }
    let sink_probe = Arc::clone(&sink);
    support::wait_until("the new subscription forwards", move || {
        !sink_probe.sent().is_empty()
    })
    .await;
    tokio::time::sleep(Duration::from_millis(50)).await;

    let devices: Vec<i32> = sink.sent().iter().map(|(device, _)| *device).collect();
    assert_eq!(
        devices,
        vec![3],
        "only the new mapping's device gets the command"
    );
    assert_eq!(
        transport.streams().len(),
        2,
        "no further subscription was opened"
    );

    supervisor.stop();
    support::wait_until("the new subscription's stream is closed", || {
        streams[1].is_closed()
    })
    .await;
}
