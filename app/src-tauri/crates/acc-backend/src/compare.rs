//! Port of `legacy-winui/.../Core/Backend/BackendSettingsComparison.cs`.
//!
//! Pure string comparison, which is why `migration-status.md` left it open whether this lands in
//! Rust or TypeScript: Rust wins because `BackendSettingsComparisonTests` ports directly. The
//! Korean messages are copied verbatim — the backend-settings page shows them unchanged, and the
//! WinUI tests assert on substrings of them.

use std::collections::BTreeMap;
use std::collections::BTreeSet;

use crate::snapshot::{
    BackendFieldComparison, BackendLocalSettingsSnapshot, BackendServerObjectSnapshot,
    BackendSettingsComparisonResult,
};

const NO_SERVER_VALUES: &str = "서버 값을 먼저 조회해야 비교할 수 있습니다.";
const ALL_MATCH: &str = "서버 값과 로컬 설정이 일치합니다.";
const SOME_DIFFER: &str = "서버 값과 다른 로컬 설정이 있습니다.";
const SERVER_MISSING_VALUE: &str =
    "서버 조회 결과에 이 값이 없습니다. Store/PC/Object ID를 확인하세요.";
const NO_LOCAL_MAPPINGS: &str = "로컬 장치에 대응하는 서버 Object ID가 없습니다.";

/// `BackendSettingsComparison.Compare`.
pub fn compare(
    server: Option<&crate::snapshot::BackendServerSnapshot>,
    local: &BackendLocalSettingsSnapshot,
) -> BackendSettingsComparisonResult {
    let Some(server) = server else {
        return BackendSettingsComparisonResult {
            can_compare: false,
            summary_message: NO_SERVER_VALUES.to_owned(),
            fields: Vec::new(),
        };
    };

    let fields = vec![
        compare_text(
            "StoreId",
            "Store ID",
            Some(&server.store_id),
            Some(&local.store_id),
        ),
        compare_text(
            "StoreName",
            "Store Name",
            server.store_name.as_deref(),
            Some(&local.store_name),
        ),
        compare_text(
            "StoreCountryCode",
            "Store Country Code",
            server.store_country_code.as_deref(),
            local.store_country_code.as_deref(),
        ),
        compare_text("PcId", "PC ID", server.pc_id.as_deref(), Some(&local.pc_id)),
        compare_text(
            "PcName",
            "PC Name",
            server.pc_name.as_deref(),
            Some(&local.pc_name),
        ),
        compare_text(
            "SwVersion",
            "sw_version",
            server.sw_version.as_deref(),
            Some(&local.sw_version),
        ),
        compare_object_mappings(&server.objects, &local.device_object_mappings),
    ];

    BackendSettingsComparisonResult {
        can_compare: true,
        summary_message: if fields.iter().all(|field| field.is_match) {
            ALL_MATCH
        } else {
            SOME_DIFFER
        }
        .to_owned(),
        fields,
    }
}

/// `CompareText` — ordinal equality on `value ?? string.Empty`, then three mismatch messages
/// ordered local-blank, server-blank, both-present.
fn compare_text(
    field_name: &str,
    display_name: &str,
    server_value: Option<&str>,
    local_value: Option<&str>,
) -> BackendFieldComparison {
    let server = server_value.unwrap_or_default();
    let local = local_value.unwrap_or_default();

    if server == local {
        return BackendFieldComparison {
            field_name: field_name.to_owned(),
            is_match: true,
            message: String::new(),
        };
    }

    let message = if local.trim().is_empty() {
        format!("로컬 설정값이 비어 있습니다. 서버 값은 '{server}'입니다.")
    } else if server.trim().is_empty() {
        SERVER_MISSING_VALUE.to_owned()
    } else {
        format!("{display_name}: 서버 값 '{server}'와 로컬 값 '{local}'이 다릅니다.")
    };

    BackendFieldComparison {
        field_name: field_name.to_owned(),
        is_match: false,
        message,
    }
}

/// `CompareObjectMappings` — reports the *first* offending device in device-id order, which is
/// why the local mappings are a `BTreeMap`.
fn compare_object_mappings(
    server_objects: &[BackendServerObjectSnapshot],
    local_mappings: &BTreeMap<i32, String>,
) -> BackendFieldComparison {
    let field_name = "DeviceObjectMappings".to_owned();

    if local_mappings.is_empty() {
        return BackendFieldComparison {
            field_name,
            is_match: false,
            message: NO_LOCAL_MAPPINGS.to_owned(),
        };
    }

    let server_ids: BTreeSet<&str> = server_objects
        .iter()
        .map(|object| object.object_id.as_str())
        .collect();

    for (device_id, object_id) in local_mappings {
        if object_id.trim().is_empty() {
            return BackendFieldComparison {
                field_name,
                is_match: false,
                message: format!("로컬 장치 {device_id}에 대응하는 서버 Object ID가 없습니다."),
            };
        }

        if !server_ids.contains(object_id.as_str()) {
            return BackendFieldComparison {
                field_name,
                is_match: false,
                message: format!("서버의 선택 PC 아래에 Object ID '{object_id}'가 없습니다."),
            };
        }
    }

    BackendFieldComparison {
        field_name,
        is_match: true,
        message: String::new(),
    }
}
