//! The production push against the VD simulator over a radio link that loses, damages, delays and
//! drops frames: what each reliability level survives, and what it costs.
//!
//! The device is VD's own `vd-serve` binary, not a mock written here, so both ends of the
//! protocol are the real ones. VD lives in another repository; these tests run only where
//! `ACC_VD_SERVE` names its binary, and say so when they are skipped:
//!
//! ```text
//! ACC_VD_SERVE=/path/to/vd-serve cargo test -p animatronics-control-center --lib radio_tests
//! ACC_VD_SERVE=... cargo test ... --lib radio_tests -- --ignored --nocapture   # the full tables
//! ```
//!
//! Most run in virtual time (`vd-serve --lockstep`): a transfer of minutes takes seconds, the same
//! seed loses the same frames every time, and the UART is modelled at 115200 baud, one byte after
//! the other. One runs in real time over a pseudo-terminal and the real serial port code.

#[cfg(test)]
mod tests {
    use std::collections::VecDeque;
    use std::io::{Read, Write};
    use std::path::PathBuf;
    use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};

    use acc_xbee::frame::BROADCAST_ADDRESS_64;
    use acc_xbee::port::SerialLink;
    use acc_xbee::serial::DEFAULT_RESPONSE_TIMEOUT_MS;
    use acc_xbee::{SerialConfig, SerialError, SerialPortLink, SerialService};
    use std::sync::atomic::AtomicU64;
    use std::sync::Arc;

    use acc_protocol::serializer::encode_reboot;
    use acc_xbee::{FrameBuilder, TxRequestFrame};
    use tauri::test::{mock_app, MockRuntime};
    use tauri::Listener;

    use acc_link::{FragmentHeader, FragmentType};

    use super::super::radio_support::{
        dest64_from_tx_request, fragments_with_msg_id, rf_data_from_tx_request, rx_packet_frame,
        ManualClock, PeerLink,
    };
    use super::super::*;
    use crate::commands::device::{AnyLink, AppClock};

    const DEVICE: u8 = 2;
    const PATH: &str = "Motion/show_01.bin";

    /// One byte at 115200 baud, 8N1, in nanoseconds.
    const BYTE_NS: u64 = 86_806;
    /// How often VD is stepped when nothing arrives. Its own loop wakes up every millisecond, but only
    /// the TX Status of a unicast is worth stepping it that often for.
    const TICK_US: u64 = 5_000;
    const FINE_TICK_US: u64 = 1_000;
    /// How long after a unicast its TX Status may be expected.
    const TX_STATUS_WINDOW_US: u64 = 40_000;

    fn vd_serve() -> Option<PathBuf> {
        let path = std::env::var_os("ACC_VD_SERVE").map(PathBuf::from);
        match &path {
            None => eprintln!("skipped: ACC_VD_SERVE does not name a vd-serve binary"),
            Some(path) => assert!(path.is_file(), "ACC_VD_SERVE: no file {}", path.display()),
        }
        path
    }

    /// File contents that differ from chunk to chunk and hold every byte API mode 2 escapes.
    fn show(len: usize) -> Vec<u8> {
        let mut state = 0x9E37_79B9_u32;
        (0..len)
            .map(|_| {
                state ^= state << 13;
                state ^= state >> 17;
                state ^= state << 5;
                state as u8
            })
            .collect()
    }

    struct Vd(Child);

    impl Vd {
        fn spawn(mut command: Command) -> Self {
            Self(command.spawn().expect("vd-serve starts"))
        }
    }

    impl Drop for Vd {
        fn drop(&mut self) {
            let _ = self.0.kill();
            let _ = self.0.wait();
        }
    }

    /// What a test does to a [`LockstepLink`] while a push is using it, and what it counts there.
    #[derive(Default)]
    struct Tap {
        /// Bytes the host has written to its radio.
        written: AtomicU64,
        /// Nothing the host sends gets out any more.
        dead: AtomicBool,
        /// Where each fragment of a request went.
        fragments: std::sync::Mutex<Vec<u64>>,
        /// Frames for the host to hear next that VD did not send.
        forged: std::sync::Mutex<Vec<Vec<u8>>>,
        /// Have the device rebooted, by a `CMD_REBOOT` ahead of the next frame.
        reboot: AtomicBool,
    }

    /// The serial cable to a VD in virtual time. Bytes take their UART time in both directions, and VD
    /// is stepped whenever the host waits.
    struct LockstepLink {
        clock: AppClock,
        to_vd: ChildStdin,
        from_vd: ChildStdout,
        /// Bytes on their way to the radio, with the time the last of them arrives.
        outgoing: VecDeque<(u64, Vec<u8>)>,
        /// Bytes on their way to the host, likewise.
        incoming: VecDeque<(u64, Vec<u8>)>,
        host_line_free_us: u64,
        vd_line_free_us: u64,
        vd_now_us: u64,
        fine_until_us: u64,
        tap: Arc<Tap>,
        _vd: Vd,
    }

    impl LockstepLink {
        fn start(vd_serve: &PathBuf, faults: &[String], clock: AppClock) -> Self {
            Self::tapped(vd_serve, &[DEVICE], faults, clock, Arc::default())
        }

        fn tapped(
            vd_serve: &PathBuf,
            devices: &[u8],
            faults: &[String],
            clock: AppClock,
            tap: Arc<Tap>,
        ) -> Self {
            let mut command = Command::new(vd_serve);
            let devices: Vec<String> = devices.iter().map(u8::to_string).collect();
            command
                .args(["--lockstep", "--devices", &devices.join(",")])
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::null());
            for fault in faults {
                command.args(["--fault", fault]);
            }
            let mut vd = Vd::spawn(command);
            Self {
                to_vd: vd.0.stdin.take().expect("piped"),
                from_vd: vd.0.stdout.take().expect("piped"),
                vd_now_us: clock.now_us(),
                clock,
                outgoing: VecDeque::new(),
                incoming: VecDeque::new(),
                host_line_free_us: 0,
                vd_line_free_us: 0,
                fine_until_us: 0,
                tap,
                _vd: vd,
            }
        }

        fn step(&mut self, now_us: u64, bytes: &[u8]) {
            let mut request = (now_us / 1_000).to_le_bytes().to_vec();
            request.extend_from_slice(&(bytes.len() as u32).to_le_bytes());
            request.extend_from_slice(bytes);
            self.to_vd.write_all(&request).expect("vd-serve reads");
            self.to_vd.flush().expect("vd-serve reads");
            let mut len = [0; 4];
            self.from_vd.read_exact(&mut len).expect("vd-serve answers");
            let mut reply = vec![0; u32::from_le_bytes(len) as usize];
            self.from_vd
                .read_exact(&mut reply)
                .expect("vd-serve answers");
            if !reply.is_empty() {
                let start = self.vd_line_free_us.max(now_us);
                self.vd_line_free_us = start + reply.len() as u64 * BYTE_NS / 1_000;
                self.incoming.push_back((self.vd_line_free_us, reply));
            }
        }

        fn tick_us(&self) -> u64 {
            if self.vd_now_us < self.fine_until_us {
                FINE_TICK_US
            } else {
                TICK_US
            }
        }

        /// Lets VD live up to `until_us`.
        fn run_vd(&mut self, until_us: u64) {
            for frame in std::mem::take(&mut *self.tap.forged.lock().unwrap()) {
                self.incoming.push_front((0, frame));
            }
            loop {
                let tick = self.vd_now_us + self.tick_us();
                match self.outgoing.front() {
                    Some((at, _)) if *at <= until_us && *at <= tick => {
                        let (at, bytes) = self.outgoing.pop_front().expect("just seen");
                        self.vd_now_us = self.vd_now_us.max(at);
                        self.step(self.vd_now_us, &bytes);
                    }
                    _ if tick <= until_us => {
                        self.vd_now_us = tick;
                        self.step(tick, &[]);
                    }
                    _ => return,
                }
            }
        }
    }

    impl SerialLink for LockstepLink {
        /// Returns once the bytes have left, as a port without a driver buffer would.
        fn write_frame(&mut self, data: &[u8]) -> Result<(), SerialError> {
            let now = self.clock.now_us();
            self.host_line_free_us =
                self.host_line_free_us.max(now) + data.len() as u64 * BYTE_NS / 1_000;
            if let (Some(dest), Some(rf)) = (dest64_from_tx_request(data), rf_data_from_tx_request(data)) {
                if dest != BROADCAST_ADDRESS_64 {
                    self.fine_until_us = self.host_line_free_us + TX_STATUS_WINDOW_US;
                }
                if rf[1] == FragmentType::Data as u8 {
                    self.tap.fragments.lock().unwrap().push(dest);
                }
            }
            self.tap.written.fetch_add(data.len() as u64, Ordering::Relaxed);
            if self.tap.reboot.load(Ordering::Relaxed) {
                if let Some(address) = dest64_from_tx_request(data) {
                    self.tap.reboot.store(false, Ordering::Relaxed);
                    let request = encode_reboot(HOST_ID, DEVICE).expect("one device");
                    let [fragment] = &fragments_with_msg_id(&request, 60_000)[..] else {
                        panic!("a reboot fits one fragment");
                    };
                    // A poor link loses some of them; the board is deaf to those after the first.
                    for _ in 0..6 {
                        let frame = FrameBuilder::new().build_tx_request(&TxRequestFrame {
                            dest_address64: address,
                            rf_data: fragment.clone(),
                            ..TxRequestFrame::default()
                        });
                        self.outgoing
                            .push_back((self.host_line_free_us, frame.bytes));
                    }
                }
            }
            if !self.tap.dead.load(Ordering::Relaxed) {
                self.outgoing
                    .push_back((self.host_line_free_us, data.to_vec()));
            }
            self.clock.sleep_us(self.host_line_free_us - now);
            Ok(())
        }

        fn read_chunk(&mut self, buf: &mut [u8]) -> Result<usize, SerialError> {
            for wait in [0, self.tick_us()] {
                self.clock.sleep_us(wait);
                let now = self.clock.now_us();
                self.run_vd(now);
                if let Some((at, bytes)) = self.incoming.front_mut() {
                    if *at <= now {
                        let len = bytes.len().min(buf.len());
                        buf[..len].copy_from_slice(&bytes[..len]);
                        bytes.drain(..len);
                        if bytes.is_empty() {
                            self.incoming.pop_front();
                        }
                        return Ok(len);
                    }
                }
            }
            Ok(0)
        }

        fn bytes_available(&mut self) -> Result<usize, SerialError> {
            let now = self.clock.now_us();
            self.run_vd(now);
            Ok(self
                .incoming
                .iter()
                .take_while(|(at, _)| *at <= now)
                .map(|(_, bytes)| bytes.len())
                .sum())
        }

        fn clear_buffers(&mut self) -> Result<(), SerialError> {
            self.incoming.clear();
            Ok(())
        }
    }

    /// How one push went.
    #[derive(Debug, Clone, PartialEq, Eq)]
    struct Run {
        success: bool,
        outcome: String,
        /// Virtual or real milliseconds from the call to its result.
        ms: u64,
        /// Commands sent again.
        resends: u32,
        /// Fragments put on the air again because the device NACKed them.
        nacked_fragments: u32,
        transferred: u32,
    }

    async fn push_through(
        app: &AppHandle<MockRuntime>,
        link: AnyLink,
        clock: AppClock,
        bytes: &[u8],
        profile: PushProfile,
    ) -> (Run, AppState, tempfile::TempDir) {
        let dir = tempfile::tempdir().expect("a temp dir");
        let state = AppState::new(dir.path().to_path_buf());
        let service = SerialService::new(
            SerialConfig {
                virtual_mode: false,
                response_timeout_ms: DEFAULT_RESPONSE_TIMEOUT_MS,
            },
            link,
            clock.clone(),
            Box::new(|| None),
        );
        state
            .live_serial
            .lock()
            .await
            .connect_with(|| Ok(service))
            .expect("VD's radio answers");

        let started = clock.now_us();
        let mut progress = TransferProgress::new(i32::from(DEVICE), PATH, Some(bytes.len() as u32));
        let dto = push_motion_file(
            app,
            &state,
            i32::from(DEVICE),
            bytes,
            profile,
            None,
            &mut progress,
        )
        .await
        .expect("the port works");
        if dto.success {
            assert!(dto.matched);
            assert_eq!(
                crc32_iso_hdlc(bytes),
                dto.device_crc32,
                "the device's own CRC32"
            );
        }
        let nacked_fragments = {
            let session = state.live_serial.lock().await;
            let service = session.service().expect("still connected");
            service.xbee().retransmitted_fragments()
        };
        let run = Run {
            success: dto.success,
            outcome: dto.outcome.unwrap_or_default(),
            ms: (clock.now_us() - started) / 1_000,
            resends: progress.retries,
            nacked_fragments,
            transferred: progress.transferred_bytes,
        };
        (run, state, dir)
    }

    /// A radio link for VD to simulate: its `rf=` settings without the seed.
    #[derive(Clone, Copy)]
    struct Air {
        name: &'static str,
        rf: &'static str,
    }

    const CLEAN: Air = Air {
        name: "clean",
        rf: "",
    };
    /// One frame in five lost, some damaged or refused by a busy channel, and up to 40 ms of jitter.
    const POOR: Air = Air {
        name: "poor",
        rf: "loss:200,corrupt:10,truncate:5,cca:20,jitter:40",
    };
    const VERY_POOR: Air = Air {
        name: "very poor",
        rf: "loss:300,corrupt:20,truncate:10,cca:30,jitter:60",
    };
    /// 10 % loss, and nothing at all gets through for 3 s of every 15.
    const FADES: Air = Air {
        name: "fades",
        rf: "loss:100,jitter:40,fade:15000/3000",
    };
    /// A frame holds the air for 40 ms and the radio queues six: faster than that and it drops them.
    const BUSY: Air = Air {
        name: "busy air",
        rf: "loss:50,jitter:20,air:40/6",
    };

    /// Pushes `len` bytes at `level` in virtual time, once per seed, several at a time.
    fn simulate(
        vd: &PathBuf,
        air: Air,
        level: u8,
        len: usize,
        seeds: std::ops::Range<u64>,
    ) -> Vec<Run> {
        let profile = PushProfile::for_level(level).expect("a level");
        let bytes = show(len);
        let next = std::sync::atomic::AtomicU64::new(seeds.start);
        let mut runs: Vec<(u64, Run)> = std::thread::scope(|scope| {
            let workers = std::thread::available_parallelism()
                .map_or(4, usize::from)
                .min(12);
            let handles: Vec<_> = (0..workers)
                .map(|_| {
                    scope.spawn(|| {
                        let app = mock_app();
                        let mut done = Vec::new();
                        loop {
                            let seed = next.fetch_add(1, Ordering::Relaxed);
                            if seed >= seeds.end {
                                return done;
                            }
                            let faults = if air.rf.is_empty() {
                                Vec::new()
                            } else {
                                vec![format!("rf={},seed:{seed}", air.rf)]
                            };
                            let runtime = tokio::runtime::Builder::new_current_thread()
                                .enable_all()
                                .start_paused(true)
                                .build()
                                .expect("a runtime");
                            let run = runtime.block_on(async {
                                let clock = AppClock::new_virtual();
                                let link = LockstepLink::start(vd, &faults, clock.clone());
                                let link = AnyLink::Scripted(Box::new(link));
                                push_through(app.handle(), link, clock, &bytes, profile)
                                    .await
                                    .0
                            });
                            done.push((seed, run));
                        }
                    })
                })
                .collect();
            handles
                .into_iter()
                .flat_map(|handle| handle.join().expect("a worker"))
                .collect()
        });
        runs.sort_by_key(|(seed, _)| *seed);
        runs.into_iter().map(|(_, run)| run).collect()
    }

    fn successes(runs: &[Run]) -> usize {
        runs.iter().filter(|run| run.success).count()
    }

    fn mean(values: impl Iterator<Item = f64>) -> f64 {
        let (sum, count) = values.fold((0.0, 0), |(sum, count), value| (sum + value, count + 1));
        if count == 0 {
            f64::NAN
        } else {
            sum / f64::from(count)
        }
    }

    /// One line of a results table.
    fn summary(air: Air, level: u8, len: usize, runs: &[Run]) -> String {
        let stored = || runs.iter().filter(|run| run.success);
        let mut failures = std::collections::BTreeMap::<&str, usize>::new();
        for run in runs.iter().filter(|run| !run.success) {
            *failures.entry(&run.outcome).or_default() += 1;
        }
        format!(
            "{:<9} L{level} {len:>7} B | {:>3}/{:<3} stored | success {:>7.1} s | all {:>7.1} s | \
             resends {:>6.1} | NACKed fragments {:>7.1} | failures {failures:?}",
            air.name,
            successes(runs),
            runs.len(),
            mean(stored().map(|run| run.ms as f64 / 1_000.0)),
            mean(runs.iter().map(|run| run.ms as f64 / 1_000.0)),
            mean(runs.iter().map(|run| f64::from(run.resends))),
            mean(runs.iter().map(|run| f64::from(run.nacked_fragments))),
        )
    }

    #[test]
    fn every_level_stores_the_file_over_a_clean_link_without_a_resend() {
        let Some(vd) = vd_serve() else { return };
        let mut last_ms = 0;
        for profile in PushProfile::all() {
            let runs = simulate(&vd, CLEAN, profile.level, 20_000, 0..1);
            eprintln!("{}", summary(CLEAN, profile.level, 20_000, &runs));
            assert!(runs[0].success, "level {}: {runs:?}", profile.level);
            assert_eq!((0, 0), (runs[0].resends, runs[0].nacked_fragments));
            assert!(
                runs[0].ms > last_ms,
                "level {} is not slower",
                profile.level
            );
            last_ms = runs[0].ms;
        }
    }

    #[test]
    fn the_same_seed_gives_the_same_transfer() {
        let Some(vd) = vd_serve() else { return };
        let once = simulate(&vd, POOR, 2, 12_000, 3..5);
        assert_eq!(once, simulate(&vd, POOR, 2, 12_000, 3..5));
        assert_ne!(once[0], once[1], "another seed loses other frames");
    }

    /// The point of the slider: where the fastest level fails, the careful ones store the file.
    #[test]
    fn high_levels_survive_a_link_that_level_1_does_not() {
        let Some(vd) = vd_serve() else { return };
        const RUNS: u64 = 8;
        let stored = |air, level| {
            let runs = simulate(&vd, air, level, 65_536, 0..RUNS);
            eprintln!("{}", summary(air, level, 65_536, &runs));
            for run in runs.iter().filter(|run| !run.success) {
                // Never a claim that the file is there.
                assert!(
                    ["pushNotStored", "pushPartialKept", "pushUnconfirmed"]
                        .contains(&run.outcome.as_str()),
                    "{run:?}"
                );
            }
            successes(&runs)
        };

        assert!(stored(POOR, 1) <= 4);
        assert!(stored(POOR, 2) >= 7);
        assert_eq!(0, stored(VERY_POOR, 1));
        // Not certain: one push of the 48 in `measure_every_level` gives up.
        assert!(stored(VERY_POOR, 4) >= 7);
        assert_eq!(8, stored(VERY_POOR, 5));
        assert_eq!(8, stored(FADES, 4));
        assert!(stored(BUSY, 1) <= 5);
        assert_eq!(8, stored(BUSY, 2));
    }

    /// The figure on the slider is close to what happens when its assumption holds.
    #[test]
    fn the_estimate_matches_the_engine_under_its_own_assumption() {
        let Some(vd) = vd_serve() else { return };
        const LEN: usize = 32_768;
        let air = Air {
            name: "even loss",
            rf: "loss:200",
        };
        for profile in PushProfile::all() {
            let runs = simulate(&vd, air, profile.level, LEN, 0..16);
            let estimate =
                estimate_push(&profile, LEN, PATH.len(), DEFAULT_RESPONSE_TIMEOUT_MS, 0.2);
            eprintln!("{} | {estimate:?}", summary(air, profile.level, LEN, &runs));
            let stored = successes(&runs) as f64 / runs.len() as f64;
            assert!(
                (stored - estimate.success).abs() < 0.3,
                "level {}",
                profile.level
            );
            let measured_ms = mean(
                runs.iter()
                    .filter(|run| run.success)
                    .map(|run| run.ms as f64),
            );
            let ratio = measured_ms / estimate.duration_ms as f64;
            assert!(
                (0.8..1.2).contains(&ratio),
                "level {}: {ratio}",
                profile.level
            );
        }
    }

    // ── a push that was cut off, and the next one ───────────────────

    /// One ACC and one VD that both stay up over several pushes.
    struct Site {
        app: tauri::App<MockRuntime>,
        state: Arc<AppState>,
        clock: AppClock,
        tap: Arc<Tap>,
        profile: PushProfile,
        _dir: tempfile::TempDir,
    }

    /// How a push is cut off.
    #[derive(Debug, Clone, Copy, PartialEq)]
    enum Cut {
        Cancel,
        /// The link goes dead and the push gives up.
        Silence,
        /// The device's MCU restarts under it.
        Reboot,
    }

    /// The bytes one push put on the wire and what came of it.
    struct Pushed {
        dto: MotionPushDto,
        resumed_from: u32,
        written: u64,
    }

    impl Site {
        async fn new(vd: &PathBuf, air: Air, seed: u64) -> Self {
            let faults = match air.rf {
                "" => Vec::new(),
                rf => vec![format!("rf={rf},seed:{seed}")],
            };
            Self::with(vd, &[DEVICE], &faults).await
        }

        async fn with(vd: &PathBuf, devices: &[u8], faults: &[String]) -> Self {
            let clock = AppClock::new_virtual();
            let tap = Arc::<Tap>::default();
            let link = LockstepLink::tapped(vd, devices, faults, clock.clone(), Arc::clone(&tap));
            let dir = tempfile::tempdir().expect("a temp dir");
            let state = Arc::new(AppState::new(dir.path().to_path_buf()));
            let service = SerialService::new(
                SerialConfig {
                    virtual_mode: false,
                    response_timeout_ms: DEFAULT_RESPONSE_TIMEOUT_MS,
                },
                AnyLink::Scripted(Box::new(link)),
                clock.clone(),
                Box::new(|| None),
            );
            state
                .live_serial
                .lock()
                .await
                .connect_with(|| Ok(service))
                .expect("VD's radio answers");
            Self {
                app: mock_app(),
                state,
                clock,
                tap,
                profile: PushProfile::for_level(4).expect("a level"),
                _dir: dir,
            }
        }

        async fn push(&self, path: &str, bytes: &[u8], start: Option<MotionPushStart>) -> Pushed {
            let before = self.tap.written.load(Ordering::Relaxed);
            let device = i32::from(DEVICE);
            let mut progress = TransferProgress::new(device, path, Some(bytes.len() as u32));
            let app = self.app.handle();
            let dto = push_motion_file(
                app, &self.state, device, bytes, self.profile, start, &mut progress,
            )
            .await
            .expect("the port works");
            Pushed {
                dto,
                resumed_from: progress.resumed_from_bytes,
                written: self.tap.written.load(Ordering::Relaxed) - before,
            }
        }

        /// Has ACC take `address` for the device's: an answer of the device comes from there.
        async fn believe(&self, address: u64) {
            let answer = [DEVICE, HOST_ID, BinaryCommand::Pong.as_u8(), 0, 0, 0];
            let fragments = fragments_with_msg_id(&answer, 40_000);
            let frame = rx_packet_frame(&fragments[0], address);
            self.tap.forged.lock().unwrap().push(frame);
            let mut service = live_service(&self.state).await.expect("connected");
            service.xbee_mut().discard_stale_messages().expect("the port works");
            assert_eq!(Some(address), service.xbee().unicast_address(DEVICE));
        }

        /// Where the fragments sent since the last call went, as runs of one address.
        fn went_to(&self) -> Vec<(u64, usize)> {
            let mut runs: Vec<(u64, usize)> = Vec::new();
            for dest in std::mem::take(&mut *self.tap.fragments.lock().unwrap()) {
                match runs.last_mut() {
                    Some((last, count)) if *last == dest => *count += 1,
                    _ => runs.push((dest, 1)),
                }
            }
            runs
        }

        /// Pushes until the device has `at` bytes, then does `cut`. The link works again afterwards.
        async fn cut_push(&self, bytes: &[u8], at: usize, cut: Cut) -> MotionPushDto {
            let (state, tap) = (Arc::clone(&self.state), Arc::clone(&self.tap));
            let armed = AtomicBool::new(true);
            let listener = self.app.listen(MOTION_TRANSFER_PROGRESS, move |event| {
                let payload: serde_json::Value =
                    serde_json::from_str(event.payload()).expect("JSON");
                let done = payload["transferredBytes"].as_u64().expect("a number") as usize;
                if done >= at && armed.swap(false, Ordering::Relaxed) {
                    match cut {
                        Cut::Cancel => assert!(state.motion_transfer.request_cancel()),
                        Cut::Silence => tap.dead.store(true, Ordering::Relaxed),
                        Cut::Reboot => tap.reboot.store(true, Ordering::Relaxed),
                    }
                }
            });
            let dto = self.push(PATH, bytes, None).await.dto;
            self.app.unlisten(listener);
            self.tap.dead.store(false, Ordering::Relaxed);
            dto
        }

        /// The file on the device. Not the production pull, which gives up on a link this bad: small
        /// pieces, asked for until they arrive.
        async fn pull(&self, path: &str) -> Vec<u8> {
            const PIECE: u16 = 1_024;
            let mut service = live_service(&self.state).await.expect("connected");
            let mut bytes = Vec::new();
            for _ in 0..2_000 {
                let offset = bytes.len() as u32;
                let request = encode_read_file_chunk(HOST_ID, DEVICE, path, offset, PIECE);
                let answer = service
                    .send_binary_query_accepting(DEVICE, BinaryCommand::ReadFileChunk, &request, |frame| {
                        // Exactly this piece: the pull before may still have an answer on its way.
                        echoed_key(BinaryCommand::ReadFileChunk, frame).is_none_or(|echoed| echoed == offset)
                    })
                    .await
                    .expect("the port works");
                let Some(frame) = answer else { continue };
                let payload = firmware::try_ok_payload(Some(&frame)).expect("the file is there");
                let chunk = deserializer::parse_read_file_chunk_response(&payload).expect("a chunk");
                if fold_read_chunk(&mut bytes, offset, &chunk).expect("the piece asked for") {
                    return bytes;
                }
            }
            panic!("{path} cannot be read back");
        }
    }

    fn choice(dto: &MotionPushDto) -> MotionPushChoiceDto {
        assert_eq!(Some("pushNeedsChoice"), dto.outcome.as_deref(), "{dto:?}");
        assert!(!dto.success && !dto.cancelled);
        dto.choice.expect("the question")
    }

    fn start_over(choice: MotionPushChoiceDto) -> Option<MotionPushStart> {
        Some(MotionPushStart::StartOver {
            held_total_bytes: choice.held_total_bytes,
            held_crc32: choice.held_crc32,
        })
    }

    /// Runs `test` in virtual time.
    fn virtually(test: impl std::future::Future<Output = ()>) {
        tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .start_paused(true)
            .build()
            .expect("a runtime")
            .block_on(test);
    }

    const RESUME: Option<MotionPushStart> = Some(MotionPushStart::Resume);

    /// Cut at 10, 50 and 95 % in every way there is; asked about; then continued. The file is
    /// complete, the old one was there until then, and the second push cost only the rest.
    #[test]
    fn a_push_that_was_cut_off_goes_on_where_it_stopped() {
        let Some(vd) = vd_serve() else { return };
        let (old, bytes) = (vec![0x11; 900], show(40_000));
        for (seed, air) in [(1, CLEAN), (2, POOR), (3, VERY_POOR)] {
            virtually(async {
                let whole = Site::new(&vd, air, seed).await.push(PATH, &bytes, None).await;
                assert!(whole.dto.success, "{}: {:?}", air.name, whole.dto);
                for (percent, cut) in [10, 50, 95]
                    .into_iter()
                    .flat_map(|p| [Cut::Cancel, Cut::Silence, Cut::Reboot].map(|cut| (p, cut)))
                {
                    let case = format!("{} {percent} % {cut:?}", air.name);
                    let site = Site::new(&vd, air, seed).await;
                    assert!(site.push(PATH, &old, None).await.dto.success, "{case}");

                    let ended = site.cut_push(&bytes, bytes.len() * percent / 100, cut).await;
                    assert_eq!(Some("pushPartialKept"), ended.outcome.as_deref(), "{case}: {ended:?}");
                    assert_eq!(cut == Cut::Cancel, ended.cancelled, "{case}");
                    let kept = ended.kept_bytes.expect("how much") as usize;
                    assert!(kept >= bytes.len() * percent / 100, "{case}: {kept}");
                    assert!(kept < bytes.len(), "{case}: {kept}");

                    // Asking twice shows that asking changes nothing.
                    let asked = choice(&site.push(PATH, &bytes, None).await.dto);
                    assert_eq!(asked, choice(&site.push(PATH, &bytes, None).await.dto), "{case}");
                    assert_eq!(MotionPushChoiceState::Resumable, asked.state, "{case}");
                    // The last chunk may have arrived without its answer.
                    assert!(asked.held_bytes as usize >= kept, "{case}: {asked:?}");
                    assert_eq!(old, site.pull(PATH).await, "{case}: the old file is gone");

                    let rest = site.push(PATH, &bytes, RESUME).await;
                    assert!(rest.dto.success, "{case}: {:?}", rest.dto);
                    assert_eq!(asked.held_bytes, rest.resumed_from, "{case}");
                    assert_eq!(crc32_iso_hdlc(&bytes), rest.dto.device_crc32, "{case}");
                    assert_eq!(bytes, site.pull(PATH).await, "{case}");
                    eprintln!(
                        "{case}: resumed at {} of {}, {} bytes written instead of {}",
                        rest.resumed_from, bytes.len(), rest.written, whole.written
                    );
                    if air.rf.is_empty() || percent >= 50 {
                        assert!(rest.written < whole.written, "{case}");
                    }
                }
            });
        }
    }

    /// The other two ways to lose a session: nobody used it for 180 s, and a restart after the push
    /// had already ended.
    #[test]
    fn a_partial_outlives_the_idle_timeout_and_a_later_reboot() {
        let Some(vd) = vd_serve() else { return };
        let bytes = show(20_000);
        for reboot in [false, true] {
            virtually(async {
                let site = Site::new(&vd, POOR, 5).await;
                let ended = site.cut_push(&bytes, 10_000, Cut::Cancel).await;
                assert_eq!(Some("pushPartialKept"), ended.outcome.as_deref());
                if reboot {
                    site.tap.reboot.store(true, Ordering::Relaxed);
                } else {
                    site.clock.sleep_us(181_000_000);
                }
                let rest = site.push(PATH, &bytes, RESUME).await;
                assert!(rest.dto.success, "reboot {reboot}: {:?}", rest.dto);
                assert!(rest.resumed_from >= 10_000, "reboot {reboot}");
                assert_eq!(bytes, site.pull(PATH).await);
            });
        }
    }

    #[test]
    fn starting_over_begins_at_zero_and_replaces_only_what_was_shown() {
        let Some(vd) = vd_serve() else { return };
        let (bytes, edited) = (show(20_000), show(9_000));
        virtually(async {
            let site = Site::new(&vd, POOR, 7).await;
            site.cut_push(&bytes, 10_000, Cut::Cancel).await;
            let asked = choice(&site.push(PATH, &bytes, None).await.dto);

            // An answer to an older question replaces nothing.
            let stale = MotionPushChoiceDto { held_crc32: asked.held_crc32 ^ 1, ..asked };
            let again = choice(&site.push(PATH, &bytes, start_over(stale)).await.dto);
            assert_eq!(asked, again);

            let fresh = site.push(PATH, &bytes, start_over(asked)).await;
            assert!(fresh.dto.success, "{:?}", fresh.dto);
            assert_eq!(0, fresh.resumed_from);
            assert_eq!(bytes, site.pull(PATH).await);

            // The same file once more: said, not sent, unless wanted.
            let stored = choice(&site.push(PATH, &bytes, None).await.dto);
            assert_eq!(MotionPushChoiceState::AlreadyStored, stored.state);
            assert!(site.push(PATH, &bytes, start_over(stored)).await.dto.success);

            // A partial of one version in the way of another, and then of another file.
            site.cut_push(&edited, 4_000, Cut::Cancel).await;
            let other = choice(&site.push("Motion/b.bin", &bytes, None).await.dto);
            assert_eq!(MotionPushChoiceState::OtherPartialActive, other.state);
            assert_eq!(9_000, other.held_total_bytes);
            site.clock.sleep_us(181_000_000);
            let other = choice(&site.push("Motion/b.bin", &bytes, RESUME).await.dto);
            assert_eq!(MotionPushChoiceState::OtherPartial, other.state);
            assert!(site.push("Motion/b.bin", &bytes, start_over(other)).await.dto.success);
            assert_eq!(bytes, site.pull("Motion/b.bin").await);
            assert_eq!(bytes, site.pull(PATH).await, "the other file is untouched");

            // Nothing left to resume.
            let gone = choice(&site.push(PATH, &edited, RESUME).await.dto);
            assert_eq!(MotionPushChoiceState::NothingHeld, gone.state);
            assert_eq!((0, 9_000), (gone.held_bytes, gone.total_bytes));
        });
    }

    // ── unicast, and what it falls back to ──────────────────────────

    /// VD's address for a device: `vd_core::device_address64`.
    fn address_of(device: u8) -> u64 {
        0x0013_A200_5644_0000 | u64::from(device)
    }

    /// 64 KB as unicasts paced by the TX Status, and with the module's reports withheld, which leaves
    /// the fixed pauses that every push had before.
    #[test]
    fn a_push_paced_by_the_radio_beats_the_fixed_pauses_and_does_without_reports() {
        let Some(vd) = vd_serve() else { return };
        let bytes = show(65_536);
        for profile in PushProfile::all() {
            let push = |faults: Vec<String>| {
                let (vd, bytes) = (&vd, &bytes);
                let mut ms = 0;
                virtually(async {
                    let site = Site { profile, ..Site::with(vd, &[DEVICE], &faults).await };
                    let started = site.clock.now_us();
                    let pushed = site.push(PATH, bytes, None).await;
                    ms = (site.clock.now_us() - started) / 1_000;
                    assert!(pushed.dto.success, "{:?}", pushed.dto);
                    assert_eq!(crc32_iso_hdlc(bytes), pushed.dto.device_crc32);
                    // Until the device has answered once its address is not known.
                    let [(first, 2), (rest, _)] = site.went_to()[..] else {
                        panic!("one broadcast, then unicasts");
                    };
                    assert_eq!((BROADCAST_ADDRESS_64, address_of(DEVICE)), (first, rest));
                });
                ms
            };
            let (reported, silent) = (push(Vec::new()), push(vec!["tx-status=off".to_owned()]));
            let estimate =
                estimate_push(&profile, bytes.len(), PATH.len(), DEFAULT_RESPONSE_TIMEOUT_MS, 0.0);
            eprintln!(
                "64 KB, level {}: {reported} ms on TX Status (estimate {}), {silent} ms without",
                profile.level, estimate.duration_ms
            );
            assert!(reported * 100 < silent * 85, "level {}", profile.level);
            let ratio = reported as f64 / estimate.duration_ms as f64;
            assert!((0.95..1.05).contains(&ratio), "level {}: {ratio}", profile.level);
            // What the push took before it waited for reports, measured on the engine of then.
            let before = [78_000, 79_100, 91_900, 118_700, 155_400][usize::from(profile.level) - 1];
            assert!(silent < before * 101 / 100, "level {}: {silent} ms", profile.level);
        }
    }

    /// The address ACC knows is of a radio that is gone, or of another device's. The first command
    /// finds out without failing, and everything after it goes to the right radio.
    #[test]
    fn a_push_to_a_stale_address_finds_the_device_and_stores_the_file() {
        let Some(vd) = vd_serve() else { return };
        let bytes = show(20_000);
        const OTHER: u8 = 1;
        let gone = 0x0013_A200_DEAD_BEEF;
        for (stale, rf) in [
            (gone, ""),
            (address_of(OTHER), ""),
            (gone, POOR.rf),
            (address_of(OTHER), POOR.rf),
        ] {
            virtually(async {
                let faults = match rf {
                    "" => Vec::new(),
                    rf => vec![format!("rf={rf},seed:3")],
                };
                let site = Site::with(&vd, &[OTHER, DEVICE], &faults).await;
                site.believe(stale).await;
                let started = site.clock.now_us();
                let pushed = site.push(PATH, &bytes, None).await;
                let ms = (site.clock.now_us() - started) / 1_000;
                let went = site.went_to();
                eprintln!("stale {stale:016X} over '{rf}': {ms} ms, {:?}", &went[..went.len().min(4)]);
                assert!(pushed.dto.success, "{:?}", pushed.dto);
                assert_eq!(crc32_iso_hdlc(&bytes), pushed.dto.device_crc32);
                assert_eq!([(stale, 2), (BROADCAST_ADDRESS_64, 2)], went[..2]);
                if rf.is_empty() {
                    assert_eq!((3, address_of(DEVICE)), (went.len(), went[2].0));
                }
                // On a poor link the other device may still get a repair it asks for, until the right
                // one's first answer arrives.
                let to_stale: usize =
                    went.iter().filter(|(dest, _)| *dest == stale).map(|(_, count)| count).sum();
                assert!(to_stale < 20, "{to_stale}");

                assert_eq!(bytes, site.pull(PATH).await);
                site.went_to();
                assert!(site.push("Motion/b.bin", &bytes, None).await.dto.success);
                if rf.is_empty() {
                    assert_eq!(1, site.went_to().len(), "the next push is unicast throughout");
                }
            });
        }
    }

    /// The same poor air, with a module that repeats an unacknowledged unicast ten times (`RR`'s
    /// default): what is left for ACC to repair is next to nothing.
    #[test]
    fn the_radios_own_retries_carry_a_push_over_poor_air() {
        let Some(vd) = vd_serve() else { return };
        const RETRYING: Air = Air {
            name: "poor, RR",
            rf: "loss:200,corrupt:10,truncate:5,cca:20,jitter:40,mac:10",
        };
        for level in [1, 2] {
            let plain = simulate(&vd, POOR, level, 32_768, 0..8);
            let retrying = simulate(&vd, RETRYING, level, 32_768, 0..8);
            eprintln!("{}", summary(POOR, level, 32_768, &plain));
            eprintln!("{}", summary(RETRYING, level, 32_768, &retrying));
            let resent = |runs: &[Run]| runs.iter().map(|run| run.nacked_fragments).sum::<u32>();
            assert_eq!(8, successes(&retrying), "level {level}");
            // Damaged and cut frames are not repeated by the radio.
            assert!(resent(&retrying) * 2 < resent(&plain), "level {level}");
        }
    }

    /// Resuming is a unicast like the rest of a push, and so are the chunks after it.
    #[test]
    fn a_push_is_resumed_over_unicasts() {
        let Some(vd) = vd_serve() else { return };
        let bytes = show(40_000);
        virtually(async {
            let site = Site::new(&vd, CLEAN, 0).await;
            let ended = site.cut_push(&bytes, 20_000, Cut::Cancel).await;
            assert_eq!(Some("pushPartialKept"), ended.outcome.as_deref());
            site.went_to();
            let rest = site.push(PATH, &bytes, RESUME).await;
            assert!(rest.dto.success, "{:?}", rest.dto);
            assert!(rest.resumed_from >= 20_000);
            assert_eq!(crc32_iso_hdlc(&bytes), rest.dto.device_crc32);
            let went = site.went_to();
            assert_eq!([address_of(DEVICE)], went.iter().map(|run| run.0).collect::<Vec<_>>()[..]);
            assert_eq!(bytes, site.pull(PATH).await);
        });
    }

    /// A radio that answers its own AT commands and nothing else.
    struct DeafLink {
        clock: AppClock,
        local: PeerLink,
        /// When each request fragment went out, with its index and its message's fragment count.
        sent: std::sync::Arc<std::sync::Mutex<Vec<(u64, u16, u16)>>>,
    }

    impl SerialLink for DeafLink {
        fn write_frame(&mut self, data: &[u8]) -> Result<(), SerialError> {
            let Some(rf) = rf_data_from_tx_request(data) else {
                return self.local.write_frame(data);
            };
            let header = FragmentHeader::read_from(&rf).expect("a fragment");
            let sent = (
                self.clock.now_us() / 1_000,
                header.frag_idx,
                header.frag_cnt,
            );
            self.sent.lock().unwrap().push(sent);
            Ok(())
        }

        fn read_chunk(&mut self, buf: &mut [u8]) -> Result<usize, SerialError> {
            let len = self.local.read_chunk(buf)?;
            if len == 0 {
                self.clock.sleep_us(TICK_US);
            }
            Ok(len)
        }

        fn clear_buffers(&mut self) -> Result<(), SerialError> {
            Ok(())
        }
    }

    #[test]
    fn a_push_nobody_hears_runs_on_the_settings_of_its_level_and_leaves_none_behind() {
        let app = mock_app();
        for profile in PushProfile::all() {
            let runtime = tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .start_paused(true)
                .build()
                .expect("a runtime");
            runtime.block_on(async {
                let clock = AppClock::new_virtual();
                let sent = std::sync::Arc::default();
                let link = DeafLink {
                    clock: clock.clone(),
                    local: PeerLink::new(ManualClock::new()),
                    sent: std::sync::Arc::clone(&sent),
                };
                let link = AnyLink::Scripted(Box::new(link));
                let (run, state, _dir) =
                    push_through(app.handle(), link, clock.clone(), &show(9_000), profile).await;
                assert_eq!("pushNotStored", run.outcome);
                assert_eq!(profile.attempts - 1, run.resends);

                // BEGIN is two fragments: the spacing between them, and one attempt after another.
                let begins = std::mem::take(&mut *sent.lock().unwrap());
                assert_eq!(profile.spacing_ms(2), begins[1].0 - begins[0].0);
                let first_wait = begins[2].0 - begins[1].0;
                let expected = profile.tuning.min_done_timeout_ms + 500;
                assert!(
                    (expected..expected + 50).contains(&first_wait),
                    "level {}: {first_wait} ms",
                    profile.level
                );

                // The next command is back on the ordinary pacing.
                let mut service = live_service(&state).await.expect("still connected");
                let begin = encode_write_file_begin(HOST_ID, DEVICE, PATH, 1, 0);
                let started = clock.now_us();
                let answer = service
                    .send_binary_query(DEVICE, BinaryCommand::WriteFileBegin, &begin)
                    .await
                    .map_err(|err| note_link_error(&state, &mut service, &err));
                assert_eq!(Ok(None), answer);
                assert!(
                    clock.now_us() - started < 1_100_000,
                    "level {}",
                    profile.level
                );
                let next = sent.lock().unwrap();
                assert_eq!(10, next[1].0 - next[0].0);
            });
        }
    }

    #[test]
    fn the_plans_show_what_the_engine_runs_with() {
        let plans = push_plans(65_536, PATH.len(), 2_600, false);
        assert_eq!(PushProfile::DEFAULT.level, plans.default_level);
        assert_eq!(PushProfile::DEFAULT, push_profile(None).unwrap());
        assert_eq!(5, plans.levels.len());
        for level in &plans.levels {
            let profile = push_profile(Some(level.level)).expect("a level that can be pushed with");
            assert_eq!(profile.chunk_len(PATH.len()), level.chunk_bytes as usize);
            assert_eq!(profile.attempts, level.attempts);
            assert_eq!(profile.tuning.min_done_timeout_ms, level.done_timeout_ms);
            assert_eq!(
                2_600.max(profile.tuning.min_response_timeout_ms),
                level.response_timeout_ms
            );
            assert_eq!(65_536_u32.div_ceil(level.chunk_bytes), level.chunk_count);
            let assumed: Vec<u32> = level.estimates.iter().map(|e| e.loss_percent).collect();
            assert_eq!(ASSUMED_LOSS_PERCENT.to_vec(), assumed);
        }
        assert!(push_profile(Some(0)).is_err());
        assert!(push_profile(Some(6)).is_err());
    }

    /// Real time, a pseudo-terminal and the real serial port code: push over a lossy link, then read
    /// the file back and compare it.
    #[cfg(unix)]
    #[tokio::test(flavor = "multi_thread")]
    async fn a_file_pushed_over_a_poor_pty_link_reads_back_identical() {
        let Some(vd) = vd_serve() else { return };
        let dir = tempfile::tempdir().expect("a temp dir");
        let tty = dir.path().join("ttyVD");
        let mut command = Command::new(vd);
        command
            .arg("--pty")
            .arg(&tty)
            .args(["--devices", &DEVICE.to_string()])
            .args(["--fault", "rf=loss:100,corrupt:10,jitter:30,seed:11"])
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        let _vd = Vd::spawn(command);
        let gave_up_at = Instant::now() + Duration::from_secs(10);
        while !tty.exists() {
            assert!(Instant::now() < gave_up_at, "vd-serve never opened its pty");
            tokio::time::sleep(Duration::from_millis(20)).await;
        }

        let port =
            SerialPortLink::open(tty.to_str().expect("UTF-8"), 115_200).expect("the pty opens");
        let bytes = show(6_000);
        let app = mock_app();
        let profile = PushProfile::for_level(4).expect("a level");
        let (run, state, _state_dir) = push_through(
            app.handle(),
            AnyLink::Real(port),
            AppClock::new(),
            &bytes,
            profile,
        )
        .await;
        eprintln!("pty push: {run:?}");
        assert!(run.success, "{run:?}");

        let mut progress = TransferProgress::new(i32::from(DEVICE), PATH, None);
        let pulled = pull_motion_file(
            app.handle(),
            &state,
            i32::from(DEVICE),
            PATH.to_owned(),
            &mut progress,
        )
        .await
        .expect("the port works");
        assert!(pulled.success, "{:?}", pulled.outcome);
        assert_eq!(bytes, pulled.bytes);
    }

    #[test]
    #[ignore = "the full measurement: minutes"]
    fn measure_every_level_on_every_link() {
        let Some(vd) = vd_serve() else { return };
        let seeds: u64 =
            std::env::var("ACC_RADIO_SEEDS").map_or(40, |n| n.parse().expect("a number"));
        let len: usize =
            std::env::var("ACC_RADIO_BYTES").map_or(65_536, |n| n.parse().expect("a number"));
        for air in [CLEAN, POOR, VERY_POOR, FADES, BUSY] {
            let seeds = if air.rf.is_empty() { 1 } else { seeds };
            for profile in PushProfile::all() {
                let runs = simulate(&vd, air, profile.level, len, 0..seeds);
                println!("{}", summary(air, profile.level, len, &runs));
            }
        }
    }

    /// The estimate the slider shows, against what the engine and VD do under the assumption it makes:
    /// every frame lost independently.
    #[test]
    #[ignore = "the full measurement: minutes"]
    fn measure_the_estimate() {
        let Some(vd) = vd_serve() else { return };
        let seeds: u64 =
            std::env::var("ACC_RADIO_SEEDS").map_or(100, |n| n.parse().expect("a number"));
        for (loss, rf) in [
            (0.0, ""),
            (0.1, "loss:100"),
            (0.2, "loss:200"),
            (0.3, "loss:300"),
        ] {
            let air = Air {
                name: "even loss",
                rf,
            };
            for profile in PushProfile::all() {
                for len in [16_384, 65_536] {
                    let runs = simulate(
                        &vd,
                        air,
                        profile.level,
                        len,
                        0..if loss == 0.0 { 1 } else { seeds },
                    );
                    let estimate =
                        estimate_push(&profile, len, PATH.len(), DEFAULT_RESPONSE_TIMEOUT_MS, loss);
                    println!(
                        "{loss:.2} {} | estimate {:>5.1} % {:>7.1} s {:>6.1} resends",
                        summary(air, profile.level, len, &runs),
                        estimate.success * 100.0,
                        estimate.duration_ms as f64 / 1_000.0,
                        estimate.resends,
                    );
                }
            }
        }
    }
}
