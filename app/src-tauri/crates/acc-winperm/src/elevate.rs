//! The contract with `acc-elevate.exe`, the helper Windows asks the user about (UAC).
//!
//! The helper is told only *what* to do, never which program to open the firewall for: it works
//! that out from its own folder. Its answer comes back over a named pipe whose random name is part
//! of the request, so a password it read never touches the disk or a command line.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::firewall::LAN_WEB_PORTS;
use crate::wifi::Password;

pub const HELPER_EXE: &str = "acc-elevate.exe";
pub const APP_EXE: &str = "animatronics-control-center.exe";
/// The largest answer the app reads.
pub const REPLY_LIMIT: u64 = 8 * 1024;
/// Ports below this belong to Windows services.
pub const LOWEST_PORT: u16 = 1024;

/// Exit codes of the helper.
pub mod exit {
    pub const OK: i32 = 0;
    pub const BAD_ARGUMENTS: i32 = 2;
    pub const FAILED: i32 = 3;
    pub const NO_REPLY: i32 = 4;
}

/// What one UAC prompt is for.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Task {
    /// Open this TCP port for the app in Windows Firewall.
    pub firewall_port: Option<u16>,
    /// Read the password of this Windows Wi-Fi profile.
    pub wifi_profile: Option<String>,
    /// Open the 로컬 웹 제어 ports (a rule of its own, never the wallpaper's).
    pub lan_web: Option<LanWebFirewall>,
}

/// The 로컬 웹 제어 firewall rule, named by a fixed token rather than by port numbers: the low
/// port 80 is reachable only this way, so a caller cannot ask the helper for any other port below
/// [`LOWEST_PORT`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LanWebFirewall {
    /// TCP [`LAN_WEB_PORTS`], plus one extra port of the administrator's choosing.
    V1 { custom_port: Option<u16> },
}

impl LanWebFirewall {
    /// Every TCP port the rule opens, lowest first, without repeats.
    pub fn ports(&self) -> Vec<u16> {
        let Self::V1 { custom_port } = self;
        let mut ports = LAN_WEB_PORTS.to_vec();
        ports.extend(*custom_port);
        ports.sort_unstable();
        ports.dedup();
        ports
    }

    /// A custom port is a free number like `--firewall-port`: never below [`LOWEST_PORT`].
    pub fn valid_custom_port(port: u16) -> bool {
        port >= LOWEST_PORT
    }
}

/// What the helper did. `None` is "not asked for".
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Reply {
    pub firewall: Option<Result<(), String>>,
    pub password: Option<Result<Password, String>>,
    pub lan_web: Option<Result<(), String>>,
}

/// How a UAC round trip ended.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Outcome {
    Done(Reply),
    /// The user pressed 아니요 (or let the prompt time out).
    Cancelled,
    /// A policy refuses the prompt (some refuse unsigned programs).
    Blocked(String),
    /// `acc-elevate.exe` is not in the install folder; security software may have taken it.
    HelperMissing,
    Failed(String),
}

/// A task plus the random name of the pipe its answer goes to.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Request {
    pub task: Task,
    nonce: String,
}

impl Request {
    pub fn new(task: Task) -> Result<Self, String> {
        let mut bytes = [0u8; 16];
        getrandom::fill(&mut bytes).map_err(|error| error.to_string())?;
        Ok(Self {
            task,
            nonce: hex(&bytes),
        })
    }

    pub fn pipe_name(&self) -> String {
        format!(r"\\.\pipe\acc-elevate-{}", self.nonce)
    }

    /// Every argument is plain ASCII without spaces or quotes, so the command line needs no
    /// escaping: the profile name travels as hex.
    pub fn arguments(&self) -> String {
        let mut arguments = format!("--reply {}", self.nonce);
        if let Some(port) = self.task.firewall_port {
            arguments.push_str(&format!(" --firewall-port {port}"));
        }
        if let Some(profile) = &self.task.wifi_profile {
            arguments.push_str(&format!(" --wifi-profile {}", hex(profile.as_bytes())));
        }
        if let Some(LanWebFirewall::V1 { custom_port }) = self.task.lan_web {
            arguments.push_str(" --lan-web-firewall v1");
            if let Some(port) = custom_port {
                arguments.push_str(&format!(" --lan-web-port {port}"));
            }
        }
        arguments
    }

    /// The helper's side of [`Self::arguments`]: anything else is refused.
    pub fn parse(arguments: &[String]) -> Result<Self, String> {
        let (mut nonce, mut task) = (None, Task::default());
        let mut custom_port = None;
        let (pairs, rest) = arguments.as_chunks::<2>();
        for [name, value] in pairs {
            match name.as_str() {
                "--reply" if nonce.is_none() => {
                    let valid = value.len() == 32
                        && value
                            .bytes()
                            .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'));
                    nonce = Some(valid.then(|| value.to_owned()).ok_or("invalid --reply")?);
                }
                "--firewall-port" if task.firewall_port.is_none() => {
                    task.firewall_port = Some(
                        value
                            .parse()
                            .ok()
                            .filter(|port| *port >= LOWEST_PORT)
                            .ok_or("invalid --firewall-port")?,
                    );
                }
                "--wifi-profile" if task.wifi_profile.is_none() => {
                    let name = unhex(value)
                        .and_then(|bytes| String::from_utf8(bytes).ok())
                        // Windows profile names are at most 255 characters.
                        .filter(|name| {
                            (1..=255).contains(&name.chars().count()) && !name.contains('\0')
                        });
                    task.wifi_profile = Some(name.ok_or("invalid --wifi-profile")?);
                }
                // An allow-list of versions, not a port list.
                "--lan-web-firewall" if task.lan_web.is_none() => match value.as_str() {
                    "v1" => task.lan_web = Some(LanWebFirewall::V1 { custom_port: None }),
                    _ => return Err("invalid --lan-web-firewall".to_owned()),
                },
                "--lan-web-port" if custom_port.is_none() => {
                    custom_port = Some(
                        value
                            .parse()
                            .ok()
                            .filter(|port| LanWebFirewall::valid_custom_port(*port))
                            .ok_or("invalid --lan-web-port")?,
                    );
                }
                _ => return Err(format!("unexpected argument {name}")),
            }
        }
        if !rest.is_empty() {
            return Err("an argument has no value".to_owned());
        }
        if let Some(port) = custom_port {
            match &mut task.lan_web {
                Some(LanWebFirewall::V1 { custom_port }) => *custom_port = Some(port),
                None => return Err("--lan-web-port needs --lan-web-firewall".to_owned()),
            }
        }
        if task == Task::default() {
            return Err("nothing to do".to_owned());
        }
        Ok(Self {
            task,
            nonce: nonce.ok_or("--reply is missing")?,
        })
    }
}

impl Reply {
    /// The app's side: an answer must be complete for what was asked, and nothing more.
    pub fn parse(bytes: &[u8], task: &Task) -> Result<Self, String> {
        // serde's message could quote the input, which may hold the password.
        let reply: Self =
            serde_json::from_slice(bytes).map_err(|_| "the helper's answer is malformed")?;
        if reply.firewall.is_some() != task.firewall_port.is_some()
            || reply.password.is_some() != task.wifi_profile.is_some()
            || reply.lan_web.is_some() != task.lan_web.is_some()
        {
            return Err("the helper answered something else".to_owned());
        }
        Ok(reply)
    }
}

/// What a failed `ShellExecuteExW("runas")` means.
pub fn launch_failure(win32_code: u32, message: &str) -> Outcome {
    const ERROR_FILE_NOT_FOUND: u32 = 2;
    const ERROR_PATH_NOT_FOUND: u32 = 3;
    const ERROR_ACCESS_DENIED: u32 = 5;
    const ERROR_VIRUS_INFECTED: u32 = 225;
    const ERROR_CANCELLED: u32 = 1223;
    const ERROR_ACCESS_DISABLED_BY_POLICY: u32 = 1260;
    match win32_code {
        ERROR_CANCELLED => Outcome::Cancelled,
        ERROR_FILE_NOT_FOUND | ERROR_PATH_NOT_FOUND | ERROR_VIRUS_INFECTED => {
            Outcome::HelperMissing
        }
        ERROR_ACCESS_DENIED | ERROR_ACCESS_DISABLED_BY_POLICY => {
            Outcome::Blocked(format!("{message} ({win32_code})"))
        }
        _ => Outcome::Failed(format!("{message} ({win32_code})")),
    }
}

/// The program the helper opens the firewall for: the app in its own folder.
pub fn app_beside(helper: &Path) -> Option<PathBuf> {
    Some(helper.parent()?.join(APP_EXE))
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

fn unhex(text: &str) -> Option<Vec<u8>> {
    if !text.len().is_multiple_of(2) || !text.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    (0..text.len())
        .step_by(2)
        .map(|at| u8::from_str_radix(&text[at..at + 2], 16).ok())
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn both() -> Task {
        Task {
            firewall_port: Some(48123),
            wifi_profile: Some("매장 \"2층\" & Wi-Fi".to_owned()),
            lan_web: None,
        }
    }

    fn lan_web(custom_port: Option<u16>) -> Task {
        Task {
            lan_web: Some(LanWebFirewall::V1 { custom_port }),
            ..Task::default()
        }
    }

    fn split(request: &Request) -> Vec<String> {
        request.arguments().split(' ').map(str::to_owned).collect()
    }

    #[test]
    fn arguments_survive_the_command_line() {
        let request = Request::new(both()).unwrap();
        let arguments = request.arguments();
        assert!(arguments
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b" -".contains(&b)));
        assert_eq!(Request::parse(&split(&request)), Ok(request.clone()));
        assert_ne!(
            request.pipe_name(),
            Request::new(both()).unwrap().pipe_name()
        );
    }

    #[test]
    fn the_helper_refuses_anything_unexpected() {
        let reply = format!("--reply {}", "a".repeat(32));
        for arguments in [
            String::new(),
            reply.clone(),
            "--firewall-port 48123".to_owned(),
            format!("{reply} --firewall-port 80"),
            format!("{reply} --firewall-port 70000"),
            format!("{reply} --firewall-port 48123 --firewall-port 48124"),
            format!("{reply} --firewall-port"),
            format!("{reply} --firewall-port 48123 --exe C:\\evil.exe"),
            format!("{reply} --wifi-profile zz"),
            format!("{reply} --wifi-profile 00"),
            format!("{reply} --wifi-profile {}", "61".repeat(256)),
            "--reply ..\\other --firewall-port 48123".to_owned(),
            format!("--reply {} --firewall-port 48123", "A".repeat(32)),
        ] {
            let list: Vec<String> = arguments.split_whitespace().map(str::to_owned).collect();
            assert!(Request::parse(&list).is_err(), "{arguments}");
        }
    }

    #[test]
    fn a_reply_must_answer_exactly_the_task() {
        let reply = Reply {
            firewall: Some(Ok(())),
            password: Some(Ok(Password("pw\"1".to_owned()))),
            lan_web: None,
        };
        let bytes = serde_json::to_vec(&reply).unwrap();
        assert_eq!(Reply::parse(&bytes, &both()), Ok(reply));

        let only_firewall = Task {
            wifi_profile: None,
            ..both()
        };
        assert!(Reply::parse(&bytes, &only_firewall).is_err());
        assert!(Reply::parse(b"{}", &both()).is_err());
        let error = Reply::parse(br#"{"password":"hunter2"}"#, &both()).unwrap_err();
        assert!(!error.contains("hunter2"));
    }

    #[test]
    fn the_lan_web_rule_survives_the_command_line() {
        for task in [lan_web(None), lan_web(Some(50080))] {
            let request = Request::new(task).unwrap();
            assert_eq!(Request::parse(&split(&request)), Ok(request.clone()));
        }
        let request = Request::new(lan_web(Some(50080))).unwrap();
        assert!(request
            .arguments()
            .ends_with(" --lan-web-firewall v1 --lan-web-port 50080"));
        // The port may come first; it still belongs to the rule.
        let nonce = "b".repeat(32);
        let list: Vec<String> =
            format!("--lan-web-port 50080 --reply {nonce} --lan-web-firewall v1")
                .split(' ')
                .map(str::to_owned)
                .collect();
        assert_eq!(Request::parse(&list).unwrap().task, lan_web(Some(50080)));
        // Never bundled by accident with the wallpaper's port, but allowed to be.
        let mixed = Task {
            firewall_port: Some(48123),
            ..lan_web(None)
        };
        let request = Request::new(mixed.clone()).unwrap();
        assert_eq!(Request::parse(&split(&request)).unwrap().task, mixed);
    }

    #[test]
    fn the_helper_refuses_any_other_lan_web_request() {
        let reply = format!("--reply {}", "a".repeat(32));
        for arguments in [
            format!("{reply} --lan-web-firewall v2"),
            format!("{reply} --lan-web-firewall V1"),
            format!("{reply} --lan-web-firewall 80"),
            format!("{reply} --lan-web-firewall v1m"),
            format!("{reply} --lan-web-firewall"),
            format!("{reply} --lan-web-firewall v1 --lan-web-firewall v1"),
            format!("{reply} --lan-web-port 50080"),
            format!("{reply} --lan-web-firewall v1 --lan-web-port 80"),
            format!("{reply} --lan-web-firewall v1 --lan-web-port 1023"),
            format!("{reply} --lan-web-firewall v1 --lan-web-port 0"),
            format!("{reply} --lan-web-firewall v1 --lan-web-port 65536"),
            format!("{reply} --lan-web-firewall v1 --lan-web-port x"),
            format!("{reply} --lan-web-firewall v1 --lan-web-port 50080 --lan-web-port 50081"),
            format!("{reply} --lan-web-firewall v1 --lan-web-port"),
            "--lan-web-firewall v1".to_owned(),
            // The free-number path still never reaches port 80.
            format!("{reply} --lan-web-firewall v1 --firewall-port 80"),
        ] {
            let list: Vec<String> = arguments.split_whitespace().map(str::to_owned).collect();
            assert!(Request::parse(&list).is_err(), "{arguments}");
        }
    }

    #[test]
    fn the_lan_web_rule_lists_its_ports_once() {
        assert_eq!(
            lan_web(None).lan_web.unwrap().ports(),
            vec![80, 8080, 48120]
        );
        assert_eq!(
            lan_web(Some(50080)).lan_web.unwrap().ports(),
            vec![80, 8080, 48120, 50080]
        );
        assert_eq!(
            lan_web(Some(8080)).lan_web.unwrap().ports(),
            vec![80, 8080, 48120]
        );
    }

    #[test]
    fn a_lan_web_reply_must_answer_exactly_the_lan_web_task() {
        let done = Reply {
            lan_web: Some(Ok(())),
            ..Reply::default()
        };
        let bytes = serde_json::to_vec(&done).unwrap();
        assert_eq!(Reply::parse(&bytes, &lan_web(None)), Ok(done));
        // A reply without the rule, or one for the wallpaper only, is something else.
        assert!(Reply::parse(b"{}", &lan_web(None)).is_err());
        assert!(Reply::parse(br#"{"firewall":{"Ok":null}}"#, &lan_web(None)).is_err());
        assert!(Reply::parse(&bytes, &both()).is_err());
        let failed = Reply {
            lan_web: Some(Err("0x80070005".to_owned())),
            ..Reply::default()
        };
        let bytes = serde_json::to_vec(&failed).unwrap();
        assert_eq!(Reply::parse(&bytes, &lan_web(Some(50080))), Ok(failed));
        // An answer from an older helper that has no idea of the field is still well-formed.
        let wallpaper_only = Task {
            firewall_port: Some(48123),
            ..Task::default()
        };
        assert!(Reply::parse(
            br#"{"firewall":{"Ok":null},"password":null}"#,
            &wallpaper_only
        )
        .is_ok());
    }

    #[test]
    fn maps_windows_errors_to_what_the_user_did() {
        assert_eq!(
            launch_failure(1223, "The operation was canceled"),
            Outcome::Cancelled
        );
        for blocked in [5, 1260] {
            assert!(
                matches!(launch_failure(blocked, "x"), Outcome::Blocked(_)),
                "{blocked}"
            );
        }
        for missing in [2, 3, 225] {
            assert_eq!(
                launch_failure(missing, "x"),
                Outcome::HelperMissing,
                "{missing}"
            );
        }
        assert!(matches!(launch_failure(31, "x"), Outcome::Failed(_)));
    }

    #[test]
    fn the_app_is_looked_up_next_to_the_helper() {
        assert_eq!(
            app_beside(Path::new("/apps/acc-elevate.exe")),
            Some(Path::new("/apps").join(APP_EXE))
        );
    }
}
