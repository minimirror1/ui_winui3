//! Port of `legacy-winui/.../AnimatronicsControlCenter.Tests/BackendSettingsComparisonTests.cs`.

use std::collections::BTreeMap;

use acc_backend::compare::compare;
use acc_backend::snapshot::{
    BackendFieldComparison, BackendLocalSettingsSnapshot, BackendServerObjectSnapshot,
    BackendServerSnapshot,
};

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
    assert!(field(&result.fields, "StoreCountryCode")
        .message
        .contains("서버 값"));
    assert!(field(&result.fields, "SwVersion")
        .message
        .contains("sw_version"));
    assert!(field(&result.fields, "PcId").message.contains("PC ID"));
    assert!(field(&result.fields, "DeviceObjectMappings")
        .message
        .contains("Object ID"));
    assert_eq!(
        result.summary_message,
        "서버 값과 다른 로컬 설정이 있습니다."
    );
}

#[test]
fn compare_null_server_returns_cannot_compare() {
    let result = compare(None, &local(BTreeMap::new()));

    assert!(!result.can_compare);
    assert!(result.summary_message.contains("서버 값을 먼저 조회"));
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
    assert_eq!(result.summary_message, "서버 값과 로컬 설정이 일치합니다.");
}

#[test]
fn compare_reports_an_empty_local_value_before_a_difference() {
    let mut local = local(BTreeMap::from([(2, "obj-1".to_owned())]));
    local.pc_name = String::new();

    let result = compare(Some(&server()), &local);

    assert_eq!(
        field(&result.fields, "PcName").message,
        "로컬 설정값이 비어 있습니다. 서버 값은 'Main PC'입니다."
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

    assert_eq!(
        field(&result.fields, "SwVersion").message,
        "서버 조회 결과에 이 값이 없습니다. Store/PC/Object ID를 확인하세요."
    );
}

#[test]
fn compare_without_local_mappings_reports_no_mapping() {
    let result = compare(Some(&server()), &local(BTreeMap::new()));

    assert_eq!(
        field(&result.fields, "DeviceObjectMappings").message,
        "로컬 장치에 대응하는 서버 Object ID가 없습니다."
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

    assert_eq!(
        field(&result.fields, "DeviceObjectMappings").message,
        "로컬 장치 5에 대응하는 서버 Object ID가 없습니다."
    );
}

#[test]
fn compare_reports_an_object_id_the_selected_pc_does_not_have() {
    let result = compare(
        Some(&server()),
        &local(BTreeMap::from([(2, "obj-ghost".to_owned())])),
    );

    assert_eq!(
        field(&result.fields, "DeviceObjectMappings").message,
        "서버의 선택 PC 아래에 Object ID 'obj-ghost'가 없습니다."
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

    assert!(field(&result.fields, "DeviceObjectMappings")
        .message
        .contains("obj-early"));
}
