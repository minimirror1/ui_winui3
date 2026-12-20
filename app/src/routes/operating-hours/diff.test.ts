import { describe, expect, it } from "vitest";
import { daySpans, deviceDiffFields, diffSpans, isInvalidDay, opsDayKind } from "./diff";

const open = (openMinutes: number, closeMinutes: number) => ({ openMinutes, closeMinutes, isClosed: false });
const closed = (openMinutes = 540, closeMinutes = 1320) => ({ openMinutes, closeMinutes, isClosed: true });

describe("deviceDiffFields", () => {
  it("is empty for the same hours", () => {
    expect(deviceDiffFields(open(630, 1260), open(630, 1260))).toEqual([]);
  });

  it("names the time that differs, open before close", () => {
    expect(deviceDiffFields(open(630, 1260), open(600, 1260))).toEqual(["open"]);
    expect(deviceDiffFields(open(630, 1320), open(630, 1290))).toEqual(["close"]);
    expect(deviceDiffFields(open(630, 1320), open(600, 1290))).toEqual(["open", "close"]);
  });

  it("is only `closed` when one side is closed, whatever the times", () => {
    expect(deviceDiffFields(closed(), open(660, 1200))).toEqual(["closed"]);
    expect(deviceDiffFields(open(540, 1320), closed(540, 1320))).toEqual(["closed"]);
  });

  it("never differs between two closed days, even with different hidden times", () => {
    expect(deviceDiffFields(closed(540, 1320), closed(0, 0))).toEqual([]);
  });
});

describe("isInvalidDay", () => {
  it("is an open day that does not open before it closes within 00:00–23:59", () => {
    expect(isInvalidDay(open(1320, 120))).toBe(true); // overnight
    expect(isInvalidDay(open(1320, 0))).toBe(true); // closes at midnight
    expect(isInvalidDay(open(600, 600))).toBe(true); // equal times
    expect(isInvalidDay(open(0, 0))).toBe(true); // equal times on an open day
    expect(isInvalidDay(open(540, 1440))).toBe(true); // 24:00
    expect(isInvalidDay(open(1440, 1500))).toBe(true); // opens at 24:00
    expect(isInvalidDay(open(-1, 600))).toBe(true);
  });

  it("is not an ordinary day, one running to 23:59, or a closed one whatever its times", () => {
    expect(isInvalidDay(open(630, 1260))).toBe(false);
    expect(isInvalidDay(open(0, 1439))).toBe(false);
    expect(isInvalidDay(open(0, 1))).toBe(false);
    expect(isInvalidDay(closed(1320, 120))).toBe(false);
    expect(isInvalidDay(closed(0, 0))).toBe(false);
  });
});

describe("daySpans", () => {
  it("is one span for an ordinary day", () => {
    expect(daySpans(630, 1260, false)).toEqual([[630, 1260]]);
  });

  it("is empty for a closed day and for one that opens and closes at the same minute", () => {
    expect(daySpans(540, 1320, true)).toEqual([]);
    expect(daySpans(600, 600, false)).toEqual([]);
  });

  it("splits an overnight day at midnight", () => {
    expect(daySpans(1320, 120, false)).toEqual([
      [1320, 1440],
      [0, 120],
    ]);
  });

  it("covers the day's edges, with no empty piece for a close at midnight", () => {
    expect(daySpans(0, 1439, false)).toEqual([[0, 1439]]);
    expect(daySpans(1439, 0, false)).toEqual([[1439, 1440]]);
    expect(daySpans(1, 0, false)).toEqual([[1, 1440]]);
  });
});

describe("diffSpans", () => {
  it("is empty for the same spans, and for none on both sides", () => {
    expect(diffSpans([[630, 1260]], [[630, 1260]])).toEqual([]);
    expect(diffSpans([], [])).toEqual([]);
  });

  it("is the uncovered end when one side closes earlier", () => {
    expect(diffSpans([[630, 1320]], [[630, 1290]])).toEqual([[1290, 1320]]);
  });

  it("is each side's own stretch when they shift against each other", () => {
    expect(diffSpans([[600, 1200]], [[660, 1260]])).toEqual([
      [600, 660],
      [1200, 1260],
    ]);
  });

  it("is the whole of one side when the other has nothing", () => {
    expect(diffSpans([], [[660, 1200]])).toEqual([[660, 1200]]);
  });

  it("sorts an overnight day's two pieces and merges pieces that touch", () => {
    expect(diffSpans([[1320, 1440], [0, 120]], [])).toEqual([
      [0, 120],
      [1320, 1440],
    ]);
    expect(diffSpans([[600, 900], [900, 1200]], [])).toEqual([[600, 1200]]);
  });
});

describe("opsDayKind", () => {
  const day = (dayKey: "FRI" | "SAT", isDiff: boolean, hasData = true) => ({ dayKey, isDiff, hasData });

  it("gives a day a date override owns to the override, differing or not", () => {
    const overrideDays = new Set(["FRI"] as const);
    expect(opsDayKind(day("FRI", true), overrideDays)).toBe("override");
    expect(opsDayKind(day("FRI", false), overrideDays)).toBe("override");
    expect(opsDayKind(day("SAT", true), overrideDays)).toBe("diff");
  });

  it("is a match without data, and where nothing differs", () => {
    expect(opsDayKind(day("SAT", true, false), new Set())).toBe("match");
    expect(opsDayKind(day("SAT", false), new Set())).toBe("match");
  });
});
