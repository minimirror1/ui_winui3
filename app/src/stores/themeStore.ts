import { create } from "zustand";
import i18n from "@/i18n";
import { hasTauriBackend } from "@/ipc/app";
import { getAppSettings, setTheme as setThemeIpc } from "@/ipc/settings";
import { useToastStore } from "./toastStore";

/** Port of `UI/Helpers/AppThemeHelper.cs`'s three values. */
export type ThemeSetting = "Default" | "Light" | "Dark";

const THEME_STORAGE_KEY = "acc:theme";

function readStoredTheme(): ThemeSetting {
  const stored = localStorage.getItem(THEME_STORAGE_KEY);
  return stored === "Light" || stored === "Dark" ? stored : "Default";
}

interface ThemeState {
  theme: ThemeSetting;
  /**
   * The latest `setTheme` save failed for real (Tauri backend present). The restart prompt reads it
   * so it does not claim the mode was saved. Cleared when the next save starts.
   */
  lastSaveFailed: boolean;
  setTheme: (theme: ThemeSetting) => void;
  hydrate: () => Promise<void>;
}

/**
 * No Rust IPC backend in tests/web preview — `localStorage` is the stub source of truth there,
 * and `hydrate()` overwrites it from `acc-core` settings once a real Tauri context is available.
 */
/** Bumped per `setTheme`, so only the latest save's outcome sets `lastSaveFailed`. */
let saveGeneration = 0;

export const useThemeStore = create<ThemeState>((set) => ({
  theme: readStoredTheme(),
  lastSaveFailed: false,
  setTheme: (theme) => {
    const generation = ++saveGeneration;
    set({ theme, lastSaveFailed: false });
    localStorage.setItem(THEME_STORAGE_KEY, theme);
    void setThemeIpc(theme).catch((error: unknown) => {
      // No Tauri backend (web preview, tests): the localStorage stub above already holds the value.
      if (!hasTauriBackend()) {
        return;
      }
      if (generation === saveGeneration) {
        set({ lastSaveFailed: true });
      }
      // A real save failure: the theme stays applied for this run, but the next start reads the
      // old one from settings.
      console.warn("set_theme failed", error);
      useToastStore.getState().show(i18n.t("ThemeSaveFailed_Toast"), {
        variant: "warning",
        detail: error instanceof Error ? error.message : String(error),
      });
    });
  },
  hydrate: async () => {
    try {
      const settings = await getAppSettings();
      const theme = settings.theme as ThemeSetting;
      set({ theme });
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch (error) {
      // Either way the localStorage-derived initial state stays; only a real failure is logged.
      if (hasTauriBackend()) {
        console.warn("get_app_settings failed; keeping the stored theme", error);
      }
    }
  },
}));
