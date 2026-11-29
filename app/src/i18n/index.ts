import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import en from "./en.json";
import ko from "./ko.json";

/**
 * Port of `Infrastructure/LocalizationService.cs` + `Strings/*\/Resources.resw` (129 keys).
 * Keys keep their resw names verbatim (including the `.Text`/`.Header` suffixes x:Uid bound to)
 * so later screens can port 1:1 without a renaming pass — `keySeparator`/`nsSeparator` are off so
 * i18next treats those dots literally instead of as nesting.
 */
export const SUPPORTED_LANGUAGES = ["ko", "en"] as const;
export type SupportedLanguage = (typeof SUPPORTED_LANGUAGES)[number];

const LANGUAGE_STORAGE_KEY = "acc:language";

export function readStoredLanguage(): SupportedLanguage {
  const stored = localStorage.getItem(LANGUAGE_STORAGE_KEY);
  return stored === "en" ? "en" : "ko";
}

/** WCAG 3.1.1: screen readers (Narrator) pick the voice from `<html lang>`. */
function setDocumentLanguage(lng: string) {
  if (typeof document !== "undefined") {
    document.documentElement.lang = lng;
  }
}

const initialLanguage = readStoredLanguage();
setDocumentLanguage(initialLanguage);

void i18n.use(initReactI18next).init({
  resources: {
    ko: { translation: ko },
    en: { translation: en },
  },
  lng: initialLanguage,
  fallbackLng: "ko",
  keySeparator: false,
  nsSeparator: false,
  interpolation: { escapeValue: false },
});

i18n.on("languageChanged", (lng) => {
  if (lng === "ko" || lng === "en") {
    localStorage.setItem(LANGUAGE_STORAGE_KEY, lng);
    setDocumentLanguage(lng);
  }
});

export default i18n;
