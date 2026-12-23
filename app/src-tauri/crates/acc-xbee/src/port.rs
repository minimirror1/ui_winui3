//! Serial port settings and the seam that keeps them out of unit tests.
//!
//! Port of `Core/Transport/SerialPortWrapper.cs`. The C# wrapper owns a background read thread
//! and raises `OnDataReceived`; here [`SerialLink`] exposes blocking reads and the caller — in
//! practice [`crate::transport::XBeeTransport`] — decides when to pump. That also lets tests
//! substitute an in-memory link instead of opening `/dev/tty*`.

use std::io::{ErrorKind, Read, Write};
use std::time::Duration;

use serialport::{ClearBuffer, DataBits, Parity, SerialPort, StopBits};

use crate::error::SerialError;

/// XBee default baud rate.
pub const DEFAULT_BAUD_RATE: u32 = 115_200;

/// `SerialPort.ReadTimeout`. A read that finds nothing within this window is not an error.
pub const READ_TIMEOUT_MS: u64 = 100;

/// `SerialPort.WriteTimeout`.
///
/// `serialport` has a single timeout for both directions, so [`SerialPortLink::open`] applies
/// [`READ_TIMEOUT_MS`] to writes as well; at 115200 baud even a 256-byte frame with every byte
/// escaped clocks out in ~45 ms, so 100 ms still covers a full-size write. Kept because it
/// documents the WinUI setting.
pub const WRITE_TIMEOUT_MS: u64 = 2_000;

/// `SerialPort.ReadBufferSize` / `WriteBufferSize`, raised from the .NET default for
/// high-throughput fragment bursts.
///
/// `serialport` exposes no portable buffer-size setter, so the OS default is used instead; see
/// `README.md`.
pub const BUFFER_SIZE: usize = 16 * 1024;

/// Size of one read from the port, matching `ReadLoop`'s buffer.
pub const READ_CHUNK_SIZE: usize = 1024;

/// The byte pipe an [`crate::transport::XBeeTransport`] talks to.
pub trait SerialLink {
    /// Write a whole frame. `SerialPortWrapper.Write`.
    fn write_frame(&mut self, data: &[u8]) -> Result<(), SerialError>;

    /// Read whatever is available, up to `buf.len()`. `Ok(0)` means nothing arrived within
    /// [`READ_TIMEOUT_MS`], which `ReadLoop` treats as normal.
    fn read_chunk(&mut self, buf: &mut [u8]) -> Result<usize, SerialError>;

    /// How many bytes have already arrived, so that [`SerialLink::read_chunk`] returns them
    /// without waiting. The default, 0, is for a link that cannot tell.
    fn bytes_available(&mut self) -> Result<usize, SerialError> {
        Ok(0)
    }

    /// Discard both direction's buffers. `SerialPortWrapper.ClearBuffers`.
    fn clear_buffers(&mut self) -> Result<(), SerialError>;
}

/// A real serial port: 115200 8N1, no flow control, [`READ_TIMEOUT_MS`] timeout.
pub struct SerialPortLink {
    port: Box<dyn SerialPort>,
    port_name: String,
}

impl SerialPortLink {
    /// `SerialPortWrapper.Open`.
    pub fn open(port_name: &str, baud_rate: u32) -> Result<Self, SerialError> {
        let port = serialport::new(port_name, baud_rate)
            .data_bits(DataBits::Eight)
            .parity(Parity::None)
            .stop_bits(StopBits::One)
            .timeout(Duration::from_millis(READ_TIMEOUT_MS))
            .open()
            .map_err(|source| {
                let err = SerialError::Open {
                    port: port_name.to_owned(),
                    source,
                };
                tracing::error!(error = %err, "link: port error");
                err
            })?;

        Ok(Self {
            port,
            port_name: port_name.to_owned(),
        })
    }

    /// `SerialPortWrapper.PortName`.
    #[must_use]
    pub fn port_name(&self) -> &str {
        &self.port_name
    }
}

impl SerialLink for SerialPortLink {
    fn write_frame(&mut self, data: &[u8]) -> Result<(), SerialError> {
        self.port.write_all(data).map_err(|err| {
            let err = SerialError::Write(err);
            tracing::error!(error = %err, "link: port error");
            err
        })
    }

    fn read_chunk(&mut self, buf: &mut [u8]) -> Result<usize, SerialError> {
        match self.port.read(buf) {
            Ok(read) => Ok(read),
            // `ReadLoop` swallows TimeoutException and keeps going. A port with nothing to say
            // reports TimedOut on Windows and either TimedOut or WouldBlock on Linux.
            Err(err) if is_harmless_read_error(err.kind()) => Ok(0),
            Err(err) => {
                let err = SerialError::Read(err);
                tracing::error!(error = %err, "link: port error");
                Err(err)
            }
        }
    }

    fn bytes_available(&mut self) -> Result<usize, SerialError> {
        self.port
            .bytes_to_read()
            .map(|bytes| bytes as usize)
            .map_err(|err| {
                let err = SerialError::Read(err.into());
                tracing::error!(error = %err, "link: port error");
                err
            })
    }

    fn clear_buffers(&mut self) -> Result<(), SerialError> {
        self.port.clear(ClearBuffer::All).map_err(|err| {
            let err = SerialError::Clear(err);
            tracing::error!(error = %err, "link: port error");
            err
        })
    }
}

/// Whether a read error is a "nothing arrived in time" blip rather than a real link failure.
/// `TimedOut` is `READ_TIMEOUT_MS` expiring, as documented on [`SerialLink::read_chunk`];
/// `WouldBlock` is the same outcome from a non-blocking read on some Linux serial drivers. Real
/// failures — `BrokenPipe`/`Other`(EIO) from a dead peer, or anything a real COM error reports on
/// Windows — fall through and are not harmless.
fn is_harmless_read_error(kind: ErrorKind) -> bool {
    matches!(kind, ErrorKind::TimedOut | ErrorKind::WouldBlock)
}

/// `SettingsViewModel.RefreshPorts`'s `OrderBy(option => option.PortName,
/// StringComparer.OrdinalIgnoreCase)`.
///
/// The `then_with` is not in the C#: `StringComparer.OrdinalIgnoreCase` is a total order, so
/// names differing only in case still get a stable, deterministic order instead of depending on
/// the sort's tie-breaking.
pub fn sort_port_names(names: &mut [String]) {
    names.sort_by(|left, right| {
        left.to_ascii_lowercase()
            .cmp(&right.to_ascii_lowercase())
            .then_with(|| left.cmp(right))
    });
}

/// `SerialPortWrapper.GetPortNames` — port names, or an empty list when enumeration fails.
#[must_use]
pub fn list_ports() -> Vec<String> {
    let mut names: Vec<String> = serialport::available_ports()
        .map(|ports| ports.into_iter().map(|port| port.port_name).collect())
        .unwrap_or_default();
    sort_port_names(&mut names);
    names
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sorts_ordinally_not_naturally() {
        // `StringComparer.OrdinalIgnoreCase` is a plain string compare, not a natural sort, so
        // "COM10" sorts before "COM2" — the '1' byte is less than the '2' byte.
        let mut names = vec!["COM10".to_string(), "COM2".to_string(), "COM1".to_string()];
        sort_port_names(&mut names);
        assert_eq!(names, vec!["COM1", "COM10", "COM2"]);
    }

    #[test]
    fn sorts_case_insensitively() {
        let mut names = vec!["ttyUSB1".to_string(), "TTYUSB0".to_string()];
        sort_port_names(&mut names);
        assert_eq!(names, vec!["TTYUSB0", "ttyUSB1"]);
    }

    #[test]
    fn empty_slice_is_a_no_op() {
        let mut names: Vec<String> = Vec::new();
        sort_port_names(&mut names);
        assert!(names.is_empty());
    }

    #[test]
    fn timed_out_is_harmless() {
        assert!(is_harmless_read_error(ErrorKind::TimedOut));
    }

    #[test]
    fn would_block_is_harmless() {
        assert!(is_harmless_read_error(ErrorKind::WouldBlock));
    }

    #[test]
    fn broken_pipe_is_not_harmless() {
        assert!(!is_harmless_read_error(ErrorKind::BrokenPipe));
    }

    #[test]
    fn other_is_not_harmless() {
        // EIO ("input/output error") from a vanished peer surfaces as `ErrorKind::Other` on Linux.
        assert!(!is_harmless_read_error(ErrorKind::Other));
    }
}
