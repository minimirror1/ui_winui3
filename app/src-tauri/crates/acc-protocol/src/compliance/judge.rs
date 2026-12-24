//! From answers to verdicts: the cross-checks and mock patterns. A mock that returns plausible, consistent, time-varying
//! values cannot be told from hardware by behaviour; such a command stays `RespondsUnverified`.

use super::{Answer, Confidence, Verdict};
use crate::crc32::crc32_iso_hdlc;
use crate::deserializer::{
    parse_file_crc32_response, parse_get_files_response, parse_get_motors_response,
    parse_get_version_response, parse_motor_state_response, parse_operating_hours_payload,
    parse_write_file_begin_response, parse_write_file_chunk_response,
    parse_write_file_commit_response, try_parse_pong_response, FileEntry,
};
use crate::device_version::{DeviceVersion, VersionQuad};
use crate::motors::MotorStatePatch;
use crate::mt_sc::{parse_mt_sc, LineValue};
use crate::operating_hours::ORDERED_DAYS;
use crate::{BinaryErrorCode, BinaryPingState, PowerStatus, APP_PATH_MAX_LEN};

/// Every code a [`Note`] can carry. The UI has a sentence for each (`Compliance_Note_<code>`), and
/// a frontend test reads this list to hold the three languages to it.
pub const NOTE_CODES: &[&str] = &[
    "accepted_wrong_crc",
    "accepted_wrong_length",
    "answered",
    "app_failed",
    "bad_checksum_echo",
    "bad_layout",
    "bad_length",
    "bad_parent_index",
    "bad_state",
    "baseline_ping_failed",
    "cancelled",
    "changes_inconclusive",
    "chunk_crc_confirmed",
    "chunk_not_sent",
    "chunks_differ_from_get_file",
    "chunks_match_get_file",
    "cleanup_only",
    "cleanup_unconfirmed",
    "content_changed",
    "content_unchanged",
    "content_unknown",
    "crc_differs",
    "crc_matches",
    "default_version",
    "device_busy",
    "device_reports_error",
    "differs_from_mt_sc",
    "duplicate_ids",
    "during_playback",
    "entry_count",
    "error_code",
    "file",
    "file_changed",
    "flag_may_be_cleared",
    "length_check_unconfirmed",
    "library_example_motor",
    "link_lost",
    "listed",
    "malformed_reply",
    "matches_mt_sc",
    "may_have_restarted",
    "motor_count",
    "moves_with_time",
    "mt_sc_rewritten",
    "mt_sc_unreadable",
    "never_run",
    "no_answer",
    "no_listing",
    "no_motors",
    "no_pong",
    "no_sample_file",
    "no_schedule_or_stub",
    "no_stored_schedule",
    "no_suitable_file",
    "not_connected",
    "not_delivered",
    "not_reached",
    "partial_held",
    "partial_reports",
    "ping_time_not_sent",
    "plausible",
    "playback_clock_follows_time",
    "playback_clock_frozen",
    "pong_length",
    "port_error",
    "position_out_of_range",
    "power_toggles",
    "query_answered",
    "read",
    "readback_failed",
    "refused_probe",
    "refused_valid_request",
    "refused_wrong_length",
    "rejected_wrong_crc",
    "response_too_large",
    "rewrite_accepted",
    "schedule_changed",
    "schedule_changed_since_read",
    "schedule_not_trusted",
    "schedule_unchanged",
    "seed_files",
    "seed_motors",
    "seed_store",
    "size_differs_from_listing",
    "size_matches_listing",
    "steps_per_request",
    "test_file_absent",
    "test_file_left",
    "transfer_running",
    "unknown_command",
    "unlisted_motor_id",
    "values_constant",
    "verify_accepts_altered",
    "verify_rejects_same",
    "verify_true_and_false",
    "version_reported",
    "write_session_opened",
    "write_state_unknown",
    "write_test_off",
];

/// A piece of evidence: a stable code the UI translates, with its parameters.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Note {
    /// e.g. `seed_motors`.
    pub code: &'static str,
    /// Named values the sentence shows.
    pub params: Vec<(&'static str, String)>,
}

impl Note {
    /// A note without parameters.
    #[must_use]
    pub const fn plain(code: &'static str) -> Self {
        Self {
            code,
            params: Vec::new(),
        }
    }

    /// A note with one parameter.
    #[must_use]
    pub fn with(code: &'static str, name: &'static str, value: impl ToString) -> Self {
        Self {
            code,
            params: vec![(name, value.to_string())],
        }
    }
}

/// A verdict with its confidence and why.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Assessment {
    /// The verdict.
    pub verdict: Verdict,
    /// How far to trust it.
    pub confidence: Confidence,
    /// The evidence, in the order found.
    pub notes: Vec<Note>,
}

impl Assessment {
    /// A verdict with one reason.
    #[must_use]
    pub fn new(verdict: Verdict, confidence: Confidence, code: &'static str) -> Self {
        Self {
            verdict,
            confidence,
            notes: vec![Note::plain(code)],
        }
    }

    /// Adds a reason.
    #[must_use]
    pub fn and(mut self, note: Note) -> Self {
        self.notes.push(note);
        self
    }
}

fn mismatch(code: &'static str) -> Assessment {
    Assessment::new(Verdict::SpecMismatch, Confidence::High, code)
}

fn confirmed(code: &'static str) -> Assessment {
    Assessment::new(Verdict::RealConfirmed, Confidence::Medium, code)
}

fn unverified(code: &'static str) -> Assessment {
    Assessment::new(Verdict::RespondsUnverified, Confidence::Low, code)
}

fn mock(confidence: Confidence, code: &'static str) -> Assessment {
    Assessment::new(Verdict::MockSuspected, confidence, code)
}

/// The verdict for a valid request that did not get an OK answer.
#[must_use]
pub fn failed(answer: &Answer) -> Assessment {
    if answer.is_missing() {
        return Assessment::new(Verdict::Missing, Confidence::High, "unknown_command");
    }
    match answer {
        Answer::Ok(_) => unverified("answered"),
        Answer::NoAnswer => {
            Assessment::new(Verdict::DeliveredNoAnswer, Confidence::Medium, "no_answer")
        }
        Answer::NotDelivered => {
            Assessment::new(Verdict::LinkProblem, Confidence::None, "not_delivered")
        }
        Answer::NotConnected => {
            Assessment::new(Verdict::LinkProblem, Confidence::None, "not_connected")
        }
        Answer::PortError(error) => Assessment {
            verdict: Verdict::LinkProblem,
            confidence: Confidence::None,
            notes: vec![Note::with("port_error", "error", error)],
        },
        Answer::Malformed => mismatch("malformed_reply"),
        Answer::Unsupported { .. } | Answer::CmdError { .. } | Answer::ErrorStatus { .. } => {
            let code = answer.error_code().unwrap_or_default();
            let note = Note::with("error_code", "code", BinaryErrorCode::label(code));
            let base = match BinaryErrorCode::from_u8(code) {
                // What the library sends when the application function returns false.
                Some(BinaryErrorCode::Unknown | BinaryErrorCode::FileNotFound) => {
                    Assessment::new(Verdict::AppNotImplemented, Confidence::Medium, "app_failed")
                }
                Some(BinaryErrorCode::ResponseTooLarge) => unverified("response_too_large"),
                Some(BinaryErrorCode::TxBusy) => {
                    Assessment::new(Verdict::NotTested, Confidence::None, "device_busy")
                }
                _ => Assessment::new(
                    Verdict::SpecMismatch,
                    Confidence::Medium,
                    "refused_valid_request",
                ),
            };
            base.and(note)
        }
    }
}

/// The verdict for a wrong-length probe.
#[must_use]
pub fn wrong_length(answer: &Answer) -> Assessment {
    if matches!(answer, Answer::Ok(_)) {
        return mismatch("accepted_wrong_length");
    }
    if answer.is_missing() {
        return failed(answer);
    }
    let Some(code) = answer.error_code() else {
        return failed(answer);
    };
    let note = Note::with("error_code", "code", BinaryErrorCode::label(code));
    match BinaryErrorCode::from_u8(code) {
        Some(BinaryErrorCode::InvalidInput | BinaryErrorCode::InvalidParam) => Assessment::new(
            Verdict::HandlerPresentOnly,
            Confidence::High,
            "refused_wrong_length",
        ),
        Some(BinaryErrorCode::TxBusy) => failed(answer),
        _ => Assessment::new(
            Verdict::HandlerPresentOnly,
            Confidence::Medium,
            "refused_probe",
        ),
    }
    .and(note)
}

/// `0x07`: nine bytes.
#[must_use]
pub fn version(payload: &[u8]) -> (Assessment, Option<DeviceVersion>) {
    let Ok(version) = parse_get_version_response(payload) else {
        return (
            mismatch("bad_length").and(Note::with("length", "length", payload.len())),
            None,
        );
    };
    let mut assessment = unverified("version_reported");
    // The library's weak default; it may mean "never set".
    if version.firmware == VersionQuad::new(1, 0, 0, 0) {
        assessment = assessment.and(Note::plain("default_version"));
    }
    (assessment, Some(version))
}

/// `id, group, sub, type, min_angle, max_angle, min_raw, max_raw`.
type SeedMotor = (i32, i32, i32, &'static str, f64, f64, f64, f64);

/// Static descriptor fields of the three motors ACC's fixture and VD start with.
const SEED_MOTORS: [SeedMotor; 3] = [
    (1, 1, 1, "RC", 0.0, 180.0, 0.0, 3072.0),
    (2, 1, 2, "AC", 0.0, 180.0, 0.0, 3072.0),
    (3, 2, 1, "DXL", -90.0, 90.0, 0.0, 4095.0),
];

fn is_seed_motor(motor: &MotorStatePatch, seed: SeedMotor) -> bool {
    motor.id == seed.0
        && motor.group_id == Some(seed.1)
        && motor.sub_id == Some(seed.2)
        && motor.motor_type.as_deref() == Some(seed.3)
        && motor.min_angle == Some(seed.4)
        && motor.max_angle == Some(seed.5)
        && motor.min_raw == Some(seed.6)
        && motor.max_raw == Some(seed.7)
}

fn outside_range(position: Option<f64>, motor: &MotorStatePatch) -> bool {
    match (position, motor.min_raw, motor.max_raw) {
        (Some(position), Some(low), Some(high)) => low < high && !(low..=high).contains(&position),
        _ => false,
    }
}

fn has_duplicate_ids(motors: &[MotorStatePatch]) -> bool {
    motors
        .iter()
        .enumerate()
        .any(|(i, a)| motors[..i].iter().any(|b| a.id == b.id))
}

/// `0x10`: `count + count × 17`.
#[must_use]
pub fn motors(payload: &[u8]) -> (Assessment, Vec<MotorStatePatch>) {
    let count = payload.first().map_or(0, |&n| usize::from(n));
    if payload.is_empty() || payload.len() != 1 + count * 17 {
        return (
            mismatch("bad_length").and(Note::with("length", "length", payload.len())),
            Vec::new(),
        );
    }
    let motors = parse_get_motors_response(payload);
    let count_note = Note::with("motor_count", "count", motors.len());
    let assessment = if has_duplicate_ids(&motors) {
        mismatch("duplicate_ids")
    } else if motors.len() == SEED_MOTORS.len()
        && SEED_MOTORS
            .iter()
            .all(|&seed| motors.iter().any(|m| is_seed_motor(m, seed)))
    {
        mock(Confidence::High, "seed_motors")
    } else if matches!(motors.as_slice(), [m] if is_seed_motor(m, SEED_MOTORS[0]) && m.position == Some(2048.0))
    {
        mock(Confidence::Medium, "library_example_motor")
    } else if motors.iter().any(|m| outside_range(m.position, m)) {
        mock(Confidence::Medium, "position_out_of_range")
    } else if motors.is_empty() {
        unverified("no_motors")
    } else {
        unverified("plausible")
    };
    (assessment.and(count_note), motors)
}

/// A move of at least this many raw steps counts; less is sensor noise.
const MOVED_RAW: f64 = 16.0;

/// `0x11`: five reads, three back to back, a pause, then two back to back (`(sent_at_ms, payload)`).
/// A value that steps per request rather than with time is synthetic.
#[must_use]
pub fn motor_states(
    samples: &[(u64, Vec<u8>)],
    descriptors: &[MotorStatePatch],
    playing: bool,
) -> Assessment {
    let mut reads = Vec::with_capacity(samples.len());
    for (at, payload) in samples {
        let count = payload.first().map_or(0, |&n| usize::from(n));
        if payload.is_empty() || payload.len() != 1 + count * 6 {
            return mismatch("bad_length").and(Note::with("length", "length", payload.len()));
        }
        let states = parse_motor_state_response(payload);
        if has_duplicate_ids(&states) {
            return mismatch("duplicate_ids");
        }
        reads.push((*at, states));
    }

    let mut unknown_id = false;
    let mut impossible = false;
    for state in reads.iter().flat_map(|(_, states)| states) {
        match descriptors.iter().find(|m| m.id == state.id) {
            Some(motor) => impossible |= outside_range(state.position, motor),
            None => unknown_id |= !descriptors.is_empty(),
        }
    }
    let ids = |states: &[MotorStatePatch]| states.iter().map(|m| m.id).collect::<Vec<_>>();
    let partial = reads
        .windows(2)
        .any(|pair| ids(&pair[0].1) != ids(&pair[1].1));

    let mut assessment = if unknown_id {
        mock(Confidence::Medium, "unlisted_motor_id")
    } else if impossible {
        mock(Confidence::Medium, "position_out_of_range")
    } else {
        match movement(&reads) {
            Movement::PerRequest => mock(
                if playing {
                    Confidence::Low
                } else {
                    Confidence::Medium
                },
                "steps_per_request",
            ),
            Movement::WithTime => confirmed("moves_with_time"),
            Movement::Still => unverified("values_constant"),
            Movement::Unclear => unverified("changes_inconclusive"),
        }
    };
    if playing {
        assessment = assessment.and(Note::plain("during_playback"));
    }
    if partial {
        assessment = assessment.and(Note::plain("partial_reports"));
    }
    assessment
}

enum Movement {
    PerRequest,
    WithTime,
    Still,
    Unclear,
}

fn movement(reads: &[(u64, Vec<MotorStatePatch>)]) -> Movement {
    let [a, b, c, d, e] = reads else {
        return Movement::Unclear;
    };
    let quick = [(a, b), (b, c), (d, e)];
    // The pause has to be clearly longer than a back-to-back gap, or time says nothing.
    let gap = |from: &(u64, Vec<MotorStatePatch>), to: &(u64, Vec<MotorStatePatch>)| {
        to.0.saturating_sub(from.0)
    };
    if quick.iter().any(|(x, y)| gap(c, d) < 3 * gap(x, y)) {
        return Movement::Unclear;
    }

    let position = |states: &[MotorStatePatch], id: i32| {
        states.iter().find(|m| m.id == id).and_then(|m| m.position)
    };
    let step = |from: &[MotorStatePatch], to: &[MotorStatePatch], id: i32| {
        Some((position(to, id)? - position(from, id)?).abs())
    };

    let (mut with_time, mut changed) = (false, false);
    for motor in &a.1 {
        let Some(mut steps) = quick
            .iter()
            .map(|(x, y)| step(&x.1, &y.1, motor.id))
            .collect::<Option<Vec<f64>>>()
        else {
            continue;
        };
        let Some(paused) = step(&c.1, &d.1, motor.id) else {
            continue;
        };
        changed |= paused > 0.0 || steps.iter().any(|&s| s > 0.0);
        steps.sort_by(f64::total_cmp);
        let median = steps[1];
        let moving = steps.iter().filter(|&&s| s >= MOVED_RAW).count() >= 2;
        if moving && paused < 3.0 * median {
            return Movement::PerRequest;
        }
        with_time |= paused >= MOVED_RAW && paused >= 3.0 * median.max(1.0);
    }
    match (with_time, changed) {
        (true, _) => Movement::WithTime,
        (false, false) => Movement::Still,
        (false, true) => Movement::Unclear,
    }
}

/// Paths ACC's fixture and VD both start with.
const SEED_PATHS: [&str; 29] = [
    "Error/err_lv.ini",
    "Error/ERR_LVF.TXT",
    "Error/note.ini",
    "Log/BOOT.TXT",
    "Log/ERROR.TXT",
    "Log/INSP.TXT",
    "Log/SENSOR.TXT",
    "Media/MT_2.CSV",
    "Media/MT_3.CSV",
    "Media/MT_4.CSV",
    "Media/MT_5.CSV",
    "Media/MT_6.CSV",
    "Media/MT_ALL.CSV",
    "Midi/motor/placeholder.txt",
    "Midi/page/placeholder.txt",
    "Setting/DI_ID.TXT",
    "Setting/MT_AT.TXT",
    "Setting/MT_ATT.TXT",
    "Setting/MT_CT.TXT",
    "Setting/MT_EL.TXT",
    "Setting/MT_LI.TXT",
    "Setting/MT_LK.TXT",
    "Setting/MT_MD.TXT",
    "Setting/MT_MS.TXT",
    "Setting/MT_PL.TXT",
    "Setting/MT_RP.TXT",
    "Setting/MT_ST.TXT",
    "Setting/MT_SC.TXT",
    "Setting/RE_TI.TXT",
];

/// How many of [`SEED_PATHS`] a listing holds.
fn seed_paths_in(files: &[FileEntry]) -> usize {
    SEED_PATHS
        .iter()
        .filter(|seed| {
            files
                .iter()
                .any(|f| !f.is_directory && f.path.trim_start_matches('/') == **seed)
        })
        .count()
}

/// Whether a listing is the fixture's or VD's seed card.
#[must_use]
pub fn is_seed_listing(files: &[FileEntry]) -> bool {
    seed_paths_in(files) >= 10
}

/// `0x20`: every entry whole, parents before children.
#[must_use]
pub fn files(payload: &[u8]) -> (Assessment, Vec<FileEntry>) {
    let entries = parse_get_files_response(payload);
    let declared = payload
        .get(..2)
        .map(|b| usize::from(u16::from_le_bytes([b[0], b[1]])));
    // The lenient parser stops early on a short buffer; the lengths it did read must add up.
    let used: usize = 2 + entries
        .iter()
        .map(|e| 8 + e.name.len() + 2 + e.path.len())
        .sum::<usize>();
    let parents_ok = entries
        .iter()
        .enumerate()
        .all(|(i, e)| usize::try_from(e.parent_index).map_or(true, |parent| parent < i));
    let count = Note::with("entry_count", "count", entries.len());
    let seeds = seed_paths_in(&entries);
    let assessment = if declared != Some(entries.len()) || used != payload.len() {
        mismatch("bad_length")
    } else if !parents_ok {
        mismatch("bad_parent_index")
    } else if is_seed_listing(&entries) {
        let confidence = if seeds >= 20 {
            Confidence::High
        } else {
            Confidence::Medium
        };
        mock(confidence, "seed_files")
    } else {
        unverified("plausible")
    };
    (assessment.and(count), entries)
}

/// The largest file the test reads whole: well under the 2047 bytes `GET_FILE` carries, so a
/// length near the limit cannot be a silent cut.
pub const SAMPLE_MAX_BYTES: u64 = 1_500;

/// Files to read for the path commands, best first: outside `Setting/`, then smallest.
#[must_use]
pub fn sample_candidates(files: &[FileEntry]) -> Vec<&FileEntry> {
    let mut candidates: Vec<&FileEntry> = files
        .iter()
        .filter(|f| {
            !f.is_directory
                && (1..=SAMPLE_MAX_BYTES).contains(&f.size)
                && f.path.len() < APP_PATH_MAX_LEN
        })
        .collect();
    candidates.sort_by_key(|f| {
        let setting = f
            .path
            .trim_start_matches('/')
            .to_ascii_lowercase()
            .starts_with("setting/");
        (setting, f.size, f.path.clone())
    });
    candidates
}

/// Whether a listed size agrees with the content: in bytes, or in the UTF-16 units VD and the
/// fixture report for text.
#[must_use]
pub fn size_agrees(listed: u64, content: &[u8]) -> bool {
    listed == content.len() as u64
        || std::str::from_utf8(content)
            .is_ok_and(|text| listed == text.encode_utf16().count() as u64)
}

/// The content of a `GET_FILE` payload for `path`, checked strictly.
#[must_use]
pub fn file_content<'a>(path: &str, payload: &'a [u8]) -> Option<&'a [u8]> {
    let (echo, rest) = split_prefixed(payload)?;
    let (content, rest) = split_prefixed(rest)?;
    (echo == path.as_bytes() && rest.is_empty()).then_some(content)
}

/// `len(2) + bytes`, and what follows.
fn split_prefixed(data: &[u8]) -> Option<(&[u8], &[u8])> {
    let length = usize::from(u16::from_le_bytes([*data.first()?, *data.get(1)?]));
    let rest = &data[2..];
    (rest.len() >= length).then(|| rest.split_at(length))
}

/// `0x21` on a listed file.
#[must_use]
pub fn get_file(path: &str, listed: u64, payload: &[u8]) -> Assessment {
    let Some(content) = file_content(path, payload) else {
        return mismatch("bad_layout");
    };
    if size_agrees(listed, content) {
        confirmed("size_matches_listing")
    } else {
        mock(Confidence::Medium, "size_differs_from_listing")
            .and(Note::with("listed", "size", listed))
            .and(Note::with("read", "size", content.len()))
    }
}

/// The match flag of a `VERIFY_FILE` payload for `path`.
#[must_use]
pub fn verify_flag(path: &str, payload: &[u8]) -> Option<bool> {
    match split_prefixed(payload)? {
        (echo, [flag]) if echo == path.as_bytes() => Some(*flag != 0),
        _ => None,
    }
}

/// `0x23`: the file's own content must match and an altered copy must not.
#[must_use]
pub fn verify(path: &str, same: &[u8], altered: &[u8]) -> Assessment {
    match (verify_flag(path, same), verify_flag(path, altered)) {
        (Some(true), Some(false)) => confirmed("verify_true_and_false"),
        (Some(_), Some(true)) => mock(Confidence::High, "verify_accepts_altered"),
        (Some(false), Some(false)) => mock(Confidence::Medium, "verify_rejects_same"),
        _ => mismatch("bad_layout"),
    }
}

/// `0x24`, from the chunks put together; `reference` is what `GET_FILE` returned.
#[must_use]
pub fn read_chunks(data: &[u8], listed: u64, reference: Option<&[u8]>) -> Assessment {
    match reference {
        Some(reference) if reference == data => confirmed("chunks_match_get_file"),
        Some(_) => mock(Confidence::Medium, "chunks_differ_from_get_file"),
        None if size_agrees(listed, data) => confirmed("size_matches_listing"),
        None => mock(Confidence::Medium, "size_differs_from_listing"),
    }
}

/// `0x25`: the device's CRC32 against the host's over `reference`, when the content is known.
#[must_use]
pub fn file_crc32(path: &str, payload: &[u8], reference: Option<&[u8]>) -> Assessment {
    let Some(reply) = parse_file_crc32_response(payload).filter(|reply| reply.path == path) else {
        return mismatch("bad_layout");
    };
    match reference {
        Some(content) if crc32_iso_hdlc(content) == reply.crc32 => confirmed("crc_matches"),
        Some(_) => mock(Confidence::High, "crc_differs"),
        None => unverified("content_unknown"),
    }
}

/// Whether `mt_sc` (the text of `Setting/MT_SC.TXT`) says what the stored schedule says; `None`
/// when the file cannot be read as a schedule.
#[must_use]
pub fn schedule_matches_file(payload: &[u8], mt_sc: &str) -> Option<bool> {
    let schedule = parse_operating_hours_payload(payload).ok()?;
    let lines = parse_mt_sc(mt_sc).ok()?;
    Some(ORDERED_DAYS.iter().zip(lines).all(|(code, line)| {
        let stored = schedule
            .days
            .iter()
            .find(|day| day.day_of_week == *code)
            .map_or(LineValue::CLOSED, |day| {
                if day.open_minutes == 0 && day.close_minutes == 0 {
                    LineValue::CLOSED
                } else {
                    LineValue::open(day.open_minutes, day.close_minutes)
                }
            });
        stored.same_schedule(line)
    }))
}

/// `0x31`, cross-checked with `Setting/MT_SC.TXT` when it could be read.
#[must_use]
pub fn operate_time(payload: &[u8], mt_sc: Option<&str>) -> Assessment {
    if parse_operating_hours_payload(payload).is_err() {
        return mismatch("bad_layout").and(Note::with("length", "length", payload.len()));
    }
    match mt_sc.and_then(|text| schedule_matches_file(payload, text)) {
        Some(true) => confirmed("matches_mt_sc"),
        Some(false) => mock(Confidence::Medium, "differs_from_mt_sc"),
        None => unverified("mt_sc_unreadable"),
    }
}

/// `0x01`, from every PONG the run received (`(received_at_ms, payload)`).
#[must_use]
pub fn pong(samples: &[(u64, Vec<u8>)]) -> Assessment {
    let mut pongs = Vec::with_capacity(samples.len());
    for (at, payload) in samples {
        let Some(status) = try_parse_pong_response(payload) else {
            return mismatch("bad_length").and(Note::with("length", "length", payload.len()));
        };
        if BinaryPingState::from_u8(status.state).is_none() {
            return mismatch("bad_state").and(Note::with("state", "state", status.state));
        }
        pongs.push((*at, status, payload.len()));
    }
    let Some(&(_, _, length)) = pongs.first() else {
        return Assessment::new(Verdict::NotTested, Confidence::None, "no_pong");
    };

    let toggles = pongs
        .windows(2)
        .filter(|p| {
            (p[0].1.power_status == PowerStatus::On) != (p[1].1.power_status == PowerStatus::On)
        })
        .count();

    // Two PONGs at least a second apart that both say "playing".
    let playing = BinaryPingState::Playing.as_u8();
    let clock = pongs.iter().enumerate().find_map(|(i, a)| {
        let b = pongs[i + 1..]
            .iter()
            .find(|b| b.1.state == playing && b.0 >= a.0 + 1_000)?;
        (a.1.state == playing && a.1.total_ms > 0).then(|| {
            let elapsed = b.0 - a.0;
            let advanced = u64::from(b.1.current_ms).checked_sub(u64::from(a.1.current_ms));
            match advanced {
                Some(0) => Some(false),
                Some(by) if by.abs_diff(elapsed) <= 500 + elapsed / 5 => Some(true),
                // A wrap or a seek: nothing can be said.
                _ => None,
            }
        })?
    });

    let assessment = if toggles >= 2 {
        mock(Confidence::Medium, "power_toggles")
    } else {
        match clock {
            Some(false) => mock(Confidence::Medium, "playback_clock_frozen"),
            Some(true) => confirmed("playback_clock_follows_time"),
            None => unverified("plausible"),
        }
    };
    // The PONG's length narrows the library version on boards without 0x07.
    let library = match length {
        10 => "< 1.1.7",
        11 => "1.1.7 – 1.1.11",
        _ => "≥ 1.1.12",
    };
    assessment.and(Note::with("pong_length", "library", library))
}

/// `0x22` after rewriting a file with the bytes just read from it; `readback` is what it holds now.
#[must_use]
pub fn save_file(
    path: &str,
    answer: &Answer,
    original: &[u8],
    readback: Option<&[u8]>,
) -> Assessment {
    if readback.is_some_and(|now| now != original) {
        return mismatch("content_changed").and(Note::with("file", "path", path));
    }
    let assessment = match answer {
        Answer::Ok(payload) => match split_prefixed(payload) {
            Some((echo, [])) if echo == path.as_bytes() => unverified("rewrite_accepted"),
            _ => mismatch("bad_layout"),
        },
        other => failed(other),
    };
    assessment
        .and(Note::with("file", "path", path))
        .and(Note::plain(if readback.is_some() {
            "content_unchanged"
        } else {
            "readback_failed"
        }))
}

/// `0x30` after writing back the 43 bytes just read; `readback` is what `0x31` answers now.
#[must_use]
pub fn set_operate_time(answer: &Answer, original: &[u8], readback: Option<&[u8]>) -> Assessment {
    if readback.is_some_and(|now| now != original) {
        return mismatch("schedule_changed");
    }
    let assessment = match answer {
        // The OK payload only echoes the request's checksum: it is no evidence of storage.
        Answer::Ok(payload) if original.get(3..7) == Some(payload.as_slice()) => {
            unverified("rewrite_accepted")
        }
        Answer::Ok(_) => mismatch("bad_checksum_echo"),
        other => failed(other),
    };
    assessment.and(Note::plain(if readback.is_some() {
        "schedule_unchanged"
    } else {
        "readback_failed"
    }))
}

/// `0x26`: the path echoed.
#[must_use]
pub fn write_begin(path: &str, answer: &Answer) -> Assessment {
    match answer {
        Answer::Ok(payload)
            if parse_write_file_begin_response(payload).as_deref() == Some(path) =>
        {
            confirmed("write_session_opened")
        }
        Answer::Ok(_) => mismatch("bad_layout"),
        other => failed(other),
    }
}

/// `0x27`: the path and offset echoed. `stored` is whether the COMMIT's CRC32 showed the device
/// holds exactly the bytes sent.
#[must_use]
pub fn write_chunk(path: &str, answer: &Answer, stored: bool) -> Assessment {
    let echoed = |payload: &[u8]| {
        parse_write_file_chunk_response(payload)
            .is_some_and(|ack| ack.path == path && ack.offset == 0)
    };
    match answer {
        Answer::Ok(payload) if echoed(payload) && stored => confirmed("chunk_crc_confirmed"),
        Answer::Ok(payload) if echoed(payload) => unverified("answered"),
        Answer::Ok(_) => mismatch("bad_layout"),
        other => failed(other),
    }
}

/// `0x28` with a CRC32 declared at BEGIN that is wrong on purpose.
#[must_use]
pub fn write_commit(path: &str, answer: &Answer, sent_crc32: u32) -> Assessment {
    let Answer::Ok(payload) = answer else {
        return failed(answer);
    };
    match parse_write_file_commit_response(payload).filter(|reply| reply.path == path) {
        None => mismatch("bad_layout"),
        Some(reply) if reply.matched => mismatch("accepted_wrong_crc"),
        Some(reply) if reply.device_crc32 == sent_crc32 => confirmed("rejected_wrong_crc"),
        Some(_) => mock(Confidence::High, "crc_differs"),
    }
}

/// Whether a COMMIT answer shows the device computed the CRC32 of the bytes sent.
#[must_use]
pub fn commit_crc_is(answer: &Answer, crc32: u32) -> bool {
    matches!(answer, Answer::Ok(payload)
        if parse_write_file_commit_response(payload).is_some_and(|r| r.device_crc32 == crc32))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn verdict(a: &Assessment) -> (Verdict, Confidence) {
        (a.verdict, a.confidence)
    }

    fn codes(a: &Assessment) -> Vec<&str> {
        a.notes.iter().map(|n| n.code).collect()
    }

    /// `id, group, sub, kind, position, min_angle, max_angle, min_raw, max_raw`.
    type Descriptor = (u8, u8, u8, u8, u16, i16, i16, u16, u16);

    fn descriptors(list: &[Descriptor]) -> Vec<u8> {
        let mut payload = vec![list.len() as u8];
        for &(id, group, sub, kind, pos, min_a, max_a, min_r, max_r) in list {
            payload.extend([id, group, sub, kind, 0]);
            payload.extend(pos.to_le_bytes());
            payload.extend(50u16.to_le_bytes());
            payload.extend((min_a * 10).to_le_bytes());
            payload.extend((max_a * 10).to_le_bytes());
            payload.extend(min_r.to_le_bytes());
            payload.extend(max_r.to_le_bytes());
        }
        payload
    }

    fn state(positions: &[(u8, u16)]) -> Vec<u8> {
        let mut payload = vec![positions.len() as u8];
        for &(id, pos) in positions {
            payload.push(id);
            payload.extend(pos.to_le_bytes());
            payload.extend([0, 0, 0]);
        }
        payload
    }

    fn reads(values: [u16; 5]) -> Vec<(u64, Vec<u8>)> {
        [0, 100, 200, 1_700, 1_800]
            .into_iter()
            .zip(values)
            .map(|(at, v)| (at, state(&[(1, v)])))
            .collect()
    }

    #[test]
    fn silence_missing_and_app_failures_are_different_verdicts() {
        let judged = |answer: Answer| verdict(&failed(&answer));
        assert_eq!(
            judged(Answer::Unsupported { refused: 7 }),
            (Verdict::Missing, Confidence::High)
        );
        assert_eq!(
            judged(Answer::CmdError { code: 2 }),
            (Verdict::Missing, Confidence::High)
        );
        assert_eq!(
            judged(Answer::CmdError { code: 0 }),
            (Verdict::AppNotImplemented, Confidence::Medium)
        );
        assert_eq!(
            judged(Answer::NoAnswer),
            (Verdict::DeliveredNoAnswer, Confidence::Medium)
        );
        assert_eq!(judged(Answer::NotDelivered).0, Verdict::LinkProblem);
        assert_eq!(
            judged(Answer::PortError("x".into())).0,
            Verdict::LinkProblem
        );
        assert_eq!(judged(Answer::Malformed).0, Verdict::SpecMismatch);
    }

    #[test]
    fn a_wrong_length_probe_shows_the_handler_and_never_counts_an_ok() {
        for code in [1, 3] {
            assert_eq!(
                verdict(&wrong_length(&Answer::CmdError { code })),
                (Verdict::HandlerPresentOnly, Confidence::High)
            );
        }
        assert_eq!(
            wrong_length(&Answer::Ok(vec![])).verdict,
            Verdict::SpecMismatch
        );
        assert_eq!(
            wrong_length(&Answer::Unsupported { refused: 3 }).verdict,
            Verdict::Missing
        );
        assert_eq!(
            wrong_length(&Answer::NoAnswer).verdict,
            Verdict::DeliveredNoAnswer
        );
    }

    #[test]
    fn a_version_must_be_nine_bytes() {
        assert_eq!(
            version(&[1, 2, 3, 4, 1, 1, 0, 0]).0.verdict,
            Verdict::SpecMismatch
        );
        let (a, v) = version(&[1, 0, 0, 0, 1, 1, 17, 0, 1]);
        assert_eq!(a.verdict, Verdict::RespondsUnverified);
        assert!(codes(&a).contains(&"default_version"));
        assert_eq!(v.unwrap().protocol, VersionQuad::new(1, 1, 17, 0));
    }

    #[test]
    fn seed_and_example_motors_are_mock_patterns() {
        let seed = descriptors(&[
            (1, 1, 1, 1, 2100, 0, 180, 0, 3072),
            (2, 1, 2, 2, 768, 0, 180, 0, 3072),
            (3, 2, 1, 5, 0, -90, 90, 0, 4095),
        ]);
        assert_eq!(
            verdict(&motors(&seed).0),
            (Verdict::MockSuspected, Confidence::High)
        );
        let example = descriptors(&[(1, 1, 1, 1, 2048, 0, 180, 0, 3072)]);
        assert_eq!(
            verdict(&motors(&example).0),
            (Verdict::MockSuspected, Confidence::Medium)
        );
        let plausible = descriptors(&[(4, 1, 1, 1, 100, 0, 180, 0, 1023)]);
        assert_eq!(motors(&plausible).0.verdict, Verdict::RespondsUnverified);
        let impossible = descriptors(&[(4, 1, 1, 1, 2000, 0, 180, 0, 1023)]);
        assert_eq!(motors(&impossible).0.verdict, Verdict::MockSuspected);
        assert_eq!(motors(&plausible[..10]).0.verdict, Verdict::SpecMismatch);
    }

    #[test]
    fn motor_values_that_step_per_request_are_synthetic() {
        let judged = |values| motor_states(&reads(values), &[], false);
        // Steps of the same size whether 100 ms or 1.5 s went by.
        let stepped = judged([0, 64, 160, 288, 320]);
        assert_eq!(
            verdict(&stepped),
            (Verdict::MockSuspected, Confidence::Medium)
        );
        // 2 raw/ms.
        let moving = judged([0, 200, 400, 3400, 3600]);
        assert_eq!(moving.verdict, Verdict::RealConfirmed);
        let idle = judged([500; 5]);
        assert_eq!(idle.verdict, Verdict::RespondsUnverified);
        assert!(codes(&idle).contains(&"values_constant"));
    }

    #[test]
    fn a_listing_must_add_up_and_the_seed_card_is_recognised() {
        let entry = |payload: &mut Vec<u8>, path: &str, size: u32| {
            payload.push(0);
            payload.extend((-1i16).to_le_bytes());
            payload.extend(size.to_le_bytes());
            payload.push(path.len() as u8);
            payload.extend(path.as_bytes());
            payload.extend((path.len() as u16).to_le_bytes());
            payload.extend(path.as_bytes());
        };
        let mut payload = 2u16.to_le_bytes().to_vec();
        entry(&mut payload, "a.txt", 3);
        entry(&mut payload, "b.txt", 3);
        assert_eq!(files(&payload).0.verdict, Verdict::RespondsUnverified);
        assert_eq!(
            files(&payload[..payload.len() - 1]).0.verdict,
            Verdict::SpecMismatch
        );

        let mut seed = 29u16.to_le_bytes().to_vec();
        for path in SEED_PATHS {
            entry(&mut seed, path, 1);
        }
        assert_eq!(
            verdict(&files(&seed).0),
            (Verdict::MockSuspected, Confidence::High)
        );
    }

    #[test]
    fn sizes_are_compared_in_bytes_or_utf16_units() {
        assert!(size_agrees(6, "한글".as_bytes()));
        assert!(size_agrees(2, "한글".as_bytes()));
        assert!(!size_agrees(3, "한글".as_bytes()));
    }

    #[test]
    fn verify_has_to_say_no_to_an_altered_copy() {
        let flag = |v: u8| vec![1, 0, b'a', v];
        assert_eq!(
            verify("a", &flag(1), &flag(0)).verdict,
            Verdict::RealConfirmed
        );
        assert_eq!(
            verdict(&verify("a", &flag(1), &flag(1))),
            (Verdict::MockSuspected, Confidence::High)
        );
        assert_eq!(
            verify("b", &flag(1), &flag(0)).verdict,
            Verdict::SpecMismatch
        );
    }

    #[test]
    fn a_crc_that_disagrees_with_the_content_is_a_mock() {
        let mut payload = vec![1, 0, b'a'];
        payload.extend(crc32_iso_hdlc(b"xyz").to_le_bytes());
        assert_eq!(
            file_crc32("a", &payload, Some(b"xyz")).verdict,
            Verdict::RealConfirmed
        );
        assert_eq!(
            file_crc32("a", &payload, Some(b"xyZ")).verdict,
            Verdict::MockSuspected
        );
    }

    #[test]
    fn the_schedule_is_compared_with_mt_sc() {
        let mut payload = vec![1, 28, 2, 0, 0, 0, 0, 7];
        for day in 1..=7u8 {
            payload.push(day);
            payload.extend(600u16.to_le_bytes());
            payload.extend(1320u16.to_le_bytes());
        }
        let same = "10:00,22:00,1\n".repeat(7);
        let other = "09:00,22:00,1\n".repeat(7);
        assert_eq!(
            operate_time(&payload, Some(&same)).verdict,
            Verdict::RealConfirmed
        );
        assert_eq!(
            operate_time(&payload, Some(&other)).verdict,
            Verdict::MockSuspected
        );
        assert_eq!(
            operate_time(&payload, None).verdict,
            Verdict::RespondsUnverified
        );
        assert_eq!(
            operate_time(&payload[..42], None).verdict,
            Verdict::SpecMismatch
        );
    }

    fn pong_bytes(state: u8, current_ms: u32, power: u8) -> Vec<u8> {
        let mut payload = vec![state, 0];
        payload.extend(current_ms.to_le_bytes());
        payload.extend(60_000u32.to_le_bytes());
        payload.extend([power, 0]);
        payload
    }

    #[test]
    fn pong_heuristics_look_at_power_toggles_and_the_playback_clock() {
        let two = |a: Vec<u8>, b: Vec<u8>| pong(&[(0, a), (2_000, b)]);
        assert_eq!(
            two(pong_bytes(1, 500, 1), pong_bytes(1, 500, 1)).verdict,
            Verdict::MockSuspected
        );
        assert_eq!(
            two(pong_bytes(1, 500, 1), pong_bytes(1, 2_500, 1)).verdict,
            Verdict::RealConfirmed
        );
        assert_eq!(
            two(pong_bytes(0, 0, 1), pong_bytes(0, 0, 1)).verdict,
            Verdict::RespondsUnverified
        );
        let toggling = [1, 0, 1].map(|p| (0, pong_bytes(0, 0, p)));
        assert_eq!(pong(&toggling).verdict, Verdict::MockSuspected);
        assert_eq!(pong(&[(0, vec![0; 9])]).verdict, Verdict::SpecMismatch);
        assert_eq!(pong(&[]).verdict, Verdict::NotTested);
    }

    #[test]
    fn a_rewrite_that_changes_the_content_is_loud_whatever_the_reply_said() {
        let ok = Answer::Ok(vec![1, 0, b'a']);
        assert_eq!(
            save_file("a", &ok, b"x", Some(b"y")).verdict,
            Verdict::SpecMismatch
        );
        assert_eq!(
            save_file("a", &ok, b"x", Some(b"x")).verdict,
            Verdict::RespondsUnverified
        );
        let echo = Answer::Ok(vec![3, 4, 5, 6]);
        let original: Vec<u8> = (0..43).collect();
        assert_eq!(
            set_operate_time(&echo, &original, Some(&original)).verdict,
            Verdict::RespondsUnverified
        );
        assert_eq!(
            set_operate_time(&echo, &original, Some(&[0; 43])).verdict,
            Verdict::SpecMismatch
        );
    }

    #[test]
    fn a_commit_with_a_wrong_crc_must_be_rejected_with_the_real_one() {
        let reply = |matched: u8, crc: u32| {
            let mut payload = vec![1, 0, b'a', matched];
            payload.extend(crc.to_le_bytes());
            Answer::Ok(payload)
        };
        assert_eq!(
            write_commit("a", &reply(0, 9), 9).verdict,
            Verdict::RealConfirmed
        );
        assert_eq!(
            write_commit("a", &reply(1, 9), 9).verdict,
            Verdict::SpecMismatch
        );
        assert_eq!(
            write_commit("a", &reply(0, 8), 9).verdict,
            Verdict::MockSuspected
        );
    }
}
