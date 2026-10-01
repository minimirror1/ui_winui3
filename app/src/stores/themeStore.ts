import { create } from "zustand";
import { getAppSettings, setTheme as setThemeIpc } from "@/ipc/settings";

/** Port of `UI/Helpers/AppThemeHelper.cs`'s three values. */
export type ThemeSetting = "Default" | "Light" | "Dark";

const THEME_STORAGE_KEY = "acc:theme";

function readStoredTheme(): ThemeSetting {
  const stored = localStorage.getItem(THEME_STORAGE_KEY);
  return stored === "Light" || stored === "Dark" ? stored : "Default";
}

interface ThemeState {
  theme: ThemeSetting;
  setTheme: (theme: ThemeSetting) => void;
  hydrate: () => Promise<void>;
}

/**
 * No Rust IPC backend in tests/web preview — `localStorage` is the stub source of truth there,
 * and `hydrate()` overwrites it from `acc-core` settings once a real Tauri context is available.
 */
export const useThemeStore = create<ThemeState>((set) => ({
  theme: readStoredTheme(),
  setTheme: (theme) => {
    set({ theme });
    localStorage.setItem(THEME_STORAGE_KEY, theme);
    void setThemeIpc(theme).catch(() => {
      // No Tauri backend available — the localStorage stub above already holds the value.
    });
  },
  hydrate: async () => {
    try {
      const settings = await getAppSettings();
      const theme = settings.theme as ThemeSetting;
      set({ theme });
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // No Tauri backend available — keep the localStorage-derived initial state.
    }
  },
}));
