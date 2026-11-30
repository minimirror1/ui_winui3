//! The slice of `ISettingsService` the backend clients read.
//!
//! The WinUI services take the whole `ISettingsService` and re-read it on every call, because the
//! settings page mutates it live. Phase 7 only needs the eight backend fields, so the port takes
//! a snapshot struct instead; Phase 8 owns settings persistence and will decide how a live view
//! reaches these clients.

use std::collections::BTreeMap;
use std::fmt;

/// `BackendSyncIntervalSeconds`'s floor — `Math.Max(1, ...)` in `BackendDashboardSyncService`.
pub const MIN_SYNC_INTERVAL_SECONDS: u32 = 1;

/// Backend connection and mapping settings.
///
/// `device_object_mappings` is a `BTreeMap` where C# has a `Dictionary<int, string>`: the
/// comparison messages and the SSE subscription list both iterate it, and C# orders the first by
/// key, so ordering by key everywhere removes a source of non-determinism.
#[derive(Clone, PartialEq, Eq)]
pub struct BackendConfig {
    /// `IsBackendSyncEnabled`.
    pub is_backend_sync_enabled: bool,
    /// `BackendBaseUrl`, e.g. `"https://server.test/api"`.
    pub base_url: String,
    /// `BackendBearerToken` — sent as `Authorization: Bearer …` when not blank.
    pub bearer_token: String,
    /// `BackendApiKey` — sent as `X-API-Key` when not blank.
    pub api_key: String,
    /// `BackendDeviceObjectMappings`: local device id → backend object id.
    pub device_object_mappings: BTreeMap<i32, String>,
    /// `BackendSyncIntervalSeconds`.
    pub sync_interval_seconds: u32,
}

/// Never prints the secrets — only whether each is set.
impl fmt::Debug for BackendConfig {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let redact = |value: &str| if value.is_empty() { "" } else { "<redacted>" };
        f.debug_struct("BackendConfig")
            .field("is_backend_sync_enabled", &self.is_backend_sync_enabled)
            .field("base_url", &self.base_url)
            .field("bearer_token", &redact(&self.bearer_token))
            .field("api_key", &redact(&self.api_key))
            .field("device_object_mappings", &self.device_object_mappings)
            .field("sync_interval_seconds", &self.sync_interval_seconds)
            .finish()
    }
}

impl BackendConfig {
    /// `Math.Max(1, BackendSyncIntervalSeconds)`.
    pub fn effective_sync_interval_seconds(&self) -> u32 {
        self.sync_interval_seconds.max(MIN_SYNC_INTERVAL_SECONDS)
    }
}

impl Default for BackendConfig {
    /// The `SettingsService` field initialisers for these fields. `base_url` stays empty on
    /// purpose: the shipped default (`https://robot-monitor-api.innergm.com`) belongs to the
    /// Phase 8 settings model, not to a transport-level config.
    fn default() -> Self {
        Self {
            is_backend_sync_enabled: true,
            base_url: String::new(),
            bearer_token: String::new(),
            api_key: String::new(),
            device_object_mappings: BTreeMap::new(),
            sync_interval_seconds: 5,
        }
    }
}

/// Unsaved draft values to try in place of the saved ones — the connection test's overrides.
/// `None` keeps the saved value; `Some("")` is used as-is (an empty URL fails `Config`, an empty
/// key skips `Auth` with `NoApiKey`). `api_key` lets the setup wizard check a pasted key *before*
/// it overwrites the stored one.
#[derive(Clone, Default, PartialEq, Eq)]
pub struct ConfigOverrides {
    pub base_url: Option<String>,
    pub bearer_token: Option<String>,
    pub api_key: Option<String>,
}

/// Never prints the secrets — only whether each was provided.
impl fmt::Debug for ConfigOverrides {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("ConfigOverrides")
            .field("base_url", &self.base_url)
            .field("bearer_token", &self.bearer_token.as_ref().map(|_| "<redacted>"))
            .field("api_key", &self.api_key.as_ref().map(|_| "<redacted>"))
            .finish()
    }
}

impl BackendConfig {
    /// `self` with every provided override applied. The key is trimmed the same way the API-key
    /// prompt trims a pasted key before saving it.
    pub fn with_overrides(mut self, overrides: ConfigOverrides) -> Self {
        if let Some(base_url) = overrides.base_url {
            self.base_url = base_url;
        }
        if let Some(bearer_token) = overrides.bearer_token {
            self.bearer_token = bearer_token;
        }
        if let Some(api_key) = overrides.api_key {
            self.api_key = api_key.trim().to_owned();
        }
        self
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn saved() -> BackendConfig {
        BackendConfig {
            base_url: "https://saved.example".to_owned(),
            bearer_token: "saved-bearer".to_owned(),
            api_key: "saved-key".to_owned(),
            ..BackendConfig::default()
        }
    }

    #[test]
    fn no_overrides_keep_every_saved_value() {
        assert_eq!(saved().with_overrides(ConfigOverrides::default()), saved());
    }

    #[test]
    fn an_api_key_override_replaces_only_the_key_and_is_trimmed() {
        let config = saved().with_overrides(ConfigOverrides {
            api_key: Some("  draft-key\n".to_owned()),
            ..ConfigOverrides::default()
        });

        assert_eq!(config.api_key, "draft-key");
        assert_eq!(config.base_url, "https://saved.example");
        assert_eq!(config.bearer_token, "saved-bearer");
    }

    #[test]
    fn empty_overrides_are_used_as_is() {
        let config = saved().with_overrides(ConfigOverrides {
            base_url: Some(String::new()),
            bearer_token: Some(String::new()),
            api_key: Some("   ".to_owned()),
        });

        assert_eq!(config.base_url, "");
        assert_eq!(config.bearer_token, "");
        assert_eq!(config.api_key, "");
    }

    #[test]
    fn backend_config_debug_never_contains_the_secrets() {
        let config = BackendConfig {
            bearer_token: "TEST-KEY-DO-NOT-LOG-bearer".to_owned(),
            api_key: "TEST-KEY-DO-NOT-LOG".to_owned(),
            ..saved()
        };

        let printed = format!("{config:?} {config:#?}");
        assert!(!printed.contains("TEST-KEY-DO-NOT-LOG"));
        assert!(printed.contains("<redacted>"));
        assert!(printed.contains("https://saved.example"));
    }

    #[test]
    fn debug_output_never_contains_the_secrets() {
        let overrides = ConfigOverrides {
            base_url: Some("https://draft.example".to_owned()),
            bearer_token: Some("bearer-secret-value".to_owned()),
            api_key: Some("key-secret-value".to_owned()),
        };

        let printed = format!("{overrides:?}");
        assert!(printed.contains("https://draft.example"));
        assert!(!printed.contains("bearer-secret-value"));
        assert!(!printed.contains("key-secret-value"));
        assert!(printed.contains("<redacted>"));
    }
}
