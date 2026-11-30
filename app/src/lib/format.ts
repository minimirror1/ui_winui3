import { localeTag } from "@/i18n/languages";

/**
 * Port of the numeric-formatting converters in `UI/Converters/ConnectionConverters.cs`:
 * `TimeSpanToShortStringConverter` and `IntToPaddedIdConverter`.
 */

/**
 * `TimeSpanToShortStringConverter` — `"{totalMinutes:D2}:{seconds:D2}"`. `value` is the duration
 * in milliseconds (the Rust/IPC side has no `TimeSpan`); durations in this app are never
 * negative, so a negative or non-finite input is treated the same as the C# "not a TimeSpan"
 * fallback and renders `"00:00"`.
 */
export function timeSpanToShortString(totalMs: number): string {
  if (!Number.isFinite(totalMs) || totalMs < 0) {
    return "00:00";
  }
  const totalSeconds = Math.floor(totalMs / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

/**
 * `IntToPaddedIdConverter` — `value.ToString("D2")`, else `"00"`. .NET's `D2` pads the digits to a
 * minimum width of 2 and keeps the sign outside the padding (`-5` → `"-05"`).
 */
export function intToPaddedId(value: number): string {
  if (!Number.isInteger(value)) {
    return "00";
  }
  const sign = value < 0 ? "-" : "";
  return `${sign}${String(Math.abs(value)).padStart(2, "0")}`;
}

/**
 * A file size for a listing row: `"912 B"`, `"18.0 KB"`, `"2.1 MB"` — the same 1024 steps and one
 * decimal as the transfer panel's `formatBytesPerSecond`. A size that is not a finite, non-negative
 * number renders as given (the device reported something odd; show it rather than hide it).
 */
export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) {
    return String(bytes);
  }
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  if (bytes >= 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${Math.round(bytes)} B`;
}

/**
 * When something just finished, as `HH:mm` (24-hour) in the viewer's local time with the
 * language's own separators — the stamp on completion messages ("… · 14:05").
 */
export function completedAtText(at: number | Date, language: string): string {
  return new Intl.DateTimeFormat(localeTag(language), { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at);
}

/**
 * A date and time, 24-hour, in the language's own order and separators — the one date-time style
 * across the app (`2026. 11. 30. 10:15`, `11/30/2026, 10:15`), never 오전/오후 or AM/PM. `timeZone`
 * shows it in that zone (a store's), else the viewer's; a zone the runtime does not know falls back
 * to the viewer's.
 */
export function formatDateTime(date: number | Date, language: string, timeZone?: string | null): string {
  const options: Intl.DateTimeFormatOptions = {
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  };
  try {
    return new Intl.DateTimeFormat(localeTag(language), { ...options, timeZone: timeZone || undefined }).format(date);
  } catch {
    return new Intl.DateTimeFormat(localeTag(language), options).format(date);
  }
}

/** An ISO/RFC 3339 timestamp from IPC through `formatDateTime`; one that does not parse is shown as it came. */
export function formatIsoDateTime(iso: string, language: string): string {
  const at = Date.parse(iso);
  return Number.isNaN(at) ? iso : formatDateTime(at, language);
}
