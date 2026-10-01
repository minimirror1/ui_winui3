import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { settingsPatch } from "@/ipc/settings";
import { useThemeStore, type ThemeSetting } from "@/stores/themeStore";
import { Field } from "./Field";

/** `SettingsViewModel.Languages` — code is the full locale `app-settings.json` stores. */
const LANGUAGE_OPTIONS: { code: string; shortCode: "ko" | "en"; nameKey: string }[] = [
  { code: "ko-KR", shortCode: "ko", nameKey: "Language_Korean" },
  { code: "en-US", shortCode: "en", nameKey: "Language_English" },
];

const THEME_OPTIONS: { value: ThemeSetting; labelKey: string }[] = [
  { value: "Default", labelKey: "Theme_Default" },
  { value: "Light", labelKey: "Theme_Light" },
  { value: "Dark", labelKey: "Theme_Dark" },
];

/**
 * Port of the App section (`SettingsPage.xaml:253-291`) — theme, language, and the serial
 * monitor "open" shortcut. No `ThemeRestartRequested` dialog: the intentional UX change
 * (`docs/migration-status.md` §5) is that `useApplyTheme` re-themes every surface immediately,
 * so there is nothing to restart for.
 *
 * Language is still primarily `localStorage`-driven (`i18n/index.ts`, read at app start before
 * any Tauri call could resolve) — this just adds persisting the choice into `app-settings.json`
 * alongside it, for whenever a later phase reads settings at boot.
 */
export function AppSection() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const theme = useThemeStore((state) => state.theme);
  const setTheme = useThemeStore((state) => state.setTheme);

  const currentLanguage =
    LANGUAGE_OPTIONS.find((option) => option.shortCode === i18n.language)?.code ?? "ko-KR";

  const handleLanguageChange = (code: string) => {
    const option = LANGUAGE_OPTIONS.find((candidate) => candidate.code === code);
    if (!option) {
      return;
    }
    void i18n.changeLanguage(option.shortCode);
    void settingsPatch({ language: option.code }).catch(() => {
      // No Tauri backend — i18n has already switched; nothing left to persist.
    });
  };

  return (
    <section className="space-y-4 rounded-lg border border-[hsl(var(--border))] p-4">
      <h2 className="text-sm font-semibold">{t("Section_App.Text")}</h2>

      <Field label={t("Theme_Header.Header")}>
        <Select
          aria-label={t("Theme_Header.Header")}
          value={theme}
          onChange={(event) => setTheme(event.target.value as ThemeSetting)}
        >
          {THEME_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {t(option.labelKey)}
            </option>
          ))}
        </Select>
      </Field>

      <Field label={t("Language_Header.Header")}>
        <Select
          aria-label={t("Language_Header.Header")}
          value={currentLanguage}
          onChange={(event) => handleLanguageChange(event.target.value)}
        >
          {LANGUAGE_OPTIONS.map((option) => (
            <option key={option.code} value={option.code}>
              {t(option.nameKey)}
            </option>
          ))}
        </Select>
      </Field>

      <Field label={t("SerialMonitor_Header.Header")}>
        <Button type="button" onClick={() => navigate("/serial-monitor")}>
          {t("SerialMonitor_OpenButton")}
        </Button>
      </Field>
    </section>
  );
}
