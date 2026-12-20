//! The contract with `acc-elevate.exe`, the helper Windows asks the user about (UAC).
//!
//! The helper is told only *what* to do, never which program to open the firewall for: it works
//! that out from its own folder. Its answer comes back over a named pipe whose random name is part
//! of the request, so a password it read never touches the disk or a command line.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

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
}

/// What the helper did. `None` is "not asked for".
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Reply {
    pub firewall: Option<Result<(), String>>,
    pub password: Option<Result<Password, String>>,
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
        arguments
    }

    /// The helper's side of [`Self::arguments`]: anything else is refused.
    pub fn parse(arguments: &[String]) -> Result<Self, String> {
        let (mut nonce, mut task) = (None, Task::default());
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
                _ => return Err(format!("unexpected argument {name}")),
            }
        }
        if !rest.is_empty() {
            return Err("an argument has no value".to_owned());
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
