import { useTranslation } from "react-i18next";
import type { SupportedLanguage } from "@/i18n";

/** `i18n.language` is `ko`/`en` in this app, but narrows defensively to `ko` for anything else. */
export function useManualLang(): SupportedLanguage {
  const { i18n } = useTranslation();
  return i18n.language === "en" ? "en" : "ko";
}
