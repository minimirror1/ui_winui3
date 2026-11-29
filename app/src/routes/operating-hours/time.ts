/**
 * `FormatMinutes`/`ParseTime` — the 24-hour `"HH:mm"` round trip `TimeInput24` takes and gives, and the text the
 * device rows show beside it.
 */
export function minutesToTimeInputValue(minutes: number): string {
  const clamped = ((minutes % 1440) + 1440) % 1440;
  const hours = Math.floor(clamped / 60);
  const mins = clamped % 60;
  return `${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}`;
}

export function timeInputValueToMinutes(value: string): number {
  const [hoursText, minutesText] = value.split(":");
  const hours = Number.parseInt(hoursText ?? "", 10);
  const minutes = Number.parseInt(minutesText ?? "", 10);
  if (Number.isNaN(hours) || Number.isNaN(minutes)) {
    return 0;
  }
  return hours * 60 + minutes;
}

/** `"HH:mm:ss"` in the viewer's local time — the device pane's "last read" stamp. */
export function clockTimeText(timestampMs: number): string {
  const at = new Date(timestampMs);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${pad(at.getHours())}:${pad(at.getMinutes())}:${pad(at.getSeconds())}`;
}

/**
 * The schedule's `modifiedAt` (an ISO timestamp) as a short date and time in the store's own time
 * zone (`2026. 2. 25. 오전 10:49`). A zone the runtime does not know falls back to the viewer's
 * zone; a timestamp that does not parse is shown as it came.
 */
export function modifiedAtText(iso: string, language: string, timeZone: string | null): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) {
    return iso;
  }
  const options: Intl.DateTimeFormatOptions = { dateStyle: "medium", timeStyle: "short" };
  try {
    return new Intl.DateTimeFormat(language, { ...options, timeZone: timeZone || undefined }).format(at);
  } catch {
    return new Intl.DateTimeFormat(language, options).format(at);
  }
}
