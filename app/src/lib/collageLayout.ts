import type { TFunction } from "i18next";
import type { CurrentWallpaperDto } from "@/ipc/CurrentWallpaperDto";

const LAYOUTS = ["1×1", "2×1", "3×1", "2×2", "3+2", "3×2"];

/** The name of the layout for `count` phone photos (`LAYOUTS` in `acc-wallpaper/src/collage.rs`). */
export function collageLayout(count: number): string {
  return LAYOUTS[count - 1] ?? "";
}

/** The picked file's name, or what the phone's collage is made of. */
export function wallpaperName({ fileName, collageCount }: CurrentWallpaperDto, t: TFunction): string {
  return collageCount === null
    ? fileName
    : t("Wallpaper_Current_Collage", { count: collageCount, layout: collageLayout(collageCount) });
}
