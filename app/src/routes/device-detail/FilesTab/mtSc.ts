/**
 * Reading and line-level editing of the device's stored schedule (`Setting/MT_SC.TXT`): lines 1–7
 * are Monday..Sunday, each `오픈,마감,영업 여부` (`10:00,22:00,1`; flag `1` = open, `0` = closed).
 * The flag is authoritative: a closed day keeps whatever times it carries.
 *
 * Nothing here rewrites the text on its own. `analyzeMtSc` only interprets it; `setMtScTime` and
 * `setMtScFlag` replace one field's value on one line and leave every other byte — line breaks,
 * spaces around commas, a leading BOM, extra fields — as it was.
 */
import { OPS_DAY_ORDER, type OpsDayKey } from "@/routes/operating-hours/dayMeta";
import { splitLines } from "./mtSt";

export const MT_SC_DAYS = 7;
const BOM = "\uFEFF";
const STRICT_TIME = /^\d{2}:\d{2}$/;
const LENIENT_TIME = /^(\d{1,2}):(\d{1,2})$/;

/** `Setting/MT_SC.TXT`, case-insensitive, either separator. */
export function isMtScPath(path: string | null | undefined): boolean {
  return (path ?? "").replace(/\\/g, "/").replace(/^\/+/, "").toUpperCase() === "SETTING/MT_SC.TXT";
}

export type MtScTimeField = "open" | "close";

export interface MtScMessage {
  key: string;
  severity: "error" | "warning" | "info";
  params?: Record<string, string | number>;
  /** Which time the message is about — translated by the view (`오픈` / `마감`). */
  field?: MtScTimeField;
  /** Which day a file-level message is about — translated by the view (`월` …). */
  day?: OpsDayKey;
}

export type MtScRowKind =
  /** Flag 1, valid times, open < close. */
  | "open"
  /** Flag 0, valid times. */
  | "closed"
  | "error"
  /** Lines 1–7 the file does not have. */
  | "missing"
  /** Non-blank lines 8+. */
  | "unused"
  /** Blank lines 8+, and every row of a file that is not a schedule. */
  | "none";

export interface MtScRow {
  /** 0-based line index — the textarea's row. */
  index: number;
  day: OpsDayKey | null;
  kind: MtScRowKind;
  /** `HH:MM` when the field is a valid time (padded), otherwise the trimmed raw text. */
  open: string;
  close: string;
  /** Trimmed third field, `""` when absent. */
  flag: string;
  messages: MtScMessage[];
  /** Whether the line has the three fields the caret strip edits. */
  editable: boolean;
}

export interface MtScAnalysis {
  /** One per textarea line, and at least seven (missing days are rows past the text). */
  rows: MtScRow[];
  fileMessages: MtScMessage[];
  /** Days (lines 1–7) in error or missing. */
  errorCount: number;
  /** Warning messages, per line and file-level. */
  warningCount: number;
  isEmpty: boolean;
  /** Non-empty text in which no line looks like a schedule line: raw editing only, no save confirm. */
  isNotSchedule: boolean;
}

interface ParsedTime {
  value: string;
  valid: boolean;
  messages: MtScMessage[];
}

function parseTime(raw: string, field: MtScTimeField): ParsedTime {
  const text = raw.trim();
  const match = LENIENT_TIME.exec(text);
  if (!match) {
    return { value: text, valid: false, messages: [{ key: "DeviceDetail_MtSc_Line_BadTime", severity: "error", field, params: { value: text } }] };
  }
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours === 24 && minutes === 0) {
    return { value: text, valid: false, messages: [{ key: "DeviceDetail_MtSc_Line_EndOfDay", severity: "error", field }] };
  }
  if (hours > 23 || minutes > 59) {
    return { value: text, valid: false, messages: [{ key: "DeviceDetail_MtSc_Line_BadTime", severity: "error", field, params: { value: text } }] };
  }
  const fixed = `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
  const messages: MtScMessage[] = STRICT_TIME.test(text)
    ? []
    : [{ key: "DeviceDetail_MtSc_Line_PadTime", severity: "warning", field, params: { value: text, fixed } }];
  return { value: fixed, valid: true, messages };
}

/** A line that is meant as a schedule line, well-formed or not — prose and `Mon=0900` are not. */
function looksLikeSchedule(text: string): boolean {
  const fields = text.split(",").map((field) => field.trim());
  const first = fields[0] ?? "";
  return LENIENT_TIME.test(first) || (fields.length >= 3 && /\d/.test(first));
}

function parseDayLine(index: number, text: string): MtScRow {
  const day = OPS_DAY_ORDER[index] ?? null;
  const row: MtScRow = { index, day, kind: "error", open: "", close: "", flag: "", messages: [], editable: false };
  if (text.trim() === "") {
    row.messages.push({ key: "DeviceDetail_MtSc_Line_Blank", severity: "error" });
    return row;
  }
  const fields = text.split(",");
  row.editable = fields.length >= 3;
  if (fields.some((field) => field !== field.trim())) {
    row.messages.push({ key: "DeviceDetail_MtSc_Line_Whitespace", severity: "warning" });
  }
  if (fields.length !== 3) {
    row.messages.push({
      key: "DeviceDetail_MtSc_Line_FieldCount",
      severity: fields.length < 3 ? "error" : "warning",
      params: { count: fields.length },
    });
  }
  const open = parseTime(fields[0] ?? "", "open");
  const close = fields.length >= 2 ? parseTime(fields[1] ?? "", "close") : null;
  row.open = open.value;
  row.close = close?.value ?? "";
  row.flag = (fields[2] ?? "").trim();
  if (fields.length < 3) {
    // Field count already says what is wrong; a time that is there is still read for the strip.
    return row;
  }
  row.messages.push(...open.messages, ...(close?.messages ?? []));
  const flagValid = row.flag === "0" || row.flag === "1";
  if (!flagValid) {
    row.messages.push({ key: "DeviceDetail_MtSc_Line_BadFlag", severity: "error", params: { value: row.flag } });
  }
  if (open.valid && close?.valid && row.flag === "1") {
    if (row.open === row.close) {
      row.messages.push({ key: "DeviceDetail_MtSc_Line_EqualTimes", severity: "error" });
      if (row.open === "00:00") row.messages.push({ key: "DeviceDetail_MtSc_Line_ZeroOpen", severity: "error" });
    } else if (row.close < row.open) {
      row.messages.push({ key: "DeviceDetail_MtSc_Line_Overnight", severity: "error" });
    }
  }
  if (!row.messages.some((message) => message.severity === "error")) {
    row.kind = row.flag === "1" ? "open" : "closed";
  }
  return row;
}

export function analyzeMtSc(content: string): MtScAnalysis {
  const hasBom = content.startsWith(BOM);
  const text = hasBom ? content.slice(BOM.length) : content;
  const physical = splitLines(text).map((line) => line.text);
  // A break after the last line ends it; it does not start another.
  const lines = physical.length > 1 && physical[physical.length - 1] === "" ? physical.slice(0, -1) : physical;
  const fileMessages: MtScMessage[] = [];
  const rowCount = Math.max(MT_SC_DAYS, physical.length);
  const blankRow = (index: number, kind: MtScRowKind): MtScRow => ({
    index,
    day: OPS_DAY_ORDER[index] ?? null,
    kind,
    open: "",
    close: "",
    flag: "",
    messages: [],
    editable: false,
  });

  const isEmpty = text.trim() === "";
  const isNotSchedule = !isEmpty && !lines.some(looksLikeSchedule);
  if (isEmpty || isNotSchedule) {
    fileMessages.push(
      isEmpty
        ? { key: "DeviceDetail_MtSc_Empty", severity: "error" }
        : { key: "DeviceDetail_MtSc_NotSchedule", severity: "info" },
    );
    const kind = isEmpty ? "missing" : "none";
    return {
      rows: Array.from({ length: rowCount }, (_, index) => blankRow(index, index < MT_SC_DAYS ? kind : "none")),
      fileMessages,
      errorCount: isEmpty ? MT_SC_DAYS : 0,
      warningCount: 0,
      isEmpty,
      isNotSchedule,
    };
  }

  if (hasBom) fileMessages.push({ key: "DeviceDetail_MtSc_Bom", severity: "warning" });
  const rows: MtScRow[] = [];
  let extra = 0;
  for (let index = 0; index < rowCount; index++) {
    const line = lines[index];
    if (index < MT_SC_DAYS) {
      if (line === undefined) {
        const row = blankRow(index, "missing");
        rows.push(row);
        fileMessages.push({
          key: "DeviceDetail_MtSc_Line_Missing",
          severity: "error",
          params: { line: index + 1 },
          day: row.day ?? undefined,
        });
      } else {
        rows.push(parseDayLine(index, line));
      }
    } else if (line !== undefined && line.trim() !== "") {
      extra++;
      rows.push(blankRow(index, "unused"));
    } else {
      rows.push(blankRow(index, "none"));
    }
  }
  if (extra > 0) {
    fileMessages.push({ key: "DeviceDetail_MtSc_ExtraLines", severity: "warning", params: { count: extra } });
  }

  const warnings = [...rows.flatMap((row) => row.messages), ...fileMessages].filter((m) => m.severity === "warning");
  return {
    rows,
    fileMessages,
    errorCount: rows.filter((row) => row.kind === "error" || row.kind === "missing").length,
    warningCount: warnings.length,
    isEmpty,
    isNotSchedule,
  };
}

export type MtScSummaryGroup =
  | { kind: "open"; from: OpsDayKey; to: OpsDayKey; open: string; close: string }
  | { kind: "closed" | "error" | "missing"; from: OpsDayKey; to: OpsDayKey };

/** Lines 1–7 folded into runs of consecutive days in the same state (`월~금 10:00 ~ 22:00 영업 · 토 오류 · 일 휴무`). */
export function summarizeMtSc(analysis: MtScAnalysis): MtScSummaryGroup[] {
  if (analysis.isNotSchedule) return [];
  const groups: MtScSummaryGroup[] = [];
  const keyOf = (row: MtScRow) => (row.kind === "open" ? `open:${row.open}-${row.close}` : row.kind);
  let lastKey = "";
  for (const row of analysis.rows.slice(0, MT_SC_DAYS)) {
    const day = row.day;
    if (!day) continue;
    const key = keyOf(row);
    const last = groups[groups.length - 1];
    if (last && key === lastKey) {
      last.to = day;
      continue;
    }
    lastKey = key;
    if (row.kind === "open") {
      groups.push({ kind: "open", from: day, to: day, open: row.open, close: row.close });
    } else {
      groups.push({ kind: row.kind === "closed" || row.kind === "missing" ? row.kind : "error", from: day, to: day });
    }
  }
  return groups;
}

/**
 * Replaces the value of field `field` on line `line`, keeping the spaces around it, the line's other
 * fields, every line break and a leading BOM. A field the line does not have is not created.
 */
function replaceFieldCore(content: string, line: number, field: number, value: string): string {
  const lines = splitLines(content);
  const target = lines[line];
  if (!target) return content;
  const bom = line === 0 && target.text.startsWith(BOM) ? BOM : "";
  const fields = target.text.slice(bom.length).split(",");
  const current = fields[field];
  if (current === undefined || target.text.trim() === "") return content;
  const lead = /^\s*/.exec(current)?.[0] ?? "";
  const trail = current.slice(lead.length).match(/\s*$/)?.[0] ?? "";
  fields[field] = lead + value.replace(/[,\r\n]/g, "") + trail;
  target.text = bom + fields.join(",");
  return lines.map((entry) => entry.text + entry.end).join("");
}

export function setMtScTime(content: string, line: number, which: MtScTimeField, value: string): string {
  return replaceFieldCore(content, line, which === "open" ? 0 : 1, value);
}

/** `closed` writes `0`, open writes `1`; the times stay as they are. */
export function setMtScFlag(content: string, line: number, closed: boolean): string {
  return replaceFieldCore(content, line, 2, closed ? "0" : "1");
}
