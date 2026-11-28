import { describe, expect, it } from "vitest";
import {
  formatBadgeClock,
  formatBadgeTime,
  formatCurrentTime,
  getOptionsForCountry,
  localizedCountryName,
  findByTimeZoneIdOrDefault,
  normalizeCountryCodeOrDefault,
  TIME_ZONE_OPTIONS,
  timeZoneOptionLabel,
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

  it("formatCurrentTime: defaults to the English catalog name when no language is given", () => {
    const winterUtc = new Date(Date.UTC(2026, 0, 15, 6, 30, 45));

    expect(formatCurrentTime("Asia/Seoul", winterUtc, dstLabel)).toContain("KR Korea");
  });

  it("formatCurrentTime/formatBadgeTime: localize the country name for ko, keep en unchanged", () => {
    const winterUtc = new Date(Date.UTC(2026, 0, 15, 6, 30, 45));
    const koName = localizedCountryName(TIME_ZONE_OPTIONS[0], "ko");

    expect(formatCurrentTime("Asia/Seoul", winterUtc, dstLabel, "ko")).toContain(`KR ${koName}`);
    expect(formatCurrentTime("Asia/Seoul", winterUtc, dstLabel, "en")).toContain("KR Korea");
    expect(formatBadgeTime("Asia/Seoul", winterUtc, dstLabel, "ko")).toContain(`KR ${koName}`);
  });
});

describe("localizedCountryName", () => {
  const korea = TIME_ZONE_OPTIONS[0];

  it("keeps the catalog's English name for en", () => {
    expect(localizedCountryName(korea, "en")).toBe("Korea");
  });

  it("uses Intl.DisplayNames for ko", () => {
    expect(localizedCountryName(korea, "ko")).toBe(
      new Intl.DisplayNames(["ko"], { type: "region" }).of("KR"),
    );
  });

  it("falls back to the catalog name if Intl.DisplayNames is unavailable", () => {
    const original = Intl.DisplayNames;
    // @ts-expect-error — simulating a runtime without Intl.DisplayNames (e.g. no full ICU).
    delete Intl.DisplayNames;
    try {
      expect(localizedCountryName(korea, "ko")).toBe("Korea");
    } finally {
      // @ts-expect-error — restoring the deleted global.
      Intl.DisplayNames = original;
    }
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
  it("returns the four legacy US zones first, Eastern first, then the other tzdata US zones", () => {
    const ids = getOptionsForCountry("us").map((option) => option.timeZoneId);

    expect(ids.slice(0, 4)).toEqual(["America/New_York", "America/Chicago", "America/Denver", "America/Los_Angeles"]);
    expect(ids).toContain("America/Anchorage");
    expect(ids).toContain("Pacific/Honolulu");
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("returns a tzdata zone for countries outside the legacy ten", () => {
    expect(getOptionsForCountry("SG").map((option) => option.timeZoneId)).toEqual(["Asia/Singapore"]);
    expect(getOptionsForCountry("cn")[0].timeZoneId).toBe("Asia/Shanghai");
  });

  it("returns an empty array for a two-letter code the catalog has no zone for", () => {
    expect(getOptionsForCountry("ZZ")).toEqual([]);
    // Bouvet Island is an ISO country with no zone.tab zone.
    expect(getOptionsForCountry("BV")).toEqual([]);
  });

  it("returns the single KR zone for an empty code", () => {
    const options = getOptionsForCountry("");

    expect(options.map((option) => option.timeZoneId)).toEqual(["Asia/Seoul"]);
  });
});

describe("TIME_ZONE_OPTIONS", () => {
  it("starts with the ten legacy zones in their original order", () => {
    expect(TIME_ZONE_OPTIONS.slice(0, 10).map((option) => option.timeZoneId)).toEqual([
      "Asia/Seoul",
      "America/New_York",
      "America/Chicago",
      "America/Denver",
      "America/Los_Angeles",
      "Asia/Tokyo",
      "Asia/Shanghai",
      "Europe/London",
      "Europe/Berlin",
      "Europe/Paris",
    ]);
  });

  it("lists every zone once, each one a zone Intl accepts", () => {
    const ids = TIME_ZONE_OPTIONS.map((option) => option.timeZoneId);

    expect(ids.length).toBeGreaterThan(400);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) {
      expect(() => new Intl.DateTimeFormat("en-US", { timeZone: id })).not.toThrow();
    }
  });

  it("keeps the legacy names and uses the city as the name of the other zones", () => {
    expect(findByTimeZoneIdOrDefault("asia/singapore")).toEqual({
      countryCode: "SG",
      displayName: "Singapore",
      timeZoneId: "Asia/Singapore",
    });
    expect(findByTimeZoneIdOrDefault("America/Argentina/Buenos_Aires").displayName).toBe("Argentina / Buenos Aires");
    expect(findByTimeZoneIdOrDefault("Not/AZone").timeZoneId).toBe("Asia/Seoul");
  });
});

describe("timeZoneOptionLabel", () => {
  it("keeps the legacy labels exactly as before", () => {
    expect(timeZoneOptionLabel(findByTimeZoneIdOrDefault("America/New_York"), "en")).toBe("US Eastern");
    expect(timeZoneOptionLabel(findByTimeZoneIdOrDefault("Asia/Shanghai"), "en")).toBe("CN China");
    expect(timeZoneOptionLabel(findByTimeZoneIdOrDefault("America/New_York"), "ko")).toBe(
      `US ${new Intl.DisplayNames(["ko"], { type: "region" }).of("US")}`,
    );
  });

  it("names only the country for a country's single zone", () => {
    const singapore = findByTimeZoneIdOrDefault("Asia/Singapore");

    expect(timeZoneOptionLabel(singapore, "en")).toBe("SG Singapore");
    expect(timeZoneOptionLabel(singapore, "ko")).toBe(`SG ${new Intl.DisplayNames(["ko"], { type: "region" }).of("SG")}`);
  });

  it("adds the English city for the other zones of a multi-zone country", () => {
    const anchorage = findByTimeZoneIdOrDefault("America/Anchorage");
    const usKo = new Intl.DisplayNames(["ko"], { type: "region" }).of("US");

    expect(timeZoneOptionLabel(anchorage, "ko")).toBe(`US ${usKo} · Anchorage`);
    expect(timeZoneOptionLabel(anchorage, "en")).toBe("US United States · Anchorage");
    expect(timeZoneOptionLabel(findByTimeZoneIdOrDefault("Asia/Urumqi"), "en")).toBe("CN China · Urumqi");
  });

  it("localizedCountryName gives the country, not the city, for non-legacy zones in English", () => {
    expect(localizedCountryName(findByTimeZoneIdOrDefault("America/Anchorage"), "en")).toBe("United States");
  });
});
