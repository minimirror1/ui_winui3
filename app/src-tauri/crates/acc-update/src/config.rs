//! Is the updater configured, and with what?
//!
//! The app reads `plugins.updater` from `tauri.conf.json` (whose `pubkey` is the primary key; an
//! empty one switches the updater off) and combines it with the compiled-in endpoint list, the
//! remembered endpoints and the compiled-in keys. [`evaluate`] turns all that into either a usable
//! [`Configured`] or the reason the updater must stay off. Off is a status the UI shows
//! (`notConfigured`), never an error and never a panic: a build without a key simply does not
//! update.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use url::{Host, Url};

use crate::endpoints::ordered_endpoints;
use crate::signature::{KeyId, TrustedKeys};

/// The operational key CI signs with (Tauri `.key.pub` encoding). `tauri.conf.json`
/// `plugins.updater.pubkey` holds the same string (`release-config.test.ts`).
pub const PRIMARY_PUBKEY: &str = include_str!("../keys/primary.key.pub");

/// The offline break-glass key: never in CI, used only if the primary key is lost or compromised
/// (`docs/remote-update.md`).
pub const BREAK_GLASS_PUBKEY: &str = include_str!("../keys/breakglass.key.pub");

/// Keys trusted next to the configured `pubkey`. Keeping the primary here too means a later
/// `tauri.conf.json` carrying a rotated key still accepts manifests signed with this one.
pub const COMPILED_PUBKEYS: &[&str] = &[PRIMARY_PUBKEY, BREAK_GLASS_PUBKEY];

/// The `plugins.updater` values this crate cares about, with everything optional tolerated.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct PluginSettings {
    pub pubkey: String,
    pub endpoints: Vec<String>,
}

/// Reads `plugins.updater` (as found in the Tauri config's `plugins` map). Missing or mistyped
/// fields come out empty, which [`evaluate`] then reports as not configured.
pub fn plugin_settings(updater: Option<&Value>) -> PluginSettings {
    let Some(updater) = updater else {
        return PluginSettings::default();
    };
    PluginSettings {
        pubkey: updater
            .get("pubkey")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .trim()
            .to_owned(),
        endpoints: updater
            .get("endpoints")
            .and_then(Value::as_array)
            .map(|list| {
                list.iter()
                    .filter_map(Value::as_str)
                    .map(str::to_owned)
                    .collect()
            })
            .unwrap_or_default(),
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum NotConfiguredReason {
    /// `pubkey` is empty: the updater is switched off for this build.
    EmptyPubkey,
    /// `pubkey` (or a compiled-in key) is not a minisign public key.
    InvalidPubkey,
    /// No endpoint is left after dropping invalid URLs and reserved placeholder hosts.
    NoEndpoints,
}

/// A usable updater configuration.
#[derive(Debug, Clone)]
pub struct Configured {
    /// The configured key first, then the compiled-in ones it does not duplicate.
    pub keys: TrustedKeys,
    /// Where to look for `latest.json`, in order.
    pub endpoints: Vec<String>,
    /// `(id, original encoding)` per key, so the plugin can be told the key that signed a manifest.
    encoded: Vec<(KeyId, String)>,
}

impl Configured {
    /// The `pubkey` value (as `tauri-plugin-updater` wants it) for the key `id`.
    pub fn pubkey_for(&self, id: KeyId) -> Option<&str> {
        self.encoded
            .iter()
            .find(|(key_id, _)| *key_id == id)
            .map(|(_, encoded)| encoded.as_str())
    }
}

/// Whether the updater can run, and with which keys and endpoints.
///
/// * the configured key must be present and valid (`EmptyPubkey` / `InvalidPubkey`): it is the
///   switch, so compiled-in keys alone never turn the updater on; `compiled` keys are added (once
///   per key id) and must be valid too;
/// * the endpoint list is [`ordered_endpoints`] over `cached`, then `defaults`, then the config's
///   own list, minus reserved placeholder hosts (the `.invalid` TLD): without one, `NoEndpoints`.
pub fn evaluate(
    settings: &PluginSettings,
    cached: &[String],
    defaults: &[&str],
    compiled: &[&str],
) -> Result<Configured, NotConfiguredReason> {
    if settings.pubkey.is_empty() {
        return Err(NotConfiguredReason::EmptyPubkey);
    }

    let mut encoded: Vec<(KeyId, String)> = Vec::new();
    for raw in std::iter::once(settings.pubkey.as_str()).chain(compiled.iter().copied()) {
        let single = TrustedKeys::parse(&[raw]).map_err(|_| NotConfiguredReason::InvalidPubkey)?;
        let id = single
            .key_ids()
            .next()
            .ok_or(NotConfiguredReason::InvalidPubkey)?;
        if !encoded.iter().any(|(known, _)| *known == id) {
            encoded.push((id, raw.trim().to_owned()));
        }
    }
    let all: Vec<&str> = encoded.iter().map(|(_, raw)| raw.as_str()).collect();
    let keys = TrustedKeys::parse(&all).map_err(|_| NotConfiguredReason::InvalidPubkey)?;

    let config_endpoints: Vec<&str> = settings.endpoints.iter().map(String::as_str).collect();
    let defaults_then_config: Vec<&str> = defaults
        .iter()
        .copied()
        .chain(config_endpoints.iter().copied())
        .collect();
    let endpoints: Vec<String> = ordered_endpoints(cached, &defaults_then_config, &[])
        .into_iter()
        .filter(|endpoint| !is_placeholder_host(endpoint))
        .collect();
    if endpoints.is_empty() {
        return Err(NotConfiguredReason::NoEndpoints);
    }

    Ok(Configured {
        keys,
        endpoints,
        encoded,
    })
}

/// `.invalid` is reserved (RFC 2606) for names that must never resolve: this repository's
/// placeholder endpoints use it.
fn is_placeholder_host(endpoint: &str) -> bool {
    match Url::parse(endpoint).ok().as_ref().and_then(Url::host) {
        Some(Host::Domain(domain)) => {
            let domain = domain.trim_end_matches('.').to_ascii_lowercase();
            domain == "invalid" || domain.ends_with(".invalid")
        }
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testkit::TestKey;
    use serde_json::json;

    const DEFAULTS: &[&str] = &["https://updates.example.com/acc/stable/latest.json"];

    fn settings(pubkey: &str, endpoints: &[&str]) -> PluginSettings {
        PluginSettings {
            pubkey: pubkey.into(),
            endpoints: endpoints.iter().map(|e| e.to_string()).collect(),
        }
    }

    #[test]
    fn plugin_settings_are_read_from_the_config_json() {
        let value = json!({
            "pubkey": "  dW50cnVzdGVk  ",
            "endpoints": ["https://a.example.com/latest.json", 3, "https://b.example.com/latest.json"],
            "windows": {"installMode": "passive"}
        });
        let s = plugin_settings(Some(&value));
        assert_eq!(s.pubkey, "dW50cnVzdGVk");
        assert_eq!(
            s.endpoints,
            [
                "https://a.example.com/latest.json",
                "https://b.example.com/latest.json"
            ]
        );
    }

    #[test]
    fn missing_or_mistyped_plugin_config_reads_as_empty() {
        assert_eq!(plugin_settings(None), PluginSettings::default());
        assert_eq!(
            plugin_settings(Some(&json!(null))),
            PluginSettings::default()
        );
        assert_eq!(
            plugin_settings(Some(&json!({"pubkey": 5, "endpoints": "x"}))),
            PluginSettings::default()
        );
    }

    #[test]
    fn an_empty_pubkey_is_not_configured_even_with_compiled_keys() {
        let empty = settings("", &["https://releases.invalid/acc/latest.json"]);
        assert_eq!(
            evaluate(&empty, &[], DEFAULTS, &[]).unwrap_err(),
            NotConfiguredReason::EmptyPubkey
        );
        assert_eq!(
            evaluate(&empty, &[], DEFAULTS, COMPILED_PUBKEYS).unwrap_err(),
            NotConfiguredReason::EmptyPubkey
        );
    }

    /// `app/src-tauri/tauri.conf.json`, as shipped.
    fn shipped_plugin_settings() -> PluginSettings {
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../tauri.conf.json");
        let conf: Value = serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
        plugin_settings(conf.pointer("/plugins/updater"))
    }

    #[test]
    fn the_shipped_config_is_configured_with_the_primary_and_break_glass_keys() {
        let configured = evaluate(
            &shipped_plugin_settings(),
            &[],
            crate::endpoints::DEFAULT_ENDPOINTS,
            COMPILED_PUBKEYS,
        )
        .unwrap();
        let ids: Vec<String> = configured.keys.key_ids().map(|id| id.to_string()).collect();
        // The configured pubkey is the compiled primary, so it is not counted twice.
        assert_eq!(ids, ["6B48037F278A2CEF", "65B137035F34AF13"]);
        assert_eq!(configured.endpoints, crate::endpoints::DEFAULT_ENDPOINTS);
    }

    #[test]
    fn the_compiled_keys_are_the_committed_public_key_files() {
        assert_eq!(shipped_plugin_settings().pubkey, PRIMARY_PUBKEY.trim());
        let id = |raw: &str| {
            let keys = TrustedKeys::parse(&[raw]).unwrap();
            keys.key_ids().map(|id| id.to_string()).collect::<Vec<_>>()
        };
        assert_eq!(id(PRIMARY_PUBKEY), ["6B48037F278A2CEF"]);
        assert_eq!(id(BREAK_GLASS_PUBKEY), ["65B137035F34AF13"]);
    }

    #[test]
    fn a_pubkey_that_is_not_a_minisign_key_is_invalid_not_a_panic() {
        for bad in ["REPLACE_ME", "not base64 !!", "dW50cnVzdGVk", "RWQ"] {
            assert_eq!(
                evaluate(&settings(bad, &[]), &[], DEFAULTS, &[]).unwrap_err(),
                NotConfiguredReason::InvalidPubkey,
                "{bad:?}"
            );
        }
    }

    #[test]
    fn a_valid_key_and_endpoint_is_configured_with_the_endpoints_in_order() {
        let key = TestKey::generate();
        let configured = evaluate(
            &settings(
                &key.pubkey_tauri(),
                &["https://mirror.example.com/latest.json"],
            ),
            &["https://cached.example.com/latest.json".to_owned()],
            DEFAULTS,
            &[],
        )
        .unwrap();
        assert_eq!(
            configured.endpoints,
            [
                "https://cached.example.com/latest.json",
                "https://updates.example.com/acc/stable/latest.json",
                "https://mirror.example.com/latest.json",
            ]
        );
        assert_eq!(configured.keys.key_ids().count(), 1);
    }

    #[test]
    fn config_endpoints_equal_to_the_defaults_are_not_duplicated() {
        let key = TestKey::generate();
        let configured = evaluate(
            &settings(
                &key.pubkey_tauri(),
                &["https://updates.example.com/acc/stable/latest.json"],
            ),
            &[],
            DEFAULTS,
            &[],
        )
        .unwrap();
        assert_eq!(configured.endpoints, DEFAULTS);
    }

    #[test]
    fn only_placeholder_endpoints_means_not_configured_even_with_a_key() {
        let key = TestKey::generate();
        let s = settings(
            &key.pubkey_tauri(),
            &[
                "https://releases.invalid/acc/latest.json",
                "https://x.INVALID./latest.json",
            ],
        );
        assert_eq!(
            evaluate(&s, &[], &[], &[]).unwrap_err(),
            NotConfiguredReason::NoEndpoints
        );
        // ...but a real default next to them is enough.
        assert!(evaluate(&s, &[], DEFAULTS, &[]).is_ok());
    }

    #[test]
    fn invalid_urls_and_plain_http_to_the_internet_are_dropped() {
        let key = TestKey::generate();
        let s = settings(
            &key.pubkey_tauri(),
            &[
                "not a url",
                "http://updates.example.com/latest.json",
                "ftp://x/y",
            ],
        );
        assert_eq!(
            evaluate(&s, &[], &[], &[]).unwrap_err(),
            NotConfiguredReason::NoEndpoints
        );
    }

    #[test]
    fn break_glass_keys_join_the_trust_set_and_each_is_findable_by_id() {
        let primary = TestKey::generate();
        let glass = TestKey::generate();
        let glass_pub = glass.pubkey_tauri();
        let configured = evaluate(
            &settings(&primary.pubkey_tauri(), &[]),
            &[],
            DEFAULTS,
            &[glass_pub.as_str()],
        )
        .unwrap();
        let ids: Vec<KeyId> = configured.keys.key_ids().collect();
        assert_eq!(ids.len(), 2);
        assert_eq!(
            configured.pubkey_for(ids[0]),
            Some(primary.pubkey_tauri().as_str())
        );
        assert_eq!(configured.pubkey_for(ids[1]), Some(glass_pub.as_str()));
    }

    #[test]
    fn a_malformed_break_glass_key_turns_the_updater_off_rather_than_being_ignored() {
        let primary = TestKey::generate();
        assert_eq!(
            evaluate(
                &settings(&primary.pubkey_tauri(), &[]),
                &[],
                DEFAULTS,
                &["oops"]
            )
            .unwrap_err(),
            NotConfiguredReason::InvalidPubkey
        );
    }

    #[test]
    fn a_compiled_key_equal_to_the_configured_one_is_trusted_once() {
        let key = TestKey::generate();
        let other = TestKey::generate();
        let configured = evaluate(
            &settings(&key.pubkey_tauri(), &[]),
            &[],
            DEFAULTS,
            &[&key.pubkey_file(), &other.pubkey_tauri()],
        )
        .unwrap();
        let ids: Vec<KeyId> = configured.keys.key_ids().collect();
        assert_eq!(ids.len(), 2);
        // The configured encoding is the one handed to the plugin.
        assert_eq!(
            configured.pubkey_for(ids[0]),
            Some(key.pubkey_tauri().as_str())
        );
    }

    #[test]
    fn the_compiled_default_endpoints_are_not_placeholder_hosts() {
        let lists = [
            crate::endpoints::DEFAULT_ENDPOINTS,
            crate::endpoints::CANARY_ENDPOINTS,
        ];
        for endpoint in lists.concat() {
            assert!(!is_placeholder_host(endpoint), "{endpoint}");
        }
    }

    #[test]
    fn reasons_serialize_as_camel_case_strings() {
        assert_eq!(
            serde_json::to_string(&[
                NotConfiguredReason::EmptyPubkey,
                NotConfiguredReason::InvalidPubkey,
                NotConfiguredReason::NoEndpoints
            ])
            .unwrap(),
            r#"["emptyPubkey","invalidPubkey","noEndpoints"]"#
        );
    }
}
