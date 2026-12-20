import { WALLPAPER_APPLIED_EVENT, WALLPAPER_PHONE_SESSION_EVENT } from "@/ipc/events";
import type { WallpaperApplied } from "@/ipc/wallpaperPhone";
import { useTauriEvent } from "@/lib/useTauriEvent";
import { useWallpaperPhoneStore } from "@/stores/wallpaperPhoneStore";
import { useWallpaperStore } from "@/stores/wallpaperStore";

/**
 * Follows the phone upload on every shell route: the server lives in Rust, so a collage can arrive while the user
 * is elsewhere, and the toast with Undo has to show there too. Called once from `AppShell`.
 */
export function useWallpaperEvents() {
  useTauriEvent<null>(WALLPAPER_PHONE_SESSION_EVENT, () => {
    void useWallpaperPhoneStore.getState().readSession();
  });
  useTauriEvent<WallpaperApplied>(WALLPAPER_APPLIED_EVENT, (applied) => {
    useWallpaperStore.getState().collageApplied(applied);
  });
}
