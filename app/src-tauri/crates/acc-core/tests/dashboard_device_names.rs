//! Port of `DashboardViewModel.ApplyDeviceNames` (`DashboardViewModel.cs:134-148`) — the name
//! stamp a freshly scanned device list gets before `ReplaceDashboardDevices` hands it to
//! `BackendDashboardSyncService.ReplaceDevices`.

use std::collections::BTreeMap;

use acc_core::device::{apply_backend_names, Device};
use acc_core::settings::BackendServerObjectMappingSource;

/// A device as it would look just after `device_scan` found it, before names are applied.
fn scanned_device(id: i32) -> Device {
    let mut device = Device::new(id);
    device.name = format!("Device {id}");
    device
}

#[test]
fn mapped_device_with_named_object_gets_the_name() {
    let mut devices = vec![scanned_device(1)];
    let mut mappings = BTreeMap::new();
    mappings.insert(1, "obj-1".to_owned());
    let server_objects = vec![BackendServerObjectMappingSource::new(
        "obj-1",
        Some("Animatronic Bear".to_owned()),
    )];

    apply_backend_names(&mut devices, &mappings, &server_objects);

    assert_eq!(devices[0].name, "Animatronic Bear");
}

#[test]
fn mapped_device_whose_object_has_no_name_gets_the_empty_string() {
    let mut devices = vec![scanned_device(1)];
    let mut mappings = BTreeMap::new();
    mappings.insert(1, "obj-1".to_owned());
    let server_objects = vec![BackendServerObjectMappingSource::new("obj-1", None)];

    apply_backend_names(&mut devices, &mappings, &server_objects);

    assert_eq!(devices[0].name, "");
}

#[test]
fn unmapped_device_keeps_its_original_name() {
    let mut devices = vec![scanned_device(1)];
    let mappings = BTreeMap::new();
    let server_objects = vec![BackendServerObjectMappingSource::new(
        "obj-1",
        Some("Animatronic Bear".to_owned()),
    )];

    apply_backend_names(&mut devices, &mappings, &server_objects);

    assert_eq!(devices[0].name, "Device 1");
}

#[test]
fn device_mapped_to_an_object_id_absent_from_the_catalog_keeps_its_original_name() {
    let mut devices = vec![scanned_device(1)];
    let mut mappings = BTreeMap::new();
    mappings.insert(1, "obj-missing".to_owned());
    let server_objects = vec![BackendServerObjectMappingSource::new(
        "obj-1",
        Some("Animatronic Bear".to_owned()),
    )];

    apply_backend_names(&mut devices, &mappings, &server_objects);

    assert_eq!(devices[0].name, "Device 1");
}
