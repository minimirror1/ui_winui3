/** `FormatMinutes`/`ParseTime` — the `"HH:mm"` round trip an `<input type="time">` needs. */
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
 * A device row's stored time in the viewer's language — 12 or 24 hours, hour padded to two digits —
 * so it reads like the server row's `<input type="time">` beside it (`오전 09:00`, `09:00 AM`)
 * rather than the input's raw `"HH:mm"` value.
 */
export function deviceTimeText(minutes: number, language: string): string {
  const [hours, mins] = minutesToTimeInputValue(minutes).split(":").map(Number);
  return new Intl.DateTimeFormat(language, { hour: "2-digit", minute: "2-digit", timeZone: "UTC" }).format(
    new Date(Date.UTC(1970, 0, 1, hours, mins)),
  );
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
