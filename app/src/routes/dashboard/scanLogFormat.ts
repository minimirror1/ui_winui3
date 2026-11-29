import type { ScanLogEntry } from "@/stores/deviceStore";

/** The subset of `useTranslation()`'s `t` this needs — matches the shape other dialogs destructure. */
type Translate = (key: string, options?: Record<string, unknown>) => string;

function timestamp(at: number): string {
  const date = new Date(at);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

/** `scan()`'s `started` line packs the range as `"{startId}-{endId}"` — see `deviceStore.ts`. */
function parseStartedRange(message: string): { startId: number; endId: number } {
  const [startId, endId] = message.split("-").map(Number);
  return { startId, endId };
}

/** One rendered line of the scan dialog's log: `HH:mm:ss` followed by the phase-keyed sentence. */
export function formatScanLogLine(entry: ScanLogEntry, t: Translate): string {
  return `${timestamp(entry.at)} ${formatScanLogSentence(entry, t)}`;
}

/** `로그 복사` (`docs/scan-saved-devices-plan.md` §10 F2) — every rendered line, joined with `\n`. */
export function formatScanLogText(entries: ScanLogEntry[], t: Translate): string {
  return entries.map((entry) => formatScanLogLine(entry, t)).join("\n");
}

function formatScanLogSentence(entry: ScanLogEntry, t: Translate): string {
  switch (entry.phase) {
    case "started":
      return t("ScanDialog_Log_Started", parseStartedRange(entry.message));
    case "probing":
      return t("ScanDialog_Log_Probing", { id: entry.id });
    case "found":
      return t("ScanDialog_Log_Found", {
        id: entry.id,
        name: entry.message,
        elapsedMs: entry.elapsedMs,
      });
    case "timeout":
      return t("ScanDialog_Log_Timeout", { id: entry.id, elapsedMs: entry.elapsedMs });
    case "error":
      return t("ScanDialog_Log_Error", { id: entry.id, message: entry.message });
    case "completed":
      return t("ScanDialog_Log_Completed", { found: entry.message, elapsedMs: entry.elapsedMs });
    case "cancelled":
      return t("ScanDialog_Log_Cancelled", { found: entry.message, elapsedMs: entry.elapsedMs });
    case "failed":
      return t("ScanDialog_Log_Failed", { message: entry.message });
    case "retryFound":
      return t("ScanDialog_Log_RetryFound", { id: entry.id, attempt: Number(entry.message) });
    case "retryMissed":
      return t("ScanDialog_Log_RetryMissed", { id: entry.id, attempt: Number(entry.message) });
  }
}
