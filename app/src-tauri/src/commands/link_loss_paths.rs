//! SC-07: every path that uses the port reports a link I/O error, so the session is torn down and
//! the screens stop showing "connected" — and a device that is merely silent never does that.
//! The motion pull and push are covered next to their scripted radio, in `motion_files`, and the
//! operating-hours paths in `ops`, the only file that may name its writers.

#[cfg(test)]
pub(crate) mod tests {
    use std::future::Future;
    use std::pin::Pin;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Arc;
    use std::time::{Duration, Instant};

    use acc_backend::sse::PowerCommandSink;
    use acc_core::date_override::SetOutcome;
    use acc_lan_web::host::HostEvent;
    use acc_link::fragment::HEADER_SIZE;
    use acc_link::{FragmentHeader, FragmentType};
    use acc_protocol::operating_hours::OperatingHoursSchedule;
    use acc_protocol::serializer::encode_power_ctrl;
    use acc_protocol::{BinaryCommand, BinaryPowerAction, HOST_ID};
    use acc_xbee::port::SerialLink;
    use acc_xbee::serial::DEFAULT_RESPONSE_TIMEOUT_MS;
    use acc_xbee::status_poll::PingResult;
    use acc_xbee::{SerialConfig, SerialError, SerialService, SystemClock};
    use tauri::test::{mock_app, MockRuntime};
    use tauri::Manager;
    use tokio::sync::broadcast;

    use super::super::device::{self, AnyLink};
    use super::super::motion_files::radio_support::{
        rf_data_from_tx_request, ManualClock, PeerLink,
    };
    use super::super::{date_override, files, motion_files};
    use crate::state::AppState;

    pub(crate) const DEVICE: i32 = 2;
    const PATH: &str = "Setting/A.TXT";

    /// When the cable comes out.
    #[derive(Clone, Copy)]
    pub(crate) enum Unplug {
        /// Never: every device is just silent.
        Never,
        /// Before the first request.
        Now,
        /// As the first request with this command goes out.
        On(BinaryCommand),
    }

    /// A local radio with no device answering on the air, until it is unplugged: then every write and
    /// read is a port error.
    struct Radio {
        /// Answers only the local radio's AT commands, which `connect` asks for.
        local: PeerLink,
        unplug_on: Option<u8>,
        unplugged: Arc<AtomicBool>,
        /// The local radio hangs while its adapter stays up: writes succeed, nothing comes back.
        hung: Arc<AtomicBool>,
    }

    impl Radio {
        fn check(&self, error: fn(std::io::Error) -> SerialError) -> Result<(), SerialError> {
            if self.unplugged.load(Ordering::SeqCst) {
                return Err(error(std::io::Error::other("peer gone")));
            }
            Ok(())
        }
    }

    impl SerialLink for Radio {
        fn write_frame(&mut self, data: &[u8]) -> Result<(), SerialError> {
            let request = rf_data_from_tx_request(data);
            if let Some(rf) = &request {
                let first = FragmentHeader::read_from(rf).is_some_and(|header| {
                    header.frame_type == FragmentType::Data as u8 && header.frag_idx == 0
                });
                if first && self.unplug_on == Some(rf[HEADER_SIZE + 2]) {
                    self.unplugged.store(true, Ordering::SeqCst);
                }
            }
            self.check(SerialError::Write)?;
            if self.hung.load(Ordering::SeqCst) {
                return Ok(());
            }
            match request {
                Some(_) => Ok(()),
                None => self.local.write_frame(data),
            }
        }

        fn read_chunk(&mut self, buf: &mut [u8]) -> Result<usize, SerialError> {
            self.check(SerialError::Read)?;
            let len = if self.hung.load(Ordering::SeqCst) {
                0
            } else {
                self.local.read_chunk(buf)?
            };
            if len == 0 {
                std::thread::sleep(Duration::from_millis(5));
            }
            Ok(len)
        }

        fn bytes_available(&mut self) -> Result<usize, SerialError> {
            self.check(SerialError::Read)?;
            Ok(0)
        }

        fn clear_buffers(&mut self) -> Result<(), SerialError> {
            Ok(())
        }
    }

    pub(crate) struct Rig {
        app: tauri::App<MockRuntime>,
        events: broadcast::Receiver<HostEvent>,
        hung: Arc<AtomicBool>,
        _dir: tempfile::TempDir,
    }

    impl Rig {
        /// Connected in real mode over a [`Radio`].
        pub(crate) async fn new(unplug: Unplug) -> Self {
            let dir = tempfile::tempdir().expect("a temp dir");
            let state = AppState::new(dir.path().to_path_buf());
            let unplugged = Arc::new(AtomicBool::new(false));
            let hung = Arc::new(AtomicBool::new(false));
            let radio = Radio {
                hung: Arc::clone(&hung),
                local: PeerLink::new(ManualClock::new()),
                unplug_on: match unplug {
                    Unplug::On(command) => Some(command.as_u8()),
                    Unplug::Never | Unplug::Now => None,
                },
                unplugged: Arc::clone(&unplugged),
            };
            let service = SerialService::new(
                SerialConfig {
                    virtual_mode: false,
                    response_timeout_ms: DEFAULT_RESPONSE_TIMEOUT_MS,
                },
                AnyLink::Scripted(Box::new(radio)),
                SystemClock::new(),
                Box::new(|| None),
            );
            state
                .live_serial
                .lock()
                .await
                .connect_with(|| Ok(service))
                .expect("the scripted radio connects");
            unplugged.store(matches!(unplug, Unplug::Now), Ordering::SeqCst);
            {
                let mut serial = state.serial.lock().unwrap();
                serial.virtual_mode = false;
                serial.connected = true;
            }
            let events = state.lan_events.subscribe();
            let app = mock_app();
            app.manage(state);
            Self {
                app,
                events,
                hung,
                _dir: dir,
            }
        }

        /// One status sweep over [`DEVICE`], which is off, and what the poll does after it.
        async fn silent_sweep(&self) {
            let state = self.state();
            let since = Instant::now();
            let pinged = crate::polling::poll_status_ping(&state, DEVICE as u8).await;
            assert!(matches!(pinged, Ok(PingResult::NoReply)), "{pinged:?}");
            crate::polling::check_local_radio(&state, since).await;
        }

        pub(crate) fn state(&self) -> tauri::State<'_, AppState> {
            self.app.state::<AppState>()
        }

        /// How many connection changes the phones were told of.
        fn connection_events(&mut self) -> usize {
            std::iter::from_fn(|| self.events.try_recv().ok())
                .filter(|event| matches!(event, HostEvent::Connection(_)))
                .count()
        }

        /// Whether the session was closed and announced, once.
        pub(crate) async fn link_was_lost(&mut self) -> bool {
            let announced = self.connection_events();
            let state = self.state();
            let connected = state.serial.lock().unwrap().connected;
            let open = state.live_serial.lock().await.service().is_some();
            !connected && !open && announced == 1
        }

        pub(crate) async fn assert_still_connected(&mut self) {
            assert_eq!(self.connection_events(), 0);
            let state = self.state();
            assert!(state.serial.lock().unwrap().connected);
            assert!(state.live_serial.lock().await.service().is_some());
        }
    }

    /// A week to send; what is in it does not matter to the port.
    fn schedule() -> OperatingHoursSchedule {
        OperatingHoursSchedule {
            store_id: String::new(),
            store_name: None,
            timezone: None,
            modified_at: None,
            days: Vec::new(),
            checksum: 0,
        }
    }

    /// One command that uses the port.
    #[derive(Debug, Clone, Copy)]
    enum Path {
        Motors,
        MotorState,
        Version,
        MoveMotor,
        FileList,
        FileRead,
        FileSave,
        FileVerify,
        MotionList,
        ScheduledSend,
        ScheduledRead,
        MotorPoll,
        ServerPower,
    }

    const PATHS: [Path; 13] = [
        Path::Motors,
        Path::MotorState,
        Path::Version,
        Path::MoveMotor,
        Path::FileList,
        Path::FileRead,
        Path::FileSave,
        Path::FileVerify,
        Path::MotionList,
        Path::ScheduledSend,
        Path::ScheduledRead,
        Path::MotorPoll,
        Path::ServerPower,
    ];

    pub(crate) fn text<T: serde::Serialize>(result: Result<T, String>) -> String {
        match result {
            Ok(value) => serde_json::to_string(&value).expect("serializes"),
            Err(message) => message,
        }
    }

    /// Runs `path` and returns what it answered, as text.
    async fn run(path: Path, rig: &Rig) -> String {
        let managed = || rig.state();
        let state = managed();
        let state: &AppState = &state;
        let device_id = DEVICE as u8;
        let name = PATH.to_owned();
        let content = "a".to_owned();
        match path {
            Path::Motors => text(device::motors(state, DEVICE).await),
            Path::MotorState => {
                text(device::device_get_motor_state(managed(), DEVICE, Vec::new()).await)
            }
            Path::Version => text(device::version(state, DEVICE).await),
            Path::MoveMotor => text(device::device_move_motor(managed(), DEVICE, 1, 2.0).await),
            Path::FileList => text(files::device_get_files(managed(), DEVICE).await),
            Path::FileRead => text(files::device_get_file(managed(), DEVICE, name, 0).await),
            Path::FileSave => {
                let token = state.file_save_guard.lock().unwrap().issue(DEVICE, PATH);
                text(files::device_save_file(managed(), DEVICE, name, content, token).await)
            }
            Path::FileVerify => {
                text(files::device_verify_file(managed(), DEVICE, name, content).await)
            }
            Path::MotionList => {
                text(motion_files::device_list_motion_files(managed(), DEVICE).await)
            }
            Path::ScheduledSend => {
                let schedule = schedule();
                let SetOutcome { ok, message, .. } =
                    date_override::job::send_week(state, device_id, &schedule).await;
                format!("{ok} {message}")
            }
            Path::ScheduledRead => {
                let read = date_override::scheduler::read_schedule(state, device_id).await;
                format!("{:?}", read.map(|_| ()))
            }
            Path::MotorPoll => {
                let polled = crate::polling::poll_motor_state(state, device_id).await;
                format!("{:?}", polled.map_err(|err| err.to_string()))
            }
            Path::ServerPower => {
                let sink = crate::background::SerialPowerSink::new(rig.app.handle().clone());
                let packet = encode_power_ctrl(HOST_ID, device_id, BinaryPowerAction::Reboot);
                let sent = sink.send_power_ctrl(DEVICE, packet).await;
                format!("{:?}", sent.map_err(|err| err.message))
            }
        }
    }

    /// What one command answered, pending.
    pub(crate) type Answer<'a> = Pin<Box<dyn Future<Output = String> + 'a>>;

    /// Unplugged before the command: the session is closed, once, and the command still says what
    /// the port said. Every path runs even when an earlier one fails, so the list of failures is
    /// whole.
    pub(crate) async fn assert_port_errors_close_the_session<P: Copy + std::fmt::Debug>(
        paths: &[P],
        run: for<'a> fn(P, &'a Rig) -> Answer<'a>,
    ) {
        let mut failures = Vec::new();
        for &path in paths {
            let mut rig = Rig::new(Unplug::Now).await;
            let answer = run(path, &rig).await;
            if !rig.link_was_lost().await {
                failures.push(format!("{path:?}: link loss not reported"));
            }
            if !answer.contains("serial write failed: peer gone")
                && !answer.contains("serial read failed: peer gone")
            {
                failures.push(format!("{path:?}: the port's message is gone: {answer}"));
            }
        }
        assert!(failures.is_empty(), "\n{}", failures.join("\n"));
    }

    /// A device that does not answer is not a lost link.
    pub(crate) fn assert_silence_keeps_the_session<P: Copy + std::fmt::Debug + Send>(
        paths: &[P],
        run: for<'a> fn(P, &'a Rig) -> Answer<'a>,
    ) {
        // One thread per path: each waits out its own timeouts.
        std::thread::scope(|scope| {
            let runs: Vec<_> = paths
                .iter()
                .map(|&path| {
                    let check = move || {
                        tokio::runtime::Runtime::new()
                            .expect("a runtime")
                            .block_on(async {
                                let mut rig = Rig::new(Unplug::Never).await;
                                let answer = run(path, &rig).await;
                                rig.assert_still_connected().await;
                                assert!(!answer.contains("peer gone"), "{path:?}: {answer}");
                            });
                    };
                    (path, scope.spawn(check))
                })
                .collect();
            for (path, handle) in runs {
                assert!(handle.join().is_ok(), "{path:?}");
            }
        });
    }

    fn boxed(path: Path, rig: &Rig) -> Answer<'_> {
        Box::pin(run(path, rig))
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_port_error_on_any_path_closes_the_session() {
        assert_port_errors_close_the_session(&PATHS, boxed).await;
    }

    #[test]
    fn a_silent_device_on_any_path_keeps_the_session() {
        assert_silence_keeps_the_session(&PATHS, boxed);
    }

    /// SC-09: no port error ever comes from a radio that has hung.
    #[tokio::test(flavor = "multi_thread")]
    async fn a_local_radio_that_stops_answering_is_a_lost_link_on_the_second_sweep() {
        let mut rig = Rig::new(Unplug::Never).await;
        rig.hung.store(true, Ordering::SeqCst);

        rig.silent_sweep().await;
        rig.assert_still_connected().await;

        rig.silent_sweep().await;
        assert!(rig.link_was_lost().await);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn devices_that_are_off_behind_a_live_radio_keep_the_session() {
        let mut rig = Rig::new(Unplug::Never).await;

        for _ in 0..3 {
            rig.silent_sweep().await;
        }

        rig.assert_still_connected().await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_port_error_on_the_local_radio_probe_closes_the_session() {
        let mut rig = Rig::new(Unplug::Now).await;

        crate::polling::check_local_radio(&rig.state(), Instant::now()).await;

        assert!(rig.link_was_lost().await);
    }

    #[tokio::test]
    async fn virtual_mode_is_never_given_up_on() {
        let dir = tempfile::tempdir().expect("a temp dir");
        let state = AppState::new(dir.path().to_path_buf());
        {
            let mut serial = state.serial.lock().unwrap();
            serial.virtual_mode = true;
            serial.connected = true;
        }

        for _ in 0..3 {
            crate::polling::check_local_radio(&state, Instant::now()).await;
        }

        assert!(state.serial.lock().unwrap().connected);
        assert!(state.live_serial.lock().await.service().is_some());
    }

    /// The server's power command goes out, and the cable comes out during the confirming PING.
    #[tokio::test(flavor = "multi_thread")]
    async fn a_port_error_on_the_re_ping_of_a_server_power_command_closes_the_session() {
        let mut rig = Rig::new(Unplug::On(BinaryCommand::Ping)).await;

        let answer = run(Path::ServerPower, &rig).await;

        assert_eq!(
            answer,
            "Err(\"No response from device to the power command.\")"
        );
        assert!(rig.link_was_lost().await);
    }
}
