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
