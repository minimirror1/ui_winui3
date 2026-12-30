import { describe, expect, it } from "vitest";
import { describeRegionMismatch, parseStoreTimeZone, resolveStoreRegion, storeClockZone } from "./storeRegion";
import { storeClock } from "./operatingHoursStatus";

// US Eastern is UTC-5 (-300) in November and UTC-4 (-240) in July.
const NOV = new Date(Date.UTC(2026, 10, 28, 3, 0, 0));
const JUL = new Date(Date.UTC(2026, 6, 15, 3, 0, 0));

describe("parseStoreTimeZone", () => {
  it.each([
    ["9", 540],
    ["+9", 540],
    ["-5", -300],
    ["9.5", 570],
    ["5.5", 330],
    ["+09:00", 540],
    ["-0330", -210],
    ["0900", 540],
    ["UTC+9", 540],
    ["GMT-3", -180],
    ["UTC+05:30", 330],
    ["utc-12", -720],
    ["+14", 840],
    ["0", 0],
    ["-0", 0],
    ["  9  ", 540],
  ])("%j → offset %i minutes", (raw, minutes) => {
    expect(parseStoreTimeZone(raw)).toEqual({ kind: "offset", minutes });
  });

  it.each([
    ["Asia/Seoul", "Asia/Seoul"],
    ["asia/seoul", "Asia/Seoul"],
    [" AMERICA/NEW_YORK ", "America/New_York"],
    ["Asia/Singapore", "Asia/Singapore"],
    ["UTC", "UTC"],
  ])("%j → IANA %j", (raw, id) => {
    expect(parseStoreTimeZone(raw)).toEqual({ kind: "iana", id });
  });

  it.each([null, undefined, "", "   ", "garbage", "Mars/Olympus", "15", "-13", "+09:60", "930", "+9h", "9:5", "UTC+"])(
    "%j → null",
    (raw) => {
      expect(parseStoreTimeZone(raw)).toBeNull();
    },
  );
});

describe("resolveStoreRegion", () => {
  it("numeric offset picks the catalog zone in the store's country", () => {
    expect(resolveStoreRegion({ countryCode: "KR", timezone: "9" }, NOV)).toEqual({
      countryCode: "KR",
      timeZoneId: "Asia/Seoul",
      offsetMinutes: 540,
    });
    expect(resolveStoreRegion({ countryCode: "jp", timezone: "9" }, NOV)).toEqual({
      countryCode: "JP",
      timeZoneId: "Asia/Tokyo",
      offsetMinutes: 540,
    });
  });

  it("numeric offset without a country takes the first candidate and its country", () => {
    expect(resolveStoreRegion({ countryCode: null, timezone: "9" }, NOV)).toEqual({
      countryCode: "KR",
      timeZoneId: "Asia/Seoul",
      offsetMinutes: 540,
    });
  });

  it("numeric offset prefers the store's own country among the wider catalog's zones", () => {
    expect(resolveStoreRegion({ countryCode: "SG", timezone: "8" }, NOV)).toEqual({
      countryCode: "SG",
      timeZoneId: "Asia/Singapore",
      offsetMinutes: 480,
    });
    expect(resolveStoreRegion({ countryCode: "IN", timezone: "5.5" }, NOV)).toEqual({
      countryCode: "IN",
      timeZoneId: "Asia/Kolkata",
      offsetMinutes: 330,
    });
  });

  it("numeric offset without a country prefers the legacy zones (catalog order)", () => {
    expect(resolveStoreRegion({ timezone: "+8" }, NOV)).toEqual({
      countryCode: "CN",
      timeZoneId: "Asia/Shanghai",
      offsetMinutes: 480,
    });
  });

  it("numeric offset with a country that has no zone at that offset still maps by offset, keeping the country", () => {
    expect(resolveStoreRegion({ countryCode: "SG", timezone: "9" }, NOV)).toEqual({
      countryCode: "SG",
      timeZoneId: "Asia/Seoul",
      offsetMinutes: 540,
    });
  });

  it.each([
    ["US", "-7", -420],
    ["US", "-8", -480],
    ["US", "UTC-8", -480],
    [null, "UTC-8", -480],
    ["US", "-5", -300],
    [null, "-4", -240],
  ])("ambiguous offset: %s %s names no zone, winter or summer", (countryCode, timezone, minutes) => {
    for (const now of [NOV, JUL]) {
      expect(resolveStoreRegion({ countryCode, timezone }, now)).toEqual({
        countryCode,
        timeZoneId: null,
        offsetMinutes: minutes,
        ambiguousZoneIds: expect.any(Array),
      });
    }
  });

  it.each([
    ["KR", "9", "Asia/Seoul"],
    [null, "9", "Asia/Seoul"],
    ["CN", "8", "Asia/Shanghai"],
    ["SG", "8", "Asia/Singapore"],
  ])("unambiguous offset: %s %s maps to %s, winter or summer", (countryCode, timezone, timeZoneId) => {
    for (const now of [NOV, JUL]) {
      const region = resolveStoreRegion({ countryCode, timezone }, now);
      expect(region?.timeZoneId).toBe(timeZoneId);
      expect(region?.ambiguousZoneIds).toBeUndefined();
    }
  });

  it("candidates are every zone of the store's country that is at the offset at some time of year", () => {
    for (const now of [NOV, JUL]) {
      const ids = resolveStoreRegion({ countryCode: "US", timezone: "-7" }, now)!.ambiguousZoneIds!;
      expect([...ids].sort()).toEqual(["America/Boise", "America/Denver", "America/Los_Angeles", "America/Phoenix"]);
    }
  });

  it("offset with no catalog zone keeps the offset but no zone id", () => {
    // No zone.tab zone sits at UTC-12 (only Etc/GMT+12 does).
    expect(resolveStoreRegion({ timezone: "-12" }, NOV)).toEqual({
      countryCode: null,
      timeZoneId: null,
      offsetMinutes: -720,
    });
  });

  it("IANA id in the catalog maps to that option (case-insensitive)", () => {
    expect(resolveStoreRegion({ timezone: "america/chicago" }, JUL)).toEqual({
      countryCode: "US",
      timeZoneId: "America/Chicago",
      offsetMinutes: -300,
    });
  });

  it("IANA id of a non-legacy zone maps to that option and its country", () => {
    expect(resolveStoreRegion({ countryCode: "SG", timezone: "Asia/Singapore" }, NOV)).toEqual({
      countryCode: "SG",
      timeZoneId: "Asia/Singapore",
      offsetMinutes: 480,
    });
    expect(resolveStoreRegion({ timezone: "asia/singapore" }, NOV)).toEqual({
      countryCode: "SG",
      timeZoneId: "Asia/Singapore",
      offsetMinutes: 480,
    });
  });

  it("IANA ids ICU spells differently from zone.tab still match (Kolkata/Calcutta, Kyiv/Kiev)", () => {
    for (const raw of ["Asia/Kolkata", "Asia/Calcutta"]) {
      expect(resolveStoreRegion({ timezone: raw }, NOV)).toEqual({
        countryCode: "IN",
        timeZoneId: "Asia/Kolkata",
        offsetMinutes: 330,
      });
    }
    expect(resolveStoreRegion({ timezone: "Europe/Kyiv" }, NOV)?.timeZoneId).toBe("Europe/Kyiv");
  });

  it("IANA id with no zone.tab zone (e.g. UTC) yields its offset and no zone id", () => {
    expect(resolveStoreRegion({ countryCode: "SG", timezone: "UTC" }, NOV)).toEqual({
      countryCode: "SG",
      timeZoneId: null,
      offsetMinutes: 0,
    });
    expect(resolveStoreRegion({ timezone: "Etc/GMT-8" }, NOV)).toEqual({
      countryCode: null,
      timeZoneId: null,
      offsetMinutes: 480,
    });
  });

  it("country only → first catalog option for it, offset unknown", () => {
    expect(resolveStoreRegion({ countryCode: "KR", timezone: null }, NOV)).toEqual({
      countryCode: "KR",
      timeZoneId: "Asia/Seoul",
      offsetMinutes: null,
    });
    expect(resolveStoreRegion({ countryCode: "us", timezone: "garbage" }, NOV)).toEqual({
      countryCode: "US",
      timeZoneId: "America/New_York",
      offsetMinutes: null,
    });
    expect(resolveStoreRegion({ countryCode: "SG", timezone: null }, NOV)).toEqual({
      countryCode: "SG",
      timeZoneId: "Asia/Singapore",
      offsetMinutes: null,
    });
  });

  it("nothing usable → null (no KR fallback for unknown or invalid countries)", () => {
    expect(resolveStoreRegion({ countryCode: "ZZ", timezone: null }, NOV)).toBeNull();
    expect(resolveStoreRegion({ countryCode: "KOR", timezone: "" }, NOV)).toBeNull();
    expect(resolveStoreRegion({ countryCode: "", timezone: "   " }, NOV)).toBeNull();
    expect(resolveStoreRegion({}, NOV)).toBeNull();
  });
});

describe("describeRegionMismatch", () => {
  const seoul = { countryCode: "KR", timeZoneId: "Asia/Seoul" };

  it("returns null when country and offset both match", () => {
    const store = resolveStoreRegion({ countryCode: "kr", timezone: "9" }, NOV)!;
    expect(describeRegionMismatch(store, seoul, NOV)).toBeNull();
  });

  it("flags a different country with the same offset", () => {
    const store = resolveStoreRegion({ countryCode: "JP", timezone: "9" }, NOV)!;
    expect(describeRegionMismatch(store, seoul, NOV)).toEqual({ countryDiffers: true, offsetDiffers: false });
  });

  it("flags a different offset with the same country", () => {
    const store = resolveStoreRegion({ countryCode: "US", timezone: "America/New_York" }, NOV)!;
    const pacific = { countryCode: "US", timeZoneId: "America/Los_Angeles" };
    expect(describeRegionMismatch(store, pacific, NOV)).toEqual({ countryDiffers: false, offsetDiffers: true });
  });

  it("flags both", () => {
    const store = resolveStoreRegion({ countryCode: "SG", timezone: "Asia/Singapore" }, NOV)!;
    expect(describeRegionMismatch(store, seoul, NOV)).toEqual({ countryDiffers: true, offsetDiffers: true });
  });

  it("reads a non-legacy current zone at its own offset", () => {
    const store = resolveStoreRegion({ countryCode: "SG", timezone: "Asia/Singapore" }, NOV)!;
    const singapore = { countryCode: "SG", timeZoneId: "Asia/Singapore" };
    expect(describeRegionMismatch(store, singapore, NOV)).toBeNull();
  });

  it("compares the current zone's offset at `now` (DST)", () => {
    const store = { countryCode: null, timeZoneId: null, offsetMinutes: -240 };
    const eastern = { countryCode: "US", timeZoneId: "America/New_York" };
    expect(describeRegionMismatch(store, eastern, JUL)).toBeNull();
    expect(describeRegionMismatch({ ...store }, eastern, NOV)).toEqual({ countryDiffers: false, offsetDiffers: true });
  });

  it("flags only the country for an ambiguous offset", () => {
    const store = resolveStoreRegion({ countryCode: "US", timezone: "-7" }, NOV)!;
    expect(describeRegionMismatch(store, { countryCode: "US", timeZoneId: "America/New_York" }, NOV)).toBeNull();
    expect(describeRegionMismatch(store, seoul, NOV)).toEqual({ countryDiffers: true, offsetDiffers: false });
  });

  it("ignores the country when the store has none", () => {
    const store = resolveStoreRegion({ timezone: "-12" }, NOV)!;
    expect(store.countryCode).toBeNull();
    expect(describeRegionMismatch(store, seoul, NOV)).toEqual({ countryDiffers: false, offsetDiffers: true });
    expect(describeRegionMismatch({ countryCode: null, timeZoneId: null, offsetMinutes: 540 }, seoul, NOV)).toBeNull();
  });

  it("never flags an offset for a country-only store (its zone is a guess)", () => {
    const store = resolveStoreRegion({ countryCode: "US" }, NOV)!;
    const pacific = { countryCode: "us", timeZoneId: "America/Los_Angeles" };
    expect(describeRegionMismatch(store, pacific, NOV)).toBeNull();
  });
});

describe("storeClockZone", () => {
  const us7 = { countryCode: "US", timezone: "-7" };
  const fixed = { kind: "offset", minutes: -420 };

  it.each(["America/Los_Angeles", "America/Denver", "America/Phoenix"])(
    "an ambiguous offset takes the PC's zone when it is a candidate (%s)",
    (pc) => {
      for (const now of [NOV, JUL]) {
        expect(storeClockZone(us7, pc, now)).toEqual({ kind: "iana", id: pc });
      }
    },
  );

  it.each(["Asia/Seoul", "America/New_York", "America/Vancouver", "", null])(
    "an ambiguous offset stays fixed when the PC's zone (%j) is not a candidate",
    (pc) => {
      expect(storeClockZone(us7, pc, NOV)).toEqual(fixed);
    },
  );

  it("without a country, any catalog candidate counts", () => {
    expect(storeClockZone({ timezone: "-7" }, "America/Vancouver", NOV)).toEqual({
      kind: "iana",
      id: "America/Vancouver",
    });
  });

  it("unambiguous offsets and IANA zones ignore the PC's zone", () => {
    expect(storeClockZone({ countryCode: "KR", timezone: "9" }, "Asia/Tokyo", NOV)).toEqual({
      kind: "offset",
      minutes: 540,
    });
    expect(storeClockZone({ timezone: "America/Chicago" }, "America/Denver", NOV)).toEqual({
      kind: "iana",
      id: "America/Chicago",
    });
  });

  it("no usable store zone → the PC's zone, else null", () => {
    expect(storeClockZone({ timezone: null }, "Asia/Seoul", NOV)).toEqual({ kind: "iana", id: "Asia/Seoul" });
    expect(storeClockZone({ timezone: "garbage" }, undefined, NOV)).toBeNull();
  });
});

// One clock per country, but it has DST: the offset at `now` alone would leave the country off season.
describe("numeric offset on an in-country DST clock", () => {
  const JAN = new Date(Date.UTC(2026, 0, 15, 12));
  const cases = [
    ["FR", "1", "Europe/Paris", 60, 120],
    ["DE", "1", "Europe/Berlin", 60, 120],
    ["GB", "1", "Europe/London", 0, 60],
    ["GB", "0", "Europe/London", 0, 60],
    ["US", "-4", "America/New_York", -300, -240],
  ] as const;

  it.each(cases)("%s %s maps to %s in January and July", (countryCode, timezone, timeZoneId, jan, jul) => {
    for (const [now, offsetMinutes] of [
      [JAN, jan],
      [JUL, jul],
    ] as const) {
      const region = resolveStoreRegion({ countryCode, timezone }, now);
      expect(region).toEqual({ countryCode, timeZoneId, offsetMinutes, clockZoneId: timeZoneId });
      expect(describeRegionMismatch(region!, { countryCode, timeZoneId }, now)).toBeNull();
      expect(storeClockZone({ countryCode, timezone }, "Asia/Seoul", now)).toEqual({ kind: "iana", id: timeZoneId });
    }
  });

  it("warns only when the PC's offset really differs, judged at the time of the comparison", () => {
    const store = resolveStoreRegion({ countryCode: "FR", timezone: "1" }, JAN)!;
    const pc = (timeZoneId: string) => ({ countryCode: "FR", timeZoneId });
    expect(describeRegionMismatch(store, pc("Europe/Paris"), JUL)).toBeNull();
    for (const now of [JAN, JUL]) {
      expect(describeRegionMismatch(store, pc("Europe/London"), now)).toEqual({
        countryDiffers: false,
        offsetDiffers: true,
      });
    }
  });

  it("reads the store clock with DST", () => {
    const zone = storeClockZone({ countryCode: "FR", timezone: "1" }, "Asia/Seoul", JUL);
    expect(storeClock(zone, JUL).minutes).toBe(5 * 60); // 03:00 UTC
  });

  it.each([
    ["KR", "9", 540],
    [null, "9", 540],
    ["CN", "8", 480],
    ["SG", "8", 480],
    [null, "-2.5", -150], // DST offset, but no country to narrow to
    ["SG", "-2.5", -150], // DST offset, but no zone of the country has it
  ])("%s %s keeps the fixed offset", (countryCode, timezone, minutes) => {
    for (const now of [JAN, JUL]) {
      expect(resolveStoreRegion({ countryCode, timezone }, now)?.clockZoneId).toBeUndefined();
      expect(storeClockZone({ countryCode, timezone }, "Europe/Paris", now)).toEqual({ kind: "offset", minutes });
    }
  });

  it("US -7 stays ambiguous", () => {
    for (const now of [JAN, JUL]) {
      const region = resolveStoreRegion({ countryCode: "US", timezone: "-7" }, now)!;
      expect(region.timeZoneId).toBeNull();
      expect(region.ambiguousZoneIds).toContain("America/Phoenix");
      expect(region.clockZoneId).toBeUndefined();
    }
  });
});
