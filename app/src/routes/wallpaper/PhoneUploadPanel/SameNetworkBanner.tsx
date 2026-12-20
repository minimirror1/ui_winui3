import { Trans, useTranslation } from "react-i18next";
import { Wifi } from "lucide-react";
import type { WallpaperPhoneStatus } from "@/ipc/wallpaperPhone";
import { adapterLabel } from "./phoneStatus";

/** Always on top of the panel: the phone has to be on the PC's own network. */
export function SameNetworkBanner({ status }: { status: WallpaperPhoneStatus | null }) {
  const { t } = useTranslation();
  const adapter = status?.adapters.find(({ name }) => name === status.adapter);
  return (
    <div className="flex items-start gap-2 rounded-md bg-[var(--ops-override-highlight)] px-2.5 py-2 text-xs">
      <Wifi size={14} aria-hidden="true" className="mt-px shrink-0 text-[color:var(--tone-active)]" />
      <div className="min-w-0">
        <p>
          <Trans i18nKey="Wallpaper_Phone_SameNetwork" components={{ b: <b className="font-semibold" /> }} />
        </p>
        {status && adapter && (
          <p className="text-muted-foreground">
            {t("Wallpaper_Phone_PcLine", {
              ip: adapter.address,
              adapter: adapterLabel(adapter, t),
              port: status.port,
            })}
          </p>
        )}
      </div>
    </div>
  );
}
