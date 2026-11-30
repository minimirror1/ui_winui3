//! Port of `legacy-winui/.../Infrastructure/BackendHttpRequest.cs`, plus the transport seam the
//! WinUI build gets for free from `HttpMessageHandler`.
//!
//! C# injects an `HttpClient` into every backend service, and the MSTest suite swaps in a
//! `RecordingHandler` to assert the method, URL, headers and body without a server. The port
//! keeps that shape: the services are generic over [`HttpTransport`] / [`SseTransport`], the
//! tests supply recording fakes, and [`ReqwestTransport`] is the only implementation that touches
//! the network.
//!
//! [`BackendHttpClient`] additionally holds the request/response/error bookkeeping that C#
//! duplicates as a `StartTraffic` / `RecordResponse` / `RecordError` trio in each service.

use std::fmt;
use std::future::Future;
use std::pin::Pin;
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant};

use chrono::Utc;
use serde::de::DeserializeOwned;
use serde::Serialize;
use url::Url;

use crate::config::BackendConfig;
use crate::error::{BackendFetchResult, BackendSendResult, TransportError};
use crate::traffic::TrafficTap;

/// `request.Headers.Authorization` — `Bearer {token}`.
pub const AUTHORIZATION_HEADER: &str = "Authorization";

/// `request.Headers.TryAddWithoutValidation("X-API-Key", …)`.
pub const API_KEY_HEADER: &str = "X-API-Key";

/// What `StringContent(json, Encoding.UTF8, "application/json")` puts on the wire.
pub const JSON_CONTENT_TYPE: &str = "application/json; charset=utf-8";

/// `Accept: text/event-stream`, which only the SSE subscription sends.
pub const EVENT_STREAM_ACCEPT: &str = "text/event-stream";

const INVALID_BASE_URL: &str = "Backend base URL is invalid.";
const INVALID_REQUEST_URL: &str = "Backend request URL is invalid.";

/// Why [`check_base_url_scheme`] refused a base URL. The UI maps this exact text
/// (`backendErrors.ts`), so change both together.
pub const INSECURE_BASE_URL: &str =
    "Backend base URL must use https:// (http:// is allowed only for localhost).";

/// The most of a REST response body [`ReqwestTransport`] reads. Backend JSON is a few KiB; a body
/// past this is a misbehaving server or proxy and fails the request instead of growing memory.
pub const MAX_RESPONSE_BODY_BYTES: usize = 8 * 1024 * 1024;

/// Start of the error `read_body_capped` fails with; the cap in bytes follows in parentheses. The
/// UI classifier (`backendErrors.ts` → `BackendError_ResponseTooLarge`) matches on this prefix.
pub const RESPONSE_TOO_LARGE: &str = "Backend response body exceeds the size limit";

/// How many same-origin redirects a [`ReqwestTransport`] follows (reqwest's own default).
const MAX_REDIRECTS: usize = 10;

/// A boxed future, so the transport traits stay object-safe without pulling in `async-trait`.
pub type BoxFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

/// The three HTTP methods the backend API uses.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum HttpMethod {
    /// `GET`.
    Get,
    /// `POST`.
    Post,
    /// `PUT`.
    Put,
}

impl HttpMethod {
    /// The method token.
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Get => "GET",
            Self::Post => "POST",
            Self::Put => "PUT",
        }
    }
}

impl fmt::Display for HttpMethod {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

/// One outbound request, already addressed and authenticated.
#[derive(Clone, PartialEq, Eq)]
pub struct HttpRequest {
    /// Method.
    pub method: HttpMethod,
    /// Absolute URL.
    pub url: String,
    /// Headers in the order C# adds them: `Authorization`, `X-API-Key`, then content/accept.
    pub headers: Vec<(String, String)>,
    /// UTF-8 request body, if any.
    pub body: Option<String>,
}

/// Prints `Authorization` / `X-API-Key` values as `<redacted>`, so a logged request never leaks
/// a credential.
impl fmt::Debug for HttpRequest {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let headers: Vec<(&str, &str)> = self
            .headers
            .iter()
            .map(|(name, value)| {
                let sensitive = name.eq_ignore_ascii_case(AUTHORIZATION_HEADER)
                    || name.eq_ignore_ascii_case(API_KEY_HEADER);
                (name.as_str(), if sensitive { "<redacted>" } else { value.as_str() })
            })
            .collect();
        f.debug_struct("HttpRequest")
            .field("method", &self.method)
            .field("url", &self.url)
            .field("headers", &headers)
            .field("body", &self.body)
            .finish()
    }
}

impl HttpRequest {
    /// The first value for `name`, matched case-insensitively as HTTP requires.
    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers
            .iter()
            .find(|(key, _)| key.eq_ignore_ascii_case(name))
            .map(|(_, value)| value.as_str())
    }

    /// Adds a header, keeping insertion order.
    pub fn with_header(mut self, name: &str, value: &str) -> Self {
        self.headers.push((name.to_owned(), value.to_owned()));
        self
    }

    /// Attaches a JSON body and its content type.
    pub fn with_json_body(mut self, body: String) -> Self {
        self.body = Some(body);
        self.headers
            .push(("Content-Type".to_owned(), JSON_CONTENT_TYPE.to_owned()));
        self
    }
}

/// A completed response, body already read to a string as C# does with `ReadAsStringAsync`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HttpResponse {
    /// HTTP status.
    pub status: u16,
    /// Body.
    pub body: String,
}

impl HttpResponse {
    /// `HttpResponseMessage.IsSuccessStatusCode`.
    pub const fn is_success(&self) -> bool {
        is_success_status(self.status)
    }
}

/// `HttpResponseMessage.IsSuccessStatusCode` — 200 through 299.
pub const fn is_success_status(status: u16) -> bool {
    status >= 200 && status <= 299
}

/// `TryCreateUri`'s output: the absolute URL to request, and the path the traffic log stores.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BackendUri {
    /// Absolute URL, query included.
    pub url: String,
    /// `Uri.AbsolutePath` — path only, so the log never leaks a query string.
    pub absolute_path: String,
}

/// `BackendHttpRequest.TryCreateUri`.
///
/// `Uri.TryCreate(baseUrl, UriKind.Absolute, …)` rejects relative and empty inputs, which is what
/// [`Url::parse`] does too, and `baseUri.ToString().TrimEnd('/')` matches `Url`'s normalisation of
/// an authority-only URL to a trailing slash.
pub fn try_create_uri(base_url: &str, path: &str) -> Result<BackendUri, String> {
    let base = base_url.trim();
    let base_uri = Url::parse(base).map_err(|_| INVALID_BASE_URL.to_owned())?;
    check_base_url_scheme(&base_uri)?;

    let combined = format!(
        "{}/{}",
        base_uri.as_str().trim_end_matches('/'),
        path.trim_start_matches('/')
    );
    let uri = Url::parse(&combined).map_err(|_| INVALID_REQUEST_URL.to_owned())?;

    Ok(BackendUri {
        absolute_path: uri.path().to_owned(),
        url: uri.into(),
    })
}

/// `Uri.EscapeDataString` — percent-encodes everything outside the RFC 3986 unreserved set.
///
/// .NET Core 2.1 moved this method to RFC 3986, so `!*'()` escape too; only `A-Za-z0-9-._~`
/// survive. Every id the port interpolates into a path goes through here.
/// The owner's scheme policy, shared by every backend client and the connection test: `https`
/// always, `http` only for a loopback host (`localhost`, `127.0.0.0/8`, `::1`) so a local dev
/// server still works. Anything else would send the API key in clear text (or nowhere useful).
pub fn check_base_url_scheme(url: &Url) -> Result<(), String> {
    match url.scheme() {
        "https" => Ok(()),
        "http" if is_loopback_host(url) => Ok(()),
        _ => Err(INSECURE_BASE_URL.to_owned()),
    }
}

fn is_loopback_host(url: &Url) -> bool {
    match url.host() {
        Some(url::Host::Domain(domain)) => domain.eq_ignore_ascii_case("localhost"),
        Some(url::Host::Ipv4(ip)) => ip.is_loopback(),
        Some(url::Host::Ipv6(ip)) => ip.is_loopback(),
        None => false,
    }
}

/// Follows a redirect only while it stays on the original scheme, host and port. reqwest strips
/// `Authorization` on a cross-host hop but forwards custom headers, so `X-API-Key` would reach
/// whatever host a redirect names; stopping there hands the 3xx back as an ordinary rejection.
fn same_origin_redirects() -> reqwest::redirect::Policy {
    reqwest::redirect::Policy::custom(|attempt| {
        let same_origin = attempt
            .previous()
            .first()
            .is_some_and(|first| first.origin() == attempt.url().origin());
        if !same_origin {
            attempt.stop()
        } else if attempt.previous().len() > MAX_REDIRECTS {
            attempt.error("too many redirects")
        } else {
            attempt.follow()
        }
    })
}

pub fn escape_data_string(value: &str) -> String {
    const HEX: &[u8; 16] = b"0123456789ABCDEF";

    let mut escaped = String::with_capacity(value.len());
    for byte in value.as_bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'.' | b'_' | b'~') {
            escaped.push(char::from(*byte));
        } else {
            escaped.push('%');
            escaped.push(char::from(HEX[usize::from(byte >> 4)]));
            escaped.push(char::from(HEX[usize::from(byte & 0x0F)]));
        }
    }

    escaped
}

/// `BackendHttpRequest.Create` — both auth headers, each attached only when its setting is not
/// blank.
pub fn create_request(config: &BackendConfig, method: HttpMethod, url: &str) -> HttpRequest {
    let mut headers = Vec::new();

    let token = config.bearer_token.trim();
    if !token.is_empty() {
        headers.push((AUTHORIZATION_HEADER.to_owned(), format!("Bearer {token}")));
    }

    let api_key = config.api_key.trim();
    if !api_key.is_empty() {
        headers.push((API_KEY_HEADER.to_owned(), api_key.to_owned()));
    }

    HttpRequest {
        method,
        url: url.to_owned(),
        headers,
        body: None,
    }
}

/// `BackendHttpRequest.JsonContent` — `JsonSerializerDefaults.Web` only changes property naming,
/// which every DTO here pins with `#[serde(rename)]`, so plain `to_string` is equivalent.
pub fn json_body<T: Serialize>(value: &T) -> Result<String, String> {
    serde_json::to_string(value).map_err(|error| error.to_string())
}

/// The seam `HttpClient` + `HttpMessageHandler` provides in C#: send a request, read the whole
/// body.
pub trait HttpTransport: Send + Sync {
    /// Performs one exchange. An `Err` is the port of a caught `HttpRequestException` /
    /// `TaskCanceledException`, not a bug.
    fn send(&self, request: HttpRequest) -> BoxFuture<'_, Result<HttpResponse, TransportError>>;
}

/// Lets one transport be shared by several clients — and, in the tests, by the assertions that
/// read back what was sent.
impl<T: HttpTransport + ?Sized> HttpTransport for Arc<T> {
    fn send(&self, request: HttpRequest) -> BoxFuture<'_, Result<HttpResponse, TransportError>> {
        (**self).send(request)
    }
}

/// What one round trip produced, with the traffic tap already fed.
///
/// Collapses the three C# early-exit shapes (`TryCreateUri` failure, caught exception, completed
/// response) into the two the result records actually distinguish.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Exchange {
    /// No status was ever produced: a bad URL, a serialisation failure, or a transport error.
    Failed(String),
    /// The backend answered.
    Completed {
        /// HTTP status.
        status: u16,
        /// Response body.
        body: String,
    },
}

/// The request/traffic bookkeeping shared by `BackendServerCatalogClient` and
/// `BackendMonitoringService`, which spell it out once per endpoint in C#.
pub struct BackendHttpClient<T> {
    transport: T,
    config: BackendConfig,
    traffic_tap: Option<Arc<dyn TrafficTap>>,
}

impl<T: HttpTransport> BackendHttpClient<T> {
    /// Wires a transport, a settings snapshot, and an optional traffic tap.
    pub fn new(
        transport: T,
        config: BackendConfig,
        traffic_tap: Option<Arc<dyn TrafficTap>>,
    ) -> Self {
        Self {
            transport,
            config,
            traffic_tap,
        }
    }

    /// The settings this client reads.
    pub fn config(&self) -> &BackendConfig {
        &self.config
    }

    /// Resolves `path`, sends it with both auth headers, and records all three traffic phases.
    pub async fn exchange(&self, method: HttpMethod, path: &str, body: Option<String>) -> Exchange {
        let uri = match try_create_uri(&self.config.base_url, path) {
            Ok(uri) => uri,
            // C# returns before `StartTraffic`, so a bad URL leaves no traffic entry at all.
            Err(message) => return Exchange::Failed(message),
        };

        let mut request = create_request(&self.config, method, &uri.url);
        if let Some(body) = body {
            request = request.with_json_body(body);
        }

        self.record_request(method, &uri.absolute_path);
        let started = Instant::now();

        match self.transport.send(request).await {
            Ok(response) => {
                // `RecordResponse` logs `"OK"` for a success and the body for a rejection.
                let message = if response.is_success() {
                    "OK"
                } else {
                    response.body.as_str()
                };
                self.record_response(
                    method,
                    &uri.absolute_path,
                    response.status,
                    started.elapsed(),
                    message,
                );
                Exchange::Completed {
                    status: response.status,
                    body: response.body,
                }
            }
            Err(error) => {
                self.record_error(method, &uri.absolute_path, &error.message);
                Exchange::Failed(error.message)
            }
        }
    }

    /// A write endpoint: `BackendSendResult` from one exchange.
    pub async fn send(
        &self,
        method: HttpMethod,
        path: &str,
        body: Option<String>,
    ) -> BackendSendResult {
        match self.exchange(method, path, body).await {
            Exchange::Failed(message) => BackendSendResult::failed(message),
            Exchange::Completed { status, body } => {
                if is_success_status(status) {
                    BackendSendResult::ok(status)
                } else {
                    BackendSendResult::rejected(status, body)
                }
            }
        }
    }

    /// A read endpoint: `BackendFetchResult<R>` from one exchange, reproducing C#'s four failure
    /// shapes — non-2xx, empty body, a `null` body, and a `JsonException`.
    pub async fn fetch<R: DeserializeOwned>(
        &self,
        method: HttpMethod,
        path: &str,
        body: Option<String>,
    ) -> BackendFetchResult<R> {
        let (status, body) = match self.exchange(method, path, body).await {
            Exchange::Failed(message) => return BackendFetchResult::failed(message),
            Exchange::Completed { status, body } => (status, body),
        };

        if !is_success_status(status) {
            return BackendFetchResult::rejected(status, body);
        }

        if body.trim().is_empty() {
            return BackendFetchResult::rejected(status, "Backend response body is empty.");
        }

        match serde_json::from_str::<R>(&body) {
            Ok(data) => BackendFetchResult::ok(status, data),
            // `JsonSerializer.Deserialize` returns null for a literal `null` body and throws for
            // anything else malformed; only the second path records an error entry, and it loses
            // the status because C# builds the result inside the `catch`.
            Err(_) if body.trim() == "null" => {
                BackendFetchResult::rejected(status, "Backend response body is invalid.")
            }
            Err(error) => {
                let message = error.to_string();
                if let Some(absolute_path) = self.absolute_path(path) {
                    self.record_error(method, &absolute_path, &message);
                }

                BackendFetchResult::failed(message)
            }
        }
    }

    fn absolute_path(&self, path: &str) -> Option<String> {
        try_create_uri(&self.config.base_url, path)
            .ok()
            .map(|uri| uri.absolute_path)
    }

    fn record_request(&self, method: HttpMethod, path: &str) {
        if let Some(tap) = &self.traffic_tap {
            tap.record_request(method, path, Utc::now());
        }
    }

    fn record_response(
        &self,
        method: HttpMethod,
        path: &str,
        status: u16,
        duration: Duration,
        message: &str,
    ) {
        if let Some(tap) = &self.traffic_tap {
            tap.record_response(method, path, status, duration, message, Utc::now());
        }
    }

    fn record_error(&self, method: HttpMethod, path: &str, message: &str) {
        if let Some(tap) = &self.traffic_tap {
            tap.record_error(method, path, Duration::ZERO, message, Utc::now());
        }
    }
}

/// The streaming half of the transport seam, used only by the power SSE subscription.
pub trait SseTransport: Send + Sync {
    /// Opens a stream. The body is read lazily so a long-lived SSE connection never buffers.
    fn open(&self, request: HttpRequest) -> BoxFuture<'_, Result<SseResponse, TransportError>>;
}

impl<T: SseTransport + ?Sized> SseTransport for Arc<T> {
    fn open(&self, request: HttpRequest) -> BoxFuture<'_, Result<SseResponse, TransportError>> {
        (**self).open(request)
    }
}

/// An opened stream: the status, and the body still to be read.
pub struct SseResponse {
    /// HTTP status.
    pub status: u16,
    /// The body, chunk by chunk.
    pub body: Box<dyn SseBody>,
}

impl SseResponse {
    /// `HttpResponseMessage.IsSuccessStatusCode`.
    pub const fn is_success(&self) -> bool {
        is_success_status(self.status)
    }

    /// Reads the body to its end or until `cap` bytes, whichever comes first; `true` means it
    /// was cut at the cap and the rest was left unread.
    ///
    /// Bytes are returned undecoded so the caller decodes once and a multibyte character split
    /// across two chunks survives.
    pub async fn read_capped(&mut self, cap: usize) -> Result<(Vec<u8>, bool), TransportError> {
        let mut bytes = Vec::new();
        while let Some(chunk) = self.body.next_chunk().await? {
            let room = cap - bytes.len();
            if chunk.len() > room {
                bytes.extend_from_slice(&chunk[..room]);
                return Ok((bytes, true));
            }
            bytes.extend_from_slice(&chunk);
        }

        Ok((bytes, false))
    }
}

/// A response body delivered in chunks. `Ok(None)` is end of stream.
pub trait SseBody: Send {
    /// The next chunk of bytes, or `None` once the stream ends.
    fn next_chunk(&mut self) -> BoxFuture<'_, Result<Option<Vec<u8>>, TransportError>>;
}

/// How long a REST request may spend establishing its TCP/TLS connection
/// ([`ReqwestTransport::rest`]).
pub const REST_CONNECT_TIMEOUT: Duration = Duration::from_secs(10);

/// How long a whole REST request may take, connect through the last body byte
/// ([`ReqwestTransport::rest`]). A backend that accepts a request and never answers is cut off
/// here instead of holding the caller (and its socket) forever.
pub const REST_REQUEST_TIMEOUT: Duration = Duration::from_secs(60);

/// How long one user-initiated backend command (store list/detail, PC/object CRUD, operating
/// hours) may take before its IPC call fails instead of staying pending
/// ([`ReqwestTransport::shared_command`]).
pub const COMMAND_REQUEST_TIMEOUT: Duration = Duration::from_secs(30);

/// How long an idle keep-alive connection stays in a timed client's pool.
pub const POOL_IDLE_TIMEOUT: Duration = Duration::from_secs(90);

/// The one client behind [`ReqwestTransport::shared_command`]. It holds no credentials — the base
/// URL and auth headers travel on each [`HttpRequest`] — so sharing it never serves stale settings.
static COMMAND_CLIENT: OnceLock<Result<reqwest::Client, String>> = OnceLock::new();

/// The only transport that opens a socket.
///
/// C# gives the SSE client `Timeout = Timeout.InfiniteTimeSpan` because a healthy power stream
/// never completes; `reqwest` has no overall timeout by default, so [`ReqwestTransport::new`]
/// matches that. REST loops that must not hang on a silent backend use
/// [`ReqwestTransport::rest`] instead.
#[derive(Debug, Clone)]
pub struct ReqwestTransport {
    client: reqwest::Client,
}

impl ReqwestTransport {
    /// A streaming (SSE) transport: [`REST_CONNECT_TIMEOUT`] bounds connection setup, but there
    /// is no total timeout — the SSE reader's own idle timeout detects a silent stream.
    pub fn new() -> Result<Self, TransportError> {
        reqwest::Client::builder()
            .connect_timeout(REST_CONNECT_TIMEOUT)
            .pool_idle_timeout(POOL_IDLE_TIMEOUT)
            .redirect(same_origin_redirects())
            .build()
            .map(|client| Self { client })
            .map_err(|error| TransportError::new(error.to_string()))
    }

    /// A REST transport: [`REST_CONNECT_TIMEOUT`] and [`REST_REQUEST_TIMEOUT`].
    pub fn rest() -> Result<Self, TransportError> {
        Self::with_timeouts(REST_CONNECT_TIMEOUT, REST_REQUEST_TIMEOUT)
    }

    /// A transport whose requests fail after `connect` (connection setup) or `total` (the whole
    /// request, response body included). Never use it for SSE — `total` would cut a healthy
    /// stream.
    pub fn with_timeouts(connect: Duration, total: Duration) -> Result<Self, TransportError> {
        reqwest::Client::builder()
            .connect_timeout(connect)
            .timeout(total)
            .pool_idle_timeout(POOL_IDLE_TIMEOUT)
            .redirect(same_origin_redirects())
            .build()
            .map(|client| Self { client })
            .map_err(|error| TransportError::new(error.to_string()))
    }

    /// The process-wide transport for backend commands: built once with [`REST_CONNECT_TIMEOUT`]
    /// and [`COMMAND_REQUEST_TIMEOUT`], then cloned (a `reqwest::Client` clone shares its
    /// connection pool), so repeated commands reuse keep-alive connections instead of opening a
    /// new one per call.
    pub fn shared_command() -> Result<Self, TransportError> {
        COMMAND_CLIENT
            .get_or_init(|| {
                Self::with_timeouts(REST_CONNECT_TIMEOUT, COMMAND_REQUEST_TIMEOUT)
                    .map(|transport| transport.client)
                    .map_err(|error| error.message)
            })
            .clone()
            .map(Self::with_client)
            .map_err(TransportError::new)
    }

    /// A transport over a client the caller already configured.
    pub fn with_client(client: reqwest::Client) -> Self {
        Self { client }
    }

    fn build(&self, request: &HttpRequest) -> reqwest::RequestBuilder {
        let method = match request.method {
            HttpMethod::Get => reqwest::Method::GET,
            HttpMethod::Post => reqwest::Method::POST,
            HttpMethod::Put => reqwest::Method::PUT,
        };

        let mut builder = self.client.request(method, &request.url);
        for (name, value) in &request.headers {
            builder = builder.header(name, value);
        }

        if let Some(body) = &request.body {
            builder = builder.body(body.clone());
        }

        builder
    }
}

/// `reqwest` words a timeout as plain "error sending request for url (…)", which the UI's error
/// classification (`/timed out|timeout/i` in `serverErrorText.ts`) cannot tell from any other
/// failure; prefix it so a stalled backend reads as a timeout.
fn transport_error(error: reqwest::Error) -> TransportError {
    if error.is_timeout() {
        TransportError::new(format!("Backend request timed out: {error}"))
    } else {
        TransportError::new(error.to_string())
    }
}

impl HttpTransport for ReqwestTransport {
    fn send(&self, request: HttpRequest) -> BoxFuture<'_, Result<HttpResponse, TransportError>> {
        let builder = self.build(&request);
        Box::pin(async move {
            let response = builder
                .send()
                .await
                .map_err(transport_error)?;
            let status = response.status().as_u16();
            let body = read_body_capped(response, MAX_RESPONSE_BODY_BYTES).await?;

            Ok(HttpResponse { status, body })
        })
    }
}

/// The body as text, failing once it passes `cap` bytes instead of buffering it all — what
/// `response.text()` would do. Decoded once at the end so a split multibyte character survives.
/// Over the cap the error message starts with [`RESPONSE_TOO_LARGE`].
pub(crate) async fn read_body_capped(
    mut response: reqwest::Response,
    cap: usize,
) -> Result<String, TransportError> {
    let too_large = || TransportError::new(format!("{RESPONSE_TOO_LARGE} ({cap} bytes)."));
    if response
        .content_length()
        .is_some_and(|length| length > cap as u64)
    {
        return Err(too_large());
    }

    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(transport_error)? {
        if bytes.len() + chunk.len() > cap {
            return Err(too_large());
        }
        bytes.extend_from_slice(&chunk);
    }

    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

impl SseTransport for ReqwestTransport {
    fn open(&self, request: HttpRequest) -> BoxFuture<'_, Result<SseResponse, TransportError>> {
        let builder = self.build(&request);
        Box::pin(async move {
            let response = builder
                .send()
                .await
                .map_err(transport_error)?;

            Ok(SseResponse {
                status: response.status().as_u16(),
                body: Box::new(ReqwestSseBody { response }),
            })
        })
    }
}

/// `response.Content.ReadAsStreamAsync()`, one `reqwest` chunk at a time.
struct ReqwestSseBody {
    response: reqwest::Response,
}

impl SseBody for ReqwestSseBody {
    fn next_chunk(&mut self) -> BoxFuture<'_, Result<Option<Vec<u8>>, TransportError>> {
        Box::pin(async move {
            self.response
                .chunk()
                .await
                .map(|chunk| chunk.map(|bytes| bytes.to_vec()))
                .map_err(transport_error)
        })
    }
}
