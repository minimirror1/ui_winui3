import { describe, expect, it } from "vitest";
import { analyzeMtSc, isMtScPath, setMtScFlag, setMtScTime, summarizeMtSc, type MtScAnalysis } from "./mtSc";

const OPEN = "10:00,22:00,1";
const week = (...lines: string[]) => lines.join("\n");
const SEVEN = week(OPEN, OPEN, OPEN, OPEN, OPEN, OPEN, OPEN);
/** Monday's line in an otherwise clean week. */
const monday = (line: string) => analyzeMtSc(week(line, OPEN, OPEN, OPEN, OPEN, OPEN, OPEN));
const keys = (analysis: MtScAnalysis, index = 0) => analysis.rows[index]?.messages.map((m) => `${m.severity}:${m.key}`);

describe("isMtScPath", () => {
  it("matches Setting/MT_SC.TXT case- and separator-insensitively only", () => {
    expect(isMtScPath("Setting/MT_SC.TXT")).toBe(true);
    expect(isMtScPath("setting\\mt_sc.txt")).toBe(true);
    expect(isMtScPath("/SETTING/MT_SC.TXT")).toBe(true);
    expect(isMtScPath("Setting/MT_ST.TXT")).toBe(false);
    expect(isMtScPath("Other/MT_SC.TXT")).toBe(false);
    expect(isMtScPath(null)).toBe(false);
  });
});

describe("analyzeMtSc", () => {
  it("reads a clean week as seven open days with nothing to report", () => {
    const analysis = analyzeMtSc(SEVEN);
    expect(analysis.rows).toHaveLength(7);
    expect(analysis.rows.map((row) => row.day)).toEqual(["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"]);
    expect(analysis.rows.every((row) => row.kind === "open" && row.open === "10:00" && row.close === "22:00")).toBe(true);
    expect(analysis).toMatchObject({ errorCount: 0, warningCount: 0, isEmpty: false, isNotSchedule: false, fileMessages: [] });
  });

  it("ignores one trailing newline (LF, CRLF or CR)", () => {
    for (const eol of ["\n", "\r\n", "\r"]) {
      const analysis = analyzeMtSc([OPEN, OPEN, OPEN, OPEN, OPEN, OPEN, OPEN].join(eol) + eol);
      expect(analysis.errorCount).toBe(0);
      expect(analysis.warningCount).toBe(0);
      expect(analysis.rows[7]?.kind).toBe("none");
    }
  });

  it("reads mixed line endings line by line", () => {
    const analysis = analyzeMtSc(`${OPEN}\r\n${OPEN}\n${OPEN}\r${OPEN}\r\n${OPEN}\n${OPEN}\n00:00,00:00,0`);
    expect(analysis.errorCount).toBe(0);
    expect(analysis.rows[6]?.kind).toBe("closed");
  });

  it("reads flag 0 as closed and keeps its times, silently", () => {
    const kept = monday("10:00,22:00,0");
    expect(kept.rows[0]).toMatchObject({ kind: "closed", open: "10:00", close: "22:00", messages: [] });
    const zero = monday("00:00,00:00,0");
    expect(zero.rows[0]).toMatchObject({ kind: "closed", open: "00:00", close: "00:00", messages: [] });
    // Closed days are not held to open < close.
    expect(monday("22:00,10:00,0").rows[0]?.kind).toBe("closed");
    expect(zero.errorCount + zero.warningCount + kept.errorCount + kept.warningCount).toBe(0);
  });

  it("marks an empty file as seven missing days with one file-level error", () => {
    for (const empty of ["", "\n", "  \r\n"]) {
      const analysis = analyzeMtSc(empty);
      expect(analysis.isEmpty).toBe(true);
      expect(analysis.rows.slice(0, 7).every((row) => row.kind === "missing")).toBe(true);
      expect(analysis.fileMessages.map((m) => m.key)).toEqual(["DeviceDetail_MtSc_Empty"]);
      expect(analysis.errorCount).toBe(7);
    }
  });

  it("lists the days a short file is missing", () => {
    const analysis = analyzeMtSc(week(OPEN, OPEN, OPEN, OPEN, OPEN) + "\n");
    expect(analysis.rows.map((row) => row.kind)).toEqual(["open", "open", "open", "open", "open", "missing", "missing"]);
    expect(analysis.fileMessages).toEqual([
      { key: "DeviceDetail_MtSc_Line_Missing", severity: "error", params: { line: 6 }, day: "SAT" },
      { key: "DeviceDetail_MtSc_Line_Missing", severity: "error", params: { line: 7 }, day: "SUN" },
    ]);
    expect(analysis.errorCount).toBe(2);
  });

  it("flags a blank line inside lines 1–7", () => {
    const analysis = analyzeMtSc(week(OPEN, "", OPEN, OPEN, OPEN, OPEN, OPEN));
    expect(analysis.rows[1]?.kind).toBe("error");
    expect(keys(analysis, 1)).toEqual(["error:DeviceDetail_MtSc_Line_Blank"]);
    expect(analysis.errorCount).toBe(1);
  });

  it("labels non-blank lines 8+ as unused, with one file-level warning", () => {
    const analysis = analyzeMtSc(`${SEVEN}\n${OPEN}\n\nnote\n`);
    expect(analysis.rows.slice(7).map((row) => row.kind)).toEqual(["unused", "none", "unused", "none"]);
    expect(analysis.rows[7]?.day).toBeNull();
    expect(analysis.fileMessages).toEqual([
      { key: "DeviceDetail_MtSc_ExtraLines", severity: "warning", params: { count: 2 } },
    ]);
    expect(analysis).toMatchObject({ errorCount: 0, warningCount: 1 });
  });

  it("refuses fewer than 3 fields and warns about more", () => {
    const short = monday("10:00,22:00");
    expect(short.rows[0]).toMatchObject({ kind: "error", editable: false });
    expect(short.rows[0]?.messages).toEqual([
      { key: "DeviceDetail_MtSc_Line_FieldCount", severity: "error", params: { count: 2 } },
    ]);
    const long = monday("10:00,22:00,1,x");
    expect(long.rows[0]).toMatchObject({ kind: "open", open: "10:00", close: "22:00", editable: true });
    expect(long.rows[0]?.messages).toEqual([
      { key: "DeviceDetail_MtSc_Line_FieldCount", severity: "warning", params: { count: 4 } },
    ]);
    expect(long).toMatchObject({ errorCount: 0, warningCount: 1 });
  });

  it.each(["25:00", "1000", "10:0x", "12:60", "", "10:000"])("rejects %j as a time", (bad) => {
    const analysis = monday(`${bad},22:00,1`);
    expect(analysis.rows[0]?.kind).toBe("error");
    expect(analysis.rows[0]?.messages).toContainEqual({
      key: "DeviceDetail_MtSc_Line_BadTime",
      severity: "error",
      field: "open",
      params: { value: bad },
    });
  });

  it("refuses 24:00 for open and for close", () => {
    expect(monday("10:00,24:00,1").rows[0]?.messages).toEqual([
      { key: "DeviceDetail_MtSc_Line_EndOfDay", severity: "error", field: "close" },
    ]);
    expect(monday("24:00,22:00,0").rows[0]?.messages).toEqual([
      { key: "DeviceDetail_MtSc_Line_EndOfDay", severity: "error", field: "open" },
    ]);
  });

  it.each(["", "2", "yes", " "])("refuses flag %j", (flag) => {
    const analysis = monday(`10:00,22:00,${flag}`);
    expect(analysis.rows[0]?.kind).toBe("error");
    expect(analysis.rows[0]?.messages.map((m) => m.key)).toContain("DeviceDetail_MtSc_Line_BadFlag");
  });

  it("refuses equal times on an open day, with the 00:00 ambiguity spelled out", () => {
    expect(keys(monday("10:00,10:00,1"))).toEqual(["error:DeviceDetail_MtSc_Line_EqualTimes"]);
    expect(keys(monday("00:00,00:00,1"))).toEqual([
      "error:DeviceDetail_MtSc_Line_EqualTimes",
      "error:DeviceDetail_MtSc_Line_ZeroOpen",
    ]);
    expect(monday("00:00,00:00,1").errorCount).toBe(1);
  });

  it("refuses overnight hours on an open day", () => {
    expect(keys(monday("22:00,02:00,1"))).toEqual(["error:DeviceDetail_MtSc_Line_Overnight"]);
    expect(monday("00:00,23:59,1").rows[0]?.kind).toBe("open");
  });

  it("reads one-digit hours and minutes as HH:MM, with a warning", () => {
    const analysis = monday("9:00,22:0,1");
    expect(analysis.rows[0]).toMatchObject({ kind: "open", open: "09:00", close: "22:00" });
    expect(analysis.rows[0]?.messages).toEqual([
      { key: "DeviceDetail_MtSc_Line_PadTime", severity: "warning", field: "open", params: { value: "9:00", fixed: "09:00" } },
      { key: "DeviceDetail_MtSc_Line_PadTime", severity: "warning", field: "close", params: { value: "22:0", fixed: "22:00" } },
    ]);
    expect(analysis).toMatchObject({ errorCount: 0, warningCount: 2 });
  });

  it("trims spaces around commas for reading, with a warning", () => {
    const analysis = monday("10:00 , 22:00 , 1");
    expect(analysis.rows[0]).toMatchObject({ kind: "open", open: "10:00", close: "22:00", flag: "1" });
    expect(keys(analysis)).toEqual(["warning:DeviceDetail_MtSc_Line_Whitespace"]);
  });

  it("reads past a leading BOM, with a file-level warning", () => {
    const analysis = analyzeMtSc(`\uFEFF${SEVEN}`);
    expect(analysis.rows[0]).toMatchObject({ kind: "open", messages: [] });
    expect(analysis.fileMessages).toEqual([{ key: "DeviceDetail_MtSc_Bom", severity: "warning" }]);
    expect(analysis).toMatchObject({ errorCount: 0, warningCount: 1 });
  });

  it.each([
    ["prose", "This is not a schedule.\nJust notes."],
    ["key=value", "Mon=0900"],
    ["words with commas", "hello, world, again"],
  ])("falls back to raw text for %s", (_name, text) => {
    const analysis = analyzeMtSc(text);
    expect(analysis.isNotSchedule).toBe(true);
    expect(analysis.fileMessages).toEqual([{ key: "DeviceDetail_MtSc_NotSchedule", severity: "info" }]);
    expect(analysis).toMatchObject({ errorCount: 0, warningCount: 0 });
    expect(analysis.rows.every((row) => row.kind === "none")).toBe(true);
    expect(summarizeMtSc(analysis)).toEqual([]);
  });

  it("still reads a file with one schedule-like line among prose", () => {
    const analysis = analyzeMtSc("notes\n1000,2200,1");
    expect(analysis.isNotSchedule).toBe(false);
    expect(analysis.rows[0]?.kind).toBe("error");
    expect(analysis.rows[1]?.messages.map((m) => m.key)).toEqual([
      "DeviceDetail_MtSc_Line_BadTime",
      "DeviceDetail_MtSc_Line_BadTime",
    ]);
  });
});

describe("summarizeMtSc", () => {
  it("groups consecutive days in the same state", () => {
    const analysis = analyzeMtSc(week(OPEN, OPEN, OPEN, OPEN, OPEN, "10:00,24:00,1", "10:00,22:00,0"));
    expect(summarizeMtSc(analysis)).toEqual([
      { kind: "open", from: "MON", to: "FRI", open: "10:00", close: "22:00" },
      { kind: "error", from: "SAT", to: "SAT" },
      { kind: "closed", from: "SUN", to: "SUN" },
    ]);
  });

  it("splits runs on a different range and keeps missing days apart from errors", () => {
    const analysis = analyzeMtSc(week(OPEN, "09:00,18:00,1", "09:00,18:00,1", "x,1,1", OPEN));
    expect(summarizeMtSc(analysis)).toEqual([
      { kind: "open", from: "MON", to: "MON", open: "10:00", close: "22:00" },
      { kind: "open", from: "TUE", to: "WED", open: "09:00", close: "18:00" },
      { kind: "error", from: "THU", to: "THU" },
      { kind: "open", from: "FRI", to: "FRI", open: "10:00", close: "22:00" },
      { kind: "missing", from: "SAT", to: "SUN" },
    ]);
  });

  it("reads an empty file as all days missing", () => {
    expect(summarizeMtSc(analyzeMtSc(""))).toEqual([{ kind: "missing", from: "MON", to: "SUN" }]);
  });
});

describe("setMtScTime / setMtScFlag", () => {
  const CRLF = "10:00,22:00,1\r\n11:00,20:00,1\r\n00:00,00:00,0\r\n";

  it("rewrites one time on one line and keeps CRLF and every other byte", () => {
    expect(setMtScTime(CRLF, 1, "open", "09:30")).toBe("10:00,22:00,1\r\n09:30,20:00,1\r\n00:00,00:00,0\r\n");
    expect(setMtScTime(CRLF, 1, "close", "21:00")).toBe("10:00,22:00,1\r\n11:00,21:00,1\r\n00:00,00:00,0\r\n");
  });

  it("keeps LF, CR and mixed endings", () => {
    expect(setMtScTime("a,b,1\nc,d,1", 0, "open", "08:00")).toBe("08:00,b,1\nc,d,1");
    expect(setMtScTime("a,b,1\rc,d,1\r\n", 1, "close", "08:00")).toBe("a,b,1\rc,08:00,1\r\n");
  });

  it("flips the flag and leaves the times alone, both ways (round trip)", () => {
    const closed = setMtScFlag(CRLF, 0, true);
    expect(closed).toBe("10:00,22:00,0\r\n11:00,20:00,1\r\n00:00,00:00,0\r\n");
    expect(analyzeMtSc(closed).rows[0]).toMatchObject({ kind: "closed", open: "10:00", close: "22:00" });
    expect(setMtScFlag(closed, 0, false)).toBe(CRLF);
  });

  it("keeps spaces around the field, extra fields and a BOM", () => {
    expect(setMtScTime("\uFEFF10:00 , 22:00 , 1,x\n", 0, "open", "07:00")).toBe("\uFEFF07:00 , 22:00 , 1,x\n");
    expect(setMtScFlag("\uFEFF10:00 , 22:00 , 1,x\n", 0, true)).toBe("\uFEFF10:00 , 22:00 , 0,x\n");
  });

  it("does not create fields or lines that are not there", () => {
    expect(setMtScFlag("10:00,22:00", 0, true)).toBe("10:00,22:00");
    expect(setMtScTime("10:00,22:00,1", 3, "open", "09:00")).toBe("10:00,22:00,1");
    expect(setMtScTime("10:00,22:00,1\n\n", 1, "open", "09:00")).toBe("10:00,22:00,1\n\n");
  });

  it("strips commas and line breaks from the value so columns cannot shift", () => {
    expect(setMtScTime("10:00,22:00,1", 0, "open", "0,9:\n00")).toBe("09:00,22:00,1");
  });
});
