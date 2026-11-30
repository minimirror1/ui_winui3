//! `docs/server-connection-test-plan.md` §6.1 — the ten-step diagnostic against a local mock HTTP
//! server (`support::mock_http`), never a real socket outside `127.0.0.1`.
//!
//! Two of the ten steps need a scheme choice the rest don't: a happy-path run needs a completed
//! 2xx exchange, which this dependency-free mock cannot produce over `https://` (it never speaks
//! TLS — see `mock_http::handle_connection`'s doc comment), so [`all_pass_against_mock_200`] and
//! [`report_never_contains_credentials`] run over `http://` and therefore see `Config`
//! `Warn`/`InsecureScheme` and `Tls` `Skip`/`NotApplicable` rather than a clean `Pass` — the rest
//! of the run is still the happy path. Tests that only need "no response ever arrives" (a hang, or
//! a TLS-looking failure) run over `https://` instead, which is what lets them exercise the real
//! `Tls`/`TlsFailed` and `Skip`/`"undetermined"` outcomes.

mod support;

use std::time::Duration;

use acc_backend::config::BackendConfig;
use acc_backend::connection_test::{
    clock_skew_seconds, parse_target, run_connection_test, sync_step, ConnectionTestCode,
    ConnectionTestInput, ConnectionTestReport, ConnectionTestTimeouts, LocalSyncState, Overall,
    StepId, StepResult, StepStatus, MAX_PROBE_BODY_BYTES,
};
use acc_backend::http::RESPONSE_TOO_LARGE;
use acc_backend::traffic::BackendTrafficPhase;
use chrono::Utc;
use support::mock_http::{self, MockReply};
use support::tap_handle;
use tokio_util::sync::CancellationToken;

fn test_config(base_url: impl Into<String>) -> BackendConfig {
    let mut config = BackendConfig {
        base_url: base_url.into(),
        bearer_token: "unit-test-bearer-XYZ".to_owned(),
        api_key: "unit-test-key-ABC123".to_owned(),
        ..BackendConfig::default()
    };
    config.device_object_mappings.insert(1, "obj-a".to_owned());
    config
}

fn test_timeouts() -> ConnectionTestTimeouts {
    ConnectionTestTimeouts {
        dns: Duration::from_secs(2),
        tcp: Duration::from_secs(2),
        http: Duration::from_secs(1),
        overall: Duration::from_secs(6),
    }
}

async fn run(
    config: &BackendConfig,
    store_id: &str,
    pc_id: &str,
) -> (
    ConnectionTestReport,
    Vec<StepId>,
    acc_backend::BackendTrafficTap,
) {
    let tap = acc_backend::BackendTrafficTap::new();
    let tap = std::sync::Arc::new(tap);
    let mut order = Vec::new();
    let mut on_step = |step: &StepResult| order.push(step.id);

    let report = run_connection_test(
        ConnectionTestInput {
            config,
            country_code: "KR",
            store_id,
            pc_id,
            sync: LocalSyncState {
                services_running: true,
                running_task_count: 2,
            },
            timeouts: test_timeouts(),
            traffic_tap: Some(tap_handle(&tap)),
        },
        CancellationToken::new(),
        &mut on_step,
    )
    .await;

    let tap =
        std::sync::Arc::try_unwrap(tap).unwrap_or_else(|_| acc_backend::BackendTrafficTap::new());
    (report, order, tap)
}

fn step(report: &ConnectionTestReport, id: StepId) -> &StepResult {
    report
        .steps
        .iter()
        .find(|candidate| candidate.id == id)
        .unwrap_or_else(|| panic!("step {id:?} missing from report"))
}

/// `objects` includes `"obj-a"` — the mapping `test_config` always carries — so a test that does
/// not care about the §7.5 stale-mapping check gets a clean `Pass` Endpoint step.
fn store_detail_json(store_id: &str, pc_id: &str) -> String {
    format!(
        r#"{{"id":"{store_id}","store_name":"Test Store","pcs":[{{"pc_id":"{pc_id}","objects":[{{"id":"obj-a"}}]}}]}}"#
    )
}

#[test]
fn parse_target_rejects_blank_relative_and_unknown_scheme() {
    assert!(matches!(
        parse_target(""),
        Err((ConnectionTestCode::InvalidUrl, _))
    ));
    assert!(matches!(
        parse_target("robot-monitor-api.innergm.com"),
        Err((ConnectionTestCode::InvalidUrl, _))
    ));
    assert!(matches!(
        parse_target("ftp://x"),
        Err((ConnectionTestCode::InvalidUrl, _))
    ));

    // t19-c14a: plain http is refused off loopback — a `Config` failure, not a warning.
    assert!(matches!(
        parse_target("http://h"),
        Err((ConnectionTestCode::InsecureScheme, _))
    ));

    let http = parse_target("http://127.0.0.1:8080").expect("loopback http:// parses");
    assert!(http.insecure);

    let https = parse_target("https://h:8443/api/").expect("https:// parses");
    assert_eq!(https.port, 8443);
    assert!(!https.insecure);
}

#[test]
fn sync_step_matrix() {
    let mut config = BackendConfig {
        api_key: "key".to_owned(),
        is_backend_sync_enabled: false,
        ..BackendConfig::default()
    };
    let not_running = LocalSyncState {
        services_running: false,
        running_task_count: 0,
    };
    let running = LocalSyncState {
        services_running: true,
        running_task_count: 2,
    };

    let disabled = sync_step(&config, &not_running);
    assert_eq!(disabled.status, StepStatus::Skip);
    assert_eq!(disabled.code, Some(ConnectionTestCode::SyncDisabled));

    config.is_backend_sync_enabled = true;
    config.api_key = String::new();
    let no_key = sync_step(&config, &not_running);
    assert_eq!(no_key.status, StepStatus::Skip);
    assert_eq!(no_key.code, Some(ConnectionTestCode::NoApiKey));

    config.api_key = "key".to_owned();
    let not_running_result = sync_step(&config, &not_running);
    assert_eq!(not_running_result.status, StepStatus::Warn);
    assert_eq!(
        not_running_result.code,
        Some(ConnectionTestCode::ServicesNotRunning)
    );

    let no_mappings_result = sync_step(&config, &running);
    assert_eq!(no_mappings_result.status, StepStatus::Warn);
    assert_eq!(
        no_mappings_result.code,
        Some(ConnectionTestCode::NoMappings)
    );

    config.device_object_mappings.insert(1, "obj-a".to_owned());
    config.device_object_mappings.insert(2, "obj-b".to_owned());
    let pass_result = sync_step(&config, &running);
    assert_eq!(pass_result.status, StepStatus::Pass);
    assert_eq!(
        pass_result.detail,
        Some("2 tasks · 2 mappings · every 5 s".to_owned())
    );
}

#[tokio::test]
async fn all_pass_against_mock_200() {
    let date = mock_http::http_date(Utc::now());
    let detail_json = store_detail_json("store-1", "pc-1");

    let server = mock_http::spawn(move |head| {
        if head.contains("/detail") {
            MockReply::Http {
                status: 200,
                headers: vec![],
                body: detail_json.clone(),
            }
        } else {
            MockReply::Http {
                status: 200,
                headers: vec![("Date", date.clone())],
                body: "{}".to_owned(),
            }
        }
    })
    .await;

    let config = test_config(format!("http://{}", server.addr));
    let (report, order, tap) = run(&config, "store-1", "pc-1").await;

    assert_eq!(step(&report, StepId::Config).status, StepStatus::Warn);
    assert_eq!(
        step(&report, StepId::Config).code,
        Some(ConnectionTestCode::InsecureScheme)
    );
    assert_eq!(step(&report, StepId::Dns).status, StepStatus::Pass);
    assert_eq!(step(&report, StepId::Tcp).status, StepStatus::Pass);
    assert_eq!(step(&report, StepId::Tls).status, StepStatus::Skip);
    assert_eq!(
        step(&report, StepId::Tls).code,
        Some(ConnectionTestCode::NotApplicable)
    );
    assert_eq!(step(&report, StepId::Http).status, StepStatus::Pass);
    assert_eq!(step(&report, StepId::Latency).status, StepStatus::Pass);
    assert_eq!(step(&report, StepId::Auth).status, StepStatus::Pass);
    assert_eq!(step(&report, StepId::Endpoint).status, StepStatus::Pass);
    assert_eq!(step(&report, StepId::Clock).status, StepStatus::Pass);
    assert_eq!(step(&report, StepId::Sync).status, StepStatus::Pass);
    assert_eq!(report.overall, Overall::Warn);

    let heads = server.heads.lock().unwrap().clone();
    let probe_head = heads
        .iter()
        .find(|head| head.contains("/v1/service/stores") && !head.contains("/detail"))
        .expect("the stores probe reached the mock server")
        .to_ascii_lowercase();
    assert!(probe_head.contains("x-api-key: unit-test-key-abc123"));
    assert!(probe_head.contains("authorization: bearer unit-test-bearer-xyz"));

    let entries = tap.entries();
    assert!(entries
        .iter()
        .any(|entry| entry.path == "/v1/service/stores" && !entry.path.contains('?')));
    assert!(entries
        .iter()
        .any(|entry| entry.path == "/v1/service/stores/store-1/detail"));

    assert_eq!(
        order,
        vec![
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
        ]
    );
    assert_eq!(order.len(), 10);
}

#[tokio::test]
async fn report_never_contains_credentials() {
    let date = mock_http::http_date(Utc::now());
    let detail_json = store_detail_json("store-1", "pc-1");
    let server = mock_http::spawn(move |head| {
        if head.contains("/detail") {
            MockReply::Http {
                status: 200,
                headers: vec![],
                body: detail_json.clone(),
            }
        } else {
            MockReply::Http {
                status: 200,
                headers: vec![("Date", date.clone())],
                body: "{}".to_owned(),
            }
        }
    })
    .await;

    let config = test_config(format!("http://{}", server.addr));
    let (report, _order, _tap) = run(&config, "store-1", "pc-1").await;

    let dump = format!("{report:?}");
    assert!(!dump.contains("unit-test-key-ABC123"));
    assert!(!dump.contains("unit-test-bearer-XYZ"));
    for result in &report.steps {
        if let Some(detail) = &result.detail {
            assert!(!detail.contains("country_code="));
        }
    }
}

#[tokio::test]
async fn unauthorized_fails_auth_and_skips_endpoint() {
    let date = mock_http::http_date(Utc::now());
    let server = mock_http::spawn(move |_head| MockReply::Http {
        status: 401,
        headers: vec![("Date", date.clone())],
        body: "nope".to_owned(),
    })
    .await;

    let config = test_config(format!("http://{}", server.addr));
    let (report, _order, _tap) = run(&config, "store-1", "pc-1").await;

    assert_eq!(step(&report, StepId::Http).status, StepStatus::Pass);
    assert_eq!(step(&report, StepId::Auth).status, StepStatus::Fail);
    assert_eq!(
        step(&report, StepId::Auth).code,
        Some(ConnectionTestCode::AuthRejected)
    );
    assert_eq!(step(&report, StepId::Endpoint).status, StepStatus::Skip);
    assert_eq!(
        step(&report, StepId::Endpoint).code,
        Some(ConnectionTestCode::Skipped)
    );
    assert_eq!(step(&report, StepId::Clock).status, StepStatus::Pass);
    assert_eq!(report.overall, Overall::Fail);
}

#[tokio::test]
async fn no_credentials_skip_auth_with_warn_overall() {
    let date = mock_http::http_date(Utc::now());
    let server = mock_http::spawn(move |_head| MockReply::Http {
        status: 401,
        headers: vec![("Date", date.clone())],
        body: "nope".to_owned(),
    })
    .await;

    let mut config = test_config(format!("http://{}", server.addr));
    config.api_key = String::new();
    config.bearer_token = String::new();
    let (report, _order, _tap) = run(&config, "store-1", "pc-1").await;

    assert_eq!(step(&report, StepId::Auth).status, StepStatus::Skip);
    assert_eq!(
        step(&report, StepId::Auth).code,
        Some(ConnectionTestCode::NoApiKey)
    );
    assert_eq!(step(&report, StepId::Sync).status, StepStatus::Skip);
    assert_eq!(
        step(&report, StepId::Sync).code,
        Some(ConnectionTestCode::NoApiKey)
    );
    assert_eq!(report.overall, Overall::Warn);

    let heads = server.heads.lock().unwrap().clone();
    let probe_head = heads
        .iter()
        .find(|head| head.contains("/v1/service/stores"))
        .expect("the stores probe reached the mock server")
        .to_ascii_lowercase();
    assert!(!probe_head.contains("x-api-key"));
    assert!(!probe_head.contains("authorization"));
}

/// No API key means `Auth` is `Skip`/`NoApiKey` — nothing failed. `Endpoint`'s own skip must say
/// the same thing (`NoApiKey`), not the generic "a prior step failed" `Skipped` the old code used
/// for every non-`Pass` `Auth` regardless of why.
#[tokio::test]
async fn no_api_key_skips_endpoint_with_no_api_key_not_prior_failed() {
    let date = mock_http::http_date(Utc::now());
    let server = mock_http::spawn(move |_head| MockReply::Http {
        status: 200,
        headers: vec![("Date", date.clone())],
        body: "{}".to_owned(),
    })
    .await;

    let mut config = test_config(format!("http://{}", server.addr));
    config.api_key = String::new();
    config.bearer_token = String::new();
    let (report, _order, _tap) = run(&config, "store-1", "pc-1").await;

    let endpoint = step(&report, StepId::Endpoint);
    assert_eq!(endpoint.status, StepStatus::Skip);
    assert_eq!(
        endpoint.code,
        Some(ConnectionTestCode::NoApiKey),
        "endpoint must not be labelled Skipped (prior failed) when nothing failed",
    );
}

#[tokio::test]
async fn store_detail_404_is_store_not_found() {
    let date = mock_http::http_date(Utc::now());
    let server = mock_http::spawn(move |head| {
        if head.contains("/detail") {
            MockReply::Http {
                status: 404,
                headers: vec![],
                body: "not found".to_owned(),
            }
        } else {
            MockReply::Http {
                status: 200,
                headers: vec![("Date", date.clone())],
                body: "{}".to_owned(),
            }
        }
    })
    .await;

    let config = test_config(format!("http://{}", server.addr));
    let (report, _order, _tap) = run(&config, "store-1", "pc-1").await;

    assert_eq!(step(&report, StepId::Endpoint).status, StepStatus::Fail);
    assert_eq!(
        step(&report, StepId::Endpoint).code,
        Some(ConnectionTestCode::StoreNotFound)
    );
}

#[tokio::test]
async fn pc_missing_from_detail_warns() {
    let date = mock_http::http_date(Utc::now());
    let detail_json = store_detail_json("store-1", "pc-other");
    let server = mock_http::spawn(move |head| {
        if head.contains("/detail") {
            MockReply::Http {
                status: 200,
                headers: vec![],
                body: detail_json.clone(),
            }
        } else {
            MockReply::Http {
                status: 200,
                headers: vec![("Date", date.clone())],
                body: "{}".to_owned(),
            }
        }
    })
    .await;

    let config = test_config(format!("http://{}", server.addr));
    let (report, _order, _tap) = run(&config, "store-1", "pc-missing").await;

    let endpoint = step(&report, StepId::Endpoint);
    assert_eq!(endpoint.status, StepStatus::Warn);
    assert_eq!(endpoint.code, Some(ConnectionTestCode::PcNotFound));
    assert!(endpoint.detail.as_ref().unwrap().contains("pc-missing"));
}

/// [EXTRA] §7.5 — a mapped object id absent from the store detail warns, even though the PC
/// itself and all its listed objects are otherwise fine.
#[tokio::test]
async fn mapping_objects_missing_warns() {
    let date = mock_http::http_date(Utc::now());
    let detail_json =
        r#"{"id":"store-1","store_name":"Test Store","pcs":[{"pc_id":"pc-1","objects":[{"id":"obj-a"}]}]}"#
            .to_owned();
    let server = mock_http::spawn(move |head| {
        if head.contains("/detail") {
            MockReply::Http {
                status: 200,
                headers: vec![],
                body: detail_json.clone(),
            }
        } else {
            MockReply::Http {
                status: 200,
                headers: vec![("Date", date.clone())],
                body: "{}".to_owned(),
            }
        }
    })
    .await;

    let mut config = test_config(format!("http://{}", server.addr));
    // `test_config` already maps device 1 -> "obj-a"; add a second mapping the store detail
    // above does not list, so exactly one of the two mappings is missing.
    config
        .device_object_mappings
        .insert(2, "obj-missing".to_owned());

    let (report, _order, _tap) = run(&config, "store-1", "pc-1").await;

    let endpoint = step(&report, StepId::Endpoint);
    assert_eq!(endpoint.status, StepStatus::Warn);
    assert_eq!(
        endpoint.code,
        Some(ConnectionTestCode::MappingObjectsMissing)
    );
    assert_eq!(
        endpoint.detail,
        Some("1 of 2 mapped objects not in store".to_owned())
    );
}

#[tokio::test]
async fn blank_store_id_skips_endpoint() {
    let date = mock_http::http_date(Utc::now());
    let server = mock_http::spawn(move |_head| MockReply::Http {
        status: 200,
        headers: vec![("Date", date.clone())],
        body: "{}".to_owned(),
    })
    .await;

    let config = test_config(format!("http://{}", server.addr));
    let (report, _order, _tap) = run(&config, "", "pc-1").await;

    assert_eq!(step(&report, StepId::Endpoint).status, StepStatus::Skip);
    assert_eq!(
        step(&report, StepId::Endpoint).code,
        Some(ConnectionTestCode::StoreNotConfigured)
    );
}

#[tokio::test]
async fn hanging_server_times_out_http() {
    let server = mock_http::spawn(|_head| MockReply::Hang).await;
    let config = test_config(format!("https://{}", server.addr));

    let started = std::time::Instant::now();
    let (report, _order, _tap) = run(&config, "store-1", "pc-1").await;
    assert!(started.elapsed() < Duration::from_millis(1500));

    assert_eq!(step(&report, StepId::Dns).status, StepStatus::Pass);
    assert_eq!(step(&report, StepId::Tcp).status, StepStatus::Pass);
    assert_eq!(step(&report, StepId::Http).status, StepStatus::Fail);
    assert_eq!(
        step(&report, StepId::Http).code,
        Some(ConnectionTestCode::HttpTimeout)
    );
    let tls = step(&report, StepId::Tls);
    assert_eq!(tls.status, StepStatus::Skip);
    assert_eq!(tls.code, Some(ConnectionTestCode::TlsUndetermined));
    assert_eq!(tls.detail, Some("undetermined".to_owned()));
    assert_eq!(step(&report, StepId::Latency).status, StepStatus::Skip);
    assert_eq!(step(&report, StepId::Auth).status, StepStatus::Skip);
    assert_eq!(step(&report, StepId::Endpoint).status, StepStatus::Skip);
    assert_eq!(step(&report, StepId::Clock).status, StepStatus::Skip);
}

/// Cancelling mid-probe must still leave the tap with an outcome for the request it already
/// recorded — otherwise the Server Monitor shows a request that never got a response or an error.
#[tokio::test]
async fn cancel_during_http_probe_records_tap_error_and_skips_rest() {
    let server = mock_http::spawn(|_head| MockReply::Hang).await;
    let config = test_config(format!("http://{}", server.addr));
    let tap = std::sync::Arc::new(acc_backend::BackendTrafficTap::new());
    let mut order = Vec::new();
    let mut on_step = |step: &StepResult| order.push(step.id);
    let cancel = CancellationToken::new();

    let cancel_later = cancel.clone();
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(200)).await;
        cancel_later.cancel();
    });

    let report = run_connection_test(
        ConnectionTestInput {
            config: &config,
            country_code: "KR",
            store_id: "store-1",
            pc_id: "pc-1",
            sync: LocalSyncState {
                services_running: true,
                running_task_count: 2,
            },
            timeouts: test_timeouts(),
            traffic_tap: Some(tap_handle(&tap)),
        },
        cancel,
        &mut on_step,
    )
    .await;

    let http = step(&report, StepId::Http);
    assert_eq!(http.status, StepStatus::Skip);
    assert_eq!(http.code, Some(ConnectionTestCode::Cancelled));
    assert_eq!(report.overall, Overall::Cancelled);

    // Every step after the in-flight one must carry the same `Cancelled` code, not a generic
    // "prior failed"/timeout reason — nothing failed, the run was cut short.
    for id in [
        StepId::Tls,
        StepId::Latency,
        StepId::Auth,
        StepId::Endpoint,
        StepId::Clock,
    ] {
        let remaining = step(&report, id);
        assert_eq!(remaining.status, StepStatus::Skip);
        assert_eq!(remaining.code, Some(ConnectionTestCode::Cancelled));
    }

    let entries = tap.entries();
    let probe_error = entries
        .iter()
        .find(|entry| {
            entry.path == "/v1/service/stores" && entry.phase == BackendTrafficPhase::Error
        })
        .expect("the stores probe recorded an error entry even though it was cancelled");
    assert_eq!(probe_error.message, "cancelled");
}

#[tokio::test]
async fn refused_port_fails_tcp() {
    let port = mock_http::refused_port();
    let config = test_config(format!("http://127.0.0.1:{port}"));
    let (report, _order, _tap) = run(&config, "store-1", "pc-1").await;

    assert_eq!(step(&report, StepId::Dns).status, StepStatus::Pass);
    let tcp = step(&report, StepId::Tcp);
    assert_eq!(tcp.status, StepStatus::Fail);
    assert_eq!(tcp.code, Some(ConnectionTestCode::TcpRefused));
    assert!(tcp.elapsed_ms.is_some());
    assert_eq!(step(&report, StepId::Http).status, StepStatus::Skip);
    assert_eq!(step(&report, StepId::Sync).status, StepStatus::Pass);
}

#[tokio::test]
async fn https_to_plaintext_server_fails_tls() {
    let server = mock_http::spawn(|_head| {
        MockReply::Raw(b"HTTP/1.1 400 Bad\r\nContent-Length: 0\r\n\r\n".to_vec())
    })
    .await;
    let config = test_config(format!("https://{}", server.addr));
    let (report, _order, _tap) = run(&config, "store-1", "pc-1").await;

    assert_eq!(step(&report, StepId::Tls).status, StepStatus::Fail);
    assert_eq!(
        step(&report, StepId::Tls).code,
        Some(ConnectionTestCode::TlsFailed)
    );
    assert_eq!(step(&report, StepId::Http).status, StepStatus::Fail);
    assert_eq!(
        step(&report, StepId::Http).code,
        Some(ConnectionTestCode::TlsFailed)
    );
}

#[tokio::test]
async fn redirect_is_warned_with_location() {
    let server = mock_http::spawn(|_head| MockReply::Http {
        status: 302,
        headers: vec![("Location", "https://other.example/".to_owned())],
        body: String::new(),
    })
    .await;
    let config = test_config(format!("http://{}", server.addr));
    let (report, _order, _tap) = run(&config, "store-1", "pc-1").await;

    let http = step(&report, StepId::Http);
    assert_eq!(http.status, StepStatus::Warn);
    assert_eq!(http.code, Some(ConnectionTestCode::Redirected));
    assert!(http.detail.as_ref().unwrap().contains("other.example"));
    assert_eq!(step(&report, StepId::Auth).status, StepStatus::Skip);

    // `Auth` was itself skipped (not failed), so `Endpoint`'s cascading skip must say so too,
    // rather than the generic "a prior step failed" `Skipped`.
    let endpoint = step(&report, StepId::Endpoint);
    assert_eq!(endpoint.status, StepStatus::Skip);
    assert_eq!(endpoint.code, Some(ConnectionTestCode::PriorSkipped));
}

#[tokio::test]
async fn server_error_fails_http() {
    let server = mock_http::spawn(|_head| MockReply::Http {
        status: 503,
        headers: vec![],
        body: "boom".to_owned(),
    })
    .await;
    let config = test_config(format!("http://{}", server.addr));
    let (report, _order, _tap) = run(&config, "store-1", "pc-1").await;

    assert_eq!(step(&report, StepId::Http).status, StepStatus::Fail);
    assert_eq!(
        step(&report, StepId::Http).code,
        Some(ConnectionTestCode::ServerError)
    );
}

/// t19-c15a: probe bodies are size-bounded. An over-cap `Http` probe fails its step as
/// `InvalidResponse` instead of buffering the body; the run still finishes.
#[tokio::test]
async fn oversized_http_probe_body_fails_http_step() {
    let big = "a".repeat(MAX_PROBE_BODY_BYTES + 1);
    let server = mock_http::spawn(move |_head| MockReply::Http {
        status: 200,
        headers: vec![],
        body: big.clone(),
    })
    .await;
    let config = test_config(format!("http://{}", server.addr));
    let (report, _order, _tap) = run(&config, "store-1", "pc-1").await;

    let http = step(&report, StepId::Http);
    assert_eq!(http.status, StepStatus::Fail);
    assert_eq!(http.code, Some(ConnectionTestCode::InvalidResponse));
    let detail = http.detail.as_deref().unwrap_or_default();
    assert!(detail.starts_with(RESPONSE_TOO_LARGE), "{detail}");
    assert_eq!(report.overall, Overall::Fail);
}

/// Same cap on the `Endpoint` probe (store detail); exactly the cap still passes.
#[tokio::test]
async fn oversized_store_detail_body_fails_endpoint_step() {
    let date = mock_http::http_date(Utc::now());
    let server = mock_http::spawn(move |head| {
        let body = if head.contains("/detail") {
            "x".repeat(MAX_PROBE_BODY_BYTES + 1)
        } else {
            // Exactly at the cap is read in full.
            "y".repeat(MAX_PROBE_BODY_BYTES)
        };
        MockReply::Http {
            status: 200,
            headers: vec![("Date", date.clone())],
            body,
        }
    })
    .await;
    let config = test_config(format!("http://{}", server.addr));
    let (report, _order, _tap) = run(&config, "store-1", "pc-1").await;

    assert_eq!(step(&report, StepId::Http).status, StepStatus::Pass);
    let endpoint = step(&report, StepId::Endpoint);
    assert_eq!(endpoint.status, StepStatus::Fail);
    assert_eq!(endpoint.code, Some(ConnectionTestCode::InvalidResponse));
    let detail = endpoint.detail.as_deref().unwrap_or_default();
    assert!(detail.starts_with(RESPONSE_TOO_LARGE), "{detail}");
}

#[tokio::test]
async fn clock_skew_warns_beyond_five_seconds() {
    assert_eq!(clock_skew_seconds("not a date", Utc::now()), None);

    let skewed = Utc::now() - chrono::Duration::seconds(42);
    let server = mock_http::spawn(move |_head| MockReply::Http {
        status: 200,
        headers: vec![("Date", mock_http::http_date(skewed))],
        body: "{}".to_owned(),
    })
    .await;
    let config = test_config(format!("http://{}", server.addr));
    let (report, _order, _tap) = run(&config, "store-1", "pc-1").await;

    let clock = step(&report, StepId::Clock);
    assert_eq!(clock.status, StepStatus::Warn);
    assert_eq!(clock.code, Some(ConnectionTestCode::ClockSkew));
    // The `Date` header's 1 s resolution plus the real time the round trip itself takes mean the
    // measured skew is "about -42", not exactly it.
    let detail = clock.detail.as_deref().unwrap_or_default();
    let seconds: i64 = detail
        .strip_prefix("skew ")
        .and_then(|rest| rest.strip_suffix(" s"))
        .and_then(|value| value.parse().ok())
        .unwrap_or_else(|| panic!("unexpected clock detail: {detail:?}"));
    assert!((-44..=-40).contains(&seconds), "unexpected skew: {seconds}");

    let no_header_server = mock_http::spawn(|_head| MockReply::Http {
        status: 200,
        headers: vec![],
        body: "{}".to_owned(),
    })
    .await;
    let config = test_config(format!("http://{}", no_header_server.addr));
    let (report, _order, _tap) = run(&config, "store-1", "pc-1").await;
    let clock = step(&report, StepId::Clock);
    assert_eq!(clock.status, StepStatus::Skip);
    assert_eq!(clock.code, Some(ConnectionTestCode::NoDateHeader));
}

#[tokio::test]
async fn precancelled_token_skips_everything_after_config() {
    let config = test_config("https://example.invalid");
    let tap = std::sync::Arc::new(acc_backend::BackendTrafficTap::new());
    let mut order = Vec::new();
    let mut on_step = |step: &StepResult| order.push(step.id);
    let cancel = CancellationToken::new();
    cancel.cancel();

    let report = run_connection_test(
        ConnectionTestInput {
            config: &config,
            country_code: "KR",
            store_id: "store-1",
            pc_id: "pc-1",
            sync: LocalSyncState {
                services_running: true,
                running_task_count: 2,
            },
            timeouts: test_timeouts(),
            traffic_tap: Some(tap_handle(&tap)),
        },
        cancel,
        &mut on_step,
    )
    .await;

    assert_eq!(step(&report, StepId::Config).status, StepStatus::Pass);
    assert_eq!(step(&report, StepId::Dns).status, StepStatus::Skip);
    assert_eq!(
        step(&report, StepId::Dns).code,
        Some(ConnectionTestCode::Cancelled)
    );
    assert_eq!(report.overall, Overall::Cancelled);
    assert!(report.steps.iter().any(|result| result.id == StepId::Sync));
}

#[tokio::test]
async fn dns_failure_skips_network_steps() {
    // A 70-octet label violates RFC 1035's 63-octet limit, so the resolver rejects it locally —
    // unlike a plain unresolvable name, this fails the same way with or without a real DNS
    // server reachable (some sandboxes hijack every other unknown name to a sinkhole address).
    let host = "a".repeat(70);
    let config = test_config(format!("https://{host}.invalid"));
    let (report, _order, _tap) = run(&config, "store-1", "pc-1").await;

    assert_eq!(step(&report, StepId::Dns).status, StepStatus::Fail);
    assert_eq!(
        step(&report, StepId::Dns).code,
        Some(ConnectionTestCode::DnsFailed)
    );
    assert_eq!(step(&report, StepId::Tcp).status, StepStatus::Skip);
    assert_eq!(step(&report, StepId::Sync).status, StepStatus::Pass);
}
