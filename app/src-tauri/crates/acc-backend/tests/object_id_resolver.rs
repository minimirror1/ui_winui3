//! Port of `legacy-winui/.../AnimatronicsControlCenter.Tests/BackendObjectIdResolverTests.cs`.

use acc_backend::resolver::resolve_object_id;
use acc_backend::BackendConfig;

fn config_with(mappings: &[(i32, &str)]) -> BackendConfig {
    let mut config = BackendConfig::default();
    for (device_id, object_id) in mappings {
        config
            .device_object_mappings
            .insert(*device_id, (*object_id).to_owned());
    }

    config
}

#[test]
fn resolve_object_id_returns_mapped_object_id() {
    let config = config_with(&[(2, "obj-1")]);

    assert_eq!(resolve_object_id(&config, 2), Some("obj-1"));
}

#[test]
fn resolve_object_id_returns_none_for_missing_or_blank_mapping() {
    let config = config_with(&[(3, "   ")]);

    assert_eq!(resolve_object_id(&config, 2), None);
    assert_eq!(resolve_object_id(&config, 3), None);
}
