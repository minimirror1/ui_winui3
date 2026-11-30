import { useEffect } from "react";
import i18n, { SUPPORTED_LANGUAGES, type SupportedLanguage } from "@/i18n";
import { getAppSettings } from "@/ipc/settings";

/**
 * Port of `App.xaml.cs:32` — `localizationService.SetLanguage(settingsService.Language);`, run
 * immediately after settings load so the persisted `app-settings.json` `language` field (not
 * `localStorage`) is the actual boot source of truth for the UI language.
 *
 * Maps the stored full locale (`"ko-KR"`, `"en-US"`, `"zh-CN"`, ...) onto one of the supported short
 * codes by primary subtag; anything that is not a supported language falls back to Korean, which
 * matches both `AppSettings::default().language` (`"ko-KR"`) and `i18n`'s `fallbackLng: "ko"`.
 *
 * No Tauri backend (tests / web preview) leaves the `localStorage`-seeded language from
 * `i18n/index.ts` in place — `getAppSettings()` is swallowed below. `i18n/index.ts`'s
 * `languageChanged` handler then writes whatever this hook settles on back into `localStorage`,
 * so the next cold start already paints in the right language before this IPC call resolves.
 */
export function useBootLanguage(): void {
  useEffect(() => {
    void (async () => {
      const settings = await getAppSettings().catch(() => null);
      if (!settings) {
        return;
      }

      const target = toSupportedLanguage(settings.language);
      if (target !== i18n.language) {
        void i18n.changeLanguage(target);
      }
    })();
  }, []);
}

/** Exported for unit testing — primary-subtag mapping, case-insensitive. */
export function toSupportedLanguage(language: string): SupportedLanguage {
  const primarySubtag = language.split("-")[0]?.toLowerCase();
  return SUPPORTED_LANGUAGES.find((candidate) => candidate === primarySubtag) ?? "ko";
}
