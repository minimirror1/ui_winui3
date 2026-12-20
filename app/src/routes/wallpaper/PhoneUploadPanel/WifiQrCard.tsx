import { useEffect, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { Eye, EyeOff, Trash2, UserRound, Wifi } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/disclosure";
import { Switch } from "@/components/ui/switch";
import { revealPhoneWifi, type WallpaperPhoneStatus, type WifiStatus } from "@/ipc/wallpaperPhone";
import { useWallpaperPhoneStore } from "@/stores/wallpaperPhoneStore";
import { CautionAlert } from "./CautionAlert";
import { ManualWifiForm } from "./ManualWifiForm";
import { QrImage } from "./QrImage";

type ReadyWifi = Extract<WifiStatus, { state: "ready" }>;

/** A password left on screen covers itself again. */
export const REVEAL_MS = 15_000;

const SECURITY_NAMES: Record<ReadyWifi["security"], string> = {
  open: "",
  wep: "WEP",
  wpa: "WPA",
  wpa2: "WPA2",
  wpa3: "WPA3",
  enterprise: "802.1X",
};

/** The password, covered until asked for. Only here while it is shown: Rust hands it out for this alone. */
function PasswordValue() {
  const { t } = useTranslation();
  const [password, setPassword] = useState<string | null>(null);

  useEffect(() => {
    if (password === null) {
      return;
    }
    const timer = setTimeout(() => setPassword(null), REVEAL_MS);
    return () => clearTimeout(timer);
  }, [password]);

  const shown = password !== null;
  return (
    <dd className="flex min-w-0 items-center gap-2">
      {shown ? (
        <span className="min-w-0 font-mono wrap-anywhere">{password}</span>
      ) : (
        <span role="img" aria-label={t("Wallpaper_Wifi_Masked")}>
          ●●●●●●●●
        </span>
      )}
      <Button
        variant="outline"
        size="xs"
        icon={shown ? <EyeOff size={12} aria-hidden="true" /> : <Eye size={12} aria-hidden="true" />}
        onClick={() => {
          if (shown) {
            setPassword(null);
          } else {
            void revealPhoneWifi().then(setPassword, () => setPassword(null));
          }
        }}
      >
        {t(shown ? "Wallpaper_Wifi_Cover" : "Wallpaper_Wifi_Reveal")}
      </Button>
    </dd>
  );
}

function ReadyWifiQr({ wifi }: { wifi: ReadyWifi }) {
  const { t } = useTranslation();
  const { busy, forgetWifi } = useWallpaperPhoneStore();
  const security = SECURITY_NAMES[wifi.security];
  return (
    <>
      <QrImage svg={wifi.svg} alt={t("Wallpaper_Qr_Wifi_Alt")} />
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-2 text-xs">
        <dt className="text-muted-foreground">{t("Wallpaper_Wifi_Ssid")}</dt>
        <dd className="min-w-0 wrap-anywhere">
          <b className="font-semibold">{wifi.ssid}</b>
          {security && <span className="text-muted-foreground">{` · ${security}`}</span>}
        </dd>
        {wifi.security !== "open" && (
          <>
            <dt className="text-muted-foreground">{t("Wallpaper_Wifi_Password")}</dt>
            {/* Another network: covered again. */}
            <PasswordValue key={wifi.ssid} />
          </>
        )}
      </dl>
      {wifi.source !== "windows" && (
        <Button
          variant="outline"
          size="xs"
          icon={<Trash2 size={12} aria-hidden="true" />}
          pending={busy === "settings"}
          onClick={() => void forgetWifi()}
        >
          {t("Wallpaper_Wifi_ClearCache")}
        </Button>
      )}
      {(wifi.security === "open" || wifi.security === "wep") && (
        <p className="text-xs text-muted-foreground">
          {t(wifi.security === "open" ? "Wallpaper_Wifi_Open" : "Wallpaper_Wifi_Weak")}
        </p>
      )}
      {wifi.security !== "open" && (
        <CautionAlert icon={UserRound} live={false}>
          <p>
            <Trans i18nKey="Wallpaper_Wifi_StaffOnly" components={{ b: <b className="font-semibold" /> }} />
          </p>
        </CautionAlert>
      )}
    </>
  );
}

/** Why there is no Wi‑Fi QR, and the way to make one by hand. */
function NoWifiQr({ wifi }: { wifi: Exclude<WifiStatus, ReadyWifi> }) {
  const { t } = useTranslation();
  switch (wifi.state) {
    case "enterprise":
      return <p className="text-xs text-muted-foreground">{t("Wallpaper_Wifi_Enterprise", { ssid: wifi.ssid })}</p>;
    case "locked":
      return (
        <>
          <p className="text-xs text-muted-foreground">{t("Wallpaper_Wifi_Locked", { ssid: wifi.ssid })}</p>
          <Disclosure summary={t("Wallpaper_Wifi_Manual_Title")} className="[&>button]:text-xs">
            <ManualWifiForm />
          </Disclosure>
        </>
      );
    case "wired":
    case "unavailable":
      return (
        <>
          <p className="text-xs text-muted-foreground">
            {t(wifi.state === "wired" ? "Wallpaper_Wifi_Wired" : "Wallpaper_Wifi_Unavailable")}
          </p>
          <ManualWifiForm />
        </>
      );
  }
}

/** The store Wi‑Fi as a QR code, for the phone to join it first. */
export function WifiQrCard({ status }: { status: WallpaperPhoneStatus }) {
  const { t } = useTranslation();
  const { busy, changeSettings } = useWallpaperPhoneStore();
  const [hidden, setHidden] = useState(false);
  const { wifi } = status;
  const ready = wifi.state === "ready";
  return (
    <section aria-labelledby="wallpaper-wifi-qr" className="min-w-0 space-y-2">
      <div className="flex min-h-6 items-center justify-between gap-2">
        <h3 id="wallpaper-wifi-qr" className="flex items-center gap-1.5 text-xs font-semibold">
          <Wifi size={14} aria-hidden="true" className="text-muted-foreground" />
          {t("Wallpaper_Wifi_Qr_Header")}
        </h3>
        {ready && (
          <Button
            variant="outline"
            size="xs"
            icon={hidden ? <Eye size={12} aria-hidden="true" /> : <EyeOff size={12} aria-hidden="true" />}
            onClick={() => setHidden(!hidden)}
          >
            {t(hidden ? "Wallpaper_Wifi_Show" : "Wallpaper_Wifi_Hide")}
          </Button>
        )}
      </div>
      {ready && hidden && (
        <div className="flex size-44 flex-col items-center justify-center gap-2 rounded-md border border-dashed border-border-strong bg-muted p-3 text-center text-xs text-muted-foreground">
          <EyeOff size={20} aria-hidden="true" />
          {t("Wallpaper_Wifi_HiddenNote")}
        </div>
      )}
      {ready && !hidden && <ReadyWifiQr wifi={wifi} />}
      {!ready && <NoWifiQr wifi={wifi} />}
      {wifi.state !== "enterprise" && (
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="wallpaper-wifi-no-cache" className="text-xs">
              {t("Wallpaper_Wifi_NoCache_Switch")}
            </label>
            <Switch
              id="wallpaper-wifi-no-cache"
              aria-describedby="wallpaper-wifi-no-cache-note"
              checked={!status.saveWifiPassword}
              disabled={busy === "settings"}
              onCheckedChange={(noCache) => void changeSettings({ saveWifiPassword: !noCache })}
            />
          </div>
          <p id="wallpaper-wifi-no-cache-note" className="text-2xs text-muted-foreground">
            {t("Wallpaper_Wifi_NoCache_Desc")}
          </p>
        </div>
      )}
    </section>
  );
}
