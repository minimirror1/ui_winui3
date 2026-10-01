//! Port of `Infrastructure/SerialTrafficTap.cs` + `Infrastructure/ComRawTrafficTap.cs` and the
//! `SerialTrafficEntry` / `SerialTrafficCounts` models they hand out.
//!
//! The two C# taps are one type here. They only ever differed in three details, all of which
//! collapse into fields: the COM-raw tap is gated by `IsCaptureEnabled` (default off), it keeps
//! no TX/RX counters, and it has no `RecordTx(string)` text entry point. A single
//! [`TrafficTap`] with a capture flag covers both, so the serial-monitor host wires up two
//! instances instead of two types.
//!
//! The `EntryRecorded` event becomes [`TrafficTap::drain_pending`]: the host polls it on a timer
//! and emits one batched Tauri event per tick. That is where `SerialMonitorViewModel`'s 75ms /
//! 500-entry flush moves to — IPC serialisation is far more expensive than a WinUI binding
//! update, so the batching has to happen *before* the event leaves Rust
//! (`docs/architecture.md` §3.3).
//!
//! Deviations from the C# behaviour:
//!
//! - Entries carry a monotonic [`TrafficEntry::seq`]. C# relied on record identity to find an
//!   entry again (`TrimIfNeeded`, `SelectedPacket`); a web frontend gets plain JSON, so it needs
//!   a stable key of its own.
//! - Empty byte payloads are dropped by `record_bytes`. `ComRawTrafficTap` already did this;
//!   `SerialTrafficTap` would have logged a blank line and bumped a counter. No caller records an
//!   empty frame, so this only unifies the two.

use std::collections::VecDeque;
use std::sync::Mutex;

use chrono::Utc;

/// `SerialTrafficTap`/`ComRawTrafficTap` default capacity (`:20` in both files).
pub const DEFAULT_CAPACITY: usize = 10_000;

/// How many un-emitted entries [`TrafficTap::drain_pending`] holds before dropping the oldest —
/// `SerialMonitorViewModel.TapOnEntryRecorded`'s 2,000-entry cap, moved to the producer side.
pub const PENDING_CAPACITY: usize = 2_000;

/// Upper bound on one [`TrafficTap::drain_pending`] call — `FlushPendingToUi`'s 500.
pub const FLUSH_BATCH_LIMIT: usize = 500;

/// `SerialTrafficDirection`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TrafficDirection {
    Tx,
    Rx,
}

/// `SerialTrafficEntry`. The display projections (`Prefix`, `TimestampText`, `DirectionArrow`,
/// `DisplayLine`) live in the frontend's `lib/serialTraffic.ts` instead — they are formatting, and
/// the timestamp has to be rendered in the viewer's locale anyway.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TrafficEntry {
    /// Monotonic per-tap id, starting at 1.
    pub seq: u64,
    /// Unix milliseconds, UTC. `DateTimeOffset.Now` kept an offset; the frontend converts back to
    /// local time for display.
    pub timestamp_ms: i64,
    pub direction: TrafficDirection,
    pub line: String,
}

/// `SerialTrafficCounts`.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct TrafficCounts {
    pub tx: u64,
    pub rx: u64,
}

impl TrafficCounts {
    /// `SerialTrafficCounts.TotalCount`.
    pub const fn total(&self) -> u64 {
        self.tx + self.rx
    }
}

#[derive(Debug)]
struct TapInner {
    buffer: VecDeque<TrafficEntry>,
    pending: VecDeque<TrafficEntry>,
    counts: TrafficCounts,
    next_seq: u64,
    capture_enabled: bool,
}

/// Bounded ring buffer of traffic lines plus TX/RX counters, shared across threads.
///
/// C# guarded a `Queue` with a `lock` and raised `EntryRecorded` outside it; the equivalent here
/// is one `Mutex` and a pending queue the host drains, so a slow consumer can never block the
/// serial I/O path.
#[derive(Debug)]
pub struct TrafficTap {
    capacity: usize,
    inner: Mutex<TapInner>,
}

impl TrafficTap {
    /// An always-capturing tap — `SerialTrafficTap`, which has no capture gate.
    pub fn new(capacity: usize) -> Self {
        Self::with_capture(capacity, true)
    }

    /// A tap that drops everything until [`Self::set_capture_enabled`] turns it on —
    /// `ComRawTrafficTap`, whose `IsCaptureEnabled` defaults to `false`.
    pub fn with_capture(capacity: usize, capture_enabled: bool) -> Self {
        // `capacity <= 0 ? 10_000 : capacity` in both C# constructors.
        let capacity = if capacity == 0 {
            DEFAULT_CAPACITY
        } else {
            capacity
        };

        Self {
            capacity,
            inner: Mutex::new(TapInner {
                buffer: VecDeque::with_capacity(capacity.min(1024)),
                pending: VecDeque::new(),
                counts: TrafficCounts::default(),
                next_seq: 1,
                capture_enabled,
            }),
        }
    }

    /// `Capacity`.
    pub const fn capacity(&self) -> usize {
        self.capacity
    }

    /// `IsCaptureEnabled`.
    pub fn is_capture_enabled(&self) -> bool {
        self.lock().capture_enabled
    }

    pub fn set_capture_enabled(&self, enabled: bool) {
        self.lock().capture_enabled = enabled;
    }

    /// `RecordTx(string)` / `RecordRx(string)`, with the clock injected so tests can pin
    /// timestamps. Returns the stored entry, or `None` when capture is off.
    pub fn record_at(
        &self,
        direction: TrafficDirection,
        line: &str,
        timestamp_ms: i64,
    ) -> Option<TrafficEntry> {
        let mut inner = self.lock();
        if !inner.capture_enabled {
            return None;
        }

        let entry = TrafficEntry {
            seq: inner.next_seq,
            timestamp_ms,
            direction,
            line: line.to_owned(),
        };
        inner.next_seq += 1;

        match direction {
            TrafficDirection::Tx => inner.counts.tx += 1,
            TrafficDirection::Rx => inner.counts.rx += 1,
        }

        inner.buffer.push_back(entry.clone());
        while inner.buffer.len() > self.capacity {
            inner.buffer.pop_front();
        }

        inner.pending.push_back(entry.clone());
        while inner.pending.len() > PENDING_CAPACITY {
            inner.pending.pop_front();
        }

        Some(entry)
    }

    /// `RecordTx` / `RecordRx` against the wall clock.
    pub fn record(&self, direction: TrafficDirection, line: &str) -> Option<TrafficEntry> {
        self.record_at(direction, line, Utc::now().timestamp_millis())
    }

    /// `RecordTxBytes` / `RecordRxBytes` — the frame as space-separated upper-case hex.
    pub fn record_bytes(&self, direction: TrafficDirection, data: &[u8]) -> Option<TrafficEntry> {
        if data.is_empty() {
            return None;
        }
        self.record(direction, &to_hex_display(data))
    }

    /// `GetSnapshot`, oldest first.
    pub fn snapshot(&self) -> Vec<TrafficEntry> {
        self.lock().buffer.iter().cloned().collect()
    }

    /// `GetCounts`.
    pub fn counts(&self) -> TrafficCounts {
        self.lock().counts
    }

    /// Up to `limit` entries recorded since the last drain, oldest first. The host's emit timer
    /// owns this; nothing else should call it, or batches go missing.
    pub fn drain_pending(&self, limit: usize) -> Vec<TrafficEntry> {
        let mut inner = self.lock();
        let take = limit.min(inner.pending.len());
        inner.pending.drain(..take).collect()
    }

    /// `Clear` — drops stored entries and anything not yet emitted, but keeps the counters, as
    /// `SerialMonitorViewModel.Clear` did by calling `_tap.Clear()` without `ClearCounts()`.
    pub fn clear(&self) {
        let mut inner = self.lock();
        inner.buffer.clear();
        inner.pending.clear();
    }

    /// `ClearCounts` — zeroes TX/RX without touching stored entries.
    pub fn clear_counts(&self) {
        self.lock().counts = TrafficCounts::default();
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, TapInner> {
        self.inner.lock().expect("traffic tap mutex poisoned")
    }
}

impl Default for TrafficTap {
    fn default() -> Self {
        Self::new(DEFAULT_CAPACITY)
    }
}

/// `ToHexDisplay` — `"7E 00 10"`.
pub fn to_hex_display(data: &[u8]) -> String {
    let mut out = String::with_capacity(data.len().saturating_mul(3));
    for (index, byte) in data.iter().enumerate() {
        if index > 0 {
            out.push(' ');
        }
        out.push_str(&format!("{byte:02X}"));
    }
    out
}
