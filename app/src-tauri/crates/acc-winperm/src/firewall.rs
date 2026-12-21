//! Is the upload port (or the 로컬 웹 제어 ports) open in Windows Firewall for this very
//! executable?

use std::path::{Path, PathBuf};

use serde::Serialize;

/// The rule's identity. No version, port or path in it, so an update replaces the rule instead of
/// leaving an old one behind.
pub const RULE_NAME: &str = "Animatronics Control Center - Wallpaper Upload";
pub const RULE_GROUP: &str = "Animatronics Control Center";
/// 로컬 웹 제어: a rule of its own, so it never touches the wallpaper's.
pub const LAN_WEB_RULE_NAME: &str = "Animatronics Control Center - LAN Web Control";
/// The ports the LAN web server tries, in order (`acc-elevate --lan-web-firewall v1`).
pub const LAN_WEB_PORTS: [u16; 3] = [80, 8080, 48120];
/// Only devices on the PC's own subnet may connect.
pub const REMOTE_ADDRESSES: &str = "LocalSubnet";

pub const PROTOCOL_TCP: i32 = 6;
/// Domain, private and public.
pub const EVERY_PROFILE: i32 = 0b111;

/// The rule this PC needs.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RuleSpec {
    pub exe: PathBuf,
    pub port: u16,
}

/// A named TCP rule that must open every one of `ports`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MultiRuleSpec {
    pub name: &'static str,
    pub exe: PathBuf,
    pub ports: Vec<u16>,
}

impl MultiRuleSpec {
    /// The 로컬 웹 제어 rule for these ports (see `elevate::LanWebFirewall::ports`).
    pub fn lan_web(exe: PathBuf, ports: Vec<u16>) -> Self {
        Self {
            name: LAN_WEB_RULE_NAME,
            exe,
            ports,
        }
    }
}

/// An inbound rule as Windows reports it.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct ObservedRule {
    pub name: String,
    pub enabled: bool,
    /// `false` is a block rule.
    pub allow: bool,
    /// IANA number; 256 is any.
    pub protocol: i32,
    /// `48123`, `80,443`, `5000-5010` or `*`.
    pub local_ports: String,
    pub remote_addresses: String,
    pub profiles: i32,
    /// Empty when the rule is for every program. May contain `%VARIABLES%`.
    pub application: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct FirewallSnapshot {
    /// Whether Windows Firewall is on for any profile in use now.
    pub enabled: bool,
    pub inbound: Vec<ObservedRule>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum StaleReason {
    /// Made for an executable at another path (the app moved, e.g. after an update).
    Path,
    Port,
    /// Disabled, or narrower than it has to be.
    Shape,
}

/// The preflight's answer. The upload server only opens on [`Firewall::lets_the_phone_in`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase", tag = "state")]
pub enum Firewall {
    Allowed,
    /// Windows Firewall is off, so there is nothing to allow.
    Off,
    Missing,
    /// A block rule beats every allow rule.
    Blocked {
        rules: Vec<String>,
    },
    Stale {
        reason: StaleReason,
    },
    /// The rules could not be read.
    Unknown {
        detail: String,
    },
}

impl Firewall {
    pub fn lets_the_phone_in(&self) -> bool {
        matches!(self, Self::Allowed | Self::Off)
    }
}

pub fn classify(snapshot: &FirewallSnapshot, spec: &RuleSpec) -> Firewall {
    classify_named(snapshot, RULE_NAME, &spec.exe, &[spec.port])
}

/// [`classify`] for a rule that must open several ports: a rule missing any of them is stale.
pub fn classify_multi(snapshot: &FirewallSnapshot, spec: &MultiRuleSpec) -> Firewall {
    classify_named(snapshot, spec.name, &spec.exe, &spec.ports)
}

fn classify_named(snapshot: &FirewallSnapshot, name: &str, exe: &Path, ports: &[u16]) -> Firewall {
    if !snapshot.enabled {
        return Firewall::Off;
    }
    let blocking: Vec<String> = snapshot
        .inbound
        .iter()
        .filter(|rule| blocks(rule, exe))
        .map(|rule| rule.name.clone())
        .collect();
    if !blocking.is_empty() {
        return Firewall::Blocked { rules: blocking };
    }

    let mut stale = None;
    for rule in snapshot.inbound.iter().filter(|rule| rule.name == name) {
        match mismatch(rule, exe, ports) {
            None => return Firewall::Allowed,
            Some(reason) => stale = stale.or(Some(reason)),
        }
    }
    stale.map_or(Firewall::Missing, |reason| Firewall::Stale { reason })
}

/// Windows writes rules like this itself when its own "allow access?" prompt is cancelled.
pub fn blocks(rule: &ObservedRule, exe: &Path) -> bool {
    rule.enabled && !rule.allow && same_program(&rule.application, exe)
}

fn mismatch(rule: &ObservedRule, exe: &Path, ports: &[u16]) -> Option<StaleReason> {
    if !same_program(&rule.application, exe) {
        return Some(StaleReason::Path);
    }
    if !ports
        .iter()
        .all(|port| ports_include(&rule.local_ports, *port))
    {
        return Some(StaleReason::Port);
    }
    let remote = rule.remote_addresses.trim();
    let wide_enough = rule.enabled
        && rule.allow
        && rule.protocol == PROTOCOL_TCP
        && rule.profiles & EVERY_PROFILE == EVERY_PROFILE
        && (remote == "*" || remote.eq_ignore_ascii_case(REMOTE_ADDRESSES));
    (!wide_enough).then_some(StaleReason::Shape)
}

fn ports_include(ports: &str, port: u16) -> bool {
    ports.split(',').map(str::trim).any(|part| {
        if part == "*" {
            return true;
        }
        let (low, high) = part.split_once('-').unwrap_or((part, part));
        matches!((low.parse::<u16>(), high.parse::<u16>()), (Ok(low), Ok(high)) if (low..=high).contains(&port))
    })
}

fn same_program(application: &str, exe: &Path) -> bool {
    !application.is_empty() && comparable(application) == comparable(&exe.to_string_lossy())
}

/// Windows paths ignore case; rules may hold `%LOCALAPPDATA%\…` and APIs may add `\\?\`.
fn comparable(path: &str) -> String {
    let expanded = expand(path, |name| std::env::var(name).ok());
    expanded
        .strip_prefix(r"\\?\")
        .unwrap_or(&expanded)
        .replace('/', r"\")
        .to_lowercase()
}

fn expand(path: &str, lookup: impl Fn(&str) -> Option<String>) -> String {
    let mut out = String::new();
    let mut rest = path;
    while let Some((before, after)) = rest.split_once('%') {
        out.push_str(before);
        match after.split_once('%') {
            Some((name, tail)) if !name.is_empty() => {
                match lookup(name) {
                    Some(value) => out.push_str(&value),
                    None => out.push_str(&format!("%{name}%")),
                }
                rest = tail;
            }
            _ => {
                out.push('%');
                rest = after;
            }
        }
    }
    out.push_str(rest);
    out
}

/// The same change as a PowerShell line, for an administrator of a PC that refuses UAC prompts.
pub fn powershell_command(spec: &RuleSpec) -> String {
    powershell_named(RULE_NAME, &spec.exe, &spec.port.to_string())
}

/// [`powershell_command`] for a [`MultiRuleSpec`] (`-LocalPort 80,8080,48120`).
pub fn powershell_command_multi(spec: &MultiRuleSpec) -> String {
    let ports: Vec<String> = spec.ports.iter().map(u16::to_string).collect();
    powershell_named(spec.name, &spec.exe, &ports.join(","))
}

fn powershell_named(name: &str, exe: &Path, ports: &str) -> String {
    let exe = exe.to_string_lossy().replace('\'', "''");
    format!(
        "Get-NetFirewallApplicationFilter -Program '{exe}' -ErrorAction SilentlyContinue | \
         Get-NetFirewallRule | Where-Object Action -eq 'Block' | Remove-NetFirewallRule; \
         Remove-NetFirewallRule -DisplayName '{name}' -ErrorAction SilentlyContinue; \
         New-NetFirewallRule -DisplayName '{name}' -Group '{RULE_GROUP}' -Direction Inbound \
         -Action Allow -Protocol TCP -LocalPort {ports} -Program '{exe}' \
         -RemoteAddress {REMOTE_ADDRESSES} -Profile Any"
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    const EXE: &str =
        r"C:\Users\store\AppData\Local\Animatronics Control Center\animatronics-control-center.exe";

    fn spec() -> RuleSpec {
        RuleSpec {
            exe: EXE.into(),
            port: 48123,
        }
    }

    fn ours() -> ObservedRule {
        ObservedRule {
            name: RULE_NAME.to_owned(),
            enabled: true,
            allow: true,
            protocol: PROTOCOL_TCP,
            local_ports: "48123".to_owned(),
            remote_addresses: "LocalSubnet".to_owned(),
            profiles: i32::MAX,
            application: EXE.to_uppercase(),
        }
    }

    fn auto_block() -> ObservedRule {
        ObservedRule {
            name: "animatronics-control-center".to_owned(),
            allow: false,
            local_ports: "*".to_owned(),
            remote_addresses: "*".to_owned(),
            profiles: 4,
            ..ours()
        }
    }

    fn answer(inbound: Vec<ObservedRule>) -> Firewall {
        let snapshot = FirewallSnapshot {
            enabled: true,
            inbound,
        };
        classify(&snapshot, &spec())
    }

    fn stale(reason: StaleReason) -> Firewall {
        Firewall::Stale { reason }
    }

    #[test]
    fn allowed_only_by_our_rule_for_this_exe_port_subnet_and_every_profile() {
        assert_eq!(answer(vec![ours()]), Firewall::Allowed);
        assert!(answer(vec![ours()]).lets_the_phone_in());
        assert_eq!(answer(vec![]), Firewall::Missing);
        let other = ObservedRule {
            name: "Some other app".to_owned(),
            ..ours()
        };
        assert_eq!(answer(vec![other]), Firewall::Missing);
    }

    #[test]
    fn a_rule_that_no_longer_fits_is_stale_with_the_reason() {
        let moved = ObservedRule {
            application: r"C:\Old\animatronics-control-center.exe".to_owned(),
            ..ours()
        };
        assert_eq!(answer(vec![moved.clone()]), stale(StaleReason::Path));
        let port = ObservedRule {
            local_ports: "48124".to_owned(),
            ..ours()
        };
        assert_eq!(answer(vec![port]), stale(StaleReason::Port));
        for narrow in [
            ObservedRule {
                enabled: false,
                ..ours()
            },
            ObservedRule {
                allow: false,
                application: String::new(),
                ..ours()
            },
            ObservedRule {
                protocol: 17,
                ..ours()
            },
            ObservedRule {
                profiles: 2,
                ..ours()
            },
            ObservedRule {
                remote_addresses: "10.0.0.1".to_owned(),
                ..ours()
            },
        ] {
            let answer = answer(vec![narrow]);
            assert!(matches!(answer, Firewall::Stale { .. }), "{answer:?}");
            assert!(!answer.lets_the_phone_in());
        }
        // An old rule next to a good one does no harm.
        assert_eq!(answer(vec![moved, ours()]), Firewall::Allowed);
    }

    #[test]
    fn a_block_rule_beats_our_allow_rule() {
        assert_eq!(
            answer(vec![ours(), auto_block()]),
            Firewall::Blocked {
                rules: vec!["animatronics-control-center".to_owned()]
            }
        );
        let disabled = ObservedRule {
            enabled: false,
            ..auto_block()
        };
        assert_eq!(answer(vec![ours(), disabled]), Firewall::Allowed);
        let someone_elses = ObservedRule {
            application: r"C:\other.exe".to_owned(),
            ..auto_block()
        };
        assert_eq!(answer(vec![ours(), someone_elses]), Firewall::Allowed);
    }

    #[test]
    fn a_firewall_that_is_off_needs_no_rule_and_an_unreadable_one_opens_nothing() {
        let off = classify(&FirewallSnapshot::default(), &spec());
        assert_eq!(off, Firewall::Off);
        assert!(off.lets_the_phone_in());
        let unknown = Firewall::Unknown {
            detail: "0x80070005".to_owned(),
        };
        assert!(!unknown.lets_the_phone_in());
    }

    #[test]
    fn reads_port_lists_and_ranges() {
        assert!(ports_include("80, 48123", 48123));
        assert!(ports_include("48000-49000", 48123));
        assert!(ports_include("*", 48123));
        assert!(!ports_include("80,443", 48123));
        assert!(!ports_include("", 48123));
        assert!(!ports_include("RPC", 48123));
    }

    #[test]
    fn compares_paths_the_way_windows_does() {
        let lookup = |name: &str| (name == "LOCALAPPDATA").then(|| r"C:\L".to_owned());
        assert_eq!(expand(r"%LOCALAPPDATA%\a.exe", lookup), r"C:\L\a.exe");
        assert_eq!(
            expand(r"C:\100%\%NOPE%\a.exe", lookup),
            r"C:\100%\%NOPE%\a.exe"
        );
        assert!(same_program(
            r"\\?\C:\APP\a.EXE",
            Path::new(r"c:\app\A.exe")
        ));
        assert!(!same_program("", Path::new("")));
    }

    #[test]
    fn the_it_command_quotes_the_path() {
        let spec = RuleSpec {
            exe: r"C:\Users\O'Neil\acc.exe".into(),
            port: 50000,
        };
        let command = powershell_command(&spec);
        assert!(command.contains(r"-Program 'C:\Users\O''Neil\acc.exe'"));
        assert!(command.contains("-LocalPort 50000"));
        assert!(command.contains("-RemoteAddress LocalSubnet -Profile Any"));
        assert!(!command.contains('\n'));
    }

    fn lan_spec() -> MultiRuleSpec {
        MultiRuleSpec::lan_web(EXE.into(), LAN_WEB_PORTS.to_vec())
    }

    fn lan_rule(ports: &str) -> ObservedRule {
        ObservedRule {
            name: LAN_WEB_RULE_NAME.to_owned(),
            local_ports: ports.to_owned(),
            ..ours()
        }
    }

    fn lan_answer(inbound: Vec<ObservedRule>, spec: &MultiRuleSpec) -> Firewall {
        let snapshot = FirewallSnapshot {
            enabled: true,
            inbound,
        };
        classify_multi(&snapshot, spec)
    }

    #[test]
    fn the_lan_web_rule_must_open_every_port() {
        let spec = lan_spec();
        assert_eq!(
            lan_answer(vec![lan_rule("80,8080,48120")], &spec),
            Firewall::Allowed
        );
        assert_eq!(
            lan_answer(vec![lan_rule("48120, 8080 ,80")], &spec),
            Firewall::Allowed
        );
        assert_eq!(lan_answer(vec![lan_rule("*")], &spec), Firewall::Allowed);
        assert_eq!(lan_answer(vec![], &spec), Firewall::Missing);
        assert_eq!(
            lan_answer(vec![lan_rule("80,8080")], &spec),
            stale(StaleReason::Port)
        );
        let custom = MultiRuleSpec::lan_web(EXE.into(), vec![80, 8080, 48120, 50080]);
        assert_eq!(
            lan_answer(vec![lan_rule("80,8080,48120")], &custom),
            stale(StaleReason::Port)
        );
        assert_eq!(
            lan_answer(vec![lan_rule("80,8080,48120,50080")], &custom),
            Firewall::Allowed
        );
        let moved = ObservedRule {
            application: r"C:\Old\animatronics-control-center.exe".to_owned(),
            ..lan_rule("80,8080,48120")
        };
        assert_eq!(lan_answer(vec![moved], &spec), stale(StaleReason::Path));
        assert!(matches!(
            lan_answer(vec![lan_rule("80,8080,48120"), auto_block()], &spec),
            Firewall::Blocked { .. }
        ));
        let off = classify_multi(&FirewallSnapshot::default(), &spec);
        assert_eq!(off, Firewall::Off);
    }

    #[test]
    fn the_two_rules_never_stand_in_for_each_other() {
        // The wallpaper rule does not let LAN web in, even with the same ports.
        let wallpaper_wide = ObservedRule {
            local_ports: "80,8080,48120,48123".to_owned(),
            ..ours()
        };
        assert_eq!(
            lan_answer(vec![wallpaper_wide], &lan_spec()),
            Firewall::Missing
        );
        // And the LAN web rule does not let the wallpaper upload in.
        assert_eq!(answer(vec![lan_rule("*")]), Firewall::Missing);
        // Each one is Allowed on its own next to the other.
        let both = vec![ours(), lan_rule("80,8080,48120")];
        assert_eq!(answer(both.clone()), Firewall::Allowed);
        assert_eq!(lan_answer(both, &lan_spec()), Firewall::Allowed);
    }

    #[test]
    fn the_lan_web_it_command_lists_every_port_under_its_own_name() {
        let command = powershell_command_multi(&lan_spec());
        assert!(command.contains("-LocalPort 80,8080,48120 "));
        assert!(command.contains(&format!("-DisplayName '{LAN_WEB_RULE_NAME}'")));
        assert!(!command.contains(RULE_NAME));
        assert!(command.contains("-RemoteAddress LocalSubnet -Profile Any"));
        // The wallpaper's line is unchanged.
        let wallpaper = powershell_command(&spec());
        assert!(wallpaper.contains(&format!("-DisplayName '{RULE_NAME}'")));
        assert!(wallpaper.contains("-LocalPort 48123 "));
    }

    #[test]
    fn serializes_with_a_state_tag() {
        assert_eq!(
            serde_json::to_value(stale(StaleReason::Path)).unwrap(),
            serde_json::json!({ "state": "stale", "reason": "path" })
        );
        assert_eq!(
            serde_json::to_value(Firewall::Off).unwrap(),
            serde_json::json!({ "state": "off" })
        );
    }
}
