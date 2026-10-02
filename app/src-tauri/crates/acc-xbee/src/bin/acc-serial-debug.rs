//! `acc-serial-debug` — the unattended Linux serial debug entry for the ACC serial stack.
//!
//! Run it from `app/src-tauri` (the Cargo workspace root, which is where `-p` resolves):
//!
//! ```text
//! cargo run -p acc-xbee --bin acc-serial-debug -- /tmp/ttyVD0
//! ```
//!
//! `argv[1]` is the port; omitted it defaults to [`DEFAULT_PORT`]. The port is opened for real
//! at [`DEFAULT_BAUD_RATE`] 8N1 with **virtual mode off**, so this talks to whatever is on the
//! other end — a radio, or a pty-backed device simulator. It then PINGs [`DEVICES`] and prints
//! one line per device, exits 0 when all three answered and non-zero with the reason on stderr
//! otherwise. Every line is flushed, so a `tail -f` of the redirected output keeps up.
//!
//! The bytes are the application's: [`SerialSession::connect_with`] + [`SerialService`] is what
//! `commands::serial::serial_connect` and `commands::device::new_service` build, down through
//! `XBeeService`'s `acc-link` fragment routing and `acc-protocol`'s PING/PONG codec. The one
//! difference from the app is the `PingTimeSource`: this bin sends a payload-less PING, because
//! the app's optional local-time payload comes from the settings file and the SNTP-corrected
//! clock, neither of which exists outside the GUI process.
//!
//! This bin lives on `acc-xbee` because the GUI package cannot be built here:
//! `animatronics-control-center` pulls `tauri-build` → `glib-sys`, whose build script needs
//! `pkg-config` and the GTK/WebKit headers. The crates under `crates/` — the whole serial path —
//! do build and run on Linux.

use std::io::{self, Write};
use std::process::ExitCode;

use acc_protocol::deserializer::parse_pong_response;
use acc_protocol::BinaryCommand;
use acc_xbee::port::DEFAULT_BAUD_RATE;
use acc_xbee::serial::ok_payload;
use acc_xbee::{SerialConfig, SerialPortLink, SerialService, SerialSession, SystemClock};

/// Port used when `argv[1]` is omitted: the pty the device simulator serves.
const DEFAULT_PORT: &str = "/tmp/ttyVD0";

/// The device ids to PING.
const DEVICES: [u8; 3] = [1, 2, 3];

/// The concrete service this bin drives: a real port and the real clock.
type DebugService = SerialService<SerialPortLink, SystemClock>;

/// Print and flush, so a log tail sees each line as it happens rather than at exit.
fn line(text: &str) {
    println!("{text}");
    let _ = io::stdout().flush();
}

/// `PingDeviceAsync`'s request and response, kept as the raw PONG fields instead of projected
/// onto a `Device` — `init_state` and the undefined-state byte do not survive that projection.
async fn ping(service: &mut DebugService, device_id: u8) -> Result<String, String> {
    let packet = service
        .build_request_packet(device_id, BinaryCommand::Ping)
        .ok_or_else(|| format!("device {device_id}: PING has no request builder"))?;

    let response = service
        .send_binary_query_with_source(device_id, BinaryCommand::Ping, &packet)
        .await
        .map_err(|err| format!("device {device_id}: PING failed: {err}"))?
        .ok_or_else(|| format!("device {device_id}: no response within the PING timeout"))?;

    let payload = ok_payload(&response.data, BinaryCommand::Pong).ok_or_else(|| {
        format!(
            "device {device_id}: reply is not a successful PONG ({:02x?})",
            response.data
        )
    })?;
    let status = parse_pong_response(&payload)
        .map_err(|err| format!("device {device_id}: PONG payload: {err}"))?;

    let state = status
        .ping_state()
        .map(|state| format!("{state:?}"))
        .unwrap_or_else(|| format!("raw {:#04x}", status.state));
    Ok(format!(
        "device {device_id}: PONG ok  state={state}  init={:#04x}  pos_ms={}  total_ms={}  power={}  error={}  radio={:016X}",
        status.init_state,
        status.current_ms,
        status.total_ms,
        status.power_status,
        status.has_error,
        response.source_address,
    ))
}

async fn run(port: &str) -> Result<(), String> {
    let mut session: SerialSession<SerialPortLink, SystemClock> = SerialSession::new();
    // `connect_with` opens the port and runs `SerialService::connect`, which is where the
    // ClearBuffers + parser reset + AT `SH`/`SL` address read happen — the app's connect step.
    session
        .connect_with(|| {
            let link = SerialPortLink::open(port, DEFAULT_BAUD_RATE)?;
            Ok(SerialService::new(
                SerialConfig {
                    virtual_mode: false,
                    ..SerialConfig::default()
                },
                link,
                SystemClock::new(),
                Box::new(|| None),
            ))
        })
        .map_err(|err| format!("connect {port} failed: {err}"))?;

    let service = session
        .service_mut()
        .ok_or("connect reported success but the session holds no service")?;

    line(&format!(
        "os={}  port={port}  baud={DEFAULT_BAUD_RATE} 8N1  virtual_mode=off",
        std::env::consts::OS
    ));
    line(&format!(
        "radio={:016X}  (AT SH/SL)",
        service.xbee().address64()
    ));

    for device_id in DEVICES {
        line(&ping(service, device_id).await?);
    }
    Ok(())
}

fn main() -> ExitCode {
    let port = std::env::args()
        .nth(1)
        .unwrap_or_else(|| DEFAULT_PORT.to_owned());

    // Only the per-device gate is async; one current-thread runtime is the whole executor this
    // needs, and `acc-xbee` already depends on tokio's `rt`/`sync`/`time`.
    let runtime = match tokio::runtime::Builder::new_current_thread()
        .enable_time()
        .build()
    {
        Ok(runtime) => runtime,
        Err(err) => {
            eprintln!("acc-serial-debug: tokio runtime: {err}");
            return ExitCode::FAILURE;
        }
    };

    match runtime.block_on(run(&port)) {
        Ok(()) => ExitCode::SUCCESS,
        Err(err) => {
            eprintln!("acc-serial-debug: {err}");
            ExitCode::FAILURE
        }
    }
}
