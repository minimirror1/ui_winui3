import countryData from "@/data/iso3166-1-alpha-2.json";

/**
 * The ISO 3166-1 alpha-2 country list — all 249 officially assigned codes and nothing else (no
 * user-assigned `ZZ`/`XX`, no exceptional reservations such as `UK`/`EU`).
 *
 * `data/iso3166-1-alpha-2.json` is the single source of truth: `acc-core::country` embeds the very
 * same file with `include_str!`, so the allowlist the UI offers and the one the Rust commands
 * enforce cannot drift apart.
 */
export interface Country {
  /** Upper-case alpha-2 code, e.g. `"KR"`. */
  code: string;
  /** ISO English short name, e.g. `"Korea, Republic of"`. */
  name: string;
}

export const COUNTRIES: readonly Country[] = countryData;

const CODES: ReadonlySet<string> = new Set(COUNTRIES.map((country) => country.code));

/**
 * `acc_core::country::parse_country_code` — the strict allowlist check behind every country input.
 * Surrounding whitespace is ignored and either case is accepted; what is left must be exactly two
 * ASCII letters that appear in the list. Returns the canonical upper-case code, or `null` for
 * anything else (blank included). Unlike `time.ts`'s `normalizeCountryCodeOrDefault` it never
 * falls back to KR.
 */
export function parseCountryCode(input: string): string | null {
  const trimmed = input.trim();
  if (!/^[A-Za-z]{2}$/.test(trimmed)) {
    return null;
  }
  const code = trimmed.toUpperCase();
  return CODES.has(code) ? code : null;
}

export function isValidCountryCode(input: string): boolean {
  return parseCountryCode(input) !== null;
}

export interface CountrySuggestion {
  code: string;
  /** `Intl.DisplayNames` region name for the UI language, or the ISO English name without one. */
  name: string;
}

/**
 * Countries matching `query`, best match first: the exact code, codes starting with the query,
 * names starting with it, then names containing it. Names are matched in the UI language *and* in
 * ISO English, case- and accent-insensitively (`cote` finds `Côte d'Ivoire`). A blank query lists
 * every country in code order; ties keep code order too.
 */
export function searchCountries(query: string, language: string): CountrySuggestion[] {
  const nameOf = createCountryNamer(language);
  const needle = fold(query.trim());

  const ranked: Array<{ suggestion: CountrySuggestion; rank: number }> = [];
  for (const country of COUNTRIES) {
    const name = nameOf(country);
    const rank = needle === "" ? 0 : matchRank(needle, country, name);
    if (rank !== null) {
      ranked.push({ suggestion: { code: country.code, name }, rank });
    }
  }
  return ranked.sort((a, b) => a.rank - b.rank).map((entry) => entry.suggestion);
}

function matchRank(needle: string, country: Country, localizedName: string): number | null {
  const code = country.code.toLowerCase();
  if (code === needle) {
    return 0;
  }
  if (code.startsWith(needle)) {
    return 1;
  }
  const names = [fold(localizedName), fold(country.name)];
  if (names.some((name) => name.startsWith(needle))) {
    return 2;
  }
  return names.some((name) => name.includes(needle)) ? 3 : null;
}

/** Lower-cases and strips accents. NFKD also maps full-width Latin and compatibility jamo. */
function fold(text: string): string {
  return text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
}

/**
 * One `Intl.DisplayNames` per search rather than per country. Falls back to the ISO English name
 * where the runtime has no region data (same fallback as `time.ts`'s `localizedCountryName`).
 */
function createCountryNamer(language: string): (country: Country) => string {
  let displayNames: Intl.DisplayNames | undefined;
  try {
    displayNames = new Intl.DisplayNames([language], { type: "region" });
  } catch {
    displayNames = undefined;
  }
  return (country) => {
    const localized = displayNames?.of(country.code);
    return localized && localized !== country.code ? localized : country.name;
  };
}
