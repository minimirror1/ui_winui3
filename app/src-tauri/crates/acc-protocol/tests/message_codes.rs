//! Drift guard for `acc_protocol::message_code::MessageCode` — every variant has a stable, unique
//! wire string, and `app/src/ipc/MessageCode.ts` lists exactly those strings in the same order.
//! (`app/src/ipc/messageCodes.test.ts` then checks every listed code has ko + en text.)

use std::path::Path;

use acc_protocol::message_code::MessageCode;

/// Pinned wire strings. Changing one breaks every translated string keyed on it — add a new
/// variant instead of renaming.
const EXPECTED: [(MessageCode, &str); 15] = [
    (MessageCode::CompareNoServerValues, "compare.noServerValues"),
    (MessageCode::CompareAllMatch, "compare.allMatch"),
    (MessageCode::CompareSomeDiffer, "compare.someDiffer"),
    (MessageCode::CompareLocalEmpty, "compare.localEmpty"),
    (MessageCode::CompareServerMissing, "compare.serverMissing"),
    (MessageCode::CompareValueDiffers, "compare.valueDiffers"),
    (MessageCode::CompareNoLocalMappings, "compare.noLocalMappings"),
    (MessageCode::CompareDeviceUnmapped, "compare.deviceUnmapped"),
    (MessageCode::CompareObjectNotOnServer, "compare.objectNotOnServer"),
    (MessageCode::SavedDevicesReadFailed, "savedDevices.readFailed"),
    (MessageCode::SavedDevicesCorrupt, "savedDevices.corrupt"),
    (MessageCode::SavedDevicesNewerVersion, "savedDevices.newerVersion"),
    (MessageCode::SavedDevicesInvalid, "savedDevices.invalid"),
    (MessageCode::SerialSafeMode, "serial.safeMode"),
    (MessageCode::SettingsFolderUnknown, "settings.folderUnknown"),
];

/// Fails to compile when a variant is added without being listed here — and therefore in
/// [`EXPECTED`] / `ALL` (the test below checks those agree).
fn listed(code: MessageCode) -> bool {
    match code {
        MessageCode::CompareNoServerValues
        | MessageCode::CompareAllMatch
        | MessageCode::CompareSomeDiffer
        | MessageCode::CompareLocalEmpty
        | MessageCode::CompareServerMissing
        | MessageCode::CompareValueDiffers
        | MessageCode::CompareNoLocalMappings
        | MessageCode::CompareDeviceUnmapped
        | MessageCode::CompareObjectNotOnServer
        | MessageCode::SavedDevicesReadFailed
        | MessageCode::SavedDevicesCorrupt
        | MessageCode::SavedDevicesNewerVersion
        | MessageCode::SavedDevicesInvalid
        | MessageCode::SerialSafeMode
        | MessageCode::SettingsFolderUnknown => true,
    }
}

#[test]
fn every_code_has_its_pinned_wire_string() {
    assert_eq!(MessageCode::ALL.len(), EXPECTED.len());
    for (index, (code, wire)) in EXPECTED.iter().enumerate() {
        assert!(listed(*code));
        assert_eq!(MessageCode::ALL[index], *code, "ALL order at {index}");
        assert_eq!(code.code(), *wire);
        assert_eq!(code.to_string(), *wire);
        assert_eq!(MessageCode::from_code(wire), Some(*code));
    }
}

#[test]
fn wire_strings_are_unique_area_dot_camel_case() {
    let mut seen = std::collections::BTreeSet::new();
    for code in MessageCode::ALL {
        let wire = code.code();
        assert!(seen.insert(wire), "duplicate wire code {wire}");
        let (area, name) = wire.split_once('.').unwrap_or_else(|| panic!("{wire}: no area"));
        assert!(
            area.chars().next().is_some_and(|c| c.is_ascii_lowercase())
                && area.chars().all(|c| c.is_ascii_alphanumeric()),
            "{wire}: area must be camelCase"
        );
        assert!(
            name.chars().next().is_some_and(|c| c.is_ascii_lowercase())
                && name.chars().all(|c| c.is_ascii_alphanumeric()),
            "{wire}: name must be camelCase"
        );
    }
    assert_eq!(MessageCode::from_code("compare.unknown"), None);
}

#[test]
fn error_bodies_carry_the_bracketed_code_prefix() {
    assert_eq!(
        MessageCode::SerialSafeMode.error("Safe mode does not open serial ports."),
        "[serial.safeMode] Safe mode does not open serial ports."
    );
}

/// The quoted strings inside `MESSAGE_CODES = [ … ]` of the TS mirror, in order.
fn ts_codes(source: &str) -> Vec<String> {
    let start = source
        .find("MESSAGE_CODES = [")
        .expect("MessageCode.ts declares MESSAGE_CODES");
    let body = &source[start..];
    let body = &body[..body.find("] as const").expect("MESSAGE_CODES ends with `] as const`")];
    body.split('"')
        .skip(1)
        .step_by(2)
        .map(str::to_owned)
        .collect()
}

#[test]
fn typescript_mirror_lists_exactly_the_rust_codes() {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../src/ipc/MessageCode.ts");
    let source = std::fs::read_to_string(&path)
        .unwrap_or_else(|err| panic!("read {}: {err}", path.display()));
    let rust: Vec<String> = MessageCode::ALL
        .iter()
        .map(|code| code.code().to_owned())
        .collect();
    assert_eq!(ts_codes(&source), rust, "app/src/ipc/MessageCode.ts drifted from MessageCode::ALL");
}
