import type { BackendTrafficEntryDto } from "@/ipc/BackendTrafficEntryDto";

/**
 * Port of `Core/Models/BackendTrafficEntry.cs`'s display projections
 * (`ServerTrafficEntryViewModel`) and `ServerMonitorViewModel.FormatTrafficEntries`.
 *
 * The C# view model formatted `Time`/`StatusCode`/`Duration` once, at construction, and kept the
 * formatted strings. Here the Rust tap sends raw numbers (`timestampMs`/`durationMs`, like
 * `SerialTrafficEntryDto`) and these functions format them on the way to the screen — which they
 * have to anyway, since the timestamp has to render in the viewer's own local time zone.
 */

const pad = (value: number, width = 2): string => String(value).padStart(width, "0");

/** `ServerTrafficEntryViewModel.Time` — `HH:mm:ss.fff` in local time. */
export function timestampText(timestampMs: number): string {
  const at = new Date(timestampMs);
  return `${pad(at.getHours())}:${pad(at.getMinutes())}:${pad(at.getSeconds())}.${pad(at.getMilliseconds(), 3)}`;
}

/** `ServerMonitorViewModel.LastSuccess` / `LastFailure` — `yyyy-MM-dd HH:mm:ss` in local time, or `"-"`. */
export function dateTimeText(timestampMs: number | null): string {
  if (timestampMs === null) {
    return "-";
  }
  const at = new Date(timestampMs);
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())} ${pad(at.getHours())}:${pad(
    at.getMinutes(),
  )}:${pad(at.getSeconds())}`;
}

/** `ServerTrafficEntryViewModel.StatusCode` — the code, or `"-"` for a request/error row. */
export function statusCodeText(statusCode: number | null): string {
  return statusCode === null ? "-" : String(statusCode);
}

/** `ServerTrafficEntryViewModel.Duration` — `"{ms:0} ms"`, or `"-"` for a request row. */
export function durationText(durationMs: number | null): string {
  return durationMs === null ? "-" : `${Math.round(durationMs)} ms`;
}

/**
 * The i18n key for a traffic row's 단계 (phase) cell — reuses the count-card labels
 * (`ServerMonitor_Count_Request`/`_Response`/`_Error`, already Korean) so the per-row value isn't
 * left as the raw English wire string. The TSV export (`formatTrafficEntries`) keeps the raw
 * `entry.phase` verbatim; that format is pinned to the legacy clipboard-copy parity test.
 */
export function phaseLabelKey(phase: BackendTrafficEntryDto["phase"]): string {
  return `ServerMonitor_Count_${phase}`;
}

/** `ServerMonitorViewModel.NormalizeCell`. */
function normalizeCell(value: string): string {
  return value.replace(/\r/g, "\\r").replace(/\n/g, "\\n");
}

/**
 * `ServerMonitorViewModel.FormatTrafficEntries` — the TSV clipboard/export format. Exact parity is
 * load-bearing (`ServerMonitorViewModelTests.FormatTrafficEntries_ProducesTabSeparatedCopyText`):
 * header row only when non-empty, `NormalizeCell` on the message, no trailing newline.
 */
export function formatTrafficEntries(entries: BackendTrafficEntryDto[]): string {
  if (entries.length === 0) {
    return "";
  }

  const header = "Time\tPhase\tMethod\tPath\tStatus\tDuration\tMessage";
  const rows = entries.map((entry) =>
    [
      timestampText(entry.timestampMs),
      entry.phase,
      entry.method,
      entry.path,
      statusCodeText(entry.statusCode),
      durationText(entry.durationMs),
      normalizeCell(entry.message),
    ].join("\t"),
  );

  return [header, ...rows].join("\n");
}
