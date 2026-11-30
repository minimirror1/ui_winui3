import { useTranslation } from "react-i18next";
import { toManualLanguage, type ManualLanguage } from "@/i18n";

/** The manual's language for the current UI language — English for a UI language with no manual yet (zh). */
export function useManualLang(): ManualLanguage {
  const { i18n } = useTranslation();
  return toManualLanguage(i18n.language);
}
