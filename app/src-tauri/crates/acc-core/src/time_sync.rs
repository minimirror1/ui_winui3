//! SNTP time sync: the 48-byte packet and the correction the app keeps instead of touching the
//! PC clock.
//!
//! Port of `legacy-winui/.../Core/Utilities/SntpPacket.cs` (RFC 4330) and
//! `legacy-winui/.../Infrastructure/NetworkTimeService.cs`. The packet half is pure arithmetic
//! and fully tested; the service half is tested through an injected transport, the same seam
//! the MSTest suite uses.
//!
//! Two pieces of the C# service are deliberately not here:
//!
//! - **`Start(TimeSpan)`**, the `System.Threading.Timer` that re-syncs hourly.
//!   `migration-status.md` §9 assigns the periodic sync to a Tauri background task, which is
//!   Phase 10; this type only knows how to sync *once*, on demand.
//! - **`StatusChanged`**, the .NET event. The frontend will subscribe to a Tauri event instead
//!   (`time://sync-status`), so the caller emits after [`NetworkTimeService::synchronize`]
//!   returns and reads [`NetworkTimeService::status`] for the payload.
//!
//! [`NetworkTimeService::synchronize`] is also blocking rather than `async`: the only I/O is one
//! UDP round trip with a 3-second timeout, and the caller already has to be on a worker thread
//! for the serial stack. That keeps `tokio` out of this crate.

use std::net::UdpSocket;
use std::sync::Mutex;
use std::time::Duration;

use chrono::{DateTime, TimeDelta, Utc};

/// `SntpPacket.PacketSize`.
pub const PACKET_SIZE: usize = 48;

/// `SntpPacket.ReceiveTimestampOffset` — T2, when the server received the request.
pub const RECEIVE_TIMESTAMP_OFFSET: usize = 32;

/// `SntpPacket.TransmitTimestampOffset` — T3, when the server sent the reply.
pub const TRANSMIT_TIMESTAMP_OFFSET: usize = 40;

/// `NetworkTimeService.DefaultServers`, in the order they are tried.
pub const DEFAULT_SERVERS: [&str; 3] = ["time.windows.com", "pool.ntp.org", "time.google.com"];

/// `NetworkTimeService.NtpPort`.
pub const NTP_PORT: u16 = 123;

/// `NetworkTimeService.RequestTimeout`.
pub const REQUEST_TIMEOUT: Duration = Duration::from_secs(3);

/// 2^32, the scale of an NTP timestamp's fractional word.
const FRACTION_SCALE: f64 = 4_294_967_296.0;

/// Why a response was not usable. The text matches C# verbatim, because it reaches the operator
/// through [`TimeSyncStatus::last_error`].
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum SntpError {
    /// Fewer than [`PACKET_SIZE`] bytes came back.
    #[error("Response too short: {0} bytes.")]
    ResponseTooShort(usize),
    /// The mode field is not 4 (server).
    #[error("Not a server response (mode={0}).")]
    NotAServerResponse(u8),
    /// Stratum 0 is a kiss-of-death, and above 15 is unsynchronized.
    #[error("Invalid stratum {0} (kiss-of-death or unsynchronized).")]
    InvalidStratum(u8),
    /// T3 is all zeroes, so the server never stamped the reply.
    #[error("Transmit timestamp is zero.")]
    ZeroTransmitTimestamp,
}

/// `SntpPacket.NtpEpoch` — 1900-01-01T00:00:00Z.
fn ntp_epoch() -> DateTime<Utc> {
    DateTime::from_timestamp(-2_208_988_800, 0).expect("the NTP epoch is a valid timestamp")
}

/// `SntpPacket.BuildRequest` — a client-mode request with every timestamp left at zero.
pub fn build_request() -> [u8; PACKET_SIZE] {
    let mut packet = [0u8; PACKET_SIZE];
    packet[0] = 0x23; // LI=0, VN=4, Mode=3 (client)
    packet
}

/// `SntpPacket.WriteTimestamp`.
///
/// As in C#, the seconds word is truncated into 32 bits, so this is correct until the NTP era
/// rolls over in 2036.
///
/// # Panics
///
/// If `buffer` has fewer than 8 bytes after `offset`.
pub fn write_timestamp(buffer: &mut [u8], offset: usize, time: DateTime<Utc>) {
    let total_seconds = seconds_since_ntp_epoch(time);
    let seconds = total_seconds as u32;
    let fraction = ((total_seconds - total_seconds.floor()) * FRACTION_SCALE) as u32;

    buffer[offset..offset + 4].copy_from_slice(&seconds.to_be_bytes());
    buffer[offset + 4..offset + 8].copy_from_slice(&fraction.to_be_bytes());
}

/// `SntpPacket.ReadTimestamp`.
///
/// # Panics
///
/// If `buffer` has fewer than 8 bytes after `offset`.
pub fn read_timestamp(buffer: &[u8], offset: usize) -> DateTime<Utc> {
    let seconds = u32::from_be_bytes(
        buffer[offset..offset + 4]
            .try_into()
            .expect("a 4-byte slice"),
    );
    let fraction = u32::from_be_bytes(
        buffer[offset + 4..offset + 8]
            .try_into()
            .expect("a 4-byte slice"),
    );

    // C# folds both words into one `double` and calls `AddSeconds`; keeping the whole seconds
    // exact and scaling only the fraction avoids losing resolution at 4e9 seconds.
    let nanos = (f64::from(fraction) / FRACTION_SCALE * 1e9) as i64;
    ntp_epoch() + TimeDelta::seconds(i64::from(seconds)) + TimeDelta::nanoseconds(nanos)
}

/// `SntpPacket.TryParseCorrection` — `correction = ((T2−T1) + (T3−T4)) / 2`, the standard NTP
/// offset formula, which assumes the round-trip delay is symmetric.
pub fn parse_correction(
    response: &[u8],
    request_sent_utc: DateTime<Utc>,
    response_received_utc: DateTime<Utc>,
) -> Result<TimeDelta, SntpError> {
    if response.len() < PACKET_SIZE {
        return Err(SntpError::ResponseTooShort(response.len()));
    }

    let mode = response[0] & 0x07;
    if mode != 4 {
        return Err(SntpError::NotAServerResponse(mode));
    }

    let stratum = response[1];
    if !(1..=15).contains(&stratum) {
        return Err(SntpError::InvalidStratum(stratum));
    }

    if response[TRANSMIT_TIMESTAMP_OFFSET..TRANSMIT_TIMESTAMP_OFFSET + 8]
        .iter()
        .all(|byte| *byte == 0)
    {
        return Err(SntpError::ZeroTransmitTimestamp);
    }

    let t2 = read_timestamp(response, RECEIVE_TIMESTAMP_OFFSET);
    let t3 = read_timestamp(response, TRANSMIT_TIMESTAMP_OFFSET);
    Ok(((t2 - request_sent_utc) + (t3 - response_received_utc)) / 2)
}

/// `(time - NtpEpoch).TotalSeconds`.
fn seconds_since_ntp_epoch(time: DateTime<Utc>) -> f64 {
    let delta = time - ntp_epoch();
    delta
        .num_microseconds()
        .map_or_else(|| delta.num_seconds() as f64, |micros| micros as f64 / 1e6)
}

/// `TimeSyncStatus` — a snapshot of where the clock correction stands.
///
/// With [`TimeSyncStatus::is_synchronized`] false, [`NetworkTimeService::utc_now`] is the PC
/// clock unchanged.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TimeSyncStatus {
    /// Whether any server has ever answered.
    pub is_synchronized: bool,
    /// The server that last answered.
    pub synced_server: Option<String>,
    /// Corrected time at the moment of the last successful sync.
    pub last_sync_utc: Option<DateTime<Utc>>,
    /// Server UTC minus PC UTC. Zero until the first success.
    pub correction: TimeDelta,
    /// The last failure, `"{server}: {reason}"`. Kept alongside a stale success.
    pub last_error: Option<String>,
}

impl Default for TimeSyncStatus {
    /// `new(false, null, null, TimeSpan.Zero, null)` — the field initialiser in C#.
    fn default() -> Self {
        Self {
            is_synchronized: false,
            synced_server: None,
            last_sync_utc: None,
            correction: TimeDelta::zero(),
            last_error: None,
        }
    }
}

impl TimeSyncStatus {
    /// [`Self::last_sync_utc`] as RFC 3339, for callers (the Tauri command boundary) that cannot
    /// depend on `chrono` directly.
    pub fn last_sync_utc_rfc3339(&self) -> Option<String> {
        self.last_sync_utc.map(|instant| instant.to_rfc3339())
    }

    /// [`Self::correction`] in fractional seconds, signed — `+` means the server clock runs
    /// ahead of the PC clock.
    pub fn correction_seconds(&self) -> f64 {
        self.correction.num_milliseconds() as f64 / 1000.0
    }
}

/// `Func<string, byte[], CancellationToken, Task<byte[]>>` — sends `request` to `server` and
/// returns the reply, or a message for [`TimeSyncStatus::last_error`].
pub type SntpTransport = Box<dyn Fn(&str, &[u8]) -> Result<Vec<u8>, String> + Send + Sync>;

/// `Func<DateTimeOffset>` — the PC clock, injectable so tests can pin it.
pub type Clock = Box<dyn Fn() -> DateTime<Utc> + Send + Sync>;

/// `NetworkTimeService` — the current time according to a trusted internet time server.
///
/// Holds only a correction; the PC clock is never written.
pub struct NetworkTimeService {
    servers: Vec<String>,
    transport: SntpTransport,
    clock: Clock,
    state: Mutex<TimeSyncStatus>,
}

impl NetworkTimeService {
    /// The three-argument C# constructor, which is what the tests use.
    pub fn new(servers: Vec<String>, transport: SntpTransport, clock: Clock) -> Self {
        Self {
            servers,
            transport,
            clock,
            state: Mutex::new(TimeSyncStatus::default()),
        }
    }

    /// The parameterless C# constructor: [`DEFAULT_SERVERS`], [`udp_transport`], the PC clock.
    pub fn with_default_servers() -> Self {
        Self::new(
            DEFAULT_SERVERS
                .iter()
                .map(|server| (*server).to_owned())
                .collect(),
            Box::new(udp_transport),
            Box::new(Utc::now),
        )
    }

    /// `UtcNow` — the PC clock plus the stored correction, so the PC clock before any sync.
    pub fn utc_now(&self) -> DateTime<Utc> {
        let correction = self.state.lock().expect("poisoned").correction;
        (self.clock)() + correction
    }

    /// `Status`.
    pub fn status(&self) -> TimeSyncStatus {
        self.state.lock().expect("poisoned").clone()
    }

    /// `SynchronizeAsync` — tries each server in order and stops at the first usable reply.
    ///
    /// When every server fails, the previous correction stays in place and only
    /// [`TimeSyncStatus::last_error`] changes; the app would rather keep a stale correction than
    /// fall back to an unsynchronized clock.
    pub fn synchronize(&self) -> bool {
        let mut last_error = None;

        for server in &self.servers {
            let request = build_request();
            let request_sent_utc = (self.clock)();
            let response = match (self.transport)(server, &request) {
                Ok(response) => response,
                Err(error) => {
                    last_error = Some(format!("{server}: {error}"));
                    continue;
                }
            };
            let response_received_utc = (self.clock)();

            match parse_correction(&response, request_sent_utc, response_received_utc) {
                Ok(correction) => {
                    let mut state = self.state.lock().expect("poisoned");
                    *state = TimeSyncStatus {
                        is_synchronized: true,
                        synced_server: Some(server.clone()),
                        last_sync_utc: Some((self.clock)() + correction),
                        correction,
                        last_error: None,
                    };
                    return true;
                }
                Err(error) => last_error = Some(format!("{server}: {error}")),
            }
        }

        self.state.lock().expect("poisoned").last_error = last_error;
        false
    }
}

/// `NetworkTimeService.SendSntpRequestAsync` — one UDP round trip to port [`NTP_PORT`].
///
/// Blocking, with [`REQUEST_TIMEOUT`] covering the reply (C# also applies it to the DNS lookup
/// and the send, which `std` cannot). No test exercises this: it needs the network.
pub fn udp_transport(server: &str, request: &[u8]) -> Result<Vec<u8>, String> {
    let socket = UdpSocket::bind("0.0.0.0:0").map_err(|error| error.to_string())?;
    socket
        .set_read_timeout(Some(REQUEST_TIMEOUT))
        .map_err(|error| error.to_string())?;
    socket
        .connect((server, NTP_PORT))
        .map_err(|error| error.to_string())?;
    socket.send(request).map_err(|error| error.to_string())?;

    let mut buffer = [0u8; PACKET_SIZE];
    let read = socket
        .recv(&mut buffer)
        .map_err(|error| error.to_string())?;
    Ok(buffer[..read].to_vec())
}
