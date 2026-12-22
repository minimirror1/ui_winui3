import { ArrowLeft, ChevronLeft, ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { useNavigate } from "react-router";
import { useTranslation } from "react-i18next";
import { DeviceStatusPill } from "@/components/DeviceStatusPill";
import { Button } from "@/components/ui/button";
import type { DeviceDto } from "@/ipc/DeviceDto";
import { intToPaddedId } from "@/lib/format";
import { useDeviceDisplayName } from "@/lib/useDeviceDisplayName";
import { TONE, connectionTone, deviceTone, motionTone, powerTone } from "@/lib/statusTone";
import { useAdjacentDeviceIds } from "./useDeviceDetailHotkeys";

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
 * padded id and name, one status pill, and the Com/Relay/Play state badges
 * (`DeviceDetailViewModel.SelectedDeviceAddress`). The Play badge is dropped while it would just
 * repeat the status word (V4), i.e. it only shows when no-response/error/unknown outranks motion. `Addr` and the two device versions moved to
 * `DeviceInfoCard` on the 점검 tab (A5) so this always-visible header stays a one-line summary.
 */
export function DeviceHeader({
  device,
  onBack,
  tab,
  children,
}: {
  device: DeviceDto | null;
  onBack: () => void;
  tab: string;
  /** The page's tab row, drawn as the card's bottom edge so header and tabs read as one unit. */
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { prevId, nextId } = useAdjacentDeviceIds(device?.id);
  const displayName = useDeviceDisplayName(device?.id ?? 0, device?.name);
  // Same tone as the dashboard card's stripe (`lib/statusTone.ts`): none while healthy.
  const tone = device ? deviceTone(device) : "offline";
  const statusKey = statusWordKey(device);
  const playKey = playBadgeKey(device?.motionState);

  // A bordered card like the dashboard tile; the stripe is its own left edge. Not `overflow-hidden`:
  // that would clip the focus rings of the buttons and tabs along the card's edges, so the stripe
  // carries the card's inner radius itself.
  return (
    <div className="relative rounded-lg border border-border bg-card shadow-surface">
      <span
        data-testid="device-header-accent"
        data-tone={tone}
        className="absolute inset-y-0 left-0 w-1 rounded-l-[7px]"
        style={{ backgroundColor: TONE[tone].stripe }}
        aria-hidden="true"
      />
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3">
        {/* The basis lets a long name truncate before it pushes the badges onto a second line. */}
        <div className="flex min-w-0 grow basis-[28rem] items-center gap-3">
          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="icon"
              onClick={onBack}
              aria-label={t("DeviceHeader_Back")}
            >
              <ArrowLeft size={16} aria-hidden="true" />
            </Button>
            <span aria-hidden="true" className="mx-1 h-5 w-px bg-border" />
            <Button
              variant="ghost"
              size="icon"
              onClick={() => navigate(`/devices/${prevId}?tab=${tab}`)}
              aria-label={t("DeviceHeader_PrevDevice")}
              disabled={prevId === undefined}
            >
              <ChevronLeft size={16} aria-hidden="true" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              onClick={() => navigate(`/devices/${nextId}?tab=${tab}`)}
              aria-label={t("DeviceHeader_NextDevice")}
              disabled={nextId === undefined}
            >
              <ChevronRight size={16} aria-hidden="true" />
            </Button>
          </div>
          <div className="flex min-w-0 items-baseline gap-2.5">
            <span className="text-xl leading-tight tabular-nums text-muted-foreground">
              {intToPaddedId(device?.id ?? 0)}
            </span>
            <span title={device ? displayName : undefined} className="truncate text-2xl font-bold leading-tight">
              {device ? displayName : "—"}
            </span>
          </div>
          <DeviceStatusPill tone={tone} paused={device?.motionState === "Paused"} className="text-base">
            {t(statusKey)}
          </DeviceStatusPill>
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
      {children && <div className="border-t border-border px-4">{children}</div>}
    </div>
  );
}
