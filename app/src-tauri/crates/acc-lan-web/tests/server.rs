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
        Self::with_host(Arc::new(SimHost::default())).await
    }
    async fn with_host(host: Arc<SimHost>) -> Self {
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
            host,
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
    let play = json!({"cmdId": "x", "action": "play"});
    // Every route, in an order where each admin call can succeed (unlock before power, …).
    for (method, path, body, staff_code, admin_code) in [
        (Method::GET, "/api/auth/session", json!({}), 200, 200),
        (Method::GET, "/api/state", json!({}), 200, 200),
        (Method::GET, "/api/devices/1/motions", json!({}), 200, 200),
        (Method::POST, "/api/devices/1/motion", play.clone(), 200, 200),
        (Method::POST, "/api/stop-all", play.clone(), 200, 200),
        (Method::GET, "/api/sessions", json!({}), 403, 200),
        (Method::DELETE, "/api/sessions/missing", json!({}), 403, 404),
        (Method::GET, "/api/devices/1", json!({}), 403, 200),
        (Method::GET, "/api/devices/1/inspect", json!({}), 403, 200),
        (Method::POST, "/api/devices/1/relay", json!({"unlock": true}), 403, 200),
        (Method::POST, "/api/devices/1/power", json!({"cmdId": "p", "on": true, "hold": true, "heldMs": 1500}), 403, 200),
        (Method::POST, "/api/devices/scan", json!({"startId": 1, "endId": 3}), 403, 202),
        (Method::POST, "/api/devices/scan/cancel", json!({}), 403, 200),
        (Method::GET, "/api/schedule", json!({}), 403, 200),
        (Method::PUT, "/api/schedule", json!({"days": week(540, 1200)}), 403, 200),
        (Method::POST, "/api/schedule/compare", json!({"days": week(540, 1200)}), 403, 200),
        (Method::POST, "/api/schedule/sync", json!({"days": week(540, 1200)}), 403, 200),
        (Method::GET, "/api/schedule/overrides", json!({}), 403, 200),
        (Method::POST, "/api/schedule/overrides", json!({"input": holiday("2031-01-01", "2031-01-01")}), 403, 200),
        (Method::POST, "/api/schedule/overrides/reconcile", json!({}), 403, 200),
        (Method::POST, "/api/schedule/overrides/ovr-2/enabled", json!({"enabled": false}), 403, 200),
        (Method::DELETE, "/api/schedule/overrides/ovr-2", json!({}), 403, 200),
        (Method::GET, "/api/audit", json!({}), 403, 200),
        (Method::GET, "/api/store", json!({}), 403, 200),
        (Method::POST, "/api/store/test", json!({}), 403, 200),
        (Method::POST, "/api/connection/disconnect", json!({}), 403, 200),
        (Method::POST, "/api/connection/reconnect", json!({}), 403, 200),
        // Phase 4 (the raw-body upload routes are in tests/files_wallpaper.rs).
        (Method::GET, "/api/devices/1/files", json!({}), 403, 200),
        (Method::GET, "/api/devices/1/files/content?path=Setting/MT_SC.TXT", json!({}), 403, 200),
        (Method::PUT, "/api/devices/1/files/content?path=Setting/MT_SC.TXT", json!({"content": "x", "expectedHash": "0".repeat(64)}), 403, 409),
        (Method::POST, "/api/devices/1/motions/cancel", json!({}), 403, 200),
        (Method::GET, "/api/wallpaper", json!({}), 403, 200),
        (Method::POST, "/api/wallpaper/compose", json!({"slots": [{"photo": 0, "crop": {"x": 0, "y": 0, "w": 1, "h": 1}}]}), 403, 409),
        (Method::POST, "/api/wallpaper/restore", json!({}), 403, 409),
    ] {
        for (cookie, expected) in [
            ("", 401),
            (staff.as_str(), staff_code),
            (admin.as_str(), admin_code),
        ] {
            let r = rig.request(method.clone(), path, cookie, body.clone()).await;
            assert_eq!(r.status().as_u16(), expected, "{method} {path} ({expected})");
        }
    }
    // Admin actions leave audit lines.
    let audit: Vec<String> = rig.accounts.audit_tail(200).into_iter().map(|e| e.event).collect();
    for event in ["admin_relayUnlock", "admin_powerOn", "admin_scan", "admin_scheduleSave", "admin_scheduleSend", "admin_overrideSave", "admin_overrideDelete", "admin_disconnect", "admin_reconnect", "admin_storeTest"] {
        assert!(audit.iter().any(|e| e == event), "{event} not audited: {audit:?}");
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

fn week(open: u16, close: u16) -> Value {
    json!(["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"]
        .iter()
        .map(|day| json!({"dayOfWeek": day, "openMinutes": open, "closeMinutes": close}))
        .collect::<Vec<_>>())
}
fn holiday(from: &str, to: &str) -> Value {
    json!({"id": null, "title": "holiday", "kind": {"type": "closed"}, "dateFrom": from, "dateTo": to,
        "scope": {"type": "all"}, "enabled": true})
}

/// The next event of `kind` on the socket.
async fn event_of(ws: &mut tokio_tungstenite::WebSocketStream<tokio::net::TcpStream>, kind: &str) -> Value {
    loop {
        let m = message(ws).await;
        if m["t"] == "event" && m["kind"] == kind {
            return m;
        }
    }
}

#[tokio::test]
async fn admin_schedule_round_trip_through_the_host() {
    let rig = Rig::new().await;
    let admin = rig.cookie("admin").await;
    let loaded: Value = rig.request(Method::GET, "/api/schedule", &admin, json!({})).await.json().await.unwrap();
    assert_eq!(loaded["success"], true);
    assert_eq!(loaded["schedule"]["days"].as_array().unwrap().len(), 7);
    // A short or invalid week never reaches the host.
    let short = json!({"days": [{"dayOfWeek": "MON", "openMinutes": 60, "closeMinutes": 120}]});
    assert_eq!(rig.request(Method::PUT, "/api/schedule", &admin, short).await.status(), 400);
    let bad: Value = rig
        .request(Method::PUT, "/api/schedule", &admin, json!({"days": week(1200, 600)}))
        .await.json().await.unwrap();
    assert_eq!(bad["code"], "invalid_days");
    // Save → load gives the saved week back.
    let saved: Value = rig
        .request(Method::PUT, "/api/schedule", &admin, json!({"days": week(540, 1200)}))
        .await.json().await.unwrap();
    assert_eq!(saved["success"], true);
    let loaded: Value = rig.request(Method::GET, "/api/schedule", &admin, json!({})).await.json().await.unwrap();
    assert_eq!(loaded["schedule"]["days"][0]["openMinutes"], 540);
    // The devices still hold the old week until it is sent; device 3 does not answer.
    let compare: Value = rig
        .request(Method::POST, "/api/schedule/compare", &admin, json!({"days": week(540, 1200)}))
        .await.json().await.unwrap();
    let status: Vec<&str> = compare["results"].as_array().unwrap().iter().map(|r| r["status"].as_str().unwrap()).collect();
    assert_eq!(status, ["diff", "diff", "error"]);
    let sent: Value = rig
        .request(Method::POST, "/api/schedule/sync", &admin, json!({"days": week(540, 1200), "startId": 1, "endId": 2}))
        .await.json().await.unwrap();
    assert!(sent["results"].as_array().unwrap().iter().all(|r| r["success"] == true));
    let compare: Value = rig
        .request(Method::POST, "/api/schedule/compare", &admin, json!({"days": week(540, 1200), "startId": 1, "endId": 2}))
        .await.json().await.unwrap();
    assert!(compare["results"].as_array().unwrap().iter().all(|r| r["status"] == "match"));
    rig.server.shutdown().await;
}

#[tokio::test]
async fn date_override_round_trip_and_the_send_conflict_question() {
    let rig = Rig::new().await;
    let admin = rig.cookie("admin").await;
    let today = chrono::Utc::now().date_naive().to_string();
    let add = |input: Value| rig.request(Method::POST, "/api/schedule/overrides", &admin, json!({"input": input}));
    let created: Value = add(holiday(&today, &today)).await.json().await.unwrap();
    assert!(created["error"].is_null());
    let id = created["id"].as_str().unwrap().to_owned();
    // The engine's refusals come back as codes, nothing changes.
    let reversed: Value = add(holiday("2031-02-02", "2031-02-01")).await.json().await.unwrap();
    assert_eq!(reversed["error"]["code"], "invalidDates");
    let overlap: Value = add(holiday(&today, &today)).await.json().await.unwrap();
    assert_eq!(overlap["error"]["code"], "overlap");
    let mut hours = holiday("2031-03-01", "2031-03-01");
    hours["kind"] = json!({"type": "hours", "openMinutes": 900, "closeMinutes": 600});
    assert_eq!(add(hours).await.json::<Value>().await.unwrap()["error"]["code"], "invalidHours");
    let snapshot: Value = rig.request(Method::GET, "/api/schedule/overrides", &admin, json!({})).await.json().await.unwrap();
    assert_eq!(snapshot["overrides"].as_array().unwrap().len(), 1);
    assert_eq!(snapshot["overrides"][0]["id"], id.as_str());
    // A weekly send now asks first, and sends nothing.
    let days = week(600, 1320);
    let asked = rig.request(Method::POST, "/api/schedule/sync", &admin, json!({"days": days, "startId": 1, "endId": 2})).await;
    assert_eq!(asked.status(), 409);
    let asked: Value = asked.json().await.unwrap();
    assert_eq!(asked["error"], "conflict");
    assert_eq!(asked["devices"].as_array().unwrap().len(), 2);
    assert_eq!(asked["devices"][0]["lines"][0]["overrideId"], id.as_str());
    // 「주간 일정으로 덮어쓰기」: the devices leave the override; the next send asks nothing.
    let sent = rig
        .request(Method::POST, "/api/schedule/sync", &admin, json!({"days": days, "startId": 1, "endId": 2, "choice": "overwriteExclude"}))
        .await;
    assert_eq!(sent.status(), 200);
    assert_eq!(
        rig.request(Method::POST, "/api/schedule/sync", &admin, json!({"days": days, "startId": 1, "endId": 2})).await.status(),
        200
    );
    // Disable, then delete.
    let off: Value = rig
        .request(Method::POST, &format!("/api/schedule/overrides/{id}/enabled"), &admin, json!({"enabled": false}))
        .await.json().await.unwrap();
    assert!(off["error"].is_null());
    let gone: Value = rig
        .request(Method::DELETE, &format!("/api/schedule/overrides/{id}"), &admin, json!({}))
        .await.json().await.unwrap();
    assert!(gone["error"].is_null());
    let again: Value = rig
        .request(Method::DELETE, &format!("/api/schedule/overrides/{id}"), &admin, json!({}))
        .await.json().await.unwrap();
    assert_eq!(again["error"]["code"], "notFound");
    rig.server.shutdown().await;
}

#[tokio::test]
async fn power_needs_the_full_hold_and_an_open_relay_window() {
    let rig = Rig::new().await;
    let admin = rig.cookie("admin").await;
    let staff = rig.cookie("staff").await;
    let mut staff_ws = rig.ws(&staff, "").await;
    let power = |cmd: &str, hold: bool, held: u64| {
        rig.request(Method::POST, "/api/devices/2/power", &admin, json!({"cmdId": cmd, "on": false, "hold": hold, "heldMs": held}))
    };
    for (cmd, hold, held) in [("a", false, 1500), ("b", true, 1499), ("c", true, 0)] {
        let r = power(cmd, hold, held).await;
        assert_eq!(r.status(), 409, "{cmd}");
        assert_eq!(r.json::<Value>().await.unwrap()["error"], "holdRequired");
    }
    // The hold alone is not enough: the relay window must be open, as on the PC.
    let locked = power("d", true, 1500).await;
    assert_eq!(locked.status(), 409);
    assert_eq!(locked.json::<Value>().await.unwrap()["error"], "relayLocked");
    let relay: Value = rig
        .request(Method::POST, "/api/devices/2/relay", &admin, json!({"unlock": true}))
        .await.json().await.unwrap();
    assert_eq!(relay["relay"]["isUnlocked"], true);
    let done: Value = power("e", true, 1500).await.json().await.unwrap();
    assert_eq!(done["outcome"]["success"], true);
    assert_eq!(done["outcome"]["device"]["powerStatus"], "OFF");
    // The same cmdId again is the same answer, not a second relay command.
    assert_eq!(power("e", true, 1500).await.json::<Value>().await.unwrap(), done);
    // Every other screen learns who did it.
    let toast = event_of(&mut staff_ws, "admin").await;
    assert_eq!(toast["actor"]["role"], "admin");
    assert_eq!(toast["payload"]["action"], "powerOff");
    assert_eq!(toast["payload"]["deviceId"], 2);
    // Staff never reach the relay.
    assert_eq!(
        rig.request(Method::POST, "/api/devices/2/relay", &staff, json!({"unlock": true})).await.status(),
        403
    );
    rig.server.shutdown().await;
}

#[tokio::test]
async fn scan_reports_progress_and_its_result_over_the_socket() {
    let rig = Rig::new().await;
    let admin = rig.cookie("admin").await;
    let mut ws = rig.ws(&admin, "").await;
    let started = rig
        .request(Method::POST, "/api/devices/scan", &admin, json!({"startId": 1, "endId": 4}))
        .await;
    assert_eq!(started.status(), 202);
    let progress = event_of(&mut ws, "progress").await;
    assert_eq!(progress["payload"]["kind"], "scan");
    assert_eq!(progress["payload"]["total"], 4);
    let done = event_of(&mut ws, "scan").await;
    assert_eq!(done["payload"]["ok"], true);
    assert_eq!(done["payload"]["found"], 2);
    assert_eq!(
        rig.request(Method::POST, "/api/devices/scan", &admin, json!({"startId": 0, "endId": 4})).await.status(),
        400
    );
    rig.server.shutdown().await;
}

#[tokio::test]
async fn a_command_overtaken_within_two_seconds_tells_its_sender() {
    let rig = Rig::new().await;
    let staff = rig.cookie("staff").await;
    let admin = rig.cookie("admin").await;
    let staff_id: Value = rig.request(Method::GET, "/api/auth/session", &staff, json!({})).await.json().await.unwrap();
    let mut ws = rig.ws(&staff, "").await;
    let play = json!({"cmdId": "one", "action": "play"});
    assert_eq!(rig.request(Method::POST, "/api/devices/1/motion", &staff, play).await.status(), 200);
    let stop = json!({"cmdId": "two", "action": "stop"});
    assert_eq!(rig.request(Method::POST, "/api/devices/1/motion", &admin, stop).await.status(), 200);
    let superseded = event_of(&mut ws, "superseded").await;
    assert_eq!(superseded["payload"]["loserSessionId"], staff_id["sessionId"]);
    assert_eq!(superseded["payload"]["action"], "stop");
    assert_eq!(superseded["actor"]["role"], "admin");
    rig.server.shutdown().await;
}

#[tokio::test]
async fn a_phone_command_during_stop_all_is_answered_superseded_and_does_not_run() {
    let host = Arc::new(SimHost::default());
    let bus = host.command_bus();
    let rig = Rig::with_host(host).await;
    let staff = rig.cookie("staff").await;
    let play = |cmd: &'static str| {
        rig.request(Method::POST, "/api/devices/2/motion", &staff, json!({"cmdId": cmd, "action": "play"}))
    };
    let hold = bus.hold_for_stop_all([2], &Actor::Pc);
    let refused: Value = play("during").await.json().await.unwrap();
    assert_eq!(refused["outcome"]["superseded"], true);
    assert_eq!(refused["outcome"]["by"]["kind"], "pc");
    assert_eq!(refused["outcome"]["device"]["motionState"], "Paused");
    drop(hold);
    let ran: Value = play("after").await.json().await.unwrap();
    assert_eq!(ran["outcome"]["superseded"], false);
    assert_eq!(ran["outcome"]["device"]["motionState"], "Playing");
    rig.server.shutdown().await;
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
#[tokio::test]
async fn a_real_identity_answer_passes_the_peer_probe() {
    let rig = Rig::new().await;
    let table = acc_lan_web::peers::PeerTable::default();
    let id = "00000000000000000000000000000001";
    let mut peer = Peer::new(1, Ipv4Addr::LOCALHOST, rig.server.port, id);
    peer.online = false;
    table.upsert(peer);
    table.refresh().await;
    assert!(table.list()[0].online);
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
/// A status held over missed PINGs still says "connected", but it is not an answer: the
/// last-response stamp must not move.
#[test]
fn an_absorbed_ping_miss_does_not_count_as_a_response() {
    let clock = Arc::new(ManualClock::new(chrono::Utc::now()));
    let hub = Hub::new(SimHost::default().state(), clock.clone());
    let before = hub.device(1).unwrap();
    assert!(before.last_response_at.is_some());

    clock.advance(chrono::Duration::seconds(5));
    let mut missed = before.clone();
    missed.ping_total += 1;
    missed.consecutive_ping_misses = 1;
    hub.apply(acc_lan_web::host::HostEvent::Device(missed));

    assert_eq!(
        hub.device(1).unwrap().last_response_at,
        before.last_response_at
    );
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

#[test]
fn a_stop_ticket_and_stop_all_raise_the_stop_count() {
    let bus = acc_lan_web::server::CommandBus::default();
    bus.enqueue(1, &Actor::Pc, true).unwrap();
    assert_eq!(bus.stops(), 1);
    // With no device on the roster too: a first scan has nothing to stop, but still yields.
    let _hold = bus.hold_for_stop_all([], &Actor::Pc);
    assert_eq!(bus.stops(), 2);
}

#[test]
fn a_play_ticket_does_not_raise_the_stop_count() {
    let bus = acc_lan_web::server::CommandBus::default();
    bus.enqueue(1, &Actor::Pc, false).unwrap();
    assert_eq!(bus.stops(), 0);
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
    let (first, gate) = bus.enqueue(1, &Actor::Pc, false).unwrap();
    let turn = gate.lock().await;
    let (second, _) = bus.enqueue(1, &actor, false).unwrap();
    let (third, _) = bus.enqueue(1, &Actor::Pc, false).unwrap();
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

/// Tauri's `setup` runs on the main thread, outside any Tokio runtime.
#[test]
fn network_watcher_starts_outside_a_runtime() {
    let dir = tempfile::tempdir().unwrap();
    let service = Arc::new(acc_lan_web::service::Service::new(
        dir.path(),
        Arc::new(SimHost::default()),
        Arc::new(acc_winperm::SimulatedSystem::default()),
    ));
    let runtime = tokio::runtime::Runtime::new().unwrap();
    service.start_network_watcher(runtime.handle());
    service.start_network_watcher(runtime.handle());
    assert_eq!(runtime.metrics().num_alive_tasks(), 1);
}
