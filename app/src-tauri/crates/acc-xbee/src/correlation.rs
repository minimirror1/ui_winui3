//! Matching a device's response to the request that is waiting for it, and the two timeouts
//! that bound the wait.
//!
//! Port of the correlation half of `Infrastructure/SerialService.cs`
//! (`SendBinaryQueryWithSourceAsync` and `HandleBinaryReceived`). The
//! `ConcurrentDictionary<string, TaskCompletionSource<...>>` becomes a set of
//! [`ResponseKey`]s — the futures themselves belong to whoever is awaiting — and the two
//! `CancellationTokenSource`s become [`session_timeout_ms`] and [`SlidingDeadline`].

use std::collections::HashSet;

use acc_link::fragment::{DONE_TIMEOUT_MS, SESSION_TIMEOUT_MS};
use acc_link::session::Millis;
use acc_protocol::deserializer::{parse_unsupported_response, try_parse_response_header};
use acc_protocol::{parse_unicast_device_id, BinaryCommand, ResponseHeader, BROADCAST_ID};

/// Send-side session timeout for `PING`, which answers far faster than a file transfer.
pub const SHORT_SESSION_TIMEOUT_MS: u64 = 2_000;

/// How long a query or save waits for a DONE after its last fragment went out.
///
/// A receiver that got any of the message NACKs the holes once it has been quiet for
/// `FRAGMENT_TIMEOUT_MS` (500 ms, checked every 500 ms, so within about 1 s) and repeats that for up
/// to `MAX_NACK_ROUNDS`, and every retransmission restarts this wait. 3 s therefore leaves room
/// for a lost NACK or two, while a target that heard nothing no longer holds the port for the whole
/// session timeout.
pub const QUERY_DONE_TIMEOUT_MS: u64 = 3_000;

/// How long the fragment send may take, by command.
///
/// `PING` gets [`SHORT_SESSION_TIMEOUT_MS`]; everything else gets the full fragment session
/// timeout. (C# also declares a `LongTimeoutCommands` set, but `GetSessionTimeoutMs` never
/// reads it, so those commands get the same 30 s as any other command.)
#[must_use]
pub fn session_timeout_ms(cmd: u8) -> u64 {
    if cmd == BinaryCommand::Ping.as_u8() {
        SHORT_SESSION_TIMEOUT_MS
    } else {
        SESSION_TIMEOUT_MS
    }
}

/// How long the sender waits for a DONE after its last fragment went out, by command.
///
/// The six motion file opcodes (`0x24`-`0x29`) and the four fire-and-forget commands
/// (`MOTION_CTRL`, `POWER_CTRL`, `ERROR_CLEAR`, `MOVE`) get the firmware's own two-interval
/// give-up, [`DONE_TIMEOUT_MS`]; every query and save gets [`QUERY_DONE_TIMEOUT_MS`]
/// (`docs/link-recovery.md` §3). A single-fragment request lost on the air has no RX
/// session on the device, so no NACK and no DONE ever come back. No caller reads the result of a
/// fire-and-forget command (a later ping or poll shows the real state), and waiting 30 s for a
/// silent device would hold up every Stop behind it in 전체 정지.
///
/// `PING` keeps [`SESSION_TIMEOUT_MS`]: its 2 s [`session_timeout_ms`] budget already ends the
/// wait first.
#[must_use]
pub fn done_timeout_ms(cmd: u8) -> u64 {
    let fire_and_forget = matches!(
        BinaryCommand::from_u8(cmd),
        Some(
            BinaryCommand::MotionCtrl
                | BinaryCommand::PowerCtrl
                | BinaryCommand::ErrorClear
                | BinaryCommand::Move
        )
    );
    if fire_and_forget || is_motion_file_command(cmd) {
        DONE_TIMEOUT_MS
    } else if cmd == BinaryCommand::Ping.as_u8() {
        SESSION_TIMEOUT_MS
    } else {
        QUERY_DONE_TIMEOUT_MS
    }
}

/// The six chunked motion-file-transfer opcodes, `0x24`-`0x29`.
fn is_motion_file_command(cmd: u8) -> bool {
    matches!(
        BinaryCommand::from_u8(cmd),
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

/// Whether a request is sent to the device's own radio when its address is known, rather than
/// broadcast: the four motion file writes, `0x26`-`0x29`.
///
/// They are the only requests long enough for their fragments' pacing to matter, and each is safe to
/// send again (`docs/motion-file-transfer.md` §8), which the broadcast after an unanswered unicast
/// relies on. Everything else is a few fragments and stays a broadcast.
#[must_use]
pub fn prefers_unicast(cmd: u8) -> bool {
    matches!(
        BinaryCommand::from_u8(cmd),
        Some(
            BinaryCommand::WriteFileBegin
                | BinaryCommand::WriteFileChunk
                | BinaryCommand::WriteFileCommit
                | BinaryCommand::WriteFileResume
        )
    )
}

/// The commands a `CMD_ERROR` (`0xFF`) frame may complete — see
/// [`ResponseCorrelator::take_cmd_error`]. Every command but `PING`.
///
/// A `PING` reports nothing but a PONG: [`SerialService::ping_device`](crate::SerialService) reads
/// a refusal and silence alike as "no device". Folding it would only let a late refusal of some
/// earlier request end a PING whose PONG is on the way, and show a live device as offline.
fn folds_cmd_error(cmd: u8) -> bool {
    cmd != BinaryCommand::Ping.as_u8()
}

/// `GetCmdFromPacket` — the command byte of a request packet, or
/// [`BinaryCommand::Error`] for a packet too short to have one.
#[must_use]
pub fn command_from_packet(packet: &[u8]) -> u8 {
    if packet.len() < 3 {
        BinaryCommand::Error.as_u8()
    } else {
        packet[2]
    }
}

/// Identifies the one outstanding request a response can belong to.
///
/// C# formats this as the string `"{deviceId}:{cmd}"`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct ResponseKey {
    /// Device id: the target of the request, and the `SrcId` of its response.
    pub device_id: u8,
    /// Raw command byte, with `PONG` folded to `PING`.
    pub cmd: u8,
}

impl ResponseKey {
    /// The key a request registers before sending.
    #[must_use]
    pub const fn for_request(device_id: u8, cmd: u8) -> Self {
        Self { device_id, cmd }
    }

    /// The key a received response looks up.
    ///
    /// `PONG` is folded back to `PING` because the device answers `PING` with a different
    /// command byte than it was asked with.
    #[must_use]
    pub fn for_response(header: &ResponseHeader) -> Self {
        let cmd = if header.cmd == BinaryCommand::Pong.as_u8() {
            BinaryCommand::Ping.as_u8()
        } else {
            header.cmd
        };

        Self {
            device_id: header.src_id,
            cmd,
        }
    }
}

/// The set of `(device, command)` pairs currently awaiting a response.
#[derive(Debug, Clone, Default)]
pub struct ResponseCorrelator {
    pending: HashSet<ResponseKey>,
    /// Commands sent without waiting that the device has not been seen to answer, oldest first,
    /// each with when it was sent.
    unawaited: Vec<(ResponseKey, Millis)>,
}

impl ResponseCorrelator {
    /// An empty correlator.
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// Start awaiting a response. `false` when a request for the same key was already
    /// outstanding: C# overwrites the dictionary entry, abandoning the earlier waiter, and the
    /// [`DeviceCommandGate`](crate::gate::DeviceCommandGate) is what normally prevents it.
    pub fn register(&mut self, key: ResponseKey) -> bool {
        self.pending.insert(key)
    }

    /// Stop awaiting a response — the `TryRemove` calls on send failure and on timeout.
    pub fn cancel(&mut self, key: ResponseKey) -> bool {
        self.pending.remove(&key)
    }

    /// Whether `key` is still awaited.
    #[must_use]
    pub fn is_pending(&self, key: ResponseKey) -> bool {
        self.pending.contains(&key)
    }

    /// Number of outstanding requests.
    #[must_use]
    pub fn pending_count(&self) -> usize {
        self.pending.len()
    }

    /// A command went out at `now` with nobody waiting. The firmware answers it all the same, and
    /// a `CMD_ERROR` does not say which command it refuses, so until that answer is seen the
    /// device's next `CMD_ERROR` is taken to be it rather than a waiting request's.
    pub fn expect_unawaited(&mut self, key: ResponseKey, now: Millis) {
        self.unawaited.push((key, now));
    }

    /// Stop expecting answers to commands sent before `sent_before`: they are not coming.
    pub fn forget_unawaited(&mut self, sent_before: Millis) {
        self.unawaited
            .retain(|&(_, sent_at)| sent_at >= sent_before);
    }

    /// Takes `data` as the answer to a command nobody waits for, if it can be one: its own reply,
    /// its `CMD_UNSUPPORTED`, or else a `CMD_ERROR` from that device. A device answers in the
    /// order it was asked, so a `CMD_ERROR` goes to the oldest.
    pub fn settle_unawaited(&mut self, data: &[u8]) -> bool {
        let Some(header) = try_parse_response_header(data) else {
            return false;
        };
        let replied_to = match parse_unsupported_response(data) {
            Some(refused_cmd) => ResponseKey::for_request(header.src_id, refused_cmd),
            None => ResponseKey::for_response(&header),
        };
        let found = self.unawaited.iter().position(|&(key, _)| {
            if header.cmd == BinaryCommand::Error.as_u8() {
                key.device_id == header.src_id
            } else {
                key == replied_to
            }
        });
        found.map(|index| self.unawaited.remove(index)).is_some()
    }

    /// `HandleBinaryReceived` — the key this message completes, removing it.
    ///
    /// `None` when the payload is too short to hold a response header, or when nothing was
    /// waiting for it; C# drops both cases silently.
    ///
    /// A `CMD_UNSUPPORTED` (`0xFD`) frame names the opcode it refuses, so it completes the request
    /// for exactly that opcode, whichever command it is.
    pub fn take_match(&mut self, data: &[u8]) -> Option<ResponseKey> {
        let header = try_parse_response_header(data)?;
        if let Some(refused_cmd) = parse_unsupported_response(data) {
            let key = ResponseKey::for_request(header.src_id, refused_cmd);
            if self.pending.remove(&key) {
                return Some(key);
            }
            self.settle_unawaited(data);
            return None;
        }
        let key = ResponseKey::for_response(&header);
        if self.pending.remove(&key) {
            return Some(key);
        }
        // A request sent to `BROADCAST_ID` is answered under the board's own id. Only the direct
        // cable's discovery PING waits for one (`SerialService::discover_device`).
        let any_device = ResponseKey::for_request(BROADCAST_ID, key.cmd);
        if parse_unicast_device_id(i32::from(header.src_id)).is_ok()
            && self.pending.remove(&any_device)
        {
            return Some(any_device);
        }
        if self.settle_unawaited(data) {
            return None;
        }
        self.take_cmd_error(&header)
    }

    /// The waiter a `CMD_ERROR` (`0xFF`) frame answers, removing it.
    ///
    /// The firmware refuses a request with its own `CMD_ERROR` command byte rather than the one
    /// it was asked with — `SendBinaryResponse(ctx, tar_id, (uint8_t)CMD_ERROR, ...)`, which VD's
    /// `DeviceSim::error` reproduces — so the frame carries a key no request ever registered and
    /// would be dropped, and the request would time out and report silence instead of the
    /// device's own reason. The stop-and-wait of `docs/motion-file-transfer.md` §8.1 would
    /// re-send the identical frame five times first.
    ///
    /// Every command in [`folds_cmd_error`] folds it, once [`ResponseCorrelator::settle_unawaited`]
    /// has had the frame. Only the refusing device's waiters are candidates. The
    /// [`DeviceCommandGate`](crate::gate::DeviceCommandGate) holds one request per device at a
    /// time, so there is normally exactly one — when there is more than one the lowest command
    /// byte is taken, so that one waiter and nothing else is ever consumed.
    fn take_cmd_error(&mut self, header: &ResponseHeader) -> Option<ResponseKey> {
        if header.cmd != BinaryCommand::Error.as_u8() {
            return None;
        }

        let key = self
            .pending
            .iter()
            .copied()
            .filter(|pending| pending.device_id == header.src_id && folds_cmd_error(pending.cmd))
            .min_by_key(|pending| pending.cmd)?;
        self.pending.remove(&key);
        Some(key)
    }
}

/// The response timeout that fragment traffic pushes back.
///
/// C# arms a `CancellationTokenSource` for `ResponseTimeoutSeconds` and calls
/// `CancelAfter(timeout)` again on every `OnFragmentActivity`, so a slow but progressing
/// transfer never times out. Here the deadline is recomputed from a caller-supplied clock.
///
/// C# has no upper bound on that re-arming. [`SlidingDeadline::with_hard_cap`] adds one, because
/// fragment traffic from any radio on the PAN counts as activity.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SlidingDeadline {
    timeout_ms: u64,
    deadline_ms: Millis,
    /// No fragment activity moves `deadline_ms` past this.
    hard_deadline_ms: Millis,
}

impl SlidingDeadline {
    /// Arm the deadline at `now + timeout_ms`, with no cap on how far activity can push it.
    #[must_use]
    pub const fn new(now: Millis, timeout_ms: u64) -> Self {
        Self {
            timeout_ms,
            deadline_ms: now.saturating_add(timeout_ms),
            hard_deadline_ms: Millis::MAX,
        }
    }

    /// [`SlidingDeadline::new`] that gives up at `now + cap_ms` however much activity arrives.
    #[must_use]
    pub const fn with_hard_cap(now: Millis, timeout_ms: u64, cap_ms: u64) -> Self {
        let mut deadline = Self::new(now, timeout_ms);
        deadline.hard_deadline_ms = now.saturating_add(cap_ms);
        if deadline.deadline_ms > deadline.hard_deadline_ms {
            deadline.deadline_ms = deadline.hard_deadline_ms;
        }
        deadline
    }

    /// `OnFragmentActivity` — push the deadline out to `now + timeout_ms`, never past the cap.
    pub fn on_fragment_activity(&mut self, now: Millis) {
        self.deadline_ms = now
            .saturating_add(self.timeout_ms)
            .min(self.hard_deadline_ms);
    }

    /// When the wait gives up.
    #[must_use]
    pub const fn deadline_ms(&self) -> Millis {
        self.deadline_ms
    }

    /// The configured timeout.
    #[must_use]
    pub const fn timeout_ms(&self) -> u64 {
        self.timeout_ms
    }

    /// Whether the deadline has passed. The cancellation fires *at* the deadline, so the
    /// comparison is inclusive.
    #[must_use]
    pub const fn is_expired(&self, now: Millis) -> bool {
        now >= self.deadline_ms
    }
}
