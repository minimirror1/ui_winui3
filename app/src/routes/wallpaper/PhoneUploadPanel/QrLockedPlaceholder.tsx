import { useTranslation } from "react-i18next";
import { Lock, QrCode, Wifi, type LucideIcon } from "lucide-react";

function QrSlot({ icon: Icon, label }: { icon: LucideIcon; label: string }) {
  return (
    <div className="flex size-24 flex-col items-center justify-center gap-1.5 rounded-md border border-dashed border-border-strong bg-card text-2xs text-muted-foreground">
      <Icon size={28} strokeWidth={1.75} />
      {label}
    </div>
  );
}

/** Where the two QR codes will be, as long as the firewall keeps phones out. */
export function QrLockedPlaceholder() {
  const { t } = useTranslation();
  return (
    <div className="flex flex-wrap items-start gap-3 rounded-lg border border-dashed border-border-strong bg-muted p-4">
      <div className="flex gap-2" aria-hidden="true">
        <QrSlot icon={QrCode} label={t("Wallpaper_Phone_UploadQr")} />
        <QrSlot icon={Wifi} label={t("Wallpaper_Phone_WifiQr")} />
      </div>
      <div className="min-w-48 flex-1 space-y-1.5 text-xs">
        <p className="flex items-start gap-1.5 font-semibold">
          <Lock size={14} aria-hidden="true" className="mt-px shrink-0 text-muted-foreground" />
          {t("Wallpaper_QrLocked_Title")}
        </p>
        <p className="text-muted-foreground">{t("Wallpaper_QrLocked_Desc")}</p>
        <p className="text-muted-foreground">{t("Wallpaper_QrLocked_Live")}</p>
      </div>
    </div>
  );
}
