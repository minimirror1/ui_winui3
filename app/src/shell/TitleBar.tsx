import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Minus, Square, X } from "lucide-react";
import { getAppVersion } from "@/ipc/app";
import { Select } from "@/components/ui/select";
import { useThemeStore, type ThemeSetting } from "@/stores/themeStore";

const THEME_OPTIONS: ThemeSetting[] = ["Default", "Light", "Dark"];
const THEME_LABEL_KEY: Record<ThemeSetting, string> = {
  Default: "Theme_Default",
  Light: "Theme_Light",
  Dark: "Theme_Dark",
};

/** Custom titlebar required because `tauri.conf.json` sets `decorations: false`. */
export function TitleBar() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [version, setVersion] = useState<string | null>(null);
  const theme = useThemeStore((state) => state.theme);
  const setTheme = useThemeStore((state) => state.setTheme);

  useEffect(() => {
    getAppVersion()
      .then(setVersion)
      .catch(() => setVersion(null));
  }, []);

  return (
    <header
      data-tauri-drag-region
      className="flex h-9 shrink-0 items-center justify-between border-b border-[hsl(var(--border))] px-3 text-sm"
    >
      <div data-tauri-drag-region className="flex items-center gap-2">
        <span className="font-medium">{t("App_Title")}</span>
        <button
          type="button"
          onClick={() => navigate("/release-notes")}
          className="rounded bg-[hsl(var(--primary))] px-2 py-0.5 text-xs text-[hsl(var(--primary-foreground))] hover:opacity-90"
        >
          {version ? `v${version}` : t("TitleBar_DevBuild")}
        </button>
      </div>
      <div className="flex items-center gap-2">
        <Select
          aria-label={t("Theme_Header.Header")}
          value={theme}
          onChange={(event) => setTheme(event.target.value as ThemeSetting)}
          className="h-7 text-xs"
        >
          {THEME_OPTIONS.map((option) => (
            <option key={option} value={option}>
              {t(THEME_LABEL_KEY[option])}
            </option>
          ))}
        </Select>
        <div className="flex items-center gap-1">
          <button
            aria-label="Minimize"
            onClick={() => getCurrentWindow().minimize()}
            className="rounded p-1 hover:bg-[var(--titlebar-caption-hover)]"
          >
            <Minus size={14} />
          </button>
          <button
            aria-label="Maximize"
            onClick={() => getCurrentWindow().toggleMaximize()}
            className="rounded p-1 hover:bg-[var(--titlebar-caption-hover)]"
          >
            <Square size={12} />
          </button>
          <button
            aria-label="Close"
            onClick={() => getCurrentWindow().close()}
            className="rounded p-1 hover:bg-[var(--titlebar-close-hover)] hover:text-white"
          >
            <X size={14} />
          </button>
        </div>
      </div>
    </header>
  );
}
