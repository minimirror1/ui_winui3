//! How much time a motion push may spend on surviving a bad radio link: five levels, the engine
//! settings each one stands for, and an estimate of what a level costs and buys.
//!
//! A [`PushProfile`] is what the push engine (`commands::motion_files::push_motion_file`) runs on, and
//! what the slider on the Motion tab shows: there is one table, so the screen cannot list a
//! setting the transfer does not use. Level 1 is the engine as it was before levels existed.
//!
//! What a level changes, and why it helps (`docs/motion-file-transfer.md` §10):
//!
//! * **Chunk size** — one `CMD_WRITE_FILE_CHUNK` is what an unanswered attempt sends again. A 4 KB
//!   chunk is 137 fragments; at 20 % loss about 27 are missing, more than one NACK can list
//!   ([`MAX_NACK_INDICES`]), so it needs several NACK rounds and each can be lost as well.
//! * **Fragment spacing** — a floor under the fixed table of
//!   [`inter_fragment_delay_ms`]. A broadcast occupies the air longer than its bytes occupy the
//!   UART, and a radio whose buffer is full drops the frame without a word. It holds where fragments
//!   go out blind: broadcasts, and a module that sends no TX Status. The unicasts of a push wait for
//!   the TX Status instead, which says the buffer is free, at every level alike
//!   ([`XBeeService`](crate::XBeeService)).
//! * **DONE wait** — how long a request stays open for the device's next NACK. The device repeats a
//!   lost NACK only 0.5 to 1 s later, so the firmware's own 1 s forgives next to none.
//! * **Response wait** — a floor under the operator's `ResponseTimeoutSeconds`.
//! * **Attempts** — how often an unanswered command is sent again before the push gives up.
//!
//! # The estimate
//!
//! [`estimate_push`] is arithmetic, not a measurement: every RF frame, in either direction, is
//! assumed lost with the same independent probability. Real interference comes in bursts, which is
//! worse than the same average loss spread evenly, so the figure is a comparison between levels and
//! never a promise. `commands::motion_push_radio_tests` (the app crate) checks it against the real
//! engine talking to the VD simulator.
//!
//! A message none of whose fragments is lost is taken to go out as unicasts, each waiting for its TX
//! Status; one that loses any, as a broadcast with the fixed spacing. That is the slow side of what
//! the engine does: it broadcasts from the lost fragment on, and a radio repeats a lost unicast
//! several times before it is lost to the engine at all.

use acc_link::fragment::{
    CRC_SIZE, DONE_TIMEOUT_MS, FRAGMENT_TIMEOUT_MS, HEADER_SIZE, MAX_NACK_INDICES, MAX_NACK_ROUNDS,
    MAX_PAYLOAD_SIZE,
};
use acc_link::transmitter::{inter_fragment_delay_ms, RETRANSMIT_PAUSE_EVERY, RETRANSMIT_PAUSE_MS};
use acc_protocol::motion::max_write_chunk_len;
use acc_protocol::{REQUEST_HEADER_SIZE, RESPONSE_HEADER_SIZE};

use crate::port::DEFAULT_BAUD_RATE;

/// The levels, least to most reliable.
pub const MIN_LEVEL: u8 = 1;
/// See [`MIN_LEVEL`].
pub const MAX_LEVEL: u8 = 5;

/// Waits before the second, third, … attempt of a command. The last one repeats.
const BACKOFF_MS: [u64; 4] = [500, 1_000, 2_000, 4_000];

/// Per-exchange settings of [`crate::SerialService`]. The default changes nothing.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct ExchangeTuning {
    /// Floor under the pause between two fragments of a request, resent ones included. 0 leaves
    /// the fixed table and the resend pause as they are.
    pub min_fragment_spacing_ms: u64,
    /// Floor under [`done_timeout_ms`](crate::correlation::done_timeout_ms).
    pub min_done_timeout_ms: u64,
    /// Floor under the configured response timeout.
    pub min_response_timeout_ms: u64,
}

/// One level's settings.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PushProfile {
    /// [`MIN_LEVEL`]`..=`[`MAX_LEVEL`].
    pub level: u8,
    /// Most file bytes in one `CMD_WRITE_FILE_CHUNK`; the frame limit still applies.
    max_chunk_bytes: usize,
    /// Attempts per command, the first included.
    pub attempts: u32,
    /// What the serial service is set to for the length of the push.
    pub tuning: ExchangeTuning,
}

const PROFILES: [PushProfile; MAX_LEVEL as usize] = [
    // The engine's fixed values from before levels: the whole frame, the spacing table, the
    // firmware's own DONE wait, the operator's response timeout.
    profile(1, usize::MAX, 5, 0, DONE_TIMEOUT_MS, 0),
    profile(2, 2_048, 6, 30, 2_000, 2_000),
    profile(3, 1_024, 8, 35, 2_500, 2_000),
    profile(4, 512, 10, 45, 3_000, 2_500),
    profile(5, 256, 12, 60, 4_000, 3_000),
];

const fn profile(
    level: u8,
    max_chunk_bytes: usize,
    attempts: u32,
    min_fragment_spacing_ms: u64,
    min_done_timeout_ms: u64,
    min_response_timeout_ms: u64,
) -> PushProfile {
    PushProfile {
        level,
        max_chunk_bytes,
        attempts,
        tuning: ExchangeTuning {
            min_fragment_spacing_ms,
            min_done_timeout_ms,
            min_response_timeout_ms,
        },
    }
}

impl PushProfile {
    /// Level 1, which is also what a pull runs on: a pull has no levels.
    pub const BASELINE: Self = PROFILES[0];

    /// What a push nobody chose a level for uses. On a clean link it costs a few percent more time
    /// than level 1, and on a poor one it is the first that can be relied on.
    pub const DEFAULT: Self = PROFILES[1];

    /// The settings of `level`, or `None` outside [`MIN_LEVEL`]`..=`[`MAX_LEVEL`].
    #[must_use]
    pub fn for_level(level: u8) -> Option<Self> {
        let index = level.checked_sub(MIN_LEVEL)?;
        PROFILES.get(usize::from(index)).copied()
    }

    /// Every level, in order.
    #[must_use]
    pub fn all() -> [Self; MAX_LEVEL as usize] {
        PROFILES
    }

    /// File bytes per chunk for a path of `path_len` bytes. 0 when the path leaves no room.
    #[must_use]
    pub fn chunk_len(&self, path_len: usize) -> usize {
        self.max_chunk_bytes.min(max_write_chunk_len(path_len))
    }

    /// The wait before the retry that follows `attempt` (1-based), or `None` after the last one.
    #[must_use]
    pub fn retry_delay_ms(&self, attempt: u32) -> Option<u64> {
        if attempt == 0 || attempt >= self.attempts {
            return None;
        }
        let index = (attempt as usize - 1).min(BACKOFF_MS.len() - 1);
        Some(BACKOFF_MS[index])
    }

    /// The pause between two fragments of a message of `fragments`.
    #[must_use]
    pub fn spacing_ms(&self, fragments: usize) -> u64 {
        inter_fragment_delay_ms(fragments).max(self.tuning.min_fragment_spacing_ms)
    }

    /// The response wait in force when the operator configured `configured_ms`.
    #[must_use]
    pub fn response_timeout_ms(&self, configured_ms: u64) -> u64 {
        configured_ms.max(self.tuning.min_response_timeout_ms)
    }

    /// Fragments one full chunk is sent as.
    #[must_use]
    pub fn chunk_fragments(&self, path_len: usize) -> usize {
        fragments_of(chunk_message_len(path_len, self.chunk_len(path_len)))
    }
}

/// What [`estimate_push`] expects of one push.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct PushEstimate {
    /// Expected length of the push, given that it succeeds.
    pub duration_ms: u64,
    /// Probability that every command is answered, 0 to 1.
    pub success: f64,
    /// Expected number of commands sent again, given that the push succeeds.
    pub resends: f64,
}

/// Time a frame spends in the two radios on its way across, one direction. An assumption, not a
/// setting: one DigiMesh hop with nobody else on the air.
const ASSUMED_RADIO_LATENCY_MS: f64 = 20.0;

/// From a unicast fragment's last byte on the UART to its TX Status, likewise assumed: what VD's
/// `air_time_ms` gives for a full fragment, from Digi's published throughput.
const ASSUMED_UNICAST_AIR_MS: f64 = 21.0;

/// A TX Status frame, delimiter to checksum.
const TX_STATUS_BYTES: f64 = 11.0;

/// The device looks for a stalled message every 500 ms and wants more than 500 ms of silence, so a
/// repeated NACK follows the previous one by about this much.
const NACK_REPEAT_MS: f64 = 2.0 * FRAGMENT_TIMEOUT_MS as f64;

/// How many starting points of the device's 500 ms timer the estimate averages over.
const TIMER_PHASES: u32 = 8;

/// TX Request bytes around the RF payload: delimiter, length, frame type, frame id, 64- and 16-bit
/// addresses, radius, options, checksum.
const TX_REQUEST_OVERHEAD: usize = 18;

/// Share of random bytes API mode 2 escapes with a second byte: `7E 7D 11 13`.
const ESCAPED_SHARE: f64 = 4.0 / 256.0;

/// Milliseconds a fragment carrying `payload` message bytes takes over the UART, 8N1.
fn uart_ms(payload: usize) -> f64 {
    let raw = (TX_REQUEST_OVERHEAD + HEADER_SIZE + payload + CRC_SIZE) as f64;
    // The delimiter is never escaped.
    let escaped = 1.0 + (raw - 1.0) * (1.0 + ESCAPED_SHARE);
    escaped * 10.0 * 1_000.0 / f64::from(DEFAULT_BAUD_RATE)
}

/// Milliseconds from one unicast fragment to the next: over the UART, across the air, reported back.
fn credit_period_ms(frame_ms: f64) -> f64 {
    frame_ms
        + ASSUMED_UNICAST_AIR_MS
        + TX_STATUS_BYTES * 10.0 * 1_000.0 / f64::from(DEFAULT_BAUD_RATE)
}

fn fragments_of(message_len: usize) -> usize {
    message_len.div_ceil(MAX_PAYLOAD_SIZE).max(1)
}

fn chunk_message_len(path_len: usize, data: usize) -> usize {
    REQUEST_HEADER_SIZE + 2 + path_len + 4 + 2 + data
}

/// Estimates pushing `file_len` bytes with `profile` over a link that loses each RF frame with
/// probability `frame_loss`. See the module doc for what that leaves out.
#[must_use]
pub fn estimate_push(
    profile: &PushProfile,
    file_len: usize,
    path_len: usize,
    configured_response_ms: u64,
    frame_loss: f64,
) -> PushEstimate {
    let loss = frame_loss.clamp(0.0, 1.0);
    let step = profile.chunk_len(path_len);
    if step == 0 {
        return PushEstimate { duration_ms: 0, success: 0.0, resends: 0.0 };
    }
    let response_ms = profile.response_timeout_ms(configured_response_ms) as f64;
    let command = |request: usize, response: usize| {
        let once = attempt(profile, request, response, response_ms, loss);
        with_retries(profile, once)
    };

    let mut total = Total { ms: 0.0, success: 1.0, resends: 0.0 };
    // BEGIN: path, total size, CRC32; answered with the path.
    total.add(
        command(
            REQUEST_HEADER_SIZE + 2 + path_len + 8,
            RESPONSE_HEADER_SIZE + 2 + path_len,
        ),
        1,
    );
    let ack = RESPONSE_HEADER_SIZE + 2 + path_len + 4;
    let full_chunks = file_len / step;
    if full_chunks > 0 {
        total.add(command(chunk_message_len(path_len, step), ack), full_chunks);
    }
    if file_len % step > 0 {
        total.add(command(chunk_message_len(path_len, file_len % step), ack), 1);
    }
    // COMMIT: path; answered with the path, the verdict and the device's CRC32.
    total.add(
        command(
            REQUEST_HEADER_SIZE + 2 + path_len,
            RESPONSE_HEADER_SIZE + 2 + path_len + 5,
        ),
        1,
    );

    PushEstimate {
        duration_ms: total.ms.round() as u64,
        success: total.success,
        resends: total.resends,
    }
}

/// Expected cost of one command, or of several in a row.
#[derive(Clone, Copy)]
struct Total {
    /// Expected time, given success.
    ms: f64,
    success: f64,
    resends: f64,
}

impl Total {
    fn add(&mut self, command: Total, times: usize) {
        self.ms += command.ms * times as f64;
        self.resends += command.resends * times as f64;
        self.success *= command.success.powf(times as f64);
    }
}

/// One attempt of a command. The times are conditional on their outcome.
struct Attempt {
    success: f64,
    success_ms: f64,
    failure_ms: f64,
}

fn with_retries(profile: &PushProfile, once: Attempt) -> Total {
    let mut elapsed = 0.0;
    let mut reached = 1.0;
    let mut total = Total { ms: 0.0, success: 0.0, resends: 0.0 };
    for number in 1..=profile.attempts {
        let here = reached * once.success;
        total.success += here;
        total.ms += here * (elapsed + once.success_ms);
        total.resends += here * f64::from(number - 1);
        reached *= 1.0 - once.success;
        elapsed += once.failure_ms + profile.retry_delay_ms(number).unwrap_or(0) as f64;
    }
    if total.success > 0.0 {
        total.ms /= total.success;
        total.resends /= total.success;
    }
    total
}

/// Sums outcomes weighted by their probability.
#[derive(Default)]
struct Outcomes {
    success: f64,
    success_ms: f64,
    failure: f64,
    failure_ms: f64,
}

/// One attempt of a command whose request and response messages have these lengths: the fragments
/// go out, the device asks for the missing ones up to [`MAX_NACK_ROUNDS`] times, and its answer
/// comes back. Follows every combination of fragments still missing and NACKs already spent.
fn attempt(
    profile: &PushProfile,
    request_len: usize,
    response_len: usize,
    response_ms: f64,
    loss: f64,
) -> Attempt {
    let arrive = 1.0 - loss;
    let fragments = fragments_of(request_len);
    let frame_ms = uart_ms(request_len.min(MAX_PAYLOAD_SIZE));
    let done_ms = profile.tuning.min_done_timeout_ms.max(DONE_TIMEOUT_MS) as f64;
    let spacing = profile.spacing_ms(fragments) as f64;
    let rounds = MAX_NACK_ROUNDS as usize;

    let mut out = Outcomes::default();
    // A response of two or more fragments of which one arrives is repaired like a request is; a
    // lone lost fragment never is, because nobody knows it existed.
    let response_fragments = fragments_of(response_len) as i32;
    let whole = arrive.powi(response_fragments);
    let some = 1.0 - loss.powi(response_fragments);
    let response_arrives = whole + (some - whole) * arrive * arrive;
    let response_travel = f64::from(response_fragments) * uart_ms(response_len.min(MAX_PAYLOAD_SIZE));

    // Every fragment is in: DONE and the response set off, and either proves delivery.
    let delivered = |out: &mut Outcomes, p: f64, at: f64| {
        out.success += p * response_arrives;
        out.success_ms += p * response_arrives * (at + ASSUMED_RADIO_LATENCY_MS + response_travel);
        let unanswered = p * (1.0 - response_arrives);
        out.failure += unanswered;
        out.failure_ms += unanswered * (at + arrive * response_ms + loss * done_ms);
    };

    // waiting[spent][missing]: probability, and probability-weighted time, of the device being
    // silent with that many fragments missing and that many NACKs sent.
    let mut waiting = vec![vec![(0.0_f64, 0.0_f64); fragments + 1]; rounds + 1];
    // resending[spent][missing]: a NACK has just reached the host.
    let mut resending = waiting.clone();

    let sent_at = (fragments - 1) as f64 * (spacing + frame_ms) + frame_ms + ASSUMED_RADIO_LATENCY_MS;
    let first = binomial(fragments, loss);
    delivered(&mut out, first[0], fragments as f64 * credit_period_ms(frame_ms));
    for (missing, &p) in first.iter().enumerate().skip(1) {
        if missing == fragments {
            // Nothing arrived, so the device does not know there is anything to ask for.
            out.failure += p;
            out.failure_ms += p * (sent_at + done_ms);
            continue;
        }
        // The last fragment arriving with holes behind it is NACKed at once.
        let at_once = p * (fragments - missing) as f64 / fragments as f64;
        add(&mut resending[1][missing], at_once * arrive, sent_at + ASSUMED_RADIO_LATENCY_MS);
        add(&mut waiting[1][missing], at_once * loss, sent_at);
        add(&mut waiting[0][missing], p - at_once, sent_at);
    }

    for spent in 0..=rounds {
        for missing in 1..=fragments {
            let (p, weighted) = resending[spent][missing];
            if p > 0.0 {
                let at = weighted / p;
                let burst = missing.min(MAX_NACK_INDICES);
                let sent = at + resend_ms(profile, burst, frame_ms) + ASSUMED_RADIO_LATENCY_MS;
                for (still, &chance) in binomial(burst, loss).iter().enumerate() {
                    let left = missing - burst + still;
                    if left == 0 {
                        delivered(&mut out, p * chance, sent);
                    } else {
                        add(&mut waiting[spent][left], p * chance, sent);
                    }
                }
            }
        }
        for missing in 1..=fragments {
            let (p, weighted) = waiting[spent][missing];
            if p <= 0.0 {
                continue;
            }
            let at = weighted / p;
            for phase in 0..TIMER_PHASES {
                let share = p / f64::from(TIMER_PHASES);
                let offset = (f64::from(phase) + 0.5) / f64::from(TIMER_PHASES);
                let mut nack_at = FRAGMENT_TIMEOUT_MS as f64 * (1.0 + offset);
                let mut silent = share;
                let mut used = spent;
                while used < rounds && nack_at + ASSUMED_RADIO_LATENCY_MS < done_ms {
                    used += 1;
                    let heard = at + nack_at + ASSUMED_RADIO_LATENCY_MS;
                    add(&mut resending[used][missing], silent * arrive, heard);
                    silent *= loss;
                    nack_at += NACK_REPEAT_MS;
                }
                out.failure += silent;
                out.failure_ms += silent * (at + done_ms);
            }
        }
    }

    Attempt {
        success: out.success,
        success_ms: ratio(out.success_ms, out.success),
        failure_ms: ratio(out.failure_ms, out.failure),
    }
}

/// How long putting `frames` NACKed fragments back on the air takes.
fn resend_ms(profile: &PushProfile, frames: usize, frame_ms: f64) -> f64 {
    let floor = profile.tuning.min_fragment_spacing_ms;
    let pauses = if floor > 0 {
        (frames - 1) as u64 * floor
    } else {
        (frames / RETRANSMIT_PAUSE_EVERY) as u64 * RETRANSMIT_PAUSE_MS
    };
    frames as f64 * frame_ms + pauses as f64
}

fn add(cell: &mut (f64, f64), p: f64, at: f64) {
    cell.0 += p;
    cell.1 += p * at;
}

fn ratio(weighted: f64, p: f64) -> f64 {
    if p > 0.0 {
        weighted / p
    } else {
        0.0
    }
}

/// The probability of 0, 1, … `n` losses among `n` frames.
fn binomial(n: usize, p: f64) -> Vec<f64> {
    let mut row = vec![0.0; n + 1];
    row[0] = 1.0;
    for used in 1..=n {
        for k in (0..=used).rev() {
            let grown = if k > 0 { row[k - 1] * p } else { 0.0 };
            row[k] = row[k] * (1.0 - p) + grown;
        }
    }
    row
}

#[cfg(test)]
mod tests {
    use super::*;

    const PATH_LEN: usize = "Motion/show_01.bin".len();
    const RESPONSE_MS: u64 = 2_000;

    fn estimates(file_len: usize, loss: f64) -> Vec<PushEstimate> {
        PushProfile::all()
            .iter()
            .map(|profile| estimate_push(profile, file_len, PATH_LEN, RESPONSE_MS, loss))
            .collect()
    }

    #[test]
    fn level_1_is_the_engine_before_levels() {
        let level_1 = PushProfile::for_level(1).unwrap();

        assert_eq!(max_write_chunk_len(PATH_LEN), level_1.chunk_len(PATH_LEN));
        assert_eq!(5, level_1.attempts);
        let delays: Vec<_> = (1..=5).map(|attempt| level_1.retry_delay_ms(attempt)).collect();
        assert_eq!(
            vec![Some(500), Some(1_000), Some(2_000), Some(4_000), None],
            delays
        );
        for fragments in [1, 10, 11, 30, 31, 50, 51, 137] {
            assert_eq!(inter_fragment_delay_ms(fragments), level_1.spacing_ms(fragments));
        }
        assert_eq!(700, level_1.response_timeout_ms(700));
        assert_eq!(DONE_TIMEOUT_MS, level_1.tuning.min_done_timeout_ms);
    }

    #[test]
    fn only_levels_1_to_5_exist() {
        assert_eq!(None, PushProfile::for_level(0));
        assert_eq!(None, PushProfile::for_level(6));
        for (index, profile) in PushProfile::all().iter().enumerate() {
            assert_eq!(index + 1, usize::from(profile.level));
            assert_eq!(Some(*profile), PushProfile::for_level(profile.level));
        }
    }

    #[test]
    fn each_level_is_at_least_as_patient_as_the_one_below() {
        for pair in PushProfile::all().windows(2) {
            let (low, high) = (&pair[0], &pair[1]);
            assert!(high.chunk_len(PATH_LEN) < low.chunk_len(PATH_LEN));
            assert!(high.attempts > low.attempts);
            assert!(high.tuning.min_fragment_spacing_ms > low.tuning.min_fragment_spacing_ms);
            assert!(high.tuning.min_done_timeout_ms > low.tuning.min_done_timeout_ms);
            assert!(high.tuning.min_response_timeout_ms >= low.tuning.min_response_timeout_ms);
        }
    }

    /// The device throws a write session away after 180 s without a request
    /// (`docs/motion-file-transfer.md` §3.5), and no attempt may outlast that.
    #[test]
    fn a_command_nobody_hears_gives_up_before_the_device_drops_the_session() {
        for profile in PushProfile::all() {
            let fragments = profile.chunk_fragments(PATH_LEN);
            let send = fragments as u64 * (profile.spacing_ms(fragments) + 7);
            let backoff: u64 = (1..profile.attempts).filter_map(|n| profile.retry_delay_ms(n)).sum();
            let silence = u64::from(profile.attempts)
                * (send + profile.tuning.min_done_timeout_ms + profile.response_timeout_ms(RESPONSE_MS))
                // A unicast may wait in vain for a few TX Statuses.
                + 3 * crate::service::TX_STATUS_WAIT_MS
                + backoff;
            assert!(silence < 180_000, "level {}: {silence} ms", profile.level);
        }
    }

    #[test]
    fn a_whole_chunk_is_nackable_at_once_from_level_4() {
        for profile in PushProfile::all() {
            let one_nack = profile.chunk_fragments(PATH_LEN) <= MAX_NACK_INDICES;
            assert_eq!(profile.level >= 4, one_nack, "level {}", profile.level);
        }
    }

    #[test]
    fn a_clean_link_always_succeeds_and_costs_more_at_every_level() {
        for file_len in [1, 4_000, 65_536, 2 * 1024 * 1024] {
            let all = estimates(file_len, 0.0);
            for pair in all.windows(2) {
                assert!((pair[0].success - 1.0).abs() < 1e-9);
                assert!(pair[0].resends.abs() < 1e-9);
                assert!(pair[0].duration_ms <= pair[1].duration_ms, "{file_len}: {all:?}");
            }
        }
    }

    #[test]
    fn a_higher_level_is_never_less_likely_to_succeed() {
        for loss in [0.05, 0.1, 0.2, 0.3, 0.4] {
            let all = estimates(65_536, loss);
            for pair in all.windows(2) {
                assert!(pair[0].success <= pair[1].success + 1e-9, "{loss}: {all:?}");
            }
        }
    }

    #[test]
    fn a_dead_link_never_succeeds() {
        for estimate in estimates(4_000, 1.0) {
            assert!(estimate.success < 1e-9);
        }
    }

    #[test]
    fn attempt_outcomes_cover_every_case() {
        // The failure half is what the success half leaves, so a hole in the walk would show as a
        // probability above 1 or a success at certain loss.
        for profile in PushProfile::all() {
            for loss in [0.01, 0.2, 0.5, 0.9] {
                let once = attempt(&profile, 600, 40, 2_000.0, loss);
                assert!((0.0..=1.0).contains(&once.success));
                assert!(once.failure_ms > 0.0);
            }
        }
    }

    #[test]
    fn a_full_fragment_takes_five_and_a_half_milliseconds_of_uart() {
        assert!((uart_ms(MAX_PAYLOAD_SIZE) - 5.55).abs() < 0.05);
    }

    #[test]
    fn binomial_rows_sum_to_one() {
        let row = binomial(137, 0.3);
        assert!((row.iter().sum::<f64>() - 1.0).abs() < 1e-9);
        assert!((binomial(2, 0.5)[1] - 0.5).abs() < 1e-12);
    }

    #[test]
    #[ignore = "prints the estimate table"]
    fn print_table() {
        for file_len in [4_000, 65_536, 262_144, 1_048_576] {
            for loss in [0.0, 0.05, 0.1, 0.15, 0.2, 0.25, 0.3, 0.35, 0.4] {
                let row: Vec<String> = estimates(file_len, loss)
                    .iter()
                    .map(|e| {
                        format!(
                            "{:>7.1}s {:>5.1}% r{:<5.1}",
                            e.duration_ms as f64 / 1_000.0,
                            e.success * 100.0,
                            e.resends
                        )
                    })
                    .collect();
                println!("{file_len:>8} {loss:.2} | {}", row.join(" | "));
            }
        }
    }
}
