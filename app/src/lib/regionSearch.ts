/**
 * Search behind the country and time-zone pickers (`CountryCodeInput`, `TimeZoneCombobox`).
 *
 * Text is compared after `foldSearchText`: accents stripped, lower-cased, punctuation, `_` and
 * runs of whitespace collapsed to one space — so "SAO-PAULO", "são paulo" and "Sao_Paulo" are the
 * same, and "New_York" matches "new york". Hangul is compared as composed syllables.
 *
 * A country is found by its ISO code, its Korean, English and Chinese names (all, whatever the UI
 * language), its ISO English name and a few everyday aliases (`COUNTRY_ALIASES`). A time zone is
 * found by its country (so typing just "미국" lists every US zone), its city in Korean
 * (`timeZoneCityKo.ts`) or English, its IANA id, or its current offset ("UTC+9", "+5:30").
 */
import { COUNTRIES, type Country } from "./countries";
import { getOffsetMinutes, TIME_ZONE_OPTIONS, type TimeZoneOption } from "./time";
import { TIME_ZONE_CITY_KO } from "./timeZoneCityKo";

/** Lower-cased, accent-free, punctuation and whitespace collapsed to single spaces. */
export function foldSearchText(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .normalize("NFC")
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, " ")
    .trim();
}

/** Other names people type for a country, beyond its Korean/English/ISO names. Keep it small. */
export const COUNTRY_ALIASES: Readonly<Record<string, readonly string[]>> = {
  KR: ["Korea", "South Korea", "Republic of Korea", "한국", "남한"],
  US: ["USA", "United States", "United States of America", "America", "미합중국"],
  GB: ["UK", "Britain", "Great Britain", "England", "영국", "잉글랜드"],
  AE: ["UAE", "Emirates"],
  CN: ["PRC"],
  TW: ["대만"],
};

/** The legacy catalog's countries: listed before the rest when the match is equally good. */
const POPULAR_COUNTRIES = ["KR", "US", "JP", "CN", "GB", "DE", "FR"];

// Lower is better. A city/name rank is never 0: that is only for an exact country code.
const EXACT_CODE = 0;
const EXACT = 1;
const PREFIX = 2;
const WORD_PREFIX = 3;
const SUBSTRING = 4;

/** Best rank of `needle` (folded, non-blank) against folded `candidates`, or `null` for no match. */
function rankAgainst(needle: string, candidates: readonly string[]): number | null {
  let best: number | null = null;
  for (const candidate of candidates) {
    const rank =
      candidate === needle
        ? EXACT
        : candidate.startsWith(needle)
          ? PREFIX
          : ` ${candidate}`.includes(` ${needle}`)
            ? WORD_PREFIX
            : candidate.includes(needle)
              ? SUBSTRING
              : null;
    if (rank !== null && (best === null || rank < best)) {
      best = rank;
    }
  }
  return best;
}

function displayNames(language: string): Intl.DisplayNames | undefined {
  try {
    return new Intl.DisplayNames([language], { type: "region" });
  } catch {
    return undefined;
  }
}

/** The UI language whose country names a label shows first; Korean for anything not English or Chinese. */
function nameLanguage(language: string): "ko" | "en" | "zh" {
  const lower = language.toLowerCase();
  return lower.startsWith("en") ? "en" : lower.startsWith("zh") ? "zh" : "ko";
}

interface CountryEntry {
  country: Country;
  ko: string;
  en: string;
  zh: string;
  /** Folded names and aliases (not the code). */
  terms: string[];
  order: number;
}

/**
 * Built per search (≈500 cheap `Intl` lookups) rather than cached, so a runtime without
 * `Intl.DisplayNames` falls back to the ISO English name for every name.
 */
function buildCountryIndex(): Map<string, CountryEntry> {
  const ko = displayNames("ko");
  const en = displayNames("en");
  const zh = displayNames("zh-CN");
  const nameOf = (names: Intl.DisplayNames | undefined, country: Country) => {
    const name = names?.of(country.code);
    return name && name !== country.code ? name : country.name;
  };
  const index = new Map<string, CountryEntry>();
  COUNTRIES.forEach((country, position) => {
    const koName = nameOf(ko, country);
    const enName = nameOf(en, country);
    const zhName = nameOf(zh, country);
    const popular = POPULAR_COUNTRIES.indexOf(country.code);
    index.set(country.code, {
      country,
      ko: koName,
      en: enName,
      zh: zhName,
      terms: [koName, enName, zhName, country.name, ...(COUNTRY_ALIASES[country.code] ?? [])].map(foldSearchText),
      order: popular >= 0 ? popular : POPULAR_COUNTRIES.length + position,
    });
  });
  return index;
}

function countryRank(needle: string, entry: CountryEntry): number | null {
  const code = entry.country.code.toLowerCase();
  if (needle === code) {
    return EXACT_CODE;
  }
  const rank = rankAgainst(needle, entry.terms);
  return code.startsWith(needle) ? Math.min(rank ?? PREFIX, PREFIX) : rank;
}

/** UI-language name first, then English (Korean for an English UI); the second is dropped when identical. */
function countryNames(entry: CountryEntry, language: string): string[] {
  const ui = nameLanguage(language);
  const [first, second] = ui === "en" ? [entry.en, entry.ko] : [entry[ui], entry.en];
  return first === second ? [first] : [first, second];
}

export interface CountrySuggestion {
  code: string;
  /** The name in the UI language (Korean unless the UI is English or Chinese). */
  name: string;
  /** `"대한민국 / South Korea / KR"` — English first for an English UI. */
  label: string;
}

/**
 * Countries matching `query`, best match first: exact code, exact name or alias, name prefix (or
 * code prefix), word prefix, substring. Ties — and a blank query, which lists every country — put
 * the legacy catalog's countries (KR, US, JP, CN, GB, DE, FR) first, then code order.
 */
export function searchCountries(query: string, language: string): CountrySuggestion[] {
  const needle = foldSearchText(query);
  const ranked: Array<{ entry: CountryEntry; rank: number }> = [];
  for (const entry of buildCountryIndex().values()) {
    const rank = needle === "" ? 0 : countryRank(needle, entry);
    if (rank !== null) {
      ranked.push({ entry, rank });
    }
  }
  return ranked
    .sort((a, b) => a.rank - b.rank || a.entry.order - b.entry.order)
    .map(({ entry }) => {
      const names = countryNames(entry, language);
      return { code: entry.country.code, name: names[0], label: [...names, entry.country.code].join(" / ") };
    });
}

/** `"UTC+9"`, `"UTC-3:30"`, `"UTC+5:45"`, `"UTC+0"`. */
export function formatCompactOffset(offsetMinutes: number): string {
  const sign = offsetMinutes < 0 ? "-" : "+";
  const absolute = Math.abs(offsetMinutes);
  const minutes = absolute % 60;
  return `UTC${sign}${Math.floor(absolute / 60)}${minutes ? `:${String(minutes).padStart(2, "0")}` : ""}`;
}

/** `"UTC+9"`, `"+9"`, `"gmt-3:30"`, `"+0530"` → minutes; anything else → `null`. */
function parseOffsetQuery(query: string): number | null {
  const match = /^(?:utc|gmt)?\s*([+\-−])\s*(\d{1,2})(?::?(\d{2}))?$/i.exec(query.trim());
  if (!match) {
    return null;
  }
  const minutes = Number(match[2]) * 60 + Number(match[3] ?? 0);
  return match[1] === "+" ? minutes : -minutes;
}

/** The English city of a zone id: its last part, plus a US sub-region ("Knox, Indiana"). */
function englishCity(timeZoneId: string): string {
  const parts = timeZoneId.split("/").slice(1).map((part) => part.replaceAll("_", " "));
  const city = parts[parts.length - 1] ?? timeZoneId;
  return parts.length > 1 && parts[0] !== "Argentina" ? `${city}, ${parts[0]}` : city;
}

const ZONE_COUNT_BY_COUNTRY = (() => {
  const counts = new Map<string, number>();
  for (const option of TIME_ZONE_OPTIONS) {
    counts.set(option.countryCode, (counts.get(option.countryCode) ?? 0) + 1);
  }
  return counts;
})();

export interface TimeZoneSuggestion {
  timeZoneId: string;
  countryCode: string;
  /** `"대한민국 · 서울 (UTC+9)"`; just `"싱가포르 (UTC+8)"` for a single-zone country. */
  label: string;
}

function zoneLabel(option: TimeZoneOption, country: CountryEntry | undefined, language: string, now: Date): string {
  const ui = nameLanguage(language);
  const countryName = country ? country[ui] : option.countryCode;
  // Cities are only translated to Korean; English and Chinese labels use the English city.
  const city = ui === "ko" ? (TIME_ZONE_CITY_KO[option.timeZoneId] ?? englishCity(option.timeZoneId)) : englishCity(option.timeZoneId);
  const offset = formatCompactOffset(getOffsetMinutes(option.timeZoneId, now));
  const showCity = (ZONE_COUNT_BY_COUNTRY.get(option.countryCode) ?? 0) > 1 && foldSearchText(city) !== foldSearchText(countryName);
  return showCity ? `${countryName} · ${city} (${offset})` : `${countryName} (${offset})`;
}

/** The picker label of one zone id (see `TimeZoneSuggestion.label`), or `null` if it is not in the catalog. */
export function timeZoneLabel(timeZoneId: string, language: string, now: Date): string | null {
  const option = TIME_ZONE_OPTIONS.find((candidate) => candidate.timeZoneId === timeZoneId);
  return option ? zoneLabel(option, buildCountryIndex().get(option.countryCode), language, now) : null;
}

/**
 * Catalog zones matching `query`, best match first. A zone ranks by the best of its country
 * (code, names, aliases), its city (Korean and English) and its IANA id; an offset query
 * ("UTC+9", "+9") instead lists the zones at that offset right now. Ties — and a blank query,
 * which lists every zone — put `currentCountry`'s zones first, then catalog order (the ten legacy
 * zones, then the rest by country code).
 */
export function searchTimeZones(
  query: string,
  { language, currentCountry, now }: { language: string; currentCountry?: string; now: Date },
): TimeZoneSuggestion[] {
  const countries = buildCountryIndex();
  const needle = foldSearchText(query);
  const offset = parseOffsetQuery(query);

  const ranked: Array<{ option: TimeZoneOption; rank: number; current: boolean; order: number }> = [];
  TIME_ZONE_OPTIONS.forEach((option, order) => {
    const country = countries.get(option.countryCode);
    let rank: number | null;
    if (needle === "") {
      rank = 0;
    } else if (offset !== null) {
      rank = getOffsetMinutes(option.timeZoneId, now) === offset ? EXACT : null;
    } else {
      const cityTerms = [
        TIME_ZONE_CITY_KO[option.timeZoneId] ?? "",
        englishCity(option.timeZoneId),
        option.timeZoneId.split("/").pop() ?? "",
        option.timeZoneId,
      ].map(foldSearchText);
      const ranks = [rankAgainst(needle, cityTerms), country ? countryRank(needle, country) : null].filter(
        (value): value is number => value !== null,
      );
      rank = ranks.length > 0 ? Math.min(...ranks) : null;
    }
    if (rank !== null) {
      ranked.push({ option, rank, current: option.countryCode === currentCountry, order });
    }
  });

  return ranked
    .sort((a, b) => a.rank - b.rank || Number(b.current) - Number(a.current) || a.order - b.order)
    .map(({ option }) => ({
      timeZoneId: option.timeZoneId,
      countryCode: option.countryCode,
      label: zoneLabel(option, countries.get(option.countryCode), language, now),
    }));
}
