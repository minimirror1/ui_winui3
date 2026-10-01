//! The slice of `ISettingsService` the backend clients read.
//!
//! The WinUI services take the whole `ISettingsService` and re-read it on every call, because the
//! settings page mutates it live. Phase 7 only needs the eight backend fields, so the port takes
//! a snapshot struct instead; Phase 8 owns settings persistence and will decide how a live view
//! reaches these clients.

use std::collections::BTreeMap;

/// `BackendSyncIntervalSeconds`'s floor — `Math.Max(1, ...)` in `BackendDashboardSyncService`.
pub const MIN_SYNC_INTERVAL_SECONDS: u32 = 1;

/// Backend connection and mapping settings.
///
/// `device_object_mappings` is a `BTreeMap` where C# has a `Dictionary<int, string>`: the
/// comparison messages and the SSE subscription list both iterate it, and C# orders the first by
/// key, so ordering by key everywhere removes a source of non-determinism.
#[derive(Debug, Clone, PartialEq, Eq)]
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
