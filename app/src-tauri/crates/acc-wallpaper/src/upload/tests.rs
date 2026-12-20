use std::net::Ipv4Addr;
use std::sync::atomic::Ordering;

use image::ImageFormat;
use tokio::runtime::Runtime;

use super::*;
use crate::photo::tests::encoded;
use crate::testing::{free_port, host, request, runtime, try_request, Answer, FakeHost};

const PHONE: Ipv4Addr = Ipv4Addr::LOCALHOST;

struct Rig {
    runtime: Runtime,
    host: Arc<FakeHost>,
    address: SocketAddr,
    server: Server,
}

impl Rig {
    fn new(ttl: Duration) -> Self {
        let (runtime, host) = (runtime(), host());
        let address = SocketAddr::from((Ipv4Addr::LOCALHOST, free_port()));
        let server = Server::start(runtime.handle(), address, ttl, host.clone()).unwrap();
        Self {
            runtime,
            host,
            address,
            server,
        }
    }

    fn path(&self, route: &str) -> String {
        let token = self.server.session.token();
        if route.is_empty() {
            format!("/u/{token}")
        } else {
            format!("/u/{token}/{route}")
        }
    }

    fn send(&self, method: &str, route: &str, body: &[u8]) -> Answer {
        request(PHONE, self.address, method, &self.path(route), body)
    }

    fn compose(&self, photos: &[usize]) -> Answer {
        let slots: Vec<_> = photos
            .iter()
            .map(|photo| json!({ "photo": photo, "crop": { "x": 0, "y": 0, "w": 1, "h": 1 } }))
            .collect();
        self.send(
            "POST",
            "api/compose",
            json!({ "slots": slots }).to_string().as_bytes(),
        )
    }

    fn phase(&self) -> Phase {
        self.server.session.phase()
    }
}

#[test]
fn a_phone_goes_from_the_page_to_an_applied_collage() {
    let rig = Rig::new(SESSION_TTL);
    assert_eq!(rig.phase(), Phase::Waiting);

    let page = rig.send("GET", "", b"");
    assert_eq!(page.status, 200);
    assert!(page.text().contains(rig.server.session.token()));
    assert!(!page.text().contains("__BASE__"));
    assert_eq!(rig.phase(), Phase::Connected);

    let session = rig.send("GET", "api/session", b"").json();
    assert_eq!(session["pc"], "ACC-POS-02");
    assert_eq!(session["monitor"], json!({ "width": 320, "height": 181 }));
    assert_eq!(
        session["layouts"],
        json!([[1], [2], [3], [2, 2], [3, 2], [3, 3]])
    );
    assert!((598..=600).contains(&session["secondsLeft"].as_u64().unwrap()));
    assert_eq!(session["stored"], json!([]));

    assert_eq!(
        rig.send("POST", "api/editing", br#"{"count":5}"#).status,
        204
    );
    assert_eq!(rig.phase(), Phase::Editing { count: 5 });

    for slot in 0..5 {
        let photo = encoded(ImageFormat::Jpeg, 64, 48);
        assert_eq!(
            rig.send("PUT", &format!("api/photos/{slot}"), &photo)
                .status,
            204
        );
        assert_eq!(rig.phase(), Phase::Receiving);
        // What arrived can be loaded again after the phone reopens the page.
        assert_eq!(
            rig.send("GET", &format!("api/photos/{slot}"), b"").body,
            photo
        );
    }
    assert_eq!(
        rig.send("GET", "api/session", b"").json()["stored"],
        json!([0, 1, 2, 3, 4])
    );

    assert_eq!(rig.compose(&[4, 3, 2, 1, 0]).status, 204);
    assert!(matches!(rig.phase(), Phase::Applied { count: 5, .. }));
    let applied = rig.host.applied.lock().unwrap();
    let (image, count) = &applied[0];
    assert_eq!((image.dimensions(), *count), ((320, 181), 5));
    assert!(rig.host.changes.load(Ordering::SeqCst) >= 5);
}

#[test]
fn the_page_and_its_files_are_self_contained() {
    let rig = Rig::new(SESSION_TTL);
    for (route, kind) in [
        ("", "text/html"),
        ("app.css", "text/css"),
        ("app.js", "text/javascript"),
        ("logic.js", "text/javascript"),
        ("strings.js", "text/javascript"),
    ] {
        let answer = rig.send("GET", route, b"");
        assert_eq!(answer.status, 200, "{route}");
        let head = answer.head.to_lowercase();
        assert!(head.contains(&format!("content-type: {kind}")), "{route}");
        assert!(head.contains("cache-control: no-store"), "{route}");
        assert!(head.contains("default-src 'none'"), "{route}");
        assert!(
            !head.contains("http:") && !head.contains("https:"),
            "{route}"
        );
        let text = answer.text();
        for outside in ["http://", "https://", "url(//", "src=\"//", "@import"] {
            assert!(!text.contains(outside), "{route} refers to {outside}");
        }
    }
}

#[test]
fn without_the_token_nothing_is_served() {
    let rig = Rig::new(SESSION_TTL);
    for (path, status) in [
        ("/", 404),
        ("/favicon.ico", 404),
        ("/u", 404),
        ("/u/", 410),
        ("/u/AAAAAAAAAAAAAAAAAAAAAA", 410),
        ("/u/AAAAAAAAAAAAAAAAAAAAAA/api/session", 410),
        ("/u/AAAAAAAAAAAAAAAAAAAAAA/app.js", 410),
    ] {
        assert_eq!(
            request(PHONE, rig.address, "GET", path, b"").status,
            status,
            "{path}"
        );
    }
    assert_eq!(
        rig.phase(),
        Phase::Waiting,
        "guessing does not count as a phone"
    );

    let photo = encoded(ImageFormat::Jpeg, 8, 8);
    let guess = request(PHONE, rig.address, "PUT", "/u/x/api/photos/0", &photo);
    assert_eq!(guess.json()["error"], "expired");
    assert_eq!(rig.server.session.stored(), Vec::<usize>::new());
}

#[test]
fn a_second_phone_is_told_that_the_session_is_taken() {
    let rig = Rig::new(SESSION_TTL);
    assert_eq!(rig.send("GET", "", b"").status, 200);
    let other = Ipv4Addr::new(127, 0, 0, 2);
    let page = request(other, rig.address, "GET", &rig.path(""), b"");
    assert_eq!(page.status, 403);
    assert!(page.head.to_lowercase().contains("text/html"));
    let api = request(other, rig.address, "GET", &rig.path("api/session"), b"");
    assert_eq!(
        (api.status, api.json()["error"].as_str()),
        (403, Some("busy"))
    );
    assert_eq!(rig.send("GET", "api/session", b"").status, 200);
}

#[test]
fn refuses_what_is_not_a_photo_or_too_large() {
    let rig = Rig::new(SESSION_TTL);
    let not_a_photo = rig.send("PUT", "api/photos/0", b"#!/bin/sh");
    assert_eq!(
        (not_a_photo.status, not_a_photo.json()["error"].as_str()),
        (415, Some("format"))
    );

    let mut huge = encoded(ImageFormat::Jpeg, 8, 8);
    huge.resize(MAX_PHOTO_BYTES + 1, 0);
    if let Ok(answer) = try_request(PHONE, rig.address, "PUT", &rig.path("api/photos/0"), &huge) {
        assert_eq!(answer.status, 413);
    }
    assert_eq!(rig.server.session.stored(), Vec::<usize>::new());

    let photo = encoded(ImageFormat::Jpeg, 8, 8);
    for route in [
        "api/photos/6",
        "api/photos/-1",
        "api/photos/x",
        "api/photos/",
        "api/other",
    ] {
        assert_eq!(rig.send("PUT", route, &photo).status, 404, "{route}");
    }
    assert_eq!(rig.send("DELETE", "api/photos/0", b"").status, 404);
    assert_eq!(rig.send("GET", "api/photos/0", b"").status, 404);
}

#[test]
fn refuses_a_collage_it_cannot_make() {
    let rig = Rig::new(SESSION_TTL);
    for body in ["", "{}", r#"{"slots":[]}"#, r#"{"slots":[{"photo":0}]}"#] {
        assert_eq!(
            rig.send("POST", "api/compose", body.as_bytes()).status,
            400,
            "{body}"
        );
    }
    for body in [r#"{"count":0}"#, r#"{"count":7}"#, "x"] {
        assert_eq!(
            rig.send("POST", "api/editing", body.as_bytes()).status,
            400,
            "{body}"
        );
    }
    let missing = rig.compose(&[0]);
    assert_eq!(
        (missing.status, missing.json()["error"].as_str()),
        (409, Some("missing"))
    );
    assert_eq!(rig.phase(), Phase::Waiting);

    // Photos that only look like photos, and a desktop that refuses.
    rig.send("PUT", "api/photos/0", &[0xFF, 0xD8, 0xFF, 0xE0, 0, 16]);
    assert_eq!(rig.compose(&[0]).status, 500);
    assert!(matches!(rig.phase(), Phase::Failed { .. }));

    rig.host.fail.store(true, Ordering::SeqCst);
    rig.send("PUT", "api/photos/0", &encoded(ImageFormat::Jpeg, 8, 8));
    let refused = rig.compose(&[0]);
    assert_eq!(refused.status, 500);
    assert!(refused.json()["detail"]
        .as_str()
        .unwrap()
        .starts_with("WALLPAPER_POLICY_LOCKED:"));

    // And it can be tried again.
    rig.host.fail.store(false, Ordering::SeqCst);
    assert_eq!(rig.compose(&[0]).status, 204);
    assert!(matches!(rig.phase(), Phase::Applied { count: 1, .. }));
}

#[test]
fn stopping_closes_the_port_at_once() {
    let rig = Rig::new(SESSION_TTL);
    assert_eq!(rig.send("GET", "", b"").status, 200);
    let (path, session) = (rig.path(""), rig.server.session.clone());
    // A phone that keeps its connection open must not hold the port.
    let idle = std::net::TcpStream::connect(rig.address).unwrap();

    rig.server.stop(rig.runtime.handle());

    assert_eq!(session.phase(), Phase::Stopped);
    assert!(try_request(PHONE, rig.address, "GET", &path, b"").is_err());
    std::net::TcpListener::bind(rig.address).expect("the port is free again");
    drop(idle);
}

#[test]
fn the_server_closes_itself_when_the_time_is_over() {
    let rig = Rig::new(Duration::from_millis(300));
    let path = rig.path("");
    let give_up = Instant::now() + Duration::from_secs(10);
    while rig.phase() != Phase::Expired {
        assert!(Instant::now() < give_up, "never expired");
        std::thread::sleep(Duration::from_millis(20));
    }
    assert!(try_request(PHONE, rig.address, "GET", &path, b"").is_err());
    rig.runtime.block_on(rig.server.task).unwrap();
    assert_eq!(
        rig.host.changes.load(Ordering::SeqCst),
        1,
        "the screen is told"
    );
}

#[test]
fn a_port_in_use_is_named() {
    let rig = Rig::new(SESSION_TTL);
    let second = Server::start(
        rig.runtime.handle(),
        rig.address,
        SESSION_TTL,
        rig.host.clone(),
    );
    match second {
        Err(WallpaperError::PortInUse(port)) => assert_eq!(port, rig.address.port()),
        Err(other) => panic!("{other}"),
        Ok(_) => panic!("bound twice"),
    }
}
