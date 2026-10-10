import { RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { DeviceDto } from "@/ipc/DeviceDto";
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
    <div className="flex flex-wrap items-center gap-6 rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-4 text-xs text-[hsl(var(--muted-foreground))]">
      <div className="flex items-center gap-2">
        <span>{t("DeviceDetail_Addr")}</span>
        <span className="font-semibold text-[hsl(var(--foreground))]">
          {device?.addressHex ?? "—"}
        </span>
      </div>

      <div className="flex items-center gap-2">
        <span>{t("DeviceDetail_FirmwareVersion")}</span>
        <span
          className="font-semibold text-[hsl(var(--foreground))]"
          title={version.error ?? undefined}
        >
          {version.firmwareVersion ?? "—"}
        </span>
        <span>{t("DeviceDetail_ProtocolVersion")}</span>
        <span
          className="font-semibold text-[hsl(var(--foreground))]"
          title={version.error ?? undefined}
        >
          {version.protocolVersion ?? "—"}
        </span>
        <button
          type="button"
          onClick={version.refresh}
          disabled={version.isLoading}
          aria-label={t("DeviceDetail_VersionRefresh")}
          title={t("DeviceDetail_VersionRefresh")}
          className="rounded-md p-1 hover:bg-[hsl(var(--muted))] disabled:opacity-50"
        >
          <RefreshCw size={12} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
