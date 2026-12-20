import { WallpaperPcCard } from "@/routes/settings/WallpaperPcCard";
import { PhoneUploadPanel } from "@/routes/wallpaper/PhoneUploadPanel/PhoneUploadPanel";

/** `/setup/wallpaper` — this PC's wallpaper on the left, photos from a phone on the right. */
export function WallpaperTab() {
  return (
    <div className="grid max-w-6xl grid-cols-1 items-start gap-6 xl:grid-cols-2">
      <WallpaperPcCard />
      <PhoneUploadPanel />
    </div>
  );
}
