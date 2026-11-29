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
 * When something just finished, as `HH:mm` (24-hour) in the viewer's local time with the
 * language's own separators — the stamp on completion messages ("… · 14:05").
 */
export function completedAtText(at: number | Date, language: string): string {
  return new Intl.DateTimeFormat(language, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at);
}
