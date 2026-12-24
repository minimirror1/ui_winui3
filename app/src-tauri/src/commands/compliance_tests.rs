// `#[cfg(test)]` on its own lines: the source-scanning guards leave out test code by that line.
#[cfg(test)]
mod cases {
    use std::time::Duration;

    use super::super::*;
    use acc_core::VirtualDeviceManager;

    use ComplianceVerdictDto as V;

    /// The fixture's device 2: device 1 flips its own power state with the clock.
    const DEVICE: i32 = 2;

    // ── helpers ──

    fn virtual_state() -> (tempfile::TempDir, AppState) {
        let dir = tempfile::tempdir().expect("a temp dir");
        let state = AppState::new(dir.path().to_path_buf());
        state.serial.lock().unwrap().virtual_mode = true;
        (dir, state)
    }

    fn row(report: &ComplianceReportDto, opcode: u8) -> &ComplianceRowDto {
        report
            .rows
            .iter()
            .find(|row| row.opcode == opcode)
            .expect("a row per command")
    }

    fn codes(row: &ComplianceRowDto) -> Vec<&str> {
        row.notes.iter().map(|note| note.code.as_str()).collect()
    }

    fn bytes(hex: &str) -> Vec<u8> {
        hex.split_whitespace()
            .map(|pair| u8::from_str_radix(pair, 16).expect("hex"))
            .collect()
    }

    /// Every request the report says was sent.
    fn requests(report: &ComplianceReportDto) -> Vec<Vec<u8>> {
        report
            .rows
            .iter()
            .flat_map(|row| &row.exchanges)
            .chain(&report.calibration)
            .map(|exchange| bytes(&exchange.request_hex))
            .collect()
    }

    /// The safety rules of a run without the write test, on what was actually sent.
    fn assert_nothing_could_change_the_device(sent: &[Vec<u8>]) {
        for frame in sent {
            let (opcode, payload) = (frame[2], &frame[5..]);
            let allowed = match opcode {
                // Never a time; never an empty REBOOT, which restarts the board.
                0x01 => payload.is_empty(),
                0x06 | 0x08 => payload.len() == 1,
                0x03 | 0x04 | 0x05 | 0x22 | 0x26..=0x30 => payload.is_empty(),
                _ => true,
            };
            assert!(allowed, "sent {frame:02X?}");
        }
    }

    /// What the device holds: the listing, every file and the stored schedule.
    async fn snapshot(state: &AppState) -> Vec<ProbeOutcome> {
        let device = u8::try_from(DEVICE).unwrap();
        let mut link = AppLink(state);
        let listing = link
            .exchange(
                device,
                request(device, BinaryCommand::GetFiles.as_u8(), &[]),
            )
            .await
            .0;
        let ProbeOutcome::Reply(frame) = &listing else {
            panic!("no listing: {listing:?}");
        };
        let files = judge::files(&frame[6..]).1;
        let mut held = vec![listing.clone()];
        for file in files.iter().filter(|file| !file.is_directory) {
            let get = encode_get_file(HOST_ID, device, &file.path);
            held.push(link.exchange(device, get).await.0);
        }
        let get = request(device, BinaryCommand::GetOperateTime.as_u8(), &[]);
        held.push(link.exchange(device, get).await.0);
        held
    }

    fn options(write_restore: bool) -> RunOptions {
        RunOptions {
            device_id: 2,
            write_restore,
            virtual_mode: false,
            link_kind: LinkKind::Direct,
            app_version: "test".into(),
        }
    }

    async fn run_fake(fake: &mut Fake, write_restore: bool) -> ComplianceReportDto {
        run_over(
            fake,
            options(write_restore),
            fake.cancel.clone(),
            &mut |_| {},
        )
        .await
    }

    /// A response frame to `request`.
    fn reply(request: &[u8], cmd: u8, status: u8, payload: &[u8]) -> ProbeOutcome {
        let length = u16::try_from(payload.len()).unwrap().to_le_bytes();
        let mut frame = vec![request[1], HOST_ID, cmd, status, length[0], length[1]];
        frame.extend_from_slice(payload);
        ProbeOutcome::Reply(frame)
    }

    fn ok(request: &[u8], payload: &[u8]) -> Option<ProbeOutcome> {
        Some(reply(request, request[2], 0, payload))
    }

    /// The reference library's refusal: `CMD_ERROR` and a code.
    fn error(request: &[u8], code: u8) -> Option<ProbeOutcome> {
        Some(reply(request, BinaryCommand::Error.as_u8(), 1, &[code, 0]))
    }

    fn echo(path: &[u8]) -> Vec<u8> {
        let mut payload = u16::try_from(path.len()).unwrap().to_le_bytes().to_vec();
        payload.extend_from_slice(path);
        payload
    }

    type Script = Box<dyn FnMut(&[u8]) -> Option<ProbeOutcome> + Send>;

    /// The fixture, with `script` answering first.
    struct Fake {
        device: VirtualDeviceManager,
        script: Script,
        sent: Vec<Vec<u8>>,
        cancel: CancellationToken,
        /// Cancel the run as this opcode is received with a payload.
        cancel_on: Option<u8>,
        transfer: bool,
    }

    impl Fake {
        fn new(script: impl FnMut(&[u8]) -> Option<ProbeOutcome> + Send + 'static) -> Self {
            Self {
                device: VirtualDeviceManager::new(),
                script: Box::new(script),
                sent: Vec::new(),
                cancel: CancellationToken::new(),
                cancel_on: None,
                transfer: false,
            }
        }

        /// How often `opcode` arrived with a payload of more than `over` bytes.
        fn received(&self, opcode: u8, over: usize) -> usize {
            self.sent
                .iter()
                .filter(|frame| frame[2] == opcode && frame.len() > 5 + over)
                .count()
        }
    }

    impl ProbeLink for Fake {
        async fn exchange(&mut self, _device: u8, packet: Vec<u8>) -> (ProbeOutcome, Duration) {
            if self.cancel_on == Some(packet[2]) && packet.len() > 5 {
                self.cancel.cancel();
            }
            let outcome = (self.script)(&packet).unwrap_or_else(|| {
                self.device
                    .process_binary_command(&packet)
                    .map_or(ProbeOutcome::NoAnswer, ProbeOutcome::Reply)
            });
            self.sent.push(packet);
            (outcome, Duration::ZERO)
        }

        fn transfer_running(&self) -> bool {
            self.transfer
        }
    }

    /// `0x26`–`0x29` as a device with a write session answers them. `keeps` leaves the file behind
    /// despite the wrong CRC32.
    fn uploads(keeps: bool) -> impl FnMut(&[u8]) -> Option<ProbeOutcome> + Send {
        let mut fixture = VirtualDeviceManager::new();
        let (mut expected, mut data) = (0u32, Vec::new());
        let mut kept: Option<String> = None;
        move |request: &[u8]| {
            let payload = &request[5..];
            let opcode = request[2];
            if opcode == BinaryCommand::GetFiles.as_u8() {
                let listing = fixture.process_binary_command(request)?;
                let Some(name) = &kept else {
                    return Some(ProbeOutcome::Reply(listing));
                };
                // One more root entry.
                let mut entries = listing[6..].to_vec();
                let count = u16::from_le_bytes([entries[0], entries[1]]) + 1;
                entries[..2].copy_from_slice(&count.to_le_bytes());
                entries.push(0);
                entries.extend((-1i16).to_le_bytes());
                entries.extend(1u32.to_le_bytes());
                entries.push(u8::try_from(name.len()).unwrap());
                entries.extend(name.as_bytes());
                entries.extend(u16::try_from(name.len()).unwrap().to_le_bytes());
                entries.extend(name.as_bytes());
                return ok(request, &entries);
            }
            if !(0x26..=0x29).contains(&opcode) {
                return None;
            }
            if payload.is_empty() {
                return error(request, BinaryErrorCode::InvalidInput.as_u8());
            }
            if opcode == 0x29 {
                assert_eq!(payload[0], 0, "only the query is ever sent");
                let mut answer = vec![0];
                answer.extend(echo(&payload[3..payload.len() - 8]));
                answer.extend([0; 17]);
                return ok(request, &answer);
            }
            let end = 2 + usize::from(u16::from_le_bytes([payload[0], payload[1]]));
            let path = &payload[2..end];
            let mut answer = echo(path);
            match opcode {
                0x26 => {
                    expected = u32::from_le_bytes(payload[end + 4..end + 8].try_into().unwrap());
                    data.clear();
                }
                0x27 => {
                    data.extend_from_slice(&payload[end + 6..]);
                    answer.extend(0u32.to_le_bytes());
                }
                _ => {
                    let actual = crc32_iso_hdlc(&data);
                    answer.push(u8::from(actual == expected));
                    answer.extend(actual.to_le_bytes());
                    if keeps {
                        kept = Some(String::from_utf8(path.to_vec()).unwrap());
                    }
                }
            }
            ok(request, &answer)
        }
    }

    /// A stored schedule: version, offset, checksum, seven closed days.
    fn stored_schedule() -> Vec<u8> {
        let mut payload = vec![1, 0x1C, 0x02, 0x78, 0x56, 0x34, 0x12, 7];
        for day in 1..=7u8 {
            payload.extend([day, 0, 0, 0, 0]);
        }
        payload
    }

    /// A device holding [`stored_schedule`], whose file says `mt_sc` (none: unreadable).
    fn scheduled(mt_sc: Option<&'static str>) -> impl FnMut(&[u8]) -> Option<ProbeOutcome> + Send {
        move |request: &[u8]| {
            let payload = &request[5..];
            match request[2] {
                0x31 => ok(request, &stored_schedule()),
                0x30 if payload.len() == 43 => ok(request, &payload[3..7]),
                0x30 => error(request, BinaryErrorCode::InvalidInput.as_u8()),
                0x21 if payload.ends_with(MT_SC_PATH.as_bytes()) => match mt_sc {
                    Some(text) => {
                        let mut answer = echo(MT_SC_PATH.as_bytes());
                        answer.extend(echo(text.as_bytes()));
                        ok(request, &answer)
                    }
                    None => error(request, BinaryErrorCode::FileNotFound.as_u8()),
                },
                _ => None,
            }
        }
    }

    // ── the fixture, through the app ──

    #[tokio::test(flavor = "multi_thread")]
    async fn the_fixture_is_missing_what_it_does_not_implement_and_nothing_else() {
        let (_dir, state) = virtual_state();
        let before = snapshot(&state).await;
        let mut progress = Vec::new();
        let report = run(&state, DEVICE, false, "test".into(), &mut |p| {
            progress.push(p)
        })
        .await
        .expect("virtual mode needs no connection");

        assert_eq!(report.target, ComplianceTargetDto::VirtualFixture);
        assert_eq!(report.link, "virtual");
        assert!(!report.cancelled && report.length_check_confirmed);
        assert_eq!(report.unknown_reply.as_deref(), Some("unsupported"));
        assert_eq!(report.rows.len(), CATALOGUE.len());
        assert!(progress.iter().all(|p| p.total == 21 && p.done < 21));

        let missing: Vec<u8> = report
            .rows
            .iter()
            .filter(|row| row.verdict == V::Missing)
            .map(|row| row.opcode)
            .collect();
        assert_eq!(missing, [0x07, 0x08, 0x24, 0x25, 0x26, 0x27, 0x28, 0x29]);
        for opcode in [0x03, 0x04, 0x05, 0x22, 0x30] {
            assert_eq!(
                row(&report, opcode).verdict,
                V::HandlerPresentOnly,
                "{opcode:#04X}: {:?}",
                row(&report, opcode).notes
            );
        }
        // The fixture ignores the payload of ERROR_CLEAR.
        assert_eq!(row(&report, 0x06).verdict, V::SpecMismatch);
        assert!(codes(row(&report, 0x06)).contains(&"flag_may_be_cleared"));
        assert_eq!(row(&report, 0x10).verdict, V::MockSuspected);
        assert_eq!(row(&report, 0x20).verdict, V::MockSuspected);
        for opcode in [0x21, 0x23] {
            assert_eq!(row(&report, opcode).verdict, V::RespondsUnverified);
            assert!(codes(row(&report, opcode)).contains(&"seed_store"));
        }
        assert_eq!(row(&report, 0x31).verdict, V::HandlerPresentOnly);
        assert!(codes(row(&report, 0x31)).contains(&"no_schedule_or_stub"));

        assert_nothing_could_change_the_device(&requests(&report));
        assert_eq!(snapshot(&state).await, before);
        assert!(state.compliance_cancel.lock().unwrap().is_none());
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn the_write_test_leaves_the_fixtures_files_and_schedule_as_they_were() {
        let (_dir, state) = virtual_state();
        let before = snapshot(&state).await;

        let report = run(&state, DEVICE, true, "test".into(), &mut |_| {})
            .await
            .unwrap();

        let save = row(&report, 0x22);
        assert_eq!(save.verdict, V::RespondsUnverified, "{:?}", save.notes);
        assert!(codes(save).contains(&"content_unchanged"));
        assert_eq!(row(&report, 0x30).verdict, V::NotTested);
        assert!(codes(row(&report, 0x30)).contains(&"no_stored_schedule"));
        assert_eq!(row(&report, 0x26).verdict, V::Missing);
        let saves = requests(&report)
            .iter()
            .filter(|frame| frame[2] == 0x22 && frame.len() > 5)
            .count();
        assert_eq!(saves, 1, "written once");
        assert_eq!(snapshot(&state).await, before);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_cancel_keeps_the_verdicts_reached_and_marks_the_rest() {
        let (_dir, state) = virtual_state();
        let report = run(&state, DEVICE, true, "test".into(), &mut |p| {
            if p.opcode == 0x20 {
                state
                    .compliance_cancel
                    .lock()
                    .unwrap()
                    .as_ref()
                    .expect("a run holds the slot")
                    .cancel();
            }
        })
        .await
        .unwrap();

        assert!(report.cancelled);
        assert_eq!(row(&report, 0x10).verdict, V::MockSuspected);
        for opcode in [0x03, 0x20, 0x22, 0x31] {
            assert_eq!(row(&report, opcode).verdict, V::Cancelled, "{opcode:#04X}");
            assert!(row(&report, opcode).exchanges.is_empty());
        }
        assert!(state.compliance_cancel.lock().unwrap().is_none());
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn one_run_at_a_time_and_only_at_one_device() {
        let (_dir, state) = virtual_state();
        let held = RunSlot::claim(&state.compliance_cancel);
        let busy = run(&state, DEVICE, false, "test".into(), &mut |_| {}).await;
        assert_eq!(busy.unwrap_err(), "Compliance test already running.");
        drop(held);
        for id in [0, 255, 256] {
            assert!(run(&state, id, false, "test".into(), &mut |_| {})
                .await
                .is_err());
        }
    }

    // ── scripted devices ──

    #[tokio::test]
    async fn a_device_that_never_answers_ping_gets_no_verdicts_and_nothing_else_is_sent() {
        let mut fake = Fake::new(|_| Some(ProbeOutcome::NoAnswer));
        let report = run_fake(&mut fake, true).await;

        assert!(report.rows.iter().all(|row| row.verdict == V::LinkProblem));
        assert_eq!(report.notes[0].code, "baseline_ping_failed");
        assert_eq!(fake.sent.len(), MAX_ATTEMPTS);
        assert!(fake.sent.iter().all(|frame| frame[2] == 0x01));
    }

    #[tokio::test]
    async fn silence_on_one_command_is_not_missing_while_ping_answers() {
        let mut fake = Fake::new(|request| {
            matches!(request[2], 0x07 | 0x03).then_some(ProbeOutcome::NoAnswer)
        });
        let report = run_fake(&mut fake, false).await;

        assert_eq!(row(&report, 0x07).verdict, V::DeliveredNoAnswer);
        assert_eq!(row(&report, 0x07).exchanges.len(), MAX_ATTEMPTS);
        // A dangerous command is not sent again: whether it ran is unknown.
        assert_eq!(row(&report, 0x03).verdict, V::DeliveredNoAnswer);
        assert_eq!(row(&report, 0x03).exchanges.len(), 1);
        assert_eq!(row(&report, 0x04).verdict, V::HandlerPresentOnly);
    }

    #[tokio::test]
    async fn the_reference_librarys_unknown_command_error_reads_as_missing() {
        let mut fake = Fake::new(|request| {
            (request[2] == UNDEFINED_OPCODE || request[2] == 0x07)
                .then(|| error(request, BinaryErrorCode::UnknownCmd.as_u8()))
                .flatten()
        });
        let report = run_fake(&mut fake, false).await;

        assert_eq!(report.unknown_reply.as_deref(), Some("cmd_error"));
        assert_eq!(row(&report, 0x07).verdict, V::Missing);
        assert_eq!(row(&report, 0x07).exchanges.len(), 2);
    }

    #[tokio::test]
    async fn without_a_confirmed_length_check_no_state_changing_command_is_probed() {
        let mut fake = Fake::new(|request| {
            (request[2] == 0x21 && request.len() == 5)
                .then(|| ok(request, &[]))
                .flatten()
        });
        let report = run_fake(&mut fake, true).await;

        assert!(!report.length_check_confirmed);
        for opcode in [0x03, 0x04, 0x05, 0x06, 0x08, 0x22, 0x26, 0x29, 0x30] {
            assert_eq!(row(&report, opcode).verdict, V::NotTested, "{opcode:#04X}");
            assert!(row(&report, opcode).exchanges.is_empty());
        }
    }

    #[tokio::test]
    async fn a_link_that_dies_midway_leaves_the_rest_as_a_link_problem() {
        let mut dead = false;
        let mut fake = Fake::new(move |request| {
            dead |= request[2] == 0x20;
            dead.then_some(ProbeOutcome::NoAnswer)
        });
        let report = run_fake(&mut fake, true).await;

        assert_eq!(row(&report, 0x10).verdict, V::MockSuspected);
        for opcode in [0x03, 0x20, 0x22, 0x31] {
            assert_eq!(
                row(&report, opcode).verdict,
                V::LinkProblem,
                "{opcode:#04X}"
            );
        }
        assert_eq!(report.notes[0].code, "link_lost");
    }

    #[tokio::test]
    async fn the_stored_schedule_is_written_back_byte_for_byte_once_and_only_when_asked() {
        let mut fake = Fake::new(scheduled(None));
        run_fake(&mut fake, false).await;
        assert_eq!(fake.received(0x30, 0), 0);

        let mut fake = Fake::new(scheduled(None));
        let report = run_fake(&mut fake, true).await;
        let written: Vec<_> = fake
            .sent
            .iter()
            .filter(|frame| frame[2] == 0x30 && frame.len() > 5)
            .collect();
        assert_eq!(written.len(), 1);
        assert_eq!(written[0][5..], stored_schedule());
        let set = row(&report, 0x30);
        assert_eq!(set.verdict, V::RespondsUnverified, "{:?}", set.notes);
        assert!(codes(set).contains(&"schedule_unchanged"));
    }

    #[tokio::test]
    async fn a_schedule_that_disagrees_with_its_file_is_not_written() {
        const OPEN_ALL_WEEK: &str = "09:00,18:00,1\r\n09:00,18:00,1\r\n09:00,18:00,1\r\n09:00,18:00,1\r\n09:00,18:00,1\r\n09:00,18:00,1\r\n09:00,18:00,1\r\n";
        let mut fake = Fake::new(scheduled(Some(OPEN_ALL_WEEK)));
        let report = run_fake(&mut fake, true).await;

        assert_eq!(fake.received(0x30, 0), 0);
        assert_eq!(row(&report, 0x31).verdict, V::MockSuspected);
        assert_eq!(row(&report, 0x30).verdict, V::NotTested);
        assert!(codes(row(&report, 0x30)).contains(&"schedule_not_trusted"));
    }

    #[tokio::test]
    async fn a_new_file_is_uploaded_with_a_wrong_crc_and_confirmed_gone() {
        let mut fake = Fake::new(uploads(false));
        let report = run_fake(&mut fake, true).await;

        for opcode in [0x26, 0x27, 0x28] {
            let row = row(&report, opcode);
            assert_eq!(
                row.verdict,
                V::RealConfirmed,
                "{opcode:#04X}: {:?}",
                row.notes
            );
        }
        assert!(codes(row(&report, 0x28)).contains(&"test_file_absent"));
        for opcode in [0x26, 0x27, 0x28] {
            assert_eq!(fake.received(opcode, 0), 1, "{opcode:#04X} sent once");
        }
    }

    #[tokio::test]
    async fn a_test_file_the_device_kept_is_reported() {
        let mut fake = Fake::new(uploads(true));
        let report = run_fake(&mut fake, true).await;

        assert_eq!(row(&report, 0x28).verdict, V::SpecMismatch);
        let note = report
            .notes
            .iter()
            .find(|note| note.code == "test_file_left")
            .expect("said at the top of the report");
        assert!(note.params["path"].starts_with("Motion/CT"));
    }

    #[tokio::test]
    async fn a_cancel_after_begin_still_commits_the_session() {
        let mut fake = Fake::new(uploads(false));
        fake.cancel_on = Some(0x26);
        let report = run_fake(&mut fake, true).await;

        assert!(report.cancelled);
        assert_eq!(fake.received(0x27, 0), 0, "no data after the cancel");
        assert_eq!(fake.received(0x28, 0), 1, "the session is closed");
        assert!(codes(row(&report, 0x28)).contains(&"test_file_absent"));
    }

    #[tokio::test]
    async fn a_link_lost_inside_the_upload_names_the_file_it_may_have_left() {
        let mut device = uploads(false);
        let mut fake = Fake::new(move |request| {
            if request[2] == 0x26 && request.len() > 5 {
                return Some(ProbeOutcome::PortError("unplugged".to_owned()));
            }
            device(request)
        });
        let report = run_fake(&mut fake, true).await;

        let note = report
            .notes
            .iter()
            .find(|note| note.code == "cleanup_unconfirmed")
            .expect("the name is reported");
        assert!(note.params["path"].starts_with("Motion/CT"));
    }

    // ── a board program over a pty ──

    /// A program standing for one board on the far end of a cable.
    #[cfg(unix)]
    struct Board {
        child: std::process::Child,
        pty: std::path::PathBuf,
        _dir: tempfile::TempDir,
    }

    #[cfg(unix)]
    impl Drop for Board {
        fn drop(&mut self) {
            let _ = self.child.kill();
            let _ = self.child.wait();
        }
    }

    #[cfg(unix)]
    const BOARD_ID: u8 = 7;

    /// Starts `program` with `args` and then the path its pty is to appear at, and connects a state
    /// to it over the direct link.
    #[cfg(unix)]
    async fn cabled(
        program: &std::ffi::OsStr,
        args: &[&str],
    ) -> (Board, tempfile::TempDir, AppState) {
        use crate::commands::serial::{connect, SerialConnectRequest};

        let dir = tempfile::tempdir().expect("a temp dir");
        let pty = dir.path().join("board");
        let child = std::process::Command::new(program)
            .args(args)
            .arg(&pty)
            // The simulated board quits when its stdin ends.
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .spawn()
            .expect("the board program starts");
        let board = Board {
            child,
            pty,
            _dir: dir,
        };
        for _ in 0..200 {
            if board.pty.exists() {
                break;
            }
            std::thread::sleep(Duration::from_millis(25));
        }
        let data = tempfile::tempdir().expect("a temp dir");
        let state = AppState::new(data.path().to_path_buf());
        connect(
            &state,
            SerialConnectRequest {
                port: board.pty.display().to_string(),
                baud_rate: acc_xbee::port::DEFAULT_BAUD_RATE,
                virtual_mode: false,
                link_kind: LinkKind::Direct,
            },
        )
        .await
        .expect("the pty opens");
        (board, data, state)
    }

    #[cfg(unix)]
    async fn run_printed(state: &AppState, write_restore: bool) -> ComplianceReportDto {
        let report = run(
            state,
            BOARD_ID.into(),
            write_restore,
            "test".into(),
            &mut |_| {},
        )
        .await
        .expect("connected");
        for row in &report.rows {
            eprintln!(
                "0x{:02X} {:<16} {:?}/{:?} {:?}",
                row.opcode,
                row.command,
                row.verdict,
                row.confidence,
                codes(row)
            );
        }
        report
    }

    /// The whole test against VD's own implementation, over the direct link. Needs a built
    /// `vd-serve`: `ACC_VD_SERVE=/path/to/vd-serve cargo test --lib compliance -- --nocapture`.
    #[cfg(unix)]
    #[tokio::test(flavor = "multi_thread")]
    async fn against_vd_over_a_pty_every_command_is_there_and_nothing_is_changed() {
        let Some(program) = std::env::var_os("ACC_VD_SERVE") else {
            eprintln!("skipped: ACC_VD_SERVE is not set");
            return;
        };
        let id = BOARD_ID.to_string();
        let args = ["--wire", "stm32", "--devices", &id, "--pty"];
        let (_board, _data, state) = cabled(&program, &args).await;

        for write_restore in [false, true] {
            let report = run_printed(&state, write_restore).await;
            assert_eq!(report.target, ComplianceTargetDto::Vd);
            assert_eq!(report.link, "direct");
            assert!(report.length_check_confirmed && report.notes.is_empty());
            for row in &report.rows {
                assert!(
                    !matches!(
                        row.verdict,
                        V::Missing
                            | V::SpecMismatch
                            | V::DeliveredNoAnswer
                            | V::LinkProblem
                            | V::Cancelled
                    ),
                    "{}: {:?} {:?}",
                    row.command,
                    row.verdict,
                    row.notes
                );
            }
            if write_restore {
                assert!(codes(row(&report, 0x22)).contains(&"content_unchanged"));
                for opcode in [0x26, 0x27, 0x28] {
                    assert_eq!(row(&report, opcode).verdict, V::RealConfirmed);
                }
                assert!(codes(row(&report, 0x28)).contains(&"test_file_absent"));
            } else {
                assert_nothing_could_change_the_device(&requests(&report));
            }
        }
    }

    /// The same against the reference STM32 library's own C sources on a simulated board (T-88's
    /// harness, `build.sh` there): `ACC_C_BOARD=/path/to/board`.
    #[cfg(unix)]
    #[tokio::test(flavor = "multi_thread")]
    async fn against_the_reference_library_newer_commands_are_missing_and_the_rest_answer() {
        let Some(program) = std::env::var_os("ACC_C_BOARD") else {
            eprintln!("skipped: ACC_C_BOARD is not set");
            return;
        };
        let id = BOARD_ID.to_string();
        let (_board, _data, state) = cabled(&program, &["--id", &id, "--link"]).await;

        for write_restore in [false, true] {
            let report = run_printed(&state, write_restore).await;
            assert_eq!(report.target, ComplianceTargetDto::Unknown);
            assert_eq!(report.unknown_reply.as_deref(), Some("cmd_error"));
            assert!(report.length_check_confirmed && report.notes.is_empty());
            let missing: Vec<u8> = report
                .rows
                .iter()
                .filter(|row| row.verdict == V::Missing)
                .map(|row| row.opcode)
                .collect();
            assert_eq!(missing, [0x07, 0x08, 0x24, 0x25, 0x26, 0x27, 0x28, 0x29]);
            for opcode in [0x03, 0x04, 0x05, 0x06] {
                assert_eq!(row(&report, opcode).verdict, V::HandlerPresentOnly);
            }
            if write_restore {
                assert!(codes(row(&report, 0x22)).contains(&"content_unchanged"));
            }
        }
    }

    #[tokio::test]
    async fn the_upload_stays_away_from_a_running_transfer() {
        let mut fake = Fake::new(uploads(false));
        fake.transfer = true;
        let report = run_fake(&mut fake, true).await;

        assert_eq!(fake.received(0x26, 0), 0);
        assert!(codes(row(&report, 0x26)).contains(&"transfer_running"));
    }
}
