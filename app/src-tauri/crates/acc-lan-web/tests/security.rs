//! Phase 5 hardening, end to end over real sockets: the whole API census for roles and CSRF, DNS
//! rebinding, asset path traversal, the security headers on every kind of answer, the lockout
//! schedule across a restart, the global slow-down, and WebSocket close codes and slots.

use std::net::{IpAddr, Ipv4Addr};
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use acc_lan_web::accounts::Accounts;
use acc_lan_web::dev::SimHost;
use acc_lan_web::server::{self, census, Access, Identity, Options, Server};
use acc_lan_web::{Clock, ManualClock, Role};
use futures_util::{SinkExt, StreamExt};
use reqwest::{Client, Method};
use serde_json::{json, Value};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::Message;

type Socket = tokio_tungstenite::WebSocketStream<tokio::net::TcpStream>;
/// What a refused request looks like: name, sends `X-ACC-Request`, extra headers, content type.
type Case<'a> = (&'a str, bool, Vec<(&'a str, String)>, &'a str);

const STAFF: &str = "1234";
const ADMIN: &str = "567890";

fn cheap() -> argon2::Params {
    argon2::Params::new(32, 1, 1, None).unwrap()
}

fn accounts(dir: &Path, clock: Arc<ManualClock>) -> Arc<Accounts> {
    Arc::new(Accounts::open_with_cost(dir, clock, cheap()))
}

fn start(accounts: Arc<Accounts>, clock: Arc<ManualClock>) -> Server {
    Server::start(
        &tokio::runtime::Handle::current(),
        server::bind(&[Ipv4Addr::LOCALHOST], &[0]).unwrap(),
        Arc::new(SimHost::default()),
        accounts,
        clock,
        Options {
            min_login_time: Duration::ZERO,
            ping_interval: Duration::from_millis(30),
            ..Options::default()
        },
        Identity {
            pc_number: 1,
            address: Some(Ipv4Addr::LOCALHOST),
            instance_id: "00000000000000000000000000000001".into(),
        },
    )
    .unwrap()
}

struct Rig {
    server: Server,
    accounts: Arc<Accounts>,
    clock: Arc<ManualClock>,
    client: Client,
    _dir: tempfile::TempDir,
}

impl Rig {
    async fn new() -> Self {
        Self::with_cost(cheap()).await
    }

    async fn with_cost(cost: argon2::Params) -> Self {
        let dir = tempfile::tempdir().unwrap();
        let clock = Arc::new(ManualClock::new(chrono::Utc::now()));
        let accounts = Arc::new(Accounts::open_with_cost(dir.path(), clock.clone(), cost));
        accounts.set_password(Role::Staff, STAFF).unwrap();
        accounts.set_password(Role::Admin, ADMIN).unwrap();
        let server = start(accounts.clone(), clock.clone());
        Self {
            server,
            accounts,
            clock,
            client: Client::new(),
            _dir: dir,
        }
    }

    fn url(&self, path: &str) -> String {
        format!("http://127.0.0.1:{}{path}", self.server.port)
    }

    fn origin(&self) -> String {
        format!("http://127.0.0.1:{}", self.server.port)
    }

    async fn login(&self, role: &str, secret: &str) -> reqwest::Response {
        login_with(&self.client, &self.url("/api/auth/login"), role, secret).await
    }

    async fn cookie(&self, role: &str) -> String {
        let response = self.login(role, if role == "staff" { STAFF } else { ADMIN }).await;
        assert_eq!(response.status(), 200);
        let cookie = response.headers()["set-cookie"].to_str().unwrap();
        cookie.split(';').next().unwrap().to_owned()
    }

    /// The request a well-behaved page would send for `sample`, with the given cookie.
    fn page_request(&self, method: &str, path: &str, upload: bool, cookie: &str) -> reqwest::RequestBuilder {
        let method = Method::from_bytes(method.as_bytes()).unwrap();
        let mut request = self
            .client
            .request(method.clone(), self.url(path))
            .header("X-ACC-Request", "1")
            .header("Origin", self.origin());
        if !cookie.is_empty() {
            request = request.header("Cookie", cookie);
        }
        if method == Method::POST || method == Method::PUT {
            request = if upload {
                request
                    .header("Content-Type", "application/octet-stream")
                    .body(vec![1u8, 2, 3])
            } else {
                request.json(&json!({}))
            };
        }
        request
    }

    async fn ws(&self, cookie: &str, origin: Option<&str>) -> Result<Socket, u16> {
        let mut request = format!("ws://127.0.0.1:{}/ws", self.server.port)
            .into_client_request()
            .unwrap();
        request.headers_mut().insert("Cookie", cookie.parse().unwrap());
        if let Some(origin) = origin {
            request.headers_mut().insert("Origin", origin.parse().unwrap());
        }
        let stream = tokio::net::TcpStream::connect((Ipv4Addr::LOCALHOST, self.server.port))
            .await
            .unwrap();
        match tokio_tungstenite::client_async(request, stream).await {
            Ok((socket, _)) => Ok(socket),
            Err(tokio_tungstenite::tungstenite::Error::Http(response)) => {
                Err(response.status().as_u16())
            }
            Err(error) => panic!("handshake: {error}"),
        }
    }
}

async fn login_with(client: &Client, url: &str, role: &str, secret: &str) -> reqwest::Response {
    client
        .post(url)
        .header("X-ACC-Request", "1")
        .json(&json!({ "role": role, "secret": secret }))
        .send()
        .await
        .unwrap()
}

/// Sends `head` as-is (no URL normalisation, any `Host`) and returns status, headers and body.
async fn raw(port: u16, head: &str) -> (u16, String, String) {
    let mut stream = tokio::net::TcpStream::connect((Ipv4Addr::LOCALHOST, port))
        .await
        .unwrap();
    stream.write_all(head.as_bytes()).await.unwrap();
    let mut bytes = Vec::new();
    let _ = tokio::time::timeout(Duration::from_secs(3), stream.read_to_end(&mut bytes)).await;
    let text = String::from_utf8_lossy(&bytes).into_owned();
    let (headers, body) = text.split_once("\r\n\r\n").unwrap_or((&text, ""));
    let status = headers
        .split(' ')
        .nth(1)
        .and_then(|code| code.parse().ok())
        .unwrap_or(0);
    (status, headers.to_ascii_lowercase(), body.to_owned())
}

fn get(path: &str, host: &str) -> String {
    format!("GET {path} HTTP/1.1\r\nHost: {host}\r\nConnection: close\r\n\r\n")
}

/// Close code of the next close frame, answering pings meanwhile.
async fn close_code(socket: &mut Socket) -> u16 {
    loop {
        let frame = tokio::time::timeout(Duration::from_secs(3), socket.next())
            .await
            .expect("no close frame")
            .expect("stream ended")
            .expect("socket error");
        match frame {
            Message::Close(Some(frame)) => return u16::from(frame.code),
            Message::Close(None) => return 1005,
            Message::Text(text) if text.contains(r#""t":"ping""#) => {
                let _ = socket.send(Message::text(r#"{"t":"pong"}"#)).await;
            }
            _ => {}
        }
    }
}

async fn hello(socket: &mut Socket) -> Value {
    let frame = tokio::time::timeout(Duration::from_secs(3), socket.next())
        .await
        .unwrap()
        .unwrap()
        .unwrap();
    serde_json::from_str(frame.to_text().unwrap()).unwrap()
}

/// Events that mean a refused request still did something.
fn side_effects(accounts: &Accounts) -> Vec<String> {
    accounts
        .audit_tail(10_000)
        .into_iter()
        .map(|entry| entry.event)
        .filter(|event| {
            event.starts_with("admin_")
                || ["motion_cmd", "stop_all", "logout", "session_ended_by"].contains(&event.as_str())
        })
        .collect()
}

#[tokio::test]
async fn staff_get_403_on_every_admin_route_and_nobody_gets_in_without_a_session() {
    let rig = Rig::new().await;
    let staff = rig.cookie("staff").await;
    // Logging out is staff's own right; do it last so the rest still runs with the session.
    let mut routes = census();
    routes.sort_by_key(|r| (r.method, r.path) == ("DELETE", "/api/auth/session"));
    let admin_routes = routes.iter().filter(|r| r.access == Access::Admin).count();
    assert!(admin_routes >= 32, "{admin_routes}");
    for sample in &routes {
        let label = format!("{} {}", sample.method, sample.path);
        let anonymous = rig
            .page_request(sample.method, sample.path, sample.upload, "")
            .send()
            .await
            .unwrap();
        let staffed = rig
            .page_request(sample.method, sample.path, sample.upload, &staff)
            .send()
            .await
            .unwrap();
        match sample.access {
            Access::Admin => {
                assert_eq!(anonymous.status(), 401, "{label} anonymous");
                assert_eq!(staffed.status(), 403, "{label} staff");
                let body: Value = staffed.json().await.unwrap();
                assert_eq!(body["error"], "forbidden", "{label}");
            }
            Access::Session => {
                assert_eq!(anonymous.status(), 401, "{label} anonymous");
                assert_ne!(staffed.status(), 403, "{label} staff");
                assert_ne!(staffed.status(), 401, "{label} staff");
            }
            Access::Public => {
                assert_ne!(anonymous.status(), 401, "{label}");
                assert_ne!(anonymous.status(), 403, "{label}");
            }
        }
    }
    // Staff's refused admin calls did nothing.
    let effects: Vec<String> = side_effects(&rig.accounts)
        .into_iter()
        .filter(|event| event.starts_with("admin_"))
        .collect();
    assert_eq!(effects, Vec::<String>::new());
    rig.server.shutdown().await;
}

#[tokio::test]
async fn every_state_change_needs_the_header_the_same_origin_and_its_body_type() {
    let rig = Rig::new().await;
    let admin = rig.cookie("admin").await;
    let changes: Vec<_> = census().into_iter().filter(|r| r.changes_state).collect();
    assert!(changes.len() >= 25, "{}", changes.len());
    for sample in &changes {
        let label = format!("{} {}", sample.method, sample.path);
        let cookie = if sample.access == Access::Public { "" } else { admin.as_str() };
        let method = Method::from_bytes(sample.method.as_bytes()).unwrap();
        let has_body = method == Method::POST || method == Method::PUT;
        let content_type = if sample.upload { "application/octet-stream" } else { "application/json" };
        let attempt = |header: bool, extra: &[(&str, String)], content_type: &str| {
            let mut request = rig.client.request(method.clone(), rig.url(sample.path));
            if !cookie.is_empty() {
                request = request.header("Cookie", cookie);
            }
            if header {
                request = request.header("X-ACC-Request", "1");
            }
            for (name, value) in extra {
                request = request.header(*name, value.as_str());
            }
            if has_body {
                request = request.header("Content-Type", content_type).body("{}");
            }
            request.send()
        };
        let own = rig.origin();
        let cases: Vec<Case> = vec![
            ("no X-ACC-Request", false, vec![("Origin", own.clone())], content_type),
            ("other page on the LAN", true, vec![("Origin", "http://192.168.0.99".into())], content_type),
            ("wallpaper QR page", true, vec![("Origin", format!("http://127.0.0.1:{}", 48123))], content_type),
            ("Origin null", true, vec![("Origin", "null".into())], content_type),
            ("cross-site fetch", true, vec![("Sec-Fetch-Site", "cross-site".into())], content_type),
            ("same-site, other port", true, vec![("Sec-Fetch-Site", "same-site".into())], content_type),
            ("foreign Referer", true, vec![("Referer", "http://192.168.0.99/x".into())], content_type),
        ];
        for (case, header, extra, content_type) in cases {
            let response = attempt(header, &extra, content_type).await.unwrap();
            assert_eq!(response.status(), 403, "{label}: {case}");
        }
        if has_body {
            // A form post (`text/plain`) or a JSON route fed a file body, and the reverse.
            let wrong = if sample.upload { "application/json" } else { "text/plain" };
            let response = attempt(true, &[("Origin", own.clone())], wrong).await.unwrap();
            assert_eq!(response.status(), 403, "{label}: {wrong}");
            let response = attempt(true, &[("Origin", own.clone())], "multipart/form-data; boundary=x")
                .await
                .unwrap();
            assert_eq!(response.status(), 403, "{label}: multipart");
        }
    }
    assert_eq!(side_effects(&rig.accounts), Vec::<String>::new());
    // The admin session survived all of it (the refused DELETEs did not log it out).
    let response = rig
        .client
        .get(rig.url("/api/auth/session"))
        .header("Cookie", &admin)
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), 200);
    rig.server.shutdown().await;
}

#[tokio::test]
async fn a_rebound_public_host_name_gets_nothing() {
    let rig = Rig::new().await;
    let port = rig.server.port;
    for path in ["/", "/assets/app.js", "/api/info", "/api/peer/identity"] {
        for host in ["evil.example.com", &format!("rebind.attacker.net:{port}"), "acc-01.local.evil.com"] {
            let (status, _, body) = raw(port, &get(path, host)).await;
            assert_eq!(status, 421, "{path} via {host}");
            assert!(body.contains("badHost"), "{body}");
        }
        for host in [
            format!("127.0.0.1:{port}"),
            format!("acc-01.local:{port}"),
            format!("store-pc:{port}"),
        ] {
            assert_eq!(raw(port, &get(path, &host)).await.0, 200, "{path} via {host}");
        }
    }
    // Missing Host (HTTP/1.0 style) is refused too.
    let (status, _, _) = raw(port, "GET /api/info HTTP/1.0\r\n\r\n").await;
    assert_eq!(status, 421);
    // A rebound login cannot even be tried.
    let body = r#"{"role":"admin","secret":"567890"}"#;
    let login = format!(
        "POST /api/auth/login HTTP/1.1\r\nHost: evil.example.com\r\nOrigin: http://evil.example.com\r\nX-ACC-Request: 1\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    assert_eq!(raw(port, &login).await.0, 421);
    assert!(rig.accounts.audit_tail(100).iter().all(|e| e.event != "login_ok"));
    rig.server.shutdown().await;
}

#[tokio::test]
async fn asset_paths_cannot_reach_files_outside_the_embedded_bundle() {
    let rig = Rig::new().await;
    let port = rig.server.port;
    let host = format!("127.0.0.1:{port}");
    let leaked = |body: &str| {
        body.contains("[package]") || body.contains("pub mod") || body.contains("root:x:0")
    };
    for path in [
        "/assets/../Cargo.toml",
        "/assets/..%2fCargo.toml",
        "/assets/%2e%2e/%2e%2e/Cargo.toml",
        "/assets/%2e%2e%2f%2e%2e%2fsrc%2flib.rs",
        "/assets//app.js",
        "/assets/./app.js",
        "/assets/app.js/../../src/lib.rs",
        "/assets/APP.JS",
        "/assets/app.js%00.txt",
        "/assets/..%5c..%5cCargo.toml",
        "/assets/mobile/app.js",
        "/assets/",
    ] {
        let (status, headers, body) = raw(port, &get(path, &host)).await;
        assert!(status == 404 || status == 400, "{path}: {status}");
        assert!(!leaked(&body), "{path}");
        if status == 404 {
            assert!(headers.contains("content-security-policy"), "{path}");
        }
    }
    // Everything outside /api and /assets is the page itself, never a file.
    for path in ["/../../etc/passwd", "/%2e%2e/%2e%2e/Cargo.toml", "/s/../../src/lib.rs", "/Cargo.toml"] {
        let (status, _, body) = raw(port, &get(path, &host)).await;
        assert_eq!(status, 200, "{path}");
        assert!(body.starts_with("<!doctype html>"), "{path}");
        assert!(!leaked(&body), "{path}");
    }
    // Device file paths have their own checks (tests/files_wallpaper.rs); an /api path with dot
    // segments is simply not a route.
    let (status, _, _) = raw(port, &get("/api/../assets/app.js", &host)).await;
    assert_eq!(status, 404);
    rig.server.shutdown().await;
}

#[tokio::test]
async fn every_kind_of_answer_carries_the_security_headers() {
    let rig = Rig::new().await;
    let staff = rig.cookie("staff").await;
    let etag = rig.client.get(rig.url("/assets/app.js")).send().await.unwrap().headers()["etag"].clone();
    let responses = vec![
        ("page", rig.client.get(rig.url("/")).send().await.unwrap()),
        ("asset", rig.client.get(rig.url("/assets/app.css")).send().await.unwrap()),
        ("304", rig.client.get(rig.url("/assets/app.js")).header("If-None-Match", etag).send().await.unwrap()),
        ("404", rig.client.get(rig.url("/assets/nope.js")).send().await.unwrap()),
        ("api", rig.client.get(rig.url("/api/info")).send().await.unwrap()),
        ("401", rig.client.get(rig.url("/api/state")).send().await.unwrap()),
        ("403", rig.client.get(rig.url("/api/audit")).header("Cookie", &staff).send().await.unwrap()),
        ("405", rig.client.patch(rig.url("/api/state")).send().await.unwrap()),
    ];
    for (kind, response) in responses {
        let headers = response.headers();
        for (name, value) in [
            ("x-content-type-options", "nosniff"),
            ("x-frame-options", "DENY"),
            ("referrer-policy", "same-origin"),
            ("cross-origin-opener-policy", "same-origin"),
            ("cross-origin-resource-policy", "same-origin"),
        ] {
            assert_eq!(headers.get(name).map(|v| v.to_str().unwrap()), Some(value), "{kind} {name}");
        }
        let csp = headers["content-security-policy"].to_str().unwrap();
        for directive in ["default-src 'none'", "script-src 'self'", "connect-src 'self' ws:", "frame-ancestors 'none'", "form-action 'none'"] {
            assert!(csp.contains(directive), "{kind}: {csp}");
        }
        assert!(!csp.contains("http") && !csp.contains("unsafe"), "{kind}: {csp}");
        assert!(headers.contains_key("permissions-policy"), "{kind}");
        let cache = headers["cache-control"].to_str().unwrap();
        assert!(cache == "no-store" || cache == "no-cache", "{kind}: {cache}");
    }
    // The session cookie is HttpOnly + SameSite=Strict, scoped to the role's lifetime.
    let response = rig.login("admin", ADMIN).await;
    let cookie = response.headers()["set-cookie"].to_str().unwrap();
    for part in ["HttpOnly", "SameSite=Strict", "Path=/", "Max-Age=1800"] {
        assert!(cookie.contains(part), "{cookie}");
    }
    rig.server.shutdown().await;
}

#[tokio::test]
async fn info_says_whether_this_phone_is_signed_in_without_a_401() {
    let rig = Rig::new().await;
    let anonymous: Value = rig.client.get(rig.url("/api/info")).send().await.unwrap().json().await.unwrap();
    assert_eq!(anonymous["signedIn"], false);
    let staff = rig.cookie("staff").await;
    let info = |cookie: String| {
        let request = rig.client.get(rig.url("/api/info")).header("Cookie", cookie);
        async move { request.send().await.unwrap().json::<Value>().await.unwrap() }
    };
    assert_eq!(info(staff.clone()).await["signedIn"], true);
    assert_eq!(info("acc_sid=forged".into()).await["signedIn"], false);
    rig.clock.advance(chrono::Duration::hours(12));
    assert_eq!(info(staff).await["signedIn"], false);
    rig.server.shutdown().await;
}

#[tokio::test]
async fn lockout_doubles_per_lockout_and_survives_a_restart() {
    let dir = tempfile::tempdir().unwrap();
    let clock = Arc::new(ManualClock::new(chrono::Utc::now()));
    let first = accounts(dir.path(), clock.clone());
    first.set_password(Role::Staff, STAFF).unwrap();
    let mut server = start(first.clone(), clock.clone());
    let client = Client::new();
    let mut url = format!("http://127.0.0.1:{}/api/auth/login", server.port);

    for (round, minutes) in [5i64, 10, 20, 40, 60, 60].into_iter().enumerate() {
        for left in (1..5).rev() {
            let response = login_with(&client, &url, "staff", "0000").await;
            assert_eq!(response.status(), 401, "round {round}");
            let body: Value = response.json().await.unwrap();
            assert_eq!(body, json!({"error": "invalid", "attemptsLeft": left}));
        }
        let locked = login_with(&client, &url, "staff", "0000").await;
        assert_eq!(locked.status(), 423, "round {round}");
        assert_eq!(locked.headers()["retry-after"], (minutes * 60).to_string().as_str());
        let body: Value = locked.json().await.unwrap();
        assert_eq!(body["retryAfterSec"], minutes * 60, "round {round}");
        assert_eq!(body["lockMinutes"], minutes);
        assert_eq!(body["attemptsLeft"], 0);
        // Even the right PIN is refused while locked.
        assert_eq!(login_with(&client, &url, "staff", STAFF).await.status(), 423);

        if round == 1 {
            // ACC2 restarts in the middle of a lockout: it is still there, with the same end.
            server.shutdown().await;
            let reopened = accounts(dir.path(), clock.clone());
            server = start(reopened.clone(), clock.clone());
            url = format!("http://127.0.0.1:{}/api/auth/login", server.port);
            let still = login_with(&client, &url, "staff", STAFF).await;
            assert_eq!(still.status(), 423);
            let body: Value = still.json().await.unwrap();
            assert_eq!(body["retryAfterSec"], minutes * 60);
            assert_eq!(reopened.lockouts().len(), 1);
        }
        clock.advance(chrono::Duration::minutes(minutes) - chrono::Duration::seconds(1));
        assert_eq!(login_with(&client, &url, "staff", STAFF).await.status(), 423);
        clock.advance(chrono::Duration::seconds(1));
    }
    // After the last lockout ran out the right PIN works and starts over.
    assert_eq!(login_with(&client, &url, "staff", STAFF).await.status(), 200);
    assert_eq!(
        login_with(&client, &url, "staff", "0000").await.json::<Value>().await.unwrap()["attemptsLeft"],
        4
    );
    let lockouts = first
        .audit_tail(1000)
        .into_iter()
        .filter(|e| e.event == "lockout")
        .count();
    // `first` reads the same file the restarted server appends to.
    assert_eq!(lockouts, 6);
    server.shutdown().await;
}

#[tokio::test]
async fn a_guessing_flood_from_many_addresses_slows_the_role_down() {
    let rig = Rig::new().await;
    let url = rig.url("/api/auth/login");
    let from = |last: u8| {
        Client::builder()
            .local_address(IpAddr::V4(Ipv4Addr::new(127, 0, 0, last)))
            .build()
            .unwrap()
    };
    // 7 phones × 3 wrong PINs: nobody is locked out on their own, but 21 failures in a minute.
    for last in 2..9 {
        let client = from(last);
        for _ in 0..3 {
            let status = login_with(&client, &url, "admin", "000000").await.status();
            assert!(status == 401 || status == 429, "{status}");
        }
    }
    let throttled = login_with(&from(20), &url, "admin", ADMIN).await;
    assert_eq!(throttled.status(), 429);
    assert_eq!(throttled.headers()["retry-after"], "60");
    assert_eq!(throttled.json::<Value>().await.unwrap()["error"], "tooMany");
    // Only that role.
    assert_eq!(login_with(&from(20), &url, "staff", STAFF).await.status(), 200);
    rig.clock.advance(chrono::Duration::seconds(60));
    assert_eq!(login_with(&from(20), &url, "admin", ADMIN).await.status(), 200);
    rig.server.shutdown().await;
}

#[tokio::test]
async fn websocket_origin_close_codes_and_the_sixteen_client_limit() {
    let rig = Rig::new().await;
    let staff = rig.cookie("staff").await;
    let own = rig.origin();

    // Cross-site WebSocket hijacking: another page's Origin (or fetch metadata) is refused.
    assert_eq!(rig.ws(&staff, Some("http://192.168.0.99")).await.err(), Some(403));
    assert_eq!(rig.ws(&staff, Some("http://127.0.0.1:48123")).await.err(), Some(403));
    assert_eq!(rig.ws("acc_sid=nope", Some(&own)).await.err(), Some(401));

    // 16 at once; the 17th gets 4429; when one leaves, the next phone gets in.
    let mut clients = Vec::new();
    for _ in 0..16 {
        let mut socket = rig.ws(&staff, Some(&own)).await.unwrap();
        assert_eq!(hello(&mut socket).await["t"], "hello");
        clients.push(socket);
    }
    let mut excess = rig.ws(&staff, Some(&own)).await.unwrap();
    assert_eq!(close_code(&mut excess).await, 4429);
    let mut leaving = clients.pop().unwrap();
    leaving.close(None).await.unwrap();
    while leaving.next().await.is_some() {}
    let mut admitted = None;
    for _ in 0..50 {
        let mut socket = rig.ws(&staff, Some(&own)).await.unwrap();
        let first = tokio::time::timeout(Duration::from_secs(3), socket.next()).await.unwrap();
        if let Some(Ok(Message::Text(text))) = first {
            assert!(text.contains(r#""t":"hello""#), "{text}");
            admitted = Some(socket);
            break;
        }
        tokio::time::sleep(Duration::from_millis(40)).await;
    }
    clients.push(admitted.expect("a freed slot is reused"));
    assert_eq!(rig.server.ws_clients(), 16);

    // An admin ends one staff phone's session (`4404` for every socket of that session).
    let admin = rig.cookie("admin").await;
    let staff_id: Value = rig
        .client
        .get(rig.url("/api/auth/session"))
        .header("Cookie", &staff)
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let ended = rig
        .client
        .delete(rig.url(&format!("/api/sessions/{}", staff_id["sessionId"].as_str().unwrap())))
        .header("Cookie", &admin)
        .header("X-ACC-Request", "1")
        .header("Origin", &own)
        .send()
        .await
        .unwrap();
    assert_eq!(ended.status(), 204);
    for mut socket in clients {
        assert_eq!(close_code(&mut socket).await, 4404);
    }

    // The admin's own 30 minutes run out: `4401`, and the cookie is cleared on the next request.
    let mut admin_socket = rig.ws(&admin, Some(&own)).await.unwrap();
    assert_eq!(hello(&mut admin_socket).await["t"], "hello");
    rig.clock.advance(chrono::Duration::minutes(30));
    assert_eq!(close_code(&mut admin_socket).await, 4401);
    let expired = rig
        .client
        .get(rig.url("/api/state"))
        .header("Cookie", &admin)
        .send()
        .await
        .unwrap();
    assert_eq!(expired.status(), 401);
    assert!(expired.headers()["set-cookie"].to_str().unwrap().contains("Max-Age=0"));
    assert_eq!(rig.ws(&admin, Some(&own)).await.err(), Some(401));

    // Logout closes normally; the server stopping says `4001`.
    let staff = rig.cookie("staff").await;
    let mut socket = rig.ws(&staff, Some(&own)).await.unwrap();
    assert_eq!(hello(&mut socket).await["t"], "hello");
    let logout = rig
        .client
        .delete(rig.url("/api/auth/session"))
        .header("Cookie", &staff)
        .header("X-ACC-Request", "1")
        .header("Origin", &own)
        .send()
        .await
        .unwrap();
    assert_eq!(logout.status(), 204);
    assert_eq!(close_code(&mut socket).await, 1000);

    let staff = rig.cookie("staff").await;
    let mut socket = rig.ws(&staff, Some(&own)).await.unwrap();
    assert_eq!(hello(&mut socket).await["t"], "hello");
    let audit: Vec<String> = rig.accounts.audit_tail(1000).into_iter().map(|e| e.event).collect();
    assert!(audit.contains(&"session_expired".to_owned()), "{audit:?}");
    assert!(audit.contains(&"session_ended_by".to_owned()), "{audit:?}");
    let stopping = tokio::spawn(rig.server.shutdown());
    assert_eq!(close_code(&mut socket).await, 4001);
    stopping.await.unwrap();
}

// ── Concurrent guessing ──
//
// A slow hash keeps every request of a burst in flight at the same time.

async fn slow_rig() -> Rig {
    Rig::with_cost(argon2::Params::new(4096, 3, 1, None).unwrap()).await
}

/// Sends every `(client, secret)` login at once and returns the status codes in the same order.
async fn burst(url: &str, role: &str, logins: Vec<(Client, &str)>) -> Vec<u16> {
    futures_util::future::join_all(logins.into_iter().map(|(client, secret)| async move {
        login_with(&client, url, role, secret)
            .await
            .status()
            .as_u16()
    }))
    .await
}

fn count(statuses: &[u16], status: u16) -> usize {
    statuses.iter().filter(|s| **s == status).count()
}

fn counted_failures(accounts: &Accounts) -> usize {
    accounts
        .audit_tail(1000)
        .into_iter()
        .filter(|e| e.event == "login_fail" || e.event == "lockout")
        .count()
}

#[tokio::test]
async fn a_burst_of_wrong_pins_gets_only_five_guesses() {
    let rig = slow_rig().await;
    let url = rig.url("/api/auth/login");
    let logins = (0..30).map(|_| (rig.client.clone(), "0000")).collect();
    let statuses = burst(&url, "staff", logins).await;
    assert_eq!(count(&statuses, 401), 4, "{statuses:?}");
    assert_eq!(count(&statuses, 423), 26, "{statuses:?}");
    assert_eq!(counted_failures(&rig.accounts), 5);
    let right = rig.login("staff", STAFF).await;
    assert_eq!(right.status(), 423);
    assert!(!right.headers().contains_key("set-cookie"));
    rig.server.shutdown().await;
}

#[tokio::test]
async fn a_burst_from_many_addresses_cannot_outrun_the_role_slow_down() {
    let rig = slow_rig().await;
    let url = rig.url("/api/auth/login");
    let logins = (2..12)
        .flat_map(|last| {
            let client = Client::builder()
                .local_address(IpAddr::V4(Ipv4Addr::new(127, 0, 0, last)))
                .build()
                .unwrap();
            std::iter::repeat_n((client, "000000"), 4)
        })
        .collect();
    let statuses = burst(&url, "admin", logins).await;
    assert_eq!(count(&statuses, 401), 21, "{statuses:?}");
    assert_eq!(count(&statuses, 429), 19, "{statuses:?}");
    assert_eq!(counted_failures(&rig.accounts), 21);
    rig.server.shutdown().await;
}

type Hold = (
    tokio::sync::oneshot::Sender<()>,
    std::sync::mpsc::Receiver<()>,
);

/// Holds its next reader until released. A login reads the accounts' clock first for the lockout
/// check, so this stops a guess that is already under way.
#[derive(Default)]
struct HeldClock(Mutex<Option<Hold>>);

impl Clock for HeldClock {
    fn now(&self) -> chrono::DateTime<chrono::Utc> {
        let hold = self.0.lock().unwrap().take();
        if let Some((reached, release)) = hold {
            let _ = reached.send(());
            // Bounded, so a failing test ends instead of hanging the runtime on this thread.
            let _ = release.recv_timeout(Duration::from_secs(10));
        }
        chrono::Utc::now()
    }
}

#[tokio::test]
async fn a_guess_counts_even_when_the_phone_hangs_up() {
    let dir = tempfile::tempdir().unwrap();
    let held = Arc::new(HeldClock::default());
    let accounts = Arc::new(Accounts::open_with_cost(dir.path(), held.clone(), cheap()));
    accounts.set_password(Role::Staff, STAFF).unwrap();
    let server = start(accounts, Arc::new(ManualClock::new(chrono::Utc::now())));
    let (reached, in_guess) = tokio::sync::oneshot::channel();
    let (release, released) = std::sync::mpsc::channel();
    *held.0.lock().unwrap() = Some((reached, released));

    let body = json!({ "role": "staff", "secret": "0000" }).to_string();
    let mut phone = tokio::net::TcpStream::connect((Ipv4Addr::LOCALHOST, server.port))
        .await
        .unwrap();
    let request = format!(
        "POST /api/auth/login HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nX-ACC-Request: 1\r\n\
         Content-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}",
        server.port,
        body.len()
    );
    phone.write_all(request.as_bytes()).await.unwrap();
    tokio::time::timeout(Duration::from_secs(10), in_guess)
        .await
        .unwrap()
        .unwrap();
    // Hang up mid-guess. The server closing without an answer shows it has dropped the request.
    phone.shutdown().await.unwrap();
    let mut answer = Vec::new();
    tokio::time::timeout(Duration::from_secs(10), phone.read_to_end(&mut answer))
        .await
        .unwrap()
        .unwrap();
    assert!(answer.is_empty());
    release.send(()).unwrap();

    // The next guess waits for the abandoned one, which used up one of the five tries.
    let url = format!("http://127.0.0.1:{}/api/auth/login", server.port);
    let body: Value = login_with(&Client::new(), &url, "staff", "0000")
        .await
        .json()
        .await
        .unwrap();
    assert_eq!(body["attemptsLeft"], 3);
    server.shutdown().await;
}

#[tokio::test]
async fn a_burst_of_right_pins_all_get_in() {
    let rig = slow_rig().await;
    let url = rig.url("/api/auth/login");
    let logins = (0..8).map(|_| (rig.client.clone(), STAFF)).collect();
    assert_eq!(burst(&url, "staff", logins).await, vec![200; 8]);
    rig.server.shutdown().await;
}
