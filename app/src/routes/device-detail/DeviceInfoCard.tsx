import { RefreshCw } from "lucide-react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { TroubleshootLink } from "@/components/TroubleshootLink";
import { deviceErrorDetail } from "@/ipc/backendErrors";
import type { DeviceDto } from "@/ipc/DeviceDto";
import { VERSION_QUERY_FAILURE_LINK } from "@/manual/troubleshootingLinks";
import type { DeviceVersionState } from "./useDeviceVersion";

/** The device-kind byte of `CMD_GET_VERSION` (`docs/device-version.md` §2); an undefined value keeps its code. */
function deviceKindText(kind: number, t: TFunction): string {
  switch (kind) {
    case 0x01:
      return t("DeviceDetail_DeviceKind_Stm32");
    case 0x02:
      return t("DeviceDetail_DeviceKind_Virtual");
    default:
      return t("DeviceDetail_DeviceKind_Unknown", {
        code: `0x${kind.toString(16).toUpperCase().padStart(2, "0")}`,
      });
  }
}

/**
 * 점검 tab's device identity block — address, the firmware and communication library versions and
 * the device kind, moved out of `DeviceHeader` (A5) so the always-visible header stays a one-line summary. `version` is still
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
  const reason = version.error ? deviceErrorDetail(version.error) : undefined;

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
          title={reason}
        >
          {version.firmwareVersion ?? "—"}
        </span>
      </div>

      <div className="flex items-center gap-2">
        <span>{t("DeviceDetail_CommLibVersion")}</span>
        <span
          className="font-semibold text-foreground"
          title={reason}
        >
          {version.commLibVersion ?? "—"}
        </span>
      </div>

      <div className="flex items-center gap-2">
        <span>{t("DeviceDetail_DeviceKind")}</span>
        <span
          className="font-semibold text-foreground"
          title={reason}
        >
          {version.deviceKind == null ? "—" : deviceKindText(version.deviceKind, t)}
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
