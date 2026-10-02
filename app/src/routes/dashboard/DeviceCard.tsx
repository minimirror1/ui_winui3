import { useNavigate } from "react-router-dom";
import { cn } from "@/lib/cn";
import { boolToColorBrush, deviceCardStatusBrush, motionStateBrush, powerStatusBrush } from "@/lib/color";
import { intToPaddedId, timeSpanToShortString } from "@/lib/format";
import { motionStateButtonLabel } from "@/lib/status";
import { MOTION_PAUSE_GLYPH, MOTION_PLAY_GLYPH, SegoeFluentIcon } from "@/components/SegoeFluentIcon";
import { useDeviceStore } from "@/stores/deviceStore";
import type { DeviceDto } from "@/ipc/DeviceDto";

/**
 * Port of `DashboardPage.xaml`'s device card template. Hover recoloring (originally ~100 lines
 * of `VisualTreeHelper` walking in the code-behind) is replaced by `group-hover:` classes; the
 * Play/Stop button fires the same MOTION_CTRL Play/Stop path as device-detail's
 * `MotionControlCard` — a logic/feature-parity standing-ask deviation from
 * `DashboardPage.xaml.cs.PlayStopButton_Click`'s unimplemented TODO (Phase 68).
 */
export function DeviceCard({ device }: { device: DeviceDto }) {
  const navigate = useNavigate();
  const playMotion = useDeviceStore((state) => state.playMotion);
  const stopMotion = useDeviceStore((state) => state.stopMotion);
  const statusColor = deviceCardStatusBrush(device.cardStatus);
  const buttonLabel = motionStateButtonLabel(device.motionState);

  const goToDetail = () => navigate(`/devices/${device.id}`);

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={goToDetail}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          goToDetail();
        }
      }}
      className={cn(
        "group relative flex h-[216px] w-[320px] cursor-pointer flex-col overflow-hidden rounded-lg border",
        "border-[hsl(var(--border))] bg-[hsl(var(--card))] pl-[5px] transition-colors",
        "hover:bg-[hsl(var(--muted))]",
      )}
    >
      <span
        className="absolute inset-y-0 left-0 w-[5px]"
        style={{ backgroundColor: statusColor }}
        aria-hidden="true"
      />

      <div className="flex flex-1 flex-col gap-3 p-3">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2 overflow-hidden">
            <span className="text-3xl font-light leading-none">
              {intToPaddedId(device.id)}
            </span>
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">{device.name || `Device ${device.id}`}</p>
              <div className="flex items-center gap-1.5">
                <span
                  className="h-[7px] w-[7px] rounded-full"
                  style={{ backgroundColor: statusColor }}
                  aria-hidden="true"
                />
                <span className="truncate text-xs text-[hsl(var(--muted-foreground))]">
                  {device.statusMessage}
                </span>
              </div>
            </div>
          </div>

          <div className="flex flex-col gap-1 text-right text-[11px] text-[hsl(var(--muted-foreground))]">
            <IndicatorRow label="Com" color={boolToColorBrush(device.isConnected)} />
            <IndicatorRow label="Relay" color={powerStatusBrush(device.powerStatus)} />
            <IndicatorRow label="Play" color={motionStateBrush(device.motionState)} />
          </div>
        </div>

        <div className="mt-auto space-y-1">
          <div className="flex items-center justify-between text-[11px] text-[hsl(var(--muted-foreground))]">
            <span>{timeSpanToShortString(device.motionCurrentTimeMs)}</span>
            <span>{device.motorCount} MOTORS</span>
            <span>{timeSpanToShortString(device.motionTotalTimeMs)}</span>
          </div>
          <div className="h-[3px] w-full overflow-hidden rounded-full bg-[hsl(var(--muted))]">
            <div
              className="h-full"
              style={{
                width: `${Math.round(device.motionProgress * 100)}%`,
                backgroundColor: statusColor,
              }}
            />
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 pt-1">
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              if (buttonLabel === "Stop") {
                void stopMotion(device.id);
              } else {
                void playMotion(device.id);
              }
            }}
            className="rounded-md border border-[hsl(var(--border))] px-2 py-1 text-xs hover:bg-[hsl(var(--muted))]"
          >
            <span className="inline-flex items-center gap-1.5">
              <SegoeFluentIcon
                glyph={buttonLabel === "Stop" ? MOTION_PAUSE_GLYPH : MOTION_PLAY_GLYPH}
                style={{ fontSize: 12 }}
              />
              {buttonLabel}
            </span>
          </button>
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              goToDetail();
            }}
            className="rounded-md border border-[hsl(var(--border))] px-2 py-1 text-xs hover:bg-[hsl(var(--muted))]"
          >
            Details
          </button>
        </div>
      </div>
    </div>
  );
}

function IndicatorRow({ label, color }: { label: string; color: string }) {
  return (
    <div className="flex items-center justify-end gap-1.5">
      <span>{label}</span>
      <span className="h-[7px] w-[7px] rounded-full" style={{ backgroundColor: color }} aria-hidden="true" />
    </div>
  );
}
