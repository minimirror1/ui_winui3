//! Where to look for `latest.json`, and how to walk the list.
//!
//! * [`check_url`] is the one URL policy: https, or http only to loopback (for tests).
//! * [`ordered_endpoints`] builds the try-in-order list: manifest-supplied endpoints remembered in
//!   an [`EndpointCache`] first, then compiled-in defaults, then a launcher-only last resort.
//! * [`fetch_first_ok`] walks that list through a [`Fetcher`], verifying and parsing each answer,
//!   and falls through to the next endpoint on any failure, recording a [`Stage`] for each. The
//!   trait keeps all of that testable without a network; `crate::http` (feature `http`) is the
//!   blocking reqwest implementation.

use std::fs;
use std::io;
use std::net::IpAddr;
use std::ops::ControlFlow;
use std::path::Path;
use std::time::Instant;

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use url::{Host, Url};

use crate::fsutil::atomic_write;
use crate::signature::{check_not_stale, open_manifest, OpenError, SignedManifest, TrustedKeys};
use crate::status::DEFAULT_CHANNEL;

/// The `stable` channel (the default): the public, releases-only `minimirror1/acc-releases` repo,
/// where the release relay replaces the `latest.json` asset of the fixed-tag release `stable`. A
/// fixed tag rather than `releases/latest`, which skips prereleases and follows whichever release was
/// published last. `tauri.conf.json` lists the same URLs (`release-config.test.ts`), and
/// `scripts/release-tools/make-manifest.mjs` writes them into `acc.endpoints`.
///
/// Future entries (not compiled in yet): the company update host (primary) and a Hong Kong
/// object-storage mirror, ahead of this one — `docs/` / the design note list the intended order.
pub const DEFAULT_ENDPOINTS: &[&str] =
    &["https://github.com/minimirror1/acc-releases/releases/download/stable/latest.json"];

/// The `canary` channel: same repo, fixed-tag release `canary`.
pub const CANARY_ENDPOINTS: &[&str] =
    &["https://github.com/minimirror1/acc-releases/releases/download/canary/latest.json"];

/// The compiled-in endpoints for a client channel. Anything but `canary` is served the stable list
/// (whose manifest then reports a channel mismatch for an unknown channel).
pub fn default_endpoints_for(channel: &str) -> &'static [&'static str] {
    if channel.eq_ignore_ascii_case("canary") {
        CANARY_ENDPOINTS
    } else {
        DEFAULT_ENDPOINTS
    }
}

/// Conventional file name inside the app's local data directory.
pub const ENDPOINT_CACHE_FILE: &str = "update-endpoints.json";

/// How many remembered endpoints are used; the rest of a (verified, but still remote) list is ignored.
pub const MAX_CACHED_ENDPOINTS: usize = 8;

/// Upper bound for a `latest.json` body. A real one is a few hundred bytes.
pub const MAX_MANIFEST_BYTES: usize = 1024 * 1024;

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum UrlError {
    #[error("not a valid URL: {0}")]
    Malformed(String),
    #[error("scheme {0:?} is not allowed (https only)")]
    UnsupportedScheme(String),
    #[error("plain http is only allowed to localhost / 127.0.0.1 / [::1]")]
    InsecureScheme,
    #[error("URL has no host")]
    NoHost,
    #[error("URLs with embedded credentials are not allowed")]
    Credentials,
}

/// The URL policy for everything this crate will fetch: `https`, or `http` to a loopback host.
/// Credentials in the URL are refused so they cannot leak into logs or the cache file.
pub fn check_url(raw: &str) -> Result<Url, UrlError> {
    let url = Url::parse(raw.trim()).map_err(|e| UrlError::Malformed(e.to_string()))?;
    let host = url.host();
    match url.scheme() {
        "https" => {}
        "http" => match &host {
            Some(host) if is_loopback(host) => {}
            _ => return Err(UrlError::InsecureScheme),
        },
        other => return Err(UrlError::UnsupportedScheme(other.to_owned())),
    }
    if host.is_none() {
        return Err(UrlError::NoHost);
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err(UrlError::Credentials);
    }
    Ok(url)
}

fn is_loopback(host: &Host<&str>) -> bool {
    match host {
        Host::Domain(domain) => domain.eq_ignore_ascii_case("localhost"),
        Host::Ipv4(ip) => IpAddr::V4(*ip).is_loopback(),
        Host::Ipv6(ip) => IpAddr::V6(*ip).is_loopback(),
    }
}

/// Where in the fetch pipeline an endpoint failed.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Stage {
    Dns,
    Tcp,
    Tls,
    /// Connected, but the HTTP exchange failed: a non-2xx status, a cut-off body, a timeout.
    Http,
    /// Delivered and signed, but not a usable manifest (or too big, or stale).
    Manifest,
    /// The `.minisig` was missing, malformed, from an unknown key, or did not match.
    Signature,
}

impl Stage {
    pub fn as_str(self) -> &'static str {
        match self {
            Stage::Dns => "dns",
            Stage::Tcp => "tcp",
            Stage::Tls => "tls",
            Stage::Http => "http",
            Stage::Manifest => "manifest",
            Stage::Signature => "signature",
        }
    }
}

impl std::fmt::Display for Stage {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.as_str())
    }
}

const DNS_MARKERS: &[&str] = &[
    "dns error",
    "failed to lookup address",
    "name or service not known",
    "no such host",
    "temporary failure in name resolution",
    "nodename nor servname",
    "no address associated",
];

// Same markers as `acc_backend::connection_test::is_tls_error_text`; copied, not shared, because
// this crate must not depend on `acc-backend` (the launcher reuses it).
const TLS_MARKERS: &[&str] = &[
    "tls",
    "certificate",
    "handshake",
    "corrupt message",
    "invalid message",
    "unknownissuer",
    "notvalidforname",
    "alert",
];

/// Classifies a transport error from its text (the error plus its `source()` chain) and whether
/// the HTTP client reports it as a connect-phase error. DNS and TLS are recognised by their
/// wording, since HTTP clients do not expose them as kinds.
pub fn classify_transport(chain_text: &str, is_connect: bool) -> Stage {
    let lower = chain_text.to_ascii_lowercase();
    if DNS_MARKERS.iter().any(|m| lower.contains(m)) {
        Stage::Dns
    } else if TLS_MARKERS.iter().any(|m| lower.contains(m)) {
        Stage::Tls
    } else if is_connect {
        Stage::Tcp
    } else {
        Stage::Http
    }
}

/// One failed GET, already attributed to a stage.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
#[error("{stage}: {detail}")]
pub struct FetchError {
    pub stage: Stage,
    /// HTTP status, when the server answered.
    pub status: Option<u16>,
    pub detail: String,
}

/// A blocking GET returning the body of a 2xx response. Implementations own redirects, proxies,
/// timeouts and the body-size cap; they report failures as a [`FetchError`] with the right stage.
pub trait Fetcher {
    fn fetch(&self, url: &str) -> Result<Vec<u8>, FetchError>;
}

/// An endpoint that did not produce an acceptable manifest.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Attempt {
    pub endpoint: String,
    pub stage: Stage,
    pub detail: String,
    pub elapsed_ms: u64,
}

/// The first endpoint that produced a verified, fresh manifest.
#[derive(Debug, Clone, PartialEq)]
pub struct Fetched {
    pub endpoint: String,
    pub signed: SignedManifest,
    /// Endpoints tried and failed before this one, in order.
    pub failed_before: Vec<Attempt>,
}

/// Every endpoint failed (or there were none).
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
#[error("all {} update endpoint(s) failed", .attempts.len())]
pub struct FetchFailure {
    pub attempts: Vec<Attempt>,
}

/// The detached signature lives next to the manifest: `<manifest url>.minisig`. Query string and
/// fragment are kept.
pub fn manifest_sig_url(endpoint: &str) -> Result<String, UrlError> {
    let mut url = Url::parse(endpoint).map_err(|e| UrlError::Malformed(e.to_string()))?;
    let path = format!("{}.minisig", url.path());
    url.set_path(&path);
    Ok(url.into())
}

/// Tries `endpoints` in order and returns the first whose manifest downloads, carries a valid
/// signature from `keys`, parses, and is not older than `last_accepted`. A stale mirror is a
/// failure like any other, so a lagging mirror never hides a fresh one behind it.
pub fn fetch_first_ok<F: Fetcher + ?Sized>(
    fetcher: &F,
    endpoints: &[String],
    keys: &TrustedKeys,
    last_accepted: Option<DateTime<Utc>>,
) -> Result<Fetched, FetchFailure> {
    match fetch_first_ok_observed(fetcher, endpoints, keys, last_accepted, &mut |_| {
        ControlFlow::Continue(())
    }) {
        Some(result) => result,
        None => unreachable!("an observer that always continues never stops the walk"),
    }
}

/// What [`fetch_first_ok_observed`] is doing, as it happens. `index` is 0-based into the
/// endpoint list.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FetchStep<'a> {
    /// About to request this endpoint's manifest.
    Contacting { index: usize, endpoint: &'a str },
    /// The manifest arrived; its signature is being fetched and checked.
    Verifying { index: usize, endpoint: &'a str },
    /// This endpoint failed; the walk moves on to the next one (if any).
    Failed { index: usize, attempt: &'a Attempt },
    /// This endpoint served a verified, fresh manifest; the walk is over.
    Done { index: usize, endpoint: &'a str },
}

/// [`fetch_first_ok`], reporting each [`FetchStep`] to `observer` before it happens (or, for
/// `Failed` / `Done`, right after). The observer returning `Break` stops the walk before the next
/// request is made, and the result is `None`: a request already under way is not interrupted, so a
/// caller that must stop at once stops waiting for this call instead.
pub fn fetch_first_ok_observed<F: Fetcher + ?Sized>(
    fetcher: &F,
    endpoints: &[String],
    keys: &TrustedKeys,
    last_accepted: Option<DateTime<Utc>>,
    observer: &mut dyn FnMut(FetchStep<'_>) -> ControlFlow<()>,
) -> Option<Result<Fetched, FetchFailure>> {
    let mut attempts = Vec::new();
    for (index, endpoint) in endpoints.iter().enumerate() {
        if observer(FetchStep::Contacting { index, endpoint }).is_break() {
            return None;
        }
        let started = Instant::now();
        let mut verifying = || observer(FetchStep::Verifying { index, endpoint });
        match try_endpoint(fetcher, endpoint, keys, last_accepted, &mut verifying) {
            Ok(signed) => {
                if observer(FetchStep::Done { index, endpoint }).is_break() {
                    return None;
                }
                return Some(Ok(Fetched {
                    endpoint: endpoint.clone(),
                    signed,
                    failed_before: attempts,
                }));
            }
            Err(TryError::Stopped) => return None,
            Err(TryError::Failed(stage, detail)) => {
                let attempt = Attempt {
                    endpoint: endpoint.clone(),
                    stage,
                    detail,
                    elapsed_ms: started.elapsed().as_millis() as u64,
                };
                if observer(FetchStep::Failed {
                    index,
                    attempt: &attempt,
                })
                .is_break()
                {
                    return None;
                }
                attempts.push(attempt);
            }
        }
    }
    Some(Err(FetchFailure { attempts }))
}

enum TryError {
    Failed(Stage, String),
    /// The observer asked to stop.
    Stopped,
}

impl From<(Stage, String)> for TryError {
    fn from((stage, detail): (Stage, String)) -> Self {
        TryError::Failed(stage, detail)
    }
}

fn try_endpoint<F: Fetcher + ?Sized>(
    fetcher: &F,
    endpoint: &str,
    keys: &TrustedKeys,
    last_accepted: Option<DateTime<Utc>>,
    verifying: &mut dyn FnMut() -> ControlFlow<()>,
) -> Result<SignedManifest, TryError> {
    let body = fetcher.fetch(endpoint).map_err(|e| (e.stage, e.detail))?;
    if body.len() > MAX_MANIFEST_BYTES {
        return Err((
            Stage::Manifest,
            format!(
                "manifest is {} bytes, limit is {MAX_MANIFEST_BYTES}",
                body.len()
            ),
        )
            .into());
    }
    if verifying().is_break() {
        return Err(TryError::Stopped);
    }

    let sig_url = manifest_sig_url(endpoint).map_err(|e| (Stage::Manifest, e.to_string()))?;
    let minisig = fetcher.fetch(&sig_url).map_err(|e| {
        (
            Stage::Signature,
            format!("could not fetch the signature: {e}"),
        )
    })?;

    let signed = open_manifest(&body, Some(&minisig), keys).map_err(|e| {
        let stage = match e {
            OpenError::Signature(_) => Stage::Signature,
            OpenError::Manifest(_) => Stage::Manifest,
        };
        (stage, e.to_string())
    })?;
    check_not_stale(signed.manifest.pub_date, last_accepted)
        .map_err(|e| (Stage::Manifest, e.to_string()))?;
    Ok(signed)
}

/// The list to walk: `cached` (remembered from verified manifests, capped at
/// [`MAX_CACHED_ENDPOINTS`]), then `defaults`, then `last_resort`. Invalid URLs are dropped and
/// duplicates (after normalisation) keep their first, earliest position.
///
/// `last_resort` is for the launcher alone, which knows endpoints the app does not; the app passes
/// `&[]`.
pub fn ordered_endpoints(
    cached: &[String],
    defaults: &[&str],
    last_resort: &[&str],
) -> Vec<String> {
    let candidates = cached
        .iter()
        .take(MAX_CACHED_ENDPOINTS)
        .map(String::as_str)
        .chain(defaults.iter().copied())
        .chain(last_resort.iter().copied());

    let mut ordered: Vec<String> = Vec::new();
    for candidate in candidates {
        if let Ok(url) = check_url(candidate) {
            let normalised = url.to_string();
            if !ordered.contains(&normalised) {
                ordered.push(normalised);
            }
        }
    }
    ordered
}

/// `update-endpoints.json`: the `acc.endpoints` of the last verified manifest that had any, so the
/// mirror list can change without shipping a release.
///
/// Only remember endpoints from a manifest that passed [`crate::signature::open_manifest`]. The file
/// is still treated as untrusted on read ([`ordered_endpoints`] re-validates), and nothing fetched
/// from an endpoint is trusted without its signature anyway.
///
/// `"channel": "canary"` (see [`resolve_channel`]) is written by the app's channel setting
/// ([`set_client_channel`]) or by an operator by hand. Saving the cache after [`Self::remember`]
/// keeps it; it is omitted when absent, so files without it read and write exactly as before.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct EndpointCache {
    pub endpoints: Vec<String>,
    /// Raw, unvalidated; a non-string value reads as absent rather than spoiling the endpoints.
    #[serde(
        skip_serializing_if = "Option::is_none",
        deserialize_with = "string_or_none"
    )]
    pub channel: Option<String>,
}

fn string_or_none<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<String>, D::Error> {
    Ok(match serde_json::Value::deserialize(d)? {
        serde_json::Value::String(s) => Some(s),
        _ => None,
    })
}

/// Environment variable that overrides the client channel (`stable` or `canary`).
pub const CHANNEL_ENV: &str = "ACC_UPDATE_CHANNEL";

/// Where the client channel came from. Serialized camelCase for the app's settings card.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ChannelSource {
    Env,
    EndpointsFile,
    Default,
}

/// The channel this client follows, and the override values that were ignored on the way (for the
/// caller to log; this crate has no logger).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ClientChannel {
    pub channel: &'static str,
    pub source: ChannelSource,
    pub ignored: Vec<String>,
}

/// `stable` / `canary`, trimmed and ignoring ASCII case; anything else is `None`.
pub fn parse_channel(raw: &str) -> Option<&'static str> {
    let raw = raw.trim();
    ["stable", "canary"]
        .into_iter()
        .find(|channel| raw.eq_ignore_ascii_case(channel))
}

/// The client channel, highest first: `env` ([`CHANNEL_ENV`]), then `file` (the `channel` of
/// `update-endpoints.json`), then [`DEFAULT_CHANNEL`]. A set but invalid value is noted in
/// `ignored` and the next source decides. The app's channel setting is not a source of its own: it
/// writes the file ([`set_client_channel`]), so the launcher follows it with no setting of its own.
pub fn resolve_channel(env: Option<&str>, file: Option<&str>) -> ClientChannel {
    let mut ignored = Vec::new();
    let sources = [
        (ChannelSource::Env, CHANNEL_ENV, env),
        (ChannelSource::EndpointsFile, ENDPOINT_CACHE_FILE, file),
    ];
    for (source, name, raw) in sources {
        let Some(raw) = raw else { continue };
        match parse_channel(raw) {
            Some(channel) => {
                return ClientChannel {
                    channel,
                    source,
                    ignored,
                }
            }
            None => ignored.push(format!(
                "{name}: channel {raw:?} is not `stable` or `canary`; ignored"
            )),
        }
    }
    ClientChannel {
        channel: DEFAULT_CHANNEL,
        source: ChannelSource::Default,
        ignored,
    }
}

/// [`resolve_channel`] with the real [`CHANNEL_ENV`] and `cache.channel`. The app and the launcher
/// both call this, and pass its `channel` to [`default_endpoints_for`] as well.
pub fn client_channel(cache: &EndpointCache) -> ClientChannel {
    let env = std::env::var(CHANNEL_ENV).ok();
    resolve_channel(env.as_deref(), cache.channel.as_deref())
}

/// What the app's channel setting shows (`updater_channel_status`), as camelCase JSON:
/// `{"channel":"canary","source":"endpointsFile","envLocked":false}`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChannelStatus {
    pub channel: &'static str,
    pub source: ChannelSource,
    /// A valid [`CHANNEL_ENV`] decides, so the setting has no effect until it is removed.
    pub env_locked: bool,
}

impl ClientChannel {
    pub fn status(&self) -> ChannelStatus {
        ChannelStatus {
            channel: self.channel,
            source: self.source,
            env_locked: self.source == ChannelSource::Env,
        }
    }
}

#[derive(Debug, thiserror::Error)]
pub enum SetChannelError {
    #[error("channel {0:?} is not `stable` or `canary`")]
    Unknown(String),
    #[error("could not write {ENDPOINT_CACHE_FILE}: {0}")]
    Io(#[from] io::Error),
}

/// The app's channel setting: rewrites `update-endpoints.json` (atomically) with `channel` and that
/// channel's compiled-in endpoints. The endpoints must change with it: remembered ones are tried
/// first and the cache is not per-channel, so the old channel's signed manifest would otherwise
/// answer first and end in `ChannelMismatch`. The next verified manifest's `acc.endpoints` replace
/// them again as usual ([`EndpointCache::remember`] keeps the channel).
///
/// Both fields are replaced, so nothing in the old file is kept: a missing, corrupt or
/// unparseable file is simply written fresh (like every save, unknown fields are not preserved).
/// [`CHANNEL_ENV`] is not consulted; it still wins on read.
pub fn set_client_channel(path: &Path, channel: &str) -> Result<EndpointCache, SetChannelError> {
    let channel =
        parse_channel(channel).ok_or_else(|| SetChannelError::Unknown(channel.to_owned()))?;
    let cache = EndpointCache {
        endpoints: default_endpoints_for(channel)
            .iter()
            .map(|endpoint| (*endpoint).to_owned())
            .collect(),
        channel: Some(channel.to_owned()),
    };
    cache.save(path)?;
    Ok(cache)
}

impl EndpointCache {
    /// Missing, unreadable or corrupt files give an empty cache.
    pub fn load(path: &Path) -> Self {
        fs::read(path)
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default()
    }

    /// Atomic (temp file + rename).
    pub fn save(&self, path: &Path) -> io::Result<()> {
        let bytes = serde_json::to_vec_pretty(self).map_err(io::Error::other)?;
        atomic_write(path, &bytes)
    }

    /// Adopts a verified manifest's `acc.endpoints`. An empty list means "no opinion" and leaves the
    /// cache alone. Returns whether the cache changed (so the caller knows to `save`).
    pub fn remember(&mut self, manifest_endpoints: &[String]) -> bool {
        if manifest_endpoints.is_empty() || self.endpoints == manifest_endpoints {
            return false;
        }
        self.endpoints = manifest_endpoints.to_vec();
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testkit::{manifest_json, TestKey};
    use std::cell::RefCell;
    use std::collections::HashMap;

    #[test]
    fn url_policy_table() {
        let ok = [
            "https://updates.example.com/acc/latest.json",
            "HTTPS://Updates.Example.COM/latest.json?x=1",
            "https://203.0.113.7:8443/latest.json",
            "http://127.0.0.1/latest.json",
            "http://127.0.0.1:8080/latest.json",
            "http://localhost:9000/latest.json",
            "http://LOCALHOST/latest.json",
            "http://[::1]:8080/latest.json",
            "  https://updates.example.com/latest.json  ",
        ];
        for raw in ok {
            assert!(check_url(raw).is_ok(), "{raw:?} should pass");
        }

        type Check = fn(&UrlError) -> bool;
        let bad: [(&str, Check); 11] = [
            ("", |e| matches!(e, UrlError::Malformed(_))),
            ("not a url", |e| matches!(e, UrlError::Malformed(_))),
            ("/relative/latest.json", |e| {
                matches!(e, UrlError::Malformed(_))
            }),
            ("http://updates.example.com/latest.json", |e| {
                matches!(e, UrlError::InsecureScheme)
            }),
            ("http://127.0.0.1.evil.example/latest.json", |e| {
                matches!(e, UrlError::InsecureScheme)
            }),
            ("http://localhost.evil.example/latest.json", |e| {
                matches!(e, UrlError::InsecureScheme)
            }),
            ("http://localhost@evil.example/latest.json", |e| {
                matches!(e, UrlError::InsecureScheme)
            }),
            ("ftp://updates.example.com/latest.json", |e| {
                matches!(e, UrlError::UnsupportedScheme(_))
            }),
            ("file:///etc/passwd", |e| {
                matches!(e, UrlError::UnsupportedScheme(_))
            }),
            ("https://user:pass@updates.example.com/latest.json", |e| {
                matches!(e, UrlError::Credentials)
            }),
            ("https://user@updates.example.com/latest.json", |e| {
                matches!(e, UrlError::Credentials)
            }),
        ];
        for (raw, check) in bad {
            let err = check_url(raw).expect_err(raw);
            assert!(check(&err), "{raw:?}: unexpected {err:?}");
        }
    }

    #[test]
    fn transport_classification_table() {
        let rows = [
            ("error sending request / client error (Connect) / dns error: failed to lookup address information: Name or service not known", true, Stage::Dns),
            ("dns error: Temporary failure in name resolution", true, Stage::Dns),
            ("client error (Connect) / tcp connect error: Connection refused (os error 111)", true, Stage::Tcp),
            ("client error (Connect) / tcp connect error: deadline has elapsed", true, Stage::Tcp),
            ("client error (Connect) / invalid peer certificate: UnknownIssuer", true, Stage::Tls),
            ("client error (Connect) / received corrupt message of type InvalidContentType", true, Stage::Tls),
            ("tls handshake eof", true, Stage::Tls),
            ("error decoding response body / connection closed before message completed", false, Stage::Http),
            ("operation timed out", false, Stage::Http),
            ("", false, Stage::Http),
        ];
        for (text, is_connect, expected) in rows {
            assert_eq!(classify_transport(text, is_connect), expected, "{text:?}");
        }
    }

    #[test]
    fn stage_names_are_stable() {
        let names: Vec<_> = [
            Stage::Dns,
            Stage::Tcp,
            Stage::Tls,
            Stage::Http,
            Stage::Manifest,
            Stage::Signature,
        ]
        .iter()
        .map(|s| s.to_string())
        .collect();
        assert_eq!(
            names,
            ["dns", "tcp", "tls", "http", "manifest", "signature"]
        );
    }

    #[test]
    fn default_endpoints_are_valid_https() {
        for list in [DEFAULT_ENDPOINTS, CANARY_ENDPOINTS] {
            assert!(!list.is_empty());
            for endpoint in list {
                let url = check_url(endpoint).unwrap();
                assert_eq!(url.scheme(), "https", "{endpoint}");
            }
            assert_eq!(ordered_endpoints(&[], list, &[]).len(), list.len());
        }
    }

    #[test]
    fn each_channel_reads_its_own_fixed_tag_release() {
        assert_eq!(default_endpoints_for("stable"), DEFAULT_ENDPOINTS);
        assert_eq!(default_endpoints_for("canary"), CANARY_ENDPOINTS);
        assert_eq!(default_endpoints_for("Canary"), CANARY_ENDPOINTS);
        assert_eq!(default_endpoints_for("nightly"), DEFAULT_ENDPOINTS);
        let base = "https://github.com/minimirror1/acc-releases/releases/download";
        assert_eq!(DEFAULT_ENDPOINTS, [format!("{base}/stable/latest.json")]);
        assert_eq!(CANARY_ENDPOINTS, [format!("{base}/canary/latest.json")]);
        // The detached signature is the sibling asset of the same release.
        assert_eq!(
            manifest_sig_url(CANARY_ENDPOINTS[0]).unwrap(),
            format!("{base}/canary/latest.json.minisig")
        );
    }

    #[test]
    fn endpoint_order_is_cached_then_defaults_then_last_resort() {
        let cached = vec![
            "https://c1.example.com/l.json".to_owned(),
            "https://c2.example.com/l.json".to_owned(),
        ];
        let list = ordered_endpoints(
            &cached,
            &["https://d1.example.com/l.json"],
            &["https://last.example.com/l.json"],
        );
        assert_eq!(
            list,
            [
                "https://c1.example.com/l.json",
                "https://c2.example.com/l.json",
                "https://d1.example.com/l.json",
                "https://last.example.com/l.json",
            ]
        );
    }

    #[test]
    fn endpoint_list_dedupes_after_normalising_and_keeps_the_earliest_slot() {
        let cached = vec![
            "https://a.example.com/l.json".to_owned(),
            "HTTPS://A.EXAMPLE.COM/l.json".to_owned(),
        ];
        let list = ordered_endpoints(
            &cached,
            &[
                "https://b.example.com/l.json",
                "https://a.example.com/l.json",
            ],
            &["https://b.example.com/l.json"],
        );
        assert_eq!(
            list,
            [
                "https://a.example.com/l.json",
                "https://b.example.com/l.json"
            ]
        );
    }

    #[test]
    fn endpoint_list_drops_unsafe_and_malformed_entries_and_allows_loopback() {
        let cached = vec![
            "http://updates.example.com/l.json".to_owned(),
            "garbage".to_owned(),
            "file:///c:/x".to_owned(),
            "https://user:pw@example.com/l.json".to_owned(),
            "http://127.0.0.1:8080/l.json".to_owned(),
        ];
        let list = ordered_endpoints(&cached, &["https://ok.example.com/l.json"], &[]);
        assert_eq!(
            list,
            [
                "http://127.0.0.1:8080/l.json",
                "https://ok.example.com/l.json"
            ]
        );
    }

    #[test]
    fn cached_endpoints_are_capped_but_defaults_survive() {
        let cached: Vec<String> = (0..20)
            .map(|n| format!("https://m{n}.example.com/l.json"))
            .collect();
        let list = ordered_endpoints(&cached, &["https://default.example.com/l.json"], &[]);
        assert_eq!(list.len(), MAX_CACHED_ENDPOINTS + 1);
        assert_eq!(list.last().unwrap(), "https://default.example.com/l.json");
    }

    #[test]
    fn empty_inputs_give_an_empty_list() {
        assert!(ordered_endpoints(&[], &[], &[]).is_empty());
    }

    #[test]
    fn cache_round_trips_and_tolerates_damage() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("data").join(ENDPOINT_CACHE_FILE);
        assert_eq!(EndpointCache::load(&path), EndpointCache::default());

        let cache = EndpointCache {
            endpoints: vec!["https://a.example.com/l.json".into()],
            channel: None,
        };
        cache.save(&path).unwrap();
        assert_eq!(EndpointCache::load(&path), cache);

        for bytes in [&b""[..], b"{", b"[]", b"{\"endpoints\": 5}", &[0xff, 0x00]] {
            fs::write(&path, bytes).unwrap();
            assert_eq!(
                EndpointCache::load(&path),
                EndpointCache::default(),
                "{bytes:?}"
            );
        }
        fs::write(
            &path,
            br#"{"endpoints":["https://a.example.com/l.json"],"future":1}"#,
        )
        .unwrap();
        assert_eq!(EndpointCache::load(&path).endpoints.len(), 1);
    }

    const TODAYS_FILE: &str = r#"{"endpoints":["https://github.com/minimirror1/acc-releases/releases/download/canary/latest.json"]}"#;

    #[test]
    fn a_file_without_channel_reads_and_writes_as_before() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(ENDPOINT_CACHE_FILE);
        fs::write(&path, TODAYS_FILE).unwrap();
        let cache = EndpointCache::load(&path);
        assert_eq!(cache.endpoints, CANARY_ENDPOINTS);
        assert_eq!(cache.channel, None);
        assert_eq!(
            client_channel_of(&cache),
            ("stable", ChannelSource::Default)
        );

        cache.save(&path).unwrap();
        let written: serde_json::Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        assert_eq!(
            written,
            serde_json::from_str::<serde_json::Value>(TODAYS_FILE).unwrap()
        );
    }

    #[test]
    fn the_channel_field_is_read_kept_on_save_and_never_spoils_the_endpoints() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(ENDPOINT_CACHE_FILE);
        fs::write(
            &path,
            br#"{"endpoints":["https://a.example.com/l.json"],"channel":"canary"}"#,
        )
        .unwrap();
        let mut cache = EndpointCache::load(&path);
        assert_eq!(cache.channel.as_deref(), Some("canary"));
        assert!(cache.remember(&["https://b.example.com/l.json".to_owned()]));
        cache.save(&path).unwrap();
        let reloaded = EndpointCache::load(&path);
        assert_eq!(reloaded.endpoints, ["https://b.example.com/l.json"]);
        assert_eq!(reloaded.channel.as_deref(), Some("canary"));

        for channel in [r#""nightly""#, r#""""#, "5", "null", "[\"canary\"]"] {
            fs::write(
                &path,
                format!(r#"{{"endpoints":["https://a.example.com/l.json"],"channel":{channel}}}"#),
            )
            .unwrap();
            let cache = EndpointCache::load(&path);
            assert_eq!(
                cache.endpoints,
                ["https://a.example.com/l.json"],
                "{channel}"
            );
            assert_eq!(
                client_channel_of(&cache),
                ("stable", ChannelSource::Default),
                "{channel}"
            );
        }
    }

    /// `resolve_channel` with no env, so the test never depends on (or mutates) the process env.
    fn client_channel_of(cache: &EndpointCache) -> (&'static str, ChannelSource) {
        let resolved = resolve_channel(None, cache.channel.as_deref());
        (resolved.channel, resolved.source)
    }

    #[test]
    fn channel_resolution_is_env_then_file_then_stable() {
        use ChannelSource::*;
        let r = |env, file| {
            let c = resolve_channel(env, file);
            (c.channel, c.source, c.ignored.len())
        };
        // Default.
        assert_eq!(r(None, None), ("stable", Default, 0));
        // Each source alone, trimmed and ignoring case.
        assert_eq!(r(Some("canary"), None), ("canary", Env, 0));
        assert_eq!(r(Some(" Canary\n"), None), ("canary", Env, 0));
        assert_eq!(r(None, Some("canary")), ("canary", EndpointsFile, 0));
        assert_eq!(r(None, Some("STABLE")), ("stable", EndpointsFile, 0));
        // The env wins over the file, either way round.
        assert_eq!(r(Some("stable"), Some("canary")), ("stable", Env, 0));
        assert_eq!(r(Some("canary"), Some("stable")), ("canary", Env, 0));
        // Invalid or empty values are noted and fall through.
        assert_eq!(
            r(Some("nightly"), Some("canary")),
            ("canary", EndpointsFile, 1)
        );
        assert_eq!(r(Some(""), None), ("stable", Default, 1));
        assert_eq!(r(Some("  "), Some("beta")), ("stable", Default, 2));
        assert_eq!(r(None, Some("canary-2")), ("stable", Default, 1));

        let noted = resolve_channel(Some("nightly"), Some("beta")).ignored;
        assert!(
            noted[0].contains(CHANNEL_ENV) && noted[0].contains("nightly"),
            "{noted:?}"
        );
        assert!(
            noted[1].contains(ENDPOINT_CACHE_FILE) && noted[1].contains("beta"),
            "{noted:?}"
        );
    }

    #[test]
    fn the_resolved_channel_picks_its_compiled_in_endpoints() {
        let canary = resolve_channel(None, Some("canary")).channel;
        assert_eq!(default_endpoints_for(canary), CANARY_ENDPOINTS);
        let default = resolve_channel(None, None).channel;
        assert_eq!(default, DEFAULT_CHANNEL);
        assert_eq!(default_endpoints_for(default), DEFAULT_ENDPOINTS);
    }

    #[test]
    fn channel_status_reports_the_source_and_locks_only_under_a_valid_env() {
        use ChannelSource::*;
        let s = |env, file| {
            let status = resolve_channel(env, file).status();
            (status.channel, status.source, status.env_locked)
        };
        assert_eq!(s(None, None), ("stable", Default, false));
        assert_eq!(s(None, Some("canary")), ("canary", EndpointsFile, false));
        assert_eq!(s(Some("canary"), None), ("canary", Env, true));
        assert_eq!(s(Some("stable"), Some("canary")), ("stable", Env, true));
        // An invalid env does not lock the setting: the file (or the default) decides.
        assert_eq!(
            s(Some("nightly"), Some("canary")),
            ("canary", EndpointsFile, false)
        );
        assert_eq!(s(Some(""), None), ("stable", Default, false));
    }

    #[test]
    fn channel_status_serializes_as_the_settings_card_reads_it() {
        assert_eq!(
            serde_json::to_value(resolve_channel(None, Some("canary")).status()).unwrap(),
            serde_json::json!({"channel": "canary", "source": "endpointsFile", "envLocked": false})
        );
        assert_eq!(
            serde_json::to_value(resolve_channel(Some("stable"), None).status()).unwrap(),
            serde_json::json!({"channel": "stable", "source": "env", "envLocked": true})
        );
        assert_eq!(
            serde_json::to_value(ChannelSource::Default).unwrap(),
            serde_json::json!("default")
        );
    }

    /// The channel and endpoints a client would use from `path`, with no env.
    fn effective(path: &Path) -> (&'static str, ChannelSource, Vec<String>) {
        let cache = EndpointCache::load(path);
        let resolved = resolve_channel(None, cache.channel.as_deref());
        let endpoints = ordered_endpoints(
            &cache.endpoints,
            default_endpoints_for(resolved.channel),
            &[],
        );
        (resolved.channel, resolved.source, endpoints)
    }

    #[test]
    fn setting_the_channel_writes_it_with_that_channels_endpoints() {
        let dir = tempfile::tempdir().unwrap();
        // Missing file (and missing directory).
        let path = dir.path().join("data").join(ENDPOINT_CACHE_FILE);
        let written = set_client_channel(&path, "canary").unwrap();
        assert_eq!(written.channel.as_deref(), Some("canary"));
        assert_eq!(written.endpoints, CANARY_ENDPOINTS);
        assert_eq!(EndpointCache::load(&path), written);
        assert_eq!(
            effective(&path),
            (
                "canary",
                ChannelSource::EndpointsFile,
                eps(CANARY_ENDPOINTS)
            )
        );

        // Back to stable: the remembered canary endpoints go too, or they would answer first.
        set_client_channel(&path, " Stable ").unwrap();
        assert_eq!(
            effective(&path),
            (
                "stable",
                ChannelSource::EndpointsFile,
                eps(DEFAULT_ENDPOINTS)
            )
        );
    }

    #[test]
    fn setting_the_channel_replaces_a_file_without_channel_or_a_corrupt_one() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(ENDPOINT_CACHE_FILE);

        // Today's file: remembered (here: stable) endpoints, no channel.
        fs::write(
            &path,
            br#"{"endpoints":["https://github.com/minimirror1/acc-releases/releases/download/stable/latest.json","https://mirror.example.com/l.json"]}"#,
        )
        .unwrap();
        set_client_channel(&path, "canary").unwrap();
        assert_eq!(
            effective(&path),
            (
                "canary",
                ChannelSource::EndpointsFile,
                eps(CANARY_ENDPOINTS)
            )
        );

        // Corrupt files read as empty, so there is nothing to keep: written fresh.
        for bytes in [&b"{"[..], b"[]", &[0xff, 0x00]] {
            fs::write(&path, bytes).unwrap();
            set_client_channel(&path, "canary").unwrap();
            assert_eq!(
                effective(&path),
                (
                    "canary",
                    ChannelSource::EndpointsFile,
                    eps(CANARY_ENDPOINTS)
                ),
                "{bytes:?}"
            );
        }
    }

    #[test]
    fn an_unknown_channel_is_refused_and_leaves_the_file_alone() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(ENDPOINT_CACHE_FILE);
        fs::write(&path, TODAYS_FILE).unwrap();
        for bad in ["nightly", "", "  ", "canary-2"] {
            let err = set_client_channel(&path, bad).unwrap_err();
            assert!(matches!(err, SetChannelError::Unknown(_)), "{bad:?}: {err}");
        }
        assert_eq!(fs::read_to_string(&path).unwrap(), TODAYS_FILE);
        assert!(!dir.path().join("missing.json").exists());
        assert!(set_client_channel(&dir.path().join("missing.json"), "beta").is_err());
        assert!(!dir.path().join("missing.json").exists());
    }

    #[test]
    fn a_set_channel_survives_remembering_a_manifests_endpoints() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(ENDPOINT_CACHE_FILE);
        set_client_channel(&path, "canary").unwrap();

        // What the app / launcher do after a verified canary manifest with new mirrors.
        let mirrors = vec![
            "https://mirror.example.com/canary/latest.json".to_owned(),
            CANARY_ENDPOINTS[0].to_owned(),
        ];
        let mut cache = EndpointCache::load(&path);
        assert!(cache.remember(&mirrors));
        cache.save(&path).unwrap();

        let (channel, source, endpoints) = effective(&path);
        assert_eq!((channel, source), ("canary", ChannelSource::EndpointsFile));
        assert_eq!(endpoints, mirrors);
    }

    #[test]
    fn remember_replaces_only_on_a_real_change() {
        let mut cache = EndpointCache::default();
        let a = vec!["https://a.example.com/l.json".to_owned()];
        let b = vec!["https://b.example.com/l.json".to_owned()];

        assert!(!cache.remember(&[]));
        assert!(cache.endpoints.is_empty());
        assert!(cache.remember(&a));
        assert!(!cache.remember(&a));
        assert!(
            !cache.remember(&[]),
            "an empty list is no opinion, not a wipe"
        );
        assert_eq!(cache.endpoints, a);
        assert!(cache.remember(&b));
        assert_eq!(cache.endpoints, b);
    }

    #[test]
    fn signature_url_sits_next_to_the_manifest_and_keeps_the_query() {
        assert_eq!(
            manifest_sig_url("https://h.example.com/acc/stable/latest.json").unwrap(),
            "https://h.example.com/acc/stable/latest.json.minisig"
        );
        assert_eq!(
            manifest_sig_url("https://h.example.com/latest.json?channel=stable").unwrap(),
            "https://h.example.com/latest.json.minisig?channel=stable"
        );
        assert!(manifest_sig_url("nonsense").is_err());
    }

    // --- fetch_first_ok against a scripted fetcher ------------------------------------------

    #[derive(Default)]
    struct Script {
        responses: HashMap<String, Result<Vec<u8>, FetchError>>,
        calls: RefCell<Vec<String>>,
    }

    impl Script {
        fn serve(&mut self, endpoint: &str, body: &[u8], minisig: &str) {
            self.responses
                .insert(endpoint.to_owned(), Ok(body.to_vec()));
            self.responses.insert(
                manifest_sig_url(endpoint).unwrap(),
                Ok(minisig.as_bytes().to_vec()),
            );
        }

        fn fail(&mut self, url: &str, stage: Stage, status: Option<u16>) {
            self.responses.insert(
                url.to_owned(),
                Err(FetchError {
                    stage,
                    status,
                    detail: format!("scripted {stage}"),
                }),
            );
        }

        fn calls(&self) -> Vec<String> {
            self.calls.borrow().clone()
        }
    }

    impl Fetcher for Script {
        fn fetch(&self, url: &str) -> Result<Vec<u8>, FetchError> {
            self.calls.borrow_mut().push(url.to_owned());
            self.responses.get(url).cloned().unwrap_or_else(|| {
                Err(FetchError {
                    stage: Stage::Tcp,
                    status: None,
                    detail: "unscripted".into(),
                })
            })
        }
    }

    fn signed_manifest(key: &TestKey, version: &str, pub_date: &str) -> (Vec<u8>, String) {
        let mut value = manifest_json(version, None);
        value["pub_date"] = serde_json::json!(pub_date);
        let body = value.to_string().into_bytes();
        let sig = key.sign(&body, "t");
        (body, sig)
    }

    fn keys(key: &TestKey) -> TrustedKeys {
        TrustedKeys::parse(&[key.pubkey_tauri()]).unwrap()
    }

    fn eps(list: &[&str]) -> Vec<String> {
        list.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn first_good_endpoint_wins_and_later_ones_are_never_contacted() {
        let key = TestKey::generate();
        let mut script = Script::default();
        let (body, sig) = signed_manifest(&key, "1.1.20", "2026-11-20T02:00:00Z");
        script.serve("https://a.example.com/latest.json", &body, &sig);
        script.serve("https://b.example.com/latest.json", &body, &sig);

        let got = fetch_first_ok(
            &script,
            &eps(&[
                "https://a.example.com/latest.json",
                "https://b.example.com/latest.json",
            ]),
            &keys(&key),
            None,
        )
        .unwrap();

        assert_eq!(got.endpoint, "https://a.example.com/latest.json");
        assert_eq!(got.signed.manifest.version.to_string(), "1.1.20");
        assert!(got.failed_before.is_empty());
        assert_eq!(
            script.calls(),
            [
                "https://a.example.com/latest.json",
                "https://a.example.com/latest.json.minisig"
            ]
        );
    }

    #[test]
    fn falls_through_in_order_and_attributes_every_failure_to_a_stage() {
        let key = TestKey::generate();
        let stranger = TestKey::generate();
        let mut script = Script::default();
        let (good_body, good_sig) = signed_manifest(&key, "1.1.20", "2026-11-20T02:00:00Z");

        let dns = "https://dns.example.com/latest.json";
        let tcp = "https://tcp.example.com/latest.json";
        let tls = "https://tls.example.com/latest.json";
        let not_found = "https://404.example.com/latest.json";
        let server_error = "https://500.example.com/latest.json";
        let no_sig = "https://nosig.example.com/latest.json";
        let wrong_key = "https://wrongkey.example.com/latest.json";
        let tampered = "https://tampered.example.com/latest.json";
        let garbage = "https://garbage.example.com/latest.json";
        let stale = "https://stale.example.com/latest.json";
        let oversize = "https://big.example.com/latest.json";
        let good = "https://good.example.com/latest.json";

        script.fail(dns, Stage::Dns, None);
        script.fail(tcp, Stage::Tcp, None);
        script.fail(tls, Stage::Tls, None);
        script.fail(not_found, Stage::Http, Some(404));
        script.fail(server_error, Stage::Http, Some(500));
        script
            .responses
            .insert(no_sig.into(), Ok(good_body.clone()));
        script.fail(&manifest_sig_url(no_sig).unwrap(), Stage::Http, Some(404));
        let (b, s) = signed_manifest(&stranger, "1.1.20", "2026-11-20T02:00:00Z");
        script.serve(wrong_key, &b, &s);
        let mut altered = good_body.clone();
        altered.push(b' ');
        script.serve(tampered, &altered, &good_sig);
        let junk = b"<html>captive portal</html>";
        script.serve(garbage, junk, &key.sign(junk, "t"));
        let (b, s) = signed_manifest(&key, "1.1.19", "2026-01-01T00:00:00Z");
        script.serve(stale, &b, &s);
        let huge = vec![b' '; MAX_MANIFEST_BYTES + 1];
        script.serve(oversize, &huge, &key.sign(&huge, "t"));
        script.serve(good, &good_body, &good_sig);

        let endpoints = eps(&[
            dns,
            tcp,
            tls,
            not_found,
            server_error,
            no_sig,
            wrong_key,
            tampered,
            garbage,
            stale,
            oversize,
            good,
            dns,
        ]);
        let last_accepted = Some("2026-11-01T00:00:00Z".parse().unwrap());
        let got = fetch_first_ok(&script, &endpoints, &keys(&key), last_accepted).unwrap();

        assert_eq!(got.endpoint, good);
        let seen: Vec<(&str, Stage)> = got
            .failed_before
            .iter()
            .map(|a| (a.endpoint.as_str(), a.stage))
            .collect();
        assert_eq!(
            seen,
            [
                (dns, Stage::Dns),
                (tcp, Stage::Tcp),
                (tls, Stage::Tls),
                (not_found, Stage::Http),
                (server_error, Stage::Http),
                (no_sig, Stage::Signature),
                (wrong_key, Stage::Signature),
                (tampered, Stage::Signature),
                (garbage, Stage::Manifest),
                (stale, Stage::Manifest),
                (oversize, Stage::Manifest),
            ]
        );
        assert!(got.failed_before.iter().any(|a| a.detail.contains("stale")));
        // The trailing endpoint after the winner was never touched.
        assert_eq!(
            script.calls().iter().filter(|c| c.as_str() == dns).count(),
            1
        );
    }

    #[test]
    fn all_failing_reports_every_attempt_and_no_endpoints_reports_none() {
        let key = TestKey::generate();
        let mut script = Script::default();
        script.fail("https://a.example.com/latest.json", Stage::Tcp, None);
        script.fail("https://b.example.com/latest.json", Stage::Http, Some(503));

        let err = fetch_first_ok(
            &script,
            &eps(&[
                "https://a.example.com/latest.json",
                "https://b.example.com/latest.json",
            ]),
            &keys(&key),
            None,
        )
        .unwrap_err();
        let stages: Vec<_> = err.attempts.iter().map(|a| a.stage).collect();
        assert_eq!(stages, [Stage::Tcp, Stage::Http]);
        assert_eq!(err.to_string(), "all 2 update endpoint(s) failed");

        let none = fetch_first_ok(&script, &[], &keys(&key), None).unwrap_err();
        assert!(none.attempts.is_empty());
    }

    #[test]
    fn a_stale_mirror_does_not_hide_a_fresh_one() {
        let key = TestKey::generate();
        let mut script = Script::default();
        let (old_body, old_sig) = signed_manifest(&key, "1.1.19", "2026-10-01T00:00:00Z");
        let (new_body, new_sig) = signed_manifest(&key, "1.1.20", "2026-11-20T02:00:00Z");
        script.serve(
            "https://lagging.example.com/latest.json",
            &old_body,
            &old_sig,
        );
        script.serve("https://fresh.example.com/latest.json", &new_body, &new_sig);

        let got = fetch_first_ok(
            &script,
            &eps(&[
                "https://lagging.example.com/latest.json",
                "https://fresh.example.com/latest.json",
            ]),
            &keys(&key),
            Some("2026-11-01T00:00:00Z".parse().unwrap()),
        )
        .unwrap();
        assert_eq!(got.endpoint, "https://fresh.example.com/latest.json");
        assert_eq!(got.failed_before.len(), 1);
        assert_eq!(got.failed_before[0].stage, Stage::Manifest);
    }

    // --- fetch_first_ok_observed: progress steps and stopping ------------------------------

    /// The steps as `(kind, index)`, plus the failed stage for `Failed`.
    fn describe(step: FetchStep<'_>) -> String {
        match step {
            FetchStep::Contacting { index, .. } => format!("contacting {index}"),
            FetchStep::Verifying { index, .. } => format!("verifying {index}"),
            FetchStep::Failed { index, attempt } => format!("failed {index} {}", attempt.stage),
            FetchStep::Done { index, .. } => format!("done {index}"),
        }
    }

    #[test]
    fn observed_walk_reports_each_attempt_its_failure_the_fallback_and_the_verified_end() {
        let key = TestKey::generate();
        let mut script = Script::default();
        let (body, sig) = signed_manifest(&key, "1.1.20", "2026-11-20T02:00:00Z");
        script.fail("https://a.example.com/latest.json", Stage::Dns, None);
        script.serve("https://b.example.com/latest.json", &body, &sig);
        let mut steps = Vec::new();

        let got = fetch_first_ok_observed(
            &script,
            &eps(&[
                "https://a.example.com/latest.json",
                "https://b.example.com/latest.json",
            ]),
            &keys(&key),
            None,
            &mut |step| {
                steps.push(describe(step));
                ControlFlow::Continue(())
            },
        )
        .unwrap()
        .unwrap();

        assert_eq!(got.endpoint, "https://b.example.com/latest.json");
        assert_eq!(got.failed_before.len(), 1);
        assert_eq!(
            steps,
            [
                "contacting 0",
                "failed 0 dns",
                "contacting 1",
                "verifying 1",
                "done 1"
            ]
        );
    }

    #[test]
    fn observed_walk_reports_the_last_failure_when_every_endpoint_fails() {
        let key = TestKey::generate();
        let mut script = Script::default();
        script.fail("https://a.example.com/latest.json", Stage::Http, Some(503));
        let mut steps = Vec::new();

        let failure = fetch_first_ok_observed(
            &script,
            &eps(&["https://a.example.com/latest.json"]),
            &keys(&key),
            None,
            &mut |step| {
                steps.push(describe(step));
                ControlFlow::Continue(())
            },
        )
        .unwrap()
        .unwrap_err();

        assert_eq!(failure.attempts.len(), 1);
        assert_eq!(steps, ["contacting 0", "failed 0 http"]);
    }

    #[test]
    fn stopping_at_a_fallback_never_contacts_the_next_endpoint() {
        let key = TestKey::generate();
        let mut script = Script::default();
        let (body, sig) = signed_manifest(&key, "1.1.20", "2026-11-20T02:00:00Z");
        script.fail("https://a.example.com/latest.json", Stage::Tcp, None);
        script.serve("https://b.example.com/latest.json", &body, &sig);

        let stopped = fetch_first_ok_observed(
            &script,
            &eps(&[
                "https://a.example.com/latest.json",
                "https://b.example.com/latest.json",
            ]),
            &keys(&key),
            None,
            &mut |step| match step {
                FetchStep::Contacting { index: 1, .. } => ControlFlow::Break(()),
                _ => ControlFlow::Continue(()),
            },
        );

        assert!(stopped.is_none());
        assert_eq!(script.calls(), ["https://a.example.com/latest.json"]);
    }

    #[test]
    fn stopping_while_verifying_skips_the_signature_request() {
        let key = TestKey::generate();
        let mut script = Script::default();
        let (body, sig) = signed_manifest(&key, "1.1.20", "2026-11-20T02:00:00Z");
        script.serve("https://a.example.com/latest.json", &body, &sig);

        let stopped = fetch_first_ok_observed(
            &script,
            &eps(&["https://a.example.com/latest.json"]),
            &keys(&key),
            None,
            &mut |step| match step {
                FetchStep::Verifying { .. } => ControlFlow::Break(()),
                _ => ControlFlow::Continue(()),
            },
        );

        assert!(stopped.is_none());
        assert_eq!(script.calls(), ["https://a.example.com/latest.json"]);
    }
}
