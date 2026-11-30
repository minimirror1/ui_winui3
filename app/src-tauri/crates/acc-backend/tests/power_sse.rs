//! Port of `legacy-winui/.../AnimatronicsControlCenter.Tests/BackendPowerSseServiceTests.cs`,
//! plus direct coverage of the two pure pieces the C# service hides: the `data:` line parser and
//! the dual-encoding payload reader.

mod support;

use std::sync::Arc;
use std::time::Duration;

use acc_backend::sse::{
    parse_power_command, BackendPowerSseService, SseEventParser, Utf8ChunkDecoder,
    DEFAULT_IDLE_TIMEOUT, DEFAULT_RECONNECT_DELAY, ERROR_BODY_CAP, ERROR_BODY_TRUNCATED_MARKER,
    MAX_SSE_EVENT_BYTES, MAX_SSE_LINE_BYTES,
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

/// t19-c6a: a network read can end in the middle of a multibyte character. The read loop must
/// carry the partial bytes into the next read instead of decoding each read on its own, which
/// turned the split character into U+FFFD.
#[tokio::test]
async fn a_korean_name_split_mid_character_across_reads_arrives_intact() {
    let event =
        "data: {\"power_status\":\"ON\",\"object_id\":\"obj-1\",\"name\":\"전원 장치 😀\"}\n\n";
    let bytes = event.as_bytes();
    // `전` is three bytes; cut after its first byte.
    let cut = event.find('전').expect("the event holds the name") + 1;
    let transport = Arc::new(ScriptedSseTransport::chunked_bytes(vec![
        bytes[..cut].to_vec(),
        bytes[cut..].to_vec(),
    ]));
    let tap = Arc::new(BackendTrafficTap::new());
    let sink = Arc::new(RecordingSink::new());
    let service = Arc::new(
        BackendPowerSseService::new(
            transport,
            test_config_with_mapping("https://example.invalid", 2, "obj-1"),
            tap_handle(&tap),
            Some(Arc::clone(&sink)),
        )
        .with_reconnect_delay(Duration::from_millis(10)),
    );

    let sink_probe = Arc::clone(&sink);
    run_until(service, "one forwarded packet", move || {
        sink_probe.sent().len() == 1
    })
    .await;

    let expected = format!("SSE data: {}", &event["data: ".len()..event.len() - 2]);
    let entries = tap.entries();
    assert!(
        entries.iter().any(|entry| entry.message == expected),
        "{entries:?}"
    );
    assert!(
        entries
            .iter()
            .all(|entry| !entry.message.contains('\u{FFFD}')),
        "{entries:?}"
    );
    assert_eq!(sink.sent()[0].1, POWER_CTRL_ON);
}

/// q10-c3-5: a hand-edited mapping can hold any integer. Only 1..=254 addresses one device —
/// 0 is the host, 255 broadcasts to every device, and 300 used to wrap onto device 44. Those
/// are skipped with a traffic-log entry instead of being sent.
#[tokio::test]
async fn a_mapping_outside_the_unicast_range_is_logged_and_never_sent() {
    for device_id in [300, 255, 0, -1] {
        let transport = Arc::new(ScriptedSseTransport::new(&[&command_event(
            "power_status",
            "OFF",
        )]));
        let sink = Arc::new(RecordingSink::new());
        let tap = Arc::new(BackendTrafficTap::new());
        let service = Arc::new(
            BackendPowerSseService::new(
                transport,
                test_config_with_mapping("https://example.invalid", device_id, "obj-1"),
                tap_handle(&tap),
                Some(Arc::clone(&sink)),
            )
            .with_reconnect_delay(Duration::from_millis(10)),
        );

        let expected = format!(
            "POWER_CTRL not forwarded for object obj-1: device id must be 1–254 (got {device_id})"
        );
        let tap_probe = Arc::clone(&tap);
        let probe_message = expected.clone();
        run_until(service, "the skipped mapping", move || {
            tap_probe
                .entries()
                .iter()
                .any(|entry| entry.message == probe_message)
        })
        .await;

        assert!(
            sink.sent().is_empty(),
            "device {device_id}: {:?}",
            sink.sent()
        );
        let entry = tap
            .entries()
            .into_iter()
            .find(|entry| entry.message == expected)
            .expect("the skip is recorded");
        assert_eq!(entry.phase, BackendTrafficPhase::Error);
    }
}

#[tokio::test]
async fn a_mapping_inside_the_unicast_range_is_sent_to_that_device() {
    let transport = Arc::new(ScriptedSseTransport::new(&[&command_event(
        "power_status",
        "ON",
    )]));
    let sink = Arc::new(RecordingSink::new());
    let service = Arc::new(
        BackendPowerSseService::new(
            transport,
            test_config_with_mapping("https://example.invalid", 5, "obj-1"),
            tap_handle(&Arc::new(BackendTrafficTap::new())),
            Some(Arc::clone(&sink)),
        )
        .with_reconnect_delay(Duration::from_millis(10)),
    );

    let sink_probe = Arc::clone(&sink);
    run_until(service, "one forwarded packet", move || {
        !sink_probe.sent().is_empty()
    })
    .await;

    assert_eq!(
        sink.sent()[0],
        (5, vec![0x00, 0x05, 0x05, 0x01, 0x00, 0x01])
    );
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
fn default_idle_timeout_is_ninety_seconds() {
    assert_eq!(DEFAULT_IDLE_TIMEOUT, Duration::from_secs(90));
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

/// The read loop's decoding path: each read through the UTF-8 decoder into the parser, then at
/// end of stream the decoder's leftovers before the parser's own flush.
fn decode_and_parse(chunks: &[&[u8]]) -> Vec<String> {
    let mut decoder = Utf8ChunkDecoder::new();
    let mut parser = SseEventParser::new();
    let mut payloads = Vec::new();
    for chunk in chunks {
        payloads.extend(parser.push_chunk(&decoder.push(chunk)));
    }
    payloads.extend(parser.push_chunk(&decoder.finish()));
    payloads.extend(parser.finish());
    payloads
}

/// Every way to cut `bytes` into one, two or three pieces, plus fixed-size chunkings of 1..=4.
fn every_split(bytes: &[u8]) -> Vec<Vec<&[u8]>> {
    let mut splits = vec![vec![bytes]];
    for first in 0..=bytes.len() {
        splits.push(vec![&bytes[..first], &bytes[first..]]);
        for second in first..=bytes.len() {
            splits.push(vec![
                &bytes[..first],
                &bytes[first..second],
                &bytes[second..],
            ]);
        }
    }
    for size in 1..=4 {
        splits.push(bytes.chunks(size).collect());
    }
    splits
}

#[test]
fn multibyte_characters_survive_every_chunk_boundary() {
    let bytes = "data: 안녕 世界 😀\n\n".as_bytes();

    for chunks in every_split(bytes) {
        assert_eq!(decode_and_parse(&chunks), ["안녕 世界 😀"], "{chunks:?}");
    }
}

#[test]
fn malformed_bytes_decode_like_from_utf8_lossy_and_parsing_continues() {
    // 0xFF never appears in UTF-8, 0x80 is a lone continuation byte, and E3 81 is a truncated
    // three-byte sequence cut short by ASCII.
    let bytes: &[u8] = b"data: a\xFFb\x80c\xE3\x81Zd\n\ndata: \xEB\x81\x9D\n\n";
    let lossy = String::from_utf8_lossy(bytes);
    let expected: Vec<String> = SseEventParser::new().push_chunk(&lossy);
    assert_eq!(expected, ["a\u{FFFD}b\u{FFFD}c\u{FFFD}Zd", "끝"]);

    for chunks in every_split(bytes) {
        assert_eq!(decode_and_parse(&chunks), expected, "{chunks:?}");
    }
}

#[test]
fn decoded_text_equals_from_utf8_lossy_for_any_split() {
    let corpus: &[&[u8]] = &[
        "plain ascii".as_bytes(),
        "안녕 世界 😀".as_bytes(),
        b"\xFF\xFE\x80\x80",
        b"\xF0\x9F\x98\xF0\x9F\x98\x80",
        b"\xE3\x81\xE3\x81\x82",
        b"\xED\xA0\x80 surrogate",
        b"\xC0\xAF overlong",
        b"tail \xF0\x9F",
    ];

    for bytes in corpus {
        let expected = String::from_utf8_lossy(bytes);
        for chunks in every_split(bytes) {
            let mut decoder = Utf8ChunkDecoder::new();
            let mut decoded: String = chunks.iter().map(|chunk| decoder.push(chunk)).collect();
            decoded.push_str(&decoder.finish());
            assert_eq!(decoded, expected, "{chunks:?}");
        }
    }
}

#[test]
fn a_partial_sequence_left_at_end_of_stream_flushes_as_one_replacement_character() {
    let mut decoder = Utf8ChunkDecoder::new();
    assert_eq!(decoder.push(b"x\xF0\x9F\x98"), "x");
    assert_eq!(decoder.finish(), "\u{FFFD}");
    assert_eq!(decoder.finish(), "", "finish leaves nothing behind");

    assert_eq!(
        decode_and_parse(&[b"data: x\xF0", b"\x9F\x98"]),
        ["x\u{FFFD}"]
    );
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
/// With `rejection` set, every stream answers with that status instead: a rejection whose body
/// stalls.
#[derive(Default)]
struct IdleSseTransport {
    streams: std::sync::Mutex<Vec<tokio::sync::mpsc::UnboundedSender<Vec<u8>>>>,
    rejection: Option<u16>,
}

impl IdleSseTransport {
    fn rejecting(status: u16) -> Self {
        Self {
            rejection: Some(status),
            ..Self::default()
        }
    }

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
        let status = self.rejection.unwrap_or(200);
        Box::pin(async move {
            Ok(acc_backend::http::SseResponse {
                status,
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

// --- Audit M2: idle watchdog -------------------------------------------------------------------

const IDLE_TIMEOUT: Duration = Duration::from_millis(150);
const IDLE_ERROR: &str = "SSE error; reconnecting: SSE idle for 0.15 s";

/// One subscription on an [`IdleSseTransport`] with a short idle timeout, already running.
fn spawn_idle_watched(
    transport: &Arc<IdleSseTransport>,
    tap: &Arc<BackendTrafficTap>,
    sink: &Arc<RecordingSink>,
) -> (CancellationToken, tokio::task::JoinHandle<()>) {
    let service = Arc::new(
        BackendPowerSseService::new(
            Arc::clone(transport),
            test_config_with_mapping("https://example.invalid", 2, "obj-1"),
            tap_handle(tap),
            Some(Arc::clone(sink)),
        )
        .with_reconnect_delay(Duration::from_millis(10))
        .with_idle_timeout(IDLE_TIMEOUT),
    );
    let cancel = CancellationToken::new();
    let task = tokio::spawn({
        let cancel = cancel.clone();
        async move { service.run(cancel).await }
    });
    (cancel, task)
}

fn error_messages(tap: &BackendTrafficTap) -> Vec<String> {
    tap.entries()
        .into_iter()
        .filter(|entry| entry.phase == BackendTrafficPhase::Error)
        .map(|entry| entry.message)
        .collect()
}

/// A server that accepts and then says nothing (half-open socket, silent proxy) is dropped
/// after the idle timeout and goes through the normal reconnect path.
#[tokio::test]
async fn a_silent_stream_is_dropped_after_the_idle_timeout_and_reconnected() {
    let transport = Arc::new(IdleSseTransport::default());
    let tap = Arc::new(BackendTrafficTap::new());
    let sink = Arc::new(RecordingSink::new());
    let (cancel, task) = spawn_idle_watched(&transport, &tap, &sink);

    support::wait_until("a second connection after the idle timeout", || {
        transport.streams().len() >= 2
    })
    .await;
    let streams = transport.streams();
    assert!(streams[0].is_closed(), "the silent connection was dropped");
    assert!(
        error_messages(&tap).iter().any(|message| message == IDLE_ERROR),
        "{:?}",
        tap.entries()
    );
    assert!(
        !error_messages(&tap)
            .iter()
            .any(|message| message == "SSE disconnected; reconnecting"),
        "an idle drop is reported once, as an error"
    );
    assert!(sink.sent().is_empty(), "nothing was forwarded");

    cancel.cancel();
    task.await.expect("the subscription task finishes");
}

/// Keepalive comments arriving faster than the timeout keep the stream alive for many multiples
/// of it: the timer measures silence between chunks, not the stream's age.
#[tokio::test]
async fn keepalive_comments_keep_a_long_stream_open() {
    let transport = Arc::new(IdleSseTransport::default());
    let tap = Arc::new(BackendTrafficTap::new());
    let sink = Arc::new(RecordingSink::new());
    let (cancel, task) = spawn_idle_watched(&transport, &tap, &sink);

    support::wait_until("the subscription connects", || {
        transport.streams().len() == 1
    })
    .await;
    let stream = transport.streams()[0].clone();
    // 12 × 50 ms = 4× the idle timeout.
    for _ in 0..12 {
        tokio::time::sleep(Duration::from_millis(50)).await;
        stream.send(b": ping\n\n".to_vec()).expect("the stream is still open");
    }
    stream
        .send(command_event("power_action", "ON").into_bytes())
        .expect("the stream is still open");
    support::wait_until("the command is forwarded", || !sink.sent().is_empty()).await;

    assert_eq!(sink.sent(), vec![(2, POWER_CTRL_ON.to_vec())]);
    assert_eq!(transport.streams().len(), 1, "never reconnected");
    assert!(error_messages(&tap).is_empty(), "{:?}", tap.entries());

    cancel.cancel();
    task.await.expect("the subscription task finishes");
}

/// A data event after a gap shorter than the timeout is delivered on the same connection.
#[tokio::test]
async fn a_data_event_after_a_gap_shorter_than_the_idle_timeout_is_delivered() {
    let transport = Arc::new(IdleSseTransport::default());
    let tap = Arc::new(BackendTrafficTap::new());
    let sink = Arc::new(RecordingSink::new());
    let (cancel, task) = spawn_idle_watched(&transport, &tap, &sink);

    support::wait_until("the subscription connects", || {
        transport.streams().len() == 1
    })
    .await;
    let stream = transport.streams()[0].clone();
    stream
        .send(command_event("power_action", "ON").into_bytes())
        .unwrap();
    tokio::time::sleep(Duration::from_millis(100)).await;
    stream
        .send(command_event("power_action", "OFF").into_bytes())
        .expect("still open after a 100 ms gap");
    support::wait_until("both commands are forwarded", || sink.sent().len() == 2).await;

    assert_eq!(sink.sent()[1].1, POWER_CTRL_OFF);
    assert_eq!(transport.streams().len(), 1);
    assert!(error_messages(&tap).is_empty(), "{:?}", tap.entries());

    cancel.cancel();
    task.await.expect("the subscription task finishes");
}

/// Cancellation during the idle wait wins at once: the idle timeout never fires afterwards and
/// nothing reconnects.
#[tokio::test]
async fn cancel_during_the_idle_wait_ends_promptly_without_an_error() {
    let transport = Arc::new(IdleSseTransport::default());
    let tap = Arc::new(BackendTrafficTap::new());
    let sink = Arc::new(RecordingSink::new());
    let (cancel, task) = spawn_idle_watched(&transport, &tap, &sink);

    support::wait_until("the subscription connects", || {
        transport.streams().len() == 1
    })
    .await;
    tokio::time::sleep(Duration::from_millis(50)).await;
    cancel.cancel();
    tokio::time::timeout(Duration::from_millis(100), task)
        .await
        .expect("the task ends promptly after cancel")
        .expect("the subscription task finishes");

    // Past where the idle timeout would have fired.
    tokio::time::sleep(IDLE_TIMEOUT * 2).await;
    assert!(transport.streams()[0].is_closed());
    assert_eq!(transport.streams().len(), 1, "no reconnect after cancel");
    // The pre-existing end-of-stream line is the only one; the idle timeout never fired.
    assert_eq!(
        error_messages(&tap),
        vec!["SSE disconnected; reconnecting".to_owned()]
    );
}

/// The connection opened after an idle drop works normally, and the dropped one cannot deliver.
#[tokio::test]
async fn the_connection_after_an_idle_reconnect_delivers_events() {
    let transport = Arc::new(IdleSseTransport::default());
    let tap = Arc::new(BackendTrafficTap::new());
    let sink = Arc::new(RecordingSink::new());
    let (cancel, task) = spawn_idle_watched(&transport, &tap, &sink);

    support::wait_until("a reconnect after the idle timeout", || {
        transport.streams().len() == 2
    })
    .await;
    let streams = transport.streams();
    let event = command_event("power_action", "ON").into_bytes();
    assert!(streams[0].send(event.clone()).is_err(), "the old stream is gone");
    streams[1].send(event).expect("the new stream is open");
    support::wait_until("the new connection forwards", || !sink.sent().is_empty()).await;

    assert_eq!(sink.sent(), vec![(2, POWER_CTRL_ON.to_vec())]);

    cancel.cancel();
    task.await.expect("the subscription task finishes");
}

// --- q10-c3-4: bounded rejection body ----------------------------------------------------------

/// The logged messages of every response entry carrying `status`.
fn response_messages(tap: &BackendTrafficTap, status: u16) -> Vec<String> {
    tap.entries()
        .into_iter()
        .filter(|entry| {
            entry.phase == BackendTrafficPhase::Response && entry.status_code == Some(status)
        })
        .map(|entry| entry.message)
        .collect()
}

/// Runs a rejecting scripted transport until its first rejection is logged.
async fn first_rejection_body(
    transport: ScriptedSseTransport,
    status: u16,
) -> (String, Vec<String>) {
    let tap = Arc::new(BackendTrafficTap::new());
    let service = Arc::new(
        BackendPowerSseService::new(
            Arc::new(transport),
            test_config_with_mapping("https://example.invalid", 2, "obj-1"),
            tap_handle(&tap),
            Some(Arc::new(RecordingSink::new())),
        )
        .with_reconnect_delay(Duration::from_millis(10)),
    );

    let probe = Arc::clone(&tap);
    run_until(service, "the rejection is logged", move || {
        !response_messages(&probe, status).is_empty()
    })
    .await;

    (
        response_messages(&tap, status).remove(0),
        error_messages(&tap),
    )
}

/// A 503 whose body never finishes, under the default (90 s) idle timeout: cancellation ends the
/// read at once and logs nothing for the abandoned attempt.
#[tokio::test]
async fn cancel_while_a_rejection_body_stalls_ends_promptly_without_logging() {
    let transport = Arc::new(IdleSseTransport::rejecting(503));
    let tap = Arc::new(BackendTrafficTap::new());
    let service = Arc::new(BackendPowerSseService::new(
        Arc::clone(&transport),
        test_config_with_mapping("https://example.invalid", 2, "obj-1"),
        tap_handle(&tap),
        Some(Arc::new(RecordingSink::new())),
    ));
    let cancel = CancellationToken::new();
    let task = tokio::spawn({
        let cancel = cancel.clone();
        async move { service.run(cancel).await }
    });

    support::wait_until("the subscription is rejected", || {
        transport.streams().len() == 1
    })
    .await;
    tokio::time::sleep(Duration::from_millis(50)).await;
    cancel.cancel();
    tokio::time::timeout(Duration::from_millis(100), task)
        .await
        .expect("the task ends promptly after cancel")
        .expect("the subscription task finishes");

    assert!(transport.streams()[0].is_closed(), "the body was dropped");
    assert_eq!(transport.streams().len(), 1, "no reconnect after cancel");
    assert!(error_messages(&tap).is_empty(), "{:?}", tap.entries());
    assert!(
        response_messages(&tap, 503).is_empty(),
        "{:?}",
        tap.entries()
    );
}

/// The same stall through the supervisor: `stop()` ends the subscription, which no longer leaks
/// past a restart.
#[tokio::test]
async fn stop_ends_a_subscription_stuck_on_a_rejection_body() {
    use acc_backend::services::{BackendServiceSupervisor, TokioSpawner};

    let transport = Arc::new(IdleSseTransport::rejecting(503));
    let sink = Arc::new(RecordingSink::new());
    let mut supervisor = BackendServiceSupervisor::new(Arc::new(TokioSpawner));
    let config = test_config_with_mapping("https://example.invalid", 2, "obj-1");
    supervisor.start(
        true,
        &config,
        vec![sse_task(&transport, &sink, config.clone())],
    );
    support::wait_until("the subscription is rejected", || {
        transport.streams().len() == 1
    })
    .await;

    supervisor.stop();

    let stream = transport.streams()[0].clone();
    support::wait_until("the stalled body is dropped", || stream.is_closed()).await;
    tokio::time::sleep(Duration::from_millis(50)).await;
    assert_eq!(transport.streams().len(), 1, "nothing reconnected");
}

/// Without a cancel, a stalled rejection body ends after the idle timeout with an error, and the
/// loop reconnects as usual.
#[tokio::test]
async fn a_stalled_rejection_body_times_out_and_reconnects() {
    let transport = Arc::new(IdleSseTransport::rejecting(503));
    let tap = Arc::new(BackendTrafficTap::new());
    let sink = Arc::new(RecordingSink::new());
    let (cancel, task) = spawn_idle_watched(&transport, &tap, &sink);

    support::wait_until("a reconnect after the idle timeout", || {
        transport.streams().len() >= 2
    })
    .await;
    assert!(
        transport.streams()[0].is_closed(),
        "the stalled body was dropped"
    );
    let errors = error_messages(&tap);
    assert_eq!(
        errors[0], "SSE error; reconnecting: SSE error body incomplete after 0.15 s",
        "{errors:?}"
    );
    assert!(
        !errors
            .iter()
            .any(|message| message == "SSE disconnected; reconnecting"),
        "a timed-out body is reported once, as an error"
    );

    cancel.cancel();
    task.await.expect("the subscription task finishes");
}

/// A 1 MiB rejection body is logged as its first 64 KiB plus the truncation marker.
#[tokio::test]
async fn a_huge_rejection_body_is_truncated_at_the_cap() {
    // 10 000-byte chunks, so the cap falls inside a chunk.
    let total = 1024 * 1024;
    let chunks: Vec<Vec<u8>> = (0..total)
        .step_by(10_000)
        .map(|start| vec![b'x'; 10_000.min(total - start)])
        .collect();
    let transport = ScriptedSseTransport::rejecting_chunks(503, chunks);

    let (body, errors) = first_rejection_body(transport, 503).await;

    assert_eq!(ERROR_BODY_CAP, 64 * 1024);
    assert_eq!(
        body.len(),
        ERROR_BODY_CAP + ERROR_BODY_TRUNCATED_MARKER.len()
    );
    assert!(body.ends_with(ERROR_BODY_TRUNCATED_MARKER));
    assert!(body[..ERROR_BODY_CAP].bytes().all(|byte| byte == b'x'));
    assert_eq!(errors[0], "SSE disconnected; reconnecting");
}

/// A Korean body split in the middle of a character decodes intact.
#[tokio::test]
async fn a_multibyte_character_split_across_chunks_decodes_intact() {
    let text = "서버 점검 중입니다";
    let bytes = text.as_bytes();
    // Byte 1 is inside the 3-byte "서".
    let transport =
        ScriptedSseTransport::rejecting_chunks(503, vec![bytes[..1].to_vec(), bytes[1..].to_vec()]);

    let (body, _) = first_rejection_body(transport, 503).await;

    assert_eq!(body, text);
}

/// A short 5xx body in several chunks is logged whole, unmarked, then the usual disconnect line.
#[tokio::test]
async fn a_short_rejection_body_is_logged_as_before() {
    let transport = ScriptedSseTransport::rejecting_chunks(
        503,
        vec![b"service ".to_vec(), b"unavailable".to_vec()],
    );

    let (body, errors) = first_rejection_body(transport, 503).await;

    assert_eq!(body, "service unavailable");
    assert_eq!(errors[0], "SSE disconnected; reconnecting");
}

/// t19-c14a: an over-long line is discarded as it streams in — the buffer never holds more than
/// the cap — and the event it belonged to is dropped and counted; the next event still parses.
#[test]
fn parser_drops_an_event_with_an_over_long_line_and_keeps_going() {
    let mut parser = SseEventParser::new();
    let mut payloads = parser.push_chunk("data: ");
    let filler = "x".repeat(64 * 1024);
    for _ in 0..(MAX_SSE_LINE_BYTES / filler.len() + 2) {
        payloads.extend(parser.push_chunk(&filler));
    }
    payloads.extend(parser.push_chunk("\n\ndata: ok\n\n"));

    assert_eq!(payloads, vec!["ok".to_owned()]);
    assert_eq!(parser.take_dropped(), 1);
    assert_eq!(parser.take_dropped(), 0);
}

/// t19-c14a: many lines each under the line cap but together over the event cap drop the event.
#[test]
fn parser_drops_an_event_whose_data_exceeds_the_event_cap() {
    let mut parser = SseEventParser::new();
    let line = format!("data: {}\n", "y".repeat(MAX_SSE_EVENT_BYTES / 4));
    let mut payloads = Vec::new();
    for _ in 0..5 {
        payloads.extend(parser.push_chunk(&line));
    }
    payloads.extend(parser.push_chunk("\ndata: next\n\n"));

    assert_eq!(payloads, vec!["next".to_owned()]);
    assert_eq!(parser.take_dropped(), 1);

    // Exactly at the cap still passes.
    let mut parser = SseEventParser::new();
    let exact = format!("data: {}\n\n", "z".repeat(MAX_SSE_EVENT_BYTES));
    assert_eq!(parser.push_chunk(&exact).len(), 1);
    assert_eq!(parser.take_dropped(), 0);
}

/// t19-c14a: an oversized event is logged as a dropped-event error and the stream carries on —
/// the command after it is still forwarded on the same connection.
#[tokio::test]
async fn oversized_event_is_logged_and_the_stream_continues() {
    let huge = format!("data: {}\n\n", "q".repeat(MAX_SSE_EVENT_BYTES + 1));
    let next = command_event("power_action", "ON");
    let transport = Arc::new(ScriptedSseTransport::chunked_bytes(vec![
        huge.into_bytes(),
        next.into_bytes(),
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
        .with_reconnect_delay(Duration::from_secs(60)),
    );

    let sink_probe = Arc::clone(&sink);
    run_until(service, "the command after the oversized event", move || {
        sink_probe.sent().len() == 1
    })
    .await;

    let entries = tap.entries();
    assert!(
        entries
            .iter()
            .any(|entry| entry.message.starts_with("SSE event dropped")),
        "{:?}",
        entries.iter().map(|entry| &entry.message[..entry.message.len().min(80)]).collect::<Vec<_>>()
    );
    assert!(entries.iter().all(|entry| entry.message.len() < 4096));
    assert_eq!(transport.request_count(), 1, "no reconnect for one bad event");
    assert_eq!(sink.sent()[0].1, POWER_CTRL_ON);
}
