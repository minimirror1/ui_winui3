import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import en from "./en.json";
import ko from "./ko.json";
import { isSupportedLanguage, localeTag, type SupportedLanguage } from "./languages";
import zh from "./zh.json";

/**
 * Port of `Infrastructure/LocalizationService.cs` + `Strings/*\/Resources.resw` (129 keys).
 * Keys keep their resw names verbatim (including the `.Text`/`.Header` suffixes x:Uid bound to)
 * so later screens can port 1:1 without a renaming pass — `keySeparator`/`nsSeparator` are off so
 * i18next treats those dots literally instead of as nesting.
 */
export {
  SUPPORTED_LANGUAGES,
  isSupportedLanguage,
  localeTag,
  toManualLanguage,
  type ManualLanguage,
  type SupportedLanguage,
} from "./languages";

const LANGUAGE_STORAGE_KEY = "acc:language";

export function readStoredLanguage(): SupportedLanguage {
  const stored = localStorage.getItem(LANGUAGE_STORAGE_KEY);
  return stored !== null && isSupportedLanguage(stored) ? stored : "ko";
}

/** WCAG 3.1.1: screen readers (Narrator) pick the voice from `<html lang>`. */
function setDocumentLanguage(lng: SupportedLanguage) {
  if (typeof document !== "undefined") {
    document.documentElement.lang = localeTag(lng);
  }
}

const initialLanguage = readStoredLanguage();
setDocumentLanguage(initialLanguage);

void i18n.use(initReactI18next).init({
  resources: {
    ko: { translation: ko },
    en: { translation: en },
    zh: { translation: zh },
  },
  lng: initialLanguage,
  fallbackLng: "ko",
  keySeparator: false,
  nsSeparator: false,
  interpolation: { escapeValue: false },
});

i18n.on("languageChanged", (lng) => {
  if (isSupportedLanguage(lng)) {
    localStorage.setItem(LANGUAGE_STORAGE_KEY, lng);
    setDocumentLanguage(lng);
  }
});

export default i18n;
