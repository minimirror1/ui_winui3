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
