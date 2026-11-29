//! Stable machine codes for user-facing messages that originate in Rust.
//!
//! Rust no longer writes Korean sentences for the UI. A message that reaches the user carries one
//! of these codes (plus string params where it needs them) and the frontend renders it as the
//! i18n key `MessageCode_<code>` in ko/en. The human text that still travels next to the code
//! (`message`, `summary_message`, the `Err(String)` body) is plain English, kept for logs and for
//! older frontends — the UI only shows it folded away as diagnostic detail.
//!
//! Two transports:
//! * **DTO fields** — `code` / `params` next to the old `message` (settings comparison).
//! * **`Err(String)`** — [`MessageCode::error`] prefixes the English text with `[<code>] `, which
//!   `app/src/ipc/backendErrors.ts` classifies before any of its text rules.
//!
//! `app/src/ipc/MessageCode.ts` mirrors [`MessageCode::ALL`] by hand (the app crate's ts-rs export
//! cannot run outside Windows CI); `tests/message_codes.rs` fails when the two drift, and the
//! frontend's `messageCodes.test.ts` fails when a code lacks a ko or en string.
//!
//! The Files-tab load/save outcomes (`firmware::File*Outcome::code`) and the relay refusal
//! (`PowerCtrlDto.success == false`) were already structured before this module existed and stay
//! where they are.

use std::fmt;

/// One user-facing message the UI translates. Wire form: [`Self::code`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum MessageCode {
    /// Settings comparison summary: the server has not been queried yet.
    CompareNoServerValues,
    /// Settings comparison summary: every row matches.
    CompareAllMatch,
    /// Settings comparison summary: at least one row differs.
    CompareSomeDiffer,
    /// Row: the local value is blank. Params: `server`.
    CompareLocalEmpty,
    /// Row: the server result has no value for this field.
    CompareServerMissing,
    /// Row: both present, different. Params: `displayName`, `server`, `local`.
    CompareValueDiffers,
    /// Object-mapping row: no local device is mapped at all.
    CompareNoLocalMappings,
    /// Object-mapping row: a local device has a blank object id. Params: `deviceId`.
    CompareDeviceUnmapped,
    /// Object-mapping row: the object id is not under the selected PC. Params: `objectId`.
    CompareObjectNotOnServer,
    /// `saved_devices_*`: the file exists but could not be read.
    SavedDevicesReadFailed,
    /// `saved_devices_*`: the file is not a valid list.
    SavedDevicesCorrupt,
    /// `saved_devices_*`: written by a newer app. Params (parsed from the text): `found`.
    SavedDevicesNewerVersion,
    /// `saved_devices_save`: the edited list was rejected before touching disk.
    SavedDevicesInvalid,
    /// `serial_connect`: safe mode opens no serial port.
    SerialSafeMode,
    /// `settings_open_folder`: the settings file has no parent folder.
    SettingsFolderUnknown,
}

impl MessageCode {
    /// Every code, in the order `app/src/ipc/MessageCode.ts` lists them.
    pub const ALL: [Self; 15] = [
        Self::CompareNoServerValues,
        Self::CompareAllMatch,
        Self::CompareSomeDiffer,
        Self::CompareLocalEmpty,
        Self::CompareServerMissing,
        Self::CompareValueDiffers,
        Self::CompareNoLocalMappings,
        Self::CompareDeviceUnmapped,
        Self::CompareObjectNotOnServer,
        Self::SavedDevicesReadFailed,
        Self::SavedDevicesCorrupt,
        Self::SavedDevicesNewerVersion,
        Self::SavedDevicesInvalid,
        Self::SerialSafeMode,
        Self::SettingsFolderUnknown,
    ];

    /// `area.camelCase` wire code. Never rename one — the frontend keys its strings on it.
    #[must_use]
    pub const fn code(self) -> &'static str {
        match self {
            Self::CompareNoServerValues => "compare.noServerValues",
            Self::CompareAllMatch => "compare.allMatch",
            Self::CompareSomeDiffer => "compare.someDiffer",
            Self::CompareLocalEmpty => "compare.localEmpty",
            Self::CompareServerMissing => "compare.serverMissing",
            Self::CompareValueDiffers => "compare.valueDiffers",
            Self::CompareNoLocalMappings => "compare.noLocalMappings",
            Self::CompareDeviceUnmapped => "compare.deviceUnmapped",
            Self::CompareObjectNotOnServer => "compare.objectNotOnServer",
            Self::SavedDevicesReadFailed => "savedDevices.readFailed",
            Self::SavedDevicesCorrupt => "savedDevices.corrupt",
            Self::SavedDevicesNewerVersion => "savedDevices.newerVersion",
            Self::SavedDevicesInvalid => "savedDevices.invalid",
            Self::SerialSafeMode => "serial.safeMode",
            Self::SettingsFolderUnknown => "settings.folderUnknown",
        }
    }

    /// The code for a wire string, if it is one of [`Self::ALL`].
    #[must_use]
    pub fn from_code(code: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|candidate| candidate.code() == code)
    }

    /// An `Err(String)` body: `[<code>] <text>`. `text` is English and is shown only as detail.
    #[must_use]
    pub fn error(self, text: impl fmt::Display) -> String {
        format!("[{}] {text}", self.code())
    }
}

impl fmt::Display for MessageCode {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(self.code())
    }
}
