//! `--check-only` end to end through the real `HttpFetcher` against a tiny HTTP server on
//! 127.0.0.1 (no external network: the remembered endpoint is local and answers, so the compiled-in
//! ones behind it are never asked). Manifest and installer are signed with ephemeral TEST-ONLY
//! keys generated here.

#[path = "../../acc-update/src/testkit.rs"]
mod testkit;

use std::collections::HashMap;
use std::fs;
use std::io::{self, BufRead, BufReader, Write};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use acc_launcher::check::{check_only, platform_key, CheckEnd, CheckOnly};
use acc_launcher::install::{Handoff, Installer};
use acc_launcher::lock;
use acc_update::endpoints::{EndpointCache, ENDPOINT_CACHE_FILE};
use acc_update::handoff::{self, MAX_INSTALLER_BYTES, PENDING_UPDATE_FILE, UPDATES_DIR};
use acc_update::history::{HistoryEvent, HistoryOutcome, UpdateHistory, UPDATE_HISTORY_FILE};
use acc_update::http::HttpFetcher;
use acc_update::signature::TrustedKeys;
use acc_update::status::ErrorStage;
use acc_update::Version;
use serde_json::json;
use testkit::TestKey;

const INSTALLED: &str = "1.1.20";
const INSTALLER_BYTES: &[u8] = b"TEST-ONLY installer 1.1.21";

/// Serves fixed bodies by path (404 otherwise) and counts the requests per path.
struct Server {
    port: u16,
    hits: Arc<Mutex<HashMap<String, usize>>>,
}

impl Server {
    fn start(routes: impl FnOnce(u16) -> HashMap<String, Vec<u8>>) -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let routes = routes(port);
        let hits = Arc::new(Mutex::new(HashMap::new()));
        let counter = Arc::clone(&hits);
        thread::spawn(move || {
            for mut stream in listener.incoming().flatten() {
                let mut request = String::new();
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                if reader.read_line(&mut request).is_err() {
                    continue;
                }
                // Drain the headers.
                let mut line = String::new();
                while reader.read_line(&mut line).is_ok_and(|n| n > 2) {
                    line.clear();
                }
                let path = request.split_whitespace().nth(1).unwrap_or("").to_owned();
                *counter.lock().unwrap().entry(path.clone()).or_default() += 1;
                let (status, body) = match routes.get(&path) {
                    Some(body) => ("200 OK", body.as_slice()),
                    None => ("404 Not Found", &b""[..]),
                };
                let head = format!(
                    "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    body.len()
                );
                let _ = stream.write_all(head.as_bytes());
                let _ = stream.write_all(body);
            }
        });
        Self { port, hits }
    }

    fn hits(&self, path: &str) -> usize {
        self.hits.lock().unwrap().get(path).copied().unwrap_or(0)
    }
}

/// Records each installer it is asked to run.
#[derive(Default)]
struct RecordingInstaller(Mutex<Vec<PathBuf>>);

impl Installer for RecordingInstaller {
    fn run(&self, installer: &Path) -> io::Result<i32> {
        self.0.lock().unwrap().push(installer.to_owned());
        Ok(0)
    }
}

struct Case {
    dir: tempfile::TempDir,
    key: TestKey,
    server: Server,
    installer: RecordingInstaller,
}

impl Case {
    /// A channel announcing `version`, whose installer the server serves as `served` but whose
    /// manifest signs [`INSTALLER_BYTES`]. An offered update: the policy does not force it.
    fn new(version: &str, served: &[u8]) -> Self {
        Self::with_acc(version, served, None)
    }

    /// The same, with `acc.force` set.
    fn forced(version: &str) -> Self {
        Self::with_acc(
            version,
            INSTALLER_BYTES,
            Some(json!({"schema": 1, "force": true})),
        )
    }

    fn with_acc(version: &str, served: &[u8], acc: Option<serde_json::Value>) -> Self {
        let key = TestKey::generate();
        let manifest_key = &key;
        let served = served.to_vec();
        let server = Server::start(|port| {
            let mut manifest = json!({
                "version": version,
                "pub_date": "2026-11-20T02:00:00Z",
                "platforms": {
                    platform_key().unwrap(): {
                        "signature": manifest_key.tauri_signature(INSTALLER_BYTES, "timestamp:1\tfile:setup.exe"),
                        "url": format!("http://127.0.0.1:{port}/setup.exe"),
                    }
                }
            });
            if let Some(acc) = acc {
                manifest["acc"] = acc;
            }
            let manifest = manifest.to_string().into_bytes();
            let minisig = manifest_key.sign(&manifest, "timestamp:1").into_bytes();
            HashMap::from([
                ("/latest.json".to_owned(), manifest),
                ("/latest.json.minisig".to_owned(), minisig),
                ("/setup.exe".to_owned(), served),
            ])
        });
        let dir = tempfile::tempdir().unwrap();
        let cache = EndpointCache {
            endpoints: vec![format!("http://127.0.0.1:{}/latest.json", server.port)],
        };
        cache.save(&dir.path().join(ENDPOINT_CACHE_FILE)).unwrap();
        Self {
            dir,
            key,
            server,
            installer: RecordingInstaller::default(),
        }
    }

    fn d(&self) -> &Path {
        self.dir.path()
    }

    fn updates(&self) -> PathBuf {
        self.d().join(UPDATES_DIR)
    }

    fn check_with(&self, max_installer: usize) -> Result<CheckEnd, ErrorStage> {
        let keys = TrustedKeys::parse(&[self.key.pubkey_tauri()]).unwrap();
        let fetcher = HttpFetcher::new(Duration::from_secs(10)).unwrap();
        let downloader = HttpFetcher::new(Duration::from_secs(10))
            .unwrap()
            .with_max_body(max_installer);
        let check = CheckOnly {
            data_dir: self.d(),
            installed: INSTALLED,
            keys: &keys,
            fetcher: &fetcher,
            downloader: &downloader,
            installer: &self.installer,
        };
        check_only(&check, std::time::SystemTime::now().into(), &mut |_| {}).map_err(|e| e.stage)
    }

    fn check(&self) -> Result<CheckEnd, ErrorStage> {
        self.check_with(MAX_INSTALLER_BYTES as usize)
    }

    fn ran(&self) -> Vec<PathBuf> {
        self.installer.0.lock().unwrap().clone()
    }

    fn history(&self) -> UpdateHistory {
        UpdateHistory::load(&self.d().join(UPDATE_HISTORY_FILE))
    }
}

fn v(s: &str) -> Version {
    Version::parse(s).unwrap()
}

#[test]
fn while_the_app_runs_the_update_is_staged_once_and_not_installed() {
    let case = Case::new("1.1.21", INSTALLER_BYTES);
    let _supervising = lock::try_acquire(case.d()).unwrap().unwrap();

    assert_eq!(
        case.check(),
        Ok(CheckEnd::Staged {
            version: v("1.1.21"),
            forced: false,
        })
    );

    let marker = handoff::load(&case.updates()).unwrap().unwrap();
    assert_eq!(marker.version, "1.1.21");
    assert!(!marker.rollback);
    assert_eq!(
        fs::read(case.updates().join(&marker.installer)).unwrap(),
        INSTALLER_BYTES
    );
    assert!(!case
        .updates()
        .join(format!("{}.part", marker.installer))
        .exists());
    assert!(case.ran().is_empty());

    // The next check finds it staged and does not download it again.
    assert_eq!(
        case.check(),
        Ok(CheckEnd::Staged {
            version: v("1.1.21"),
            forced: false,
        })
    );
    assert_eq!(case.server.hits("/setup.exe"), 1);
    assert_eq!(case.server.hits("/latest.json"), 2);

    let history = case.history();
    assert!(history.last_check_at.is_some());
    assert!(history.last_accepted_pub_date.is_some());
    let events: Vec<_> = history
        .entries
        .iter()
        .map(|e| (e.event, e.outcome))
        .collect();
    assert_eq!(
        events,
        [
            (HistoryEvent::Check, HistoryOutcome::Ok),
            (HistoryEvent::Download, HistoryOutcome::Ok),
            (HistoryEvent::Check, HistoryOutcome::Ok),
        ]
    );
}

#[test]
fn when_the_app_is_not_running_an_offered_update_is_only_staged() {
    let case = Case::new("1.1.21", INSTALLER_BYTES);

    assert_eq!(
        case.check(),
        Ok(CheckEnd::Staged {
            version: v("1.1.21"),
            forced: false,
        })
    );
    // Left for the launcher to install before it starts the app next time.
    assert_eq!(
        handoff::load(&case.updates()).unwrap().unwrap().version,
        "1.1.21"
    );
    assert!(case.ran().is_empty());
}

#[test]
fn when_the_app_is_not_running_a_forced_update_installs_directly() {
    let case = Case::forced("1.1.21");

    let end = case.check();

    assert_eq!(
        end,
        Ok(CheckEnd::Ran(Handoff::Installed {
            version: v("1.1.21")
        }))
    );
    assert_eq!(case.ran(), [case.updates().join("1.1.21-setup.exe")]);
    assert!(!case.updates().join(PENDING_UPDATE_FILE).exists());
    let last = case.history().entries.pop().unwrap();
    assert_eq!(
        (last.event, last.outcome),
        (HistoryEvent::Install, HistoryOutcome::Ok)
    );
}

#[test]
fn while_the_app_runs_even_a_forced_update_is_only_staged() {
    let case = Case::forced("1.1.21");
    let _supervising = lock::try_acquire(case.d()).unwrap().unwrap();

    assert_eq!(
        case.check(),
        Ok(CheckEnd::Staged {
            version: v("1.1.21"),
            forced: true,
        })
    );
    assert!(handoff::load(&case.updates()).unwrap().is_some());
    assert!(case.ran().is_empty());
}

#[test]
fn no_update_writes_nothing_to_updates() {
    let case = Case::new(INSTALLED, INSTALLER_BYTES);

    assert!(matches!(case.check(), Ok(CheckEnd::NothingToInstall(_))));
    assert!(!case.updates().exists());
    assert_eq!(case.server.hits("/setup.exe"), 0);
    assert!(case.ran().is_empty());
}

#[test]
fn a_tampered_download_is_never_written() {
    let case = Case::new("1.1.21", b"TEST-ONLY installer 1.1.21, tampered");

    assert_eq!(case.check(), Err(ErrorStage::Signature));
    assert!(!case.updates().exists());
    assert!(case.ran().is_empty());
    let last = case.history().entries.pop().unwrap();
    assert_eq!(
        (last.event, last.outcome),
        (HistoryEvent::Download, HistoryOutcome::Error)
    );
}

#[test]
fn an_installer_over_the_size_cap_is_refused() {
    let case = Case::new("1.1.21", INSTALLER_BYTES);

    assert_eq!(
        case.check_with(INSTALLER_BYTES.len() - 1),
        Err(ErrorStage::Download)
    );
    assert!(!case.updates().exists());
}
