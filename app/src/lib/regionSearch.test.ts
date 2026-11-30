import { describe, expect, it } from "vitest";
import { COUNTRIES } from "./countries";
import {
  COUNTRY_ALIASES,
  foldSearchText,
  formatCompactOffset,
  searchCountries,
  searchTimeZones,
  timeZoneLabel,
} from "./regionSearch";
import { getOffsetMinutes } from "./time";

// January: no DST in the northern hemisphere (New York UTC-5), southern summer.
const JAN = new Date(Date.UTC(2026, 0, 15, 12));
const JUL = new Date(Date.UTC(2026, 6, 15, 12));

const codes = (query: string, language = "ko") => searchCountries(query, language).map((s) => s.code);
const zones = (query: string, options: { language?: string; currentCountry?: string; now?: Date } = {}) =>
  searchTimeZones(query, { language: options.language ?? "ko", currentCountry: options.currentCountry, now: options.now ?? JAN });
const zoneIds = (query: string, options?: Parameters<typeof zones>[1]) => zones(query, options).map((z) => z.timeZoneId);

describe("foldSearchText", () => {
  it("drops accents and case, and collapses punctuation, underscores and spaces", () => {
    for (const text of ["são paulo", "Sao Paulo", "SAO-PAULO", "Sao_Paulo", "  são   paulo  "]) {
      expect(foldSearchText(text)).toBe("sao paulo");
    }
    expect(foldSearchText("New_York")).toBe(foldSearchText("new york"));
    expect(foldSearchText("Côte d’Ivoire")).toBe("cote d ivoire");
  });

  it("compares Hangul as composed syllables, whichever form it was typed in", () => {
    expect(foldSearchText("서울".normalize("NFD"))).toBe("서울");
    expect(foldSearchText("대한민국")).toBe("대한민국");
  });
});

describe("searchCountries", () => {
  it("finds Korea by its Korean name, a prefix of it, or an alias", () => {
    expect(codes("대한민국")[0]).toBe("KR");
    expect(codes("대한")[0]).toBe("KR");
    expect(codes("한국")[0]).toBe("KR");
    expect(codes("korea")[0]).toBe("KR");
    expect(codes("South Korea")[0]).toBe("KR");
    expect(codes("korea")).toContain("KP");
  });

  it("finds a country by its English name whatever the UI language", () => {
    expect(codes("japan", "ko")[0]).toBe("JP");
    expect(codes("JAPAN", "ko")[0]).toBe("JP");
    expect(codes("THAIL", "en")[0]).toBe("TH");
    expect(codes("united st", "en")).toContain("US");
    expect(codes("Korea, Republic", "ko")[0]).toBe("KR"); // the ISO English name
  });

  it("knows the alias table: USA / United States / 미국, UK / Britain / 영국", () => {
    for (const query of ["USA", "usa", "United States", "미국", "america"]) {
      expect(codes(query)[0]).toBe("US");
    }
    for (const query of ["UK", "Britain", "영국", "England"]) {
      expect(codes(query)[0]).toBe("GB");
    }
    for (const [code, aliases] of Object.entries(COUNTRY_ALIASES)) {
      expect(COUNTRIES.some((country) => country.code === code)).toBe(true);
      for (const alias of aliases) {
        expect(codes(alias)).toContain(code);
      }
    }
  });

  it("is accent- and case-insensitive", () => {
    expect(codes("cote d", "en")[0]).toBe("CI");
    expect(codes("turkiye", "en")).toContain("TR");
    expect(codes("CURACAO", "en")).toContain("CW");
  });

  it("ranks the exact code first, then exact name, name prefix, word prefix, substring", () => {
    expect(codes("kr")[0]).toBe("KR");
    expect(codes("kr", "en")).toContain("UA"); // Ukraine — "kr" inside the name
    expect(codes("in")[0]).toBe("IN"); // exact code beats "India"/"Indonesia" prefixes
    expect(codes("guinea", "en")[0]).toBe("GN"); // exact name before Guinea-Bissau / Equatorial Guinea
    const guinea = codes("guinea", "en");
    expect(guinea.indexOf("GW")).toBeLessThan(guinea.indexOf("GQ")); // name prefix before word prefix
    const states = codes("states", "en");
    expect(states[0]).toBe("US"); // word prefix, popular first
  });

  it("puts the legacy popular countries first among equal matches, and for a blank query", () => {
    expect(codes("").slice(0, 7)).toEqual(["KR", "US", "JP", "CN", "GB", "DE", "FR"]);
    expect(codes("")).toHaveLength(249);
    expect(codes("u", "en").slice(0, 2)).toEqual(["US", "GB"]);
  });

  it("labels each country with both names and the code, UI language first", () => {
    expect(searchCountries("KR", "ko")[0]).toEqual({ code: "KR", name: "대한민국", label: "대한민국 / South Korea / KR" });
    expect(searchCountries("KR", "en")[0]).toEqual({ code: "KR", name: "South Korea", label: "South Korea / 대한민국 / KR" });
    expect(searchCountries("japan", "ko")[0].label).toBe("일본 / Japan / JP");
    expect(searchCountries("KR", "zh")[0]).toEqual({ code: "KR", name: "韩国", label: "韩国 / South Korea / KR" });
  });

  it("finds a country by its Chinese name and labels zones in Chinese with English cities", () => {
    expect(codes("日本", "zh")[0]).toBe("JP");
    expect(codes("新加坡", "ko")[0]).toBe("SG");
    expect(zones("美国", { language: "zh" })[0].label).toMatch(/^美国 · New York \(UTC-[45]\)$/);
  });

  it("matches nothing for text that names no country", () => {
    for (const query of ["xx", "k1", "qqq", "한국한국"]) {
      expect(searchCountries(query, "en")).toEqual([]);
    }
  });

  it("falls back to the ISO English name where Intl.DisplayNames is unavailable (one name, no duplicate)", () => {
    const original = Intl.DisplayNames;
    // @ts-expect-error — simulating a runtime without Intl.DisplayNames (e.g. no full ICU).
    delete Intl.DisplayNames;
    try {
      expect(searchCountries("thailand", "ko")[0]).toEqual({ code: "TH", name: "Thailand", label: "Thailand / TH" });
    } finally {
      // @ts-expect-error — restoring the deleted global.
      Intl.DisplayNames = original;
    }
  });
});

describe("formatCompactOffset", () => {
  it("drops zero minutes and padding", () => {
    expect(formatCompactOffset(540)).toBe("UTC+9");
    expect(formatCompactOffset(-300)).toBe("UTC-5");
    expect(formatCompactOffset(330)).toBe("UTC+5:30");
    expect(formatCompactOffset(-210)).toBe("UTC-3:30");
    expect(formatCompactOffset(345)).toBe("UTC+5:45");
    expect(formatCompactOffset(0)).toBe("UTC+0");
  });
});

describe("timeZoneLabel", () => {
  it("combines country, city and a DST-aware offset", () => {
    expect(timeZoneLabel("Asia/Seoul", "ko", JAN)).toBe("대한민국 (UTC+9)");
    expect(timeZoneLabel("America/New_York", "ko", JAN)).toBe("미국 · 뉴욕 (UTC-5)");
    expect(timeZoneLabel("America/New_York", "ko", JUL)).toBe("미국 · 뉴욕 (UTC-4)");
    expect(timeZoneLabel("America/New_York", "en", JAN)).toBe("United States · New York (UTC-5)");
    expect(timeZoneLabel("Asia/Kolkata", "ko", JAN)).toBe("인도 (UTC+5:30)");
    expect(timeZoneLabel("America/Indiana/Knox", "en", JAN)).toBe("United States · Knox, Indiana (UTC-6)");
    expect(timeZoneLabel("America/Argentina/Buenos_Aires", "en", JAN)).toBe("Argentina · Buenos Aires (UTC-3)");
    expect(timeZoneLabel("Not/AZone", "ko", JAN)).toBeNull();
  });

  it("shows only the country for a single-zone country or a city named like it", () => {
    expect(timeZoneLabel("Asia/Singapore", "ko", JAN)).toBe("싱가포르 (UTC+8)");
    expect(timeZoneLabel("Asia/Singapore", "en", JAN)).toBe("Singapore (UTC+8)");
    expect(timeZoneLabel("Asia/Tokyo", "ko", JAN)).toBe("일본 (UTC+9)");
  });

  it("names the city for every zone of a multi-zone country", () => {
    expect(timeZoneLabel("Asia/Shanghai", "ko", JAN)).toBe("중국 · 상하이 (UTC+8)");
    expect(timeZoneLabel("Australia/Sydney", "ko", JAN)).toBe("오스트레일리아 · 시드니 (UTC+11)");
  });
});

describe("searchTimeZones", () => {
  it("lists every zone of a country typed by name, code or alias — current country first", () => {
    const usOnly = (list: ReturnType<typeof zones>) => list.filter((z) => z.countryCode === "US").map((z) => z.timeZoneId);
    const us = usOnly(zones("미국"));
    expect(us.length).toBeGreaterThan(20);
    expect(zoneIds("미국").slice(0, us.length)).toEqual(us); // exact name before 미국령 버진아일랜드 etc.
    expect(us.slice(0, 4)).toEqual(["America/New_York", "America/Chicago", "America/Denver", "America/Los_Angeles"]);
    expect(zoneIds("United States").slice(0, us.length)).toEqual(us);
    expect(zoneIds("usa").slice(0, us.length)).toEqual(us);
    expect(zoneIds("us")[0]).toBe("America/New_York");
    expect(zoneIds("대한민국")).toEqual(["Asia/Seoul"]);
    expect(zoneIds("korea")).toEqual(["Asia/Seoul", "Asia/Pyongyang"]);
    expect(zoneIds("korea", { currentCountry: "KP" })).toEqual(["Asia/Seoul", "Asia/Pyongyang"]); // rank before country
  });

  it("finds a city by its Korean name", () => {
    expect(zoneIds("서울")[0]).toBe("Asia/Seoul");
    expect(zoneIds("도쿄")[0]).toBe("Asia/Tokyo");
    expect(zoneIds("뉴욕")[0]).toBe("America/New_York");
    expect(zoneIds("상파울루")[0]).toBe("America/Sao_Paulo");
  });

  it("finds a city by its English spelling, ignoring case, accents and underscores", () => {
    expect(zoneIds("new york")[0]).toBe("America/New_York");
    expect(zoneIds("NEW_YORK")[0]).toBe("America/New_York");
    expect(zoneIds("são paulo")[0]).toBe("America/Sao_Paulo");
    expect(zoneIds("sao paulo")[0]).toBe("America/Sao_Paulo");
    expect(zoneIds("Singapore")).toEqual(["Asia/Singapore"]);
    expect(zoneIds("싱가")).toEqual(["Asia/Singapore"]);
  });

  it("finds a zone by its IANA id", () => {
    expect(zoneIds("Asia/Seoul")).toEqual(["Asia/Seoul"]);
    expect(zoneIds("america/argentina/buenos")[0]).toBe("America/Argentina/Buenos_Aires");
  });

  it("lists the zones at an offset for UTC+9 / +9 / +5:30", () => {
    const nine = zoneIds("UTC+9");
    expect(nine).toEqual(expect.arrayContaining(["Asia/Seoul", "Asia/Tokyo", "Asia/Pyongyang"]));
    expect(nine.every((id) => getOffsetMinutes(id, JAN) === 540)).toBe(true);
    expect(zoneIds("+9")).toEqual(nine);
    expect(zoneIds("utc+5:30")).toContain("Asia/Kolkata");
    expect(zoneIds("UTC-5", { now: JAN })).toContain("America/New_York");
    expect(zoneIds("UTC-5", { now: JUL })).not.toContain("America/New_York");
  });

  it("lists every zone for a blank query, the current country's first, then the legacy ten", () => {
    const all = zoneIds("", { currentCountry: "US" });
    expect(all.length).toBeGreaterThan(400);
    expect(all.slice(0, 4)).toEqual(["America/New_York", "America/Chicago", "America/Denver", "America/Los_Angeles"]);
    expect(zoneIds("")[0]).toBe("Asia/Seoul");
    expect(zoneIds("", { currentCountry: "SG" }).slice(0, 2)).toEqual(["Asia/Singapore", "Asia/Seoul"]);
  });

  it("labels suggestions in the UI language", () => {
    expect(zones("new york", { language: "en" })[0].label).toBe("United States · New York (UTC-5)");
    expect(zones("도쿄")[0].label).toBe("일본 (UTC+9)");
  });

  it("matches nothing for nonsense", () => {
    expect(zones("qqqzzz")).toEqual([]);
  });
});
