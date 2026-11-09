# Server connection test — implementation plan

Written: 2026-10-09. Branch: `feature/server-connection-test`. App: `app/` (Tauri 2 + React/TS +
Zustand + Rust workspace under `app/src-tauri`).

This document is the whole spec for **"서버 연결을 테스트 할 수 있는 UI / 기능"**. One implementer
run executes it top to bottom without re-deriving anything. Every file path, type, command name and
i18n key below is the one to use. Korean UI strings are given inline; English is the `en.json`
counterpart. Sections marked **[EXTRA]** (§7) are optional and only after §1–§6 are green.

Constraints honoured throughout: `legacy-winui/` and `/workspace/vd/.ref` untouched; the file-save
guard, relay-unlock guard and their tests untouched; `PowerTab` / `SlideToUnlock` stay pointer-only
and are not edited; no secret (API key, bearer token) ever crosses IPC toward the frontend, lands in
a log line, or appears in a result string; the test sends **read-only GETs only** and never touches
`/v1/service/objects/{id}/power` (the SSE endpoint `docs/backend-rest-smoke-test.md` says must not
be called).

---

## 1. Intent and scope

**Intent.** The operator cannot tell *why* the server is "오프라인" today. The Server Monitor page
shows the last error message of whatever background loop happened to fail, the Backend Settings
page only says "API 키가 설정되어 있습니다", and a wrong base URL, a blocked port, an expired key and
a dead DNS all look the same. The feature is a one-click, step-by-step diagnostic that answers, in
Korean, "where exactly does the connection break, and what do I do about it".

**Scope (one pass):**

1. A Rust runner in `acc-backend` that executes ten ordered checks against the configured server
   with per-step and overall timeouts, cancellation, and a structured, secret-free report (§3, §4).
2. A Tauri command pair `backend_connection_test` / `backend_connection_test_cancel`, a progress
   event `backend://connection-test-step`, and ts-rs DTOs (§4.5).
3. A "서버 연결 테스트" card on the Backend Settings page (`/settings/backend`), under the existing
   "서버 접속 정보" section, with live per-step status, latency, Korean cause + hint per failure,
   cancel, and a copyable masked diagnostic log (§5).
4. Rust tests on a local mock HTTP server (no real network) and Vitest tests for the store, the
   formatter and the section (§6).

**Out of scope (do not do in this pass):** implementing `TODO(server-report)` in
`app/src/lib/missingDevicesReport.ts` (there is no server endpoint for it; the stub stays as is —
this test is the diagnostic that would precede it); any change to how the API key is stored; any
new write endpoint; persisting test results to disk; changing the §10-10 boot-gate semantics
(`acc_backend::services` module doc) — the test *reports* the gate state, it does not flip it.

**Decisions already made (do not re-litigate):**

- The test uses the **draft** base URL / bearer token currently in the Backend Settings form
  (`backendSettingsStore.baseUrl` / `.bearerToken`), passed as overrides, and the API key from the
  credential store. Testing what the operator is about to save is the point.
- Probe endpoints are the two cheapest existing reads: `GET /v1/service/stores?country_code=…`
  and `GET /v1/service/stores/{store_id}/detail`. No new endpoint is assumed to exist.
- The runner records its two GETs into the shared `AppState::backend_traffic` tap, so a passing
  test lights the rail's "Server" dot and shows up on the Server Monitor page like real traffic.
- Secrets: the report carries only `api_key_present` / `bearer_present` booleans. Masking means
  "never included", not "partially shown" — consistent with `commands/backend.rs`'s policy that the
  plaintext key never crosses IPC in either direction.

---

## 2. Where the server URL and API key come from today

| Value | Source of truth | Read by |
|---|---|---|
| Base URL (`BackendBaseUrl`) | `backend-settings.json` → `acc_core::settings::BackendSettings::base_url` (`app/src-tauri/crates/acc-core/src/settings.rs:302-347`; default `https://robot-monitor-api.innergm.com`) → `AppState::backend_settings` (`app/src-tauri/src/state.rs:58`) | `commands::backend::build_config` (`app/src-tauri/src/commands/backend.rs`, the `pub(crate) fn build_config(settings: &BackendSettings) -> BackendConfig`) which every catalog/ops/background client calls |
| Bearer token | same file, `BackendSettings::bearer_token` (persisted in clear text, as WinUI did) | `build_config`; attached by `acc_backend::http::create_request` as `Authorization: Bearer …` only when non-blank |
| API key (`X-API-Key`) | **Never in any JSON file.** Platform credential store via `acc_core::secret::KeyringApiKeyStore` (`crates/acc-core/src/secret.rs`): service `AnimatronicsControlCenter.BackendApi`, account `X-API-Key`; Windows Credential Manager through `keyring` with the `windows-native` feature, `keyring`'s in-process mock store on Linux builds | `build_config` loads it fresh on every call (`KeyringApiKeyStore::new().load().unwrap_or_default()`); `commands::backend::api_key_get_presence` / `api_key_set` are the only IPC surface and expose presence only |
| Store / PC / country | `BackendSettings::store_id`, `pc_id`, `store_country_code` (same file) | `ops.rs`, the settings page, and this test's `endpoint` step |
| Sync enabled, interval, mappings | `BackendSettings::is_sync_enabled`, `sync_interval_seconds`, `device_object_mappings` | `BackendConfig` → `BackendDashboardSyncService::is_startable`, `BackendPowerSseService::subscription_object_ids` |

URL joining: `acc_backend::http::try_create_uri(base_url, path)` (`crates/acc-backend/src/http.rs`)
normalises the base, trims slashes, and returns `BackendUri { url, absolute_path }`; the traffic
tap only ever stores `absolute_path` (no query). The test reuses this so the probe URL is byte-for-
byte what production would request.

Headers: `acc_backend::http::create_request(config, HttpMethod::Get, url)` adds `Authorization`
then `X-API-Key`, each only if the trimmed setting is non-blank. The test reuses this too.

Key-less mode: `shell/useBackendApiKeyBoot.ts` checks presence at boot; `ApiKeyPromptDialog`'s
"API 키 없이 시작" sets `localStorage["acc:apiKeyPromptSkipped"]="true"` (`shell/apiKeyPromptSkip.ts`)
and leaves `backendSettingsStore.backendTasksAllowed = false`, so `useBackendServices` never calls
`backend_tasks_set_allowed(true)` and the two background loops (SSE, dashboard sync) never start. Rust re-checks with
`acc_backend::backend_tasks_allowed(boot_gate_allowed, &config)` (`crates/acc-backend/src/services.rs`)
and `BackendServiceSupervisor::is_running()` / `running_task_count()` expose the result. The test's
`sync` step reads exactly those.

---

## 3. Diagnostic steps

Ten steps, run in this order. "Network step" = every step except `config` and `sync`. Rules that
apply to all of them:

- **Skip-forward rule.** When `config` fails, every network step is `Skip`/`Skipped`. When a
  network step fails, every *later* network step is `Skip`/`Skipped`. `sync` is local and always
  runs. `latency` and `clock` are derived from the `http` probe and are `Skip`/`Skipped` when that
  probe produced no response.
- **Overall deadline (15 s).** Each step's own timeout is clamped to the time left before the
  deadline. A step that hits the overall deadline is `Fail`/`Timeout`; the rest are
  `Skip`/`Skipped`.
- **Cancel.** The step in flight and every later step become `Skip`/`Cancelled`; `sync` still
  runs (it is instant).
- `elapsed_ms` is filled for every step that actually ran (including a failed one); `None` for
  skipped steps.
- `detail` is a short technical, non-localised, **secret-free** string (addresses, ms, HTTP status,
  path, store name). It is shown in monospace under the row and goes into the copyable log as-is.

| # | `StepId` | What it does | Pass | Warn | Fail (code) | Skip (code) |
|---|---|---|---|---|---|---|
| 1 | `Config` | Trim the base URL; `url::Url::parse`; require scheme `http`/`https` and a host; take `port_or_known_default()`. Build the probe URL with `try_create_uri(base, "/v1/service/stores?country_code={cc}")` where `cc` = `store_country_code` if non-blank else `"KR"`. Build the `reqwest::Client` (connect timeout, request timeout, `redirect::Policy::none()`). | valid https URL; detail `"https host:443"` | `http` scheme → `InsecureScheme` | parse / scheme / host failure → `InvalidUrl` (detail: `Url` error text, e.g. `relative URL without a base`); client build failure → `ClientBuildFailed` | — |
| 2 | `Dns` | `tokio::net::lookup_host((host, port))` under 3 s. IP-literal hosts pass trivially. | ≥ 1 address; detail: up to 3 addresses joined by `, ` | — | resolver error or empty list → `DnsFailed` (detail: io error text, or `"timed out"`) | `Skipped` |
| 3 | `Tcp` | `tokio::net::TcpStream::connect(first_addr)` under 3 s; drop the stream. `elapsed_ms` is the connect RTT. | connected; detail `"203.0.113.4:443 (12 ms)"` | — | `io::ErrorKind::ConnectionRefused` → `TcpRefused`; timeout → `TcpTimeout`; anything else → `TcpFailed` | `Skipped` |
| 4 | `Tls` | **Derived from step 5**, no separate handshake (reqwest/rustls owns the TLS stack; a second handshake would need a new `tokio-rustls` dependency for no gain). | `https` and step 5 received any HTTP response | — | step 5's error chain is TLS-ish (§4.3) → `TlsFailed` (detail: the rustls message, e.g. `invalid peer certificate: UnknownIssuer`) | `http` scheme → `NotApplicable`; step 5 failed for a non-TLS reason (e.g. read timeout) → `Skipped` with detail `"undetermined"` |
| 5 | `Http` | `GET` the probe URL with the production headers (`create_request`), 5 s request timeout, redirects disabled. Record request/response/error into the traffic tap under path `/v1/service/stores`. Keep the status, the `Date` and `Location` headers, the elapsed time and the body (for nothing but the 2xx parse sanity, not stored). | status 2xx, 401 or 403 (the server speaks our API, auth is step 7's job); detail `"HTTP 200 (85 ms)"` | 3xx → `Redirected` (detail: `Location` value) | 404 → `EndpointNotFound`; 5xx → `ServerError`; other status → `UnexpectedStatus`; `reqwest::Error::is_timeout()` → `HttpTimeout`; TLS-ish chain → (reported on step 4, this step is `Fail`/`TlsFailed` too); other transport error → `HttpFailed` (detail: the error chain text with the URL dropped, §4.3) | `Skipped` |
| 6 | `Latency` | The `http` probe's round trip, plus the TCP RTT for context. No extra request. | `< 1000 ms`; detail `"tcp 12 ms · http 85 ms"` | `≥ 1000 ms` → `SlowLatency` | — (never fails) | `Skipped` when step 5 got no response |
| 7 | `Auth` | Interpret the probe's status. | 2xx; detail `"HTTP 200"` | — | 401 → `AuthRejected`; 403 → `AuthForbidden` | no API key **and** no bearer token → `NoApiKey` (step still shows the hint); step 5 not `Pass` → `Skipped` |
| 8 | `Endpoint` | If `store_id` is blank → skip. Else `GET /v1/service/stores/{escape_data_string(store_id)}/detail` (5 s, same headers, recorded into the tap under its path), parse as `acc_backend::dto::BackendStoreDetailResponse`. | 2xx + parsed; detail `"store {store_name} · {n} PCs"` | `pc_id` configured and not in `detail.pcs` → `PcNotFound` (detail: `"pc {pc_id} not in [{ids}]"`) | 404 → `StoreNotFound`; 401/403 → `AuthRejected`/`AuthForbidden`; 5xx → `ServerError`; 2xx with empty/unparseable body → `InvalidResponse`; transport → `HttpTimeout`/`HttpFailed` | `StoreNotConfigured` when `store_id` blank; `Skipped` when step 7 is not `Pass` |
| 9 | `Clock` | Parse the probe response's `Date` header with `chrono::DateTime::parse_from_rfc2822` (IMF-fixdate with `GMT` parses); skew = server − `Utc::now()` taken at response receipt, in whole seconds. HTTP `Date` has 1 s resolution. | `abs(skew) ≤ 5`; detail `"skew +1 s"` | `abs(skew) > 5` → `ClockSkew` (detail `"skew +42 s"`; the i18n cause interpolates `seconds`) | — (never fails; nothing in this app signs requests) | no/unparseable header → `NoDateHeader`; step 5 got no response → `Skipped` |
| 10 | `Sync` | Local only. Inputs: `config.is_backend_sync_enabled`, `api_key_present`, `supervisor.is_running()`, `running_task_count()`, `device_object_mappings.len()`, `effective_sync_interval_seconds()`. | sync on, key present, supervisor running with 2 tasks, ≥ 1 mapping; detail `"2 tasks · 4 mappings · every 5 s"` | key present + sync on but supervisor not running → `ServicesNotRunning`; running but 0 mappings → `NoMappings` | — | sync off → `SyncDisabled`; no key → `NoApiKey` |

**Overall** (`Overall`): `Cancelled` if any step has code `Cancelled`; else `Fail` if any step is
`Fail`; else `Warn` if any step is `Warn`; else `Pass`.

**Why these endpoints.** `GET /stores?country_code=` is the lightest authenticated read the API
has (`crates/acc-backend/src/catalog.rs::get_store_list`), has no path parameter to get wrong, and
is what the settings page's country selector already calls. `GET /stores/{id}/detail` verifies the
*operator's* configuration (store, PC) rather than just the server. Both are idempotent GETs.
`PUT …/pcs/{pc_id}` would be a "real" heartbeat but writes — not acceptable for a test button.

---

## 4. Rust design

### 4.1 `acc-backend` — new module `connection_test.rs`

File: `app/src-tauri/crates/acc-backend/src/connection_test.rs`. Add `pub mod connection_test;` to
`lib.rs` (alphabetical, after `compare`). Cargo change in
`app/src-tauri/crates/acc-backend/Cargo.toml`:

```toml
tokio = { version = "1", features = ["rt", "sync", "time", "net"] }          # + "net": lookup_host, TcpStream

[dev-dependencies]
tokio = { version = "1", features = ["macros", "rt-multi-thread", "sync", "time", "net", "io-util"] }  # + net, io-util for the mock server
```

No new crates: `reqwest`, `url`, `chrono`, `tokio-util`, `serde_json` are already dependencies.

Types (all `#[derive(Debug, Clone, PartialEq, Eq)]`; `StepId`/`StepStatus`/`Code`/`Overall` also
`Copy`):

```rust
pub enum StepId { Config, Dns, Tcp, Tls, Http, Latency, Auth, Endpoint, Clock, Sync }
pub enum StepStatus { Pass, Warn, Fail, Skip }
pub enum Overall { Pass, Warn, Fail, Cancelled }

/// One reason per outcome. Each variant has a `BackendTest_Code_<Variant>` i18n key (§5.5).
pub enum ConnectionTestCode {
    // config
    InvalidUrl, InsecureScheme, ClientBuildFailed,
    // network
    DnsFailed, TcpRefused, TcpTimeout, TcpFailed, TlsFailed, HttpTimeout, HttpFailed,
    // http status
    Redirected, AuthRejected, AuthForbidden, EndpointNotFound, ServerError, UnexpectedStatus,
    InvalidResponse, StoreNotFound, PcNotFound,
    // derived
    SlowLatency, ClockSkew, NoDateHeader,
    // local
    NoApiKey, StoreNotConfigured, SyncDisabled, ServicesNotRunning, NoMappings,
    // control flow
    NotApplicable, Timeout, Cancelled, Skipped,
}

pub struct StepResult {
    pub id: StepId,
    pub status: StepStatus,
    pub elapsed_ms: Option<u64>,
    pub code: Option<ConnectionTestCode>,
    pub detail: Option<String>,
}

pub struct ConnectionTestReport {
    pub started_at: chrono::DateTime<chrono::Utc>,
    pub total_ms: u64,
    pub overall: Overall,
    /// The trimmed base URL as entered (not secret).
    pub target_url: String,
    pub scheme: String,
    pub host: String,
    pub port: u16,
    pub probe_path: String,          // "/v1/service/stores"
    pub api_key_present: bool,
    pub bearer_present: bool,
    pub steps: Vec<StepResult>,      // always exactly 10, in StepId order
}

pub struct ConnectionTestTimeouts { pub dns: Duration, pub tcp: Duration, pub http: Duration, pub overall: Duration }
impl Default for ConnectionTestTimeouts { /* 3 s, 3 s, 5 s, 15 s */ }

/// What the app crate knows about the background services; the crate never reads `AppState`.
pub struct LocalSyncState { pub services_running: bool, pub running_task_count: usize }

pub struct ConnectionTestInput<'a> {
    pub config: &'a BackendConfig,       // base_url/bearer/api_key/mappings/sync flag/interval
    pub country_code: &'a str,           // store_country_code, may be blank → "KR"
    pub store_id: &'a str,
    pub pc_id: &'a str,
    pub sync: LocalSyncState,
    pub timeouts: ConnectionTestTimeouts,
    pub traffic_tap: Option<Arc<dyn TrafficTap>>,
}

pub async fn run_connection_test(
    input: ConnectionTestInput<'_>,
    cancel: CancellationToken,                 // re-export from `services`
    on_step: &mut dyn FnMut(&StepResult),      // called once per finished step, in order
) -> ConnectionTestReport
```

Pure helpers, each `pub` so they are unit-testable without sockets:

```rust
pub struct Target { pub url: url::Url, pub scheme: String, pub host: String, pub port: u16, pub insecure: bool }
pub fn parse_target(base_url: &str) -> Result<Target, (ConnectionTestCode, String /*detail*/)>;
pub fn probe_country_code(store_country_code: &str) -> &str;          // blank → "KR"
pub fn classify_status(status: u16) -> (StepStatus, Option<ConnectionTestCode>);   // the `http` step table
pub fn classify_auth(status: u16) -> (StepStatus, Option<ConnectionTestCode>);     // the `auth` step table
pub fn classify_transport_error(err: reqwest::Error) -> (ConnectionTestCode, String); // §4.3 (by value: `without_url` consumes)
pub fn is_tls_error_text(chain_text: &str) -> bool;
pub fn clock_skew_seconds(date_header: &str, now: DateTime<Utc>) -> Option<i64>;
pub fn latency_step(tcp_ms: u64, http_ms: u64) -> StepResult;
pub fn sync_step(config: &BackendConfig, sync: &LocalSyncState) -> StepResult;
pub fn overall_of(steps: &[StepResult]) -> Overall;
```

Runner shape (keep it this flat; no trait, no builder):

```rust
struct Runner<'a> { deadline: Instant, cancel: CancellationToken, steps: Vec<StepResult>, on_step: &'a mut dyn FnMut(&StepResult) }

enum Bounded<T> { Done(T), TimedOut, Cancelled, DeadlineExceeded }

impl Runner<'_> {
    fn push(&mut self, step: StepResult) { (self.on_step)(&step); self.steps.push(step); }
    fn remaining(&self) -> Duration { self.deadline.saturating_duration_since(Instant::now()) }
    async fn bounded<F: Future>(&self, step_timeout: Duration, fut: F) -> Bounded<F::Output> {
        let budget = step_timeout.min(self.remaining());
        if budget.is_zero() { return Bounded::DeadlineExceeded; }
        match self.cancel.run_until_cancelled(tokio::time::timeout(budget, fut)).await {
            None => Bounded::Cancelled,
            Some(Err(_)) if self.remaining().is_zero() => Bounded::DeadlineExceeded,
            Some(Err(_)) => Bounded::TimedOut,
            Some(Ok(value)) => Bounded::Done(value),
        }
    }
    fn skip_rest(&mut self, from: StepId, code: ConnectionTestCode) { /* push Skip/code for every network StepId after `from` not yet pushed */ }
}
```

`run_connection_test` body, in order: `config` (sync, no await) → `dns` → `tcp` → `http` probe (one
`bounded(timeouts.http, client.get(url).headers(..).send())`, then `bounded(remaining, resp.text())`
for the body) → push `tls`, `http`, `latency`, `auth`, `clock` from the probe outcome →
`endpoint` (second bounded GET, only when `auth` is `Pass` and `store_id` non-blank) → `sync` →
assemble the report. `Bounded::TimedOut` maps to the step's timeout code (`DnsFailed` with detail
`"timed out"`, `TcpTimeout`, `HttpTimeout`); `DeadlineExceeded` → `Fail`/`Timeout`; `Cancelled` →
`Skip`/`Cancelled` then `skip_rest(.., Cancelled)`.

`CancellationToken::run_until_cancelled` exists in the locked `tokio-util 0.7.19`; it avoids
`tokio::select!` so the non-dev `tokio` feature set does not need `macros`.

reqwest client: `reqwest::Client::builder().connect_timeout(timeouts.tcp).timeout(timeouts.http)
.redirect(reqwest::redirect::Policy::none()).build()`; the request is built from the
`HttpRequest` that `create_request` returns (`for (name, value) in request.headers { builder =
builder.header(name, value) }`), exactly as `ReqwestTransport::build` does — do not add a header
the production transport would not send.

Traffic tap: before the probe `tap.record_request(HttpMethod::Get, &uri.absolute_path, Utc::now())`;
after, `record_response(method, path, status, elapsed, if 2xx {"OK"} else {body}, now)` or
`record_error(method, path, Duration::ZERO, &detail, now)` — the same three calls
`BackendHttpClient::exchange` makes, so the Server Monitor shows the test as ordinary traffic.

### 4.2 Timeouts and cancellation

| Budget | Value | Where |
|---|---|---|
| DNS | 3 s | `ConnectionTestTimeouts::dns` |
| TCP connect | 3 s | `::tcp`, also `ClientBuilder::connect_timeout` |
| Each HTTP request (probe, endpoint) | 5 s | `::http`, also `ClientBuilder::timeout` |
| Whole run | 15 s | `::overall` → `Runner::deadline` |

Worst case with everything timing out: 3 + 3 + 5 = 11 s before the deadline clamps the rest.
Cancellation is cooperative at every `bounded` await; the frontend's 취소 calls
`backend_connection_test_cancel`, which cancels the token stored in `AppState` (§4.5). Only one run
at a time: a second `backend_connection_test` while a token is live returns
`Err("Connection test already running.")` — the UI disables the button while running anyway.

### 4.3 Error classification (`classify_transport_error` / `is_tls_error_text`)

```rust
/// `reqwest::Error::without_url(self)` takes the error by value and `reqwest::Error` is not
/// `Clone`, so the classifier consumes the error. The probe code calls it exactly once, on the
/// `Err` it got from `send()`/`text()`, and keeps only the returned code + detail string.
fn error_chain_text(err: reqwest::Error) -> String {
    // Dropping the URL keeps `?country_code=` out of the text; headers are never part of a reqwest error.
    let stripped = err.without_url();
    let mut text = stripped.to_string();
    let mut source = std::error::Error::source(&stripped);
    while let Some(inner) = source { text.push_str(" / "); text.push_str(&inner.to_string()); source = inner.source(); }
    text
}
const TLS_MARKERS: &[&str] = &["tls", "certificate", "handshake", "corrupt message", "invalid message", "unknownissuer", "notvalidforname", "alert"];
pub fn is_tls_error_text(chain_text: &str) -> bool { let t = chain_text.to_ascii_lowercase(); TLS_MARKERS.iter().any(|m| t.contains(m)) }
/// Returns the code and the secret-free detail to store on the step.
pub fn classify_transport_error(err: reqwest::Error) -> (ConnectionTestCode, String) {
    let timed_out = err.is_timeout();
    let text = error_chain_text(err);
    let code = if timed_out { HttpTimeout } else if is_tls_error_text(&text) { TlsFailed } else { HttpFailed };
    (code, text)
}
```

`is_tls_error_text` is the unit-testable half (feed it `"error trying to connect: invalid peer
certificate: UnknownIssuer"` and `"connection reset by peer"`); the mock-server tests in §6.1 cover
the real `reqwest::Error` paths. The `report_never_contains_credentials` test pins that no detail
contains `country_code=`.

### 4.4 No-secret guarantee

- `ConnectionTestReport` has no field that can hold a header value; `detail` strings are built only
  from: `Url` parts (scheme/host/port/path), `SocketAddr`s, ms, HTTP status, `Location`/`Date`
  header values, `store_name`/`pc_id`s from the parsed detail, `io::Error`/rustls messages.
- Response bodies are read (for the tap's "non-2xx message" parity) but never put in `detail`; a
  401 body might echo request headers on some servers.
- The runner has no logging. The command logs one `tracing::info!(overall = ?, total_ms)` line.
- Test `report_never_contains_credentials` (§6.1) serialises the DTO-equivalent (`format!("{:?}")`
  of the report) and asserts the configured fake key and bearer are absent.

### 4.5 App crate — command, DTOs, event, state

**New file** `app/src-tauri/src/commands/connection_test.rs`; add `pub mod connection_test;` to
`commands/mod.rs`; register both commands in `lib.rs`'s `generate_handler!` (keep the list
alphabetical: after `commands::backend::backend_update_store` insert
`commands::connection_test::backend_connection_test, commands::connection_test::backend_connection_test_cancel,`).

**Event**: `app/src-tauri/src/events.rs` add
`pub const BACKEND_CONNECTION_TEST_STEP: &str = "backend://connection-test-step";` with a doc
comment "Emitted once per finished step by `backend_connection_test`; payload
`BackendConnectionTestStepDto`." Mirror in `app/src/ipc/events.ts`:
`export const BACKEND_CONNECTION_TEST_STEP_EVENT = "backend://connection-test-step";`.

**State**: `app/src-tauri/src/state.rs` add to `AppState`
```rust
/// The cancellation token of the one `backend_connection_test` run that may be in flight
/// (`docs/server-connection-test-plan.md` §4.2). `None` or a cancelled token means idle.
pub connection_test_cancel: Mutex<Option<acc_backend::services::CancellationToken>>,
```
initialised `Mutex::new(None)` in `AppState::new`.

**DTOs** (ts-rs, same conventions as `commands/backend.rs`: `#[serde(rename_all = "camelCase")]` on
structs, PascalCase string unions for enums like `BackendTrafficPhaseDto`, each with its own
`export_to`):

| Rust type | Generated file | Shape |
|---|---|---|
| `BackendConnectionTestOverridesDto { base_url: Option<String>, bearer_token: Option<String> }` (`Deserialize`) | `src/ipc/BackendConnectionTestOverridesDto.ts` | `Some("")` is honoured as an empty URL (→ `InvalidUrl`), `None` keeps the saved value |
| `BackendConnectionTestStepIdDto` enum `Config \| Dns \| Tcp \| Tls \| Http \| Latency \| Auth \| Endpoint \| Clock \| Sync` | `src/ipc/BackendConnectionTestStepIdDto.ts` | |
| `BackendConnectionTestStatusDto` enum `Pass \| Warn \| Fail \| Skip` | `src/ipc/BackendConnectionTestStatusDto.ts` | |
| `BackendConnectionTestCodeDto` enum — the 30 variants of §4.1 verbatim | `src/ipc/BackendConnectionTestCodeDto.ts` | |
| `BackendConnectionTestOverallDto` enum `Pass \| Warn \| Fail \| Cancelled` | `src/ipc/BackendConnectionTestOverallDto.ts` | |
| `BackendConnectionTestStepDto { id, status, elapsed_ms: Option<f64>, code: Option<…CodeDto>, detail: Option<String> }` | `src/ipc/BackendConnectionTestStepDto.ts` | also the event payload |
| `BackendConnectionTestReportDto { started_at_ms: f64, total_ms: f64, overall, target_url, scheme, host, port: u16, probe_path, api_key_present: bool, bearer_present: bool, steps: Vec<…StepDto> }` | `src/ipc/BackendConnectionTestReportDto.ts` | |

`impl From<acc_backend::connection_test::{StepId, StepStatus, ConnectionTestCode, Overall, StepResult, ConnectionTestReport}>` for each DTO — plain `match`es (the code one is 30 one-line arms; write
them out, no macro).

**Commands**:

```rust
/// Runs the ten-step server diagnostic of `docs/server-connection-test-plan.md` §3 against the
/// saved backend settings, with `overrides` (the Backend Settings form's unsaved draft) applied on
/// top. The API key always comes from the credential store and never from the caller.
#[tauri::command]
pub async fn backend_connection_test(
    app: AppHandle,
    state: State<'_, AppState>,
    overrides: Option<BackendConnectionTestOverridesDto>,
) -> Result<BackendConnectionTestReportDto, String> {
    // 1. settings snapshot (lock released before any await) + key from keyring via build_config
    let (mut config, country_code, store_id, pc_id) = { let s = state.backend_settings.lock()…; (build_config(&s), s.store_country_code.clone(), s.store_id.clone(), s.pc_id.clone()) };
    if let Some(o) = overrides { if let Some(u) = o.base_url { config.base_url = u; } if let Some(b) = o.bearer_token { config.bearer_token = b; } }
    // 2. supervisor state
    let sync = { let sup = state.backend_services.lock()…; LocalSyncState { services_running: sup.is_running(), running_task_count: sup.running_task_count() } };
    // 3. single-flight token
    let cancel = { let mut slot = state.connection_test_cancel.lock()…; if matches!(&*slot, Some(t) if !t.is_cancelled()) { return Err("Connection test already running.".into()); } let t = CancellationToken::new(); *slot = Some(t.clone()); t };
    // 4. run, emitting each step
    let mut emit = |step: &StepResult| { let _ = app.emit(BACKEND_CONNECTION_TEST_STEP, BackendConnectionTestStepDto::from(step.clone())); };
    let report = run_connection_test(ConnectionTestInput { config: &config, country_code: &country_code, store_id: &store_id, pc_id: &pc_id, sync, timeouts: ConnectionTestTimeouts::default(), traffic_tap: traffic_tap(&state) }, cancel, &mut emit).await;
    // 5. release the slot, log one line, return
    *state.connection_test_cancel.lock()… = None;
    tracing::info!(overall = ?report.overall, total_ms = report.total_ms, "backend connection test finished");
    Ok(BackendConnectionTestReportDto::from(report))
}

/// Cancels the run in flight; `false` (not an error) when nothing is running — same contract as
/// `device_cancel_motion_transfer`.
#[tauri::command]
pub fn backend_connection_test_cancel(state: State<AppState>) -> bool
```

`build_config` and `traffic_tap` are already `pub(crate)` in `commands/backend.rs`; import them.
Emitting from inside the closure needs `use tauri::Emitter;` (as `commands/ops.rs` does).

**TypeScript generation**: ts-rs writes the seven files when the app crate's tests run:
`cd app/src-tauri && cargo test -p animatronics-control-center export_bindings`. Then `git status`
— keep the seven new `src/ipc/BackendConnectionTest*.ts` files and revert any *unrelated* DTO file
the run rewrote (`git checkout -- app/src/ipc/<file>.ts`); this repo's ts-rs run is known to touch
about ten unrelated DTOs with no semantic change.

---

## 5. UI

### 5.1 Where it lives

- **Primary**: Backend Settings page, left column, directly under `ConnectionSection` —
  `app/src/routes/backend-settings/index.tsx` renders `<ConnectionTestSection />` after
  `<ConnectionSection />`. Always visible (not only in "서버 접속 정보 수정" mode), so an operator
  who never edits can still test. It tests the form's current `baseUrl` / `bearerToken` (draft)
  and the stored key.
- Not in this pass: a rail-indicator entry point and the onboarding prompt are §7 extras.

### 5.2 Files

| File | Role |
|---|---|
| `app/src/ipc/backend.ts` (modify) | `backendConnectionTest(overrides: BackendConnectionTestOverridesDto \| null)` → `invokeWithToast<BackendConnectionTestReportDto>("backend_connection_test", { overrides })`; `backendConnectionTestCancel()` → bare `invoke<boolean>("backend_connection_test_cancel")` (cancel must never toast). |
| `app/src/ipc/events.ts` (modify) | the event constant (§4.5) |
| `app/src/ipc/BackendConnectionTest*.ts` (generated, 7 files) | DTO types |
| `app/src/stores/connectionTestStore.ts` (new) | Zustand store, below |
| `app/src/routes/backend-settings/useConnectionTestEvents.ts` (new) | `listen<BackendConnectionTestStepDto>(BACKEND_CONNECTION_TEST_STEP_EVENT, e => useConnectionTestStore.getState().applyStep(e.payload)).catch(() => undefined)` in a `useEffect`, unlisten on unmount — same shape as `shell/useTrafficEvents.ts`. Listeners live in hooks in this repo, not in stores. |
| `app/src/routes/backend-settings/connectionTestFormat.ts` (new) | `CONNECTION_TEST_STEP_ORDER`, key helpers, `formatConnectionTestLog` (§5.4) |
| `app/src/routes/backend-settings/ConnectionTestSection.tsx` (new) | the card + exported `ConnectionTestSteps` list component (reused by §7 extras) |
| `app/src/routes/backend-settings/index.tsx` (modify) | mount the section |
| `app/src/i18n/ko.json`, `en.json` (modify) | §5.5 keys |

**Store** (`connectionTestStore.ts`):

```ts
export interface ConnectionTestState {
  running: boolean;
  /** Live rows while running (from the event), replaced by `report.steps` when the command returns. */
  steps: BackendConnectionTestStepDto[];
  report: BackendConnectionTestReportDto | null;
  /** The command's `Err` (already toasted by `ipc/invoke.ts`), kept for inline display. */
  errorMessage: string | null;
  run: (overrides: BackendConnectionTestOverridesDto | null) => Promise<void>;
  applyStep: (step: BackendConnectionTestStepDto) => void;   // ignored unless `running`; replaces a row with the same `id`
  cancel: () => Promise<void>;                               // backendConnectionTestCancel().catch(() => undefined)
  reset: () => void;
}
export const connectionTestInitialState = { running: false, steps: [], report: null, errorMessage: null };
```

`run`: `set({ running: true, steps: [], report: null, errorMessage: null })` → `await
backendConnectionTest(overrides)` → `set({ report, steps: report.steps })`; on reject
`set({ errorMessage })`; `finally set({ running: false })`. No listener here.

**Section** (`ConnectionTestSection.tsx`), top to bottom:

1. `<h2>` `BackendTest_Header.Text`, muted `BackendTest_Desc.Text`.
2. When `!apiKeyPresent` (from `backendSettingsStore`): an info line `BackendTest_NoApiKey_Notice`.
3. Button row: primary `BackendTest_Run_Button` (label `BackendTest_Running_Button` + `disabled`
   while running; `onClick` → `run({ baseUrl, bearerToken })` with the two draft values from
   `backendSettingsStore`); outline `BackendTest_Cancel_Button` only while running; outline
   `BackendTest_CopyLog_Button` only when `report` exists (→ `writeText(formatConnectionTestLog(report, t))`
   then toast `BackendTest_LogCopied`, same as `ScanDialog.handleCopyLog`).
4. `<Progress indeterminate />` while running.
5. `<ConnectionTestSteps steps={steps} running={running} />`: one row per id in
   `CONNECTION_TEST_STEP_ORDER` (always ten rows; a row with no result yet shows
   `BackendTest_Status_Pending` while running, nothing before the first run). Row layout:
   status badge · step label (`BackendTest_Step_<Id>`) · `{{ms}} ms` right-aligned when
   `elapsedMs !== null` · `detail` in `font-mono text-xs` muted underneath · for any row with a
   `code`: cause `t("BackendTest_Code_"+code, { seconds })` and, if non-empty,
   hint `t("BackendTest_Hint_"+code, { defaultValue: "" })` prefixed by `BackendTest_Hint_Label`.
   Badge colours: Pass `text-[var(--conn-success-fg)]`, Warn `text-[var(--conn-caution-fg)]`,
   Fail `text-[var(--conn-critical)]`, Skip/Pending `text-[hsl(var(--muted-foreground))]`.
   `data-testid="connection-test-row-{id}"` and `data-status` on each row for tests.
6. Summary line when `report` exists: `BackendTest_Overall_<Overall>` with `{ totalMs }`, coloured
   like the badge; `BackendTest_Target` with the `targetUrl`; `BackendTest_Credentials` with
   `apiKey`/`bearer` = `BackendTest_Credential_Set` / `_Unset`.
7. `errorMessage` (if any) in `text-[var(--conn-critical)]`.

The `seconds` interpolation for `ClockSkew` comes from parsing the detail (`/skew ([+-]\d+) s/`)
in `connectionTestFormat.ts` (`skewSecondsFromDetail(detail)`), so Rust stays i18n-free.

### 5.3 Behaviour matrix

| Situation | What the user sees |
|---|---|
| No API key ("API 키 없이 시작" or key cleared) | Notice line; button enabled; steps 1–6 run; `Auth` row = 건너뜀 "API 키가 설정되어 있지 않습니다" + hint "서버 접속 정보 수정 → X-API-Key에서 키를 설정하세요"; `Endpoint` 건너뜀; `Sync` 건너뜀 (`NoApiKey`); overall 주의 "연결됨, 확인 필요". So the operator still learns the server is reachable. |
| Key present but boot gate closed (key added after launch) | Everything up to `Endpoint` passes; `Sync` = 주의 `ServicesNotRunning` with the restart hint. |
| Offline / no DNS | `Dns` 실패 "호스트 이름을 IP 주소로 변환할 수 없습니다" + hint; `Tcp`…`Clock` 건너뜀 "이전 단계가 실패해 건너뜀"; `Sync` still reported; overall 실패. Total ≈ 3 s (the DNS timeout), not 15. |
| Wrong port / server down | `Tcp` 실패 `TcpRefused` or `TcpTimeout`; rest skipped. |
| `http://` URL | `Config` 주의 `InsecureScheme`; `Tls` 건너뜀 "해당 없음"; the rest runs. |
| Base URL pointing at a web page / proxy | `Http` 실패 `EndpointNotFound` or `UnexpectedStatus`, or `Endpoint` 실패 `InvalidResponse`, each with the "Base URL" hint. |
| Server hangs | `Http` 실패 `HttpTimeout` after 5 s; `Tls` 건너뜀 "undetermined". |
| Whole run past 15 s | The running row becomes 실패 `Timeout`; later rows 건너뜀. |
| 취소 pressed | Rows after the current one become 건너뜀 "사용자가 취소했습니다"; summary "테스트가 취소되었습니다"; button re-enabled. |
| Second click while running | Impossible from the UI (disabled); a programmatic double call gets the toast "Connection test already running." |
| Outside Tauri (Vitest / web preview) | `listen` rejects and is swallowed; `backendConnectionTest` rejects → toast + inline `errorMessage`; nothing hangs. |

### 5.4 Copyable diagnostic log (`formatConnectionTestLog(report, t)`)

Plain text, `\n`-joined, no trailing newline, built entirely from the report plus i18n — Rust never
formats text for the clipboard. Example (ko):

```
서버 연결 테스트 로그 — 2026-10-09 14:03:21
대상: https://robot-monitor-api.innergm.com (https robot-monitor-api.innergm.com:443)
X-API-Key: 설정됨 (마스킹) · Bearer: 없음
[통과] URL 확인 — 0 ms — https robot-monitor-api.innergm.com:443
[통과] DNS 조회 — 12 ms — 203.0.113.4, 203.0.113.5
[통과] TCP 연결 — 31 ms — 203.0.113.4:443 (31 ms)
[통과] TLS 핸드셰이크 — 85 ms
[통과] HTTP 응답 — 85 ms — HTTP 401 (85 ms)
[통과] 응답 지연 — 85 ms — tcp 31 ms · http 85 ms
[실패] API 키 인증 — 85 ms — HTTP 401
       원인: API 키가 거부되었습니다 (HTTP 401)
       조치: X-API-Key를 다시 설정하세요. 키가 만료되었거나 다른 서버의 키일 수 있습니다
[건너뜀] 스토어 조회 — 이전 단계가 실패해 건너뜀
[통과] 서버 시각 차이 — skew +1 s
[건너뜀] 동기화 상태 — API 키가 설정되어 있지 않습니다
결과: 서버 연결 실패 (214 ms)
```

Line grammar: `[{status}] {label}` + ` — {ms} ms` if `elapsedMs !== null` + ` — {detail}` if
present; then an indented `원인:` (`BackendTest_Cause_Label`) line when `code` is set and an
indented `조치:` line when the hint key resolves to a non-empty string. The timestamp uses
`dateTimeText(report.startedAtMs)` from `lib/backendTraffic.ts`.

### 5.5 i18n keys (add to both `ko.json` and `en.json`; `i18n.test.tsx` enforces parity)

UI chrome:

| Key | ko | en |
|---|---|---|
| `BackendTest_Header.Text` | 서버 연결 테스트 | Server connection test |
| `BackendTest_Desc.Text` | 현재 입력된 서버 접속 정보로 서버 연결을 단계별로 확인합니다. 읽기 전용 요청만 보냅니다. | Checks the server connection step by step using the connection info entered above. Only read-only requests are sent. |
| `BackendTest_Run_Button` | 연결 테스트 | Test connection |
| `BackendTest_Running_Button` | 테스트 중… | Testing… |
| `BackendTest_Cancel_Button` | 취소 | Cancel |
| `BackendTest_CopyLog_Button` | 진단 로그 복사 | Copy diagnostic log |
| `BackendTest_LogCopied` | 진단 로그를 복사했습니다 | Diagnostic log copied |
| `BackendTest_LogTitle` | 서버 연결 테스트 로그 | Server connection test log |
| `BackendTest_Target` | 대상: {{url}} | Target: {{url}} |
| `BackendTest_Credentials` | X-API-Key: {{apiKey}} · Bearer: {{bearer}} | X-API-Key: {{apiKey}} · Bearer: {{bearer}} |
| `BackendTest_Credential_Set` | 설정됨 (마스킹) | set (masked) |
| `BackendTest_Credential_Unset` | 없음 | not set |
| `BackendTest_NoApiKey_Notice` | API 키가 없어 인증 단계는 건너뜁니다. 서버 도달 여부만 확인합니다. | No API key is set, so the authentication step is skipped. Only reachability is checked. |
| `BackendTest_Status_Pass` | 통과 | Pass |
| `BackendTest_Status_Warn` | 주의 | Warning |
| `BackendTest_Status_Fail` | 실패 | Fail |
| `BackendTest_Status_Skip` | 건너뜀 | Skipped |
| `BackendTest_Status_Pending` | 대기 | Pending |
| `BackendTest_Elapsed` | {{ms}} ms | {{ms}} ms |
| `BackendTest_Result_Label` | 결과 | Result |
| `BackendTest_Cause_Label` | 원인 | Cause |
| `BackendTest_Hint_Label` | 조치 | What to do |
| `BackendTest_Overall_Pass` | 서버 연결 정상 ({{totalMs}} ms) | Server connection OK ({{totalMs}} ms) |
| `BackendTest_Overall_Warn` | 연결됨, 확인 필요 ({{totalMs}} ms) | Connected with warnings ({{totalMs}} ms) |
| `BackendTest_Overall_Fail` | 서버 연결 실패 ({{totalMs}} ms) | Server connection failed ({{totalMs}} ms) |
| `BackendTest_Overall_Cancelled` | 테스트가 취소되었습니다 | Test cancelled |

Step labels:

| Key | ko | en |
|---|---|---|
| `BackendTest_Step_Config` | URL 확인 | URL check |
| `BackendTest_Step_Dns` | DNS 조회 | DNS lookup |
| `BackendTest_Step_Tcp` | TCP 연결 | TCP connect |
| `BackendTest_Step_Tls` | TLS 핸드셰이크 | TLS handshake |
| `BackendTest_Step_Http` | HTTP 응답 | HTTP response |
| `BackendTest_Step_Latency` | 응답 지연 | Latency |
| `BackendTest_Step_Auth` | API 키 인증 | API key authentication |
| `BackendTest_Step_Endpoint` | 스토어 조회 | Store lookup |
| `BackendTest_Step_Clock` | 서버 시각 차이 | Clock skew |
| `BackendTest_Step_Sync` | 동기화 상태 | Sync status |

Causes (`BackendTest_Code_<Code>`, one per variant) and hints (`BackendTest_Hint_<Code>`, only
where a user action exists — the four control-flow/informational codes have no hint key):

| Code | ko cause | en cause | ko hint | en hint |
|---|---|---|---|---|
| `InvalidUrl` | Base URL 형식이 올바르지 않습니다 | The base URL is not a valid absolute URL | https://로 시작하는 전체 주소를 입력하세요 (예: https://robot-monitor-api.innergm.com) | Enter a full address starting with https:// (e.g. https://robot-monitor-api.innergm.com) |
| `InsecureScheme` | 암호화되지 않은 http:// 주소입니다 | The address uses unencrypted http:// | 운영 서버는 https://를 사용해야 합니다 | Production servers should use https:// |
| `ClientBuildFailed` | HTTP 클라이언트를 만들 수 없습니다 | The HTTP client could not be created | 앱을 다시 시작한 뒤 다시 시도하세요 | Restart the app and try again |
| `DnsFailed` | 호스트 이름을 IP 주소로 변환할 수 없습니다 | The host name could not be resolved | 인터넷 연결과 Base URL의 호스트 철자를 확인하세요. 사내망이라면 DNS/VPN 설정을 확인하세요 | Check the internet connection and the host spelling in the base URL. On a corporate network, check DNS/VPN settings |
| `TcpRefused` | 서버가 연결을 거부했습니다 (포트 닫힘) | The server refused the connection (port closed) | 포트 번호와 서버 가동 여부를 확인하세요 | Check the port number and whether the server is running |
| `TcpTimeout` | 서버에 연결하는 동안 시간이 초과되었습니다 | Timed out while connecting to the server | 방화벽이나 네트워크 경로가 연결을 막고 있을 수 있습니다. 네트워크 관리자에게 문의하세요 | A firewall or network route may be blocking the connection. Contact the network administrator |
| `TcpFailed` | 서버에 TCP 연결을 열 수 없습니다 | A TCP connection to the server could not be opened | 네트워크 연결 상태를 확인하고 다시 시도하세요 | Check the network connection and try again |
| `TlsFailed` | TLS 보안 연결을 맺지 못했습니다 (인증서 또는 프로토콜 오류) | The TLS handshake failed (certificate or protocol error) | 서버 인증서가 만료되었거나 호스트 이름과 다를 수 있습니다. 프록시가 TLS를 가로채는지도 확인하세요 | The server certificate may be expired or not match the host name. Also check whether a proxy intercepts TLS |
| `HttpTimeout` | 서버가 제한 시간 안에 응답하지 않았습니다 | The server did not respond within the time limit | 서버 부하 또는 네트워크 지연일 수 있습니다. 잠시 후 다시 시도하세요 | The server may be overloaded or the network slow. Try again shortly |
| `HttpFailed` | HTTP 응답을 받지 못했습니다 | No HTTP response was received | Base URL이 HTTP API 서버를 가리키는지 확인하세요 | Check that the base URL points to the HTTP API server |
| `Redirected` | 서버가 다른 주소로 리디렉션했습니다 | The server redirected to another address | 리디렉션 대상 주소를 Base URL로 직접 입력하세요 (예: http → https) | Enter the redirect target directly as the base URL (e.g. http → https) |
| `AuthRejected` | API 키가 거부되었습니다 (HTTP 401) | The API key was rejected (HTTP 401) | X-API-Key를 다시 설정하세요. 키가 만료되었거나 다른 서버의 키일 수 있습니다 | Set the X-API-Key again. The key may be expired or belong to a different server |
| `AuthForbidden` | 이 API 키에는 접근 권한이 없습니다 (HTTP 403) | This API key has no permission (HTTP 403) | 서버 관리자에게 키 권한을 요청하세요 | Ask the server administrator to grant the key access |
| `EndpointNotFound` | API 경로를 찾을 수 없습니다 (HTTP 404) | The API path was not found (HTTP 404) | Base URL에 불필요한 경로가 붙어 있거나 빠져 있지 않은지 확인하세요 (/v1/service는 앱이 자동으로 붙입니다) | Check the base URL for a missing or extra path segment (the app appends /v1/service itself) |
| `ServerError` | 서버 내부 오류 (HTTP 5xx) | Server error (HTTP 5xx) | 서버 측 문제입니다. 잠시 후 다시 시도하고, 계속되면 서버 관리자에게 문의하세요 | This is a server-side problem. Try again later and contact the server administrator if it persists |
| `UnexpectedStatus` | 예상하지 못한 HTTP 상태 코드입니다 | Unexpected HTTP status code | 진단 로그를 복사해 서버 관리자에게 전달하세요 | Copy the diagnostic log and send it to the server administrator |
| `InvalidResponse` | 서버 응답을 해석할 수 없습니다 | The server response could not be parsed | Base URL이 올바른 API 서버인지 확인하세요. 프록시나 로그인 페이지가 응답했을 수 있습니다 | Check that the base URL is the correct API server. A proxy or login page may have answered |
| `StoreNotFound` | 설정된 Store ID를 서버에서 찾을 수 없습니다 (HTTP 404) | The configured Store ID was not found on the server (HTTP 404) | 백엔드 설정에서 스토어를 다시 선택하고 저장하세요 | Reselect the store in Backend Settings and save |
| `PcNotFound` | 설정된 PC ID가 스토어의 PC 목록에 없습니다 | The configured PC ID is not in the store's PC list | 백엔드 설정에서 PC를 다시 선택하거나 등록하세요 | Reselect or register the PC in Backend Settings |
| `SlowLatency` | 응답이 느립니다 (1초 초과) | The response is slow (over 1 second) | 네트워크 상태를 확인하세요. 동기화 주기가 짧으면 요청이 겹칠 수 있습니다 | Check the network. A short sync interval may cause overlapping requests |
| `ClockSkew` | PC 시계와 서버 시각이 {{seconds}}초 차이 납니다 | The PC clock differs from the server time by {{seconds}} s | PC 시계를 맞추거나 설정 > 시간 동기화에서 '지금 동기화'를 실행하세요 | Correct the PC clock or run 'Sync now' under Settings > Time Synchronization |
| `NoDateHeader` | 서버 응답에 Date 헤더가 없어 시각 차이를 계산할 수 없습니다 | No Date header in the response, so clock skew could not be computed | — | — |
| `NoApiKey` | API 키가 설정되어 있지 않습니다 | No API key is set | 서버 접속 정보 수정 → X-API-Key에서 키를 설정하세요 | Set the key under Edit connection info → X-API-Key |
| `StoreNotConfigured` | Store ID가 설정되어 있지 않습니다 | No Store ID is configured | 서버 선택에서 스토어를 고르고 '서버 값 적용' 후 저장하세요 | Pick a store under Server selection, apply the server values and save |
| `SyncDisabled` | Sync Enabled가 꺼져 있습니다 | Sync Enabled is off | 동기화를 사용하려면 Sync Enabled를 켜고 저장하세요 | Turn on Sync Enabled and save to use sync |
| `ServicesNotRunning` | 백엔드 백그라운드 서비스가 실행 중이 아닙니다 | The backend background services are not running | 시작 시 'API 키 없이 시작'을 선택했거나 키를 나중에 설정했습니다. 앱을 다시 시작하면 서비스가 시작됩니다 | 'Start without API key' was chosen at launch, or the key was set later. Restart the app to start the services |
| `NoMappings` | 장치–오브제 매핑이 없어 업로드할 데이터가 없습니다 | No device-object mappings, so nothing would be uploaded | 백엔드 설정의 오브제 매핑에서 장치를 연결하세요 | Map devices under Object mapping in Backend Settings |
| `NotApplicable` | 해당 없음 | Not applicable | — | — |
| `Timeout` | 전체 테스트 제한 시간(15초)을 초과했습니다 | The overall test time limit (15 s) was exceeded | 네트워크가 매우 느리거나 응답이 없습니다. 이전 단계의 결과를 확인하세요 | The network is very slow or unresponsive. Check the earlier steps |
| `Cancelled` | 사용자가 취소했습니다 | Cancelled by the user | — | — |
| `Skipped` | 이전 단계가 실패해 건너뜀 | Skipped because an earlier step failed | — | — |

`connectionTestFormat.ts` exports `const CONNECTION_TEST_CODES = [...] as const satisfies readonly
BackendConnectionTestCodeDto[]` (all 30) so a test can assert every code has a cause key in both
JSON files; exhaustiveness against the generated union is enforced by `satisfies`.

---

## 6. Tests

### 6.1 Rust — `acc-backend` (no real network)

**New** `app/src-tauri/crates/acc-backend/tests/support/mock_http.rs` (add `pub mod mock_http;`
to `tests/support/mod.rs`):

```rust
pub enum MockReply { Http { status: u16, headers: Vec<(&'static str, String)>, body: String }, Raw(Vec<u8>), Hang }
pub struct MockServer { pub addr: std::net::SocketAddr, pub heads: Arc<Mutex<Vec<String>>> }
/// Binds 127.0.0.1:0, accepts in a spawned loop. Per connection: read with a 300 ms deadline,
/// stopping early at "\r\n\r\n" (a TLS ClientHello never contains it, so the deadline is what lets
/// the TLS test proceed); push the head; call `reply(&head)`; write
/// "HTTP/1.1 {status} X\r\nContent-Type: application/json\r\nContent-Length: {n}\r\n{headers}Connection: close\r\n\r\n{body}"
/// (or the raw bytes); shutdown. `Hang` reads, then awaits `std::future::pending()`.
pub async fn spawn(reply: impl Fn(&str) -> MockReply + Send + Sync + 'static) -> MockServer;
pub fn refused_port() -> u16;   // bind 127.0.0.1:0 with std::net::TcpListener, read the port, drop it
pub fn http_date(now: DateTime<Utc>) -> String;  // now.format("%a, %d %b %Y %H:%M:%S GMT")
```

**New** `app/src-tauri/crates/acc-backend/tests/connection_test.rs` — build a `BackendConfig` with
`api_key: "unit-test-key-ABC123"`, `bearer_token: "unit-test-bearer-XYZ"`, timeouts
`{ dns: 2 s, tcp: 2 s, http: 1 s, overall: 6 s }`, a real `BackendTrafficTap` as the tap, and an
`on_step` that pushes into a `Vec` (to assert emission order). Cases:

| Test | Setup | Asserts |
|---|---|---|
| `parse_target_rejects_blank_relative_and_unknown_scheme` | pure | `""`, `"robot-monitor-api.innergm.com"`, `"ftp://x"` → `InvalidUrl`; `"http://h"` → `insecure == true`; `"https://h:8443/api/"` → port 8443 |
| `all_pass_against_mock_200` | reply 200 `{"stores":[]}` for `/stores`, 200 detail JSON with the configured `pc_id` for `/detail`, `Date: http_date(now)` | every step `Pass` except `Latency`/`Clock` which are `Pass`; `report.overall == Pass`; `heads[0]` contains `x-api-key: unit-test-key-ABC123` and `authorization: Bearer unit-test-bearer-XYZ` (case-insensitive); tap has request+response entries for `/v1/service/stores` and `/v1/service/stores/<id>/detail`, no `?`; `on_step` ids in `StepId` order, 10 of them |
| `report_never_contains_credentials` | same as above | `format!("{report:?}")` contains neither the key nor the bearer; no `detail` contains `country_code=` |
| `unauthorized_fails_auth_and_skips_endpoint` | 401 | `Http` Pass, `Auth` Fail/`AuthRejected`, `Endpoint` Skip/`Skipped`, `Clock` evaluated, overall Fail |
| `no_credentials_skip_auth_with_warn_overall` | config with blank key + bearer; mock 401 | `Auth` Skip/`NoApiKey`, `Sync` Skip/`NoApiKey`, overall Warn; `heads[0]` has no `x-api-key` / `authorization` line |
| `store_detail_404_is_store_not_found` | 200 for `/stores`, 404 for `/detail` | `Endpoint` Fail/`StoreNotFound` |
| `pc_missing_from_detail_warns` | detail whose `pcs` lack the configured `pc_id` | `Endpoint` Warn/`PcNotFound` |
| `blank_store_id_skips_endpoint` | `store_id: ""` | `Endpoint` Skip/`StoreNotConfigured` |
| `hanging_server_times_out_http` | `MockReply::Hang` | `Http` Fail/`HttpTimeout` within ~1 s; `Tls` Skip with detail `"undetermined"`; `Latency`/`Auth`/`Endpoint`/`Clock` Skip; `Dns`/`Tcp` Pass |
| `refused_port_fails_tcp` | `http://127.0.0.1:{refused_port()}` | `Dns` Pass, `Tcp` Fail/`TcpRefused` with `elapsed_ms.is_some()`, later network steps `Skipped`, `Sync` still present |
| `https_to_plaintext_server_fails_tls` | `https://127.0.0.1:{port}` with reply `Raw(b"HTTP/1.1 400 Bad\r\nContent-Length: 0\r\n\r\n")` | `Tls` Fail/`TlsFailed`, `Http` Fail/`TlsFailed` |
| `redirect_is_warned_with_location` | 302 + `Location: https://other.example/` | `Http` Warn/`Redirected`, detail contains `other.example`, `Auth` Skip |
| `server_error_fails_http` | 503 | `Http` Fail/`ServerError` |
| `clock_skew_warns_beyond_five_seconds` | `Date` = now − 42 s | `Clock` Warn/`ClockSkew`, detail `"skew -42 s"`; and `clock_skew_seconds("not a date", now) == None` → `NoDateHeader` path via a mock with no `Date` header |
| `sync_step_matrix` | pure `sync_step` | disabled → Skip/`SyncDisabled`; no key → Skip/`NoApiKey`; not running → Warn/`ServicesNotRunning`; running + 0 mappings → Warn/`NoMappings`; running + mappings → Pass with `"2 tasks · 2 mappings · every 5 s"` |
| `precancelled_token_skips_everything_after_config` | `cancel.cancel()` before the call | `Config` Pass, `Dns` Skip/`Cancelled`, overall `Cancelled`, `Sync` present |
| `dns_failure_skips_network_steps` | `https://nonexistent-host.invalid` (RFC 2606 reserved TLD; resolves to nothing with or without a resolver) | `Dns` Fail/`DnsFailed`, finishes within the DNS budget |

Run: `cd app/src-tauri && cargo test -p acc-backend connection_test`.

### 6.2 Rust — app crate

`#[cfg(test)] mod tests` at the bottom of `commands/connection_test.rs`:

- `code_dto_round_trips_every_variant`: iterate a `const ALL: [ConnectionTestCode; 30]`, convert,
  `serde_json::to_string` each, assert the JSON string equals `format!("\"{variant:?}\"")` — pins
  that the TS union names match the i18n key suffixes.
- `overrides_replace_only_provided_fields`: `apply_overrides(config, Some(Overrides { base_url: Some(""), bearer_token: None }))`
  leaves the bearer and sets an empty URL.

Run: `cargo test -p animatronics-control-center connection_test` (this also exports the ts-rs
files — see §4.5 about reverting unrelated DTO churn).

### 6.3 Vitest

| File | Cases |
|---|---|
| `app/src/stores/connectionTestStore.test.ts` (new; `vi.mock("@/ipc/backend", …)` factory listing every export incl. the two new ones) | `run` sets `running`, awaits the mocked report, stores `report` + `steps`, clears `running`; `applyStep` replaces by id only while running and is ignored when idle; `run` rejection stores `errorMessage` and clears `running`; `cancel` calls `backendConnectionTestCancel` and swallows rejection; `reset` restores `connectionTestInitialState` |
| `app/src/routes/backend-settings/connectionTestFormat.test.ts` (new) | `CONNECTION_TEST_STEP_ORDER` has the 10 ids; every code in `CONNECTION_TEST_CODES` has `BackendTest_Code_<code>` in both `ko.json` and `en.json` (import the JSON like `i18n.test.tsx` does); `formatConnectionTestLog` renders the §5.4 example from a fixture report (ko), with the 원인/조치 lines only for coded steps and no `조치` for `Skipped`; `skewSecondsFromDetail("skew -42 s") === -42` |
| `app/src/routes/backend-settings/ConnectionTestSection.test.tsx` (new; mocks `@/ipc/backend`, `@tauri-apps/api/event` (`listen: vi.fn().mockResolvedValue(() => {})`), `@tauri-apps/plugin-clipboard-manager` (`writeText: vi.fn()`)) | clicking 연결 테스트 calls `backendConnectionTest({ baseUrl, bearerToken })` with the draft values seeded into `backendSettingsStore`; while pending, the button reads 테스트 중… and 취소 is shown, 10 rows show 대기; after resolve, the fixture's 401 report renders `API 키 인증` row with `data-status="Fail"`, the Korean cause and the hint text, and `85 ms`; summary "서버 연결 실패"; 진단 로그 복사 calls `writeText` with the formatter's output and toasts 진단 로그를 복사했습니다; with `apiKeyPresent: false` the notice line is visible; `document.body.textContent` never contains the fixture's `targetUrl` query or any `X-API-Key` value (the fixture has none — assert the DTO type has no such field by construction and that `detail` strings are rendered verbatim only) |
| `app/src/routes/backend-settings/index.test.tsx` (modify) | add `backendConnectionTest: vi.fn()`, `backendConnectionTestCancel: vi.fn()` to its `@/ipc/backend` mock factory; assert the page renders the 서버 연결 테스트 header |
| `app/src/i18n/i18n.test.tsx` | unchanged — its parity test covers the new keys |

Run: `cd app && pnpm test` (and `pnpm typecheck`, `pnpm lint`).

### 6.4 Files to create / modify (complete list)

Create:
- `app/src-tauri/crates/acc-backend/src/connection_test.rs`
- `app/src-tauri/crates/acc-backend/tests/connection_test.rs`
- `app/src-tauri/crates/acc-backend/tests/support/mock_http.rs`
- `app/src-tauri/src/commands/connection_test.rs`
- `app/src/ipc/BackendConnectionTest{Overrides,StepId,Status,Code,Overall,Step,Report}Dto.ts` (generated)
- `app/src/stores/connectionTestStore.ts`, `connectionTestStore.test.ts`
- `app/src/routes/backend-settings/ConnectionTestSection.tsx`, `ConnectionTestSection.test.tsx`
- `app/src/routes/backend-settings/connectionTestFormat.ts`, `connectionTestFormat.test.ts`
- `app/src/routes/backend-settings/useConnectionTestEvents.ts`

Modify:
- `app/src-tauri/crates/acc-backend/Cargo.toml` (tokio `net`; dev `net`, `io-util`)
- `app/src-tauri/crates/acc-backend/src/lib.rs` (`pub mod connection_test;` + one row in the module doc table)
- `app/src-tauri/crates/acc-backend/tests/support/mod.rs` (`pub mod mock_http;`)
- `app/src-tauri/crates/acc-backend/README.md` (one bullet under "Modules")
- `app/src-tauri/src/commands/mod.rs`, `src/lib.rs` (register), `src/state.rs` (token slot), `src/events.rs`
- `app/src/ipc/backend.ts`, `app/src/ipc/events.ts`
- `app/src/routes/backend-settings/index.tsx`, `index.test.tsx`
- `app/src/i18n/ko.json`, `app/src/i18n/en.json`

Formatting: run `rustfmt` on the **new** Rust files only (`rustfmt app/src-tauri/crates/acc-backend/src/connection_test.rs …`); never bare `cargo fmt` — the workspace is not fmt-clean and that would touch ~30 unrelated files.

---

## 7. Recommended extras (optional, same pass, each ≤ ~40 lines)

1. **[EXTRA] Test right after saving the key in the startup prompt.** In
   `routes/backend-settings/ApiKeyPromptDialog.tsx::handleSave`, after `setBackendTasksAllowed(true)`
   and `onClose()`, call `void useConnectionTestStore.getState().run(null).then(() => { const r = useConnectionTestStore.getState().report; if (r) useToastStore.getState().show(t(\`BackendTest_Overall_${r.overall}\`, { totalMs: Math.round(r.totalMs) })); })`.
   The operator gets "서버 연결 정상 (214 ms)" or "서버 연결 실패" seconds after onboarding, without
   visiting settings. Test: extend `ApiKeyPromptDialog.test.tsx` with a mocked `run`.

2. **[EXTRA] Entry point on the Server Monitor page.** In `routes/server-monitor/index.tsx` add a
   `연결 테스트` button (`BackendTest_Run_Button`) next to `StatusPanel` that calls `run(null)`
   (saved settings, no draft) and renders `<ConnectionTestSteps …/>` (exported from
   `ConnectionTestSection.tsx`) under the status grid. Needs the `useConnectionTestEvents` hook
   mounted there too. No new i18n keys.

3. **[EXTRA] Rail indicator shortcut.** In `shell/RailIndicators.tsx` wrap the "Server" dot stack
   in a `<button>` (`title` = `BackendTest_Header.Text`) that `navigate("/settings/backend")`s; in
   `ConnectionTestSection` read `useLocation().state?.autoRun` and call `run` once on mount when
   set. One new behaviour, zero new strings. Test: `RailIndicators.test.tsx` asserts the navigate
   call.

4. **[EXTRA] Save the diagnostic log to a file.** Next to 진단 로그 복사 add `BackendTest_SaveLog_Button`
   ("진단 로그 저장" / "Save diagnostic log") using the existing `save()` dialog +
   `trafficExportLog(path, text)` command exactly as `routes/server-monitor/Toolbar.tsx::saveToFile`
   does, default name `server-connection-test.txt`. No new Rust.

5. **[EXTRA] Stale-mapping check in the `Endpoint` step.** Since the store detail is already
   fetched, collect every `objects[].id` across `detail.pcs` and compare with
   `config.device_object_mappings.values()`; when ≥ 1 mapped object id is absent, make the step
   `Warn` with a new code `MappingObjectsMissing` (detail `"2 of 4 mapped objects not in store"`),
   cause ko "매핑된 오브제 {{count}}개가 서버 스토어에 없습니다" / en "{{count}} mapped object(s) are
   not in the server store", hint ko "백엔드 설정의 오브제 매핑을 다시 확인하세요" / en "Review the
   object mapping in Backend Settings". `PcNotFound` takes precedence when both apply. Adds one
   enum variant to both Rust enums, one DTO arm, two i18n rows, one mock-server test.

---

## 8. Done criteria

- `cargo test -p acc-backend` and `cargo test -p animatronics-control-center` green; the seven
  ts-rs files exist and `git status` shows no unrelated DTO churn.
- `pnpm test`, `pnpm typecheck`, `pnpm lint` green; `i18n.test.tsx` parity passes.
- Manual (Windows, real server): with a valid key → all 통과 and the rail "Server" dot turns online
  for 5 min; with the key cleared → 주의 with the `NoApiKey` hint; with `https://robot-monitor-api.innergm.com:9` →
  `TcpRefused`/`TcpTimeout` within 3 s and 취소 works mid-run; the copied log pastes as §5.4 and
  contains no key or bearer value.
- `git diff --stat` touches only the files in §6.4 (plus any §7 extra actually taken).
