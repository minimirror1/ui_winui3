//! `Setting/MT_SC.TXT` — the weekly schedule a device has stored, and the comparison that decides
//! whether a SET_OPERATE_TIME reached it.
//!
//! Lines 1–7 are Monday..Sunday, each `open,close,flag` (`10:00,22:00,1`; flag `1` = open, `0` =
//! closed). The rules are the ones `analyzeMtSc` (`app/src/routes/device-detail/FilesTab/mtSc.ts`)
//! applies: a leading BOM is dropped, every line-break style counts, fields are trimmed, times may
//! be unpadded (`9:5`), fields past the third and lines past the seventh are ignored.
//!
//! **The flag is authoritative.** A closed line may keep whatever times it had — SET_OPERATE_TIME
//! sends 0/0 for a closed day and the firmware is free to leave the old times — so the times of a
//! closed line are never judged, not even for being times at all. (`analyzeMtSc` does mark an
//! unreadable time on a closed line, because it helps someone edit the file by hand.)
//!
//! **READ = this file, WRITE = SET_OPERATE_TIME.** GET_OPERATE_TIME answers the first call after a
//! device boots with an error, so a check that used it would report healthy devices as broken.

use std::fmt;

use crate::firmware::evaluate_get_file_response;
use crate::operating_hours::{OperatingHoursDay, LAST_MINUTE_OF_DAY, ORDERED_DAYS};

/// The path GET_FILE is asked for.
pub const MT_SC_PATH: &str = "Setting/MT_SC.TXT";

/// `isMtScPath` — case-insensitive, either separator, leading separators ignored.
pub fn is_mt_sc_path(path: &str) -> bool {
    path.replace('\\', "/")
        .trim_start_matches('/')
        .eq_ignore_ascii_case(MT_SC_PATH)
}

/// One weekday's line: closed, or open between two minutes of the day.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct LineValue {
    /// Flag `0`. The times then mean nothing.
    pub closed: bool,
    /// Opening time, minutes from midnight.
    pub open_minutes: u16,
    /// Closing time, minutes from midnight.
    pub close_minutes: u16,
}

impl LineValue {
    /// A closed day, as SET_OPERATE_TIME encodes one (00:00–00:00).
    pub const CLOSED: Self = Self {
        closed: true,
        open_minutes: 0,
        close_minutes: 0,
    };

    /// An open day.
    pub const fn open(open_minutes: u16, close_minutes: u16) -> Self {
        Self {
            closed: false,
            open_minutes,
            close_minutes,
        }
    }

    /// Whether both lines mean the same schedule: both closed, or open with the same times.
    pub const fn same_schedule(self, other: Self) -> bool {
        if self.closed || other.closed {
            return self.closed && other.closed;
        }
        self.open_minutes == other.open_minutes && self.close_minutes == other.close_minutes
    }

    /// The day as SET_OPERATE_TIME and the Operating Hours page carry it (closed = 0/0), or `None`
    /// for an open line whose times make no window (`00:00,00:00,1`) — 0/0 would read as closed.
    pub fn to_day(self, day_index: usize) -> Option<OperatingHoursDay> {
        let code = *ORDERED_DAYS.get(day_index)?;
        if self.closed {
            return Some(OperatingHoursDay::closed(code));
        }
        (self.open_minutes != self.close_minutes)
            .then(|| OperatingHoursDay::new(code, self.open_minutes, self.close_minutes))
    }

    /// Whether SET_OPERATE_TIME could write this line: closed, or `open < close <= 23:59`.
    pub const fn is_sendable(self) -> bool {
        self.closed
            || (self.open_minutes < self.close_minutes && self.close_minutes <= LAST_MINUTE_OF_DAY)
    }
}

/// Why the text is not a seven-day schedule.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum MtScError {
    /// Fewer than seven lines.
    Incomplete {
        /// How many lines there are.
        lines: usize,
    },
    /// A day line that cannot be read.
    BadLine {
        /// 1-based line number.
        line: usize,
        /// What is wrong with it.
        detail: String,
    },
}

impl fmt::Display for MtScError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Incomplete { lines } => {
                write!(f, "MT_SC.TXT has {lines} of 7 day lines.")
            }
            Self::BadLine { line, detail } => write!(f, "MT_SC.TXT line {line}: {detail}."),
        }
    }
}

/// [`mt_sc_matches`]'s verdict.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum MatchResult {
    /// Every day means the same.
    Match,
    /// The file is a schedule, but not the one that was sent.
    Mismatch {
        /// Day codes that differ (`"MON"`…); empty when the file is short.
        days: Vec<&'static str>,
        /// `"incomplete"` for a file with fewer than seven lines, else the differing lines.
        detail: String,
    },
    /// A day line could not be read.
    Unparseable {
        /// 1-based line number.
        line: usize,
        /// What is wrong with it.
        detail: String,
    },
}

/// The seven day lines of `text`, Monday first. Times kept on a closed line are dropped.
pub fn parse_mt_sc(text: &str) -> Result<[LineValue; 7], MtScError> {
    let text = text.strip_prefix('\u{FEFF}').unwrap_or(text);
    let normalized = text.replace("\r\n", "\n").replace('\r', "\n");
    let mut lines: Vec<&str> = normalized.split('\n').map(str::trim).collect();
    while lines.last().is_some_and(|line| line.is_empty()) {
        lines.pop();
    }
    if lines.len() < 7 {
        return Err(MtScError::Incomplete { lines: lines.len() });
    }

    let mut week = [LineValue::CLOSED; 7];
    for (index, (slot, line)) in week.iter_mut().zip(&lines).enumerate() {
        *slot = parse_day_line(line).map_err(|detail| MtScError::BadLine {
            line: index + 1,
            detail,
        })?;
    }
    Ok(week)
}

/// The day codes on which two weeks differ, Monday first.
pub fn mismatched_days(sent: &[LineValue; 7], stored: &[LineValue; 7]) -> Vec<&'static str> {
    ORDERED_DAYS
        .iter()
        .zip(sent.iter().zip(stored))
        .filter(|(_, (sent, stored))| !sent.same_schedule(**stored))
        .map(|(day, _)| *day)
        .collect()
}

/// Whether the schedule stored in `file` is the one that was sent.
pub fn mt_sc_matches(sent: &[LineValue; 7], file: &str) -> MatchResult {
    let stored = match parse_mt_sc(file) {
        Ok(stored) => stored,
        Err(MtScError::Incomplete { .. }) => {
            return MatchResult::Mismatch {
                days: Vec::new(),
                detail: "incomplete".to_owned(),
            }
        }
        Err(MtScError::BadLine { line, detail }) => {
            return MatchResult::Unparseable { line, detail }
        }
    };
    let days = mismatched_days(sent, &stored);
    if days.is_empty() {
        return MatchResult::Match;
    }
    let detail = days.join(", ");
    MatchResult::Mismatch { days, detail }
}

/// A GET_FILE answer for [`MT_SC_PATH`] that can be trusted.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ScheduleFile {
    /// Monday..Sunday; `None` when the device's file is empty — nothing has been stored yet.
    pub week: Option<[LineValue; 7]>,
    /// Wire content length.
    pub received_bytes: i64,
}

/// A GET_FILE answer that says nothing about the stored schedule: no response, a device error, a
/// truncated file or one that is not seven readable lines. **Not** a mismatch.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ScheduleReadError {
    /// What went wrong.
    pub message: String,
    /// Wire content length; 0 when no content arrived.
    pub received_bytes: i64,
    /// The device cut the file short.
    pub is_truncated: bool,
}

impl ScheduleReadError {
    /// A read that never got as far as an answer (no link, transport error).
    pub fn transport(message: impl Into<String>) -> Self {
        Self {
            message: message.into(),
            received_bytes: 0,
            is_truncated: false,
        }
    }
}

/// Judges a GET_FILE response for [`MT_SC_PATH`].
///
/// `device_file_size` is the size GET_FILES listed, or 0 when unknown; truncation can then not be
/// seen directly, so a file that is not seven readable lines counts as a failed read as well.
pub fn evaluate_schedule_file_response(
    response: Option<&[u8]>,
    device_file_size: i64,
) -> Result<ScheduleFile, ScheduleReadError> {
    let file = evaluate_get_file_response(response, MT_SC_PATH, device_file_size);
    let failure = |message: String| ScheduleReadError {
        message,
        received_bytes: file.received_bytes,
        is_truncated: file.is_truncated,
    };
    if !file.success {
        return Err(failure(file.error_detail.clone()));
    }
    if file.is_truncated {
        return Err(failure(file.save_block_warning.clone()));
    }
    if file.content.trim_start_matches('\u{FEFF}').trim().is_empty() {
        return Ok(ScheduleFile {
            week: None,
            received_bytes: file.received_bytes,
        });
    }
    let week = parse_mt_sc(&file.content).map_err(|error| failure(error.to_string()))?;
    Ok(ScheduleFile {
        week: Some(week),
        received_bytes: file.received_bytes,
    })
}

fn parse_day_line(line: &str) -> Result<LineValue, String> {
    if line.is_empty() {
        return Err("blank line".to_owned());
    }
    let fields: Vec<&str> = line.split(',').map(str::trim).collect();
    let [open, close, flag, ..] = fields[..] else {
        return Err(format!("{} of 3 fields", fields.len()));
    };
    match flag {
        "0" => Ok(LineValue::CLOSED),
        "1" => {
            let time = |text: &str| parse_time(text).ok_or_else(|| format!("bad time '{text}'"));
            Ok(LineValue::open(time(open)?, time(close)?))
        }
        other => Err(format!("bad flag '{other}'")),
    }
}

/// `H:MM`, `HH:MM` and even `9:5` — one or two digits each side — up to 23:59.
fn parse_time(text: &str) -> Option<u16> {
    let (hours, minutes) = text.split_once(':')?;
    let number = |part: &str, max: u16| -> Option<u16> {
        let digits = (1..=2).contains(&part.len()) && part.bytes().all(|b| b.is_ascii_digit());
        part.parse().ok().filter(|value| digits && *value <= max)
    };
    Some(number(hours, 23)? * 60 + number(minutes, 59)?)
}
