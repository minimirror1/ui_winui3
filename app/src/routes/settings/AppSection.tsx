import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { relaunch } from "@tauri-apps/plugin-process";
import { Button } from "@/components/ui/button";
import { Dialog, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { settingsPatch } from "@/ipc/settings";
import { useSerialMonitorStore } from "@/stores/serialMonitorStore";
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
 * monitor "open" shortcut. Theme changes also raise the `ThemeRestartRequested` prompt
 * (`SettingsPage.xaml.cs:101-160`, `SettingsViewModel.cs:339-344`): the view model applies the
 * theme immediately via `useThemeStore.setTheme` (the `MainWindow.ApplyTheme()` half, see
 * `useApplyTheme`) and only then asks whether to restart.
 *
 * Boot-time language now comes from `app-settings.json` (`shell/useBootLanguage`) rather than
 * `localStorage` alone; this section still persists a manual language change into
 * `app-settings.json` via `settingsPatch` so the next boot picks it up.
 */
export function AppSection() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const theme = useThemeStore((state) => state.theme);
  const setTheme = useThemeStore((state) => state.setTheme);
  const isDemoEnabled = useSerialMonitorStore((state) => state.isDemoEnabled);
  const setDemoEnabled = useSerialMonitorStore((state) => state.setDemoEnabled);

  // `restartPromptOpen` is a boolean, so setting it `true` while already `true` is already a
  // no-op re-render — this is the port of C#'s `_isThemeRestartDialogOpen` re-entrancy guard, a
  // second theme change cannot stack a second dialog on top of the first.
  const [restartPromptOpen, setRestartPromptOpen] = useState(false);
  const [restartError, setRestartError] = useState<string | null>(null);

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

  const handleThemeChange = (value: ThemeSetting) => {
    setTheme(value);
    setRestartPromptOpen(true);
  };

  const handleRestartNow = async () => {
    setRestartPromptOpen(false);
    try {
      await relaunch();
    } catch (err) {
      // `RestartApplicationAsync`'s catch — WinUI reports the detail and leaves the app running.
      // Unlike the C# version, there is no "did not return RestartPending" branch: `relaunch()`
      // either resolves (the process is going away) or rejects, which is this catch.
      setRestartError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <section className="space-y-4 rounded-lg border border-[hsl(var(--border))] p-4">
      <h2 className="text-sm font-semibold">{t("Section_App.Text")}</h2>

      <Field label={t("Theme_Header.Header")} description={t("Theme_Desc.Text")}>
        <Select
          aria-label={t("Theme_Header.Header")}
          value={theme}
          onChange={(event) => handleThemeChange(event.target.value as ThemeSetting)}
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

      <Field
        label={t("SerialMonitor_Header.Header")}
        description={t("SerialMonitor_Desc.Text")}
      >
        <Button type="button" aria-label={t("SerialMonitor_OpenButton")} onClick={() => navigate("/serial-monitor")}>
          {t("SerialMonitor_OpenButton")}
        </Button>
      </Field>

      <Field label={t(isDemoEnabled ? "SerialMonitor_Demo_On" : "SerialMonitor_Demo_Off")}>
        <Switch
          checked={isDemoEnabled}
          onCheckedChange={(enabled) => void setDemoEnabled(enabled).catch(() => undefined)}
          aria-label={t(isDemoEnabled ? "SerialMonitor_Demo_On" : "SerialMonitor_Demo_Off")}
        />
      </Field>

      <Dialog open={restartPromptOpen} onOpenChange={setRestartPromptOpen}>
        <DialogHeader>
          <DialogTitle>{t("ThemeRestart_Title")}</DialogTitle>
        </DialogHeader>

        <p className="text-sm text-[hsl(var(--muted-foreground))]">
          {t("ThemeRestart_Content")}
        </p>

        <DialogFooter>
          <Button variant="outline" onClick={() => setRestartPromptOpen(false)}>
            {t("ThemeRestartLater_Button")}
          </Button>
          <Button onClick={() => void handleRestartNow()}>
            {t("ThemeRestartNow_Button")}
          </Button>
        </DialogFooter>
      </Dialog>

      <Dialog open={restartError !== null} onOpenChange={() => setRestartError(null)}>
        <DialogHeader>
          <DialogTitle>{t("ThemeRestartFailed_Title")}</DialogTitle>
        </DialogHeader>

        <p className="whitespace-pre-line text-sm text-[hsl(var(--muted-foreground))]">
          {`${t("ThemeRestartFailed_Content")}\n\n${restartError}`}
        </p>

        <DialogFooter>
          <Button onClick={() => setRestartError(null)}>OK</Button>
        </DialogFooter>
      </Dialog>
    </section>
  );
}
