import { describe, expect, it } from "vitest";
import {
  completedAtText,
  formatByteSize,
  formatDateTime,
  formatIsoDateTime,
  intToPaddedId,
  timeSpanToShortString,
} from "./format";

describe("timeSpanToShortString", () => {
  it.each([
    [0, "00:00"],
    [1_000, "00:01"],
    [65_000, "01:05"],
    [599_000, "09:59"],
    [600_000, "10:00"],
    [7_505_000, "125:05"], // D2 is a minimum width, not a truncation — minutes grow past 2 digits
  ])("formats %dms as %s", (ms, expected) => {
    expect(timeSpanToShortString(ms)).toBe(expected);
  });

  it.each([
    [Number.NaN, "00:00"],
    [-1, "00:00"],
    [Number.POSITIVE_INFINITY, "00:00"],
  ])("falls back to 00:00 for invalid input %s", (ms, expected) => {
    expect(timeSpanToShortString(ms)).toBe(expected);
  });
});

describe("intToPaddedId", () => {
  it.each([
    [0, "00"],
    [1, "01"],
    [9, "09"],
    [10, "10"],
    [125, "125"],
  ])("pads %d as %s", (value, expected) => {
    expect(intToPaddedId(value)).toBe(expected);
  });

  it("keeps the sign outside the padding for negative values, matching .NET D2", () => {
    expect(intToPaddedId(-5)).toBe("-05");
  });

  it.each([
    [Number.NaN, "00"],
    [1.5, "00"],
    [Number.POSITIVE_INFINITY, "00"],
  ])("falls back to 00 for non-integer input %s", (value, expected) => {
    expect(intToPaddedId(value)).toBe(expected);
  });
});

describe("completedAtText", () => {
  it("is the local time as 24-hour HH:mm in either UI language", () => {
    const at = new Date(2026, 10, 30, 14, 5, 59);
    expect(completedAtText(at, "ko")).toBe("14:05");
    expect(completedAtText(at.getTime(), "en")).toBe("14:05");
    expect(completedAtText(new Date(2026, 10, 30, 9, 7), "ko")).toBe("09:07");
  });
});

describe("formatDateTime", () => {
  it("is 24-hour in Korean — 10:15, never 오전/오후 — and in English", () => {
    const morning = new Date(2026, 10, 30, 10, 15);
    expect(formatDateTime(morning, "ko")).toBe("2026. 11. 30. 10:15");
    expect(formatDateTime(morning, "en")).toBe("11/30/2026, 10:15");
    const evening = new Date(2026, 10, 30, 22, 5);
    expect(formatDateTime(evening.getTime(), "ko")).toBe("2026. 11. 30. 22:05");
    expect(formatDateTime(evening, "ko")).not.toMatch(/오전|오후/);
    expect(formatDateTime(evening, "en")).not.toMatch(/AM|PM/);
  });

  it("writes midnight as 00, not 24", () => {
    expect(formatDateTime(new Date(2026, 0, 2, 0, 5), "ko")).toBe("2026. 1. 2. 00:05");
  });

  it("shows the instant in the given zone, and the viewer's when the zone is empty or unknown", () => {
    const at = Date.UTC(2026, 1, 25, 1, 49);
    expect(formatDateTime(at, "ko", "Asia/Seoul")).toBe("2026. 2. 25. 10:49");
    expect(formatDateTime(at, "en", "America/New_York")).toBe("2/24/2026, 20:49");
    const viewer = formatDateTime(at, "ko");
    expect(formatDateTime(at, "ko", null)).toBe(viewer);
    expect(formatDateTime(at, "ko", "")).toBe(viewer);
    expect(formatDateTime(at, "ko", "Mars/Olympus_Mons")).toBe(viewer);
  });
});

describe("formatIsoDateTime", () => {
  it("formats an RFC 3339 timestamp like formatDateTime, never the raw ISO text", () => {
    const iso = "2026-11-20T14:12:00+09:00";
    expect(formatIsoDateTime(iso, "ko")).toBe(formatDateTime(Date.parse(iso), "ko"));
    expect(formatIsoDateTime(iso, "ko")).not.toMatch(/T|-/);
    expect(formatIsoDateTime("2026-11-20T05:12:00Z", "en")).toBe(formatDateTime(Date.parse("2026-11-20T05:12:00Z"), "en"));
  });

  it("shows a timestamp that does not parse as it came", () => {
    expect(formatIsoDateTime("not a date", "ko")).toBe("not a date");
  });
});

describe("formatByteSize", () => {
  it("steps B → KB → MB at 1024 with one decimal", () => {
    expect(formatByteSize(0)).toBe("0 B");
    expect(formatByteSize(1023)).toBe("1023 B");
    expect(formatByteSize(1024)).toBe("1.0 KB");
    expect(formatByteSize(18432)).toBe("18.0 KB");
    expect(formatByteSize(65536)).toBe("64.0 KB");
    expect(formatByteSize(1024 * 1024)).toBe("1.0 MB");
    expect(formatByteSize(2.15 * 1024 * 1024)).toBe("2.1 MB");
  });

  it("shows a size that is not a non-negative number as given", () => {
    expect(formatByteSize(-1)).toBe("-1");
    expect(formatByteSize(Number.NaN)).toBe("NaN");
  });
});
