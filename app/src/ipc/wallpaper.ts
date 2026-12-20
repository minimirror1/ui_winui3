import { invoke } from "@tauri-apps/api/core";
import { hasTauriBackend } from "./app";
import { invoke as invokeWithToast } from "./invoke";
import type { WallpaperFitModeDto } from "./WallpaperFitModeDto";
import type { WallpaperStatusDto } from "./WallpaperStatusDto";

/*
 * Bare `invoke` except for the folder: the wallpaper card shows a failure inline, worded by
 * `wallpaperErrorCode`. Without a Tauri backend (the browser preview) an in-memory status answers
 * instead, so the page renders and a picked photo shows as a preview only.
 */

let browserStatus: WallpaperStatusDto = {
  supported: true,
  policyLocked: false,
  current: null,
  hasBackup: false,
  backupAt: null,
  fitMode: "fill",
  storageDir: "%LOCALAPPDATA%\\com.animatronics.controlcenter\\wallpaper",
  monitor: { width: 1920, height: 1080 },
};

export async function getWallpaperStatus(): Promise<WallpaperStatusDto> {
  return hasTauriBackend() ? invoke<WallpaperStatusDto>("wallpaper_get_status") : browserStatus;
}

/** Applies the photo at `path`: one the user picked, or an earlier `current.path` to go back to it. */
export function setWallpaperFromFile(path: string, fit: WallpaperFitModeDto): Promise<WallpaperStatusDto> {
  return invoke<WallpaperStatusDto>("wallpaper_set_from_file", { path, fit });
}

/** Saves the fit and re-applies the current wallpaper with it, if there is one. */
export async function setWallpaperFitMode(fit: WallpaperFitModeDto): Promise<WallpaperStatusDto> {
  if (hasTauriBackend()) {
    return invoke<WallpaperStatusDto>("wallpaper_set_fit_mode", { fit });
  }
  browserStatus = { ...browserStatus, fitMode: fit };
  return browserStatus;
}

/** Back to the wallpaper from before this app first changed it. */
export function restorePreviousWallpaper(): Promise<WallpaperStatusDto> {
  return invoke<WallpaperStatusDto>("wallpaper_restore_previous");
}

export function openWallpaperFolder(): Promise<void> {
  return invokeWithToast<void>("wallpaper_open_folder");
}

/** Browser preview only: shows `file` in the card. Rejects when the browser cannot decode it. */
export async function previewWallpaperInBrowser(file: File): Promise<WallpaperStatusDto> {
  const url = URL.createObjectURL(file);
  const image = new Image();
  image.src = url;
  try {
    await image.decode();
  } catch (error) {
    URL.revokeObjectURL(url);
    throw new Error(`WALLPAPER_DECODE: ${String(error)}`);
  }
  if (browserStatus.current?.preview) {
    URL.revokeObjectURL(browserStatus.current.preview);
  }
  browserStatus = {
    ...browserStatus,
    current: {
      path: file.name,
      fileName: file.name,
      appliedAt: new Date().toISOString(),
      width: image.naturalWidth,
      height: image.naturalHeight,
      collageCount: null,
      preview: url,
    },
  };
  return browserStatus;
}

/** The stable code a wallpaper command's error starts with (`acc_wallpaper::WallpaperError`), or `null`. */
export function wallpaperErrorCode(raw: string): string | null {
  return /^WALLPAPER_([A-Z_]+):/.exec(raw)?.[1] ?? null;
}
