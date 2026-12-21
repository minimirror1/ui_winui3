//! The phone panel of 설정 › 바탕화면: firewall check → upload session, and the Wi-Fi QR.
//!
//! Every status is read live. A refused UAC prompt is an [`ElevationResult`] and nothing else: it
//! is not kept here or on disk, so the same button works again next time.

use std::net::SocketAddrV4;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError, TryLockError};
use std::time::Duration;

use acc_core::ApiKeyStore;
use acc_winperm::elevate::LOWEST_PORT;
use acc_winperm::wifi::qr_text;
use acc_winperm::{
    adapters, firewall, Adapter, Firewall, Outcome, Password, RuleSpec, Security, System, Task,
    WifiConnection, WifiProfile,
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use tokio::runtime::Handle;

use crate::store::{read_json, write_json};
use crate::upload::{Host, Phase, Server, SESSION_TTL};
use crate::{qr, WallpaperError};

pub const DEFAULT_PORT: u16 = 48123;
const SETTINGS_FILE: &str = "phone-upload.json";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct Settings {
    port: u16,
    /// Name of the chosen network adapter; its address may change.
    adapter: Option<String>,
    save_wifi_password: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            port: DEFAULT_PORT,
            adapter: None,
            save_wifi_password: true,
        }
    }
}

/// A Wi-Fi password and the network it is for: one JSON text in the credential store.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
struct KnownWifi {
    ssid: String,
    security: Security,
    hidden: bool,
    password: Password,
    /// The Windows profile it was read from; `None` when typed in.
    fingerprint: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum WifiSource {
    /// Windows gave it out without administrator rights, or there is no password.
    Windows,
    Saved,
    /// Read for this session only ("비밀번호 저장 안 함").
    Session,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WifiQr {
    pub ssid: String,
    pub security: Security,
    pub source: WifiSource,
    /// Typed in by hand.
    pub manual: bool,
    /// The network changed in Windows since the password was read.
    pub stale: bool,
    pub svg: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase", tag = "state")]
pub enum WifiStatus {
    Ready(WifiQr),
    /// Connected, but the password needs an administrator.
    Locked {
        ssid: String,
    },
    /// No Wi-Fi connection to read from.
    Wired,
    Enterprise {
        ssid: String,
    },
    Unavailable {
        detail: String,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionStatus {
    pub url: String,
    pub qr_svg: String,
    pub started_at: DateTime<Utc>,
    pub expires_at: DateTime<Utc>,
    pub phase: Phase,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PhoneStatus {
    pub supported: bool,
    pub firewall: Firewall,
    /// For an administrator of a PC that refuses the prompt.
    pub firewall_command: String,
    pub port: u16,
    pub adapters: Vec<Adapter>,
    /// The adapter in use, by name.
    pub adapter: Option<String>,
    pub wifi: WifiStatus,
    pub save_wifi_password: bool,
    pub session: Option<SessionStatus>,
}

/// How a UAC prompt ended.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum ElevationResult {
    Done,
    Cancelled,
    Blocked,
    HelperMissing,
    Failed { detail: String },
}

/// `undefined` (leave alone) fields of a settings change.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", default, deny_unknown_fields)]
pub struct SettingsChange {
    pub port: Option<u16>,
    pub adapter: Option<String>,
    pub save_wifi_password: Option<bool>,
}

struct Running {
    server: Server,
    address: SocketAddrV4,
    url: String,
    qr_svg: String,
    started_at: DateTime<Utc>,
    expires_at: DateTime<Utc>,
}

#[derive(Default)]
struct State {
    running: Option<Running>,
    /// A password that must not be saved, until the session ends.
    session_wifi: Option<KnownWifi>,
}

type Secret = Box<dyn ApiKeyStore + Send + Sync>;

/// Owned by the app, not by the screen: the session outlives leaving the tab. All methods block.
pub struct PhoneUpload<S> {
    system: S,
    secret: Secret,
    host: Arc<dyn Host>,
    settings_file: PathBuf,
    runtime: Handle,
    ttl: Duration,
    state: Mutex<State>,
    prompt: Mutex<()>,
}

impl<S: System> PhoneUpload<S> {
    pub fn new(
        system: S,
        secret: Secret,
        host: Arc<dyn Host>,
        storage_dir: PathBuf,
        runtime: Handle,
    ) -> Self {
        Self {
            system,
            secret,
            host,
            settings_file: storage_dir.join(SETTINGS_FILE),
            runtime,
            ttl: SESSION_TTL,
            state: Mutex::default(),
            prompt: Mutex::new(()),
        }
    }

    fn state(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn settings(&self) -> Settings {
        read_json(&self.settings_file).unwrap_or_default()
    }

    pub fn status(&self) -> PhoneStatus {
        let settings = self.settings();
        let adapters = self.system.adapters();
        let spec = self.rule(settings.port);
        PhoneStatus {
            supported: self.system.supported(),
            firewall: self.firewall(&spec),
            firewall_command: firewall::powershell_command(&spec),
            port: settings.port,
            adapter: self
                .choose_adapter(&adapters, &settings)
                .map(|adapter| adapter.name.clone()),
            adapters,
            wifi: self.wifi(),
            save_wifi_password: settings.save_wifi_password,
            session: self.session(),
        }
    }

    /// Only the session: cheap enough for every change of its phase.
    pub fn session(&self) -> Option<SessionStatus> {
        self.state().running.as_ref().map(|running| SessionStatus {
            url: running.url.clone(),
            qr_svg: running.qr_svg.clone(),
            started_at: running.started_at,
            expires_at: running.expires_at,
            phase: running.server.session.phase(),
        })
    }

    /// Opens the upload server, if the firewall lets phones in. A live session is left alone, unless
    /// the PC's address has changed under it or `restart` asks for a new link and ten more minutes.
    pub fn start(&self, restart: bool) -> Result<(), WallpaperError> {
        if !self.system.supported() {
            return Err(WallpaperError::Unsupported);
        }
        let settings = self.settings();
        if !self.firewall(&self.rule(settings.port)).lets_the_phone_in() {
            return Err(WallpaperError::FirewallNotAllowed);
        }
        let adapters = self.system.adapters();
        let adapter = self
            .choose_adapter(&adapters, &settings)
            .ok_or(WallpaperError::NoNetwork)?;
        let address = SocketAddrV4::new(adapter.address, settings.port);

        let mut state = self.state();
        if let Some(running) = state.running.take() {
            let alive = !running.server.session.phase().is_over();
            if !restart && alive && running.address == address {
                state.running = Some(running);
                return Ok(());
            }
            running.server.stop(&self.runtime);
        }
        let started_at = Utc::now();
        let server = Server::start(&self.runtime, address.into(), self.ttl, self.host.clone())?;
        let url = format!("http://{address}/u/{}", server.session.token());
        state.running = Some(Running {
            qr_svg: qr::svg(&url).ok_or(WallpaperError::Invalid("the address is too long"))?,
            url,
            started_at,
            expires_at: started_at + self.ttl,
            address,
            server,
        });
        Ok(())
    }

    /// Closes the server and forgets a password that was not to be saved.
    pub fn stop(&self) {
        let mut state = self.state();
        state.session_wifi = None;
        if let Some(running) = state.running.take() {
            running.server.stop(&self.runtime);
        }
    }

    /// One UAC prompt to open the port; also reads the Wi-Fi password when that needs one too.
    pub fn allow_firewall(&self) -> Result<ElevationResult, WallpaperError> {
        let wifi_profile = match self.wifi() {
            WifiStatus::Locked { .. } => self.profile().map(|profile| profile.name),
            _ => None,
        };
        self.elevate(Task {
            firewall_port: Some(self.settings().port),
            wifi_profile,
            lan_web: None,
        })
    }

    /// One UAC prompt to read the password of the Wi-Fi this PC is on.
    pub fn read_wifi(&self) -> Result<ElevationResult, WallpaperError> {
        let profile = self
            .profile()
            .ok_or(WallpaperError::Invalid("this PC is not on a Wi-Fi network"))?;
        self.elevate(Task {
            firewall_port: None,
            wifi_profile: Some(profile.name),
            lan_web: None,
        })
    }

    fn elevate(&self, task: Task) -> Result<ElevationResult, WallpaperError> {
        if !self.system.supported() {
            return Err(WallpaperError::Unsupported);
        }
        // Two prompts on top of each other would only confuse.
        let _one_prompt = match self.prompt.try_lock() {
            Ok(guard) => guard,
            Err(TryLockError::Poisoned(guard)) => guard.into_inner(),
            Err(TryLockError::WouldBlock) => return Err(WallpaperError::ElevationBusy),
        };
        let reply = match self.system.elevate(&task) {
            Outcome::Done(reply) => reply,
            Outcome::Cancelled => return Ok(ElevationResult::Cancelled),
            Outcome::HelperMissing => return Ok(ElevationResult::HelperMissing),
            Outcome::Blocked(detail) => {
                tracing::warn!(detail, "wallpaper upload: UAC prompt blocked");
                return Ok(ElevationResult::Blocked);
            }
            Outcome::Failed(detail) => return Ok(ElevationResult::Failed { detail }),
        };
        let mut failed = reply.firewall.and_then(Result::err);
        match reply.password {
            Some(Ok(password)) => {
                // The profile as it is now: that is what the password belongs to.
                if let Some(profile) = self
                    .profile()
                    .filter(|profile| Some(&profile.name) == task.wifi_profile.as_ref())
                {
                    self.remember(KnownWifi {
                        ssid: profile.ssid,
                        security: profile.security,
                        hidden: profile.hidden,
                        password,
                        fingerprint: Some(profile.fingerprint),
                    });
                }
            }
            // With the firewall open, a missing Wi-Fi password is not a failure: the Wi-Fi row
            // still offers to read it.
            Some(Err(detail)) if task.firewall_port.is_none() => failed = Some(detail),
            Some(Err(_)) | None => {}
        }
        Ok(match failed {
            Some(detail) => ElevationResult::Failed { detail },
            None => ElevationResult::Done,
        })
    }

    /// A network typed in by hand (a wired PC, or no administrator).
    pub fn enter_wifi(
        &self,
        ssid: String,
        password: String,
        hidden: bool,
    ) -> Result<(), WallpaperError> {
        let security = if password.is_empty() {
            Security::Open
        } else {
            Security::Wpa2
        };
        if qr_text(&ssid, security, &password, hidden).is_none() {
            return Err(WallpaperError::Invalid(
                "the Wi-Fi name is 1 to 32 bytes and the password 8 to 63 characters",
            ));
        }
        self.remember(KnownWifi {
            ssid,
            security,
            hidden,
            password: Password(password),
            fingerprint: None,
        });
        Ok(())
    }

    /// The password in the Wi-Fi QR, for the moment staff ask to see it.
    pub fn reveal_wifi(&self) -> Option<Password> {
        self.known_for(&self.system.wifi())
            .map(|(known, _)| known.password)
    }

    /// Deletes the saved password.
    pub fn forget_wifi(&self) {
        self.state().session_wifi = None;
        self.save_secret(None);
    }

    /// A new port or adapter ends the session: its address no longer works.
    pub fn change_settings(&self, change: SettingsChange) -> Result<(), WallpaperError> {
        if change.port.is_some_and(|port| port < LOWEST_PORT) {
            return Err(WallpaperError::Invalid("the port must be 1024 to 65535"));
        }
        let before = self.settings();
        let after = Settings {
            port: change.port.unwrap_or(before.port),
            adapter: change.adapter.or(before.adapter.clone()),
            save_wifi_password: change
                .save_wifi_password
                .unwrap_or(before.save_wifi_password),
        };
        if after == before {
            return Ok(());
        }
        write_json(&self.settings_file, &after).map_err(WallpaperError::Storage)?;
        if (after.port, &after.adapter) != (before.port, &before.adapter) {
            if let Some(running) = self.state().running.take() {
                running.server.stop(&self.runtime);
            }
        }
        if before.save_wifi_password && !after.save_wifi_password {
            self.forget_wifi();
        }
        if !before.save_wifi_password && after.save_wifi_password {
            let known = self.state().session_wifi.take();
            if let Some(known) = known {
                self.remember(known);
            }
        }
        Ok(())
    }

    fn rule(&self, port: u16) -> RuleSpec {
        RuleSpec {
            exe: self.system.app_exe(),
            port,
        }
    }

    fn firewall(&self, spec: &RuleSpec) -> Firewall {
        match self.system.firewall() {
            Ok(snapshot) => firewall::classify(&snapshot, spec),
            Err(detail) => Firewall::Unknown { detail },
        }
    }

    fn choose_adapter<'a>(
        &self,
        adapters: &'a [Adapter],
        settings: &Settings,
    ) -> Option<&'a Adapter> {
        adapters::choose(
            adapters,
            settings.adapter.as_deref(),
            self.system.default_route(),
        )
    }

    fn profile(&self) -> Option<WifiProfile> {
        match self.system.wifi() {
            WifiConnection::Connected(profile) => Some(profile),
            _ => None,
        }
    }

    fn wifi(&self) -> WifiStatus {
        let connection = self.system.wifi();
        if let Some((known, source)) = self.known_for(&connection) {
            if let Some(svg) = qr_text(&known.ssid, known.security, &known.password.0, known.hidden)
                .and_then(|text| qr::svg(&text))
            {
                let stale = match (&connection, &known.fingerprint) {
                    (WifiConnection::Connected(profile), Some(fingerprint)) => {
                        profile.fingerprint != *fingerprint
                    }
                    _ => false,
                };
                return WifiStatus::Ready(WifiQr {
                    manual: known.fingerprint.is_none(),
                    ssid: known.ssid,
                    security: known.security,
                    source,
                    stale,
                    svg,
                });
            }
        }
        match connection {
            WifiConnection::Connected(WifiProfile {
                ssid,
                security: Security::Enterprise,
                ..
            }) => WifiStatus::Enterprise { ssid },
            WifiConnection::Connected(profile) => WifiStatus::Locked { ssid: profile.ssid },
            WifiConnection::NotConnected => WifiStatus::Wired,
            WifiConnection::Unknown(detail) => WifiStatus::Unavailable { detail },
        }
    }

    /// What the QR is made from: a network typed in by hand first, then the one this PC is on.
    /// Without a connection to compare with, the last known network is the store's.
    fn known_for(&self, connection: &WifiConnection) -> Option<(KnownWifi, WifiSource)> {
        let known = self.remembered();
        if let WifiConnection::Connected(profile) = connection {
            let fits = known
                .as_ref()
                .is_some_and(|(k, _)| k.fingerprint.is_none() || k.ssid == profile.ssid);
            let readable = profile.password.is_some() || profile.security == Security::Open;
            let typed_in = fits && known.as_ref().is_some_and(|(k, _)| k.fingerprint.is_none());
            if readable && !typed_in {
                return Some((
                    KnownWifi {
                        ssid: profile.ssid.clone(),
                        security: profile.security,
                        hidden: profile.hidden,
                        password: profile.password.clone().unwrap_or(Password(String::new())),
                        fingerprint: Some(profile.fingerprint.clone()),
                    },
                    WifiSource::Windows,
                ));
            }
            return known.filter(|_| fits);
        }
        known
    }

    fn remembered(&self) -> Option<(KnownWifi, WifiSource)> {
        {
            let mut state = self.state();
            let over = state
                .running
                .as_ref()
                .is_some_and(|running| running.server.session.phase().is_over());
            if over {
                state.session_wifi = None;
            }
            if let Some(known) = &state.session_wifi {
                return Some((known.clone(), WifiSource::Session));
            }
        }
        let saved = self
            .secret
            .load()
            .inspect_err(|error| tracing::warn!(%error, "wallpaper upload: Wi-Fi password"))
            .ok()
            .filter(|saved| !saved.is_empty())?;
        // An error message could quote the text, so there is none.
        let known = serde_json::from_str(&saved).ok()?;
        Some((known, WifiSource::Saved))
    }

    /// Saves the password, or keeps it for this session when it must not or cannot be saved.
    fn remember(&self, known: KnownWifi) {
        let saved = self.settings().save_wifi_password && self.save_secret(Some(&known));
        self.state().session_wifi = (!saved).then_some(known);
    }

    fn save_secret(&self, known: Option<&KnownWifi>) -> bool {
        let text = known.map_or(Ok(String::new()), serde_json::to_string);
        let Ok(text) = text else {
            return false;
        };
        self.secret
            .save(&text)
            .inspect_err(|error| tracing::warn!(%error, "wallpaper upload: Wi-Fi password"))
            .is_ok()
    }
}

#[cfg(test)]
mod tests;
