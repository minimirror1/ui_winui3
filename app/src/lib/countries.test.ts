import { describe, expect, it } from "vitest";
import { COUNTRIES, isValidCountryCode, parseCountryCode, searchCountries } from "./countries";
import { TIME_ZONE_OPTIONS } from "./time";

describe("COUNTRIES — the ISO 3166-1 alpha-2 list", () => {
  it("has 249 unique two-letter upper-case codes with a name each", () => {
    expect(COUNTRIES).toHaveLength(249);
    expect(new Set(COUNTRIES.map((country) => country.code)).size).toBe(249);
    for (const country of COUNTRIES) {
      expect(country.code).toMatch(/^[A-Z]{2}$/);
      expect(country.name.trim()).not.toBe("");
      expect(country.name).toBe(country.name.trim());
    }
  });

  it("is in code order", () => {
    const codes = COUNTRIES.map((country) => country.code);

    expect(codes).toEqual([...codes].sort());
  });

  it("only holds codes the runtime's CLDR data knows as regions (no typo'd or invented code)", () => {
    const regions = new Intl.DisplayNames(["en"], { type: "region", fallback: "none" });

    const unknown = COUNTRIES.filter((country) => regions.of(country.code) === undefined);

    expect(unknown).toEqual([]);
  });

  it("holds no user-assigned code (AA, QM–QZ, XA–XZ, ZZ) and no exceptional reservation", () => {
    const codes = new Set(COUNTRIES.map((country) => country.code));
    const userAssigned = [
      "AA",
      ..."MNOPQRSTUVWXYZ".split("").map((letter) => `Q${letter}`),
      ..."ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("").map((letter) => `X${letter}`),
      "ZZ",
    ];

    const reservations = ["UK", "EU", "EZ", "UN", "AC", "CP", "DG", "EA", "IC", "TA"];

    expect(userAssigned.filter((code) => codes.has(code))).toEqual([]);
    expect(reservations.filter((code) => codes.has(code))).toEqual([]);
  });
});

describe("parseCountryCode / isValidCountryCode — the strict allowlist", () => {
  it("accepts KR, US and TH", () => {
    for (const code of ["KR", "US", "TH"]) {
      expect(parseCountryCode(code)).toBe(code);
      expect(isValidCountryCode(code)).toBe(true);
    }
  });

  it("accepts either case and surrounding whitespace, returning the canonical code", () => {
    expect(parseCountryCode("kr")).toBe("KR");
    expect(parseCountryCode("Us")).toBe("US");
    expect(parseCountryCode("  th\t")).toBe("TH");
  });

  it("accepts every code on the list", () => {
    for (const country of COUNTRIES) {
      expect(parseCountryCode(country.code)).toBe(country.code);
    }
  });

  it("covers the country of every PING time-zone catalog entry (picking a zone saves that code)", () => {
    for (const option of TIME_ZONE_OPTIONS) {
      expect(isValidCountryCode(option.countryCode)).toBe(true);
    }
  });

  it("rejects ZZ, XX and K1", () => {
    for (const code of ["ZZ", "XX", "K1"]) {
      expect(parseCountryCode(code)).toBeNull();
      expect(isValidCountryCode(code)).toBe(false);
    }
  });

  it("rejects other unassigned or malformed text — and never falls back to KR", () => {
    for (const text of ["", " ", "K", "KOR", "K R", "1K", "UK", "EU", "XK", "AA", "QM", "한국", "ＫＲ"]) {
      expect(parseCountryCode(text)).toBeNull();
    }
  });
});

describe("searchCountries", () => {
  it("lists every country, in code order, for a blank query", () => {
    expect(searchCountries("", "en").map((s) => s.code)).toEqual(COUNTRIES.map((c) => c.code));
    expect(searchCountries("   ", "en")).toHaveLength(249);
  });

  it("puts the exact code first, then codes that start with the query, then names", () => {
    const codes = searchCountries("kr", "en").map((suggestion) => suggestion.code);

    expect(codes[0]).toBe("KR");
    expect(codes).toContain("UA"); // Ukraine — "kr" inside the name
    expect(searchCountries("u", "en").slice(0, 3).map((s) => s.code)).toEqual(["UA", "UG", "UM"]);
  });

  it("finds a country by part of its English name, case-insensitively", () => {
    expect(searchCountries("THAIL", "en")[0]).toMatchObject({ code: "TH" });
    expect(searchCountries("united st", "en").map((s) => s.code)).toContain("US");
  });

  it("finds a country by its ISO English name even when the UI is in another language", () => {
    expect(searchCountries("Korea, Republic", "ko")[0]).toMatchObject({ code: "KR" });
  });

  it("is accent-insensitive", () => {
    expect(searchCountries("cote d", "en")[0]).toMatchObject({ code: "CI" });
    expect(searchCountries("turkiye", "en").map((s) => s.code)).toContain("TR");
    expect(searchCountries("curacao", "en").map((s) => s.code)).toContain("CW");
  });

  it("shows and matches the UI-language name (Intl.DisplayNames)", () => {
    const koName = new Intl.DisplayNames(["ko"], { type: "region" }).of("TH")!;

    const results = searchCountries(koName, "ko");

    expect(results[0]).toEqual({ code: "TH", name: koName });
    expect(searchCountries(koName.slice(0, 1), "ko").map((s) => s.code)).toContain("TH");
  });

  it("matches nothing for text that names no country", () => {
    for (const query of ["xx", "k1", "qqq", "한국한국"]) {
      expect(searchCountries(query, "en")).toEqual([]);
    }
  });

  it("falls back to the ISO English name where Intl.DisplayNames is unavailable", () => {
    const original = Intl.DisplayNames;
    // @ts-expect-error — simulating a runtime without Intl.DisplayNames (e.g. no full ICU).
    delete Intl.DisplayNames;
    try {
      expect(searchCountries("thailand", "ko")[0]).toEqual({ code: "TH", name: "Thailand" });
    } finally {
      // @ts-expect-error — restoring the deleted global.
      Intl.DisplayNames = original;
    }
  });
});
