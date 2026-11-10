//! `latest.json`: Tauri's static updater manifest plus the optional `acc` block.
//!
//! The plugin ignores `acc`; this crate reads it. Parsing is strict about everything a decision
//! depends on and tolerant of everything it does not: unknown extra fields (at any level) are
//! ignored, so a newer CI can add fields without breaking older clients.
//!
//! [`Manifest::parse`] does **not** check a signature. Callers must go through
//! [`crate::signature::open_manifest`] so unsigned bytes are never parsed.

use std::collections::BTreeMap;

use chrono::{DateTime, Utc};
use semver::Version;
use serde::Deserialize;

use crate::endpoints::{check_url, UrlError};

/// The only `acc.schema` this build understands.
pub const ACC_SCHEMA: u64 = 1;

/// A validated manifest.
#[derive(Debug, Clone, PartialEq)]
pub struct Manifest {
    pub version: Version,
    pub notes: Option<String>,
    /// Required (the plugin treats it as optional): it is the anti-replay clock.
    pub pub_date: DateTime<Utc>,
    /// Keyed by Tauri target, e.g. `windows-x86_64` or `windows-x86_64-nsis`.
    pub platforms: BTreeMap<String, PlatformEntry>,
    pub acc: Option<AccBlock>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PlatformEntry {
    pub url: String,
    /// Tauri's encoding: base64 of the `.sig` file text. See [`crate::signature::verify_artifact`].
    pub signature: String,
}

/// The `acc` extension block. Every field but `schema` is optional in the JSON.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AccBlock {
    /// Channel this manifest belongs to (`stable`, `canary`, ...). `None`: no channel restriction.
    pub channel: Option<String>,
    pub min_version: Option<Version>,
    pub force: bool,
    pub kill_switch: bool,
    /// 0..=100, defaults to 100.
    pub rollout_percent: u8,
    pub previous: Option<Previous>,
    /// Validated and normalised; see [`crate::endpoints::EndpointCache`].
    pub endpoints: Vec<String>,
}

/// The release a rollback goes back to. Single URL: ACC ships one platform.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Previous {
    pub version: Version,
    pub url: String,
    pub signature: String,
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum ManifestError {
    #[error("manifest is not UTF-8 JSON of the expected shape: {0}")]
    Json(String),
    #[error("manifest has no `version`")]
    MissingVersion,
    #[error("`{field}` {value:?} is not a semantic version: {reason}")]
    InvalidVersion {
        field: &'static str,
        value: String,
        reason: String,
    },
    #[error("manifest has no `pub_date` (required: it is the anti-replay clock)")]
    MissingPubDate,
    #[error("`pub_date` {value:?} is not RFC 3339: {reason}")]
    InvalidPubDate { value: String, reason: String },
    #[error("manifest has no `platforms`")]
    MissingPlatforms,
    #[error("platform {platform:?} has no non-empty `{field}`")]
    MissingPlatformField {
        platform: String,
        field: &'static str,
    },
    #[error("platform {platform:?}: {source}")]
    InvalidPlatformUrl {
        platform: String,
        #[source]
        source: UrlError,
    },
    #[error("`acc` block has no `schema`")]
    MissingSchema,
    #[error("`acc.schema` {0} is not supported (this build understands {ACC_SCHEMA})")]
    UnsupportedSchema(u64),
    #[error("`acc.channel` {0:?} must be 1-32 characters of [a-z0-9_-]")]
    InvalidChannel(String),
    #[error("`acc.rollout_percent` {0} is outside 0..=100")]
    RolloutOutOfRange(i64),
    #[error("`acc.min_version` {min} is above the manifest `version` {version}")]
    MinVersionAboveVersion { min: Version, version: Version },
    #[error("`acc.previous` has no non-empty `{field}`")]
    MissingPreviousField { field: &'static str },
    #[error("`acc.previous` {url:?}: {source}")]
    InvalidPreviousUrl {
        url: String,
        #[source]
        source: UrlError,
    },
    #[error(
        "`acc.previous.version` {previous} must be older than the manifest `version` {version}"
    )]
    PreviousNotOlder { previous: Version, version: Version },
    #[error("`acc.endpoints[{index}]` {url:?}: {source}")]
    InvalidEndpoint {
        index: usize,
        url: String,
        #[source]
        source: UrlError,
    },
}

#[derive(Deserialize)]
struct RawManifest {
    version: Option<String>,
    notes: Option<String>,
    pub_date: Option<String>,
    platforms: Option<BTreeMap<String, RawPlatform>>,
    acc: Option<RawAcc>,
}

#[derive(Deserialize)]
struct RawPlatform {
    url: Option<String>,
    signature: Option<String>,
}

#[derive(Deserialize)]
struct RawAcc {
    schema: Option<u64>,
    channel: Option<String>,
    min_version: Option<String>,
    force: Option<bool>,
    kill_switch: Option<bool>,
    rollout_percent: Option<i64>,
    previous: Option<RawPrevious>,
    endpoints: Option<Vec<String>>,
}

#[derive(Deserialize)]
struct RawPrevious {
    version: Option<String>,
    url: Option<String>,
    signature: Option<String>,
}

impl Manifest {
    /// Parses and validates manifest bytes. A leading UTF-8 BOM is skipped: Windows PowerShell
    /// writes one with `-Encoding utf8`, and the signature covers the bytes exactly as written.
    pub fn parse(bytes: &[u8]) -> Result<Self, ManifestError> {
        let bytes = bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(bytes);
        let raw: RawManifest =
            serde_json::from_slice(bytes).map_err(|e| ManifestError::Json(e.to_string()))?;

        let version = parse_version(
            "version",
            &raw.version.ok_or(ManifestError::MissingVersion)?,
        )?;
        let pub_date = parse_pub_date(&raw.pub_date.ok_or(ManifestError::MissingPubDate)?)?;

        let raw_platforms = raw
            .platforms
            .filter(|p| !p.is_empty())
            .ok_or(ManifestError::MissingPlatforms)?;
        let mut platforms = BTreeMap::new();
        for (key, entry) in raw_platforms {
            let missing = |field| ManifestError::MissingPlatformField {
                platform: key.clone(),
                field,
            };
            let url = non_empty(entry.url).ok_or_else(|| missing("url"))?;
            let signature = non_empty(entry.signature).ok_or_else(|| missing("signature"))?;
            let url = check_url(&url)
                .map_err(|source| ManifestError::InvalidPlatformUrl {
                    platform: key.clone(),
                    source,
                })?
                .to_string();
            platforms.insert(key, PlatformEntry { url, signature });
        }

        let acc = raw
            .acc
            .map(|raw_acc| validate_acc(raw_acc, &version))
            .transpose()?;

        Ok(Self {
            version,
            notes: raw.notes,
            pub_date,
            platforms,
            acc,
        })
    }

    /// Looks the platform up the way `tauri-plugin-updater` 2.13.1 does: `{platform_key}-{installer}`
    /// first (e.g. `windows-x86_64-nsis`), then plain `{platform_key}`. `Err` carries the keys that
    /// were tried, for diagnostics.
    pub fn platform_for(
        &self,
        platform_key: &str,
        installer: Option<&str>,
    ) -> Result<(&str, &PlatformEntry), Vec<String>> {
        let mut tried = Vec::with_capacity(2);
        if let Some(installer) = installer {
            tried.push(format!("{platform_key}-{installer}"));
        }
        tried.push(platform_key.to_owned());
        for key in &tried {
            if let Some((found, entry)) = self.platforms.get_key_value(key) {
                return Ok((found.as_str(), entry));
            }
        }
        Err(tried)
    }
}

fn validate_acc(raw: RawAcc, version: &Version) -> Result<AccBlock, ManifestError> {
    match raw.schema.ok_or(ManifestError::MissingSchema)? {
        ACC_SCHEMA => {}
        other => return Err(ManifestError::UnsupportedSchema(other)),
    }

    let channel = raw.channel.map(validate_channel).transpose()?;

    let min_version = raw
        .min_version
        .map(|v| parse_version("acc.min_version", &v))
        .transpose()?;
    if let Some(min) = &min_version {
        if min.cmp_precedence(version).is_gt() {
            return Err(ManifestError::MinVersionAboveVersion {
                min: min.clone(),
                version: version.clone(),
            });
        }
    }

    let rollout_percent = match raw.rollout_percent {
        None => 100,
        Some(n @ 0..=100) => n as u8,
        Some(n) => return Err(ManifestError::RolloutOutOfRange(n)),
    };

    let previous = raw
        .previous
        .map(|p| validate_previous(p, version))
        .transpose()?;

    let mut endpoints = Vec::new();
    for (index, url) in raw.endpoints.unwrap_or_default().into_iter().enumerate() {
        let checked = check_url(&url).map_err(|source| ManifestError::InvalidEndpoint {
            index,
            url: url.clone(),
            source,
        })?;
        endpoints.push(checked.to_string());
    }

    Ok(AccBlock {
        channel,
        min_version,
        force: raw.force.unwrap_or(false),
        kill_switch: raw.kill_switch.unwrap_or(false),
        rollout_percent,
        previous,
        endpoints,
    })
}

fn validate_previous(raw: RawPrevious, version: &Version) -> Result<Previous, ManifestError> {
    let missing = |field| ManifestError::MissingPreviousField { field };
    let previous_version = parse_version(
        "acc.previous.version",
        &non_empty(raw.version).ok_or_else(|| missing("version"))?,
    )?;
    let url = non_empty(raw.url).ok_or_else(|| missing("url"))?;
    let signature = non_empty(raw.signature).ok_or_else(|| missing("signature"))?;
    let url = check_url(&url)
        .map_err(|source| ManifestError::InvalidPreviousUrl {
            url: url.clone(),
            source,
        })?
        .to_string();
    if previous_version.cmp_precedence(version).is_ge() {
        return Err(ManifestError::PreviousNotOlder {
            previous: previous_version,
            version: version.clone(),
        });
    }
    Ok(Previous {
        version: previous_version,
        url,
        signature,
    })
}

fn validate_channel(channel: String) -> Result<String, ManifestError> {
    let ok = (1..=32).contains(&channel.len())
        && channel
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-' || b == b'_');
    if ok {
        Ok(channel)
    } else {
        Err(ManifestError::InvalidChannel(channel))
    }
}

/// A leading `v` is accepted because the plugin trims it too; a manifest the plugin would read
/// must not be one this crate refuses.
fn parse_version(field: &'static str, value: &str) -> Result<Version, ManifestError> {
    Version::parse(value.trim().trim_start_matches('v')).map_err(|e| {
        ManifestError::InvalidVersion {
            field,
            value: value.to_owned(),
            reason: e.to_string(),
        }
    })
}

fn parse_pub_date(value: &str) -> Result<DateTime<Utc>, ManifestError> {
    DateTime::parse_from_rfc3339(value.trim())
        .map(|d| d.with_timezone(&Utc))
        .map_err(|e| ManifestError::InvalidPubDate {
            value: value.to_owned(),
            reason: e.to_string(),
        })
}

fn non_empty(value: Option<String>) -> Option<String> {
    value.filter(|v| !v.trim().is_empty())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testkit::manifest_json;
    use serde_json::{json, Value};

    fn parse(value: &Value) -> Result<Manifest, ManifestError> {
        Manifest::parse(value.to_string().as_bytes())
    }

    #[test]
    fn plain_tauri_manifest_parses_without_acc_block() {
        let m = parse(&manifest_json("1.1.20", None)).unwrap();
        assert_eq!(m.version, Version::new(1, 1, 20));
        assert_eq!(m.notes.as_deref(), Some("notes"));
        assert_eq!(m.pub_date.to_rfc3339(), "2026-11-20T02:00:00+00:00");
        assert_eq!(m.platforms.len(), 1);
        assert!(m.acc.is_none());
    }

    #[test]
    fn full_acc_block_round_trips_every_field() {
        let m = parse(&manifest_json(
            "1.1.20",
            Some(json!({
                "schema": 1,
                "channel": "canary",
                "min_version": "1.1.18",
                "force": true,
                "kill_switch": true,
                "rollout_percent": 25,
                "previous": {
                    "version": "1.1.19",
                    "url": "https://updates.example.com/1.1.19/setup.exe",
                    "signature": "c2ln"
                },
                "endpoints": ["https://a.example.com/latest.json", "https://b.example.com/latest.json"]
            })),
        ))
        .unwrap();
        let acc = m.acc.unwrap();
        assert_eq!(acc.channel.as_deref(), Some("canary"));
        assert_eq!(acc.min_version, Some(Version::new(1, 1, 18)));
        assert!(acc.force && acc.kill_switch);
        assert_eq!(acc.rollout_percent, 25);
        assert_eq!(acc.previous.unwrap().version, Version::new(1, 1, 19));
        assert_eq!(acc.endpoints.len(), 2);
    }

    #[test]
    fn acc_defaults_are_inert() {
        let m = parse(&manifest_json("1.1.20", Some(json!({"schema": 1})))).unwrap();
        let acc = m.acc.unwrap();
        assert_eq!(acc.channel, None);
        assert_eq!(acc.min_version, None);
        assert!(!acc.force && !acc.kill_switch);
        assert_eq!(acc.rollout_percent, 100);
        assert!(acc.previous.is_none() && acc.endpoints.is_empty());
    }

    #[test]
    fn unknown_fields_are_tolerated_at_every_level() {
        let mut value = manifest_json("1.1.20", Some(json!({"schema": 1, "future": [1, 2]})));
        value["extra"] = json!({"a": 1});
        value["platforms"]["windows-x86_64"]["size"] = json!(123);
        assert!(parse(&value).is_ok());
    }

    #[test]
    fn utf8_bom_is_skipped() {
        let mut bytes = b"\xEF\xBB\xBF".to_vec();
        bytes.extend_from_slice(manifest_json("1.1.20", None).to_string().as_bytes());
        assert!(Manifest::parse(&bytes).is_ok());
    }

    #[test]
    fn leading_v_in_versions_is_accepted_like_the_plugin() {
        let m = parse(&manifest_json("v1.1.20", None)).unwrap();
        assert_eq!(m.version, Version::new(1, 1, 20));
    }

    /// One row per rejection: the mutation applied to a valid manifest, and the error it must give.
    #[test]
    fn rejections_are_typed() {
        type Mutate = fn(&mut Value);
        type Check = fn(&ManifestError) -> bool;

        let rows: Vec<(&str, Mutate, Check)> = vec![
            (
                "not json",
                |v| *v = json!("text"),
                |e| matches!(e, ManifestError::Json(_)),
            ),
            (
                "no version",
                |v| {
                    v.as_object_mut().unwrap().remove("version");
                },
                |e| matches!(e, ManifestError::MissingVersion),
            ),
            (
                "bad version",
                |v| v["version"] = json!("1.1"),
                |e| {
                    matches!(
                        e,
                        ManifestError::InvalidVersion {
                            field: "version",
                            ..
                        }
                    )
                },
            ),
            (
                "no pub_date",
                |v| {
                    v.as_object_mut().unwrap().remove("pub_date");
                },
                |e| matches!(e, ManifestError::MissingPubDate),
            ),
            (
                "bad pub_date",
                |v| v["pub_date"] = json!("yesterday"),
                |e| matches!(e, ManifestError::InvalidPubDate { .. }),
            ),
            (
                "date without offset",
                |v| v["pub_date"] = json!("2026-11-20T02:00:00"),
                |e| matches!(e, ManifestError::InvalidPubDate { .. }),
            ),
            (
                "no platforms",
                |v| {
                    v.as_object_mut().unwrap().remove("platforms");
                },
                |e| matches!(e, ManifestError::MissingPlatforms),
            ),
            (
                "empty platforms",
                |v| v["platforms"] = json!({}),
                |e| matches!(e, ManifestError::MissingPlatforms),
            ),
            (
                "platform without url",
                |v| {
                    v["platforms"]["windows-x86_64"]
                        .as_object_mut()
                        .unwrap()
                        .remove("url");
                },
                |e| matches!(e, ManifestError::MissingPlatformField { field: "url", .. }),
            ),
            (
                "platform blank signature",
                |v| v["platforms"]["windows-x86_64"]["signature"] = json!("  "),
                |e| {
                    matches!(
                        e,
                        ManifestError::MissingPlatformField {
                            field: "signature",
                            ..
                        }
                    )
                },
            ),
            (
                "platform http url",
                |v| v["platforms"]["windows-x86_64"]["url"] = json!("http://example.com/a.exe"),
                |e| {
                    matches!(
                        e,
                        ManifestError::InvalidPlatformUrl {
                            source: UrlError::InsecureScheme,
                            ..
                        }
                    )
                },
            ),
            (
                "acc without schema",
                |v| v["acc"] = json!({"channel": "stable"}),
                |e| matches!(e, ManifestError::MissingSchema),
            ),
            (
                "unknown schema",
                |v| v["acc"] = json!({"schema": 2}),
                |e| matches!(e, ManifestError::UnsupportedSchema(2)),
            ),
            (
                "schema zero",
                |v| v["acc"] = json!({"schema": 0}),
                |e| matches!(e, ManifestError::UnsupportedSchema(0)),
            ),
            (
                "uppercase channel",
                |v| v["acc"] = json!({"schema": 1, "channel": "Stable"}),
                |e| matches!(e, ManifestError::InvalidChannel(_)),
            ),
            (
                "empty channel",
                |v| v["acc"] = json!({"schema": 1, "channel": ""}),
                |e| matches!(e, ManifestError::InvalidChannel(_)),
            ),
            (
                "rollout 101",
                |v| v["acc"] = json!({"schema": 1, "rollout_percent": 101}),
                |e| matches!(e, ManifestError::RolloutOutOfRange(101)),
            ),
            (
                "rollout negative",
                |v| v["acc"] = json!({"schema": 1, "rollout_percent": -1}),
                |e| matches!(e, ManifestError::RolloutOutOfRange(-1)),
            ),
            (
                "rollout fractional",
                |v| v["acc"] = json!({"schema": 1, "rollout_percent": 12.5}),
                |e| matches!(e, ManifestError::Json(_)),
            ),
            (
                "bad min_version",
                |v| v["acc"] = json!({"schema": 1, "min_version": "x"}),
                |e| {
                    matches!(
                        e,
                        ManifestError::InvalidVersion {
                            field: "acc.min_version",
                            ..
                        }
                    )
                },
            ),
            (
                "min_version above version",
                |v| v["acc"] = json!({"schema": 1, "min_version": "1.1.21"}),
                |e| matches!(e, ManifestError::MinVersionAboveVersion { .. }),
            ),
            (
                "previous without url",
                |v| {
                    v["acc"] =
                        json!({"schema": 1, "previous": {"version": "1.1.19", "signature": "s"}})
                },
                |e| matches!(e, ManifestError::MissingPreviousField { field: "url" }),
            ),
            (
                "previous http url",
                |v| v["acc"] = json!({"schema": 1, "previous": {"version": "1.1.19", "url": "http://example.com/p.exe", "signature": "s"}}),
                |e| matches!(e, ManifestError::InvalidPreviousUrl { .. }),
            ),
            (
                "previous not older",
                |v| v["acc"] = json!({"schema": 1, "previous": {"version": "1.1.20", "url": "https://example.com/p.exe", "signature": "s"}}),
                |e| matches!(e, ManifestError::PreviousNotOlder { .. }),
            ),
            (
                "endpoint http",
                |v| v["acc"] = json!({"schema": 1, "endpoints": ["https://ok.example.com/l.json", "http://example.com/l.json"]}),
                |e| matches!(e, ManifestError::InvalidEndpoint { index: 1, .. }),
            ),
            (
                "endpoint garbage",
                |v| v["acc"] = json!({"schema": 1, "endpoints": ["not a url"]}),
                |e| {
                    matches!(
                        e,
                        ManifestError::InvalidEndpoint {
                            index: 0,
                            source: UrlError::Malformed(_),
                            ..
                        }
                    )
                },
            ),
        ];

        for (name, mutate, check) in rows {
            let mut value = manifest_json("1.1.20", None);
            mutate(&mut value);
            let err = parse(&value).expect_err(name);
            assert!(check(&err), "{name}: unexpected error {err:?}");
        }
    }

    #[test]
    fn loopback_http_is_allowed_for_endpoints_and_urls() {
        let mut value = manifest_json(
            "1.1.20",
            Some(
                json!({"schema": 1, "endpoints": ["http://127.0.0.1:8080/latest.json", "http://localhost/latest.json"]}),
            ),
        );
        value["platforms"]["windows-x86_64"]["url"] = json!("http://127.0.0.1:8080/setup.exe");
        assert!(parse(&value).is_ok());
    }

    #[test]
    fn platform_lookup_prefers_installer_suffixed_key_then_plain() {
        let mut value = manifest_json("1.1.20", None);
        let plain = value["platforms"]["windows-x86_64"].clone();
        let mut nsis = plain.clone();
        nsis["url"] = json!("https://updates.example.com/nsis.exe");
        value["platforms"]["windows-x86_64-nsis"] = nsis;
        let m = parse(&value).unwrap();

        let (key, entry) = m.platform_for("windows-x86_64", Some("nsis")).unwrap();
        assert_eq!(key, "windows-x86_64-nsis");
        assert!(entry.url.ends_with("nsis.exe"));

        // `msi` has no entry of its own, so the plain key answers.
        assert_eq!(
            m.platform_for("windows-x86_64", Some("msi")).unwrap().0,
            "windows-x86_64"
        );
        assert_eq!(
            m.platform_for("windows-x86_64", None).unwrap().0,
            "windows-x86_64"
        );

        let tried = m.platform_for("linux-x86_64", Some("deb")).unwrap_err();
        assert_eq!(tried, vec!["linux-x86_64-deb", "linux-x86_64"]);
    }
}
