import { useEffect } from "react";
import { useThemeStore } from "@/stores/themeStore";

/**
 * Resolves `Default`/`Light`/`Dark` to the `.dark` class on `<html>` — the Tailwind `dark:`
 * variant reads this (see `@custom-variant dark` in `app.css`). This is the `MainWindow.
 * ApplyTheme()` half of the port — immediate, every surface, no restart. `AppSection` raises the
 * `ThemeRestartRequested` prompt alongside it, same as the view model does right after applying.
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
