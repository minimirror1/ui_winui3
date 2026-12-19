/**
 * Line/field helpers for the motor settings file (`Setting/MT_ST.TXT`): one motor per line,
 * ten comma-separated fields — 보드타입, 아이디, 회전방향, 각도, 초기위치(ADC), 모드, min,
 * ref_position, max, 초기화순서 (e.g. `DXL2,4.7,CW,9000,715,3,2283,2053,1928,1`).
 *
 * Lines are addressed by index, counting `\r\n`, `\r` and `\n` each as one break — the same lines
 * the `<textarea>` shows after it LF-normalizes the value — so content that still carries the
 * device's CRLF is edited in place without touching its line endings.
 */

export const MT_ST_FIELD_COUNT = 10;
/** 회전방향 and 각도 — unused by a DXL2 board. */
export const DXL2_UNUSED_FIELDS: ReadonlySet<number> = new Set([2, 3]);
export const ANGLE_FIELD = 3;
const BOARD_FIELD = 0;
const MODE_FIELD = 5;

/** `Setting/MT_ST.TXT`, case-insensitive, either separator. */
export function isMtStPath(path: string | null | undefined): boolean {
  return (path ?? "").replace(/\\/g, "/").replace(/^\/+/, "").toUpperCase() === "SETTING/MT_ST.TXT";
}

/** Each line's text and the break that ends it (`""` for the last line). */
export function splitLines(content: string): { text: string; end: string }[] {
  const lines: { text: string; end: string }[] = [];
  const breaks = /\r\n|\r|\n/g;
  let start = 0;
  for (let match = breaks.exec(content); match; match = breaks.exec(content)) {
    lines.push({ text: content.slice(start, match.index), end: match[0] });
    start = match.index + match[0].length;
  }
  lines.push({ text: content.slice(start), end: "" });
  return lines;
}

export function lineCount(content: string): number {
  return splitLines(content).length;
}

export function lineText(content: string, index: number): string {
  return splitLines(content)[index]?.text ?? "";
}

/** The 0-based line an offset into the LF-normalized textarea value falls on. */
export function lineIndexAt(lfText: string, offset: number): number {
  let count = 0;
  for (let i = 0; i < Math.min(offset, lfText.length); i++) {
    if (lfText[i] === "\n") count++;
  }
  return count;
}

export function toLf(content: string): string {
  return content.replace(/\r\n?/g, "\n");
}

/** Length of the shared prefix — where an undo/redo/load changed the text. */
export function commonPrefixLength(a: string, b: string): number {
  const max = Math.min(a.length, b.length);
  let i = 0;
  while (i < max && a[i] === b[i]) i++;
  return i;
}

/** The fields of a line, untrimmed. An empty (or blank) line has none. */
export function splitFields(line: string): string[] {
  return line.trim() === "" ? [] : line.split(",");
}

/**
 * Replaces field `field` of line `line`, leaving every other line, every line break and every
 * other field byte-for-byte as it was. Commas and line breaks are stripped from `value` so the
 * columns cannot shift. A field the line does not have is not created.
 */
export function replaceField(content: string, line: number, field: number, value: string): string {
  const lines = splitLines(content);
  const target = lines[line];
  if (!target) return content;
  const fields = splitFields(target.text);
  if (field < 0 || field >= fields.length) return content;
  fields[field] = value.replace(/[,\r\n]/g, "");
  target.text = fields.join(",");
  return lines.map((entry) => entry.text + entry.end).join("");
}

function isDxl2(fields: readonly string[]): boolean {
  return (fields[BOARD_FIELD] ?? "").trim().toUpperCase() === "DXL2";
}

/** Whether the board type makes this field meaningless (DXL2: 회전방향, 각도). */
export function isFieldUnused(fields: readonly string[], field: number): boolean {
  return isDxl2(fields) && DXL2_UNUSED_FIELDS.has(field);
}

/** DXL2 in mode 3 maps three ROBOTIS position values — the only combination with a note. */
export function isDxl2Mode3(fields: readonly string[]): boolean {
  return isDxl2(fields) && (fields[MODE_FIELD] ?? "").trim() === "3";
}

/** `9000` → `90.00°`; `null` when the field is not a number. */
export function angleHint(value: string): string | null {
  const trimmed = value.trim();
  if (!/^[-+]?\d+(\.\d+)?$/.test(trimmed)) return null;
  return `${(Number(trimmed) / 100).toFixed(2)}°`;
}
