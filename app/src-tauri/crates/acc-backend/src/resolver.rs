//! Port of `legacy-winui/.../Infrastructure/BackendObjectIdResolver.cs`.

use crate::config::BackendConfig;

/// `ResolveObjectId` — the backend object id mapped to a local device, or `None`.
///
/// A blank mapping is `None`, which is what makes the dashboard sync skip the device instead of
/// posting a log to an empty path.
pub fn resolve_object_id(config: &BackendConfig, device_id: i32) -> Option<&str> {
    config
        .device_object_mappings
        .get(&device_id)
        .map(String::as_str)
        .filter(|object_id| !object_id.trim().is_empty())
}
