//! SC-06: an urgent command (전체 정지, motion control, power) does not wait behind background work
//! on the one port, and 전체 정지 sends every Stop before it checks on any device.

#[cfg(test)]
pub(crate) mod tests {
    use std::collections::{HashSet, VecDeque};
    use std::future::Future;
    use std::sync::{Arc, Mutex};
    use std::time::Duration;

    use acc_backend::sse::PowerCommandSink;
    use acc_core::VirtualDeviceManager;
    use acc_lan_web::host::{Actor, StopAllOutcome};
    use acc_link::fragment::{done, HEADER_SIZE};
    use acc_link::{FragmentHeader, FragmentType};
    use acc_protocol::operating_hours::OperatingHoursSchedule;
    use acc_protocol::serializer::{encode_motion_ctrl, encode_power_ctrl};
    use acc_protocol::{BinaryCommand, BinaryMotionAction, BinaryPowerAction, HOST_ID};
    use acc_xbee::port::SerialLink;
    use acc_xbee::serial::DEFAULT_RESPONSE_TIMEOUT_MS;
    use acc_xbee::{SerialConfig, SerialError, SerialService, SystemClock};
    use tauri::test::{mock_app, MockRuntime};
    use tauri::{AppHandle, Manager};
    use tokio::task::JoinHandle;

    use super::super::device::{self, AnyLink};
    use super::super::motion_files::radio_support::{
        fragments_with_msg_id, rf_data_from_tx_request, rx_packet_frame, ManualClock, PeerLink,
        PEER_ADDRESS,
    };
    use super::super::{date_override, power};
    use crate::state::AppState;

    /// Every request that went out, in order: its command and the device it names.
    type Wire = Arc<Mutex<Vec<(BinaryCommand, u8)>>>;

    const STOP: BinaryCommand = BinaryCommand::MotionCtrl;
    const PING: BinaryCommand = BinaryCommand::Ping;
    /// The device the background work talks to; never in the roster.
    const OTHER: u8 = 9;

    /// Which devices misbehave.
    #[derive(Default)]
    struct Air {
        /// Answer nothing.
        silent: HashSet<u8>,
        /// Act on a MOTION_CTRL, but its DONE is lost.
        lost_done: HashSet<u8>,
        /// Never hear a MOTION_CTRL: no DONE, and they go on playing.
        deaf: HashSet<u8>,
        /// The cable comes out as this request goes out.
        unplug_on: Option<(BinaryCommand, u8)>,
    }

    /// Every device of a store behind one local radio. Each answers from its own address.
    struct Radio {
        /// Answers only the local radio's AT commands, which `connect` asks for.
        local: PeerLink,
        air: Air,
        devices: VirtualDeviceManager,
        wire: Wire,
        request: Vec<u8>,
        replies: u16,
        inbound: VecDeque<Vec<u8>>,
        unplugged: bool,
    }

    impl SerialLink for Radio {
        fn write_frame(&mut self, data: &[u8]) -> Result<(), SerialError> {
            let gone = || SerialError::Write(std::io::Error::other("peer gone"));
            if self.unplugged {
                return Err(gone());
            }
            let Some(rf) = rf_data_from_tx_request(data) else {
                return self.local.write_frame(data);
            };
            let Some(header) = FragmentHeader::read_from(&rf) else {
                return Ok(());
            };
            // The host's DONE for a reply is not a request.
            if header.frame_type != FragmentType::Data as u8 {
                return Ok(());
            }
            if header.frag_idx == 0 {
                self.request.clear();
            }
            self.request.extend_from_slice(&rf[HEADER_SIZE..]);
            if header.frag_idx + 1 != header.frag_cnt {
                return Ok(());
            }

            let request = std::mem::take(&mut self.request);
            let (target, command) = (request[1], BinaryCommand::from_u8(request[2]).unwrap());
            if self.air.unplug_on == Some((command, target)) {
                self.unplugged = true;
                return Err(gone());
            }
            self.wire.lock().unwrap().push((command, target));
            if self.air.silent.contains(&target)
                || (command == STOP && self.air.deaf.contains(&target))
            {
                return Ok(());
            }
            let source = PEER_ADDRESS + u64::from(target);
            if !(command == STOP && self.air.lost_done.contains(&target)) {
                self.inbound
                    .push_back(rx_packet_frame(&done::to_bytes(header.msg_id), source));
            }
            if let Some(reply) = self.devices.process_binary_command(&request) {
                // MOTION_CTRL and POWER_CTRL are answered by the DONE alone.
                if !matches!(
                    command,
                    BinaryCommand::MotionCtrl | BinaryCommand::PowerCtrl
                ) {
                    self.replies += 1;
                    for fragment in fragments_with_msg_id(&reply, self.replies) {
                        self.inbound.push_back(rx_packet_frame(&fragment, source));
                    }
                }
            }
            Ok(())
        }

        fn read_chunk(&mut self, buf: &mut [u8]) -> Result<usize, SerialError> {
            if self.unplugged {
                return Err(SerialError::Read(std::io::Error::other("peer gone")));
            }
            if let Some(frame) = self.inbound.pop_front() {
                buf[..frame.len()].copy_from_slice(&frame);
                return Ok(frame.len());
            }
            let len = self.local.read_chunk(buf)?;
            if len == 0 {
                std::thread::sleep(Duration::from_millis(5));
            }
            Ok(len)
        }

        fn clear_buffers(&mut self) -> Result<(), SerialError> {
            Ok(())
        }
    }

    struct Rig {
        app: tauri::App<MockRuntime>,
        wire: Wire,
        _dir: tempfile::TempDir,
    }

    impl Rig {
        /// Connected in real mode, with `roster` as (id, connected, playing).
        async fn new(roster: &[(u8, bool)], air: Air) -> Self {
            let dir = tempfile::tempdir().expect("a temp dir");
            let state = AppState::new(dir.path().to_path_buf());
            let wire = Wire::default();
            let mut devices = VirtualDeviceManager::with_clock(Box::new(|| 0));
            for &id in &air.deaf {
                devices.process_binary_command(&encode_motion_ctrl(
                    HOST_ID,
                    id,
                    BinaryMotionAction::Play,
                    None,
                ));
            }
            let radio = Radio {
                local: PeerLink::new(ManualClock::new()),
                air,
                devices,
                wire: Arc::clone(&wire),
                request: Vec::new(),
                replies: 0,
                inbound: VecDeque::new(),
                unplugged: false,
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
            {
                let mut serial = state.serial.lock().unwrap();
                serial.virtual_mode = false;
                serial.connected = true;
            }
            state.device_roster.replace(
                roster
                    .iter()
                    .map(|&(id, is_connected)| acc_core::Device {
                        is_connected,
                        ..acc_core::Device::new(i32::from(id))
                    })
                    .collect(),
            );
            let app = mock_app();
            app.manage(state);
            Self {
                app,
                wire,
                _dir: dir,
            }
        }

        fn state(&self) -> tauri::State<'_, AppState> {
            self.app.state::<AppState>()
        }

        fn wire(&self) -> Vec<(BinaryCommand, u8)> {
            self.wire.lock().unwrap().clone()
        }

        /// Runs `job` on its own task, over the app's state.
        fn spawn<F, T>(&self, job: impl FnOnce(AppHandle<MockRuntime>) -> F) -> JoinHandle<T>
        where
            F: Future<Output = T> + Send + 'static,
            T: Send + 'static,
        {
            tokio::spawn(job(self.app.handle().clone()))
        }

        fn stop_all(&self) -> JoinHandle<StopAllOutcome> {
            self.spawn(|app| async move {
                crate::lan_web::stop_all(&app.state::<AppState>(), Actor::Pc)
                    .await
                    .expect("connected")
            })
        }

        fn background(&self, work: Background) -> JoinHandle<()> {
            self.spawn(move |app| async move {
                let state = app.state::<AppState>();
                match work {
                    Background::StatusPoll => {
                        crate::polling::poll_status_ping(&state, OTHER)
                            .await
                            .unwrap();
                    }
                    Background::MotorPoll => {
                        crate::polling::poll_motor_state(&state, OTHER)
                            .await
                            .unwrap();
                    }
                    Background::ScheduledRead => {
                        let _ = date_override::scheduler::read_schedule(&state, OTHER).await;
                    }
                    Background::ScheduledSend => {
                        let schedule = OperatingHoursSchedule {
                            store_id: String::new(),
                            store_name: None,
                            timezone: None,
                            modified_at: None,
                            days: Vec::new(),
                            checksum: 0,
                        };
                        date_override::job::send_week(&state, OTHER, &schedule).await;
                    }
                }
            })
        }
    }

    /// The port's work nobody is waiting for.
    #[derive(Debug, Clone, Copy)]
    enum Background {
        StatusPoll,
        MotorPoll,
        ScheduledRead,
        ScheduledSend,
    }

    impl Background {
        const ALL: [Self; 4] = [
            Self::StatusPoll,
            Self::MotorPoll,
            Self::ScheduledRead,
            Self::ScheduledSend,
        ];

        fn request(self) -> (BinaryCommand, u8) {
            let command = match self {
                Self::StatusPoll => PING,
                Self::MotorPoll => BinaryCommand::GetMotorState,
                Self::ScheduledRead => BinaryCommand::GetFile,
                Self::ScheduledSend => BinaryCommand::SetOperateTime,
            };
            (command, OTHER)
        }
    }

    /// Long enough for a spawned task to reach the port's queue.
    async fn queued() {
        tokio::time::sleep(Duration::from_millis(100)).await;
    }

    async fn finished<T>(task: JoinHandle<T>) -> T {
        tokio::time::timeout(Duration::from_secs(20), task)
            .await
            .expect("finished")
            .expect("did not panic")
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn stop_all_sends_every_stop_before_it_checks_on_any_device() {
        let air = Air {
            silent: HashSet::from([2]),
            ..Air::default()
        };
        let rig = Rig::new(&[(1, true), (2, true), (3, true)], air).await;

        let outcome = finished(rig.stop_all()).await;

        assert_eq!(
            rig.wire(),
            [
                (STOP, 1),
                (STOP, 2),
                (STOP, 3),
                (PING, 1),
                (PING, 2),
                (PING, 3)
            ]
        );
        assert_eq!((outcome.succeeded, outcome.failed), (vec![1, 3], vec![2]));
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn stop_all_reports_each_device_as_its_own_stop_and_re_ping_say() {
        let air = Air {
            silent: HashSet::from([2]),
            lost_done: HashSet::from([3]),
            deaf: HashSet::from([4]),
            ..Air::default()
        };
        let roster = [(1, true), (2, false), (3, true), (4, true), (5, true)];
        let rig = Rig::new(&roster, air).await;

        let outcome = finished(rig.stop_all()).await;

        // Stop order (connected first). 3 stopped though its DONE was lost; 4 still plays.
        assert_eq!(outcome.succeeded, [1, 3, 5]);
        assert_eq!(outcome.failed, [4, 2]);
    }

    /// Background work that asks for the port while 전체 정지 is running.
    #[tokio::test(flavor = "multi_thread")]
    async fn background_work_waits_until_stop_all_is_over() {
        let mut failures = Vec::new();
        for work in Background::ALL {
            let rig = Rig::new(&[(1, true), (2, true)], Air::default()).await;
            let state = rig.state();
            // Another command has the port, so what follows queues in this order.
            let port = state.live_serial.lock().await;
            let stop = rig.stop_all();
            queued().await;
            let background = rig.background(work);
            queued().await;
            drop(port);
            finished(stop).await;
            finished(background).await;

            let expected = [(STOP, 1), (STOP, 2), (PING, 1), (PING, 2), work.request()];
            let wire = rig.wire();
            if !wire.starts_with(&expected) {
                failures.push(format!("{work:?}: {wire:?}"));
            }
        }
        assert!(failures.is_empty(), "\n{}", failures.join("\n"));
    }

    /// The urgent commands a single click sends.
    #[derive(Debug, Clone, Copy)]
    enum Urgent {
        Stop,
        Play,
        Power,
        ServerPower,
    }

    /// Background work already in the port's queue when the urgent command arrives.
    #[tokio::test(flavor = "multi_thread")]
    async fn an_urgent_command_goes_ahead_of_background_work_already_queued() {
        let mut failures = Vec::new();
        for urgent in [
            Urgent::Stop,
            Urgent::Play,
            Urgent::Power,
            Urgent::ServerPower,
        ] {
            for work in Background::ALL {
                let rig = Rig::new(&[(1, true)], Air::default()).await;
                let state = rig.state();
                power::relay_unlock(&state, 1);
                let port = state.live_serial.lock().await;
                let background = rig.background(work);
                queued().await;
                let command = rig.spawn(move |app| async move {
                    let state = app.state::<AppState>();
                    match urgent {
                        Urgent::Stop | Urgent::Play => {
                            let action = if matches!(urgent, Urgent::Stop) {
                                "Stop"
                            } else {
                                "Play"
                            };
                            device::motion_control(&state, 1, action, None)
                                .await
                                .unwrap();
                        }
                        Urgent::Power => {
                            power::power_ctrl(&state, 1, "Off").await.unwrap();
                        }
                        Urgent::ServerPower => {
                            let sink = crate::background::SerialPowerSink::new(app.clone());
                            let packet = encode_power_ctrl(HOST_ID, 1, BinaryPowerAction::Off);
                            sink.send_power_ctrl(1, packet).await.unwrap();
                        }
                    }
                });
                queued().await;
                drop(port);
                finished(command).await;
                finished(background).await;

                let first = match urgent {
                    Urgent::Stop | Urgent::Play => (STOP, 1),
                    Urgent::Power | Urgent::ServerPower => (BinaryCommand::PowerCtrl, 1),
                };
                let wire = rig.wire();
                if wire.first() != Some(&first) || !wire.contains(&work.request()) {
                    failures.push(format!("{urgent:?} against {work:?}: {wire:?}"));
                }
            }
        }
        assert!(failures.is_empty(), "\n{}", failures.join("\n"));
    }

    /// 전체 정지 is urgent between two devices too, when the port is free; and a caller that gives up
    /// half way must not leave the background waiting for ever.
    #[tokio::test(flavor = "multi_thread")]
    async fn stop_all_keeps_the_background_off_until_it_ends_even_by_being_dropped() {
        let rig = Rig::new(&[(1, true), (2, true)], Air::default()).await;
        let state = rig.state();
        // A command for device 2 has its turn, so 전체 정지 stops at device 2 with the port free.
        let (_, turn) = state.lan_commands.enqueue(2, &Actor::Pc, true).unwrap();
        let turn = turn.lock().await;
        let stop = rig.stop_all();
        queued().await;
        let poll = rig.background(Background::MotorPoll);
        queued().await;
        let sent_while_parked = rig.wire().contains(&Background::MotorPoll.request());

        stop.abort();
        assert!(stop.await.unwrap_err().is_cancelled());
        drop(turn);
        finished(poll).await;

        assert!(!sent_while_parked, "{:?}", rig.wire());
        assert!(rig.wire().contains(&Background::MotorPoll.request()));
    }

    /// Counted from before the wait for the port; overlapping commands each count.
    #[tokio::test(flavor = "multi_thread")]
    async fn an_urgent_command_counts_while_it_waits_and_each_one_counts() {
        let rig = Rig::new(&[(1, true)], Air::default()).await;
        let state = rig.state();
        let first = state.urgent.begin();
        let second = state.urgent.begin();
        let works: Vec<_> = Background::ALL.map(|work| rig.background(work)).into();
        queued().await;
        drop(first);
        queued().await;
        assert!(state.urgent.pending());
        assert_eq!(rig.wire(), [], "nothing while one is left");
        drop(second);
        for work in works {
            finished(work).await;
        }
        for work in Background::ALL {
            assert!(rig.wire().contains(&work.request()), "{work:?}");
        }

        let port = state.live_serial.lock().await;
        let stop = rig.spawn(|app| async move {
            device::motion_control(&app.state::<AppState>(), 1, "Stop", None).await
        });
        queued().await;
        assert!(state.urgent.pending(), "a Stop still waiting for the port");
        drop(port);
        finished(stop).await.unwrap();
        assert!(!state.urgent.pending());
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn an_urgent_command_that_fails_stops_counting() {
        for command in [STOP, BinaryCommand::PowerCtrl] {
            let air = Air {
                unplug_on: Some((command, 1)),
                ..Air::default()
            };
            let rig = Rig::new(&[(1, true)], air).await;
            let state = rig.state();
            // A locked relay is refused before it reaches the port.
            power::relay_unlock(&state, 1);
            if command == STOP {
                let stopped = device::motion_control(&state, 1, "Stop", None).await;
                assert!(stopped.unwrap_err().contains("peer gone"));
            } else {
                let off = power::power_ctrl(&state, 1, "Off").await;
                assert!(off.unwrap_err().contains("peer gone"));
            }
            assert!(!state.urgent.pending(), "{command:?}");
            // And again with no connection left.
            assert!(device::motion_control(&state, 1, "Play", None)
                .await
                .is_err());
            assert!(power::power_ctrl(&state, 1, "Off").await.is_err());
            let sink = crate::background::SerialPowerSink::new(rig.app.handle().clone());
            let packet = encode_power_ctrl(HOST_ID, 1, BinaryPowerAction::Off);
            assert!(sink.send_power_ctrl(1, packet).await.is_err());
            assert!(!state.urgent.pending(), "{command:?}");
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_link_lost_during_stop_all_fails_the_rest_without_sending() {
        let air = Air {
            unplug_on: Some((STOP, 2)),
            ..Air::default()
        };
        let rig = Rig::new(&[(1, true), (2, true), (3, true)], air).await;

        let outcome = finished(rig.stop_all()).await;

        // Device 1 took its Stop, but nothing can check on it any more.
        assert_eq!(rig.wire(), [(STOP, 1)]);
        assert_eq!(
            (outcome.succeeded, outcome.failed),
            (Vec::new(), vec![1, 2, 3])
        );
        let state = rig.state();
        assert!(!state.serial.lock().unwrap().connected);
        assert!(state.live_serial.lock().await.service().is_none());
        // The background is let through again, and finds no connection.
        assert!(!state.urgent.pending());
        finished(rig.background(Background::MotorPoll)).await;
    }
}
