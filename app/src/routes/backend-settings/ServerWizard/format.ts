import { searchCountries } from "@/lib/countries";
import type { Created } from "./machine";

type Translate = (key: string, options?: Record<string, unknown>) => string;

/** Where the setup wizard lives (`?step=edit|key|devices` picks a mode). */
export const WIZARD_PATH = "/setup/server/connect";

/** A saved-progress timestamp for "{{date}}에 … 단계까지". */
export function formatSavedAt(savedAt: number, language: string): string {
  return new Date(savedAt).toLocaleString(language, { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

/** The UI-language name of a country code (`KR` → `대한민국`), or the code itself. */
export function countryName(code: string, language: string): string {
  const found = searchCountries(code, language).find((country) => country.code === code);
  return found ? found.name : code;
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
