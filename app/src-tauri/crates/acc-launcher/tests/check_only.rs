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
use acc_launcher::install::{install_pending, Handoff, InstallContext, Installer};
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
        let server = serve(
            &key,
            version,
            "2026-11-20T02:00:00Z",
            INSTALLER_BYTES,
            served,
            acc,
        );
        let dir = tempfile::tempdir().unwrap();
        let case = Self {
            dir,
            key,
            server,
            installer: RecordingInstaller::default(),
        };
        case.remember_server();
        case
    }

    /// A later manifest from the same channel: `version`, installer `bytes`, `acc`.
    fn announce(&mut self, version: &str, bytes: &[u8], acc: Option<serde_json::Value>) {
        self.server = serve(
            &self.key,
            version,
            "2026-11-21T02:00:00Z",
            bytes,
            bytes,
            acc,
        );
        self.remember_server();
    }

    fn remember_server(&self) {
        self.remember_server_with_channel(None);
    }

    /// `update-endpoints.json` naming the server, with an operator's `channel` override if any.
    fn remember_server_with_channel(&self, channel: Option<&str>) {
        let cache = EndpointCache {
            endpoints: vec![format!("http://127.0.0.1:{}/latest.json", self.server.port)],
            channel: channel.map(str::to_owned),
        };
        cache.save(&self.d().join(ENDPOINT_CACHE_FILE)).unwrap();
    }

    fn d(&self) -> &Path {
        self.dir.path()
    }

    fn updates(&self) -> PathBuf {
        self.d().join(UPDATES_DIR)
    }

    fn check_logged(&self, log: &mut Vec<String>) -> Result<CheckEnd, ErrorStage> {
        self.check_impl(MAX_INSTALLER_BYTES as usize, &mut |line| {
            log.push(line.to_owned())
        })
    }

    fn check_with(&self, max_installer: usize) -> Result<CheckEnd, ErrorStage> {
        self.check_impl(max_installer, &mut |_| {})
    }

    fn check_impl(
        &self,
        max_installer: usize,
        log: &mut dyn FnMut(&str),
    ) -> Result<CheckEnd, ErrorStage> {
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
        check_only(&check, std::time::SystemTime::now().into(), log).map_err(|e| e.stage)
    }

    fn check(&self) -> Result<CheckEnd, ErrorStage> {
        self.check_with(MAX_INSTALLER_BYTES as usize)
    }

    /// What the launcher does with `updates/` at its next start, before it runs the app.
    fn install_pending(&self) -> Handoff {
        let keys = TrustedKeys::parse(&[self.key.pubkey_tauri()]).unwrap();
        let ctx = InstallContext {
            data_dir: self.d(),
            installed: INSTALLED,
            keys: Some(&keys),
            installer: &self.installer,
        };
        install_pending(&ctx, std::time::SystemTime::now().into(), &mut |_| {})
    }

    /// The installers run, each shown as the cached `updates/<name>` its private copy
    /// `updates/.exec/<unique>/<name>` was made from (audit I9).
    fn ran(&self) -> Vec<PathBuf> {
        let exec = self.updates().join(handoff::EXEC_DIR);
        self.installer
            .0
            .lock()
            .unwrap()
            .iter()
            .map(|path| {
                let unique = path.parent().unwrap();
                assert_eq!(unique.parent(), Some(exec.as_path()), "{path:?}");
                self.updates().join(path.file_name().unwrap())
            })
            .collect()
    }

    fn history(&self) -> UpdateHistory {
        UpdateHistory::load(&self.d().join(UPDATE_HISTORY_FILE))
    }
}

/// A server whose manifest (signed by `key`) announces `version` with the signature of `signed`,
/// and which serves `served` as the installer.
fn serve(
    key: &TestKey,
    version: &str,
    pub_date: &str,
    signed: &[u8],
    served: &[u8],
    acc: Option<serde_json::Value>,
) -> Server {
    let served = served.to_vec();
    Server::start(|port| {
        let mut manifest = json!({
            "version": version,
            "pub_date": pub_date,
            "platforms": {
                platform_key().unwrap(): {
                    "signature": key.tauri_signature(signed, "timestamp:1\tfile:setup.exe"),
                    "url": format!("http://127.0.0.1:{port}/setup.exe"),
                }
            }
        });
        if let Some(acc) = acc {
            manifest["acc"] = acc;
        }
        let manifest = manifest.to_string().into_bytes();
        let minisig = key.sign(&manifest, "timestamp:1").into_bytes();
        HashMap::from([
            ("/latest.json".to_owned(), manifest),
            ("/latest.json.minisig".to_owned(), minisig),
            ("/setup.exe".to_owned(), served),
        ])
    })
}

fn v(s: &str) -> Version {
    Version::parse(s).unwrap()
}

/// The names in `updates/`, sorted.
fn listing(updates: &Path) -> Vec<String> {
    let mut names: Vec<_> = fs::read_dir(updates)
        .unwrap()
        .map(|e| e.unwrap().file_name().into_string().unwrap())
        .collect();
    names.sort();
    names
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
    assert!(case.ran().is_empty());
    // A second scheduled check neither downloads it again nor installs it.
    assert_eq!(
        case.check(),
        Ok(CheckEnd::Staged {
            version: v("1.1.21"),
            forced: false,
        })
    );
    assert_eq!(case.server.hits("/setup.exe"), 1);
    assert!(case.ran().is_empty());

    // Left for the launcher to install before it starts the app next time.
    assert_eq!(
        case.install_pending(),
        Handoff::Installed {
            version: v("1.1.21")
        }
    );
    assert_eq!(case.ran(), [case.updates().join("1.1.21-setup.exe")]);
}

#[test]
fn a_newer_release_supersedes_the_staged_one_and_its_files() {
    let mut case = Case::new("1.1.21", INSTALLER_BYTES);
    assert!(matches!(case.check(), Ok(CheckEnd::Staged { .. })));

    case.announce("1.1.22", b"TEST-ONLY installer 1.1.22", None);
    assert_eq!(
        case.check(),
        Ok(CheckEnd::Staged {
            version: v("1.1.22"),
            forced: false,
        })
    );

    // 1.1.21 was never installed: left behind it would pass for "previous" in the rollback cache
    // once 1.1.22 is installed.
    assert_eq!(
        listing(&case.updates()),
        [
            "1.1.22-setup.exe",
            "1.1.22-setup.exe.sig",
            PENDING_UPDATE_FILE
        ]
    );
    assert_eq!(
        case.install_pending(),
        Handoff::Installed {
            version: v("1.1.22")
        }
    );
}

#[test]
fn a_release_the_policy_withdraws_is_unstaged() {
    let pulled = [
        // The channel went back to the installed version.
        (INSTALLED, None),
        // The rollout narrowed to no one.
        ("1.1.21", Some(json!({"schema": 1, "rollout_percent": 0}))),
    ];
    for (version, acc) in pulled {
        let mut case = Case::new("1.1.21", INSTALLER_BYTES);
        assert!(matches!(case.check(), Ok(CheckEnd::Staged { .. })));

        case.announce(version, INSTALLER_BYTES, acc.clone());
        assert!(
            matches!(case.check(), Ok(CheckEnd::NothingToInstall(_))),
            "{version} {acc:?}"
        );

        assert!(listing(&case.updates()).is_empty(), "{version} {acc:?}");
        assert_eq!(case.install_pending(), Handoff::Nothing);
        assert!(case.ran().is_empty());
    }
}

#[test]
fn withdrawing_a_staged_rollback_keeps_the_cached_installer() {
    let case = Case::new(INSTALLED, INSTALLER_BYTES);
    let bytes = b"TEST-ONLY installer 1.1.19";
    let signature = case
        .key
        .tauri_signature(bytes, "timestamp:1\tfile:setup.exe");
    let now = std::time::SystemTime::now().into();
    handoff::stage(&case.updates(), &v("1.1.19"), bytes, &signature, true, now).unwrap();

    assert!(matches!(case.check(), Ok(CheckEnd::NothingToInstall(_))));

    assert_eq!(
        listing(&case.updates()),
        ["1.1.19-setup.exe", "1.1.19-setup.exe.sig"]
    );
}

#[test]
fn a_check_that_fails_leaves_the_staged_update_alone() {
    let mut case = Case::new("1.1.21", INSTALLER_BYTES);
    assert!(matches!(case.check(), Ok(CheckEnd::Staged { .. })));
    let staged = listing(&case.updates());

    // A manifest signed by a key the client does not trust.
    let trusted = std::mem::replace(&mut case.key, TestKey::generate());
    case.announce(INSTALLED, INSTALLER_BYTES, None);
    case.key = trusted;
    assert_eq!(case.check(), Err(ErrorStage::Signature));

    assert_eq!(listing(&case.updates()), staged);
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

/// Audit I9: an app started without the launcher (old shortcut, direct launch) holds no supervisor
/// lock, but it holds the app-instance lock; the NSIS installer must not kill it mid-transfer.
#[test]
fn a_forced_update_is_only_staged_while_a_direct_launched_app_runs() {
    let case = Case::forced("1.1.21");
    let _app = handoff::hold_app_instance_lock(case.d()).unwrap().unwrap();

    let mut log = Vec::new();
    assert_eq!(
        case.check_logged(&mut log),
        Ok(CheckEnd::Staged {
            version: v("1.1.21"),
            forced: true,
        })
    );
    assert!(case.ran().is_empty(), "the installer never ran");
    assert!(handoff::load(&case.updates()).unwrap().is_some());
    assert!(
        log.iter().any(|l| l.contains("app instance is running")),
        "{log:?}"
    );
    // The supervisor lock was not kept: a launcher started now can still install it.
    assert!(lock::try_acquire(case.d()).unwrap().is_some());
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

const MIRROR: &str = "https://mirror.invalid/latest.json";

/// A canary manifest, as the canary release serves it (`acc.channel = "canary"`), listing
/// [`MIRROR`] so a check that accepts it rewrites `update-endpoints.json`.
fn canary_case() -> Case {
    Case::with_acc(
        "1.1.21",
        INSTALLER_BYTES,
        Some(json!({"schema": 1, "channel": "canary", "endpoints": [MIRROR]})),
    )
}

// The env override (`ACC_UPDATE_CHANNEL`) goes through the same `client_channel` and is covered by
// `acc-update`'s pure `resolve_channel` tests; these tests leave the process env alone.

#[test]
fn a_canary_manifest_is_a_channel_mismatch_without_an_override() {
    let case = canary_case();

    match case.check() {
        Ok(CheckEnd::NothingToInstall(decision)) => assert!(
            decision.contains("ChannelMismatch") && decision.contains("\"stable\""),
            "{decision}"
        ),
        other => panic!("{other:?}"),
    }
    assert!(!case.updates().exists());
    assert_eq!(case.server.hits("/setup.exe"), 0);
}

#[test]
fn the_endpoints_file_channel_lets_a_canary_client_take_the_canary_release() {
    let case = canary_case();
    case.remember_server_with_channel(Some("canary"));

    assert_eq!(
        case.check(),
        Ok(CheckEnd::Staged {
            version: v("1.1.21"),
            forced: false,
        })
    );
    assert_eq!(case.server.hits("/setup.exe"), 1);
    // The check saved the manifest's mirror list and kept the operator's override.
    let cache = EndpointCache::load(&case.d().join(ENDPOINT_CACHE_FILE));
    assert_eq!(cache.endpoints, [MIRROR]);
    assert_eq!(cache.channel.as_deref(), Some("canary"));
}

#[test]
fn an_invalid_endpoints_file_channel_falls_back_to_stable() {
    let case = canary_case();
    case.remember_server_with_channel(Some("nightly"));

    assert!(
        matches!(&case.check(), Ok(CheckEnd::NothingToInstall(d)) if d.contains("ChannelMismatch")),
    );
    assert!(!case.updates().exists());
}

fn leftover_copy(case: &Case) -> PathBuf {
    let copy = case
        .updates()
        .join(handoff::EXEC_DIR)
        .join("1-0-1800000000000000000");
    fs::create_dir_all(&copy).unwrap();
    fs::write(copy.join("1.1.19-setup.exe"), b"TEST-ONLY").unwrap();
    copy
}

#[test]
fn a_check_that_takes_the_supervisor_lock_sweeps_leftover_installer_copies() {
    let case = Case::forced("1.1.21");
    let copy = leftover_copy(&case);

    assert!(matches!(case.check(), Ok(CheckEnd::Ran(_))));

    assert!(!copy.exists());
    assert!(!case.updates().join(handoff::EXEC_DIR).exists());
}

#[test]
fn a_check_without_the_supervisor_lock_leaves_installer_copies_alone() {
    let case = Case::forced("1.1.21");
    let copy = leftover_copy(&case);
    let _supervising = lock::try_acquire(case.d()).unwrap().unwrap();

    assert!(matches!(case.check(), Ok(CheckEnd::Staged { .. })));

    assert!(copy.exists());
}
