import { RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { TroubleshootLink } from "@/components/TroubleshootLink";
import type { DeviceDto } from "@/ipc/DeviceDto";
import { VERSION_QUERY_FAILURE_LINK } from "@/manual/troubleshootingLinks";
import type { DeviceVersionState } from "./useDeviceVersion";

/**
 * 점검 tab's device identity block — address and the two firmware/protocol versions, moved out of
 * `DeviceHeader` (A5) so the always-visible header stays a one-line summary. `version` is still
 * [`useDeviceVersion`](./useDeviceVersion) state from the page; this component only renders it and
 * drives its refresh button.
 */
export function DeviceInfoCard({
  device,
  version,
}: {
  device: DeviceDto | null;
  version: DeviceVersionState;
}) {
  const { t } = useTranslation();

  return (
    <div className="flex flex-wrap items-center gap-6 rounded-lg border border-border bg-card p-4 text-xs text-muted-foreground">
      <div className="flex items-center gap-2">
        <span>{t("DeviceDetail_Addr")}</span>
        <span className="font-semibold text-foreground">
          {device?.addressHex ?? "—"}
        </span>
      </div>

      <div className="flex items-center gap-2">
        <span>{t("DeviceDetail_FirmwareVersion")}</span>
        <span
          className="font-semibold text-foreground"
          title={version.error ?? undefined}
        >
          {version.firmwareVersion ?? "—"}
        </span>
      </div>

      <div className="flex items-center gap-2">
        <span>{t("DeviceDetail_ProtocolVersion")}</span>
        <span
          className="font-semibold text-foreground"
          title={version.error ?? undefined}
        >
          {version.protocolVersion ?? "—"}
        </span>
        <Button
          variant="ghost"
          size="icon-sm"
          onClick={version.refresh}
          disabled={version.isLoading}
          aria-label={t("DeviceDetail_VersionRefresh")}
          title={t("DeviceDetail_VersionRefresh")}
        >
          <RefreshCw size={12} aria-hidden="true" />
        </Button>
        {version.error && !version.isLoading && <TroubleshootLink link={VERSION_QUERY_FAILURE_LINK} />}
      </div>
    </div>
  );
}
