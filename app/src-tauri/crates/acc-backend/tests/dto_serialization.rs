//! Port of `legacy-winui/.../AnimatronicsControlCenter.Tests/BackendDtoSerializationTests.cs`,
//! extended to pin the two field-naming quirks the C# suite leaves implicit: the legacy
//! `store_id` key and `BackendErrorData`'s camelCase.

use acc_backend::dto::{
    BackendErrorData, BackendObjectLogRequest, BackendPcUpdateRequest, BackendPowerConsumption,
    BackendStoreDetailResponse, BackendStoreListResponse,
};

#[test]
fn object_log_request_uses_backend_json_field_names() {
    let request = BackendObjectLogRequest {
        power_status: "ON".to_owned(),
        operation_status: "PLAY".to_owned(),
        power_consumption: None,
        error_data: Vec::new(),
    };

    let json = serde_json::to_string(&request).expect("serializes");

    assert!(json.contains(r#""power_status":"ON""#), "{json}");
    assert!(json.contains(r#""operation_status":"PLAY""#), "{json}");
    // `JsonSerializer.Serialize` with no options writes nulls, so this must not be skipped.
    assert!(json.contains(r#""power_consumption":null"#), "{json}");
    assert!(json.contains(r#""error_data":[]"#), "{json}");
}

#[test]
fn pc_update_request_uses_backend_json_field_names() {
    let json = serde_json::to_string(&BackendPcUpdateRequest {
        pc_name: "pc_name_001".to_owned(),
        sw_version: "1.1.1.0".to_owned(),
    })
    .expect("serializes");

    assert!(json.contains(r#""pc_name":"pc_name_001""#), "{json}");
    assert!(json.contains(r#""sw_version":"1.1.1.0""#), "{json}");
}

#[test]
fn store_detail_response_reads_backend_json_field_names() {
    let json = r#"
    {
      "store_id": "store-1",
      "store_name": "Seoul Store",
      "country_code": "KR",
      "address": "123 Seoul St",
      "latitude": 37.5,
      "longitude": 127.0,
      "timezone": "Asia/Seoul",
      "pcs": [
        {
          "pc_id": "pc-1",
          "pc_name": "Main PC",
          "sw_version": "1.1.1.0",
          "objects": [
            { "id": "obj-1", "object_name": "Robot A", "power_status": "ON", "error_data": [] }
          ]
        }
      ]
    }
    "#;

    let response: BackendStoreDetailResponse = serde_json::from_str(json).expect("parses");

    assert_eq!(response.store_id, "store-1");
    assert_eq!(response.country_code.as_deref(), Some("KR"));
    assert_eq!(response.address.as_deref(), Some("123 Seoul St"));
    assert_eq!(response.latitude, Some(37.5));
    assert_eq!(response.longitude, Some(127.0));
    assert_eq!(response.timezone.as_deref(), Some("Asia/Seoul"));
    assert_eq!(response.pcs[0].pc_id, "pc-1");
    assert_eq!(response.pcs[0].sw_version.as_deref(), Some("1.1.1.0"));
    assert_eq!(response.pcs[0].objects[0].id, "obj-1");
}

#[test]
fn store_detail_response_reads_modern_id_key() {
    let response: BackendStoreDetailResponse =
        serde_json::from_str(r#"{"id":"store-9","pcs":[]}"#).expect("parses");

    assert_eq!(response.store_id, "store-9");
    assert!(response.pcs.is_empty());
}

#[test]
fn store_detail_response_prefers_legacy_store_id_over_id() {
    // `LegacyStoreId`'s init accessor runs after the constructor, so a non-blank `store_id`
    // overwrites whatever `id` carried.
    let response: BackendStoreDetailResponse =
        serde_json::from_str(r#"{"id":"store-new","store_id":"store-legacy","pcs":[]}"#)
            .expect("parses");

    assert_eq!(response.store_id, "store-legacy");
}

#[test]
fn store_detail_response_ignores_blank_legacy_store_id() {
    let response: BackendStoreDetailResponse =
        serde_json::from_str(r#"{"id":"store-new","store_id":"   ","pcs":[]}"#).expect("parses");

    assert_eq!(response.store_id, "store-new");
}

#[test]
fn store_detail_response_serializes_the_modern_id_key_only() {
    // `LegacyStoreId` is set-only in C#, so it never appears on the way out.
    let response: BackendStoreDetailResponse =
        serde_json::from_str(r#"{"store_id":"store-1","pcs":[]}"#).expect("parses");

    let json = serde_json::to_string(&response).expect("serializes");

    assert!(json.contains(r#""id":"store-1""#), "{json}");
    assert!(!json.contains("store_id"), "{json}");
}

#[test]
fn store_detail_response_tolerates_a_missing_pcs_list() {
    let response: BackendStoreDetailResponse =
        serde_json::from_str(r#"{"id":"store-1","pcs":null}"#).expect("parses");

    assert!(response.pcs.is_empty());
    assert!(response.operate_times.is_none());
}

#[test]
fn error_data_is_camel_case_unlike_every_other_dto() {
    let json = serde_json::to_string(&BackendErrorData {
        board_id: Some("1-2".to_owned()),
        board_type: Some("AC".to_owned()),
        error_code: Some("Error".to_owned()),
    })
    .expect("serializes");

    assert_eq!(
        json,
        r#"{"boardId":"1-2","boardType":"AC","errorCode":"Error"}"#
    );
}

#[test]
fn power_consumption_round_trips_its_three_optional_strings() {
    let json = serde_json::to_string(&BackendPowerConsumption {
        volt: Some("24".to_owned()),
        ampere: None,
        watt: Some("120".to_owned()),
    })
    .expect("serializes");

    assert_eq!(json, r#"{"volt":"24","ampere":null,"watt":"120"}"#);
}

#[test]
fn store_list_response_reads_the_id_key_as_the_store_id() {
    let response: BackendStoreListResponse = serde_json::from_str(
        r#"{"stores":[{"id":"store-1","store_name":"Main","country_code":"KR"}]}"#,
    )
    .expect("parses");

    assert_eq!(response.stores[0].store_id, "store-1");
    assert_eq!(response.stores[0].store_name.as_deref(), Some("Main"));
}
