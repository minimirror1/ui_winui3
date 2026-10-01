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
            // reports TimedOut on Windows and either TimedOut or an empty read on Linux.
            Err(err) if err.kind() == ErrorKind::TimedOut => Ok(0),
            Err(err) => {
                let err = SerialError::Read(err);
                tracing::error!(error = %err, "link: port error");
                Err(err)
            }
        }
    }

    fn clear_buffers(&mut self) -> Result<(), SerialError> {
        self.port.clear(ClearBuffer::All).map_err(|err| {
            let err = SerialError::Clear(err);
            tracing::error!(error = %err, "link: port error");
            err
        })
    }
}

/// `SerialPortWrapper.GetPortNames` — port names, or an empty list when enumeration fails.
#[must_use]
pub fn list_ports() -> Vec<String> {
    serialport::available_ports()
        .map(|ports| ports.into_iter().map(|port| port.port_name).collect())
        .unwrap_or_default()
}
