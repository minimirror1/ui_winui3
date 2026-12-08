import i18n from "@/i18n";
import { getAppSettings } from "@/ipc/settings";
import { useBackendSettingsStore } from "@/stores/backendSettingsStore";
import { useThemeStore } from "@/stores/themeStore";
import { useTimeSyncStore } from "@/stores/timeSyncStore";
import { toSupportedLanguage } from "./useBootLanguage";

/** Re-reads every store an import can change, so the UI shows the imported values right away. */
export async function reloadImportedSettings(): Promise<void> {
  await Promise.allSettled([
    useThemeStore.getState().hydrate(),
    useBackendSettingsStore.getState().hydrate(),
    useTimeSyncStore.getState().hydrate(),
  ]);
  const settings = await getAppSettings().catch(() => null);
  if (settings) {
    const target = toSupportedLanguage(settings.language);
    if (target !== i18n.language) {
      await i18n.changeLanguage(target);
    }
  }
}
