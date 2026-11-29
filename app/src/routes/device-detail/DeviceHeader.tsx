import { ArrowLeft, ChevronLeft, ChevronRight } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import type { DeviceDto } from "@/ipc/DeviceDto";
import { displayDeviceName } from "@/lib/deviceName";
import { intToPaddedId } from "@/lib/format";
import { TONE, connectionTone, deviceTone, motionTone, powerTone } from "@/lib/statusTone";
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
 * `motionTone` colours it as active and the status word above says "일시정지".
 */
function playBadgeKey(motionState: string | undefined): string {
  if (motionState === "Playing") return "DeviceCard_Status_Playing";
  if (motionState === "Paused") return "DeviceCard_Status_Paused";
  return "DeviceCard_Status_Stopped";
}

function StateBadge({ label, state, color }: { label: string; state: string; color: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-border px-2.5 py-1 text-xs">
      <span className="text-muted-foreground">{label}</span>
      <span className="font-semibold" style={{ color }}>
        {state}
      </span>
    </span>
  );
}

/**
 * Port of `DeviceDetailPage.xaml`'s header: connection accent bar, back/prev/next navigation, the
 * padded id and name, one large status word, and the Com/Relay/Play state badges
 * (`DeviceDetailViewModel.SelectedDeviceAddress`). The Play badge is dropped while it would just
 * repeat the status word (V4), i.e. it only shows when no-response/error/unknown outranks motion. `Addr` and the two device versions moved to
 * `DeviceInfoCard` on the 점검 tab (A5) so this always-visible header stays a one-line summary.
 */
export function DeviceHeader({
  device,
  onBack,
  tab,
}: {
  device: DeviceDto | null;
  onBack: () => void;
  tab: string;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const order = useDeviceStore((state) => state.order);

  const index = device ? order.indexOf(device.id) : -1;
  const prevId = index > 0 ? order[index - 1] : undefined;
  const nextId = index >= 0 && index < order.length - 1 ? order[index + 1] : undefined;
  // Same tone as the dashboard card's stripe (`lib/statusTone.ts`): none while healthy.
  const tone = device ? deviceTone(device) : "offline";
  const statusKey = statusWordKey(device);
  const playKey = playBadgeKey(device?.motionState);

  // A bordered card like the dashboard tile, so the stripe reads as the card's own left edge
  // (clipped by `overflow-hidden`) rather than a stub floating beside a borderless body.
  return (
    <div className="relative overflow-hidden rounded-lg border border-border bg-card">
      <span
        data-testid="device-header-accent"
        data-tone={tone}
        className="absolute inset-y-0 left-0 w-1"
        style={{ backgroundColor: TONE[tone].stripe }}
        aria-hidden="true"
      />
      <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3">
        <div className="flex items-center gap-3">
          <Button
            variant="ghost"
            size="icon"
            onClick={onBack}
            aria-label={t("DeviceHeader_Back")}
          >
            <ArrowLeft size={14} aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => navigate(`/devices/${prevId}?tab=${tab}`)}
            aria-label={t("DeviceHeader_PrevDevice")}
            disabled={prevId === undefined}
          >
            <ChevronLeft size={14} aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => navigate(`/devices/${nextId}?tab=${tab}`)}
            aria-label={t("DeviceHeader_NextDevice")}
            disabled={nextId === undefined}
          >
            <ChevronRight size={14} aria-hidden="true" />
          </Button>
          <span className="text-2xl font-semibold leading-none">
            {intToPaddedId(device?.id ?? 0)}
          </span>
          <span className="text-xl font-semibold">
            {device ? displayDeviceName(device.name, device.id, t) : "—"}
          </span>
          <span className="text-2xl font-bold leading-none">{t(statusKey)}</span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <StateBadge
            label={t("DeviceDetail_Badge_Com")}
            state={t(device?.isConnected ? "Status_Connected" : "Status_Disconnected")}
            color={TONE[connectionTone(device?.isConnected ?? false)].text}
          />
          <StateBadge
            label={t("DeviceDetail_Badge_Relay")}
            state={device?.powerStatus?.toUpperCase() === "ON" ? "ON" : "OFF"}
            color={TONE[powerTone(device?.powerStatus)].text}
          />
          {/* Only when it adds something: hidden while it would repeat the big status word. */}
          {playKey !== statusKey && (
            <StateBadge
              label={t("DeviceDetail_Badge_Play")}
              state={t(playKey)}
              color={TONE[motionTone(device?.motionState ?? "Idle")].text}
            />
          )}
        </div>
      </div>
    </div>
  );
}
