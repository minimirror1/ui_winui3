import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/disclosure";
import { Input } from "@/components/ui/input";
import type { WallpaperPhoneStatus } from "@/ipc/wallpaperPhone";
import { useWallpaperPhoneStore } from "@/stores/wallpaperPhoneStore";
import { adapterLabel, isReceiving } from "./phoneStatus";

const DEFAULT_PORT = 48123;

function PortForm({ status }: { status: WallpaperPhoneStatus }) {
  const { t } = useTranslation();
  const { busy, changeSettings } = useWallpaperPhoneStore();
  const [text, setText] = useState(String(status.port));
  const port = /^\d+$/.test(text.trim()) ? Number(text) : NaN;
  const valid = port >= 1024 && port <= 65_535;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (valid) {
      await changeSettings({ port });
    }
  };

  return (
    <form className="space-y-1" onSubmit={(event) => void submit(event)}>
      <div className="flex items-center gap-2">
        <label htmlFor="wallpaper-upload-port" className="w-24 shrink-0">
          {t("Wallpaper_Net_Port")}
        </label>
        <Input
          id="wallpaper-upload-port"
          inputMode="numeric"
          className="w-24 tabular-nums"
          value={text}
          aria-invalid={!valid}
          aria-describedby="wallpaper-upload-port-note"
          onChange={(event) => setText(event.target.value)}
        />
        <Button
          type="submit"
          variant="outline"
          disabled={!valid || port === status.port || isReceiving(status.session?.phase)}
          pending={busy === "settings"}
        >
          {t("Wallpaper_Net_PortApply")}
        </Button>
      </div>
      <p
        id="wallpaper-upload-port-note"
        className={valid ? "text-muted-foreground" : "text-[color:var(--danger)]"}
      >
        {valid ? t("Wallpaper_Net_PortDesc", { port: DEFAULT_PORT }) : t("Wallpaper_Net_PortInvalid")}
      </p>
    </form>
  );
}

/** 고급: the port, and the network addresses this PC has. */
export function AdvancedNetwork({ status }: { status: WallpaperPhoneStatus }) {
  const { t } = useTranslation();
  const { busy, check } = useWallpaperPhoneStore();
  return (
    <Disclosure summary={t("Wallpaper_Net_Advanced")}>
      <div className="space-y-3 pt-2 text-xs">
        {/* Remounts with the port Rust took. */}
        <PortForm key={status.port} status={status} />
        <div className="flex items-center gap-2">
          <span className="w-24 shrink-0">{t("Wallpaper_Net_Adapters")}</span>
          <span className="min-w-0 flex-1 text-muted-foreground wrap-anywhere">
            {status.adapters.map((adapter) => `${adapter.address} · ${adapterLabel(adapter, t)}`).join(", ") ||
              t("Wallpaper_Net_AdapterNone")}
          </span>
          <Button
            variant="outline"
            size="sm"
            icon={<RefreshCw size={14} aria-hidden="true" />}
            pending={busy === "check"}
            onClick={() => void check()}
          >
            {t("Wallpaper_Net_Redetect")}
          </Button>
        </div>
      </div>
    </Disclosure>
  );
}
