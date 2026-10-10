import { describe, expect, it } from "vitest";
import {
  formatBadgeClock,
  formatBadgeTime,
  formatCurrentTime,
  getOptionsForCountry,
  normalizeCountryCodeOrDefault,
} from "./time";

/** Port of `TimeSyncDisplayFormatterTests.cs`. */
describe("time formatter", () => {
  const dstLabel = "서머타임 적용 중";

  it("formatCurrentTime: US Eastern summer includes country, offset and DST", () => {
    const summerUtc = new Date(Date.UTC(2026, 6, 15, 6, 30, 45));

    const text = formatCurrentTime("America/New_York", summerUtc, dstLabel);

    expect(text).toContain("2026-07-15 02:30:45");
    expect(text).toContain("US Eastern");
    expect(text).toContain("UTC-04:00");
    expect(text).toContain(dstLabel);
  });

  it("formatCurrentTime: Korea winter includes country but no DST", () => {
    const winterUtc = new Date(Date.UTC(2026, 0, 15, 6, 30, 45));

    const text = formatCurrentTime("Asia/Seoul", winterUtc, dstLabel);

    expect(text).toContain("2026-01-15 15:30:45");
    expect(text).toContain("KR Korea");
    expect(text).toContain("UTC+09:00");
    expect(text).not.toContain(dstLabel);
  });

  it("formatCurrentTime: US Eastern winter has no DST label", () => {
    const winterUtc = new Date(Date.UTC(2026, 0, 15, 6, 30, 45));

    const text = formatCurrentTime("America/New_York", winterUtc, dstLabel);

    expect(text).toContain("2026-01-15 01:30:45");
    expect(text).toContain("UTC-05:00");
    expect(text).not.toContain(dstLabel);
  });

  it("formatCurrentTime: unknown time zone id falls back to Seoul", () => {
    const utcNow = new Date(Date.UTC(2026, 8, 4, 3, 0, 0));

    const text = formatCurrentTime("Not/AZone", utcNow, dstLabel);

    expect(text).toContain("KR Korea");
    expect(text).toContain("UTC+09:00");
  });

  it("formatBadgeTime: includes country, time, offset and DST, without the date", () => {
    const summerUtc = new Date(Date.UTC(2026, 6, 15, 6, 30, 45));

    const text = formatBadgeTime("America/New_York", summerUtc, dstLabel);

    expect(text).toContain("US Eastern");
    expect(text).toContain("02:30:45");
    expect(text).toContain("UTC-04:00");
    expect(text).toContain(dstLabel);
    expect(text).not.toContain("2026");
  });

  it("formatBadgeClock: only HH:mm:ss, no zone name, offset or date", () => {
    const summerUtc = new Date(Date.UTC(2026, 6, 15, 6, 30, 45));

    const text = formatBadgeClock("America/New_York", summerUtc);

    expect(text).toBe("02:30:45");
  });
});

/** Port of `PingTimeZoneCatalogTests.cs` — `NormalizeCountryCodeOrDefault`/`GetOptionsForCountry`. */
describe("normalizeCountryCodeOrDefault", () => {
  it("upper-cases a lower-case two-letter code", () => {
    expect(normalizeCountryCodeOrDefault("us")).toBe("US");
  });

  it("falls back to KR for a three-letter code", () => {
    expect(normalizeCountryCodeOrDefault("USA")).toBe("KR");
  });

  it("falls back to KR for an empty code", () => {
    expect(normalizeCountryCodeOrDefault("")).toBe("KR");
  });

  it("falls back to KR when one character isn't a letter", () => {
    expect(normalizeCountryCodeOrDefault("U1")).toBe("KR");
  });
});

describe("getOptionsForCountry", () => {
  it("returns the four US zones in catalog order, Eastern first", () => {
    const options = getOptionsForCountry("us");

    expect(options.map((option) => option.timeZoneId)).toEqual([
      "America/New_York",
      "America/Chicago",
      "America/Denver",
      "America/Los_Angeles",
    ]);
  });

  it("returns an empty array for a two-letter code the catalog has no zone for", () => {
    expect(getOptionsForCountry("ZZ")).toEqual([]);
  });

  it("returns the single KR zone for an empty code", () => {
    const options = getOptionsForCountry("");

    expect(options.map((option) => option.timeZoneId)).toEqual(["Asia/Seoul"]);
  });
});
