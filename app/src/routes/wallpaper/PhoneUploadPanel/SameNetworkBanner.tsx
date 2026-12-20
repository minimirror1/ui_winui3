import { Trans, useTranslation } from "react-i18next";
import { Wifi } from "lucide-react";

/** The upload server's port, as the firewall rule will name it. */
const UPLOAD_PORT = 48123;

/** Always on top of the panel: the phone has to be on the PC's own network. */
export function SameNetworkBanner() {
  const { t } = useTranslation();
  return (
    <div className="flex items-start gap-2 rounded-md bg-[var(--ops-override-highlight)] px-2.5 py-2 text-xs">
      <Wifi size={14} aria-hidden="true" className="mt-px shrink-0 text-[color:var(--tone-active)]" />
      <div className="min-w-0">
        <p>
          <Trans i18nKey="Wallpaper_Phone_SameNetwork" components={{ b: <b className="font-semibold" /> }} />
        </p>
        <p className="text-muted-foreground">{t("Wallpaper_Phone_PortLine", { port: UPLOAD_PORT })}</p>
      </div>
    </div>
  );
}
