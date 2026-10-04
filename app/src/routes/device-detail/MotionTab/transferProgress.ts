/**
 * Ratio, speed and ETA for the Motion tab's transfer panel.
 *
 * Every number here is derived from the **real byte counts** `motion://transfer-progress`
 * carries (`commands/motion_files.rs`), never from elapsed time alone: a transfer that stalls
 * stops moving the bar instead of creeping towards 100% on a timer. These are pure so the edge
 * cases — an unknown total, a zero-length file, a first sample with nothing to measure yet —
 * are testable without a device.
 */

/** One progress observation: bytes moved so far, and when that count arrived. */
export interface TransferSample {
  bytes: number;
  atMs: number;
}

/** Rendered in place of a number that cannot honestly be given yet. */
export const UNKNOWN_VALUE_TEXT = "—";

/**
 * 0–100 for `<Progress value>`.
 *
 * `0` while the total is unknown — which is a pull before its end-of-file chunk, since
 * `CMD_READ_FILE_CHUNK (0x24)` never states a file length. The tab passes the size
 * `device_list_motion_files` reported for that row as the total instead, so this only sees
 * `null` when there is genuinely no total to divide by.
 */
export function transferPercent(transferredBytes: number, totalBytes: number | null): number {
  if (totalBytes === null || totalBytes <= 0) {
    return 0;
  }
  return Math.min(100, Math.max(0, (transferredBytes / totalBytes) * 100));
}

/**
 * Bytes per second, averaged across the whole transfer: bytes moved since `start`, over the
 * time since `start`.
 *
 * An average rather than an instantaneous per-chunk rate on purpose. Chunks arrive one
 * round-trip at a time, and a single retransmission (`docs/link-recovery.md` §4 waits up to
 * 4000 ms) would swing a per-chunk rate by an order of magnitude and leave the number on screen
 * unreadable.
 *
 * `null` when there is nothing to measure yet: no elapsed time, or no bytes moved.
 */
export function transferBytesPerSecond(
  start: TransferSample,
  latest: TransferSample,
): number | null {
  const elapsedMs = latest.atMs - start.atMs;
  const movedBytes = latest.bytes - start.bytes;
  if (elapsedMs <= 0 || movedBytes <= 0) {
    return null;
  }
  return (movedBytes / elapsedMs) * 1000;
}

/**
 * Seconds left: bytes still to move, at the measured rate.
 *
 * `null` when the total is not known yet or the rate is not measurable — the panel shows a dash
 * rather than an invented estimate. Returns `0` once the transfer has moved everything.
 */
export function transferEtaSeconds(
  transferredBytes: number,
  totalBytes: number | null,
  bytesPerSecond: number | null,
): number | null {
  if (totalBytes === null || bytesPerSecond === null || bytesPerSecond <= 0) {
    return null;
  }
  return Math.max(0, totalBytes - transferredBytes) / bytesPerSecond;
}

/** `"912 B/s"`, `"1.4 KB/s"`, `"2.1 MB/s"`. A rate that cannot be measured renders as a dash. */
export function formatBytesPerSecond(bytesPerSecond: number | null): string {
  if (bytesPerSecond === null) {
    return UNKNOWN_VALUE_TEXT;
  }
  if (bytesPerSecond >= 1024 * 1024) {
    return `${(bytesPerSecond / (1024 * 1024)).toFixed(1)} MB/s`;
  }
  if (bytesPerSecond >= 1024) {
    return `${(bytesPerSecond / 1024).toFixed(1)} KB/s`;
  }
  return `${Math.round(bytesPerSecond)} B/s`;
}

/** `"0:07"`, `"1:23"`, `"12:05"`. An ETA that cannot be estimated renders as a dash. */
export function formatEta(seconds: number | null): string {
  if (seconds === null) {
    return UNKNOWN_VALUE_TEXT;
  }
  const whole = Math.ceil(seconds);
  const minutes = Math.floor(whole / 60);
  return `${minutes}:${String(whole % 60).padStart(2, "0")}`;
}
