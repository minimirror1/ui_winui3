import { useEffect } from "react";
import { useThemeStore } from "@/stores/themeStore";

/**
 * Resolves `Default`/`Light`/`Dark` to the `.dark` class on `<html>` — the Tailwind `dark:`
 * variant reads this (see `@custom-variant dark` in `app.css`). No restart required, unlike
 * `MainWindow.ApplyTheme()` + `ThemeRestartRequested`; that dialog is intentionally dropped
 * (docs/migration-status.md §5).
 */
export function useApplyTheme() {
  const theme = useThemeStore((state) => state.theme);

  useEffect(() => {
    const root = document.documentElement;
    const media = window.matchMedia("(prefers-color-scheme: dark)");

    const apply = () => {
      const resolvedDark = theme === "Dark" || (theme === "Default" && media.matches);
      root.classList.toggle("dark", resolvedDark);
    };

    apply();

    if (theme === "Default") {
      media.addEventListener("change", apply);
      return () => media.removeEventListener("change", apply);
    }

    return undefined;
  }, [theme]);
}
