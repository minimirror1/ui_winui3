import { ArrowLeft, ChevronLeft, ChevronRight, RefreshCw } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import type { DeviceDto } from "@/ipc/DeviceDto";
import type { DeviceVersionState } from "./useDeviceVersion";
import { boolToColorBrush, motionStateBrush, powerStatusDangerBrush } from "@/lib/color";
import { intToPaddedId } from "@/lib/format";
import { useDeviceStore } from "@/stores/deviceStore";

/** Same priority and keys as the dashboard tile's status word (`DeviceCard.tsx`). */
function statusWordKey(device: DeviceDto | null): string {
  if (!device || device.isConnected === false) return "DeviceCard_Status_NoResponse";
  if (device.hasError) return "DeviceCard_Status_Error";
  switch (device.motionState) {
    case "Playing":
      return "DeviceCard_Status_Playing";
    case "Paused":
      return "DeviceCard_Status_Paused";
    case "Stopped":
      return "DeviceCard_Status_Stopped";
    default:
      return "DeviceCard_Status_Unknown";
  }
}

/**
 * The Play badge's state word. `Paused` gets its own word so the badge cannot read "정지" while
 * `motionStateBrush` colours it as active and the status word above says "일시정지".
 */
function playBadgeKey(motionState: string | undefined): string {
  if (motionState === "Playing") return "DeviceCard_Status_Playing";
  if (motionState === "Paused") return "DeviceCard_Status_Paused";
  return "DeviceCard_Status_Stopped";
}

function StateBadge({ label, state, color }: { label: string; state: string; color: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-[hsl(var(--border))] px-2.5 py-1 text-xs">
      <span className="text-[hsl(var(--muted-foreground))]">{label}</span>
      <span className="font-semibold" style={{ color }}>
        {state}
      </span>
    </span>
  );
}

/**
 * Port of `DeviceDetailPage.xaml`'s header: connection accent bar, back/prev/next navigation, the
 * padded id and name, one large status word, `Addr`, the two device versions, and the
 * Com/Relay/Play state badges (`DeviceDetailViewModel.SelectedDeviceAddress`).
 *
 * `version` is the page's [`useDeviceVersion`](./useDeviceVersion) state; this component only
 * renders it and drives its refresh button.
 */
export function DeviceHeader({
  device,
  version,
  onBack,
}: {
  device: DeviceDto | null;
  version: DeviceVersionState;
  onBack: () => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const order = useDeviceStore((state) => state.order);

  const index = device ? order.indexOf(device.id) : -1;
  const prevId = index > 0 ? order[index - 1] : undefined;
  const nextId = index >= 0 && index < order.length - 1 ? order[index + 1] : undefined;

  return (
    <div className="grid grid-cols-[4px_1fr] overflow-hidden rounded-lg">
      <span
        className="block"
        style={{ backgroundColor: boolToColorBrush(device?.isConnected ?? false) }}
        aria-hidden="true"
      />
      <div className="flex flex-wrap items-center justify-between gap-4 bg-[hsl(var(--card))] px-4 py-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            aria-label="Back"
            className="rounded-md p-2 hover:bg-[hsl(var(--muted))]"
          >
            <ArrowLeft size={14} aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => navigate(`/devices/${prevId}`)}
            aria-label="Previous device"
            disabled={prevId === undefined}
            className="rounded-md p-2 hover:bg-[hsl(var(--muted))]"
          >
            <ChevronLeft size={14} aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => navigate(`/devices/${nextId}`)}
            aria-label="Next device"
            disabled={nextId === undefined}
            className="rounded-md p-2 hover:bg-[hsl(var(--muted))]"
          >
            <ChevronRight size={14} aria-hidden="true" />
          </button>
          <span className="text-2xl font-semibold leading-none">
            {intToPaddedId(device?.id ?? 0)}
          </span>
          <span className="text-xl font-semibold">{device?.name || "—"}</span>
          <span className="text-2xl font-bold leading-none">{t(statusWordKey(device))}</span>
        </div>

        <div className="flex items-center gap-2 text-xs text-[hsl(var(--muted-foreground))]">
          <span>{t("DeviceDetail_Addr")}</span>
          <span className="font-semibold text-[hsl(var(--foreground))]">
            {device?.addressHex ?? "—"}
          </span>
        </div>

        <div className="flex items-center gap-2 text-xs text-[hsl(var(--muted-foreground))]">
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

        <div className="flex flex-wrap items-center gap-2">
          <StateBadge
            label={t("DeviceDetail_Badge_Com")}
            state={t(device?.isConnected ? "Status_Connected" : "Status_Disconnected")}
            color={boolToColorBrush(device?.isConnected ?? false)}
          />
          <StateBadge
            label={t("DeviceDetail_Badge_Relay")}
            state={device?.powerStatus?.toUpperCase() === "ON" ? "ON" : "OFF"}
            color={powerStatusDangerBrush(device?.powerStatus)}
          />
          <StateBadge
            label={t("DeviceDetail_Badge_Play")}
            state={t(playBadgeKey(device?.motionState))}
            color={motionStateBrush(device?.motionState ?? "Idle")}
          />
        </div>
      </div>
    </div>
  );
}
