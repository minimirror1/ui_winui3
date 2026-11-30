//! Port of `legacy-winui/.../Infrastructure/BackendPowerSseService.cs`.
//!
//! One `GET /v1/service/objects/{object_id}/power` subscription per mapped object, reconnecting
//! every [`DEFAULT_RECONNECT_DELAY`] for as long as it is not cancelled. Three pieces that C#
//! keeps inside the service are pulled out so they can be tested without a socket:
//!
//! * [`SseEventParser`] — the `data:` line accumulator, fed arbitrary chunk boundaries.
//! * [`parse_power_command`] — the **dual-encoding** payload reader: the command fields either
//!   sit at the top level, or inside a `data` member that is itself a JSON *string*.
//! * [`PowerCommandSink`] — where the encoded `POWER_CTRL` packet goes, standing in for the C#
//!   `ISerialService` so this crate does not depend on `acc-xbee`.

use std::sync::Arc;
use std::time::{Duration, Instant};

use acc_protocol::serializer::encode_power_ctrl;
use acc_protocol::{parse_unicast_device_id, BinaryPowerAction, HOST_ID};
use chrono::Utc;
use serde_json::Value;
use tokio::task::JoinSet;
use tokio_util::sync::CancellationToken;

use crate::config::BackendConfig;
use crate::error::TransportError;
use crate::http::{
    create_request, escape_data_string, try_create_uri, BoxFuture, HttpMethod, SseTransport,
    EVENT_STREAM_ACCEPT,
};
use crate::traffic::TrafficTap;

/// `BackendPowerSseService.DefaultReconnectDelay`.
pub const DEFAULT_RECONNECT_DELAY: Duration = Duration::from_secs(5);

/// How long an open stream may go without a single byte before it is treated as dead and
/// reconnected. The server's keepalive interval is not documented, so this is a conservative
/// guess; any chunk (data, comment, keepalive) resets it, so a healthy long stream is never cut.
pub const DEFAULT_IDLE_TIMEOUT: Duration = Duration::from_secs(90);

/// The most of a non-success response body that is read and logged. A rejection body is only
/// ever shown in the traffic log, so anything past this is dropped unread.
pub const ERROR_BODY_CAP: usize = 64 * 1024;

/// The longest single SSE line the parser buffers (the event cap plus room for the field name).
/// A longer line is discarded as it arrives (so the buffer never grows past this) and poisons
/// the event it belongs to.
pub const MAX_SSE_LINE_BYTES: usize = MAX_SSE_EVENT_BYTES + 1024;

/// The most `data:` text one event may carry. An event past this — or holding an over-long line —
/// is dropped whole, counted in [`SseEventParser::take_dropped`], logged as a warning, and the
/// stream carries on with the next event: one bad event is not worth a reconnect.
pub const MAX_SSE_EVENT_BYTES: usize = 1024 * 1024;

/// Appended to a logged rejection body that was cut at [`ERROR_BODY_CAP`].
pub const ERROR_BODY_TRUNCATED_MARKER: &str = "\n[truncated at 65536 bytes]";

/// `new Uri("about:blank").AbsolutePath`, which is what C# logs against when it has no real URI
/// to blame — a bad base URL, or a forwarding failure.
const ABOUT_BLANK_PATH: &str = "blank";

/// Where a decoded power command goes.
///
/// C# hands the SSE service an `ISerialService` and calls `SendBinaryCommandAsync`. Keeping that
/// as a trait here means `acc-backend` never depends on `acc-xbee`, and the Phase 10 wiring
/// decides which direction the dependency runs.
pub trait PowerCommandSink: Send + Sync {
    /// Sends an already-encoded `POWER_CTRL` request to the device.
    fn send_power_ctrl(
        &self,
        device_id: i32,
        packet: Vec<u8>,
    ) -> BoxFuture<'_, Result<(), TransportError>>;
}

impl<T: PowerCommandSink + ?Sized> PowerCommandSink for Arc<T> {
    fn send_power_ctrl(
        &self,
        device_id: i32,
        packet: Vec<u8>,
    ) -> BoxFuture<'_, Result<(), TransportError>> {
        (**self).send_power_ctrl(device_id, packet)
    }
}

/// `ReadSseEventsAsync`'s accumulator: collects `data:` lines and emits one payload per blank
/// line.
///
/// C# reads the stream with a `StreamReader`, so line splitting is `ReadLineAsync`'s: `\r\n`,
/// `\n` and a lone `\r` all terminate, and the final unterminated line is still a line. The
/// parser reproduces that across chunk boundaries, including a `\r\n` split between two chunks.
#[derive(Debug, Default)]
pub struct SseEventParser {
    line: String,
    line_too_long: bool,
    data_lines: Vec<String>,
    data_len: usize,
    event_too_large: bool,
    dropped: usize,
    after_carriage_return: bool,
}

impl SseEventParser {
    /// A parser with nothing buffered.
    pub fn new() -> Self {
        Self::default()
    }

    /// Feeds one chunk, returning every payload whose blank line arrived.
    pub fn push_chunk(&mut self, chunk: &str) -> Vec<String> {
        let mut payloads = Vec::new();

        for character in chunk.chars() {
            match character {
                // The `\n` of a `\r\n` pair was already handled by the `\r`.
                '\n' if self.after_carriage_return => self.after_carriage_return = false,
                '\n' => self.end_line(&mut payloads),
                '\r' => {
                    self.end_line(&mut payloads);
                    self.after_carriage_return = true;
                }
                _ => {
                    self.after_carriage_return = false;
                    if self.line_too_long {
                        // Already over the cap: discard until the line ends.
                    } else if self.line.len() + character.len_utf8() > MAX_SSE_LINE_BYTES {
                        self.line_too_long = true;
                        self.line = String::new();
                    } else {
                        self.line.push(character);
                    }
                }
            }
        }

        payloads
    }

    /// End of stream: C# treats the trailing unterminated line as a line, then flushes whatever
    /// `dataLines` still holds.
    pub fn finish(&mut self) -> Vec<String> {
        let mut payloads = Vec::new();
        self.end_line(&mut payloads);
        self.flush(&mut payloads);
        payloads
    }

    /// How many events were dropped for exceeding [`MAX_SSE_LINE_BYTES`] /
    /// [`MAX_SSE_EVENT_BYTES`] since the last call.
    pub fn take_dropped(&mut self) -> usize {
        std::mem::take(&mut self.dropped)
    }

    fn end_line(&mut self, payloads: &mut Vec<String>) {
        let line = std::mem::take(&mut self.line);
        if std::mem::take(&mut self.line_too_long) {
            self.discard_event();
            return;
        }
        if line.is_empty() {
            self.flush(payloads);
            return;
        }

        if let Some(data) = line.strip_prefix("data:") {
            // `line[5..].TrimStart()` — `TrimStart()` with no argument trims all whitespace.
            if self.event_too_large {
                return;
            }
            let data = data.trim_start();
            // `+ 1` for the `\n` the join puts between lines.
            self.data_len += data.len() + usize::from(!self.data_lines.is_empty());
            if self.data_len > MAX_SSE_EVENT_BYTES {
                self.discard_event();
                return;
            }
            self.data_lines.push(data.to_owned());
        }
    }

    fn discard_event(&mut self) {
        self.event_too_large = true;
        self.data_lines = Vec::new();
        self.data_len = 0;
    }

    /// `RecordDataEvent` — a flush with no `data:` lines is a no-op, so comment-only or
    /// heartbeat-only events never reach the log.
    fn flush(&mut self, payloads: &mut Vec<String>) {
        if std::mem::take(&mut self.event_too_large) {
            self.dropped += 1;
            return;
        }
        self.data_len = 0;
        if self.data_lines.is_empty() {
            return;
        }

        payloads.push(self.data_lines.join("\n"));
        self.data_lines.clear();
    }
}

/// Incremental UTF-8 decoding for the SSE byte stream.
///
/// A network read can end inside a multibyte character, so decoding each read on its own turns
/// the split character into U+FFFD. The decoder holds an incomplete trailing sequence (at most
/// three bytes) until the next read completes it. For any split of the stream, the decoded
/// output equals `String::from_utf8_lossy` of the whole stream.
#[derive(Debug, Default)]
pub struct Utf8ChunkDecoder {
    pending: Vec<u8>,
}

impl Utf8ChunkDecoder {
    /// A decoder with nothing pending.
    pub fn new() -> Self {
        Self::default()
    }

    /// Decodes `chunk` after any bytes held from the previous read. Invalid bytes become U+FFFD
    /// right away. An incomplete sequence at the end is held for the next read.
    pub fn push(&mut self, chunk: &[u8]) -> String {
        let mut bytes = std::mem::take(&mut self.pending);
        bytes.extend_from_slice(chunk);

        let mut decoded = String::with_capacity(bytes.len());
        let mut rest = bytes.as_slice();
        loop {
            match std::str::from_utf8(rest) {
                Ok(valid) => {
                    decoded.push_str(valid);
                    break;
                }
                Err(error) => {
                    let (valid, after) = rest.split_at(error.valid_up_to());
                    decoded.push_str(&String::from_utf8_lossy(valid));
                    match error.error_len() {
                        Some(invalid) => {
                            decoded.push(char::REPLACEMENT_CHARACTER);
                            rest = &after[invalid..];
                        }
                        None => {
                            self.pending = after.to_vec();
                            break;
                        }
                    }
                }
            }
        }

        decoded
    }

    /// End of stream: a sequence that never completed decodes lossily, the way
    /// `from_utf8_lossy` treats a truncated ending.
    pub fn finish(&mut self) -> String {
        String::from_utf8_lossy(&std::mem::take(&mut self.pending)).into_owned()
    }
}

/// `TryParsePowerCommand` — reads `(object_id, action)` out of one SSE payload.
///
/// The dual encoding: the backend sends either the command object directly, or an envelope
/// `{"eventType":"COMMAND","data":"<json string>"}` whose `data` member is the command object
/// *serialised again as a string*. An `eventType` that is present and not `COMMAND`
/// (case-insensitively) is ignored; a missing `eventType` is not.
pub fn parse_power_command(payload: &str) -> Option<(String, BinaryPowerAction)> {
    let root: Value = serde_json::from_str(payload).ok()?;

    if let Some(event_type) = root.get("eventType").and_then(Value::as_str) {
        if !event_type.eq_ignore_ascii_case("COMMAND") {
            return None;
        }
    }

    // The inner document, when `data` is a string; otherwise the envelope is the command.
    let inner = match root.get("data").and_then(Value::as_str) {
        Some(data) => Some(serde_json::from_str::<Value>(data).ok()?),
        None => None,
    };
    let command = inner.as_ref().unwrap_or(&root);

    let object_id = read_string(command, "object_id")?;

    // C#'s `||` leaves `powerAction` empty when the first read fails, so a blank or non-string
    // `power_action` falls through to `power_status`.
    let power_action =
        read_string(command, "power_action").or_else(|| read_string(command, "power_status"))?;

    parse_power_action(&power_action).map(|action| (object_id, action))
}

/// `TryReadString` — a string member that is not blank.
fn read_string(element: &Value, property_name: &str) -> Option<String> {
    element
        .get(property_name)
        .and_then(Value::as_str)
        .filter(|value| !value.trim().is_empty())
        .map(str::to_owned)
}

/// `TryParsePowerAction` — `OFF` / `ON` / `REBOOT`, case-insensitive, trimmed.
fn parse_power_action(value: &str) -> Option<BinaryPowerAction> {
    let normalized = value.trim();
    if normalized.eq_ignore_ascii_case("OFF") {
        Some(BinaryPowerAction::Off)
    } else if normalized.eq_ignore_ascii_case("ON") {
        Some(BinaryPowerAction::On)
    } else if normalized.eq_ignore_ascii_case("REBOOT") {
        Some(BinaryPowerAction::Reboot)
    } else {
        None
    }
}

/// `BackendPowerSseService` — the subscription loops and their reconnect timing.
pub struct BackendPowerSseService<T, S> {
    transport: T,
    config: BackendConfig,
    traffic_tap: Arc<dyn TrafficTap>,
    sink: Option<S>,
    reconnect_delay: Duration,
    idle_timeout: Duration,
}

impl<T: SseTransport, S: PowerCommandSink> BackendPowerSseService<T, S> {
    /// A service with the production 5-second reconnect delay.
    pub fn new(
        transport: T,
        config: BackendConfig,
        traffic_tap: Arc<dyn TrafficTap>,
        sink: Option<S>,
    ) -> Self {
        Self {
            transport,
            config,
            traffic_tap,
            sink,
            reconnect_delay: DEFAULT_RECONNECT_DELAY,
            idle_timeout: DEFAULT_IDLE_TIMEOUT,
        }
    }

    /// The reconnect delay, which the C# test constructor also overrides so a reconnect can be
    /// observed without waiting five seconds.
    pub fn with_reconnect_delay(mut self, reconnect_delay: Duration) -> Self {
        self.reconnect_delay = reconnect_delay;
        self
    }

    /// The longest silence between chunks before the stream is dropped and reconnected, so a
    /// half-open socket or a proxy that keeps the connection but stops relaying is noticed.
    pub fn with_idle_timeout(mut self, idle_timeout: Duration) -> Self {
        self.idle_timeout = idle_timeout;
        self
    }

    /// `Start`'s guards and object list, without starting anything.
    ///
    /// Empty when backend sync is off, when no API key is stored, or when nothing is mapped —
    /// the three conditions that make C# return before creating its tasks. Blank mappings are
    /// dropped and duplicates collapse, so two devices sharing an object id get one subscription.
    pub fn subscription_object_ids(&self) -> Vec<String> {
        if !self.config.is_backend_sync_enabled || self.config.api_key.trim().is_empty() {
            return Vec::new();
        }

        let mut object_ids: Vec<String> = Vec::new();
        for object_id in self.config.device_object_mappings.values() {
            if object_id.trim().is_empty() || object_ids.iter().any(|seen| seen == object_id) {
                continue;
            }

            object_ids.push(object_id.clone());
        }

        object_ids
    }

    /// `Start` followed by `Stop` — runs every subscription until `cancel` fires.
    ///
    /// C# spawns a `Task.Run` per object and drops the handles; here the loops are owned by a
    /// [`JoinSet`] so cancellation is observable and nothing outlives the call.
    pub async fn run(self: Arc<Self>, cancel: CancellationToken)
    where
        T: 'static,
        S: 'static,
    {
        let mut tasks = JoinSet::new();
        for object_id in self.subscription_object_ids() {
            let service = Arc::clone(&self);
            let cancel = cancel.clone();
            tasks.spawn(async move {
                service.subscribe_object_power(&object_id, &cancel).await;
            });
        }

        while tasks.join_next().await.is_some() {}
    }

    /// `SubscribeObjectPowerAsync` — connect, read, log the disconnect, wait, repeat.
    pub async fn subscribe_object_power(&self, object_id: &str, cancel: &CancellationToken) {
        let path = format!(
            "/v1/service/objects/{}/power",
            escape_data_string(object_id)
        );

        let uri = match try_create_uri(&self.config.base_url, &path) {
            Ok(uri) => uri,
            Err(message) => {
                self.record_error(ABOUT_BLANK_PATH, &message);
                return;
            }
        };

        while !cancel.is_cancelled() {
            self.connect_once(&uri.url, &uri.absolute_path, cancel)
                .await;

            // `Task.Delay(_reconnectDelay, cancellationToken)` — cancellation breaks the loop.
            if tokio::time::timeout(self.reconnect_delay, cancel.cancelled())
                .await
                .is_ok()
            {
                break;
            }
        }
    }

    /// One connection attempt and the stream it produced.
    async fn connect_once(&self, url: &str, path: &str, cancel: &CancellationToken) {
        let request = create_request(&self.config, HttpMethod::Get, url)
            .with_header("Accept", EVENT_STREAM_ACCEPT);

        self.traffic_tap
            .record_request(HttpMethod::Get, path, Utc::now());
        let started = Instant::now();

        // A connect still pending when the token fires must not go on to read events.
        let Some(opened) = cancel
            .run_until_cancelled(self.transport.open(request))
            .await
        else {
            return;
        };
        let mut response = match opened {
            Ok(response) => response,
            Err(error) => {
                // C#'s catch records this and skips the "SSE disconnected" entry.
                self.record_error(path, &format!("SSE error; reconnecting: {}", error.message));
                return;
            }
        };

        if response.is_success() {
            self.traffic_tap.record_response(
                HttpMethod::Get,
                path,
                response.status,
                started.elapsed(),
                "SSE connected",
                Utc::now(),
            );

            if let Err(error) = self.read_events(&mut response, path, cancel).await {
                self.record_error(path, &format!("SSE error; reconnecting: {}", error.message));
                return;
            }
        } else {
            // C# reads the whole rejection body unbounded. Here a body that stalls or never ends
            // must not pin the task: cancellation wins (a stop must not wait on it, and nothing
            // is logged for an attempt the caller abandoned), the whole read gets one
            // `idle_timeout` (a total cap, so a server trickling bytes cannot stretch it), and
            // only the first `ERROR_BODY_CAP` bytes are read.
            let read =
                tokio::time::timeout(self.idle_timeout, response.read_capped(ERROR_BODY_CAP));
            let Some(read) = cancel.run_until_cancelled(read).await else {
                return;
            };
            let (bytes, truncated) = match read {
                Ok(Ok(read)) => read,
                Ok(Err(error)) => {
                    self.record_error(path, &format!("SSE error; reconnecting: {}", error.message));
                    return;
                }
                Err(_) => {
                    self.record_error(
                        path,
                        &format!(
                            "SSE error; reconnecting: SSE error body incomplete after {} s",
                            self.idle_timeout.as_secs_f64()
                        ),
                    );
                    return;
                }
            };
            let mut body = String::from_utf8_lossy(&bytes).into_owned();
            if truncated {
                body.push_str(ERROR_BODY_TRUNCATED_MARKER);
            }

            self.traffic_tap.record_response(
                HttpMethod::Get,
                path,
                response.status,
                started.elapsed(),
                &body,
                Utc::now(),
            );
        }

        self.record_error(path, "SSE disconnected; reconnecting");
    }

    /// `ReadSseEventsAsync` plus `RecordDataEvent`: log each payload, then forward it.
    async fn read_events(
        &self,
        response: &mut crate::http::SseResponse,
        path: &str,
        cancel: &CancellationToken,
    ) -> Result<(), TransportError> {
        let mut parser = SseEventParser::new();
        let mut decoder = Utf8ChunkDecoder::new();

        loop {
            // An idle stream can sit in `next_chunk` indefinitely, so the wait itself must end on
            // cancellation: a restart cancels this token and starts a new subscription, and a
            // chunk arriving later must not be forwarded by the stale one too. The idle timeout
            // sits inside, so cancellation still wins and a silent stream ends in a reconnect.
            let idle = tokio::time::timeout(self.idle_timeout, response.body.next_chunk());
            let Some(next) = cancel.run_until_cancelled(idle).await else {
                return Ok(());
            };
            let next = next.map_err(|_| {
                TransportError::new(format!(
                    "SSE idle for {} s",
                    self.idle_timeout.as_secs_f64()
                ))
            })?;
            let Some(chunk) = next? else {
                break;
            };

            let payloads = parser.push_chunk(&decoder.push(&chunk));
            self.record_dropped(path, parser.take_dropped());
            for payload in payloads {
                if cancel.is_cancelled() {
                    return Ok(());
                }
                self.handle_payload(path, &payload).await;
            }
        }

        let mut payloads = parser.push_chunk(&decoder.finish());
        payloads.extend(parser.finish());
        self.record_dropped(path, parser.take_dropped());
        for payload in payloads {
            self.handle_payload(path, &payload).await;
        }

        Ok(())
    }

    fn record_dropped(&self, path: &str, dropped: usize) {
        for _ in 0..dropped {
            self.record_error(
                path,
                &format!("SSE event dropped: larger than {MAX_SSE_EVENT_BYTES} bytes"),
            );
        }
    }

    async fn handle_payload(&self, path: &str, payload: &str) {
        // C# logs the payload against status 200 and a zero duration, whatever the stream's
        // actual status was.
        self.traffic_tap.record_response(
            HttpMethod::Get,
            path,
            200,
            Duration::ZERO,
            &format!("SSE data: {payload}"),
            Utc::now(),
        );

        self.forward_power_command(payload).await;
    }

    /// `ForwardPowerCommandAsync` — parse, resolve the device, encode, send.
    ///
    /// Every step is allowed to decline silently: an unparseable payload, an object id that maps
    /// to no device, or no sink at all. Only the send itself reports a failure.
    async fn forward_power_command(&self, payload: &str) {
        let Some(sink) = &self.sink else {
            return;
        };

        let Some((object_id, action)) = parse_power_command(payload) else {
            return;
        };

        let Some(device_id) = self.resolve_device_id(&object_id) else {
            return;
        };

        // A hand-edited mapping can hold any integer; a cast would wrap 300 onto device 44 and
        // 255 is the broadcast address. Skip it, but leave a trace in the traffic log.
        let target = match parse_unicast_device_id(device_id) {
            Ok(target) => target,
            Err(error) => {
                self.record_error(
                    ABOUT_BLANK_PATH,
                    &format!("POWER_CTRL not forwarded for object {object_id}: {error}"),
                );
                return;
            }
        };

        let packet = encode_power_ctrl(HOST_ID, target, action);
        if let Err(error) = sink.send_power_ctrl(device_id, packet).await {
            self.record_error(
                ABOUT_BLANK_PATH,
                &format!("POWER_CTRL forwarding failed: {}", error.message),
            );
        }
    }

    /// `ResolveDeviceId` — the mapping table read backwards.
    fn resolve_device_id(&self, object_id: &str) -> Option<i32> {
        self.config
            .device_object_mappings
            .iter()
            .find(|(_, mapped)| mapped.as_str() == object_id)
            .map(|(device_id, _)| *device_id)
    }

    fn record_error(&self, path: &str, message: &str) {
        self.traffic_tap
            .record_error(HttpMethod::Get, path, Duration::ZERO, message, Utc::now());
    }
}

#[cfg(test)]
mod tests {
    use super::Utf8ChunkDecoder;

    #[test]
    fn utf8_decoder_never_holds_more_than_three_bytes() {
        // Truncated four-byte prefixes back to back, invalid bytes, and a long valid run: fed
        // one byte at a time and in pairs, the decoder never holds more than one incomplete
        // sequence.
        let bytes: &[u8] = b"\xF0\x9F\x98\xF0\x9F\x98\xF0\x9F\xFF\x80\xE3\x81\xEC\x95\x88\xF0\x9F\x98\x80\xF0\x9F\x98";

        for size in 1..=2 {
            let mut decoder = Utf8ChunkDecoder::new();
            for chunk in bytes.chunks(size) {
                decoder.push(chunk);
                assert!(decoder.pending.len() <= 3, "{:?}", decoder.pending);
            }
            assert_eq!(decoder.pending, b"\xF0\x9F\x98");
            assert_eq!(decoder.finish(), "\u{FFFD}");
            assert!(decoder.pending.is_empty());
        }
    }
}
