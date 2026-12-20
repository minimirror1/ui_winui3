use std::net::Ipv4Addr;
use std::sync::Arc;

use acc_core::MemoryApiKeyStore;
use acc_winperm::{Answer, SimulatedSystem};
use tokio::runtime::Runtime;

use super::*;
use crate::testing::{free_port, host, request, runtime, try_request};

const PASSWORD: &str = "simulated-password";

struct Rig {
    phone: PhoneUpload<SimulatedSystem>,
    secret: Arc<MemoryApiKeyStore>,
    dir: tempfile::TempDir,
    _runtime: Runtime,
}

/// Lets a test look into the store the phone owns.
struct Shared(Arc<MemoryApiKeyStore>);

impl ApiKeyStore for Shared {
    fn load(&self) -> Result<String, acc_core::secret::ApiKeyError> {
        self.0.load()
    }
    fn save(&self, text: &str) -> Result<(), acc_core::secret::ApiKeyError> {
        self.0.save(text)
    }
}

impl Rig {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let runtime = runtime();
        let secret = Arc::new(MemoryApiKeyStore::new());
        let phone = PhoneUpload::new(
            SimulatedSystem::default(),
            Box::new(Shared(secret.clone())),
            host(),
            dir.path().to_path_buf(),
            runtime.handle().clone(),
        );
        phone
            .change_settings(SettingsChange {
                port: Some(free_port()),
                ..SettingsChange::default()
            })
            .unwrap();
        Self {
            phone,
            secret,
            dir,
            _runtime: runtime,
        }
    }

    fn change(&self, change: SettingsChange) {
        self.phone.change_settings(change).unwrap();
    }

    fn save_password(&self, save: bool) {
        self.change(SettingsChange {
            save_wifi_password: Some(save),
            ..SettingsChange::default()
        });
    }

    fn get(&self, url: &str) -> std::io::Result<u16> {
        let (host, path) = url
            .strip_prefix("http://")
            .unwrap()
            .split_once('/')
            .unwrap();
        let path = format!("/{path}");
        try_request(
            Ipv4Addr::LOCALHOST,
            host.parse().unwrap(),
            "GET",
            &path,
            b"",
        )
        .map(|answer| answer.status)
    }

    fn wifi_qr(&self) -> WifiQr {
        match self.phone.status().wifi {
            WifiStatus::Ready(qr) => qr,
            other => panic!("{other:?}"),
        }
    }
}

#[test]
fn nothing_listens_until_the_firewall_lets_the_phone_in() {
    let rig = Rig::new();
    let status = rig.phone.status();
    assert_eq!(status.firewall, Firewall::Missing);
    assert!(matches!(
        rig.phone.start(false),
        Err(WallpaperError::FirewallNotAllowed)
    ));
    assert_eq!(rig.phone.session(), None);
    std::net::TcpListener::bind((Ipv4Addr::LOCALHOST, status.port)).expect("never bound");

    assert_eq!(rig.phone.allow_firewall().unwrap(), ElevationResult::Done);
    assert_eq!(rig.phone.status().firewall, Firewall::Allowed);
    rig.phone.start(false).unwrap();
    let session = rig.phone.session().unwrap();
    assert_eq!(session.phase, Phase::Waiting);
    assert_eq!((session.expires_at - session.started_at).num_seconds(), 600);
    assert!(session
        .url
        .starts_with(&format!("http://127.0.0.1:{}/u/", status.port)));
    assert_eq!(rig.get(&session.url).unwrap(), 200);

    // The rule disappears: the check is live, so the next start is refused again.
    rig.phone
        .system
        .state()
        .firewall
        .as_mut()
        .unwrap()
        .inbound
        .clear();
    assert!(matches!(
        rig.phone.start(true),
        Err(WallpaperError::FirewallNotAllowed)
    ));
}

#[test]
fn one_prompt_covers_the_firewall_and_the_wifi_password() {
    let rig = Rig::new();
    assert!(matches!(rig.phone.status().wifi, WifiStatus::Locked { .. }));
    rig.phone.allow_firewall().unwrap();
    assert_eq!(rig.phone.system.state().prompts.len(), 1);
    assert_eq!(rig.wifi_qr().source, WifiSource::Saved);
    assert_eq!(rig.phone.reveal_wifi().unwrap().0, PASSWORD);

    // Known by now, so a new firewall prompt leaves the Wi-Fi alone.
    rig.phone.allow_firewall().unwrap();
    assert_eq!(rig.phone.system.state().prompts[1].wifi_profile, None);
}

#[test]
fn a_refused_prompt_is_reported_and_never_written_down() {
    let rig = Rig::new();
    let files = || {
        let mut files: Vec<_> = std::fs::read_dir(rig.dir.path())
            .unwrap()
            .map(|file| std::fs::read(file.unwrap().path()).unwrap())
            .collect();
        files.sort();
        files
    };
    let before = (files(), rig.phone.status());
    for (outcome, expected) in [
        (Outcome::Cancelled, ElevationResult::Cancelled),
        (
            Outcome::Blocked("policy (5)".to_owned()),
            ElevationResult::Blocked,
        ),
        (Outcome::HelperMissing, ElevationResult::HelperMissing),
        (
            Outcome::Failed("x".to_owned()),
            ElevationResult::Failed {
                detail: "x".to_owned(),
            },
        ),
    ] {
        rig.phone.system.state().answer = Answer::Refuse(outcome);
        assert_eq!(rig.phone.allow_firewall().unwrap(), expected);
        assert_eq!(rig.phone.read_wifi().unwrap(), expected);
    }
    assert_eq!((files(), rig.phone.status()), before);
    assert_eq!(rig.secret.load().unwrap(), "");

    // The same button works the next time.
    rig.phone.system.state().answer = Answer::Accept;
    assert_eq!(rig.phone.allow_firewall().unwrap(), ElevationResult::Done);
}

#[test]
fn a_moved_app_has_to_be_allowed_again() {
    let rig = Rig::new();
    rig.phone.allow_firewall().unwrap();
    rig.phone.system.state().app_exe = r"C:\ACC 2\animatronics-control-center.exe".into();
    assert_eq!(
        rig.phone.status().firewall,
        Firewall::Stale {
            reason: firewall::StaleReason::Path
        }
    );
    assert!(rig.phone.start(false).is_err());
    rig.phone.allow_firewall().unwrap();
    assert_eq!(rig.phone.status().firewall, Firewall::Allowed);
}

#[test]
fn refresh_gives_a_new_address_and_the_old_one_dies() {
    let rig = Rig::new();
    rig.phone.allow_firewall().unwrap();
    rig.phone.start(false).unwrap();
    let first = rig.phone.session().unwrap();
    rig.phone.start(false).unwrap();
    assert_eq!(
        rig.phone.session().unwrap(),
        first,
        "coming back to the tab keeps it"
    );

    // Another lease from the router: the QR would lead nowhere.
    rig.phone.system.state().adapters[0].address = Ipv4Addr::new(127, 0, 0, 4);
    rig.phone.start(false).unwrap();
    assert!(rig
        .phone
        .session()
        .unwrap()
        .url
        .starts_with("http://127.0.0.4:"));
    rig.phone.system.state().adapters[0].address = Ipv4Addr::LOCALHOST;

    rig.phone.start(true).unwrap();
    let second = rig.phone.session().unwrap();
    assert_ne!(second.url, first.url);
    assert_eq!(rig.get(&first.url).unwrap(), 410);
    assert_eq!(rig.get(&second.url).unwrap(), 200);

    rig.phone.stop();
    assert_eq!(rig.phone.session(), None);
    assert!(rig.get(&second.url).is_err());
}

#[test]
fn a_new_port_ends_the_session_and_needs_a_new_permission() {
    let rig = Rig::new();
    rig.phone.allow_firewall().unwrap();
    rig.phone.start(false).unwrap();
    let port = free_port();
    rig.change(SettingsChange {
        port: Some(port),
        ..SettingsChange::default()
    });
    let status = rig.phone.status();
    assert_eq!((status.port, status.session), (port, None));
    assert_eq!(
        status.firewall,
        Firewall::Stale {
            reason: firewall::StaleReason::Port
        }
    );
    assert!(rig
        .phone
        .change_settings(SettingsChange {
            port: Some(80),
            ..SettingsChange::default()
        })
        .is_err());
    assert_eq!(rig.phone.status().port, port);
}

#[test]
fn the_saved_password_survives_a_restart_and_can_be_cleared() {
    let rig = Rig::new();
    assert_eq!(rig.phone.read_wifi().unwrap(), ElevationResult::Done);
    let again = PhoneUpload::new(
        SimulatedSystem::default(),
        Box::new(Shared(rig.secret.clone())),
        host(),
        rig.dir.path().to_path_buf(),
        rig.phone.runtime.clone(),
    );
    assert_eq!(again.reveal_wifi().unwrap().0, PASSWORD);

    let settings = std::fs::read_to_string(rig.dir.path().join(SETTINGS_FILE)).unwrap();
    assert!(
        !settings.contains(PASSWORD),
        "only the credential store has it"
    );
    let status = serde_json::to_string(&again.status()).unwrap();
    assert!(
        !status.contains(PASSWORD),
        "the screen gets it only on request"
    );

    rig.phone.forget_wifi();
    assert!(matches!(rig.phone.status().wifi, WifiStatus::Locked { .. }));
    assert_eq!(rig.phone.reveal_wifi(), None);
    assert_eq!(rig.secret.load().unwrap(), "");
}

#[test]
fn without_saving_every_session_asks_again() {
    let rig = Rig::new();
    rig.phone.allow_firewall().unwrap();
    rig.save_password(false);
    assert_eq!(
        rig.secret.load().unwrap(),
        "",
        "switching it on clears the saved one"
    );
    assert!(matches!(rig.phone.status().wifi, WifiStatus::Locked { .. }));

    rig.phone.read_wifi().unwrap();
    assert_eq!(rig.wifi_qr().source, WifiSource::Session);
    assert_eq!(rig.secret.load().unwrap(), "");
    rig.phone.start(false).unwrap();
    assert_eq!(rig.wifi_qr().source, WifiSource::Session);
    rig.phone.stop();
    assert!(matches!(rig.phone.status().wifi, WifiStatus::Locked { .. }));

    // Changing one's mind keeps what was just read.
    rig.phone.read_wifi().unwrap();
    rig.save_password(true);
    assert_eq!(rig.wifi_qr().source, WifiSource::Saved);
}

#[test]
fn a_password_not_to_be_saved_goes_when_the_session_expires() {
    let mut rig = Rig::new();
    rig.phone.ttl = Duration::from_millis(200);
    rig.save_password(false);
    rig.phone.allow_firewall().unwrap();
    rig.phone.start(false).unwrap();
    let give_up = std::time::Instant::now() + Duration::from_secs(10);
    while rig.phone.session().unwrap().phase != Phase::Expired {
        assert!(std::time::Instant::now() < give_up);
        std::thread::sleep(Duration::from_millis(20));
    }
    assert_eq!(rig.phone.reveal_wifi(), None);
    // A new QR starts over on the same port.
    rig.phone.start(false).unwrap();
    assert!(!rig.phone.session().unwrap().phase.is_over());
}

#[test]
fn a_changed_network_is_stale_and_another_network_is_not_used() {
    let rig = Rig::new();
    rig.phone.read_wifi().unwrap();
    assert!(!rig.wifi_qr().stale);
    let with = |change: &dyn Fn(&mut WifiProfile)| {
        let mut state = rig.phone.system.state();
        if let WifiConnection::Connected(profile) = &mut state.wifi {
            change(profile);
        }
    };
    with(&|profile| profile.fingerprint = "simulated-2".to_owned());
    assert!(rig.wifi_qr().stale);
    with(&|profile| profile.ssid = "Next door".to_owned());
    assert!(matches!(rig.phone.status().wifi, WifiStatus::Locked { ssid } if ssid == "Next door"));
}

#[test]
fn wired_enterprise_open_and_unreadable_networks() {
    let rig = Rig::new();
    let set = |wifi| rig.phone.system.state().wifi = wifi;
    let profile = |security| {
        WifiConnection::Connected(WifiProfile {
            ssid: "Net".to_owned(),
            name: "Net".to_owned(),
            security,
            hidden: false,
            fingerprint: "f".to_owned(),
            password: None,
        })
    };
    set(profile(Security::Enterprise));
    assert!(matches!(
        rig.phone.status().wifi,
        WifiStatus::Enterprise { .. }
    ));
    set(profile(Security::Open));
    assert_eq!(rig.wifi_qr().security, Security::Open);
    set(WifiConnection::Unknown("denied (5)".to_owned()));
    assert!(matches!(
        rig.phone.status().wifi,
        WifiStatus::Unavailable { .. }
    ));
    set(WifiConnection::NotConnected);
    assert_eq!(rig.phone.status().wifi, WifiStatus::Wired);
    assert!(rig.phone.read_wifi().is_err());

    // The way out of all of them.
    assert!(rig
        .phone
        .enter_wifi("매장".to_owned(), "short".to_owned(), false)
        .is_err());
    rig.phone
        .enter_wifi("매장".to_owned(), "typed-in-1".to_owned(), true)
        .unwrap();
    let qr = rig.wifi_qr();
    assert!(qr.manual && !qr.stale);
    assert_eq!(qr.ssid, "매장");
    assert_eq!(rig.phone.reveal_wifi().unwrap().0, "typed-in-1");
}

#[test]
fn prefers_the_chosen_adapter_and_reports_none() {
    let rig = Rig::new();
    rig.phone.allow_firewall().unwrap();
    {
        let mut state = rig.phone.system.state();
        let mut second = state.adapters[0].clone();
        second.name = "이더넷".to_owned();
        second.address = Ipv4Addr::new(127, 0, 0, 3);
        state.adapters.push(second);
    }
    assert_eq!(rig.phone.status().adapter.as_deref(), Some("Wi-Fi"));
    rig.change(SettingsChange {
        adapter: Some("이더넷".to_owned()),
        ..SettingsChange::default()
    });
    rig.phone.start(false).unwrap();
    let url = rig.phone.session().unwrap().url;
    assert!(url.starts_with("http://127.0.0.3:"), "{url}");
    let port = rig.phone.status().port;
    let address = (Ipv4Addr::new(127, 0, 0, 3), port).into();
    assert_eq!(
        request(Ipv4Addr::LOCALHOST, address, "GET", "/", b"").status,
        404
    );
    rig.phone.stop();

    rig.phone.system.state().adapters.clear();
    assert!(matches!(
        rig.phone.start(false),
        Err(WallpaperError::NoNetwork)
    ));
}

#[test]
fn the_shape_the_panel_reads() {
    let rig = Rig::new();
    rig.phone.allow_firewall().unwrap();
    rig.phone.start(false).unwrap();
    let json = serde_json::to_value(rig.phone.status()).unwrap();
    assert_eq!(json["firewall"], serde_json::json!({ "state": "allowed" }));
    assert_eq!(json["adapters"][0]["kind"], "wifi");
    assert_eq!(json["adapters"][0]["address"], "127.0.0.1");
    assert_eq!(json["wifi"]["state"], "ready");
    assert_eq!(json["wifi"]["ssid"], "Store-WiFi");
    assert_eq!(json["wifi"]["source"], "saved");
    assert_eq!(json["saveWifiPassword"], true);
    assert_eq!(
        json["session"]["phase"],
        serde_json::json!({ "kind": "waiting" })
    );
    assert!(json["session"]["qrSvg"]
        .as_str()
        .unwrap()
        .starts_with("<svg"));
    assert!(json["session"]["expiresAt"].is_string());
    let change: SettingsChange = serde_json::from_str(r#"{"saveWifiPassword":false}"#).unwrap();
    assert_eq!(change.save_wifi_password, Some(false));
}
