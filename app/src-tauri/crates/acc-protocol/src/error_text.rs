//! Port of `legacy-winui/.../Core/Protocol/BinaryProtocolErrorText.cs`.
//!
//! The strings stay here rather than moving to the frontend i18n bundle for now: the packet
//! decoder embeds them in its `description=` line, so they have to exist on the Rust side.
//! Extracting them into i18n keys is tracked as an open item in the "2026-10-06 이후" section of
//! `docs/migration-status.md`.

use crate::proto::{BinaryCommand, BinaryErrorCode};

/// `Describe` — a readable sentence for a firmware error code.
///
/// Both arguments are raw bytes because the device can report a code this build does not know;
/// the fallback then prints whatever `ToString()` would have produced in C#.
pub fn describe(code: u8, cmd: u8) -> String {
    match BinaryErrorCode::from_u8(code) {
        Some(BinaryErrorCode::ResponseTooLarge) => "Device response was too large.".to_owned(),
        Some(BinaryErrorCode::TxBusy) => "Device transmitter is busy. Try again.".to_owned(),
        Some(BinaryErrorCode::InvalidParam) => {
            "Device rejected the request parameters.".to_owned()
        }
        Some(BinaryErrorCode::InvalidInput) => "Device reported invalid input.".to_owned(),
        Some(BinaryErrorCode::FileNotFound) => "File not found.".to_owned(),
        Some(BinaryErrorCode::MotorNotFound) => "Motor not found.".to_owned(),
        Some(BinaryErrorCode::UnknownCmd) => "Device did not recognize the command.".to_owned(),
        _ => {
            let code_label = BinaryErrorCode::label(code);
            let cmd_label = BinaryCommand::label(cmd);
            format!("Device returned {code_label} for {cmd_label}.")
        }
    }
}
