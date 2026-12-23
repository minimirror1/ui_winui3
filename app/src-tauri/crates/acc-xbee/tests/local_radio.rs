//! SC-09: a local XBee that stops answering while its USB adapter stays up raises no OS error.
//! It has to be told apart from every device simply being switched off.

mod support;

use std::collections::VecDeque;
use std::io;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use acc_xbee::builder::build_frame;
use acc_xbee::frame::frame_type;
use acc_xbee::parser::{FrameParser, ParseEvent};
use acc_xbee::port::{SerialLink, READ_TIMEOUT_MS};
use acc_xbee::{Clock, SerialConfig, SerialError, SerialService, XBeeService};
use support::ManualClock;

/// The local radio and nothing else: no device is on the air.
#[derive(Default)]
struct Module {
    answers_at: bool,
    /// Sends a TX Status for every request it puts on the air.
    reports_tx: bool,
    /// A port that hands back what was written to it.
    echoes: bool,
    unplugged: bool,
    /// AT commands still to be ignored before `answers_at` applies.
    ignore_at: usize,
    at_commands: usize,
    inbound: VecDeque<Vec<u8>>,
}

struct Link {
    module: Arc<Mutex<Module>>,
    clock: ManualClock,
}

impl SerialLink for Link {
    fn write_frame(&mut self, data: &[u8]) -> Result<(), SerialError> {
        let mut module = self.module.lock().unwrap();
        if module.unplugged {
            return Err(SerialError::Write(io::Error::other("peer gone")));
        }
        if module.echoes {
            module.inbound.push_back(data.to_vec());
        }
        for event in FrameParser::new().process_bytes(data) {
            let ParseEvent::Frame(frame) = event else {
                continue;
            };
            let frame_id = frame.data[0];
            if frame.frame_type == frame_type::AT_COMMAND {
                module.at_commands += 1;
                if module.ignore_at > 0 {
                    module.ignore_at -= 1;
                } else if module.answers_at {
                    let mut response = vec![frame_type::AT_COMMAND_RESPONSE, frame_id];
                    response.extend_from_slice(&frame.data[1..3]);
                    response.extend_from_slice(&[0, 0x00, 0x13, 0xA2, 0x00]);
                    module.inbound.push_back(build_frame(&response));
                }
            } else if frame.frame_type == frame_type::TX_REQUEST && module.reports_tx {
                let status = [0x8B, frame_id, 0xFF, 0xFE, 0, 0, 0];
                module.inbound.push_back(build_frame(&status));
            }
        }
        Ok(())
    }

    fn read_chunk(&mut self, buf: &mut [u8]) -> Result<usize, SerialError> {
        if let Some(chunk) = self.module.lock().unwrap().inbound.pop_front() {
            buf[..chunk.len()].copy_from_slice(&chunk);
            return Ok(chunk.len());
        }
        // The protocol's deadlines run on the manual clock, the AT wait on the real one.
        self.clock.sleep_ms(READ_TIMEOUT_MS);
        std::thread::sleep(Duration::from_millis(1));
        Ok(0)
    }

    fn clear_buffers(&mut self) -> Result<(), SerialError> {
        Ok(())
    }
}

type Service = SerialService<Link, ManualClock>;

fn service(module: Module, virtual_mode: bool) -> (Service, Arc<Mutex<Module>>) {
    let module = Arc::new(Mutex::new(module));
    let clock = ManualClock::new();
    let link = Link {
        module: Arc::clone(&module),
        clock: clock.clone(),
    };
    let config = SerialConfig {
        virtual_mode,
        response_timeout_ms: 2_000,
    };
    let mut service = SerialService::new(config, link, clock, Box::new(|| None));
    service.connect().expect("connects");
    (service, module)
}

fn healthy() -> Module {
    Module {
        answers_at: true,
        ..Module::default()
    }
}

/// The radio stops saying anything; writes to it still succeed.
fn hang(module: &Mutex<Module>) {
    let mut module = module.lock().unwrap();
    module.answers_at = false;
    module.reports_tx = false;
    module.inbound.clear();
}

/// One status sweep over a device that is off; whether the radio was then given up on.
async fn silent_sweep(service: &mut Service) -> bool {
    let since = Instant::now();
    assert!(service
        .ping_device(2)
        .await
        .expect("no port error")
        .is_none());
    service
        .local_radio_lost(since)
        .await
        .expect("no port error")
}

fn at_commands(module: &Mutex<Module>) -> usize {
    module.lock().unwrap().at_commands
}

#[tokio::test]
async fn a_radio_that_answers_nothing_is_lost_on_the_second_sweep() {
    let (mut service, module) = service(healthy(), false);
    hang(&module);
    let asked = at_commands(&module);

    assert!(!silent_sweep(&mut service).await, "one miss is not enough");
    assert!(silent_sweep(&mut service).await);
    assert_eq!(at_commands(&module), asked + 2, "one probe a sweep");
}

#[tokio::test]
async fn a_radio_that_answers_at_is_kept_however_long_the_devices_are_off() {
    let (mut service, module) = service(healthy(), false);
    let asked = at_commands(&module);

    for sweep in 0..20 {
        assert!(!silent_sweep(&mut service).await, "sweep {sweep}");
    }
    assert_eq!(at_commands(&module), asked + 20);
}

/// A radio that only fails the AT reads still reports what it put on the air.
#[tokio::test]
async fn a_tx_status_is_proof_of_life_and_nothing_is_asked() {
    let (mut service, module) = service(
        Module {
            reports_tx: true,
            ..Module::default()
        },
        false,
    );
    let asked = at_commands(&module);

    for sweep in 0..5 {
        assert!(!silent_sweep(&mut service).await, "sweep {sweep}");
    }
    assert_eq!(at_commands(&module), asked);
}

#[tokio::test]
async fn an_answered_probe_between_two_misses_starts_the_count_again() {
    let (mut service, module) = service(healthy(), false);

    hang(&module);
    assert!(!silent_sweep(&mut service).await);
    module.lock().unwrap().answers_at = true;
    assert!(!silent_sweep(&mut service).await);
    hang(&module);
    assert!(!silent_sweep(&mut service).await, "the first miss again");
    assert!(silent_sweep(&mut service).await);
}

/// A device's reply reaches the host as a frame from the radio, in a sweep or in any command.
#[tokio::test]
async fn anything_heard_between_two_misses_starts_the_count_again() {
    let (mut service, module) = service(healthy(), false);

    hang(&module);
    assert!(!silent_sweep(&mut service).await);
    module.lock().unwrap().reports_tx = true;
    service.ping_device(2).await.expect("no port error");
    hang(&module);
    assert!(!silent_sweep(&mut service).await, "the first miss again");
    assert!(silent_sweep(&mut service).await);
}

#[tokio::test]
async fn an_echo_of_what_was_written_is_not_the_radio_answering() {
    let (mut service, module) = service(healthy(), false);
    hang(&module);
    module.lock().unwrap().echoes = true;

    assert!(!silent_sweep(&mut service).await);
    assert!(silent_sweep(&mut service).await);
}

#[tokio::test]
async fn virtual_mode_asks_nothing() {
    let (mut service, module) = service(Module::default(), true);

    for _ in 0..3 {
        assert!(!service.local_radio_lost(Instant::now()).await.unwrap());
    }
    assert_eq!(at_commands(&module), 0);
}

#[tokio::test]
async fn a_port_error_during_the_probe_is_returned() {
    let (mut service, module) = service(healthy(), false);
    module.lock().unwrap().unplugged = true;

    let result = service.local_radio_lost(Instant::now()).await;

    assert!(matches!(result, Err(SerialError::Write(_))), "{result:?}");
}

fn initialize(module: Module) -> (u64, usize) {
    let module = Arc::new(Mutex::new(module));
    let clock = ManualClock::new();
    let link = Link {
        module: Arc::clone(&module),
        clock: clock.clone(),
    };
    let address = XBeeService::new(link, clock)
        .initialize()
        .expect("a silent radio is not a connect failure");
    (address, at_commands(&module))
}

#[test]
fn an_address_that_could_not_be_read_is_read_once_more() {
    let (address, asked) = initialize(Module {
        ignore_at: 1,
        ..healthy()
    });

    assert_ne!(address, 0);
    assert_eq!(asked, 3, "SH unanswered, then SH and SL");
}

#[derive(Clone, Default)]
struct Log(Arc<Mutex<Vec<u8>>>);

impl io::Write for Log {
    fn write(&mut self, data: &[u8]) -> io::Result<usize> {
        self.0.lock().unwrap().extend_from_slice(data);
        Ok(data.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

#[test]
fn a_radio_with_no_address_still_connects_with_one_warning() {
    let log = Log::default();
    let writer = log.clone();
    let subscriber = tracing_subscriber::fmt()
        .with_writer(move || writer.clone())
        .finish();

    let (address, asked) =
        tracing::subscriber::with_default(subscriber, || initialize(Module::default()));

    assert_eq!(address, 0);
    assert_eq!(asked, 2, "SH twice; SL is not asked for without SH");
    let text = String::from_utf8(log.0.lock().unwrap().clone()).unwrap();
    assert_eq!(
        text.matches("did not report its address").count(),
        1,
        "{text}"
    );
    assert!(text.contains("acc::comm"), "{text}");
}