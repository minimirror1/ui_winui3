//! The Inspect tab's firmware compliance test (펌웨어 구현도 자동검사): probes every command of
//! `acc_protocol::compliance::CATALOGUE` over the one live serial service and reports what came
//! back. The catalogue, the reading of answers and the verdicts are in that module; this one decides
//! what to send, in which order, and records it.
//!
//! The port is borrowed for one exchange at a time (`background_service`), so polls and urgent
//! commands run in between. A command that changes state is sent with a wrong-length payload only,
//! except in the opt-in write test (`Run::write_test`), which puts back what it found.

use std::collections::BTreeMap;
use std::future::Future;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use acc_backend::services::CancellationToken;
use acc_core::LinkKind;
use acc_protocol::compliance::judge::{self, Assessment, Note};
use acc_protocol::compliance::{
    request, settle, wrong_length_payload, Answer, Confidence, ProbeOutcome, Safety, Verdict,
    CATALOGUE, MAX_ATTEMPTS, UNDEFINED_OPCODE,
};
use acc_protocol::crc32::crc32_iso_hdlc;
use acc_protocol::deserializer::{
    parse_read_file_chunk_response, try_parse_pong_response, FileEntry,
};
use acc_protocol::device_version::{DeviceKind, DeviceVersion};
use acc_protocol::mt_sc::MT_SC_PATH;
use acc_protocol::serializer::{
    encode_file_crc32, encode_get_file, encode_read_file_chunk, encode_save_file,
    encode_verify_file, encode_write_file_begin, encode_write_file_chunk, encode_write_file_commit,
};
use acc_protocol::write_resume::{
    encode_write_file_resume, parse_write_file_resume_response, FileIdentity, WriteResumeAction,
};
use acc_protocol::{BinaryCommand, BinaryErrorCode, BinaryPingState, HOST_ID};
use serde::Serialize;
use tauri::{AppHandle, Emitter, State};
use ts_rs::TS;

use crate::commands::connection_test::ConnectionTestSlot as RunSlot;
use crate::commands::device::background_service;
use crate::commands::unicast_target;
use crate::events::DEVICE_COMPLIANCE_PROGRESS;
use crate::oplog::{self, OpActor, OpEntry, OpOutcome};
use crate::state::AppState;

/// Between the two groups of motor reads, so motion with time shows.
const MOTOR_SAMPLE_PAUSE: Duration = Duration::from_millis(1_500);
/// What the write test sends. It is never stored: the COMMIT carries a wrong CRC32.
const WRITE_TEST_DATA: &[u8] = b"ACC compliance test. The commit CRC is wrong on purpose.\r\n";

// ── DTOs ────────────────────────────────────────────────────────────────

/// `acc_protocol::compliance::Verdict`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../../src/ipc/ComplianceVerdictDto.ts")]
pub enum ComplianceVerdictDto {
    RealConfirmed,
    MockSuspected,
    RespondsUnverified,
    AppNotImplemented,
    HandlerPresentOnly,
    Missing,
    SpecMismatch,
    DeliveredNoAnswer,
    LinkProblem,
    NotTested,
    Cancelled,
}

impl From<Verdict> for ComplianceVerdictDto {
    fn from(value: Verdict) -> Self {
        match value {
            Verdict::RealConfirmed => Self::RealConfirmed,
            Verdict::MockSuspected => Self::MockSuspected,
            Verdict::RespondsUnverified => Self::RespondsUnverified,
            Verdict::AppNotImplemented => Self::AppNotImplemented,
            Verdict::HandlerPresentOnly => Self::HandlerPresentOnly,
            Verdict::Missing => Self::Missing,
            Verdict::SpecMismatch => Self::SpecMismatch,
            Verdict::DeliveredNoAnswer => Self::DeliveredNoAnswer,
            Verdict::LinkProblem => Self::LinkProblem,
            Verdict::NotTested => Self::NotTested,
            Verdict::Cancelled => Self::Cancelled,
        }
    }
}

/// `acc_protocol::compliance::Confidence`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../../src/ipc/ComplianceConfidenceDto.ts")]
pub enum ComplianceConfidenceDto {
    High,
    Medium,
    Low,
    None,
}

impl From<Confidence> for ComplianceConfidenceDto {
    fn from(value: Confidence) -> Self {
        match value {
            Confidence::High => Self::High,
            Confidence::Medium => Self::Medium,
            Confidence::Low => Self::Low,
            Confidence::None => Self::None,
        }
    }
}

/// What answered the run.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../../src/ipc/ComplianceTargetDto.ts")]
pub enum ComplianceTargetDto {
    /// ACC's in-process virtual device: not firmware at all.
    VirtualFixture,
    /// `0x07` said VD.
    Vd,
    /// `0x07` said STM32.
    Board,
    /// No usable `0x07` answer.
    Unknown,
}

/// A piece of evidence: a code the UI translates (`Compliance_Note_<code>`) and its parameters.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/ComplianceNoteDto.ts")]
pub struct ComplianceNoteDto {
    pub code: String,
    pub params: BTreeMap<String, String>,
}

impl From<Note> for ComplianceNoteDto {
    fn from(note: Note) -> Self {
        // The runner tests trip this on a code the UI has no sentence for.
        debug_assert!(judge::NOTE_CODES.contains(&note.code), "{}", note.code);
        Self {
            code: note.code.to_owned(),
            params: note
                .params
                .into_iter()
                .map(|(name, value)| (name.to_owned(), value))
                .collect(),
        }
    }
}

/// One request and what came of it.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/ComplianceExchangeDto.ts")]
pub struct ComplianceExchangeDto {
    /// Why it was sent, e.g. `request`, `wrong_length`, `link_check`.
    pub purpose: String,
    pub request_hex: String,
    /// `Answer::code`: `ok`, `unsupported`, `cmd_error`, `no_answer`, …
    pub outcome: String,
    pub error_code: Option<u8>,
    /// The response frame, header included.
    pub response_hex: Option<String>,
    pub latency_ms: u32,
    /// Since the run started.
    pub at_ms: u32,
}

/// One command's result.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/ComplianceRowDto.ts")]
pub struct ComplianceRowDto {
    pub opcode: u8,
    pub command: String,
    pub verdict: ComplianceVerdictDto,
    pub confidence: ComplianceConfidenceDto,
    pub notes: Vec<ComplianceNoteDto>,
    pub exchanges: Vec<ComplianceExchangeDto>,
}

/// `device_compliance_run`'s result; also what the JSON export writes.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/ComplianceReportDto.ts")]
pub struct ComplianceReportDto {
    pub device_id: u8,
    pub started_at_ms: f64,
    pub finished_at_ms: f64,
    pub app_version: String,
    pub target: ComplianceTargetDto,
    /// `virtual`, `xbee` or `direct`.
    pub link: String,
    pub write_restore: bool,
    /// The run was cancelled: the rows not reached say so.
    pub cancelled: bool,
    pub firmware_version: Option<String>,
    pub protocol_version: Option<String>,
    pub device_kind: Option<u8>,
    /// How the device answers an opcode nothing defines (an `Answer::code`).
    pub unknown_reply: Option<String>,
    /// Whether it refused an empty `GET_FILE`: without that no dangerous command is probed.
    pub length_check_confirmed: bool,
    pub notes: Vec<ComplianceNoteDto>,
    pub calibration: Vec<ComplianceExchangeDto>,
    pub rows: Vec<ComplianceRowDto>,
}

/// The `device://compliance-progress` payload, sent as each command is taken up.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/ComplianceProgressDto.ts")]
pub struct ComplianceProgressDto {
    pub device_id: u8,
    /// Commands with a verdict so far.
    pub done: u32,
    pub total: u32,
    pub opcode: u8,
    pub command: String,
}

// ── the link ────────────────────────────────────────────────────────────

/// One exchange with the device under test.
pub(crate) trait ProbeLink: Send {
    /// Sends `packet` once: what came of it, and how long the exchange itself took.
    fn exchange(
        &mut self,
        device_id: u8,
        packet: Vec<u8>,
    ) -> impl Future<Output = (ProbeOutcome, Duration)> + Send;

    /// Whether a motion file transfer is running: the write test then leaves the write session alone.
    fn transfer_running(&self) -> bool {
        false
    }
}

/// The live serial service, borrowed for one exchange at a time.
struct AppLink<'a>(&'a AppState);

impl ProbeLink for AppLink<'_> {
    async fn exchange(&mut self, device_id: u8, packet: Vec<u8>) -> (ProbeOutcome, Duration) {
        let Ok(mut service) = background_service(self.0).await else {
            return (ProbeOutcome::NotConnected, Duration::ZERO);
        };
        let started = Instant::now();
        let outcome = service.probe(device_id, &packet).await;
        (outcome, started.elapsed())
    }

    fn transfer_running(&self) -> bool {
        self.0.motion_transfer.is_active()
    }
}

// ── the run ─────────────────────────────────────────────────────────────

/// Why a run ended early.
#[derive(Debug)]
enum Abort {
    Cancelled,
    /// PING stopped answering, or the port failed.
    LinkLost,
}

type Step<T> = Result<T, Abort>;

/// Where an exchange is recorded.
#[derive(Clone, Copy)]
enum Log {
    Row(BinaryCommand),
    Calibration,
}

#[derive(Default)]
struct Row {
    assessment: Option<Assessment>,
    exchanges: Vec<ComplianceExchangeDto>,
}

/// The file the path commands are tried on.
struct Sample {
    path: String,
    listed: u64,
    content: Option<Vec<u8>>,
    /// The device itself has shown that `content` is the whole file.
    proven: bool,
}

/// What the write test needs from the read-only pass.
struct Found {
    files: Option<Vec<FileEntry>>,
    sample: Option<Sample>,
    /// The stored schedule, or why it cannot be written back.
    schedule: Result<Vec<u8>, &'static str>,
}

struct Run<'a, L> {
    link: &'a mut L,
    device_id: u8,
    cancel: CancellationToken,
    /// Set while a write and what must follow it run: a cancel waits for them.
    shielded: bool,
    started: Instant,
    /// In `CATALOGUE` order.
    rows: Vec<Row>,
    calibration: Vec<ComplianceExchangeDto>,
    pongs: Vec<(u64, Vec<u8>)>,
    notes: Vec<Note>,
    unknown_reply: Option<&'static str>,
    length_checked: bool,
    version: Option<DeviceVersion>,
    on_progress: &'a mut (dyn FnMut(ComplianceProgressDto) + Send + Sync),
}

fn index(command: BinaryCommand) -> usize {
    CATALOGUE
        .iter()
        .position(|(listed, _)| *listed == command)
        .expect("every probed command is in the catalogue")
}

fn safety(command: BinaryCommand) -> Safety {
    CATALOGUE[index(command)].1
}

fn hex(bytes: &[u8]) -> String {
    let pairs: Vec<String> = bytes.iter().map(|b| format!("{b:02X}")).collect();
    pairs.join(" ")
}

fn unix_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX))
}

fn not_tested(reason: &'static str) -> Assessment {
    Assessment::new(Verdict::NotTested, Confidence::None, reason)
}

fn bad_layout() -> Assessment {
    Assessment::new(Verdict::SpecMismatch, Confidence::High, "bad_layout")
}

impl<L: ProbeLink> Run<'_, L> {
    fn elapsed_ms(&self) -> u64 {
        u64::try_from(self.started.elapsed().as_millis()).unwrap_or(u64::MAX)
    }

    fn check_cancel(&self) -> Step<()> {
        if !self.shielded && self.cancel.is_cancelled() {
            return Err(Abort::Cancelled);
        }
        Ok(())
    }

    // ── exchanges ──

    /// Sends `frame` once and records it. A state-changing request goes through here only.
    async fn send(&mut self, log: Log, purpose: &str, frame: Vec<u8>) -> Step<Answer> {
        let opcode = frame[2];
        let request_hex = hex(&frame);
        let (outcome, latency) = self.link.exchange(self.device_id, frame).await;
        let answer = Answer::classify(opcode, &outcome);
        let at = self.elapsed_ms();
        let exchange = ComplianceExchangeDto {
            purpose: purpose.to_owned(),
            request_hex,
            outcome: answer.code().to_owned(),
            error_code: answer.error_code(),
            response_hex: match &outcome {
                ProbeOutcome::Reply(bytes) => Some(hex(bytes)),
                _ => None,
            },
            latency_ms: u32::try_from(latency.as_millis()).unwrap_or(u32::MAX),
            at_ms: u32::try_from(at).unwrap_or(u32::MAX),
        };
        match log {
            Log::Row(command) => self.rows[index(command)].exchanges.push(exchange),
            Log::Calibration => self.calibration.push(exchange),
        }
        match &answer {
            Answer::Ok(payload) if opcode == BinaryCommand::Ping.as_u8() => {
                self.pongs.push((at, payload.clone()));
            }
            Answer::NotConnected | Answer::PortError(_) => return Err(Abort::LinkLost),
            _ => {}
        }
        Ok(answer)
    }

    /// [`Run::send`] that a cancel interrupts, also while it waits for the port.
    async fn send_unless_cancelled(
        &mut self,
        log: Log,
        purpose: &str,
        frame: Vec<u8>,
    ) -> Step<Answer> {
        if self.shielded {
            return self.send(log, purpose, frame).await;
        }
        self.check_cancel()?;
        let cancel = self.cancel.clone();
        tokio::select! {
            biased;
            () = cancel.cancelled() => Err(Abort::Cancelled),
            answer = self.send(log, purpose, frame) => answer,
        }
    }

    /// A probe that changes nothing (read-only or wrong-length), repeated by [`settle`]'s rule.
    /// A dangerous command is not sent again after silence: whether it ran is unknown.
    async fn probe(&mut self, log: Log, purpose: &str, frame: Vec<u8>) -> Step<Answer> {
        let dangerous = matches!(log, Log::Row(command) if safety(command) == Safety::Dangerous);
        let mut answers = Vec::new();
        loop {
            answers.push(
                self.send_unless_cancelled(log, purpose, frame.clone())
                    .await?,
            );
            let stands = match settle(&answers) {
                Some(standing) => standing,
                None if dangerous && answers.last().is_some_and(Answer::is_silent) => {
                    answers.len() - 1
                }
                None => continue,
            };
            let answer = answers.swap_remove(stands);
            if answer.is_silent() {
                self.check_link("link_check").await?;
            }
            return Ok(answer);
        }
    }

    /// The real request of a command that only reads and takes no payload.
    async fn read(&mut self, command: BinaryCommand, purpose: &str) -> Step<Answer> {
        let frame = request(self.device_id, command.as_u8(), &[]);
        self.probe(Log::Row(command), purpose, frame).await
    }

    /// A file's content by `GET_FILE`, when it reads cleanly.
    async fn read_file(&mut self, log: Log, purpose: &str, path: &str) -> Step<Option<Vec<u8>>> {
        let frame = encode_get_file(HOST_ID, self.device_id, path);
        Ok(match self.probe(log, purpose, frame).await? {
            Answer::Ok(payload) => judge::file_content(path, &payload).map(<[u8]>::to_vec),
            _ => None,
        })
    }

    /// PINGs until one is answered. An empty PING only: one with a time would set the clock.
    async fn check_link(&mut self, purpose: &str) -> Step<()> {
        for _ in 0..MAX_ATTEMPTS {
            let frame = request(self.device_id, BinaryCommand::Ping.as_u8(), &[]);
            let answer = self
                .send_unless_cancelled(Log::Row(BinaryCommand::Ping), purpose, frame)
                .await?;
            if matches!(answer, Answer::Ok(_)) {
                return Ok(());
            }
        }
        Err(Abort::LinkLost)
    }

    async fn pause(&self, length: Duration) -> Step<()> {
        tokio::select! {
            () = self.cancel.cancelled() => Err(Abort::Cancelled),
            () = tokio::time::sleep(length) => Ok(()),
        }
    }

    // ── rows ──

    fn begin(&mut self, command: BinaryCommand) {
        let done = self
            .rows
            .iter()
            .filter(|row| row.assessment.is_some())
            .count();
        (self.on_progress)(ComplianceProgressDto {
            device_id: self.device_id,
            done: u32::try_from(done).unwrap_or(u32::MAX),
            total: u32::try_from(CATALOGUE.len()).unwrap_or(u32::MAX),
            opcode: command.as_u8(),
            command: command.name().to_owned(),
        });
    }

    fn assess(&mut self, command: BinaryCommand, assessment: Assessment) {
        self.rows[index(command)].assessment = Some(assessment);
    }

    /// Replaces a verdict with a later one, keeping the earlier evidence after the new.
    fn reassess(&mut self, command: BinaryCommand, mut assessment: Assessment) {
        if let Some(earlier) = self.rows[index(command)].assessment.take() {
            assessment.notes.extend(earlier.notes);
        }
        self.assess(command, assessment);
    }

    fn note(&mut self, command: BinaryCommand, note: Note) {
        if let Some(assessment) = &mut self.rows[index(command)].assessment {
            assessment.notes.push(note);
        }
    }

    /// Whether the wrong-length probe found the handler and nothing wrong with it.
    fn handler_only(&self, command: BinaryCommand) -> bool {
        self.verdict(command) == Some(Verdict::HandlerPresentOnly)
    }

    fn verdict(&self, command: BinaryCommand) -> Option<Verdict> {
        self.rows[index(command)]
            .assessment
            .as_ref()
            .map(|a| a.verdict)
    }

    fn last_pong(&self) -> Option<acc_protocol::PongStatus> {
        self.pongs
            .last()
            .and_then(|(_, payload)| try_parse_pong_response(payload))
    }

    // ── the read-only pass ──

    async fn flow(&mut self, write_restore: bool) -> Step<()> {
        self.begin(BinaryCommand::Ping);
        self.check_link("baseline").await?;
        self.calibrate().await?;
        self.get_version().await?;
        self.motors().await?;
        let files = self.files().await?;
        let sample = self
            .file_reads(files.as_deref().unwrap_or_default())
            .await?;
        let schedule = self.operate_time().await?;
        self.wrong_length_probes(write_restore).await?;
        if write_restore {
            self.write_test(Found {
                files,
                sample,
                schedule,
            })
            .await?;
        }
        self.check_link("final").await
    }

    async fn calibrate(&mut self) -> Step<()> {
        let frame = request(self.device_id, UNDEFINED_OPCODE, &[]);
        let unknown = self
            .probe(Log::Calibration, "unknown_opcode", frame)
            .await?;
        self.unknown_reply = Some(unknown.code());

        let frame = request(self.device_id, BinaryCommand::GetFile.as_u8(), &[]);
        let empty = self.probe(Log::Calibration, "length_check", frame).await?;
        self.length_checked = matches!(
            empty.error_code().and_then(BinaryErrorCode::from_u8),
            Some(BinaryErrorCode::InvalidInput | BinaryErrorCode::InvalidParam)
        );
        Ok(())
    }

    async fn get_version(&mut self) -> Step<()> {
        let command = BinaryCommand::GetVersion;
        self.begin(command);
        let assessment = match self.read(command, "request").await? {
            Answer::Ok(payload) => {
                let (assessment, version) = judge::version(&payload);
                self.version = version;
                assessment
            }
            answer => judge::failed(&answer),
        };
        self.assess(command, assessment);
        Ok(())
    }

    async fn motors(&mut self) -> Step<()> {
        let command = BinaryCommand::GetMotors;
        self.begin(command);
        let (assessment, descriptors) = match self.read(command, "request").await? {
            Answer::Ok(payload) => judge::motors(&payload),
            answer => (judge::failed(&answer), Vec::new()),
        };
        self.assess(command, assessment);

        // Three reads back to back, a pause, two more: per-request steps and motion with time differ.
        let command = BinaryCommand::GetMotorState;
        self.begin(command);
        let assessment = match self.read(command, "request").await? {
            Answer::Ok(payload) => {
                let mut samples = vec![(self.elapsed_ms(), payload)];
                while samples.len() < 5 {
                    if samples.len() == 3 {
                        self.pause(MOTOR_SAMPLE_PAUSE).await?;
                    }
                    let Answer::Ok(payload) = self.read(command, "sample").await? else {
                        break;
                    };
                    samples.push((self.elapsed_ms(), payload));
                }
                let playing = self
                    .last_pong()
                    .is_some_and(|pong| pong.state == BinaryPingState::Playing.as_u8());
                judge::motor_states(&samples, &descriptors, playing)
            }
            answer => judge::failed(&answer),
        };
        self.assess(command, assessment);
        Ok(())
    }

    async fn files(&mut self) -> Step<Option<Vec<FileEntry>>> {
        let command = BinaryCommand::GetFiles;
        self.begin(command);
        let (assessment, files) = match self.read(command, "request").await? {
            Answer::Ok(payload) => {
                let (assessment, files) = judge::files(&payload);
                (assessment, Some(files))
            }
            answer => (judge::failed(&answer), None),
        };
        self.assess(command, assessment);
        Ok(files)
    }

    /// `0x21`, `0x24`, `0x25` and `0x23` on one listed file, each checked against the others.
    async fn file_reads(&mut self, files: &[FileEntry]) -> Step<Option<Sample>> {
        let chosen = judge::sample_candidates(files).into_iter().find(|f| {
            !f.path
                .trim_start_matches('/')
                .eq_ignore_ascii_case(MT_SC_PATH)
        });
        let Some(entry) = chosen else {
            for command in [
                BinaryCommand::GetFile,
                BinaryCommand::ReadFileChunk,
                BinaryCommand::FileCrc32,
                BinaryCommand::VerifyFile,
            ] {
                self.probe_without_file(command).await?;
            }
            return Ok(None);
        };
        let (path, listed) = (entry.path.clone(), entry.size);
        let device = self.device_id;

        let command = BinaryCommand::GetFile;
        self.begin(command);
        let frame = encode_get_file(HOST_ID, device, &path);
        let mut content = None;
        let assessment = match self.probe(Log::Row(command), "request", frame).await? {
            Answer::Ok(payload) => {
                content = judge::file_content(&path, &payload).map(<[u8]>::to_vec);
                judge::get_file(&path, listed, &payload)
            }
            answer => judge::failed(&answer),
        };
        self.assess(command, assessment);

        let chunks = self
            .read_in_chunks(&path, listed, content.as_deref())
            .await?;
        // A read that had to replace bytes is not what the device holds.
        let reference = chunks
            .as_deref()
            .or(content.as_deref())
            .filter(|data| !data.windows(3).any(|w| w == "\u{fffd}".as_bytes()));

        let command = BinaryCommand::FileCrc32;
        self.begin(command);
        let frame = encode_file_crc32(HOST_ID, device, &path);
        let mut crc_same = None;
        let assessment = match self.probe(Log::Row(command), "request", frame).await? {
            Answer::Ok(payload) => {
                let assessment = judge::file_crc32(&path, &payload, reference);
                if reference.is_some() {
                    crc_same = Some(assessment.verdict == Verdict::RealConfirmed);
                }
                assessment
            }
            answer => judge::failed(&answer),
        };
        self.assess(command, assessment);

        let text = content
            .as_deref()
            .or(chunks.as_deref())
            .and_then(|data| std::str::from_utf8(data).ok())
            .filter(|text| !text.contains('\0'));
        let mut flags = (None, None);
        if let Some(text) = text {
            let command = BinaryCommand::VerifyFile;
            self.begin(command);
            let frame = encode_verify_file(HOST_ID, device, &path, text);
            let same = self.probe(Log::Row(command), "same_content", frame).await?;
            let frame = encode_verify_file(HOST_ID, device, &path, &format!("#{text}"));
            let altered = self
                .probe(Log::Row(command), "altered_content", frame)
                .await?;
            let assessment = match (&same, &altered) {
                (Answer::Ok(same), Answer::Ok(altered)) => {
                    flags = (
                        judge::verify_flag(&path, same),
                        judge::verify_flag(&path, altered),
                    );
                    judge::verify(&path, same, altered)
                }
                (Answer::Ok(_), other) | (other, _) => judge::failed(other),
            };
            self.assess(command, assessment);
        } else {
            self.probe_without_file(BinaryCommand::VerifyFile).await?;
        }

        if judge::is_seed_listing(files) {
            for command in [
                BinaryCommand::GetFile,
                BinaryCommand::ReadFileChunk,
                BinaryCommand::FileCrc32,
                BinaryCommand::VerifyFile,
            ] {
                if let Some(a) = &mut self.rows[index(command)].assessment {
                    if a.verdict == Verdict::RealConfirmed {
                        a.verdict = Verdict::RespondsUnverified;
                        a.confidence = Confidence::Low;
                        a.notes.push(Note::plain("seed_store"));
                    }
                }
            }
        }

        let chunks_same = chunks.as_ref().zip(content.as_ref()).map(|(a, b)| a == b);
        let shown_whole = flags == (Some(true), Some(false))
            || crc_same == Some(true)
            || chunks_same == Some(true);
        let contradicted =
            flags.0 == Some(false) || crc_same == Some(false) || chunks_same == Some(false);
        let proven = shown_whole
            && !contradicted
            && content
                .as_ref()
                .is_some_and(|data| judge::size_agrees(listed, data));
        Ok(Some(Sample {
            path,
            listed,
            content,
            proven,
        }))
    }

    /// A path command when there is no file to try it on.
    async fn probe_without_file(&mut self, command: BinaryCommand) -> Step<()> {
        self.begin(command);
        let payload = wrong_length_payload(command).unwrap_or_default();
        let frame = request(self.device_id, command.as_u8(), payload);
        let answer = self.probe(Log::Row(command), "wrong_length", frame).await?;
        let assessment = judge::wrong_length(&answer).and(Note::plain("no_sample_file"));
        self.assess(command, assessment);
        Ok(())
    }

    /// `0x24` from offset 0 to the end of the file; the bytes, when every chunk was well formed.
    async fn read_in_chunks(
        &mut self,
        path: &str,
        listed: u64,
        reference: Option<&[u8]>,
    ) -> Step<Option<Vec<u8>>> {
        let command = BinaryCommand::ReadFileChunk;
        self.begin(command);
        let mut data = Vec::new();
        loop {
            let offset = u32::try_from(data.len()).unwrap_or(u32::MAX);
            let frame = encode_read_file_chunk(HOST_ID, self.device_id, path, offset, 512);
            let payload = match self.probe(Log::Row(command), "request", frame).await? {
                Answer::Ok(payload) => payload,
                answer => {
                    self.assess(command, judge::failed(&answer));
                    return Ok(None);
                }
            };
            let Some(chunk) = parse_read_file_chunk_response(&payload)
                .filter(|chunk| chunk.offset == offset)
                // A chunk that neither ends the file nor carries bytes would loop for ever.
                .filter(|chunk| chunk.end_of_file || !chunk.data.is_empty())
                .filter(|_| data.len() as u64 <= 2 * judge::SAMPLE_MAX_BYTES)
            else {
                self.assess(command, bad_layout());
                return Ok(None);
            };
            data.extend_from_slice(&chunk.data);
            if chunk.end_of_file {
                self.assess(command, judge::read_chunks(&data, listed, reference));
                return Ok(Some(data));
            }
        }
    }

    /// `0x31`, cross-checked with the file it is stored in.
    async fn operate_time(&mut self) -> Step<Result<Vec<u8>, &'static str>> {
        let command = BinaryCommand::GetOperateTime;
        self.begin(command);
        let mut answer = self.read(command, "request").await?;
        // The first call after a device boots answers with an error.
        if answer.error_code() == Some(BinaryErrorCode::Unknown.as_u8()) {
            answer = self.read(command, "request").await?;
        }
        let mut schedule = Err("no_stored_schedule");
        let assessment = match answer {
            Answer::Ok(payload) => {
                let file = self
                    .read_file(Log::Row(command), "cross_check", MT_SC_PATH)
                    .await?;
                let text = file.and_then(|bytes| String::from_utf8(bytes).ok());
                let assessment = judge::operate_time(&payload, text.as_deref());
                schedule = match assessment.verdict {
                    Verdict::RealConfirmed | Verdict::RespondsUnverified => Ok(payload),
                    _ => Err("schedule_not_trusted"),
                };
                assessment
            }
            answer => match answer.error_code().and_then(BinaryErrorCode::from_u8) {
                Some(BinaryErrorCode::Unknown | BinaryErrorCode::FileNotFound) => Assessment::new(
                    Verdict::HandlerPresentOnly,
                    Confidence::Medium,
                    "no_schedule_or_stub",
                ),
                _ => judge::failed(&answer),
            },
        };
        self.assess(command, assessment);
        Ok(schedule)
    }

    /// Every command that changes something, with a payload no device accepts.
    async fn wrong_length_probes(&mut self, write_restore: bool) -> Step<()> {
        for (command, safety) in CATALOGUE {
            let Some(payload) = wrong_length_payload(command) else {
                continue;
            };
            if safety == Safety::ReadOnly {
                continue;
            }
            self.begin(command);
            if !self.length_checked {
                self.assess(command, not_tested("length_check_unconfirmed"));
                continue;
            }
            // The fixture clears the flag whatever the payload: leave a real error to be read.
            if command == BinaryCommand::ErrorClear
                && self.last_pong().is_some_and(|pong| pong.has_error)
            {
                self.assess(command, not_tested("device_reports_error"));
                continue;
            }
            let frame = request(self.device_id, command.as_u8(), payload);
            let answer = self.probe(Log::Row(command), "wrong_length", frame).await?;
            let mut assessment = judge::wrong_length(&answer);
            if matches!(answer, Answer::Ok(_)) {
                match command {
                    BinaryCommand::ErrorClear => {
                        assessment = assessment.and(Note::plain("flag_may_be_cleared"));
                    }
                    BinaryCommand::Reboot => {
                        assessment = assessment.and(Note::plain("may_have_restarted"));
                    }
                    _ => {}
                }
            }
            if assessment.verdict == Verdict::HandlerPresentOnly {
                let never = safety == Safety::Dangerous
                    || matches!(
                        command,
                        BinaryCommand::ErrorClear | BinaryCommand::WriteFileResume
                    );
                if never {
                    assessment = assessment.and(Note::plain("never_run"));
                } else if !write_restore {
                    assessment = assessment.and(Note::plain("write_test_off"));
                }
            }
            self.assess(command, assessment);
            if command == BinaryCommand::Reboot {
                self.check_link("after_reboot_probe").await?;
            }
        }
        Ok(())
    }

    // ── the opt-in write test ──

    /// The only place a state-changing request is sent with a valid payload. Each part runs only
    /// where the wrong-length probe found a sound handler, and is sent once.
    async fn write_test(&mut self, found: Found) -> Step<()> {
        self.check_cancel()?;
        self.rewrite_file(found.sample.as_ref()).await?;
        self.check_cancel()?;
        self.rewrite_schedule(found.schedule).await?;
        self.check_cancel()?;
        self.abandoned_upload(found.files.as_deref()).await
    }

    fn skip_write(&mut self, command: BinaryCommand, reason: &'static str) {
        self.reassess(command, not_tested(reason));
    }

    /// `SAVE_FILE` with the bytes the file already holds, read back afterwards.
    async fn rewrite_file(&mut self, sample: Option<&Sample>) -> Step<()> {
        let command = BinaryCommand::SaveFile;
        if !self.handler_only(command) {
            return Ok(());
        }
        let usable = sample.filter(|s| s.proven).and_then(|s| {
            let content = s.content.as_deref()?;
            let text = std::str::from_utf8(content).ok()?;
            (!text.contains('\0') && judge::size_agrees(s.listed, content))
                .then_some((s.path.as_str(), text))
        });
        let Some((path, text)) = usable else {
            self.skip_write(command, "no_suitable_file");
            return Ok(());
        };
        self.begin(command);
        let now = self
            .read_file(Log::Row(command), "before_write", path)
            .await?;
        if now.as_deref() != Some(text.as_bytes()) {
            self.skip_write(command, "file_changed");
            return Ok(());
        }

        self.check_cancel()?;
        self.shielded = true;
        let frame = encode_save_file(HOST_ID, self.device_id, path, text);
        let answer = self.send(Log::Row(command), "rewrite", frame).await?;
        let readback = self.read_file(Log::Row(command), "read_back", path).await?;
        self.shielded = false;

        let assessment = judge::save_file(path, &answer, text.as_bytes(), readback.as_deref());
        self.reassess(command, assessment);
        Ok(())
    }

    /// `SET_OPERATE_TIME` with the 43 bytes `GET_OPERATE_TIME` just answered, read back afterwards.
    async fn rewrite_schedule(&mut self, schedule: Result<Vec<u8>, &'static str>) -> Step<()> {
        let command = BinaryCommand::SetOperateTime;
        if !self.handler_only(command) {
            return Ok(());
        }
        let original = match schedule {
            Ok(original) => original,
            Err(reason) => {
                self.skip_write(command, reason);
                return Ok(());
            }
        };
        self.begin(command);
        let get = request(self.device_id, BinaryCommand::GetOperateTime.as_u8(), &[]);
        let now = self
            .probe(Log::Row(command), "before_write", get.clone())
            .await?;
        if now != Answer::Ok(original.clone()) {
            self.skip_write(command, "schedule_changed_since_read");
            return Ok(());
        }
        let file_before = self
            .read_file(Log::Row(command), "before_write", MT_SC_PATH)
            .await?;

        self.check_cancel()?;
        self.shielded = true;
        let frame = request(self.device_id, command.as_u8(), &original);
        let answer = self.send(Log::Row(command), "rewrite", frame).await?;
        let readback = match self.probe(Log::Row(command), "read_back", get).await? {
            Answer::Ok(payload) => Some(payload),
            _ => None,
        };
        let file_after = self
            .read_file(Log::Row(command), "read_back", MT_SC_PATH)
            .await?;
        self.shielded = false;

        let mut assessment = judge::set_operate_time(&answer, &original, readback.as_deref());
        if file_before != file_after {
            assessment = assessment.and(Note::plain("mt_sc_rewritten"));
        }
        self.reassess(command, assessment);
        Ok(())
    }

    /// `0x26`–`0x28` on a new `Motion/` name, committed with a wrong CRC32 so that the device
    /// deletes it; then the listing must not show it.
    async fn abandoned_upload(&mut self, files: Option<&[FileEntry]>) -> Step<()> {
        const PARTS: [BinaryCommand; 3] = [
            BinaryCommand::WriteFileBegin,
            BinaryCommand::WriteFileChunk,
            BinaryCommand::WriteFileCommit,
        ];
        if !PARTS.iter().all(|&command| self.handler_only(command)) {
            return Ok(());
        }
        let skip = |run: &mut Self, reason| {
            for command in PARTS {
                run.skip_write(command, reason);
            }
            Ok(())
        };
        if self.link.transfer_running() {
            return skip(self, "transfer_running");
        }
        let Some(files) = files else {
            return skip(self, "no_listing");
        };
        let listed = |files: &[FileEntry], path: &str| {
            files
                .iter()
                .any(|f| f.path.trim_start_matches('/').eq_ignore_ascii_case(path))
        };
        let mut serial = unix_ms();
        let path = loop {
            let path = format!("Motion/CT{:06X}.TXT", serial & 0x00FF_FFFF);
            if !listed(files, &path) {
                break path;
            }
            serial += 1;
        };

        let data = WRITE_TEST_DATA;
        let size = u32::try_from(data.len()).unwrap_or(u32::MAX);
        let crc32 = crc32_iso_hdlc(data);
        let identity = FileIdentity {
            total_size: size,
            crc32: !crc32,
        };

        // BEGIN replaces whatever partial the device holds: ask first, where it can be asked.
        let resume = BinaryCommand::WriteFileResume;
        if self.verdict(resume) != Some(Verdict::Missing) {
            if !self.handler_only(resume) {
                return skip(self, "write_state_unknown");
            }
            let frame = encode_write_file_resume(
                HOST_ID,
                self.device_id,
                &path,
                identity,
                WriteResumeAction::Query,
            );
            let status = match self.probe(Log::Row(resume), "query", frame).await? {
                Answer::Ok(payload) => parse_write_file_resume_response(&payload),
                _ => None,
            };
            let Some(status) = status else {
                return skip(self, "write_state_unknown");
            };
            self.reassess(
                resume,
                Assessment::new(
                    Verdict::RespondsUnverified,
                    Confidence::Low,
                    "query_answered",
                ),
            );
            if status.holds_partial() {
                return skip(self, "partial_held");
            }
        }

        let [begin, chunk, commit] = PARTS;
        self.check_cancel()?;
        self.begin(begin);
        self.shielded = true;
        // Said before anything is sent: a run the link ends here still names what it may have left.
        self.notes
            .push(Note::with("cleanup_unconfirmed", "path", &path));
        let device = self.device_id;
        let frame = encode_write_file_begin(HOST_ID, device, &path, size, !crc32);
        let began = self.send(Log::Row(begin), "new_file", frame).await?;
        // Unless it was clearly refused, a session may be open: COMMIT closes it.
        let refused = began.is_missing() || began.error_code().is_some();
        let mut chunked = None;
        if matches!(began, Answer::Ok(_)) && !self.cancel.is_cancelled() {
            let frame = encode_write_file_chunk(HOST_ID, device, &path, 0, data);
            chunked = Some(self.send(Log::Row(chunk), "new_file", frame).await?);
        }
        let mut committed = None;
        let mut listing = None;
        if !refused {
            let frame = encode_write_file_commit(HOST_ID, device, &path);
            committed = Some(self.send(Log::Row(commit), "wrong_crc", frame).await?);
            let frame = request(device, BinaryCommand::GetFiles.as_u8(), &[]);
            listing = match self
                .probe(Log::Row(commit), "confirm_absent", frame)
                .await?
            {
                Answer::Ok(payload) => Some(judge::files(&payload).1),
                _ => None,
            };
        }
        self.shielded = false;
        // A refused BEGIN opened nothing, and a listing says what became of the name.
        if refused || listing.is_some() {
            self.notes.retain(|note| note.code != "cleanup_unconfirmed");
        }

        self.reassess(begin, judge::write_begin(&path, &began));
        match &chunked {
            Some(answer) => {
                let stored = committed
                    .as_ref()
                    .is_some_and(|c| judge::commit_crc_is(c, crc32));
                self.reassess(chunk, judge::write_chunk(&path, answer, stored));
            }
            None => self.note(chunk, Note::plain("chunk_not_sent")),
        }
        match (&chunked, &committed) {
            (Some(Answer::Ok(_)), Some(answer)) => {
                self.reassess(commit, judge::write_commit(&path, answer, crc32));
            }
            _ => self.note(commit, Note::plain("cleanup_only")),
        }
        if committed.is_some() {
            let note = |code| Note::with(code, "path", &path);
            match listing {
                Some(files) if listed(&files, &path) => {
                    self.reassess(
                        commit,
                        Assessment {
                            verdict: Verdict::SpecMismatch,
                            confidence: Confidence::High,
                            notes: vec![note("test_file_left")],
                        },
                    );
                    self.notes.push(note("test_file_left"));
                }
                Some(_) => self.note(commit, note("test_file_absent")),
                None => self.note(commit, note("cleanup_unconfirmed")),
            }
        }
        Ok(())
    }

    // ── the report ──

    /// Gives every command without a verdict one that says why, and judges PING from every PONG.
    fn finish(&mut self, end: &Step<()>) {
        if matches!(end, Err(Abort::LinkLost)) {
            self.notes.push(Note::plain(if self.pongs.is_empty() {
                "baseline_ping_failed"
            } else {
                "link_lost"
            }));
        }
        if !self.pongs.is_empty() {
            let assessment = judge::pong(&self.pongs).and(Note::plain("ping_time_not_sent"));
            self.assess(BinaryCommand::Ping, assessment);
        }
        let reason = match end {
            Err(Abort::Cancelled) => {
                Assessment::new(Verdict::Cancelled, Confidence::None, "cancelled")
            }
            Err(Abort::LinkLost) => {
                Assessment::new(Verdict::LinkProblem, Confidence::None, "link_lost")
            }
            Ok(()) => not_tested("not_reached"),
        };
        for row in &mut self.rows {
            row.assessment.get_or_insert_with(|| reason.clone());
        }
    }
}

/// What a run is asked to do, and what it runs over.
pub(crate) struct RunOptions {
    pub device_id: u8,
    pub write_restore: bool,
    pub virtual_mode: bool,
    pub link_kind: LinkKind,
    pub app_version: String,
}

/// Runs the whole test over `link`. Never fails: a cancel or a lost link ends it early with the
/// verdicts reached so far.
pub(crate) async fn run_over<L: ProbeLink>(
    link: &mut L,
    options: RunOptions,
    cancel: CancellationToken,
    on_progress: &mut (dyn FnMut(ComplianceProgressDto) + Send + Sync),
) -> ComplianceReportDto {
    let started_at_ms = unix_ms();
    let mut run = Run {
        link,
        device_id: options.device_id,
        cancel,
        shielded: false,
        started: Instant::now(),
        rows: CATALOGUE.iter().map(|_| Row::default()).collect(),
        calibration: Vec::new(),
        pongs: Vec::new(),
        notes: Vec::new(),
        unknown_reply: None,
        length_checked: false,
        version: None,
        on_progress,
    };
    let end = run.flow(options.write_restore).await;
    run.finish(&end);

    let kind = run.version.map(|v| v.device_kind);
    let target = match kind {
        _ if options.virtual_mode => ComplianceTargetDto::VirtualFixture,
        Some(DeviceKind::Virtual) => ComplianceTargetDto::Vd,
        Some(DeviceKind::Stm32) => ComplianceTargetDto::Board,
        _ => ComplianceTargetDto::Unknown,
    };
    let rows = CATALOGUE
        .iter()
        .zip(run.rows)
        .map(|((command, _), row)| {
            let assessment = row.assessment.expect("finish gives every row a verdict");
            ComplianceRowDto {
                opcode: command.as_u8(),
                command: command.name().to_owned(),
                verdict: assessment.verdict.into(),
                confidence: assessment.confidence.into(),
                notes: assessment.notes.into_iter().map(Into::into).collect(),
                exchanges: row.exchanges,
            }
        })
        .collect();
    ComplianceReportDto {
        device_id: options.device_id,
        started_at_ms: started_at_ms as f64,
        finished_at_ms: unix_ms() as f64,
        app_version: options.app_version,
        target,
        link: if options.virtual_mode {
            "virtual"
        } else {
            match options.link_kind {
                LinkKind::Xbee => "xbee",
                LinkKind::Direct => "direct",
            }
        }
        .to_owned(),
        write_restore: options.write_restore,
        cancelled: matches!(end, Err(Abort::Cancelled)),
        firmware_version: run.version.map(|v| v.firmware.to_string()),
        protocol_version: run.version.map(|v| v.protocol.to_string()),
        device_kind: kind.map(DeviceKind::as_u8),
        unknown_reply: run.unknown_reply.map(str::to_owned),
        length_check_confirmed: run.length_checked,
        notes: run.notes.into_iter().map(Into::into).collect(),
        calibration: run.calibration,
        rows,
    }
}

// ── commands ────────────────────────────────────────────────────────────

/// [`device_compliance_run`]'s body, without the history entry.
pub(crate) async fn run(
    state: &AppState,
    device_id: i32,
    write_restore: bool,
    app_version: String,
    on_progress: &mut (dyn FnMut(ComplianceProgressDto) + Send + Sync),
) -> Result<ComplianceReportDto, String> {
    let target = unicast_target(device_id)?;
    let Some((_slot, cancel)) = RunSlot::claim(&state.compliance_cancel) else {
        return Err("Compliance test already running.".into());
    };
    // Fails with the usual "not connected" before anything is probed.
    drop(background_service(state).await?);
    let (virtual_mode, link_kind) = {
        let serial = state.serial.lock().expect("serial mutex poisoned");
        (serial.virtual_mode, serial.link_kind)
    };
    let options = RunOptions {
        device_id: target,
        write_restore,
        virtual_mode,
        link_kind,
        app_version,
    };
    Ok(run_over(&mut AppLink(state), options, cancel, on_progress).await)
}

/// Runs the compliance test on one device. With `write_restore` it also rewrites a file and the
/// stored schedule with their own content, and abandons a new upload.
#[tauri::command]
pub async fn device_compliance_run(
    app: AppHandle,
    state: State<'_, AppState>,
    device_id: i32,
    write_restore: bool,
) -> Result<ComplianceReportDto, String> {
    let app_version = app.package_info().version.to_string();
    let mut emit = move |progress: ComplianceProgressDto| {
        let _ = app.emit(DEVICE_COMPLIANCE_PROGRESS, progress);
    };
    oplog::track(
        &state,
        OpActor::Desktop,
        run(&state, device_id, write_restore, app_version, &mut emit),
        |r| {
            OpEntry::compliance_test(oplog::byte(device_id), write_restore).outcome(oplog::outcome(
                r,
                |report| {
                    if report.cancelled {
                        OpOutcome::Cancelled
                    } else {
                        OpOutcome::Ok
                    }
                },
            ))
        },
    )
    .await
}

/// Cancels the run in flight; `false` when nothing is running.
#[tauri::command]
pub fn device_compliance_cancel(state: State<AppState>) -> bool {
    let slot = state
        .compliance_cancel
        .lock()
        .expect("compliance cancel mutex poisoned");
    match &*slot {
        Some(token) if !token.is_cancelled() => {
            token.cancel();
            true
        }
        _ => false,
    }
}

#[cfg(test)]
#[path = "compliance_tests.rs"]
mod tests;
