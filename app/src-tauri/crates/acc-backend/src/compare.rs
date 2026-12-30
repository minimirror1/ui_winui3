//! Port of `legacy-winui/.../Core/Backend/BackendSettingsComparison.cs`.
//!
//! Pure string comparison, which is why `migration-status.md` left it open whether this lands in
//! Rust or TypeScript: Rust wins because `BackendSettingsComparisonTests` ports directly.
//!
//! C# wrote Korean sentences here. Each result now carries a [`MessageCode`] (+ params) that the
//! backend-settings page translates to ko/en; the `message` / `summary_message` strings are the
//! same sentences in English, kept for logs and older frontends.

use std::collections::BTreeMap;
use std::collections::BTreeSet;

use acc_protocol::message_code::MessageCode;

use crate::snapshot::{
    BackendFieldComparison, BackendLocalSettingsSnapshot, BackendServerObjectSnapshot,
    BackendSettingsComparisonResult,
};

const NO_SERVER_VALUES: &str = "Query the server values before comparing.";
const ALL_MATCH: &str = "The server values match the local settings.";
const SOME_DIFFER: &str = "Some local settings differ from the server values.";
const SERVER_MISSING_VALUE: &str =
    "The server result has no value for this field. Check the Store/PC/Object ID.";
const NO_LOCAL_MAPPINGS: &str = "No local device is mapped to a server Object ID.";

/// `BackendSettingsComparison.Compare`.
pub fn compare(
    server: Option<&crate::snapshot::BackendServerSnapshot>,
    local: &BackendLocalSettingsSnapshot,
) -> BackendSettingsComparisonResult {
    let Some(server) = server else {
        return BackendSettingsComparisonResult {
            can_compare: false,
            summary_message: NO_SERVER_VALUES.to_owned(),
            summary_code: MessageCode::CompareNoServerValues,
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
        // Whitespace around the name is not a difference; a real one quotes both as written.
        if server.store_name.as_deref().unwrap_or_default().trim() == local.store_name.trim() {
            matched("StoreName")
        } else {
            compare_text(
                "StoreName",
                "Store Name",
                server.store_name.as_deref(),
                Some(&local.store_name),
            )
        },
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

    let (summary_code, summary_message) = if fields.iter().all(|field| field.is_match) {
        (MessageCode::CompareAllMatch, ALL_MATCH)
    } else {
        (MessageCode::CompareSomeDiffer, SOME_DIFFER)
    };

    BackendSettingsComparisonResult {
        can_compare: true,
        summary_message: summary_message.to_owned(),
        summary_code,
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
        return matched(field_name);
    }

    if local.trim().is_empty() {
        mismatch(
            field_name,
            MessageCode::CompareLocalEmpty,
            format!("The local value is empty. The server value is '{server}'."),
            &[("server", server)],
        )
    } else if server.trim().is_empty() {
        mismatch(
            field_name,
            MessageCode::CompareServerMissing,
            SERVER_MISSING_VALUE.to_owned(),
            &[],
        )
    } else {
        mismatch(
            field_name,
            MessageCode::CompareValueDiffers,
            format!("{display_name}: server value '{server}' differs from local value '{local}'."),
            &[
                ("displayName", display_name),
                ("server", server),
                ("local", local),
            ],
        )
    }
}

fn matched(field_name: &str) -> BackendFieldComparison {
    BackendFieldComparison {
        field_name: field_name.to_owned(),
        is_match: true,
        message: String::new(),
        code: None,
        params: BTreeMap::new(),
    }
}

fn mismatch(
    field_name: &str,
    code: MessageCode,
    message: String,
    params: &[(&str, &str)],
) -> BackendFieldComparison {
    BackendFieldComparison {
        field_name: field_name.to_owned(),
        is_match: false,
        message,
        code: Some(code),
        params: params
            .iter()
            .map(|(name, value)| ((*name).to_owned(), (*value).to_owned()))
            .collect(),
    }
}

/// `CompareObjectMappings` — reports the *first* offending device in device-id order, which is
/// why the local mappings are a `BTreeMap`.
fn compare_object_mappings(
    server_objects: &[BackendServerObjectSnapshot],
    local_mappings: &BTreeMap<i32, String>,
) -> BackendFieldComparison {
    let field_name = "DeviceObjectMappings";

    if local_mappings.is_empty() {
        return mismatch(
            field_name,
            MessageCode::CompareNoLocalMappings,
            NO_LOCAL_MAPPINGS.to_owned(),
            &[],
        );
    }

    let server_ids: BTreeSet<&str> = server_objects
        .iter()
        .map(|object| object.object_id.as_str())
        .collect();

    for (device_id, object_id) in local_mappings {
        if object_id.trim().is_empty() {
            return mismatch(
                field_name,
                MessageCode::CompareDeviceUnmapped,
                format!("Local device {device_id} has no server Object ID."),
                &[("deviceId", &device_id.to_string())],
            );
        }

        if !server_ids.contains(object_id.as_str()) {
            return mismatch(
                field_name,
                MessageCode::CompareObjectNotOnServer,
                format!("Object ID '{object_id}' is not under the selected PC on the server."),
                &[("objectId", object_id)],
            );
        }
    }

    matched(field_name)
}
