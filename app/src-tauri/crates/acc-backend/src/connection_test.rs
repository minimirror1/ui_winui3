//! Ten-step server diagnostic — `docs/server-connection-test-plan.md` §3/§4.
//!
//! Reuses the two cheapest existing reads (`GET /stores?country_code=`, `GET /stores/{id}/detail`)
//! instead of a dedicated heartbeat endpoint, and shares `create_request`/`try_create_uri` with
//! the production clients so the probe is byte-for-byte what a real call would send. The runner
//! never logs and the report never carries a header value — only `api_key_present`/
//! `bearer_present` booleans (`docs/server-connection-test-plan.md` §4.4).

use std::future::Future;
use std::net::SocketAddr;
use std::sync::Arc;
use std::time::{Duration, Instant};

use chrono::{DateTime, Utc};
use tokio_util::sync::CancellationToken;

use crate::config::BackendConfig;
use crate::dto::BackendStoreDetailResponse;
use crate::http::{create_request, escape_data_string, try_create_uri, HttpMethod};
use crate::traffic::TrafficTap;

/// One of the ten ordered diagnostic steps.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StepId {
    Config,
    Dns,
    Tcp,
    Tls,
    Http,
    Latency,
    Auth,
    Endpoint,
    Clock,
    Sync,
}

/// `StepId` in run order, used to drive [`Runner::skip_rest`] and the report's step list.
const STEP_ORDER: [StepId; 10] = [
    StepId::Config,
    StepId::Dns,
    StepId::Tcp,
    StepId::Tls,
    StepId::Http,
    StepId::Latency,
    StepId::Auth,
    StepId::Endpoint,
    StepId::Clock,
    StepId::Sync,
];

/// Every step but `Config`/`Sync` — the ones the skip-forward rule cascades over.
const NETWORK_STEP_ORDER: [StepId; 8] = [
    StepId::Dns,
    StepId::Tcp,
    StepId::Tls,
    StepId::Http,
    StepId::Latency,
    StepId::Auth,
    StepId::Endpoint,
    StepId::Clock,
];

/// One step's outcome.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StepStatus {
    Pass,
    Warn,
    Fail,
    Skip,
}

/// The report's summary verdict — see [`overall_of`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Overall {
    Pass,
    Warn,
    Fail,
    Cancelled,
}

/// One reason per outcome. Each variant has a `BackendTest_Code_<Variant>` i18n key
/// (`docs/server-connection-test-plan.md` §5.5).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ConnectionTestCode {
    // config
    InvalidUrl,
    InsecureScheme,
    ClientBuildFailed,
    // network
    DnsFailed,
    TcpRefused,
    TcpTimeout,
    TcpFailed,
    TlsFailed,
    HttpTimeout,
    HttpFailed,
    // http status
    Redirected,
    AuthRejected,
    AuthForbidden,
    EndpointNotFound,
    ServerError,
    UnexpectedStatus,
    InvalidResponse,
    StoreNotFound,
    PcNotFound,
    /// [EXTRA] — a mapped device-object id the store detail does not list among its PCs' objects.
    MappingObjectsMissing,
    // derived
    SlowLatency,
    ClockSkew,
    NoDateHeader,
    // local
    NoApiKey,
    StoreNotConfigured,
    SyncDisabled,
    ServicesNotRunning,
    NoMappings,
    // control flow
    NotApplicable,
    Timeout,
    Cancelled,
    /// A prior step actually failed (`StepStatus::Fail`) and this step never ran.
    Skipped,
    /// A prior step was itself `Skip` (not `Fail`) for a reason this step doesn't forward
    /// verbatim — e.g. `Endpoint` after an `Auth` skipped for anything but `NoApiKey`.
    PriorSkipped,
    /// `Tls` only: the `Http` probe never produced a response, so whether TLS itself succeeded
    /// could not be determined either way.
    TlsUndetermined,
}

/// One finished step. `elapsed_ms` is `None` for every `Skip` row — nothing ran to time.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StepResult {
    pub id: StepId,
    pub status: StepStatus,
    pub elapsed_ms: Option<u64>,
    pub code: Option<ConnectionTestCode>,
    pub detail: Option<String>,
}

/// The full diagnostic run, always exactly ten steps in [`StepId`] order.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ConnectionTestReport {
    pub started_at: DateTime<Utc>,
    pub total_ms: u64,
    pub overall: Overall,
    /// The trimmed base URL as entered (not secret).
    pub target_url: String,
    pub scheme: String,
    pub host: String,
    pub port: u16,
    /// `"/v1/service/stores"` — the probe path, regardless of whether it was ever reached.
    pub probe_path: String,
    pub api_key_present: bool,
    pub bearer_present: bool,
    pub steps: Vec<StepResult>,
}

/// Per-step and overall timeouts — `docs/server-connection-test-plan.md` §4.2.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ConnectionTestTimeouts {
    pub dns: Duration,
    pub tcp: Duration,
    pub http: Duration,
    pub overall: Duration,
}

impl Default for ConnectionTestTimeouts {
    fn default() -> Self {
        Self {
            dns: Duration::from_secs(3),
            tcp: Duration::from_secs(3),
            http: Duration::from_secs(5),
            overall: Duration::from_secs(15),
        }
    }
}

/// What the app crate knows about the background services; this crate never reads `AppState`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct LocalSyncState {
    pub services_running: bool,
    pub running_task_count: usize,
}

/// Everything [`run_connection_test`] needs, assembled by `commands::connection_test` from
/// `AppState`.
pub struct ConnectionTestInput<'a> {
    pub config: &'a BackendConfig,
    /// `store_country_code`, may be blank — see [`probe_country_code`].
    pub country_code: &'a str,
    pub store_id: &'a str,
    pub pc_id: &'a str,
    pub sync: LocalSyncState,
    pub timeouts: ConnectionTestTimeouts,
    pub traffic_tap: Option<Arc<dyn TrafficTap>>,
}

/// The parsed, validated connection target — `Config`'s pure half.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Target {
    pub url: url::Url,
    pub scheme: String,
    pub host: String,
    pub port: u16,
    pub insecure: bool,
}

/// `Url::parse` plus the scheme/host checks `Config` needs, kept separate from the
/// `reqwest::Client` build so it is testable without any I/O.
pub fn parse_target(base_url: &str) -> Result<Target, (ConnectionTestCode, String)> {
    let trimmed = base_url.trim();
    let url = url::Url::parse(trimmed)
        .map_err(|error| (ConnectionTestCode::InvalidUrl, error.to_string()))?;

    let scheme = url.scheme();
    if scheme != "http" && scheme != "https" {
        return Err((
            ConnectionTestCode::InvalidUrl,
            format!("unsupported scheme: {scheme}"),
        ));
    }

    let host = url
        .host_str()
        .ok_or_else(|| (ConnectionTestCode::InvalidUrl, "missing host".to_owned()))?
        .to_owned();
    let port = url
        .port_or_known_default()
        .ok_or_else(|| (ConnectionTestCode::InvalidUrl, "missing port".to_owned()))?;
    let insecure = scheme == "http";
    let scheme = scheme.to_owned();

    Ok(Target {
        url,
        scheme,
        host,
        port,
        insecure,
    })
}

/// Blank `store_country_code` defaults to `"KR"`, same as the settings page's country selector.
pub fn probe_country_code(store_country_code: &str) -> &str {
    let trimmed = store_country_code.trim();
    if trimmed.is_empty() {
        "KR"
    } else {
        trimmed
    }
}

/// The `Http` step's table: auth status codes are deferred to `Auth` (step 7's job).
pub fn classify_status(status: u16) -> (StepStatus, Option<ConnectionTestCode>) {
    match status {
        200..=299 | 401 | 403 => (StepStatus::Pass, None),
        300..=399 => (StepStatus::Warn, Some(ConnectionTestCode::Redirected)),
        404 => (StepStatus::Fail, Some(ConnectionTestCode::EndpointNotFound)),
        500..=599 => (StepStatus::Fail, Some(ConnectionTestCode::ServerError)),
        _ => (StepStatus::Fail, Some(ConnectionTestCode::UnexpectedStatus)),
    }
}

/// The `Auth` step's table, given the probe already answered with some status.
pub fn classify_auth(status: u16) -> (StepStatus, Option<ConnectionTestCode>) {
    match status {
        401 => (StepStatus::Fail, Some(ConnectionTestCode::AuthRejected)),
        403 => (StepStatus::Fail, Some(ConnectionTestCode::AuthForbidden)),
        _ => (StepStatus::Pass, None),
    }
}

/// `err.without_url()` plus its source chain, so the text never carries `?country_code=` and
/// never carries a header value (a `reqwest::Error` never does).
fn error_chain_text(err: reqwest::Error) -> String {
    let stripped = err.without_url();
    let mut text = stripped.to_string();
    let mut source = std::error::Error::source(&stripped);
    while let Some(inner) = source {
        text.push_str(" / ");
        text.push_str(&inner.to_string());
        source = inner.source();
    }
    text
}

const TLS_MARKERS: &[&str] = &[
    "tls",
    "certificate",
    "handshake",
    "corrupt message",
    "invalid message",
    "unknownissuer",
    "notvalidforname",
    "alert",
];

/// Whether a transport error's text looks like a TLS failure rather than a plain connection
/// problem — the unit-testable half of [`classify_transport_error`].
pub fn is_tls_error_text(chain_text: &str) -> bool {
    let lower = chain_text.to_ascii_lowercase();
    TLS_MARKERS.iter().any(|marker| lower.contains(marker))
}

/// Classifies a failed `send()`/`text()` into a code and a secret-free detail string. Takes the
/// error by value: `reqwest::Error` is not `Clone`, and this is called exactly once per error.
pub fn classify_transport_error(err: reqwest::Error) -> (ConnectionTestCode, String) {
    let timed_out = err.is_timeout();
    let text = error_chain_text(err);
    let code = if timed_out {
        ConnectionTestCode::HttpTimeout
    } else if is_tls_error_text(&text) {
        ConnectionTestCode::TlsFailed
    } else {
        ConnectionTestCode::HttpFailed
    };
    (code, text)
}

/// Server minus local clock, in whole seconds (the `Date` header's own resolution). `None` when
/// the header is missing or does not parse as RFC 2822 — the `NoDateHeader` path.
pub fn clock_skew_seconds(date_header: &str, now: DateTime<Utc>) -> Option<i64> {
    let parsed = DateTime::parse_from_rfc2822(date_header.trim()).ok()?;
    Some(
        parsed
            .with_timezone(&Utc)
            .signed_duration_since(now)
            .num_seconds(),
    )
}

/// The `Latency` step: the `Http` probe's own round trip, with the TCP connect time for context.
pub fn latency_step(tcp_ms: u64, http_ms: u64) -> StepResult {
    let (status, code) = if http_ms < 1000 {
        (StepStatus::Pass, None)
    } else {
        (StepStatus::Warn, Some(ConnectionTestCode::SlowLatency))
    };

    StepResult {
        id: StepId::Latency,
        status,
        elapsed_ms: Some(http_ms),
        code,
        detail: Some(format!("tcp {tcp_ms} ms · http {http_ms} ms")),
    }
}

/// The `Sync` step — local only, no network.
pub fn sync_step(config: &BackendConfig, sync: &LocalSyncState) -> StepResult {
    if !config.is_backend_sync_enabled {
        return skip_step(StepId::Sync, ConnectionTestCode::SyncDisabled);
    }
    if config.api_key.trim().is_empty() {
        return skip_step(StepId::Sync, ConnectionTestCode::NoApiKey);
    }
    if !sync.services_running {
        return StepResult {
            id: StepId::Sync,
            status: StepStatus::Warn,
            elapsed_ms: None,
            code: Some(ConnectionTestCode::ServicesNotRunning),
            detail: None,
        };
    }
    if config.device_object_mappings.is_empty() {
        return StepResult {
            id: StepId::Sync,
            status: StepStatus::Warn,
            elapsed_ms: None,
            code: Some(ConnectionTestCode::NoMappings),
            detail: None,
        };
    }

    StepResult {
        id: StepId::Sync,
        status: StepStatus::Pass,
        elapsed_ms: None,
        code: None,
        detail: Some(format!(
            "{} tasks · {} mappings · every {} s",
            sync.running_task_count,
            config.device_object_mappings.len(),
            config.effective_sync_interval_seconds(),
        )),
    }
}

/// `Cancelled` if any step was cut short by a cancel; else `Fail` if any step failed; else `Warn`
/// if any step warned **or** `Auth` came back `Skip`/`NoApiKey` — a reachable server whose
/// credentials were never exercised is "connected, needs checking", not a clean pass; else `Pass`.
pub fn overall_of(steps: &[StepResult]) -> Overall {
    if steps
        .iter()
        .any(|step| step.code == Some(ConnectionTestCode::Cancelled))
    {
        return Overall::Cancelled;
    }
    if steps.iter().any(|step| step.status == StepStatus::Fail) {
        return Overall::Fail;
    }

    let untested_auth = steps.iter().any(|step| {
        step.id == StepId::Auth
            && step.status == StepStatus::Skip
            && step.code == Some(ConnectionTestCode::NoApiKey)
    });
    if untested_auth || steps.iter().any(|step| step.status == StepStatus::Warn) {
        return Overall::Warn;
    }

    Overall::Pass
}

fn skip_step(id: StepId, code: ConnectionTestCode) -> StepResult {
    StepResult {
        id,
        status: StepStatus::Skip,
        elapsed_ms: None,
        code: Some(code),
        detail: None,
    }
}

fn ms(duration: Duration) -> u64 {
    u64::try_from(duration.as_millis()).unwrap_or(u64::MAX)
}

/// Possible outcomes of [`Runner::bounded`].
enum Bounded<T> {
    Done(T),
    TimedOut,
    Cancelled,
    DeadlineExceeded,
}

/// Drives one run: owns the overall deadline and the cancel token, and reports each finished step
/// to `on_step` as it is pushed.
struct Runner<'a> {
    deadline: Instant,
    cancel: CancellationToken,
    steps: Vec<StepResult>,
    on_step: &'a mut (dyn FnMut(&StepResult) + Send + Sync),
}

impl<'a> Runner<'a> {
    fn new(
        overall_timeout: Duration,
        cancel: CancellationToken,
        on_step: &'a mut (dyn FnMut(&StepResult) + Send + Sync),
    ) -> Self {
        Self {
            deadline: Instant::now() + overall_timeout,
            cancel,
            steps: Vec::with_capacity(STEP_ORDER.len()),
            on_step,
        }
    }

    fn push(&mut self, step: StepResult) {
        (self.on_step)(&step);
        self.steps.push(step);
    }

    fn has(&self, id: StepId) -> bool {
        self.steps.iter().any(|step| step.id == id)
    }

    fn remaining(&self) -> Duration {
        self.deadline.saturating_duration_since(Instant::now())
    }

    /// Runs `fut` under `min(step_timeout, remaining overall budget)`, cooperating with the
    /// cancel token at the same `.await` point.
    async fn bounded<F: Future>(&self, step_timeout: Duration, fut: F) -> Bounded<F::Output> {
        let budget = step_timeout.min(self.remaining());
        if budget.is_zero() {
            return Bounded::DeadlineExceeded;
        }

        match self
            .cancel
            .run_until_cancelled(tokio::time::timeout(budget, fut))
            .await
        {
            None => Bounded::Cancelled,
            Some(Err(_)) if self.remaining().is_zero() => Bounded::DeadlineExceeded,
            Some(Err(_)) => Bounded::TimedOut,
            Some(Ok(value)) => Bounded::Done(value),
        }
    }

    /// Pushes `Skip`/`code` for every network step not yet pushed, in `StepId` order.
    fn skip_rest(&mut self, code: ConnectionTestCode) {
        for id in NETWORK_STEP_ORDER {
            if !self.has(id) {
                self.push(skip_step(id, code));
            }
        }
    }
}

/// The metadata every report carries regardless of how far the run got.
struct ReportMeta {
    started_at: DateTime<Utc>,
    start_instant: Instant,
    target_url: String,
    scheme: String,
    host: String,
    port: u16,
    api_key_present: bool,
    bearer_present: bool,
}

impl ReportMeta {
    fn finish(self, runner: Runner<'_>) -> ConnectionTestReport {
        ConnectionTestReport {
            started_at: self.started_at,
            total_ms: ms(self.start_instant.elapsed()),
            overall: overall_of(&runner.steps),
            target_url: self.target_url,
            scheme: self.scheme,
            host: self.host,
            port: self.port,
            probe_path: "/v1/service/stores".to_owned(),
            api_key_present: self.api_key_present,
            bearer_present: self.bearer_present,
            steps: runner.steps,
        }
    }
}

/// Runs the ten-step diagnostic of `docs/server-connection-test-plan.md` §3 and reports each step
/// to `on_step` as it finishes, in `StepId` order.
pub async fn run_connection_test(
    input: ConnectionTestInput<'_>,
    cancel: CancellationToken,
    on_step: &mut (dyn FnMut(&StepResult) + Send + Sync),
) -> ConnectionTestReport {
    let api_key_present = !input.config.api_key.trim().is_empty();
    let bearer_present = !input.config.bearer_token.trim().is_empty();
    let country_code = probe_country_code(input.country_code).to_owned();

    let mut meta = ReportMeta {
        started_at: Utc::now(),
        start_instant: Instant::now(),
        target_url: input.config.base_url.trim().to_owned(),
        scheme: String::new(),
        host: String::new(),
        port: 0,
        api_key_present,
        bearer_present,
    };
    let mut runner = Runner::new(input.timeouts.overall, cancel, on_step);

    // ── Config ──
    let target = match parse_target(&input.config.base_url) {
        Err((code, detail)) => {
            runner.push(StepResult {
                id: StepId::Config,
                status: StepStatus::Fail,
                elapsed_ms: Some(0),
                code: Some(code),
                detail: Some(detail),
            });
            None
        }
        Ok(target) => {
            meta.scheme = target.scheme.clone();
            meta.host = target.host.clone();
            meta.port = target.port;
            Some(target)
        }
    };

    let Some(target) = target else {
        runner.skip_rest(ConnectionTestCode::Skipped);
        runner.push(sync_step(input.config, &input.sync));
        return meta.finish(runner);
    };

    let client = match reqwest::Client::builder()
        .connect_timeout(input.timeouts.tcp)
        .timeout(input.timeouts.http)
        .redirect(reqwest::redirect::Policy::none())
        .build()
    {
        Err(error) => {
            runner.push(StepResult {
                id: StepId::Config,
                status: StepStatus::Fail,
                elapsed_ms: Some(0),
                code: Some(ConnectionTestCode::ClientBuildFailed),
                detail: Some(error.to_string()),
            });
            runner.skip_rest(ConnectionTestCode::Skipped);
            runner.push(sync_step(input.config, &input.sync));
            return meta.finish(runner);
        }
        Ok(client) => {
            let (status, code) = if target.insecure {
                (StepStatus::Warn, Some(ConnectionTestCode::InsecureScheme))
            } else {
                (StepStatus::Pass, None)
            };
            runner.push(StepResult {
                id: StepId::Config,
                status,
                elapsed_ms: Some(0),
                code,
                detail: Some(format!("{} {}:{}", target.scheme, target.host, target.port)),
            });
            client
        }
    };

    // ── Dns ──
    let dns_started = Instant::now();
    let dns_outcome = runner
        .bounded(
            input.timeouts.dns,
            tokio::net::lookup_host((target.host.as_str(), target.port)),
        )
        .await;
    let dns_elapsed = ms(dns_started.elapsed());

    let addrs: Vec<SocketAddr> = match dns_outcome {
        Bounded::Cancelled => {
            runner.push(skip_step(StepId::Dns, ConnectionTestCode::Cancelled));
            runner.skip_rest(ConnectionTestCode::Cancelled);
            runner.push(sync_step(input.config, &input.sync));
            return meta.finish(runner);
        }
        Bounded::DeadlineExceeded => {
            runner.push(StepResult {
                id: StepId::Dns,
                status: StepStatus::Fail,
                elapsed_ms: Some(dns_elapsed),
                code: Some(ConnectionTestCode::Timeout),
                detail: None,
            });
            runner.skip_rest(ConnectionTestCode::Timeout);
            runner.push(sync_step(input.config, &input.sync));
            return meta.finish(runner);
        }
        Bounded::TimedOut => {
            runner.push(StepResult {
                id: StepId::Dns,
                status: StepStatus::Fail,
                elapsed_ms: Some(dns_elapsed),
                code: Some(ConnectionTestCode::DnsFailed),
                detail: Some("timed out".to_owned()),
            });
            runner.skip_rest(ConnectionTestCode::Skipped);
            runner.push(sync_step(input.config, &input.sync));
            return meta.finish(runner);
        }
        Bounded::Done(Err(error)) => {
            runner.push(StepResult {
                id: StepId::Dns,
                status: StepStatus::Fail,
                elapsed_ms: Some(dns_elapsed),
                code: Some(ConnectionTestCode::DnsFailed),
                detail: Some(error.to_string()),
            });
            runner.skip_rest(ConnectionTestCode::Skipped);
            runner.push(sync_step(input.config, &input.sync));
            return meta.finish(runner);
        }
        Bounded::Done(Ok(iter)) => iter.collect(),
    };

    if addrs.is_empty() {
        runner.push(StepResult {
            id: StepId::Dns,
            status: StepStatus::Fail,
            elapsed_ms: Some(dns_elapsed),
            code: Some(ConnectionTestCode::DnsFailed),
            detail: Some("no addresses found".to_owned()),
        });
        runner.skip_rest(ConnectionTestCode::Skipped);
        runner.push(sync_step(input.config, &input.sync));
        return meta.finish(runner);
    }

    let dns_detail = addrs
        .iter()
        .take(3)
        .map(|addr| addr.ip().to_string())
        .collect::<Vec<_>>()
        .join(", ");
    runner.push(StepResult {
        id: StepId::Dns,
        status: StepStatus::Pass,
        elapsed_ms: Some(dns_elapsed),
        code: None,
        detail: Some(dns_detail),
    });

    // ── Tcp ──
    let first_addr = addrs[0];
    let tcp_started = Instant::now();
    let tcp_outcome = runner
        .bounded(
            input.timeouts.tcp,
            tokio::net::TcpStream::connect(first_addr),
        )
        .await;
    let tcp_elapsed = ms(tcp_started.elapsed());

    match tcp_outcome {
        Bounded::Cancelled => {
            runner.push(skip_step(StepId::Tcp, ConnectionTestCode::Cancelled));
            runner.skip_rest(ConnectionTestCode::Cancelled);
            runner.push(sync_step(input.config, &input.sync));
            return meta.finish(runner);
        }
        Bounded::DeadlineExceeded => {
            runner.push(StepResult {
                id: StepId::Tcp,
                status: StepStatus::Fail,
                elapsed_ms: Some(tcp_elapsed),
                code: Some(ConnectionTestCode::Timeout),
                detail: None,
            });
            runner.skip_rest(ConnectionTestCode::Timeout);
            runner.push(sync_step(input.config, &input.sync));
            return meta.finish(runner);
        }
        Bounded::TimedOut => {
            runner.push(StepResult {
                id: StepId::Tcp,
                status: StepStatus::Fail,
                elapsed_ms: Some(tcp_elapsed),
                code: Some(ConnectionTestCode::TcpTimeout),
                detail: Some("timed out".to_owned()),
            });
            runner.skip_rest(ConnectionTestCode::Skipped);
            runner.push(sync_step(input.config, &input.sync));
            return meta.finish(runner);
        }
        Bounded::Done(Err(error)) => {
            let code = if error.kind() == std::io::ErrorKind::ConnectionRefused {
                ConnectionTestCode::TcpRefused
            } else {
                ConnectionTestCode::TcpFailed
            };
            runner.push(StepResult {
                id: StepId::Tcp,
                status: StepStatus::Fail,
                elapsed_ms: Some(tcp_elapsed),
                code: Some(code),
                detail: Some(error.to_string()),
            });
            runner.skip_rest(ConnectionTestCode::Skipped);
            runner.push(sync_step(input.config, &input.sync));
            return meta.finish(runner);
        }
        Bounded::Done(Ok(_stream)) => {
            runner.push(StepResult {
                id: StepId::Tcp,
                status: StepStatus::Pass,
                elapsed_ms: Some(tcp_elapsed),
                code: None,
                detail: Some(format!("{first_addr} ({tcp_elapsed} ms)")),
            });
        }
    }

    // ── Http probe ──
    let probe_query = format!(
        "/v1/service/stores?country_code={}",
        escape_data_string(&country_code)
    );
    let probe_uri = try_create_uri(&input.config.base_url, &probe_query)
        .expect("base url already validated by parse_target");
    let probe_request = create_request(input.config, HttpMethod::Get, &probe_uri.url);

    if let Some(tap) = &input.traffic_tap {
        tap.record_request(HttpMethod::Get, &probe_uri.absolute_path, Utc::now());
    }

    let mut probe_builder = client.get(&probe_uri.url);
    for (name, value) in &probe_request.headers {
        probe_builder = probe_builder.header(name, value);
    }

    let http_started = Instant::now();
    let send_outcome = runner
        .bounded(input.timeouts.http, probe_builder.send())
        .await;

    let (http_step, tls_step, latency, auth_step, endpoint_step, clock_step) = match send_outcome {
        Bounded::Cancelled => {
            if let Some(tap) = &input.traffic_tap {
                tap.record_error(
                    HttpMethod::Get,
                    &probe_uri.absolute_path,
                    Duration::ZERO,
                    "cancelled",
                    Utc::now(),
                );
            }
            runner.push(skip_step(StepId::Http, ConnectionTestCode::Cancelled));
            runner.skip_rest(ConnectionTestCode::Cancelled);
            runner.push(sync_step(input.config, &input.sync));
            return meta.finish(runner);
        }
        Bounded::DeadlineExceeded => {
            if let Some(tap) = &input.traffic_tap {
                tap.record_error(
                    HttpMethod::Get,
                    &probe_uri.absolute_path,
                    Duration::ZERO,
                    "timed out",
                    Utc::now(),
                );
            }
            runner.push(StepResult {
                id: StepId::Http,
                status: StepStatus::Fail,
                elapsed_ms: Some(ms(http_started.elapsed())),
                code: Some(ConnectionTestCode::Timeout),
                detail: None,
            });
            runner.skip_rest(ConnectionTestCode::Timeout);
            runner.push(sync_step(input.config, &input.sync));
            return meta.finish(runner);
        }
        Bounded::TimedOut => {
            let http_elapsed = ms(http_started.elapsed());
            let text = "timed out".to_owned();
            if let Some(tap) = &input.traffic_tap {
                tap.record_error(
                    HttpMethod::Get,
                    &probe_uri.absolute_path,
                    Duration::ZERO,
                    &text,
                    Utc::now(),
                );
            }
            let http_step = StepResult {
                id: StepId::Http,
                status: StepStatus::Fail,
                elapsed_ms: Some(http_elapsed),
                code: Some(ConnectionTestCode::HttpTimeout),
                detail: Some(text),
            };
            let tls_step = no_response_tls_step(&target);
            (
                http_step,
                tls_step,
                skip_step(StepId::Latency, ConnectionTestCode::Skipped),
                skip_step(StepId::Auth, ConnectionTestCode::Skipped),
                skip_step(StepId::Endpoint, ConnectionTestCode::Skipped),
                skip_step(StepId::Clock, ConnectionTestCode::Skipped),
            )
        }
        Bounded::Done(Err(error)) => {
            let http_elapsed = ms(http_started.elapsed());
            let (code, text) = classify_transport_error(error);
            if let Some(tap) = &input.traffic_tap {
                tap.record_error(
                    HttpMethod::Get,
                    &probe_uri.absolute_path,
                    Duration::ZERO,
                    &text,
                    Utc::now(),
                );
            }
            let http_step = StepResult {
                id: StepId::Http,
                status: StepStatus::Fail,
                elapsed_ms: Some(http_elapsed),
                code: Some(code),
                detail: Some(text.clone()),
            };
            let tls_step = if code == ConnectionTestCode::TlsFailed {
                StepResult {
                    id: StepId::Tls,
                    status: StepStatus::Fail,
                    elapsed_ms: Some(http_elapsed),
                    code: Some(ConnectionTestCode::TlsFailed),
                    detail: Some(text),
                }
            } else {
                no_response_tls_step(&target)
            };
            (
                http_step,
                tls_step,
                skip_step(StepId::Latency, ConnectionTestCode::Skipped),
                skip_step(StepId::Auth, ConnectionTestCode::Skipped),
                skip_step(StepId::Endpoint, ConnectionTestCode::Skipped),
                skip_step(StepId::Clock, ConnectionTestCode::Skipped),
            )
        }
        Bounded::Done(Ok(response)) => {
            let status = response.status().as_u16();
            let date_header = response
                .headers()
                .get(reqwest::header::DATE)
                .and_then(|value| value.to_str().ok())
                .map(str::to_owned);
            let location_header = response
                .headers()
                .get(reqwest::header::LOCATION)
                .and_then(|value| value.to_str().ok())
                .map(str::to_owned);

            let body_outcome = runner.bounded(runner.remaining(), response.text()).await;
            let http_elapsed = ms(http_started.elapsed());
            let body = match body_outcome {
                Bounded::Done(Ok(text)) => text,
                _ => String::new(),
            };

            if let Some(tap) = &input.traffic_tap {
                let message = if (200..=299).contains(&status) {
                    "OK".to_owned()
                } else {
                    body.clone()
                };
                tap.record_response(
                    HttpMethod::Get,
                    &probe_uri.absolute_path,
                    status,
                    Duration::from_millis(http_elapsed),
                    &message,
                    Utc::now(),
                );
            }

            let (http_status, http_code) = classify_status(status);
            let http_detail = if http_code == Some(ConnectionTestCode::Redirected) {
                location_header.clone().unwrap_or_default()
            } else {
                format!("HTTP {status} ({http_elapsed} ms)")
            };
            let http_step = StepResult {
                id: StepId::Http,
                status: http_status,
                elapsed_ms: Some(http_elapsed),
                code: http_code,
                detail: Some(http_detail),
            };

            let tls_step = if target.insecure {
                skip_step(StepId::Tls, ConnectionTestCode::NotApplicable)
            } else {
                StepResult {
                    id: StepId::Tls,
                    status: StepStatus::Pass,
                    elapsed_ms: Some(http_elapsed),
                    code: None,
                    detail: None,
                }
            };

            let latency = latency_step(tcp_elapsed, http_elapsed);

            let auth_step = if !api_key_present && !bearer_present {
                skip_step(StepId::Auth, ConnectionTestCode::NoApiKey)
            } else if http_step.status != StepStatus::Pass {
                skip_step(StepId::Auth, ConnectionTestCode::Skipped)
            } else {
                let (auth_status, auth_code) = classify_auth(status);
                StepResult {
                    id: StepId::Auth,
                    status: auth_status,
                    elapsed_ms: Some(http_elapsed),
                    code: auth_code,
                    detail: Some(format!("HTTP {status}")),
                }
            };

            let endpoint_step = run_endpoint_step(
                &runner,
                input.config,
                input.store_id,
                input.pc_id,
                &client,
                input.traffic_tap.as_ref(),
                &auth_step,
            )
            .await;

            let clock_step = build_clock_step(date_header.as_deref());

            (
                http_step,
                tls_step,
                latency,
                auth_step,
                endpoint_step,
                clock_step,
            )
        }
    };

    // `Tls` is StepId #4 and `Http` is #5, but `Tls` is *derived* from the `Http` probe's
    // outcome — both are computed above from the same match, then pushed in `StepId` order here
    // so `on_step`/`report.steps` stay strictly ordered for callers.
    runner.push(tls_step);
    runner.push(http_step);
    runner.push(latency);
    runner.push(auth_step);
    runner.push(endpoint_step);
    runner.push(clock_step);
    runner.push(sync_step(input.config, &input.sync));

    meta.finish(runner)
}

/// `Tls` when the `Http` probe produced no response at all: `NotApplicable` for a plain `http://`
/// target (scheme alone decides), else `TlsUndetermined` — nothing upstream of `Tls` failed or was
/// skipped; the `Http` probe itself (which this is derived from) just never completed, so whether
/// TLS succeeded can't be told either way.
fn no_response_tls_step(target: &Target) -> StepResult {
    if target.insecure {
        skip_step(StepId::Tls, ConnectionTestCode::NotApplicable)
    } else {
        StepResult {
            id: StepId::Tls,
            status: StepStatus::Skip,
            elapsed_ms: None,
            code: Some(ConnectionTestCode::TlsUndetermined),
            detail: Some("undetermined".to_owned()),
        }
    }
}

/// The `Endpoint` step — only reached once `Auth` has a verdict.
async fn run_endpoint_step(
    runner: &Runner<'_>,
    config: &BackendConfig,
    store_id: &str,
    pc_id: &str,
    client: &reqwest::Client,
    traffic_tap: Option<&Arc<dyn TrafficTap>>,
    auth: &StepResult,
) -> StepResult {
    if auth.status != StepStatus::Pass {
        // `Auth` itself being `Skip` (e.g. no credentials) isn't a failure, so `Endpoint` must not
        // say "a prior step failed" for it: forward `NoApiKey` verbatim, and use `PriorSkipped` for
        // any other skip reason. Only `Auth` actually failing (`AuthRejected`/`AuthForbidden`)
        // earns the "a prior step failed" `Skipped` code.
        let code = if auth.status == StepStatus::Skip {
            match auth.code {
                Some(ConnectionTestCode::NoApiKey) => ConnectionTestCode::NoApiKey,
                _ => ConnectionTestCode::PriorSkipped,
            }
        } else {
            ConnectionTestCode::Skipped
        };
        return skip_step(StepId::Endpoint, code);
    }
    if store_id.trim().is_empty() {
        return skip_step(StepId::Endpoint, ConnectionTestCode::StoreNotConfigured);
    }

    let path = format!("/v1/service/stores/{}/detail", escape_data_string(store_id));
    let uri = try_create_uri(&config.base_url, &path).expect("base url already validated earlier");
    let request = create_request(config, HttpMethod::Get, &uri.url);

    if let Some(tap) = traffic_tap {
        tap.record_request(HttpMethod::Get, &uri.absolute_path, Utc::now());
    }

    let mut builder = client.get(&uri.url);
    for (name, value) in &request.headers {
        builder = builder.header(name, value);
    }

    let started = Instant::now();
    match runner.bounded(runner.remaining(), builder.send()).await {
        Bounded::Cancelled => {
            if let Some(tap) = traffic_tap {
                tap.record_error(
                    HttpMethod::Get,
                    &uri.absolute_path,
                    Duration::ZERO,
                    "cancelled",
                    Utc::now(),
                );
            }
            skip_step(StepId::Endpoint, ConnectionTestCode::Cancelled)
        }
        Bounded::DeadlineExceeded => {
            if let Some(tap) = traffic_tap {
                tap.record_error(
                    HttpMethod::Get,
                    &uri.absolute_path,
                    Duration::ZERO,
                    "timed out",
                    Utc::now(),
                );
            }
            StepResult {
                id: StepId::Endpoint,
                status: StepStatus::Fail,
                elapsed_ms: Some(ms(started.elapsed())),
                code: Some(ConnectionTestCode::Timeout),
                detail: None,
            }
        }
        Bounded::TimedOut => {
            if let Some(tap) = traffic_tap {
                tap.record_error(
                    HttpMethod::Get,
                    &uri.absolute_path,
                    Duration::ZERO,
                    "timed out",
                    Utc::now(),
                );
            }
            StepResult {
                id: StepId::Endpoint,
                status: StepStatus::Fail,
                elapsed_ms: Some(ms(started.elapsed())),
                code: Some(ConnectionTestCode::HttpTimeout),
                detail: Some("timed out".to_owned()),
            }
        }
        Bounded::Done(Err(error)) => {
            let elapsed = ms(started.elapsed());
            let (code, text) = classify_transport_error(error);
            if let Some(tap) = traffic_tap {
                tap.record_error(
                    HttpMethod::Get,
                    &uri.absolute_path,
                    Duration::ZERO,
                    &text,
                    Utc::now(),
                );
            }
            StepResult {
                id: StepId::Endpoint,
                status: StepStatus::Fail,
                elapsed_ms: Some(elapsed),
                code: Some(code),
                detail: Some(text),
            }
        }
        Bounded::Done(Ok(response)) => {
            let status = response.status().as_u16();
            let body_outcome = runner.bounded(runner.remaining(), response.text()).await;
            let elapsed = ms(started.elapsed());
            let body = match body_outcome {
                Bounded::Done(Ok(text)) => text,
                _ => String::new(),
            };

            if let Some(tap) = traffic_tap {
                let message = if (200..=299).contains(&status) {
                    "OK".to_owned()
                } else {
                    body.clone()
                };
                tap.record_response(
                    HttpMethod::Get,
                    &uri.absolute_path,
                    status,
                    Duration::from_millis(elapsed),
                    &message,
                    Utc::now(),
                );
            }

            endpoint_result_for_status(status, elapsed, &body, pc_id, config)
        }
    }
}

/// `Endpoint`'s status/body interpretation, split out from [`run_endpoint_step`] so the HTTP
/// plumbing above stays readable.
fn endpoint_result_for_status(
    status: u16,
    elapsed: u64,
    body: &str,
    pc_id: &str,
    config: &BackendConfig,
) -> StepResult {
    let fail = |code: ConnectionTestCode| StepResult {
        id: StepId::Endpoint,
        status: StepStatus::Fail,
        elapsed_ms: Some(elapsed),
        code: Some(code),
        detail: Some(format!("HTTP {status}")),
    };

    match status {
        404 => return fail(ConnectionTestCode::StoreNotFound),
        401 => return fail(ConnectionTestCode::AuthRejected),
        403 => return fail(ConnectionTestCode::AuthForbidden),
        500..=599 => return fail(ConnectionTestCode::ServerError),
        _ if !(200..=299).contains(&status) => return fail(ConnectionTestCode::UnexpectedStatus),
        _ => {}
    }

    if body.trim().is_empty() {
        return StepResult {
            id: StepId::Endpoint,
            status: StepStatus::Fail,
            elapsed_ms: Some(elapsed),
            code: Some(ConnectionTestCode::InvalidResponse),
            detail: Some("empty body".to_owned()),
        };
    }

    let Ok(detail) = serde_json::from_str::<BackendStoreDetailResponse>(body) else {
        return StepResult {
            id: StepId::Endpoint,
            status: StepStatus::Fail,
            elapsed_ms: Some(elapsed),
            code: Some(ConnectionTestCode::InvalidResponse),
            detail: Some("unparseable body".to_owned()),
        };
    };

    let pc_ids: Vec<&str> = detail.pcs.iter().map(|pc| pc.pc_id.as_str()).collect();
    if !pc_id.trim().is_empty() && !pc_ids.contains(&pc_id) {
        return StepResult {
            id: StepId::Endpoint,
            status: StepStatus::Warn,
            elapsed_ms: Some(elapsed),
            code: Some(ConnectionTestCode::PcNotFound),
            detail: Some(format!("pc {pc_id} not in [{}]", pc_ids.join(", "))),
        };
    }

    // [EXTRA] stale-mapping check — `PcNotFound` above takes precedence when both apply.
    let store_object_ids: std::collections::BTreeSet<&str> = detail
        .pcs
        .iter()
        .flat_map(|pc| pc.objects.iter())
        .map(|object| object.id.as_str())
        .collect();
    let missing_mappings = config
        .device_object_mappings
        .values()
        .filter(|object_id| !store_object_ids.contains(object_id.as_str()))
        .count();
    if missing_mappings > 0 {
        return StepResult {
            id: StepId::Endpoint,
            status: StepStatus::Warn,
            elapsed_ms: Some(elapsed),
            code: Some(ConnectionTestCode::MappingObjectsMissing),
            detail: Some(format!(
                "{missing_mappings} of {} mapped objects not in store",
                config.device_object_mappings.len(),
            )),
        };
    }

    StepResult {
        id: StepId::Endpoint,
        status: StepStatus::Pass,
        elapsed_ms: Some(elapsed),
        code: None,
        detail: Some(format!(
            "store {} · {} PCs",
            detail.store_name.unwrap_or_default(),
            detail.pcs.len(),
        )),
    }
}

/// The `Clock` step, from the probe's `Date` header (or lack of one).
fn build_clock_step(date_header: Option<&str>) -> StepResult {
    let Some(skew) = date_header.and_then(|header| clock_skew_seconds(header, Utc::now())) else {
        return skip_step(StepId::Clock, ConnectionTestCode::NoDateHeader);
    };

    let detail = Some(format!(
        "skew {}{} s",
        if skew >= 0 { "+" } else { "" },
        skew
    ));
    if skew.abs() <= 5 {
        StepResult {
            id: StepId::Clock,
            status: StepStatus::Pass,
            elapsed_ms: None,
            code: None,
            detail,
        }
    } else {
        StepResult {
            id: StepId::Clock,
            status: StepStatus::Warn,
            elapsed_ms: None,
            code: Some(ConnectionTestCode::ClockSkew),
            detail,
        }
    }
}
