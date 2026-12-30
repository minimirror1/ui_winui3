//! Pure decision logic for the communication log (target `acc::comm`): what level a frame
//! outcome is logged at, and how repeated failures and motor faults are collapsed into a handful
//! of lines instead of one line per poll.
//!
//! Nothing here touches the wire, a clock or a global subscriber. [`classify`] and the two
//! trackers are plain functions / state machines over values the caller passes in, so the table
//! and the transitions are unit-tested without a serial link. `SerialService` (P1) is the
//! caller; this module changes no behaviour by itself.
//!
//! # Levels ([`classify`])
//!
//! | command | success (`Ok`, `Virtual`) | failure |
//! |---|---|---|
//! | `PING` | `trace` | `Scan`: `debug` (the scan summary replaces it) · `StatusPoll`: `debug` (tracker-governed) · otherwise `warn` |
//! | `GET_MOTOR_STATE` | `trace` | `debug` in every scope (tracker-governed) |
//! | `READ_FILE_CHUNK`, `FILE_CRC32`, `WRITE_FILE_BEGIN`, `WRITE_FILE_CHUNK`, `WRITE_FILE_COMMIT`, `WRITE_FILE_RESUME` | `trace` | `debug` (the transfer summary reports it) |
//! | everything else | `info` | `warn` |
//!
//! "Tracker-governed" failures are logged per attempt at `debug` only; the user-visible lines
//! (first failure, 10-minute summary, recovery) come from [`FailureTracker`]. [`is_tracker_governed`]
//! tells the caller which failures to feed it. `ACC_LOG=acc::comm=trace` brings every suppressed
//! line back.
//!
//! [`Outcome::Virtual`] (the in-process virtual device answered; no radio involved) counts as a
//! success for levelling. A non-success outcome that reaches the table is a failure whatever its
//! flavour: `NoResponse`, `NotDelivered` (no DONE), `ErrorStatus`, `UnsupportedCmd`, `PortError`,
//! `NotConnected`.

use std::collections::HashMap;
use std::sync::OnceLock;

use acc_link::session::Millis;
use acc_protocol::BinaryCommand;
use tracing::Level;

/// `tracing` target of every communication-log line.
pub const TARGET: &str = "acc::comm";

/// How often a still-failing key repeats itself: 10 minutes.
pub const SUMMARY_INTERVAL_MS: Millis = 10 * 60 * 1000;

/// The firmware's name for a healthy motor (`decode_motor_status(0x00)`). Other names the code
/// knows: `Error`, `Overload`, `Disconnected` and the fallback `Unknown`.
pub const MOTOR_STATUS_NORMAL: &str = "Normal";

/// Who asked for the frame. Decides how loudly a failed `PING` is reported.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum CommScope {
    /// A user action or any call that did not name a scope. Failures are loud (`warn`).
    Manual,
    /// A verification pass after a send (read back and compare). Loud, like `Manual`.
    Verify,
    /// The re-ping that follows a motion / power command to learn the device's new state. Loud.
    Reping,
    /// One probe of a roster scan. Silent per ID: most IDs are legitimately empty.
    Scan,
    /// The dashboard's periodic PING sweep. Collapsed by [`FailureTracker`].
    StatusPoll,
    /// The device-detail motor poll (`GET_MOTOR_STATE`). Collapsed by [`FailureTracker`].
    MotorPoll,
}

impl CommScope {
    /// The value of the `scope` log field.
    #[must_use]
    pub const fn label(self) -> &'static str {
        match self {
            Self::Manual => "manual",
            Self::Verify => "verify",
            Self::Reping => "reping",
            Self::Scan => "scan",
            Self::StatusPoll => "status_poll",
            Self::MotorPoll => "motor_poll",
        }
    }
}

/// How one command exchange ended.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Outcome {
    /// The device answered with an OK status (or, for fire-and-forget commands, DONE arrived).
    Ok,
    /// Nothing came back before the sliding timeout.
    NoResponse,
    /// The frame was sent but the radio never reported DONE (`send_message` returned `false`).
    NotDelivered,
    /// The device answered with a non-OK response status byte.
    ErrorStatus(u8),
    /// The device answered `CMD_UNSUPPORTED`: it does not implement this command.
    UnsupportedCmd,
    /// The serial port reported an error.
    PortError,
    /// No session was connected, so nothing was sent.
    NotConnected,
    /// The virtual device answered in-process.
    Virtual,
}

impl Outcome {
    /// Counts as "the command worked" for levelling: `Ok` and `Virtual`.
    #[must_use]
    pub const fn is_success(self) -> bool {
        matches!(self, Self::Ok | Self::Virtual)
    }

    /// The value of the `outcome` log field. The status byte of `ErrorStatus` is a separate
    /// `status` field.
    #[must_use]
    pub const fn label(self) -> &'static str {
        match self {
            Self::Ok => "ok",
            Self::NoResponse => "no_response",
            Self::NotDelivered => "not_delivered",
            Self::ErrorStatus(_) => "error_status",
            Self::UnsupportedCmd => "unsupported_cmd",
            Self::PortError => "port_error",
            Self::NotConnected => "not_connected",
            Self::Virtual => "virtual",
        }
    }
}

/// The command's wire name for the `cmd` log field (`POWER_CTRL`, `GET_FILES` ...), or
/// `UNKNOWN` for a byte the protocol does not define.
///
/// Derived from `BinaryCommand::name` (`GetMotorState` → `GET_MOTOR_STATE`) instead of a table
/// that names each variant. That keeps this module from naming `SetOperateTime`: the
/// "no unattended operating-hours send" source guard (`acc-backend/tests/
/// no_auto_operating_hours_send.rs`) allows only the encoder, the virtual device and `commands/
/// ops.rs` to do so, and a log label is not a reason to widen it. The names are built once and
/// kept for the life of the process.
#[must_use]
pub fn command_name(cmd: u8) -> &'static str {
    static NAMES: OnceLock<HashMap<u8, &'static str>> = OnceLock::new();
    let names = NAMES.get_or_init(|| {
        (0..=u8::MAX)
            .filter_map(BinaryCommand::from_u8)
            .map(|command| {
                let name: &'static str =
                    Box::leak(screaming_snake(command.name()).into_boxed_str());
                (command.as_u8(), name)
            })
            .collect()
    });
    names.get(&cmd).copied().unwrap_or("UNKNOWN")
}

/// `GetMotorState` → `GET_MOTOR_STATE`. Digits stay attached to the word before them
/// (`FileCrc32` → `FILE_CRC32`).
fn screaming_snake(pascal: &str) -> String {
    let mut out = String::with_capacity(pascal.len() + 4);
    for (index, ch) in pascal.chars().enumerate() {
        if ch.is_ascii_uppercase() && index > 0 {
            out.push('_');
        }
        out.push(ch.to_ascii_uppercase());
    }
    out
}

/// The six chunked motion-file-transfer opcodes (`0x24`-`0x29`). Same set as the private
/// `correlation::is_motion_file_command`.
pub(crate) fn is_file_chunk_family(command: Option<BinaryCommand>) -> bool {
    matches!(
        command,
        Some(
            BinaryCommand::ReadFileChunk
                | BinaryCommand::FileCrc32
                | BinaryCommand::WriteFileBegin
                | BinaryCommand::WriteFileChunk
                | BinaryCommand::WriteFileCommit
                | BinaryCommand::WriteFileResume
        )
    )
}

/// The level one exchange is logged at. See the module table.
#[must_use]
pub fn classify(cmd: u8, outcome: Outcome, scope: CommScope) -> Level {
    let command = BinaryCommand::from_u8(cmd);
    let high_volume = matches!(
        command,
        Some(BinaryCommand::Ping | BinaryCommand::GetMotorState)
    ) || is_file_chunk_family(command);

    if outcome.is_success() {
        return if high_volume {
            Level::TRACE
        } else {
            Level::INFO
        };
    }

    match command {
        Some(BinaryCommand::Ping) => match scope {
            CommScope::Scan | CommScope::StatusPoll => Level::DEBUG,
            _ => Level::WARN,
        },
        Some(BinaryCommand::GetMotorState) => Level::DEBUG,
        _ if is_file_chunk_family(command) => Level::DEBUG,
        _ => Level::WARN,
    }
}

/// The level an exchange is actually logged at: [`classify`], with one exception.
///
/// A board whose firmware lacks `GET_VERSION` refuses it (`CMD_UNSUPPORTED`, or `ERR_UNKNOWN_CMD`
/// from older firmware), which is the documented answer for such a board
/// (`docs/device-version.md` §4), not a fault. Logging it at `warn` would flag every version probe
/// of an old device, so a refusal of `GET_VERSION` is `info`. Silence (`NoResponse`) and port errors on it stay `warn`.
#[must_use]
pub fn exchange_level(cmd: u8, outcome: Outcome, scope: CommScope) -> Level {
    if matches!(outcome, Outcome::ErrorStatus(_) | Outcome::UnsupportedCmd)
        && BinaryCommand::from_u8(cmd) == Some(BinaryCommand::GetVersion)
    {
        return Level::INFO;
    }
    classify(cmd, outcome, scope)
}

macro_rules! event_at {
    ($level:expr, $($rest:tt)+) => {
        match $level {
            Level::ERROR => tracing::error!(target: "acc::comm", $($rest)+),
            Level::WARN => tracing::warn!(target: "acc::comm", $($rest)+),
            Level::INFO => tracing::info!(target: "acc::comm", $($rest)+),
            Level::DEBUG => tracing::debug!(target: "acc::comm", $($rest)+),
            _ => tracing::trace!(target: "acc::comm", $($rest)+),
        }
    };
}

/// Writes the one `acc::comm` line for a finished exchange, at [`exchange_level`].
///
/// `POWER_CTRL dev=12 outcome=ok scope=manual ms=640`. No payload bytes (the Serial Monitor
/// has those). `error` is the port error text for [`Outcome::PortError`]. A frame the radio
/// never confirmed ([`Outcome::NotDelivered`]) carries a `note`, because fire-and-forget
/// commands report success to their caller regardless and the follow-up ping decides the real
/// state.
pub fn emit_exchange(
    dev: u8,
    cmd: u8,
    outcome: Outcome,
    scope: CommScope,
    ms: Millis,
    error: Option<&str>,
) {
    let level = exchange_level(cmd, outcome, scope);
    let name = command_name(cmd);
    let status = match outcome {
        Outcome::ErrorStatus(status) => Some(status),
        _ => None,
    };
    let note = (outcome == Outcome::NotDelivered)
        .then_some("no DONE from the radio; the follow-up ping shows the real state");
    event_at!(
        level,
        dev,
        outcome = %outcome.label(),
        scope = %scope.label(),
        ms,
        status,
        error,
        note,
        "{}",
        name
    );
}

/// Writes the line for a `CMD_UNSUPPORTED` frame no query was waiting for. That is the only way a
/// refused fire-and-forget command (`MOTION_CTRL`, `POWER_CTRL`, `ERROR_CLEAR`, `MOVE`) shows: its
/// own exchange line was already written as `ok` when the radio confirmed delivery.
pub fn emit_unsupported(dev: u8, refused_cmd: u8) {
    tracing::warn!(
        target: "acc::comm",
        dev,
        outcome = %Outcome::UnsupportedCmd.label(),
        opcode = %format_args!("0x{refused_cmd:02X}"),
        "{}",
        command_name(refused_cmd)
    );
}

/// True when a failed exchange must be fed to a [`FailureTracker`] instead of being reported on
/// its own: the periodic status `PING` and the motor poll.
#[must_use]
pub fn is_tracker_governed(cmd: u8, outcome: Outcome, scope: CommScope) -> bool {
    if outcome.is_success() {
        return false;
    }
    match BinaryCommand::from_u8(cmd) {
        Some(BinaryCommand::Ping) => scope == CommScope::StatusPoll,
        Some(BinaryCommand::GetMotorState) => true,
        _ => false,
    }
}

/// What a [`FailureTracker`] decided to say.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum FailureEvent {
    /// First failure of a new streak.
    Started {
        key: FailureKey,
        outcome: Outcome,
        scope: CommScope,
    },
    /// The streak went on for another [`SUMMARY_INTERVAL_MS`].
    Continuing {
        key: FailureKey,
        count: u64,
        for_ms: Millis,
        scope: CommScope,
    },
    /// The first success after a streak.
    Recovered {
        key: FailureKey,
        failures: u64,
        for_ms: Millis,
        scope: CommScope,
    },
}

impl FailureEvent {
    /// Writes the event as one `acc::comm` line: `warn` for the first failure and the summary, `info`
    /// for the recovery.
    pub fn emit(&self) {
        match self {
            Self::Started {
                key,
                outcome,
                scope,
            } => tracing::warn!(
                target: "acc::comm",
                dev = key.dev,
                cmd = %command_name(key.cmd),
                outcome = %outcome.label(),
                scope = %scope.label(),
                "failure streak started"
            ),
            Self::Continuing {
                key,
                count,
                for_ms,
                scope,
            } => tracing::warn!(
                target: "acc::comm",
                dev = key.dev,
                cmd = %command_name(key.cmd),
                scope = %scope.label(),
                count,
                for_s = for_ms / 1000,
                "still failing"
            ),
            Self::Recovered {
                key,
                failures,
                for_ms,
                scope,
            } => tracing::info!(
                target: "acc::comm",
                dev = key.dev,
                cmd = %command_name(key.cmd),
                scope = %scope.label(),
                failures,
                for_s = for_ms / 1000,
                "recovered"
            ),
        }
    }
}

/// One failing thing: a command to one device.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct FailureKey {
    pub dev: u8,
    pub cmd: u8,
}

impl FailureKey {
    #[must_use]
    pub const fn new(dev: u8, cmd: u8) -> Self {
        Self { dev, cmd }
    }
}

#[derive(Debug, Clone, Copy)]
struct Streak {
    started_ms: Millis,
    last_summary_ms: Millis,
    count: u64,
    scope: CommScope,
}

/// Collapses a run of failures into three kinds of line: one when it starts, one every
/// [`SUMMARY_INTERVAL_MS`] while it lasts, one when it ends. A device that stays off for a day
/// costs about 150 lines instead of 17,000 (5 s polls) or 864,000 (100 ms motor polls).
///
/// The tracker owns no clock: every call takes `now_ms` (feed it `Clock::now_ms()`), so tests
/// drive time by hand. Summaries are only evaluated when a failure arrives, so a stopped poller
/// says nothing. State is dropped on recovery; [`FailureTracker::clear`] forgets open streaks (use it
/// when the link or the poller restarts).
#[derive(Debug)]
pub struct FailureTracker {
    interval_ms: Millis,
    streaks: HashMap<FailureKey, Streak>,
}

/// `Default` is [`FailureTracker::new`]: a derived one would have a summary interval of 0 and
/// report every failure after the first as a summary.
impl Default for FailureTracker {
    fn default() -> Self {
        Self::new()
    }
}

impl FailureTracker {
    /// A tracker summarising every [`SUMMARY_INTERVAL_MS`].
    #[must_use]
    pub fn new() -> Self {
        Self::with_interval(SUMMARY_INTERVAL_MS)
    }

    /// [`FailureTracker::new`] with another summary interval, for tests.
    #[must_use]
    pub fn with_interval(interval_ms: Millis) -> Self {
        Self {
            interval_ms,
            streaks: HashMap::new(),
        }
    }

    /// Records one failed attempt. `Some` when it deserves a line.
    pub fn record_failure(
        &mut self,
        key: FailureKey,
        outcome: Outcome,
        scope: CommScope,
        now_ms: Millis,
    ) -> Option<FailureEvent> {
        let Some(streak) = self.streaks.get_mut(&key) else {
            self.streaks.insert(
                key,
                Streak {
                    started_ms: now_ms,
                    last_summary_ms: now_ms,
                    count: 1,
                    scope,
                },
            );
            return Some(FailureEvent::Started {
                key,
                outcome,
                scope,
            });
        };
        streak.count += 1;
        if now_ms.saturating_sub(streak.last_summary_ms) >= self.interval_ms {
            streak.last_summary_ms = now_ms;
            return Some(FailureEvent::Continuing {
                key,
                count: streak.count,
                for_ms: now_ms.saturating_sub(streak.started_ms),
                scope: streak.scope,
            });
        }
        None
    }

    /// Records one successful attempt. `Some` only if a streak was open.
    pub fn record_success(&mut self, key: FailureKey, now_ms: Millis) -> Option<FailureEvent> {
        let streak = self.streaks.remove(&key)?;
        Some(FailureEvent::Recovered {
            key,
            failures: streak.count,
            for_ms: now_ms.saturating_sub(streak.started_ms),
            scope: streak.scope,
        })
    }

    /// Feeds one attempt and writes whatever line it earns: `Some(outcome)` is a failure,
    /// `None` a success. The pollers call this once per attempt.
    pub fn observe(
        &mut self,
        key: FailureKey,
        failure: Option<Outcome>,
        scope: CommScope,
        now_ms: Millis,
    ) {
        let event = match failure {
            Some(outcome) => self.record_failure(key, outcome, scope, now_ms),
            None => self.record_success(key, now_ms),
        };
        if let Some(event) = event {
            event.emit();
        }
    }

    /// Whether `key` is currently in a failure streak.
    #[must_use]
    pub fn is_failing(&self, key: FailureKey) -> bool {
        self.streaks.contains_key(&key)
    }

    /// Forgets every open streak without reporting it.
    pub fn clear(&mut self) {
        self.streaks.clear();
    }
}

/// A motor changed between healthy and faulty.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum MotorStatusEvent {
    /// `Normal` → anything else (also a first sighting that is not `Normal`).
    Anomaly { dev: u8, motor: i32, status: String },
    /// Anything else → `Normal`; `from` is the last non-normal status seen.
    Recovered { dev: u8, motor: i32, from: String },
}

impl MotorStatusEvent {
    /// `warn` for an anomaly, `info` for the recovery.
    pub fn emit(&self) {
        match self {
            Self::Anomaly { dev, motor, status } => tracing::warn!(
                target: "acc::comm",
                dev,
                motor,
                status = %status,
                "motor status anomaly"
            ),
            Self::Recovered { dev, motor, from } => tracing::info!(
                target: "acc::comm",
                dev,
                motor,
                from = %from,
                "motor status back to normal"
            ),
        }
    }
}

/// Reports a motor's status only when it leaves or returns to `Normal`. Position and velocity
/// never matter here, and a change from one fault to another (`Error` → `Overload`) is
/// remembered but not reported: the line says the motor left `Normal`, the recovery line says
/// what it last was.
///
/// A motor nobody has seen yet counts as `Normal` (the `MotorState` default), so a fault that is
/// already there on the first poll is reported once. Only faulty motors are stored.
#[derive(Debug, Default)]
pub struct MotorStatusTracker {
    faulty: HashMap<(u8, i32), String>,
}

impl MotorStatusTracker {
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// Feeds one observed status.
    pub fn observe(&mut self, dev: u8, motor: i32, status: &str) -> Option<MotorStatusEvent> {
        let key = (dev, motor);
        if status == MOTOR_STATUS_NORMAL {
            let from = self.faulty.remove(&key)?;
            return Some(MotorStatusEvent::Recovered { dev, motor, from });
        }
        match self.faulty.insert(key, status.to_owned()) {
            None => Some(MotorStatusEvent::Anomaly {
                dev,
                motor,
                status: status.to_owned(),
            }),
            Some(_) => None,
        }
    }

    /// Forgets every remembered fault (link or poller restart).
    pub fn clear(&mut self) {
        self.faulty.clear();
    }
}

#[cfg(test)]
mod tests {
    use std::io;
    use std::sync::{Arc, Mutex};

    use super::*;

    const ALL_OUTCOMES: [Outcome; 9] = [
        Outcome::Ok,
        Outcome::Virtual,
        Outcome::NoResponse,
        Outcome::NotDelivered,
        Outcome::ErrorStatus(1),
        Outcome::ErrorStatus(0xFF),
        Outcome::UnsupportedCmd,
        Outcome::PortError,
        Outcome::NotConnected,
    ];
    const ALL_SCOPES: [CommScope; 6] = [
        CommScope::Manual,
        CommScope::Verify,
        CommScope::Reping,
        CommScope::Scan,
        CommScope::StatusPoll,
        CommScope::MotorPoll,
    ];

    fn defined_commands() -> Vec<BinaryCommand> {
        (0..=u8::MAX).filter_map(BinaryCommand::from_u8).collect()
    }

    /// The module table, written out by command name instead of by the helper predicates.
    fn expected(name: &str, success: bool, scope: CommScope) -> Level {
        let quiet = matches!(
            name,
            "PING"
                | "GET_MOTOR_STATE"
                | "READ_FILE_CHUNK"
                | "FILE_CRC32"
                | "WRITE_FILE_BEGIN"
                | "WRITE_FILE_CHUNK"
                | "WRITE_FILE_COMMIT"
                | "WRITE_FILE_RESUME"
        );
        if success {
            return if quiet { Level::TRACE } else { Level::INFO };
        }
        match name {
            "PING" => match scope {
                CommScope::Scan | CommScope::StatusPoll => Level::DEBUG,
                _ => Level::WARN,
            },
            "GET_MOTOR_STATE" | "READ_FILE_CHUNK" | "FILE_CRC32" | "WRITE_FILE_BEGIN"
            | "WRITE_FILE_CHUNK" | "WRITE_FILE_COMMIT" | "WRITE_FILE_RESUME" => Level::DEBUG,
            _ => Level::WARN,
        }
    }

    #[test]
    fn classify_matches_the_table_for_every_command_outcome_and_scope() {
        let commands = defined_commands();
        assert_eq!(commands.len(), 24, "a new command needs a table decision");
        for command in commands {
            let name = command_name(command.as_u8());
            for outcome in ALL_OUTCOMES {
                for scope in ALL_SCOPES {
                    assert_eq!(
                        classify(command.as_u8(), outcome, scope),
                        expected(name, outcome.is_success(), scope),
                        "{name} {outcome:?} {scope:?}"
                    );
                }
            }
        }
    }

    #[test]
    fn classify_spot_checks_the_plan_examples() {
        let ping = BinaryCommand::Ping.as_u8();
        let power = BinaryCommand::PowerCtrl.as_u8();
        assert_eq!(classify(ping, Outcome::Ok, CommScope::Manual), Level::TRACE);
        assert_eq!(
            classify(ping, Outcome::NoResponse, CommScope::Manual),
            Level::WARN
        );
        assert_eq!(
            classify(ping, Outcome::NoResponse, CommScope::Reping),
            Level::WARN
        );
        assert_eq!(
            classify(ping, Outcome::NoResponse, CommScope::Scan),
            Level::DEBUG
        );
        assert_eq!(classify(power, Outcome::Ok, CommScope::Manual), Level::INFO);
        assert_eq!(
            classify(power, Outcome::NotDelivered, CommScope::Manual),
            Level::WARN
        );
        assert_eq!(
            classify(power, Outcome::Virtual, CommScope::Manual),
            Level::INFO
        );
        assert_eq!(
            classify(
                BinaryCommand::GetFiles.as_u8(),
                Outcome::Ok,
                CommScope::Manual
            ),
            Level::INFO,
            "read commands are info (decision 4-A)"
        );
    }

    #[test]
    fn undefined_command_bytes_are_treated_like_ordinary_commands() {
        assert_eq!(classify(0x7A, Outcome::Ok, CommScope::Manual), Level::INFO);
        assert_eq!(
            classify(0x7A, Outcome::NoResponse, CommScope::Scan),
            Level::WARN
        );
        assert_eq!(command_name(0x7A), "UNKNOWN");
    }

    #[test]
    fn tracker_governed_failures_are_exactly_status_ping_and_motor_state() {
        let ping = BinaryCommand::Ping.as_u8();
        let motor = BinaryCommand::GetMotorState.as_u8();
        let power = BinaryCommand::PowerCtrl.as_u8();
        for scope in ALL_SCOPES {
            assert_eq!(
                is_tracker_governed(ping, Outcome::NoResponse, scope),
                scope == CommScope::StatusPoll
            );
            assert!(is_tracker_governed(motor, Outcome::PortError, scope));
            assert!(!is_tracker_governed(power, Outcome::NoResponse, scope));
            assert!(!is_tracker_governed(ping, Outcome::Ok, scope));
            assert!(!is_tracker_governed(motor, Outcome::Virtual, scope));
        }
    }

    #[test]
    fn command_names_are_defined_and_unique() {
        let mut names: Vec<&str> = defined_commands()
            .iter()
            .map(|command| command_name(command.as_u8()))
            .collect();
        assert!(!names.contains(&"UNKNOWN"));
        names.sort_unstable();
        names.dedup();
        assert_eq!(names.len(), 24);
        assert_eq!(command_name(0x05), "POWER_CTRL");
        assert_eq!(command_name(0x08), "REBOOT");
        assert_eq!(command_name(0x11), "GET_MOTOR_STATE");
        assert_eq!(command_name(0x29), "WRITE_FILE_RESUME");
    }

    #[test]
    fn labels_are_stable_log_values() {
        let labels: Vec<_> = ALL_OUTCOMES.iter().map(|o| o.label()).collect();
        assert_eq!(
            labels,
            [
                "ok",
                "virtual",
                "no_response",
                "not_delivered",
                "error_status",
                "error_status",
                "unsupported_cmd",
                "port_error",
                "not_connected"
            ]
        );
        let scopes: Vec<_> = ALL_SCOPES.iter().map(|s| s.label()).collect();
        assert_eq!(
            scopes,
            [
                "manual",
                "verify",
                "reping",
                "scan",
                "status_poll",
                "motor_poll"
            ]
        );
    }

    const KEY: FailureKey = FailureKey::new(7, 0x01);

    #[test]
    fn failure_streak_reports_first_then_summaries_then_recovery() {
        let mut tracker = FailureTracker::new();
        let scope = CommScope::StatusPoll;

        assert_eq!(
            tracker.record_failure(KEY, Outcome::NoResponse, scope, 1_000),
            Some(FailureEvent::Started {
                key: KEY,
                outcome: Outcome::NoResponse,
                scope
            })
        );
        assert!(tracker.is_failing(KEY));
        // Within the interval nothing is said, however many failures arrive.
        for t in [6_000, 11_000, 300_000, 600_999] {
            assert_eq!(
                tracker.record_failure(KEY, Outcome::NoResponse, scope, t),
                None
            );
        }
        // Exactly one interval after the start: first summary, count includes every attempt.
        assert_eq!(
            tracker.record_failure(KEY, Outcome::NoResponse, scope, 601_000),
            Some(FailureEvent::Continuing {
                key: KEY,
                count: 6,
                for_ms: 600_000,
                scope
            })
        );
        assert_eq!(
            tracker.record_failure(KEY, Outcome::NoResponse, scope, 700_000),
            None
        );
        // The next summary is one interval after the previous summary, not after the start.
        assert_eq!(
            tracker.record_failure(KEY, Outcome::NoResponse, scope, 1_201_000),
            Some(FailureEvent::Continuing {
                key: KEY,
                count: 8,
                for_ms: 1_200_000,
                scope
            })
        );
        assert_eq!(
            tracker.record_success(KEY, 1_300_000),
            Some(FailureEvent::Recovered {
                key: KEY,
                failures: 8,
                for_ms: 1_299_000,
                scope
            })
        );
        assert!(!tracker.is_failing(KEY));
        // Recovered state is gone: success is silent, a new failure starts a new streak.
        assert_eq!(tracker.record_success(KEY, 1_400_000), None);
        assert!(matches!(
            tracker.record_failure(KEY, Outcome::PortError, scope, 1_500_000),
            Some(FailureEvent::Started {
                outcome: Outcome::PortError,
                ..
            })
        ));
    }

    #[test]
    fn success_without_a_streak_is_silent() {
        let mut tracker = FailureTracker::new();
        for t in 0..100 {
            assert_eq!(tracker.record_success(KEY, t * 5_000), None);
        }
    }

    #[test]
    fn keys_are_tracked_independently() {
        let mut tracker = FailureTracker::new();
        let other_dev = FailureKey::new(8, 0x01);
        let other_cmd = FailureKey::new(7, 0x11);
        let scope = CommScope::StatusPoll;
        for key in [KEY, other_dev, other_cmd] {
            assert!(matches!(
                tracker.record_failure(key, Outcome::NoResponse, scope, 0),
                Some(FailureEvent::Started { .. })
            ));
        }
        assert!(matches!(
            tracker.record_success(other_dev, 10_000),
            Some(FailureEvent::Recovered { failures: 1, .. })
        ));
        assert!(tracker.is_failing(KEY));
        assert!(tracker.is_failing(other_cmd));
        tracker.clear();
        assert!(!tracker.is_failing(KEY));
        assert_eq!(tracker.record_success(KEY, 20_000), None);
    }

    #[test]
    fn a_clock_that_steps_back_does_not_panic_or_summarise() {
        let mut tracker = FailureTracker::new();
        let scope = CommScope::MotorPoll;
        tracker.record_failure(KEY, Outcome::NoResponse, scope, 5_000);
        assert_eq!(
            tracker.record_failure(KEY, Outcome::NoResponse, scope, 1_000),
            None
        );
        assert!(matches!(
            tracker.record_success(KEY, 500),
            Some(FailureEvent::Recovered { for_ms: 0, .. })
        ));
    }

    /// Captures formatted tracing output the way the production fmt layer would write it.
    #[derive(Clone, Default)]
    struct Capture(Arc<Mutex<Vec<u8>>>);

    impl io::Write for Capture {
        fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
            self.0.lock().unwrap().extend_from_slice(buf);
            Ok(buf.len())
        }
        fn flush(&mut self) -> io::Result<()> {
            Ok(())
        }
    }

    impl Capture {
        fn lines(&self) -> Vec<String> {
            let bytes = self.0.lock().unwrap().clone();
            String::from_utf8(bytes)
                .unwrap()
                .lines()
                .map(str::to_owned)
                .collect()
        }
    }

    fn with_capture(body: impl FnOnce()) -> Vec<String> {
        let capture = Capture::default();
        let writer = capture.clone();
        let subscriber = tracing_subscriber::fmt()
            .with_max_level(tracing::Level::TRACE)
            .with_ansi(false)
            .with_writer(move || writer.clone())
            .finish();
        tracing::subscriber::with_default(subscriber, body);
        capture.lines()
    }

    #[test]
    fn hundred_ms_failures_for_ten_minutes_log_at_most_three_lines() {
        let lines = with_capture(|| {
            let mut tracker = FailureTracker::new();
            let mut now = 0;
            // 10 minutes of GET_MOTOR_STATE failing every 100 ms, then the device answers.
            while now <= 600_000 {
                if let Some(event) = tracker.record_failure(
                    FailureKey::new(3, BinaryCommand::GetMotorState.as_u8()),
                    Outcome::NoResponse,
                    CommScope::MotorPoll,
                    now,
                ) {
                    event.emit();
                }
                now += 100;
            }
            if let Some(event) = tracker.record_success(
                FailureKey::new(3, BinaryCommand::GetMotorState.as_u8()),
                now,
            ) {
                event.emit();
            }
        });
        assert!(lines.len() <= 3, "{lines:#?}");
        assert_eq!(lines.len(), 3, "start + one summary + recovery: {lines:#?}");
        assert!(
            lines[0].contains("WARN") && lines[0].contains("acc::comm"),
            "{}",
            lines[0]
        );
        assert!(lines[0].contains("GET_MOTOR_STATE") && lines[0].contains("no_response"));
        assert!(lines[0].contains("dev=3") && lines[0].contains("motor_poll"));
        assert!(
            lines[1].contains("WARN") && lines[1].contains("still failing"),
            "{}",
            lines[1]
        );
        assert!(
            lines[1].contains("count=6001") && lines[1].contains("for_s=600"),
            "{}",
            lines[1]
        );
        assert!(
            lines[2].contains("INFO") && lines[2].contains("recovered"),
            "{}",
            lines[2]
        );
    }

    #[test]
    fn a_day_of_five_second_ping_failures_stays_under_two_hundred_lines() {
        let lines = with_capture(|| {
            let mut tracker = FailureTracker::new();
            let key = FailureKey::new(12, BinaryCommand::Ping.as_u8());
            let mut now = 0;
            while now < 24 * 3_600_000 {
                if let Some(event) =
                    tracker.record_failure(key, Outcome::NoResponse, CommScope::StatusPoll, now)
                {
                    event.emit();
                }
                now += 5_000;
            }
        });
        assert_eq!(lines.len(), 144, "1 start + 143 summaries");
    }

    #[test]
    fn motor_status_reports_only_leaving_and_returning_to_normal() {
        let mut tracker = MotorStatusTracker::new();
        // Healthy polling is silent, forever.
        for _ in 0..1000 {
            assert_eq!(tracker.observe(1, 5, "Normal"), None);
        }
        assert_eq!(
            tracker.observe(1, 5, "Error"),
            Some(MotorStatusEvent::Anomaly {
                dev: 1,
                motor: 5,
                status: "Error".into()
            })
        );
        // Still faulty (same or different fault): nothing more.
        assert_eq!(tracker.observe(1, 5, "Error"), None);
        assert_eq!(tracker.observe(1, 5, "Overload"), None);
        // Another motor and another device are independent.
        assert_eq!(
            tracker.observe(1, 6, "Disconnected"),
            Some(MotorStatusEvent::Anomaly {
                dev: 1,
                motor: 6,
                status: "Disconnected".into()
            })
        );
        assert_eq!(
            tracker.observe(2, 5, "Unknown"),
            Some(MotorStatusEvent::Anomaly {
                dev: 2,
                motor: 5,
                status: "Unknown".into()
            })
        );
        // Back to normal: one recovery naming the last fault, then silence again.
        assert_eq!(
            tracker.observe(1, 5, "Normal"),
            Some(MotorStatusEvent::Recovered {
                dev: 1,
                motor: 5,
                from: "Overload".into()
            })
        );
        assert_eq!(tracker.observe(1, 5, "Normal"), None);
        // A fault present on the very first sighting is reported once.
        let mut fresh = MotorStatusTracker::new();
        assert!(matches!(
            fresh.observe(9, 0, "Error"),
            Some(MotorStatusEvent::Anomaly { .. })
        ));
        assert_eq!(fresh.observe(9, 0, "Error"), None);
        fresh.clear();
        assert!(matches!(
            fresh.observe(9, 0, "Error"),
            Some(MotorStatusEvent::Anomaly { .. })
        ));
    }

    #[test]
    fn the_motor_status_names_in_the_protocol_crate_match_the_tracker() {
        use acc_protocol::deserializer::decode_motor_status;
        assert_eq!(decode_motor_status(0x00), MOTOR_STATUS_NORMAL);
        let mut tracker = MotorStatusTracker::new();
        for byte in 0x01..=0x04 {
            let status = decode_motor_status(byte);
            assert_ne!(status, MOTOR_STATUS_NORMAL);
            assert!(
                tracker.observe(1, i32::from(byte), status).is_some(),
                "{status}"
            );
        }
    }

    #[test]
    fn motor_events_emit_one_acc_comm_line_each() {
        let lines = with_capture(|| {
            let mut tracker = MotorStatusTracker::new();
            for status in ["Normal", "Error", "Error", "Normal"] {
                if let Some(event) = tracker.observe(4, 2, status) {
                    event.emit();
                }
            }
        });
        assert_eq!(lines.len(), 2, "{lines:#?}");
        assert!(lines[0].contains("WARN") && lines[0].contains("motor status anomaly"));
        assert!(
            lines[0].contains("status=Error")
                && lines[0].contains("dev=4")
                && lines[0].contains("motor=2")
        );
        assert!(lines[1].contains("INFO") && lines[1].contains("back to normal"));
        assert!(lines[1].contains("from=Error"));
    }
}
