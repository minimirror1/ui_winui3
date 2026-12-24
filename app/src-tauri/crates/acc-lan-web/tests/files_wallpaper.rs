//! Phase 4: the admin 파일 and 바탕화면 tabs against the simulated PC, and the 10-minute wallpaper
//! QR upload (port 48123) next to a LAN web server that is switched on, off and on again.

use acc_lan_web::{
    accounts::Accounts,
    dev::SimHost,
    host::Host,
    server::{self, Identity, Options, Server},
    ManualClock, Role,
};
use futures_util::StreamExt;
use reqwest::{Client, Method};
use serde_json::{json, Value};
use std::{
    io::Cursor,
    net::Ipv4Addr,
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio_tungstenite::tungstenite::{client::IntoClientRequest, Message};

struct Rig {
    server: Server,
    host: Arc<SimHost>,
    accounts: Arc<Accounts>,
    client: Client,
    _dir: tempfile::TempDir,
}

impl Rig {
    async fn with(host: SimHost) -> Self {
        let dir = tempfile::tempdir().unwrap();
        let clock = Arc::new(ManualClock::new(chrono::Utc::now()));
        let accounts = Arc::new(Accounts::open_with_cost(
            dir.path(),
            clock.clone(),
            argon2::Params::new(32, 1, 1, None).unwrap(),
        ));
        accounts.set_password(Role::Staff, "1234").unwrap();
        accounts.set_password(Role::Admin, "567890").unwrap();
        let host = Arc::new(host);
        let server = Server::start(
            &tokio::runtime::Handle::current(),
            server::bind(&[Ipv4Addr::LOCALHOST], &[0]).unwrap(),
            host.clone(),
            accounts.clone(),
            clock,
            Options {
                min_login_time: Duration::ZERO,
                ping_interval: Duration::from_millis(50),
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
            host,
            accounts,
            client: Client::new(),
            _dir: dir,
        }
    }

    fn url(&self, path: &str) -> String {
        format!("http://127.0.0.1:{}{path}", self.server.port)
    }

    async fn cookie(&self, role: &str) -> String {
        let secret = if role == "staff" { "1234" } else { "567890" };
        let response = self
            .client
            .post(self.url("/api/auth/login"))
            .header("X-ACC-Request", "1")
            .json(&json!({"role": role, "secret": secret}))
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), 200);
        let cookie = response.headers()["set-cookie"].to_str().unwrap();
        cookie.split(';').next().unwrap().into()
    }

    async fn json(&self, method: Method, path: &str, cookie: &str, body: Value) -> reqwest::Response {
        let request = self
            .client
            .request(method.clone(), self.url(path))
            .header("Cookie", cookie)
            .header("X-ACC-Request", "1");
        let request = if method == Method::GET { request } else { request.json(&body) };
        request.send().await.unwrap()
    }

    async fn raw(&self, path: &str, cookie: &str, content_type: &str, body: Vec<u8>) -> reqwest::Response {
        self.client
            .put(self.url(path))
            .header("Cookie", cookie)
            .header("X-ACC-Request", "1")
            .header("Content-Type", content_type)
            .body(body)
            .send()
            .await
            .unwrap()
    }

    async fn ws(&self, cookie: &str) -> tokio_tungstenite::WebSocketStream<tokio::net::TcpStream> {
        let mut request = format!("ws://127.0.0.1:{}/ws", self.server.port)
            .into_client_request()
            .unwrap();
        request.headers_mut().insert("Cookie", cookie.parse().unwrap());
        let stream = tokio::net::TcpStream::connect((Ipv4Addr::LOCALHOST, self.server.port))
            .await
            .unwrap();
        tokio_tungstenite::client_async(request, stream).await.unwrap().0
    }

    fn audited(&self, event: &str) -> bool {
        self.accounts.audit_tail(500).iter().any(|e| e.event == event)
    }
}

/// The next `event` of `kind` on the socket.
async fn event_of(
    ws: &mut tokio_tungstenite::WebSocketStream<tokio::net::TcpStream>,
    kind: &str,
) -> Value {
    tokio::time::timeout(Duration::from_secs(10), async {
        loop {
            let Some(Ok(Message::Text(text))) = ws.next().await else { continue };
            let message: Value = serde_json::from_str(&text).unwrap();
            if message["t"] == "event" && message["kind"] == kind {
                return message;
            }
        }
    })
    .await
    .unwrap_or_else(|_| panic!("no {kind} event"))
}

fn png(width: u32, height: u32, color: [u8; 3]) -> Vec<u8> {
    let image = image::RgbImage::from_pixel(width, height, image::Rgb(color));
    let mut bytes = Cursor::new(Vec::new());
    image.write_to(&mut bytes, image::ImageFormat::Png).unwrap();
    bytes.into_inner()
}

const FULL: Value = Value::Null;
fn crop() -> Value {
    json!({"x": 0.0, "y": 0.0, "w": 1.0, "h": 1.0})
}

/// Every Phase 4 route: no session 401, staff 403, admin allowed — and the admin actions audited.
#[tokio::test(flavor = "multi_thread")]
async fn every_new_admin_route_refuses_staff() {
    let dir = tempfile::tempdir().unwrap();
    let rig = Rig::with(SimHost::with_wallpaper(
        dir.path().join("wallpaper"),
        acc_wallpaper::Monitor { width: 64, height: 36 },
    ))
    .await;
    let staff = rig.cookie("staff").await;
    let admin = rig.cookie("admin").await;
    let read = rig
        .json(Method::GET, "/api/devices/1/files/content?path=Setting/MT_ST.TXT", &admin, FULL)
        .await
        .json::<Value>()
        .await
        .unwrap();
    let hash = read["hash"].as_str().unwrap().to_owned();
    let photo = png(8, 8, [200, 10, 10]);
    enum Body {
        Json(Value),
        Raw(&'static str, Vec<u8>),
    }
    let routes: Vec<(Method, &str, Body, u16)> = vec![
        (Method::GET, "/api/devices/1/files", Body::Json(FULL), 200),
        (Method::GET, "/api/devices/1/files/content?path=Setting/MT_SC.TXT", Body::Json(FULL), 200),
        (
            Method::PUT,
            "/api/devices/1/files/content?path=Setting/MT_ST.TXT",
            Body::Json(json!({"content": "AC2,2.5,CCW,1300\n", "expectedHash": hash})),
            200,
        ),
        (Method::PUT, "/api/devices/1/motions?name=new.bin", Body::Raw("application/octet-stream", vec![1; 10]), 202),
        (Method::POST, "/api/devices/1/motions/cancel", Body::Json(json!({})), 200),
        (Method::GET, "/api/wallpaper", Body::Json(FULL), 200),
        (Method::PUT, "/api/wallpaper/photos/0", Body::Raw("image/png", photo.clone()), 200),
        (
            Method::POST,
            "/api/wallpaper/compose",
            Body::Json(json!({"slots": [{"photo": 0, "crop": crop()}]})),
            200,
        ),
        (Method::POST, "/api/wallpaper/fit", Body::Json(json!({"fit": "center"})), 200),
        (Method::POST, "/api/wallpaper/restore", Body::Json(json!({})), 200),
    ];
    for (method, path, body, admin_code) in &routes {
        for (cookie, expected) in [("", 401), (staff.as_str(), 403), (admin.as_str(), *admin_code)] {
            let response = match body {
                Body::Json(value) => rig.json(method.clone(), path, cookie, value.clone()).await,
                Body::Raw(kind, bytes) => rig.raw(path, cookie, kind, bytes.clone()).await,
            };
            assert_eq!(response.status().as_u16(), expected, "{method} {path} as {cookie:?}");
        }
        if path.contains("motions?") {
            // Let the simulated transfer finish before the next route.
            tokio::time::sleep(Duration::from_millis(200)).await;
        }
    }
    for event in [
        "admin_fileSave",
        "admin_motionUpload",
        "admin_motionCancel",
        "admin_wallpaperApply",
        "admin_wallpaperFit",
        "admin_wallpaperRestore",
    ] {
        assert!(rig.audited(event), "{event} not audited");
    }
    // An upload route still needs the request header (CSRF), and a JSON route a JSON body.
    let no_header = rig
        .client
        .put(rig.url("/api/wallpaper/photos/1"))
        .header("Cookie", &admin)
        .header("Content-Type", "image/png")
        .body(photo.clone())
        .send()
        .await
        .unwrap();
    assert_eq!(no_header.status(), 403);
    let form = rig.raw("/api/devices/1/motions?name=x.bin", &admin, "text/plain", vec![1]).await;
    assert_eq!(form.status(), 403);
    rig.server.shutdown().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn save_is_refused_with_409_when_the_device_copy_changed() {
    let rig = Rig::with(SimHost::default()).await;
    let admin = rig.cookie("admin").await;
    let path = "/api/devices/1/files/content?path=Setting/MT_SC.TXT";
    let read: Value = rig.json(Method::GET, path, &admin, FULL).await.json().await.unwrap();
    assert_eq!(read["outcome"], "loaded");
    assert_eq!(read["saveBlocked"], false);
    let old_hash = read["hash"].as_str().unwrap().to_owned();
    let edited = read["content"].as_str().unwrap().replace("\r\n", "\n").replacen("22:00", "21:00", 1);

    // Someone edits the file on the PC meanwhile.
    rig.host.pc_edit_file(1, "Setting/MT_SC.TXT", "09:00,22:00,1\r\n");
    let conflict = rig
        .json(Method::PUT, path, &admin, json!({"content": edited, "expectedHash": old_hash}))
        .await;
    assert_eq!(conflict.status(), 409);
    let body: Value = conflict.json().await.unwrap();
    assert_eq!(body["error"], "conflict");
    let current = body["currentHash"].as_str().unwrap().to_owned();
    assert_ne!(current, old_hash);
    // Nothing was written over the PC's edit.
    assert_eq!(rig.host.device_file(1, "Setting/MT_SC.TXT").unwrap(), b"09:00,22:00,1\r\n");
    assert!(rig.audited("admin_fileSaveConflict"));

    // Re-read, then the save goes out, with the device's CRLF line ends.
    let again: Value = rig.json(Method::GET, path, &admin, FULL).await.json().await.unwrap();
    assert_eq!(again["hash"], current);
    let saved = rig
        .json(Method::PUT, path, &admin, json!({"content": "08:00,20:00,1\n", "expectedHash": current}))
        .await;
    assert_eq!(saved.status(), 200);
    let saved: Value = saved.json().await.unwrap();
    assert_eq!(saved["saved"], true);
    assert_eq!(saved["outcome"], "saved");
    assert_eq!(rig.host.device_file(1, "Setting/MT_SC.TXT").unwrap(), b"08:00,20:00,1\r\n");
    assert!(rig.audited("admin_fileSave"));

    // A file that reads back truncated can never be saved (the PC's 1.1.17.0 rule).
    let log = "/api/devices/1/files/content?path=Media/LOG.TXT";
    let read: Value = rig.json(Method::GET, log, &admin, FULL).await.json().await.unwrap();
    assert_eq!(read["isTruncated"], true);
    assert_eq!(read["saveBlocked"], true);
    let blocked = rig
        .json(Method::PUT, log, &admin, json!({"content": "x", "expectedHash": read["hash"]}))
        .await;
    assert_eq!(blocked.status(), 409);
    assert_eq!(blocked.json::<Value>().await.unwrap()["error"], "saveBlocked");

    // A hash that is not a hash, and an offline device.
    let bad = rig.json(Method::PUT, path, &admin, json!({"content": "x", "expectedHash": "abc"})).await;
    assert_eq!(bad.status(), 400);
    let offline = rig
        .json(Method::GET, "/api/devices/3/files/content?path=Setting/MT_SC.TXT", &admin, FULL)
        .await;
    assert_eq!(offline.status(), 502);
    rig.server.shutdown().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn file_paths_and_motion_names_cannot_leave_the_device_folders() {
    let rig = Rig::with(SimHost::default()).await;
    let admin = rig.cookie("admin").await;
    for path in [
        "../Setting/MT_SC.TXT",
        "%2e%2e%2fSetting%2fMT_SC.TXT",
        "Setting/../Setting/MT_SC.TXT",
        "/Setting/MT_SC.TXT",
        "Setting%5CMT_SC.TXT",
        "C:%5CWindows%5Cwin.ini",
        "Setting//MT_SC.TXT",
        "Setting/MT_SC.TXT%00",
        "",
        "%zz",
    ] {
        let url = format!("/api/devices/1/files/content?path={path}");
        let read = rig.json(Method::GET, &url, &admin, FULL).await;
        assert_eq!(read.status(), 400, "GET {path}");
        assert_eq!(read.json::<Value>().await.unwrap()["error"], "badPath");
        let save = rig
            .json(Method::PUT, &url, &admin, json!({"content": "x", "expectedHash": "0".repeat(64)}))
            .await;
        assert_eq!(save.status(), 400, "PUT {path}");
    }
    // Well-formed, but not a file the device lists.
    let missing = rig
        .json(Method::GET, "/api/devices/1/files/content?path=Setting/NOPE.TXT", &admin, FULL)
        .await;
    assert_eq!(missing.status(), 404);
    let folder = rig
        .json(Method::GET, "/api/devices/1/files/content?path=Setting", &admin, FULL)
        .await;
    assert_eq!(folder.status(), 404);
    for name in ["..", "..%2FSetting%2FMT_SC.TXT", "a%2Fb.bin", "a%5Cb.bin", ".hidden", ""] {
        let upload = rig
            .raw(&format!("/api/devices/1/motions?name={name}"), &admin, "application/octet-stream", vec![1, 2, 3])
            .await;
        assert_eq!(upload.status(), 400, "{name}");
        assert_eq!(upload.json::<Value>().await.unwrap()["error"], "badName");
    }
    assert_eq!(rig.host.device_file(1, "Setting/MT_SC.TXT").unwrap().len(), 105);
    rig.server.shutdown().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn motion_upload_limits_progress_and_one_transfer_at_a_time() {
    let mut host = SimHost::default();
    host.transfer_step = Duration::from_millis(30);
    let rig = Rig::with(host).await;
    let admin = rig.cookie("admin").await;
    let mut ws = rig.ws(&admin).await;
    let upload = |name: &str| format!("/api/devices/1/motions?name={name}");

    // Over the device's 2 MiB limit: refused before the body is read.
    let big = rig
        .raw(&upload("big.bin"), &admin, "application/octet-stream", vec![0; 2 * 1024 * 1024 + 1])
        .await;
    assert_eq!(big.status(), 413);
    let body: Value = big.json().await.unwrap();
    assert_eq!(body["error"], "tooLarge");
    assert_eq!(body["maxBytes"], 2 * 1024 * 1024);
    let empty = rig.raw(&upload("empty.bin"), &admin, "application/octet-stream", vec![]).await;
    assert_eq!(empty.status(), 400);

    // A transfer the PC is running blocks the phone (and the file tab's device reads).
    rig.host.set_pc_transfer(true);
    let busy = rig.raw(&upload("a.bin"), &admin, "application/octet-stream", vec![1; 100]).await;
    assert_eq!(busy.status(), 409);
    assert_eq!(busy.json::<Value>().await.unwrap()["error"], "busy");
    assert_eq!(rig.json(Method::GET, "/api/devices/1/files", &admin, FULL).await.status(), 409);
    rig.host.set_pc_transfer(false);

    // Exactly the limit is fine; progress arrives over the socket, then the result.
    let bytes: Vec<u8> = (0..2 * 1024 * 1024).map(|i| (i % 251) as u8).collect();
    let accepted = rig.raw(&upload("wave.bin"), &admin, "application/octet-stream", bytes.clone()).await;
    assert_eq!(accepted.status(), 202);
    assert_eq!(accepted.json::<Value>().await.unwrap()["path"], "Motion/wave.bin");
    // A second upload while this one runs is refused.
    let second = rig.raw(&upload("b.bin"), &admin, "application/octet-stream", vec![1; 10]).await;
    assert_eq!(second.status(), 409);
    let progress = event_of(&mut ws, "transfer").await;
    assert_eq!(progress["payload"]["deviceId"], 1);
    assert_eq!(progress["payload"]["total"], bytes.len());
    let cancel: Value = rig
        .json(Method::POST, "/api/devices/1/motions/cancel", &admin, json!({}))
        .await
        .json()
        .await
        .unwrap();
    assert_eq!(cancel["cancelled"], true);
    let done = event_of(&mut ws, "transferDone").await;
    assert_eq!(done["payload"]["ok"], false);
    assert_eq!(done["payload"]["cancelled"], true);
    assert_eq!(done["payload"]["outcome"], "pushPartialKept");
    assert_eq!(done["payload"]["choice"], Value::Null);
    assert!(rig.host.device_file(1, "Motion/wave.bin").is_none());

    // Part of the first file is still there. Another one does not replace it without being told to,
    // and neither does an answer that cannot be read.
    let accepted = rig.raw(&upload("wave.bin"), &admin, "application/octet-stream", vec![9; 9000]).await;
    assert_eq!(accepted.status(), 202);
    let asked = event_of(&mut ws, "transferDone").await;
    assert_eq!(asked["payload"]["outcome"], "pushNeedsChoice");
    let choice = &asked["payload"]["choice"];
    assert_eq!(choice["state"], "otherPartial");
    assert_eq!(choice["heldTotalBytes"], bytes.len());
    assert!(rig.host.device_file(1, "Motion/wave.bin").is_none());
    for start in ["", "yes", "over", "over&heldTotalBytes=1", "over&heldTotalBytes=x&heldCrc32=1"] {
        let bad = rig
            .raw(&format!("{}&start={start}", upload("wave.bin")), &admin, "application/octet-stream", vec![9; 10])
            .await;
        assert_eq!(bad.status(), 400, "{start}");
        assert_eq!(bad.json::<Value>().await.unwrap()["error"], "badStart");
    }

    // The same file asks too, and goes on from there once told to.
    let accepted = rig.raw(&upload("wave.bin"), &admin, "application/octet-stream", bytes.clone()).await;
    assert_eq!(accepted.status(), 202);
    let asked = event_of(&mut ws, "transferDone").await;
    let choice = asked["payload"]["choice"].clone();
    assert_eq!(choice["state"], "resumable");
    assert!(choice["heldBytes"].as_u64().unwrap() > 0);
    let resume = format!("{}&start=resume", upload("wave.bin"));
    assert_eq!(rig.raw(&resume, &admin, "application/octet-stream", bytes.clone()).await.status(), 202);
    let first = event_of(&mut ws, "transfer").await;
    assert_eq!(first["payload"]["done"], choice["heldBytes"]);
    rig.json(Method::POST, "/api/devices/1/motions/cancel", &admin, json!({})).await;
    let done = event_of(&mut ws, "transferDone").await;
    assert_eq!(done["payload"]["outcome"], "pushPartialKept");

    let over = format!(
        "{}&start=over&heldTotalBytes={}&heldCrc32={}",
        upload("wave.bin"),
        choice["heldTotalBytes"],
        choice["heldCrc32"]
    );
    let accepted = rig.raw(&over, &admin, "application/octet-stream", vec![9; 9000]).await;
    assert_eq!(accepted.status(), 202);
    let done = event_of(&mut ws, "transferDone").await;
    assert_eq!(done["payload"]["ok"], true);
    assert_eq!(done["payload"]["outcome"], "pushOk");
    assert_eq!(rig.host.device_file(1, "Motion/wave.bin").unwrap(), vec![9; 9000]);
    let admin_event = event_of(&mut ws, "admin").await;
    assert_eq!(admin_event["payload"]["action"], "motionUpload");
    let list: Value = rig.json(Method::GET, "/api/devices/1/motions", &admin, FULL).await.json().await.unwrap();
    assert!(list["files"].as_array().unwrap().iter().any(|f| f["name"] == "wave.bin"));
    rig.server.shutdown().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn wallpaper_collage_on_the_simulated_desktop() {
    let dir = tempfile::tempdir().unwrap();
    let wallpaper = dir.path().join("wallpaper");
    let rig = Rig::with(SimHost::with_wallpaper(
        wallpaper.clone(),
        acc_wallpaper::Monitor { width: 96, height: 54 },
    ))
    .await;
    let admin = rig.cookie("admin").await;
    let status: Value = rig.json(Method::GET, "/api/wallpaper", &admin, FULL).await.json().await.unwrap();
    assert_eq!(status["status"]["supported"], true);
    assert_eq!(status["status"]["current"], Value::Null);
    assert_eq!(status["status"]["hasBackup"], false);
    assert_eq!(status["status"]["layouts"][5], json!([3, 3]));
    assert!(status["status"].get("storageDir").is_none());

    // Format and size checks.
    let gif = rig.raw("/api/wallpaper/photos/0", &admin, "image/gif", b"GIF89a....".to_vec()).await;
    assert_eq!(gif.status(), 415);
    let huge = rig
        .raw("/api/wallpaper/photos/0", &admin, "image/jpeg", vec![0xFF; 16 * 1024 * 1024 + 1])
        .await;
    assert_eq!(huge.status(), 413);
    assert_eq!(rig.raw("/api/wallpaper/photos/6", &admin, "image/png", png(4, 4, [1, 2, 3])).await.status(), 404);

    let colors = [[250, 10, 10], [10, 250, 10], [10, 10, 250]];
    for (slot, color) in colors.iter().enumerate() {
        let stored: Value = rig
            .raw(&format!("/api/wallpaper/photos/{slot}"), &admin, "image/png", png(40, 30, *color))
            .await
            .json()
            .await
            .unwrap();
        assert_eq!(stored["photos"][slot], true);
    }
    // A slot the phone never sent: the page sends it again.
    let missing = rig
        .json(Method::POST, "/api/wallpaper/compose", &admin,
            json!({"slots": [{"photo": 0, "crop": crop()}, {"photo": 4, "crop": crop()}]}))
        .await;
    assert_eq!(missing.status(), 409);
    assert_eq!(missing.json::<Value>().await.unwrap()["error"], "missing");
    let seven = rig
        .json(Method::POST, "/api/wallpaper/compose", &admin,
            json!({"slots": vec![json!({"photo": 0, "crop": crop()}); 7]}))
        .await;
    assert_eq!(seven.status(), 400);
    let outside = rig
        .json(Method::POST, "/api/wallpaper/compose", &admin,
            json!({"slots": [{"photo": 0, "crop": {"x": 0.5, "y": 0.0, "w": 1.0, "h": 1.0}}]}))
        .await;
    assert_eq!(outside.status(), 422);
    assert_eq!(outside.json::<Value>().await.unwrap()["code"], "WALLPAPER_COLLAGE");

    // Three photos, second and first swapped: 3 cells side by side on the 96×54 desktop.
    let applied = rig
        .json(Method::POST, "/api/wallpaper/compose", &admin, json!({"slots": [
            {"photo": 1, "crop": crop()}, {"photo": 0, "crop": crop()}, {"photo": 2, "crop": crop()}]}))
        .await;
    assert_eq!(applied.status(), 200);
    let applied: Value = applied.json().await.unwrap();
    let current = &applied["status"]["current"];
    assert_eq!(current["collageCount"], 3);
    assert_eq!((current["width"].as_u64(), current["height"].as_u64()), (Some(96), Some(54)));
    assert!(current["preview"].as_str().unwrap().starts_with("data:image/jpeg;base64,"));
    assert_eq!(applied["status"]["hasBackup"], true);
    assert_eq!(applied["photos"], json!([false, false, false, false, false, false]));
    // The recorded desktop shows the stored collage, with the "fill" style.
    let desktop: Value =
        serde_json::from_slice(&std::fs::read(wallpaper.join("simulated-desktop.json")).unwrap()).unwrap();
    let shown = desktop["path"].as_str().unwrap().to_owned();
    assert!(shown.starts_with(&wallpaper.to_string_lossy().into_owned()));
    assert_eq!(desktop["style"]["wallpaperStyle"], "10");
    let image = image::open(&shown).unwrap().to_rgb8();
    let left = image.get_pixel(10, 27).0;
    let middle = image.get_pixel(48, 27).0;
    assert!(left[1] > 200 && left[0] < 60, "left cell is photo 1 (green): {left:?}");
    assert!(middle[0] > 200 && middle[1] < 60, "middle cell is photo 0 (red): {middle:?}");

    let fit: Value = rig
        .json(Method::POST, "/api/wallpaper/fit", &admin, json!({"fit": "center"}))
        .await
        .json()
        .await
        .unwrap();
    assert_eq!(fit["status"]["fitMode"], "center");
    let bad_fit = rig.json(Method::POST, "/api/wallpaper/fit", &admin, json!({"fit": "zoom"})).await;
    assert_eq!(bad_fit.status(), 400);
    let restored: Value = rig
        .json(Method::POST, "/api/wallpaper/restore", &admin, json!({}))
        .await
        .json()
        .await
        .unwrap();
    assert_eq!(restored["status"]["current"], Value::Null);
    let desktop: Value =
        serde_json::from_slice(&std::fs::read(wallpaper.join("simulated-desktop.json")).unwrap()).unwrap();
    assert_eq!(desktop["path"], "");
    assert!(rig.audited("admin_wallpaperApply"));
    rig.server.shutdown().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn restore_without_a_backup_is_a_clear_refusal() {
    let dir = tempfile::tempdir().unwrap();
    let rig = Rig::with(SimHost::with_wallpaper(
        dir.path().join("wallpaper"),
        acc_wallpaper::Monitor { width: 32, height: 18 },
    ))
    .await;
    let admin = rig.cookie("admin").await;
    let refused = rig.json(Method::POST, "/api/wallpaper/restore", &admin, json!({})).await;
    assert_eq!(refused.status(), 409);
    assert_eq!(
        refused.json::<Value>().await.unwrap(),
        json!({"error": "wallpaper", "code": "WALLPAPER_NO_BACKUP"})
    );
    rig.server.shutdown().await;
}

/// What the 10-minute QR upload applied, as the app's `AppHost` would.
#[derive(Default)]
struct QrHost {
    applied: Mutex<Vec<(usize, u32, u32)>>,
}
impl acc_wallpaper::Host for QrHost {
    fn pc_name(&self) -> String {
        "test".into()
    }
    fn monitor(&self) -> acc_wallpaper::Monitor {
        acc_wallpaper::Monitor { width: 64, height: 36 }
    }
    fn apply(&self, collage: acc_wallpaper::RgbImage, count: usize) -> Result<(), acc_wallpaper::WallpaperError> {
        self.applied.lock().unwrap().push((count, collage.width(), collage.height()));
        Ok(())
    }
    fn session_changed(&self) {}
}

/// The whole 48123 token flow: page, one photo, the collage applied.
async fn qr_flow(client: &Client, token: &str, host: &QrHost, round: usize) {
    let base = format!("http://127.0.0.1:{}/u/{token}", acc_lan_web::config::WALLPAPER_PORT);
    assert_eq!(client.get(&base).send().await.unwrap().status(), 200, "page, round {round}");
    let session: Value = client.get(format!("{base}/api/session")).send().await.unwrap().json().await.unwrap();
    assert_eq!(session["pc"], "test");
    let photo = client
        .put(format!("{base}/api/photos/0"))
        .body(png(16, 9, [round as u8 * 40, 100, 100]))
        .send()
        .await
        .unwrap();
    assert_eq!(photo.status(), 204, "photo, round {round}");
    let compose = client
        .post(format!("{base}/api/compose"))
        .json(&json!({"slots": [{"photo": 0, "crop": crop()}]}))
        .send()
        .await
        .unwrap();
    assert_eq!(compose.status(), 204, "compose, round {round}");
    assert_eq!(host.applied.lock().unwrap().len(), round);
    // Without the token there is nothing.
    let guess = client
        .get(format!("http://127.0.0.1:{}/u/not-the-token", acc_lan_web::config::WALLPAPER_PORT))
        .send()
        .await
        .unwrap();
    assert_ne!(guess.status(), 200);
}

/// Spec §5.5 regression guard: the QR upload on 48123 keeps its token flow while LAN web is on,
/// off and on again, and both serve at the same time.
#[tokio::test(flavor = "multi_thread")]
async fn wallpaper_qr_upload_is_unaffected_when_lan_web_toggles() {
    let runtime = tokio::runtime::Handle::current();
    let qr_host = Arc::new(QrHost::default());
    let qr = acc_wallpaper::upload::Server::start(
        &runtime,
        (Ipv4Addr::LOCALHOST, acc_lan_web::config::WALLPAPER_PORT).into(),
        Duration::from_secs(600),
        qr_host.clone(),
    )
    .unwrap();
    let token = qr.session.token().to_owned();
    let client = Client::new();

    let dir = tempfile::tempdir().unwrap();
    let system = Arc::new(acc_winperm::SimulatedSystem::default());
    system.state().adapters[0].address = Ipv4Addr::LOCALHOST;
    let service = acc_lan_web::service::Service::new(dir.path(), Arc::new(SimHost::default()), system.clone());
    service.accounts.set_password(Role::Admin, "567890").unwrap();
    let free = std::net::TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap().local_addr().unwrap().port();
    let on = acc_lan_web::Settings {
        enabled: true,
        custom_port: Some(free),
        ..Default::default()
    };
    // The PC tab: choose the port, then allow it once (one UAC prompt, the LAN web rule only).
    service
        .configure(acc_lan_web::Settings { enabled: false, ..on.clone() })
        .await
        .unwrap();
    assert!(service.allow_firewall().unwrap().lets_the_phone_in());
    let prompts = system.state().prompts.len();

    for (round, enabled) in [(1, true), (2, false), (3, true)] {
        let status = service
            .configure(acc_lan_web::Settings { enabled, ..on.clone() })
            .await
            .unwrap();
        assert_eq!(status.phase, if enabled { "running" } else { "disabled" });
        if enabled {
            let port = status.port.unwrap();
            assert_ne!(port, acc_lan_web::config::WALLPAPER_PORT);
            // Both answer at once.
            let lan = client.get(format!("http://127.0.0.1:{port}/api/info")).send();
            let page = client.get(format!("http://127.0.0.1:{}/u/{token}", acc_lan_web::config::WALLPAPER_PORT)).send();
            let (lan, page) = tokio::join!(lan, page);
            assert_eq!(lan.unwrap().status(), 200);
            assert_eq!(page.unwrap().status(), 200);
            let login = client
                .post(format!("http://127.0.0.1:{port}/api/auth/login"))
                .header("X-ACC-Request", "1")
                .json(&json!({"role": "admin", "secret": "567890"}))
                .send()
                .await
                .unwrap();
            assert_eq!(login.status(), 200);
        }
        qr_flow(&client, &token, &qr_host, round).await;
        // The same token and session all along: LAN web never restarted the upload server.
        assert_eq!(qr.session.token(), token);
    }
    // Toggling never asked for another firewall prompt, and never for the wallpaper port.
    assert_eq!(system.state().prompts.len(), prompts);
    assert!(system
        .state()
        .prompts
        .iter()
        .all(|p| p.firewall_port != Some(acc_lan_web::config::WALLPAPER_PORT)));
    assert!(qr_host.applied.lock().unwrap().iter().all(|(count, w, h)| (*count, *w, *h) == (1, 64, 36)));

    service
        .configure(acc_lan_web::Settings { enabled: false, ..on })
        .await
        .unwrap();
    tokio::task::spawn_blocking(move || qr.stop(&runtime)).await.unwrap();
}

#[tokio::test]
async fn simulated_listing_rebuilds_the_tree() {
    let host = SimHost::default();
    let entries = host.files(1).await.unwrap();
    let setting = entries.iter().position(|e| e.path == "Setting").unwrap();
    assert!(entries[setting].is_directory);
    assert_eq!(entries[setting].parent_index, -1);
    let mt_sc = entries.iter().find(|e| e.path == "Setting/MT_SC.TXT").unwrap();
    assert_eq!(mt_sc.parent_index, setting as i32);
    assert_eq!(mt_sc.name, "MT_SC.TXT");
    assert!(entries.iter().all(|e| e.parent_index < entries.len() as i32));
}
