import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { QrCode, Smartphone } from "lucide-react";
import { InlineAlert } from "@/components/InlineAlert";
import { Button } from "@/components/ui/button";
import type { WallpaperPhoneStatus } from "@/ipc/wallpaperPhone";
import { cn } from "@/lib/cn";
import { SETTINGS_CARD } from "@/routes/settings/card";
import { firewallOpen, useWallpaperPhoneStore } from "@/stores/wallpaperPhoneStore";
import { AdvancedNetwork } from "./AdvancedNetwork";
import { PanelPill } from "./PanelPill";
import { PermissionPanel } from "./PermissionPanel";
import { QrLockedPlaceholder } from "./QrLockedPlaceholder";
import { SameNetworkBanner } from "./SameNetworkBanner";
import { TroubleshootDisclosure } from "./TroubleshootDisclosure";
import { UploadQrCard } from "./UploadQrCard";
import { WifiQrCard } from "./WifiQrCard";

/** No live session: it ended, was stopped or could not open. The Wi‑Fi QR goes with it. */
function SessionOver({ expired }: { expired: boolean }) {
  const { t } = useTranslation();
  const { busy, error, stopped, restart } = useWallpaperPhoneStore();
  if (!expired && !stopped && !error) {
    // The check that opens it is still running; the pill says so.
    return null;
  }
  const words = expired
    ? "Wallpaper_Phase_Expired"
    : stopped
      ? "Wallpaper_Phase_Stopped"
      : "Wallpaper_Phase_NotOpen";
  return (
    <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed border-border-strong bg-muted p-6 text-center text-xs">
      <QrCode size={28} strokeWidth={1.75} aria-hidden="true" className="text-muted-foreground" />
      <p>{t(words)}</p>
      <Button size="sm" pending={busy === "start"} onClick={() => void restart()}>
        {t("Wallpaper_Qr_New")}
      </Button>
    </div>
  );
}

function QrArea({ status }: { status: WallpaperPhoneStatus }) {
  if (!firewallOpen(status)) {
    return <QrLockedPlaceholder />;
  }
  const { session } = status;
  if (!session || session.phase.kind === "expired" || session.phase.kind === "stopped") {
    return <SessionOver expired={session?.phase.kind === "expired"} />;
  }
  return (
    <div className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2">
      <UploadQrCard status={status} session={session} />
      <WifiQrCard status={status} />
    </div>
  );
}

/**
 * Photos from a phone over the store Wi‑Fi. The status is read live on opening, on every action and when the window
 * gets the focus back; the upload server itself lives in Rust and keeps running when this closes.
 */
export function PhoneUploadPanel() {
  const { t } = useTranslation();
  const { status, error, check, clearError, leave } = useWallpaperPhoneStore();

  useEffect(() => {
    const recheck = () => void check();
    recheck();
    window.addEventListener("focus", recheck);
    return () => {
      window.removeEventListener("focus", recheck);
      leave();
    };
  }, [check, leave]);

  return (
    <section aria-labelledby="wallpaper-phone-title" className={cn(SETTINGS_CARD, "space-y-3")}>
      <div className="flex min-h-6 items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <Smartphone size={16} aria-hidden="true" className="shrink-0 text-muted-foreground" />
          <h2 id="wallpaper-phone-title" className="text-sm font-semibold">
            {t("Wallpaper_Phone_Title")}
          </h2>
          <span className="text-xs text-muted-foreground">{t("Wallpaper_Phone_Subtitle")}</span>
        </div>
        <PanelPill />
      </div>
      <SameNetworkBanner status={status} />
      {error && (
        <InlineAlert
          error={{ message: t(error.messageKey, { port: status?.port }), detail: error.detail }}
          onDismiss={clearError}
        />
      )}
      {status && !status.supported && (
        <p className="text-xs text-muted-foreground">{t("Wallpaper_Phone_Unsupported")}</p>
      )}
      {status?.supported && (
        <>
          <PermissionPanel status={status} />
          <QrArea status={status} />
          <div className="relative">
            <TroubleshootDisclosure status={status} />
            <p className="absolute right-0 top-0.5 text-2xs text-muted-foreground">{t("Wallpaper_Panel_Meta")}</p>
          </div>
          <AdvancedNetwork status={status} />
        </>
      )}
    </section>
  );
}
