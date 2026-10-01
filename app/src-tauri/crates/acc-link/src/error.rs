//! Errors the link layer can reject a caller's request with.

use thiserror::Error;

/// Everything this crate rejects outright. Protocol-level outcomes that C# reports by logging
/// and carrying on (CRC failures, unknown sessions, exhausted NACK rounds) are not errors —
/// see [`crate::receiver::DropReason`] and [`crate::transmitter::NackOutcome`].
#[derive(Debug, Clone, PartialEq, Eq, Error)]
pub enum LinkError {
    /// `FragmentTransmitter.SendMessageAsync` logs this and returns `false`.
    #[error("Message too large: {len} bytes (max {max})")]
    MessageTooLarge {
        /// Length the caller asked to send.
        len: usize,
        /// [`crate::fragment::MAX_MESSAGE_SIZE`].
        max: usize,
    },
}
