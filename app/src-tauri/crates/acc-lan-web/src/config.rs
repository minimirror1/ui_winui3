//! `lan-web.json`: what the PC's 설정 › 로컬 웹 제어 tab chose. Passwords live elsewhere
//! (`auth.json`); nothing in here is secret.

use std::io;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::files::{read_json_or_recover, write_json_atomic};
use crate::ports;

pub const SETTINGS_FILE: &str = "lan-web.json";
/// The wallpaper QR upload's default port: never offered to the LAN web server, so the two
/// features cannot collide out of the box.
pub const WALLPAPER_PORT: u16 = 48123;
/// WebSocket clients one PC serves at once.
pub const MAX_WS_CLIENTS: usize = 16;
pub const PC_NUMBERS: std::ops::RangeInclusive<u8> = 1..=99;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    /// Turned on once in the PC tab; from then on the server starts with the app.
    pub enabled: bool,
    /// `acc-NN.local`; 1–99.
    pub pc_number: u8,
    /// Name of the chosen network adapter (as the wallpaper tab); `None` follows the default
    /// route.
    pub adapter: Option<String>,
    /// Listen on every LAN adapter instead of the chosen one.
    pub all_adapters: bool,
    /// 고급: one more port, tried after the built-in ones (see [`ports::candidates`]).
    pub custom_port: Option<u16>,
    /// Random per install; tells this PC apart from another one with the same number.
    pub instance_id: String,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            enabled: false,
            pc_number: 1,
            adapter: None,
            all_adapters: false,
            custom_port: None,
            instance_id: String::new(),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum ConfigError {
    #[error("the PC number must be 01 to 99")]
    PcNumber,
    #[error("the custom port must be 1024 to 65535 and not a built-in or wallpaper port")]
    CustomPort,
}

impl Settings {
    pub fn path(dir: &Path) -> PathBuf {
        dir.join(SETTINGS_FILE)
    }

    /// The saved settings; defaults for a missing or corrupt file and for any value out of range.
    /// A missing instance id is created and saved right away, so it never changes afterwards.
    pub fn load(dir: &Path) -> Self {
        let path = Self::path(dir);
        let mut settings: Self = read_json_or_recover(&path).unwrap_or_default();
        settings.sanitize();
        if settings.instance_id.is_empty() {
            settings.instance_id = new_instance_id();
            if let Err(error) = settings.save(dir) {
                tracing::warn!(%error, "lan-web: could not save the new instance id");
            }
        }
        settings
    }

    pub fn save(&self, dir: &Path) -> io::Result<()> {
        write_json_atomic(&Self::path(dir), self)
    }

    pub fn validate(&self) -> Result<(), ConfigError> {
        if !PC_NUMBERS.contains(&self.pc_number) {
            return Err(ConfigError::PcNumber);
        }
        if self
            .custom_port
            .is_some_and(|port| !valid_custom_port(port))
        {
            return Err(ConfigError::CustomPort);
        }
        Ok(())
    }

    /// `acc-01`: the mDNS host label, without `.local`.
    pub fn host_label(&self) -> String {
        format!("acc-{:02}", self.pc_number)
    }

    /// Ports in the order the server tries them.
    pub fn port_candidates(&self) -> Vec<u16> {
        ports::candidates(self.custom_port)
    }

    fn sanitize(&mut self) {
        let defaults = Self::default();
        if !PC_NUMBERS.contains(&self.pc_number) {
            self.pc_number = defaults.pc_number;
        }
        if self
            .custom_port
            .is_some_and(|port| !valid_custom_port(port))
        {
            self.custom_port = None;
        }
        let valid_id = self.instance_id.len() == 32
            && self
                .instance_id
                .bytes()
                .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'));
        if !valid_id {
            self.instance_id.clear();
        }
    }
}

/// Same floor as the firewall helper's `--lan-web-port`, and never a port the server already
/// tries or the wallpaper upload's.
pub fn valid_custom_port(port: u16) -> bool {
    port >= ports::LOWEST_CUSTOM_PORT && !ports::BUILT_IN.contains(&port) && port != WALLPAPER_PORT
}

fn new_instance_id() -> String {
    let mut bytes = [0u8; 16];
    // getrandom fails only without any OS randomness; an empty id is then retried next load.
    if getrandom::fill(&mut bytes).is_err() {
        return String::new();
    }
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_fresh_pc_is_off_number_01_with_a_lasting_instance_id() {
        let dir = tempfile::tempdir().unwrap();
        let first = Settings::load(dir.path());
        assert!(!first.enabled);
        assert_eq!(first.host_label(), "acc-01");
        assert_eq!(first.instance_id.len(), 32);
        assert_eq!(Settings::load(dir.path()).instance_id, first.instance_id);
        assert_eq!(first.port_candidates(), vec![80, 8080, 48120]);
    }

    #[test]
    fn saves_and_loads_every_field() {
        let dir = tempfile::tempdir().unwrap();
        let settings = Settings {
            enabled: true,
            pc_number: 7,
            adapter: Some("이더넷".to_owned()),
            all_adapters: true,
            custom_port: Some(50080),
            instance_id: "0123456789abcdef0123456789abcdef".to_owned(),
        };
        settings.validate().unwrap();
        settings.save(dir.path()).unwrap();
        assert_eq!(Settings::load(dir.path()), settings);
        assert_eq!(settings.host_label(), "acc-07");
        assert_eq!(settings.port_candidates(), vec![80, 8080, 48120, 50080]);
        let json = std::fs::read_to_string(dir.path().join(SETTINGS_FILE)).unwrap();
        assert!(json.contains("\"pcNumber\": 7"), "{json}");
    }

    #[test]
    fn out_of_range_values_fall_back_to_defaults_on_load() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(
            dir.path().join(SETTINGS_FILE),
            r#"{"enabled":true,"pcNumber":0,"customPort":80,"instanceId":"../x","future":1}"#,
        )
        .unwrap();
        let settings = Settings::load(dir.path());
        assert!(settings.enabled);
        assert_eq!(settings.pc_number, 1);
        assert_eq!(settings.custom_port, None);
        assert_eq!(settings.instance_id.len(), 32);
        settings.validate().unwrap();
    }

    #[test]
    fn a_corrupt_file_gives_defaults_and_is_kept_aside() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join(SETTINGS_FILE), b"\xff{").unwrap();
        let settings = Settings::load(dir.path());
        assert!(!settings.enabled);
        assert!(dir.path().join("lan-web.json.corrupt").exists());
    }

    #[test]
    fn validates_pc_number_and_custom_port() {
        let ok = Settings::default();
        for pc_number in [0, 100, 255] {
            let bad = Settings {
                pc_number,
                ..ok.clone()
            };
            assert_eq!(bad.validate(), Err(ConfigError::PcNumber));
        }
        for port in [80, 443, 1023, 8080, 48120, WALLPAPER_PORT] {
            let bad = Settings {
                custom_port: Some(port),
                ..ok.clone()
            };
            assert_eq!(bad.validate(), Err(ConfigError::CustomPort), "{port}");
        }
        for port in [1024, 8081, 65535] {
            assert!(valid_custom_port(port), "{port}");
        }
    }
}
