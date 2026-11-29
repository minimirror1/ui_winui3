import { afterEach, describe, expect, it } from "vitest";
import type { OperatingHoursDayDto } from "@/ipc/OperatingHoursDayDto";
import {
  OPS_APPLY_RECORD_KEY,
  opsToday,
  readApplyRecord,
  scheduleFingerprint,
  storeClock,
  writeApplyRecord,
} from "./operatingHoursStatus";

/** Mon–Fri 09:00–22:00, weekend closed. */
const WEEK: OperatingHoursDayDto[] = [
  ...["MON", "TUE", "WED", "THU", "FRI"].map((dayOfWeek) => ({ dayOfWeek, openMinutes: 540, closeMinutes: 1320 })),
  { dayOfWeek: "SAT", openMinutes: 0, closeMinutes: 0 },
  { dayOfWeek: "SUN", openMinutes: 0, closeMinutes: 0 },
];

const SEOUL = { kind: "iana", id: "Asia/Seoul" } as const;
const NEW_YORK = { kind: "iana", id: "America/New_York" } as const;

describe("opsToday", () => {
  it.each([
    // 2026-11-30 is a Monday.
    ["2026-11-30T03:00:00Z", "open"], // Seoul Mon 12:00
    ["2026-11-29T23:30:00Z", "beforeOpen"], // Seoul Mon 08:30
    ["2026-11-30T13:00:00Z", "afterClose"], // Seoul Mon 22:00 — close is exclusive
    ["2026-11-28T03:00:00Z", "holiday"], // Seoul Sat 12:00
  ])("in Asia/Seoul at %s is %s", (iso, phase) => {
    expect(opsToday(WEEK, SEOUL, new Date(iso))?.phase).toBe(phase);
  });

  it("reads the day and minute on the store's clock, not Seoul's", () => {
    // Seoul Mon 12:00 is New York Sun 22:00 (EST).
    const instant = new Date("2026-11-30T03:00:00Z");
    expect(opsToday(WEEK, NEW_YORK, instant)).toEqual({ phase: "holiday", openMinutes: 0, closeMinutes: 0 });
    // New York Mon 10:00 is Seoul Tue 00:00.
    const nyMorning = new Date("2026-11-30T15:00:00Z");
    expect(opsToday(WEEK, NEW_YORK, nyMorning)?.phase).toBe("open");
    expect(opsToday(WEEK, SEOUL, nyMorning)?.phase).toBe("beforeOpen");
  });

  it("follows daylight saving time in a named zone", () => {
    // 2026-07-06 (Mon) 13:30Z is 09:30 EDT (UTC-4) — open; under EST it would be 08:30.
    expect(opsToday(WEEK, NEW_YORK, new Date("2026-07-06T13:30:00Z"))?.phase).toBe("open");
  });

  it("accepts a bare UTC offset zone", () => {
    expect(storeClock({ kind: "offset", minutes: -300 }, new Date("2026-11-30T15:00:00Z"))).toEqual({
      day: "MON",
      minutes: 600,
    });
    expect(opsToday(WEEK, { kind: "offset", minutes: 540 }, new Date("2026-11-30T03:00:00Z"))?.phase).toBe("open");
  });

  it("is null when the schedule has no row for today", () => {
    expect(opsToday(WEEK.slice(1), SEOUL, new Date("2026-11-30T03:00:00Z"))).toBeNull();
  });
});

describe("scheduleFingerprint", () => {
  it("ignores row order and changes when a time changes", () => {
    expect(scheduleFingerprint([...WEEK].reverse())).toBe(scheduleFingerprint(WEEK));
    const changed = WEEK.map((day) => (day.dayOfWeek === "FRI" ? { ...day, closeMinutes: 1380 } : day));
    expect(scheduleFingerprint(changed)).not.toBe(scheduleFingerprint(WEEK));
  });
});

describe("apply record storage", () => {
  afterEach(() => localStorage.clear());

  it("round-trips a record and rejects a malformed one", () => {
    const record = { storeId: "s", at: 1, ok: true, total: 2, failedIds: [], scheduleFingerprint: "abcd" };
    writeApplyRecord(record);
    expect(readApplyRecord()).toEqual(record);

    localStorage.setItem(OPS_APPLY_RECORD_KEY, JSON.stringify({ storeId: "s" }));
    expect(readApplyRecord()).toBeNull();
    localStorage.setItem(OPS_APPLY_RECORD_KEY, "{not json");
    expect(readApplyRecord()).toBeNull();
  });
});
