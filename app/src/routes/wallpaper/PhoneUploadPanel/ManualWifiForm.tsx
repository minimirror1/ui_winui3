import { useId, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { useWallpaperPhoneStore } from "@/stores/wallpaperPhoneStore";

/** The store Wi‑Fi typed in, for a wired PC or one without an administrator. Rust checks it. */
export function ManualWifiForm() {
  const { t } = useTranslation();
  const { busy, enterWifi } = useWallpaperPhoneStore();
  const [ssid, setSsid] = useState("");
  const [password, setPassword] = useState("");
  const [hidden, setHidden] = useState(false);
  const id = useId();

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    await enterWifi({ ssid, password, hidden });
  };

  return (
    <form className="space-y-2 pt-2 text-xs" autoComplete="off" onSubmit={(event) => void submit(event)}>
      <div className="space-y-1">
        <label htmlFor={`${id}-ssid`}>{t("Wallpaper_Wifi_Manual_Ssid")}</label>
        <Input
          id={`${id}-ssid`}
          className="w-full"
          maxLength={32}
          value={ssid}
          onChange={(event) => setSsid(event.target.value)}
        />
      </div>
      <div className="space-y-1">
        <label htmlFor={`${id}-password`}>{t("Wallpaper_Wifi_Manual_Password")}</label>
        <Input
          id={`${id}-password`}
          type="password"
          autoComplete="new-password"
          className="w-full"
          maxLength={63}
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
      </div>
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={`${id}-hidden`}>{t("Wallpaper_Wifi_Manual_Hidden")}</label>
        <Switch id={`${id}-hidden`} checked={hidden} onCheckedChange={setHidden} />
      </div>
      <Button type="submit" size="sm" disabled={ssid === ""} pending={busy === "wifi"}>
        {t("Wallpaper_Wifi_Manual_Make")}
      </Button>
    </form>
  );
}
