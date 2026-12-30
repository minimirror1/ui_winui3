/**
 * Derives the PC's PING country / time zone (`pingCountryCode` + `pingTimeZoneId`, App tab) from
 * the assigned store's server-side info (`BackendStoreDetailDto.countryCode` / `.timezone`).
 *
 * The server stores `timezone` inconsistently: some stores hold an IANA id ("Asia/Seoul"), others a
 * bare offset in hours ("9" for LAB_4F). Both forms are accepted and mapped onto the
 * `TIME_ZONE_OPTIONS` catalog (the ten legacy zones, then every tzdata zone.tab zone) the settings
 * picker can actually apply.
 *
 * Pure functions only — no IPC, no React. Every offset comparison takes an explicit `now`, because
 * which catalog zone has a given offset depends on DST (US Eastern is UTC-5 in November but UTC-4
 * in July).
 */

import { findByTimeZoneIdOrDefault, getOffsetMinutes, TIME_ZONE_OPTIONS, type TimeZoneOption } from "./time";

export type ParsedStoreTimeZone = { kind: "iana"; id: string } | { kind: "offset"; minutes: number };

export interface StoreRegion {
  /** The store's own country (upper-cased) when valid, else the chosen catalog option's, else null. */
  countryCode: string | null;
  /** A `TIME_ZONE_OPTIONS` id the settings picker can apply, or null when the store's zone isn't in the catalog. */
  timeZoneId: string | null;
  /**
   * The store's UTC offset at the `now` passed to `resolveStoreRegion`, when the store actually
   * stated a time zone. Null when the store gave only a country (the zone is then a guess — e.g.
   * the first of four US zones — so its offset must not be treated as the store's).
   */
  offsetMinutes: number | null;
  /**
   * Set only when the store's bare offset could mean zones that keep different clocks during the
   * year (US "-7": Denver, Phoenix or Los Angeles). Lists those catalog ids; `timeZoneId` is then
   * null so nothing is applied on a guess.
   */
  ambiguousZoneIds?: string[];
  /**
   * Set only when a bare offset means one of the country's own DST clocks (FR "1"): the zone to
   * read the store on, since its real offset moves with the season. Same id as `timeZoneId`.
   */
  clockZoneId?: string;
}

/** UTC-12:00 … UTC+14:00, the range of real-world offsets. */
const MIN_OFFSET_MINUTES = -12 * 60;
const MAX_OFFSET_MINUTES = 14 * 60;

/**
 * Optional `UTC`/`GMT` prefix, optional sign, then either `HHMM` (exactly four digits) or `H`/`HH`
 * followed by an optional `:MM` or decimal fraction (`9.5` = 9h30m). Three-digit forms like `930`
 * are rejected as ambiguous.
 */
const OFFSET_PATTERN = /^(?:(?:UTC|GMT)\s*)?([+-])?(?:(\d{2})(\d{2})|(\d{1,2})(?::(\d{2})|(\.\d+))?)$/i;

/**
 * Parses the store's raw `timezone` field (whitespace-trimmed).
 *
 * - Numeric offsets: `"9"`, `"+9"`, `"-5"`, `"9.5"`, `"+09:00"`, `"-0330"`, `"UTC+9"`, `"GMT-3"`,
 *   `"UTC+05:30"` → `{ kind: "offset", minutes }`, limited to -12h…+14h.
 * - Anything else that `Intl.DateTimeFormat` accepts as a named zone → `{ kind: "iana", id }` with
 *   the runtime's canonical id (so `"asia/seoul"` → `"Asia/Seoul"`).
 * - Blank, garbage or out-of-range → null.
 */
export function parseStoreTimeZone(raw: string | null | undefined): ParsedStoreTimeZone | null {
  const text = (raw ?? "").trim();
  if (text === "") {
    return null;
  }

  // Offsets first: modern `Intl` also accepts "+09:00" as a zone, which must stay an offset.
  const match = OFFSET_PATTERN.exec(text);
  if (match) {
    return parseOffsetMatch(match);
  }

  // Named zones always start with a letter; this keeps junk like "+9h" away from `Intl`.
  if (!/^[A-Za-z]/.test(text)) {
    return null;
  }
  try {
    const id = new Intl.DateTimeFormat("en-US", { timeZone: text }).resolvedOptions().timeZone;
    return { kind: "iana", id };
  } catch {
    return null;
  }
}

function parseOffsetMatch(match: RegExpExecArray): ParsedStoreTimeZone | null {
  const [, sign, packedHours, packedMinutes, hoursText, minutesText, fraction] = match;
  const hours = Number(packedHours ?? hoursText);
  const minutes = Number(packedMinutes ?? minutesText ?? "0");
  if (minutes >= 60) {
    return null;
  }

  const magnitude = Math.round((hours + Number(fraction ?? "0")) * 60) + minutes;
  const total = sign === "-" ? -magnitude : magnitude;
  if (total < MIN_OFFSET_MINUTES || total > MAX_OFFSET_MINUTES) {
    return null;
  }
  // `|| 0` folds "-0" into 0.
  return { kind: "offset", minutes: total || 0 };
}

/** Intl's canonical spelling of a catalog id (ICU keeps old names: Asia/Kolkata → Asia/Calcutta). */
let canonicalCatalog: Map<string, TimeZoneOption> | null = null;

/** The catalog option whose id is `id` (as `parseStoreTimeZone` returns it, i.e. Intl-canonical). */
function findCatalogOption(id: string): TimeZoneOption | undefined {
  if (canonicalCatalog === null) {
    canonicalCatalog = new Map();
    for (const option of TIME_ZONE_OPTIONS) {
      const canonical = new Intl.DateTimeFormat("en-US", { timeZone: option.timeZoneId }).resolvedOptions().timeZone;
      if (!canonicalCatalog.has(canonical.toLowerCase())) {
        canonicalCatalog.set(canonical.toLowerCase(), option);
      }
    }
  }
  return canonicalCatalog.get(id.toLowerCase());
}

/** The catalog id `raw` names (Intl aliases included), or null — offsets and non-catalog zones are not one. */
export function catalogTimeZoneId(raw: string | null | undefined): string | null {
  const parsed = parseStoreTimeZone(raw);
  return parsed?.kind === "iana" ? (findCatalogOption(parsed.id)?.timeZoneId ?? null) : null;
}

const yearOffsetsCache = new Map<string, number[]>();

/** `timeZoneId`'s offset on the 1st and 15th of every month of `year` — enough to tell DST rules apart. */
function yearOffsets(timeZoneId: string, year: number): number[] {
  const key = `${year} ${timeZoneId}`;
  let offsets = yearOffsetsCache.get(key);
  if (!offsets) {
    offsets = Array.from({ length: 24 }, (_, i) =>
      getOffsetMinutes(timeZoneId, new Date(Date.UTC(year, i >> 1, i % 2 ? 15 : 1, 12))),
    );
    yearOffsetsCache.set(key, offsets);
  }
  return offsets;
}

/**
 * The catalog zones a bare offset could mean: every zone at that offset at some time of `year`,
 * narrowed to `country` when it has any (`inCountry`). `ambiguous` when they don't all keep the
 * same clock through the year, so the offset alone can't say which one the store is in.
 */
function offsetCandidates(minutes: number, country: string | null, year: number) {
  const all = TIME_ZONE_OPTIONS.filter((o) => yearOffsets(o.timeZoneId, year).includes(minutes));
  const local = all.filter((o) => o.countryCode === country);
  const zones = local.length > 0 ? local : all;
  const clocks = new Set(zones.map((o) => yearOffsets(o.timeZoneId, year).join()));
  return { zones, inCountry: local.length > 0, ambiguous: clocks.size > 1 };
}

/**
 * Maps a store's country + raw time zone onto the settings catalog.
 *
 * - IANA id in the catalog → that option, compared in Intl's canonical spelling so a zone.tab id
 *   and the older name ICU reports for it match (Asia/Kolkata ⇄ Asia/Calcutta). IANA id the
 *   catalog has no zone for (e.g. "UTC", "Etc/GMT-8" — not in zone.tab) → `timeZoneId` null,
 *   offset of that zone at `now`.
 * - Ambiguous numeric offset (`offsetCandidates`, over `now`'s UTC year) → `ambiguousZoneIds`, no
 *   `timeZoneId`, and only the store's own country.
 * - Numeric offset whose in-country candidates share a DST clock → the first of them in any season,
 *   as `clockZoneId` too; `offsetMinutes` is that zone's offset at `now` (FR "1" in July → Paris, 120).
 * - Any other numeric offset → catalog options with that offset at `now`; prefer one in the store's country,
 *   else the first candidate (catalog order — legacy zones first — so `"9"` without a country
 *   reads as Seoul and `"8"` as Shanghai). A country with no zone at that offset (`"9"` + SG)
 *   also falls back to the first candidate: the offset is what the clock needs, the country is
 *   reported as-is. No candidate → `timeZoneId` null, parsed offset kept.
 * - No usable time zone but a valid two-letter country with catalog options → the first option for
 *   that country, `offsetMinutes` null.
 * - Nothing usable → null.
 */
export function resolveStoreRegion(
  store: { countryCode?: string | null; timezone?: string | null },
  now: Date,
): StoreRegion | null {
  const storeCountry = validCountryCode(store.countryCode);
  const parsed = parseStoreTimeZone(store.timezone);

  if (parsed?.kind === "iana") {
    const option = findCatalogOption(parsed.id);
    return {
      countryCode: storeCountry ?? option?.countryCode ?? null,
      timeZoneId: option?.timeZoneId ?? null,
      offsetMinutes: getOffsetMinutes(parsed.id, now),
    };
  }

  if (parsed?.kind === "offset") {
    const year = now.getUTCFullYear();
    const { zones, inCountry, ambiguous } = offsetCandidates(parsed.minutes, storeCountry, year);
    if (ambiguous) {
      const ambiguousZoneIds = zones.map((o) => o.timeZoneId);
      return { countryCode: storeCountry, timeZoneId: null, offsetMinutes: parsed.minutes, ambiguousZoneIds };
    }
    // Matching the offset at `now` would pick another country's zone in the off season.
    if (inCountry && new Set(yearOffsets(zones[0].timeZoneId, year)).size > 1) {
      const { timeZoneId } = zones[0];
      const offsetMinutes = getOffsetMinutes(timeZoneId, now);
      return { countryCode: storeCountry, timeZoneId, offsetMinutes, clockZoneId: timeZoneId };
    }
    const candidates = TIME_ZONE_OPTIONS.filter((o) => getOffsetMinutes(o.timeZoneId, now) === parsed.minutes);
    const option: TimeZoneOption | undefined =
      candidates.find((o) => o.countryCode === storeCountry) ?? candidates[0];
    return {
      countryCode: storeCountry ?? option?.countryCode ?? null,
      timeZoneId: option?.timeZoneId ?? null,
      offsetMinutes: parsed.minutes,
    };
  }

  if (storeCountry !== null) {
    const option = TIME_ZONE_OPTIONS.find((o) => o.countryCode === storeCountry);
    if (option) {
      return { countryCode: storeCountry, timeZoneId: option.timeZoneId, offsetMinutes: null };
    }
  }

  return null;
}

/**
 * The zone whose clock the store is read on. An offset that means an in-country DST clock reads that
 * zone. An ambiguous offset takes the PC's PING zone when it is one of the candidates; otherwise the
 * store's own value stands. No usable store value → the PC's PING zone (null when that is unusable
 * too).
 */
export function storeClockZone(
  store: { countryCode?: string | null; timezone?: string | null },
  pcTimeZoneId: string | null | undefined,
  now: Date,
): ParsedStoreTimeZone | null {
  const pc = parseStoreTimeZone(pcTimeZoneId);
  const parsed = parseStoreTimeZone(store.timezone);
  if (!parsed) {
    return pc;
  }
  const region = resolveStoreRegion(store, now);
  if (region?.clockZoneId) {
    return { kind: "iana", id: region.clockZoneId };
  }
  const candidates = region?.ambiguousZoneIds;
  const pcZone = pc?.kind === "iana" ? findCatalogOption(pc.id)?.timeZoneId : undefined;
  return pcZone && candidates?.includes(pcZone) ? { kind: "iana", id: pcZone } : parsed;
}

/**
 * Compares the store's region with the PC's current PING settings. Returns null when nothing
 * differs (so a truthy result means "warn").
 *
 * - `countryDiffers`: the store has a country and it isn't the current one (case-insensitive).
 * - `offsetDiffers`: the store stated a time zone (`offsetMinutes` non-null) and the current zone's
 *   offset at `now` is different. Pass the same `now` used for `resolveStoreRegion`. Country-only
 *   regions never flag an offset — their zone is a guess (a US store with the PC on Pacific is fine).
 *   Neither do ambiguous offsets, which don't say what the store's clock reads. With a
 *   `clockZoneId` the store's offset is that zone's at this `now`.
 *
 * An unknown current zone id reads as Seoul, the same fallback the app's clocks use.
 */
export function describeRegionMismatch(
  store: StoreRegion,
  current: { countryCode: string; timeZoneId: string },
  now: Date,
): { countryDiffers: boolean; offsetDiffers: boolean } | null {
  const countryDiffers =
    store.countryCode !== null && store.countryCode.toUpperCase() !== current.countryCode.toUpperCase();

  let offsetDiffers = false;
  if (store.offsetMinutes !== null && !store.ambiguousZoneIds) {
    const currentOffset = getOffsetMinutes(findByTimeZoneIdOrDefault(current.timeZoneId).timeZoneId, now);
    const storeOffset = store.clockZoneId ? getOffsetMinutes(store.clockZoneId, now) : store.offsetMinutes;
    offsetDiffers = storeOffset !== currentOffset;
  }

  return countryDiffers || offsetDiffers ? { countryDiffers, offsetDiffers } : null;
}

/** Two ASCII letters, upper-cased; anything else (blank, "KOR", null) → null. No KR fallback. */
function validCountryCode(countryCode: string | null | undefined): string | null {
  const text = (countryCode ?? "").trim();
  return /^[A-Za-z]{2}$/.test(text) ? text.toUpperCase() : null;
}
