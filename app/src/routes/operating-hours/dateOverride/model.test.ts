import { describe, expect, it } from "vitest";
import type { DateOverride, DateOverrideSnapshot } from "@/ipc/dateOverride";
import { CLOSED, makeJob, makeOverride, makeSnapshot, open, TODAY } from "@/test/dateOverrideFixtures";
import { addDays, datesIn, weekdayOf, weekdaysIn, zoned } from "./dates";
import {
  calendarMarks,
  draftInput,
  draftProblems,
  monthGrid,
  newDraft,
  openOverrideCount,
  overrideLists,
  overrideSummary,
  overrideView,
  phaseTone,
  shiftMonth,
  thisWeekend,
} from "./model";

const view = (snapshot: DateOverrideSnapshot, id = "xmas") =>
  overrideView(snapshot, snapshot.overrides.find((override) => override.id === id) as DateOverride);

const applied = { overrideId: "xmas", title: "", date: "2026-12-18", value: CLOSED };
/** `xmas` was Friday 12/18 and is over; devices in `owing` still hold it. */
function ended(owing: number[], extra: Partial<DateOverrideSnapshot> = {}): DateOverrideSnapshot {
  const snapshot = makeSnapshot({
    overrides: [makeOverride({ dateFrom: "2026-12-18", dateTo: "2026-12-18" })],
    unconverged: owing,
    ...extra,
  });
  for (const line of snapshot.lineView) {
    if (owing.includes(line.deviceId) && line.day === "FRI") line.applied = applied;
  }
  return snapshot;
}

describe("dates", () => {
  it("counts days across a year end and names weekdays", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(weekdayOf(TODAY)).toBe("SUN");
    expect(datesIn("2026-12-31", "2027-01-02")).toHaveLength(3);
    expect(weekdaysIn("2026-12-20", "2027-01-20")).toHaveLength(7);
  });

  it("shows an instant on the store's clock, and takes a zone it does not know", () => {
    expect(zoned("2026-12-19T15:04:59Z", "Asia/Seoul")).toEqual({ date: "2026-12-20", time: "00:04:59" });
    expect(zoned("2026-12-19T15:04:59Z", "No/Where")).not.toBeNull();
    expect(zoned("", "Asia/Seoul")).toBeNull();
  });

  it("knows the weekend that is on or next", () => {
    expect(thisWeekend("2026-12-16")).toEqual({ from: "2026-12-19", to: "2026-12-20" });
    expect(thisWeekend("2026-12-19")).toEqual({ from: "2026-12-19", to: "2026-12-20" });
    expect(thisWeekend(TODAY)).toEqual({ from: TODAY, to: TODAY });
  });
});

describe("how far an override is", () => {
  it.each([
    ["verified everywhere", {}, "verified", "success"],
    ["not written yet", { unconverged: [1, 2, 3] }, "verifying", "active"],
    ["retrying", { unconverged: [2], jobs: [makeJob({ deviceId: 2, state: "retrying", attempt: 2 })] }, "retrying", "caution"],
    ["failed on one", { unconverged: [2], jobs: [makeJob({ deviceId: 2, state: "failed" })] }, "partial", "caution"],
    [
      "failed on all",
      { unconverged: [1, 2, 3], jobs: [1, 2, 3].map((deviceId) => makeJob({ deviceId, state: "failed" })) },
      "failed",
      "critical",
    ],
    ["held without a baseline", { unknown: [1, 2, 3] }, "held", "held"],
  ] as const)("%s", (_, extra, phase, tone) => {
    const found = view(makeSnapshot({ overrides: [makeOverride()], ...(extra as object) }));
    expect(found.phase).toBe(phase);
    expect(phaseTone(found.phase)).toBe(tone);
    expect(Object.values(found.counts).reduce((a, b) => a + b)).toBe(3);
  });

  it("says one failure beats one retry, and counts each device once", () => {
    const { phase, counts } = view(
      makeSnapshot({
        overrides: [makeOverride()],
        unconverged: [1, 2],
        jobs: [makeJob({ deviceId: 1, state: "retrying" }), makeJob({ deviceId: 2, state: "failed" })],
      }),
    );
    expect(phase).toBe("partial");
    expect(counts).toMatchObject({ verified: 1, retrying: 1, failed: 1 });
  });

  it("is planned until its first date is six days away", () => {
    const on = (date: string) => view(makeSnapshot({ overrides: [makeOverride({ dateFrom: date, dateTo: date })] }));
    expect(on("2026-12-27")).toMatchObject({ phase: "planned", active: false, devices: [] });
    expect(on("2026-12-26")).toMatchObject({ phase: "verified", active: true });
  });

  it("covers only its devices, less the ones a manual send took out", () => {
    const override = makeOverride({
      scope: { type: "exclude", deviceIds: [3] },
      conflictExclusions: [{ deviceId: 1, at: "2026-12-20T01:50:00Z", actor: "x" }],
    });
    expect(view(makeSnapshot({ overrides: [override] }))).toMatchObject({ targets: [2], excluded: [3] });
    const nowhere = makeOverride({ scope: { type: "include", deviceIds: [9] } });
    expect(view(makeSnapshot({ overrides: [nowhere] })).phase).toBe("noTargets");
  });

  it("goes from restoring to restored once no device holds it", () => {
    expect(view(ended([2]))).toMatchObject({ past: true, phase: "restoring", counts: { verified: 2, waiting: 1 } });
    expect(view(ended([2], { jobs: [makeJob({ deviceId: 2, state: "failed" })] })).phase).toBe("restoreFailed");
    expect(view(ended([]))).toMatchObject({ phase: "restored", confirmed: 3 });
  });

  it("switched off, it is off — but still restoring while a device holds it", () => {
    const off = makeOverride({ enabled: false });
    const snapshot = makeSnapshot({ overrides: [off], unconverged: [1] });
    expect(view(snapshot).phase).toBe("disabled");
    snapshot.lineView.find((line) => line.deviceId === 1 && line.day === "FRI")!.applied = applied;
    expect(view(snapshot)).toMatchObject({ phase: "restoring", devices: [{ deviceId: 1 }] });
  });

  it("counts the days of a long range that are on the devices", () => {
    const long = makeOverride({ dateFrom: "2026-12-24", dateTo: "2027-01-01" });
    expect(view(makeSnapshot({ overrides: [long] }))).toMatchObject({ totalDates: 9, writtenDates: 3 });
  });
});

describe("the lists and their numbers", () => {
  const snapshot = makeSnapshot({
    overrides: [
      makeOverride({ id: "later", dateFrom: "2026-12-31", dateTo: "2026-12-31" }),
      makeOverride(),
      makeOverride({ id: "off", enabled: false, dateFrom: "2027-01-05", dateTo: "2027-01-05" }),
      makeOverride({ id: "old", dateFrom: "2026-12-01", dateTo: "2026-12-01" }),
      makeOverride({ id: "older", dateFrom: "2026-11-01", dateTo: "2026-11-01" }),
    ],
    unknown: [3],
  });

  it("puts the soonest first, and the latest of the past ones first", () => {
    const { current, past } = overrideLists(snapshot);
    expect(current.map((found) => found.override.id)).toEqual(["xmas", "later", "off"]);
    expect(past.map((found) => found.override.id)).toEqual(["old", "older"]);
  });

  it("counts planned and active apart, and not the ones switched off", () => {
    expect(overrideSummary(snapshot, overrideLists(snapshot))).toMatchObject({
      planned: 1,
      active: 1,
      baselineKnown: 2,
      deviceCount: 3,
    });
    expect(openOverrideCount(snapshot)).toBe(2);
    expect(openOverrideCount(null)).toBe(0);
  });
});

describe("the calendar", () => {
  it("shows whole weeks from Monday, and steps by month", () => {
    const weeks = monthGrid("2026-12");
    expect(weeks).toHaveLength(5);
    expect(weeks[0][0]).toBe("2026-11-30");
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(shiftMonth("2026-03", -1)).toBe("2026-02");
  });

  it("marks each date with its most pressing override, and the far end of a range as planned", () => {
    const snapshot = makeSnapshot({
      overrides: [
        makeOverride({ scope: { type: "include", deviceIds: [1] }, dateTo: "2026-12-28" }),
        makeOverride({ id: "b", title: "B", scope: { type: "include", deviceIds: [2] } }),
      ],
      unconverged: [2],
      jobs: [makeJob({ deviceId: 2, state: "failed" })],
    });
    const { current, past } = overrideLists(snapshot);
    const marks = calendarMarks(snapshot, [...current, ...past]);
    expect(marks.get("2026-12-25")).toEqual({ mark: "attention", titles: ["크리스마스 임시 휴무", "B"] });
    expect(marks.get("2026-12-26")?.mark).toBe("verified");
    expect(marks.get("2026-12-28")?.mark).toBe("planned");
    expect(marks.has("2026-12-24")).toBe(false);
  });
});

describe("what the dialog may save", () => {
  const snapshot = makeSnapshot({ overrides: [makeOverride()] });
  const draft = newDraft(snapshot);

  it("starts as today, closed, on every device — and that is savable", () => {
    expect(draftProblems(draft, snapshot)).toEqual([]);
    expect(draftInput(draft)).toMatchObject({ kind: { type: "closed" }, dateFrom: TODAY, scope: { type: "all" } });
  });

  it.each([
    [null, null],
    [720, 720],
    [1080, 720],
  ])("refuses hours %s–%s", (openMinutes, closeMinutes) => {
    const hours = { ...draft, kind: "hours" as const, openMinutes, closeMinutes };
    expect(draftProblems(hours, snapshot)).toEqual(["hours"]);
  });

  it("takes hours up to 23:59", () => {
    const hours = { ...draft, kind: "hours" as const, openMinutes: 720, closeMinutes: 1439 };
    expect(draftProblems(hours, snapshot)).toEqual([]);
    expect(draftInput(hours)?.kind).toEqual({ type: "hours", ...{ openMinutes: 720, closeMinutes: 1439 } });
  });

  it("refuses a range that runs backwards, dates that are over, and no device", () => {
    expect(draftProblems({ ...draft, dateTo: "2026-12-19" }, snapshot)).toEqual(["dates"]);
    expect(draftProblems({ ...draft, dateFrom: "" }, snapshot)).toEqual(["dates"]);
    expect(draftProblems({ ...draft, dateFrom: "2026-12-18", dateTo: "2026-12-19" }, snapshot)).toEqual(["datesPast"]);
    expect(draftProblems({ ...draft, scope: "pick", deviceIds: [] }, snapshot)).toEqual(["devices"]);
  });

  it("refuses a date a shared device already has an override on, naming it", () => {
    const onXmas = { ...draft, dateFrom: "2026-12-24", dateTo: "2026-12-26" };
    expect(draftProblems(onXmas, snapshot)).toEqual([{ overlap: "크리스마스 임시 휴무" }]);
    // Editing that one is not an overlap with itself, and one that is off blocks nothing.
    expect(draftProblems({ ...onXmas, id: "xmas" }, snapshot)).toEqual([]);
    expect(draftProblems({ ...onXmas, enabled: false }, snapshot)).toEqual([]);
  });

  it("lets device lists that do not meet share a date", () => {
    const partial = makeSnapshot({ overrides: [makeOverride({ scope: { type: "include", deviceIds: [1] } })] });
    const onXmas = { ...draft, dateFrom: "2026-12-25", dateTo: "2026-12-25", scope: "pick" as const };
    expect(draftProblems({ ...onXmas, deviceIds: [2, 3] }, partial)).toEqual([]);
    expect(draftProblems({ ...onXmas, deviceIds: [1, 2] }, partial)).toHaveLength(1);
  });

  it("the fixture's weekly line is not the override's", () => {
    expect(snapshot.baselines[0].lines[0]).toEqual(open(630, 1320));
  });
});
