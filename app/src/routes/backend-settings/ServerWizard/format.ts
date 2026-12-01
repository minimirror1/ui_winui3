import { formatDateTime } from "@/lib/format";
import { searchCountries } from "@/lib/regionSearch";
import type { Created } from "./machine";

type Translate = (key: string, options?: Record<string, unknown>) => string;

/** Where the setup wizard lives (`?step=edit|key|devices` picks a mode). */
export const WIZARD_PATH = "/setup/server/connect";

/** The wizard's centred column; the 설정 page puts its title and tabs in the same column on the wizard route (t19-c27b). */
export const WIZARD_COLUMN = "mx-auto w-full max-w-3xl";

/** A saved-progress timestamp for "{{date}}에 … 단계까지". */
export function formatSavedAt(savedAt: number, language: string): string {
  return formatDateTime(savedAt, language);
}

/** The UI-language name of a country code (`KR` → `대한민국`), or the code itself. */
export function countryName(code: string, language: string): string {
  const found = searchCountries(code, language).find((country) => country.code === code);
  return found ? found.name : code;
}

// How each digit is read (영 일 이 삼 사 오 육 칠 팔 구): `true` = takes 으로.
const DIGIT_EURO = [true, false, false, true, false, false, true, false, false, false];

/**
 * The Korean particle `으로` or `로` to put after a user-supplied name
 * (`{{pc}}{{pcEuro}}` instead of a literal `(으)로`). Hangul with a final consonant
 * other than ㄹ, a Latin consonant or 영/삼/육 → `으로`; Hangul without one or ㄹ,
 * a Latin vowel (a e i o u y) or the other digits → `로`; anything else → `으로`.
 */
export function euroParticle(name: string): string {
  const last = name.trimEnd().slice(-1);
  const code = last.charCodeAt(0);
  if (code >= 0xac00 && code <= 0xd7a3) {
    const final = (code - 0xac00) % 28;
    return final === 0 || final === 8 ? "로" : "으로";
  }
  if (/[0-9]/.test(last)) {
    return DIGIT_EURO[Number(last)] ? "으로" : "로";
  }
  if (/[a-z]/i.test(last)) {
    return /[aeiouy]/i.test(last) ? "로" : "으로";
  }
  return "으로";
}

/** What 등록하기 already created, for the "이미 만들어진 항목(…)" note. */
export function keptList(created: Created, t: Translate): string {
  const parts: string[] = [];
  if (created.storeId) {
    parts.push(t("RegWizard_Commit_Kept_store"));
  }
  if (created.pcId) {
    parts.push(t("RegWizard_Commit_Kept_pc"));
  }
  const objects = Object.keys(created.objectIds).length;
  if (objects > 0) {
    parts.push(t("RegWizard_Commit_Kept_objects", { count: objects }));
  }
  return parts.join(", ");
}

/** `n분 전`-style text for an epoch-ms timestamp. */
export function relativeTime(at: number, now: number, t: Translate): string {
  const minutes = Math.floor(Math.max(0, now - at) / 60_000);
  if (minutes < 1) {
    return t("RegStatus_JustNow");
  }
  if (minutes < 60) {
    return t("RegStatus_MinutesAgo", { count: minutes });
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return t("RegStatus_HoursAgo", { count: hours });
  }
  return t("RegStatus_DaysAgo", { count: Math.floor(hours / 24) });
}
