import { useNavigate } from "react-router-dom";
import { cn } from "@/lib/cn";
import { deviceCardStatusBrush } from "@/lib/color";
import { intToPaddedId } from "@/lib/format";
import { motionStateButtonLabel } from "@/lib/status";
import type { DeviceDto } from "@/ipc/DeviceDto";

/** `TimeSpanToShortStringConverter` — `"1:05"` / `"12:03"`, minutes unbounded. */
function formatDuration(ms: number): string {
  const totalSeconds = Math.max(Math.floor(ms / 1000), 0);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

/**
 * Port of `DashboardPage.xaml`'s device card template. Hover recoloring (originally ~100 lines
 * of `VisualTreeHelper` walking in the code-behind) is replaced by `group-hover:` classes; the
 * Play/Stop button stays an unimplemented TODO, as in `DashboardPage.xaml.cs.PlayStopButton_Click`.
 */
export function DeviceCard({ device }: { device: DeviceDto }) {
  const navigate = useNavigate();
  const statusColor = deviceCardStatusBrush(device.cardStatus);
  // Play indicator dot (Com/Relay/Play panel) reflects motion activity (Playing|Paused), distinct
  // from the Play/Stop button label below, which is Playing-only per `MotionStateToButtonLabelConverter`.
  const isPlaying = device.motionState === "Playing" || device.motionState === "Paused";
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
            <IndicatorRow label="Com" active={device.isConnected} />
            <IndicatorRow label="Relay" active={device.powerStatus === "ON"} />
            <IndicatorRow label="Play" active={isPlaying} />
          </div>
        </div>

        <div className="mt-auto space-y-1">
          <div className="flex items-center justify-between text-[11px] text-[hsl(var(--muted-foreground))]">
            <span>{formatDuration(device.motionCurrentTimeMs)}</span>
            <span>{device.motorCount} MOTORS</span>
            <span>{formatDuration(device.motionTotalTimeMs)}</span>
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
              // TODO: connect play/stop command — unimplemented in the legacy app too
              // (DashboardPage.xaml.cs.PlayStopButton_Click).
            }}
            className="rounded-md border border-[hsl(var(--border))] px-2 py-1 text-xs hover:bg-[hsl(var(--muted))]"
          >
            {buttonLabel === "Stop" ? `■ ${buttonLabel}` : `▶ ${buttonLabel}`}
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

function IndicatorRow({ label, active }: { label: string; active: boolean }) {
  return (
    <div className="flex items-center justify-end gap-1.5">
      <span>{label}</span>
      <span
        className={cn("h-[7px] w-[7px] rounded-full", active ? "bg-green-500" : "bg-[hsl(var(--border))]")}
        aria-hidden="true"
      />
    </div>
  );
}
