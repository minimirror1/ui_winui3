//! Local fault injection for the `http` feature: a real `HttpFetcher` walking real endpoints on
//! 127.0.0.1, one per failure kind. No external network: the DNS case uses a `.invalid` host,
//! which can never resolve (and is skipped where the resolver answers it anyway).
//!
//! Run with `cargo test -p acc-update --features http`.
#![cfg(feature = "http")]

// The ephemeral-key signer is shared with the unit tests rather than duplicated.
#[path = "../src/testkit.rs"]
mod testkit;

use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use acc_update::endpoints::{
    fetch_first_ok, manifest_sig_url, FetchError, Fetcher, Stage, MAX_MANIFEST_BYTES,
};
use acc_update::http::HttpFetcher;
use acc_update::signature::TrustedKeys;
use serde_json::json;
use testkit::{manifest_json, TestKey};

#[derive(Clone)]
enum Reply {
    Ok(Vec<u8>),
    Status(u16),
    /// Promises `claimed` bytes, sends `sent`, then closes.
    Truncated {
        claimed: usize,
        sent: Vec<u8>,
    },
    Redirect(String),
}

struct TestServer {
    port: u16,
    hits: Arc<Mutex<Vec<String>>>,
}

impl TestServer {
    /// `routes` is built from the bound port so redirects can point back at this server.
    fn start(routes: impl FnOnce(u16) -> HashMap<String, Reply>) -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let routes = Arc::new(routes(port));
        let hits = Arc::new(Mutex::new(Vec::new()));
        let hits_for_thread = Arc::clone(&hits);
        thread::spawn(move || {
            for stream in listener.incoming().flatten() {
                let routes = Arc::clone(&routes);
                let hits = Arc::clone(&hits_for_thread);
                thread::spawn(move || handle(stream, &routes, &hits));
            }
        });
        Self { port, hits }
    }

    fn url(&self, path: &str) -> String {
        format!("http://127.0.0.1:{}{path}", self.port)
    }

    fn hits(&self) -> Vec<String> {
        self.hits.lock().unwrap().clone()
    }
}

fn handle(mut stream: TcpStream, routes: &HashMap<String, Reply>, hits: &Mutex<Vec<String>>) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
    let mut request = Vec::new();
    let mut chunk = [0u8; 1024];
    loop {
        let n = match stream.read(&mut chunk) {
            Ok(0) | Err(_) => break,
            Ok(n) => n,
        };
        request.extend_from_slice(&chunk[..n]);
        // Anything that is not an HTTP GET (a TLS ClientHello) gets answered at once.
        if !request.starts_with(b"GET ") || request.windows(4).any(|w| w == b"\r\n\r\n") {
            break;
        }
    }

    let head: &[u8] = if request.starts_with(b"GET ") {
        let line = String::from_utf8_lossy(&request);
        let path = line.split_whitespace().nth(1).unwrap_or("/").to_owned();
        hits.lock().unwrap().push(path.clone());
        match routes.get(&path) {
            Some(Reply::Ok(body)) => {
                let _ = write!(
                    stream,
                    "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    body.len()
                );
                let _ = stream.write_all(body);
                return;
            }
            Some(Reply::Status(code)) => {
                let _ = write!(
                    stream,
                    "HTTP/1.1 {code} X\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                );
                return;
            }
            Some(Reply::Truncated { claimed, sent }) => {
                let _ = write!(
                    stream,
                    "HTTP/1.1 200 OK\r\nContent-Length: {claimed}\r\nConnection: close\r\n\r\n"
                );
                let _ = stream.write_all(sent);
                return;
            }
            Some(Reply::Redirect(to)) => {
                let _ = write!(stream, "HTTP/1.1 302 Found\r\nLocation: {to}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
                return;
            }
            None => b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
        }
    } else {
        b"HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
    };
    let _ = stream.write_all(head);
}

fn signed(key: &TestKey, version: &str, pub_date: &str) -> (Vec<u8>, Vec<u8>) {
    let mut value = manifest_json(version, None);
    value["pub_date"] = json!(pub_date);
    let body = value.to_string().into_bytes();
    let sig = key.sign(&body, "t").into_bytes();
    (body, sig)
}

fn serve(routes: &mut HashMap<String, Reply>, path: &str, body: Vec<u8>, sig: Vec<u8>) {
    routes.insert(path.to_owned(), Reply::Ok(body));
    routes.insert(format!("{path}.minisig"), Reply::Ok(sig));
}

/// RFC 6761: `.invalid` never resolves. Some sandboxes and captive resolvers answer every name
/// anyway; the Dns row then cannot happen, and connecting to whatever answered would leave the
/// machine, so it is left out.
fn invalid_host_fails_to_resolve() -> bool {
    use std::net::ToSocketAddrs;
    ("acc-update-test.invalid", 443).to_socket_addrs().is_err()
}

/// A port nothing is listening on: bound, noted, released.
fn closed_port() -> u16 {
    TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port()
}

fn fetcher() -> HttpFetcher {
    HttpFetcher::new(Duration::from_secs(5)).unwrap()
}

#[test]
fn walks_real_endpoints_in_order_and_classifies_each_failure() {
    let key = TestKey::generate();
    let stranger = TestKey::generate();
    let keys = TrustedKeys::parse(&[key.pubkey_tauri()]).unwrap();

    let server = TestServer::start(|_| {
        let mut routes = HashMap::new();
        routes.insert("/500/latest.json".to_owned(), Reply::Status(500));
        routes.insert(
            "/truncated/latest.json".to_owned(),
            Reply::Truncated {
                claimed: 5000,
                sent: b"{\"version\":".to_vec(),
            },
        );
        let (body, sig) = signed(&stranger, "1.1.20", "2026-11-20T02:00:00Z");
        serve(&mut routes, "/badsig/latest.json", body, sig);
        let junk = b"<html>captive portal</html>".to_vec();
        let junk_sig = key.sign(&junk, "t").into_bytes();
        serve(&mut routes, "/garbage/latest.json", junk, junk_sig);
        let (body, sig) = signed(&key, "1.1.19", "2026-01-01T00:00:00Z");
        serve(&mut routes, "/stale/latest.json", body, sig);
        let (body, sig) = signed(&key, "1.1.20", "2026-11-20T02:00:00Z");
        serve(&mut routes, "/ok/latest.json", body.clone(), sig.clone());
        serve(&mut routes, "/never/latest.json", body, sig);
        routes
    });

    // (endpoint, the stage it must be attributed to), in the order they are tried.
    let mut plan: Vec<(String, Stage)> = vec![(
        format!("http://127.0.0.1:{}/latest.json", closed_port()),
        Stage::Tcp, // connection refused
    )];
    if invalid_host_fails_to_resolve() {
        plan.push((
            "https://acc-update-test.invalid/latest.json".to_owned(),
            Stage::Dns,
        ));
    } else {
        eprintln!("resolver answers .invalid names; skipping the Dns row (the wording is covered by the classifier table test)");
    }
    plan.extend([
        // https to a plaintext server: the TLS handshake meets HTTP bytes.
        (
            format!("https://127.0.0.1:{}/tls/latest.json", server.port),
            Stage::Tls,
        ),
        (server.url("/404/latest.json"), Stage::Http),
        (server.url("/500/latest.json"), Stage::Http),
        (server.url("/truncated/latest.json"), Stage::Http), // body shorter than Content-Length
        (server.url("/badsig/latest.json"), Stage::Signature), // key outside the trusted set
        (server.url("/garbage/latest.json"), Stage::Manifest), // signed, but not a manifest
        (server.url("/stale/latest.json"), Stage::Manifest), // signed, but older than last accepted
    ]);

    let mut endpoints: Vec<String> = plan.iter().map(|(endpoint, _)| endpoint.clone()).collect();
    endpoints.push(server.url("/ok/latest.json"));
    endpoints.push(server.url("/never/latest.json"));

    let last_accepted = Some("2026-11-01T00:00:00Z".parse().unwrap());
    let got = fetch_first_ok(&fetcher(), &endpoints, &keys, last_accepted).unwrap();

    assert_eq!(got.endpoint, server.url("/ok/latest.json"));
    assert_eq!(got.signed.manifest.version.to_string(), "1.1.20");

    let seen: Vec<(String, Stage)> = got
        .failed_before
        .iter()
        .map(|a| (a.endpoint.clone(), a.stage))
        .collect();
    let details: Vec<&str> = got
        .failed_before
        .iter()
        .map(|a| a.detail.as_str())
        .collect();
    assert_eq!(seen, plan, "details: {details:#?}");
    for (attempt, status) in got
        .failed_before
        .iter()
        .filter(|a| a.endpoint.contains("/404/") || a.endpoint.contains("/500/"))
        .zip(["404", "500"])
    {
        assert!(attempt.detail.contains(status), "{}", attempt.detail);
    }

    // The endpoint after the winner was never contacted, and the winner's own signature was
    // fetched exactly once.
    let hits = server.hits();
    assert!(!hits.iter().any(|p| p.starts_with("/never")), "{hits:?}");
    assert_eq!(
        hits.iter()
            .filter(|p| *p == "/ok/latest.json.minisig")
            .count(),
        1
    );
}

#[test]
fn a_manifest_without_a_signature_file_is_a_signature_failure() {
    let key = TestKey::generate();
    let keys = TrustedKeys::parse(&[key.pubkey_tauri()]).unwrap();
    let server = TestServer::start(|_| {
        let mut routes = HashMap::new();
        let (body, _) = signed(&key, "1.1.20", "2026-11-20T02:00:00Z");
        routes.insert("/unsigned/latest.json".to_owned(), Reply::Ok(body));
        routes
    });

    let failure = fetch_first_ok(
        &fetcher(),
        &[server.url("/unsigned/latest.json")],
        &keys,
        None,
    )
    .unwrap_err();
    assert_eq!(failure.attempts.len(), 1);
    assert_eq!(failure.attempts[0].stage, Stage::Signature);
}

#[test]
fn fetcher_reports_status_and_enforces_its_redirect_and_size_rules() {
    let server = TestServer::start(|port| {
        let mut routes = HashMap::new();
        routes.insert("/ok".to_owned(), Reply::Ok(b"hello".to_vec()));
        routes.insert(
            "/to-ok".to_owned(),
            Reply::Redirect(format!("http://127.0.0.1:{port}/ok")),
        );
        routes.insert(
            "/to-plain-http".to_owned(),
            Reply::Redirect("http://updates.example.com/x".to_owned()),
        );
        routes.insert(
            "/at-limit".to_owned(),
            Reply::Ok(vec![b'x'; MAX_MANIFEST_BYTES]),
        );
        routes.insert(
            "/over-limit".to_owned(),
            Reply::Ok(vec![b'x'; MAX_MANIFEST_BYTES + 1]),
        );
        routes
    });
    let f = fetcher();

    assert_eq!(f.fetch(&server.url("/ok")).unwrap(), b"hello");
    // A redirect that stays on a permitted URL is followed.
    assert_eq!(f.fetch(&server.url("/to-ok")).unwrap(), b"hello");

    let err: FetchError = f.fetch(&server.url("/missing")).unwrap_err();
    assert_eq!((err.stage, err.status), (Stage::Http, Some(404)));

    // Never bounced onto plain http to a non-loopback host.
    let err = f.fetch(&server.url("/to-plain-http")).unwrap_err();
    assert_eq!(err.stage, Stage::Http);
    assert!(err.detail.contains("not allowed"), "{}", err.detail);
    assert!(
        !err.detail.contains("updates.example.com/x?"),
        "no URL echo with query strings"
    );

    assert_eq!(
        f.fetch(&server.url("/at-limit")).unwrap().len(),
        MAX_MANIFEST_BYTES
    );
    let err = f.fetch(&server.url("/over-limit")).unwrap_err();
    assert_eq!(err.stage, Stage::Http);
    assert!(err.detail.contains("exceeds"), "{}", err.detail);
}

#[test]
fn signature_url_helper_matches_what_the_server_sees() {
    let server = TestServer::start(|_| {
        let mut routes = HashMap::new();
        routes.insert(
            "/c/latest.json.minisig".to_owned(),
            Reply::Ok(b"sig".to_vec()),
        );
        routes
    });
    let sig_url = manifest_sig_url(&server.url("/c/latest.json")).unwrap();
    assert_eq!(fetcher().fetch(&sig_url).unwrap(), b"sig");
}
