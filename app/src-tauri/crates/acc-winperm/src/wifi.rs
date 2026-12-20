//! The Wi-Fi this PC is on, as its Windows profile describes it, and the QR text that joins it.

use std::fmt;

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

/// A Wi-Fi password. `Debug` never shows it.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(transparent)]
pub struct Password(pub String);

impl fmt::Debug for Password {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("Password(…)")
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Security {
    Open,
    Wep,
    Wpa,
    Wpa2,
    Wpa3,
    /// 802.1X: every user signs in with their own account, so there is no password to share.
    Enterprise,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WifiProfile {
    pub ssid: String,
    /// The profile's name in Windows; usually the SSID.
    pub name: String,
    pub security: Security,
    /// The network does not broadcast its name.
    pub hidden: bool,
    /// Changes when the profile (so also its password) changes. Taken from the encrypted profile.
    pub fingerprint: String,
    /// Only when Windows gave it out without administrator rights.
    pub password: Option<Password>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum WifiConnection {
    /// Wired, or no Wi-Fi adapter / service.
    NotConnected,
    Connected(WifiProfile),
    /// Windows would not say (e.g. location access is off on Windows 11 24H2).
    Unknown(String),
}

/// What Windows says about the current connection and its profile. `profile_xml` is the profile
/// without the "plain text key" flag, `unlocked_xml` the one with it.
pub fn parse_profile(
    ssid: &[u8],
    name: &str,
    profile_xml: &str,
    unlocked_xml: Option<&str>,
) -> Result<WifiProfile, String> {
    // Not every router name is UTF-8, and the QR format has no way to say which bytes it means.
    let ssid = std::str::from_utf8(ssid).map_err(|_| "the network name is not UTF-8".to_owned())?;
    let authentication = tag(profile_xml, "authentication").unwrap_or_default();
    let encryption = tag(profile_xml, "encryption").unwrap_or_default();
    Ok(WifiProfile {
        ssid: ssid.to_owned(),
        name: name.to_owned(),
        security: security(
            &authentication,
            &encryption,
            tag(profile_xml, "useOneX").as_deref() == Some("true"),
        ),
        hidden: tag(profile_xml, "nonBroadcast").as_deref() == Some("true"),
        fingerprint: fingerprint(profile_xml),
        password: unlocked_xml.and_then(plain_password),
    })
}

/// The password in a profile read with the plain-text flag, unless Windows kept it encrypted.
pub fn plain_password(profile_xml: &str) -> Option<Password> {
    (tag(profile_xml, "protected").as_deref() == Some("false"))
        .then(|| tag(profile_xml, "keyMaterial"))
        .flatten()
        .filter(|key| !key.is_empty())
        .map(Password)
}

fn security(authentication: &str, encryption: &str, one_x: bool) -> Security {
    match authentication {
        _ if one_x => Security::Enterprise,
        "WPA" | "WPA2" | "WPA3" | "WPA3ENT" | "WPA3ENT192" => Security::Enterprise,
        "WPAPSK" => Security::Wpa,
        "WPA2PSK" => Security::Wpa2,
        "WPA3SAE" => Security::Wpa3,
        _ if encryption == "WEP" => Security::Wep,
        _ => Security::Open,
    }
}

fn fingerprint(profile_xml: &str) -> String {
    Sha256::digest(profile_xml.as_bytes())
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

/// The text of the first `<name>…</name>`. Windows writes these profiles itself: no attributes on
/// the tags read here, no CDATA.
fn tag(xml: &str, name: &str) -> Option<String> {
    let (_, rest) = xml.split_once(&format!("<{name}>"))?;
    let (text, _) = rest.split_once(&format!("</{name}>"))?;
    Some(unescape(text))
}

fn unescape(text: &str) -> String {
    let mut out = String::new();
    let mut rest = text;
    while let Some((before, after)) = rest.split_once('&') {
        out.push_str(before);
        let parsed = after.split_once(';').and_then(|(entity, tail)| {
            let character = match entity {
                "amp" => '&',
                "lt" => '<',
                "gt" => '>',
                "quot" => '"',
                "apos" => '\'',
                _ => {
                    let number = entity.strip_prefix('#')?;
                    let code = match number.strip_prefix(['x', 'X']) {
                        Some(hex) => u32::from_str_radix(hex, 16),
                        None => number.parse(),
                    };
                    char::from_u32(code.ok()?)?
                }
            };
            Some((character, tail))
        });
        match parsed {
            Some((character, tail)) => {
                out.push(character);
                rest = tail;
            }
            None => {
                out.push('&');
                rest = after;
            }
        }
    }
    out.push_str(rest);
    out
}

/// `WIFI:T:WPA;S:<ssid>;P:<password>;;` — what phone cameras join a network from. `None` when this
/// cannot be a valid network (wrong name or password length) or has no shareable password.
pub fn qr_text(ssid: &str, security: Security, password: &str, hidden: bool) -> Option<String> {
    if ssid.is_empty() || ssid.len() > 32 {
        return None;
    }
    // `T:WPA` covers WPA, WPA2 and WPA3: not every phone knows `T:SAE`.
    let (kind, password) = match security {
        Security::Open => ("nopass", None),
        Security::Wep if !password.is_empty() => ("WEP", Some(password)),
        Security::Wpa | Security::Wpa2 | Security::Wpa3 if (8..=64).contains(&password.len()) => {
            ("WPA", Some(password))
        }
        _ => return None,
    };
    let mut text = format!("WIFI:T:{kind};S:{};", escape(ssid));
    if let Some(password) = password {
        text.push_str(&format!("P:{};", escape(password)));
    }
    if hidden {
        text.push_str("H:true;");
    }
    text.push(';');
    Some(text)
}

fn escape(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for character in value.chars() {
        if matches!(character, '\\' | ';' | ',' | ':' | '"') {
            out.push('\\');
        }
        out.push(character);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn xml(authentication: &str, encryption: &str, extra: &str, key: &str) -> String {
        format!(
            "<?xml version=\"1.0\"?><WLANProfile><name>Store-WiFi</name><SSIDConfig>{extra}</SSIDConfig>\
             <MSM><security><authEncryption><authentication>{authentication}</authentication>\
             <encryption>{encryption}</encryption><useOneX>false</useOneX></authEncryption>{key}\
             </security></MSM></WLANProfile>"
        )
    }

    const LOCKED: &str =
        "<sharedKey><protected>true</protected><keyMaterial>01000000D0</keyMaterial></sharedKey>";
    const UNLOCKED: &str =
        "<sharedKey><protected>false</protected><keyMaterial>a&amp;b &lt;1&gt;&#x41;</keyMaterial></sharedKey>";

    #[test]
    fn reads_a_wpa2_profile_and_only_an_unprotected_key() {
        let locked = xml("WPA2PSK", "AES", "", LOCKED);
        let unlocked = xml("WPA2PSK", "AES", "", UNLOCKED);

        let profile = parse_profile(b"Store-WiFi", "Store-WiFi", &locked, Some(&locked)).unwrap();
        assert_eq!(profile.security, Security::Wpa2);
        assert!(!profile.hidden);
        assert_eq!(profile.password, None, "an encrypted key is not a password");

        let profile = parse_profile(b"Store-WiFi", "Store-WiFi", &locked, Some(&unlocked)).unwrap();
        assert_eq!(profile.password, Some(Password("a&b <1>A".to_owned())));
        assert!(!format!("{profile:?}").contains("a&b"), "Debug hides it");
    }

    #[test]
    fn classifies_the_security_kinds() {
        for (authentication, encryption, expected) in [
            ("open", "none", Security::Open),
            ("open", "WEP", Security::Wep),
            ("shared", "WEP", Security::Wep),
            ("WPAPSK", "TKIP", Security::Wpa),
            ("WPA3SAE", "AES", Security::Wpa3),
            ("OWE", "AES", Security::Open),
            ("WPA2", "AES", Security::Enterprise),
        ] {
            assert_eq!(
                security(authentication, encryption, false),
                expected,
                "{authentication}"
            );
        }
        assert_eq!(security("WPA2PSK", "AES", true), Security::Enterprise);
    }

    #[test]
    fn the_fingerprint_follows_the_stored_key() {
        let before = xml("WPA2PSK", "AES", "", LOCKED);
        let after = before.replace("01000000D0", "01000000D1");
        let print = |xml: &str| parse_profile(b"a", "a", xml, None).unwrap().fingerprint;
        assert_eq!(print(&before), print(&before));
        assert_ne!(print(&before), print(&after));
        assert_eq!(print(&before).len(), 64);
    }

    #[test]
    fn hidden_networks_and_names_that_are_not_text() {
        let hidden = xml(
            "WPA2PSK",
            "AES",
            "<nonBroadcast>true</nonBroadcast>",
            LOCKED,
        );
        assert!(
            parse_profile("매장".as_bytes(), "매장", &hidden, None)
                .unwrap()
                .hidden
        );
        assert!(parse_profile(&[0xB8, 0xC5], "x", &hidden, None).is_err());
    }

    #[test]
    fn qr_text_escapes_the_five_special_characters() {
        assert_eq!(
            qr_text("Store-WiFi", Security::Wpa2, "coffee2026", false).unwrap(),
            "WIFI:T:WPA;S:Store-WiFi;P:coffee2026;;"
        );
        assert_eq!(
            qr_text(r#"a;b,c:d"e\f"#, Security::Wpa3, r"p;:,\w12345", false).unwrap(),
            r#"WIFI:T:WPA;S:a\;b\,c\:d\"e\\f;P:p\;\:\,\\w12345;;"#
        );
        assert_eq!(
            qr_text("매장 2층", Security::Wpa, "12345678", true).unwrap(),
            "WIFI:T:WPA;S:매장 2층;P:12345678;H:true;;"
        );
    }

    #[test]
    fn qr_text_without_a_password_and_for_impossible_networks() {
        assert_eq!(
            qr_text("Guest", Security::Open, "ignored", false).unwrap(),
            "WIFI:T:nopass;S:Guest;;"
        );
        assert_eq!(
            qr_text("Old", Security::Wep, "abcde", false).unwrap(),
            "WIFI:T:WEP;S:Old;P:abcde;;"
        );
        assert_eq!(
            qr_text("Office", Security::Enterprise, "12345678", false),
            None
        );
        assert_eq!(qr_text("Store", Security::Wpa2, "short", false), None);
        assert_eq!(
            qr_text("Store", Security::Wpa2, &"x".repeat(65), false),
            None
        );
        assert_eq!(qr_text("", Security::Wpa2, "12345678", false), None);
        assert_eq!(qr_text(&"x".repeat(33), Security::Open, "", false), None);
    }
}
