import { describe, expect, it } from "vitest";
import { completedAtText, intToPaddedId, timeSpanToShortString } from "./format";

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
