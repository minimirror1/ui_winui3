//! The `ISerialService` singleton's *lifetime*: one built-and-connected [`SerialService`] held
//! across calls, instead of one built per call.
//!
//! C# registers the service as a DI singleton (`App.xaml.cs`
//! `AddSingleton<ISerialService, SerialService>()`), so `ConnectAsync` opens the port once and
//! every later command — IPC, status sweep, motor sweep — rides that same open port until
//! `Disconnect`. The Tauri layer had no equivalent: `serial_connect` only probed the port (open,
//! drop) and each command built a throwaway service over a freshly opened `SerialPortLink`.
//! On Windows that loses the race against COM exclusivity; everywhere it re-runs the `SH`/`SL`
//! handshake per command and throws away the radio's parser/session state.
//!
//! [`SerialSession`] is the missing holder and nothing else: it owns at most one service, drops
//! the old one before building a new one (as `ConnectAsync` calls `Disconnect` first), and hands
//! out `&mut` to whoever holds it. It is deliberately lock-free and I/O-free — the app layer
//! wraps it in the one mutex that serialises access to the single physical port, and supplies
//! the "open the port" closure.

use crate::blocking::run_blocking;
use crate::clock::Clock;
use crate::error::SerialError;
use crate::port::SerialLink;
use crate::serial::SerialService;

/// Holds the live [`SerialService`], or nothing while disconnected.
pub struct SerialSession<L: SerialLink, C: Clock> {
    service: Option<SerialService<L, C>>,
}

impl<L: SerialLink, C: Clock + Clone> Default for SerialSession<L, C> {
    fn default() -> Self {
        Self::new()
    }
}

impl<L: SerialLink, C: Clock + Clone> SerialSession<L, C> {
    /// A session holding nothing — `IsConnected == false`.
    #[must_use]
    pub fn new() -> Self {
        Self { service: None }
    }

    /// `ISerialService.IsConnected` — `false` while nothing is held, the held service's own
    /// answer otherwise.
    #[must_use]
    pub fn is_connected(&self) -> bool {
        self.service
            .as_ref()
            .is_some_and(SerialService::is_connected)
    }

    /// The held service. `None` is "not connected" — the caller's command fails there rather
    /// than opening a port of its own.
    #[must_use]
    pub fn service(&self) -> Option<&SerialService<L, C>> {
        self.service.as_ref()
    }

    /// The held service, for the caller to drive.
    #[must_use]
    pub fn service_mut(&mut self) -> Option<&mut SerialService<L, C>> {
        self.service.as_mut()
    }

    /// `ConnectAsync` — drop whatever was held, then build and [`SerialService::connect`] a new
    /// service.
    ///
    /// `build` is the caller's "open the port" step, run *after* the previous link is dropped so
    /// a reconnect to the same port does not have to beat its own handle to it (C#'s
    /// `ConnectAsync` opens with `Disconnect()` already called). A failing build or a failing
    /// connect leaves the session empty rather than restoring the old service: the old port is
    /// closed by then, and C#'s `ConnectAsync` likewise ends disconnected when it throws.
    ///
    /// Opening a real port and the `SH`/`SL` read in [`SerialService::connect`] block (up to
    /// [`AT_COMMAND_TIMEOUT_MS`](crate::transport::AT_COMMAND_TIMEOUT_MS) each), so the whole
    /// step runs through [`run_blocking`] and an async caller does not tie up a Tokio worker.
    pub fn connect_with<F>(&mut self, build: F) -> Result<(), SerialError>
    where
        F: FnOnce() -> Result<SerialService<L, C>, SerialError>,
    {
        run_blocking(|| {
            self.disconnect();

            let mut service = build()?;
            service.connect()?;
            self.service = Some(service);
            Ok(())
        })
    }

    /// `Disconnect` — stand the held service down and drop it, which closes the port (the link
    /// owns it; see [`SerialPortLink`](crate::port::SerialPortLink)). A session holding nothing
    /// is already disconnected, so this is idempotent.
    pub fn disconnect(&mut self) {
        if let Some(mut service) = self.service.take() {
            service.disconnect();
        }
    }
}
