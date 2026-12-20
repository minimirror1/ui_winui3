import type { CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import { ImageIcon, ImageOff } from "lucide-react";
import type { CurrentWallpaperDto } from "@/ipc/CurrentWallpaperDto";
import type { WallpaperFitModeDto } from "@/ipc/WallpaperFitModeDto";
import type { WallpaperStatusDto } from "@/ipc/WallpaperStatusDto";
import { wallpaperName } from "@/lib/collageLayout";
import { cn } from "@/lib/cn";

const FRAME = "aspect-video w-full overflow-hidden rounded-md border border-border-strong shadow-surface";
const FRAME_ASPECT = 16 / 9;

/** The photo placed as Windows places it. Center and tile draw it at its own size, relative to the monitor. */
function placement(
  fit: WallpaperFitModeDto,
  photo: CurrentWallpaperDto,
  monitor: WallpaperStatusDto["monitor"],
): CSSProperties {
  const ownSize = `${(photo.width / monitor.width) * 100}% ${(photo.height / monitor.height) * 100}%`;
  switch (fit) {
    case "fill":
    case "span":
      return { backgroundSize: "cover", backgroundPosition: "center" };
    case "fit":
      return { backgroundSize: "contain", backgroundPosition: "center" };
    case "stretch":
      return { backgroundSize: "100% 100%" };
    case "center":
      return { backgroundSize: ownSize, backgroundPosition: "center" };
    case "tile":
      return { backgroundSize: ownSize, backgroundRepeat: "repeat" };
  }
}

/** The current wallpaper on the primary monitor, in a 16:9 frame (a monitor of another shape is letterboxed). */
export function WallpaperPreview({ status }: { status: WallpaperStatusDto | null }) {
  const { t } = useTranslation();
  const current = status?.current;

  if (!status || !current?.preview) {
    const Icon = current ? ImageOff : ImageIcon;
    return (
      <div className={cn(FRAME, "flex flex-col items-center justify-center gap-2 bg-muted p-4 text-center")}>
        {status && (
          <>
            <Icon size={32} aria-hidden="true" className="text-muted-foreground" />
            <p className="text-sm font-medium">{t(current ? "Wallpaper_Pc_NoPreview" : "Wallpaper_Pc_Empty")}</p>
            {!current && <p className="text-xs text-muted-foreground">{t("Wallpaper_Pc_EmptyHint")}</p>}
          </>
        )}
      </div>
    );
  }

  const { monitor, fitMode } = status;
  const wide = monitor.width / monitor.height >= FRAME_ASPECT;
  return (
    <div className={cn(FRAME, "flex items-center justify-center bg-black")}>
      <div
        role="img"
        aria-label={t("Wallpaper_Pc_PreviewAlt", { name: wallpaperName(current, t) })}
        className={cn("bg-black bg-no-repeat", wide ? "w-full" : "h-full")}
        style={{
          aspectRatio: `${monitor.width} / ${monitor.height}`,
          backgroundImage: `url("${current.preview}")`,
          ...placement(fitMode, current, monitor),
        }}
      />
    </div>
  );
}
