use acc_lan_web::{
    accounts::Accounts,
    dev::SimHost,
    host::{Actor, Host, MotionAction},
    hub::{CatchUp, Hub},
    peers::Peer,
    server::{self, Identity, Options, Server},
    ManualClock, Role,
};
use futures_util::{SinkExt, StreamExt};
use reqwest::{Client, Method};
use serde_json::{json, Value};
use std::{
    net::{Ipv4Addr, TcpListener},
    sync::Arc,
    time::Duration,
};
use tokio_tungstenite::tungstenite::{client::IntoClientRequest, Message};

struct Rig {
    server: Server,
    accounts: Arc<Accounts>,
    clock: Arc<ManualClock>,
    client: Client,
    _dir: tempfile::TempDir,
}
impl Rig {
    async fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let clock = Arc::new(ManualClock::new(chrono::Utc::now()));
        let accounts = Arc::new(Accounts::open_with_cost(
            dir.path(),
            clock.clone(),
            argon2::Params::new(32, 1, 1, None).unwrap(),
        ));
        accounts.set_password(Role::Staff, "1234").unwrap();
        accounts.set_password(Role::Admin, "567890").unwrap();
        let server = Server::start(
            &tokio::runtime::Handle::current(),
            server::bind(&[Ipv4Addr::LOCALHOST], &[0]).unwrap(),
            Arc::new(SimHost::default()),
            accounts.clone(),
            clock.clone(),
            Options {
                min_login_time: Duration::ZERO,
                ping_interval: Duration::from_millis(30),
                initial_peers: vec![Peer::new(2, Ipv4Addr::new(127, 0, 0, 2), 48122, "peer-02")],
                ..Options::default()
            },
            Identity {
                pc_number: 1,
                address: Some(Ipv4Addr::LOCALHOST),
                instance_id: "00000000000000000000000000000001".into(),
            },
        )
        .unwrap();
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
    async fn login(&self, role: &str, secret: &str) -> reqwest::Response {
        self.client
            .post(self.url("/api/auth/login"))
            .header("X-ACC-Request", "1")
            .json(&json!({"role":role,"secret":secret}))
            .send()
            .await
            .unwrap()
    }
    async fn cookie(&self, role: &str) -> String {
        let response = self
            .login(role, if role == "staff" { "1234" } else { "567890" })
            .await;
        assert_eq!(response.status(), 200);
        let cookie = response.headers()["set-cookie"].to_str().unwrap();
        assert!(cookie.contains("HttpOnly") && cookie.contains("SameSite=Strict"));
        cookie.split(';').next().unwrap().into()
    }
    async fn request(
        &self,
        method: Method,
        path: &str,
        cookie: &str,
        body: Value,
    ) -> reqwest::Response {
        self.client
            .request(method, self.url(path))
            .header("Cookie", cookie)
            .header("X-ACC-Request", "1")
            .json(&body)
            .send()
            .await
            .unwrap()
    }
    async fn ws(
        &self,
        cookie: &str,
        query: &str,
    ) -> tokio_tungstenite::WebSocketStream<tokio::net::TcpStream> {
        let mut request = format!("ws://127.0.0.1:{}/ws{query}", self.server.port)
            .into_client_request()
            .unwrap();
        request
            .headers_mut()
            .insert("Cookie", cookie.parse().unwrap());
        let stream = tokio::net::TcpStream::connect((Ipv4Addr::LOCALHOST, self.server.port))
            .await
            .unwrap();
        tokio_tungstenite::client_async(request, stream)
            .await
            .unwrap()
            .0
    }
}
#[tokio::test]
async fn peers_api_requires_a_session_and_exposes_discovery_fields() {
    let rig = Rig::new().await;
    assert_eq!(rig.client.get(rig.url("/api/peers")).send().await.unwrap().status(), 401);
    let cookie = rig.cookie("staff").await;
    let body: Value = rig.request(Method::GET, "/api/peers", &cookie, json!({})).await.json().await.unwrap();
    assert_eq!(body["peers"][0]["pc"], 2);
    assert_eq!(body["peers"][0]["port"], 48122);
    assert!(body["peers"][0].get("id").is_some());
}
async fn message(ws: &mut tokio_tungstenite::WebSocketStream<tokio::net::TcpStream>) -> Value {
    loop {
        let frame = tokio::time::timeout(Duration::from_secs(2), ws.next())
            .await
            .unwrap()
            .unwrap()
            .unwrap();
        if let Message::Text(text) = frame {
            let v: Value = serde_json::from_str(&text).unwrap();
            if v["t"] == "ping" {
                ws.send(Message::text(r#"{"t":"pong"}"#)).await.unwrap();
            } else {
                return v;
            }
        }
    }
}
#[tokio::test]
async fn router_auth_matrix_and_security_headers() {
    let rig = Rig::new().await;
    let public = rig.client.get(rig.url("/api/info")).send().await.unwrap();
    assert_eq!(public.status(), 200);
    assert_eq!(public.headers()["cache-control"], "no-store");
    assert_eq!(public.headers()["x-frame-options"], "DENY");
    assert_eq!(public.headers()["x-content-type-options"], "nosniff");
    assert!(public.headers()["content-security-policy"]
        .to_str()
        .unwrap()
        .contains("script-src 'self'"));
    let staff = rig.cookie("staff").await;
    let admin = rig.cookie("admin").await;
    for (method, path, staff_code, admin_code) in [
        (Method::GET, "/api/auth/session", 200, 200),
        (Method::GET, "/api/state", 200, 200),
        (Method::GET, "/api/devices/1/motions", 200, 200),
        (Method::POST, "/api/devices/1/motion", 200, 200),
        (Method::POST, "/api/stop-all", 200, 200),
        (Method::GET, "/api/sessions", 403, 200),
        (Method::DELETE, "/api/sessions/missing", 403, 404),
        (Method::GET, "/api/devices/1", 403, 200),
        (Method::POST, "/api/devices/1/power", 403, 200),
        (Method::POST, "/api/devices/scan", 403, 200),
        (Method::GET, "/api/schedule", 403, 200),
        (Method::PUT, "/api/schedule", 403, 200),
        (Method::GET, "/api/schedule/overrides", 403, 200),
        (Method::PUT, "/api/schedule/overrides", 403, 200),
        (Method::POST, "/api/schedule/compare", 403, 200),
        (Method::POST, "/api/schedule/sync", 403, 200),
        (Method::GET, "/api/audit", 403, 200),
        (Method::GET, "/api/store", 403, 200),
        (Method::POST, "/api/store/test", 403, 200),
        (Method::POST, "/api/connection/reconnect", 403, 200),
    ] {
        for (cookie, expected) in [
            ("", 401),
            (staff.as_str(), staff_code),
            (admin.as_str(), admin_code),
        ] {
            let r = rig
                .request(
                    method.clone(),
                    path,
                    cookie,
                    json!({"cmdId":path.replace('/', "_"), "action":"play"}),
                )
                .await;
            assert_eq!(r.status().as_u16(), expected, "{method} {path}");
        }
    }
    let bad_origin = rig
        .client
        .post(rig.url("/api/stop-all"))
        .header("Cookie", &staff)
        .header("Origin", "http://other.local")
        .header("X-ACC-Request", "1")
        .json(&json!({"cmdId":"csrf"}))
        .send()
        .await
        .unwrap();
    assert_eq!(bad_origin.status(), 403);
    let no_header = rig
        .client
        .post(rig.url("/api/auth/login"))
        .json(&json!({"role":"staff","secret":"1234"}))
        .send()
        .await
        .unwrap();
    assert_eq!(no_header.status(), 403);
    let asset = rig
        .client
        .get(rig.url("/assets/app.js"))
        .send()
        .await
        .unwrap();
    assert_eq!(asset.status(), 200);
    let etag = asset.headers()["etag"].clone();
    assert_eq!(
        rig.client
            .get(rig.url("/assets/app.js"))
            .header("If-None-Match", etag)
            .send()
            .await
            .unwrap()
            .status(),
        304
    );
    rig.server.shutdown().await;
}

#[tokio::test]
async fn admin_schedule_and_date_overrides_round_trip() {
    let rig = Rig::new().await;
    let admin = rig.cookie("admin").await;
    let schedule = json!({"weekly":[{"day":"mon","open":"09:00","close":"18:00","closed":false}]});
    assert_eq!(rig.request(Method::PUT, "/api/schedule", &admin, schedule).await.status(), 200);
    let got: Value = rig.request(Method::GET, "/api/schedule", &admin, json!({})).await.json().await.unwrap();
    assert_eq!(got["weekly"][0]["open"], "09:00");
    let overrides = json!({"overrides":[{"date":"2027-12-25","closed":true,"reason":"holiday"}]});
    assert_eq!(rig.request(Method::PUT, "/api/schedule/overrides", &admin, overrides).await.status(), 200);
    let got: Value = rig.request(Method::GET, "/api/schedule/overrides", &admin, json!({})).await.json().await.unwrap();
    assert_eq!(got["overrides"][0]["date"], "2027-12-25");
}
#[tokio::test]
async fn login_lockout_and_absolute_ttl() {
    let rig = Rig::new().await;
    for _ in 0..4 {
        assert_eq!(rig.login("staff", "0000").await.status(), 401);
    }
    assert_eq!(rig.login("staff", "0000").await.status(), 423);
    assert_eq!(rig.login("staff", "1234").await.status(), 423);
    rig.clock.advance(chrono::Duration::minutes(5));
    let staff = rig.cookie("staff").await;
    let admin = rig.cookie("admin").await;
    rig.clock.advance(chrono::Duration::minutes(30));
    assert_eq!(
        rig.request(Method::GET, "/api/state", &admin, Value::Null)
            .await
            .status(),
        401
    );
    assert_eq!(
        rig.request(Method::GET, "/api/state", &staff, Value::Null)
            .await
            .status(),
        200
    );
    rig.clock.advance(chrono::Duration::hours(12));
    assert_eq!(
        rig.request(Method::GET, "/api/state", &staff, Value::Null)
            .await
            .status(),
        401
    );
    rig.server.shutdown().await;
}
#[tokio::test]
async fn command_idempotency_and_websocket_replay() {
    let rig = Rig::new().await;
    let cookie = rig.cookie("staff").await;
    let mut ws = rig.ws(&cookie, "").await;
    let hello = message(&mut ws).await;
    assert_eq!(hello["t"], "hello");
    let snapshot = message(&mut ws).await;
    assert_eq!(snapshot["t"], "snapshot");
    let cmd = json!({"cmdId":"same-id","action":"pause"});
    let (a, b) = tokio::join!(
        rig.request(Method::POST, "/api/devices/1/motion", &cookie, cmd.clone()),
        rig.request(Method::POST, "/api/devices/1/motion", &cookie, cmd)
    );
    let a: Value = a.json().await.unwrap();
    assert_eq!(a, b.json::<Value>().await.unwrap());
    assert_eq!(
        rig.accounts
            .audit_tail(100)
            .iter()
            .filter(|e| e.event == "motion_cmd")
            .count(),
        1
    );
    let mut command = message(&mut ws).await;
    while command["kind"] != "command" {
        command = message(&mut ws).await;
    }
    ws.close(None).await.unwrap();
    let query = format!(
        "?since={}&start={}",
        snapshot["seq"],
        hello["serverStartId"].as_str().unwrap()
    );
    let mut ws = rig.ws(&cookie, &query).await;
    assert_eq!(message(&mut ws).await["t"], "hello");
    let mut replay = message(&mut ws).await;
    while replay["kind"] != "command" {
        assert_ne!(replay["t"], "snapshot");
        replay = message(&mut ws).await;
    }
    assert_eq!(replay, command);
    rig.accounts.set_password(Role::Staff, "4321").unwrap();
    loop {
        if let Message::Close(Some(frame)) = tokio::time::timeout(Duration::from_secs(2), ws.next())
            .await
            .unwrap()
            .unwrap()
            .unwrap()
        {
            assert_eq!(u16::from(frame.code), 4403);
            break;
        }
    }
    rig.server.shutdown().await;
}
#[tokio::test]
async fn websocket_limit_and_session_end() {
    let rig = Rig::new().await;
    let cookie = rig.cookie("staff").await;
    let mut clients = Vec::new();
    for _ in 0..16 {
        let mut ws = rig.ws(&cookie, "").await;
        assert_eq!(message(&mut ws).await["t"], "hello");
        clients.push(ws);
    }
    let mut excess = rig.ws(&cookie, "").await;
    let Message::Close(Some(frame)) = excess.next().await.unwrap().unwrap() else {
        panic!("expected close")
    };
    assert_eq!(u16::from(frame.code), 4429);
    rig.accounts.end_all_sessions(4404);
    for mut client in clients {
        loop {
            if let Message::Close(Some(frame)) = client.next().await.unwrap().unwrap() {
                assert_eq!(u16::from(frame.code), 4404);
                break;
            }
        }
    }
    rig.server.shutdown().await;
}
#[test]
fn occupied_port_falls_back_and_releases_listeners() {
    let occupied = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
    let port = occupied.local_addr().unwrap().port();
    let bound = server::bind(&[Ipv4Addr::LOCALHOST], &[port, 0]).unwrap();
    assert_eq!(bound.skipped.len(), 1);
    assert_eq!(bound.fallback_from(), Some(port));
    let address = bound.listeners[0].local_addr().unwrap();
    drop(bound);
    assert!(TcpListener::bind(address).is_ok());
}
#[test]
fn replay_overflow_and_wrong_start_require_snapshot() {
    let hub = Hub::new(
        SimHost::default().state(),
        Arc::new(acc_lan_web::SystemClock),
    );
    for _ in 0..501 {
        hub.event("command", &Actor::Pc, json!({}));
    }
    assert!(matches!(
        hub.attach(Some(0), Some(hub.start_id())).catch_up,
        CatchUp::Snapshot { .. }
    ));
    assert!(matches!(
        hub.attach(Some(500), Some("old")).catch_up,
        CatchUp::Snapshot { .. }
    ));
    assert!(
        matches!(hub.attach(Some(500), Some(hub.start_id())).catch_up, CatchUp::Replay(v) if v.len() == 1)
    );
}
struct WallpaperHost;
impl acc_wallpaper::Host for WallpaperHost {
    fn pc_name(&self) -> String {
        "test".into()
    }
    fn monitor(&self) -> acc_wallpaper::Monitor {
        acc_wallpaper::Monitor {
            width: 800,
            height: 600,
        }
    }
    fn apply(
        &self,
        _: acc_wallpaper::RgbImage,
        _: usize,
    ) -> Result<(), acc_wallpaper::WallpaperError> {
        Ok(())
    }
    fn session_changed(&self) {}
}
#[tokio::test(flavor = "multi_thread")]
async fn wallpaper_48123_and_lan_server_are_independent() {
    let rig = Rig::new().await;
    let runtime = tokio::runtime::Handle::current();
    let wallpaper = acc_wallpaper::upload::Server::start(
        &runtime,
        (Ipv4Addr::LOCALHOST, 48123).into(),
        Duration::from_secs(600),
        Arc::new(WallpaperHost),
    )
    .unwrap();
    let page = rig
        .client
        .get(format!(
            "http://127.0.0.1:48123/u/{}",
            wallpaper.session.token()
        ))
        .send()
        .await
        .unwrap();
    assert_eq!(page.status(), 200);
    let cookie = rig.cookie("staff").await;
    assert_eq!(
        rig.request(
            Method::POST,
            "/api/stop-all",
            &cookie,
            json!({"cmdId":"stop"})
        )
        .await
        .status(),
        200
    );
    rig.server.shutdown().await;
    assert!(rig
        .client
        .get("http://127.0.0.1:48123/")
        .send()
        .await
        .is_ok());
    tokio::task::spawn_blocking(move || wallpaper.stop(&runtime))
        .await
        .unwrap();
}
#[tokio::test]
async fn simulated_stop_all_continues_after_offline_device() {
    let host = SimHost::default();
    host.motion(1, MotionAction::Play, Actor::Pc).await.unwrap();
    let outcome = host.stop_all(Actor::Pc).await.unwrap();
    assert_eq!(outcome.succeeded, [1, 2]);
    assert_eq!(outcome.failed, [3]);
    assert_eq!(host.state().devices[0].motion_state, "Stopped");
}

#[tokio::test]
async fn pc_and_web_share_last_command_wins_queue() {
    let host = SimHost::default();
    let bus = host.command_bus();
    let actor = Actor::Web {
        role: Role::Staff,
        label: "phone".into(),
        session_id: "s1".into(),
    };
    let (first, gate) = bus.enqueue(1, &Actor::Pc);
    let turn = gate.lock().await;
    let (second, _) = bus.enqueue(1, &actor);
    let (third, _) = bus.enqueue(1, &Actor::Pc);
    assert!(bus.still_latest(1, first).is_err());
    assert_eq!(bus.still_latest(1, second).unwrap_err(), Actor::Pc);
    assert!(bus.still_latest(1, third).is_ok());
    drop(turn);
}

#[tokio::test]
async fn lifecycle_requires_firewall_before_binding_and_disable_ends_sessions() {
    let dir = tempfile::tempdir().unwrap();
    let system = Arc::new(acc_winperm::SimulatedSystem::default());
    let service = acc_lan_web::service::Service::new(
        dir.path(),
        Arc::new(SimHost::default()),
        system.clone(),
    );
    let settings = acc_lan_web::Settings {
        enabled: true,
        ..Default::default()
    };
    assert_eq!(
        service.configure(settings.clone()).await.unwrap().phase,
        "needsFirewall"
    );
    assert!(system.state().prompts.is_empty());
    assert!(service.allow_firewall().unwrap().lets_the_phone_in());
    assert_eq!(system.state().prompts.len(), 1);
    assert!(system.state().prompts[0].firewall_port.is_none());
    assert_eq!(
        service.configure(settings.clone()).await.unwrap().phase,
        "running"
    );
    let (_, session) = service
        .accounts
        .create_session(
            Role::Staff,
            acc_lan_web::auth::session::Client {
                ip: Ipv4Addr::LOCALHOST.into(),
                user_agent: "test".into(),
                label: "test".into(),
            },
        )
        .unwrap();
    assert!(service
        .accounts
        .sessions()
        .iter()
        .any(|s| s.id == session.id));
    let stopped = service
        .configure(acc_lan_web::Settings {
            enabled: false,
            ..settings
        })
        .await
        .unwrap();
    assert_eq!(stopped.phase, "disabled");
    assert!(service.accounts.sessions().is_empty());
    assert!(!acc_lan_web::Settings::load(dir.path()).enabled);
}
