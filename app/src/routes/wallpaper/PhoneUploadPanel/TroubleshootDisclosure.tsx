import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Disclosure } from "@/components/ui/disclosure";
import type { WallpaperPhoneStatus } from "@/ipc/wallpaperPhone";

/** A phone that has not come by now probably cannot. */
export const OPEN_AFTER_MS = 60_000;

/** 휴대폰이 연결되지 않습니까? Opens by itself after a minute without a phone, and closes when one comes. */
export function TroubleshootDisclosure({ status }: { status: WallpaperPhoneStatus }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const { session, wifi } = status;
  const waitingSince = session?.phase.kind === "waiting" ? session.startedAt : null;

  useEffect(() => {
    if (waitingSince === null) {
      return;
    }
    const timer = setTimeout(() => setOpen(true), Math.max(0, Date.parse(waitingSince) + OPEN_AFTER_MS - Date.now()));
    return () => {
      clearTimeout(timer);
      setOpen(false);
    };
  }, [waitingSince]);

  const ssid = "ssid" in wifi ? wifi.ssid : null;
  return (
    <Disclosure summary={t("Wallpaper_Trouble_Title")} open={open} onOpenChange={setOpen}>
      <ol className="list-decimal space-y-1 pl-6 pt-2 text-xs text-muted-foreground">
        <li>{ssid ? t("Wallpaper_Trouble_Step1", { ssid }) : t("Wallpaper_Trouble_Step1_NoSsid")}</li>
        <li>{t("Wallpaper_Trouble_Step2")}</li>
        <li>{t("Wallpaper_Trouble_Step3")}</li>
        <li>{t("Wallpaper_Trouble_Step4")}</li>
        <li>{t("Wallpaper_Trouble_Step5")}</li>
        <li>{t("Wallpaper_Trouble_Step6")}</li>
      </ol>
    </Disclosure>
  );
}
