//! Serial-port failures. C# reports all of these by raising `OnError` and returning
//! `false`/`null`; here they are `Err` values.

use thiserror::Error;

/// Everything the serial layer can fail at.
#[derive(Debug, Error)]
pub enum SerialError {
    /// `SerialPortWrapper.Open` caught an exception.
    #[error("failed to open serial port {port}: {source}")]
    Open {
        /// Port that could not be opened.
        port: String,
        /// Underlying `serialport` error.
        #[source]
        source: serialport::Error,
    },

    /// `SerialPortWrapper.Write` caught an exception.
    #[error("serial write failed: {0}")]
    Write(#[source] std::io::Error),

    /// `SerialPortWrapper.ReadLoop` caught a non-timeout exception.
    #[error("serial read failed: {0}")]
    Read(#[source] std::io::Error),

    /// `SerialPortWrapper.ClearBuffers` caught an exception.
    #[error("failed to clear serial buffers: {0}")]
    Clear(#[source] serialport::Error),
}

/// Whether `err` means the peer is gone — a real read/write failure, not a response timeout
/// (which `SerialService::ping_device` and friends report as `Ok(None)`, never as an `Err` at
/// all). Used to decide whether a failed PING should tear down the held session (see
/// `polling::AppDeviceStatusPingSink::ping` in the Tauri app crate) rather than just being
/// reported as one more missed ping.
#[must_use]
pub fn is_link_lost(err: &SerialError) -> bool {
    matches!(err, SerialError::Read(_) | SerialError::Write(_))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn io_err() -> std::io::Error {
        std::io::Error::other("peer gone")
    }

    #[test]
    fn read_failure_is_link_lost() {
        assert!(is_link_lost(&SerialError::Read(io_err())));
    }

    #[test]
    fn write_failure_is_link_lost() {
        assert!(is_link_lost(&SerialError::Write(io_err())));
    }

    #[test]
    fn clear_failure_is_not_link_lost() {
        let err = SerialError::Clear(serialport::Error::new(
            serialport::ErrorKind::Io(std::io::ErrorKind::Other),
            "clear failed",
        ));
        assert!(!is_link_lost(&err));
    }
}
