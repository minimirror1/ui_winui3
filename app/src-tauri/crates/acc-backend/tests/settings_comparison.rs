//! Port of `legacy-winui/.../AnimatronicsControlCenter.Tests/BackendSettingsComparisonTests.cs`.

use std::collections::BTreeMap;

use acc_backend::compare::compare;
use acc_backend::snapshot::{
    BackendFieldComparison, BackendLocalSettingsSnapshot, BackendServerObjectSnapshot,
    BackendServerSnapshot,
};
use acc_protocol::message_code::MessageCode;

fn server() -> BackendServerSnapshot {
    BackendServerSnapshot {
        store_id: "store-1".to_owned(),
        store_name: Some("Seoul Store".to_owned()),
        store_country_code: Some("KR".to_owned()),
        pc_id: Some("pc-1".to_owned()),
        pc_name: Some("Main PC".to_owned()),
        sw_version: Some("1.1.1.0".to_owned()),
        objects: vec![BackendServerObjectSnapshot {
            object_id: "obj-1".to_owned(),
            object_name: Some("Robot A".to_owned()),
        }],
    }
}

fn local(mappings: BTreeMap<i32, String>) -> BackendLocalSettingsSnapshot {
    BackendLocalSettingsSnapshot {
        store_id: "store-1".to_owned(),
        store_name: "Seoul Store".to_owned(),
        store_country_code: Some("KR".to_owned()),
        pc_id: "pc-1".to_owned(),
        pc_name: "Main PC".to_owned(),
        sw_version: "1.1.1.0".to_owned(),
        device_object_mappings: mappings,
    }
}

fn field<'a>(fields: &'a [BackendFieldComparison], field_name: &str) -> &'a BackendFieldComparison {
    fields
        .iter()
        .find(|field| field.field_name == field_name)
        .unwrap_or_else(|| panic!("no field named {field_name}"))
}

fn params(pairs: &[(&str, &str)]) -> BTreeMap<String, String> {
    pairs
        .iter()
        .map(|(name, value)| ((*name).to_owned(), (*value).to_owned()))
        .collect()
}

/// The code the UI translates, its params, and the English log text.
fn assert_row(field: &BackendFieldComparison, code: MessageCode, expected: &[(&str, &str)], message: &str) {
    assert!(!field.is_match, "{}", field.field_name);
    assert_eq!(field.code, Some(code), "{}", field.field_name);
    assert_eq!(field.params, params(expected), "{}", field.field_name);
    assert_eq!(field.message, message, "{}", field.field_name);
}

#[test]
fn compare_returns_field_level_mismatch_reasons() {
    let mut local = local(BTreeMap::from([(2, "obj-missing".to_owned())]));
    local.store_country_code = Some("JP".to_owned());
    local.pc_id = "pc-2".to_owned();
    local.pc_name = "pc_name_001".to_owned();
    local.sw_version = "1.1.2.0".to_owned();

    let result = compare(Some(&server()), &local);

    assert!(result.can_compare);
    assert!(field(&result.fields, "StoreId").is_match);
    assert!(!field(&result.fields, "StoreCountryCode").is_match);
    assert_row(
        field(&result.fields, "StoreCountryCode"),
        MessageCode::CompareValueDiffers,
        &[("displayName", "Store Country Code"), ("server", "KR"), ("local", "JP")],
        "Store Country Code: server value 'KR' differs from local value 'JP'.",
    );
    assert_eq!(
        field(&result.fields, "SwVersion").params["displayName"],
        "sw_version"
    );
    assert_eq!(field(&result.fields, "PcId").params["displayName"], "PC ID");
    assert_eq!(
        field(&result.fields, "DeviceObjectMappings").code,
        Some(MessageCode::CompareObjectNotOnServer)
    );
    assert!(field(&result.fields, "StoreId").code.is_none());
    assert!(field(&result.fields, "StoreId").params.is_empty());
    assert_eq!(result.summary_code, MessageCode::CompareSomeDiffer);
    assert_eq!(
        result.summary_message,
        "Some local settings differ from the server values."
    );
}

#[test]
fn compare_null_server_returns_cannot_compare() {
    let result = compare(None, &local(BTreeMap::new()));

    assert!(!result.can_compare);
    assert_eq!(result.summary_code, MessageCode::CompareNoServerValues);
    assert_eq!(result.summary_message, "Query the server values before comparing.");
    assert!(result.fields.is_empty());
}

#[test]
fn compare_all_fields_equal_reports_a_match() {
    let result = compare(
        Some(&server()),
        &local(BTreeMap::from([(2, "obj-1".to_owned())])),
    );

    assert!(result.can_compare);
    assert!(result.fields.iter().all(|field| field.is_match));
    assert_eq!(result.summary_code, MessageCode::CompareAllMatch);
    assert_eq!(result.summary_message, "The server values match the local settings.");
}

#[test]
fn compare_ignores_whitespace_around_the_store_name() {
    for (server_name, local_name) in [
        ("Seoul Store ", "Seoul Store"),
        ("Seoul Store", "  Seoul Store"),
        ("\u{3000}Seoul Store\t", " Seoul Store "),
    ] {
        let mut server = server();
        server.store_name = Some(server_name.to_owned());
        let mut local = local(BTreeMap::from([(2, "obj-1".to_owned())]));
        local.store_name = local_name.to_owned();

        let result = compare(Some(&server), &local);

        assert!(
            field(&result.fields, "StoreName").is_match,
            "{server_name:?} vs {local_name:?}"
        );
        assert_eq!(result.summary_code, MessageCode::CompareAllMatch);
    }
}

#[test]
fn compare_still_reports_a_different_store_name_as_written() {
    let mut server = server();
    server.store_name = Some("Seoul Store ".to_owned());
    let mut local = local(BTreeMap::from([(2, "obj-1".to_owned())]));
    local.store_name = "Seoul  Store".to_owned();

    let result = compare(Some(&server), &local);

    assert_row(
        field(&result.fields, "StoreName"),
        MessageCode::CompareValueDiffers,
        &[
            ("displayName", "Store Name"),
            ("server", "Seoul Store "),
            ("local", "Seoul  Store"),
        ],
        "Store Name: server value 'Seoul Store ' differs from local value 'Seoul  Store'.",
    );
}

#[test]
fn compare_reports_an_empty_local_value_before_a_difference() {
    let mut local = local(BTreeMap::from([(2, "obj-1".to_owned())]));
    local.pc_name = String::new();

    let result = compare(Some(&server()), &local);

    assert_row(
        field(&result.fields, "PcName"),
        MessageCode::CompareLocalEmpty,
        &[("server", "Main PC")],
        "The local value is empty. The server value is 'Main PC'.",
    );
}

#[test]
fn compare_reports_a_missing_server_value() {
    let mut server = server();
    server.sw_version = None;

    let result = compare(
        Some(&server),
        &local(BTreeMap::from([(2, "obj-1".to_owned())])),
    );

    assert_row(
        field(&result.fields, "SwVersion"),
        MessageCode::CompareServerMissing,
        &[],
        "The server result has no value for this field. Check the Store/PC/Object ID.",
    );
}

#[test]
fn compare_without_local_mappings_reports_no_mapping() {
    let result = compare(Some(&server()), &local(BTreeMap::new()));

    assert_row(
        field(&result.fields, "DeviceObjectMappings"),
        MessageCode::CompareNoLocalMappings,
        &[],
        "No local device is mapped to a server Object ID.",
    );
}

#[test]
fn compare_reports_a_blank_mapping_by_device_id() {
    let result = compare(
        Some(&server()),
        &local(BTreeMap::from([
            (2, "obj-1".to_owned()),
            (5, "   ".to_owned()),
        ])),
    );

    assert_row(
        field(&result.fields, "DeviceObjectMappings"),
        MessageCode::CompareDeviceUnmapped,
        &[("deviceId", "5")],
        "Local device 5 has no server Object ID.",
    );
}

#[test]
fn compare_reports_an_object_id_the_selected_pc_does_not_have() {
    let result = compare(
        Some(&server()),
        &local(BTreeMap::from([(2, "obj-ghost".to_owned())])),
    );

    assert_row(
        field(&result.fields, "DeviceObjectMappings"),
        MessageCode::CompareObjectNotOnServer,
        &[("objectId", "obj-ghost")],
        "Object ID 'obj-ghost' is not under the selected PC on the server.",
    );
}

#[test]
fn compare_reports_the_lowest_offending_device_first() {
    // The C# loop is `OrderBy(item => item.Key)`, which the `BTreeMap` reproduces.
    let result = compare(
        Some(&server()),
        &local(BTreeMap::from([
            (9, "obj-late".to_owned()),
            (3, "obj-early".to_owned()),
        ])),
    );

    let row = field(&result.fields, "DeviceObjectMappings");
    assert_eq!(row.params["objectId"], "obj-early");
    assert!(row.message.contains("obj-early"));
}
