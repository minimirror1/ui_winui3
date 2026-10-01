//! Covers `BackendServerSnapshot::from_store_detail`, the projection
//! `BackendSettingsViewModel.OnSelectedPcChanged` performs inline in C#.

use acc_backend::dto::BackendStoreDetailResponse;
use acc_backend::snapshot::BackendServerSnapshot;

const DETAIL: &str = r#"
{
  "store_id": "store-1",
  "store_name": "Seoul Store",
  "country_code": "KR",
  "pcs": [
    { "pc_id": "pc-0", "pc_name": "Spare", "sw_version": "1.0.0.0", "objects": [] },
    {
      "pc_id": "pc-1",
      "pc_name": "Main PC",
      "sw_version": "1.1.1.0",
      "objects": [
        { "id": "obj-1", "object_name": "Robot A", "power_status": "ON", "error_data": [] },
        { "id": "obj-2", "object_name": null, "power_status": null, "error_data": null }
      ]
    }
  ]
}
"#;

fn detail() -> BackendStoreDetailResponse {
    serde_json::from_str(DETAIL).expect("parses")
}

#[test]
fn from_store_detail_projects_the_selected_pc() {
    let snapshot = BackendServerSnapshot::from_store_detail(&detail(), "pc-1").expect("found");

    assert_eq!(snapshot.store_id, "store-1");
    assert_eq!(snapshot.store_name.as_deref(), Some("Seoul Store"));
    assert_eq!(snapshot.store_country_code.as_deref(), Some("KR"));
    assert_eq!(snapshot.pc_id.as_deref(), Some("pc-1"));
    assert_eq!(snapshot.pc_name.as_deref(), Some("Main PC"));
    assert_eq!(snapshot.sw_version.as_deref(), Some("1.1.1.0"));
    assert_eq!(snapshot.objects.len(), 2);
    assert_eq!(snapshot.objects[0].object_id, "obj-1");
    assert_eq!(snapshot.objects[0].object_name.as_deref(), Some("Robot A"));
    assert_eq!(snapshot.objects[1].object_name, None);
}

#[test]
fn from_store_detail_returns_none_for_a_pc_the_store_does_not_have() {
    // C# nulls `_lastServerSnapshot` when no PC is selected, which is the state this stands in
    // for — and what makes `compare` report "서버 값을 먼저 조회".
    assert!(BackendServerSnapshot::from_store_detail(&detail(), "pc-ghost").is_none());
}
