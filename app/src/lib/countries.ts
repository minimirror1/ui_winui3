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
