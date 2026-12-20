import { useTranslation } from "react-i18next";
import { Smartphone } from "lucide-react";
import { SETTINGS_CARD } from "@/routes/settings/card";
import { PhoneUploadComingSoon } from "./PhoneUploadComingSoon";
import { SameNetworkBanner } from "./SameNetworkBanner";

/**
 * Photos from a phone over the store Wi‑Fi. Not available yet: `PhoneUploadComingSoon` and the header pill stand
 * where the firewall / Wi‑Fi panel, the two QR codes and the session state will go. No command is called.
 */
export function PhoneUploadPanel() {
  const { t } = useTranslation();
  return (
    <section aria-labelledby="wallpaper-phone-title" className={SETTINGS_CARD}>
      <div className="flex min-h-6 items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <Smartphone size={16} aria-hidden="true" className="shrink-0 text-muted-foreground" />
          <h2 id="wallpaper-phone-title" className="text-sm font-semibold">
            {t("Wallpaper_Phone_Title")}
          </h2>
          <span className="text-xs text-muted-foreground">{t("Wallpaper_Phone_Subtitle")}</span>
        </div>
        <span className="shrink-0 whitespace-nowrap rounded-md border border-border-strong px-2 py-0.5 text-xs font-semibold text-muted-foreground">
          {t("Wallpaper_Phone_SoonPill")}
        </span>
      </div>
      <SameNetworkBanner />
      <PhoneUploadComingSoon />
    </section>
  );
}
