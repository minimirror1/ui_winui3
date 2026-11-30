/**
 * UI languages and their locale tags. Kept free of i18next side effects so formatting helpers in
 * `lib/` can import it without initializing i18n.
 */
export const SUPPORTED_LANGUAGES = ["ko", "en", "zh"] as const;
export type SupportedLanguage = (typeof SUPPORTED_LANGUAGES)[number];

export function isSupportedLanguage(language: string): language is SupportedLanguage {
  return (SUPPORTED_LANGUAGES as readonly string[]).includes(language);
}

/** BCP-47 tag for `<html lang>` and every `Intl` API; `zh` is Simplified Chinese (China). */
const LOCALE_TAGS: Record<SupportedLanguage, string> = { ko: "ko", en: "en", zh: "zh-CN" };

/** The locale tag of a UI language; anything else (already a tag, e.g. `"en-US"`) is passed through. */
export function localeTag(language: string): string {
  return isSupportedLanguage(language) ? LOCALE_TAGS[language] : language;
}

/**
 * Languages the manual is written in — every UI language has its own manual. Guides still fall
 * back to English for `zh` (`toGuideLanguage` in `manual/guides.ts`).
 */
export type ManualLanguage = SupportedLanguage;

export function toManualLanguage(language: string): ManualLanguage {
  return isSupportedLanguage(language) ? language : "ko";
}
