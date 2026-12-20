import { describe, expect, it } from "vitest";
import { OPS_DAY_ORDER } from "@/routes/operating-hours/dayMeta";
import { makeOverride, makeSnapshot, open, CLOSED } from "@/test/dateOverrideFixtures";
import {
  conflictOverrideIds,
  deviceOverrideLines,
  mergeWeeklyWithOverrides,
  overrideConflicts,
  planSendRuns,
  toOverrideWeek,
} from "./overrideMerge";
import type { OpsServerDay } from "./types";

/** 09:00–21:00 every day — not what any baseline in the fixture says. */
const SERVER: OpsServerDay[] = OPS_DAY_ORDER.map((dayKey) => ({
  dayKey,
  openMinutes: 540,
  closeMinutes: 1260,
  isClosed: false,
}));

const market = makeOverride({
  id: "market",
  title: "크리스마스 마켓",
  kind: { type: "hours", openMinutes: 720, closeMinutes: 1080 },
  dateFrom: "2026-12-20",
  dateTo: "2026-12-20",
});
const snapshot = makeSnapshot({
  overrides: [makeOverride(), { ...market, scope: { type: "include", deviceIds: [1] } }],
});

describe("which lines an override owns", () => {
  it("lists them Monday first, with the override's date and value", () => {
    expect(deviceOverrideLines(snapshot, 1)).toEqual([
      { day: "FRI", date: "2026-12-25", overrideId: "xmas", title: "크리스마스 임시 휴무", value: CLOSED, converged: true },
      { day: "SUN", date: "2026-12-20", overrideId: "market", title: "크리스마스 마켓", value: open(720, 1080), converged: true },
    ]);
  });

  it("counts a line that is not on the device yet", () => {
    const pending = makeSnapshot({ overrides: [makeOverride()], unconverged: [2] });
    expect(deviceOverrideLines(pending, 2)).toHaveLength(1);
  });

  it("is empty without a snapshot, outside the seven days, and for a device the override leaves out", () => {
    expect(deviceOverrideLines(null, 1)).toEqual([]);
    const later = makeSnapshot({ overrides: [makeOverride({ dateFrom: "2026-12-27", dateTo: "2026-12-27" })] });
    expect(deviceOverrideLines(later, 1)).toEqual([]);
    const excluded = makeOverride({ conflictExclusions: [{ deviceId: 1, at: "2026-12-20T01:50:00Z", actor: "x" }] });
    expect(overrideConflicts(makeSnapshot({ overrides: [excluded] }), [1, 2]).map((c) => c.deviceId)).toEqual([2]);
  });

  it("names each override behind a conflict once", () => {
    expect(conflictOverrideIds(overrideConflicts(snapshot, [1, 2, 3, 4]))).toEqual(["xmas", "market"]);
  });
});

describe("mergeWeeklyWithOverrides", () => {
  const linesOf = (deviceId: number) => snapshot.lineView.filter((line) => line.deviceId === deviceId);

  it("puts the override's value on its days and the server's on the others", () => {
    const merged = mergeWeeklyWithOverrides(SERVER, linesOf(1));
    expect(merged.map((day) => day.dayKey)).toEqual([...OPS_DAY_ORDER]);
    expect(toOverrideWeek(merged)).toEqual([
      ...Array.from({ length: 4 }, () => open(540, 1260)),
      CLOSED,
      open(540, 1260),
      open(720, 1080),
    ]);
  });

  it("opens a day the server closes when the override is hours", () => {
    const closedSunday = SERVER.map((day) => (day.dayKey === "SUN" ? { ...day, isClosed: true } : day));
    expect(mergeWeeklyWithOverrides(closedSunday, linesOf(1))[6]).toEqual({
      dayKey: "SUN",
      openMinutes: 720,
      closeMinutes: 1080,
      isClosed: false,
    });
  });

  it("never lets the old baseline through, and leaves the editor's rows alone", () => {
    const before = structuredClone(SERVER);
    const merged = mergeWeeklyWithOverrides(SERVER, linesOf(3));
    // The fixture's baseline is 10:30–22:00; a baseline line must come from the server's week instead.
    expect(merged[0]).toEqual(SERVER[0]);
    expect(SERVER).toEqual(before);
  });
});

describe("planSendRuns", () => {
  const other = SERVER.map((day) => (day.dayKey === "FRI" ? { ...day, isClosed: true } : day));

  it("joins neighbours with equal weeks and covers every id once, in order", () => {
    const runs = planSendRuns(1, 6, SERVER, new Map([[2, other], [3, [...other]], [6, other]]));
    expect(runs.map(({ from, to }) => [from, to])).toEqual([[1, 1], [2, 3], [4, 5], [6, 6]]);
    expect(runs[1].days).toEqual(other);
    expect(runs[2].days).toBe(SERVER);
  });

  it("takes an inverted range and merges a week that equals the server's", () => {
    expect(planSendRuns(3, 1, SERVER, new Map([[2, [...SERVER]]]))).toEqual([{ from: 1, to: 3, days: SERVER }]);
  });
});
