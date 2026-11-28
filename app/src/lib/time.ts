/**
 * Port of `Core/Protocol/TimeSyncDisplayFormatter.cs` (+ the `PingTimeZoneCatalog` it reads from
 * `Core/Protocol/PingTimeSettings.cs`). The Rust side (`acc-core::timezone`) stopped short of this
 * formatter — see its module doc — so it is ported straight to TypeScript instead, using `Intl`
 * (already IANA-zone aware) rather than pulling in a timezone library.
 *
 * The catalog starts with the ten legacy zones — the same ten, in the same order, as the C#
 * `Options` array and `acc-core::timezone::OPTIONS` — followed by every other tzdata zone
 * (`timeZoneData.ts`), so a store region such as Asia/Singapore can be applied. The backend
 * accepts any IANA id chrono-tz knows (`timezone::normalize_time_zone_id`).
 */

import { TIME_ZONE_DATA } from "./timeZoneData";

export interface TimeZoneOption {
  countryCode: string;
  displayName: string;
  timeZoneId: string;
}

/** `PingTimeZoneCatalog.DefaultTimeZoneId`. */
export const DEFAULT_TIME_ZONE_ID = "Asia/Seoul";

/** `PingTimeZoneCatalog.Options`, in its original order. */
const LEGACY_TIME_ZONE_OPTIONS: readonly TimeZoneOption[] = [
  { countryCode: "KR", displayName: "Korea", timeZoneId: "Asia/Seoul" },
  { countryCode: "US", displayName: "Eastern", timeZoneId: "America/New_York" },
  { countryCode: "US", displayName: "Central", timeZoneId: "America/Chicago" },
  { countryCode: "US", displayName: "Mountain", timeZoneId: "America/Denver" },
  { countryCode: "US", displayName: "Pacific", timeZoneId: "America/Los_Angeles" },
  { countryCode: "JP", displayName: "Japan", timeZoneId: "Asia/Tokyo" },
  { countryCode: "CN", displayName: "China", timeZoneId: "Asia/Shanghai" },
  { countryCode: "GB", displayName: "United Kingdom", timeZoneId: "Europe/London" },
  { countryCode: "DE", displayName: "Germany", timeZoneId: "Europe/Berlin" },
  { countryCode: "FR", displayName: "France", timeZoneId: "Europe/Paris" },
];

const LEGACY_TIME_ZONE_IDS = new Set(LEGACY_TIME_ZONE_OPTIONS.map((option) => option.timeZoneId));

/**
 * The full catalog: the ten legacy zones first (so a country's first zone — `getOptionsForCountry`
 * — is unchanged for them: US → New York, CN → Shanghai), then every other tzdata zone by country
 * code and zone.tab order, with its city as `displayName`.
 */
export const TIME_ZONE_OPTIONS: readonly TimeZoneOption[] = [
  ...LEGACY_TIME_ZONE_OPTIONS,
  ...TIME_ZONE_DATA.filter((entry) => !LEGACY_TIME_ZONE_IDS.has(entry.timeZoneId)).map((entry) => ({
    countryCode: entry.countryCode,
    displayName: entry.label,
    timeZoneId: entry.timeZoneId,
  })),
];

/** Countries with more than one zone in the catalog — their picker labels name the city too. */
const MULTI_ZONE_COUNTRIES = (() => {
  const counts = new Map<string, number>();
  for (const option of TIME_ZONE_OPTIONS) {
    counts.set(option.countryCode, (counts.get(option.countryCode) ?? 0) + 1);
  }
  return new Set([...counts].filter(([, count]) => count > 1).map(([code]) => code));
})();

/** The city part of a zone id — `"America/Argentina/Buenos_Aires"` → `"Argentina / Buenos Aires"`. */
export function timeZoneCity(timeZoneId: string): string {
  return timeZoneId.split("/").slice(1).join(" / ").replaceAll("_", " ");
}

/** `PingTimeZoneCatalog.FindByTimeZoneIdOrDefault` — unknown or blank ids fall back to Seoul. */
export function findByTimeZoneIdOrDefault(timeZoneId?: string | null): TimeZoneOption {
  const id = timeZoneId ?? "";
  const match = TIME_ZONE_OPTIONS.find((option) => option.timeZoneId.toLowerCase() === id.toLowerCase());
  return match ?? TIME_ZONE_OPTIONS.find((option) => option.timeZoneId === DEFAULT_TIME_ZONE_ID)!;
}

/** `PingTimeZoneCatalog.DefaultCountryCode`. */
export const DEFAULT_COUNTRY_CODE = "KR";

/** `PingTimeZoneCatalog.NormalizeCountryCodeOrDefault` — two ASCII letters upper-cased, else KR. */
export function normalizeCountryCodeOrDefault(countryCode: string): string {
  if (/^[A-Za-z]{2}$/.test(countryCode)) {
    return countryCode.toUpperCase();
  }
  return DEFAULT_COUNTRY_CODE;
}

/** `PingTimeZoneCatalog.GetOptionsForCountry` — case-insensitive, blank/invalid codes read as KR. */
export function getOptionsForCountry(countryCode: string): TimeZoneOption[] {
  const normalized = normalizeCountryCodeOrDefault(countryCode);
  return TIME_ZONE_OPTIONS.filter((option) => option.countryCode.toLowerCase() === normalized.toLowerCase());
}

/**
 * For the ten legacy zones `option.displayName` is the catalog's English name (what English
 * output keeps showing verbatim). For any other UI language — and for every non-legacy zone,
 * whose `displayName` is only its city — prefer `Intl.DisplayNames`'s localized region name (e.g.
 * "대한민국" for `ko`, "Singapore" for `en`), falling back to `displayName` if the runtime lacks
 * the data.
 */
export function localizedCountryName(option: TimeZoneOption, language: string): string {
  if (language.toLowerCase().startsWith("en") && LEGACY_TIME_ZONE_IDS.has(option.timeZoneId)) {
    return option.displayName;
  }
  try {
    return new Intl.DisplayNames([language], { type: "region" }).of(option.countryCode) ?? option.displayName;
  } catch {
    return option.displayName;
  }
}

/**
 * The time-zone picker's option text without the offset: `"US 미국"` / `"US Eastern"` for the ten
 * legacy zones (unchanged), `"SG 싱가포르"` for a country's only zone, and `"US 미국 · Anchorage"`
 * for the other zones of a multi-zone country.
 */
export function timeZoneOptionLabel(option: TimeZoneOption, language: string): string {
  const country = `${option.countryCode} ${localizedCountryName(option, language)}`;
  if (LEGACY_TIME_ZONE_IDS.has(option.timeZoneId) || !MULTI_ZONE_COUNTRIES.has(option.countryCode)) {
    return country;
  }
  return `${country} · ${timeZoneCity(option.timeZoneId)}`;
}

/** `PingTimePayloadFactory.FormatOffset` — `"UTC+09:00"`, `"UTC-04:00"`. */
export function formatOffset(utcOffsetMinutes: number): string {
  const sign = utcOffsetMinutes < 0 ? "-" : "+";
  const absolute = Math.abs(utcOffsetMinutes);
  const hours = Math.floor(absolute / 60);
  const minutes = absolute % 60;
  return `UTC${sign}${pad2(hours)}:${pad2(minutes)}`;
}

/**
 * `TimeSyncDisplayFormatter.FormatCurrentTime` — `"2026-07-15 02:30:45 (US Eastern, UTC-04:00 ·
 * DST active)"`. `language` defaults to `"en"` so existing callers keep the English country name
 * unchanged; pass the active i18n language to localize it (`localizedCountryName`).
 */
export function formatCurrentTime(
  timeZoneId: string | null | undefined,
  utcNow: Date,
  dstActiveLabel: string,
  language = "en",
): string {
  return format(timeZoneId, utcNow, dstActiveLabel, true, language);
}

/** `TimeSyncDisplayFormatter.FormatBadgeTime` — same, without the leading date. */
export function formatBadgeTime(
  timeZoneId: string | null | undefined,
  utcNow: Date,
  dstActiveLabel: string,
  language = "en",
): string {
  return format(timeZoneId, utcNow, dstActiveLabel, false, language);
}

/** `"HH:mm:ss"` in `timeZoneId`, with no zone/offset/DST text — the title-bar clock chip's visible form. */
export function formatBadgeClock(timeZoneId: string | null | undefined, utcNow: Date): string {
  const option = findByTimeZoneIdOrDefault(timeZoneId);
  return localDateTimeParts(option.timeZoneId, utcNow).time;
}

/** `"2026-07-15 02:30:45"` in `timeZoneId` — no zone label, no offset. `TimeSyncCard`'s last-sync line. */
export function formatLocalDateTime(timeZoneId: string | null | undefined, date: Date): string {
  const option = findByTimeZoneIdOrDefault(timeZoneId);
  const { date: datePart, time } = localDateTimeParts(option.timeZoneId, date);
  return `${datePart} ${time}`;
}

function format(
  timeZoneId: string | null | undefined,
  utcNow: Date,
  dstActiveLabel: string,
  includeDate: boolean,
  language: string,
): string {
  const option = findByTimeZoneIdOrDefault(timeZoneId);
  const country = `${option.countryCode} ${localizedCountryName(option, language)}`;
  const offset = formatOffset(getOffsetMinutes(option.timeZoneId, utcNow));
  const dstSuffix = isDaylightSavingTime(option.timeZoneId, utcNow) ? ` · ${dstActiveLabel}` : "";
  const { date, time } = localDateTimeParts(option.timeZoneId, utcNow);

  return includeDate
    ? `${date} ${time} (${country}, ${offset}${dstSuffix})`
    : `${country} ${time} (${offset}${dstSuffix})`;
}

/** Offset (in minutes, DST included) between `timeZoneId`'s local clock and UTC at `date`. */
export function getOffsetMinutes(timeZoneId: string, date: Date): number {
  const parts = partsOf(timeZoneId, date);
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  return Math.round((asUtc - date.getTime()) / 60_000);
}

/**
 * The standard (non-DST) offset is the smaller of a January and a July sample in `date`'s UTC
 * year — whichever half of the year a zone observes DST in — and DST is active whenever the
 * current offset is larger than that baseline.
 */
function isDaylightSavingTime(timeZoneId: string, date: Date): boolean {
  const year = date.getUTCFullYear();
  const january = getOffsetMinutes(timeZoneId, new Date(Date.UTC(year, 0, 1)));
  const july = getOffsetMinutes(timeZoneId, new Date(Date.UTC(year, 6, 1)));
  const standardOffset = Math.min(january, july);
  return getOffsetMinutes(timeZoneId, date) > standardOffset;
}

function localDateTimeParts(timeZoneId: string, date: Date): { date: string; time: string } {
  const parts = partsOf(timeZoneId, date);
  return {
    date: `${parts.year}-${pad2(parts.month)}-${pad2(parts.day)}`,
    time: `${pad2(parts.hour)}:${pad2(parts.minute)}:${pad2(parts.second)}`,
  };
}

interface LocalParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function partsOf(timeZoneId: string, date: Date): LocalParts {
  let formatter = formatterCache.get(timeZoneId);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: timeZoneId,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formatterCache.set(timeZoneId, formatter);
  }

  const raw: Record<string, string> = {};
  for (const part of formatter.formatToParts(date)) {
    raw[part.type] = part.value;
  }

  return {
    year: Number(raw.year),
    month: Number(raw.month),
    day: Number(raw.day),
    hour: Number(raw.hour),
    minute: Number(raw.minute),
    second: Number(raw.second),
  };
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}
