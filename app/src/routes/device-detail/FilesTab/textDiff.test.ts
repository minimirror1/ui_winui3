import { describe, expect, it } from "vitest";
import { DEVICE_FILE_MAX_BYTES, deviceByteLength, diffText, type DiffRow } from "./textDiff";

const OPEN = "10:00,22:00,1";
const DEVICE = [OPEN, OPEN, OPEN, OPEN, OPEN, "10:00,24:00,1", "10:00,22:00,0"].join("\r\n") + "\r\n";

const kinds = (rows: DiffRow[]) => rows.map((row) => row.kind);
const changedText = (segments: { text: string; changed: boolean }[]) =>
  segments.filter((segment) => segment.changed).map((segment) => segment.text);

describe("diffText", () => {
  it("never reports a CRLF / LF difference", () => {
    const diff = diffText(DEVICE, DEVICE.replace(/\r\n/g, "\n"));
    expect(diff.identical).toBe(true);
    expect(diff.changeRows).toEqual([]);
    expect(diff.finalNewline).toBeNull();
    expect(kinds(diff.rows).every((kind) => kind === "same")).toBe(true);
  });

  it("pairs edited lines side by side and marks only the changed words", () => {
    const toSend = [OPEN, "10:00,22:00,0", OPEN, OPEN, "10:00,23:00,1", "11:00,20:00,1", "10:00,22:00,0"].join("\n") + "\n";
    const diff = diffText(DEVICE, toSend);

    expect(kinds(diff.rows)).toEqual(["same", "modified", "same", "same", "modified", "modified", "same"]);
    expect(diff).toMatchObject({ modified: 3, added: 0, removed: 0, whitespaceOnly: 0, identical: false });
    expect(diff.changeRows).toEqual([1, 4, 5]);

    const saturday = diff.rows[5];
    if (saturday.kind !== "modified") throw new Error("expected a modified row");
    expect(saturday).toMatchObject({ left: 5, right: 5, whitespaceOnly: false });
    expect(changedText(saturday.leftSegments)).toEqual(["10", "24"]);
    expect(changedText(saturday.rightSegments)).toEqual(["11", "20"]);
    expect(saturday.leftSegments.map((segment) => segment.text).join("")).toBe("10:00,24:00,1");
  });

  it("shows a removed and an added line on their own rows, with line numbers per side", () => {
    const before = ["# boot log", "debug=1", "motor init ok", "tick 1", "tick 2"].join("\n");
    const after = ["# boot log", "motor init ok", "tick 1", "sync ok", "tick 2"].join("\n");
    const diff = diffText(before, after);

    expect(diff.rows).toEqual([
      { kind: "same", left: 0, right: 0, text: "# boot log" },
      { kind: "removed", left: 1, text: "debug=1" },
      { kind: "same", left: 2, right: 1, text: "motor init ok" },
      { kind: "same", left: 3, right: 2, text: "tick 1" },
      { kind: "added", right: 3, text: "sync ok" },
      { kind: "same", left: 4, right: 4, text: "tick 2" },
    ]);
    expect(diff).toMatchObject({ modified: 0, added: 1, removed: 1 });
  });

  it("pairs a line with its whitespace-only edit, not with an unrelated insertion next to it", () => {
    const diff = diffText("tick 1\nmode=auto\ntick 2", "tick 1\nsync ok\nmode=auto  \ntick 2");

    expect(kinds(diff.rows)).toEqual(["same", "added", "modified", "same"]);
    const row = diff.rows[2];
    if (row.kind !== "modified") throw new Error("expected a modified row");
    expect(row.whitespaceOnly).toBe(true);
    expect(changedText(row.rightSegments)).toEqual(["  "]);
    expect(diff.whitespaceOnly).toBe(1);
  });

  it("does not pair unlike lines: they stay a removal and an addition", () => {
    const diff = diffText("a\nabcdef\nz", "a\nXYZ123\nz");
    expect(kinds(diff.rows)).toEqual(["same", "removed", "added", "same"]);
  });

  it("reports a final line break and a BOM that differ", () => {
    expect(diffText("a\nb", "a\nb\n")).toMatchObject({ finalNewline: "added", identical: false, changeRows: [] });
    expect(diffText("a\nb\r\n", "a\nb")).toMatchObject({ finalNewline: "removed" });
    expect(diffText("﻿a", "a")).toMatchObject({ bom: "removed", identical: false, changeRows: [] });
    expect(diffText("a", "﻿a")).toMatchObject({ bom: "added" });
  });

  it("handles empty sides", () => {
    expect(diffText("", "")).toMatchObject({ identical: true, rows: [] });
    expect(kinds(diffText("", "x\ny").rows)).toEqual(["added", "added"]);
    expect(kinds(diffText("x", "").rows)).toEqual(["removed"]);
  });

  it("stays quick for a huge PC file (shown as replaced rather than diffed line by line)", () => {
    const huge = Array.from({ length: 5000 }, (_, index) => `line ${index}`).join("\n");
    const other = Array.from({ length: 5000 }, (_, index) => `row ${index}`).join("\n");
    const started = performance.now();
    const diff = diffText(huge, other);
    expect(performance.now() - started).toBeLessThan(2000);
    expect(diff).toMatchObject({ removed: 5000, added: 5000, modified: 0 });
  });
});

describe("deviceByteLength", () => {
  it("counts UTF-8 bytes with CRLF line breaks, as the device stores them", () => {
    expect(deviceByteLength("a\nb")).toBe(4);
    expect(deviceByteLength("a\r\nb")).toBe(4);
    expect(deviceByteLength("가")).toBe(3);
    expect(deviceByteLength("x".repeat(DEVICE_FILE_MAX_BYTES))).toBe(2047);
    expect(deviceByteLength(`${"x".repeat(DEVICE_FILE_MAX_BYTES - 1)}\n`)).toBe(2048);
  });
});
