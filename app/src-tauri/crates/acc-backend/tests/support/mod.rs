#![allow(dead_code)]
//! Recording transports shared by the client tests, standing in for the MSTest
//! `RecordingHandler` / `ThrowingHandler` / `SseHandler` / `QueueSseHandler` fakes.
//!
//! Nothing here opens a socket, so the whole suite runs offline. [`mock_http`] is the one
//! exception, used only by `tests/connection_test.rs`, which needs a real (but local-only) TCP
//! server to exercise DNS/TCP/TLS failure modes a recording fake cannot produce.

pub mod mock_http;

use std::collections::VecDeque;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use acc_backend::config::BackendConfig;
use acc_backend::error::TransportError;
use acc_backend::http::{
    BoxFuture, HttpRequest, HttpResponse, HttpTransport, SseBody, SseResponse, SseTransport,
};
use acc_backend::sse::PowerCommandSink;

/// `RecordingHandler` — answers every request with one canned response and keeps the request.
pub struct RecordingTransport {
    status: u16,
    body: String,
    request: Mutex<Option<HttpRequest>>,
}

impl RecordingTransport {
    /// A `200 OK` with `body`.
    pub fn new(body: &str) -> Self {
        Self::with_status(body, 200)
    }

    /// An arbitrary status with `body`.
    pub fn with_status(body: &str, status: u16) -> Self {
        Self {
            status,
            body: body.to_owned(),
            request: Mutex::new(None),
        }
    }

    /// The last request, or `None` when nothing was ever sent.
    pub fn request(&self) -> Option<HttpRequest> {
        self.request.lock().unwrap().clone()
    }
}

impl HttpTransport for RecordingTransport {
    fn send(&self, request: HttpRequest) -> BoxFuture<'_, Result<HttpResponse, TransportError>> {
        *self.request.lock().unwrap() = Some(request);
        let response = HttpResponse {
            status: self.status,
            body: self.body.clone(),
        };

        Box::pin(async move { Ok(response) })
    }
}

/// `RecordingHandler` with every request kept, not just the last — what the dashboard sync loop
/// needs, since the assertion there is about *how many* object logs went out.
#[derive(Debug, Default)]
pub struct AccumulatingTransport {
    requests: Mutex<Vec<HttpRequest>>,
}

impl AccumulatingTransport {
    /// A transport that answers every request with `200 {}`.
    pub fn new() -> Self {
        Self::default()
    }

    /// Every request so far, in send order.
    pub fn requests(&self) -> Vec<HttpRequest> {
        self.requests.lock().unwrap().clone()
    }

    /// How many requests have been sent.
    pub fn request_count(&self) -> usize {
        self.requests.lock().unwrap().len()
    }
}

impl HttpTransport for AccumulatingTransport {
    fn send(&self, request: HttpRequest) -> BoxFuture<'_, Result<HttpResponse, TransportError>> {
        self.requests.lock().unwrap().push(request);

        Box::pin(async move {
            Ok(HttpResponse {
                status: 200,
                body: "{}".to_owned(),
            })
        })
    }
}

/// `ThrowingHandler` — always reports a transport failure.
pub struct ThrowingTransport {
    message: String,
}

impl ThrowingTransport {
    /// A transport that fails with `message`.
    pub fn new(message: &str) -> Self {
        Self {
            message: message.to_owned(),
        }
    }
}

impl HttpTransport for ThrowingTransport {
    fn send(&self, _request: HttpRequest) -> BoxFuture<'_, Result<HttpResponse, TransportError>> {
        let error = TransportError::new(self.message.clone());
        Box::pin(async move { Err(error) })
    }
}

/// `SseHandler` / `QueueSseHandler` — replays one scripted body per connection.
///
/// Once the script runs out every further connection yields an empty `200`, which is what makes
/// the reconnect loop spin harmlessly while a test waits for its assertion to come true.
pub struct ScriptedSseTransport {
    bodies: Mutex<VecDeque<Vec<Vec<u8>>>>,
    request_count: AtomicUsize,
    request: Mutex<Option<HttpRequest>>,
    status: u16,
}

impl ScriptedSseTransport {
    /// One connection per body, each delivered as a single chunk.
    pub fn new(bodies: &[&str]) -> Self {
        Self {
            bodies: bodies
                .iter()
                .map(|body| vec![body.as_bytes().to_vec()])
                .collect::<VecDeque<_>>()
                .into(),
            request_count: AtomicUsize::new(0),
            request: Mutex::new(None),
            status: 200,
        }
    }

    /// One connection whose body arrives in the given chunks, so a test can split an event
    /// across reads.
    pub fn chunked(chunks: &[&str]) -> Self {
        Self {
            bodies: VecDeque::from([chunks
                .iter()
                .map(|chunk| chunk.as_bytes().to_vec())
                .collect()])
            .into(),
            request_count: AtomicUsize::new(0),
            request: Mutex::new(None),
            status: 200,
        }
    }

    /// One `200` connection whose body arrives as the given raw byte chunks, so a test can split
    /// a multibyte character between reads.
    pub fn chunked_bytes(chunks: Vec<Vec<u8>>) -> Self {
        Self {
            bodies: VecDeque::from([chunks]).into(),
            request_count: AtomicUsize::new(0),
            request: Mutex::new(None),
            status: 200,
        }
    }

    /// A transport that rejects the subscription with `status`.
    pub fn rejecting(status: u16, body: &str) -> Self {
        Self {
            bodies: VecDeque::from([vec![body.as_bytes().to_vec()]]).into(),
            request_count: AtomicUsize::new(0),
            request: Mutex::new(None),
            status,
        }
    }

    /// A rejection whose body arrives as the given raw byte chunks, so a test can split a
    /// multibyte character or deliver more than fits in one read.
    pub fn rejecting_chunks(status: u16, chunks: Vec<Vec<u8>>) -> Self {
        Self {
            bodies: VecDeque::from([chunks]).into(),
            request_count: AtomicUsize::new(0),
            request: Mutex::new(None),
            status,
        }
    }

    /// `RequestCount`.
    pub fn request_count(&self) -> usize {
        self.request_count.load(Ordering::SeqCst)
    }

    /// The last request.
    pub fn request(&self) -> Option<HttpRequest> {
        self.request.lock().unwrap().clone()
    }
}

impl SseTransport for ScriptedSseTransport {
    fn open(&self, request: HttpRequest) -> BoxFuture<'_, Result<SseResponse, TransportError>> {
        self.request_count.fetch_add(1, Ordering::SeqCst);
        *self.request.lock().unwrap() = Some(request);
        let chunks = self.bodies.lock().unwrap().pop_front().unwrap_or_default();
        let status = self.status;

        Box::pin(async move {
            Ok(SseResponse {
                status,
                body: Box::new(ScriptedSseBody {
                    chunks: chunks.into(),
                }),
            })
        })
    }
}

/// A body that hands back its chunks and then ends.
struct ScriptedSseBody {
    chunks: VecDeque<Vec<u8>>,
}

impl SseBody for ScriptedSseBody {
    fn next_chunk(&mut self) -> BoxFuture<'_, Result<Option<Vec<u8>>, TransportError>> {
        let chunk = self.chunks.pop_front();
        Box::pin(async move { Ok(chunk) })
    }
}

/// `FakeSerialService` — records the `POWER_CTRL` packets the SSE service forwarded.
#[derive(Debug, Default)]
pub struct RecordingSink {
    sent: Mutex<Vec<(i32, Vec<u8>)>>,
}

impl RecordingSink {
    /// A sink with nothing recorded.
    pub fn new() -> Self {
        Self::default()
    }

    /// `(SentDeviceIds, SentPackets)` zipped, in send order.
    pub fn sent(&self) -> Vec<(i32, Vec<u8>)> {
        self.sent.lock().unwrap().clone()
    }
}

impl PowerCommandSink for RecordingSink {
    fn send_power_ctrl(
        &self,
        device_id: i32,
        packet: Vec<u8>,
    ) -> BoxFuture<'_, Result<(), TransportError>> {
        self.sent.lock().unwrap().push((device_id, packet));
        Box::pin(async move { Ok(()) })
    }
}

/// A sink that always fails, so the forwarding error path can be observed.
pub struct FailingSink {
    message: String,
}

impl FailingSink {
    /// A sink that fails with `message`.
    pub fn new(message: &str) -> Self {
        Self {
            message: message.to_owned(),
        }
    }
}

impl PowerCommandSink for FailingSink {
    fn send_power_ctrl(
        &self,
        _device_id: i32,
        _packet: Vec<u8>,
    ) -> BoxFuture<'_, Result<(), TransportError>> {
        let error = TransportError::new(self.message.clone());
        Box::pin(async move { Err(error) })
    }
}

/// `TestSettings(baseUrl)` — backend sync on, nothing mapped.
pub fn test_config(base_url: &str) -> BackendConfig {
    BackendConfig {
        base_url: base_url.to_owned(),
        ..BackendConfig::default()
    }
}

/// `TestSettings(baseUrl)` plus `BackendDeviceObjectMappings` and an API key, which is what the
/// SSE tests need before `Start` does anything.
pub fn test_config_with_mapping(base_url: &str, device_id: i32, object_id: &str) -> BackendConfig {
    let mut config = test_config(base_url);
    config.api_key = "api-key-1".to_owned();
    config
        .device_object_mappings
        .insert(device_id, object_id.to_owned());
    config
}

/// `WaitUntilAsync` — polls every 10 ms and panics after two seconds, so a broken loop fails the
/// test instead of hanging the suite.
pub async fn wait_until(label: &str, mut condition: impl FnMut() -> bool) {
    for _ in 0..200 {
        if condition() {
            return;
        }

        tokio::time::sleep(Duration::from_millis(10)).await;
    }

    panic!("timed out waiting for: {label}");
}

/// An `Arc<dyn TrafficTap>` view of a tap the test also keeps for assertions.
pub fn tap_handle(tap: &Arc<acc_backend::BackendTrafficTap>) -> Arc<dyn acc_backend::TrafficTap> {
    Arc::clone(tap) as Arc<dyn acc_backend::TrafficTap>
}
