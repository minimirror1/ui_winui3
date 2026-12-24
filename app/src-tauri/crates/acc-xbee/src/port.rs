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
/// `serialport` has a single timeout for both directions, so [`SerialPortLink`] holds
/// [`READ_TIMEOUT_MS`] and switches to this value only while writing a frame. A full-size frame
/// clocks out in ~45 ms at 115200 baud, but a USB stall can exceed 100 ms, and Windows reports
/// an expired write as a short count rather than an error, which ends up as link loss.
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

/// A real serial port: 115200 8N1, no flow control, [`READ_TIMEOUT_MS`] timeout except while
/// writing ([`WRITE_TIMEOUT_MS`]).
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
        let write_failed = |err: std::io::Error| {
            let err = SerialError::Write(err);
            tracing::error!(error = %err, "link: port error");
            err
        };

        // Without the longer timeout nothing is written, and it is reported as a write failure.
        self.port
            .set_timeout(Duration::from_millis(WRITE_TIMEOUT_MS))
            .map_err(|err| write_failed(err.into()))?;
        // Never resend: part of a failed frame may already be on the wire.
        let written = self.port.write_all(data);
        // A failed restore only slows idle reads until a later write restores it, so it must
        // not replace the write's own result.
        if let Err(err) = self
            .port
            .set_timeout(Duration::from_millis(READ_TIMEOUT_MS))
        {
            tracing::warn!(error = %err, "link: could not restore the read timeout");
        }
        written.map_err(write_failed)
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

/// What the OS says each USB serial port is (its product name, else its maker), by port name.
/// Ports with nothing to say are left out. For telling cables apart; no port is hidden.
#[must_use]
pub fn port_descriptions() -> Vec<(String, String)> {
    serialport::available_ports()
        .unwrap_or_default()
        .into_iter()
        .filter_map(|port| match port.port_type {
            serialport::SerialPortType::UsbPort(usb) => usb
                .product
                .or(usb.manufacturer)
                .map(|description| (port.port_name, description)),
            _ => None,
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use std::collections::VecDeque;
    use std::sync::{Arc, Mutex};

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

    #[derive(Debug, PartialEq)]
    enum Call {
        SetTimeout(u64),
        Write(Vec<u8>),
    }

    /// A port that records `set_timeout` and `write` calls; every other method is unused.
    #[derive(Default)]
    struct MockPort {
        calls: Arc<Mutex<Vec<Call>>>,
        /// Results for successive `write` calls; once empty, a write takes the whole buffer.
        writes: VecDeque<std::io::Result<usize>>,
        /// The `set_timeout` value, in milliseconds, that fails.
        failing_timeout_ms: Option<u64>,
    }

    impl Write for MockPort {
        fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
            self.calls.lock().unwrap().push(Call::Write(buf.to_vec()));
            self.writes.pop_front().unwrap_or(Ok(buf.len()))
        }
        fn flush(&mut self) -> std::io::Result<()> {
            unimplemented!()
        }
    }

    impl Read for MockPort {
        fn read(&mut self, _: &mut [u8]) -> std::io::Result<usize> {
            unimplemented!()
        }
    }

    impl SerialPort for MockPort {
        fn set_timeout(&mut self, timeout: Duration) -> serialport::Result<()> {
            let ms = timeout.as_millis() as u64;
            self.calls.lock().unwrap().push(Call::SetTimeout(ms));
            if self.failing_timeout_ms == Some(ms) {
                return Err(serialport::Error::new(
                    serialport::ErrorKind::Io(ErrorKind::Other),
                    "set_timeout failed",
                ));
            }
            Ok(())
        }
        fn name(&self) -> Option<String> {
            unimplemented!()
        }
        fn baud_rate(&self) -> serialport::Result<u32> {
            unimplemented!()
        }
        fn data_bits(&self) -> serialport::Result<DataBits> {
            unimplemented!()
        }
        fn flow_control(&self) -> serialport::Result<serialport::FlowControl> {
            unimplemented!()
        }
        fn parity(&self) -> serialport::Result<Parity> {
            unimplemented!()
        }
        fn stop_bits(&self) -> serialport::Result<StopBits> {
            unimplemented!()
        }
        fn timeout(&self) -> Duration {
            unimplemented!()
        }
        fn set_baud_rate(&mut self, _: u32) -> serialport::Result<()> {
            unimplemented!()
        }
        fn set_data_bits(&mut self, _: DataBits) -> serialport::Result<()> {
            unimplemented!()
        }
        fn set_flow_control(&mut self, _: serialport::FlowControl) -> serialport::Result<()> {
            unimplemented!()
        }
        fn set_parity(&mut self, _: Parity) -> serialport::Result<()> {
            unimplemented!()
        }
        fn set_stop_bits(&mut self, _: StopBits) -> serialport::Result<()> {
            unimplemented!()
        }
        fn write_request_to_send(&mut self, _: bool) -> serialport::Result<()> {
            unimplemented!()
        }
        fn write_data_terminal_ready(&mut self, _: bool) -> serialport::Result<()> {
            unimplemented!()
        }
        fn read_clear_to_send(&mut self) -> serialport::Result<bool> {
            unimplemented!()
        }
        fn read_data_set_ready(&mut self) -> serialport::Result<bool> {
            unimplemented!()
        }
        fn read_ring_indicator(&mut self) -> serialport::Result<bool> {
            unimplemented!()
        }
        fn read_carrier_detect(&mut self) -> serialport::Result<bool> {
            unimplemented!()
        }
        fn bytes_to_read(&self) -> serialport::Result<u32> {
            unimplemented!()
        }
        fn bytes_to_write(&self) -> serialport::Result<u32> {
            unimplemented!()
        }
        fn clear(&self, _: ClearBuffer) -> serialport::Result<()> {
            unimplemented!()
        }
        fn try_clone(&self) -> serialport::Result<Box<dyn SerialPort>> {
            unimplemented!()
        }
        fn set_break(&self) -> serialport::Result<()> {
            unimplemented!()
        }
        fn clear_break(&self) -> serialport::Result<()> {
            unimplemented!()
        }
    }

    const FRAME: &[u8] = &[0x7E, 1, 2, 3, 4];

    /// Writes [`FRAME`] through `port` and returns the outcome with the calls it saw.
    fn write_through(port: MockPort) -> (Result<(), SerialError>, Vec<Call>) {
        let calls = Arc::clone(&port.calls);
        let mut link = SerialPortLink {
            port: Box::new(port),
            port_name: "mock".to_owned(),
        };
        let result = link.write_frame(FRAME);
        let calls = std::mem::take(&mut *calls.lock().unwrap());
        (result, calls)
    }

    fn write_error_kind(result: Result<(), SerialError>) -> ErrorKind {
        match result {
            Err(SerialError::Write(err)) => err.kind(),
            other => panic!("expected SerialError::Write, got {other:?}"),
        }
    }

    fn set_write_timeout() -> Call {
        Call::SetTimeout(WRITE_TIMEOUT_MS)
    }

    fn set_read_timeout() -> Call {
        Call::SetTimeout(READ_TIMEOUT_MS)
    }

    #[test]
    fn write_uses_the_write_timeout_then_restores_the_read_timeout() {
        let (result, calls) = write_through(MockPort::default());

        assert!(result.is_ok());
        assert_eq!(
            calls,
            [
                set_write_timeout(),
                Call::Write(FRAME.to_vec()),
                set_read_timeout()
            ]
        );
    }

    #[test]
    fn failed_write_is_reported_once_and_restores_the_read_timeout() {
        let (result, calls) = write_through(MockPort {
            writes: VecDeque::from([Err(ErrorKind::BrokenPipe.into())]),
            ..MockPort::default()
        });

        assert_eq!(write_error_kind(result), ErrorKind::BrokenPipe);
        assert_eq!(
            calls,
            [
                set_write_timeout(),
                Call::Write(FRAME.to_vec()),
                set_read_timeout()
            ]
        );
    }

    #[test]
    fn partial_write_never_sends_the_frame_again() {
        // What Windows reports when the write timeout expires: a short count, then nothing.
        let (result, calls) = write_through(MockPort {
            writes: VecDeque::from([Ok(2), Ok(0)]),
            ..MockPort::default()
        });

        assert_eq!(write_error_kind(result), ErrorKind::WriteZero);
        assert_eq!(
            calls,
            [
                set_write_timeout(),
                Call::Write(FRAME.to_vec()),
                Call::Write(FRAME[2..].to_vec()),
                set_read_timeout()
            ]
        );
    }

    #[test]
    fn nothing_is_written_if_the_write_timeout_cannot_be_set() {
        let (result, calls) = write_through(MockPort {
            failing_timeout_ms: Some(WRITE_TIMEOUT_MS),
            ..MockPort::default()
        });

        assert_eq!(write_error_kind(result), ErrorKind::Other);
        assert_eq!(calls, [set_write_timeout()]);
    }

    #[test]
    fn failed_restore_does_not_fail_a_successful_write() {
        let (result, calls) = write_through(MockPort {
            failing_timeout_ms: Some(READ_TIMEOUT_MS),
            ..MockPort::default()
        });

        assert!(result.is_ok());
        assert_eq!(calls.last(), Some(&set_read_timeout()));
    }

    #[test]
    fn failed_restore_does_not_mask_the_write_error() {
        let (result, _) = write_through(MockPort {
            writes: VecDeque::from([Err(ErrorKind::BrokenPipe.into())]),
            failing_timeout_ms: Some(READ_TIMEOUT_MS),
            ..MockPort::default()
        });

        assert_eq!(write_error_kind(result), ErrorKind::BrokenPipe);
    }
}
