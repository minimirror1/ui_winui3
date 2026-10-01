//! Port of `SerialTrafficTapTests` (2) and `ComRawTrafficTapTests` (2), plus the ring-buffer and
//! pending-drain behaviour the C# tests left uncovered — those are exactly the parts the serial
//! monitor's 10,000-row budget and 75ms emit batching depend on.

use acc_core::traffic::{
    to_hex_display, TrafficDirection, TrafficTap, DEFAULT_CAPACITY, PENDING_CAPACITY,
};

/// `SerialTrafficTapTests.RecordBytes_UpdatesTxRxAndTotalCounts`.
#[test]
fn record_bytes_updates_tx_rx_and_total_counts() {
    let tap = TrafficTap::new(DEFAULT_CAPACITY);

    tap.record_bytes(TrafficDirection::Tx, &[0x00, 0x01]);
    tap.record_bytes(TrafficDirection::Rx, &[0x02]);
    tap.record(TrafficDirection::Tx, "manual");

    let counts = tap.counts();

    assert_eq!(counts.tx, 2);
    assert_eq!(counts.rx, 1);
    assert_eq!(counts.total(), 3);
}

/// `SerialTrafficTapTests.ClearCounts_DoesNotClearRecordedEntries`.
#[test]
fn clear_counts_does_not_clear_recorded_entries() {
    let tap = TrafficTap::new(DEFAULT_CAPACITY);
    tap.record_bytes(TrafficDirection::Tx, &[0x00, 0x01]);
    tap.record_bytes(TrafficDirection::Rx, &[0x02]);

    tap.clear_counts();

    let counts = tap.counts();
    assert_eq!(counts.tx, 0);
    assert_eq!(counts.rx, 0);
    assert_eq!(counts.total(), 0);
    assert_eq!(tap.snapshot().len(), 2);
}

/// `ComRawTrafficTapTests.RecordBytes_DoesNothingWhileCaptureIsDisabled`.
#[test]
fn record_bytes_does_nothing_while_capture_is_disabled() {
    let tap = TrafficTap::with_capture(DEFAULT_CAPACITY, false);

    tap.record_bytes(TrafficDirection::Tx, &[0x7E, 0x00, 0x10]);
    tap.record_bytes(TrafficDirection::Rx, &[0x7E, 0x90, 0x01]);

    assert!(tap.snapshot().is_empty());
    assert_eq!(tap.counts().total(), 0);
}

/// `ComRawTrafficTapTests.RecordBytes_StoresTimestampedHexLinesWhenCaptureIsEnabled`.
#[test]
fn record_bytes_stores_hex_lines_when_capture_is_enabled() {
    let tap = TrafficTap::with_capture(DEFAULT_CAPACITY, false);
    tap.set_capture_enabled(true);

    tap.record_bytes(TrafficDirection::Tx, &[0x7E, 0x00, 0x10]);
    tap.record_bytes(TrafficDirection::Rx, &[0x7E, 0x90, 0x01]);

    let entries = tap.snapshot();

    assert_eq!(entries.len(), 2);
    assert_eq!(entries[0].direction, TrafficDirection::Tx);
    assert_eq!(entries[0].line, "7E 00 10");
    assert_eq!(entries[1].direction, TrafficDirection::Rx);
    assert_eq!(entries[1].line, "7E 90 01");
    assert!(entries[0].timestamp_ms > 0);
}

#[test]
fn hex_display_is_space_separated_upper_case() {
    assert_eq!(to_hex_display(&[0x00, 0x0f, 0xab]), "00 0F AB");
    assert_eq!(to_hex_display(&[]), "");
}

#[test]
fn empty_byte_frames_are_dropped() {
    let tap = TrafficTap::new(DEFAULT_CAPACITY);

    assert!(tap.record_bytes(TrafficDirection::Tx, &[]).is_none());
    assert!(tap.snapshot().is_empty());
}

#[test]
fn ring_buffer_drops_oldest_beyond_capacity() {
    let tap = TrafficTap::new(3);

    for index in 0..5 {
        tap.record_at(
            TrafficDirection::Rx,
            &format!("line {index}"),
            1_000 + index,
        );
    }

    let entries = tap.snapshot();
    assert_eq!(entries.len(), 3);
    assert_eq!(entries[0].line, "line 2");
    assert_eq!(entries[2].line, "line 4");
    // Trimming is not a reset: the counters and ids keep running.
    assert_eq!(tap.counts().rx, 5);
    assert_eq!(entries[2].seq, 5);
}

#[test]
fn zero_capacity_falls_back_to_the_default() {
    assert_eq!(TrafficTap::new(0).capacity(), DEFAULT_CAPACITY);
}

#[test]
fn seq_starts_at_one_and_is_monotonic() {
    let tap = TrafficTap::new(DEFAULT_CAPACITY);

    let first = tap
        .record_at(TrafficDirection::Tx, "a", 1)
        .expect("recorded");
    let second = tap
        .record_at(TrafficDirection::Rx, "b", 2)
        .expect("recorded");

    assert_eq!(first.seq, 1);
    assert_eq!(second.seq, 2);
}

#[test]
fn drain_pending_returns_each_entry_once_up_to_the_limit() {
    let tap = TrafficTap::new(DEFAULT_CAPACITY);
    for index in 0..5 {
        tap.record_at(TrafficDirection::Tx, &format!("line {index}"), index);
    }

    let first = tap.drain_pending(2);
    let second = tap.drain_pending(500);

    assert_eq!(first.len(), 2);
    assert_eq!(first[0].line, "line 0");
    assert_eq!(second.len(), 3);
    assert_eq!(second[0].line, "line 2");
    assert!(tap.drain_pending(500).is_empty());
    // Draining is for emitting, not consuming: the ring buffer still has all five.
    assert_eq!(tap.snapshot().len(), 5);
}

#[test]
fn pending_drops_oldest_when_nobody_drains() {
    let tap = TrafficTap::new(DEFAULT_CAPACITY);
    for index in 0..(PENDING_CAPACITY + 10) {
        tap.record_at(TrafficDirection::Rx, &format!("line {index}"), index as i64);
    }

    let drained = tap.drain_pending(PENDING_CAPACITY * 2);

    assert_eq!(drained.len(), PENDING_CAPACITY);
    assert_eq!(drained[0].line, "line 10");
}

#[test]
fn clear_drops_entries_and_pending_but_keeps_counts() {
    let tap = TrafficTap::new(DEFAULT_CAPACITY);
    tap.record_at(TrafficDirection::Tx, "a", 1);
    tap.record_at(TrafficDirection::Rx, "b", 2);

    tap.clear();

    assert!(tap.snapshot().is_empty());
    assert!(tap.drain_pending(500).is_empty());
    assert_eq!(tap.counts().total(), 2);
}
