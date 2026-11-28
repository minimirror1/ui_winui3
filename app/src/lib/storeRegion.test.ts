import { describe, expect, it } from "vitest";
import { describeRegionMismatch, parseStoreTimeZone, resolveStoreRegion } from "./storeRegion";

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

  it("offset matching is date-aware (DST)", () => {
    expect(resolveStoreRegion({ timezone: "-5" }, NOV)).toEqual({
      countryCode: "US",
      timeZoneId: "America/New_York",
      offsetMinutes: -300,
    });
    expect(resolveStoreRegion({ timezone: "-5" }, JUL)).toEqual({
      countryCode: "US",
      timeZoneId: "America/Chicago",
      offsetMinutes: -300,
    });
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
    const store = resolveStoreRegion({ countryCode: "US", timezone: "-5" }, NOV)!;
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
    const store = resolveStoreRegion({ timezone: "-4" }, JUL)!;
    const eastern = { countryCode: "US", timeZoneId: "America/New_York" };
    expect(describeRegionMismatch(store, eastern, JUL)).toBeNull();
    expect(describeRegionMismatch({ ...store }, eastern, NOV)).toEqual({ countryDiffers: false, offsetDiffers: true });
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
