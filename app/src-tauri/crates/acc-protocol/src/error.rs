//! Errors raised by the encode/decode entry points.
//!
//! The C# original mixes `ArgumentException` throws with `Try*`/`out string error` pairs; a
//! single `Result` covers both, and the messages are kept verbatim because the operating-hours
//! path asserts on them.

use thiserror::Error;

/// Everything this crate can reject.
#[derive(Debug, Clone, PartialEq, Eq, Error)]
pub enum ProtocolError {
    /// `BinarySerializer.NormalizeCountryCode`.
    #[error("Country code must be two ASCII letters.")]
    InvalidCountryCode,

    /// A `checked(...)` cast in `BinarySerializer` that would overflow its wire field.
    #[error("{field} value {value} does not fit its wire field.")]
    ValueOutOfRange {
        /// Name of the wire field, for the message.
        field: &'static str,
        /// The value that did not fit.
        value: i64,
    },

    /// `BinarySerializer.EncodeDayOfWeek`.
    #[error("Unsupported day of week: {0}")]
    UnsupportedDayOfWeek(String),

    /// A schedule with more than seven days would run past the fixed 43-byte payload. C#
    /// throws `IndexOutOfRangeException` here; this reports it instead.
    #[error("Operating-hours schedule must not exceed seven days.")]
    ScheduleTooLong,

    /// `BinaryDeserializer.DecodeDayOfWeek`.
    #[error("Invalid operating-hours day value: {0}")]
    InvalidOperatingHoursDay(u8),

    /// Payload was not exactly [`crate::proto::OPERATING_HOURS_PAYLOAD_SIZE`] bytes.
    #[error("Invalid operating-hours payload.")]
    InvalidOperatingHoursPayload,

    /// `format_version` byte was not 1.
    #[error("Unsupported operating-hours payload version.")]
    UnsupportedOperatingHoursVersion,

    /// `day_count` byte was not 7.
    #[error("Operating-hours payload must contain seven days.")]
    OperatingHoursDayCountMismatch,

    /// `BinaryDeserializer.ParsePongResponse`.
    #[error("Invalid PONG payload.")]
    InvalidPongPayload,

    /// A `CMD_GET_VERSION` answer that was not exactly
    /// [`crate::device_version::DEVICE_VERSION_PAYLOAD_SIZE`] bytes. The frontend turns this
    /// sentence into its own language (`app/src/ipc/backendErrors.ts`).
    #[error("Invalid version payload: expected {expected} bytes, got {actual}.")]
    InvalidVersionPayload {
        /// The only length accepted.
        expected: usize,
        /// The length that arrived.
        actual: usize,
    },
}
